# ABot — Project Info Sheet (source of truth for resume & portfolio summaries)

> **Purpose:** a concise, factual reference sheet for writing a resume "Projects"
> entry, a portfolio summary, a LinkedIn post, or interview talking points for
> ABot — without reading the code.
> **Current as of:** **v3.6.2** · 2027-01-02 · branch `main`.

---

## 0. Scope & accuracy guidelines (read before writing copy)

**Use only the facts in this sheet.** Do not invent users, traffic, revenue, funding, partnerships, team size, or timelines. If a number is not here, it does not exist.

**The project is private.** The GitHub repo (`abustark/abot`) is private and the code is all rights reserved (`"license": "UNLICENSED"`). Therefore:

- never describe ABot as open source;
- never put the repo URL in a public post — outsiders get a 404. Link the live demo instead, and offer a code walkthrough on request;
- never offer the code for reuse or imply a license to copy it.

**Claims you may make:** 34 live models across 4 provider APIs (Gemini, Groq, NVIDIA NIM, OpenRouter) · vanilla ES modules, no framework, no app bundler · compiled Tailwind design system with a warm oxblood-and-bone palette · compiled Rust/WebAssembly (`wasm32-unknown-unknown`) client acceleration engine · collapsible Thinking & grounded Web Search drawers · SSE streaming through a hardened serverless proxy with optional `PAID_MODE` + Upstash Redis rate limiting · Firebase Auth (email, Google, guest) + Firestore · encrypted `.abot-vault` backup export/import · installable PWA · strict CSP and security headers · 4 JS/Node test suites + Rust Cargo unit tests · 49-entry bug registry · enforced one-version-per-release workflow.

**Claims about visibility — read carefully before writing a public post:**

- The **live site is public** and may be linked and screenshotted freely.
- The **repo is private**. Never publish the repo URL (outsiders get a 404) and never imply the source is open source or reusable.
- The README and the site footer read **"© 2026 ABu. All rights reserved."** with an *"In active development — new features ship regularly"* line. You may quote that positioning, but don't describe a formal license beyond "proprietary / all rights reserved."
- The project ships **real product screenshots** (chat, model selector, command palette, mobile) — describe them as present; they are in `docs/screenshots/`.

**Claims you must not make:**

- **No scale claims.** No user counts, traffic, retention, revenue, or "production at scale" — none are measured, and the rate limiter is explicitly per-warm-instance (documented limitation, not a distributed limiter).
- **Don't say "tests pass" about a release** unless the gate suite was actually run for it. Say "ships with four automated suites" instead.
- **Don't call it TypeScript.** Types are JSDoc, checked with `tsc` in check-only mode.
- **Don't claim WCAG certification.** Say "accessibility-minded: focus-visible states, aria-labelled controls, reduced-motion support".
- **Don't claim every model is always available.** All provider keys are free tier; models can be rate-limited, rotated, or retired upstream without notice.
- **Don't claim the demo is unlimited.** Guest mode caps at 5 messages and shared provider quotas can make it busy.
- **Don't call the design a "Claude clone".** Call it "a warm editorial design system (oxblood & bone)".

**Voice by target:**

| Target | Shape |
|---|---|
| Resume | 3–5 verb-first bullets, numbers from §6, keywords from §8 |
| Portfolio | one readable paragraph + feature list + stack chips |
| LinkedIn | 2–3 short paragraphs, first person, demo link, one caveat line |
| Interview | architecture from §3, hardest problems from §7 |

**Demo caveat line (use whenever you link it):** *"Live demo — free-tier keys, so it may be busy; guest mode gives you 5 messages without signing up."*

**Keep this sheet current:** bump the version and date in §1 when the app ships; generated copy must never cite a stale version.

---

## 1. Project identity

