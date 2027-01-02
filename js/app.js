/**
 * ABot — app.js
 * Extracted from index.html inline module (Phase 2 de-monolithization).
 * Logic frozen; only imports/exports/state.* renames were applied.
 */

// Entry point. Execution order mirrors the original main() statement order:
// SW registration -> firebase init -> dom extras -> message actions -> auth wiring.
import { APP_VERSION, DEFAULT_SYSTEM_PROMPT, MODEL_CONFIG, getProviderColor, modelCapabilities, modelSpeedTier } from './config.js';
import { BYOK_PROVIDERS, CUSTOM_PROVIDER_PRESETS, addCustomOpenRouterModel, addCustomProviderModel, buildCustomEndpointModelId, clearAllByokKeys, clearByokKey, clearCustomProviderKeyById, formatCustomModelName, getActiveByokCount, getProviderForModel, hasByokKeyForModel, isCustomEndpointModel, maskApiKey, readByokState, removeCustomOpenRouterModel, removeCustomProvider, removeCustomProviderModel, setByokKey, setByokPref, stripCustomEndpointPrefix, upsertCustomProvider } from './byok.js';
import { formatFileSize, readAttachmentsFromFiles } from './attachments.js';
import { applyReadingPrefs, closeByokModal, closeDiagModal, closeFeedbackModal, closeFolderModal, closeGuestLimitModal, closeModelParamsModal, closeSettingsModal, closeShortcutsModal, closeVaultModal, initFolderModal, initVaultModal, openByokModal, openDiagModal, openFeedbackModal, openFolderModal, openModelParamsModal, openSettingsModal, openShortcutsModal, saveCustomPromptPreset, setFocusMode, setFontSize, setReadingWidth, syncByokBadge, toggleFocusMode, updateComposerMeta } from './ui.js';
import { closePromptModal, renderPromptLibrary, syncPromptCharCount } from './ui.js';
import { closeSidebar } from './ui.js';
import { syncComposerChips } from './ui.js';
import { isSidebarOpen, setSidebar, toggleSidebar } from './ui.js';
import { clearSelectedChats, closeArtifactDrawer, copyArtifactContent, copyLastAssistantReply, createNewChat, exportAllChatsVault, exportChat, exportSelectedChatsVault, getSelectedChatIds, isBulkSelectMode, requestDeleteBulkChats, saveArtifactContent, saveChatDraft, setArtifactTab, setBulkSelectMode, setChatFolder, toggleArtifactDrawer } from './chat.js';
import { dom } from './dom.js';
import { importChat } from './chat.js';
import { initDomExtras } from './dom.js';
import { initDotLoader } from './dotloader.js';
import { renderSearchResults } from './chat.js';
import { initFirebase, initAuth, registerInitApp } from './auth.js';
import { initPalette } from './palette.js';
import { initSparkles } from './sparkles.js';
import { initAuthPreview } from './auth-preview.js'; // 2.6.2: auth page product preview + card tilt
import { hapticsEnabled, initHaptics, setHaptics } from './haptics.js'; // 2.7.10: tap vibration + preference
import { initMessageActions } from './chat.js';
import { linkGuestToGoogle } from './auth.js';
import { openPromptModal } from './ui.js';
import { renderActiveChat } from './chat.js';
import { renderChatList } from './chat.js';
import { saveSystemPrompt } from './ui.js';
import { sendMessage } from './chat.js';
import { getModelHealth, installDraftLeaveGuard, readResponseStatsPref, setResponseStatsPref, setUnsentDraft, showToast, stopSpeaking } from './utils.js';
import { signOutUser } from './auth.js';
import { state } from './state.js';
import { switchChat } from './chat.js';
import { getWasmEngineStatus, initWasmEngine } from './wasm-engine.js';

function registerServiceWorker() {
// Register Service Worker with non-disruptive update toast (never force-reloads mid-stream)
if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    let reloadingForUpdate = false;
    let updateToastShown = false;
    const showUpdateToast = (waitingWorker) => {
        if (updateToastShown || !waitingWorker) return;
        updateToastShown = true;
        const el = showToast('New version available.', 'info');
        const msg = el.querySelector('.toast-msg');
        if (msg) msg.textContent = 'New version available';
        const refreshBtn = document.createElement('button');
        refreshBtn.type = 'button';
        refreshBtn.className = 'toast-action-btn';
        refreshBtn.textContent = 'Refresh';
        refreshBtn.addEventListener('click', () => {
            refreshBtn.disabled = true;
            refreshBtn.textContent = 'Updating…';
            waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        });
        const closeBtn = el.querySelector('.toast-close');
        el.insertBefore(refreshBtn, closeBtn || null);
        // Keep the update prompt visible until user dismisses or refreshes
        const keep = setInterval(() => {
            if (!document.contains(el)) { clearInterval(keep); return; }
            el.classList.remove('toast-out');
        }, 3000);
        setTimeout(() => clearInterval(keep), 60000);
    };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || reloadingForUpdate) return;
        reloadingForUpdate = true;
        console.log('[App] New version active — reloading once.');
        location.reload();
    });
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/service-worker.js', { updateViaCache: 'none' })
            .then(reg => {
                console.log('[App] SW registered');
                if (reg.waiting && navigator.serviceWorker.controller) {
                    showUpdateToast(reg.waiting);
                }
                reg.onupdatefound = () => {
                    const installingWorker = reg.installing;
                    if (!installingWorker) return;
                    installingWorker.onstatechange = () => {
                        if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
                            showUpdateToast(installingWorker);
                        }
                    };
                };
            })
            .catch(err => console.log('[App] SW registration failed', err));
    });
}
}

// =================================================================================
// APPLICATION INITIALIZATION AND EVENT LISTENERS
// =================================================================================

