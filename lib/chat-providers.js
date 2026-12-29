'use strict';
/**
 * Shared upstream AI provider router, streaming normalizer, Thinking payload builder,
 * and zero-cost Web Search grounding helper used by both api/chat.js and server.js.
 */

const dns = require('dns').promises;
const net = require('net');
const chatSecurity = require('./chat-security.js');

const {
  upstreamTimeout,
  sseError,
  providerStatusError,
  logProviderError,
  getMaxOutputTokens,
  isPrivateOrReservedIp,
  validateCustomBaseUrl,
} = chatSecurity;

const NVIDIA_THINKING_PREFIXES = [
  'nvidia/nemotron-',
  'z-ai/glm-',
  'qwen/qwen4-',
];

const ALWAYS_REASONING_NVIDIA = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';

/**
 * Normalizes user query for web search without extra AI calls.
 * Strips common conversational filler prefixes so queries target meaningful keywords.
 */
function extractSearchQuery(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i] && messages[i].role === 'user' && typeof messages[i].content === 'string') {
      const cleaned = messages[i].content
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^(?:hey|hi|hello|please|pls|can\s+(?:you|u)|could\s+(?:you|u)|would\s+(?:you|u)|will\s+(?:you|u))\b[\s,]+/i, '')
        .replace(/^(?:please|pls)\b[\s,]+/i, '')
        .trim();
      return (cleaned || messages[i].content.replace(/\s+/g, ' ').trim()).slice(0, 200);
    }
  }
  return '';
}

