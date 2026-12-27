'use strict';
/**
 * Shared chat-request security core.
 * Used by BOTH backends so validation & limits stay in sync:
 *   - server.js          (local/self-host, CommonJS require)
 *   - api/chat.js        (Vercel serverless, ESM default-import — bundler interop)
 */

const crypto = require('crypto');
const net = require('net');

const LIMITS = {
  MAX_MESSAGES: 40,                  // messages per request
  MAX_MESSAGE_CHARS: 8000,           // per-message length (free-tier token burn guard)
  MAX_TOTAL_CHARS: 200000,           // whole-payload guard
  MAX_MODEL_LENGTH: 200,
  // ':' is allowed for OpenRouter's ':free' (and ':online') variants — segment
  // pattern still blocks '..', '/', spaces and shell metachars.
  MODEL_PATTERN: /^[a-zA-Z0-9._:\-/]+$/,
  MODEL_SEGMENT_PATTERN: /^[a-zA-Z0-9._:-]+$/,
  ALLOWED_PROVIDERS: [
    'google/', 'groq/', 'nvidia/',                    // direct providers
    'deepseek/', 'qwen/', 'z-ai/', 'cognitivecomputations/', // OpenRouter orgs
    'openai/', 'meta-llama/', 'poolside/', 'cohere/', 'nousresearch/', // OpenRouter orgs (2026 free roster)
    'inclusionai/', 'thinkingmachines/',                              // OpenRouter orgs (2026)
    'openrouter/',                                                   // the :free auto-router (openrouter/free)
    'minimaxai/',                                                    // Groq/NVIDIA-hosted org
    'meta/', 'moonshotai/',                                          // NVIDIA-hosted orgs
    'recursive/', 'xingchen-agi/', 'dots-studio/', 'liquid/',        // OpenRouter :free orgs
    'baidu/', 'particle-ai/', 'prime-intellect/', 'mistralai/', 'stepfun-ai/', // 2026 OpenRouter & NVIDIA orgs
  ],
  CHAT_WINDOW_MS: 15 * 60 * 1000,    // rate-limit window
  CHAT_MAX_REQUESTS: 30,             // per identity per window (uid, else hashed IP)
  BYOK_MAX_REQUESTS: 60,             // anti-abuse cap when caller supplies own provider key
  GUEST_MAX_REQUESTS: 8,             // server-side IP-scoped guest cap (covers 5 UI msgs + title/retry; blocks DevTools bypass)
  PAID_GUEST_MAX_REQUESTS: 5,        // tighter guest cap when PAID_MODE=true
  MAX_OUTPUT_TOKENS: 8192,           // bounded completion tokens (prevents runaway paid spend)
  UPSTREAM_TIMEOUT_MS: 55000,        // under Vercel maxDuration (60s)
  MAX_TRACKED_IDENTITIES: 5000,      // memory bound for the in-memory limiter
  DEFAULT_BODY_BYTES: 262144,        // 256 KB default (free-tier / text-only)
  BYOK_BODY_BYTES: 3670016,          // 3.5 MB cap for validated BYOK attachments (under Vercel 4.5 MB ceiling)
  MAX_ATTACHMENTS: 4,
  MAX_IMAGE_BYTES: 1572864,          // 1.5 MB decoded image cap
  MAX_PDF_BYTES: 2097152,            // 2 MB decoded PDF cap
  MAX_TEXT_ATTACHMENT_CHARS: 80000,
  MAX_TOTAL_ATTACHMENT_CHARS: 120000,
};

// Exact model catalog mirrored from js/config.js (enforced in PAID_MODE=true so
// attackers cannot bypass UI controls to query unapproved flagship paid models).
const ALLOWED_MODEL_IDS = new Set([
  'groq/openai/gpt-oss-120b',
  'groq/openai/gpt-oss-20b',
  'groq/qwen/qwen3.8-27b',
  'google/gemini-4-hydrogen',
  'google/gemini-3.8-flash',
  'google/gemini-3.7-flash',
  'google/gemini-3.6-flash',
  'google/gemini-3.5-flash',
  'google/gemini-3.5-flash-lite',
  'google/gemini-3.1-flash-lite',
  'google/gemini-2.5-flash',
  'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b',
  'nvidia/nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nvidia/nemotron-3.5-bolt-e4b',
  'nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'nvidia/moonshotai/kimi-k3.1-pro',
  'nvidia/z-ai/glm-5.3-flash',
  'nvidia/qwen/qwen4-35b-a3b',
  'nvidia/thinkingmachines/inkling-2-small',
  'nvidia/thinkingmachines/inkling-2-mini',
  'nvidia/stepfun-ai/step-5-preview',
  'nvidia/minimaxai/minimax-m3.1-flash',
  'nvidia/poolside/laguna-xs-2.1',
  'openrouter/free',
  'nvidia/nemotron-3.5-lightning:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'z-ai/glm-5.3:free',
  'prime-intellect/intellect-4:free',
  'particle-ai/particle-1:free',
  'liquid/lfm-3-1.7b:free',
  'recursive/flint-v1.1:free',
]);