function initApp() {
    // v2.0.8 fix: initApp re-ran on EVERY sign-in (sign-out clears
    // isAppInitialized), re-adding every click listener. Two logins = the
    // sidebar/theme toggles fired twice per click and cancelled themselves
    // out ("collapse menu not working"). Listener wiring is one-time work:
    // all handlers read shared module state, so re-wiring is never needed.
    if (window.__abotShellWired) {
        console.log('[ABot] shell already wired — skipping re-init');
        return;
    }
    window.__abotShellWired = true;

    // --- Theme: follow system until the user explicitly toggles ---
    // Head script applies the initial class (stored choice > system pref);
    // here we only keep the icon pair in sync and persist explicit choices.
    const syncThemeIcons = () => {
        // 2.2.8: the header sun/moon icon pair was removed together with the
        // overflow menu — the account-menu switch is now the only UI that
        // mirrors the theme, so keep it (and nothing else) in sync.
        const dark = document.documentElement.classList.contains('dark');
        if (dom.sidebarThemeSwitch) dom.sidebarThemeSwitch.checked = dark;
        // 2.4.6: keep the browser-chrome tint in step with the actual theme
        // (the meta used to hardcode the dark canvas).
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.content = dark ? '#141210' : '#f7f6f3';
    };
    syncThemeIcons();
    // One owner of "set the theme", taking an explicit value so every entry
    // point (account-menu switch, command palette) can never drift apart.
    const applyTheme = (dark) => {
        document.documentElement.classList.toggle('dark', dark);
        localStorage.setItem('darkMode', String(dark));
        syncThemeIcons();
    };
    const setTheme = (dark) => {
        // B1 (v1.0.5): crossfade the theme flip where the View Transitions API
        // exists (progressive enhancement, ~0 cost); instant on browsers
        // without it. 2.4.4: the reduced-motion branch was removed so
        // the flip behaves identically on every OS setting.
        if (typeof document.startViewTransition === 'function') {
            document.startViewTransition(() => applyTheme(dark));
        } else {
            applyTheme(dark);
        }
    };
    dom.sidebarThemeSwitch?.addEventListener('change', () => {
        setTheme(dom.sidebarThemeSwitch.checked);
    });

    // --- Mobile keyboard offset: keep the fixed composer dock above the
    // keypad even on browsers that ignore `interactive-widget=resizes-content`
    // (visualViewport shrinks while the layout viewport does not). ---
    if (window.visualViewport) {
        const vv = window.visualViewport;
        const applyKbOffset = () => {
            // Ignore viewport shrink caused by pinch-zoom so fixed chrome stays anchored.
            if (vv.scale && vv.scale > 1.01) {
                document.documentElement.style.setProperty('--kb-h', '0px');
                return;
            }
            const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
            document.documentElement.style.setProperty('--kb-h', kb + 'px');
        };
        vv.addEventListener('resize', applyKbOffset);
        vv.addEventListener('scroll', applyKbOffset);
        applyKbOffset();
    }

    // --- Floating header hairline + jump-to-latest pill (E1). ---
    // Header gets its hairline border once scrolled (premium-chat pattern);
    // the pill shows only while a reply is streaming AND the user has scrolled
    // up past the fresh content (>200px) — never otherwise. rAF-throttled.
    const JUMP_PILL_THRESHOLD = 200;
    let headerTick = false;
    const updateJumpPill = () => {
        if (!dom.jumpToLatest) return;
        const el = dom.chatHistoryContainer;
        const away = el.scrollHeight - el.scrollTop - el.clientHeight > JUMP_PILL_THRESHOLD;
        const show = away && state.isStreaming;
        if (show && dom.jumpToLatest.classList.contains('hidden')) {
            dom.jumpToLatest.classList.remove('hidden');
            dom.jumpToLatest.classList.add('flex', 'jump-enter');
        } else if (!show && !dom.jumpToLatest.classList.contains('hidden')) {
            dom.jumpToLatest.classList.add('hidden');
            dom.jumpToLatest.classList.remove('flex', 'jump-enter');
        }
    };
    const updateScrollProgress = () => {
        if (!dom.scrollProgressBar || !dom.chatHistoryContainer) return;
        const el = dom.chatHistoryContainer;
        const max = Math.max(0, el.scrollHeight - el.clientHeight);
        const p = max > 0 ? Math.min(1, Math.max(0, el.scrollTop / max)) : 0;
        dom.scrollProgressBar.style.transform = `scaleX(${p.toFixed(4)})`;
    };
    window.__abotUpdateScrollProgress = updateScrollProgress;
    dom.chatHistoryContainer.addEventListener('scroll', () => {
        if (headerTick) return;
        headerTick = true;
        requestAnimationFrame(() => {
            dom.appHeader.classList.toggle('header-scrolled', dom.chatHistoryContainer.scrollTop > 4);
            updateScrollProgress();
            updateJumpPill();
            headerTick = false;
        });
    }, { passive: true });
    // Click = go to the live bottom; the next scroll event hides the pill.
    dom.jumpToLatest?.addEventListener('click', () => {
        dom.chatHistoryContainer.scrollTo({ top: dom.chatHistoryContainer.scrollHeight, behavior: 'smooth' });
    });

    // --- Composer chips (B3/B4): per-message Web search / Think toggles. ---
    // Capability gating lives in syncComposerChips(); re-sync after each toggle
    // so the active visual state follows the (possibly re-gated) state.
    dom.webSearchChip?.addEventListener('click', () => {
        if (dom.webSearchChip.disabled) return;
        if (dom.webSearchChip.classList.contains('chip-locked')) {
            showToast('Web search is always active for this model (cannot be turned off).', 'info');
            return;
        }
        state.webSearchEnabled = !state.webSearchEnabled;
        syncComposerChips();
    });
    dom.thinkingChip?.addEventListener('click', () => {
        if (dom.thinkingChip.disabled) return;
        if (dom.thinkingChip.classList.contains('chip-locked')) {
            showToast('Thinking is always on for this model (cannot be turned off).', 'info');
            return;
        }
        state.thinkingEnabled = !state.thinkingEnabled;
        syncComposerChips();
    });

    // --- Model Selector Listeners ---

    // 2.4.4 (models cut off + phantom scrollbar + panel covering
    // things): the panel no longer lives inside the composer dock — that dock
    // IS a scroll container on the landing, so the panel inflated its scroll
    // height (extra scrollbar) and got clipped. It now lives directly on
    // <body> and is positioned `fixed` against the pill: it opens on whichever
    // side (below/above) fits the WHOLE list, capped to the space actually
    // available, so no row is ever cut in half.
    document.body.appendChild(dom.modelSelectorPanel);

    const positionModelPanel = () => {
        const panel = dom.modelSelectorPanel;
        if (panel.classList.contains('hidden')) return;
        const anchor = dom.modelSelectorBtn.getBoundingClientRect();
        const GAP = 8;
        const MARGIN = 12;

        // Natural (unclamped) height first — measure, then constrain.
        panel.style.maxHeight = 'none';
        const needed = panel.scrollHeight;
        const spaceBelow = window.innerHeight - anchor.bottom - GAP - MARGIN;
        const spaceAbove = anchor.top - GAP - MARGIN;

        let openUp;
        if (needed <= spaceBelow) openUp = false;        // below preferred when it fits
        else if (needed <= spaceAbove) openUp = true;    // else above
        else openUp = spaceAbove >= spaceBelow;          // neither fits: larger side + scroll

        const maxH = Math.max(120, Math.min(needed, openUp ? spaceAbove : spaceBelow));
        panel.style.maxHeight = `${maxH}px`;

        const width = panel.offsetWidth;
        const left = Math.max(MARGIN, Math.min(anchor.left, window.innerWidth - MARGIN - width));
        panel.style.left = `${left}px`;
        panel.style.top = openUp
            ? `${anchor.top - GAP - panel.offsetHeight}px`
            : `${anchor.bottom + GAP}px`;
        panel.style.bottom = 'auto';
        panel.style.transformOrigin = openUp ? 'bottom left' : 'top left';
    };

    // B5 (v1.0.6): enter-only, origin-aware motion via `@starting-style`
    // (see .model-panel in src/input.css). The old code wrote inline
    // opacity/transform and hid the panel 200ms later from five separate call
    // sites — those timers raced each other, so open → close → open could
    // leave the panel stuck invisible.
    const FAV_MODELS_KEY = 'abot-fav-models-v1';
    const readFavModels = () => {
        try {
            const raw = JSON.parse(localStorage.getItem(FAV_MODELS_KEY) || '[]');
            return new Set(Array.isArray(raw) ? raw.filter((k) => typeof k === 'string') : []);
        } catch {
            return new Set();
        }
    };
    const toggleFavModel = (key) => {
        const favs = readFavModels();
        if (favs.has(key)) favs.delete(key);
        else favs.add(key);
        try { localStorage.setItem(FAV_MODELS_KEY, JSON.stringify([...favs])); } catch { }
        return favs;
    };

    const getModelPanelFilter = () => {
        const input = dom.modelSelectorPanel.querySelector('.model-search-input');
        return input ? input.value.trim().toLowerCase() : '';
    };

    const ensureModelPanelSearch = () => {
        let wrap = dom.modelSelectorPanel.querySelector('.model-panel-search');
        if (wrap) return wrap;
        wrap = document.createElement('div');
        wrap.className = 'model-panel-search';
        const input = document.createElement('input');
        input.type = 'search';
        input.placeholder = 'Filter models…';
        input.setAttribute('aria-label', 'Filter models');
        input.className = 'model-search-input w-full px-2.5 py-1.5 text-xs rounded-lg bg-surface dark:bg-canvas/50 border border-hairline text-ink placeholder:text-muted focus:outline-none focus:border-coral focus:ring-1 focus:ring-coral/35';
        input.addEventListener('input', () => {
            renderModelSelectorOptions({ preserveSearch: true });
            positionModelPanel();
        });
        input.addEventListener('click', (e) => e.stopPropagation());
        wrap.appendChild(input);
        dom.modelSelectorPanel.appendChild(wrap);
        return wrap;
    };

    const openModelPanel = () => {
        renderModelSelectorOptions({ preserveSearch: false }); // reset filter + re-render on open
        dom.modelSelectorPanel.classList.remove('hidden');
        positionModelPanel(); // must run after unhiding (display:none can't measure)
        const activeOrFirst = dom.modelSelectorPanel.querySelector('button[data-model-key][class*="bg-coral-soft"]')
            || dom.modelSelectorPanel.querySelector('button[data-model-key]');
        if (activeOrFirst) activeOrFirst.focus(); // focuses + scrolls the active row into view
    };
    window.__abotOpenModelPanel = openModelPanel;
    window.__abotOpenFolderModal = openFolderModal;
    const closeModelPanel = ({ restoreFocus = false } = {}) => {
        if (!dom.modelSelectorPanel.classList.contains('hidden')) {
            dom.modelSelectorPanel.classList.add('hidden');
        }
        if (restoreFocus) dom.modelSelectorBtn.focus();
    };

    const handleModelSelectorNavigation = (e) => {
        if (dom.modelSelectorPanel.classList.contains('hidden')) return;

        const searchInput = dom.modelSelectorPanel.querySelector('.model-search-input');
        const buttons = Array.from(dom.modelSelectorPanel.querySelectorAll('button[data-model-key]'));
        const tabStops = Array.from(dom.modelSelectorPanel.querySelectorAll('input, button')).filter((el) => !el.disabled);

        if (e.key === 'Escape') {
            e.preventDefault();
            closeModelPanel({ restoreFocus: true });
            return;
        }

        if (e.key === 'Tab') {
            if (!tabStops.length) return;
            const firstElement = tabStops[0];
            const lastElement = tabStops[tabStops.length - 1];
            if (e.shiftKey && document.activeElement === firstElement) {
                e.preventDefault();
                lastElement.focus();
            } else if (!e.shiftKey && document.activeElement === lastElement) {
                e.preventDefault();
                firstElement.focus();
            }
            return;
        }

        if (document.activeElement === searchInput) {
            if (e.key === 'ArrowDown' && buttons.length > 0) {
                e.preventDefault();
                buttons[0].focus();
            }
            return;
        }

        if (buttons.length === 0) return;

        const currentIndex = buttons.findIndex(btn => btn === document.activeElement);

        // Handle arrow keys
        const arrowKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
        if (!arrowKeys.includes(e.key)) return;

        e.preventDefault(); // Prevent page scrolling

        let nextIndex = currentIndex === -1 ? 0 : currentIndex;
        const numColumns = window.getComputedStyle(dom.modelSelectorPanel).gridTemplateColumns.split(' ').length;

        switch (e.key) {
            case 'ArrowRight':
                nextIndex = (nextIndex + 1) % buttons.length;
                break;
            case 'ArrowLeft':
                nextIndex = (nextIndex - 1 + buttons.length) % buttons.length;
                break;
            case 'ArrowDown':
                if (nextIndex + numColumns < buttons.length) {
                    nextIndex = nextIndex + numColumns;
                }
                break;
            case 'ArrowUp':
                if (nextIndex - numColumns >= 0) {
                    nextIndex = nextIndex - numColumns;
                }
                break;
        }

        buttons[nextIndex].focus();
    };

    const renderModelSelectorOptions = ({ preserveSearch = false } = {}) => {
        const searchWrap = ensureModelPanelSearch();
        const searchInput = searchWrap.querySelector('.model-search-input');
        if (!preserveSearch && searchInput) searchInput.value = '';
        const query = getModelPanelFilter();

        // Remove only the rendered groups/empty notice so the sticky search input keeps focus/caret.
        Array.from(dom.modelSelectorPanel.children).forEach((child) => {
            if (child !== searchWrap) child.remove();
        });

        const currentChatModel = state.activeChatId ? state.chats[state.activeChatId].model : null;
        const favs = readFavModels();
        const byokState = readByokState();

        const groups = new Map();
        const groupProviders = new Map();
        const favKeys = [];
        Object.keys(MODEL_CONFIG).forEach(key => {
            const model = MODEL_CONFIG[key];
            const providerId = getProviderForModel(key, false);
            if (byokState.byokOnly && !byokState.keys[providerId]) return;
            const provider = getProviderColor(key).label;
            if (query) {
                const hay = `${model.name} ${provider} ${key}`.toLowerCase();
                if (!hay.includes(query)) return;
            }
            if (favs.has(key)) favKeys.push(key);
            if (!groups.has(provider)) {
                groups.set(provider, []);
                groupProviders.set(provider, providerId);
            }
            groups.get(provider).push(key);
        });

        // Custom OpenRouter model IDs appear only when the user has saved an OpenRouter key.
        if (byokState.keys.openrouter && byokState.customOpenRouterModels.length > 0) {
            const customLabel = 'Custom · OpenRouter';
            byokState.customOpenRouterModels.forEach((key) => {
                if (MODEL_CONFIG[key]) return;
                const displayName = formatCustomModelName(key);
                if (query) {
                    const hay = `${displayName} openrouter custom ${key}`.toLowerCase();
                    if (!hay.includes(query)) return;
                }
                if (favs.has(key)) favKeys.push(key);
                if (!groups.has(customLabel)) {
                    groups.set(customLabel, []);
                    groupProviders.set(customLabel, 'openrouter');
                }
                groups.get(customLabel).push(key);
            });
        }

        // 5th BYOK tier: multiple saved OpenAI-compatible HTTPS endpoints (DeepSeek, Qwen, Kimi, OpenCode, Cline, etc.)
        (byokState.customProviders || []).forEach((cp) => {
            if (!cp || !cp.baseUrl || !cp.apiKey || !cp.models.length) return;
            const cpLabel = cp.name || 'Custom API';
            cp.models.forEach((rawId) => {
                const key = buildCustomEndpointModelId(cp.id, rawId);
                const displayName = formatCustomModelName(rawId);
                if (query) {
                    const hay = `${displayName} ${cpLabel} custom ${rawId}`.toLowerCase();
                    if (!hay.includes(query)) return;
                }
                if (favs.has(key)) favKeys.push(key);
                if (!groups.has(cpLabel)) {
                    groups.set(cpLabel, []);
                    groupProviders.set(cpLabel, `custom:${cp.id}`);
                }
                groups.get(cpLabel).push(key);
            });
        });

        const appendGroup = (label, keys) => {
            const groupEl = document.createElement('div');
            groupEl.className = 'break-inside-avoid';

            const groupProviderId = groupProviders.get(label);
            const heading = document.createElement('div');
            heading.className = 'px-3 pt-3 pb-1 flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted';
            const headingLabel = document.createElement('span');
            headingLabel.textContent = label;
            heading.appendChild(headingLabel);
            const hasGroupKey = groupProviderId && groupProviderId.startsWith('custom:')
                ? true
                : !!(groupProviderId && byokState.keys[groupProviderId]);
            if (hasGroupKey) {
                const keyBadge = document.createElement('span');
                keyBadge.className = 'byok-badge normal-case tracking-normal';
                keyBadge.textContent = 'Your key';
                heading.appendChild(keyBadge);
            }
            groupEl.appendChild(heading);

            keys.forEach(key => {
                const isCustomEp = isCustomEndpointModel(key);
                const isCustom = !MODEL_CONFIG[key];
                const model = MODEL_CONFIG[key] || {
                    name: formatCustomModelName(isCustomEp ? stripCustomEndpointPrefix(key) : key),
                    color: isCustomEp ? 'custom' : 'openrouter-free',
                };
                const isActive = key === currentChatModel;
                const isFav = favs.has(key);
                const providerColor = getProviderColor(isCustomEp ? 'custom/x' : (isCustom ? 'openrouter/custom' : key));
                const caps = modelCapabilities(key);

                const rowEl = document.createElement('div');
                rowEl.className = `flex items-center gap-0.5 rounded-lg pr-1 transition-[background-color,transform] duration-150 ${isActive ? 'bg-coral-soft' : 'hover:bg-ink/[0.06] dark:hover:bg-ink/[0.08]'}`;

                const optionEl = document.createElement('button');
                optionEl.type = 'button';
                optionEl.className = `flex-1 min-w-0 flex items-center justify-between gap-1.5 text-left pl-3 pr-1.5 py-2.5 rounded-lg text-sm active:scale-[0.98] ${isActive ? 'bg-coral-soft font-semibold text-ink' : ''}`;
                optionEl.dataset.modelKey = key;
                if (isCustom) optionEl.title = key;

                const left = document.createElement('span');
                left.className = 'flex items-center gap-2 min-w-0';
                const dot = document.createElement('span');
                dot.className = `w-2 h-2 rounded-full ${providerColor.dot} flex-shrink-0`;
                const nameSpan = document.createElement('span');
                nameSpan.className = 'font-medium text-ink truncate';
                nameSpan.textContent = model.name;
                left.append(dot, nameSpan);

                const right = document.createElement('span');
                right.className = 'flex items-center gap-2 mr-1 flex-shrink-0';
                const health = getModelHealth(key);
                const speedTier = modelSpeedTier(key);
                const hPill = document.createElement('span');
                if (health && health.status === 'rate_limited') {
                    hPill.className = 'model-health-pill model-health-warn';
                    hPill.textContent = '429';
                    hPill.title = 'Recently rate-limited. Wait or try another model.';
                } else if (health && health.status === 'model_unavailable') {
                    hPill.className = 'model-health-pill model-health-bad';
                    hPill.textContent = '404';
                    hPill.title = 'Recently unavailable. Try another model.';
                } else if (health && health.status === 'timeout') {
                    hPill.className = 'model-health-pill model-health-warn';
                    hPill.textContent = '504';
                    hPill.title = 'Timed out — takes too long to respond. Try another model.';
                } else if (health && health.latencyMs) {
                    const sec = health.latencyMs / 1000;
                    const label = `${sec < 10 ? sec.toFixed(1) : Math.round(sec)}s`;
                    hPill.className = health.latencyMs >= 10000
                        ? 'model-health-pill model-health-warn'
                        : 'model-health-pill';
                    hPill.textContent = label;
                    hPill.title = health.latencyMs >= 10000
                        ? `Slow response (${label}) — may take longer.`
                        : `Last reply: ${label}`;
                } else if (speedTier === 'fast') {
                    hPill.className = 'model-health-pill model-health-fast';
                    hPill.textContent = 'Fast';
                    hPill.title = 'Typically responds quickly.';
                } else if (speedTier === 'slow') {
                    hPill.className = 'model-health-pill model-health-warn';
                    hPill.textContent = 'Slow';
                    hPill.title = 'Large free-tier model — responses can take longer.';
                }
                if (hPill.textContent) right.appendChild(hPill);
                if (!isCustom && caps.vision) {
                    const visWrap = document.createElement('span');
                    visWrap.className = 'w-4 inline-flex items-center justify-center flex-shrink-0 text-muted/90';
                    visWrap.title = caps.pdf ? 'Supports images and PDFs' : 'Supports image input';
                    visWrap.setAttribute('aria-label', visWrap.title);
                    visWrap.innerHTML = `<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.5" cy="9.5" r="1.5" fill="currentColor" stroke="none" /><path d="m21 15.5-5-5L6 20" /></svg>`;
                    right.appendChild(visWrap);
                }
                if (caps.alwaysThinks || caps.thinking) {
                    const iconWrap = document.createElement('span');
                    iconWrap.className = `w-4 inline-flex items-center justify-center flex-shrink-0 ${caps.alwaysThinks ? 'text-coral' : 'text-muted/90'}`;
                    iconWrap.title = caps.alwaysThinks ? 'Always uses extended thinking' : 'Supports extended thinking';
                    iconWrap.setAttribute('aria-label', iconWrap.title);
                    iconWrap.innerHTML = `<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" /><path d="M9 18h6" /><path d="M10 22h4" /></svg>`;
                    right.appendChild(iconWrap);
                }
                if (isActive) {
                    const checkWrap = document.createElement('span');
                    checkWrap.innerHTML = `<svg class="w-4 h-4 text-coral" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.052-.143z" clip-rule="evenodd" /></svg>`;
                    right.appendChild(checkWrap.firstElementChild);
                }
                optionEl.append(left, right);

                optionEl.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const currentUser = state.auth.currentUser;
                    if (state.chats[state.activeChatId] && currentUser) {
                        const targetId = state.activeChatId;
                        const modelChanged = state.chats[targetId].model !== key;
                        state.chats[targetId].model = key;
                        // Reset manual toggles when switching models so flexible models start OFF.
                        if (modelChanged) {
                            state.thinkingEnabled = false;
                            state.webSearchEnabled = false;
                        }
                        // Optimistic UI update so switching models feels instant.
                        renderActiveChat();
                        closeModelPanel();
                        if (Array.isArray(state.pendingAttachments) && state.pendingAttachments.length) {
                            const hasImg = state.pendingAttachments.some((a) => a.kind === 'image');
                            const hasPdf = state.pendingAttachments.some((a) => a.kind === 'pdf');
                            if (hasImg && !caps.vision) {
                                showToast(`${model.name} is text-only — remove attached image(s) or pick a vision model before sending.`, 'info');
                            } else if (hasPdf && !caps.pdf) {
                                showToast(`PDF attachments require a Google Gemini BYOK model (${model.name} does not accept PDFs).`, 'info');
                            }
                        }
                        const chatDocRef = state.db.collection('users').doc(currentUser.uid).collection('chats').doc(targetId);
                        Promise.resolve(chatDocRef.update({ model: key })).catch((err) => {
                            console.error("Failed to update model in DB", err);
                            showToast("Couldn't sync selected model yet.", "error");
                        });
                    }
                });

                const favBtn = document.createElement('button');
                favBtn.type = 'button';
                favBtn.className = 'model-fav-btn';
                favBtn.setAttribute('aria-pressed', String(isFav));
                favBtn.setAttribute('aria-label', `${isFav ? 'Unpin' : 'Pin'} ${model.name} to Favorites`);
                favBtn.dataset.favModelKey = key;
                favBtn.innerHTML = isFav
                    ? '<svg class="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z"/></svg>'
                    : '<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.563.563 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z"/></svg>';
                favBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    toggleFavModel(key);
                    renderModelSelectorOptions({ preserveSearch: true });
                    positionModelPanel();
                });

                rowEl.append(optionEl, favBtn);
                groupEl.appendChild(rowEl);
            });

            dom.modelSelectorPanel.appendChild(groupEl);
        };

        const isGroupKeyed = (label) => {
            const pid = groupProviders.get(label);
            if (!pid) return false;
            return pid.startsWith('custom:') ? true : !!byokState.keys[pid];
        };
        const orderedLabels = Array.from(groups.keys()).sort((a, b) => (isGroupKeyed(a) ? 0 : 1) - (isGroupKeyed(b) ? 0 : 1));
        if (favKeys.length > 0) appendGroup('Favorites', favKeys);
        orderedLabels.forEach((providerLabel) => appendGroup(providerLabel, groups.get(providerLabel)));

        if (groups.size === 0) {
            const empty = document.createElement('div');
            empty.className = 'col-span-full px-3 py-6 text-center text-xs text-muted';
            if (!query && byokState.byokOnly) {
                const msg = document.createElement('p');
                msg.textContent = 'BYOK-only mode is on. Add an API key to show models.';
                const openBtn = document.createElement('button');
                openBtn.type = 'button';
                openBtn.className = 'mt-2.5 px-3 py-1.5 text-xs font-medium text-canvas bg-coral hover:bg-coral-active rounded-lg';
                openBtn.textContent = 'Open API keys';
                openBtn.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    closeModelPanel();
                    renderByokModal();
                    openByokModal();
                });
                empty.append(msg, openBtn);
            } else {
                empty.textContent = 'No models match your filter.';
            }
            dom.modelSelectorPanel.appendChild(empty);
        }
    };



    // Typeahead (v2.0.9 roadmap #5): typing letters jumps panel focus to the
    // first matching model name. Buffer resets after 600ms of inactivity.
    let typeaheadBuf = '';
    let typeaheadTimer = null;
    dom.modelSelectorPanel.addEventListener('keydown', (e) => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key.length !== 1 || !/\S/.test(e.key)) return;
        e.preventDefault();
        typeaheadBuf = (typeaheadBuf + e.key).toLowerCase();
        clearTimeout(typeaheadTimer);
        typeaheadTimer = setTimeout(() => { typeaheadBuf = ''; }, 600);
        const match = Array.from(dom.modelSelectorPanel.querySelectorAll('button[data-model-key]'))
            .find((btn) => (btn.textContent || '').trim().toLowerCase().startsWith(typeaheadBuf));
        if (match) match.focus();
    });

    dom.modelSelectorBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (dom.modelSelectorPanel.classList.contains('hidden')) openModelPanel();
        else closeModelPanel();
    });

    document.addEventListener('click', (e) => {
        // Close the model panel only if it is open AND the click landed outside
        // it and outside its trigger button. (The old version scheduled a hide
        // after ANY click — a tap elsewhere followed by the pill within 200ms
        // made the panel flash open then close.)
        const panel = dom.modelSelectorPanel;
        const isVisible = !panel.classList.contains('hidden');
        if (isVisible && !panel.contains(e.target) && !dom.modelSelectorBtn.contains(e.target)) {
            closeModelPanel({ restoreFocus: true });
        }

        // Also, ensure the smaller chat options menus are closed.
        if (!e.target.closest('.chat-list-item')) {
            document.querySelectorAll('.chat-options-menu').forEach((m) => {
                m.classList.add('hidden');
                m.closest('.chat-list-item')?.querySelector('.chat-options-btn')?.setAttribute('aria-expanded', 'false');
            });
        }
    });

    // 2.4.4 (fix open popover staying open until refresh): the
    // bubble-phase click above can be swallowed (a control calling
    // stopPropagation, or the tap landing on the panel itself where it covers
    // the suggestions). A capture-phase pointerdown closes every popover
    // BEFORE any target handler runs — touch and mouse alike. The click
    // handler stays for jsdom/tests and other edge cases.
    const containsOrNull = (node, el) => !!node && !!el && node.contains(el);
    document.addEventListener('pointerdown', (e) => {
        const target = e.target;
        if (!dom.modelSelectorPanel.classList.contains('hidden')
            && !containsOrNull(dom.modelSelectorPanel, target)
            && !containsOrNull(dom.modelSelectorBtn, target)) {
            closeModelPanel();
        }
        if (dom.profileMenu && !dom.profileMenu.classList.contains('hidden')
            && !containsOrNull(dom.profileMenu, target)
            && !containsOrNull(dom.profileMenuBtn, target)) {
            closeProfileMenu();
        }
        const inChatRow = target && typeof target.closest === 'function' && target.closest('.chat-list-item');
        if (!inChatRow) {
            document.querySelectorAll('.chat-options-menu').forEach((m) => {
                m.classList.add('hidden');
                m.closest('.chat-list-item')?.querySelector('.chat-options-btn')?.setAttribute('aria-expanded', 'false');
            });
        }
    }, true);

    // Keep the panel glued to the pill while the viewport changes, and close
    // it when any scroll container moves (a floating menu anchored to a pill
    // must not drift over unrelated content).
    const repositionModelPanel = () => {
        if (!dom.modelSelectorPanel.classList.contains('hidden')) positionModelPanel();
    };
    window.addEventListener('resize', repositionModelPanel);
    window.visualViewport?.addEventListener('resize', repositionModelPanel);
    document.addEventListener('scroll', (e) => {
        if (dom.modelSelectorPanel.classList.contains('hidden')) return;
        if (dom.modelSelectorPanel.contains(e.target)) return; // the panel's own scrolling
        closeModelPanel();
    }, true);

    // --- Core Interaction Listeners ---
    // Wrapper to handle new chat logic reuse
    async function createNewChatWrapper() {
        const currentUser = state.auth.currentUser;
        if (!currentUser) {
            console.error("Cannot create new chat: No user is signed in.");
            return;
        }
        await createNewChat(); // Call the existing createNewChat function
        // createNewChat already handles switching and rendering
    }

    // New chat (Sidebar)
    dom.newChatBtn?.addEventListener('click', createNewChatWrapper);

    // --- v2.0.15: composer overlap fixes (mobile) ---
    // (a) The dock is fixed and its height changes (keyboard offset, growing
    //     textarea). Keep the scroll area's bottom padding in sync so the
    //     newest message can never sit behind the composer.
    const syncScrollPadding = () => {
        if (!dom.composerDock || !dom.chatHistoryContainer) return;
        const rect = dom.composerDock.getBoundingClientRect();
        const occupiedBottom = rect.top > 0 ? Math.max(rect.height, window.innerHeight - rect.top) : rect.height;
        const h = window.innerWidth < 768 ? Math.max(occupiedBottom, 170) : 24;
        dom.chatHistoryContainer.style.paddingBottom = h + 'px';
    };
    syncScrollPadding();
    window.__abotSyncScrollPadding = syncScrollPadding;
    if (typeof ResizeObserver === 'function' && dom.composerDock) {
        new ResizeObserver(syncScrollPadding).observe(dom.composerDock);
    }
    window.addEventListener('resize', syncScrollPadding);
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', syncScrollPadding);
    }
    if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
        document.fonts.ready.then(syncScrollPadding).catch(() => {});
    }
    window.addEventListener('load', syncScrollPadding);

    // (b) Auto-follow during streaming: only while the user is already at the
    //     bottom (scrolling up mutes the follow until they return — the user
    //     still owns the viewport when they want to read).
    // v2.0.26: autoFollow is USER-INTENT driven. The old version recomputed
    // from scroll distance on every scroll event — Chrome's scroll anchoring
    // (which shifts scrollTop during streaming innerHTML updates) could flip
    // it to false mid-stream, silently killing all follow ("auto scrolls to
    // half, rest hidden"). Now: only an explicit upward user gesture mutes it.
    window.__abotAutoFollow = true;
    const followContainer = dom.chatHistoryContainer;
    followContainer?.addEventListener('wheel', (e) => {
        if (e.deltaY < 0) window.__abotAutoFollow = false;
    }, { passive: true });
    let touchStartY = null;
    followContainer?.addEventListener('touchstart', (e) => {
        touchStartY = e.touches[0].clientY;
    }, { passive: true });
    followContainer?.addEventListener('touchmove', (e) => {
        if (touchStartY !== null && e.touches[0].clientY > touchStartY + 10) {
            window.__abotAutoFollow = false; // swiping up = reading up
        }
    }, { passive: true });
    // Near-bottom on ANY scroll always re-arms follow.
    followContainer?.addEventListener('scroll', () => {
        const el = followContainer;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
            window.__abotAutoFollow = true;
        }
    }, { passive: true });
    let followSettleTimer = null;
    window.__abotFollowBottom = () => {
        if (!window.__abotAutoFollow) return;
        const el = followContainer;
        const prev = el.style.scrollBehavior;
        el.style.scrollBehavior = 'auto';
        el.scrollTop = el.scrollHeight;
        requestAnimationFrame(() => { if (window.__abotAutoFollow) el.scrollTop = el.scrollHeight; });
        clearTimeout(followSettleTimer);
        followSettleTimer = setTimeout(() => {
            if (window.__abotAutoFollow) el.scrollTop = el.scrollHeight;
            el.style.scrollBehavior = prev;
        }, 250);
    };
    window.__abotUnlockScroll = () => {
        const anyModalOpen = [dom.deleteModal, dom.guestLimitModal, dom.promptModal, dom.commandPalette, dom.vaultModal, dom.folderModal, dom.settingsModal, dom.shortcutsModal, dom.diagModal, dom.feedbackModal]
            .some((m) => m && !m.classList.contains('hidden'));
        const mobileSidebarOpen = window.innerWidth < 768 && dom.sidebar && !dom.sidebar.classList.contains('-translate-x-full');
        if (!anyModalOpen && !mobileSidebarOpen) document.body.style.overflow = '';
    };

    // --- Phase 3: search + settings wiring ---
    // v2.0.7: search is a sheet with its own backdrop so the close control can
    // never be covered by the fixed composer/jump-pill layers on mobile. The
    // backdrop lives in the DOM (index.html); these helpers keep panel +
    // backdrop + aria in lockstep.
    const searchBackdrop = document.getElementById('searchBackdrop');
    // 2.3.5: an empty chat has nothing to find — tell the user
    // instead of opening a dead sheet over a blank conversation.
    const openSearch = () => {
        const chat = state.activeChatId ? state.chats[state.activeChatId] : null;
        if (!chat || !chat.messages || chat.messages.length === 0) {
            showToast('This chat has no messages to search yet.', 'info');
            return;
        }
        dom.searchPanel.classList.remove('hidden');
        searchBackdrop?.classList.remove('hidden');
        dom.messageSearchInput?.focus();
    };
    const closeSearch = () => {
        dom.searchPanel.classList.add('hidden');
        searchBackdrop?.classList.add('hidden');
        if (dom.searchResults) dom.searchResults.innerHTML = '';
    };
    // 2.3.4: message search re-opened from a dedicated header button (left of
    // New chat) or the palette; the in-panel close button is the explicit
    // dismiss, so search still has a way out on every viewport.
    dom.searchCloseBtn?.addEventListener('click', closeSearch);
    // Tap outside (backdrop) closes the sheet — the mobile-natural affordance.
    searchBackdrop?.addEventListener('click', closeSearch);
    let searchDebounce = null;
    dom.messageSearchInput?.addEventListener('input', (e) => {
        clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => renderSearchResults(e.target.value.trim()), 200);
    });

    // --- Account menu (v1.0.7) ------------------------------------------------
    // The profile row opens a popup above itself. Dismissal follows the same
    // contract as every other popover here: outside click, Escape, or activating
    // an item — and focus goes back to the trigger. The switch rows deliberately
    // stay open, so several settings can be flipped in one visit.
    const setProfileMenu = (open) => {
        if (!dom.profileMenu || !dom.profileMenuBtn) return;
        dom.profileMenu.classList.toggle('hidden', !open);
        dom.profileMenuBtn.setAttribute('aria-expanded', String(open));
        if (open) dom.profileMenu.querySelector('[role="menuitem"]')?.focus();
    };
    const closeProfileMenu = ({ restoreFocus = false } = {}) => {
        if (!dom.profileMenu || dom.profileMenu.classList.contains('hidden')) return;
        setProfileMenu(false);
        if (restoreFocus) dom.profileMenuBtn.focus();
    };
    dom.profileMenuBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        setProfileMenu(dom.profileMenu.classList.contains('hidden'));
    });
    dom.profileMenu?.addEventListener('click', (e) => {
        if (e.target.closest('[role="menuitem"]')) closeProfileMenu();
    });
    document.addEventListener('click', (e) => {
        if (!dom.profileMenu || dom.profileMenu.classList.contains('hidden')) return;
        if (dom.profileMenu.contains(e.target) || dom.profileMenuBtn.contains(e.target)) return;
        closeProfileMenu();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeProfileMenu({ restoreFocus: true });
    });
    if (dom.ttsToggle) {
        dom.ttsToggle.checked = localStorage.getItem('abot-auto-tts') === 'true';
        dom.ttsToggle.addEventListener('change', () => {
            localStorage.setItem('abot-auto-tts', dom.ttsToggle.checked ? 'true' : 'false');
            if (!dom.ttsToggle.checked) stopSpeaking();
        });
    }
    if (dom.timestampsToggle) {
        dom.timestampsToggle.checked = localStorage.getItem('abot-show-timestamps') !== 'false';
        dom.timestampsToggle.addEventListener('change', () => {
            localStorage.setItem('abot-show-timestamps', dom.timestampsToggle.checked ? 'true' : 'false');
            renderActiveChat();
        });
    }
    if (dom.hapticsToggle) {
        dom.hapticsToggle.checked = hapticsEnabled();
        dom.hapticsToggle.addEventListener('change', () => {
            setHaptics(dom.hapticsToggle.checked);
        });
    }

    // New chat (Header)
    document.getElementById('headerNewChatBtn')?.addEventListener('click', createNewChatWrapper);

    // 2.2.8: the header "⋯" overflow menu was removed — the
    // header now carries exactly two controls: sidebar toggle + new chat.

    // --- Composer slash commands (`/`) — zero API calls ---
    const SLASH_COMMANDS = [
        { cmd: '/new', desc: 'Start a new chat', run: () => createNewChatWrapper() },
        { cmd: '/model', desc: 'Open model picker', run: () => openModelPanel() },
        { cmd: '/prompt', desc: 'Open system prompt library', run: () => openPromptModal() },
        { cmd: '/search', desc: 'Toggle web search chip', run: () => dom.webSearchChip?.click() },
        { cmd: '/think', desc: 'Toggle extended thinking chip', run: () => dom.thinkingChip?.click() },
        { cmd: '/export', desc: 'Export current chat', run: () => state.activeChatId && exportChat(state.activeChatId) },
        { cmd: '/clear', desc: 'Clear composer text', run: () => { dom.messageInput.value = ''; dom.messageInput.style.height = 'auto'; saveChatDraft(state.activeChatId, ''); setUnsentDraft(false); updateComposerMeta(); } },
        { cmd: '/shortcuts', desc: 'View keyboard shortcuts', run: () => openShortcutsModal() },
    ];
    let slashMatches = [];
    let slashIndex = 0;
    const hideSlashMenu = () => {
        slashMatches = [];
        slashIndex = 0;
        dom.slashMenu?.classList.add('hidden');
        if (dom.slashMenu) dom.slashMenu.innerHTML = '';
    };
    const renderSlashMenu = () => {
        if (!dom.slashMenu) return;
        const val = dom.messageInput.value;
        if (!/^\/[a-z]*$/i.test(val)) { hideSlashMenu(); return; }
        const q = val.toLowerCase();
        slashMatches = SLASH_COMMANDS.filter((c) => c.cmd.startsWith(q));
        if (!slashMatches.length) { hideSlashMenu(); return; }
        slashIndex = Math.min(slashIndex, slashMatches.length - 1);
        dom.slashMenu.innerHTML = '';
        slashMatches.forEach((item, idx) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.setAttribute('role', 'option');
            btn.setAttribute('aria-selected', String(idx === slashIndex));
            btn.className = `slash-item${idx === slashIndex ? ' slash-item-active' : ''}`;
            const cmdSpan = document.createElement('span');
            cmdSpan.className = 'slash-item-cmd';
            cmdSpan.textContent = item.cmd;
            const descSpan = document.createElement('span');
            descSpan.className = 'slash-item-desc';
            descSpan.textContent = item.desc;
            btn.append(cmdSpan, descSpan);
            btn.addEventListener('click', () => {
                dom.messageInput.value = '';
                dom.messageInput.style.height = 'auto';
                saveChatDraft(state.activeChatId, '');
                setUnsentDraft(false);
                updateComposerMeta();
                hideSlashMenu();
                item.run();
            });
            dom.slashMenu.appendChild(btn);
        });
        dom.slashMenu.classList.remove('hidden');
    };

    // --- Manual continuous voice input (Web Speech Recognition API — zero API cost) ---
    // Stays active across silence pauses and Chrome mobile auto-restarts until
    // the user explicitly taps the red mic (stop & keep text) or sends.
    let stopVoiceInput = null;
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRec && dom.voiceInputBtn) {
        dom.voiceInputBtn.classList.remove('hidden');
        let recognition = null;
        let wantListening = false;
        let fatalError = false;
        let restartTimer = null;
        let committedText = '';
        let lastSessionFinal = '';
        let lastSessionInterim = '';

        const setMicUi = (on) => {
            dom.voiceInputBtn.classList.toggle('voice-active', on);
            dom.voiceInputBtn.setAttribute('aria-pressed', String(on));
            dom.voiceInputBtn.setAttribute('aria-label', on ? 'Stop voice recording' : 'Voice input');
            dom.voiceInputBtn.setAttribute('data-tooltip', on ? 'Stop & keep text' : 'Voice input');
        };

        const applyComposerText = (text) => {
            dom.messageInput.value = text;
            dom.messageInput.dispatchEvent(new Event('input', { bubbles: true }));
            dom.messageInput.scrollTop = dom.messageInput.scrollHeight;
        };

        const stopVoice = () => {
            wantListening = false;
            fatalError = false;
            if (restartTimer) {
                clearTimeout(restartTimer);
                restartTimer = null;
            }
            const activeRec = recognition;
            recognition = null;
            if (activeRec) {
                activeRec.onresult = null;
                activeRec.onerror = null;
                activeRec.onend = null;
                try { activeRec.stop(); } catch { }
            }
            setMicUi(false);
            const kept = [committedText, lastSessionFinal, lastSessionInterim].filter(Boolean).join(' ').trim();
            if (kept) applyComposerText(kept);
            committedText = '';
            lastSessionFinal = '';
            lastSessionInterim = '';
        };
        stopVoiceInput = stopVoice;

        const startRecognitionSession = () => {
            if (!wantListening || fatalError) return;
            try {
                const rec = new SpeechRec();
                recognition = rec;
                state.recognition = rec;
                rec.lang = document.documentElement.lang || 'en-US';
                rec.interimResults = true;
                rec.continuous = true;
                lastSessionFinal = '';
                lastSessionInterim = '';

                rec.onresult = (event) => {
                    if (!wantListening) return;
                    let fin = '';
                    let inter = '';
                    for (let i = 0; i < event.results.length; i++) {
                        const res = event.results[i];
                        const part = String(res?.[0]?.transcript || '').trim();
                        if (!part) continue;
                        if (res.isFinal) fin += (fin ? ' ' : '') + part;
                        else inter += (inter ? ' ' : '') + part;
                    }
                    lastSessionFinal = fin;
                    lastSessionInterim = inter;
                    const combined = [committedText, fin, inter].filter(Boolean).join(' ').trimStart();
                    applyComposerText(combined);
                };

                rec.onerror = (ev) => {
                    const errCode = ev?.error || '';
                    // Silence timeouts ("no-speech") and transient aborts must not kill manual recording.
                    if (errCode === 'no-speech' || errCode === 'aborted') return;
                    if (errCode === 'not-allowed' || errCode === 'service-not-allowed' || errCode === 'audio-capture') {
                        fatalError = true;
                        stopVoice();
                        showToast(
                            errCode === 'audio-capture'
                                ? 'No microphone found on this device.'
                                : 'Microphone permission denied.',
                            'error'
                        );
                    }
                };

                rec.onend = () => {
                    if (recognition === rec) recognition = null;
                    if (!wantListening || fatalError) {
                        if (!wantListening) setMicUi(false);
                        return;
                    }
                    // Commit whatever was recognized before Chrome ended the slice, then keep listening.
                    const slice = [lastSessionFinal, lastSessionInterim].filter(Boolean).join(' ').trim();
                    if (slice) committedText = [committedText, slice].filter(Boolean).join(' ').trim();
                    lastSessionFinal = '';
                    lastSessionInterim = '';
                    restartTimer = setTimeout(() => {
                        restartTimer = null;
                        if (wantListening && !fatalError) startRecognitionSession();
                    }, 120);
                };

                rec.start();
            } catch {
                fatalError = true;
                stopVoice();
                showToast('Voice input is unavailable on this browser.', 'info');
            }
        };

        dom.voiceInputBtn.addEventListener('click', () => {
            if (wantListening) {
                stopVoice();
                return;
            }
            committedText = dom.messageInput.value.trim();
            lastSessionFinal = '';
            lastSessionInterim = '';
            fatalError = false;
            wantListening = true;
            setMicUi(true);
            startRecognitionSession();
        });
    }

    // --- Prompt navigator toggle ---
    dom.promptNavBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!dom.promptNavPanel) return;
        const willOpen = dom.promptNavPanel.classList.contains('hidden');
        dom.promptNavPanel.classList.toggle('hidden', !willOpen);
        dom.promptNavBtn.setAttribute('aria-expanded', String(willOpen));
    });
    document.addEventListener('click', (e) => {
        if (dom.promptNavPanel && !dom.promptNavPanel.classList.contains('hidden') && !dom.promptNavWrap?.contains(e.target)) {
            dom.promptNavPanel.classList.add('hidden');
            dom.promptNavBtn?.setAttribute('aria-expanded', 'false');
        }
        if (dom.slashMenu && !dom.slashMenu.classList.contains('hidden') && !dom.slashMenu.contains(e.target) && e.target !== dom.messageInput) {
            hideSlashMenu();
        }
    });

    // --- Bulk select controls ---
    dom.bulkSelectBtn?.addEventListener('click', () => {
        if (!isBulkSelectMode()) {
            setBulkSelectMode(true);
            return;
        }
        if (getSelectedChatIds().length > 0) clearSelectedChats();
        else setBulkSelectMode(false);
    });
    dom.bulkDoneBtn?.addEventListener('click', () => setBulkSelectMode(false));
    dom.bulkExportVaultBtn?.addEventListener('click', () => exportSelectedChatsVault());
    dom.bulkDeleteBtn?.addEventListener('click', () => requestDeleteBulkChats());

    // --- Custom saved prompt preset ---
    dom.saveCustomPresetBtn?.addEventListener('click', () => {
        const title = dom.customPresetName?.value || '';
        const prompt = dom.promptTextarea?.value || '';
        if (!title.trim()) {
            showToast('Enter a preset name first.', 'info');
            dom.customPresetName?.focus();
            return;
        }
        if (!prompt.trim()) {
            showToast('Enter instructions to save.', 'info');
            dom.promptTextarea?.focus();
            return;
        }
        if (saveCustomPromptPreset(title, prompt)) {
            if (dom.customPresetName) dom.customPresetName.value = '';
            renderPromptLibrary();
            showToast(`Saved preset "${title.trim()}"`);
        } else {
            showToast('Could not save custom preset.', 'error');
        }
    });

    dom.modelSelectorPanel.addEventListener('keydown', handleModelSelectorNavigation);
    const composerBox = dom.messageInput.closest('.composer-glass');
    const setComposerGlow = (on) => composerBox?.classList.toggle('composer-focused', !!on);
    dom.messageInput.addEventListener('focus', () => setComposerGlow(true));
    dom.messageInput.addEventListener('blur', () => setComposerGlow(false));
    dom.messageInput.addEventListener('pointerdown', () => setComposerGlow(true));
    let promptHistoryIdx = -1;
    let promptHistoryDraft = '';
    let promptHistoryChatId = null;
    let applyingPromptHistory = false;
    dom.messageInput.addEventListener('input', function () {
        if (!applyingPromptHistory) promptHistoryIdx = -1;
        setComposerGlow(true);
        this.style.height = 'auto';
        this.style.height = (this.scrollHeight) + 'px';
        setUnsentDraft(this.value.trim().length > 0);
        saveChatDraft(state.activeChatId, this.value);
        updateComposerMeta();
        renderSlashMenu();
    });
    installDraftLeaveGuard(); // warn before leaving with an unsent draft or mid-stream
    initPalette(); // Ctrl+K command palette (roadmap #8)
    const getActiveUserPrompts = () => {
        const chat = state.activeChatId ? state.chats[state.activeChatId] : null;
        return (chat?.messages || [])
            .filter((m) => m && m.role === 'user' && typeof m.content === 'string' && m.content.trim())
            .map((m) => m.content);
    };
    const applyComposerHistoryValue = (text) => {
        applyingPromptHistory = true;
        dom.messageInput.value = text;
        dom.messageInput.style.height = 'auto';
        dom.messageInput.style.height = `${dom.messageInput.scrollHeight}px`;
        if (typeof dom.messageInput.setSelectionRange === 'function') {
            dom.messageInput.setSelectionRange(text.length, text.length);
        }
        setUnsentDraft(text.trim().length > 0);
        saveChatDraft(state.activeChatId, text);
        updateComposerMeta();
        applyingPromptHistory = false;
    };
    dom.messageInput.addEventListener('keydown', (e) => {
        if (slashMatches.length && dom.slashMenu && !dom.slashMenu.classList.contains('hidden')) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                slashIndex = (slashIndex + 1) % slashMatches.length;
                renderSlashMenu();
                return;
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                slashIndex = (slashIndex - 1 + slashMatches.length) % slashMatches.length;
                renderSlashMenu();
                return;
            }
            if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
                e.preventDefault();
                const chosen = slashMatches[slashIndex];
                dom.messageInput.value = '';
                dom.messageInput.style.height = 'auto';
                saveChatDraft(state.activeChatId, '');
                setUnsentDraft(false);
                updateComposerMeta();
                hideSlashMenu();
                chosen?.run();
                return;
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                hideSlashMenu();
                return;
            }
        }
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
            if (promptHistoryChatId !== state.activeChatId) {
                promptHistoryChatId = state.activeChatId;
                promptHistoryIdx = -1;
                promptHistoryDraft = '';
            }
            const val = dom.messageInput.value;
            const selStart = typeof dom.messageInput.selectionStart === 'number' ? dom.messageInput.selectionStart : 0;
            const selEnd = typeof dom.messageInput.selectionEnd === 'number' ? dom.messageInput.selectionEnd : val.length;
            const prompts = getActiveUserPrompts();
            if (e.key === 'ArrowUp' && prompts.length && (!val || promptHistoryIdx !== -1 || !val.slice(0, selStart).includes('\n'))) {
                if (val && promptHistoryIdx === -1) return;
                e.preventDefault();
                if (promptHistoryIdx === -1) {
                    promptHistoryDraft = val;
                    promptHistoryIdx = prompts.length - 1;
                } else if (promptHistoryIdx > 0) {
                    promptHistoryIdx -= 1;
                }
                applyComposerHistoryValue(prompts[promptHistoryIdx]);
                return;
            }
            if (e.key === 'ArrowDown' && promptHistoryIdx !== -1 && !val.slice(selEnd).includes('\n')) {
                e.preventDefault();
                if (promptHistoryIdx < prompts.length - 1) {
                    promptHistoryIdx += 1;
                    applyComposerHistoryValue(prompts[promptHistoryIdx]);
                } else {
                    promptHistoryIdx = -1;
                    applyComposerHistoryValue(promptHistoryDraft);
                    promptHistoryDraft = '';
                }
                return;
            }
        }
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            promptHistoryIdx = -1;
            promptHistoryDraft = '';
            stopVoiceInput?.();
            sendMessage();
        }
    });
    dom.stopBtn.addEventListener('click', () => {
        stopSpeaking();
        // 3.0.2: abort only the currently viewed chat's stream; other background
        // chats continue generating untouched.
        const activeStream = state.activeChatId ? state.activeStreams?.[String(state.activeChatId)] : null;
        const controller = activeStream?.abortController || state.abortController;
        if (controller) {
            controller.abort();
        }
    });

    dom.sendBtn.addEventListener('click', () => {
        stopVoiceInput?.();
        sendMessage();
    });
    // Both the header hamburger (#sidebarToggle) and the in-drawer close
    // (#sidebarCloseBtn) drive the single setSidebar() state owner (ui.js).
    const onSidebarToggleClick = (e) => { e.stopPropagation(); toggleSidebar(); };
    dom.sidebarToggle.addEventListener('click', onSidebarToggleClick);
    if (dom.sidebarCloseBtn) dom.sidebarCloseBtn.addEventListener('click', onSidebarToggleClick);
    dom.sidebarOverlay.addEventListener('click', closeSidebar);

    // 2.5.11: a rightward swipe on the chat surface opens the
    // history drawer on phones. 2.6.5 (fix "the swipe does nothing on
    // the new-chat screen, it only works once there are messages"): the empty
    // landing sets #chatHistoryContainer to display:none, so the old allow-list
    // (header / history / welcome block) left the blank canvas around the centred
    // composer unswipeable. The gate is now the whole app surface, with the
    // drawer, the composer, open panels and anything typable carved out; the
    // motion still has to be clearly horizontal so vertical scrolling and text
    // selection never trigger it.
    let swipeStart = null;
    const isPhone = () => !(window.matchMedia && window.matchMedia('(min-width: 768px)').matches);
    document.addEventListener('touchstart', (e) => {
        swipeStart = null;
        if (e.touches.length !== 1 || !isPhone() || isSidebarOpen()) return;
        const target = e.target;
        if (!target || typeof target.closest !== 'function') return;
        if (!target.closest('#app-container') || target.closest('#sidebar')) return;
        if (target.closest('#composerDock, #modelSelectorPanel, .menu-panel, .chat-options-menu, input, textarea, pre, [contenteditable="true"]')) return;
        const t = e.touches[0];
        swipeStart = { x: t.clientX, y: t.clientY, at: Date.now() };
    }, { passive: true });
    document.addEventListener('touchend', (e) => {
        if (!swipeStart) return;
        const start = swipeStart;
        swipeStart = null;
        const t = e.changedTouches && e.changedTouches[0];
        if (!t) return;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        if (Date.now() - start.at > 800) return;
        if (dx < 64 || Math.abs(dy) > dx * 0.6) return;
        if (!isPhone() || isSidebarOpen()) return;
        setSidebar(true);
    }, { passive: true });
    document.addEventListener('touchcancel', () => { swipeStart = null; }, { passive: true });

    // --- Quick actions: 2.3.4 — message search moved from the sidebar to the
    // header (left of New chat); the drawer keeps the prompt library. Actions
    // close the drawer on mobile first so the target UI isn't covered. ---
    dom.headerSearchBtn?.addEventListener('click', () => {
        closeSidebar();
        openSearch();
    });
    dom.sidebarPromptBtn?.addEventListener('click', () => {
        closeSidebar();
        openPromptModal();
    });

    // Breakpoint crossing: classes valid in one regime are inert/harmful in the
    // other (e.g. sidebar-collapsed margin on a phone). Re-sanitize on change.
    // jsdom (and some old browsers) lack matchMedia — degrade to "no listener".
    const mdMq = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 768px)') : null;
    const onBreakpointChange = () => {
        dom.sidebar.classList.remove('sidebar-collapsed');
        if (mdMq.matches) {
            dom.sidebar.classList.remove('-translate-x-full');
        } else {
            dom.sidebar.classList.add('-translate-x-full');
        }
        dom.sidebarOverlay.classList.add('hidden');
        document.body.style.overflow = '';
        dom.sidebarToggle?.setAttribute('aria-expanded', String(!dom.sidebar.classList.contains('-translate-x-full')));
    };
    if (mdMq) {
        if (mdMq.addEventListener) mdMq.addEventListener('change', onBreakpointChange);
        else if (mdMq.addListener) mdMq.addListener(onBreakpointChange); // old Safari/Edge
    }


    dom.searchChats.addEventListener('input', (e) => renderChatList(e.target.value));

    // --- C3 (v1.0.6): warm tooltips -----------------------------------------
    // Pure-CSS bubbles — src/input.css owns the motion. 2.3.6:
    // a 2.5s rest-before-show delay plus edge-anchored position variants
    // replaced the old JS "instant sweep" helper (removed here; it was the
    // only consumer of [data-tooltip-instant]).
    // 2.4.6 (motion): once a tooltip has actually appeared, the next tooltip
    // within 1s opens instantly — repeat looks skip the rest; the first look
    // keeps the full delay.
    const TOOLTIP_DELAY_MS = 500; // mirrors the CSS transition-delay (500ms) in src/input.css
    let tooltipWarmUntil = 0;
    let tooltipShownFor = null;
    let tooltipShowTimer = null;
    const tooltipTargetOf = (e) => (e.target && typeof e.target.closest === 'function')
        ? e.target.closest('[data-tooltip]') : null;
    document.addEventListener('pointerover', (e) => {
        const el = tooltipTargetOf(e);
        if (!el || el === tooltipShownFor) return;
        if (e.relatedTarget && el.contains(e.relatedTarget)) return; // inner moves
        clearTimeout(tooltipShowTimer);
        if (Date.now() < tooltipWarmUntil) {
            el.setAttribute('data-tooltip-warm', '');
            tooltipShownFor = el; // arrives instantly — counts as shown
            return;
        }
        el.removeAttribute('data-tooltip-warm');
        tooltipShowTimer = setTimeout(() => { tooltipShownFor = el; }, TOOLTIP_DELAY_MS);
    });
    document.addEventListener('pointerout', (e) => {
        const el = tooltipTargetOf(e);
        if (!el || (e.relatedTarget && el.contains(e.relatedTarget))) return;
        if (tooltipShownFor === el) {
            tooltipWarmUntil = Date.now() + 1000;
            tooltipShownFor = null;
        }
        clearTimeout(tooltipShowTimer);
        el.removeAttribute('data-tooltip-warm');
    });

    // --- C5 (v1.0.6): swipe the mobile drawer closed -------------------------
    // Follows the finger 1:1 (transform only), then commits on either 35% of
    // the drawer width or a flick. A gesture only claims the touch once it is
    // clearly horizontal, so the chat list still scrolls normally.
    if (dom.sidebar) {
        const isMobileDrawer = () => !mdMq || !mdMq.matches;
        let startX = 0, startY = 0, lastX = 0, lastT = 0, dx = 0, vx = 0;
        let horizontal = false, swiping = false;
        dom.sidebar.addEventListener('touchstart', (e) => {
            if (!isMobileDrawer() || e.touches.length !== 1) return;
            startX = lastX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            lastT = performance.now();
            dx = 0; vx = 0; horizontal = false; swiping = false;
        }, { passive: true });
        dom.sidebar.addEventListener('touchmove', (e) => {
            if (!isMobileDrawer() || e.touches.length !== 1) return;
            const touch = e.touches[0];
            const ddx = touch.clientX - startX;
            const ddy = touch.clientY - startY;
            if (!horizontal) {
                if (Math.abs(ddx) < 12 && Math.abs(ddy) < 12) return;
                // Vertical intent → hand the gesture back to the scrollable list.
                if (Math.abs(ddx) < Math.abs(ddy) * 1.3) { horizontal = true; swiping = false; return; }
                horizontal = true;
                swiping = true;
                dom.sidebar.style.transition = 'none';
            }
            if (!swiping) return;
            const now = performance.now();
            vx = (touch.clientX - lastX) / Math.max(now - lastT, 1); // px/ms, <0 = closing
            lastX = touch.clientX;
            lastT = now;
            dx = Math.min(0, ddx); // only leftward drags move the drawer
            dom.sidebar.style.transform = `translateX(${dx}px)`;
        }, { passive: true });
        const endDrawerSwipe = () => {
            if (!swiping) { horizontal = false; return; }
            const width = dom.sidebar.getBoundingClientRect().width || 288;
            const dismiss = -dx > width * 0.35 || vx < -0.5;
            swiping = false;
            horizontal = false;
            dom.sidebar.style.transition = '';
            dom.sidebar.style.transform = ''; // hand control back to the class
            if (dismiss) closeSidebar();
        };
        dom.sidebar.addEventListener('touchend', endDrawerSwipe, { passive: true });
        dom.sidebar.addEventListener('touchcancel', endDrawerSwipe, { passive: true });
    }

    // --- Global Keyboard Shortcuts (Debugged) ---
    // --- Global Keyboard Shortcuts ---
    window.addEventListener('keydown', (e) => {
        // Ctrl+Enter: Send message
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && document.activeElement === dom.messageInput) {
            e.preventDefault();
            sendMessage();
            return;
        }

        // Alt+N: New Chat (Browser safe)
        if (e.altKey && e.key.toLowerCase() === 'n') {
            e.preventDefault();
            createNewChatWrapper(); // Use the wrapper
            return;
        }

        // Alt+/: Focus Search (Browser safe)
        if (e.altKey && (e.key === '/' || e.key === '?')) {
            e.preventDefault();
            dom.searchChats.focus();
            return;
        }

        // Alt+F: Focus reading mode
        if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'f') {
            e.preventDefault();
            const on = toggleFocusMode();
            showToast(on ? 'Focus mode on' : 'Focus mode off', 'info');
            return;
        }

        // Ctrl+Shift+E: Toggle Artifact workspace drawer
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'e') {
            e.preventDefault();
            toggleArtifactDrawer();
            return;
        }

        // Ctrl+Shift+C: Copy last assistant reply (only when no text selected)
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
            const sel = typeof window.getSelection === 'function' ? String(window.getSelection() || '') : '';
            if (!sel) {
                e.preventDefault();
                copyLastAssistantReply();
                return;
            }
        }

        // ?: Open keyboard shortcuts modal when outside editable fields
        if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            const ae = document.activeElement;
            const typing = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable);
            if (!typing) {
                e.preventDefault();
                openShortcutsModal();
                return;
            }
        }

        // Esc: Close Modals & floating menus
        if (e.key === 'Escape') {
            if (dom.promptNavPanel && !dom.promptNavPanel.classList.contains('hidden')) {
                dom.promptNavPanel.classList.add('hidden');
                dom.promptNavBtn?.setAttribute('aria-expanded', 'false');
                return;
            }
            if (dom.folderModal && !dom.folderModal.classList.contains('hidden')) {
                closeFolderModal();
                return;
            }
            if (dom.vaultModal && !dom.vaultModal.classList.contains('hidden')) {
                closeVaultModal(null);
                return;
            }
            if (!dom.deleteModal.classList.contains('hidden')) {
                document.getElementById('deleteCancelBtn').click();
                return;
            }
            if (dom.shortcutsModal && !dom.shortcutsModal.classList.contains('hidden')) {
                closeShortcutsModal();
                return;
            }
            if (dom.diagModal && !dom.diagModal.classList.contains('hidden')) {
                closeDiagModal();
                return;
            }
            if (dom.feedbackModal && !dom.feedbackModal.classList.contains('hidden')) {
                closeFeedbackModal();
                return;
            }
            if (dom.modelParamsModal && !dom.modelParamsModal.classList.contains('hidden')) {
                closeModelParamsModal();
                return;
            }
            if (dom.byokModal && !dom.byokModal.classList.contains('hidden')) {
                closeByokModal();
                return;
            }
            if (dom.settingsModal && !dom.settingsModal.classList.contains('hidden')) {
                closeSettingsModal();
                return;
            }
            if (dom.artifactDrawer && !dom.artifactDrawer.classList.contains('hidden')) {
                closeArtifactDrawer({ restoreFocus: true });
                return;
            }
            if (!dom.guestLimitModal.classList.contains('hidden')) {
                document.getElementById('guestLimitCancelBtn').click();
                return;
            }
            if (!dom.promptModal.classList.contains('hidden')) {
                closePromptModal();
                return;
            }
            if (!dom.searchPanel.classList.contains('hidden')) {
                closeSearch();
                return;
            }
            if (!dom.modelSelectorPanel.classList.contains('hidden')) {
                dom.modelSelectorBtn.click();
                return;
            }
            // 2.4.6: chat-row ⋮ menus were only outside-click closable.
            const openChatOptionsMenu = document.querySelector('.chat-options-menu:not(.hidden)');
            if (openChatOptionsMenu) {
                const trigger = openChatOptionsMenu.closest('.chat-list-item')?.querySelector('.chat-options-btn');
                trigger?.setAttribute('aria-expanded', 'false');
                trigger?.focus();
                openChatOptionsMenu.classList.add('hidden');
                return;
            }
            if (!dom.sidebar.classList.contains('-translate-x-full') && window.innerWidth < 768) {
                closeSidebar();
                return;
            }
            if (document.activeElement === dom.messageInput || document.activeElement === dom.searchChats) {
                document.activeElement.blur();
            }
        }
    }, true);



    // 2.2.8: the sidebar's inline title-rename block was removed — renaming lives in each chat row's options menu (renderChatList).

    // --- Modal & Import/Export Listeners ---
    dom.promptOverlay.addEventListener('click', closePromptModal);
    dom.promptCancelBtn.addEventListener('click', closePromptModal);
    document.getElementById('promptCloseBtn')?.addEventListener('click', closePromptModal);
    document.getElementById('promptResetBtn')?.addEventListener('click', () => {
        dom.promptTextarea.value = DEFAULT_SYSTEM_PROMPT;
        renderPromptLibrary();
        syncPromptCharCount();
        dom.promptTextarea.focus();
    });
    dom.promptTextarea?.addEventListener('input', () => {
        renderPromptLibrary();
        syncPromptCharCount();
    });
    dom.promptSaveBtn.addEventListener('click', saveSystemPrompt);
    dom.importChatBtn.addEventListener('click', () => {
        closeSettingsModal();
        dom.importFileInput.click();
    });
    dom.importFileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) { importChat(e.target.files[0]); }
        e.target.value = null;
    });

    // --- Modal a11y (skills-audit): scroll-lock + focus restore for every
    // dialog. Class mutations are the single source of truth — chat.js and
    // app.js both open/close via classList, so one observer covers all paths.
    const rememberOpener = new WeakMap();
    const observeModal = (modalEl) => {
        if (!modalEl) return;
        new MutationObserver(() => {
            const open = !modalEl.classList.contains('hidden');
            if (open) {
                if (document.activeElement && document.activeElement !== document.body) {
                    rememberOpener.set(modalEl, document.activeElement);
                }
                document.body.style.overflow = 'hidden';
            } else {
                window.__abotUnlockScroll?.();
                const opener = rememberOpener.get(modalEl);
                if (opener && document.contains(opener)) {
                    try { opener.focus({ preventScroll: true }); } catch { opener.focus(); }
                }
            }
        }).observe(modalEl, { attributes: true, attributeFilter: ['class'] });
    };
    initVaultModal();
    initFolderModal(setChatFolder);
    dom.settingsBtn?.addEventListener('click', () => openSettingsModal());
    dom.settingsOverlay?.addEventListener('click', closeSettingsModal);
    dom.settingsCloseBtn?.addEventListener('click', closeSettingsModal);

    // --- Bring Your Own Key (BYOK) modal & read-only key probe ---
    const getByokCapableModels = () => {
        const st = readByokState();
        const items = [];
        Object.keys(MODEL_CONFIG).forEach((key) => {
            if (hasByokKeyForModel(key)) items.push({ key, name: MODEL_CONFIG[key].name });
        });
        if (st.keys.openrouter) {
            st.customOpenRouterModels.forEach((key) => {
                if (!MODEL_CONFIG[key]) items.push({ key, name: formatCustomModelName(key) });
            });
        }
        (st.customProviders || []).forEach((cp) => {
            if (!cp.baseUrl || !cp.apiKey) return;
            (cp.models || []).forEach((rawId) => {
                items.push({ key: buildCustomEndpointModelId(cp.id, rawId), name: `${cp.name || 'Custom'} · ${formatCustomModelName(rawId)}` });
            });
        });
        return items;
    };

    const syncCompareSelect = () => {
        if (!dom.compareModelSelect) return;
        const models = getByokCapableModels();
        const activeModel = state.chats[state.activeChatId]?.model || '';
        const candidates = models.filter((m) => m.key !== activeModel);
        dom.compareModelSelect.innerHTML = '';
        candidates.forEach((m) => {
            const opt = document.createElement('option');
            opt.value = m.key;
            opt.textContent = m.name;
            dom.compareModelSelect.appendChild(opt);
        });
        if (candidates.length && (!state.compareModel || !candidates.some((m) => m.key === state.compareModel))) {
            state.compareModel = candidates[0].key;
        }
        if (state.compareModel) dom.compareModelSelect.value = state.compareModel;
        if (state.compareEnabled && (!hasByokKeyForModel(activeModel) || !candidates.length)) {
            state.compareEnabled = false;
        }
        dom.compareBar?.classList.toggle('hidden', !state.compareEnabled);
        updateComposerMeta();
    };

    const byokTestStatus = new Map();
    const setByokRowStatus = (providerId, text, tone = 'muted') => {
        if (text) byokTestStatus.set(providerId, { text, tone });
        else byokTestStatus.delete(providerId);
        const statusEl = dom.byokProviderList?.querySelector(`[data-byok-status="${providerId}"]`);
        if (!statusEl) return;
        statusEl.textContent = text || '';
        statusEl.className = `text-[11px] min-h-[1rem] ${
            tone === 'ok' ? 'text-ok' : tone === 'error' ? 'text-danger' : 'text-muted'
        }`;
    };

    const testByokProviderKey = async (providerId, inputEl, testBtn, baseUrl = '') => {
        const candidate = (inputEl?.value || '').trim();
        const st = readByokState();
        const keyToTest = candidate || (providerId === 'custom' ? st.customProvider.apiKey : st.keys[providerId]) || '';
        if (!keyToTest) {
            setByokRowStatus(providerId, 'Paste or save an API key first.', 'error');
            return;
        }
        if (providerId === 'custom' && !baseUrl) {
            setByokRowStatus(providerId, 'Enter an HTTPS base URL first.', 'error');
            return;
        }
        const currentUser = state.auth?.currentUser;
        if (!currentUser || typeof currentUser.getIdToken !== 'function') {
            setByokRowStatus(providerId, 'Sign in first to verify your key.', 'error');
            return;
        }
        if (testBtn) {
            testBtn.disabled = true;
            testBtn.textContent = 'Testing…';
        }
        setByokRowStatus(providerId, 'Checking key with provider…', 'muted');
        try {
            const idToken = await currentUser.getIdToken(true);
            const headers = {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${idToken}`,
                'X-Provider-Key': keyToTest,
            };
            if (providerId === 'custom') {
                headers['X-BYOK-Base-Url'] = baseUrl;
            }
            const resp = await fetch('/api/chat', {
                method: 'POST',
                headers,
                body: JSON.stringify({ action: 'testKey', provider: providerId }),
            });
            let data = null;
            try { data = await resp.json(); } catch { }
            if (resp.ok && data && data.ok) {
                setByokRowStatus(providerId, 'Valid key — read-only check passed.', 'ok');
            } else {
                const msg = (data && typeof data.error === 'string' && data.error)
                    ? data.error
                    : `Check failed (HTTP ${resp.status}).`;
                setByokRowStatus(providerId, msg, 'error');
            }
        } catch {
            setByokRowStatus(providerId, 'Network error while verifying key.', 'error');
        } finally {
            if (testBtn) {
                testBtn.disabled = false;
                testBtn.textContent = 'Test';
            }
        }
    };

    const renderByokModal = () => {
        const st = readByokState();
        if (dom.byokOnlyToggle) dom.byokOnlyToggle.checked = !!st.byokOnly;
        if (dom.byokRememberToggle) dom.byokRememberToggle.checked = !!st.rememberOnDevice;
        if (dom.byokClearOnSignOutToggle) dom.byokClearOnSignOutToggle.checked = !!st.clearOnSignOut;

        if (dom.byokProviderList) {
            dom.byokProviderList.innerHTML = '';
            BYOK_PROVIDERS.forEach((p) => {
                const savedKey = st.keys[p.id] || '';
                const card = document.createElement('div');
                card.className = 'byok-provider-card';
                card.dataset.byokProvider = p.id;

                const topRow = document.createElement('div');
                topRow.className = 'flex items-center justify-between gap-2';

                const left = document.createElement('div');
                left.className = 'flex items-center gap-2 min-w-0';
                const dot = document.createElement('span');
                dot.className = `w-2 h-2 rounded-full flex-shrink-0 ${p.dot}`;
                const title = document.createElement('span');
                title.className = 'text-sm font-medium text-ink truncate';
                title.textContent = p.label;
                const docLink = document.createElement('a');
                docLink.href = p.docsUrl;
                docLink.target = '_blank';
                docLink.rel = 'noopener noreferrer';
                docLink.className = 'text-[11px] text-muted hover:text-coral underline underline-offset-2 flex-shrink-0';
                docLink.textContent = 'Get key';
                left.append(dot, title, docLink);

                const badge = document.createElement('span');
                if (savedKey) {
                    badge.className = 'byok-badge font-mono';
                    badge.textContent = maskApiKey(savedKey);
                } else {
                    badge.className = 'text-[11px] text-muted flex-shrink-0';
                    badge.textContent = st.byokOnly ? 'No key' : 'Free server key';
                }
                topRow.append(left, badge);

                const inputRow = document.createElement('div');
                inputRow.className = 'flex items-center gap-1.5';
                const input = document.createElement('input');
                input.type = 'password';
                input.autocomplete = 'off';
                input.spellcheck = false;
                input.placeholder = savedKey ? 'Replace saved key…' : p.placeholder;
                input.dataset.byokInput = p.id;
                input.setAttribute('aria-label', `${p.label} API key`);
                input.className = 'flex-1 min-w-0 px-3 py-1.5 text-xs text-ink rounded-xl bg-surface dark:bg-canvas/40 border border-hairline focus:ring-2 focus:ring-coral/35 focus:border-coral focus:outline-none';

                const saveBtn = document.createElement('button');
                saveBtn.type = 'button';
                saveBtn.dataset.byokSave = p.id;
                saveBtn.textContent = 'Save';
                saveBtn.className = 'px-2.5 py-1.5 text-xs font-medium text-canvas bg-coral hover:bg-coral-active rounded-lg flex-shrink-0';

                const testBtn = document.createElement('button');
                testBtn.type = 'button';
                testBtn.dataset.byokTest = p.id;
                testBtn.textContent = 'Test';
                testBtn.className = 'px-2.5 py-1.5 text-xs font-medium text-body bg-canvas dark:bg-card border border-hairline hover:bg-card rounded-lg flex-shrink-0';

                const saveAction = () => {
                    const res = setByokKey(p.id, input.value);
                    if (!res.ok) {
                        setByokRowStatus(p.id, res.error, 'error');
                        return;
                    }
                    byokTestStatus.set(p.id, { text: `Saved (${res.masked}).`, tone: 'ok' });
                    renderByokModal();
                    syncByokBadge();
                    if (!dom.modelSelectorPanel?.classList.contains('hidden')) {
                        renderModelSelectorOptions({ preserveSearch: true });
                    }
                };
                saveBtn.addEventListener('click', saveAction);
                input.addEventListener('keydown', (ev) => {
                    if (ev.key === 'Enter') {
                        ev.preventDefault();
                        saveAction();
                    }
                });
                testBtn.addEventListener('click', () => testByokProviderKey(p.id, input, testBtn));
                inputRow.append(input, saveBtn, testBtn);

                if (savedKey) {
                    const clearBtn = document.createElement('button');
                    clearBtn.type = 'button';
                    clearBtn.dataset.byokClear = p.id;
                    clearBtn.textContent = 'Clear';
                    clearBtn.setAttribute('aria-label', `Clear ${p.label} API key`);
                    clearBtn.className = 'px-2.5 py-1.5 text-xs font-medium text-danger border border-danger/35 hover:bg-danger/10 rounded-lg flex-shrink-0';
                    clearBtn.addEventListener('click', () => {
                        clearByokKey(p.id);
                        byokTestStatus.delete(p.id);
                        renderByokModal();
                        syncByokBadge();
                        if (!dom.modelSelectorPanel?.classList.contains('hidden')) {
                            renderModelSelectorOptions({ preserveSearch: true });
                        }
                    });
                    inputRow.appendChild(clearBtn);
                }

                const statusEl = document.createElement('div');
                statusEl.dataset.byokStatus = p.id;
                statusEl.setAttribute('aria-live', 'polite');
                const prevStatus = byokTestStatus.get(p.id);
                statusEl.textContent = prevStatus ? prevStatus.text : '';
                statusEl.className = `text-[11px] min-h-[1rem] ${
                    prevStatus?.tone === 'ok' ? 'text-ok' : prevStatus?.tone === 'error' ? 'text-danger' : 'text-muted'
                }`;

                card.append(topRow, inputRow, statusEl);
                dom.byokProviderList.appendChild(card);
            });
        }

        // Multiple saved custom OpenAI-compatible HTTPS endpoints (DeepSeek, Qwen, Kimi, OpenCode, Cline, etc.)
        const renderFetchedList = (containerEl, models, onPick) => {
            if (!containerEl) return;
            containerEl.innerHTML = '';
            containerEl.classList.remove('hidden');
            const filterIn = document.createElement('input');
            filterIn.type = 'search';
            filterIn.placeholder = `Filter ${models.length} models…`;
            filterIn.className = 'w-full px-2.5 py-1 text-xs text-ink rounded-lg bg-canvas dark:bg-canvas/50 border border-hairline focus:outline-none focus:ring-1 focus:ring-coral/40';
            const listEl = document.createElement('div');
            listEl.className = 'byok-fetch-list space-y-0.5';
            const draw = () => {
                listEl.innerHTML = '';
                const q = filterIn.value.trim().toLowerCase();
                const hits = models.filter((m) => !q || `${m.id} ${m.name || ''}`.toLowerCase().includes(q)).slice(0, 60);
                if (!hits.length) {
                    const empty = document.createElement('div');
                    empty.className = 'px-2 py-2 text-[11px] text-muted text-center';
                    empty.textContent = 'No matching models.';
                    listEl.appendChild(empty);
                    return;
                }
                hits.forEach((m) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'w-full text-left px-2 py-1 rounded-md text-[11px] font-mono text-ink hover:bg-coral-soft/60 truncate';
                    btn.textContent = m.id;
                    btn.title = m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id;
                    btn.addEventListener('click', () => onPick(m.id));
                    listEl.appendChild(btn);
                });
            };
            filterIn.addEventListener('input', draw);
            containerEl.append(filterIn, listEl);
            draw();
        };

        const fetchModelsForByok = async (providerId, keyToUse, baseUrl, targetEl, btnEl, onPick) => {
            if (!keyToUse) {
                showToast('Paste or save an API key first.', 'error');
                return;
            }
            const currentUser = state.auth?.currentUser;
            if (!currentUser || typeof currentUser.getIdToken !== 'function') {
                showToast('Sign in first to fetch models.', 'error');
                return;
            }
            const prevLabel = btnEl ? btnEl.textContent : '';
            if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Fetching…'; }
            try {
                const idToken = await currentUser.getIdToken(true);
                const headers = {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${idToken}`,
                    'X-Provider-Key': keyToUse,
                };
                if (providerId === 'custom') headers['X-BYOK-Base-Url'] = baseUrl;
                const resp = await fetch('/api/chat', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ action: 'listModels', provider: providerId }),
                });
                const data = await resp.json().catch(() => null);
                if (!resp.ok || !data || !data.ok || !Array.isArray(data.models)) {
                    showToast((data && data.error) || `Could not fetch models (HTTP ${resp.status}).`, 'error');
                    return;
                }
                renderFetchedList(targetEl, data.models, onPick);
            } catch {
                showToast('Network error while fetching models.', 'error');
            } finally {
                if (btnEl) { btnEl.disabled = false; btnEl.textContent = prevLabel || 'Fetch'; }
            }
        };

        if (dom.byokFetchOrModelsBtn && !dom.byokFetchOrModelsBtn.dataset.wired) {
            dom.byokFetchOrModelsBtn.dataset.wired = '1';
            dom.byokFetchOrModelsBtn.addEventListener('click', () => {
                const orKey = readByokState().keys.openrouter || '';
                fetchModelsForByok('openrouter', orKey, '', dom.byokOrFetchedWrap, dom.byokFetchOrModelsBtn, (pickedId) => {
                    const res = addCustomOpenRouterModel(pickedId, MODEL_CONFIG);
                    if (!res.ok) { showToast(res.error, 'error'); return; }
                    renderByokModal();
                    syncCompareSelect();
                    showToast(`Added ${res.id}`);
                    if (!dom.modelSelectorPanel?.classList.contains('hidden')) {
                        renderModelSelectorOptions({ preserveSearch: true });
                    }
                });
            });
        }

        if (dom.byokCustomProviderBox) {
            dom.byokCustomProviderBox.innerHTML = '';
            const list = st.customProviders || [];

            const makeCustomCard = (cp, isNewForm = false) => {
                const card = document.createElement('div');
                card.className = 'byok-provider-card space-y-2';
                card.dataset.byokProvider = isNewForm ? 'custom-new' : `custom:${cp.id}`;

                const hasCpKey = !!(!isNewForm && cp.baseUrl && cp.apiKey);
                const topRow = document.createElement('div');
                topRow.className = 'flex items-center justify-between gap-2';
                const left = document.createElement('div');
                left.className = 'flex items-center gap-2 min-w-0';
                const dot = document.createElement('span');
                dot.className = 'w-2 h-2 rounded-full flex-shrink-0 bg-coral';
                const title = document.createElement('span');
                title.className = 'text-sm font-medium text-ink truncate';
                title.textContent = isNewForm ? 'Add Custom OpenAI-Compatible Provider' : (cp.name || 'Custom API');
                left.append(dot, title);

                const badgeWrap = document.createElement('div');
                badgeWrap.className = 'flex items-center gap-1.5 flex-shrink-0';
                const badge = document.createElement('span');
                if (hasCpKey) {
                    badge.className = 'byok-badge font-mono';
                    badge.textContent = maskApiKey(cp.apiKey);
                } else {
                    badge.className = 'text-[11px] text-muted';
                    badge.textContent = isNewForm ? 'DeepSeek · Qwen · Kimi · Any' : 'No key';
                }
                badgeWrap.appendChild(badge);
                if (!isNewForm) {
                    const delBtn = document.createElement('button');
                    delBtn.type = 'button';
                    delBtn.className = 'text-[11px] text-muted hover:text-danger px-1';
                    delBtn.setAttribute('aria-label', `Remove provider ${cp.name || cp.id}`);
                    delBtn.textContent = 'Remove';
                    delBtn.addEventListener('click', () => {
                        removeCustomProvider(cp.id);
                        byokTestStatus.delete(`custom:${cp.id}`);
                        renderByokModal();
                        syncCompareSelect();
                        if (!dom.modelSelectorPanel?.classList.contains('hidden')) {
                            renderModelSelectorOptions({ preserveSearch: true });
                        }
                    });
                    badgeWrap.appendChild(delBtn);
                }
                topRow.append(left, badgeWrap);

                const presetRow = document.createElement('div');
                presetRow.className = 'flex flex-wrap gap-1.5';

                const fieldsRow = document.createElement('div');
                fieldsRow.className = 'grid grid-cols-1 sm:grid-cols-3 gap-1.5';
                const nameInput = document.createElement('input');
                nameInput.type = 'text';
                nameInput.value = isNewForm ? '' : (cp.name || '');
                nameInput.placeholder = 'Provider name';
                nameInput.setAttribute('aria-label', 'Custom provider name');
                nameInput.dataset.byokCustomName = isNewForm ? '1' : cp.id;
                nameInput.className = 'px-3 py-1.5 text-xs text-ink rounded-xl bg-surface dark:bg-canvas/40 border border-hairline focus:ring-2 focus:ring-coral/35 focus:border-coral focus:outline-none';

                const urlInput = document.createElement('input');
                urlInput.type = 'url';
                urlInput.value = isNewForm ? '' : (cp.baseUrl || '');
                urlInput.placeholder = 'https://api.deepseek.com/v1';
                urlInput.setAttribute('aria-label', 'Custom provider HTTPS base URL');
                urlInput.dataset.byokCustomUrl = isNewForm ? '1' : cp.id;
                urlInput.className = 'sm:col-span-2 px-3 py-1.5 text-xs text-ink rounded-xl bg-surface dark:bg-canvas/40 border border-hairline focus:ring-2 focus:ring-coral/35 focus:border-coral focus:outline-none';
                fieldsRow.append(nameInput, urlInput);

                const keyRow = document.createElement('div');
                keyRow.className = 'flex items-center gap-1.5';
                const keyInput = document.createElement('input');
                keyInput.type = 'password';
                keyInput.autocomplete = 'off';
                keyInput.spellcheck = false;
                keyInput.placeholder = hasCpKey ? 'Replace saved API key…' : 'Paste API key…';
                keyInput.dataset.byokInput = isNewForm ? 'custom' : `custom:${cp.id}`;
                keyInput.setAttribute('aria-label', 'Custom provider API key');
                keyInput.className = 'flex-1 min-w-0 px-3 py-1.5 text-xs text-ink rounded-xl bg-surface dark:bg-canvas/40 border border-hairline focus:ring-2 focus:ring-coral/35 focus:border-coral focus:outline-none';

                const saveBtn = document.createElement('button');
                saveBtn.type = 'button';
                saveBtn.dataset.byokSave = isNewForm ? 'custom' : `custom:${cp.id}`;
                saveBtn.textContent = isNewForm ? 'Add provider' : 'Save';
                saveBtn.className = 'px-2.5 py-1.5 text-xs font-medium text-canvas bg-coral hover:bg-coral-active rounded-lg flex-shrink-0';

                const statusKey = isNewForm ? 'custom-new' : `custom:${cp.id}`;
                const statusEl = document.createElement('div');
                statusEl.dataset.byokStatus = statusKey;
                statusEl.setAttribute('aria-live', 'polite');
                const prevStatus = byokTestStatus.get(statusKey);
                statusEl.textContent = prevStatus ? prevStatus.text : '';
                statusEl.className = `text-[11px] min-h-[1rem] ${
                    prevStatus?.tone === 'ok' ? 'text-ok' : prevStatus?.tone === 'error' ? 'text-danger' : 'text-muted'
                }`;

                if (isNewForm) {
                    CUSTOM_PROVIDER_PRESETS.forEach((preset) => {
                        const chip = document.createElement('button');
                        chip.type = 'button';
                        chip.className = 'px-2 py-0.5 text-[11px] font-medium text-body bg-canvas dark:bg-card border border-hairline hover:border-coral/45 rounded-full';
                        chip.textContent = preset.label;
                        chip.addEventListener('click', () => {
                            nameInput.value = preset.label;
                            urlInput.value = preset.baseUrl;
                            keyInput.focus();
                        });
                        presetRow.appendChild(chip);
                    });
                }

                saveBtn.addEventListener('click', () => {
                    const res = upsertCustomProvider({
                        id: isNewForm ? '' : cp.id,
                        name: nameInput.value,
                        baseUrl: urlInput.value,
                        apiKey: keyInput.value,
                    });
                    if (!res.ok) {
                        setByokRowStatus(statusKey, res.error, 'error');
                        return;
                    }
                    byokTestStatus.set(`custom:${res.id}`, { text: `Saved (${res.masked}).`, tone: 'ok' });
                    if (isNewForm) byokTestStatus.delete('custom-new');
                    renderByokModal();
                    syncByokBadge();
                    syncCompareSelect();
                    updateComposerMeta();
                    if (!dom.modelSelectorPanel?.classList.contains('hidden')) {
                        renderModelSelectorOptions({ preserveSearch: true });
                    }
                });

                keyRow.append(keyInput, saveBtn);
                if (!isNewForm) {
                    const testBtn = document.createElement('button');
                    testBtn.type = 'button';
                    testBtn.dataset.byokTest = `custom:${cp.id}`;
                    testBtn.textContent = 'Test';
                    testBtn.className = 'px-2.5 py-1.5 text-xs font-medium text-body bg-canvas dark:bg-card border border-hairline hover:bg-card rounded-lg flex-shrink-0';
                    testBtn.addEventListener('click', () => testByokProviderKey('custom', keyInput, testBtn, urlInput.value.trim()));
                    keyRow.appendChild(testBtn);

                    if (hasCpKey) {
                        const clearBtn = document.createElement('button');
                        clearBtn.type = 'button';
                        clearBtn.className = 'px-2 py-1.5 text-xs font-medium text-danger border border-danger/35 hover:bg-danger/10 rounded-lg flex-shrink-0';
                        clearBtn.textContent = 'Clear';
                        clearBtn.addEventListener('click', () => {
                            clearCustomProviderKeyById(cp.id);
                            byokTestStatus.delete(statusKey);
                            renderByokModal();
                            syncByokBadge();
                            syncCompareSelect();
                            updateComposerMeta();
                        });
                        keyRow.appendChild(clearBtn);
                    }
                }

                card.append(topRow);
                if (isNewForm) card.append(presetRow);
                card.append(fieldsRow, keyRow);

                if (!isNewForm) {
                    const fetchedWrap = document.createElement('div');
                    fetchedWrap.className = 'hidden space-y-1.5 pt-1';
                    const modelForm = document.createElement('form');
                    modelForm.className = 'flex items-center gap-1.5';
                    const modelInput = document.createElement('input');
                    modelInput.type = 'text';
                    modelInput.autocomplete = 'off';
                    modelInput.spellcheck = false;
                    modelInput.placeholder = 'Model ID (e.g. deepseek-chat)';
                    modelInput.setAttribute('aria-label', `${cp.name || 'Custom'} model ID`);
                    modelInput.dataset.byokCustomEpModel = '1';
                    modelInput.className = 'flex-1 min-w-0 px-3 py-1.5 text-xs text-ink rounded-xl bg-surface dark:bg-canvas/40 border border-hairline focus:ring-2 focus:ring-coral/35 focus:border-coral focus:outline-none';
                    const fetchBtn = document.createElement('button');
                    fetchBtn.type = 'button';
                    fetchBtn.textContent = 'Fetch';
                    fetchBtn.className = 'px-2.5 py-1.5 text-xs font-medium text-body bg-canvas dark:bg-card border border-hairline hover:bg-card rounded-lg flex-shrink-0';
                    fetchBtn.addEventListener('click', () => {
                        const keyToUse = (keyInput.value || '').trim() || cp.apiKey;
                        fetchModelsForByok('custom', keyToUse, urlInput.value.trim(), fetchedWrap, fetchBtn, (pickedId) => {
                            const res = addCustomProviderModel(cp.id, pickedId);
                            if (!res.ok) { showToast(res.error, 'error'); return; }
                            renderByokModal();
                            syncCompareSelect();
                            showToast(`Added ${res.id}`);
                            if (!dom.modelSelectorPanel?.classList.contains('hidden')) {
                                renderModelSelectorOptions({ preserveSearch: true });
                            }
                        });
                    });
                    const addModelBtn = document.createElement('button');
                    addModelBtn.type = 'submit';
                    addModelBtn.dataset.byokCustomEpAdd = '1';
                    addModelBtn.textContent = 'Add';
                    addModelBtn.className = 'px-2.5 py-1.5 text-xs font-medium text-body bg-canvas dark:bg-card border border-hairline hover:bg-card rounded-lg flex-shrink-0';
                    modelForm.append(modelInput, fetchBtn, addModelBtn);
                    modelForm.addEventListener('submit', (ev) => {
                        ev.preventDefault();
                        const res = addCustomProviderModel(cp.id, modelInput.value);
                        if (!res.ok) { showToast(res.error, 'error'); return; }
                        modelInput.value = '';
                        renderByokModal();
                        syncCompareSelect();
                        showToast(`Added ${res.id}`);
                        if (!dom.modelSelectorPanel?.classList.contains('hidden')) {
                            renderModelSelectorOptions({ preserveSearch: true });
                        }
                    });

                    const chipList = document.createElement('div');
                    chipList.className = 'flex flex-wrap gap-1.5';
                    chipList.dataset.byokCustomEpList = '1';
                    (cp.models || []).forEach((rawId) => {
                        const chip = document.createElement('span');
                        chip.className = 'inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 text-[11px] font-mono text-ink bg-surface dark:bg-canvas/50 border border-hairline rounded-full';
                        const txt = document.createElement('span');
                        txt.textContent = rawId;
                        const rm = document.createElement('button');
                        rm.type = 'button';
                        rm.className = 'w-4 h-4 rounded-full inline-flex items-center justify-center text-muted hover:text-danger hover:bg-danger/10';
                        rm.setAttribute('aria-label', `Remove custom model ${rawId}`);
                        rm.textContent = '×';
                        rm.addEventListener('click', () => {
                            removeCustomProviderModel(cp.id, rawId);
                            renderByokModal();
                            syncCompareSelect();
                            if (!dom.modelSelectorPanel?.classList.contains('hidden')) {
                                renderModelSelectorOptions({ preserveSearch: true });
                            }
                        });
                        chip.append(txt, rm);
                        chipList.appendChild(chip);
                    });

                    card.append(modelForm, fetchedWrap, chipList);
                }

                card.append(statusEl);
                return card;
            };

            list.forEach((cp) => dom.byokCustomProviderBox.appendChild(makeCustomCard(cp, false)));
            dom.byokCustomProviderBox.appendChild(makeCustomCard({}, true));
        }

        if (dom.byokCustomModelStatus) {
            const count = st.customOpenRouterModels.length;
            if (!st.keys.openrouter && count > 0) {
                dom.byokCustomModelStatus.textContent = `${count} saved · Needs OpenRouter key`;
            } else if (!st.keys.openrouter) {
                dom.byokCustomModelStatus.textContent = 'Needs OpenRouter key';
            } else {
                dom.byokCustomModelStatus.textContent = `${count} active`;
            }
        }
        if (dom.byokCustomModelList) {
            dom.byokCustomModelList.innerHTML = '';
            st.customOpenRouterModels.forEach((id) => {
                const chip = document.createElement('span');
                chip.className = 'inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 text-[11px] font-mono text-ink bg-surface dark:bg-canvas/50 border border-hairline rounded-full';
                const txt = document.createElement('span');
                txt.textContent = id;
                const rm = document.createElement('button');
                rm.type = 'button';
                rm.className = 'w-4 h-4 rounded-full inline-flex items-center justify-center text-muted hover:text-danger hover:bg-danger/10';
                rm.setAttribute('aria-label', `Remove ${id}`);
                rm.textContent = '×';
                rm.addEventListener('click', () => {
                    removeCustomOpenRouterModel(id);
                    renderByokModal();
                    if (!dom.modelSelectorPanel?.classList.contains('hidden')) {
                        renderModelSelectorOptions({ preserveSearch: true });
                    }
                });
                chip.append(txt, rm);
                dom.byokCustomModelList.appendChild(chip);
            });
        }
        syncByokBadge();
    };

    dom.byokBtn?.addEventListener('click', () => {
        if (dom.profileMenu) dom.profileMenu.classList.add('hidden');
        dom.profileMenuBtn?.setAttribute('aria-expanded', 'false');
        closeSettingsModal();
        renderByokModal();
        openByokModal();
    });
    dom.byokOverlay?.addEventListener('click', closeByokModal);
    dom.byokCloseBtn?.addEventListener('click', closeByokModal);
    dom.byokDoneBtn?.addEventListener('click', closeByokModal);
    dom.byokOnlyToggle?.addEventListener('change', (e) => {
        setByokPref({ byokOnly: !!e.target.checked });
        renderByokModal();
        if (!dom.modelSelectorPanel?.classList.contains('hidden')) {
            renderModelSelectorOptions({ preserveSearch: true });
        }
    });
    dom.byokRememberToggle?.addEventListener('change', (e) => {
        setByokPref({ rememberOnDevice: !!e.target.checked });
        renderByokModal();
    });
    dom.byokClearOnSignOutToggle?.addEventListener('change', (e) => {
        setByokPref({ clearOnSignOut: !!e.target.checked });
    });
    dom.byokCustomModelForm?.addEventListener('submit', (e) => {
        e.preventDefault();
        const raw = dom.byokCustomModelInput?.value || '';
        const res = addCustomOpenRouterModel(raw, MODEL_CONFIG);
        if (!res.ok) {
            showToast(res.error, 'error');
            return;
        }
        if (dom.byokCustomModelInput) dom.byokCustomModelInput.value = '';
        renderByokModal();
        showToast(`Added ${res.id}`);
        if (!dom.modelSelectorPanel?.classList.contains('hidden')) {
            renderModelSelectorOptions({ preserveSearch: true });
        }
    });
    dom.byokClearAllBtn?.addEventListener('click', () => {
        const st = readByokState();
        const hasAnyKey = getActiveByokCount() > 0 || (st.customProviders || []).some((p) => !!p.apiKey);
        if (!hasAnyKey) {
            showToast('No saved API keys to clear.', 'info');
            return;
        }
        dom.deleteModal.querySelector('#modal-title').textContent = 'Clear All API Keys';
        dom.deleteModalBody.textContent = 'Are you sure you want to remove all saved API keys and custom provider keys from this browser? You can add them again anytime.';
        const confirmBtn = dom.deleteConfirmBtn;
        confirmBtn.textContent = 'Clear All';
        confirmBtn.classList.remove('bg-coral', 'hover:bg-coral-active', 'text-canvas', 'bg-red-600', 'hover:bg-red-700');
        confirmBtn.classList.add('bg-danger', 'hover:bg-danger/90', 'text-white');
        confirmBtn.dataset.action = 'clear-byok-keys';
        delete confirmBtn.dataset.chatId;
        dom.deleteModal.classList.remove('hidden');
        setTimeout(() => {
            dom.deletePanel.style.opacity = '1';
            dom.deletePanel.style.transform = 'scale(1)';
            dom.deleteConfirmBtn.focus();
        }, 10);
    });
    syncByokBadge();

    dom.composerPersonaChip?.addEventListener('click', () => openPromptModal());
    dom.composerPersonaClearBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        const chat = state.activeChatId ? state.chats[state.activeChatId] : null;
        if (!chat) return;
        chat.systemPrompt = DEFAULT_SYSTEM_PROMPT;
        updateComposerMeta();
        const cu = state.auth?.currentUser;
        if (cu && state.db) {
            Promise.resolve(state.db.collection('users').doc(cu.uid).collection('chats').doc(state.activeChatId).update({ systemPrompt: DEFAULT_SYSTEM_PROMPT })).catch(() => {});
        }
        showToast('Reset to default ABot prompt.', 'info');
    });

    if (dom.responseStatsToggle) {
        dom.responseStatsToggle.checked = readResponseStatsPref();
        dom.responseStatsToggle.addEventListener('change', (e) => {
            setResponseStatsPref(!!e.target.checked);
            if (state.activeChatId) renderActiveChat();
        });
    }

    applyReadingPrefs();
    dom.focusModeToggle?.addEventListener('change', (e) => {
        setFocusMode(!!e.target.checked);
    });
    dom.readingWidthGroup?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-reading-width]');
        if (!btn) return;
        setReadingWidth(btn.getAttribute('data-reading-width'));
    });
    dom.fontSizeGroup?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-font-size]');
        if (!btn) return;
        setFontSize(btn.getAttribute('data-font-size'));
    });
    dom.artifactTabCode?.addEventListener('click', () => setArtifactTab('code'));
    dom.artifactTabPreview?.addEventListener('click', () => setArtifactTab('preview'));
    dom.artifactCopyBtn?.addEventListener('click', copyArtifactContent);
    dom.artifactSaveBtn?.addEventListener('click', saveArtifactContent);
    dom.artifactCloseBtn?.addEventListener('click', () => closeArtifactDrawer({ restoreFocus: true }));

    dom.modelParamsBtn?.addEventListener('click', () => {
        const chat = state.activeChatId ? state.chats[state.activeChatId] : null;
        if (!chat || !hasByokKeyForModel(chat.model)) {
            showToast('Add a BYOK key for this model to tune parameters.', 'info');
            return;
        }
        openModelParamsModal();
    });
    dom.modelParamsOverlay?.addEventListener('click', closeModelParamsModal);
    dom.modelParamsCloseBtn?.addEventListener('click', closeModelParamsModal);
    dom.modelParamsResetBtn?.addEventListener('click', () => {
        const chat = state.activeChatId ? state.chats[state.activeChatId] : null;
        if (!chat) return;
        delete chat.params;
        closeModelParamsModal();
        updateComposerMeta();
        const cu = state.auth?.currentUser;
        if (cu && state.db) {
            Promise.resolve(state.db.collection('users').doc(cu.uid).collection('chats').doc(state.activeChatId).update({ params: null })).catch(() => {});
        }
    });
    dom.modelParamsForm?.addEventListener('submit', (e) => {
        e.preventDefault();
        const chat = state.activeChatId ? state.chats[state.activeChatId] : null;
        if (!chat) return;
        const params = {};
        if (dom.paramTempInput?.value !== '') params.temperature = Number(dom.paramTempInput.value);
        if (dom.paramTopPInput?.value !== '') params.topP = Number(dom.paramTopPInput.value);
        if (dom.paramMaxTokensInput?.value !== '') params.maxTokens = Math.floor(Number(dom.paramMaxTokensInput.value));
        if (dom.paramEffortSelect?.value) params.reasoningEffort = dom.paramEffortSelect.value;
        chat.params = Object.keys(params).length ? params : null;
        closeModelParamsModal();
        updateComposerMeta();
        const cu = state.auth?.currentUser;
        if (cu && state.db) {
            Promise.resolve(state.db.collection('users').doc(cu.uid).collection('chats').doc(state.activeChatId).update({ params: chat.params })).catch(() => {});
        }
        showToast(chat.params ? 'Model parameters applied.' : 'Using default parameters.');
    });

    dom.compareToggleBtn?.addEventListener('click', () => {
        const activeModel = state.chats[state.activeChatId]?.model || '';
        const candidates = getByokCapableModels().filter((m) => m.key !== activeModel);
        if (!hasByokKeyForModel(activeModel) || !candidates.length) {
            showToast('Compare mode requires BYOK keys covering two models.', 'info');
            return;
        }
        state.compareEnabled = !state.compareEnabled;
        syncCompareSelect();
    });
    dom.compareModelSelect?.addEventListener('change', (e) => {
        state.compareModel = e.target.value;
    });
    dom.compareCloseBtn?.addEventListener('click', () => {
        state.compareEnabled = false;
        syncCompareSelect();
    });

    // --- BYOK-only image, PDF & text attachments ---
    const getAttachmentExtLabel = (att) => {
        if (att.kind === 'pdf') return 'PDF';
        const match = String(att.name || '').match(/\.([a-z0-9]{1,8})$/i);
        if (match) return match[1].toUpperCase();
        return att.kind === 'image' ? 'IMG' : 'DOC';
    };

    const makeAttachmentRemoveBtn = (name, idx) => {
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'attachment-remove-btn';
        rm.setAttribute('aria-label', `Remove attachment ${name}`);
        rm.title = `Remove ${name}`;
        rm.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" class="w-3 h-3"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
        rm.addEventListener('click', (ev) => {
            ev.stopPropagation();
            state.pendingAttachments.splice(idx, 1);
            renderAttachmentStrip();
        });
        return rm;
    };

    const renderAttachmentStrip = () => {
        if (!dom.attachmentStrip) return;
        const items = Array.isArray(state.pendingAttachments) ? state.pendingAttachments : [];
        dom.attachmentStrip.innerHTML = '';
        dom.attachmentStrip.classList.toggle('hidden', items.length === 0);
        dom.attachmentStrip.closest('.composer-glass')?.classList.toggle('has-attachments', items.length > 0);
        items.forEach((att, idx) => {
            const name = String(att.name || 'file');
            if (att.kind === 'image' && att.data) {
                const tile = document.createElement('div');
                tile.className = 'attachment-chip attachment-chip-image';
                tile.title = `${name} (${formatFileSize(att.size)})`;
                const img = document.createElement('img');
                img.src = `data:${att.mimeType};base64,${att.data}`;
                img.alt = name;
                img.className = 'attachment-thumb';
                tile.append(img, makeAttachmentRemoveBtn(name, idx));
                dom.attachmentStrip.appendChild(tile);
                return;
            }
            const card = document.createElement('div');
            card.className = 'attachment-chip attachment-chip-file';
            card.title = `${name} (${formatFileSize(att.size)})`;
            const icon = document.createElement('span');
            const isPdf = att.kind === 'pdf';
            icon.className = isPdf ? 'attachment-file-icon attachment-file-icon-pdf' : 'attachment-file-icon';
            icon.setAttribute('aria-hidden', 'true');
            icon.innerHTML = isPdf
                ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M9 15h6"/></svg>'
                : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/></svg>';
            const body = document.createElement('div');
            body.className = 'attachment-file-body';
            const title = document.createElement('span');
            title.className = 'attachment-file-name';
            title.textContent = name;
            const meta = document.createElement('span');
            meta.className = 'attachment-file-meta';
            meta.textContent = `${getAttachmentExtLabel(att)} · ${formatFileSize(att.size)}`;
            body.append(title, meta);
            card.append(icon, body, makeAttachmentRemoveBtn(name, idx));
            dom.attachmentStrip.appendChild(card);
        });
    };
    window.__abotRenderAttachments = renderAttachmentStrip;

    dom.attachBtn?.addEventListener('click', () => {
        const activeModel = state.chats[state.activeChatId]?.model || '';
        if (!hasByokKeyForModel(activeModel)) {
            showToast('File and image attachments require a BYOK key for the selected model.', 'info');
            return;
        }
        dom.attachInput?.click();
    });
    dom.attachInput?.addEventListener('change', async (e) => {
        const files = e.target.files;
        if (!files || !files.length) return;
        if (!Array.isArray(state.pendingAttachments)) state.pendingAttachments = [];
        const activeModel = state.chats[state.activeChatId]?.model || '';
        const activeName = MODEL_CONFIG[activeModel]?.name || activeModel || 'Selected model';
        const caps = modelCapabilities(activeModel);
        const { added, errors } = await readAttachmentsFromFiles(files, state.pendingAttachments.length);
        const accepted = [];
        let blockedImage = false;
        let blockedPdf = false;
        added.forEach((item) => {
            if (item.kind === 'image' && !caps.vision) {
                blockedImage = true;
                return;
            }
            if (item.kind === 'pdf' && !caps.pdf) {
                blockedPdf = true;
                return;
            }
            accepted.push(item);
        });
        if (blockedImage) {
            showToast(`${activeName} is text-only and cannot read images. Switch to a vision model (e.g. Gemini 3.8 Flash, Nemotron 3.5 Super VL, or Gemma 4) — text/code files work on all models.`, 'error');
        }
        if (blockedPdf) {
            showToast(`PDF attachments require a Google Gemini BYOK model (${activeName} does not accept PDFs).`, 'error');
        }
        if (accepted.length) {
            state.pendingAttachments.push(...accepted);
            renderAttachmentStrip();
        }
        errors.forEach((msg) => showToast(msg, 'error'));
        e.target.value = '';
    });

    dom.exportAllVaultBtn?.addEventListener('click', () => {
        closeSettingsModal();
        exportAllChatsVault();
    });
    dom.shortcutsBtn?.addEventListener('click', () => {
        closeSettingsModal();
        openShortcutsModal();
    });
    dom.shortcutsOverlay?.addEventListener('click', closeShortcutsModal);
    dom.shortcutsCloseBtn?.addEventListener('click', closeShortcutsModal);
    const openDiagnosticsModal = async () => {
        closeSettingsModal();
        const chats = Object.values(state.chats || {});
        const totalMsgs = chats.reduce((sum, c) => sum + (Array.isArray(c.messages) ? c.messages.length : 0), 0);
        let cacheNames = 'unavailable';
        if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
            try {
                const keys = await caches.keys();
                cacheNames = keys.length ? keys.join(', ') : 'none';
            } catch {
                cacheNames = 'error';
            }
        }
        const wasm = getWasmEngineStatus();
        const byokCount = getActiveByokCount();
        const byokOnly = readByokState().byokOnly;
        openDiagModal([
            ['App version', APP_VERSION],
            ['Models configured', Object.keys(MODEL_CONFIG).length],
            ['API keys (BYOK)', byokCount ? `${byokCount} saved${byokOnly ? ' · BYOK only' : ''}` : (byokOnly ? 'None · BYOK only' : 'Server free tier')],
            ['Chats / messages', `${chats.length} / ${totalMsgs}`],
            ['Search/MD engine', wasm.version],
            ['Offline cache', cacheNames],
            ['Theme', document.documentElement.classList.contains('dark') ? 'Dark' : 'Light'],
            ['Viewport', `${window.innerWidth}×${window.innerHeight}`],
        ]);
    };
    dom.diagnosticsBtn?.addEventListener('click', openDiagnosticsModal);
    dom.diagOverlay?.addEventListener('click', closeDiagModal);
    dom.diagCloseBtn?.addEventListener('click', closeDiagModal);
    dom.diagDoneBtn?.addEventListener('click', closeDiagModal);
    dom.diagResetCacheBtn?.addEventListener('click', async () => {
        try {
            const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
            await Promise.all(regs.map((r) => r.unregister()));
            if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
                const keys = await caches.keys();
                await Promise.all(keys.map((k) => caches.delete(k)));
            }
            showToast('Offline cache cleared — reloading…', 'info');
            setTimeout(() => location.reload(), 300);
        } catch (err) {
            console.error('Cache reset failed:', err);
            showToast('Could not clear offline cache.', 'error');
        }
    });

    // --- Report Error Logs or Suggestions (direct /api/feedback + local copy/share/download) ---
    let feedbackType = 'error';
    const sanitizeDiagnosticText = (raw) => String(raw || '')
        .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
        .replace(/\bAIza[A-Za-z0-9_-]{16,}\b/g, '[redacted-key]')
        .replace(/\b(?:sk|gsk|nvapi|or)[-_][A-Za-z0-9_-]{16,}\b/gi, '[redacted-key]')
        .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[redacted-key]')
        .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/gi, '[redacted-key]')
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
        .replace(/([?&](?:key|token|api_?key|auth|sig|code)=)[^&\s]+/gi, '$1[redacted]');
    const setFeedbackStatus = (msg = '', tone = 'muted') => {
        if (!dom.feedbackStatus) return;
        dom.feedbackStatus.textContent = msg;
        dom.feedbackStatus.className = `text-xs min-h-[1rem] ${tone === 'ok' ? 'text-ok' : tone === 'error' ? 'text-danger' : 'text-muted'}`;
    };
    const getCapturedErrors = () => Array.isArray(window.__abotErrors) ? window.__abotErrors : [];
    const buildFeedbackDiagnostics = () => {
        const activeModel = state.activeChatId ? (state.chats[state.activeChatId]?.model || 'none') : 'none';
        const wasm = getWasmEngineStatus();
        return {
            version: APP_VERSION,
            theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
            viewport: `${window.innerWidth}x${window.innerHeight}`,
            activeModel,
            engine: wasm.version,
            browser: typeof navigator !== 'undefined' ? sanitizeDiagnosticText(navigator.userAgent || '').slice(0, 140) : 'unknown',
        };
    };
    const buildFeedbackReport = () => {
        const typeLabel = feedbackType === 'error' ? 'Error Log Report' : 'Suggestion';
        const lines = [
            `# ABot ${typeLabel}`,
            `Date: ${new Date().toISOString()}`,
            `Version: ${APP_VERSION}`,
            '',
            '## Details',
            (dom.feedbackInput?.value || '').trim() || '(No description entered yet.)',
        ];
        if (dom.feedbackIncludeDiag?.checked) {
            const diag = buildFeedbackDiagnostics();
            lines.push(
                '',
                '## Diagnostics',
                `- Theme: ${diag.theme}`,
                `- Viewport: ${diag.viewport}`,
                `- Active model: ${diag.activeModel}`,
                `- Engine: ${diag.engine}`,
                `- Browser: ${diag.browser}`
            );
            const errs = getCapturedErrors();
            lines.push('', `## Captured Runtime Errors (${errs.length})`);
            if (errs.length) {
                errs.slice(-10).forEach((entry, idx) => {
                    lines.push(`${idx + 1}. ${sanitizeDiagnosticText(entry).slice(0, 320)}`);
                });
            } else {
                lines.push('None captured this session.');
            }
        }
        return lines.join('\n');
    };
    const syncFeedbackUi = () => {
        dom.feedbackTypeGroup?.querySelectorAll('[data-feedback-type]').forEach((btn) => {
            btn.setAttribute('aria-pressed', String(btn.getAttribute('data-feedback-type') === feedbackType));
        });
        if (dom.feedbackInput) {
            dom.feedbackInput.placeholder = feedbackType === 'error'
                ? 'What were you doing when the error happened?'
                : 'Describe the feature or design improvement you would like to see…';
        }
        const errCount = getCapturedErrors().length;
        if (dom.feedbackErrorMeta) {
            dom.feedbackErrorMeta.textContent = errCount
                ? `${errCount} runtime error${errCount === 1 ? '' : 's'} captured this session.`
                : 'No runtime errors captured this session.';
        }
        dom.feedbackClearErrorsBtn?.classList.toggle('hidden', errCount === 0);
        if (dom.feedbackPreview) dom.feedbackPreview.textContent = buildFeedbackReport();
    };
    const openFeedbackDialog = () => {
        closeSettingsModal();
        const hasErrors = getCapturedErrors().length > 0;
        feedbackType = hasErrors ? 'error' : 'suggestion';
        if (dom.feedbackIncludeDiag) dom.feedbackIncludeDiag.checked = hasErrors;
        dom.feedbackShareBtn?.classList.toggle('hidden', typeof navigator === 'undefined' || typeof navigator.share !== 'function');
        setFeedbackStatus('');
        syncFeedbackUi();
        openFeedbackModal();
    };
    dom.feedbackBtn?.addEventListener('click', openFeedbackDialog);
    dom.feedbackOverlay?.addEventListener('click', closeFeedbackModal);
    dom.feedbackCloseBtn?.addEventListener('click', closeFeedbackModal);
    dom.feedbackTypeGroup?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-feedback-type]');
        if (!btn) return;
        feedbackType = btn.getAttribute('data-feedback-type') === 'error' ? 'error' : 'suggestion';
        syncFeedbackUi();
    });
    dom.feedbackInput?.addEventListener('input', () => {
        if (dom.feedbackPreview) dom.feedbackPreview.textContent = buildFeedbackReport();
    });
    dom.feedbackIncludeDiag?.addEventListener('change', () => {
        if (dom.feedbackPreview) dom.feedbackPreview.textContent = buildFeedbackReport();
    });
    dom.feedbackClearErrorsBtn?.addEventListener('click', () => {
        window.__abotErrors = [];
        syncFeedbackUi();
        showToast('Cleared captured runtime errors.', 'info');
    });
    dom.feedbackCopyBtn?.addEventListener('click', () => {
        const text = buildFeedbackReport();
        navigator.clipboard?.writeText(text)
            .then(() => showToast('Report copied — ready to paste.'))
            .catch(() => showToast('Could not copy report.', 'error'));
    });
    dom.feedbackShareBtn?.addEventListener('click', () => {
        if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return;
        navigator.share({
            title: feedbackType === 'error' ? 'ABot Error Report' : 'ABot Suggestion',
            text: buildFeedbackReport(),
        }).catch(() => { /* user dismissed share sheet */ });
    });
    dom.feedbackDownloadBtn?.addEventListener('click', () => {
        const dateTag = new Date().toISOString().slice(0, 10);
        const filename = `abot-${feedbackType === 'error' ? 'error-report' : 'suggestion'}-${dateTag}.txt`;
        const blob = new Blob([buildFeedbackReport()], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(`Saved ${filename}`);
    });
    dom.feedbackSubmitBtn?.addEventListener('click', async () => {
        const details = (dom.feedbackInput?.value || '').trim();
        if (!details) {
            setFeedbackStatus('Please enter details before sending.', 'error');
            dom.feedbackInput?.focus();
            return;
        }
        const currentUser = state.auth?.currentUser;
        if (!currentUser || typeof currentUser.getIdToken !== 'function') {
            setFeedbackStatus('Sign in to send directly, or use Copy report / Download .txt.', 'error');
            return;
        }
        const includeDiag = !!dom.feedbackIncludeDiag?.checked;
        const payload = {
            type: feedbackType,
            details,
            includeDiag,
            diagnostics: includeDiag ? buildFeedbackDiagnostics() : undefined,
            errors: includeDiag ? getCapturedErrors().slice(-10).map((e) => sanitizeDiagnosticText(e).slice(0, 320)) : undefined,
        };
        dom.feedbackSubmitBtn.disabled = true;
        dom.feedbackSubmitBtn.textContent = 'Sending…';
        setFeedbackStatus('Sending report…', 'muted');
        try {
            const token = await currentUser.getIdToken();
            const resp = await fetch('/api/feedback', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify(payload),
            });
            let data = null;
            try { data = await resp.json(); } catch { }
            if (!resp.ok) {
                setFeedbackStatus(data?.error || 'Could not send report — use Copy report or Download .txt.', 'error');
                return;
            }
            const ref = data && Number.isInteger(data.id) ? ` (Ref #${data.id})` : '';
            setFeedbackStatus(`Report sent — thank you!${ref}`, 'ok');
            if (dom.feedbackInput) dom.feedbackInput.value = '';
            if (dom.feedbackPreview) dom.feedbackPreview.textContent = buildFeedbackReport();
            showToast(`Report sent${ref}`);
        } catch {
            setFeedbackStatus('Network error — use Copy report or Download .txt instead.', 'error');
        } finally {
            dom.feedbackSubmitBtn.disabled = false;
            dom.feedbackSubmitBtn.textContent = 'Send report';
        }
    });

    observeModal(dom.deleteModal);
    observeModal(dom.guestLimitModal);
    observeModal(dom.promptModal);
    observeModal(dom.vaultModal);
    observeModal(dom.folderModal);
    observeModal(dom.settingsModal);
    observeModal(dom.byokModal);
    observeModal(dom.modelParamsModal);
    observeModal(dom.shortcutsModal);
    observeModal(dom.diagModal);
    observeModal(dom.feedbackModal);

    // Focus-trap for every dialog (v2.0.9): Tab cycles ALL focusable
    // descendants — no more hardcoded two-button traps.
    const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
    const trapFocus = (modalEl) => {
        if (!modalEl) return;
        modalEl.addEventListener('keydown', (e) => {
            if (e.key !== 'Tab') return;
            // NOTE: offsetParent is null inside position:fixed containers
            // (all our dialogs) — visibility is judged by the .hidden class
            // instead, which is how dialogs are shown/hidden throughout.
            const items = Array.from(modalEl.querySelectorAll(FOCUSABLE))
                .filter((el) => !el.disabled && !el.closest('.hidden'));
            if (!items.length) return;
            const first = items[0];
            const last = items[items.length - 1];
            if (e.shiftKey && (document.activeElement === first || !modalEl.contains(document.activeElement))) {
                e.preventDefault(); last.focus();
            } else if (!e.shiftKey && (document.activeElement === last || !modalEl.contains(document.activeElement))) {
                e.preventDefault(); first.focus();
            }
        });
    };
    trapFocus(dom.deleteModal);
    trapFocus(dom.guestLimitModal);
    trapFocus(dom.promptModal);
    trapFocus(dom.vaultModal);
    trapFocus(dom.folderModal);
    trapFocus(dom.settingsModal);
    trapFocus(dom.byokModal);
    trapFocus(dom.modelParamsModal);
    trapFocus(dom.shortcutsModal);
    trapFocus(dom.diagModal);
    trapFocus(dom.feedbackModal);

    // --- Delete Modal Listeners ---
    const closeDeleteModal = () => {
        dom.deletePanel.style.opacity = '0';
        dom.deletePanel.style.transform = 'scale(0.95)';
        setTimeout(() => dom.deleteModal.classList.add('hidden'), 200);
    };

    // 2.4.10: the old version cloned the confirm button and
    // bound a {once:true} handler per open — that detached the Delete-chat
    // handler (bound once at init) and left later Enter presses dead. The node
    // is now never replaced; the single init listener dispatches on
    // dataset.action, and Enter on the focused confirm is handled explicitly.
    const handleSignOutRequest = () => {
        // 1. Configure Modal Text
        dom.deleteModal.querySelector('#modal-title').textContent = "Confirm Sign Out";
        dom.deleteModalBody.textContent = "Are you sure you want to sign out? This will end your current session.";

        // 2. Configure Button
        const confirmBtn = dom.deleteConfirmBtn;
        confirmBtn.textContent = "Sign Out";
        confirmBtn.classList.remove('bg-red-600', 'hover:bg-red-700');
        // 2.6.7: the accent is light in dark mode, so the label has to be canvas,
        // not white. The red utilities from the delete flow are stripped as well:
        // leaving both backgrounds on the button made the winner depend on
        // Tailwind's emit order.
        confirmBtn.classList.remove('bg-danger', 'hover:bg-danger/90', 'text-white');
        confirmBtn.classList.add('bg-coral', 'hover:bg-coral-active', 'text-canvas');
        confirmBtn.dataset.action = 'signout';
        delete confirmBtn.dataset.chatId;

        // 3. Show Modal
        dom.deleteModal.classList.remove('hidden');
        setTimeout(() => {
            dom.deletePanel.style.opacity = '1';
            dom.deletePanel.style.transform = 'scale(1)';
            dom.deleteConfirmBtn.focus(); // Set focus
        }, 10);
    };


    // 2.4.6 (motion): a deleted row collapses out (160ms) before the list
    // re-renders — the destructive action keeps its cause→effect connection.
    // No WAAPI (jsdom/old engines) → immediate re-render, same as before.
    const collapseChatRow = (chatId, done) => {
        let finished = false;
        const finish = () => { if (!finished) { finished = true; done(); } };
        const anchor = Array.from(dom.chatList.querySelectorAll('a[data-chat-id]'))
            .find((a) => a.dataset.chatId === String(chatId));
        const row = anchor?.closest('.chat-list-item');
        if (!row || typeof row.animate !== 'function') { finish(); return; }
        row.style.overflow = 'hidden';
        const anim = row.animate(
            [{ height: `${row.offsetHeight}px`, opacity: 1 }, { height: '0px', opacity: 0 }],
            { duration: 160, easing: 'cubic-bezier(0.4, 0, 1, 1)' }
        );
        anim.onfinish = finish;
        anim.oncancel = finish;
    };

    const handleDeleteConfirm = async (e) => {
        const chatId = e.target.dataset.chatId;
        const currentUser = state.auth.currentUser;
        if (!chatId || !currentUser) {
            showToast("Error: Could not identify chat or user.", 'error');
            return;
        }
        // v2.1.4 audit fix (BUG-1): abort an in-flight stream targeting the
        // chat being deleted — otherwise the stream keeps running, mutates the
        // detached object, and its finally-block re-creates the chat doc.
        if (String(chatId) === String(state.activeChatId) && state.abortController) {
            state.abortController.abort();
        }
        try {
            await state.db.collection('users').doc(currentUser.uid).collection('chats').doc(chatId).delete();
            delete state.chats[chatId];
            const remainingChatIds = Object.keys(state.chats);
            if (String(chatId) === String(state.activeChatId)) {
                if (remainingChatIds.length > 0) {
                    const numericIds = remainingChatIds.map(Number).filter(Number.isFinite);
                    const nextId = numericIds.length > 0
                        ? String(Math.max(...numericIds))
                        : [...remainingChatIds].sort().pop();
                    switchChat(nextId);
                } else {
                    await createNewChat();
                }
            } else {
                collapseChatRow(chatId, renderChatList);
            }
        } catch (error) {
            console.error("Error deleting chat from Firestore:", error);
            showToast("Error: Could not delete chat from the cloud.", 'error');
        } finally {
            closeDeleteModal();
        }
    };
    dom.deleteCancelBtn.addEventListener('click', closeDeleteModal);
    dom.deleteOverlay.addEventListener('click', closeDeleteModal);
    // One stable confirm handler for both dialog modes (2.4.10): Delete-chat
    // and Sign-out share the button — dataset.action decides what runs.
    dom.deleteConfirmBtn.addEventListener('click', (e) => {
        if (dom.deleteConfirmBtn.dataset.action === 'signout') {
            signOutUser();
            closeDeleteModal();
            return;
        }
        if (dom.deleteConfirmBtn.dataset.action === 'clear-byok-keys') {
            clearAllByokKeys();
            byokTestStatus.clear();
            renderByokModal();
            syncByokBadge();
            updateComposerMeta();
            showToast('All API keys cleared from this browser.');
            if (!dom.modelSelectorPanel?.classList.contains('hidden')) {
                renderModelSelectorOptions({ preserveSearch: true });
            }
            closeDeleteModal();
            return;
        }
        if (dom.deleteConfirmBtn.dataset.action === 'delete-bulk') {
            const rawIds = String(dom.deleteConfirmBtn.dataset.chatId || '');
            const ids = rawIds.split(',').map((s) => s.trim()).filter(Boolean);
            const currentUser = state.auth.currentUser;
            closeDeleteModal();
            if (!ids.length || !currentUser) return;
            (async () => {
                let deletedActive = false;
                for (const cid of ids) {
                    if (String(cid) === String(state.activeChatId)) {
                        deletedActive = true;
                        if (state.abortController) state.abortController.abort();
                    }
                    try {
                        await state.db.collection('users').doc(currentUser.uid).collection('chats').doc(cid).delete();
                        delete state.chats[cid];
                    } catch (err) {
                        console.error('Bulk delete failed for', cid, err);
                    }
                }
                setBulkSelectMode(false);
                if (deletedActive) {
                    const remaining = Object.keys(state.chats);
                    if (remaining.length > 0) {
                        const nums = remaining.map(Number).filter(Number.isFinite);
                        switchChat(nums.length ? String(Math.max(...nums)) : [...remaining].sort().pop());
                    } else {
                        await createNewChat();
                    }
                } else {
                    renderChatList(dom.searchChats?.value || '');
                }
                showToast(`Deleted ${ids.length} chat${ids.length === 1 ? '' : 's'}.`, 'info');
            })();
            return;
        }
        handleDeleteConfirm(e);
    });
    // Enter on the focused confirm button activates it deterministically
    // (prevents a dead keyboard path on the dialog's primary action).
    dom.deletePanel.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || document.activeElement !== dom.deleteConfirmBtn) return;
        e.preventDefault();
        dom.deleteConfirmBtn.click();
    });

    // --- Guest Limit Modal Listeners ---
    dom.guestLimitOverlay.addEventListener('click', closeGuestLimitModal);
    dom.guestLimitCancelBtn.addEventListener('click', closeGuestLimitModal);
    dom.guestGoogleLinkBtn.addEventListener('click', linkGuestToGoogle);

    // --- Final Listeners ---
    dom.signoutBtn.addEventListener('click', handleSignOutRequest);
    // 2.4.10 (fix Enter doing nothing): Enter/Space on the focused
    // Sign out row opens the dialog explicitly, so activation never depends on
    // the browser's native button activation surviving the menu teardown.
    dom.signoutBtn.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        if (!dom.deleteModal.classList.contains('hidden')) return;
        e.preventDefault();
        closeProfileMenu();
        handleSignOutRequest();
    });

    state.isAppInitialized = true;
}