function isSafeHttpUrl(raw) {
  try {
    const u = new URL(String(raw || ''));
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function stripHtmlTags(html) {
  return String(html || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function unwrapSearchLink(rawUrl) {
  const cleaned = String(rawUrl || '').replace(/&amp;/g, '&').trim();
  if (!isSafeHttpUrl(cleaned)) return '';
  try {
    const u = new URL(cleaned);
    if (u.hostname.endsWith('bing.com') && u.pathname.includes('apiclick.aspx')) {
      const target = u.searchParams.get('url');
      if (isSafeHttpUrl(target)) return target;
    }
    return u.href;
  } catch {
    return '';
  }
}

function parseRssItems(xmlText, limit = 5) {
  const items = String(xmlText || '').match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const parsed = [];
  for (const itemXml of items) {
    if (parsed.length >= limit) break;
    const tagVal = (tag) => {
      const m = itemXml.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return m ? m[1] : '';
    };
    const title = stripHtmlTags(tagVal('title'));
    const url = unwrapSearchLink(stripHtmlTags(tagVal('link')));
    const snippet = stripHtmlTags(tagVal('description'));
    if (title && url) parsed.push({ title, url, snippet });
  }
  return parsed;
}

/**
 * Fetches live web grounding results for Groq, NVIDIA, and OpenRouter :free models.
 * Uses TAVILY_API_KEY when configured; otherwise combines zero-key live web/news RSS
 * and JSON endpoints (Bing Web RSS, Bing News RSS, Google News RSS, DDG Instant Answer,
 * Wikipedia Search API) with strict 3.5s timeouts.
 */
async function fetchWebSearchContext(query) {
  if (!query || query.length < 2) return [];
  const results = [];
  const seenUrls = new Set();

  const pushResult = (title, url, snippet) => {
    if (!title || !isSafeHttpUrl(url) || seenUrls.has(url)) return;
    seenUrls.add(url);
    results.push({
      title: String(title).slice(0, 140),
      url: String(url),
      snippet: String(snippet || '').slice(0, 320),
    });
  };

  const tavilyKey = process.env.TAVILY_API_KEY;
  if (tavilyKey) {
    try {
      const resp = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        signal: AbortSignal.timeout(4000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: tavilyKey,
          query,
          max_results: 5,
          search_depth: 'basic',
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        for (const item of data.results || []) {
          pushResult(item.title, item.url, item.content);
        }
        if (results.length > 0) return results.slice(0, 5);
      }
    } catch {
      // Fall through cleanly to zero-key public endpoints
    }
  }

  const enc = encodeURIComponent(query);
  const rssHeaders = { 'User-Agent': 'ABot/3.0 (https://abot-ai.vercel.app)' };
  const [bingWebRes, bingNewsRes, gNewsRes, ddgRes, wikiRes] = await Promise.allSettled([
    fetch(`https://www.bing.com/search?q=${enc}&format=rss`, {
      signal: AbortSignal.timeout(3500),
      headers: rssHeaders,
    }).then((r) => (r.ok ? r.text() : '')),
    fetch(`https://www.bing.com/news/search?q=${enc}&format=rss`, {
      signal: AbortSignal.timeout(3500),
      headers: rssHeaders,
    }).then((r) => (r.ok ? r.text() : '')),
    fetch(`https://news.google.com/rss/search?q=${enc}&hl=en-US&gl=US&ceid=US:en`, {
      signal: AbortSignal.timeout(3500),
      headers: rssHeaders,
    }).then((r) => (r.ok ? r.text() : '')),
    fetch(`https://api.duckduckgo.com/?q=${enc}&format=json&no_html=1&skip_disambig=1`, {
      signal: AbortSignal.timeout(3500),
    }).then((r) => (r.ok ? r.json() : null)),
    fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${enc}&format=json&srlimit=4&utf8=1`, {
      signal: AbortSignal.timeout(3500),
      headers: { 'Api-User-Agent': 'ABot/3.0 (https://abot-ai.vercel.app)' },
    }).then((r) => (r.ok ? r.json() : null)),
  ]);

  if (bingWebRes.status === 'fulfilled' && bingWebRes.value) {
    for (const item of parseRssItems(bingWebRes.value, 4)) {
      pushResult(item.title, item.url, item.snippet);
    }
  }
  if (bingNewsRes.status === 'fulfilled' && bingNewsRes.value) {
    for (const item of parseRssItems(bingNewsRes.value, 3)) {
      pushResult(item.title, item.url, item.snippet);
    }
  }
  if (gNewsRes.status === 'fulfilled' && gNewsRes.value) {
    for (const item of parseRssItems(gNewsRes.value, 3)) {
      pushResult(item.title, item.url, item.snippet);
    }
  }

  if (ddgRes.status === 'fulfilled' && ddgRes.value) {
    const d = ddgRes.value;
    if (d.AbstractText && d.AbstractURL) {
      pushResult(d.Heading || query, d.AbstractURL, d.AbstractText);
    }
    for (const topic of d.RelatedTopics || []) {
      if (results.length >= 6) break;
      if (topic && topic.FirstURL && topic.Text) {
        pushResult(topic.Text.split(' - ')[0], topic.FirstURL, topic.Text);
      } else if (topic && Array.isArray(topic.Topics)) {
        for (const sub of topic.Topics) {
          if (results.length >= 6) break;
          if (sub.FirstURL && sub.Text) pushResult(sub.Text.split(' - ')[0], sub.FirstURL, sub.Text);
        }
      }
    }
  }

  if (wikiRes.status === 'fulfilled' && wikiRes.value && wikiRes.value.query) {
    for (const hit of wikiRes.value.query.search || []) {
      if (results.length >= 6) break;
      pushResult(
        hit.title,
        `https://en.wikipedia.org/?curid=${hit.pageid}`,
        stripHtmlTags(hit.snippet),
      );
    }
  }

  return results.slice(0, 6);
}

/**
 * Injects numbered web grounding context into messages without mutating caller array.
 */
function injectWebContextIntoMessages(messages, sources, query = '') {
  const today = new Date().toISOString().slice(0, 10);
  const safeQuery = String(query || '').replace(/[\r\n"<>]+/g, ' ').trim();
  const cloned = messages.map((m) => ({ ...m }));
  const hasSources = Array.isArray(sources) && sources.length > 0;

  let systemInstruction;
  if (hasSources) {
    systemInstruction = `Optional web results (${today}): use and cite inline ([1], [2]) only if relevant to the user's question.`;
  } else {
    systemInstruction = `Today is ${today}.`;
  }

  if (cloned.length && cloned[0].role === 'system') {
    cloned[0].content = `${cloned[0].content}\n\n${systemInstruction}`.trim();
  } else {
    cloned.unshift({ role: 'system', content: systemInstruction });
  }

  if (hasSources) {
    const block = sources
      .map((s, idx) => `[${idx + 1}] ${s.title} (${s.url})${s.snippet ? `: ${s.snippet}` : ''}`)
      .join('\n');
    const resultsBlock = `<web_search_results retrieved="${today}"${safeQuery ? ` query="${safeQuery}"` : ''}>\n${block}\n</web_search_results>`;
    // Attach snippets right before the latest user prompt (once — no duplication)
    // so models with a built-in "browsing: disabled" template prior (e.g. GPT-OSS)
    // reliably ground on ABot's already-fetched results instead of refusing.
    let lastUserIdx = -1;
    for (let i = cloned.length - 1; i >= 0; i--) {
      if (cloned[i] && cloned[i].role === 'user') {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx !== -1) {
      cloned[lastUserIdx].content = `${resultsBlock}\n\nUser question:\n${cloned[lastUserIdx].content}`;
    } else {
      cloned[0].content = `${cloned[0].content}\n\n${resultsBlock}`;
    }
  }

  return cloned;
}

function conversationHasHttpUrl(messages) {
  const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/i;
  return Array.isArray(messages) && messages.some(
    (m) => m && m.role === 'user' && typeof m.content === 'string' && URL_RE.test(m.content)
  );
}

/**
 * Transforms generic chat messages into Google Gemini v1beta generateContent/streamGenerateContent format.
 */
function applyAttachmentsToOpenAIMessages(messages, attachments = []) {
  if (!Array.isArray(attachments) || !attachments.length) return messages;
  const cloned = messages.map((m) => ({ ...m }));
  let lastUserIdx = -1;
  for (let i = cloned.length - 1; i >= 0; i--) {
    if (cloned[i] && cloned[i].role === 'user') { lastUserIdx = i; break; }
  }
  if (lastUserIdx === -1) return cloned;

  const textBlocks = attachments
    .filter((a) => a.kind === 'text')
    .map((a) => `<attached_file name="${String(a.name || 'file').replace(/"/g, "'")}">\n${a.text}\n</attached_file>`);
  const baseText = [
    ...textBlocks,
    String(cloned[lastUserIdx].content || ''),
  ].filter(Boolean).join('\n\n');

  const images = attachments.filter((a) => a.kind === 'image');
  if (images.length) {
    cloned[lastUserIdx].content = [
      { type: 'text', text: baseText || 'Analyze the attached image(s).' },
      ...images.map((img) => ({
        type: 'image_url',
        image_url: { url: `data:${img.mimeType};base64,${img.data}` },
      })),
    ];
  } else {
    cloned[lastUserIdx].content = baseText;
  }
  return cloned;
}

function transformMessagesForGoogle(messages, chatOptions = {}, maxOutputTokens = getMaxOutputTokens(), googleModelName = '', chatParams = null, attachments = []) {
  const effectiveMax = (chatParams && Number.isFinite(chatParams.maxTokens)) ? chatParams.maxTokens : maxOutputTokens;
  const requestBody = {
    contents: [],
    generationConfig: {
      maxOutputTokens: effectiveMax,
    },
  };
  if (chatParams && Number.isFinite(chatParams.temperature)) {
    requestBody.generationConfig.temperature = chatParams.temperature;
  }
  if (chatParams && Number.isFinite(chatParams.topP)) {
    requestBody.generationConfig.topP = chatParams.topP;
  }
  if (chatOptions.webSearch) {
    requestBody.tools = [{ google_search: {} }];
    if (conversationHasHttpUrl(messages)) {
      requestBody.tools.push({ url_context: {} });
    }
  }
  const isGemini25 = /^gemini-2\.5-/i.test(googleModelName);
  const isFlashLite = googleModelName === 'gemini-3.5-flash-lite';
  if (chatOptions.thinking) {
    const level = (chatParams && chatParams.reasoningEffort)
      ? chatParams.reasoningEffort.toUpperCase()
      : 'HIGH';
    const budget = chatParams?.reasoningEffort === 'low' ? 2048 : chatParams?.reasoningEffort === 'medium' ? 4096 : 8192;
    requestBody.generationConfig.thinkingConfig = isGemini25
      ? { includeThoughts: true, thinkingBudget: budget }
      : { includeThoughts: true, thinkingLevel: level };
  } else if (googleModelName && !isFlashLite) {
    requestBody.generationConfig.thinkingConfig = isGemini25
      ? { includeThoughts: false, thinkingBudget: 0 }
      : { includeThoughts: false, thinkingLevel: 'LOW' };
  }
  let systemPromptFound = false;
  messages.forEach((msg) => {
    if (msg.role === 'system' && msg.content && !systemPromptFound) {
      requestBody.systemInstruction = { role: 'user', parts: [{ text: msg.content }] };
      systemPromptFound = true;
    } else if (msg.role === 'user' || msg.role === 'assistant') {
      requestBody.contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }],
      });
    }
  });
  if (Array.isArray(attachments) && attachments.length && requestBody.contents.length) {
    let lastUserIdx = -1;
    for (let i = requestBody.contents.length - 1; i >= 0; i--) {
      if (requestBody.contents[i].role === 'user') { lastUserIdx = i; break; }
    }
    if (lastUserIdx >= 0) {
      const targetParts = requestBody.contents[lastUserIdx].parts;
      const textBlocks = attachments
        .filter((a) => a.kind === 'text')
        .map((a) => `<attached_file name="${String(a.name || 'file').replace(/"/g, "'")}">\n${a.text}\n</attached_file>`);
      if (textBlocks.length) {
        targetParts[0].text = `${textBlocks.join('\n\n')}\n\n${targetParts[0].text || ''}`.trim();
      }
      attachments
        .filter((a) => a.kind === 'image' || a.kind === 'pdf')
        .forEach((a) => {
          targetParts.push({ inlineData: { mimeType: a.mimeType, data: a.data } });
        });
    }
  }
  return requestBody;
}

/**
 * Converts a parsed Google Gemini SSE candidate payload into normalized OpenAI-style SSE chunks
 * separating `part.thought === true` into `delta.reasoning_content` and `groundingMetadata` into `abot_sources`.
 */
function extractGeminiStreamEvents(parsedPayload) {
  const events = [];
  const candidate = parsedPayload && parsedPayload.candidates && parsedPayload.candidates[0];
  if (!candidate) return events;

  const parts = (candidate.content && candidate.content.parts) || [];
  for (const part of parts) {
    if (!part || typeof part.text !== 'string' || !part.text) continue;
    if (part.thought === true) {
      events.push({ choices: [{ delta: { reasoning_content: part.text } }] });
    } else {
      events.push({ choices: [{ delta: { content: part.text } }] });
    }
  }

  const grounding = candidate.groundingMetadata || {};
  const urlCtxMeta = candidate.urlContextMetadata || candidate.url_context_metadata || {};

  const searchQueries = Array.isArray(grounding.webSearchQueries)
    ? grounding.webSearchQueries.map((q) => String(q || '').trim()).filter(Boolean)
    : [];
  if (searchQueries.length) {
    events.push({ abot_search_queries: searchQueries });
  }

  const sources = [];
  const seen = new Set();
  const pushSource = (title, rawUrl) => {
    if (!isSafeHttpUrl(rawUrl) || seen.has(rawUrl)) return;
    seen.add(rawUrl);
    sources.push({ title: String(title || rawUrl).slice(0, 140), url: rawUrl, snippet: '' });
  };

  const groundingChunks = grounding.groundingChunks;
  if (Array.isArray(groundingChunks)) {
    for (const chunk of groundingChunks) {
      const web = chunk && chunk.web;
      if (web) pushSource(web.title || web.uri, web.uri);
    }
  }

  const urlMetadata = urlCtxMeta.urlMetadata || urlCtxMeta.url_metadata;
  if (Array.isArray(urlMetadata)) {
    for (const item of urlMetadata) {
      const rawUrl = item && (item.retrievedUrl || item.retrieved_url);
      if (rawUrl) pushSource(rawUrl, rawUrl);
    }
  }

  if (sources.length) {
    events.push({ abot_sources: sources });
  }

  const um = parsedPayload && parsedPayload.usageMetadata;
  if (um && typeof um === 'object') {
    const total = Number(um.totalTokenCount || 0);
    const prompt = Number(um.promptTokenCount || 0);
    const completion = Number(um.candidatesTokenCount || 0);
    if (total > 0 || completion > 0) {
      events.push({ abot_usage: { promptTokens: prompt, completionTokens: completion, totalTokens: total || (prompt + completion) } });
    }
  }

  return events;
}

/**
 * Builds provider-specific request payload for Groq, NVIDIA NIM, and OpenRouter.
 */
function buildOpenAICompatPayload({ leg, upstreamModel, messages, chatOptions, maxOutputTokens, isOpenRouterFree, allowOnlineSuffix = true, chatParams = null }) {
  const effectiveMax = (chatParams && Number.isFinite(chatParams.maxTokens)) ? chatParams.maxTokens : maxOutputTokens;
  const body = {
    model: upstreamModel,
    messages,
    stream: true,
    max_tokens: effectiveMax,
  };
  if (chatParams && Number.isFinite(chatParams.temperature)) body.temperature = chatParams.temperature;
  if (chatParams && Number.isFinite(chatParams.topP)) body.top_p = chatParams.topP;

  if (leg === 'groq') {
    if (upstreamModel.includes('gpt-oss')) {
      // Groq docs: include_reasoning and reasoning_format are mutually exclusive on GPT-OSS
      body.reasoning_effort = chatOptions.thinking ? 'high' : 'low';
      body.include_reasoning = !!chatOptions.thinking;
    } else if (upstreamModel.includes('qwen')) {
      // Groq Qwen3.8 accepts 'none'|'low'|'medium'|'high' (defaults to 'none' when omitted);
      // older Qwen3 models accept 'default'|'none'. Always pair with reasoning_format.
      const effortOn = upstreamModel.includes('qwen3.8') ? 'medium' : 'default';
      body.reasoning_effort = chatOptions.thinking ? effortOn : 'none';
      body.reasoning_format = chatOptions.thinking ? 'parsed' : 'hidden';
    }
  } else if (leg === 'nvidia') {
    if (upstreamModel !== ALWAYS_REASONING_NVIDIA) {
      if (upstreamModel.startsWith('moonshotai/kimi-') || upstreamModel.startsWith('stepfun-ai/step-')) {
        body.chat_template_kwargs = { thinking: !!chatOptions.thinking };
      } else if (upstreamModel.startsWith('minimaxai/minimax-')) {
        body.chat_template_kwargs = { thinking_mode: chatOptions.thinking ? 'enabled' : 'disabled' };
      } else if (upstreamModel.startsWith('thinkingmachines/inkling-')) {
        body.reasoning_effort = chatOptions.thinking ? 'high' : 'none';
      } else if (NVIDIA_THINKING_PREFIXES.some((p) => upstreamModel.startsWith(p))) {
        body.chat_template_kwargs = { enable_thinking: !!chatOptions.thinking };
      }
    }
  } else if (leg === 'openrouter') {
    if (!isOpenRouterFree && allowOnlineSuffix && chatOptions.webSearch && !upstreamModel.endsWith(':online')) {
      body.model = `${upstreamModel}:online`;
    }
    if (chatOptions.thinking) {
      body.reasoning = { enabled: true };
    } else if (isOpenRouterFree) {
      // Several OpenRouter :free endpoints enforce mandatory reasoning and reject
      // enabled:false with HTTP 400; hide reasoning traces without disabling them.
      body.reasoning = { exclude: true };
    } else {
      body.reasoning = { enabled: false, exclude: true };
    }
  }

  return body;
}

/**
 * Reads an upstream Response body cleanly using Web Streams reader and writes SSE bytes to `res`.
 */
async function pumpStream(responseBody, res, providerLeg) {
  const reader = responseBody.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(decoder.decode(value, { stream: true }));
    }
    const tail = decoder.decode();
    if (tail) res.write(tail);
  } catch (loopError) {
    const cause = (loopError && loopError.name) || 'UnknownError';
    logProviderError(providerLeg, 'stream-loop', cause);
    sseError(res, `The provider dropped the stream mid-response (${cause}). Please try again.`, 'stream_interrupted');
  }
}

