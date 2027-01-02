/**
 * ABot — ui.js
 * Extracted from index.html inline module (Phase 2 de-monolithization).
 * Logic frozen; only imports/exports/state.* renames were applied.
 */

import { DEFAULT_SYSTEM_PROMPT, SYSTEM_PROMPTS, WORK_PROMPTS, FUN_PROMPTS, getProviderColor, modelCapabilities, resolveSystemPrompt } from './config.js';
import { getActiveByokCount, hasByokKeyForModel, readByokState } from './byok.js';
import { dom } from './dom.js';
import { state } from './state.js';
// Single source of truth for the sidebar. Two regimes:
//  - <768px: off-canvas drawer (transform slide) + overlay + body scroll-lock.
//  - >=768px: static flex column; collapse = slide the 18rem column out via
//    negative margin (.sidebar-collapsed). The translate classes are inert on
//    desktop (md:translate-x-0 wins), which is why the hamburger "did nothing".
const isDesktopViewport = () => !!window.matchMedia && window.matchMedia('(min-width: 768px)').matches;

export const isSidebarOpen = () => isDesktopViewport()
    ? !dom.sidebar.classList.contains('sidebar-collapsed')
    : !dom.sidebar.classList.contains('-translate-x-full');

export const setSidebar = (open) => {
    if (isDesktopViewport()) {
        dom.sidebar.classList.toggle('sidebar-collapsed', !open);
        dom.sidebarOverlay.classList.add('hidden');
        document.body.style.overflow = '';
    } else {
        dom.sidebar.classList.toggle('-translate-x-full', !open);
        dom.sidebarOverlay.classList.toggle('hidden', !open);
        document.body.style.overflow = open ? 'hidden' : '';
    }
    dom.sidebarToggle?.setAttribute('aria-expanded', String(open));
};

export const toggleSidebar = () => setSidebar(!isSidebarOpen());

// Mobile-only close: chat switching / overlay taps must not collapse the
// desktop column (desktop has the hamburger for that).
export const closeSidebar = () => { if (!isDesktopViewport()) setSidebar(false); };

export const applyModelColorTheme = (model) => {
    // Provider-colored dot in the composer's model pill (buttons stay coral —
    // actions are brand, model identity lives in accents).
    const provider = getProviderColor(model);

    if (dom.modelSelectorDot) {
        dom.modelSelectorDot.className = `w-1.5 h-1.5 rounded-full ${provider.dot} transition-colors`;
    }
};

// B3/B4: keep the composer chips in sync with (a) the selected model's
// capabilities and (b) the current toggle state. Runs on model change, on
// chat switch, and after each send (chips are per-message).
export const syncComposerChips = () => {
    const model = state.chats[state.activeChatId]?.model;
    const caps = modelCapabilities(model);

    if (dom.webSearchChip) {
        const lockedOn = !!caps.alwaysWebSearch;
        const active = lockedOn || (state.webSearchEnabled && caps.webSearch);
        if (!caps.webSearch && !lockedOn) state.webSearchEnabled = false;
        dom.webSearchChip.disabled = !caps.webSearch && !lockedOn;
        dom.webSearchChip.classList.toggle('chip-active', active);
        dom.webSearchChip.classList.toggle('chip-locked', lockedOn);
        dom.webSearchChip.setAttribute('aria-pressed', String(active));
        dom.webSearchChip.setAttribute('aria-disabled', String(dom.webSearchChip.disabled || lockedOn));
        // 2.3.5: styled tooltips — the native title bubble read
        // as broken next to the app's own tooltip system.
        dom.webSearchChip.setAttribute('data-tooltip', lockedOn
            ? 'Web search is always active for this model (cannot be turned off)'
            : caps.webSearch
                ? 'Search the web for current information before answering'
                : 'Web search is not available for this provider');
    }

    if (dom.thinkingChip) {
        const lockedOn = !!caps.alwaysThinks;
        const active = lockedOn || (state.thinkingEnabled && caps.thinking);
        if (!caps.thinking && !lockedOn) state.thinkingEnabled = false;
        dom.thinkingChip.disabled = !caps.thinking && !lockedOn;
        dom.thinkingChip.classList.toggle('chip-active', active);
        dom.thinkingChip.classList.toggle('chip-locked', lockedOn);
        dom.thinkingChip.setAttribute('aria-pressed', String(active));
        dom.thinkingChip.setAttribute('aria-disabled', String(dom.thinkingChip.disabled || lockedOn));
        dom.thinkingChip.setAttribute('data-tooltip', lockedOn
            ? 'Thinking is always on for this model (cannot be turned off)'
            : caps.thinking
                ? 'Extended thinking on/off (higher quality, slower and more tokens when on)'
                : 'Select a thinking-capable model to enable');
    }
};