const BYOK_PROVIDERS = new Set(['google', 'groq', 'nvidia', 'openrouter', 'custom']);
const PROVIDER_KEY_PATTERN = /^[\x21-\x7E]{10,256}$/;
const CUSTOM_ENDPOINT_MODEL_PATTERN = /^[a-zA-Z0-9._:-]+(\/[a-zA-Z0-9._:-]+){0,2}$/;

/** Returns true if an IPv4 or IPv6 address is private, loopback, link-local, metadata, or reserved. */
function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const trimmed = ip.trim().toLowerCase();
  // Unwrap IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
  if (trimmed.startsWith('::ffff:')) {
    const mapped = trimmed.slice(7);
    if (net.isIPv4(mapped)) return isPrivateOrReservedIp(mapped);
  }
  const version = net.isIP(trimmed);
  if (version === 4) {
    const parts = trimmed.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Alibaba metadata 100.100.100.200
    if (a >= 224) return true; // multicast & reserved
    return false;
  }
  if (version === 6) {
    if (trimmed === '::' || trimmed === '::1') return true;
    if (trimmed.startsWith('fc') || trimmed.startsWith('fd')) return true; // ULA fc00::/7
    if (trimmed.startsWith('fe8') || trimmed.startsWith('fe9') || trimmed.startsWith('fea') || trimmed.startsWith('feb')) return true; // link-local fe80::/10
    if (trimmed.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

/** Validate a user-supplied custom OpenAI-compatible HTTPS base URL (SSRF-hardened). */
function validateCustomBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return { ok: false, error: 'Custom endpoint URL is required.' };
  let cleaned = rawUrl.trim();
  if (!cleaned || cleaned.length > 300) return { ok: false, error: 'Invalid custom endpoint URL.' };
  cleaned = cleaned.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '').replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { ok: false, error: 'Invalid custom endpoint URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Custom endpoint URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { ok: false, error: 'Custom endpoint URL cannot contain credentials, query strings, or fragments.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, error: 'Local and internal hostnames are not allowed.' };
  }
  // Reject IPv6 brackets and single-integer/hex/octal obfuscated IPv4 forms
  if (host.startsWith('[') || host.endsWith(']') || /^0x[0-9a-f]+$/i.test(host) || /^\d+$/.test(host)) {
    return { ok: false, error: 'Direct numeric or IPv6 literal hosts are not allowed.' };
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    return { ok: false, error: 'Private or reserved IP addresses are not allowed.' };
  }
  const normalized = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  return { ok: true, url: normalized, hostname: host };
}

/** Validate a custom/<model-id> identifier for the 5th OpenAI-compatible BYOK provider. */
function isValidCustomEndpointModel(model) {
  if (!model || typeof model !== 'string' || !model.startsWith('custom/')) return false;
  if (model.length > LIMITS.MAX_MODEL_LENGTH) return false;
  const inner = model.slice('custom/'.length);
  if (!inner || inner.includes('..') || inner.includes('//')) return false;
  return CUSTOM_ENDPOINT_MODEL_PATTERN.test(inner);
}

/** Validate an optional X-Provider-Key header without logging or echoing the secret. */
function sanitizeProviderKey(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return { present: false, ok: true, key: '' };
  }
  if (typeof raw !== 'string') {
    return { present: true, ok: false, key: '', error: 'Invalid API key header.' };
  }
  const key = raw.trim();
  if (!key) {
    return { present: false, ok: true, key: '' };
  }
  if (!PROVIDER_KEY_PATTERN.test(key)) {
    return { present: true, ok: false, key: '', error: 'Invalid API key format.' };
  }
  return { present: true, ok: true, key };
}