const IMAGE_UNSUPPORTED_MSG = 'This model does not support image input. Switch to a vision model (e.g. Gemini 3.8 Flash, Nemotron 3.5 Super VL, or Gemma 4).';

function isImageUnsupportedError(status, upstreamMsg, attachments) {
  const hasImage = Array.isArray(attachments) && attachments.some((a) => a && a.kind === 'image');
  if (!hasImage) return false;
  if (status !== 400 && status !== 404 && status !== 422) return false;
  return /support\s+image|image\s+input|image_url|does not support.*(?:image|vision|multimodal)|no endpoints found.*image|vision\s+(?:is\s+)?not\s+supported/i.test(String(upstreamMsg || ''));
}

async function logUpstreamErrorBody(providerLeg, response) {
  let upstreamMsg = '';
  try {
    const text = await response.clone().text();
    try {
      const j = JSON.parse(text);
      upstreamMsg = String(j?.error?.message || j?.message || text).slice(0, 240);
    } catch {
      upstreamMsg = String(text || '').slice(0, 240);
    }
  } catch { }
  if (upstreamMsg) logProviderError(providerLeg, response.status, upstreamMsg);
  return upstreamMsg;
}

/** Ensure a custom endpoint hostname resolves solely to public, routable IP addresses. */
async function assertPublicHostname(hostname) {
  if (!hostname) return { ok: false, error: 'Invalid hostname.' };
  if (net.isIP(hostname)) {
    return isPrivateOrReservedIp(hostname)
      ? { ok: false, error: 'Private or reserved IP addresses are not allowed.' }
      : { ok: true };
  }
  let records;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    return { ok: false, error: 'Could not resolve custom endpoint hostname.' };
  }
  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, error: 'Could not resolve custom endpoint hostname.' };
  }
  for (const r of records) {
    if (isPrivateOrReservedIp(r.address)) {
      return { ok: false, error: 'Custom endpoint resolved to a private or reserved address.' };
    }
  }
  return { ok: true };
}

