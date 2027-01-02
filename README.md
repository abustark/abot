# ABot — AI Chat Hub

> 📄 **[`docs/PROJECT-INFO.md`](docs/PROJECT-INFO.md)** — structured project facts (stack + exact versions, architecture, metrics, keyword tags) for quick reference, resumes, and portfolio summaries.

**One calm place to talk to 34 models from 4 providers** — Google Gemini, Groq, NVIDIA NIM, and OpenRouter's free tier — with streaming, markdown, and a warm, Claude-style design system. No framework, no build step for the app itself: vanilla ES modules all the way down.

> **Live demo:** https://abot-ai.vercel.app/
> **Repo:** https://github.com/abustark/abot

---

## Screenshots

| Chat · light | Chat · dark |
|:---:|:---:|
| <img src="docs/screenshots/chat-light-desktop.png" alt="ABot chat in the light theme: a question and a markdown answer with a heading, list and code block" width="520"> | <img src="docs/screenshots/chat-dark-desktop.png" alt="The same chat in the dark theme" width="520"> |

| Model selector — 34 models, 4 providers | Command palette — `Ctrl+K` |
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
- 34 live models across **Google Gemini** (direct SSE streaming), **Groq**, **NVIDIA NIM**, and **OpenRouter** free tier
- **Hybrid BYOK (Bring Your Own Key)** — optional client-only keys for **Gemini**, **Groq**, **NVIDIA NIM**, **OpenRouter**, plus **multiple saved custom OpenAI-compatible HTTPS providers** (DeepSeek, Qwen, Kimi, OpenCode, Cline, or any endpoint) in the **Account menu**, with SSRF-hardened stateless `X-Provider-Key` pass-through, masked display, read-only key checks & live **Fetch** model lists, **BYOK only** switch, per-chat parameter tuning, side-by-side 2-model **Compare**, and **BYOK-only image/PDF/text attachments**
- **OpenRouter Auto (Free)** — an auto-failover router that picks the best available free model
- Per-provider identity colors, per-chat model theming, and live **Thinking** + **Web Search** toggles with capability gating

**Chat experience**
- SSE streaming with throttled rendering (~100 ms flushes — no UI-thread freeze on phones), stop-generation via `AbortController`, clean mid-stream chat-switch isolation, and live follow-scroll with jump-to-latest pill
- Collapsible **Thinking** accordions (Gemini `includeThoughts`, Groq `reasoning`, NVIDIA `reasoning_content`, OpenRouter reasoning with `{ exclude: true }` support for mandatory-reasoning `:free` models, and `<think>` tags) with full-width clickable toggle bar, bulleted list markers, auto-formatted paragraph spacing, timeline guide styling, per-model toggle reset, and touch tap toasts on locked chips + collapsible single-line **Searched** bar above replies and clickable **Sources** drawer below replies (favicons inside expanded pills only)
- Full markdown with calibrated `h1–h6` headings, rich nested & task-list bullets, clickable auto-linked URLs (`↗`), GitHub-style callout alerts, lazy syntax highlighting (code cards with **Lines**, **Wrap**, **Open** side-by-side **Artifact / Canvas drawer**, **Save**, **Copy**), vertically & horizontally scrollable **GFM table cards** (opaque sticky headers, column dividers, **Expand**, **Copy** TSV, formula-safe **CSV** export), dotted **`A`** loader, clean `■ Response stopped` chip, live wait timer with one-tap fast-model switch, lazy local **KaTeX** math and **Mermaid** diagrams (`securityLevel: 'strict'`), and error cards with **Retry** + **Switch model**
- Optional timestamps, TTS (auto-read + per-message speak/stop), **manual continuous voice input** (Web Speech API, single red pulsing mic), composer **slash commands** (`/`), **prompt navigator** (3+ prompts), per-chat message search, draft leave-guard

**Chat management**
- New / pin / date-grouped sidebar (`Pinned`, `Today`, `Yesterday`, `Last 7 days`, `Older`), inline rename, reply fork/branch, delete-with-confirm, **folders** + filter chips, **Select / Deselect** bulk Vault export & bulk delete
- Single lossless **Export chat** (`.json`) + **Export Vault** (encrypted `.vault.json`), **Settings → Import chat** (auto-decrypts `abot-vault-v1` and `abot-vault-v2` single/bundle backups), sidebar search
- Prompt library with 15 built-in presets (Core, Build & Work, Creative) + **custom saved presets** (`localStorage`)

**Auth & accounts**
- Email/password (signup, login, forgot-password, email-verification gate), Google sign-in (FedCM Active Mode with `accounts.google.com` / `lh3.googleusercontent.com` preconnect + popup fallback), and a **guest mode** (5-message limit + upgrade modal, fast optimistic entry) so visitors can try it instantly; sign-out resets overlays/scroll locks cleanly, and the auth demo preview reserves fixed height so the sign-in card never shifts during animation

**Rust & WebAssembly Dual-Engine (Compiled to `/vendor/wasm/`)**
- Compiled **Rust streaming markdown parser and HTML sanitizer** (`crates/abot_core/src/markdown.rs` → `vendor/wasm/abot_wasm_bg.wasm`) — single-pass rendering with quote-aware attributes, entity/control-char normalized URL allowlists, and strict XSS defense
- Sub-millisecond **offline BM25 & typo-tolerant fuzzy search** (`crates/abot_core/src/search.rs`) indexing conversation histories with UTF-8 snippet highlight offsets
- **Zero-knowledge chat vault (`abot-vault-v2`)** (`crates/abot_core/src/vault.rs`): 256-bit ChaCha20-Poly1305 AEAD authenticated encryption, CSPRNG random salt/nonce (`getrandom`), 600,000 PBKDF2-HMAC-SHA256 iterations, Deflate compression, and no plaintext checksum (legacy `v1` decryptable)
- **Dual-engine architecture**: native dynamic `import()` loads Wasm under strict CSP (`'wasm-unsafe-eval'`, no `'unsafe-eval'`) with deterministic JavaScript fallback (`marked` + WebCrypto AES-256-GCM)