/** Normalize an optional provider identifier header/body field. */
function sanitizeByokProvider(raw) {
  if (typeof raw !== 'string') return '';
  const p = raw.trim().toLowerCase();
  return BYOK_PROVIDERS.has(p) ? p : '';
}

/** Return the upstream provider leg for a built-in catalog model ID. */
function resolveCatalogProvider(model) {
  const m = String(model || '');
  if (m.endsWith(':free') || m === 'openrouter/free') return 'openrouter';
  if (m.startsWith('google/')) return 'google';
  if (m.startsWith('groq/')) return 'groq';
  if (m.startsWith('nvidia/')) return 'nvidia';
  return 'openrouter';
}

/** Validate a user-supplied custom OpenRouter model ID (e.g. openai/gpt-4o). */
function isValidCustomOpenRouterModelId(model) {
  if (!model || typeof model !== 'string' || model.length > LIMITS.MAX_MODEL_LENGTH) return false;
  if (!LIMITS.MODEL_PATTERN.test(model) || model.includes('..') || model.includes('//')) return false;
  const parts = model.split('/');
  if (parts.length !== 2) return false;
  return parts.every((seg) => seg.length > 0 && LIMITS.MODEL_SEGMENT_PATTERN.test(seg));
}

const isPaidMode = () => process.env.PAID_MODE === 'true';

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const BASE64_PATTERN = /^[A-Za-z0-9+/=]+$/;

/** Validate optional BYOK-only file/image/PDF attachments. Hard-blocks free-tier requests with 403. */
function validateAttachments(raw, hasByokKey = false) {
  if (raw === undefined || raw === null) return { ok: true, attachments: [] };
  if (!Array.isArray(raw)) return { ok: false, code: 400, message: 'Invalid attachments parameter.' };
  if (raw.length === 0) return { ok: true, attachments: [] };
  if (!hasByokKey) {
    return {
      ok: false,
      code: 403,
      message: 'File and image attachments require your own API key (BYOK).',
    };
  }
  if (raw.length > LIMITS.MAX_ATTACHMENTS) {
    return { ok: false, code: 400, message: `Maximum ${LIMITS.MAX_ATTACHMENTS} attachments per message.` };
  }

  const out = [];
  let totalTextChars = 0;
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      return { ok: false, code: 400, message: 'Invalid attachment item.' };
    }
    const name = String(item.name || 'file')
      // eslint-disable-next-line no-control-regex
      .replace(/[/\\:*?"<>|\u0000-\u001F]+/g, '_')
      .trim()
      .slice(0, 120) || 'file';
    const kind = String(item.kind || '').trim().toLowerCase();
    const mimeType = String(item.mimeType || '').trim().toLowerCase();

    if (kind === 'image') {
      if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
        return { ok: false, code: 400, message: 'Only PNG, JPEG, and WebP images are supported.' };
      }
      const data = typeof item.data === 'string' ? item.data.trim() : '';
      if (!data || !BASE64_PATTERN.test(data)) {
        return { ok: false, code: 400, message: 'Invalid image attachment encoding.' };
      }
      const approxBytes = Math.floor((data.length * 3) / 4);
      if (approxBytes > LIMITS.MAX_IMAGE_BYTES) {
        return { ok: false, code: 413, message: `Image "${name}" exceeds the 1.5 MB limit.` };
      }
      out.push({ kind: 'image', name, mimeType, data });
    } else if (kind === 'pdf') {
      if (mimeType !== 'application/pdf') {
        return { ok: false, code: 400, message: 'Invalid PDF MIME type.' };
      }
      const data = typeof item.data === 'string' ? item.data.trim() : '';
      if (!data || !BASE64_PATTERN.test(data)) {
        return { ok: false, code: 400, message: 'Invalid PDF attachment encoding.' };
      }
      const approxBytes = Math.floor((data.length * 3) / 4);
      if (approxBytes > LIMITS.MAX_PDF_BYTES) {
        return { ok: false, code: 413, message: `PDF "${name}" exceeds the 2 MB limit.` };
      }
      out.push({ kind: 'pdf', name, mimeType: 'application/pdf', data });
    } else if (kind === 'text') {
      if (typeof item.text !== 'string') {
        return { ok: false, code: 400, message: 'Invalid text attachment content.' };
      }
      if (item.text.length > LIMITS.MAX_TEXT_ATTACHMENT_CHARS) {
        return { ok: false, code: 413, message: `Text file "${name}" exceeds the 80,000 character limit.` };
      }
      totalTextChars += item.text.length;
      if (totalTextChars > LIMITS.MAX_TOTAL_ATTACHMENT_CHARS) {
        return { ok: false, code: 413, message: 'Combined text attachments exceed 120,000 characters.' };
      }
      out.push({ kind: 'text', name, mimeType: mimeType || 'text/plain', text: item.text });
    } else {
      return { ok: false, code: 400, message: 'Unsupported attachment type.' };
    }
  }
  return { ok: true, attachments: out };
}