let promptCloseTimer = null;

export const syncPromptCharCount = () => {
    const el = document.getElementById('promptCharCount');
    if (!el || !dom.promptTextarea) return;
    const len = dom.promptTextarea.value.length;
    el.textContent = `${len} char${len === 1 ? '' : 's'}`;
};

const CUSTOM_PROMPTS_KEY = 'abot-custom-prompts-v1';

export const readCustomPrompts = () => {
    try {
        const raw = JSON.parse(localStorage.getItem(CUSTOM_PROMPTS_KEY) || '[]');
        if (!Array.isArray(raw)) return [];
        return raw
            .filter((p) => p && typeof p.id === 'string' && typeof p.title === 'string' && typeof p.prompt === 'string')
            .slice(0, 20);
    } catch {
        return [];
    }
};

export const saveCustomPromptPreset = (title, prompt) => {
    const cleanTitle = String(title || '').trim().slice(0, 32);
    const cleanPrompt = String(prompt || '').trim().slice(0, 8000);
    if (!cleanTitle || !cleanPrompt) return false;
    const list = readCustomPrompts();
    list.push({ id: `cp-${Date.now()}`, title: cleanTitle, prompt: cleanPrompt });
    try {
        localStorage.setItem(CUSTOM_PROMPTS_KEY, JSON.stringify(list.slice(-20)));
        return true;
    } catch {
        return false;
    }
};

export const deleteCustomPromptPreset = (id) => {
    const next = readCustomPrompts().filter((p) => p.id !== id);
    try {
        localStorage.setItem(CUSTOM_PROMPTS_KEY, JSON.stringify(next));
    } catch { }
};

// Function to render the preset buttons
export const renderPromptLibrary = () => {
    dom.promptLibrary.innerHTML = '';
    const currentPrompt = dom.promptTextarea.value.trim();

    const makeButton = (p, isCustom = false) => {
        const isActive = currentPrompt === p.prompt.trim();
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = p.title;
        button.setAttribute('aria-pressed', String(isActive));
        button.className = `prompt-chip px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-full border transition-[background-color,color,border-color,transform] duration-fast ease-out active:scale-[0.97] ${isActive ? 'bg-coral text-canvas border-coral shadow-sm' : 'bg-surface dark:bg-card text-body border-hairline hover:border-coral/50 hover:text-ink'}`;

        button.addEventListener('click', (e) => {
            e.preventDefault();
            dom.promptTextarea.value = p.prompt;
            renderPromptLibrary();
            syncPromptCharCount();
        });
        if (!isCustom) return button;
        const wrap = document.createElement('span');
        wrap.className = 'inline-flex items-center gap-0.5 rounded-full';
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'w-6 h-6 rounded-full text-muted hover:text-danger hover:bg-danger/10 text-xs flex items-center justify-center';
        del.setAttribute('aria-label', `Delete preset ${p.title}`);
        del.textContent = '×';
        del.addEventListener('click', (e) => {
            e.preventDefault();
            deleteCustomPromptPreset(p.id);
            renderPromptLibrary();
        });
        wrap.append(button, del);
        return wrap;
    };

    const renderGroup = (title, items, isCustom = false) => {
        if (!items.length) return;
        const group = document.createElement('div');
        group.className = 'space-y-1.5';
        const heading = document.createElement('div');
        heading.className = 'text-[11px] font-medium uppercase tracking-wider text-muted';
        heading.textContent = title;
        const pills = document.createElement('div');
        pills.className = 'flex flex-wrap gap-1.5';
        items.forEach((p) => pills.appendChild(makeButton(p, isCustom)));
        group.appendChild(heading);
        group.appendChild(pills);
        dom.promptLibrary.appendChild(group);
    };

    renderGroup('Core', SYSTEM_PROMPTS);
    renderGroup('Build & Work', WORK_PROMPTS);
    renderGroup('Creative', FUN_PROMPTS);
    renderGroup('Custom', readCustomPrompts(), true);
    syncPromptCharCount();
};

