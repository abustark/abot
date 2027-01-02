import admin from 'firebase-admin';
import chatSecurity from '../lib/chat-security.js';
import feedbackLib from '../lib/feedback.js';

const {
    verifyUserEmailStatus,
    MemoryRateLimiter,
    clientIp,
    identityKey,
} = chatSecurity;
const {
    FEEDBACK_LIMITS,
    DEFAULT_FEEDBACK_REPO,
    validateFeedbackRequest,
    buildGitHubIssuePayload,
    submitGitHubIssue,
} = feedbackLib;

// Firebase Admin SDK initialization (reuses existing app if already initialized in warm instance)
if (!admin.apps.length) {
    const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!serviceAccountJson) {
        throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON environment variable not set.');
    }
    admin.initializeApp({
        credential: admin.credential.cert(JSON.parse(serviceAccountJson)),
    });
}

// Strict per-identity limiter (5 reports / hour per warm instance)
const feedbackLimiter = new MemoryRateLimiter({
    windowMs: FEEDBACK_LIMITS.RATE_WINDOW_MS,
    max: FEEDBACK_LIMITS.MAX_RATE_PER_WINDOW,
});

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const authHeader = req.headers.authorization;
    const idToken = authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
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
        isGuest = !!(decodedToken.firebase && decodedToken.firebase.sign_in_provider === 'anonymous');
    } catch {
        console.error('[feedback] token verification failed');
        return res.status(403).json({ error: 'Unauthorized: Invalid token.' });
    }

    const rlKey = isGuest ? identityKey(null, clientIp(req)) : identityKey(uid, clientIp(req));
    const rl = feedbackLimiter.check(rlKey);
    if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'Too many reports sent recently. Please wait before trying again.' });
    }

    if (Buffer.byteLength(JSON.stringify(req.body || {}), 'utf8') > FEEDBACK_LIMITS.MAX_BODY_BYTES) {
        return res.status(413).json({ error: 'Report payload is too large (max 16 KB).' });
    }

    const validated = validateFeedbackRequest(req.body);
    if (!validated.ok) {
        return res.status(validated.code).json({ error: validated.error });
    }

    const payload = buildGitHubIssuePayload(validated, { isAnonymous: isGuest });
    const result = await submitGitHubIssue({
        token: process.env.GITHUB_FEEDBACK_TOKEN,
        repo: process.env.GITHUB_FEEDBACK_REPO || DEFAULT_FEEDBACK_REPO,
        payload,
    });
    if (!result.ok) {
        return res.status(result.code).json({ error: result.error });
    }
    return res.status(201).json({ ok: true, id: result.issueNumber });
}
