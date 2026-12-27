# ABot — Frontend Modules

These are the **live application modules** (Phase 2 de-monolithization). They are loaded by
`index.html` via `<script type="module" src="js/app.js"></script>`.

> Logic is extracted verbatim from the former 1,670-line inline module — verified at
> token parity when the migration ran, and by `node tools/smoke-node.js`
> (jsdom runtime walk of the logged-out and logged-in init paths).

## Modules (dependency order)

| File | Owns | Imports |
|---|---|---|
| `config.js` | `APP_VERSION`, `PROVIDER_COLORS`, `getProviderColor`, `MODEL_CONFIG`, `GUEST_MESSAGE_LIMIT`, `modelCapabilities`, `DEFAULT_SYSTEM_PROMPT`, `LEGACY_SYSTEM_PROMPTS`, `resolveSystemPrompt`, `SYSTEM_PROMPTS`, `WORK_PROMPTS`, `FUN_PROMPTS` | — |
| `byok.js` | Client-only BYOK key storage (`sessionStorage` / `localStorage`), masking, `BYOK only` & sign-out prefs, custom OpenRouter IDs, and multiple saved custom OpenAI-compatible HTTPS providers | — |
| `attachments.js` | BYOK-only client attachment prep (canvas image compression, PDF base64, UTF-8 text extraction, metadata-only Firestore stripping) | — |
| `dom.js` | element registry `dom` + `initDomExtras()` | — |
| `state.js` | shared mutable `state` (chats, activeChatId, abortController, activeStreams, auth/db handles, …) | — |
| `wasm-engine.js` | `initWasmEngine`, `renderMarkdownDual`, `searchChatsDual`, `encryptVaultDual`, `decryptVaultDual` (Rust WebAssembly dual-engine bridge, Vault v2) | utils |
| `utils.js` | `showToast`, `toast`, `getTimestamp`, `formatRelativeTime`, `renderSafeMarkdown`, `sanitizeHtml`, `speakText`/`stopSpeaking`, `installDraftLeaveGuard` | dom, state |
| `haptics.js` | `hapticsEnabled`, `setHaptics`, `tick`, `initHaptics` (delegated interactive-only vibration) | — |
| `ui.js` | sidebar, theme, prompt library + custom presets, derived composer chip state & meta, vault/folder/settings/BYOK/shortcuts/diagnostics modals | config, byok, dom, state |
| `auth.js` | Firebase init, login/signup/guest/Google FedCM flows, `resetShellOverlays()` scroll/modal cleanup, fast fresh-guest entry, `initAuth()` (`onAuthStateChanged` wiring), optional BYOK sign-out cleanup | config, byok, dom, state, utils, ui, chat |
| `auth-preview.js` | self-playing multi-model demo thread and card tilt on the auth page | — |
| `chat.js` | chat CRUD (optimistic `createNewChat`), streaming, BYOK `X-Provider-Key` & custom endpoint headers, formatted thinking/sources drawers, lazy KaTeX/Mermaid, code-block cards + clean filenames (`deriveCodeFilename`), folders/bulk select, JSON/Vault export/import, prompt navigator | config, byok, dom, state, utils, ui, wasm-engine, haptics |
| `sparkles.js` | `initSparkles` (auth-screen sparkle canvas, theme-token colors) | — |
| `dotloader.js` | `initDotLoader` (starting-loader dot-matrix, 7×7 frames at 100 ms) | — |
| `palette.js` | `openPalette`/`closePalette`/`togglePalette` (`Ctrl+K`), `initPalette` | chat, dom, state, ui, utils |
| `app.js` | entry: SW registration + update toast, init sequence (`main()`), zoom-guarded `--kb-h`, composer focus glow (`composer-focused`), optimistic model picker + BYOK modal & account-menu trigger, locked-chip touch toasts, slash commands, manual continuous voice input, listener wiring | all |

`auth/db` live on `state` and are assigned by `initFirebase()` — the same point in the
init sequence as the original closure statements (module-load evaluation would precede
`initializeApp()`).

## Verification

- `node tools/syntax-check.js` — acorn ESM/CJS syntax check
- `node tools/test-runner.js` — runs `chat-security`, `smoke-node`, `interaction-test`, and `cycle-test`
