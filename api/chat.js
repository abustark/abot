import admin from 'firebase-admin';
import chatSecurity from '../lib/chat-security.js';
import chatProviders from '../lib/chat-providers.js';

const {
    ALLOWED_MODEL_IDS,
    validateChatRequest,
    verifyUserEmailStatus,
    sanitizeProviderKey,
    sanitizeByokProvider,
    resolveCatalogProvider,
    validateCustomBaseUrl,
    MemoryRateLimiter,
    clientIp,
    checkDistributedRateLimit,
    enforcePaidGuestPolicy,
} = chatSecurity;
const { handleUpstreamChatStream, testProviderKey, listProviderModels } = chatProviders;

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

    // --- Optional stateless BYOK headers (never stored, logged, or echoed) ---
    const keyCheck = sanitizeProviderKey(req.headers['x-provider-key']);
    if (!keyCheck.ok) {
        return res.status(400).json({ error: keyCheck.error });
    }
    const byokKey = keyCheck.key;
    const byokOnly = req.headers['x-byok-only'] === 'true';
    const byokProvider = sanitizeByokProvider(req.headers['x-byok-provider']);
    const customBaseUrlHeader = typeof req.headers['x-byok-base-url'] === 'string' ? req.headers['x-byok-base-url'].trim() : '';

    // --- Rate limit per identity (IP-scoped for anonymous guests; Upstash Redis or Firestore Admin) ---
    const rl = await checkDistributedRateLimit(chatLimiter, {
        uid,
        isAnonymous: isGuest,
        ip: clientIp(req),
        firestore: admin.firestore(),
        hasByokKey: !!byokKey,
    });
    if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'Rate limit exceeded. Please wait before sending more messages.' });
    }

    // --- Explicit body size guard: 256 KB default, up to 3.5 MB only for BYOK attachments ---
    const maxBodyBytes = byokKey ? 3670016 : 262144;
    const contentLength = Number(req.headers['content-length'] || 0);
    if (contentLength > maxBodyBytes) {
        return res.status(413).json({
            error: byokKey
                ? 'Request body too large (max 3.5 MB with attachments).'
                : 'Request body too large. Add a BYOK key to attach files or images.',
        });
    }
    try {
        if (Buffer.byteLength(JSON.stringify(req.body || {}), 'utf8') > maxBodyBytes) {
            return res.status(413).json({
                error: byokKey
                    ? 'Request body too large (max 3.5 MB with attachments).'
                    : 'Request body too large. Add a BYOK key to attach files or images.',
            });
        }
    } catch {
        return res.status(400).json({ error: 'Invalid JSON body' });
    }

    // --- Lightweight read-only BYOK verification & model list (zero AI token generation) ---
    if (req.body && (req.body.action === 'testKey' || req.body.action === 'listModels')) {
        const provider = sanitizeByokProvider(req.body.provider);
        if (!provider) {
            return res.status(400).json({ error: 'Unsupported provider.' });
        }
        if (!byokKey) {
            return res.status(400).json({ error: 'API key is required in X-Provider-Key header.' });
        }
        const result = req.body.action === 'listModels'
            ? await listProviderModels({ provider, apiKey: byokKey, customBaseUrl: customBaseUrlHeader })
            : await testProviderKey({ provider, apiKey: byokKey, customBaseUrl: customBaseUrlHeader });
        return res.status(200).json(result);
    }

    // --- Shared validation & limits ---
    const isCustomEndpointReq = byokProvider === 'custom';
    let validatedCustomBaseUrl = '';
    if (isCustomEndpointReq) {
        if (!byokKey) {
            return res.status(400).json({ error: 'API key is required for custom endpoints.' });
        }
        const urlCheck = validateCustomBaseUrl(customBaseUrlHeader);
        if (!urlCheck.ok) {
            return res.status(400).json({ error: urlCheck.error });
        }
        validatedCustomBaseUrl = urlCheck.url;
    }
    const allowCustomOpenRouter = !!byokKey && byokProvider === 'openrouter';
    const v = validateChatRequest(req.body, {
        allowCustomOpenRouter,
        allowCustomEndpoint: isCustomEndpointReq && !!validatedCustomBaseUrl,
        hasByokKey: !!byokKey,
    });
    if (!v.ok) {
        return res.status(v.code).json({ error: v.message });
    }
    const isCustomEndpointModel = v.model.startsWith('custom/');
    const forceOpenRouter = !isCustomEndpointModel && allowCustomOpenRouter && !ALLOWED_MODEL_IDS.has(v.model);
    if (isCustomEndpointModel && (!byokKey || !validatedCustomBaseUrl)) {
        return res.status(400).json({ error: 'Custom endpoint requires both an API key and HTTPS base URL.' });
    }
    if (byokOnly && !byokKey) {
        return res.status(400).json({ error: 'BYOK-only mode requires an API key for the selected provider.' });
    }
    if (byokKey && byokProvider && !forceOpenRouter && !isCustomEndpointModel && byokProvider !== resolveCatalogProvider(v.model)) {
        return res.status(400).json({ error: 'API key provider does not match the selected model.' });
    }
    const guestPolicy = enforcePaidGuestPolicy({
        isAnonymous: isGuest,
        model: v.model,
        chatOptions: v.chatOptions,
        hasByokKey: !!byokKey,
    });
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
        chatParams: v.chatParams,
        attachments: v.attachments,
        res,
        overrideApiKey: byokKey,
        allowServerFallback: !byokOnly,
        forceOpenRouter,
        customBaseUrl: validatedCustomBaseUrl,
        stripCustomProviderPrefix: req.headers['x-byok-strip-prefix'] === '1',
    });
}
