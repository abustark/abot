// @ts-check
/**
 * ABot — byok.js
 * Client-only storage and helpers for Bring Your Own Key (BYOK) credentials
 * and custom OpenRouter model IDs.
 *
 * Security invariants:
 * - Keys stay strictly in browser storage (sessionStorage by default, or
 *   localStorage when "Remember on this device" is enabled).
 * - Never written to Firestore, never logged, never included in chat exports.
 * - Sent per request over HTTPS in `X-Provider-Key` only for the matching provider.
 */

export const BYOK_STORAGE_KEY = 'abot-byok-v1';

export const BYOK_PROVIDERS = [
    {
        id: 'google',
        label: 'Google Gemini',
        placeholder: 'AIza...',
        docsUrl: 'https://aistudio.google.com/apikey',
        dot: 'bg-provider-google',
    },
    {
        id: 'groq',
        label: 'Groq',
        placeholder: 'gsk_...',
        docsUrl: 'https://console.groq.com/keys',
        dot: 'bg-provider-groq',
    },
    {
        id: 'nvidia',
        label: 'NVIDIA NIM',
        placeholder: 'nvapi-...',
        docsUrl: 'https://build.nvidia.com/',
        dot: 'bg-provider-nvidia',
    },
    {
        id: 'openrouter',
        label: 'OpenRouter',
        placeholder: 'sk-or-v1-...',
        docsUrl: 'https://openrouter.ai/keys',
        dot: 'bg-provider-openrouter',
    },
];

const PROVIDER_IDS = new Set(BYOK_PROVIDERS.map((p) => p.id));
const KEY_PATTERN = /^[\x21-\x7E]{10,256}$/;
const CUSTOM_MODEL_PATTERN = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._:-]+$/;
const CUSTOM_ENDPOINT_MODEL_PATTERN = /^[a-zA-Z0-9._:-]+(\/[a-zA-Z0-9._:-]+){0,2}$/;
const MAX_CUSTOM_MODELS = 25;

export const CUSTOM_MODEL_PREFIX = 'custom/';

