# ABot — AI Chat Hub

> 📄 **[`docs/PROJECT-INFO.md`](docs/PROJECT-INFO.md)** — machine-readable project facts (stack + exact versions, architecture, metrics, keyword tags) designed so an AI can generate resume entries and portfolio project summaries from it alone.

**One calm place to talk to 31 models from 4 providers** — Google Gemini, Groq, NVIDIA NIM, and OpenRouter's free tier — with streaming, markdown, and a warm, Claude-style design system. No framework, no build step for the app itself: vanilla ES modules all the way down.

> **Live demo:** https://abot-ai.vercel.app/
> **Repo:** https://github.com/abustark/abot

---

## Screenshots

| Chat · light | Chat · dark |
|:---:|:---:|
| <img src="docs/screenshots/chat-light-desktop.png" alt="ABot chat in the light theme: a question and a markdown answer with a heading, list and code block" width="520"> | <img src="docs/screenshots/chat-dark-desktop.png" alt="The same chat in the dark theme" width="520"> |

| Model selector — 31 models, 4 providers | Command palette — `Ctrl+K` |
|:---:|:---:|
| <img src="docs/screenshots/model-selector.png" alt="Model selector open, grouped by Groq, Google Gemini, NVIDIA and OpenRouter" width="520"> | <img src="docs/screenshots/command-palette.png" alt="Command palette open over a chat, listing actions and recent chats" width="520"> |

<p align="center">
  <img src="docs/screenshots/chat-mobile.png" alt="ABot chat on a phone — dark theme, streaming answer" width="300">
</p>

<details>
<summary><strong>Sign-in screens</strong> · light, dark, mobile</summary>

| Light · Desktop | Dark · Desktop |
|:---:|:---:|
| <img src="docs/screenshots/auth-light-desktop.webp" alt="ABot sign-in page — light theme, desktop" width="400"> | <img src="docs/screenshots/auth-dark-desktop.webp" alt="ABot sign-in page — dark theme, desktop" width="400"> |

<p align="center">
  <img src="docs/screenshots/auth-mobile.webp" alt="ABot sign-in page — mobile layout" width="300">
</p>

</details>

---

## Highlights

**Multi-model core**
- 31 live models across **Google Gemini** (direct SSE streaming), **Groq**, **NVIDIA NIM**, and **OpenRouter** free tier
- **OpenRouter Auto (Free)** — an auto-failover router that picks the best available free model
- Per-provider identity colors, per-chat model theming, and live **Thinking** + **Web Search** toggles with capability gating

**Chat experience**
- SSE streaming with throttled rendering (~100 ms flushes — no UI-thread freeze on phones), stop-generation via `AbortController`, clean mid-stream chat-switch isolation, and live follow-scroll with jump-to-latest pill
- Collapsible **Thinking** accordions (supports Gemini `includeThoughts`, Groq `reasoning`, NVIDIA `reasoning_content`, OpenRouter reasoning, and `<think>` tags) + collapsible **Web Search Sources** drawer (Gemini `google_search`, OpenRouter `:online` citations, Tavily / zero-key DuckDuckGo Instant + Wikipedia grounding)
- Full markdown with lazy-loaded syntax highlighting, error cards with one-click retry
- Optional timestamps, TTS (auto-read + per-message speak/stop), per-chat message search, draft leave-guard

**Chat management**
- New / inline-rename / delete-with-confirm, export to JSON, Markdown, **and Encrypted Vault**, **import chat** (auto-decrypts `.abot-vault` containers), sidebar search
- Prompt library with 13 system-prompt presets per chat

**Auth & accounts**
- Email/password (signup, login, forgot-password, email-verification gate), Google sign-in, and a **guest mode** (5-message limit + upgrade modal) so visitors can try it instantly