| Field | Value |
|---|---|
| Name | **ABot — AI Chat Hub** |
| Type | Full-stack web application (multi-model AI chat client + hardened serverless proxy) |
| Author | ABu / Basith AbuSyed (`abustark` on GitHub) |
| Live site | https://abot-ai.vercel.app/ |
| Source | private GitHub repo `abustark/abot` (access on request) |
| License | private, all rights reserved (`"license": "UNLICENSED"`); site footer © 2026 ABu |
| Version | **3.6.2** (2027-01-02) |
| Status | Actively maintained. Features live 34-model routing (OpenRouter mandatory-reasoning `{ exclude: true }` fix, modality capability icons & upfront vision/PDF gates, baseline Fast/Slow + `504` timeout health badges & live wait card with one-tap switch), hybrid stateless BYOK in the account menu (4 built-in providers + multiple SSRF-hardened custom OpenAI-compatible HTTPS endpoints, read-only **Fetch** model lists, **BYOK only** toggle, integrated composer rail for prompt role / **Compare** / **Tune**, and **BYOK-only image/PDF/text attachments**), side-by-side **Artifact / Canvas drawer** (Code + sandboxed HTML/SVG/Markdown/Mermaid Preview), **GFM table cards** (Copy TSV + formula-safe CSV export), **Focus mode**, reading **Width** & **Text size** controls, composer **`↑`/`↓` prompt history**, reading scroll progress hairline, clean `■ Response stopped` pills, full-width clickable Thinking bar with list bullets, dotted `A` loader, dark-square white favicons / PWA / Apple touch icons, compiled Rust Wasm subsystem, lazy KaTeX & Mermaid, manual continuous voice input, folders/bulk Select-Deselect, encrypted `abot-vault-v2` export/import, OpenGraph/Twitter link previews, and optional paid-tier production security (`PAID_MODE`) |
| Stack | Vanilla ES modules · Tailwind 3.4 (compiled) · Rust (Wasm32) Systems Engine · Vercel serverless + Express mirror · Firebase Auth/Firestore · 4 AI providers |

**One-liners (pick by context):**

- *10 words:* Multi-model AI chat hub with streaming, search, hardened proxy.
- *25 words:* ABot is a vanilla-JS chat hub routing 34 configured models across Google Gemini, Groq, NVIDIA NIM and OpenRouter free tier, with SSE streaming and Firestore chat storage.
- *Elevator pitch:* ABot is one calm place to talk to 34 models from 4 free-tier providers. Pick a model, stream answers with markdown and syntax highlighting, search chats, use TTS, export/import, and drive everything from a command palette — behind a hardened serverless proxy with rate limits, email-verified auth and strict security headers, wrapped in a warm oxblood-and-bone dark/light PWA.

---

## 2. Tech stack — exact versions