// Phase 6.5: client-state reset + build identity
// Visit <site>/#reset to wipe SW/caches/storage and reload (recovery tool).
// 2.6.10: the version now comes from config.js and is kept in sync with the
// commit subject by tools/sync-version.js (see .githooks/commit-msg).
window.ABOT_VERSION = APP_VERSION;
console.log(`[ABot] version ${window.ABOT_VERSION}`);
if (location.hash === '#reset') {
    (async () => {
        try {
            const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
            await Promise.all(regs.map((r) => r.unregister()));
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
            localStorage.clear();
            sessionStorage.clear();
            console.log('[ABot] client state cleared — reloading');
        } catch (e) {
            console.error('[ABot] reset failed:', e);
        }
        location.replace(location.pathname);
    })();
}

// Phase 6.5c: real-click recorder (capture phase — fires even when other
// code stops propagation). #diag prints the last clicks so we can see
// exactly which element a PHYSICAL tap lands on.
window.__abotClicks = window.__abotClicks || [];
document.addEventListener('click', (e) => {
    const t = e.target;
    const desc = t && t.tagName
        ? t.tagName.toLowerCase() + (t.id ? '#' + t.id : '') + (typeof t.className === 'string' && t.className ? '.' + t.className.trim().split(/\s+/).slice(0, 2).join('.') : '')
        : 'unknown';
    window.__abotClicks.push({ x: e.clientX, y: e.clientY, at: desc, time: new Date().toLocaleTimeString() });
    if (window.__abotClicks.length > 12) window.__abotClicks.shift();
}, true);