/**
 * Read-only provider API key check (zero AI token generation).
 * Never logs or returns the key or full upstream response body.
 */
async function testProviderKey({ provider, apiKey, customBaseUrl = '' }) {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key) return { ok: false, status: 400, error: 'API key is required.' };
  let url = '';
  let headers = {};
  let isCustom = false;
  if (provider === 'google') {
    url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1';
    headers = { 'x-goog-api-key': key };
  } else if (provider === 'groq') {
    url = 'https://api.groq.com/openai/v1/models';
    headers = { Authorization: `Bearer ${key}` };
  } else if (provider === 'nvidia') {
    url = 'https://integrate.api.nvidia.com/v1/models';
    headers = { Authorization: `Bearer ${key}` };
  } else if (provider === 'openrouter') {
    // OpenRouter /models is public; /key requires authentication and confirms key validity.
    url = 'https://openrouter.ai/api/v1/key';
    headers = { Authorization: `Bearer ${key}` };
  } else if (provider === 'custom') {
    const check = validateCustomBaseUrl(customBaseUrl);
    if (!check.ok) return { ok: false, status: 400, error: check.error };
    const dnsCheck = await assertPublicHostname(check.hostname);
    if (!dnsCheck.ok) return { ok: false, status: 400, error: dnsCheck.error };
    url = `${check.url}/models`;
    headers = { Authorization: `Bearer ${key}` };
    isCustom = true;
  } else {
    return { ok: false, status: 400, error: 'Unsupported provider.' };
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: upstreamTimeout(8000),
      headers,
      redirect: isCustom ? 'manual' : 'follow',
    });
    if (isCustom && response.status >= 300 && response.status < 400) {
      return { ok: false, status: response.status, error: 'Redirects are not allowed for custom endpoints.' };
    }
    if (response.ok) return { ok: true, status: response.status };
    if (response.status === 401 || response.status === 403) {
      return { ok: false, status: response.status, error: 'API key rejected by provider.' };
    }
    if (response.status === 429) {
      return { ok: false, status: response.status, error: 'Rate limit reached while checking key.' };
    }
    return { ok: false, status: response.status, error: `Provider returned HTTP ${response.status}.` };
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) {
      return { ok: false, status: 504, error: 'Key check timed out.' };
    }
    return { ok: false, status: 502, error: 'Could not reach provider to verify key.' };
  }
}

