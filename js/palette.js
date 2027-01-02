/**
 * ABot — palette.js
 * Ctrl+K command palette (UI roadmap #8). Keyboard-first: no open
 * animation (per animate skill), quick fade-out only. Actions reuse
 * existing exported behaviors — zero new AI API calls.
 */

import { dom } from './dom.js';
import { state } from './state.js';
import { copyLastAssistantReply, createNewChat, exportAllChatsVault, exportChat, exportChatVault, switchChat, toggleArtifactDrawer } from './chat.js';
import { openPromptModal, openShortcutsModal, toggleFocusMode, setReadingWidth, readReadingPrefs } from './ui.js';
import { showToast } from './utils.js';

let isOpen = false;
let commands = [];
let filtered = [];
let activeIndex = 0;

const buildCommands = () => {
    const chatCommands = Object.values(state.chats)
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (Number(b.id) - Number(a.id)) || String(b.id).localeCompare(String(a.id)))
        .map((chat) => ({
            label: chat.name || 'Untitled chat',
            hint: chat.pinned ? 'Pinned' : 'Chat',
            keywords: `chat open go ${chat.pinned ? 'pinned' : ''}`,
            run: () => switchChat(chat.id),
        }));

    const exportActive = state.activeChatId
        ? [
            { label: 'Set chat folder', hint: 'Organize', keywords: 'folder tag group organize move', run: () => window.__abotOpenFolderModal?.(state.activeChatId) },
            { label: 'Export current chat', hint: 'Export', keywords: 'export download json chat backup', run: () => exportChat(state.activeChatId) },
            { label: 'Export current chat as Encrypted Vault', hint: 'Export', keywords: 'export download vault encrypt chacha', run: () => exportChatVault(state.activeChatId) },
        ]
        : [];

    return [
        { label: 'New chat', hint: 'Action', keywords: 'new chat create', run: () => createNewChat() },
        ...chatCommands,
        { label: 'Open prompt library', hint: 'Action', keywords: 'prompt library system instructions preset', run: () => openPromptModal() },
        // 2.4.6 (fix): same gate as openSearch() in app.js — the palette used
        // to bypass the empty-chat check and the tap-outside backdrop.
        { label: 'Search messages', hint: 'Action', keywords: 'search find messages', run: () => {
            const chat = state.activeChatId ? state.chats[state.activeChatId] : null;
            if (!chat || !chat.messages || chat.messages.length === 0) {
                showToast('This chat has no messages to search yet.', 'info');
                return;
            }
            dom.searchPanel.classList.remove('hidden');
            document.getElementById('searchBackdrop')?.classList.remove('hidden');
            dom.messageSearchInput?.focus();
        } },
        // 2.2.8: the header theme button was removed with the overflow menu —
        // flip the account-menu switch (the one remaining theme control).
        { label: 'Toggle theme', hint: 'Action', keywords: 'theme dark light mode toggle', run: () => { const sw = dom.sidebarThemeSwitch; if (!sw) return; sw.checked = !document.documentElement.classList.contains('dark'); sw.dispatchEvent(new Event('change', { bubbles: true })); } },
        { label: 'Toggle sidebar', hint: 'Action', keywords: 'sidebar toggle history', run: () => dom.sidebarToggle.click() },
        { label: 'Toggle timestamps', hint: 'Action', keywords: 'timestamps time show hide', run: () => { dom.timestampsToggle.checked = !dom.timestampsToggle.checked; dom.timestampsToggle.dispatchEvent(new Event('change', { bubbles: true })); } },
        // E3: keyboard parity with the composer chips (B3/B4) + jump pill (E1).
        { label: 'Toggle web search', hint: 'Action', keywords: 'web search internet online chip', run: () => dom.webSearchChip?.click() },
        { label: 'Toggle thinking', hint: 'Action', keywords: 'think reasoning extended thinking chip', run: () => dom.thinkingChip?.click() },
        { label: 'Toggle focus reading mode', hint: 'View', keywords: 'focus reading zen distraction free sidebar alt f', run: () => toggleFocusMode() },
        { label: 'Toggle wide reading width', hint: 'View', keywords: 'wide comfort width reading layout prose', run: () => setReadingWidth(readReadingPrefs().width === 'wide' ? 'comfort' : 'wide') },
        { label: 'Toggle artifact workspace', hint: 'View', keywords: 'artifact canvas drawer preview code panel', run: () => toggleArtifactDrawer() },
        { label: 'Copy last reply', hint: 'Action', keywords: 'copy last assistant reply clipboard', run: () => copyLastAssistantReply() },
        { label: 'Jump to latest message', hint: 'Action', keywords: 'jump latest bottom scroll down', run: () => { if (dom.jumpToLatest && !dom.jumpToLatest.classList.contains('hidden')) dom.jumpToLatest.click(); } },
        { label: 'Backup all chats (Encrypted Vault)', hint: 'Export', keywords: 'backup all vault encrypt chacha export', run: () => exportAllChatsVault() },
        { label: 'Keyboard shortcuts', hint: 'Help', keywords: 'shortcuts keys help hotkeys', run: () => openShortcutsModal() },
        { label: 'Diagnostics & about', hint: 'Help', keywords: 'diagnostics wasm cache version about reset', run: () => dom.diagnosticsBtn?.click() },
        { label: 'Report error or suggestion', hint: 'Help', keywords: 'report bug error log feedback suggestion', run: () => dom.feedbackBtn?.click() },
        ...exportActive,
    ];
};

