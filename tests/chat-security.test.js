'use strict';
/**
 * Security-core tests — run: node tests/chat-security.test.js
 * No framework needed (per repo constraint: keep tooling light).
 */
const assert = require('assert');
const sec = require('../lib/chat-security.js');
const V = sec.validateChatRequest;

// --- validation ---
let r = V({ model: 'groq/openai/gpt-oss-120b', messages: [{ role: 'user', content: 'hi' }] });
assert(r.ok && r.cleanedMessages.length === 1, 'valid request passes');

// OpenRouter :free tier & live catalog enforcement (always-on ALLOWED_MODEL_IDS)
assert(V({ model: 'google/gemma-4-26b-a4b-it:free', messages: [{ role: 'user', content: 'a' }] }).ok, 'gemma-4-26b-a4b accepted');
assert(V({ model: 'openrouter/free', messages: [{ role: 'user', content: 'a' }] }).ok, 'openrouter/free auto-router accepted');
assert(V({ model: 'groq/openai/gpt-oss-20b', messages: [{ role: 'user', content: 'a' }] }).ok, 'groq nested-org model accepted');
assert(V({ model: 'groq/qwen/qwen3.8-27b', messages: [{ role: 'user', content: 'a' }] }).ok, 'groq qwen3.8 accepted');
assert(V({ model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b', messages: [{ role: 'user', content: 'a' }] }).ok, 'nemotron-3.5-super-vl via nvidia accepted');
assert(V({ model: 'nvidia/z-ai/glm-5.3-flash', messages: [{ role: 'user', content: 'a' }] }).ok, 'nvidia/z-ai/glm-5.3-flash accepted');
assert(V({ model: 'nvidia/moonshotai/kimi-k3.1-pro', messages: [{ role: 'user', content: 'a' }] }).ok, 'nvidia/moonshotai/kimi-k3.1-pro accepted');
assert(V({ model: 'nvidia/thinkingmachines/inkling-2-mini', messages: [{ role: 'user', content: 'a' }] }).ok, 'nvidia/thinkingmachines/inkling-2-mini accepted');
assert(V({ model: 'google/gemini-3.8-flash', messages: [{ role: 'user', content: 'a' }] }).ok, 'google/gemini-3.8-flash accepted');
assert(!V({ model: 'google/../gemma:free', messages: [{ role: 'user', content: 'a' }] }).ok, 'traversal still blocked with :free');
assert(!V({ model: 'groq/m:free;rm-rf', messages: [{ role: 'user', content: 'a' }] }).ok, 'semicolon still blocked with :free');
assert(!V({ model: 'evilcorp/agent:free', messages: [{ role: 'user', content: 'a' }] }).ok, 'unknown org :free rejected');
assert(!V({ model: 'evil/x', messages: [{ role: 'user', content: 'a' }] }).ok, 'disallowed provider rejected');
assert(!V({ model: 'groq/x; rm -rf', messages: [{ role: 'user', content: 'a' }] }).ok, 'shell metachars rejected');
assert(!V({ model: 'google/../secret', messages: [{ role: 'user', content: 'a' }] }).ok, 'path traversal rejected');
assert(!V({ model: 'google//x', messages: [{ role: 'user', content: 'a' }] }).ok, 'empty segment rejected');
assert(!V({ model: 'google/', messages: [{ role: 'user', content: 'a' }] }).ok, 'missing segment rejected');
assert(!V({ model: 'x'.repeat(201), messages: [{ role: 'user', content: 'a' }] }).ok, 'model length cap');
assert(V({ model: 'groq/llama-3.1-8b-instant', messages: [{ role: 'user', content: 'a' }] }).code === 403, 'unlisted model rejected even when PAID_MODE is off');

assert(!V({ model: 'groq/openai/gpt-oss-120b', messages: Array(41).fill({ role: 'user', content: 'a'.repeat(100) }) }).ok, 'message count cap');
assert(V({ model: 'groq/openai/gpt-oss-120b', messages: Array(40).fill({ role: 'user', content: 'a'.repeat(100) }) }).ok, '40 messages allowed');
assert(!V({ model: 'groq/openai/gpt-oss-120b', messages: [{ role: 'user', content: 'a'.repeat(8001) }] }).ok, 'per-message char cap');
assert(V({ model: 'groq/openai/gpt-oss-120b', messages: [{ role: 'user', content: 'a'.repeat(8000) }] }).ok, '8000 chars allowed');

r = V({ model: 'groq/openai/gpt-oss-120b', messages: [{ role: 'user', content: 'hi', evil: '<script>' }] });
assert(!('evil' in r.cleanedMessages[0]), 'extra fields stripped');

assert(!V({ model: 'groq/openai/gpt-oss-120b', messages: [{ role: 'tool', content: 'x' }] }).ok, 'bad role rejected');
assert(!V({ model: 'groq/openai/gpt-oss-120b', messages: [{ role: 'user', content: 42 }] }).ok, 'non-string content rejected');
assert(!V(null).ok, 'null body rejected');

// --- composer options (v1.0.3 B3/B4): strict boolean coercion, no pass-through ---
r = V({ model: 'groq/openai/gpt-oss-120b', messages: [{ role: 'user', content: 'a' }], options: { webSearch: true, thinking: true } });
assert(r.ok && r.chatOptions.webSearch === true && r.chatOptions.thinking === true, 'valid options pass through as booleans');

r = V({ model: 'groq/openai/gpt-oss-120b', messages: [{ role: 'user', content: 'a' }], options: { webSearch: 'yes', thinking: 1 } });
assert(r.ok && r.chatOptions.webSearch === false && r.chatOptions.thinking === false, 'non-strict-true values coerce to false');

r = V({ model: 'groq/openai/gpt-oss-120b', messages: [{ role: 'user', content: 'a' }], options: { webSearch: true, injected: '<script>' } });
assert(r.ok && !('injected' in r.chatOptions) && Object.keys(r.chatOptions).length === 2, 'unknown option keys stripped');

r = V({ model: 'groq/openai/gpt-oss-120b', messages: [{ role: 'user', content: 'a' }], options: 'delete-everything' });
assert(r.ok && r.chatOptions.webSearch === false && r.chatOptions.thinking === false, 'non-object options ignored safely');

r = V({ model: 'groq/openai/gpt-oss-120b', messages: [{ role: 'user', content: 'a' }] });
assert(r.ok && r.chatOptions.webSearch === false && r.chatOptions.thinking === false, 'absent options default to false');

// --- rate limiter ---
const L = new sec.MemoryRateLimiter({ windowMs: 1000, max: 3 });
assert(L.check('a').allowed && L.check('a').allowed && L.check('a').allowed, '3 allowed');
const blocked = L.check('a');
assert(!blocked.allowed && blocked.retryAfterSec > 0, '4th blocked with Retry-After');
assert(L.check('b').allowed, 'independent keys');

// --- identity ---
assert(sec.identityKey('uid1', '1.2.3.4') === 'u:uid1', 'uid identity');
assert(sec.identityKey(null, '1.2.3.4').startsWith('i:'), 'ip hashed');
assert(sec.identityKey(null, '1.2.3.4') !== sec.identityKey(null, '5.6.7.8'), 'distinct IPs distinct keys');

// --- email verification (H1) ---
const E = sec.verifyUserEmailStatus;
assert(E(null).allowed === false && E(null).code === 401, 'null token blocked 401');
assert(E(undefined).allowed === false && E(undefined).code === 401, 'undefined token blocked 401');

const unverifiedPass = { uid: 'u1', firebase: { sign_in_provider: 'password' }, email_verified: false };
const verifiedPass = { uid: 'u2', firebase: { sign_in_provider: 'password' }, email_verified: true };
const unverifiedCheck = E(unverifiedPass);
assert(!unverifiedCheck.allowed && unverifiedCheck.code === 403, 'unverified password user blocked 403');
assert(unverifiedCheck.error.includes('Email verification required'), 'clear email verification error message');
assert(E(verifiedPass).allowed === true, 'verified password user allowed');

const googleUser = { uid: 'u3', firebase: { sign_in_provider: 'google.com' }, email_verified: false };
assert(E(googleUser).allowed === true, 'google user allowed');
const anonUser = { uid: 'u4', firebase: { sign_in_provider: 'anonymous' } };
assert(E(anonUser).allowed === true, 'anonymous guest user allowed');

// --- v2.0.16 regression: API-surface drift guard ---
// api/chat.js + server.js destructure these names from the lib; if the lib
// loses one (sandbox resets have done exactly this), production 500s with
// "X is not a function" on every provider error. Verify presence + behavior.
const REQUIRED_API = ['validateChatRequest', 'verifyUserEmailStatus', 'sanitizeProviderKey', 'sanitizeByokProvider', 'resolveCatalogProvider', 'isValidCustomOpenRouterModelId', 'isValidCustomEndpointModel', 'isPrivateOrReservedIp', 'validateCustomBaseUrl', 'validateAttachments', 'sanitizeChatParams', 'BYOK_PROVIDERS', 'MemoryRateLimiter', 'identityKey', 'clientIp', 'upstreamTimeout', 'sseError', 'providerStatusError', 'logProviderError', 'checkChatLimit', 'checkDistributedRateLimit', 'enforcePaidGuestPolicy', 'LIMITS', 'ALLOWED_MODEL_IDS'];
for (const name of REQUIRED_API) {
  assert(sec[name] !== undefined, `lib export drift: ${name} missing`);
}

// --- Paid-mode strict catalog & guest caps (3.0.1) ---
assert(V({ model: 'openai/gpt-5-exp', messages: [{ role: 'user', content: 'a' }], }, { paidMode: true }).code === 403, 'paidMode rejects unapproved flagship model ID');
assert(V({ model: 'google/gemini-3.8-flash', messages: [{ role: 'user', content: 'a' }], }, { paidMode: true }).ok, 'paidMode accepts approved catalog model');
assert(sec.enforcePaidGuestPolicy({ isAnonymous: true, model: 'google/gemini-3.8-flash', chatOptions: { webSearch: true }, paidMode: true }).code === 403, 'paidMode blocks guest on non-free model');
assert(sec.enforcePaidGuestPolicy({ isAnonymous: true, model: 'openrouter/free', chatOptions: { webSearch: true, thinking: true }, paidMode: true }).chatOptions.webSearch === false, 'paidMode disables guest webSearch');
{
  const guestLimiter = new sec.MemoryRateLimiter({ windowMs: 1000, max: 30 });
  for (let i = 0; i < sec.LIMITS.GUEST_MAX_REQUESTS; i++) {
    assert(sec.checkChatLimit(guestLimiter, { uid: `anon-${i}`, isAnonymous: true, ip: '9.9.9.9', paidMode: false }).allowed, 'guest allowed up to GUEST_MAX_REQUESTS by IP even across rotating UIDs');
  }
  assert(!sec.checkChatLimit(guestLimiter, { uid: 'anon-over', isAnonymous: true, ip: '9.9.9.9', paidMode: false }).allowed, 'guest over GUEST_MAX_REQUESTS across rotating UIDs blocked by IP');
}
// Option B distributed Firestore fallback across cold-start MemoryLimiter instances
(async () => {
  const store = new Map();
  const fakeFirestore = {
    collection: (col) => ({
      doc: (id) => ({ _path: `${col}/${id}` }),
    }),
    runTransaction: async (fn) => {
      const tx = {
        get: async (ref) => ({ exists: store.has(ref._path), data: () => store.get(ref._path) }),
        set: (ref, val) => { store.set(ref._path, val); },
      };
      return await fn(tx);
    },
  };
  for (let i = 0; i < sec.LIMITS.GUEST_MAX_REQUESTS; i++) {
    const coldLimiter = new sec.MemoryRateLimiter({ windowMs: 1000, max: 30 });
    const res = await sec.checkDistributedRateLimit(coldLimiter, { uid: `anon-${i}`, isAnonymous: true, ip: '7.7.7.7', paidMode: false, firestore: fakeFirestore });
    assert(res.allowed, `cold-start guest ${i + 1} allowed via shared Firestore bucket`);
  }
  const coldBlocked = await sec.checkDistributedRateLimit(new sec.MemoryRateLimiter(), { uid: 'anon-new', isAnonymous: true, ip: '7.7.7.7', paidMode: false, firestore: fakeFirestore });
  assert(!coldBlocked.allowed && coldBlocked.retryAfterSec > 0, 'cold-start guest blocked once shared Firestore IP cap reached');

  // --- BYOK validation, routing, error messaging & key check (3.3.6) ---
  assert(sec.sanitizeProviderKey(undefined).present === false && sec.sanitizeProviderKey(undefined).ok, 'missing BYOK header is ok');
  assert(sec.sanitizeProviderKey('').present === false && sec.sanitizeProviderKey('').ok, 'empty BYOK header treated as absent');
  assert(!sec.sanitizeProviderKey('short').ok, 'too-short BYOK key rejected');
  assert(!sec.sanitizeProviderKey('bad key with spaces').ok, 'BYOK key with whitespace rejected');
  assert(sec.sanitizeProviderKey('gsk_validKey1234567890').ok && sec.sanitizeProviderKey('gsk_validKey1234567890').key === 'gsk_validKey1234567890', 'valid BYOK key accepted');
  assert(sec.sanitizeByokProvider('OpenRouter') === 'openrouter' && sec.sanitizeByokProvider('evil') === '', 'provider sanitizer allowlists 4 providers');
  assert(sec.resolveCatalogProvider('google/gemma-4-31b-it:free') === 'openrouter', ':free catalog model resolves to openrouter');
  assert(sec.resolveCatalogProvider('google/gemini-3.8-flash') === 'google', 'gemini catalog model resolves to google');

  assert(!V({ model: 'anthropic/claude-sonnet-4', messages: [{ role: 'user', content: 'hi' }] }).ok, 'custom OpenRouter model rejected without OpenRouter BYOK');
  assert(V({ model: 'anthropic/claude-sonnet-4', messages: [{ role: 'user', content: 'hi' }] }, { allowCustomOpenRouter: true }).ok, 'custom OpenRouter model allowed with OpenRouter BYOK');
  assert(!V({ model: 'anthropic/../secret', messages: [{ role: 'user', content: 'hi' }] }, { allowCustomOpenRouter: true }).ok, 'custom OpenRouter model still blocks traversal');
  assert(!V({ model: 'org/a/b', messages: [{ role: 'user', content: 'hi' }] }, { allowCustomOpenRouter: true }).ok, 'custom OpenRouter model blocks multi-slash IDs');
  assert(sec.enforcePaidGuestPolicy({ isAnonymous: true, model: 'google/gemini-3.8-flash', chatOptions: { webSearch: true }, paidMode: true, hasByokKey: true }).allowed, 'guest with BYOK key bypasses paid-mode server-spend block');
  {
    const prov = require('../lib/chat-providers.js');
    const customOr = prov.buildOpenAICompatPayload({ leg: 'openrouter', upstreamModel: 'openai/gpt-4o', messages: [], chatOptions: { webSearch: true, thinking: false }, maxOutputTokens: 4096, isOpenRouterFree: false, allowOnlineSuffix: false });
    assert(customOr.model === 'openai/gpt-4o', 'custom OpenRouter model does not append :online when server-side search handles grounding');
    let byokErrOut = '';
    sec.providerStatusError({ get writableEnded() { return false; }, write(c) { byokErrOut += c; return true; } }, 'groq', 401, { isByok: true });
    assert(byokErrOut.includes('personal API key'), 'BYOK 401 error message references personal API key');
    const badProv = await prov.testProviderKey({ provider: 'unknown', apiKey: 'sk-test1234567890' });
    assert(!badProv.ok && badProv.status === 400, 'testProviderKey rejects unsupported provider');

    // --- 5th custom OpenAI-compatible provider & SSRF guards (3.3.8) ---
    assert(sec.sanitizeByokProvider('custom') === 'custom', 'provider sanitizer allows custom');
    assert(sec.validateCustomBaseUrl('https://api.deepseek.com/v1/chat/completions/').url === 'https://api.deepseek.com/v1', 'custom base URL normalizes trailing /chat/completions');
    for (const badUrl of [
      'http://api.deepseek.com/v1',
      'https://localhost/v1',
      'https://127.0.0.1/v1',
      'https://169.254.169.254/latest',
      'https://10.0.0.1/v1',
      'https://192.168.1.5/v1',
      'https://100.100.100.200/v1',
      'https://[::1]/v1',
      'https://user:pass@api.deepseek.com/v1',
      'https://api.deepseek.com/v1?x=1',
      'https://2130706433/v1',
    ]) {
      assert(!sec.validateCustomBaseUrl(badUrl).ok, `SSRF guard blocks ${badUrl}`);
    }
    assert(sec.isPrivateOrReservedIp('::ffff:127.0.0.1'), 'IPv4-mapped loopback IP blocked');
    assert(!V({ model: 'custom/deepseek-chat', messages: [{ role: 'user', content: 'hi' }] }).ok, 'custom endpoint model blocked without allowCustomEndpoint');
    assert(V({ model: 'custom/deepseek-chat', messages: [{ role: 'user', content: 'hi' }] }, { allowCustomEndpoint: true }).ok, 'custom endpoint model accepted with allowCustomEndpoint');
    assert(V({ model: 'custom/deepseek-ai/DeepSeek-V3', messages: [{ role: 'user', content: 'hi' }] }, { allowCustomEndpoint: true }).ok, 'custom endpoint nested model ID accepted');
    assert(!V({ model: 'custom/../secret', messages: [{ role: 'user', content: 'hi' }] }, { allowCustomEndpoint: true }).ok, 'custom endpoint blocks path traversal');
    const ssrfProbe = await prov.testProviderKey({ provider: 'custom', apiKey: 'sk-test1234567890', customBaseUrl: 'https://127.0.0.1/v1' });
    assert(!ssrfProbe.ok && ssrfProbe.status === 400, 'testProviderKey blocks loopback custom endpoint');

    // --- 3.4.3: BYOK-only params, multi-custom provider prefix, listModels SSRF guard ---
    assert(sec.sanitizeChatParams({ temperature: 0.7, maxTokens: 4096 }, false) === null, 'params stripped without BYOK key');
    const okParams = sec.sanitizeChatParams({ temperature: 0.7, topP: 0.9, maxTokens: 4096, reasoningEffort: 'high' }, true);
    assert(okParams && okParams.temperature === 0.7 && okParams.topP === 0.9 && okParams.maxTokens === 4096 && okParams.reasoningEffort === 'high', 'valid BYOK params accepted');
    assert(sec.sanitizeChatParams({ temperature: 9, topP: -1, maxTokens: 999999, reasoningEffort: 'max' }, true) === null, 'out-of-range params dropped safely');
    const reqNoByok = V({ model: 'groq/openai/gpt-oss-120b', messages: [{ role: 'user', content: 'hi' }], params: { maxTokens: 16000 } }, { hasByokKey: false });
    assert(reqNoByok.ok && reqNoByok.chatParams === null, 'validateChatRequest strips params without BYOK');
    assert(V({ model: 'custom/deepseek:deepseek-chat', messages: [{ role: 'user', content: 'hi' }] }, { allowCustomEndpoint: true }).ok, 'multi-custom provider prefix model ID accepted');
    const badList = await prov.listProviderModels({ provider: 'custom', apiKey: 'sk-test1234567890', customBaseUrl: 'https://169.254.169.254/v1' });
    assert(!badList.ok && badList.status === 400, 'listProviderModels blocks metadata endpoint');

    // --- 3.4.4: BYOK-only image, PDF & text attachments ---
    const sampleImg = { kind: 'image', name: 'pic.png', mimeType: 'image/png', data: 'iVBORw0KGgo=' };
    assert(sec.validateAttachments([sampleImg], false).code === 403, 'attachments hard-blocked with 403 without BYOK key');
    assert(sec.validateAttachments([sampleImg], true).ok, 'valid PNG attachment accepted with BYOK key');
    assert(!sec.validateAttachments([{ kind: 'image', name: 'x.svg', mimeType: 'image/svg+xml', data: 'PHN2Zz4=' }], true).ok, 'SVG image attachment rejected');
    assert(!sec.validateAttachments([sampleImg, sampleImg, sampleImg, sampleImg, sampleImg], true).ok, 'more than 4 attachments rejected');
    assert(sec.validateAttachments([{ kind: 'pdf', name: 'doc.pdf', mimeType: 'application/pdf', data: 'JVBERi0=' }], true).ok, 'valid PDF attachment accepted with BYOK key');
    assert(sec.validateAttachments([{ kind: 'text', name: '../notes.md', mimeType: 'text/markdown', text: '# Hello' }], true).attachments[0].name === '.._notes.md', 'attachment filename path separators scrubbed');
    const origAttMsgs = [{ role: 'user', content: 'Describe this' }];
    const mmMsgs = prov.applyAttachmentsToOpenAIMessages(origAttMsgs, [sampleImg]);
    assert(Array.isArray(mmMsgs[0].content) && mmMsgs[0].content[1].type === 'image_url' && typeof origAttMsgs[0].content === 'string', 'OpenAI attachment helper formats image_url without mutating input');
    const gAttPayload = prov.transformMessagesForGoogle([{ role: 'user', content: 'Summarize' }], {}, 2048, 'gemini-2.5-flash', null, [{ kind: 'pdf', name: 'doc.pdf', mimeType: 'application/pdf', data: 'JVBERi0=' }]);
    assert(gAttPayload.contents[0].parts.some((p) => p.inlineData && p.inlineData.mimeType === 'application/pdf'), 'Gemini attaches PDF inlineData part');
  }

  const brokenFirestore = { collection: () => ({ doc: () => ({}) }), runTransaction: async () => { throw new Error('offline'); } };
  const fallbackRes = await sec.checkDistributedRateLimit(new sec.MemoryRateLimiter(), { uid: 'u-ok', isAnonymous: false, ip: '8.8.8.8', firestore: brokenFirestore });
  assert(fallbackRes.allowed, 'broken Firestore falls back gracefully to in-memory limiter');
})().then(() => {
  console.log('ALL CHAT-SECURITY TESTS PASSED ✅');
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
// providerStatusError must write a code-tagged SSE envelope and stop silently on ended streams
{
  let written = '', ended = false;
  const fakeRes = {
    get writableEnded() { return ended; },
    write(chunk) { written += chunk; return true; },
  };
  sec.providerStatusError(fakeRes, 'groq', 404);
  assert(written.includes('event: error'), 'providerStatusError writes SSE event');
  assert(written.includes('model_unavailable'), '404 maps to model_unavailable');
  assert(written.includes('"code"'), 'envelope carries a machine code');
  ended = true;
  written = '';
  sec.providerStatusError(fakeRes, 'groq', 429);
  assert(written === '', 'ended stream is not written to');
}

// --- Provider router & thinking/search payload unit contracts (3.0.1+) ---
{
  const prov = require('../lib/chat-providers.js');
  const gPayload = prov.transformMessagesForGoogle(
    [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }],
    { webSearch: true, thinking: true },
    4096,
    'gemini-2.5-flash'
  );
  assert(gPayload.generationConfig && gPayload.generationConfig.maxOutputTokens === 4096, 'gemini nests maxOutputTokens in generationConfig');
  assert(gPayload.generationConfig.thinkingConfig && gPayload.generationConfig.thinkingConfig.includeThoughts === true && gPayload.generationConfig.thinkingConfig.thinkingBudget === 8192, 'gemini 2.5 uses thinkingBudget=8192');
  assert(Array.isArray(gPayload.tools) && gPayload.tools.length === 1 && gPayload.tools[0].google_search, 'gemini attaches google_search tool when no URL in prompt');

  const gUrlPayload = prov.transformMessagesForGoogle(
    [{ role: 'user', content: 'Summarize https://example.com/guide and latest docs' }],
    { webSearch: true, thinking: false },
    4096,
    'gemini-3.8-flash'
  );
  assert(Array.isArray(gUrlPayload.tools) && gUrlPayload.tools.some((t) => t.google_search) && gUrlPayload.tools.some((t) => t.url_context), 'gemini adds url_context tool alongside google_search when URL present');

  const g3On = prov.transformMessagesForGoogle([{ role: 'user', content: 'hi' }], { thinking: true }, 4096, 'gemini-3.8-flash');
  assert(g3On.generationConfig.thinkingConfig && g3On.generationConfig.thinkingConfig.thinkingLevel === 'HIGH' && !('thinkingBudget' in g3On.generationConfig.thinkingConfig), 'gemini 3.x/4.x uses thinkingLevel=HIGH without thinkingBudget');
  const g4Off = prov.transformMessagesForGoogle([{ role: 'user', content: 'hi' }], { thinking: false }, 4096, 'gemini-4-hydrogen');
  assert(g4Off.generationConfig.thinkingConfig && g4Off.generationConfig.thinkingConfig.includeThoughts === false && g4Off.generationConfig.thinkingConfig.thinkingLevel === 'LOW', 'gemini 4 uses thinkingLevel=LOW when off');

  const gEvents = prov.extractGeminiStreamEvents({
    candidates: [{
      content: { parts: [{ text: 'let me think', thought: true }, { text: 'final answer' }] },
      groundingMetadata: {
        webSearchQueries: ['gemini url context docs'],
        groundingChunks: [{ web: { title: 'Docs', uri: 'https://example.com/docs' } }, { web: { title: 'Bad', uri: 'javascript:alert(1)' } }],
      },
      urlContextMetadata: {
        urlMetadata: [{ retrievedUrl: 'https://example.com/guide' }],
      },
    }],
  });
  assert(gEvents[0].choices[0].delta.reasoning_content === 'let me think', 'gemini thought part normalizes to reasoning_content');
  assert(gEvents[1].choices[0].delta.content === 'final answer', 'gemini answer part normalizes to content');
  assert(Array.isArray(gEvents[2].abot_search_queries) && gEvents[2].abot_search_queries[0] === 'gemini url context docs', 'gemini extracts webSearchQueries');
  assert(gEvents[3].abot_sources.length === 2 && gEvents[3].abot_sources[0].url === 'https://example.com/docs' && gEvents[3].abot_sources[1].url === 'https://example.com/guide', 'gemini extracts both grounding and url_context sources cleanly');

  const groqPayload = prov.buildOpenAICompatPayload({ leg: 'groq', upstreamModel: 'openai/gpt-oss-120b', messages: [], chatOptions: { thinking: true }, maxOutputTokens: 8192, isOpenRouterFree: false });
  assert(groqPayload.include_reasoning === true && groqPayload.reasoning_effort === 'high' && !('reasoning_format' in groqPayload), 'groq gpt-oss avoids mutually exclusive reasoning_format');

  const qwenOn = prov.buildOpenAICompatPayload({ leg: 'groq', upstreamModel: 'qwen/qwen3.8-27b', messages: [], chatOptions: { thinking: true }, maxOutputTokens: 8192, isOpenRouterFree: false });
  assert(qwenOn.reasoning_effort === 'medium' && qwenOn.reasoning_format === 'parsed', 'groq qwen3.8 enables reasoning_effort=medium and parsed format when thinking is on');
  const qwenOff = prov.buildOpenAICompatPayload({ leg: 'groq', upstreamModel: 'qwen/qwen3.8-27b', messages: [], chatOptions: { thinking: false }, maxOutputTokens: 8192, isOpenRouterFree: false });
  assert(qwenOff.reasoning_effort === 'none' && qwenOff.reasoning_format === 'hidden', 'groq qwen3.8 sets reasoning_effort=none and hidden format when thinking is off');

  const nvPayload = prov.buildOpenAICompatPayload({ leg: 'nvidia', upstreamModel: 'nvidia/nemotron-3-ultra-550b-a55b', messages: [], chatOptions: { thinking: true }, maxOutputTokens: 8192, isOpenRouterFree: false });
  assert(nvPayload.chat_template_kwargs && nvPayload.chat_template_kwargs.enable_thinking === true, 'nvidia nemotron passes chat_template_kwargs.enable_thinking');

  const kimiPayload = prov.buildOpenAICompatPayload({ leg: 'nvidia', upstreamModel: 'moonshotai/kimi-k3.1-pro', messages: [], chatOptions: { thinking: true }, maxOutputTokens: 8192, isOpenRouterFree: false });
  assert(kimiPayload.chat_template_kwargs && kimiPayload.chat_template_kwargs.thinking === true, 'nvidia kimi passes chat_template_kwargs.thinking');

  const miniMaxPayload = prov.buildOpenAICompatPayload({ leg: 'nvidia', upstreamModel: 'minimaxai/minimax-m3.1-flash', messages: [], chatOptions: { thinking: true }, maxOutputTokens: 8192, isOpenRouterFree: false });
  assert(miniMaxPayload.chat_template_kwargs && miniMaxPayload.chat_template_kwargs.thinking_mode === 'enabled', 'nvidia minimax passes chat_template_kwargs.thinking_mode');

  assert(V({ model: 'z-ai/glm-5.3:free', messages: [{ role: 'user', content: 'a' }] }).ok, 'z-ai/glm-5.3:free accepted');
  assert(V({ model: 'prime-intellect/intellect-4:free', messages: [{ role: 'user', content: 'a' }] }).ok, 'prime-intellect/intellect-4:free accepted');
  assert(V({ model: 'particle-ai/particle-1:free', messages: [{ role: 'user', content: 'a' }] }).ok, 'particle-ai/particle-1:free accepted');
  assert(V({ model: 'nvidia/thinkingmachines/inkling-2-mini', messages: [{ role: 'user', content: 'a' }] }).ok, 'nvidia/thinkingmachines/inkling-2-mini accepted');
  assert(V({ model: 'google/gemini-3.7-flash', messages: [{ role: 'user', content: 'a' }] }).ok, 'google/gemini-3.7-flash accepted');
  assert(V({ model: 'google/gemini-2.5-flash-lite', messages: [{ role: 'user', content: 'a' }] }).code === 403, 'retired gemini-2.5-flash-lite rejected');
  assert(V({ model: 'nvidia/nvidia/nemotron-3-ultra-550b-a55b', messages: [{ role: 'user', content: 'a' }] }).code === 403, 'retired nemotron-3-ultra rejected');
  for (const freeId of ['z-ai/glm-5.3:free', 'liquid/lfm-3-1.7b:free', 'recursive/flint-v1.1:free']) {
    const pOff = prov.buildOpenAICompatPayload({ leg: 'openrouter', upstreamModel: freeId, messages: [], chatOptions: { thinking: false }, maxOutputTokens: 8192, isOpenRouterFree: true });
    assert(pOff.reasoning && pOff.reasoning.exclude === true && !('enabled' in pOff.reasoning), `${freeId} omits enabled:false to avoid HTTP 400`);
  }
  assert(V({ model: 'recursive/flint-v1.1:free', messages: [{ role: 'user', content: 'a' }] }).ok, 'recursive/flint-v1.1:free accepted');
  assert(V({ model: 'nvidia/qwen/qwen4-35b-a3b', messages: [{ role: 'user', content: 'a' }] }).ok, 'nvidia/qwen/qwen4-35b-a3b accepted');
  assert(V({ model: 'nvidia/thinkingmachines/inkling-2-small', messages: [{ role: 'user', content: 'a' }] }).ok, 'nvidia/thinkingmachines/inkling-2-small accepted');

  const inklingPayload = prov.buildOpenAICompatPayload({ leg: 'nvidia', upstreamModel: 'thinkingmachines/inkling-2-small', messages: [], chatOptions: { thinking: true }, maxOutputTokens: 8192, isOpenRouterFree: false });
  assert(inklingPayload.reasoning_effort === 'high', 'nvidia inkling-2-small uses reasoning_effort=high');

  const nvQwen4Payload = prov.buildOpenAICompatPayload({ leg: 'nvidia', upstreamModel: 'qwen/qwen4-35b-a3b', messages: [], chatOptions: { thinking: true }, maxOutputTokens: 8192, isOpenRouterFree: false });
  assert(nvQwen4Payload.chat_template_kwargs && nvQwen4Payload.chat_template_kwargs.enable_thinking === true, 'nvidia qwen4-35b-a3b passes chat_template_kwargs.enable_thinking');

  const orFreePayload = prov.buildOpenAICompatPayload({ leg: 'openrouter', upstreamModel: 'openrouter/free', messages: [], chatOptions: { webSearch: true, thinking: true }, maxOutputTokens: 8192, isOpenRouterFree: true });
  assert(orFreePayload.model === 'openrouter/free' && orFreePayload.reasoning && orFreePayload.reasoning.enabled === true, 'openrouter :free keeps free id and enables reasoning');

  const rssItems = prov.parseRssItems('<rss><channel><item><title>BTC &amp; ETH</title><link>http://www.bing.com/news/apiclick.aspx?url=https%3A%2F%2Fexample.com%2Fnews</link><description><![CDATA[Price <b>update</b>]]></description></item></channel></rss>');
  assert(rssItems.length === 1 && rssItems[0].title === 'BTC & ETH' && rssItems[0].url === 'https://example.com/news' && rssItems[0].snippet === 'Price update', 'RSS parser unwraps Bing redirect links and decodes entities');

  assert(prov.extractSearchQuery([{ role: 'user', content: 'can u write a simple story for a child' }]) === 'write a simple story for a child', 'extractSearchQuery strips conversational filler');

  const emptySearchMsgs = prov.injectWebContextIntoMessages([{ role: 'user', content: 'hi' }], [], 'latest news');
  assert(emptySearchMsgs[0].role === 'system' && emptySearchMsgs[0].content.includes('Today is ') && !emptySearchMsgs[0].content.includes('snippets'), 'empty web search supplies only live date without negative prompt noise');

  const origMsgs = [{ role: 'system', content: 'Base' }, { role: 'user', content: 'Latest Node LTS?' }];
  const groundedMsgs = prov.injectWebContextIntoMessages(
    origMsgs,
    [{ title: 'Node Releases', url: 'https://nodejs.org/en/about/previous-releases', snippet: 'Node 22 LTS' }],
    'Latest Node LTS?'
  );
  assert(groundedMsgs[0].role === 'system' && groundedMsgs[0].content.includes('Optional web results') && !groundedMsgs[0].content.includes('ABot:') && !groundedMsgs[0].content.includes('https://nodejs.org'), 'grounded system prompt stays minimal without negative instruction traps');
  assert(groundedMsgs[1].role === 'user' && groundedMsgs[1].content.includes('<web_search_results') && groundedMsgs[1].content.includes('[1] Node Releases') && groundedMsgs[1].content.includes('Latest Node LTS?'), 'grounded results attach right before latest user prompt');
  assert(!origMsgs[1].content.includes('<web_search_results'), 'original messages array is not mutated');

  // --- clientIp proxy-trust guard ---
  const prevVercel = process.env.VERCEL;
  const prevTrust = process.env.TRUST_PROXY;
  delete process.env.VERCEL;
  delete process.env.TRUST_PROXY;
  assert(sec.clientIp({ headers: { 'x-forwarded-for': '1.2.3.4' }, socket: { remoteAddress: '127.0.0.1' } }) === '127.0.0.1', 'untrusted proxy ignores spoofed X-Forwarded-For');
  process.env.TRUST_PROXY = '1';
  assert(sec.clientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }, socket: { remoteAddress: '127.0.0.1' } }) === '1.2.3.4', 'trusted proxy reads X-Forwarded-For');
  if (prevVercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = prevVercel;
  if (prevTrust === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = prevTrust;

  // --- MODEL_CONFIG <-> ALLOWED_MODEL_IDS drift guard ---
  const fs = require('fs');
  const path = require('path');
  const cfgSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'config.js'), 'utf8');
  const blockMatch = cfgSrc.match(/export const MODEL_CONFIG = \{([\s\S]*?)\n\};/);
  assert(blockMatch, 'MODEL_CONFIG block located in js/config.js');
  const cfgKeys = [...blockMatch[1].matchAll(/^\s*'([^']+)'\s*:/gm)].map((m) => m[1]);
  assert(cfgKeys.length > 0, 'MODEL_CONFIG contains model keys');
  const cfgSet = new Set(cfgKeys);
  for (const k of cfgSet) {
    assert(sec.ALLOWED_MODEL_IDS.has(k), `MODEL_CONFIG key missing from ALLOWED_MODEL_IDS: ${k}`);
  }
  for (const k of sec.ALLOWED_MODEL_IDS) {
    assert(cfgSet.has(k), `ALLOWED_MODEL_IDS key missing from MODEL_CONFIG: ${k}`);
  }

  // --- Feedback handler & GitHub Issue delivery (3.6.0) ---
  const fb = require('../lib/feedback.js');
  assert(!fb.validateFeedbackRequest(null).ok, 'feedback rejects null payload');
  assert(!fb.validateFeedbackRequest({ type: 'spam', details: 'hi' }).ok, 'feedback rejects invalid type');
  assert(!fb.validateFeedbackRequest({ type: 'error', details: '   ' }).ok, 'feedback rejects blank details');
  assert(!fb.validateFeedbackRequest({ type: 'suggestion', details: 'a'.repeat(fb.FEEDBACK_LIMITS.MAX_DETAILS_CHARS + 1) }).ok, 'feedback enforces max details length');
  const validFb = fb.validateFeedbackRequest({
    type: 'error',
    details: 'Crash with ghp_abcdefghijklmnopqrstuvwxyz123456 and user@example.com',
    includeDiag: true,
    diagnostics: { version: '3.6.0', theme: 'dark', viewport: '390x844', activeModel: 'groq/openai/gpt-oss-120b', engine: 'JS', browser: 'Chrome', extraLeak: 'drop-me' },
    errors: ['Bearer tokSecret123 on /api?token=abc'],
    secretChatHistory: 'never-include',
  });
  assert(validFb.ok && !('secretChatHistory' in validFb) && !('extraLeak' in validFb.diagnostics), 'feedback strips unknown fields');
  assert(!validFb.details.includes('ghp_abcdefghijklmnopqrstuvwxyz') && !validFb.details.includes('user@example.com'), 'feedback redacts GitHub PAT and email');
  assert(!validFb.errors[0].includes('tokSecret123') && !validFb.errors[0].includes('token=abc'), 'feedback redacts Bearer and query token');
  const issuePayload = fb.buildGitHubIssuePayload(validFb, { isAnonymous: true });
  assert(issuePayload.title.startsWith('[Error Log] ') && issuePayload.labels.includes('bug') && issuePayload.body.includes('Guest'), 'feedback formats GitHub bug issue payload');
  assert(!issuePayload.body.includes('never-include') && !issuePayload.body.includes('user@example.com'), 'feedback issue body omits private data');

  (async () => {
    const missingTok = await fb.submitGitHubIssue({ token: '', payload: issuePayload });
    assert(!missingTok.ok && missingTok.code === 503, 'feedback returns 503 when GITHUB_FEEDBACK_TOKEN is missing');

    const badRepo = await fb.submitGitHubIssue({ token: 'fake', repo: 'abustark/../evil', payload: issuePayload });
    assert(!badRepo.ok && badRepo.code === 500, 'feedback rejects invalid repo traversal');

    const okRes = await fb.submitGitHubIssue({
      token: 'fake-token',
      repo: 'abustark/abot',
      payload: issuePayload,
      fetchFn: async () => ({
        ok: true,
        json: async () => ({ number: 42, html_url: 'https://github.com/abustark/abot/issues/42' }),
      }),
    });
    assert(okRes.ok && okRes.issueNumber === 42 && !('html_url' in okRes), 'feedback returns issue number without exposing private repo URL');

    const errRes = await fb.submitGitHubIssue({
      token: 'fake-token',
      repo: 'abustark/abot',
      payload: issuePayload,
      fetchFn: async () => ({ ok: false, status: 401 }),
    });
    assert(!errRes.ok && errRes.code === 502 && !errRes.error.includes('401'), 'feedback masks upstream GitHub error status');
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