/** Strictly validate optional BYOK-only model generation parameters. */
function sanitizeChatParams(raw, allow = false) {
  if (!allow || !raw || typeof raw !== 'object') return null;
  const out = {};
  if (raw.temperature !== undefined && raw.temperature !== '' && raw.temperature !== null) {
    const t = Number(raw.temperature);
    if (Number.isFinite(t) && t >= 0 && t <= 2) out.temperature = Math.round(t * 100) / 100;
  }
  if (raw.topP !== undefined && raw.topP !== '' && raw.topP !== null) {
    const p = Number(raw.topP);
    if (Number.isFinite(p) && p >= 0 && p <= 1) out.topP = Math.round(p * 100) / 100;
  }
  if (raw.maxTokens !== undefined && raw.maxTokens !== '' && raw.maxTokens !== null) {
    const m = Number(raw.maxTokens);
    if (Number.isFinite(m) && m >= 64 && m <= 16384) out.maxTokens = Math.floor(m);
  }
  if (typeof raw.reasoningEffort === 'string') {
    const eff = raw.reasoningEffort.trim().toLowerCase();
    if (['low', 'medium', 'high'].includes(eff)) out.reasoningEffort = eff;
  }
  return Object.keys(out).length ? out : null;
}

/** Validate {model, messages} from a chat request. Returns {ok, model, cleanedMessages, chatOptions, chatParams} or {ok:false, code, message}. */
function validateChatRequest(body, optsOverride = {}) {
  const { model, messages } = body || {};
  const allowCustomOpenRouter = !!optsOverride.allowCustomOpenRouter;
  const allowCustomEndpoint = !!optsOverride.allowCustomEndpoint;

  if (!model || typeof model !== 'string' || model.length > LIMITS.MAX_MODEL_LENGTH) {
    return { ok: false, code: 400, message: 'Invalid model parameter' };
  }
  if (!LIMITS.MODEL_PATTERN.test(model) || model.includes('..') || model.includes('//')) {
    return { ok: false, code: 400, message: 'Invalid model parameter' };
  }
  const modelSegment = model.split('/')[1] || '';
  if (!LIMITS.MODEL_SEGMENT_PATTERN.test(modelSegment)) {
    return { ok: false, code: 400, message: 'Invalid model parameter' };
  }
  const isCustomEndpoint = allowCustomEndpoint && isValidCustomEndpointModel(model);
  const isCustomOpenRouter = !isCustomEndpoint && allowCustomOpenRouter && !ALLOWED_MODEL_IDS.has(model) && isValidCustomOpenRouterModelId(model);
  if (!isCustomEndpoint && !isCustomOpenRouter && !LIMITS.ALLOWED_PROVIDERS.some((p) => model.startsWith(p))) {
    return { ok: false, code: 400, message: 'Invalid model provider' };
  }
  // Always enforce exact curated model allowlist unless caller supplies an explicit
  // BYOK key for custom OpenRouter or a custom OpenAI-compatible HTTPS endpoint.
  const strictCatalog = optsOverride.strictCatalog !== undefined ? !!optsOverride.strictCatalog : (!isCustomOpenRouter && !isCustomEndpoint);
  if (strictCatalog && !ALLOWED_MODEL_IDS.has(model)) {
    return { ok: false, code: 403, message: 'Model is not enabled for this deployment' };
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    return { ok: false, code: 400, message: 'Invalid messages parameter' };
  }
  if (messages.length > LIMITS.MAX_MESSAGES) {
    return { ok: false, code: 413, message: 'Too many messages in request' };
  }

  let total = 0;
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object' ||
        !['system', 'user', 'assistant'].includes(msg.role) ||
        typeof msg.content !== 'string') {
      return { ok: false, code: 400, message: 'Invalid message format' };
    }
    total += msg.content.length;
    if (msg.content.length > LIMITS.MAX_MESSAGE_CHARS) {
      return { ok: false, code: 413, message: 'Message too long' };
    }
  }
  if (total > LIMITS.MAX_TOTAL_CHARS) {
    return { ok: false, code: 413, message: 'Conversation too large' };
  }

  const cleanedMessages = messages.map(({ role, content }) => ({ role, content }));

  /**
   * Optional per-message composer options (v1.0.3 B3/B4). Strictly coerced to
   * booleans — no free-form pass-through: an `options` object from the client
   * can only ever widen to web-search grounding / extended thinking, which the
   * provider layer additionally re-gates per model family. Absent/invalid
   * fields default to false (cost-free behavior identical to pre-1.0.3).
   */
  const opts = body && body.options;
  const chatOptions = {
    webSearch: !!(opts && opts.webSearch === true),
    thinking: !!(opts && opts.thinking === true),
  };
  const attCheck = validateAttachments(body && body.attachments, !!optsOverride.hasByokKey);
  if (!attCheck.ok) {
    return { ok: false, code: attCheck.code, message: attCheck.message };
  }
  const chatParams = sanitizeChatParams(body && body.params, !!optsOverride.hasByokKey);

  return { ok: true, model, cleanedMessages, chatOptions, chatParams, attachments: attCheck.attachments };
}

