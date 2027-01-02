const express = require('express');
require('dotenv').config();
const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const chatSecurity = require('./lib/chat-security.js');
const chatProviders = require('./lib/chat-providers.js');
const {
    FEEDBACK_LIMITS,
    DEFAULT_FEEDBACK_REPO,
    validateFeedbackRequest,
    buildGitHubIssuePayload,
    submitGitHubIssue,
} = require('./lib/feedback.js');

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

// Initialize Firebase Admin SDK
let serviceAccount;
const keyFilePath = path.join(__dirname, 'service-account-key.json');

// Try to load from JSON file first (easier for local dev)
if (fs.existsSync(keyFilePath)) {
    try {
        serviceAccount = require(keyFilePath);
        console.log("Firebase Admin SDK: Using service-account-key.json file.");
    } catch (error) {
        console.error("Error reading service-account-key.json:", error);
        process.exit(1);
    }
}
// Fall back to environment variable
else if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    try {
        serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
        console.log("Firebase Admin SDK: Using FIREBASE_SERVICE_ACCOUNT_JSON env variable.");
    } catch (error) {
        console.error("Error parsing FIREBASE_SERVICE_ACCOUNT_JSON:", error);
        process.exit(1);
    }
} else {
    console.error("CRITICAL ERROR: No Firebase credentials found!");
    console.error("Either create a 'service-account-key.json' file or set FIREBASE_SERVICE_ACCOUNT_JSON in .env");
    process.exit(1);
}

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});
console.log("Firebase Admin SDK initialized successfully.");

const app = express();
const port = process.env.PORT || 3000;
if (process.env.TRUST_PROXY === '1') {
    app.set('trust proxy', 1);
}

// Security: security headers (CSP will be tightened in Phase 2 once inline JS is removed)
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: [
                "'self'",
                "'wasm-unsafe-eval'",
                // hash-pinned pre-render blocks: theme flicker guard + SW registration
                // 2.7.5: re-pinned after the 2.6.10 palette change altered the
                // theme script's bytes (the stale hash blocked it in production).
                "'sha256-hY31/ZovZjMjUl4DtSx+Ur3iWMQIbUTeJEQa+epI/zc='",
                "'sha256-VWaPoUOlzYoe9zCTZaYlk6twkMHt+udfeNAaXcYGi+4='",
                "https://www.gstatic.com",
                "https://accounts.google.com"
            ],
            styleSrc: [
                "'self'",
                "'unsafe-inline'",
                "https://accounts.google.com"
            ],
            fontSrc: ["'self'"],
            imgSrc: ["'self'", "data:", "https://i.pravatar.cc", "https://*.googleusercontent.com", "https://www.google.com"],
            connectSrc: [
                "'self'",
                "https://generativelanguage.googleapis.com",
                "https://api.groq.com",
                "https://integrate.api.nvidia.com",
                "https://openrouter.ai",
                "https://accounts.google.com",
                "https://www.googleapis.com",
                "https://firestore.googleapis.com",
                "https://identitytoolkit.googleapis.com",
                "https://securetoken.googleapis.com",
                "wss://firestore.googleapis.com",
                "https://www.gstatic.com"
            ],
            frameSrc: ["https://accounts.google.com"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            frameAncestors: ["'none'"],
            upgradeInsecureRequests: []
        }
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: { maxAge: 31536000, includeSubDomains: true },
    crossOriginEmbedderPolicy: false, // Required for some CDN resources
}));

// Mirror vercel.json's Permissions-Policy and /api Cache-Control so local + prod match.
// (helmet v8 removed the permissionsPolicy middleware; set it explicitly.)
app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    next();
});
app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
});

// Security: rate limiting
// General: 100 requests / 15 min per IP — chat: enforced per-identity below (shared lib)
const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    message: { error: 'Too many requests, please try again later.' },
    standardHeaders: true,
    legacyHeaders: false,
});
app.use(generalLimiter);

// NOTE: no cors() — the app is same-origin (frontend and API are served together)

// Parse up to 4 MB so validated BYOK multimodal requests work; free-tier requests stay capped at 256 KB post-auth below.
app.use(express.json({ limit: '4mb' }));

// --- Static serving: explicit allowlist ONLY ---
// (Previously express.static('.') exposed server.js, package.json, .git/ ...)
const sendRootFile = (filename) => (req, res) => res.sendFile(path.join(__dirname, filename));

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/index.html', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/favicon-32.png', sendRootFile('favicon-32.png'));
// Per-theme tab icons (generated by tools/make-logo-variants.js): black mark for
// light tabs, white for dark ones. Additive allowlist entries only.
app.get('/favicon-32-light.png', sendRootFile('favicon-32-light.png'));
app.get('/favicon-32-dark.png', sendRootFile('favicon-32-dark.png'));
app.get('/icon-192.png', sendRootFile('icon-192.png'));
app.get('/icon-512.png', sendRootFile('icon-512.png'));
app.get('/apple-touch-icon.png', sendRootFile('apple-touch-icon.png'));
app.get('/logo.png', sendRootFile('logo.png'));
app.get('/manifest.json', sendRootFile('manifest.json'));
app.get('/service-worker.js', (req, res) => {
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(path.join(__dirname, 'service-worker.js'));
});
app.use('/dist', express.static(path.join(__dirname, 'dist'), {
    dotfiles: 'ignore',
    index: false,
    maxAge: '1h'
}));
app.use('/js', express.static(path.join(__dirname, 'js'), {
    dotfiles: 'ignore',
    index: false,
    maxAge: '1h'
}));
app.use('/vendor', express.static(path.join(__dirname, 'vendor'), {
    dotfiles: 'ignore',
    index: false,
    maxAge: '7d'
}));
// Everything else under the repo root is NOT served (404 by default).

