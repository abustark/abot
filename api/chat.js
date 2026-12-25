import admin from 'firebase-admin';
import chatSecurity from '../lib/chat-security.js';
import chatProviders from '../lib/chat-providers.js';

const { validateChatRequest, verifyUserEmailStatus, MemoryRateLimiter, clientIp, checkDistributedRateLimit, enforcePaidGuestPolicy } = chatSecurity;
const { handleUpstreamChatStream } = chatProviders;

// --- Firebase Admin SDK Initialization (runs once per cold start) ---
if (!admin.apps.length) {
    const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!serviceAccountJson) {
        throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON environment variable not set.");
    }
    const serviceAccount = JSON.parse(serviceAccountJson);
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount)
    });
}

// Tier-1 rate limiting (in-memory, per warm instance; upgrades to Upstash Redis when configured)
const chatLimiter = new MemoryRateLimiter();

// --- Main Serverless Function Handler ---
export default async function handler(req, res) {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    // --- Auth: Bearer token in the Authorization header ONLY (never query params) ---
    let idToken;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        idToken = authHeader.slice('Bearer '.length).trim();
    }
    if (!idToken) {
        return res.status(401).json({ error: 'Unauthorized: No token provided.' });
    }

    let uid = null;
    let isGuest = false;
    try {
        const checkRevoked = process.env.CHECK_REVOKED_TOKENS !== 'false';
        const decodedToken = await admin.auth().verifyIdToken(idToken, checkRevoked);
        const emailStatus = verifyUserEmailStatus(decodedToken);
        if (!emailStatus.allowed) {
            return res.status(emailStatus.code).json({ error: emailStatus.error });
        }
        uid = decodedToken.uid;
        isGuest = decodedToken.firebase && decodedToken.firebase.sign_in_provider === 'anonymous';
    } catch {
        console.error('[chat] token verification failed');
        return res.status(403).json({ error: 'Unauthorized: Invalid token.' });
    }

    // --- Rate limit per identity (IP-scoped for anonymous guests; Upstash Redis or Firestore Admin) ---
    const rl = await checkDistributedRateLimit(chatLimiter, {
        uid,
        isAnonymous: isGuest,
        ip: clientIp(req),
        firestore: admin.firestore(),
    });
    if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'Rate limit exceeded. Please wait before sending more messages.' });
    }

    // --- Explicit body size guard matching server.js express.json({ limit: '256kb' }) ---
    const contentLength = Number(req.headers['content-length'] || 0);
    if (contentLength > 262144) {
        return res.status(413).json({ error: 'Request body too large' });
    }
    try {
        if (Buffer.byteLength(JSON.stringify(req.body || {}), 'utf8') > 262144) {
            return res.status(413).json({ error: 'Request body too large' });
        }
    } catch {
        return res.status(400).json({ error: 'Invalid JSON body' });
    }

    // --- Shared validation & limits ---
    const v = validateChatRequest(req.body);
    if (!v.ok) {
        return res.status(v.code).json({ error: v.message });
    }
    const guestPolicy = enforcePaidGuestPolicy({ isAnonymous: isGuest, model: v.model, chatOptions: v.chatOptions });
    if (!guestPolicy.allowed) {
        return res.status(guestPolicy.code).json({ error: guestPolicy.error });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    await handleUpstreamChatStream({
        model: v.model,
        cleanedMessages: v.cleanedMessages,
        chatOptions: guestPolicy.chatOptions,
        res,
    });
}