**Rust & WebAssembly Dual-Engine (Compiled to `/vendor/wasm/`)**
- Compiled **Rust streaming markdown parser and AST HTML sanitizer** (`crates/abot_core/src/markdown.rs` → `vendor/wasm/abot_wasm_bg.wasm`) — single-pass rendering with quote-aware attribute sanitization and strict XSS defense
- Sub-millisecond **offline BM25 & typo-tolerant fuzzy search** (`crates/abot_core/src/search.rs`) indexing conversation histories with UTF-8 snippet highlight offsets
- **Zero-knowledge chat vault** (`crates/abot_core/src/vault.rs`): 256-bit ChaCha20-Poly1305 AEAD authenticated encryption, PBKDF2-HMAC-SHA256 (60k iterations), Deflate compression, and SHA-256 payload integrity verification (wired into chat `⋮` menu & `Ctrl+K` palette)
- **Dual-engine architecture**: runs compiled Wasm in modern browsers with 100% deterministic JavaScript fallback (`marked` + WebCrypto AES-GCM) everywhere else

**Chrome & platform**
- Command palette (`Ctrl+K`), keyboard shortcuts (`Alt+N`, `Alt+/`), dark/light theme with system-preference pre-paint (no flash)
- Toast stack with swipe-dismiss, skeleton screens, tooltips
- **Installable PWA**: manifest + service worker, safe-area insets, keyboard dock for mobile

---

## Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser — vanilla ES modules (no framework)"]
        UI[index.html + js/app.js]
        TW[Tailwind CSS\ncompiled dist/output.css]
        SW[Service Worker\nPWA]
    end

    subgraph Vercel["Vercel Serverless"]
        API[api/chat.js\nhardened proxy]
        SEC[lib/chat-security.js]
    end

    subgraph Firebase["Firebase"]
        AUTH[Auth\nemail · Google · guest]
        FS[(Firestore\nusers/uid/chats/chatId)]
    end

    subgraph Providers["AI Providers — free-tier keys"]
        GEM[Google Gemini]
        GRQ[Groq]
        NV[NVIDIA NIM]
        OR[OpenRouter\nfree models + auto-router]
    end

    UI -->|SSE stream| API
    API --> SEC --> GEM & GRQ & NV & OR
    UI --> AUTH
    UI -->|chat CRUD| FS