/**
 * Tier-1 in-memory fixed-window rate limiter.
 * NOTE (serverless): state is per-warm-instance and resets on cold start.
 * Documented limitation of the zero-cost tier.
 */
class MemoryRateLimiter {
  constructor({ windowMs = LIMITS.CHAT_WINDOW_MS, max = LIMITS.CHAT_MAX_REQUESTS } = {}) {
    this.windowMs = windowMs;
    this.max = max;
    this.hits = new Map(); // key -> { count, windowStart }
  }

  check(key, maxOverride) {
    const max = maxOverride || this.max;
    this._sweep();
    const now = Date.now();
    let entry = this.hits.get(key);
    if (!entry || now - entry.windowStart >= this.windowMs) {
      entry = { count: 0, windowStart: now };
      this.hits.set(key, entry);
      if (this.hits.size > LIMITS.MAX_TRACKED_IDENTITIES) this._evictOldest();
    }
    entry.count += 1;
    const allowed = entry.count <= max;
    const retryAfterSec = allowed ? 0 : Math.ceil((entry.windowStart + this.windowMs - now) / 1000);
    return { allowed, retryAfterSec, remaining: Math.max(0, max - entry.count) };
  }

  _sweep() {
    const now = Date.now();
    for (const [k, v] of this.hits) {
      if (now - v.windowStart >= this.windowMs) this.hits.delete(k);
    }
  }

  _evictOldest() {
    let oldestKey = null, oldestStart = Infinity;
    for (const [k, v] of this.hits) {
      if (v.windowStart < oldestStart) { oldestStart = v.windowStart; oldestKey = k; }
    }
    if (oldestKey) this.hits.delete(oldestKey);
  }
}

/** Identity for rate limiting: prefer uid; fall back to hashed client IP (never stored raw). */
function identityKey(uid, ip) {
  if (uid) return `u:${uid}`;
  return `i:${crypto.createHash('sha256').update(String(ip || 'unknown')).digest('hex').slice(0, 24)}`;
}

/** Best-effort client IP.
 *  Trust forwarding headers ONLY behind a verified proxy (Vercel sets
 *  process.env.VERCEL === '1', or self-hosters opt in via TRUST_PROXY=1).
 *  On direct self-hosted Express without TRUST_PROXY, callers cannot spoof
 *  X-Forwarded-For to bypass IP-scoped guest limits. */