| Category | Technology | Version | Role |
|---|---|---|---|
| Runtime | Node.js | unpinned (Express 4 + Vercel serverless) | Local + serverless backends |
| HTTP framework | Express | ^4.18.2 | Local dev server (`server.js`) |
| Hardening | helmet | ^8.1.0 | CSP + security headers (local mirror of `vercel.json`) |
| Rate limiting | express-rate-limit | ^8.7.0 | General 100 req/15min per IP |
| Auth (server) | firebase-admin | ^12.7.0 | `verifyIdToken` + email-verification gate |
| Env | dotenv | ^16.3.1 | `.env` config |
| Package Manager | Bun | v1.4.4 (`bun.lock`) | Sole lockfile; CI runs `bun install --frozen-lockfile` |
| Frontend | Vanilla HTML/CSS/JS | ES modules, **zero frameworks, zero app build step** | `index.html` + `js/` (16 ES modules) |
| Styling | Tailwind CSS | ^3.4.13 | `src/input.css` → `dist/output.css` (Smoked Obsidian glass + unified specular rims) |
| Styling plugin | @tailwindcss/typography | ^0.5.16 | Markdown prose |
| CSS pipeline | autoprefixer + postcss | ^10.4.21 / ^8.5.6 | `bun run build:css` |
| Auth (client) | Firebase compat SDKs | v9.22.1 (deferred) | Email/password, Google, anonymous guest |
| Sign-in | Google Identity Services | `gsi/client` | Google popup + credential flow |
| Database | Cloud Firestore | client SDK, schema-validated owner-only rules (`users/{uid}/chats/{chatId}`) | Chat CRUD |
| AI (direct) | Google Gemini API | `generativelanguage.googleapis.com` (`:streamGenerateContent?alt=sse`), `x-goog-api-key` | 8 `google/*` models (4 Hydrogen, 3.8/3.7/3.6/3.5 Flash, 3.5/3.1 Flash Lite, 2.5 Flash) |
| AI (OpenAI-compat) | Groq | `api.groq.com/openai/v1/chat/completions` | 3 `groq/*` models (`gpt-oss-120b`, `gpt-oss-20b`, `qwen/qwen3.8-27b`) |
| AI (OpenAI-compat) | NVIDIA NIM | `integrate.api.nvidia.com/v1/chat/completions` | 12 live `nvidia/*` models (`nemotron-3.5/*`, `nemotron-3-nano-omni`, `kimi-k3.1-pro`, `glm-5.3-flash`, `qwen4-35b-a3b`, `inkling-2-small`, `inkling-2-mini`, `step-5-preview`, `minimax-m3.1-flash`, `laguna-xs-2.1`) |
| AI (OpenAI-compat) | OpenRouter | `openrouter.ai/api/v1/chat/completions` | 10 active `*:free` models + `openrouter/free` auto-router |
| AI (BYOK custom) | Any HTTPS OpenAI-compat endpoint | User-supplied HTTPS base URL (`X-BYOK-Base-Url`, SSRF-hardened) | DeepSeek, Qwen, Kimi, OpenCode, Cline, or any custom endpoint (`custom/<model-id>`) |
| Markdown | marked (vendored) | `vendor/marked.min.js` 43 KB (+ npm `^18.0.11`) | JS fallback renderer |
| Highlight | highlight.js (vendored) | `vendor/highlight.min.js` (+ npm `^11.12.0`) | Lazy on first code block |
| Math & Diagrams | KaTeX + Mermaid (vendored) | `vendor/katex/` (0.16.21, 20 woff2 fonts) + `vendor/mermaid.min.js` (11.4.1) | Lazy on demand (`securityLevel: 'strict'`) |
| Systems Core | Rust (`crates/abot_core`) | 2021 edition | Streaming markdown parser, URL-allowlist HTML sanitizer, fuzzy/keyword search, zero-knowledge Vault v2 |
| WebAssembly | wasm-bindgen + wasm-pack (`crates/abot_wasm`) | ^0.2.92 / ^0.13.1 | Compiled `wasm32-unknown-unknown` binary in `vendor/wasm/` |
| Cryptography | chacha20poly1305 + pbkdf2 + sha2 + getrandom | ^0.10 / ^0.12 / ^0.10 / ^0.2 | Zero-knowledge Vault v2 (CSPRNG salt/nonce, 600k PBKDF2-HMAC-SHA256, ChaCha20-Poly1305 AEAD, no plaintext checksum) |
| Compression | flate2 | ^1.0 | Deflate compression for compact encrypted vault backups |
| Fonts | Self-hosted woff2 | 7 app fonts in `dist/fonts/` (all 7 precached) + 20 KaTeX fonts | Plus Jakarta Sans / Cabinet Grotesk / JetBrains Mono / Source Serif 4 |
| PWA | Hand-written service worker + manifest | `abot-cache-v119`, 34 precached assets | Installable, offline shell + Wasm + fonts cache + update toast |
| Screenshots | 5 PNG product captures + 3 WebP auth captures in `docs/screenshots/` (1.1 MB total) | README hero section |
| Versioning | `tools/sync-version.js` + `.githooks/` | one version per request batch, `.10` rollover | Writes `APP_VERSION` + `package.json` version, verifies the commit subject |
| Testing | jsdom + Cargo | `^30.0.1` / Rust std | interaction / cycle / smoke / security JS suites + Cargo Rust unit tests |
| Syntax | acorn + acorn-walk | ^8.18.0 / ^8.3.5 | `bun run check` |
| Bundling helper | esbuild | ^0.28.2 | Vendor builds |
| Browser QA | puppeteer-core | ^25.11.0 | `visual-check.js`, `ui-audit.js`, screenshot capture |
| Types | TypeScript (check-only) | ^5.9.3 | `tsc -p jsconfig.json` (`allowJs`) |
| Lint | ESLint | ^9.39.5 + `@eslint/js` + `globals` | `bun run lint`, pre-commit hook |
| Hosting (prod) | Vercel Serverless | `api/chat.js`, `maxDuration 60` | Production deployment |
| VCS | Git / GitHub | `main` + `arena/01a03fe9-abot` (on-demand fast-forward mirror) | v3.6.2 head |
| CI | GitHub Actions | `.github/workflows/ci.yml` | Runs `bun install --frozen-lockfile`, lint, syntax check, `cargo test --workspace`, CSS freshness, and all 4 jsdom suites on pushes to `main` |

---

## 3. Architecture (how it fits together)

