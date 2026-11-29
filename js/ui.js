/**
 * ABot — ui.js
 * Extracted from index.html inline module (Phase 2 de-monolithization).
 * Logic frozen; only imports/exports/state.* renames were applied.
 */

import { DEFAULT_SYSTEM_PROMPT, SYSTEM_PROMPTS, WORK_PROMPTS, FUN_PROMPTS, getProviderColor, modelCapabilities, resolveSystemPrompt } from './config.js';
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
        if (lockedOn) state.webSearchEnabled = true;
        else if (!caps.webSearch) state.webSearchEnabled = false;
        dom.webSearchChip.disabled = !caps.webSearch && !lockedOn;
        dom.webSearchChip.classList.toggle('chip-active', active);
        dom.webSearchChip.classList.toggle('chip-locked', lockedOn);
        dom.webSearchChip.setAttribute('aria-pressed', String(active));
        dom.webSearchChip.setAttribute('aria-disabled', String(dom.webSearchChip.disabled || lockedOn));
        // 2.3.5 (owner request): styled tooltips — the native title bubble read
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
        if (lockedOn) state.thinkingEnabled = true;
        else if (!caps.thinking) state.thinkingEnabled = false;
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

// Function to render the preset buttons
export const renderPromptLibrary = () => {
    dom.promptLibrary.innerHTML = '';
    const currentPrompt = dom.promptTextarea.value.trim();

    const makeButton = (p) => {
        const button = document.createElement('button');
        button.type = 'button';
        const isActive = currentPrompt === p.prompt.trim();

        button.textContent = p.title;
        button.setAttribute('aria-pressed', String(isActive));
        button.className = `prompt-chip px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-full border transition-[background-color,color,border-color,transform] duration-fast ease-out active:scale-[0.97] ${isActive ? 'bg-coral text-canvas border-coral shadow-sm' : 'bg-surface dark:bg-card text-body border-hairline hover:border-coral/50 hover:text-ink'}`;

        button.addEventListener('click', (e) => {
            e.preventDefault();
            dom.promptTextarea.value = p.prompt;
            renderPromptLibrary();
            syncPromptCharCount();
        });
        return button;
    };

    const renderGroup = (title, items) => {
        const group = document.createElement('div');
        group.className = 'space-y-1.5';
        const heading = document.createElement('div');
        heading.className = 'text-[11px] font-medium uppercase tracking-wider text-muted';
        heading.textContent = title;
        const pills = document.createElement('div');
        pills.className = 'flex flex-wrap gap-1.5';
        items.forEach((p) => pills.appendChild(makeButton(p)));
        group.appendChild(heading);
        group.appendChild(pills);
        dom.promptLibrary.appendChild(group);
    };

    renderGroup('Core', SYSTEM_PROMPTS);
    renderGroup('Build & Work', WORK_PROMPTS);
    renderGroup('Creative', FUN_PROMPTS);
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

// --- Auth screen backdrop -----------------------------------------------
// v1.0.7: this used to lazy-load three.js + vanta.net from two CDNs and render
// a `VANTA.NET` canvas behind the sign-in card. That meant every signed-out
// visitor pulled several hundred KB of third-party JS before seeing anything,
// and it failed silently whenever a CDN was blocked. The backdrop is now pure
// CSS (see `.auth-scene` in src/input.css): no scripts, no network, no failure
// mode — and the app no longer depends on any CDN at all.
// Nothing to start or tear down, so the old startAuthVanta() export is gone.
