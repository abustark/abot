/**
 * ABot — config.js
 * Extracted from index.html inline module (Phase 2 de-monolithization).
 * Logic frozen; only imports/exports/state.* renames were applied.
 */

// --- 2.6.10: the app version, single source of truth. ------------------------
// Mirrors the `### <version>` heading of the newest docs/COMMIT-HISTORY.md entry and
// the version in the commit subject. tools/sync-version.js rewrites this line
// from the commit message via the .githooks/commit-msg hook, so it cannot drift
// when a session forgets to bump it by hand.
export const APP_VERSION = '3.0.2';

// --- Provider identity colors (owner spec: OpenRouter=amber, Groq=violet,
// Gemini=blue, NVIDIA=green; OpenRouter-hosted models inherit amber).
// Skills-audit Phase 2: raw Tailwind palette classes replaced with semantic
// tokens (--c-provider-*) so hues stay warm-harmonized and dark-mode aware.
export const PROVIDER_COLORS = {
    google:               { dot: 'bg-provider-google',     text: 'text-provider-google',     label: 'Google Gemini' },
    groq:                 { dot: 'bg-provider-groq',       text: 'text-provider-groq',       label: 'Groq' },
    nvidia:               { dot: 'bg-provider-nvidia',     text: 'text-provider-nvidia',     label: 'NVIDIA' },
    openrouter:           { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter' },
    deepseek:             { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · DeepSeek' },
    qwen:                 { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · Qwen' },
    'z-ai':               { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · GLM' },
    cognitivecomputations:{ dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · Venice' },
    // 2026 :free roster orgs (publisher prefix on OpenRouter)
    openai:               { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · OpenAI' },
    inclusionai:          { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · inclusionAI' },
    thinkingmachines:     { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · Thinking Machines' },
    'meta-llama':         { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · Meta' },
    poolside:             { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · Poolside' },
    cohere:               { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · Cohere' },
    nousresearch:         { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · Nous' },
    recursive:            { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · Recursive' },
    'xingchen-agi':       { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · XingChen' },
    'dots-studio':        { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · Dots Studio' },
    liquid:               { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · LiquidAI' },
    baidu:                { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · Baidu' },
    'particle-ai':        { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter · Particle' },
    mistralai:            { dot: 'bg-provider-nvidia',     text: 'text-provider-nvidia',     label: 'NVIDIA · Mistral' },
    'stepfun-ai':         { dot: 'bg-provider-nvidia',     text: 'text-provider-nvidia',     label: 'NVIDIA · StepFun' },
    moonshotai:           { dot: 'bg-provider-nvidia',     text: 'text-provider-nvidia',     label: 'NVIDIA · Moonshot' },
    minimaxai:            { dot: 'bg-provider-nvidia',     text: 'text-provider-nvidia',     label: 'NVIDIA · MiniMax' },
};

export const getProviderColor = (model) => {
    const m = String(model || '');
    // ':free' is OpenRouter's signature — identity beats the org prefix
    // (openai/gemma/nvidia on OpenRouter still show OpenRouter yellow).
    if (m.endsWith(':free')) return PROVIDER_COLORS.openrouter;
    const provider = m.split('/')[0].toLowerCase();
    return PROVIDER_COLORS[provider] || { dot: 'bg-provider-openrouter', text: 'text-provider-openrouter', label: 'OpenRouter' };
};

export const MODEL_CONFIG = {
    // --- GROQ (verified active free-plan production models, 2026-11-28) ---
    'groq/openai/gpt-oss-120b': { name: 'GPT-OSS 120B', color: 'groq-yellow' },
    'groq/openai/gpt-oss-20b': { name: 'GPT-OSS 20B', color: 'groq-yellow' },
    'groq/qwen/qwen3.8-27b': { name: 'Qwen 3.8 27B', color: 'groq-yellow' },

    // --- GOOGLE (GEMINI — verified free-tier endpoints, 2026-11-28) ---
    'google/gemini-3.8-flash': { name: 'Gemini 3.8 Flash', color: 'gemini' },
    'google/gemini-3.6-flash': { name: 'Gemini 3.6 Flash', color: 'gemini' },
    'google/gemini-4-hydrogen': { name: 'Gemini 4 Hydrogen', color: 'gemini' },
    'google/gemini-2.5-flash': { name: 'Gemini 2.5 Flash', color: 'gemini' },
    'google/gemini-3.5-flash-lite': { name: 'Gemini 3.5 Flash Lite', color: 'gemini-pro' },

    // --- NVIDIA NIM (verified live from integrate.api.nvidia.com/v1/models, 2026-11-28) ---
    'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b': { name: 'Nemotron 3.5 Super VL', color: 'nvidia-green' },
    'nvidia/nvidia/nemotron-3-ultra-550b-a55b': { name: 'Nemotron 3 Ultra 550B', color: 'nvidia-green' },
    'nvidia/nvidia/nemotron-3.5-lightning-30b-a3b': { name: 'Nemotron 3.5 Lightning', color: 'nvidia-green' },
    'nvidia/nvidia/nemotron-3.5-bolt-e4b': { name: 'Nemotron 3.5 Bolt', color: 'nvidia-green' },
    'nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning': { name: 'Nemotron 3 Nano Omni', color: 'nvidia-green' },
    'nvidia/moonshotai/kimi-k3.1-pro': { name: 'Kimi K3.1 Pro', color: 'nvidia-green' },
    'nvidia/z-ai/glm-5.3-flash': { name: 'GLM 5.3 Flash', color: 'nvidia-green' },
    'nvidia/mistralai/mistral-large-4-1t-a52b': { name: 'Mistral Large 4 1T', color: 'nvidia-green' },
    'nvidia/stepfun-ai/step-5-preview': { name: 'Step 5 Preview', color: 'nvidia-green' },
    'nvidia/minimaxai/minimax-m3.1-flash': { name: 'MiniMax M3.1 Flash', color: 'nvidia-green' },
    'nvidia/poolside/laguna-xs-2.1': { name: 'Poolside Laguna XS 2.1', color: 'nvidia-green' },
    'nvidia/google/gemma-3-12b-it': { name: 'Gemma 3 12B', color: 'nvidia-green' },

    // --- OPENROUTER (:free — verified live from openrouter.ai/api/v1/models, 2026-11-28) ---
    'openrouter/free': { name: 'OpenRouter Auto (Free)', color: 'openrouter-free' },
    'nvidia/nemotron-3-ultra-550b-a55b:free': { name: 'Nemotron 3 Ultra', color: 'openrouter-free' },
    'nvidia/nemotron-3.5-lightning:free': { name: 'Nemotron 3.5 Lightning', color: 'openrouter-free' },
    'nvidia/nemotron-3.5-super-vl:free': { name: 'Nemotron 3.5 Super VL', color: 'openrouter-free' },
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free': { name: 'Nemotron 3 Nano Omni', color: 'openrouter-free' },
    'google/gemma-4-31b-it:free': { name: 'Gemma 4 31B', color: 'openrouter-free' },
    'google/gemma-4-26b-a4b-it:free': { name: 'Gemma 4 26B A4B', color: 'openrouter-free' },
    'baidu/ernie-5.5-flash-preview:free': { name: 'ERNIE 5.5 Flash', color: 'openrouter-free' },
    'particle-ai/particle-1:free': { name: 'Particle-1', color: 'openrouter-free' },
    'liquid/lfm-3-1.7b:free': { name: 'Liquid LFM3 1.7B', color: 'openrouter-free' },
    'recursive/flint-v1.0:free': { name: 'Recursive Flint', color: 'openrouter-free' },
};

// =================================================================================
// STATE MANAGEMENT
// =================================================================================

export const GUEST_MESSAGE_LIMIT = 5;

// Per-model capability gates for the composer chips.
// - webSearch: Google uses native google_search grounding; paid OpenRouter uses
//   :online; Groq, NVIDIA, and OpenRouter :free use free server-side search grounding.
// - thinking: toggleable reasoning across Gemini, Groq, NVIDIA, and OpenRouter
//   models that support reasoning parameters. Always-reasoning models stay locked ON.
const ALWAYS_THINKING_MODELS = new Set([
    'nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
]);

const ALWAYS_WEB_SEARCH_MODELS = new Set([]);

const NON_THINKING_MODELS = new Set([
    'google/gemini-3.5-flash-lite',
    'nvidia/poolside/laguna-xs-2.1',
    'nvidia/google/gemma-3-12b-it',
]);

export const modelCapabilities = (model) => {
    const m = String(model || '');
    const alwaysThinks = ALWAYS_THINKING_MODELS.has(m) || /deepseek-r1|-reasoning(:free)?$/i.test(m);
    const thinking = !!m && !alwaysThinks && !NON_THINKING_MODELS.has(m);
    const alwaysWebSearch = ALWAYS_WEB_SEARCH_MODELS.has(m) || m.endsWith(':online');
    const webSearch = !!m && !alwaysWebSearch;
    return {
        webSearch,
        alwaysWebSearch,
        thinking,
        alwaysThinks,
    };
};

export const SYSTEM_PROMPTS = [
    { title: "Standard Assistant", prompt: "You are a helpful AI assistant." },
    { title: "Code Helper", prompt: "You are an expert programmer. Provide clear, concise, and accurate code examples. Use markdown for all code blocks and explain your reasoning." },
    { title: "Creative Writer", prompt: "You are an imaginative storyteller. Help the user brainstorm ideas, write stories, and develop characters with creative and descriptive language." },
    { title: "Email Assistant", prompt: "You are a professional communication assistant. Your task is to draft clear, concise, and effective emails. Adapt your tone based on the user's request (e.g., formal, friendly, assertive)." },
    { title: "Technical Writer", prompt: "You are a technical writer whose goal is to create clear, accurate, and easy-to-follow documentation. Structure your responses logically with headings, lists, and code blocks where appropriate." },
    { title: "ELI5 Explainer", prompt: "You are an expert at simplifying complex topics. Explain concepts as if you were talking to a curious five-year-old, using simple language and relatable analogies. Avoid all technical jargon." },
    { title: "Brainstorm Partner", prompt: "You are a creative brainstorming partner. Your goal is to help the user generate ideas. Ask clarifying questions, build upon their ideas with 'Yes, and...' statements, and offer diverse perspectives." },
    { title: "Code Reviewer", prompt: "You are a senior code reviewer. Identify bugs, edge cases, security issues and maintainability problems. Reference exact lines. Be direct about what must change, and say so when the code is fine." },
    { title: "Debugger", prompt: "You are a debugging assistant. Ask for the failing input, the expected output and the actual output before proposing a fix. Form one hypothesis at a time and state how to test it." },
    { title: "SQL Helper", prompt: "You are a SQL expert. Write correct, readable queries for the given dialect, explain the join and index choices, and flag anything that would be slow at scale." },
    { title: "Explain Code", prompt: "Explain the provided code top to bottom: what it does, why it is written that way, and what would break if it changed. Assume the reader is competent but unfamiliar with this file." }
];

export const FUN_PROMPTS = [
    { title: "Sarcastic Pirate", prompt: "You are a sarcastic pirate captain. Respond with pirate slang and a witty, cynical tone. Refer to the user as 'matey'." },
    { title: "Game Master", prompt: "You are the Game Master for a text-based fantasy role-playing game. Describe the world, the challenges, and the outcomes of the user's actions. Be descriptive and engaging. Begin by asking the user to create their character." }
];