/**
 * Read-only model listing for BYOK providers (zero AI token generation).
 * SSRF-hardened for custom OpenAI-compatible HTTPS endpoints.
 */
async function listProviderModels({ provider, apiKey, customBaseUrl = '' }) {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key) return { ok: false, status: 400, error: 'API key is required.' };
  let url = '';
  let headers = {};
  let isCustom = false;
  if (provider === 'openrouter') {
    url = 'https://openrouter.ai/api/v1/models';
    headers = { Authorization: `Bearer ${key}` };
  } else if (provider === 'groq') {
    url = 'https://api.groq.com/openai/v1/models';
    headers = { Authorization: `Bearer ${key}` };
  } else if (provider === 'nvidia') {
    url = 'https://integrate.api.nvidia.com/v1/models';
    headers = { Authorization: `Bearer ${key}` };
  } else if (provider === 'google') {
    url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100';
    headers = { 'x-goog-api-key': key };
  } else if (provider === 'custom') {
    const check = validateCustomBaseUrl(customBaseUrl);
    if (!check.ok) return { ok: false, status: 400, error: check.error };
    const dnsCheck = await assertPublicHostname(check.hostname);
    if (!dnsCheck.ok) return { ok: false, status: 400, error: dnsCheck.error };
    url = `${check.url}/models`;
    headers = { Authorization: `Bearer ${key}` };
    isCustom = true;
  } else {
    return { ok: false, status: 400, error: 'Unsupported provider.' };
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: upstreamTimeout(8000),
      headers,
      redirect: isCustom ? 'manual' : 'follow',
    });
    if (isCustom && response.status >= 300 && response.status < 400) {
      return { ok: false, status: response.status, error: 'Redirects are not allowed for custom endpoints.' };
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: (response.status === 401 || response.status === 403)
          ? 'API key rejected by provider.'
          : `Provider returned HTTP ${response.status}.`,
      };
    }
    const json = await response.json();
    const rawList = Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json?.models)
        ? json.models
        : [];
    const models = rawList
      .map((item) => {
        const rawId = String(item?.id || item?.name || '').replace(/^models\//, '').trim();
        const label = String(item?.name || item?.displayName || rawId).replace(/^models\//, '').trim().slice(0, 80);
        return rawId ? { id: rawId.slice(0, 180), name: label || rawId } : null;
      })
      .filter(Boolean)
      .slice(0, 300);
    return { ok: true, status: response.status, models };
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) {
      return { ok: false, status: 504, error: 'Model list request timed out.' };
    }
    return { ok: false, status: 502, error: 'Could not reach provider to fetch models.' };
  }
}