export const openPromptModal = () => {
    if (!state.activeChatId) return;
    if (promptCloseTimer) {
        clearTimeout(promptCloseTimer);
        promptCloseTimer = null;
    }
    dom.promptTextarea.value = resolveSystemPrompt(state.chats[state.activeChatId].systemPrompt);
    renderPromptLibrary();

    dom.promptModal.classList.remove('hidden');
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => dom.promptModal.classList.add('is-open'));
    } else {
        dom.promptModal.classList.add('is-open');
    }
};

export const closePromptModal = () => {
    if (promptCloseTimer) {
        clearTimeout(promptCloseTimer);
        promptCloseTimer = null;
    }
    dom.promptModal.classList.remove('is-open');
    promptCloseTimer = setTimeout(() => {
        promptCloseTimer = null;
        dom.promptModal.classList.add('hidden');
    }, 220);
};

export const saveSystemPrompt = async () => {
    const currentUser = state.auth.currentUser;
    if (!state.activeChatId || !currentUser) return;

    const newPrompt = dom.promptTextarea.value.trim() || DEFAULT_SYSTEM_PROMPT;
    state.chats[state.activeChatId].systemPrompt = newPrompt; // Update local state

    // Update Firestore
    const chatDocRef = state.db.collection('users').doc(currentUser.uid).collection('chats').doc(state.activeChatId);
    await chatDocRef.update({ systemPrompt: newPrompt }).catch(err => console.error("Failed to update prompt in DB", err));

    closePromptModal();
};

// =================================================================================
// CORE CHAT APPLICATION FUNCTIONS
// =================================================================================


const closeGuestLimitModal = () => {
    dom.guestLimitPanel.style.opacity = '0';
    dom.guestLimitPanel.style.transform = 'scale(0.95)';
    setTimeout(() => dom.guestLimitModal.classList.add('hidden'), 200);
};

const showGuestLimitModal = () => {
    dom.guestLimitModal.classList.remove('hidden');
    setTimeout(() => {
        dom.guestLimitPanel.style.opacity = '1';
        dom.guestLimitPanel.style.transform = 'scale(1)';
    }, 10);
};
export { closeGuestLimitModal, showGuestLimitModal };

export const CONTEXT_WINDOW_MESSAGES = 10;
export const COMPOSER_MAX_CHARS = 8000;

export const openModelParamsModal = () => {
    if (!dom.modelParamsModal) return;
    const chat = state.activeChatId ? state.chats[state.activeChatId] : null;
    const params = (chat && chat.params && typeof chat.params === 'object') ? chat.params : {};
    if (dom.paramTempInput) dom.paramTempInput.value = params.temperature ?? '';
    if (dom.paramTopPInput) dom.paramTopPInput.value = params.topP ?? '';
    if (dom.paramMaxTokensInput) dom.paramMaxTokensInput.value = params.maxTokens ?? '';
    if (dom.paramEffortSelect) dom.paramEffortSelect.value = params.reasoningEffort || '';
    dom.modelParamsModal.classList.remove('hidden');
    setTimeout(() => dom.modelParamsCloseBtn?.focus(), 10);
};
export const closeModelParamsModal = () => {
    dom.modelParamsModal?.classList.add('hidden');
};

const resolvePersonaLabel = (systemPrompt) => {
    const resolved = resolveSystemPrompt(systemPrompt).trim();
    if (!resolved || resolved === DEFAULT_SYSTEM_PROMPT.trim()) return '';
    const builtIn = [...SYSTEM_PROMPTS, ...WORK_PROMPTS, ...FUN_PROMPTS].find((p) => p.prompt.trim() === resolved);
    if (builtIn) return builtIn.title;
    const custom = readCustomPrompts().find((p) => p.prompt.trim() === resolved);
    return custom ? custom.title : 'Custom persona';
};