- **No-framework frontend, compiled CSS only:** `index.html` + `js/app.js` entry with a strict module order (`config → dom → state → wasm-engine → utils → ui → auth → chat → app`), plus `auth-preview`, `palette`, `sparkles` and `dotloader` for isolated UI behaviour. Tailwind is compiled separately — the app itself has no bundler step.
- **Dual backend, shared security & provider cores:** local Express `server.js` (CJS) mirrors Vercel serverless `api/chat.js` (ESM); both share [`lib/chat-security.js`](lib/chat-security.js) (validation, `PAID_MODE` catalog allowlist, IP-scoped guest limits, optional Upstash Redis distributed limiter, email gate, `MAX_OUTPUT_TOKENS`) and [`lib/chat-providers.js`](lib/chat-providers.js) (streaming normalization, Thinking payloads, free & native Web Search grounding).
- **Provider routing & features:** `*:free` / `openrouter/free` route to OpenRouter; `google/*` → Gemini `:streamGenerateContent?alt=sse`; `groq/*` → Groq; `nvidia/*` → NIM. Thinking triggers provider-specific payloads (`generationConfig.thinkingConfig.includeThoughts`, Groq `include_reasoning`/`reasoning_format`, NVIDIA `enable_thinking`, OpenRouter `reasoning`) and normalizes into collapsible `<details class="thinking-block">` accordions. Web Search uses Google Search grounding on Gemini, `:online` on paid OpenRouter, and Tavily (if configured) or DuckDuckGo Instant / Wikipedia JSON grounding on free endpoints with collapsible `<details class="sources-block">` links.
- **Firebase data model:** `users/{uid}/chats/{chatId}` with owner-only Firestore rules; everything else denied. All chat CRUD is per-user.
- **Key isolation & stateless BYOK:** server provider keys never leave the server — `POST /api/chat` (SSE) verifies the Bearer Firebase JWT, rate-limits and validates (40 messages / 8k chars per message / 200k total / 256 KB JSON / bounded output tokens), and proxies upstream. Users may optionally supply their own key via HTTPS `X-Provider-Key` (stored client-only in `sessionStorage` or opt-in `localStorage`, never written to Firestore or backups, never logged, routed strictly to the matching provider).
- **Static allowlist:** `server.js` + `vercel.json` serve only `index.html`, `dist/`, `js/`, `vendor/` (including `vendor/wasm/`), the service worker, manifest and icons; `.env`, `service-account-key.json` and `.git/` return 404.
- **Strict CSP:** `script-src 'self' 'wasm-unsafe-eval'` plus two SHA-256-pinned inline pre-paint blocks (theme boot + service-worker registration), with `connect-src` locked to the Firebase and AI endpoints.
- **Rust WebAssembly Dual-Engine Subsystem (`crates/` → `vendor/wasm/` + `js/wasm-engine.js`):** Standalone Rust workspace (`crates/abot_core` and `crates/abot_wasm`) compiled to `vendor/wasm/abot_wasm_bg.wasm` + `abot_wasm.js`. Loaded by `js/wasm-engine.js` for Wasm markdown sanitization, BM25/fuzzy search, and ChaCha20-Poly1305 `.abot-vault` encryption/decryption, with deterministic JS/WebCrypto fallback parity.
- **Repo layout:** CI lives at `.github/workflows/ci.yml`. `crates/` holds Rust crates; `vendor/wasm/` holds compiled Wasm artifacts; `lib/` holds shared backend security + provider streaming logic; `docs/` holds commit log, bug registry, project info and screenshots; `tools/` holds gate scripts.

---

## 4. Feature inventory (technical depth for bullet generation)