// Phase 3.5b: surface runtime errors (diagnostic aid)
let runtimeErrorToasted = false;
window.__abotErrors = window.__abotErrors || [];
window.addEventListener('error', (e) => {
    window.__abotErrors.push(`${e.message} @ ${e.filename}:${e.lineno}`);
    console.error('[ABot] runtime error:', e.message, e.filename + ':' + e.lineno);
    if (!runtimeErrorToasted) {
        runtimeErrorToasted = true;
        import('./utils.js').then(u => u.showToast('A background error occurred — details in console (F12)', 'error')).catch(() => {});
    }
});
window.addEventListener('unhandledrejection', (e) => {
    window.__abotErrors.push('unhandled rejection: ' + (e.reason && (e.reason.stack || e.reason.message) || String(e.reason)));
    console.error('[ABot] unhandled promise rejection:', e.reason);
});

function main() {
    // 2.4.12 (fix splash hang on PC): isolate every boot
    // step so one failure can never prevent initAuth() — and with it the
    // splash teardown — from running.
    /** @type {[string, () => void][]} */
    const steps = [
        ['registerServiceWorker', registerServiceWorker],
        ['initFirebase', initFirebase],
        ['initDomExtras', initDomExtras],
        ['initSparkles', () => initSparkles(dom.authSparkles)], // 2.4.1: auth backdrop starfield
        ['initAuthPreview', initAuthPreview], // 2.6.2: self-playing thread + card tilt
        ['initDotLoader', () => initDotLoader(dom.loaderDots)], // 2.4.3: starting-site dot-matrix loader
        ['initMessageActions', initMessageActions], // was statements #43-44
        ['initHaptics', initHaptics], // 2.7.10: one delegated tap listener for every control
        ['initWasmEngine', () => { initWasmEngine().catch(() => {}); }], // Dual-engine Rust WebAssembly bridge
        ['registerInitApp', () => registerInitApp(initApp)], // auth's onAuthStateChanged needs initApp
        ['initAuth', initAuth], // was statements #52,54-58,60-65
    ];
    for (const [name, fn] of steps) {
        try {
            fn();
        } catch (stepError) {
            console.error(`[ABot] init step failed: ${name}`, stepError);
            window.__abotErrors = window.__abotErrors || [];
            window.__abotErrors.push(`init ${name}: ` + (stepError.stack || stepError.message));
        }
    }
    // footer year (the old duplicate in-app footer was removed in the revamp)
    const yearEl = document.getElementById('footer-year');
    if (yearEl) yearEl.textContent = new Date().getFullYear();
}