export const updateComposerMeta = () => {
    const chat = state.activeChatId ? state.chats[state.activeChatId] : null;
    const totalMsgs = (chat?.messages || []).filter((m) => m.role === 'user' || m.role === 'assistant').length;
    const len = (dom.messageInput?.value || '').length;
    const showCtx = totalMsgs > CONTEXT_WINDOW_MESSAGES;
    const showLen = len >= 1000;
    const personaLabel = chat ? resolvePersonaLabel(chat.systemPrompt) : '';
    const byokActive = !!(chat && hasByokKeyForModel(chat.model));
    const showParams = !!(chat && chat.params && Object.keys(chat.params).length);
    const showCompare = getActiveByokCount() > 0 || !!state.compareEnabled;

    if (dom.contextWindowHint) {
        dom.contextWindowHint.textContent = showCtx
            ? `Context: last ${CONTEXT_WINDOW_MESSAGES} of ${totalMsgs} messages`
            : '';
    }
    if (dom.composerPersonaGroup && dom.composerPersonaLabel) {
        if (personaLabel) {
            dom.composerPersonaLabel.textContent = personaLabel;
            dom.composerPersonaGroup.classList.remove('hidden');
        } else {
            dom.composerPersonaLabel.textContent = '';
            dom.composerPersonaGroup.classList.add('hidden');
        }
    }
    if (dom.modelParamsBtn) {
        dom.modelParamsBtn.classList.toggle('hidden', !byokActive && !showParams);
        dom.modelParamsBtn.dataset.active = showParams ? 'true' : 'false';
        dom.modelParamsBtn.setAttribute('aria-pressed', showParams ? 'true' : 'false');
    }
    if (dom.compareToggleBtn) {
        dom.compareToggleBtn.classList.toggle('hidden', !showCompare);
        dom.compareToggleBtn.setAttribute('aria-pressed', String(!!state.compareEnabled));
    }
    if (dom.composerToolbar) {
        const anyToolbar = !!personaLabel || byokActive || showParams || showCompare;
        dom.composerToolbar.classList.toggle('hidden', !anyToolbar);
    }
    if (dom.composerCharCount) {
        dom.composerCharCount.textContent = showLen
            ? `${len.toLocaleString()} / ${COMPOSER_MAX_CHARS.toLocaleString()}`
            : '';
        dom.composerCharCount.classList.toggle('composer-char-warn', len >= COMPOSER_MAX_CHARS - 400);
    }
    if (dom.composerMeta) {
        dom.composerMeta.classList.toggle('hidden', !(showCtx || showLen));
    }
};

// --- In-app encrypted Vault passphrase dialog (never plaintext window.prompt) ---
let vaultResolver = null;
let vaultMode = 'export';

const evaluatePassphraseStrength = (pw) => {
    if (!pw) return '';
    let score = 0;
    if (pw.length >= 8) score += 1;
    if (pw.length >= 12) score += 1;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
    if (/\d/.test(pw)) score += 1;
    if (/[^a-zA-Z0-9]/.test(pw)) score += 1;
    if (score <= 1) return 'Strength: weak (use 12+ characters with numbers or symbols)';
    if (score <= 3) return 'Strength: fair';
    return 'Strength: strong';
};

export const closeVaultModal = (result = null) => {
    if (!dom.vaultModal) return;
    dom.vaultModal.classList.add('hidden');
    if (dom.vaultPassphraseInput) {
        dom.vaultPassphraseInput.value = '';
        dom.vaultPassphraseInput.type = 'password';
    }
    if (dom.vaultConfirmInput) dom.vaultConfirmInput.value = '';
    if (dom.vaultErrorMsg) dom.vaultErrorMsg.textContent = '';
    if (dom.vaultStrengthHint) dom.vaultStrengthHint.textContent = '';
    if (vaultResolver) {
        const resolve = vaultResolver;
        vaultResolver = null;
        resolve(result);
    }
};

export const requestVaultPassphrase = ({
    mode = 'export',
    title = mode === 'decrypt' ? 'Decrypt Vault' : 'Encrypt Vault',
    description = mode === 'decrypt'
        ? 'Enter the passphrase used to lock this vault backup.'
        : 'Choose a passphrase to encrypt this backup. It is never sent to any server.',
    submitLabel = mode === 'decrypt' ? 'Decrypt & Import' : 'Encrypt & Download',
} = {}) => {
    if (!dom.vaultModal || !dom.vaultPassphraseInput) {
        return Promise.resolve(null);
    }
    if (vaultResolver) closeVaultModal(null);
    vaultMode = mode;
    if (dom.vaultModalTitle) dom.vaultModalTitle.textContent = title;
    if (dom.vaultModalDesc) dom.vaultModalDesc.textContent = description;
    if (dom.vaultSubmitBtn) dom.vaultSubmitBtn.textContent = submitLabel;
    if (dom.vaultConfirmWrap) dom.vaultConfirmWrap.classList.toggle('hidden', mode !== 'export');
    if (dom.vaultErrorMsg) dom.vaultErrorMsg.textContent = '';
    if (dom.vaultStrengthHint) dom.vaultStrengthHint.textContent = mode === 'export' ? 'Minimum 6 characters recommended.' : '';
    dom.vaultPassphraseInput.value = '';
    if (dom.vaultConfirmInput) dom.vaultConfirmInput.value = '';
    dom.vaultModal.classList.remove('hidden');
    setTimeout(() => dom.vaultPassphraseInput?.focus(), 10);
    return new Promise((resolve) => {
        vaultResolver = resolve;
    });
};