1. **34 configured live models** (`js/config.js MODEL_CONFIG`): 8 Gemini direct (4 Hydrogen, 3.8 Flash, 3.7 Flash, 3.6 Flash, 3.5 Flash, 3.5 Flash Lite, 3.1 Flash Lite, 2.5 Flash), 3 Groq (GPT-OSS 120B — default, GPT-OSS 20B, Qwen 3.8 27B), 12 NVIDIA NIM (`nemotron-3.5-super-vl`, `nemotron-3.5-lightning`, `nemotron-3.5-bolt`, `nemotron-3-nano-omni`, `kimi-k3.1-pro`, `glm-5.3-flash`, `qwen4-35b-a3b`, `inkling-2-small`, `inkling-2-mini`, `step-5-preview`, `minimax-m3.1-flash`, `laguna-xs-2.1`), and 10 OpenRouter `:free` models + `openrouter/free` auto-failover router (`glm-5.3:free`, `intellect-4:free`, `particle-1:free`, `flint-v1.1:free`, `gemma-4-*`, `nemotron-*`, `lfm-3-1.7b`).
2. **SSE streaming + Thinking accordions** — unified multi-provider streaming across all 4 built-in providers plus custom OpenAI-compatible HTTPS endpoints (including streamed Gemini SSE), 100 ms throttled rendering, dotted `A` loader with blinking cursor hidden until text streams, full-width clickable `<details class="thinking-block">` reasoning trace viewer (`"Thinking…"` → `"Thought for Xs"`) with coral bullet markers, `formatThinkingText()` paragraphing and timeline border, OpenRouter `:free` `{ exclude: true }` support for mandatory-reasoning endpoints, per-model toggle reset on switch, touch tap toasts on locked chips, stop-generation via `AbortController`, clean stream abort on chat switch, live follow-scroll + jump-to-latest pill, error cards with one-click retry.
3. **Web Search grounding + Sources** — Gemini native `google_search`, paid OpenRouter `:online` citations, and free server-side search grounding (`TAVILY_API_KEY` or Bing/Google News RSS + DuckDuckGo Instant + Wikipedia JSON) with conversational filler stripping in `extractSearchQuery()`, minimal non-leaking system context, and collapsible `<details class="sources-block">` citations.
4. **Markdown, tables, code & Artifact drawer** — Rust Wasm markdown/sanitizer (`renderMarkdownDual`) with vendored `marked` fallback, calibrated `h1–h6` heading hierarchy, coral/nested bullet & numbered lists, visual GFM task checkboxes, bare-URL auto-linking with safe external `↗` links, GitHub-style callout alerts (`[!NOTE]`–`[!CAUTION]`), refined `hr`/`img`/`kbd`/`mark`/`dl`/`details`, lazy `highlight.js` code cards (**Lines**, **Wrap**, **Open** side-by-side Artifact/Canvas drawer, **Save**, **Copy**), vertically+horizontally scrollable **table cards** with opaque sticky headers, column dividers, zebra rows, **Expand** workspace view, **Copy** TSV, and formula-safe **CSV** export, dotted **`A`** loader, clean `■ Response stopped` chip, lazy local **KaTeX** and **Mermaid** (`securityLevel: 'strict'`).
5. **Chat management** — new / pin / date-grouped sidebar (`Pinned`, `Today`, `Yesterday`, `Last 7 days`, `Older`), inline rename, fork/branch from any AI reply, delete-with-confirm, per-chat draft persistence, message search across body/thinking/sources with safe match highlighting and field badges, draft leave-guard.
6. **Timestamps + composer meta** — per-message timestamp toggle, context-window and character-cap indicator below the composer, clean `@media print` layout.
7. **Export/import & Encrypted Vault** — JSON, Markdown (with collapsible thought process and numbered sources), and zero-knowledge ChaCha20 `.abot-vault` single-chat or all-chats bundle export via an in-app passphrase modal (confirm + strength hint) from the chat `⋮` menu, account menu, and `Ctrl+K` palette; smart import auto-detects and decrypts single-chat and bundle vault payloads.
8. **TTS** — per-message speak/stop (strips inline thought tags) + auto-read toggle (`abot-auto-tts`), `stripForSpeech` cleanup.
9. **Prompt library** — 15 presets in three groups per chat. **Core (4):** ABot Default, Concise Direct, Deep Analyst, ELI5 Explainer. **Build & Work (6):** Code Architect, Code Reviewer, Debugger, SQL & Data, Technical Writer, Email Polisher. **Creative (5):** Creative Writer, Brainstorm Partner, Socratic Tutor, Sarcastic Pirate, Game Master.
10. **Auth trio** — email/password (signup, login, forgot-password, verification gate blocking unverified password accounts with 403), Google sign-in (FedCM Active Mode with `accounts.google.com`/`lh3.googleusercontent.com` preconnect + popup fallback), anonymous guest (5-message limit + upgrade modal, fast optimistic entry, IP-scoped server rate limiting, `linkGuestToGoogle` merge path), and clean sign-out overlay/scroll-lock reset (`resetShellOverlays()`).
11. **Command palette, model picker, reading controls & shortcuts** — `Ctrl+K` palette (all chats, pinned first, Focus mode, reading width, Artifact workspace, copy last reply, vault backup, shortcuts, diagnostics), searchable model picker with pinned Favorites, BYOK-first group ordering, capability icons (image/thinking), and baseline Fast/Slow + `504`/latency health pills, persisted **Focus mode** (`Alt+F`), **Comfort/Wide** reading width, **S/M/L** text size, scroll progress hairline, composer **`↑`/`↓` prompt history**, `Alt+N` new chat, `Alt+/` search focus, `Ctrl+Shift+E` Artifact toggle, `Ctrl+Shift+C` copy last reply, `?` shortcuts modal, Enter/Shift+Enter send, Esc handling.
12. **Design system — oxblood & bone**: light canvas `#f7f6f3`, ink `#16130f`, oxblood accent `#7d1f3d` (9.1:1), danger orange-red `#c2410c`; dark canvas `#141210`, rose accent `#e08a9e` (7.4:1). Serif display + sans body, provider identity colours, and a four-hue "provider seam" on the auth page.
13. **Auth page as a product demo** — three-model rotating reply thread over four real developer prompts inside a reserved-height (`contain: layout`) container so animations never shift the sign-in card on mobile or desktop.
14. **PWA** — `manifest` (standalone, `#141210`), service worker `abot-cache-v100` precaching 33 assets including all 7 self-hosted fonts (same-origin GET only, skips `/api/`), non-disruptive update toast, safe-area insets, static mobile zoom lock + zoom-guarded `--kb-h` keyboard dock, diagnostics & offline cache reset modal.
15. **Chrome details** — toast stack with swipe-dismiss, skeleton shimmer, tooltips, dark/light pre-paint theme guard + View-Transition crossfade, optional 10 ms mobile haptic tick.
16. **Security, Hybrid BYOK & Paid-Key Mode** — strict CSP, security headers, Firebase JWT + email gate, `MAX_OUTPUT_TOKENS` ceiling, optional stateless BYOK in the account menu (`X-Provider-Key`, **BYOK only** switch, read-only `{ action: 'testKey' }` probe, custom OpenRouter model IDs, SSRF-hardened 5th custom OpenAI-compatible HTTPS provider with DNS public-IP validation and `redirect: 'manual'`), optional `PAID_MODE=true` strict `ALLOWED_MODEL_IDS` allowlist + guest caps, optional Upstash Redis distributed rate limiting.