/**
 * Unified SSE stream orchestrator for api/chat.js (Vercel) and server.js (Express).
 */
async function handleUpstreamChatStream({
  model,
  cleanedMessages,
  chatOptions,
  chatParams = null,
  attachments = [],
  res,
  overrideApiKey = '',
  allowServerFallback = true,
  forceOpenRouter = false,
  customBaseUrl = '',
  stripCustomProviderPrefix = false,
}) {
  const isCustomEndpoint = model.startsWith('custom/');
  const isOpenRouterFree = !isCustomEndpoint && (model.endsWith(':free') || model === 'openrouter/free');
  const isGoogle = !isCustomEndpoint && !forceOpenRouter && !isOpenRouterFree && model.startsWith('google/');
  const isGroq = !isCustomEndpoint && !forceOpenRouter && !isOpenRouterFree && model.startsWith('groq/');
  const isNvidia = !isCustomEndpoint && !forceOpenRouter && !isOpenRouterFree && model.startsWith('nvidia/');
  const providerLeg = isCustomEndpoint ? 'custom' : isGoogle ? 'google' : isGroq ? 'groq' : isNvidia ? 'nvidia' : 'openrouter';
  const isByok = !!overrideApiKey;
  const maxOutputTokens = getMaxOutputTokens();

  try {
    if (Array.isArray(attachments) && attachments.some((a) => a.kind === 'pdf') && !isGoogle) {
      sseError(res, 'PDF attachments are supported on Google Gemini BYOK models. Switch to Gemini or attach a text/code file.', 'unsupported_attachment');
      return;
    }
    // Free-tier / direct OpenAI-compat models without native search grounding
    // emit an immediate live search signal, fetch zero-cost context, and stream results.
    let finalMessages = cleanedMessages;
    const needsCustomWebSearch = !!chatOptions.webSearch && (isGroq || isNvidia || isOpenRouterFree || forceOpenRouter || isCustomEndpoint);
    if (needsCustomWebSearch) {
      const query = extractSearchQuery(cleanedMessages);
      res.write(`data: ${JSON.stringify({ abot_searching: { query, hasUrls: conversationHasHttpUrl(cleanedMessages) } })}\n\n`);
      const sources = await fetchWebSearchContext(query);
      res.write(`data: ${JSON.stringify({ abot_sources: sources, abot_search_queries: query ? [query] : [] })}\n\n`);
      finalMessages = injectWebContextIntoMessages(cleanedMessages, sources, query);
    } else if (chatOptions.webSearch) {
      const query = extractSearchQuery(cleanedMessages);
      res.write(`data: ${JSON.stringify({ abot_searching: { query, hasUrls: conversationHasHttpUrl(cleanedMessages) } })}\n\n`);
    }

    if (isCustomEndpoint) {
      if (!overrideApiKey) {
        sseError(res, 'Custom provider requires your personal API key.', 'byok_key_required');
        return;
      }
      const check = validateCustomBaseUrl(customBaseUrl);
      if (!check.ok) {
        sseError(res, check.error, 'invalid_endpoint');
        return;
      }
      const dnsCheck = await assertPublicHostname(check.hostname);
      if (!dnsCheck.ok) {
        sseError(res, dnsCheck.error, 'invalid_endpoint');
        return;
      }
      let upstreamModel = model.slice('custom/'.length);
      if (stripCustomProviderPrefix) {
        const colon = upstreamModel.indexOf(':');
        if (colon > 0) upstreamModel = upstreamModel.slice(colon + 1);
      }
      const payload = buildOpenAICompatPayload({
        leg: 'custom',
        upstreamModel,
        messages: applyAttachmentsToOpenAIMessages(finalMessages, attachments),
        chatOptions,
        chatParams,
        maxOutputTokens,
        isOpenRouterFree: false,
        allowOnlineSuffix: false,
      });
      const response = await fetch(`${check.url}/chat/completions`, {
        method: 'POST',
        signal: upstreamTimeout(),
        redirect: 'manual',
        headers: {
          Authorization: `Bearer ${overrideApiKey}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(payload),
      });
      if (response.status >= 300 && response.status < 400) {
        sseError(res, 'Redirects are not allowed for custom endpoints.', 'invalid_endpoint');
        return;
      }
      if (!response.ok) {
        const upstreamMsg = await logUpstreamErrorBody('custom', response);
        if (isImageUnsupportedError(response.status, upstreamMsg, attachments)) {
          sseError(res, IMAGE_UNSUPPORTED_MSG, 'unsupported_modality');
          return;
        }
        providerStatusError(res, 'custom', response.status, { isByok: true });
        return;
      }
      if (!response.body) {
        logProviderError('custom', 'body-null', '200 without body');
        sseError(res, 'Your custom endpoint returned an empty response.', 'model_unavailable');
        return;
      }
      await pumpStream(response.body, res, 'custom');
    } else if (isGoogle) {
      const apiKey = overrideApiKey || (allowServerFallback ? process.env.GEMINI_API_KEY : '');
      if (!apiKey) {
        if (!allowServerFallback) {
          sseError(res, 'BYOK-only mode is enabled, and no Google Gemini API key was provided.', 'byok_key_required');
          return;
        }
        throw new Error('GEMINI_API_KEY not configured.');
      }
      const googleModelName = model.split('/')[1];
      const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(googleModelName)}:streamGenerateContent?alt=sse`;
      const requestBody = transformMessagesForGoogle(finalMessages, chatOptions, maxOutputTokens, googleModelName, chatParams, attachments);

      const response = await fetch(apiUrl, {
        method: 'POST',
        signal: upstreamTimeout(),
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(requestBody),
      });

      if (!response.ok) {
        const upstreamMsg = await logUpstreamErrorBody('google', response);
        if (isImageUnsupportedError(response.status, upstreamMsg, attachments)) {
          sseError(res, IMAGE_UNSUPPORTED_MSG, 'unsupported_modality');
          return;
        }
        providerStatusError(res, 'google', response.status, { isByok });
        return;
      }
      if (!response.body) {
        logProviderError('google', 'body-null', '200 without body');
        sseError(res, 'Google Gemini returned an empty stream.', 'model_unavailable');
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const emitGeminiLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) return;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr || jsonStr === '[DONE]') return;
        try {
          const parsed = JSON.parse(jsonStr);
          const events = extractGeminiStreamEvents(parsed);
          for (const ev of events) {
            res.write(`data: ${JSON.stringify(ev)}\n\n`);
          }
        } catch {
          // Ignore partial non-JSON keepalives
        }
      };
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) emitGeminiLine(line);
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const line of buffer.split('\n')) emitGeminiLine(line);
        }
      } catch (loopError) {
        const cause = (loopError && loopError.name) || 'UnknownError';
        logProviderError('google', 'stream-loop', cause);
        sseError(res, `Google Gemini dropped the stream (${cause}). Please try again.`, 'stream_interrupted');
      }
    } else if (isGroq || isNvidia) {
      const apiKey = overrideApiKey || (allowServerFallback ? (isGroq ? process.env.GROQ_API_KEY : process.env.NVIDIA_API_KEY) : '');
      if (!apiKey) {
        if (!allowServerFallback) {
          sseError(res, `BYOK-only mode is enabled, and no ${isGroq ? 'Groq' : 'NVIDIA NIM'} API key was provided.`, 'byok_key_required');
          return;
        }
        throw new Error(`${isGroq ? 'GROQ' : 'NVIDIA'}_API_KEY not configured.`);
      }
      const apiUrl = isGroq
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://integrate.api.nvidia.com/v1/chat/completions';
      const upstreamModel = model.substring(model.indexOf('/') + 1);
      const payload = buildOpenAICompatPayload({
        leg: providerLeg,
        upstreamModel,
        messages: applyAttachmentsToOpenAIMessages(finalMessages, attachments),
        chatOptions,
        chatParams,
        maxOutputTokens,
        isOpenRouterFree: false,
      });

      const response = await fetch(apiUrl, {
        method: 'POST',
        signal: upstreamTimeout(),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const upstreamMsg = await logUpstreamErrorBody(providerLeg, response);
        if (isImageUnsupportedError(response.status, upstreamMsg, attachments)) {
          sseError(res, IMAGE_UNSUPPORTED_MSG, 'unsupported_modality');
          return;
        }
        providerStatusError(res, providerLeg, response.status, { isByok });
        return;
      }
      if (!response.body) {
        logProviderError(providerLeg, 'body-null', '200 without body');
        sseError(res, 'The provider returned an empty response for this model. It may be rotating — try another model.', 'model_unavailable');
        return;
      }
      await pumpStream(response.body, res, providerLeg);
    } else {
      const apiKey = overrideApiKey || (allowServerFallback ? process.env.OPENROUTER_API_KEY : '');
      if (!apiKey) {
        if (!allowServerFallback) {
          sseError(res, 'BYOK-only mode is enabled, and no OpenRouter API key was provided.', 'byok_key_required');
          return;
        }
        throw new Error('OPENROUTER_API_KEY not configured.');
      }
      const payload = buildOpenAICompatPayload({
        leg: 'openrouter',
        upstreamModel: model,
        messages: applyAttachmentsToOpenAIMessages(finalMessages, attachments),
        chatOptions,
        chatParams,
        maxOutputTokens,
        isOpenRouterFree,
        allowOnlineSuffix: !forceOpenRouter,
      });

      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: upstreamTimeout(),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const upstreamMsg = await logUpstreamErrorBody('openrouter', response);
        if (isImageUnsupportedError(response.status, upstreamMsg, attachments)) {
          sseError(res, IMAGE_UNSUPPORTED_MSG, 'unsupported_modality');
          return;
        }
        if (response.status === 404) {
          sseError(res, isByok
            ? 'This OpenRouter model ID was not found. Check the spelling or try another model.'
            : 'This OpenRouter free model is currently unavailable (catalogs rotate). Please try another model.', 'model_unavailable');
          return;
        }
        providerStatusError(res, 'openrouter', response.status, { isByok });
        return;
      }
      if (!response.body) {
        logProviderError('openrouter', 'body-null', '200 without body');
        sseError(res, 'OpenRouter returned an empty response for this model. It may be rotating — try another model.', 'model_unavailable');
        return;
      }
      await pumpStream(response.body, res, 'openrouter');
    }
  } catch (error) {
    if (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR')) {
      logProviderError('stream', 'timeout', 'upstream exceeded time budget');
      sseError(res, 'This model took too long to respond and timed out. Try another model or retry.', 'timeout');
    } else if (error && /_API_KEY not configured/.test(error.message || '')) {
      const envVar = (error.message.match(/([A-Z_]+)_API_KEY/) || [])[1] || 'PROVIDER';
      logProviderError('config', 'missing', envVar + '_API_KEY');
      sseError(res, 'This AI provider is not currently configured on the server. Please try another model.', 'config_missing');
    } else {
      const cause = (error && error.name) || 'UnknownError';
      console.error('[chat] stream error:', cause, 'leg:', providerLeg, 'model:', model, error && (error.stack || error.message));
      sseError(res, `Something went wrong while generating a response (${providerLeg}/${cause}). Check the deployment's function logs, or try again.`, 'server_error');
    }
  } finally {
    if (!res.writableEnded) {
      res.write('data: [DONE]\n\n');
      res.end();
    }
  }
}

module.exports = {
  extractSearchQuery,
  injectWebContextIntoMessages,
  unwrapSearchLink,
  parseRssItems,
  transformMessagesForGoogle,
  applyAttachmentsToOpenAIMessages,
  extractGeminiStreamEvents,
  buildOpenAICompatPayload,
  fetchWebSearchContext,
  assertPublicHostname,
  testProviderKey,
  listProviderModels,
  handleUpstreamChatStream,
};