export const initVaultModal = () => {
    if (!dom.vaultModal || !dom.vaultForm) return;
    dom.vaultPassphraseInput?.addEventListener('input', () => {
        if (dom.vaultErrorMsg) dom.vaultErrorMsg.textContent = '';
        if (dom.vaultStrengthHint && vaultMode === 'export') {
            dom.vaultStrengthHint.textContent = evaluatePassphraseStrength(dom.vaultPassphraseInput.value);
        }
    });
    dom.vaultConfirmInput?.addEventListener('input', () => {
        if (dom.vaultErrorMsg) dom.vaultErrorMsg.textContent = '';
    });
    dom.vaultCancelBtn?.addEventListener('click', () => closeVaultModal(null));
    dom.vaultOverlay?.addEventListener('click', () => closeVaultModal(null));
    dom.vaultForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const pw = dom.vaultPassphraseInput?.value || '';
        if (!pw.trim()) {
            if (dom.vaultErrorMsg) dom.vaultErrorMsg.textContent = 'Passphrase cannot be empty.';
            dom.vaultPassphraseInput?.focus();
            return;
        }
        if (vaultMode === 'export') {
            if (pw.length < 6) {
                if (dom.vaultErrorMsg) dom.vaultErrorMsg.textContent = 'Use at least 6 characters for encryption.';
                dom.vaultPassphraseInput?.focus();
                return;
            }
            const confirmPw = dom.vaultConfirmInput?.value || '';
            if (pw !== confirmPw) {
                if (dom.vaultErrorMsg) dom.vaultErrorMsg.textContent = 'Passphrases do not match.';
                dom.vaultConfirmInput?.focus();
                return;
            }
        }
        closeVaultModal(pw);
    });
};

export const syncByokBadge = () => {
    if (!dom.byokStatusBadge) return;
    const count = getActiveByokCount();
    const { byokOnly } = readByokState();
    if (count > 0 || byokOnly) {
        dom.byokStatusBadge.textContent = byokOnly ? (count > 0 ? `${count} · Only` : 'Only') : `${count}`;
        dom.byokStatusBadge.dataset.state = byokOnly ? 'only' : 'active';
        dom.byokStatusBadge.classList.remove('hidden');
    } else {
        dom.byokStatusBadge.textContent = '';
        delete dom.byokStatusBadge.dataset.state;
        dom.byokStatusBadge.classList.add('hidden');
    }
};

export const openByokModal = () => {
    dom.byokModal?.classList.remove('hidden');
    setTimeout(() => dom.byokCloseBtn?.focus(), 10);
};
export const closeByokModal = () => {
    dom.byokModal?.classList.add('hidden');
};

export const openSettingsModal = () => {
    syncByokBadge();
    dom.settingsModal?.classList.remove('hidden');
    setTimeout(() => dom.settingsCloseBtn?.focus(), 10);
};
export const closeSettingsModal = () => {
    dom.settingsModal?.classList.add('hidden');
};

export const openShortcutsModal = () => {
    dom.shortcutsModal?.classList.remove('hidden');
    setTimeout(() => dom.shortcutsCloseBtn?.focus(), 10);
};
export const closeShortcutsModal = () => {
    dom.shortcutsModal?.classList.add('hidden');
};

export const openDiagModal = (rows = []) => {
    if (dom.diagStats) {
        dom.diagStats.innerHTML = '';
        rows.forEach(([label, value]) => {
            const row = document.createElement('div');
            row.className = 'flex items-center justify-between gap-3 py-1 border-b border-hairline/40 last:border-b-0';
            const dt = document.createElement('dt');
            dt.className = 'text-muted';
            dt.textContent = label;
            const dd = document.createElement('dd');
            dd.className = 'font-medium text-ink text-right tabular-nums truncate';
            dd.textContent = String(value);
            row.append(dt, dd);
            dom.diagStats.appendChild(row);
        });
    }
    dom.diagModal?.classList.remove('hidden');
    setTimeout(() => dom.diagDoneBtn?.focus(), 10);
};
export const closeDiagModal = () => {
    dom.diagModal?.classList.add('hidden');
};