---

## 5. Quality & testing

- **`bun run test` (4 suites via `tools/test-runner.js`, Node, no external runner):** one entry point spawns each suite in order and aggregates their exit codes. `tests/chat-security.test.js` (security contract: `:free` acceptance, traversal/model-pattern rejection, 40/8k caps, field stripping, options coercion, limiter + email status), `tools/smoke-node.js` (logged-out/logged-in jsdom walk), `tools/interaction-test.js` (clicks every shell control, asserts the visible effect), `tools/cycle-test.js` (mobile keyboard dismiss, single-fire listeners, 3 rapid clicks → 1 message).
- **Rust Systems Quality & Test Suite (`bun run test:rust` / `cargo test --workspace`):** Unit test suite covering markdown tag escaping, XSS attack vector neutralization, exact and fuzzy subsequence match ranking, round-trip vault encryption/decryption, wrong-password rejection, and Deflate archive integrity checks.
- **Wasm Compilation Pipeline (`bun run build:wasm`):** `wasm-pack build crates/abot_wasm --target web --out-dir ../../vendor/wasm --release` compiles Rust crates into optimized wasm32 artifacts (`abot_wasm_bg.wasm` + `abot_wasm.js`).
- **Plus:** ESLint (`bun run lint`), acorn syntax check (`bun run check`), `tsc -p jsconfig.json` (`bun run typecheck`), HTML validity (`bun run test:html`), security-header + endpoint audit (`bun run test:security`, needs a local server), real-browser UI audit with 11 hard-fail groups (`bun run ui:audit`), Playwright E2E (`tools/test-playwright.py`), visual regression tooling (`bun run visual:local`; baselines are local-only and gitignored).
- **Parity proof (historical):** the de-monolithisation was verified at 56/57 token parity (1 documented deviation = an `innerHTML` → DOM XSS fix); `index.html` went from 2,555 lines to ~840, extracted into ES modules. The one-off `tools/verify-parity.js` was retired in 2.9.3 once the migration was finished.
- **Pre-commit hook** (`.githooks/`, wired by `prepare`): `tools/sync-version.js --from-history` writes `APP_VERSION` in `js/config.js` **and** `version` in `package.json`, advances the `📌 Next version` line, then syntax + lint run; `.githooks/commit-msg` aborts when the subject's version disagrees.
- **Bug registry:** `docs/BUGS-AND-FIXES.md` (49 unique B-ids and counting), `docs/COMMIT-HISTORY.md` (full versioned log).
- **Screenshots:** **8 committed captures** in `docs/screenshots/` — 5 product shots (chat light, chat dark, model selector, command palette, mobile chat; PNG, 1366×608 desktop and 706×1374 mobile) presented in the README, plus 3 auth-page captures (WebP) inside a collapsed `<details>` block so the product leads the page.
- **CI:** `.github/workflows/ci.yml` runs on push to `main` and `arena/01a03fe9-abot` (`bun install --frozen-lockfile`, lint, syntax check, `cargo test --workspace`, CSS freshness, and all 4 jsdom suites).

---

## 6. Scale metrics (quantifiables)

- **127** git-tracked files (0 in `node_modules`).
- **2 Rust crates** (`crates/abot_core`, `crates/abot_wasm`) compiled to `vendor/wasm/abot_wasm_bg.wasm` (228 KB) + `abot_wasm.js` (13 KB) with 10 passing Cargo unit tests.
- **16** `js/` ES modules (`app.js`, `attachments.js`, `auth-preview.js`, `auth.js`, `byok.js`, `chat.js`, `config.js`, `dom.js`, `dotloader.js`, `haptics.js`, `palette.js`, `sparkles.js`, `state.js`, `ui.js`, `utils.js`, `wasm-engine.js`) + `server.js`, `api/chat.js`, `api/feedback.js`, `lib/chat-security.js`, `lib/chat-providers.js`, `lib/feedback.js`.
- **34 configured models** across **4 provider APIs** (plus user-supplied OpenRouter BYOK model IDs and a 5th custom OpenAI-compatible HTTPS endpoint); **15** prompt presets (4 core + 6 build & work + 5 creative); **49** §Arena + **6** §Main bug-registry entries.
- **4 test suites** in `bun run test` + **Cargo unit tests** (`bun run test:rust`); **34** service-worker precached assets (`abot-cache-v119`); **7** self-hosted app font files + **20** lazy KaTeX font files; **8** committed screenshots.
- **60 s** serverless max duration with **55 s** upstream abort; **30 req/15 min** per-identity chat limit (**60 req/15 min** anti-abuse cap with BYOK key) + **100 req/15 min** per-IP general limit.
- **10 security issues (S1–S10)** remediated in Phase 1 (2026-08-27); favicon 380 KB → 1.2 KB in Phase 4.