**Chrome & platform**
- Warm oxblood-and-bone design system with **Smoked Obsidian** dark-mode glass, double-edge specular rim on prompt preset chips, clean 360° circular rims on floating round buttons, composer focus glow that clears immediately on send, optimistic instant model switching, and static mobile zoom handling (`--kb-h` zoom guard + viewport lock)
- Command palette (`Ctrl+K`), **Focus mode** (`Alt+F`), reading **Width** (`Comfort`/`Wide`) & **Text size** (`S`/`M`/`L`), scroll progress hairline, composer **`↑`/`↓` prompt history**, keyboard shortcuts (`Alt+N`, `Alt+/`, `Ctrl+Shift+E`, `Ctrl+Shift+C`, `?`), floating **Settings** card with wrapping hover descriptions (import, Vault backup, reading preferences, haptics on touch, shortcuts on desktop, diagnostics, **Report error or suggestion** via rate-limited `/api/feedback` → private GitHub Issues with Copy/Share/Download fallbacks)
- Toast stack with swipe-dismiss, skeleton screens, tooltips, dark/light pre-paint theme guard
- **Installable PWA**: manifest + service worker (`abot-cache-v117`) with non-disruptive **New version available · Refresh** update toast, safe-area insets, mobile keyboard dock, matching dark-square white favicons, PWA icons, and Apple touch icon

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

**Why no framework?** Deliberate, settled decision — revisit only if ABot grows multiple complex views, deeply nested shared state, or a team mandate.

**Frontend modules** (`js/`, dependency order): `config.js` (model registry, colors, prompts) → `dom.js` → `state.js` → `wasm-engine.js` (Rust Wasm bridge) → `utils.js` → `ui.js` → `auth.js` → `chat.js` → `app.js` (entry). Extracted from the original inline monolith with token-level parity verification (the one-off `tools/verify-parity.js` was retired in 2.9.3 once the migration was long finished). Details: [`js/README.md`](js/README.md).

**Rust WebAssembly subsystem:** `crates/abot_core` (single-pass markdown parser, AST XSS sanitizer, inverted index BM25 search, ChaCha20-Poly1305 chat vault) + `crates/abot_wasm` (`wasm-bindgen` bridge compiling to `wasm32-unknown-unknown` in `/vendor/wasm/`), driven by `js/wasm-engine.js` with instant JS fallback.

**Backend architecture:** `server.js` (Express, local dev) and `api/chat.js` (Vercel serverless) share [`lib/chat-security.js`](lib/chat-security.js) and [`lib/chat-providers.js`](lib/chat-providers.js) so prod and local enforce identical auth, validation, rate limits, Thinking payload builders, and streaming normalization.

---

## Security & quality gates

This is the part most portfolio projects skip.

- **Hardened serverless proxy** (`api/chat.js` + `server.js`): IP-scoped guest limits (proxy headers trusted only with `VERCEL=1` or `TRUST_PROXY=1`), optional distributed **Upstash Redis** or Firestore Admin rate limiting, Firebase JWT + revocation check (`CHECK_REVOKED_TOKENS`), verified-email enforcement, `256kb` JSON payload & output-token caps (`MAX_OUTPUT_TOKENS`), generic error envelopes, strict `ALLOWED_MODEL_IDS` allowlist (plus optional `PAID_MODE=true` guest restrictions), and stateless optional BYOK (`X-Provider-Key` never stored or logged, custom OpenRouter IDs gated strictly to OpenRouter BYOK keys) — server provider keys never reach the browser
- **Strict CSP + security headers** in `vercel.json` and `server.js` (nosniff, frame-deny, HSTS, `Permissions-Policy: microphone=(self)`, `'wasm-unsafe-eval'`, SHA-256 hash-pinned inline blocks, locked-down `connect-src`)
- **Firestore rules**: per-user isolation with schema/type/size validation (`users/{uid}/chats/{chatId}` only; `_rateLimits` and everything else denied) — [`firestore.rules`](firestore.rules)
- **Package manager & CI**: single committed **`bun.lock`** (`bun install --frozen-lockfile`), `.gitattributes` LF enforcement for Tailwind CSS builds, and active GitHub Actions CI (`.github/workflows/ci.yml`) running lint, syntax check, Rust `cargo test --workspace`, CSS freshness, and all 4 jsdom suites on every push to `main`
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
vendor/               # marked, highlight.js, katex (woff2), mermaid, wasm/
js/                   # 16 frontend ES modules (see js/README.md)
api/chat.js           # Vercel serverless proxy (production)
server.js             # local dev mirror of api/chat.js
lib/                  # shared backend security (chat-security.js) & provider router (chat-providers.js)
src/input.css         # Tailwind source + design tokens → dist/output.css
tests/ tools/         # security tests, interaction/cycle/smoke/visual/audit suites
docs/                 # commit log, project info, bug registry, deployment guide, screenshots
```

## Docs worth reading

- [`docs/COMMIT-HISTORY.md`](docs/COMMIT-HISTORY.md) — full versioned commit history
- [`docs/BUGS-AND-FIXES.md`](docs/BUGS-AND-FIXES.md) — bug registry: symptom → root cause → fix, 49 entries and counting

## License

© 2026 ABu. All rights reserved. The source is not licensed for reuse, modification, or redistribution.

In active development — new features ship regularly.