// --- Phase 6.5b: #diag — in-page interaction self-test (mobile-friendly) ---
async function runDiagnostics() {
    const results = [];
    const add = (name, pass, detail = '') => results.push(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    add('version', true, window.ABOT_VERSION || '?');
    add('viewport', true, window.innerWidth + 'x' + window.innerHeight);
    try {
        const dup = {};
        document.querySelectorAll('[id]').forEach((el) => { dup[el.id] = (dup[el.id] || 0) + 1; });
        const dups = Object.entries(dup).filter(([, n]) => n > 1).map(([id, n]) => id + 'x' + n);
        add('duplicate ids', dups.length === 0, dups.join(', ') || 'none');
    } catch (e) { add('duplicate ids', false, e.message); }
    try {
        navigator.serviceWorker.getRegistrations().then((rs) => {
            if (rs.length) results.push('SW: ' + rs.map((r) => (r.active && r.active.scriptURL) || '?').join(', '));
            return caches.keys();
        }).then((keys) => { if (keys.length) results.push('caches: ' + keys.join(', ')); }).catch(() => {});
    } catch {}

    let stateMod = null;
    try { stateMod = await import('./state.js'); } catch (e) { add('import state.js', false, e.message); }
    const st = stateMod ? stateMod.state : null;
    add('initApp completed (state.isAppInitialized)', st ? !!st.isAppInitialized : false);

    if (window.__abotErrors && window.__abotErrors.length) {
        results.push('--- captured errors ---');
        window.__abotErrors.slice(0, 6).forEach((e) => results.push('ERR  ' + e));
    }
    if (window.__abotClicks && window.__abotClicks.length) {
        results.push('--- last REAL clicks (tap something, then run #diag) ---');
        window.__abotClicks.slice(-8).forEach((c) => results.push(`CLICK ${c.time} @(${c.x},${c.y}) -> ${c.at}`));
    } else {
        results.push('--- no real clicks recorded yet: tap a button, then re-run #diag ---');
    }

    const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    try {
        const before = document.documentElement.classList.contains('dark');
        const sw = dom.sidebarThemeSwitch;
        sw.checked = !before;
        sw.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(60);
        const after = document.documentElement.classList.contains('dark');
        add('theme toggle (account switch)', before !== after, `${before}->${after}`);
        sw.checked = before;
        sw.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (e) { add('theme toggle', false, e.message); }

    try {
        click(dom.modelSelectorBtn);
        await sleep(350);
        const open = dom.modelSelectorPanel && !dom.modelSelectorPanel.classList.contains('hidden');
        const options = dom.modelSelectorPanel ? dom.modelSelectorPanel.querySelectorAll('button[data-model-key]').length : 0;
        add('model selector opens', !!open, options + ' options');
        if (open) click(document.body);
        await sleep(250);
    } catch (e) { add('model selector opens', false, e.message); }

    try {
        const sb = dom.sidebar;
        const before = sb.className;
        click(dom.sidebarToggle);
        await sleep(120);
        const changed = sb.className !== before;
        add('sidebar toggle', changed);
        click(dom.sidebarToggle);
        await sleep(120);
    } catch (e) { add('sidebar toggle', false, e.message); }

    try {
        click(dom.profileMenuBtn); await sleep(60);
        const pm = dom.profileMenu && !dom.profileMenu.classList.contains('hidden');
        add('account menu opens', !!pm);
        if (pm) click(dom.profileMenuBtn);
    } catch (e) { add('account menu opens', false, e.message); }
    try {
        click(dom.headerSearchBtn); await sleep(60);
        const dgChat = state.activeChatId ? state.chats[state.activeChatId] : null;
        const dgEmpty = !dgChat || !dgChat.messages || dgChat.messages.length === 0;
        const sp = dom.searchPanel && !dom.searchPanel.classList.contains('hidden');
        // 2.3.5: an empty chat is gated with an info toast — expect whichever
        // is correct for the current chat instead of a false FAIL.
        add(dgEmpty ? 'search gated on empty chat (info toast)' : 'search panel opens (header button)', dgEmpty ? !sp : !!sp);
        if (sp) click(dom.searchCloseBtn);
    } catch (e) { add('search panel opens', false, e.message); }

    ['signoutBtn', 'sidebarPromptBtn'].forEach((k) => {
        const el = dom[k];
        add(`${k} present`, !!el);
    });
    add('TTS support', typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined');

    // REAL hit-test: what would a physical tap on each control actually hit?
    results.push('--- real tap hit-test (elementFromPoint) ---');
    ['headerNewChatBtn', 'modelSelectorBtn', 'sidebarToggle', 'sendBtn'].forEach((k) => {
        const el = dom[k];
        if (!el) { add(`tap ${k}`, false, 'missing'); return; }
        const r = el.getBoundingClientRect();
        const cx = Math.min(Math.max(r.left + r.width / 2, 1), window.innerWidth - 1);
        const cy = Math.min(Math.max(r.top + r.height / 2, 1), window.innerHeight - 1);
        const hit = document.elementFromPoint(cx, cy);
        const ok = !!hit && (hit === el || el.contains(hit) || (hit && el.contains(hit.closest('[id]'))));
        add(`tap ${k}`, !!ok, ok ? 'reaches button' : `BLOCKED by <${hit ? hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '') + (hit.className && typeof hit.className === 'string' ? '.' + hit.className.split(' ').slice(0, 2).join('.') : '') : 'nothing'}>`);
    });

    // invisible-overlay detector: full-viewport, visible, click-catching layers
    try {
        const suspects = [];
        const vw = window.innerWidth, vh = window.innerHeight;
        document.querySelectorAll('body *').forEach((el) => {
            if (dom.appContainer && (el === dom.appContainer || dom.appContainer.contains(el))) return;
            if (el.id === 'auth-scene') return; // decorative backdrop, by design
            const cs = getComputedStyle(el);
            if (cs.position !== 'fixed' && cs.position !== 'absolute') return;
            if (cs.display === 'none' || cs.visibility === 'hidden') return;
            if (cs.pointerEvents === 'none') return;
            const r = el.getBoundingClientRect();
            if (r.width > vw * 0.6 && r.height > vh * 0.6) {
                suspects.push(`<${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}> ${Math.round(r.width)}x${Math.round(r.height)} z=${cs.zIndex} opacity=${cs.opacity}`);
            }
        });
        add('viewport-covering layers (outside app)', suspects.length === 0, suspects.slice(0, 3).join(' | ') || 'none');
    } catch (e) { add('overlay scan', false, e.message); }

    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;inset:auto 0 0 0;z-index:99999;border-top:2px solid #cc785c';
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;justify-content:space-between;align-items:center;background:#252320;color:#faf9f5;font:12px monospace;padding:6px 12px';
    bar.innerHTML = '<span>ABOT DIAGNOSTICS</span>';
    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕ close & re-test by hand';
    closeBtn.style.cssText = 'background:#cc785c;color:#fff;border:0;border-radius:6px;padding:4px 10px;font-size:12px;cursor:pointer';
    closeBtn.addEventListener('click', () => wrap.remove());
    bar.appendChild(closeBtn);
    const pre = document.createElement('div');
    pre.style.cssText = 'background:#181715;color:#faf9f5;font:12px/1.5 monospace;padding:12px;max-height:50vh;overflow:auto;white-space:pre-wrap';
    pre.textContent = results.join('\n');
    wrap.appendChild(bar); wrap.appendChild(pre);
    document.body.appendChild(wrap);
}
if (location.hash === '#diag') {
    setTimeout(() => runDiagnostics().catch((e) => console.error('[ABot] diag crashed:', e)), 1500);
}

window.addEventListener('beforeunload', stopSpeaking);
document.addEventListener('DOMContentLoaded', main);