---

## 7. Engineering practices worth mentioning

- **Fail-closed authorization** — unverified-email 403, ownerless/foreign chat denial, header-only Bearer auth.
- **Allowlist everything** — static paths, provider prefixes, model charset, `connect-src` origins, Firestore matches.
- **CSP hash pinning** — the two inline pre-paint blocks are allow-listed by SHA-256; 2.7.5 caught and fixed a stale hash that had silently blocked the theme boot in production, and re-pinned it in both `vercel.json` and the local Express mirror.
- **Version automation** — one version per request batch, `.10` rollover enforced by script, hooks write the version into both `js/config.js` and `package.json`, and the commit subject is verified against it.
- **Atomic, single-write mutations** — one Firestore write per user action (send, rename, model switch).
- **Behaviour-freeze refactors** — parity-verified de-monolithisation before any visual change.
- **Stream-safe proxying** — chunk passthrough with timeout + null-body guards, truncated server-only logs, generic client envelopes.
- **Degradation by design** — in-memory limiter with a documented per-warm-instance limit and a Tier-2 Firestore-counter recommendation; vendored, pinned, deferred third-party code.
- **Trunk discipline** — `main` is the source of truth, `arena/01a03fe9-abot` is a fast-forward mirror, with hook-enforced versioning and CI gates.
- **Repository hygiene as a release activity** — the tree is read for what a *reviewer* sees, not just what the build needs: no duplicate configs, no stale copies of documents that have a single source of truth, no abandoned design explorations, no multi-megabyte local tool directories left untracked, and CI where the platform actually looks for it.

---

## 8. ATS / keyword tags

AI chat, multi-model routing, LLM integration, prompt engineering, Google Gemini, Groq, NVIDIA NIM, OpenRouter, server-sent events, SSE streaming, markdown rendering, syntax highlighting, Firebase Authentication, Google OAuth, Firestore, NoSQL, per-user isolation, rate limiting, Content-Security-Policy, CSP hash pinning, security headers, PWA, service worker, TTS, vanilla JavaScript, ES modules, Tailwind CSS, design system, responsive design, dark mode, accessibility, command palette, automated testing, jsdom, ESLint, TypeScript checking, Vercel serverless, Express, GitHub Actions, Git/GitHub, WebP, repository hygiene, technical documentation, Rust, WebAssembly, WASM, wasm-bindgen, wasm-pack, ChaCha20-Poly1305, PBKDF2, AEAD, BM25 search, inverted index, fuzzy search, Deflate compression, zero-knowledge encryption, dual-engine architecture.

---

## 8b. Rust Systems & WebAssembly Engineering Suite (Deep Dive)

ABot implements a **high-performance client-side Rust and WebAssembly dual-engine architecture** located in `crates/` and loaded dynamically via `js/wasm-engine.js`:

1. **`crates/abot_core` (Native Systems Core)**:
   - **`markdown.rs`**: High-performance single-pass tokenizer with custom AST generation, syntax fence detection, and rigorous XSS sanitization (drops forbidden elements, filters event attributes, validates safe URI schemes).
   - **`search.rs`**: In-memory inverted index engine combining BM25-style term frequency scoring with typo-tolerant fuzzy subsequence matching. Extracts match snippets with dynamic offsets across thousands of chat messages in sub-milliseconds.
   - **`vault.rs`**: Zero-knowledge client-side encryption (`abot-vault-v2`) combining CSPRNG random salt/nonce (`getrandom`), PBKDF2-HMAC-SHA256 (600,000 iterations), 256-bit ChaCha20-Poly1305 authenticated encryption (AEAD), Deflate streaming compression, and no plaintext checksum (legacy v1 decryptable).
2. **`crates/abot_wasm` (Wasm32 Interop Layer)**:
   - Compiles with `wasm-bindgen` and `wasm-pack` to `wasm32-unknown-unknown` targeting `/vendor/wasm/`.
   - Exposes clean bindings: `wasm_version()`, `render_safe_markdown_wasm()`, `search_chats_wasm()`, `encrypt_vault_wasm()`, `decrypt_vault_wasm()`, `pack_archive_wasm()`, and `unpack_archive_wasm()`.