function clientIp(req) {
  const trustProxy = process.env.VERCEL === '1' || process.env.TRUST_PROXY === '1';
  if (trustProxy) {
    const vFwd = req.headers['x-vercel-forwarded-for'];
    if (typeof vFwd === 'string' && vFwd.length) return vFwd.split(',')[0].trim();
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
    if (req.headers['x-real-ip']) return String(req.headers['x-real-ip']).trim();
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

/** Abort signal that fires after `ms` (upstream hang guard). */
function upstreamTimeout(ms = LIMITS.UPSTREAM_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  if (typeof t.unref === 'function') t.unref();
  return ctrl.signal;
}

/** Uniform, sanitized SSE error envelope. NEVER include upstream/provider details.
 *  `code` lets the client show an actionable, status-specific message. */
function sseError(res, userMessage, code = 'server_error') {
  if (res.writableEnded) return;
  res.write(`event: error\ndata: ${JSON.stringify({ code, message: userMessage })}\n\n`);
}

/** Map an upstream HTTP status to a safe, actionable SSE error. */
function providerStatusError(res, provider, status, { isByok = false } = {}) {
  const map = isByok ? {
    401: ['auth_failed', 'Your personal API key was rejected by the provider. Check it in Settings → API Keys (BYOK).'],
    403: ['auth_failed', 'Your personal API key lacks access or credits for this model.'],
    404: ['model_unavailable', 'This model is not available on the provider right now. Check the model ID or pick another model.'],
    429: ['rate_limited', 'Rate limit reached on your API key. Wait a moment or pick another model.'],
  } : {
    401: ['auth_failed', 'The AI provider rejected the API key. If this is an OpenRouter model, set/refresh OPENROUTER_API_KEY in Vercel → Settings → Environment Variables, then redeploy.'],
    403: ['auth_failed', 'The provider rejected the request — the API key may lack access or credits.'],
    404: ['model_unavailable', 'This model is not available on the provider right now (free catalogs rotate). Try another model.'],
    429: ['rate_limited', 'Rate limit reached for this model. Wait a moment or pick another model.'],
  };
  const [code, message] = map[status] || ['upstream_error', `The AI provider returned an error (HTTP ${status || 'network failure'}). Please try again.`];
  logProviderError(provider, status, 'mapped to ' + code);
  sseError(res, message, code);
}

/** Log provider/upstream failures with truncation (full bodies never reach the client). */
function logProviderError(scope, status, bodyText) {
  const snippet = String(bodyText || '').replace(/[\r\n]+/g, ' ').slice(0, 500);
  console.error(`[chat:${scope}] upstream ${status || 'network-failure'}: ${snippet}`);
}

/**
 * Verify that the decoded token is allowed to chat.
 * Enforces email verification for email/password accounts.
 * Google and anonymous/guest users are exempt.
 * Returns { allowed: true } or { allowed: false, code: number, error: string }
 */
function verifyUserEmailStatus(decodedToken) {
  if (!decodedToken || typeof decodedToken !== 'object') {
    return { allowed: false, code: 401, error: 'Unauthorized: No token provided.' };
  }
  const provider = decodedToken.firebase && decodedToken.firebase.sign_in_provider;
  if (provider === 'password' && !decodedToken.email_verified) {
    return {
      allowed: false,
      code: 403,
      error: 'Email verification required. Please verify your email before chatting.'
    };
  }
  return { allowed: true };
}

function resolveRateLimitTarget(opts = {}) {
  const paid = opts.paidMode !== undefined ? !!opts.paidMode : isPaidMode();
  const key = opts.isAnonymous
    ? identityKey(opts.ip && opts.ip !== 'unknown' ? null : opts.uid, opts.ip)
    : identityKey(opts.uid, opts.ip);
  const baseMax = opts.isAnonymous
    ? (paid ? LIMITS.PAID_GUEST_MAX_REQUESTS : LIMITS.GUEST_MAX_REQUESTS)
    : LIMITS.CHAT_MAX_REQUESTS;
  const max = opts.hasByokKey ? Math.max(baseMax, LIMITS.BYOK_MAX_REQUESTS) : baseMax;
  const windowSec = Math.ceil(LIMITS.CHAT_WINDOW_MS / 1000);
  const bucket = Math.floor(Date.now() / LIMITS.CHAT_WINDOW_MS);
  const retryAfterSec = Math.max(1, windowSec - (Math.floor(Date.now() / 1000) % windowSec));
  return { key, max, windowSec, bucket, retryAfterSec };
}

/** Enforce a stricter IP-scoped cap for anonymous users (fixing the prior
 *  !uid && isAnonymous bug where anonymous Firebase UIDs bypassed guest limits).
 *  In PAID_MODE=true, anonymous guests get tighter limits and cannot abuse paid endpoints. */
function checkChatLimit(limiter, opts) {
  const { key, max } = resolveRateLimitTarget(opts);
  return limiter.check(key, max);
}

/** Distributed fixed-window rate limiter:
 *  1) Upstash Redis REST API (fastest when configured),
 *  2) Firebase Admin Firestore `_rateLimits` collection (cold-start-proof, zero extra accounts,
 *     locked out from client DevTools by `firestore.rules`),
 *  3) Transparent fallback to per-instance `MemoryRateLimiter`. */
async function checkDistributedRateLimit(memoryLimiter, opts = {}) {
  const { key, max, windowSec, bucket, retryAfterSec } = resolveRateLimitTarget(opts);
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (redisUrl && redisToken) {
    const redisKey = `abot:rl:${bucket}:${key}`;
    let timer;
    try {
      const ctrl = new AbortController();
      timer = setTimeout(() => ctrl.abort(), 1500);
      const resp = await fetch(`${redisUrl.replace(/\/+$/, '')}/pipeline`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          Authorization: `Bearer ${redisToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['INCR', redisKey],
          ['EXPIRE', redisKey, windowSec + 10],
        ]),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const count = Number(data?.[0]?.result || 1);
      const allowed = count <= max;
      return { allowed, retryAfterSec: allowed ? 0 : retryAfterSec, remaining: Math.max(0, max - count) };
    } catch {
      // Fall through cleanly to Firestore or in-memory limiter
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const db = opts.firestore;
  if (db && typeof db.collection === 'function' && typeof db.runTransaction === 'function') {
    const docId = `${bucket}_${key.replace(/[^a-zA-Z0-9:_-]/g, '_')}`;
    const docRef = db.collection('_rateLimits').doc(docId);
    let timer;
    try {
      const count = await Promise.race([
        db.runTransaction(async (tx) => {
          const snap = await tx.get(docRef);
          const prev = snap && snap.exists ? Number((snap.data() || {}).count || 0) : 0;
          const next = prev + 1;
          tx.set(docRef, {
            count: next,
            windowBucket: bucket,
            expiresAt: new Date((bucket + 1) * LIMITS.CHAT_WINDOW_MS + 60000),
          }, { merge: true });
          return next;
        }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Firestore rate-limit timeout')), 1800);
          if (typeof timer.unref === 'function') timer.unref();
        }),
      ]);
      const allowed = count <= max;
      return { allowed, retryAfterSec: allowed ? 0 : retryAfterSec, remaining: Math.max(0, max - count) };
    } catch {
      return checkChatLimit(memoryLimiter, opts);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return checkChatLimit(memoryLimiter, opts);
}

/** Enforce paid-mode restrictions on anonymous guests without touching free-tier behavior. */
function enforcePaidGuestPolicy({ isAnonymous, model, chatOptions, paidMode = isPaidMode(), hasByokKey = false }) {
  if (!paidMode || !isAnonymous || hasByokKey) {
    return { allowed: true, model, chatOptions };
  }
  const isFreeModel = model.endsWith(':free') || model === 'openrouter/free';
  if (!isFreeModel) {
    return {
      allowed: false,
      code: 403,
      error: 'Guest access is limited to free models in production. Please sign in to use paid models.',
    };
  }
  return {
    allowed: true,
    model,
    chatOptions: { webSearch: false, thinking: !!chatOptions?.thinking },
  };
}

function getMaxOutputTokens() {
  const n = Number(process.env.MAX_OUTPUT_TOKENS);
  return Number.isFinite(n) && n >= 256 && n <= 32768 ? Math.floor(n) : LIMITS.MAX_OUTPUT_TOKENS;
}

module.exports = {
  LIMITS,
  ALLOWED_MODEL_IDS,
  BYOK_PROVIDERS,
  isPaidMode,
  getMaxOutputTokens,
  sanitizeProviderKey,
  sanitizeByokProvider,
  resolveCatalogProvider,
  isValidCustomOpenRouterModelId,
  isValidCustomEndpointModel,
  isPrivateOrReservedIp,
  validateCustomBaseUrl,
  validateAttachments,
  sanitizeChatParams,
  validateChatRequest,
  verifyUserEmailStatus,
  MemoryRateLimiter,
  identityKey,
  clientIp,
  upstreamTimeout,
  sseError,
  providerStatusError,
  logProviderError,
  checkChatLimit,
  checkDistributedRateLimit,
  enforcePaidGuestPolicy,
};