```

**Why no framework?** Deliberate, settled decision (owner, 2026-08-30) — [`AGENTS.md`](AGENTS.md) §5 rule 1 lists the conditions that would trigger a revisit.

**Frontend modules** (`js/`, dependency order): `config.js` (model registry, colors, prompts) → `dom.js` → `state.js` → `wasm-engine.js` (Rust Wasm bridge) → `utils.js` → `ui.js` → `auth.js` → `chat.js` → `app.js` (entry). Extracted from the original inline monolith with token-level parity verification (the one-off `tools/verify-parity.js` was retired in 2.9.3 once the migration was long finished). Details: [`js/README.md`](js/README.md).

**Rust WebAssembly subsystem:** `crates/abot_core` (single-pass markdown parser, AST XSS sanitizer, inverted index BM25 search, ChaCha20-Poly1305 chat vault) + `crates/abot_wasm` (`wasm-bindgen` bridge compiling to `wasm32-unknown-unknown` in `/vendor/wasm/`), driven by `js/wasm-engine.js` with instant JS fallback.

**Backend architecture:** `server.js` (Express, local dev) and `api/chat.js` (Vercel serverless) share [`lib/chat-security.js`](lib/chat-security.js) and [`lib/chat-providers.js`](lib/chat-providers.js) so prod and local enforce identical auth, validation, rate limits, Thinking payload builders, and streaming normalization.

---

## Security & quality gates

This is the part most portfolio projects skip.

- **Hardened serverless proxy** (`api/chat.js`): IP-scoped guest limits, optional distributed **Upstash Redis** rate limiting (`UPSTASH_REDIS_REST_*`), verified-email enforcement (Firebase Admin), request size & output token caps (`MAX_OUTPUT_TOKENS`), generic error envelopes, and optional **`PAID_MODE=true`** guard (enforcing exact `ALLOWED_MODEL_IDS` allowlists and restricting costly features for anonymous guests without disturbing free-tier setups) — provider keys never reach the browser
- **Strict CSP + security headers** in `vercel.json` (nosniff, frame-deny, HSTS, `'wasm-unsafe-eval'`, SHA-256 hash-pinned inline blocks, locked-down `connect-src`)
- **Firestore rules**: per-user isolation (`users/{uid}` only, everything else denied) — [`firestore.rules`](firestore.rules)
- **Test suite** (`bun run test`) — one entry point, `tools/test-runner.js`, running four suites and aggregating their results:
  - `tests/chat-security.test.js` — backend security, paid-mode policy & provider normalization contract
  - `tools/smoke-node.js` — jsdom runtime walk of logged-out/logged-in init paths
  - `tools/interaction-test.js` — clicks **every shell control** in jsdom and asserts the visible effect
  - `tools/cycle-test.js` — behavior regressions (e.g. mobile keyboard dismissal after send)
- **Rust Systems suite** (`bun run test:rust` / `cargo test --workspace`): unit tests verifying markdown tag escaping, quote-aware HTML sanitization, exact and fuzzy search scoring, and round-trip ChaCha20 vault encryption/decryption
- **Wasm build pipeline** (`bun run build:wasm`): compiles `crates/abot_wasm` to `/vendor/wasm/` via `wasm-pack`
- **Plus**: ESLint (`bun run lint`), acorn syntax check of every JS file (`bun run check`), TypeScript checking via JSDoc (`bun run typecheck`), HTML validity (`bun run test:html`), Python security-header + endpoint audit (`bun run test:security`, needs local server), real-browser UI audit with 11 hard-fail groups (`bun run ui:audit`, needs local server), Playwright E2E (`tools/test-playwright.py`), visual regression (`bun run visual:local`)
- **Pre-commit hook** runs version sync, syntax check, and ESLint on every commit (`.githooks/`, wired by `bun install`)

---

## Getting started

```bash
bun install             # installs deps + wires .githooks via prepare
cp .env.example .env    # fill in Firebase + provider keys (optional PAID_MODE / Redis / Tavily)
node server.js          # local dev server (mirrors the Vercel function)
bun run watch:css       # in another terminal, if you're touching styles
```

**Environment variables** (see [`.env.example`](.env.example)): Firebase client config, Google OAuth client ID, Firebase Admin service-account JSON, and the four provider keys (`GEMINI_API_KEY`, `GROQ_API_KEY`, `NVIDIA_API_KEY`, `OPENROUTER_API_KEY`). Optional production switches (`PAID_MODE=true`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `TAVILY_API_KEY`) harden the app for paid billing keys without changing default free-tier behavior.

**Deploy:** push to `main` → Vercel serves `index.html`, `/vendor/wasm/`, and `api/chat.js` as a serverless function (60 s max duration for long streams).

---

## Project layout

```
index.html            # app shell (single page)
crates/               # Rust workspace (abot_core + abot_wasm Wasm bindings)
vendor/wasm/          # compiled wasm-bindgen JS + release wasm32 binary
js/                   # frontend ES modules (see js/README.md)
api/chat.js           # Vercel serverless proxy (production)
server.js             # local dev mirror of api/chat.js
lib/                  # shared backend security (chat-security.js) & provider router (chat-providers.js)
src/input.css         # Tailwind source + design tokens → dist/output.css
tests/ tools/         # security tests, interaction/cycle/smoke/visual suites
docs/                 # commit log, project info, bug registry, plans, paste-kits
```

## Docs worth reading

- [`docs/COMMIT-HISTORY.md`](docs/COMMIT-HISTORY.md) — full versioned commit history
- [`docs/BUGS-AND-FIXES.md`](docs/BUGS-AND-FIXES.md) — bug registry: symptom → root cause → fix, 49 entries and counting
- [`AGENTS.md`](AGENTS.md) — the operating brief (branch discipline, quality gates, hard rules)

## License

© 2026 ABu. All rights reserved. The source is not licensed for reuse, modification, or redistribution.

In active development — new features ship regularly.