3. **Dual-Engine Architectural Guarantee (`js/wasm-engine.js`)**:
   - Zero-latency dynamic probing: if `/vendor/wasm/abot_wasm.js` is compiled and available, client execution runs at native WebAssembly speeds.
   - 100% deterministic fallback: if Wasm is missing or blocked by CSP, functions seamlessly delegate to pure JavaScript counterparts (`utils.renderSafeMarkdown`, in-memory string matching, Web Crypto API) without throwing runtime exceptions.

---

## 9. Ready-made examples (regenerate freely — facts only)

**Resume bullets:**

- Built a multi-model AI chat hub (vanilla ES modules, Tailwind, no framework) routing **34 models** across Google Gemini, Groq, NVIDIA NIM and OpenRouter free tier with SSE streaming and 100 ms throttled rendering.
- Engineered a client-side **Rust WebAssembly (WASM)** dual-engine subsystem (`crates/abot_core`, `crates/abot_wasm`) compiling to `wasm32-unknown-unknown` via `wasm-bindgen`, delivering microsecond streaming markdown parsing, offline BM25/fuzzy chat search, and zero-knowledge client-side vault encryption (ChaCha20-Poly1305 + PBKDF2) with 100% fallback parity.
- Designed a hardened proxy (`api/chat.js` + `server.js` sharing `lib/chat-security.js`) with Firebase JWT verification, an email-verified gate, per-uid/hashed-IP rate limits, 40/8k/200k caps, a 55 s abort and generic error envelopes — provider keys never reach the browser.
- Implemented chat depth (Firestore per-user CRUD, pin + date-grouped sidebar, reply branching, per-chat drafts, search across body/thinking/sources, TTS, JSON/Markdown/Encrypted Vault single & bundle export/import, 15-preset prompt library, `Ctrl+K` palette, 5-message guest mode, collapsible Thinking & Web Search drawers, hybrid stateless BYOK with SSRF-hardened custom OpenAI-compatible endpoints) inside an installable dark/light PWA.
- Built a warm oxblood-and-bone design system (tokenised light/dark palettes, serif-display pairing, provider identity colours) and a self-demoing auth page whose three-model reply thread rotates through real developer questions.
- Closed 10 security findings (open static root, missing limiter, CORS combo, query-token auth, URL key, token-burn caps, error leakage, client-only guest cap, hung lambdas, inline CSP) with an allowlist static server, header-only auth and a strict CSP.
- Verified with 4 Node suites (security contract, jsdom smoke, full-shell interaction, cycle regressions) plus ESLint, acorn syntax checking, `tsc` check-only types, Playwright E2E and browser UI audits; `index.html` was de-monolithised from 2,555 inline lines into 15 ES modules (initially 8, verified at 56/57 token parity).

**Resume project paragraph (3 lines):** Multi-model AI chat hub built with vanilla JS modules, Tailwind, and a client-side Rust WebAssembly engine, proxying 34 models from 4 free-tier providers via a hardened Vercel/Express backend with Firebase Auth and Firestore. Features streaming with dual-engine Wasm markdown/highlighting, offline BM25 fuzzy search, zero-knowledge encrypted vault exports, and a command palette in an installable dark/light PWA. Ships with strict CSP headers, per-user isolation, and automated test suites.

**Portfolio card (title + ~30 words + stack):** ABot — one calm hub for 34 AI models with streaming chat, prompt presets, TTS and deep chat management. Hardened proxy, Google + guest auth, installable PWA, accelerated with a client-side Rust WebAssembly dual-engine. `Vanilla JS · Rust (Wasm) · Tailwind · Firebase · Vercel · 4 AI providers`

**LinkedIn post (first person, 3 short paragraphs):**

> I built ABot — a multi-model AI chat app that puts 34 models from Gemini, Groq, NVIDIA NIM and OpenRouter behind one calm interface. Vanilla ES modules and compiled Tailwind on the front end; a hardened Vercel proxy and Firebase on the back.
>
> The parts I'm proudest of are the boring ones: provider keys never reach the browser, the CSP is hash-pinned, and every release is versioned by a hook that refuses a mismatched commit.
>
> Live demo: https://abot-ai.vercel.app/ — free-tier keys, so it may be busy; guest mode gives you 5 messages without signing up. The source is private; happy to walk through the code on request.

**Tone/length guide:** follow §0. Frame impact as user capability plus the hardest engineering problem solved — no business KPIs. Lead with verbs and the numbers from §6, use keywords from §8, and never cite a model count other than **34** or claim committed screenshots that are not in `docs/screenshots/`.

**When asked to write a LinkedIn/portfolio post:** lead with the live demo, not the repo. Offer a screenshot (chat, model selector or mobile) as the visual — never a code screenshot, since the source is private.