const renderList = () => {
    dom.commandPaletteList.innerHTML = '';
    if (!filtered.length) {
        dom.commandPaletteList.innerHTML = '<div class="px-3 py-6 text-sm text-muted text-center">No matching commands.</div>';
        return;
    }
    filtered.forEach((cmd, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'palette-item';
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(i === activeIndex));
        // 2.4.6 (security): chat titles are user/import/AI-influenced — the
        // label goes in as TEXT, never as innerHTML (stored-XSS vector).
        const label = document.createElement('span');
        label.className = 'truncate';
        label.textContent = cmd.label;
        const hint = document.createElement('span');
        hint.className = 'palette-hint';
        hint.textContent = cmd.hint;
        btn.append(label, hint);
        btn.addEventListener('click', () => runCommand(cmd));
        btn.addEventListener('mousemove', () => setActive(i));
        dom.commandPaletteList.appendChild(btn);
    });
    const active = dom.commandPaletteList.querySelector('[aria-selected="true"]');
    if (active && typeof active.scrollIntoView === 'function') {
        try { active.scrollIntoView({ block: 'nearest' }); } catch { /* jsdom/old engines */ }
    }
};

const setActive = (i) => {
    if (i < 0 || i >= filtered.length) return;
    activeIndex = i;
    dom.commandPaletteList.querySelectorAll('.palette-item').forEach((el, idx) => {
        el.setAttribute('aria-selected', String(idx === activeIndex));
    });
    const active = dom.commandPaletteList.querySelector('[aria-selected="true"]');
    if (active && typeof active.scrollIntoView === 'function') {
        try { active.scrollIntoView({ block: 'nearest' }); } catch { /* jsdom/old engines */ }
    }
};

const runCommand = (cmd) => {
    closePalette();
    // Defer so the palette is fully closed before the action re-renders UI
    setTimeout(() => { try { cmd.run(); } catch (e) { console.error('[palette] command failed:', e); } }, 0);
};

const applyFilter = () => {
    const q = dom.commandPaletteInput.value.trim().toLowerCase();
    filtered = !q
        ? commands
        : commands.filter((c) => (c.label + ' ' + c.keywords).toLowerCase().includes(q));
    activeIndex = 0;
    renderList();
};

export const openPalette = () => {
    if (isOpen || !state.isAppInitialized) return;
    commands = buildCommands();
    filtered = commands;
    activeIndex = 0;
    dom.commandPalette.classList.remove('hidden');
    dom.commandPaletteInput.value = '';
    renderList();
    dom.commandPaletteInput.focus();
    isOpen = true;
};

export const closePalette = () => {
    if (!isOpen) return;
    isOpen = false;
    dom.commandPalette.classList.add('hidden');
    dom.commandPaletteInput.blur();
};

export const togglePalette = () => (isOpen ? closePalette() : openPalette());

export const initPalette = () => {
    if (!dom.commandPalette) return;

    window.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            togglePalette();
            return;
        }
        if (!isOpen) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(activeIndex + 1, filtered.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(activeIndex - 1, 0)); }
        else if (e.key === 'Enter') { e.preventDefault(); if (filtered[activeIndex]) runCommand(filtered[activeIndex]); }
        else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
    }, true);

    dom.commandPaletteInput.addEventListener('input', applyFilter);
    dom.commandPaletteOverlay.addEventListener('click', closePalette);
};
