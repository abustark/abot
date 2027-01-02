'use strict';
/** Clicks every shell control in jsdom and asserts the visible effect. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');

function stubChain(label) {
    return new Proxy(function () {}, {
        get(t, prop) {
            if (prop === 'then') return undefined;
            return stubChain(label + '.' + String(prop));
        },
        apply() { return stubChain(label + '()'); },
        construct() { return stubChain('new ' + label); },
    });
}

(async () => {
    const dom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
        runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost:3000/',
    });
    const { window } = dom;
    window.fetch = () => { throw new Error('no fetch in test'); };
    const authCallbacks = [];
    const authObj = new Proxy({}, {
        get(t, prop) {
            if (prop in t) return t[prop];
            if (prop === 'onAuthStateChanged') return (cb) => { authCallbacks.push(cb); return () => {}; };
            if (prop === 'then') return undefined;
            return stubChain('auth.' + String(prop));
        },
        // allows tests to override specific props (e.g. currentUser) while
        // every other property keeps returning the generic stub.
        set(t, prop, val) { t[prop] = val; return true; },
    });
    window.firebase = { initializeApp: () => ({}), auth: () => authObj, firestore: () => stubChain('fs') };
    window.marked = { parse: (s) => String(s) };
    window.hljs = { highlightElement: () => {} };
    global.document = window.document;
    global.window = window;
    try { Object.defineProperty(global, 'navigator', { value: window.navigator, configurable: true }); } catch {}
    global.localStorage = window.localStorage;
    global.location = window.location;
    global.Event = window.Event;
    global.CustomEvent = window.CustomEvent;
    global.getComputedStyle = window.getComputedStyle;
    global.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
    window.requestAnimationFrame = global.requestAnimationFrame;
    // app.js initApp() uses MutationObserver (modal scroll-lock/focus-restore).
    // Without this global the import-time init crashes before any listener attaches.
    global.MutationObserver = window.MutationObserver;
    global.KeyboardEvent = window.KeyboardEvent;
    global.firebase = window.firebase;
    global.marked = window.marked;
    global.hljs = window.hljs;

    const esmDir = path.join(ROOT, 'tmp', 'smoke-esm');
    fs.rmSync(esmDir, { recursive: true, force: true });
    fs.mkdirSync(esmDir, { recursive: true });
    fs.writeFileSync(path.join(esmDir, 'package.json'), JSON.stringify({ type: 'module' }));
    for (const f of fs.readdirSync(path.join(ROOT, 'js'))) if (f.endsWith('.js')) fs.copyFileSync(path.join(ROOT, 'js', f), path.join(esmDir, f));

    await import('file://' + path.join(esmDir, 'app.js'));
    window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
    await new Promise((r) => setTimeout(r, 300));

    const fakeUser = { uid: 'u1', displayName: 'T', isAnonymous: false, emailVerified: true, photoURL: null };
    for (const cb of authCallbacks) await cb(fakeUser);
    await new Promise((r) => setTimeout(r, 500));

    const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const $ = (id) => window.document.getElementById(id);
    let fails = 0;
    const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); if (!ok) fails++; };

    // A reply comfortably above END_ACTIONS_MIN_CHARS (240) in js/chat.js, so
    // the static end-of-reply action row is expected. Kept as a real sentence
    // rather than 'x'.repeat() so the length is obvious if the threshold moves.
    const LONG_REPLY = 'Here is a longer answer so the reply is tall enough that '
        + 'its model header line scrolls out of the way. The static end row of '
        + 'copy and read-aloud buttons only appears for replies like this one, '
        + 'which exceed the threshold the app sets for that behaviour. Short '
        + 'replies keep those two controls on the header row alone, because '
        + 'showing both at once put two identical rows on screen.';

    // GATE: no duplicate element ids (regression guard — sidebarToggle,
    // modelSelectorPanel and modal-title were all shipped duplicated before).
    {
        const seen = new Set(); const dupes = new Set();
        window.document.querySelectorAll('[id]').forEach((el) => {
            if (seen.has(el.id)) dupes.add(el.id); else seen.add(el.id);
        });
        check('no duplicate element ids', dupes.size === 0, [...dupes].join(', '));
    }

    // model selector FIRST (clean state; the panel auto-closer reacts to any prior click)
    {
        click($('modelSelectorBtn'));
        await sleep(300);
        const panel = $('modelSelectorPanel');
        const open = panel && !panel.classList.contains('hidden');
        const options = panel ? panel.querySelectorAll('button[data-model-key]').length : 0;
        check('model selector opens', !!open, options + ' options');
        if (open) click($('modelSelectorBtn')); // toggle closed via the button itself
        await sleep(300);
    }
    // theme (2.2.8: the header toggle was removed with the overflow menu — the
    // account-menu switch is now the only theme control; flip it directly)
    {
        const before = window.document.documentElement.classList.contains('dark');
        const sw = $('sidebarThemeSwitch');
        sw.checked = !before;
        sw.dispatchEvent(new window.Event('change', { bubbles: true }));
        await sleep(50);
        const after = window.document.documentElement.classList.contains('dark');
        check('theme toggle', before !== after, `${before}->${after}`);
        await sleep(250); // let any panel-close timers flush
    }
    // sidebar
    {
        const sb = $('sidebar');
        const before = sb.className;
        click($('sidebarToggle'));
        await sleep(100);
        check('sidebar toggle (header hamburger)', sb.className !== before);
        const opened = sb.className;
        click($('sidebarCloseBtn'));
        await sleep(100);
        check('sidebar close button (in-drawer ×)', sb.className !== opened);
        click($('sidebarToggle'));
        await sleep(100);
    }
    // desktop collapse: >=768px regime uses .sidebar-collapsed (margin slide),
    // not the transform — stub matchMedia to pretend a desktop viewport.
    {
        const realMatchMedia = window.matchMedia;
        window.matchMedia = (q) => ({ matches: String(q).includes('768'), media: String(q), addEventListener() {}, addListener() {}, removeEventListener() {}, removeListener() {} });
        const sb = $('sidebar');
        sb.classList.remove('-translate-x-full');
        click($('sidebarToggle'));
        await sleep(100);
        check('sidebar collapses on desktop', sb.classList.contains('sidebar-collapsed'));
        click($('sidebarToggle'));
        await sleep(100);
        check('sidebar re-expands on desktop', !sb.classList.contains('sidebar-collapsed'));
        window.matchMedia = realMatchMedia || ((q) => ({ matches: false, media: String(q), addEventListener() {}, addListener() {}, removeEventListener() {}, removeListener() {} }));
        sb.classList.add('-translate-x-full');
    }
    // account menu (v1.0.7): the profile row owns import / theme / TTS / timestamps
    {
        const menu = $('profileMenu');
        const trigger = $('profileMenuBtn');
        check('menu closed at rest', menu.classList.contains('hidden'));
        click(trigger);
        await sleep(50);
        check('account menu opens from the profile row', !menu.classList.contains('hidden'));
        check('trigger reports expanded state', trigger.getAttribute('aria-expanded') === 'true');
        check('menu carries menu semantics', menu.getAttribute('role') === 'menu');
        check('settings entry lives in the account menu', menu.contains($('settingsBtn')));
        check('BYOK entry lives in the account menu', menu.contains($('byokBtn')) && !$('settingsModal').contains($('byokBtn')));
        check('read-aloud switch lives in the menu', menu.contains($('ttsToggle')));
        check('timestamps switch lives in the menu', menu.contains($('timestampsToggle')));
        const settingsModal = $('settingsModal');
        check('extra tools live in the floating settings card',
            !!settingsModal && settingsModal.contains($('importChatBtn'))
            && settingsModal.contains($('exportAllVaultBtn'))
            && settingsModal.contains($('hapticsToggle'))
            && settingsModal.contains($('diagnosticsBtn'))
            && settingsModal.contains($('shortcutsBtn')));
        check('keyboard shortcuts hidden on mobile in settings card',
            $('shortcutsBtn').classList.contains('hidden') && $('shortcutsBtn').classList.contains('md:flex'));
        const ht = $('hapticsToggle');
        check('haptics switch defaults on', !!ht && ht.checked === true);
        ht.checked = false;
        ht.dispatchEvent(new window.Event('change', { bubbles: true }));
        await sleep(30);
        check('haptics preference persists off', window.localStorage.getItem('abot-haptics') === 'false');
        ht.checked = true;
        ht.dispatchEvent(new window.Event('change', { bubbles: true }));
        await sleep(30);
        check('haptics preference persists on', window.localStorage.getItem('abot-haptics') === 'true');
        // 2.8.0: the switch is meaningless without a coarse pointer, so it is hidden there.
        check('haptics row hidden on fine pointers', ht.closest('.menu-row').classList.contains('hidden'));
        // 2.9.10: haptics fire on INTERACTIVE controls only.
        // 2.8.0 fired on every tap anywhere, which made the phone buzz on plain
        // text and empty space. Stub a coarse pointer + the Vibration API, then
        // assert BOTH halves: a real button ticks, a plain div does not.
        {
            const realMM = window.matchMedia;
            const realVibrate = window.navigator.vibrate;
            const buzzes = [];
            window.navigator.vibrate = (ms) => { buzzes.push(ms); return true; };
            window.matchMedia = (q) => ({ matches: String(q).includes('pointer: coarse'), media: String(q), addEventListener() {}, addListener() {}, removeEventListener() {}, removeListener() {} });

            // (a) a plain non-interactive element must stay silent
            menu.click();
            await sleep(120);
            check('a plain div tap does NOT vibrate', buzzes.length === 0, buzzes.length + ' ticks');

            // (b) a real button must tick exactly once. Use a throwaway button —
            // clicking a real menu control here (signoutBtn) would sign the user
            // out, and appending it to <body> would count as an outside click and
            // close the account menu. Append it inside the menu instead.
            {
                const probeBtn = window.document.createElement('button');
                probeBtn.type = 'button';
                probeBtn.textContent = 'haptic probe';
                menu.appendChild(probeBtn);
                probeBtn.click();
                await sleep(120);
                check('a button tap vibrates once', buzzes.length === 1, buzzes.length + ' ticks');

                // (c) an aria-disabled control must stay silent
                const before = buzzes.length;
                probeBtn.setAttribute('aria-disabled', 'true');
                probeBtn.click();
                await sleep(120);
                check('aria-disabled control does NOT vibrate', buzzes.length === before, (buzzes.length - before) + ' ticks');

                probeBtn.remove();
            }

            window.matchMedia = realMM || ((q) => ({ matches: false, media: String(q), addEventListener() {}, addListener() {}, removeEventListener() {}, removeListener() {} }));
            if (realVibrate) window.navigator.vibrate = realVibrate;
            else delete window.navigator.vibrate;
        }
        const rows = [...menu.querySelectorAll('.menu-row')];
        check('sign out is the last row', rows.length > 0 && rows[rows.length - 1].id === 'signoutBtn');
        check('sign out is the red row',
            rows.length > 0 && rows[rows.length - 1].classList.contains('menu-row-danger'));
        // Dark mode is a real checkbox now, so the knob slides via :checked in CSS.
        const sw = $('sidebarThemeSwitch');
        check('theme switch is a checkbox in the menu',
            !!sw && sw.type === 'checkbox' && sw.getAttribute('role') === 'switch' && menu.contains(sw));
        const darkBefore = window.document.documentElement.classList.contains('dark');
        sw.checked = !sw.checked;
        sw.dispatchEvent(new window.Event('change', { bubbles: true }));
        await sleep(50);
        const darkAfter = window.document.documentElement.classList.contains('dark');
        check('theme switch toggles dark mode', darkBefore !== darkAfter, `${darkBefore}->${darkAfter}`);
        check('theme switch checked state tracks the theme', sw.checked === darkAfter);
        // Flip it back through the switch itself.
        sw.checked = !sw.checked;
        sw.dispatchEvent(new window.Event('change', { bubbles: true }));
        await sleep(50);
        check('theme restored', window.document.documentElement.classList.contains('dark') === darkBefore);
        // Switch rows keep the menu open; Escape closes it and restores focus.
        sw.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        await sleep(30);
        check('switch rows keep the menu open', !menu.classList.contains('hidden'));
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await sleep(30);
        check('Escape closes the account menu', menu.classList.contains('hidden'));
        check('focus returns to the profile row', window.document.activeElement === trigger);
        if (sw.checked !== darkBefore) { sw.checked = darkBefore; sw.dispatchEvent(new window.Event('change', { bubbles: true })); }
    }
    // composer layout + morph state (v1.0.4): chips inside the box, stop hidden at rest
    {
        const box = $('messageInput') && $('messageInput').parentElement;
        check('chips sit inside the composer box', !!box && box.contains($('webSearchChip')) && box.contains($('sendBtn')));
        check('stop control hidden at rest', $('stopBtn').classList.contains('stop-hidden'));
        // 2.2.8: the sidebar's duplicate current-chat block was removed — the
        // header title is the single display, rename lives in each row menu.
        check('sidebar no longer duplicates the current chat',
            !$('sidebarCurrentChat') && !$('chatTitle') && !$('chatTitleInput') && !$('renameChatBtn'));
    }
    // search (2.3.5: the header toggle opens it, and an EMPTY chat now gets an
    // info toast instead of a dead sheet — seed a chat with messages first)
    {
        const { state } = await import('file://' + path.join(esmDir, 'state.js'));
        const priorChats = state.chats;
        const priorActive = state.activeChatId;
        const srchChat = (messages) => ({ id: 'srch1', name: 'Search test', model: 'gemini-2.5-flash', messages });

        // guard: nothing to search in an empty chat — info toast, panel stays shut
        state.chats = { srch1: srchChat([]) };
        state.activeChatId = 'srch1';
        click($('headerSearchBtn'));
        await sleep(60);
        check('search stays closed on an empty chat', $('searchPanel').classList.contains('hidden'));
        const guardToast = [...window.document.querySelectorAll('.abot-toast .toast-msg')].find((n) => n.textContent.includes('no messages'));
        check('empty-chat search shows an info toast', !!guardToast, guardToast ? guardToast.textContent : 'no toast found');
        if (guardToast) guardToast.closest('.abot-toast').remove();

        // happy path: a chat with messages opens the sheet + backdrop
        state.chats = { srch1: srchChat([{ role: 'user', content: 'hello world' }, { role: 'assistant', content: 'hi there' }]) };
        click($('headerSearchBtn'));
        await sleep(50);
        check('header search button opens search panel', $('searchPanel') && !$('searchPanel').classList.contains('hidden'));
        // v1.0.4: explicit dismiss — the panel had no way out once opened.
        click($('searchCloseBtn'));
        await sleep(50);
        check('search close button dismisses the panel', $('searchPanel').classList.contains('hidden'));
        // v2.0.7: backdrop is part of the sheet — opens with it, dismisses on tap.
        check('search backdrop hidden after close', $('searchBackdrop').classList.contains('hidden'));
        click($('headerSearchBtn'));
        await sleep(50);
        check('search reopen shows backdrop', !$('searchBackdrop').classList.contains('hidden'));
        click($('searchBackdrop'));
        await sleep(50);
        check('backdrop tap closes search', $('searchPanel').classList.contains('hidden') && $('searchBackdrop').classList.contains('hidden'));

        state.chats = priorChats;
        state.activeChatId = priorActive;
    }
    // header (2.2.8): the "⋯" overflow menu was removed — the
    // header carries the sidebar toggle + new chat only; theme/search/prompts
    // are reached from the account menu, sidebar quick actions and palette.
    {
        check('header overflow menu removed', !$('headerOverflowBtn') && !$('headerOverflowMenu'));
        check('removed header controls are gone',
            !$('themeToggle') && !$('searchToggleBtn') && !$('promptBtn') && !$('sunIcon') && !$('moonIcon'));
        check('header carries history, search and new-chat controls',
            !!$('headerNewChatBtn') && $('appHeader').contains($('headerNewChatBtn'))
            && $('appHeader').querySelectorAll('button').length === 3);
        check('sidebar quick actions visible on desktop too',
            !!$('sidebarQuickActions') && !$('sidebarQuickActions').classList.contains('md:hidden'));
        check('composer chips carry aria-labels',
            $('webSearchChip') && $('webSearchChip').getAttribute('aria-label') === 'Web search'
            && $('thinkingChip') && $('thinkingChip').getAttribute('aria-label') === 'Think');
    }
    // composer chips (v1.0.3 B3/B4 → 3.0.1): gated by model capability, toggle on/off.
    {
        const ws = $('webSearchChip');
        const th = $('thinkingChip');
        check('web-search chip unlocks for groq default', ws && !ws.disabled);
        check('thinking chip unlocks for groq default', th && !th.disabled);
        // Switch the active chat to a non-thinking model to verify thinking chip gating.
        const { state } = await import('file://' + path.join(esmDir, 'state.js'));
        const { renderActiveChat } = await import('file://' + path.join(esmDir, 'chat.js'));
        const chat = state.chats[state.activeChatId];
        const prevModel = chat ? chat.model : null;
        if (chat) { chat.model = 'google/gemini-3.5-flash-lite'; renderActiveChat(); }
        check('thinking chip gated for flash-lite', th && th.disabled);
        if (chat) { chat.model = 'google/gemini-3.8-flash'; renderActiveChat(); } // same path the model picker uses
        click(ws);
        await sleep(50);
        check('web-search chip activates for capable model', ws.getAttribute('aria-pressed') === 'true' && ws.classList.contains('chip-active'));
        click(ws);
        await sleep(50);
        check('web-search chip deactivates', ws.getAttribute('aria-pressed') === 'false' && !ws.classList.contains('chip-active'));
        check('thinking chip unlocks for gemini-3.8-flash', th && !th.disabled);
        click(th);
        await sleep(50);
        check('thinking chip activates', th.getAttribute('aria-pressed') === 'true' && th.classList.contains('chip-active'));
        click(th);
        await sleep(50);
        check('thinking chip deactivates', th.getAttribute('aria-pressed') === 'false');
        if (chat) { chat.model = 'nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning'; renderActiveChat(); }
        check('always-thinking model locks thinking chip ON',
            th.classList.contains('chip-active') && th.classList.contains('chip-locked') && th.getAttribute('aria-pressed') === 'true');
        click(th);
        await sleep(50);
        check('locked thinking chip cannot be deselected',
            th.classList.contains('chip-active') && th.getAttribute('aria-pressed') === 'true');
        check('tapping locked thinking chip shows info toast for touch users',
            Array.from(window.document.querySelectorAll('#toast-stack .toast-msg')).some((el) => el.textContent.includes('Thinking is always on')));
        if (chat) { chat.model = prevModel; renderActiveChat(); } // restore default
        check('returning to flexible model defaults thinking OFF',
            th.getAttribute('aria-pressed') === 'false' && !th.classList.contains('chip-locked'));
    }
    // jump-to-latest pill (v1.0.3 E1): hidden at rest (no stream, no scroll-away).
    {
        const pill = $('jumpToLatest');
        check('jump pill hidden at rest', pill && pill.classList.contains('hidden') && !pill.classList.contains('flex'));
    }
    // prompt library (v1.0.3 C1 → 3.0.3): drawer button opens the modal with
    // categorized presets, natural ABot default (no instruction leakage), and reset.
    {
        const { DEFAULT_SYSTEM_PROMPT, resolveSystemPrompt } = await import('file://' + path.join(esmDir, 'config.js'));
        check('default system prompt has no instruction meta-leakage',
            !DEFAULT_SYSTEM_PROMPT.includes('When asked about yourself') && DEFAULT_SYSTEM_PROMPT.includes('ABot'));
        check('legacy system prompt resolves to clean ABot default',
            resolveSystemPrompt('You are an AI assistant powered by ABot, a multi-model chat platform. Your goal is to be helpful, accurate, and concise. When asked about yourself, you can mention you are running on the ABot application.') === DEFAULT_SYSTEM_PROMPT);
        click($('sidebarPromptBtn'));
        await sleep(50);
        check('sidebar prompts button opens prompt modal', $('promptModal') && !$('promptModal').classList.contains('hidden'));
        const chips = $('promptLibrary') ? [...$('promptLibrary').querySelectorAll('.prompt-chip')] : [];
        check('prompt library renders categorized preset pills', chips.length >= 12, chips.length + ' presets');
        if ($('promptTextarea') && $('promptResetBtn')) {
            $('promptTextarea').value = 'Custom temporary instructions';
            click($('promptResetBtn'));
            await sleep(20);
            check('prompt reset button restores clean ABot default', $('promptTextarea').value === DEFAULT_SYSTEM_PROMPT);
        }
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await sleep(300);
        check('prompt modal Escape-closes', $('promptModal').classList.contains('hidden'));
    }
    // command palette (Ctrl+K): open, type, keyboard-run an action
    {
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', {
            key: 'k', ctrlKey: true, bubbles: true, cancelable: true,
        }));
        await sleep(50);
        const palette = $('commandPalette');
        check('palette opens with Ctrl+K', palette && !palette.classList.contains('hidden'));
        const items = palette ? palette.querySelectorAll('.palette-item') : [];
        check('palette lists commands', items.length >= 5, items.length + ' commands');
        window.document.getElementById('commandPaletteInput').value = 'timestamps';
        window.document.getElementById('commandPaletteInput').dispatchEvent(new window.Event('input', { bubbles: true }));
        await sleep(50);
        const filteredItems = palette.querySelectorAll('.palette-item');
        check('palette filters', filteredItems.length === 1, filteredItems.length + ' match');
        const input = window.document.getElementById('commandPaletteInput');
        input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await sleep(50);
        check('palette Enter closes and runs', palette.classList.contains('hidden'));
        check('palette action toggled timestamps', $('timestampsToggle').checked === false);
        // reset timestamps to true for determinism
        $('timestampsToggle').checked = true;
        $('timestampsToggle').dispatchEvent(new window.Event('change', { bubbles: true }));
        await sleep(50);
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
        await sleep(50);
        check('palette re-opens (toggle)', palette && !palette.classList.contains('hidden'));
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await sleep(50);
        check('palette Escape closes', palette.classList.contains('hidden'));
    }
    // timestamps switch affects re-render without throwing
    {
        const tt = $('timestampsToggle');
        tt.checked = false;
        tt.dispatchEvent(new window.Event('change', { bubbles: true }));
        await sleep(50);
        check('timestamps toggle change handled', true);
    }
    // --- v1.0.6: new-chat landing (centred composer + suggestions) -------------
    {
        // Drive the real render path: an active chat with zero messages.
        const chatMod = await import('file://' + path.join(esmDir, 'chat.js'));
        const { state } = await import('file://' + path.join(esmDir, 'state.js'));
        const activeChat = state.activeChatId ? state.chats[state.activeChatId] : null;
        const savedMessages = activeChat ? activeChat.messages : null;
        if (activeChat) activeChat.messages = [];
        chatMod.renderActiveChat();
        await sleep(30);

        check('new chat puts body in empty-chat mode', window.document.body.classList.contains('chat-empty'));
        const welcome = $('emptyWelcome');
        check('greeting renders above the composer', welcome && !welcome.classList.contains('hidden')
            && welcome.textContent.includes('How can I help today?'));
        const suggestions = $('emptySuggestions');
        check('suggestions render under the composer', suggestions && !suggestions.classList.contains('hidden'));
        const cards = suggestions ? suggestions.querySelectorAll('.suggestion-pill') : [];
        check('suggestion pills available', cards.length === 8, cards.length + ' pills');
        if (cards.length) {
            click(cards[0]);
            check('suggestion click fills the composer', $('messageInput').value.length > 0);
        }
        const dock = $('composerDock');
        check('composer dock is no longer bottom-anchored in empty mode',
            !dock.getAttribute('style') || !dock.getAttribute('style').includes('bottom'));

        // ...and the normal layout returns as soon as the chat has messages.
        // Probe with a guaranteed non-empty thread (the active chat is an
        // untouched "New Chat" in this environment, so restoring savedMessages
        // can legitimately restore an empty array and keep chat-empty on),
        // then restore whatever the suite had.
        if (activeChat) {
            activeChat.messages = [
                { role: 'user', content: 'layout probe', ts: Date.now() },
                { role: 'assistant', content: 'ack', ts: Date.now() }
            ];
        }
        chatMod.renderActiveChat();
        await sleep(30);
        check('normal layout returns once messages exist', !window.document.body.classList.contains('chat-empty'));
        if (activeChat) activeChat.messages = savedMessages || [];
        chatMod.renderActiveChat();
        await sleep(30);
    }
    // --- 2.3.7: New Chat never piles up empty chats -----------------------------
    {
        const chatMod = await import('file://' + path.join(esmDir, 'chat.js'));
        const { state } = await import('file://' + path.join(esmDir, 'state.js'));
        const priorChats = state.chats;
        const priorActive = state.activeChatId;
        const mkChat = (id, messages) => ({ id, name: 'New Chat', model: 'gemini-2.5-flash', messages });

        // On an untouched chat: the click must not add a row, and stays here.
        state.chats = { '1001': mkChat('1001', []) };
        state.activeChatId = '1001';
        await chatMod.createNewChat();
        await sleep(30);
        check('New Chat on an untouched chat adds no new row',
            Object.keys(state.chats).length === 1 && state.activeChatId === '1001');
        check('repeat New Chat notifies via info toast',
            [...window.document.querySelectorAll('.abot-toast .toast-msg')].some(n => n.textContent.includes('already have a new chat')));

        // With another untouched chat around: the newest one is reused, not recreated.
        state.chats = {
            '1001': mkChat('1001', []),
            '1002': mkChat('1002', [{ role: 'user', content: 'hi', ts: Date.now() }]),
            '1003': mkChat('1003', []),
        };
        state.activeChatId = '1002';
        await chatMod.createNewChat();
        await sleep(30);
        check('New Chat reuses the newest untouched chat',
            Object.keys(state.chats).length === 3 && state.activeChatId === '1003');
        check('reuse path notifies via info toast',
            [...window.document.querySelectorAll('.abot-toast .toast-msg')].some(n => n.textContent.includes('Switched to your existing new chat')));

        state.chats = priorChats;
        state.activeChatId = priorActive;
        chatMod.renderActiveChat();
        await sleep(20);
    }
    // --- v1.0.6: model panel opens/closes with no timer race -------------------
    {
        click($('modelSelectorBtn'));
        check('model panel opens synchronously (no setTimeout)', !$('modelSelectorPanel').classList.contains('hidden'));
        click($('modelSelectorBtn'));
        check('model panel re-toggle closes synchronously', $('modelSelectorPanel').classList.contains('hidden'));
    }
    // --- 2.4.4: outside pointerdown closes the model panel (capture phase) -----
    {
        click($('modelSelectorBtn'));
        check('panel open before pointerdown test', !$('modelSelectorPanel').classList.contains('hidden'));
        window.document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
        check('outside pointerdown closes the model panel', $('modelSelectorPanel').classList.contains('hidden'));
    }
    // --- 2.2.6 revamp: header + composer layout --------------------------------
    {
        const dock = $('composerDock');
        const selectorBtn = $('modelSelectorBtn');
        const selectorPanel = $('modelSelectorPanel');
        const header = $('appHeader');
        // 2.4.4: the PILL stays composer-hosted, but the panel now lives on
        // <body> (fixed-positioned against the pill by app.js) so the landing
        // dock's scroll container can never clip it or grow a phantom
        // scrollbar; the old contract asserted dock.contains(panel).
        check('model selector pill is composer-hosted, panel is body-level',
            dock.contains(selectorBtn) && !header.contains(selectorBtn)
            && window.document.body.contains(selectorPanel),
            'composer pill + body-anchored panel');
        const headerTitle = $('headerChatTitle');
        // 2.2.8: compare against the active chat's real name — the sidebar
        // duplicate title it used to mirror is gone.
        const { state: tState } = await import('file://' + path.join(esmDir, 'state.js'));
        const tActive = tState.activeChatId ? tState.chats[tState.activeChatId] : null;
        check('header shows the active chat title',
            !!headerTitle && header.contains(headerTitle)
            && !!tActive && headerTitle.textContent === tActive.name,
            JSON.stringify(headerTitle ? headerTitle.textContent : null));
        check('jump button is icon-only (no text)',
            ($('jumpToLatest').textContent || '').trim() === '',
            'aria-label carries the meaning');
    }
    // --- 2.2.8: the B6 sun/moon icon pair was removed with the overflow menu ---
    {
        check('theme icon pair removed', !$('sunIcon') && !$('moonIcon'));
    }
    // --- v1.0.6: brand mark is theme-aware (black in light, white in dark) -----
    {
        const marks = [...window.document.querySelectorAll('img[src="/logo.png"]')];
        // 2.2.6 revamp: the header logo was replaced by the chat title, so 2
        // static placements remain (auth card + sidebar) plus the empty-state
        // logo while the landing renders. The class invariant is the real check.
        check('every on-page logo carries the silhouette class',
            marks.length >= 2 && marks.every(img => img.classList.contains('logo-mark')),
            marks.length + ' placements');
        const themed = [...window.document.querySelectorAll('link[rel="icon"][media]')]
            .map(l => l.getAttribute('href'));
        check('tab icon has a per-theme pair',
            themed.some(h => h && h.startsWith('/favicon-32-light.png'))
            && themed.some(h => h && h.startsWith('/favicon-32-dark.png')),
            themed.join(' '));
    }
    // --- v1.0.7: auth backdrop is CSS-only; the app ships no CDN scripts -------
    {
        const scene = $('auth-scene');
        // 2.4.1: the CSS aurora blooms were replaced by the twinkling sparkle
        // canvas — the backdrop contract is now "scene + canvas".
        const sparklesCanvas = $('auth-sparkles');
        check('auth backdrop renders the sparkle canvas', !!scene && !!sparklesCanvas, sparklesCanvas ? 'canvas present' : 'canvas missing');
        check('old vanta canvas is gone', !$('vanta-bg'));
        const cdnScripts = [...window.document.querySelectorAll('script[src]')]
            .map(s => s.getAttribute('src'))
            .filter(src => /cdn\.jsdelivr|cdnjs\.cloudflare|unpkg/.test(src));
        check('no third-party CDN scripts are loaded', cdnScripts.length === 0, cdnScripts.join(' '));
    }
    // --- v1.0.6: keyboard hints in tooltips (C3) ------------------------------
    {
        check('send tooltip names the shortcut', ($('sendBtn').getAttribute('data-tooltip') || '').includes('Enter'));
        check('new-chat tooltip names the shortcut', ($('headerNewChatBtn').getAttribute('data-tooltip') || '').includes('Alt+N'));
        check('message rows offer no delete affordance',
            !window.document.querySelector('.delete-msg-btn'));
    }
    // toast stack (v2.0.9 roadmap #4): multiple toasts, close, promise states
    {
        const utils = await import('file://' + path.join(esmDir, 'utils.js'));
        const stack = $('toast-stack');
        // Deterministic start: earlier steps (e.g. the empty-chat search info
        // toast) can still be alive — auto-dismiss is time-based — so clear
        // whatever is on screen before asserting a stack of exactly 2.
        stack.querySelectorAll('.abot-toast .toast-close').forEach((b) => b.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
        await sleep(320);
        utils.showToast('first toast');
        utils.showToast('second toast');
        await sleep(60);
        const count0 = stack.querySelectorAll('.abot-toast').length;
        check('toasts stack (2 visible)', count0 === 2, count0 + ' shown');

        stack.querySelector('.abot-toast .toast-close').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        await sleep(280);
        check('toast close removes it', stack.querySelectorAll('.abot-toast').length === 1);

        await utils.toast.promise(Promise.resolve('ok'), { loading: 'Saving…', success: 'Saved!' });
        await sleep(60);
        const last = stack.querySelector('.abot-toast:last-child .toast-msg');
        check('toast.promise swaps to success', last && last.textContent === 'Saved!', last && last.textContent);

        stack.querySelectorAll('.abot-toast .toast-close').forEach((b) => b.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
        await sleep(280);
    }
    // modal hardening (v2.0.9 roadmap #6): focus trap + Escape close
    {
        click($('signoutBtn'));
        await sleep(60);
        const modal = $('deleteModal');
        check('signout dialog opens', !modal.classList.contains('hidden'));
        // focus trap: Tab on last focusable wraps to first
        window.document.getElementById('deleteConfirmBtn').focus();
        modal.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
        await sleep(30);
        check('focus trapped (Tab wraps to first focusable)',
            modal.contains(window.document.activeElement) && window.document.activeElement !== window.document.getElementById('deleteConfirmBtn'),
            window.document.activeElement.id || window.document.activeElement.tagName);
        // Escape closes the dialog
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await sleep(280);
        check('Escape closes dialog', modal.classList.contains('hidden'));

        // 2.4.10: the sign-out dialog's confirm button used to be
        // clone-replaced with a {once:true} handler per open — that detached the
        // chat-delete handler (bound once at init) and left later Enter presses
        // dead. Regression: re-open + cancel the sign-out dialog, then the
        // shared confirm must still run DELETE — via Enter on the focused button.
        const { state } = await import('file://' + path.join(esmDir, 'state.js'));
        const { deleteChat } = await import('file://' + path.join(esmDir, 'chat.js'));
        click($('signoutBtn'));
        await sleep(60);
        check('signout confirm marked as signout action', $('deleteConfirmBtn').dataset.action === 'signout');
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await sleep(280);

        const prevProbeUser = state.auth.currentUser;
        state.auth.currentUser = { uid: 'regression-probe' };
        state.chats['7776'] = { id: 7776, name: 'Regression probe', model: 'groq/openai/gpt-oss-120b', messages: [] };
        deleteChat('7776');
        await sleep(60);
        check('delete dialog marked as delete action', $('deleteConfirmBtn').dataset.action === 'delete');
        check('delete dialog reopened after the signout cancel', !modal.classList.contains('hidden'));
        $('deleteConfirmBtn').focus();
        $('deleteConfirmBtn').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await sleep(320);
        check('Enter on focused confirm activates (dialog closes)', modal.classList.contains('hidden'));
        check('delete confirm does NOT sign out (cross-wire regression)', state.isAppInitialized !== false);
        state.auth.currentUser = prevProbeUser;
        delete state.chats['7776'];
    }
    // model panel typeahead (v2.0.9 roadmap #5)
    {
        click($('modelSelectorBtn'));
        await sleep(320);
        const panel = $('modelSelectorPanel');
        panel.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'g', bubbles: true, cancelable: true }));
        await sleep(30);
        const active = window.document.activeElement;
        check('typeahead jumps to matching model',
            panel.contains(active) && (active.textContent || '').trim().toLowerCase().startsWith('g'),
            active && (active.textContent || '').trim().slice(0, 24));
        click(document.body);
        await sleep(260);
    }

    // --- M1: email verification view and controls ----------------------------
    {
        const verifyView = $('verify-email-view');
        const checkBtn = $('check-verification-btn');
        const resendBtn = $('resend-verification-btn');
        const backToLogin = $('verify-back-to-login');
        check('verify email view exists in auth card', !!verifyView && verifyView.style.display === 'none');
        check('verify email action buttons present', !!checkBtn && !!resendBtn && !!backToLogin);
    }
    // --- M2: chat-name XSS hardening -----------------------------------------
    {
        const { state } = await import('file://' + path.join(esmDir, 'state.js'));
        const { renderChatList, deleteChat } = await import('file://' + path.join(esmDir, 'chat.js'));
        const maliciousName = '<img src=x onerror=alert(1)>';
        state.chats['9999'] = { id: 9999, name: maliciousName, messages: [] };
        renderChatList();
        const chatItem = window.document.querySelector('[data-chat-id="9999"]');
        const span = chatItem ? chatItem.querySelector('.chat-name-span') : null;
        check('malicious chat name rendered as text in sidebar', !!span && span.textContent === maliciousName);
        check('no img tag injected into sidebar chat item', !span?.querySelector('img'));

        // 2.4.6: chat-row ⋮ menu Escape-closes (was outside-click only).
        const rowOptionsBtn = chatItem ? chatItem.closest('.chat-list-item').querySelector('.chat-options-btn') : null;
        {
            const realMM = window.matchMedia;
            const realVibrate = window.navigator.vibrate;
            const buzzes = [];
            window.navigator.vibrate = (ms) => { buzzes.push(ms); return true; };
            window.matchMedia = (q) => ({ matches: String(q).includes('pointer: coarse'), media: String(q), addEventListener() {}, addListener() {}, removeEventListener() {}, removeListener() {} });
            rowOptionsBtn?.click();
            check('chat options button triggers haptic vibration', buzzes.length === 1, buzzes.length + ' ticks');
            window.matchMedia = realMM || ((q) => ({ matches: false, media: String(q), addEventListener() {}, addListener() {}, removeEventListener() {}, removeListener() {} }));
            if (realVibrate) window.navigator.vibrate = realVibrate;
            else delete window.navigator.vibrate;
        }
        check('chat row options menu opens', !!window.document.querySelector('.chat-options-menu:not(.hidden)'));
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        check('Escape closes chat row options menu', !window.document.querySelector('.chat-options-menu:not(.hidden)'));

        // 2.4.10 + 3.0.10 (Pin first): ⋮ menu arrow-key navigation.
        rowOptionsBtn?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        check('ArrowDown opens the ⋮ menu', !!window.document.querySelector('.chat-options-menu:not(.hidden)'));
        check('first item focused (Pin)', window.document.activeElement?.textContent === 'Pin', window.document.activeElement?.textContent);
        window.document.activeElement?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        check('ArrowDown moves focus to Rename', window.document.activeElement?.textContent === 'Rename', window.document.activeElement?.textContent);
        window.document.activeElement?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        check('ArrowDown moves focus to Set folder', window.document.activeElement?.textContent === 'Set folder', window.document.activeElement?.textContent);
        window.document.activeElement?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        check('ArrowDown moves focus to Export chat', window.document.activeElement?.textContent === 'Export chat', window.document.activeElement?.textContent);
        window.document.activeElement?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
        check('ArrowUp moves focus back to Set folder', window.document.activeElement?.textContent === 'Set folder', window.document.activeElement?.textContent);
        window.document.activeElement?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
        check('ArrowUp moves focus back to Rename', window.document.activeElement?.textContent === 'Rename', window.document.activeElement?.textContent);
        window.document.activeElement?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
        check('ArrowUp moves focus back to Pin', window.document.activeElement?.textContent === 'Pin', window.document.activeElement?.textContent);
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        check('Escape closes the menu and restores focus to the ⋮ trigger',
            !window.document.querySelector('.chat-options-menu:not(.hidden)') && window.document.activeElement === rowOptionsBtn);
        check('trigger reports collapsed state', rowOptionsBtn?.getAttribute('aria-expanded') === 'false');

        deleteChat('9999');
        const deleteBody = $('deleteModalBody');
        check('delete modal renders malicious chat name safely', !deleteBody?.querySelector('img') && deleteBody?.textContent.includes(maliciousName));
        delete state.chats['9999'];
        renderChatList();
    }
    // --- M3: markdown output sanitization ------------------------------------
    {
        const { sanitizeHtml } = await import('file://' + path.join(esmDir, 'utils.js'));
        const dirtyPayload = '<script>alert("pwned")</script><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">bad link</a>';
        const sanitized = sanitizeHtml(dirtyPayload);
        check('sanitizer removes script tags', !sanitized.includes('<script>') && !sanitized.includes('pwned'));
        check('sanitizer strips onerror handlers', !sanitized.includes('onerror'));
        check('sanitizer strips javascript: hrefs', !sanitized.includes('javascript:'));
        const safeHtml = sanitizeHtml('<p><strong>bold text</strong> and <a href="https://example.com">link</a></p>');
        check('sanitizer preserves valid formatting and secures links', safeHtml.includes('<strong>bold text</strong>') && safeHtml.includes('rel="noopener noreferrer"'));
    }
    // --- 2.2.4: error-card Retry + FM-4 (a failed interim save no longer aborts the send) ---
    {
        const { state } = await import('file://' + path.join(esmDir, 'state.js'));
        const { renderActiveChat } = await import('file://' + path.join(esmDir, 'chat.js'));
        const prevActive = state.activeChatId;
        const realDb = state.db;
        const model = 'groq/openai/gpt-oss-120b';
        const userMsg = () => ({ role: 'user', content: 'hello', model, ts: Date.now() });
        const errMsg = () => ({ role: 'assistant', content: 'Connection error: test', model, isError: true, ts: Date.now() });

        state.chats['8888'] = { id: 8888, name: 'Retry Test', messages: [userMsg(), errMsg()], model };
        state.activeChatId = '8888';
        renderActiveChat();
        await sleep(30);
        const retry = window.document.querySelector('.retry-btn');
        check('trailing error card renders a labelled Retry', !!retry && retry.getAttribute('aria-label') === 'Retry');

        // Error card no longer last (the user kept chatting) → Retry must hide.
        state.chats['8888'].messages.push(userMsg());
        renderActiveChat();
        await sleep(30);
        check('stale error cards hide Retry', !window.document.querySelector('.retry-btn'));

        // Click route with a failing Firestore save (FM-4): the send must still
        // proceed. jsdom has no network and the fake auth user has no
        // getIdToken, so it lands on a fresh error card with a fresh Retry.
        state.chats['8888'].messages = [userMsg(), errMsg()];
        renderActiveChat();
        await sleep(30);
        state.db = { collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ({ update: () => Promise.reject(new Error('simulated save failure')) }) }) }) }) };
        const btn = window.document.querySelector('.retry-btn');
        if (btn) click(btn);
        await sleep(120);
        const toastText = ($('toast-stack') || {}).textContent || '';
        check('FM-4: failed save warns but keeps sending', toastText.includes("Couldn't save"));
        check('FM-4: prompt still sent (composer cleared)', $('messageInput').value === '');
        check('Retry re-attempted — fresh error card carries Retry', !!window.document.querySelector('.retry-btn'));

        state.db = realDb;
        delete state.chats['8888'];
        state.activeChatId = prevActive;
        renderActiveChat();
        await sleep(30);
    }

    // --- 2.4.9: message action rows (user copy · read aloud · edit;
    // AI hover row + static end row; end row only after the reply finishes) ---
    {
        const { state } = await import('file://' + path.join(esmDir, 'state.js'));
        const chatMod = await import('file://' + path.join(esmDir, 'chat.js'));
        const prevActive = state.activeChatId;
        const model = 'groq/openai/gpt-oss-120b';
        const aiContainers = () => [...window.document.querySelectorAll('#chatHistory .message-container:not(.justify-end)')];

        state.chats['7777'] = {
            id: 7777, name: 'Actions Test', model,
            messages: [
                { role: 'user', content: 'ping', model, ts: Date.now() },
                // 2.6.0: a short reply deliberately keeps
                // copy · read-aloud only on its model header line — the static
                // end row is reserved for replies long enough that the header
                // has scrolled away (END_ACTIONS_MIN_CHARS = 240). This fixture
                // used to be 'pong' (4 chars), which was written before that
                // rule existed, so the four end-row assertions below could
                // never pass. Use a reply above the threshold so the row is
                // expected, and add an explicit short-reply case after it.
                { role: 'assistant', content: LONG_REPLY, model, ts: Date.now() },
            ],
        };
        state.activeChatId = '7777';
        chatMod.renderActiveChat();
        await sleep(30);

        const userContainer = window.document.querySelector('#chatHistory .message-container.justify-end');
        check('user row offers copy · read aloud · edit',
            !!userContainer?.querySelector('.copy-message-btn') && !!userContainer?.querySelector('.speak-btn') && !!userContainer?.querySelector('.edit-msg-btn'));
        check('user row has exactly three actions',
            userContainer ? userContainer.querySelectorAll('button').length === 3 : false,
            userContainer ? userContainer.querySelectorAll('button').length + ' buttons' : 'no row');

        // 2.6.1: edit happens inline inside the bubble — no
        // browser prompt dialog. Escape cancels and restores the original text.
        const editBtnEl = userContainer?.querySelector('.edit-msg-btn');
        if (editBtnEl) {
            click(editBtnEl);
            const editTa = userContainer.querySelector('.user-edit-input');
            check('edit opens an inline textarea in the bubble', !!editTa && editTa.value === 'ping');
            if (editTa) {
                editTa.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                check('Escape cancels the inline edit',
                    !userContainer.querySelector('.user-edit-wrap')
                    && userContainer.querySelector('.prose')?.textContent === 'ping');
            }
        }

        // 2.4.10: on touch, a tap on the user bubble reveals
        // the actions; a second tap — or a tap outside — dismisses them.
        const realMatchMediaTap = window.matchMedia;
        window.matchMedia = (q) => ({ matches: String(q).includes('hover: none'), media: String(q), addEventListener() {}, addListener() {}, removeEventListener() {}, removeListener() {} });
        const bubbleEl = userContainer?.querySelector('.user-bubble');
        if (bubbleEl) {
            click(bubbleEl);
            check('tap on the user bubble reveals the actions', !!userContainer?.classList.contains('actions-open'));
            click(bubbleEl);
            check('second tap hides them again', !userContainer?.classList.contains('actions-open'));
            click(bubbleEl);
            click(window.document.body);
            check('tapping outside dismisses the revealed actions', !userContainer?.classList.contains('actions-open'));
        }
        window.matchMedia = realMatchMediaTap || ((q) => ({ matches: false, media: String(q), addEventListener() {}, addListener() {}, removeEventListener() {}, removeListener() {} }));

        // 2.4.12 (fix speak button showing "playing" while silent):
        // without Web Speech the button must refuse politely — info toast, no
        // pressed state, no throw.
        const speakBtnEl = userContainer?.querySelector('.speak-btn');
        if (speakBtnEl) {
            const realSpeechSynthesis = window.speechSynthesis;
            window.speechSynthesis = undefined;
            click(speakBtnEl);
            await sleep(30);
            check('speak without Web Speech shows an info toast and never lies about playing',
                speakBtnEl.getAttribute('aria-pressed') !== 'true'
                && [...window.document.querySelectorAll('.abot-toast .toast-msg')].some((n) => n.textContent.includes('not supported')));
            window.speechSynthesis = realSpeechSynthesis;
        }

        const aiContainer = aiContainers().pop();
        const endRow = aiContainer?.querySelector('.msg-actions-end');
        check('finished AI reply carries the static end row', !!endRow);
        check('end row = copy + read aloud only (no edit)',
            endRow ? !!endRow.querySelector('.copy-message-btn') && !!endRow.querySelector('.speak-btn') && !endRow.querySelector('.edit-msg-btn') : false);
        check('AI hover row keeps its copy + read aloud pair',
            aiContainer ? aiContainer.querySelectorAll('.copy-message-btn').length === 2 && aiContainer.querySelectorAll('.speak-btn').length === 2 : false);

        // 2.6.0 counterpart: a SHORT reply must NOT get the static end row —
        // copy · read-aloud stay on the model header line only. Without this
        // case the threshold could be deleted and the suite would still pass.
        {
            state.chats['7777'].messages.push({ role: 'assistant', content: 'pong', model, ts: Date.now() });
            chatMod.renderActiveChat();
            await sleep(30);
            const shortContainer = aiContainers().pop();
            check('short reply does NOT get the static end row', !shortContainer?.querySelector('.msg-actions-end'));
            check('short reply keeps its header copy + speak pair',
                shortContainer ? shortContainer.querySelectorAll('.copy-message-btn').length === 1
                    && shortContainer.querySelectorAll('.speak-btn').length === 1 : false);
            // put the fixture back so later assertions see the long reply again
            state.chats['7777'].messages.pop();
            chatMod.renderActiveChat();
            await sleep(30);
        }

        // A mid-stream placeholder (no index, not history) must defer the row.
        chatMod.appendMessage({ role: 'assistant', content: '', model, ts: Date.now() }, false, {});
        check('streaming placeholder defers the end row', !aiContainers().pop()?.querySelector('.msg-actions-end'));
        chatMod.renderActiveChat();
        await sleep(30);

        // Error cards keep Retry alone — no action pair under the alert.
        state.chats['7777'].messages.push({ role: 'assistant', content: 'boom', model, isError: true, ts: Date.now() });
        chatMod.renderActiveChat();
        await sleep(30);
        const errContainer = aiContainers().pop();
        check('error card gets no end row', !!errContainer && !errContainer.querySelector('.msg-actions-end') && !!errContainer.querySelector('.retry-btn'));
        // 2.4.15: error cards are no-copy text.
        check('error card offers no copy · speak', !!errContainer && !errContainer.querySelector('.copy-message-btn') && !errContainer.querySelector('.speak-btn'));
        state.chats['7777'].messages.pop();
        chatMod.renderActiveChat();
        await sleep(30);

        // Full streamed round-trip: no row while streaming, row when done.
        const enc = new TextEncoder();
        const sse = (obj) => enc.encode(`data: ${JSON.stringify(obj)}\n\n`);
        const realFetch = window.fetch;
        const realGlobalFetch = global.fetch;
        const realGetIdToken = fakeUser.getIdToken;
        // sendMessage() reads state.auth.currentUser — swap in the stub user.
        const prevCurrentUser = state.auth.currentUser;
        state.auth.currentUser = fakeUser;
        fakeUser.getIdToken = async () => 'test-token';
        const fakeFetch = async () => {
            // The reply must exceed END_ACTIONS_MIN_CHARS (240) or the static
            // end row is correctly withheld. Streamed in chunks exercising
            // collapsible thinking, web search sources, and markdown content.
            const parts = [
                sse({ abot_searching: { query: 'stream probe', hasUrls: false } }),
                sse({ abot_search_queries: ['latest docs guide'] }),
                sse({ abot_sources: [{ title: 'Official Docs', url: 'https://example.com/guide' }] }),
                sse({ choices: [{ delta: { reasoning_content: 'Step 1: check docs' } }] }),
                sse({ choices: [{ delta: { content: 'Hello ' } }] }),
                sse({ choices: [{ delta: { content: LONG_REPLY } }] }),
                enc.encode('data: [DONE]\n\n'),
            ];
            let i = 0;
            return { ok: true, body: { getReader: () => ({ read: async () => (i < parts.length ? { done: false, value: parts[i++] } : { done: true, value: undefined }) }) } };
        };
        // chat.js calls bare fetch() — in this test runner that resolves to Node's
        // global fetch, not window.fetch, so both need the stub.
        window.fetch = fakeFetch;
        global.fetch = fakeFetch;
        $('messageInput').value = 'stream probe';
        await chatMod.sendMessage();
        await sleep(80);
        const streamed = aiContainers().pop();
        check('streamed reply renders + gains the end row once finished',
            !!streamed?.querySelector('.msg-actions-end') && streamed?.querySelector('.prose')?.textContent.includes('Hello'));
        const thinkEl = streamed?.querySelector('details.thinking-block');
        const srcEl = streamed?.querySelector('details.sources-block');
        check('collapsible thinking block renders collapsed after finish',
            !!thinkEl && !thinkEl.open && thinkEl.querySelector('.thinking-body')?.textContent.includes('Step 1'));
        if (thinkEl) {
            thinkEl.open = true;
            check('thinking block expands on toggle', thinkEl.open === true);
        }
        check('collapsible sources block renders with summary and query tag above, and logo source links below',
            !!srcEl
            && srcEl.querySelector('.sources-label')?.textContent.includes('Searched · 1 source')
            && srcEl.querySelector('.search-query-pill')?.textContent.includes('latest docs guide')
            && streamed?.querySelector('.sources-footer .source-pill')?.getAttribute('href') === 'https://example.com/guide'
            && streamed?.querySelector('.sources-footer .source-favicon')?.getAttribute('src')?.includes('example.com'));

        // Web Search toggle active on send shows live Searching status cleanly even if 0 sources return
        state.webSearchEnabled = true;
        const zeroSourceFetch = async () => {
            const parts = [
                sse({ abot_searching: { query: 'live zero check', hasUrls: true } }),
                sse({ abot_sources: [], abot_search_queries: ['live zero check'] }),
                sse({ choices: [{ delta: { content: 'No live articles matched.' } }] }),
                enc.encode('data: [DONE]\n\n'),
            ];
            let m = 0;
            return { ok: true, body: { getReader: () => ({ read: async () => (m < parts.length ? { done: false, value: parts[m++] } : { done: true, value: undefined }) }) } };
        };
        window.fetch = zeroSourceFetch;
        global.fetch = zeroSourceFetch;
        $('messageInput').value = 'check https://example.com news';
        await chatMod.sendMessage();
        await sleep(80);
        const zeroSrcMsg = aiContainers().pop();
        check('web search with 0 results still surfaces searched status drawer and keeps webSearch toggle sticky ON',
            state.webSearchEnabled === true
            && zeroSrcMsg?.querySelector('.sources-label')?.textContent.includes('0 results')
            && zeroSrcMsg?.querySelector('.search-query-pill')?.textContent.includes('live zero check'));
        state.webSearchEnabled = false;

        // Unmatched </think> (prefilled Qwen template) must move prior text into thinking drawer
        const unmatchedFetch = async () => {
            const parts = [
                sse({ choices: [{ delta: { content: 'Internal plan step. ' } }] }),
                sse({ choices: [{ delta: { content: 'More analysis.</think>\n\nClean final answer.' } }] }),
                enc.encode('data: [DONE]\n\n'),
            ];
            let j = 0;
            return { ok: true, body: { getReader: () => ({ read: async () => (j < parts.length ? { done: false, value: parts[j++] } : { done: true, value: undefined }) }) } };
        };
        window.fetch = unmatchedFetch;
        global.fetch = unmatchedFetch;
        $('messageInput').value = 'qwen close tag probe';
        await chatMod.sendMessage();
        await sleep(80);
        const qwenMsg = aiContainers().pop();
        check('unmatched </think> moves reasoning into thinking drawer, not reply',
            !!qwenMsg?.querySelector('details.thinking-block .thinking-body')?.textContent.includes('Internal plan step')
            && qwenMsg?.querySelector('.content-span')?.textContent.includes('Clean final answer')
            && !qwenMsg?.querySelector('.content-span')?.textContent.includes('Internal plan step'));

        // Gemma 4 channel tags (<|channel>thought...<channel|>) + OpenRouter reasoning_details.summary
        const gemmaFetch = async () => {
            const parts = [
                sse({ choices: [{ delta: { reasoning_details: [{ type: 'reasoning.summary', summary: 'Summary thought. ' }] } }] }),
                sse({ choices: [{ delta: { content: '<|channel>tho' } }] }),
                sse({ choices: [{ delta: { content: 'ught\nGemma inner trace<channel|>Gemma final reply.' } }] }),
                enc.encode('data: [DONE]\n\n'),
            ];
            let k = 0;
            return { ok: true, body: { getReader: () => ({ read: async () => (k < parts.length ? { done: false, value: parts[k++] } : { done: true, value: undefined }) }) } };
        };
        window.fetch = gemmaFetch;
        global.fetch = gemmaFetch;
        $('messageInput').value = 'gemma channel tag probe';
        await chatMod.sendMessage();
        await sleep(80);
        const gemmaMsg = aiContainers().pop();
        const gemmaThinkBody = gemmaMsg?.querySelector('details.thinking-block .thinking-body')?.textContent || '';
        const gemmaReplyBody = gemmaMsg?.querySelector('.content-span')?.textContent || '';
        check('Gemma 4 <|channel>thought tags and reasoning_details.summary route into thinking drawer',
            gemmaThinkBody.includes('Summary thought') && gemmaThinkBody.includes('Gemma inner trace')
            && gemmaReplyBody.includes('Gemma final reply.')
            && !gemmaReplyBody.includes('channel>thought') && !gemmaReplyBody.includes('Gemma inner trace'));

        // Chat switch mid-stream preserves background stream and updates stop button per chat
        state.chats['7778'] = { id: '7778', name: 'Other chat', model, systemPrompt: 'x', messages: [] };
        let abortedOld = false;
        state.activeStreams = {
            '7777': {
                abortController: { abort: () => { abortedOld = true; } },
                streamId: 'test-stream',
                model,
                startedAt: Date.now(),
                fullReply: 'Partial reply',
                fullThinking: '',
                thinkingStartedAt: null,
                thinkingDurationSec: null,
                collectedSources: [],
                userToggledThinking: false,
            },
        };
        state.isStreaming = true;
        state.abortController = state.activeStreams['7777'].abortController;
        $('stopBtn').classList.remove('stop-hidden');
        chatMod.switchChat('7778');
        check('switching chats mid-stream keeps background stream running + hides stop button',
            !abortedOld && $('stopBtn').classList.contains('stop-hidden') && !state.isStreaming);
        chatMod.switchChat('7777');
        check('switching back to streaming chat restores stop button',
            !$('stopBtn').classList.contains('stop-hidden') && state.isStreaming);
        delete state.activeStreams['7777'];
        chatMod.syncStreamControlsForActiveChat();

        // Google One Tap / Chrome FedCM ID token handling & native FedCM active button in auth.js
        {
            const { handleAuthError, handleCredentialResponse, triggerGoogleFedcmActiveSignIn, buildFedcmCredentialOptions } = await import('file://' + path.join(esmDir, 'auth.js'));
            const googleBtn = $('google-signin-btn');
            check('custom Google sign-in button visible directly with no GIS slot wrapper',
                !!googleBtn && !googleBtn.classList.contains('hidden')
                && !$('google-signin-wrap') && !$('google-signin-slot'));

            const fedcmOpts = buildFedcmCredentialOptions();
            check('FedCM options configure Chrome Active Mode for Google configURL',
                fedcmOpts.mediation === 'required'
                && fedcmOpts.identity?.mode === 'active'
                && fedcmOpts.identity?.context === 'signin'
                && fedcmOpts.identity?.providers?.[0]?.configURL === 'https://accounts.google.com/gsi/fedcm.json'
                && fedcmOpts.identity?.providers?.[0]?.params?.response_type === 'id_token');

            const prevIdCred = window.IdentityCredential;
            const prevCreds = window.navigator.credentials;
            const prevProvider = window.firebase.auth.GoogleAuthProvider;
            const prevSignIn = state.auth.signInWithCredential;
            let gotIdToken = null, gotAccessToken = null, fedcmGetOpts = null;
            window.firebase.auth.GoogleAuthProvider = { credential: (id, acc) => ({ id, acc }) };
            state.auth.signInWithCredential = async (c) => { gotIdToken = c.id; gotAccessToken = c.acc; };

            window.IdentityCredential = function () {};
            Object.defineProperty(window.navigator, 'credentials', {
                configurable: true,
                value: {
                    get: async (opts) => {
                        fedcmGetOpts = opts;
                        return { token: 'active-fedcm-jwt' };
                    },
                },
            });
            const okOutcome = await triggerGoogleFedcmActiveSignIn();
            check('Active FedCM click calls navigator.credentials.get(mode=active) and signs into Firebase',
                okOutcome === 'ok' && fedcmGetOpts?.identity?.mode === 'active'
                && gotIdToken === 'active-fedcm-jwt' && gotAccessToken === null);

            window.navigator.credentials.get = async () => {
                const err = new Error('User cancelled');
                err.name = 'AbortError';
                throw err;
            };
            const abortOutcome = await triggerGoogleFedcmActiveSignIn();
            check('Active FedCM AbortError returns aborted without popping OAuth tab', abortOutcome === 'aborted');

            for (const errName of ['IdentityCredentialError', 'NotAllowedError', 'NetworkError']) {
                window.navigator.credentials.get = async () => {
                    const err = new Error(`FedCM dismissed (${errName})`);
                    err.name = errName;
                    throw err;
                };
                const dismissOutcome = await triggerGoogleFedcmActiveSignIn();
                check(`Active FedCM ${errName} returns aborted without popping OAuth tab`, dismissOutcome === 'aborted');
            }

            // Re-clicking after dismissal still re-invokes FedCM Active Mode cleanly
            window.navigator.credentials.get = async (opts) => {
                fedcmGetOpts = opts;
                return { token: 'retried-fedcm-jwt' };
            };
            const retryOutcome = await triggerGoogleFedcmActiveSignIn();
            check('Clicking Google button after FedCM close re-opens Active Mode and signs in',
                retryOutcome === 'ok' && gotIdToken === 'retried-fedcm-jwt');

            // Z-index & dark scrim stacking sanity checks
            check('sidebar stacks cleanly above seamless header and overlay',
                $('sidebar').classList.contains('z-30')
                && $('sidebarOverlay').classList.contains('z-20')
                && $('appHeader').classList.contains('z-10'));
            check('sign-out / delete and guest modals use dark modal-scrim overlays instead of bg-ink/60',
                !$('deleteModal').classList.contains('bg-ink/60')
                && !$('guestLimitModal').classList.contains('bg-ink/60')
                && $('deleteOverlay').classList.contains('modal-scrim')
                && $('guestLimitOverlay').classList.contains('modal-scrim'));

            delete window.IdentityCredential;
            const unsupportedOutcome = await triggerGoogleFedcmActiveSignIn();
            check('Missing IdentityCredential returns unsupported for popup fallback', unsupportedOutcome === 'unsupported');

            if (prevIdCred === undefined) delete window.IdentityCredential;
            else window.IdentityCredential = prevIdCred;
            Object.defineProperty(window.navigator, 'credentials', { configurable: true, value: prevCreds });

            gotIdToken = null; gotAccessToken = null;
            await handleCredentialResponse({ credential: 'fedcm-jwt-token' });
            check('One Tap / FedCM credential passes idToken to Firebase', gotIdToken === 'fedcm-jwt-token' && gotAccessToken === null);
            gotIdToken = null; gotAccessToken = null;
            await handleCredentialResponse({ credential: JSON.stringify({ id_token: 'fedcm-json-jwt' }) });
            check('JSON-wrapped FedCM token unwraps id_token before calling Firebase', gotIdToken === 'fedcm-json-jwt' && gotAccessToken === null);
            await handleCredentialResponse({ access_token: 'oauth-access-token' });
            check('OAuth popup passes accessToken to Firebase', gotIdToken === null && gotAccessToken === 'oauth-access-token');

            // Google invalid-credential must never blame Email/Password or mark inputs red
            const loginEmail = $('login-email');
            if (loginEmail) loginEmail.classList.remove('input-error');
            handleAuthError({ code: 'auth/invalid-credential', message: 'test' }, { source: 'google' });
            const gErrText = $('error-message')?.textContent || '';
            check('Google auth/invalid-credential shows Google message and leaves email input clean',
                gErrText.includes('Google sign-in') && !gErrText.toLowerCase().includes('invalid email')
                && (!loginEmail || !loginEmail.classList.contains('input-error')));
            $('error-message').textContent = '';
            if (prevProvider === undefined) delete window.firebase.auth.GoogleAuthProvider;
            else window.firebase.auth.GoogleAuthProvider = prevProvider;
            state.auth.signInWithCredential = prevSignIn;
        }
        check('export vault menu action present in chat options',
            !!window.document.querySelector('.chat-options-menu .export-vault-btn'));

        // --- 3.0.10 regressions & new features -------------------------------
        {
            // Unique bot-msg-* ids across multiple AI replies + copy reads .content-span only + branch button present
            const origClipboard = window.navigator.clipboard;
            let copiedText = '';
            Object.defineProperty(window.navigator, 'clipboard', {
                configurable: true,
                value: { writeText: async (t) => { copiedText = String(t); } },
            });
            // Code block Wrap + sandboxed static Preview toggle for html blocks
            const prevMarkedParse = window.marked.parse;
            const fencedMarked = (s) => {
                const m = String(s).match(/^```(\w+)\n([\s\S]*?)\n```$/);
                if (!m) return prevMarkedParse(s);
                const escaped = m[2].replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                return `<pre><code class="language-${m[1]}">${escaped}</code></pre>`;
            };
            window.marked.parse = fencedMarked;
            global.marked.parse = fencedMarked;
            state.chats['7777'].messages = [
                { role: 'user', content: 'q1', model, ts: Date.now() },
                { role: 'assistant', content: 'Clean answer one', thinking: 'Secret reasoning trace', sources: [{ title: 'Ref Site', url: 'https://example.org/ref' }], model, ts: Date.now() },
                { role: 'user', content: 'q2', model, ts: Date.now() },
                { role: 'assistant', content: '```html\n<p>Preview me</p>\n```', model, ts: Date.now() },
            ];
            chatMod.renderActiveChat();
            await sleep(40);
            window.marked.parse = prevMarkedParse;
            global.marked.parse = prevMarkedParse;
            const botIds = [...window.document.querySelectorAll('#chatHistory span[id^="bot-msg-"]')].map((el) => el.id);
            check('bot-msg-* ids are unique across multiple AI replies', botIds.length === 2 && new Set(botIds).size === 2, botIds.join(', '));
            const firstAi = aiContainers()[0];
            check('AI reply exposes branch/fork button', !!firstAi?.querySelector('.branch-msg-btn'));
            click(firstAi.querySelector('.copy-message-btn'));
            await sleep(20);
            check('copy message copies .content-span only (no thinking or sources)',
                copiedText === 'Clean answer one' && !copiedText.includes('Secret reasoning'),
                JSON.stringify(copiedText));

            // Code block Wrap + sandboxed static Preview toggle for html blocks
            const htmlPre = window.document.querySelector('#chatHistory pre.code-block');
            const wrapBtn = htmlPre?.querySelector('.code-action-btn[aria-label="Toggle line wrapping"]');
            const previewBtn = htmlPre?.querySelector('.preview-code-btn');
            check('code block renders Wrap and Preview actions', !!wrapBtn && !!previewBtn);
            if (wrapBtn) {
                click(wrapBtn);
                check('Wrap button toggles .code-wrap class', htmlPre.classList.contains('code-wrap') && wrapBtn.getAttribute('aria-pressed') === 'true');
            }
            if (previewBtn) {
                click(previewBtn);
                const iframe = htmlPre?.querySelector('iframe.code-preview-frame');
                check('Preview renders strictly sandboxed iframe (sandbox="")', !!iframe && iframe.getAttribute('sandbox') === '');
                click(previewBtn);
                check('Preview toggles back to code view', !htmlPre?.querySelector('iframe.code-preview-frame'));
            }
            Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: origClipboard });

            // Search indexing across thinking & sources
            const { searchChatsDual } = await import('file://' + path.join(esmDir, 'wasm-engine.js'));
            const thinkHits = searchChatsDual(state.chats, 'reasoning trace');
            const sourceHits = searchChatsDual(state.chats, 'example.org');
            check('searchChatsDual matches inside thinking traces', thinkHits.some((h) => h.matchField === 'thinking'));
            check('searchChatsDual matches inside sources metadata', sourceHits.some((h) => h.matchField === 'sources'));

            // Per-chat draft persistence (real user flow: type in active chat, switch away, switch back)
            $('messageInput').blur();
            $('messageInput').focus();
            $('messageInput').dispatchEvent(new window.Event('focus'));
            check('composer glow activates when textarea is focused',
                !!$('messageInput').closest('.composer-glass')?.classList.contains('composer-focused'));
            $('messageInput').blur();
            $('messageInput').dispatchEvent(new window.Event('blur'));
            check('composer glow clears when textarea blurs',
                !$('messageInput').closest('.composer-glass')?.classList.contains('composer-focused'));
            $('messageInput').value = 'draft for 7777';
            chatMod.switchChat('7778');
            check('draft clears when switching to chat without draft', $('messageInput').value === '');
            chatMod.switchChat('7777');
            check('draft restores when switching back to chat', $('messageInput').value === 'draft for 7777');
            chatMod.saveChatDraft('7777', '');
            $('messageInput').value = '';

            // Sidebar date grouping + Pinned section
            state.chats['7777'].pinned = true;
            chatMod.renderChatList();
            const headings = [...window.document.querySelectorAll('#chatList .sidebar-group-heading')].map((h) => h.textContent);
            check('sidebar renders Pinned group heading for pinned chat', headings.includes('Pinned'), headings.join(', '));
            state.chats['7777'].pinned = false;

            // Model picker search filter + Favorites star toggle
            click($('modelSelectorBtn'));
            await sleep(60);
            const panel = $('modelSelectorPanel');
            const searchIn = panel?.querySelector('.model-search-input');
            check('model picker renders filter search input', !!searchIn);
            if (searchIn) {
                searchIn.value = 'gemini 3.8';
                searchIn.dispatchEvent(new window.Event('input', { bubbles: true }));
                await sleep(30);
                const visibleModels = panel.querySelectorAll('button[data-model-key]').length;
                check('model picker search filters options', visibleModels === 1, visibleModels + ' match');
                const favBtn = panel.querySelector('.model-fav-btn');
                if (favBtn) {
                    click(favBtn);
                    await sleep(20);
                    check('model favorite star pins into Favorites group',
                        [...panel.querySelectorAll('div')].some((d) => d.textContent === 'Favorites'));
                    // unpin to keep localStorage clean
                    const unfav = panel.querySelector('.model-fav-btn[aria-pressed="true"]');
                    if (unfav) click(unfav);
                }
            }
            click($('modelSelectorBtn'));
            await sleep(40);

            // New modals: shortcuts (?), diagnostics, and vault passphrase
            window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }));
            await sleep(30);
            check('? shortcut opens keyboard shortcuts modal', !$('shortcutsModal').classList.contains('hidden'));
            window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            await sleep(30);
            check('Escape closes shortcuts modal', $('shortcutsModal').classList.contains('hidden'));

            click($('settingsBtn'));
            await sleep(30);
            check('settings button opens floating settings card and closes account menu',
                !$('settingsModal').classList.contains('hidden') && $('profileMenu').classList.contains('hidden'));
            window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            await sleep(30);
            check('Escape closes settings card', $('settingsModal').classList.contains('hidden'));

            click($('profileMenuBtn'));
            await sleep(20);
            click($('byokBtn'));
            await sleep(30);
            check('BYOK button opens API keys modal and closes account menu',
                !$('byokModal').classList.contains('hidden') && $('profileMenu').classList.contains('hidden'));
            {
                const groqIn = $('byokProviderList')?.querySelector('input[data-byok-input="groq"]');
                const groqSave = $('byokProviderList')?.querySelector('button[data-byok-save="groq"]');
                if (groqIn && groqSave) {
                    groqIn.value = 'gsk_test1234567890abcd';
                    click(groqSave);
                    await sleep(20);
                }
                check('saving BYOK key shows masked badge and updates status pill',
                    !!$('byokProviderList')?.textContent.includes('gsk_••••abcd') && $('byokStatusBadge').textContent.includes('1'));

                $('byokOnlyToggle').checked = true;
                $('byokOnlyToggle').dispatchEvent(new window.Event('change', { bubbles: true }));
                await sleep(20);
                window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                await sleep(20);
                check('Escape closes BYOK modal', $('byokModal').classList.contains('hidden'));

                click($('modelSelectorBtn'));
                await sleep(40);
                const onlyGroq = $('modelSelectorPanel').querySelectorAll('button[data-model-key]');
                check('BYOK-only mode filters model picker to keyed providers',
                    onlyGroq.length === 3 && $('modelSelectorPanel').textContent.includes('Your key'),
                    `${onlyGroq.length} options`);
                click($('modelSelectorBtn'));
                await sleep(30);

                click($('profileMenuBtn'));
                await sleep(20);
                click($('byokBtn'));
                await sleep(20);
                const orIn = $('byokProviderList')?.querySelector('input[data-byok-input="openrouter"]');
                const orSave = $('byokProviderList')?.querySelector('button[data-byok-save="openrouter"]');
                if (orIn && orSave) {
                    orIn.value = 'sk-or-v1-test1234567890wxyz';
                    click(orSave);
                    await sleep(20);
                }
                $('byokCustomModelInput').value = 'anthropic/claude-sonnet-4';
                $('byokCustomModelForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
                await sleep(20);

                // 5th custom OpenAI-compatible provider (DeepSeek preset)
                const deepseekPreset = [...$('byokCustomProviderBox').querySelectorAll('button')].find((b) => b.textContent === 'DeepSeek');
                if (deepseekPreset) click(deepseekPreset);
                const customKeyIn = $('byokCustomProviderBox')?.querySelector('input[data-byok-input="custom"]');
                const customSave = $('byokCustomProviderBox')?.querySelector('button[data-byok-save="custom"]');
                if (customKeyIn && customSave) {
                    customKeyIn.value = 'sk-ds-test1234567890wxyz';
                    click(customSave);
                    await sleep(20);
                }
                const customModelForm = $('byokCustomProviderBox')?.querySelector('form');
                const customModelIn = $('byokCustomProviderBox')?.querySelector('input[data-byok-custom-ep-model="1"]');
                if (customModelIn && customModelForm) {
                    customModelIn.value = 'deepseek-chat';
                    customModelForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
                    await sleep(20);
                }
                window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                await sleep(20);

                click($('modelSelectorBtn'));
                await sleep(40);
                const customBtn = $('modelSelectorPanel').querySelector('button[data-model-key="anthropic/claude-sonnet-4"]');
                const dsBtn = $('modelSelectorPanel').querySelector('button[data-model-key="custom/deepseek:deepseek-chat"]');
                check('custom OpenRouter model appears when OpenRouter BYOK key is saved',
                    !!customBtn && $('modelSelectorPanel').textContent.includes('Custom · OpenRouter'));
                check('5th custom endpoint model appears in model selector',
                    !!dsBtn && $('modelSelectorPanel').textContent.includes('DeepSeek'));
                click($('modelSelectorBtn'));
                await sleep(30);

                click($('profileMenuBtn'));
                await sleep(20);
                click($('byokBtn'));
                await sleep(20);
                const rmCustom = $('byokCustomModelList')?.querySelector('button[aria-label="Remove anthropic/claude-sonnet-4"]');
                if (rmCustom) click(rmCustom);
                const rmDs = $('byokCustomProviderBox')?.querySelector('button[aria-label="Remove custom model deepseek-chat"]');
                if (rmDs) click(rmDs);
                await sleep(10);
                click($('byokClearAllBtn'));
                await sleep(25);
                check('Clear all keys opens confirmation modal',
                    !$('deleteModal').classList.contains('hidden')
                    && $('deleteConfirmBtn').dataset.action === 'clear-byok-keys');
                click($('deleteConfirmBtn'));
                await sleep(250);
                window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                await sleep(20);
            }

            // --- 3.4.4 / 3.4.5: BYOK-only #attachBtn & in-composer attachment tray ---
            {
                const composerGlass = $('messageInput')?.closest('.composer-glass');
                const attachBtn = $('attachBtn');
                const attachInput = $('attachInput');
                const strip = $('attachmentStrip');
                check('attach button and tray sit inside composer-glass',
                    !!composerGlass && composerGlass.contains(attachBtn) && composerGlass.contains(strip));

                let inputClicked = 0;
                const origInputClick = attachInput.click.bind(attachInput);
                attachInput.click = () => { inputClicked++; };

                // Without a BYOK key, #attachBtn refuses and shows an info toast.
                const prevModel = state.chats['7777'].model;
                state.chats['7777'].model = 'groq/openai/gpt-oss-120b';
                click(attachBtn);
                await sleep(30);
                check('attach button blocks without BYOK key and notifies user',
                    inputClicked === 0
                    && [...window.document.querySelectorAll('#toast-stack .toast-msg')].some((n) => n.textContent.includes('require a BYOK key')));

                // With a BYOK key saved for the active provider, #attachBtn opens the file picker.
                const { setByokKey, clearByokKey } = await import('file://' + path.join(esmDir, 'byok.js'));
                setByokKey('google', 'AIzaSy_test_attach_key_1234567890');
                state.chats['7777'].model = 'google/gemini-3.8-flash';
                click(attachBtn);
                await sleep(20);
                check('attach button opens file input when BYOK key is saved', inputClicked === 1);

                // Populating attachments expands the composer tray inside .composer-glass with image tile + file card.
                state.pendingAttachments = [
                    {
                        id: 'att-img-1',
                        name: 'mockup.png',
                        kind: 'image',
                        mimeType: 'image/png',
                        size: 2048,
                        data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
                    },
                    {
                        id: 'att-pdf-1',
                        name: 'quarterly-report.pdf',
                        kind: 'pdf',
                        mimeType: 'application/pdf',
                        size: 40960,
                        data: 'JVBERi0xLjQK',
                    },
                ];
                window.__abotRenderAttachments?.();
                await sleep(20);
                check('attachment tray reveals and expands composer-glass upward',
                    !strip.classList.contains('hidden') && composerGlass.classList.contains('has-attachments'));
                check('image attachment renders as preview tile with thumb',
                    !!strip.querySelector('.attachment-chip-image img.attachment-thumb[alt="mockup.png"]'));
                check('PDF attachment renders as file card with type and size metadata',
                    !!strip.querySelector('.attachment-chip-file .attachment-file-name')?.textContent.includes('quarterly-report.pdf')
                    && !!strip.querySelector('.attachment-chip-file .attachment-file-meta')?.textContent.includes('PDF · 40 KB'));

                // Removing both attachments collapses the tray and restores composer-glass.
                const rmImg = strip.querySelector('button[aria-label="Remove attachment mockup.png"]');
                if (rmImg) click(rmImg);
                await sleep(20);
                check('removing one attachment leaves the remaining item visible',
                    state.pendingAttachments.length === 1 && !strip.classList.contains('hidden'));
                const rmPdf = strip.querySelector('button[aria-label="Remove attachment quarterly-report.pdf"]');
                if (rmPdf) click(rmPdf);
                await sleep(20);
                check('removing last attachment hides tray and un-expands composer-glass',
                    state.pendingAttachments.length === 0
                    && strip.classList.contains('hidden')
                    && !composerGlass.classList.contains('has-attachments'));

                attachInput.click = origInputClick;
                clearByokKey('google');
                state.chats['7777'].model = prevModel;
                state.pendingAttachments = [];
                window.__abotRenderAttachments?.();

                // --- 3.4.10: modality capability flags, text-only image send block, and BYOK-first selector sort ---
                const { modelCapabilities: modCaps } = await import('file://' + path.join(esmDir, 'config.js'));
                check('modelCapabilities marks vision/pdf accurately across providers',
                    modCaps('google/gemini-3.8-flash').vision === true
                    && modCaps('google/gemini-3.8-flash').pdf === true
                    && modCaps('nvidia/nemotron-3.5-super-vl:free').vision === true
                    && modCaps('nvidia/nemotron-3.5-super-vl:free').pdf === false
                    && modCaps('nvidia/nemotron-3.5-lightning:free').vision === false
                    && modCaps('groq/openai/gpt-oss-120b').vision === false
                    && modCaps('anthropic/claude-sonnet-4').vision === true);

                // Saving an OpenRouter BYOK key moves OpenRouter ahead of Groq & Google Gemini in hybrid mode.
                setByokKey('openrouter', 'sk-or-v1-sort-test-1234567890');
                click($('modelSelectorBtn'));
                await sleep(40);
                const groupHeadings = [...$('modelSelectorPanel').querySelectorAll('div.uppercase > span:first-child')].map((el) => el.textContent);
                const orIdx = groupHeadings.indexOf('OpenRouter');
                const groqIdx = groupHeadings.indexOf('Groq');
                const googleIdx = groupHeadings.indexOf('Google Gemini');
                check('BYOK-keyed provider sorts first in model selector',
                    orIdx >= 0 && groqIdx >= 0 && googleIdx >= 0 && orIdx < groqIdx && orIdx < googleIdx,
                    groupHeadings.join(' > '));
                click($('modelSelectorBtn'));
                await sleep(20);

                // Sending a staged image to a text-only model blocks upfront with an explanatory toast.
                state.chats['7777'].model = 'nvidia/nemotron-3.5-lightning:free';
                state.pendingAttachments = [{
                    id: 'att-img-block',
                    name: 'pic.png',
                    kind: 'image',
                    mimeType: 'image/png',
                    size: 1024,
                    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
                }];
                $('messageInput').value = 'describe this';
                await chatMod.sendMessage();
                await sleep(30);
                check('sending image to text-only model is blocked upfront with vision guidance toast',
                    state.pendingAttachments.length === 1
                    && [...window.document.querySelectorAll('#toast-stack .toast-msg')].some((n) => n.textContent.includes('text-only')));
                $('messageInput').value = '';
                state.pendingAttachments = [];
                window.__abotRenderAttachments?.();
                clearByokKey('openrouter');
                state.chats['7777'].model = prevModel;

                // --- 3.5.0: integrated composer top rail (role pill + one-tap clear + Compare/Tune) ---
                const toolbar = $('composerToolbar');
                const personaGroup = $('composerPersonaGroup');
                const personaLabel = $('composerPersonaLabel');
                const personaClear = $('composerPersonaClearBtn');
                const paramsBtn = $('modelParamsBtn');
                const compareBtn = $('compareToggleBtn');
                check('composer toolbar and compare bar live inside composer-glass',
                    !!toolbar && !!composerGlass && composerGlass.contains(toolbar) && composerGlass.contains($('compareBar'))
                    && composerGlass.contains(compareBtn) && composerGlass.contains(paramsBtn));
                const { WORK_PROMPTS, DEFAULT_SYSTEM_PROMPT: DEF_PROMPT } = await import('file://' + path.join(esmDir, 'config.js'));
                const codeReviewer = WORK_PROMPTS.find((p) => p.title === 'Code Reviewer');
                const prevPrompt = state.chats['7777'].systemPrompt;
                state.chats['7777'].systemPrompt = codeReviewer.prompt;
                const uiMod = await import('file://' + path.join(esmDir, 'ui.js'));
                uiMod.updateComposerMeta();
                await sleep(20);
                check('selected prompt role shows cleanly inside composer toolbar without Persona prefix',
                    !toolbar.classList.contains('hidden') && !personaGroup.classList.contains('hidden')
                    && personaLabel.textContent === 'Code Reviewer');
                click(personaClear);
                await sleep(20);
                check('role pill clear button resets to default prompt and hides role chip',
                    state.chats['7777'].systemPrompt === DEF_PROMPT && personaGroup.classList.contains('hidden'));
                state.chats['7777'].params = { temperature: 0.4 };
                uiMod.updateComposerMeta();
                await sleep(20);
                check('Tune pill preserves icon and sets active indicator when params exist',
                    paramsBtn.dataset.active === 'true' && !!paramsBtn.querySelector('svg'));
                delete state.chats['7777'].params;
                state.chats['7777'].systemPrompt = prevPrompt;
                uiMod.updateComposerMeta();

                // --- 3.5.3 / 3.5.5: baseline Fast/Slow pills + timeout 504 override ---
                const { modelSpeedTier } = await import('file://' + path.join(esmDir, 'config.js'));
                check('modelSpeedTier classifies fast, slow, and standard catalog models',
                    modelSpeedTier('groq/openai/gpt-oss-120b') === 'fast'
                    && modelSpeedTier('nvidia/moonshotai/kimi-k3.1-pro') === 'slow'
                    && modelSpeedTier('google/gemini-3.6-flash') === 'standard');

                const utilsMod = await import('file://' + path.join(esmDir, 'utils.js'));
                click($('modelSelectorBtn'));
                await sleep(40);
                const boltRow = $('modelSelectorPanel').querySelector('button[data-model-key="nvidia/nvidia/nemotron-3.5-bolt-e4b"]');
                const kimiBefore = $('modelSelectorPanel').querySelector('button[data-model-key="nvidia/moonshotai/kimi-k3.1-pro"]');
                check('model selector displays baseline Fast and Slow hints before measurement',
                    boltRow?.querySelector('.model-health-pill')?.textContent === 'Fast'
                    && kimiBefore?.querySelector('.model-health-pill')?.textContent === 'Slow');
                click($('modelSelectorBtn'));
                await sleep(20);

                utilsMod.recordModelHealth('nvidia/moonshotai/kimi-k3.1-pro', { latencyMs: 25000, status: 'timeout' });
                const kimiHealth = utilsMod.getModelHealth('nvidia/moonshotai/kimi-k3.1-pro');
                check('recordModelHealth persists timeout status instead of downgrading to ok',
                    kimiHealth && kimiHealth.status === 'timeout');
                click($('modelSelectorBtn'));
                await sleep(40);
                const kimiRow = $('modelSelectorPanel').querySelector('button[data-model-key="nvidia/moonshotai/kimi-k3.1-pro"]');
                check('model selector displays 504 pill for recently timed-out model',
                    !!kimiRow?.querySelector('.model-health-pill')?.textContent.includes('504'));
                click($('modelSelectorBtn'));
                await sleep(20);
                utilsMod.recordModelHealth('nvidia/moonshotai/kimi-k3.1-pro', { latencyMs: 1200, status: 'ok' });

                // --- 3.5.4: clean Response stopped pill (new metadata + legacy markdown upgrade) ---
                const savedMsgsForStop = state.chats['7777'].messages;
                state.chats['7777'].messages = [
                    { role: 'user', content: 'write essay', model, ts: Date.now() },
                    { role: 'assistant', content: 'Partial reply', isStopped: true, model, ts: Date.now() },
                    { role: 'user', content: 'legacy', model, ts: Date.now() },
                    { role: 'assistant', content: 'Old partial\n\n*-- Generation stopped --*', model, ts: Date.now() },
                ];
                chatMod.renderActiveChat();
                await sleep(30);
                const stoppedRows = aiContainers();
                check('isStopped renders Response stopped pill outside content-span',
                    !!stoppedRows[0]?.querySelector('.generation-stopped-pill')?.textContent.includes('Response stopped')
                    && stoppedRows[0]?.querySelector('.content-span')?.textContent === 'Partial reply');
                check('legacy Generation stopped markdown upgrades to clean pill',
                    !!stoppedRows[1]?.querySelector('.generation-stopped-pill')?.textContent.includes('Response stopped')
                    && !stoppedRows[1]?.querySelector('.content-span')?.textContent.includes('Generation stopped'));
                state.chats['7777'].messages = savedMsgsForStop;
                chatMod.renderActiveChat();
                await sleep(20);
                // --- 3.5.8: scroll progress, table tools, artifact drawer, reading controls, prompt history ---
                check('scrollProgressBar lives inside appHeader without adding a header button',
                    !!$('scrollProgressBar') && $('appHeader').contains($('scrollProgressBar'))
                    && $('appHeader').querySelectorAll('button').length === 3);

                const savedMsgsFor358 = state.chats['7777'].messages;
                const prevMarked358 = window.marked.parse;
                const stubMarked358 = (s) => {
                    if (String(s).includes('| Name | Value |')) {
                        return '<table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>Alpha</td><td>42</td></tr></tbody></table><pre><code class="language-html">&lt;p&gt;Hello world&lt;/p&gt;</code></pre>';
                    }
                    return prevMarked358(s);
                };
                window.marked.parse = stubMarked358;
                global.marked.parse = stubMarked358;
                state.chats['7777'].messages = [
                    { role: 'user', content: 'first prompt for history', model, ts: Date.now() },
                    { role: 'assistant', content: '| Name | Value |\n| --- | --- |\n| Alpha | 42 |\n\n```html\n<p>Hello world</p>\n```', model, ts: Date.now() },
                ];
                chatMod.renderActiveChat();
                await sleep(40);
                window.marked.parse = prevMarked358;
                global.marked.parse = prevMarked358;
                const lastAi358 = aiContainers().slice(-1)[0];
                const tableCard = lastAi358?.querySelector('.table-card');
                check('enhanceTables wraps GFM table in .table-card with Expand, Copy and CSV',
                    !!tableCard
                    && tableCard.querySelector('.table-card-meta')?.textContent === '1 row · 2 cols'
                    && !!tableCard.querySelector('.expand-table-btn')
                    && !!tableCard.querySelector('.copy-table-btn')
                    && !!tableCard.querySelector('.download-csv-btn'));
                if (tableCard?.querySelector('.expand-table-btn')) {
                    click(tableCard.querySelector('.expand-table-btn'));
                    await sleep(25);
                    check('table Expand opens full-height table view in artifact drawer',
                        !$('artifactDrawer').classList.contains('hidden')
                        && !!$('artifactPreviewPane').querySelector('.artifact-table-wrap table'));
                    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                    await sleep(25);
                }

                // --- 3.6.2: settings hover descriptions & reverted original key icon ---
                check('BYOK button renders key icon SVG', !!$('byokBtn')?.querySelector('svg path'));
                const settingsRows = Array.from($('settingsModal').querySelectorAll('[data-tooltip]'));
                check('settings modal options provide wrapping hover descriptions',
                    settingsRows.length >= 8 && settingsRows.every((el) => el.hasAttribute('data-tooltip-wrap') && el.getAttribute('data-tooltip').trim().length > 10));

                const openArtifactBtn = lastAi358?.querySelector('.open-artifact-btn');
                check('code block renders Open button for artifact workspace', !!openArtifactBtn);
                if (openArtifactBtn) {
                    click(openArtifactBtn);
                    await sleep(30);
                    check('clicking Open opens artifact drawer in Code tab',
                        !$('artifactDrawer').classList.contains('hidden')
                        && $('artifactTabCode').getAttribute('aria-pressed') === 'true');
                    click($('artifactTabPreview'));
                    await sleep(30);
                    const iframe = $('artifactPreviewPane').querySelector('iframe');
                    check('artifact Preview renders sandboxed iframe for HTML',
                        !!iframe && iframe.getAttribute('sandbox') === '');
                    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                    await sleep(30);
                    check('Escape closes artifact drawer cleanly', $('artifactDrawer').classList.contains('hidden'));
                }

                // Reading controls (Focus mode, Width, Text size)
                const fmToggle = $('focusModeToggle');
                fmToggle.checked = true;
                fmToggle.dispatchEvent(new window.Event('change', { bubbles: true }));
                const wideBtn = $('readingWidthGroup').querySelector('[data-reading-width="wide"]');
                const lgBtn = $('fontSizeGroup').querySelector('[data-font-size="lg"]');
                click(wideBtn);
                click(lgBtn);
                await sleep(20);
                check('reading controls apply body state and persist preferences',
                    window.document.body.classList.contains('focus-mode')
                    && window.document.body.dataset.readingWidth === 'wide'
                    && window.document.body.dataset.fontSize === 'lg'
                    && window.localStorage.getItem('abot-focus-mode') === 'true'
                    && window.localStorage.getItem('abot-reading-width') === 'wide'
                    && window.localStorage.getItem('abot-font-size') === 'lg');
                fmToggle.checked = false;
                fmToggle.dispatchEvent(new window.Event('change', { bubbles: true }));
                click($('readingWidthGroup').querySelector('[data-reading-width="comfort"]'));
                click($('fontSizeGroup').querySelector('[data-font-size="md"]'));
                await sleep(20);

                // Prompt history (ArrowUp / ArrowDown in empty composer)
                const inputEl = $('messageInput');
                inputEl.value = '';
                inputEl.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
                await sleep(20);
                check('ArrowUp in empty composer recalls latest user prompt', inputEl.value === 'first prompt for history');
                inputEl.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
                await sleep(20);
                check('ArrowDown exits prompt history and restores empty draft', inputEl.value === '');

                // --- 3.5.9: rich prose enhancements (auto-link, task lists, callouts) ---
                const prevMarked359 = window.marked.parse;
                window.marked.parse = (s) => String(s).includes('[!TIP]')
                    ? '<p>Docs at https://example.com/guide.</p><ul><li>[x] Shipped</li><li>[ ] Pending</li></ul><blockquote><p>[!TIP] Helpful note</p></blockquote>'
                    : prevMarked359(s);
                global.marked.parse = window.marked.parse;
                state.chats['7777'].messages = [
                    { role: 'user', content: 'rich check', model, ts: Date.now() },
                    { role: 'assistant', content: '[!TIP] rich prose check', model, ts: Date.now() },
                ];
                chatMod.renderActiveChat();
                await sleep(30);
                window.marked.parse = prevMarked359;
                global.marked.parse = prevMarked359;
                const richAi359 = aiContainers().slice(-1)[0];
                const autoLink = richAi359?.querySelector('a.prose-ext-link');
                const taskItems = richAi359 ? Array.from(richAi359.querySelectorAll('li.task-item')) : [];
                const calloutEl = richAi359?.querySelector('blockquote.callout.callout-tip');
                check('enhanceProse auto-links bare URLs safely with external class',
                    !!autoLink && autoLink.getAttribute('href') === 'https://example.com/guide' && autoLink.getAttribute('target') === '_blank');
                check('enhanceProse converts task list items into visual checkboxes',
                    taskItems.length === 2
                    && taskItems[0].classList.contains('task-done')
                    && !!taskItems[0].querySelector('.task-box-checked')
                    && !taskItems[1].classList.contains('task-done'));
                check('enhanceProse upgrades GitHub-style [!TIP] blockquote to callout',
                    !!calloutEl && calloutEl.querySelector('.callout-title')?.textContent === 'Tip');

                state.chats['7777'].messages = savedMsgsFor358;
                chatMod.renderActiveChat();
                await sleep(20);
            }

            click($('diagnosticsBtn'));
            await sleep(40);
            check('diagnostics modal opens with version row', !$('diagModal').classList.contains('hidden') && $('diagStats').textContent.includes('App version'));
            window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            await sleep(30);
            check('Escape closes diagnostics modal', $('diagModal').classList.contains('hidden'));

            // --- 3.5.10: report error logs or suggestions dialog ---
            const prevErrors = window.__abotErrors;
            window.__abotErrors = ['Auth failed Bearer superSecretToken123 for alice@example.com with sk-1234567890abcdefghijklmnop'];
            click($('feedbackBtn'));
            await sleep(30);
            const previewErr = $('feedbackPreview').textContent || '';
            check('feedback modal opens in error mode when runtime errors exist',
                !$('feedbackModal').classList.contains('hidden')
                && $('feedbackTypeGroup').querySelector('[data-feedback-type="error"]').getAttribute('aria-pressed') === 'true');
            check('feedback report redacts bearer tokens, API keys, and emails',
                !previewErr.includes('superSecretToken123')
                && !previewErr.includes('alice@example.com')
                && !previewErr.includes('sk-1234567890abcdefghijklmnop')
                && previewErr.includes('[redacted]'));
            click($('feedbackTypeGroup').querySelector('[data-feedback-type="suggestion"]'));
            $('feedbackInput').value = 'Add compact sidebar density';
            $('feedbackInput').dispatchEvent(new window.Event('input', { bubbles: true }));
            await sleep(20);
            check('feedback modal updates live preview for suggestion mode',
                $('feedbackPreview').textContent.includes('# ABot Suggestion')
                && $('feedbackPreview').textContent.includes('Add compact sidebar density'));
            const prevFetchFb = window.fetch;
            const prevGlobalFetchFb = global.fetch;
            let sentFbAuth = '';
            let sentFbBody = null;
            const okFeedbackFetch = async (url, opts) => {
                if (String(url).includes('/api/feedback')) {
                    sentFbAuth = opts?.headers?.Authorization || '';
                    sentFbBody = JSON.parse(opts?.body || '{}');
                    return { ok: true, status: 201, json: async () => ({ ok: true, id: 42 }) };
                }
                return prevGlobalFetchFb(url, opts);
            };
            window.fetch = okFeedbackFetch;
            global.fetch = okFeedbackFetch;
            click($('feedbackSubmitBtn'));
            await sleep(40);
            check('feedback Send report posts to /api/feedback with Bearer token and shows Ref #42',
                sentFbAuth === 'Bearer test-token'
                && sentFbBody?.type === 'suggestion'
                && sentFbBody?.details === 'Add compact sidebar density'
                && $('feedbackStatus').textContent.includes('Ref #42')
                && $('feedbackInput').value === '');
            $('feedbackInput').value = 'Keep me on error';
            const errFeedbackFetch = async (url, opts) => {
                if (String(url).includes('/api/feedback')) {
                    return { ok: false, status: 503, json: async () => ({ error: 'Direct sending is not configured yet.' }) };
                }
                return prevGlobalFetchFb(url, opts);
            };
            window.fetch = errFeedbackFetch;
            global.fetch = errFeedbackFetch;
            click($('feedbackSubmitBtn'));
            await sleep(40);
            check('feedback Send report keeps text intact when server returns error',
                $('feedbackInput').value === 'Keep me on error'
                && $('feedbackStatus').textContent.includes('not configured'));
            window.fetch = prevFetchFb;
            global.fetch = prevGlobalFetchFb;
            window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            await sleep(30);
            check('Escape closes feedback modal cleanly', $('feedbackModal').classList.contains('hidden'));
            window.__abotErrors = prevErrors;

            const { requestVaultPassphrase } = await import('file://' + path.join(esmDir, 'ui.js'));
            const vaultPromise = requestVaultPassphrase({ mode: 'export', title: 'Test Vault' });
            await sleep(30);
            check('vault passphrase modal opens with confirm field on export',
                !$('vaultModal').classList.contains('hidden') && !$('vaultConfirmWrap').classList.contains('hidden'));
            window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            const vaultRes = await vaultPromise;
            check('Escape cancels vault passphrase modal cleanly', $('vaultModal').classList.contains('hidden') && vaultRes === null);
        }

        delete state.chats['7778'];
        chatMod.switchChat('7777');

        window.fetch = realFetch;
        global.fetch = realGlobalFetch;
        state.auth.currentUser = prevCurrentUser;
        if (realGetIdToken === undefined) delete fakeUser.getIdToken; else fakeUser.getIdToken = realGetIdToken;

        delete state.chats['7777'];
        state.activeChatId = prevActive;
        chatMod.renderActiveChat();
        await sleep(30);
    }

    console.log(fails ? `\n${fails} INTERACTION FAILURE(S) ❌` : '\nALL INTERACTIONS PASS ✅');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('CRASHED:', e); process.exit(1); });