export const openFeedbackModal = () => {
    dom.feedbackModal?.classList.remove('hidden');
    setTimeout(() => dom.feedbackInput?.focus(), 10);
};
export const closeFeedbackModal = () => {
    dom.feedbackModal?.classList.add('hidden');
};

const FOCUS_MODE_KEY = 'abot-focus-mode';
const READING_WIDTH_KEY = 'abot-reading-width';
const FONT_SIZE_KEY = 'abot-font-size';

export const readReadingPrefs = () => {
    let focus = false;
    let width = 'comfort';
    let size = 'md';
    try {
        focus = localStorage.getItem(FOCUS_MODE_KEY) === 'true';
        const w = localStorage.getItem(READING_WIDTH_KEY);
        if (w === 'wide' || w === 'comfort') width = w;
        const s = localStorage.getItem(FONT_SIZE_KEY);
        if (s === 'sm' || s === 'md' || s === 'lg') size = s;
    } catch { }
    return { focus, width, size };
};

export const applyReadingPrefs = (prefs = readReadingPrefs()) => {
    const focus = !!prefs.focus;
    const width = prefs.width === 'wide' ? 'wide' : 'comfort';
    const size = ['sm', 'md', 'lg'].includes(prefs.size) ? prefs.size : 'md';
    document.body.classList.toggle('focus-mode', focus);
    document.body.dataset.readingWidth = width;
    document.body.dataset.fontSize = size;
    if (dom.focusModeToggle) dom.focusModeToggle.checked = focus;
    dom.readingWidthGroup?.querySelectorAll('[data-reading-width]').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.getAttribute('data-reading-width') === width));
    });
    dom.fontSizeGroup?.querySelectorAll('[data-font-size]').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.getAttribute('data-font-size') === size));
    });
};

export const setFocusMode = (enabled) => {
    const next = !!enabled;
    try { localStorage.setItem(FOCUS_MODE_KEY, String(next)); } catch { }
    applyReadingPrefs({ ...readReadingPrefs(), focus: next });
    return next;
};

export const toggleFocusMode = () => setFocusMode(!document.body.classList.contains('focus-mode'));

export const setReadingWidth = (width) => {
    const next = width === 'wide' ? 'wide' : 'comfort';
    try { localStorage.setItem(READING_WIDTH_KEY, next); } catch { }
    applyReadingPrefs({ ...readReadingPrefs(), width: next });
    return next;
};

export const setFontSize = (size) => {
    const next = ['sm', 'md', 'lg'].includes(size) ? size : 'md';
    try { localStorage.setItem(FONT_SIZE_KEY, next); } catch { }
    applyReadingPrefs({ ...readReadingPrefs(), size: next });
    return next;
};

let activeFolderChatId = null;
export const openFolderModal = (chatId) => {
    if (!dom.folderModal || !dom.folderInput) return;
    activeFolderChatId = chatId;
    dom.folderInput.value = String(state.chats[chatId]?.folder || '');
    dom.folderModal.classList.remove('hidden');
    setTimeout(() => { dom.folderInput?.focus(); dom.folderInput?.select(); }, 10);
};
export const closeFolderModal = () => {
    activeFolderChatId = null;
    dom.folderModal?.classList.add('hidden');
};
export const initFolderModal = (onSave) => {
    if (!dom.folderModal || !dom.folderForm) return;
    dom.folderCancelBtn?.addEventListener('click', closeFolderModal);
    dom.folderOverlay?.addEventListener('click', closeFolderModal);
    dom.folderForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const cid = activeFolderChatId;
        const val = dom.folderInput?.value || '';
        closeFolderModal();
        if (cid && typeof onSave === 'function') onSave(cid, val);
    });
};

// --- Auth screen backdrop -----------------------------------------------
// v1.0.7: this used to lazy-load three.js + vanta.net from two CDNs and render
// a `VANTA.NET` canvas behind the sign-in card. That meant every signed-out
// visitor pulled several hundred KB of third-party JS before seeing anything,
// and it failed silently whenever a CDN was blocked. The backdrop is now pure
// CSS (see `.auth-scene` in src/input.css): no scripts, no network, no failure
// mode — and the app no longer depends on any CDN at all.
// Nothing to start or tear down, so the old startAuthVanta() export is gone.