export const CUSTOM_PROVIDER_PRESETS = [
    { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', sampleModel: 'deepseek-chat' },
    { id: 'qwen', label: 'Qwen', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', sampleModel: 'qwen-plus' },
    { id: 'kimi', label: 'Kimi', baseUrl: 'https://api.moonshot.ai/v1', sampleModel: 'kimi-k2-0711-preview' },
    { id: 'opencode', label: 'OpenCode', baseUrl: 'https://opencode.ai/zen/v1', sampleModel: '' },
    { id: 'cline', label: 'Cline', baseUrl: 'https://api.cline.bot/api/v1', sampleModel: '' },
];

const emptyKeys = () => ({ google: '', groq: '', nvidia: '', openrouter: '' });
const emptyCustomProvider = () => ({ name: '', baseUrl: '', apiKey: '', models: [] });

const defaultState = () => ({
    keys: emptyKeys(),
    byokOnly: false,
    rememberOnDevice: false,
    clearOnSignOut: true,
    customOpenRouterModels: [],
    customProvider: emptyCustomProvider(),
});

const getStorage = (kind) => {
    try {
        return kind === 'local' ? window.localStorage : window.sessionStorage;
    } catch {
        return null;
    }
};

export const normalizeApiKey = (raw) => {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    return KEY_PATTERN.test(trimmed) ? trimmed : '';
};

export const isValidOpenRouterModelId = (raw) => {
    if (typeof raw !== 'string') return false;
    const id = raw.trim();
    if (id.length < 3 || id.length > 200) return false;
    if (id.includes('..') || id.includes('//')) return false;
    return CUSTOM_MODEL_PATTERN.test(id);
};

export const isValidCustomEndpointModelId = (raw) => {
    if (typeof raw !== 'string') return false;
    const id = raw.trim();
    if (id.length < 1 || id.length > 180) return false;
    if (id.includes('..') || id.includes('//') || id.startsWith('/') || id.endsWith('/')) return false;
    return CUSTOM_ENDPOINT_MODEL_PATTERN.test(id);
};

export const isCustomEndpointModel = (model) => String(model || '').startsWith(CUSTOM_MODEL_PREFIX);

export const stripCustomEndpointPrefix = (model) => {
    const m = String(model || '');
    return m.startsWith(CUSTOM_MODEL_PREFIX) ? m.slice(CUSTOM_MODEL_PREFIX.length) : m;
};

export const normalizeCustomBaseUrl = (raw) => {
    if (typeof raw !== 'string') return { ok: false, error: 'Enter an HTTPS base URL.' };
    let cleaned = raw.trim();
    if (!cleaned) return { ok: false, error: 'Enter an HTTPS base URL.' };
    cleaned = cleaned.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '').replace(/\/+$/, '');
    let parsed;
    try {
        parsed = new URL(cleaned);
    } catch {
        return { ok: false, error: 'Enter a valid HTTPS URL (e.g. https://api.deepseek.com/v1).' };
    }
    if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'Custom endpoint URL must use HTTPS.' };
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
        return { ok: false, error: 'Base URL cannot include credentials, query strings, or fragments.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
        return { ok: false, error: 'Local and internal hostnames are not allowed.' };
    }
    if (host.startsWith('[') || host === '169.254.169.254' || host === '100.100.100.200') {
        return { ok: false, error: 'Private or IPv6 literal endpoints are not allowed.' };
    }
    return { ok: true, url: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') };
};

export const formatCustomModelName = (modelId) => {
    const raw = String(modelId || '').trim();
    if (!raw) return 'Custom model';
    const tail = raw.includes('/') ? raw.slice(raw.indexOf('/') + 1) : raw;
    const clean = tail.replace(/:(free|online)$/i, '');
    return clean
        .split(/[-_]+/)
        .filter(Boolean)
        .map((part) => (/^[a-z]/.test(part) ? part[0].toUpperCase() + part.slice(1) : part))
        .join(' ') || raw;
};

const sanitizeStored = (parsed, rememberOnDevice) => {
    const next = defaultState();
    next.rememberOnDevice = !!rememberOnDevice;
    if (!parsed || typeof parsed !== 'object') return next;
    const srcKeys = parsed.keys && typeof parsed.keys === 'object' ? parsed.keys : {};
    for (const id of PROVIDER_IDS) {
        next.keys[id] = normalizeApiKey(srcKeys[id]);
    }
    next.byokOnly = !!parsed.byokOnly;
    next.clearOnSignOut = parsed.clearOnSignOut !== false;
    if (Array.isArray(parsed.customOpenRouterModels)) {
        const seen = new Set();
        next.customOpenRouterModels = parsed.customOpenRouterModels
            .map((m) => String(m || '').trim())
            .filter((m) => isValidOpenRouterModelId(m) && !seen.has(m) && seen.add(m))
            .slice(0, MAX_CUSTOM_MODELS);
    }
    if (parsed.customProvider && typeof parsed.customProvider === 'object') {
        const cp = parsed.customProvider;
        const urlCheck = cp.baseUrl ? normalizeCustomBaseUrl(cp.baseUrl) : { ok: false, url: '' };
        const seenCp = new Set();
        next.customProvider = {
            name: typeof cp.name === 'string' ? cp.name.trim().slice(0, 32) : '',
            baseUrl: urlCheck.ok ? urlCheck.url : '',
            apiKey: normalizeApiKey(cp.apiKey),
            models: Array.isArray(cp.models)
                ? cp.models
                    .map((m) => stripCustomEndpointPrefix(String(m || '').trim()))
                    .filter((m) => isValidCustomEndpointModelId(m) && !seenCp.has(m) && seenCp.add(m))
                    .slice(0, MAX_CUSTOM_MODELS)
                : [],
        };
    }
    return next;
};

export const readByokState = () => {
    const session = getStorage('session');
    if (session) {
        try {
            const raw = session.getItem(BYOK_STORAGE_KEY);
            if (raw) return sanitizeStored(JSON.parse(raw), false);
        } catch {
            // ignore corrupted entry
        }
    }
    const local = getStorage('local');
    if (local) {
        try {
            const raw = local.getItem(BYOK_STORAGE_KEY);
            if (raw) return sanitizeStored(JSON.parse(raw), true);
        } catch {
            // ignore corrupted entry
        }
    }
    return defaultState();
};

const writeByokState = (next) => {
    const target = getStorage(next.rememberOnDevice ? 'local' : 'session');
    const other = getStorage(next.rememberOnDevice ? 'session' : 'local');
    try {
        if (other) other.removeItem(BYOK_STORAGE_KEY);
    } catch { }
    try {
        if (target) target.setItem(BYOK_STORAGE_KEY, JSON.stringify(next));
    } catch { }
    return next;
};

export const maskApiKey = (raw) => {
    const key = String(raw || '').trim();
    if (!key) return '';
    if (key.length < 12) return `••••${key.slice(-4)}`;
    const prefixEnd = key.includes('-')
        ? Math.min(6, key.indexOf('-') + 1)
        : key.includes('_')
            ? Math.min(5, key.indexOf('_') + 1)
            : 4;
    return `${key.slice(0, prefixEnd)}••••${key.slice(-4)}`;
};

export const getByokProviderLabel = (providerId) => {
    if (providerId === 'custom') {
        return readByokState().customProvider.name || 'Custom API';
    }
    return BYOK_PROVIDERS.find((p) => p.id === providerId)?.label || 'OpenRouter';
};

export const getByokKeyForProvider = (providerId) => {
    if (providerId === 'custom') return readByokState().customProvider.apiKey || '';
    if (!PROVIDER_IDS.has(providerId)) return '';
    return readByokState().keys[providerId] || '';
};

export const hasByokKey = (providerId) => {
    if (providerId === 'custom') {
        const cp = readByokState().customProvider;
        return !!(cp.baseUrl && cp.apiKey);
    }
    return !!getByokKeyForProvider(providerId);
};

export const getActiveByokCount = () => {
    const st = readByokState();
    const builtIn = BYOK_PROVIDERS.reduce((sum, p) => sum + (st.keys[p.id] ? 1 : 0), 0);
    const custom = st.customProvider.baseUrl && st.customProvider.apiKey ? 1 : 0;
    return builtIn + custom;
};

export const hasAnyByokKey = () => getActiveByokCount() > 0;

export const getByokClearOnSignOut = () => readByokState().clearOnSignOut;

export const getProviderForModel = (model, isCustomOpenRouter = false) => {
    const m = String(model || '');
    if (isCustomEndpointModel(m)) return 'custom';
    if (isCustomOpenRouter) return 'openrouter';
    if (m.endsWith(':free') || m === 'openrouter/free') return 'openrouter';
    if (m.startsWith('google/')) return 'google';
    if (m.startsWith('groq/')) return 'groq';
    if (m.startsWith('nvidia/')) return 'nvidia';
    return 'openrouter';
};

export const isCustomOpenRouterModel = (model) => {
    const m = String(model || '').trim();
    if (!m || isCustomEndpointModel(m)) return false;
    return readByokState().customOpenRouterModels.includes(m);
};

export const isConfiguredCustomEndpointModel = (model) => {
    if (!isCustomEndpointModel(model)) return false;
    const raw = stripCustomEndpointPrefix(model);
    return readByokState().customProvider.models.includes(raw);
};

export const setCustomProviderConfig = ({ name, baseUrl, apiKey } = {}) => {
    const next = readByokState();
    const urlCheck = normalizeCustomBaseUrl(baseUrl);
    if (!urlCheck.ok) return { ok: false, error: urlCheck.error };
    const cleanKey = apiKey ? normalizeApiKey(apiKey) : next.customProvider.apiKey;
    if (!cleanKey) {
        return { ok: false, error: 'Paste an API key (10–256 printable characters, no spaces).' };
    }
    next.customProvider = {
        ...next.customProvider,
        name: typeof name === 'string' ? name.trim().slice(0, 32) : next.customProvider.name,
        baseUrl: urlCheck.url,
        apiKey: cleanKey,
    };
    writeByokState(next);
    return { ok: true, masked: maskApiKey(cleanKey), baseUrl: urlCheck.url };
};

export const clearCustomProviderKey = () => {
    const next = readByokState();
    next.customProvider = { ...next.customProvider, apiKey: '' };
    return writeByokState(next);
};

export const addCustomEndpointModel = (rawId) => {
    const id = stripCustomEndpointPrefix(String(rawId || '').trim());
    if (!isValidCustomEndpointModelId(id)) {
        return { ok: false, error: 'Use a valid model ID (e.g. deepseek-chat or qwen-plus).' };
    }
    const next = readByokState();
    if (next.customProvider.models.includes(id)) {
        return { ok: false, error: 'That model ID is already added.' };
    }
    if (next.customProvider.models.length >= MAX_CUSTOM_MODELS) {
        return { ok: false, error: `Maximum of ${MAX_CUSTOM_MODELS} custom models reached.` };
    }
    next.customProvider.models.push(id);
    writeByokState(next);
    return { ok: true, id, fullId: `${CUSTOM_MODEL_PREFIX}${id}` };
};

export const removeCustomEndpointModel = (rawId) => {
    const id = stripCustomEndpointPrefix(String(rawId || '').trim());
    const next = readByokState();
    next.customProvider.models = next.customProvider.models.filter((m) => m !== id);
    return writeByokState(next);
};

export const setByokKey = (providerId, rawKey) => {
    if (!PROVIDER_IDS.has(providerId)) {
        return { ok: false, error: 'Unsupported provider.' };
    }
    const trimmed = String(rawKey || '').trim();
    if (!trimmed) {
        return { ok: false, error: 'Paste an API key first.' };
    }
    const key = normalizeApiKey(trimmed);
    if (!key) {
        return { ok: false, error: 'Keys must be 10–256 printable characters with no spaces.' };
    }
    const next = readByokState();
    next.keys[providerId] = key;
    writeByokState(next);
    return { ok: true, masked: maskApiKey(key) };
};

export const clearByokKey = (providerId) => {
    if (!PROVIDER_IDS.has(providerId)) return readByokState();
    const next = readByokState();
    next.keys[providerId] = '';
    return writeByokState(next);
};

export const clearAllByokKeys = () => {
    const current = readByokState();
    const next = {
        ...current,
        keys: emptyKeys(),
        byokOnly: false,
        customProvider: { ...current.customProvider, apiKey: '' },
    };
    try { getStorage('session')?.removeItem(BYOK_STORAGE_KEY); } catch { }
    try { getStorage('local')?.removeItem(BYOK_STORAGE_KEY); } catch { }
    if (
        next.customOpenRouterModels.length > 0
        || next.customProvider.baseUrl
        || next.customProvider.models.length > 0
        || !next.clearOnSignOut
        || next.rememberOnDevice
    ) {
        writeByokState(next);
    }
    return next;
};

export const setByokPref = (patch = {}) => {
    const next = readByokState();
    if (typeof patch.byokOnly === 'boolean') next.byokOnly = patch.byokOnly;
    if (typeof patch.rememberOnDevice === 'boolean') next.rememberOnDevice = patch.rememberOnDevice;
    if (typeof patch.clearOnSignOut === 'boolean') next.clearOnSignOut = patch.clearOnSignOut;
    return writeByokState(next);
};

export const addCustomOpenRouterModel = (rawId, catalogKeys = null) => {
    const id = String(rawId || '').trim();
    if (!isValidOpenRouterModelId(id)) {
        return { ok: false, error: 'Use the format org/model-id (e.g. openai/gpt-4o).' };
    }
    if (catalogKeys && Object.prototype.hasOwnProperty.call(catalogKeys, id)) {
        return { ok: false, error: 'That model is already in the built-in catalog.' };
    }
    const next = readByokState();
    if (next.customOpenRouterModels.includes(id)) {
        return { ok: false, error: 'That custom model is already added.' };
    }
    if (next.customOpenRouterModels.length >= MAX_CUSTOM_MODELS) {
        return { ok: false, error: `Maximum of ${MAX_CUSTOM_MODELS} custom models reached.` };
    }
    next.customOpenRouterModels.push(id);
    writeByokState(next);
    return { ok: true, id };
};

export const removeCustomOpenRouterModel = (rawId) => {
    const id = String(rawId || '').trim();
    const next = readByokState();
    next.customOpenRouterModels = next.customOpenRouterModels.filter((m) => m !== id);
    return writeByokState(next);
};