// Middleware to verify Firebase token (Authorization header ONLY — query params rejected)
const checkAuth = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        const idToken = authHeader.slice('Bearer '.length).trim();
        try {
            const checkRevoked = process.env.CHECK_REVOKED_TOKENS !== 'false';
            const decodedToken = await admin.auth().verifyIdToken(idToken, checkRevoked);
            const emailStatus = verifyUserEmailStatus(decodedToken);
            if (!emailStatus.allowed) {
                return res.status(emailStatus.code).json({ error: emailStatus.error });
            }
            req.user = decodedToken;
            return next();
        } catch {
            console.error('Token verification failed');
            return res.status(403).json({ error: 'Unauthorized: Invalid token.' });
        }
    }
    return res.status(401).json({ error: 'Unauthorized: No token provided.' });
};

// Local-dev config endpoint (Firebase web config is public by design; production
// keeps it inline in index.html). Rate-limited by generalLimiter.
app.get('/api/firebase-config', (req, res) => {
    res.json({
        apiKey: process.env.FIREBASE_API_KEY,
        authDomain: process.env.FIREBASE_AUTH_DOMAIN,
        projectId: process.env.FIREBASE_PROJECT_ID,
        storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
        messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
        appId: process.env.FIREBASE_APP_ID,
        googleClientId: process.env.GOOGLE_CLIENT_ID
    });
});

// Shared per-identity limiter (uid, else hashed IP) — mirrors api/chat.js & api/feedback.js
const chatMemoryLimiter = new MemoryRateLimiter();
const feedbackMemoryLimiter = new MemoryRateLimiter({
    windowMs: FEEDBACK_LIMITS.RATE_WINDOW_MS,
    max: FEEDBACK_LIMITS.MAX_RATE_PER_WINDOW,
});

app.post('/api/feedback', checkAuth, async (req, res) => {
    const isGuest = !!(req.user && req.user.firebase && req.user.firebase.sign_in_provider === 'anonymous');
    const rlKey = isGuest
        ? chatSecurity.identityKey(null, clientIp(req))
        : chatSecurity.identityKey(req.user && req.user.uid, clientIp(req));
    const rl = feedbackMemoryLimiter.check(rlKey);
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
});

app.post('/api/chat', checkAuth, async (req, res) => {
    // Optional stateless BYOK headers (never stored, logged, or echoed)
    const keyCheck = sanitizeProviderKey(req.headers['x-provider-key']);
    if (!keyCheck.ok) {
        return res.status(400).json({ error: keyCheck.error });
    }
    const byokKey = keyCheck.key;
    const byokOnly = req.headers['x-byok-only'] === 'true';
    const byokProvider = sanitizeByokProvider(req.headers['x-byok-provider']);
    const customBaseUrlHeader = typeof req.headers['x-byok-base-url'] === 'string' ? req.headers['x-byok-base-url'].trim() : '';

    // Rate limit per identity (IP-scoped for anonymous guests; Upstash Redis or Firestore Admin)
    const isGuest = !!(req.user && req.user.firebase && req.user.firebase.sign_in_provider === 'anonymous');
    const rl = await checkDistributedRateLimit(chatMemoryLimiter, {
        uid: req.user && req.user.uid,
        isAnonymous: isGuest,
        ip: clientIp(req),
        firestore: admin.firestore(),
        hasByokKey: !!byokKey,
    });
    if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'Rate limit exceeded. Please wait before sending more messages.' });
    }

    // Mirror api/chat.js body limit: 256 KB default, up to 3.5 MB only with a BYOK key
    const maxBodyBytes = byokKey ? 3670016 : 262144;
    if (Buffer.byteLength(JSON.stringify(req.body || {}), 'utf8') > maxBodyBytes) {
        return res.status(413).json({
            error: byokKey
                ? 'Request body too large (max 3.5 MB with attachments).'
                : 'Request body too large. Add a BYOK key to attach files or images.',
        });
    }

    // Lightweight read-only BYOK verification & model list (zero AI token generation)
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

    // Shared validation & limits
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
    res.setHeader('Connection', 'keep-alive');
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
});

// Malformed JSON body -> clean 400 (never a stack trace)
app.use((err, req, res, _next) => {
    if (err && err.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'Invalid JSON body' });
    }
    if (err && err.type === 'entity.too.large') {
        return res.status(413).json({ error: 'Request body too large' });
    }
    console.error('[server] unhandled error');
    return res.status(500).json({ error: 'Internal server error' });
});

app.listen(port, () => {
    console.log(`Server is running at http://localhost:${port}`);
});
