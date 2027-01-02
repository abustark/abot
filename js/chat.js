/**
 * ABot — chat.js
 * Extracted from index.html inline module (Phase 2 de-monolithization).
 * Logic frozen; only imports/exports/state.* renames were applied.
 */

import { DEFAULT_SYSTEM_PROMPT, GUEST_MESSAGE_LIMIT, getProviderColor, modelCapabilities, modelSpeedTier, resolveSystemPrompt } from './config.js';
import { MODEL_CONFIG } from './config.js';
import { formatCustomModelName, getByokProviderLabel, getProviderForModel, hasByokKeyForModel, isConfiguredCustomEndpointModel, isCustomEndpointModel, isCustomOpenRouterModel, readByokState, resolveCustomProviderForModel, stripCustomEndpointPrefix } from './byok.js';
import { formatFileSize, stripAttachmentPayload } from './attachments.js';
import { CONTEXT_WINDOW_MESSAGES, applyModelColorTheme, closeSidebar, requestVaultPassphrase, showGuestLimitModal, syncComposerChips, updateComposerMeta } from './ui.js';
import { dom } from './dom.js';
import { formatRelativeTime, formatResponseStats, getModelHealth, isSpeaking, readResponseStatsPref, recordModelHealth, speakText, stopSpeaking, setUnsentDraft, showToast } from './utils.js';
import { renderMarkdownDual, searchChatsDual, decryptVaultDual, encryptVaultDual } from './wasm-engine.js';
import { tick } from './haptics.js';
import { state } from './state.js';
// --- On-demand highlight.js (skills-audit perf fix: 164 KB eager → lazy).
// First code block triggers a single deferred <script> load; all highlighting
// waits for it. Errors fall back gracefully to unstyled (still readable) code.
let highlightLoadPromise = null;
// A1 (v1.0.5): the library AND its theme used to be head-linked, so every
// visitor downloaded 159 KB plus a stylesheet even if they never saw a code
// block. Both are now injected on the first code block and runtime-cached by
// the service worker.
const loadHighlightJs = () => {
    if (window.hljs) return Promise.resolve();
    if (!highlightLoadPromise) {
        highlightLoadPromise = new Promise((resolve) => {
            if (!document.querySelector('link[data-hljs-theme]')) {
                const css = document.createElement('link');
                css.rel = 'stylesheet';
                css.href = '/vendor/atom-one-dark.css';
                css.dataset.hljsTheme = '1';
                document.head.appendChild(css);
            }
            const s = document.createElement('script');
            s.src = '/vendor/highlight.min.js';
            s.onload = () => resolve();
            s.onerror = () => {
                console.warn('[ABot] highlight.js failed to load; code blocks render unstyled.');
                resolve();
            };
            document.head.appendChild(s);
        });
    }
    return highlightLoadPromise;
};
const highlightWhenReady = (block) => {
    loadHighlightJs().then(() => {
        if (window.hljs && typeof window.hljs.highlightElement === 'function') {
            window.hljs.highlightElement(block);
        }
    });
};

// ---------------------------------------------------------------------------
// 2.9.7: code-block chrome (ChatGPT-style).
// `.code-block-header` / `.code-lang-name` existed in src/input.css but nothing
// ever created them, so every block rendered as a bare <pre> with a floating
// Copy button. This builds the real header and lights up the language name.
// Shared by both render paths (appendMessage + the streaming finaliser) so the
// two can never drift apart again.
// ---------------------------------------------------------------------------
const LANGUAGE_LABELS = {
    js: 'JavaScript', javascript: 'JavaScript', jsx: 'JSX', ts: 'TypeScript',
    typescript: 'TypeScript', tsx: 'TSX', py: 'Python', python: 'Python',
    sh: 'Shell', bash: 'Bash', shell: 'Shell', zsh: 'Shell', ps1: 'PowerShell',
    powershell: 'PowerShell', json: 'JSON', html: 'HTML', xml: 'XML',
    css: 'CSS', scss: 'SCSS', sql: 'SQL', yml: 'YAML', yaml: 'YAML',
    md: 'Markdown', markdown: 'Markdown', java: 'Java', c: 'C', cpp: 'C++',
    cs: 'C#', go: 'Go', rs: 'Rust', php: 'PHP', rb: 'Ruby', kt: 'Kotlin',
    swift: 'Swift', diff: 'Diff', ini: 'INI', toml: 'TOML', dockerfile: 'Dockerfile',
};

// marked emits <code class="language-xxx">. highlight.js later overwrites the
// class with `hljs language-xxx`, so this stays correct after highlighting.
const detectLanguage = (block) => {
    const cls = `${block.className} ${block.parentElement?.className || ''}`;
    const m = cls.match(/language-([\w+#-]+)/i);
    if (!m) return '';
    const raw = m[1].toLowerCase();
    return LANGUAGE_LABELS[raw] || m[1];
};

const detectRawLanguage = (block) => {
    const cls = `${block.className} ${block.parentElement?.className || ''}`;
    const m = cls.match(/language-([\w+#-]+)/i);
    return m ? m[1].toLowerCase() : '';
};

const buildStaticPreviewDoc = (code, rawLang) => {
    const content = rawLang === 'svg'
        ? `<div style="display:flex;align-items:center;justify-content:center;min-height:180px;">${code}</div>`
        : code;
    return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:12px;font-family:system-ui,sans-serif;color:#16130f;background:#fff;}</style></head><body>${content}</body></html>`;
};

const LANG_EXT_MAP = {
    js: 'js', javascript: 'js', jsx: 'jsx', ts: 'ts', typescript: 'ts', tsx: 'tsx',
    py: 'py', python: 'py', sh: 'sh', bash: 'sh', shell: 'sh', zsh: 'sh',
    ps1: 'ps1', powershell: 'ps1', json: 'json', html: 'html', htm: 'html',
    xml: 'xml', svg: 'svg', css: 'css', scss: 'scss', sql: 'sql', yml: 'yml',
    yaml: 'yml', md: 'md', markdown: 'md', java: 'java', c: 'c', cpp: 'cpp',
    cs: 'cs', go: 'go', rs: 'rs', rust: 'rs', php: 'php', rb: 'rb', kt: 'kt',
    swift: 'swift', diff: 'diff', ini: 'ini', toml: 'toml', dockerfile: 'Dockerfile',
    mermaid: 'mmd',
};

let katexLoadPromise = null;
const loadKatex = () => {
    if (window.katex && window.renderMathInElement) return Promise.resolve(true);
    if (!katexLoadPromise) {
        katexLoadPromise = new Promise((resolve) => {
            if (!document.querySelector('link[data-katex-css]')) {
                const css = document.createElement('link');
                css.rel = 'stylesheet';
                css.href = '/vendor/katex/katex.min.css';
                css.dataset.katexCss = '1';
                document.head.appendChild(css);
            }
            const loadAutoRender = () => {
                if (window.renderMathInElement) { resolve(true); return; }
                const ar = document.createElement('script');
                ar.src = '/vendor/katex/auto-render.min.js';
                ar.onload = () => resolve(!!window.renderMathInElement);
                ar.onerror = () => resolve(false);
                document.head.appendChild(ar);
            };
            if (window.katex) { loadAutoRender(); return; }
            const s = document.createElement('script');
            s.src = '/vendor/katex/katex.min.js';
            s.onload = loadAutoRender;
            s.onerror = () => resolve(false);
            document.head.appendChild(s);
        });
    }
    return katexLoadPromise;
};

let mermaidLoadPromise = null;
let mermaidSeq = 0;
const loadMermaid = () => {
    if (window.mermaid) return Promise.resolve(true);
    if (!mermaidLoadPromise) {
        mermaidLoadPromise = new Promise((resolve) => {
            const s = document.createElement('script');
            s.src = '/vendor/mermaid.min.js';
            s.onload = () => resolve(!!window.mermaid);
            s.onerror = () => resolve(false);
            document.head.appendChild(s);
        });
    }
    return mermaidLoadPromise;
};

const csvEscapeCell = (raw) => {
    const clean = String(raw ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    // Neutralize spreadsheet formula triggers before CSV serialization.
    const safe = /^[=+\-@\t\r]/.test(clean) ? `'${clean}` : clean;
    if (/[",\n\t]/.test(safe) || safe.startsWith("'")) {
        return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
};

const tableToDelimited = (table, sep) => {
    const rows = Array.from(table.querySelectorAll('tr'));
    return rows.map((tr) => {
        const cells = Array.from(tr.querySelectorAll('th, td'));
        if (sep === '\t') {
            return cells.map((c) => String(c.textContent || '').replace(/[\t\r\n]+/g, ' ').trim()).join('\t');
        }
        return cells.map((c) => csvEscapeCell(c.textContent || '')).join(',');
    }).join('\n');
};

const enhanceTables = (rootEl) => {
    if (!rootEl) return;
    const tables = Array.from(rootEl.querySelectorAll('table'));
    tables.forEach((table) => {
        if (table.closest('.table-card')) return;
        const allRows = Array.from(table.querySelectorAll('tr'));
        if (!allRows.length) return;
        const headerRows = Array.from(table.querySelectorAll('thead tr'));
        const dataRowCount = Math.max(0, allRows.length - headerRows.length);
        const colCount = allRows.reduce((max, tr) => Math.max(max, tr.querySelectorAll('th, td').length), 0);
        const firstHead = table.querySelector('thead th, tr th, tr td');
        const slug = slugifyFilename(firstHead?.textContent || '') || 'table';
        const csvName = slug === 'table' ? 'table.csv' : `${slug.slice(0, 28)}-table.csv`;

        const card = document.createElement('div');
        card.className = 'table-card';

        const header = document.createElement('div');
        header.className = 'table-card-header';

        const meta = document.createElement('span');
        meta.className = 'table-card-meta';
        const rowLabel = dataRowCount === 1 ? '1 row' : `${dataRowCount} rows`;
        const colLabel = colCount === 1 ? '1 col' : `${colCount} cols`;
        meta.textContent = `${rowLabel} · ${colLabel}`;

        const actions = document.createElement('div');
        actions.className = 'table-card-actions';

        const expandBtn = document.createElement('button');
        expandBtn.type = 'button';
        expandBtn.className = 'table-action-btn expand-table-btn';
        expandBtn.setAttribute('aria-label', 'Open table in workspace panel');
        expandBtn.textContent = 'Expand';
        expandBtn.addEventListener('click', () => {
            openArtifactDrawer({
                kind: 'table',
                tableHtml: table.outerHTML,
                code: tableToDelimited(table, '\t'),
                csv: tableToDelimited(table, ','),
                rawLang: 'csv',
                label: 'Table',
                filename: csvName,
                tab: 'preview',
                triggerEl: expandBtn,
            });
        });

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'table-action-btn copy-table-btn';
        copyBtn.setAttribute('aria-label', 'Copy table as tab-separated values');
        copyBtn.textContent = 'Copy';
        copyBtn.addEventListener('click', () => {
            navigator.clipboard.writeText(tableToDelimited(table, '\t'))
                .then(() => flashCopiedState(copyBtn, 'w-3.5 h-3.5'))
                .catch(() => showToast('Failed to copy table', 'error'));
        });

        const csvBtn = document.createElement('button');
        csvBtn.type = 'button';
        csvBtn.className = 'table-action-btn download-csv-btn';
        csvBtn.setAttribute('aria-label', 'Download table as CSV');
        csvBtn.textContent = 'CSV';
        csvBtn.addEventListener('click', () => {
            const csv = tableToDelimited(table, ',');
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = csvName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            showToast(`Saved ${csvName}`);
        });

        actions.append(expandBtn, copyBtn, csvBtn);
        header.append(meta, actions);

        const scrollWrap = document.createElement('div');
        scrollWrap.className = 'table-scroll';
        table.replaceWith(card);
        scrollWrap.appendChild(table);
        card.append(header, scrollWrap);
    });
};

const CALLOUT_LABELS = {
    NOTE: 'Note',
    TIP: 'Tip',
    IMPORTANT: 'Important',
    WARNING: 'Warning',
    CAUTION: 'Caution',
};

const enhanceProse = (rootEl) => {
    if (!rootEl) return;

    // 1. Auto-link plain http(s) URLs in text nodes (covers Rust Wasm path as well)
    const SKIP_LINKIFY = 'a, code, pre, script, style, svg, .katex, .code-block-header, .table-card-header, .sources-block, .sources-footer-slot, .generation-stopped-row, .wait-elapsed-hint';
    if (typeof document !== 'undefined' && typeof document.createTreeWalker === 'function') {
        const textNodes = [];
        const walker = document.createTreeWalker(rootEl, typeof NodeFilter !== 'undefined' ? NodeFilter.SHOW_TEXT : 4);
        let node = walker.nextNode();
        while (node) {
            const txt = node.nodeValue || '';
            const parent = node.parentElement;
            if (parent && /https?:\/\//i.test(txt) && !parent.closest(SKIP_LINKIFY)) {
                textNodes.push(node);
            }
            node = walker.nextNode();
        }
        const urlRe = /(https?:\/\/[^\s<>"'`)\]]+)/gi;
        for (const tn of textNodes) {
            const text = tn.nodeValue || '';
            urlRe.lastIndex = 0;
            let match = urlRe.exec(text);
            if (!match) continue;
            const frag = document.createDocumentFragment();
            let lastIdx = 0;
            while (match) {
                const rawUrl = match[1];
                const trimmedUrl = rawUrl.replace(/[.,;:!?]+$/, '');
                const trailing = rawUrl.slice(trimmedUrl.length);
                if (match.index > lastIdx) {
                    frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
                }
                const a = document.createElement('a');
                a.href = trimmedUrl;
                a.textContent = trimmedUrl;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.className = 'prose-ext-link';
                frag.appendChild(a);
                if (trailing) frag.appendChild(document.createTextNode(trailing));
                lastIdx = match.index + rawUrl.length;
                match = urlRe.exec(text);
            }
            if (lastIdx < text.length) {
                frag.appendChild(document.createTextNode(text.slice(lastIdx)));
            }
            tn.replaceWith(frag);
        }
    }

    // 2. Ensure clickable links open safely in a new tab with external indicator
    rootEl.querySelectorAll('a[href]').forEach((a) => {
        if (a.closest('.sources-block, .sources-footer-slot')) return;
        const href = String(a.getAttribute('href') || '').trim();
        if (/^https?:\/\//i.test(href)) {
            a.setAttribute('target', '_blank');
            a.setAttribute('rel', 'noopener noreferrer');
            if (!a.querySelector('img')) a.classList.add('prose-ext-link');
        }
    });

    // 3. Render GFM task-list markers ([ ] / [x]) as accessible visual boxes (no <input> needed)
    rootEl.querySelectorAll('li').forEach((li) => {
        if (li.classList.contains('task-item')) return;
        const first = li.firstChild;
        if (!first || first.nodeType !== 3) return;
        const m = String(first.nodeValue || '').match(/^\[([ xX])\]\s+/);
        if (!m) return;
        const checked = m[1].toLowerCase() === 'x';
        first.nodeValue = String(first.nodeValue || '').slice(m[0].length);
        const box = document.createElement('span');
        box.className = checked ? 'task-box task-box-checked' : 'task-box';
        box.setAttribute('role', 'img');
        box.setAttribute('aria-label', checked ? 'Completed task' : 'Incomplete task');
        box.textContent = checked ? '✓' : '';
        li.classList.add('task-item');
        if (checked) li.classList.add('task-done');
        li.insertBefore(box, li.firstChild);
    });

    // 4. Upgrade GitHub-style blockquote alerts ([!NOTE], [!TIP], [!IMPORTANT], [!WARNING], [!CAUTION])
    rootEl.querySelectorAll('blockquote').forEach((bq) => {
        if (bq.classList.contains('callout')) return;
        const firstP = bq.querySelector('p');
        if (!firstP) return;
        const firstNode = firstP.firstChild;
        if (!firstNode || firstNode.nodeType !== 3) return;
        const m = String(firstNode.nodeValue || '').match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i);
        if (!m) return;
        const key = m[1].toUpperCase();
        firstNode.nodeValue = String(firstNode.nodeValue || '').slice(m[0].length);
        if (!firstP.textContent.trim() && firstP.children.length === 0) firstP.remove();
        const title = document.createElement('span');
        title.className = 'callout-title';
        title.textContent = CALLOUT_LABELS[key] || key;
        bq.classList.add('callout', `callout-${key.toLowerCase()}`);
        bq.insertBefore(title, bq.firstChild);
    });
};

const PREVIEWABLE_ARTIFACT_LANGS = new Set(['html', 'htm', 'svg', 'md', 'markdown', 'mermaid']);
let artifactState = {
    kind: 'code',
    tableHtml: '',
    csv: '',
    code: '',
    rawLang: '',
    label: 'Code',
    filename: 'snippet.txt',
    tab: 'code',
    triggerEl: null,
};
let artifactRenderToken = 0;

const renderArtifactView = () => {
    if (!dom.artifactDrawer) return;
    const token = ++artifactRenderToken;
    const isTable = artifactState.kind === 'table';
    const canPreview = isTable || PREVIEWABLE_ARTIFACT_LANGS.has(artifactState.rawLang);
    if (!canPreview && artifactState.tab === 'preview') {
        artifactState.tab = 'code';
    }
    if (dom.artifactTitle) dom.artifactTitle.textContent = artifactState.filename || artifactState.label || 'Artifact';
    if (dom.artifactLang) dom.artifactLang.textContent = artifactState.label || artifactState.rawLang || 'text';
    if (dom.artifactTabPreview) {
        dom.artifactTabPreview.disabled = !canPreview;
        dom.artifactTabPreview.setAttribute('aria-pressed', String(artifactState.tab === 'preview'));
    }
    if (dom.artifactTabCode) {
        dom.artifactTabCode.setAttribute('aria-pressed', String(artifactState.tab !== 'preview'));
    }

    const showPreview = artifactState.tab === 'preview' && canPreview;
    dom.artifactCodePane?.classList.toggle('hidden', showPreview);
    dom.artifactPreviewPane?.classList.toggle('hidden', !showPreview);

    if (!showPreview) {
        if (dom.artifactPreviewPane) dom.artifactPreviewPane.innerHTML = '';
        if (dom.artifactCodePane) {
            dom.artifactCodePane.innerHTML = '';
            const pre = document.createElement('pre');
            pre.className = 'artifact-code-pre';
            const codeEl = document.createElement('code');
            if (artifactState.rawLang) codeEl.className = `language-${artifactState.rawLang}`;
            codeEl.textContent = isTable ? (artifactState.csv || artifactState.code) : artifactState.code;
            pre.appendChild(codeEl);
            dom.artifactCodePane.appendChild(pre);
            if (!isTable) highlightWhenReady(codeEl);
        }
        return;
    }

    if (!dom.artifactPreviewPane) return;
    dom.artifactPreviewPane.innerHTML = '';

    if (isTable) {
        const wrap = document.createElement('div');
        wrap.className = 'artifact-table-wrap prose dark:prose-invert max-w-none';
        const card = document.createElement('div');
        card.className = 'table-card';
        const scroll = document.createElement('div');
        scroll.className = 'table-scroll';
        scroll.innerHTML = artifactState.tableHtml || '';
        card.appendChild(scroll);
        wrap.appendChild(card);
        dom.artifactPreviewPane.appendChild(wrap);
        enhanceProse(scroll);
        return;
    }

    if (artifactState.rawLang === 'html' || artifactState.rawLang === 'htm' || artifactState.rawLang === 'svg') {
        const frame = document.createElement('iframe');
        frame.className = 'artifact-iframe';
        frame.setAttribute('sandbox', '');
        frame.setAttribute('title', `Preview: ${artifactState.filename || 'artifact'}`);
        frame.srcdoc = buildStaticPreviewDoc(artifactState.code, artifactState.rawLang);
        dom.artifactPreviewPane.appendChild(frame);
        return;
    }

    if (artifactState.rawLang === 'md' || artifactState.rawLang === 'markdown') {
        const mdWrap = document.createElement('div');
        mdWrap.className = 'artifact-md prose dark:prose-invert max-w-none';
        mdWrap.innerHTML = renderMarkdownDual(artifactState.code);
        dom.artifactPreviewPane.appendChild(mdWrap);
        enhanceTables(mdWrap);
        mdWrap.querySelectorAll('pre code').forEach((b) => highlightWhenReady(b));
        renderRichBlocks(mdWrap);
        return;
    }

    if (artifactState.rawLang === 'mermaid') {
        const holder = document.createElement('div');
        holder.className = 'artifact-mermaid';
        holder.setAttribute('role', 'img');
        holder.setAttribute('aria-label', 'Rendered diagram preview');
        holder.textContent = 'Rendering diagram…';
        dom.artifactPreviewPane.appendChild(holder);
        loadMermaid().then(async (ok) => {
            if (token !== artifactRenderToken) return;
            if (!ok || !window.mermaid) {
                holder.textContent = 'Diagram preview unavailable.';
                return;
            }
            const dark = document.documentElement.classList.contains('dark');
            try {
                window.mermaid.initialize({
                    startOnLoad: false,
                    securityLevel: 'strict',
                    theme: dark ? 'dark' : 'default',
                });
                const outId = `abot-artifact-mmd-${Date.now()}-${++mermaidSeq}`;
                const { svg } = await window.mermaid.render(outId, artifactState.code);
                if (token !== artifactRenderToken) return;
                holder.innerHTML = svg;
                holder.querySelectorAll('script, foreignObject').forEach((n) => n.remove());
            } catch {
                holder.textContent = 'Could not render diagram syntax.';
            }
        });
    }
};

export const openArtifactDrawer = ({ kind = 'code', tableHtml = '', csv = '', code = '', rawLang = '', label = '', filename = '', tab = 'code', triggerEl = null } = {}) => {
    if (!dom.artifactDrawer) return;
    artifactState = {
        kind: kind === 'table' ? 'table' : 'code',
        tableHtml: String(tableHtml || ''),
        csv: String(csv || ''),
        code: String(code || ''),
        rawLang: String(rawLang || '').toLowerCase(),
        label: label || LANGUAGE_LABELS[String(rawLang || '').toLowerCase()] || rawLang || 'Code',
        filename: filename || 'snippet.txt',
        tab: tab === 'preview' ? 'preview' : 'code',
        triggerEl: triggerEl || null,
    };
    dom.artifactDrawer.classList.remove('hidden');
    renderArtifactView();
};

export const setArtifactTab = (tab) => {
    if (!dom.artifactDrawer || dom.artifactDrawer.classList.contains('hidden')) return;
    artifactState.tab = tab === 'preview' ? 'preview' : 'code';
    renderArtifactView();
};

export const closeArtifactDrawer = ({ restoreFocus = false } = {}) => {
    if (!dom.artifactDrawer || dom.artifactDrawer.classList.contains('hidden')) return;
    artifactRenderToken++;
    dom.artifactDrawer.classList.add('hidden');
    if (dom.artifactPreviewPane) dom.artifactPreviewPane.innerHTML = '';
    const trig = artifactState.triggerEl;
    if (restoreFocus && trig && trig.isConnected && typeof trig.focus === 'function') {
        trig.focus();
    }
};

export const toggleArtifactDrawer = () => {
    if (!dom.artifactDrawer) return;
    if (!dom.artifactDrawer.classList.contains('hidden')) {
        closeArtifactDrawer({ restoreFocus: true });
        return;
    }
    if (!artifactState.code) {
        showToast('Open any code block with Open first.', 'info');
        return;
    }
    dom.artifactDrawer.classList.remove('hidden');
    renderArtifactView();
};

export const copyArtifactContent = () => {
    if (!artifactState.code) return;
    navigator.clipboard.writeText(artifactState.code)
        .then(() => flashCopiedState(dom.artifactCopyBtn, 'w-3.5 h-3.5'))
        .catch(() => showToast('Failed to copy artifact', 'error'));
};

export const saveArtifactContent = () => {
    const content = artifactState.kind === 'table' ? (artifactState.csv || artifactState.code) : artifactState.code;
    if (!content) return;
    const filename = artifactState.filename || 'snippet.txt';
    const mime = artifactState.kind === 'table' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`Saved ${filename}`);
};

export const copyLastAssistantReply = () => {
    const chat = state.activeChatId ? state.chats[state.activeChatId] : null;
    const msgs = chat?.messages || [];
    for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (m && m.role === 'assistant' && !m.isError && m.content) {
            navigator.clipboard.writeText(m.content)
                .then(() => showToast('Copied last reply'))
                .catch(() => showToast('Failed to copy reply', 'error'));
            return;
        }
    }
    showToast('No reply to copy yet.', 'info');
};

const renderRichBlocks = (rootEl) => {
    if (!rootEl) return;
    enhanceTables(rootEl);
    enhanceProse(rootEl);
    // Lazy Mermaid diagram rendering (strict security level, local vendored script)
    const mermaidCodes = Array.from(rootEl.querySelectorAll('pre code.language-mermaid'));
    if (mermaidCodes.length) {
        loadMermaid().then(async (ok) => {
            if (!ok || !window.mermaid) return;
            const dark = document.documentElement.classList.contains('dark');
            try {
                window.mermaid.initialize({
                    startOnLoad: false,
                    securityLevel: 'strict',
                    theme: dark ? 'dark' : 'default',
                });
            } catch { return; }
            for (const codeEl of mermaidCodes) {
                const pre = codeEl.parentElement;
                if (!pre || pre.dataset.mermaidDone === '1') continue;
                pre.dataset.mermaidDone = '1';
                const src = codeEl.textContent || '';
                if (!src.trim()) continue;
                try {
                    const outId = `abot-mermaid-${Date.now()}-${++mermaidSeq}`;
                    const { svg } = await window.mermaid.render(outId, src);
                    const holder = document.createElement('div');
                    holder.className = 'mermaid-diagram';
                    holder.setAttribute('role', 'img');
                    holder.setAttribute('aria-label', 'Rendered diagram');
                    holder.innerHTML = svg;
                    // Defense-in-depth: strip any stray script/event attrs from generated SVG
                    holder.querySelectorAll('script, foreignObject').forEach((n) => n.remove());
                    pre.replaceWith(holder);
                } catch {
                    // Leave raw Mermaid code block readable on syntax error
                }
            }
        });
    }

    // Lazy KaTeX math rendering (only loads if math delimiters appear in prose text)
    const contentNodes = Array.from(rootEl.querySelectorAll('.content-span'));
    const hasMath = contentNodes.some((el) => /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(^|[^\\])\$[^$\n]+\$/.test(el.textContent || ''));
    if (hasMath) {
        loadKatex().then((ok) => {
            if (!ok || !window.renderMathInElement) return;
            for (const el of contentNodes) {
                if (el.dataset.mathDone === '1') continue;
                el.dataset.mathDone = '1';
                try {
                    window.renderMathInElement(el, {
                        delimiters: [
                            { left: '$$', right: '$$', display: true },
                            { left: '\\[', right: '\\]', display: true },
                            { left: '\\(', right: '\\)', display: false },
                            { left: '$', right: '$', display: false },
                        ],
                        ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
                        throwOnError: false,
                        trust: false,
                    });
                } catch { }
            }
        });
    }
};

const slugifyFilename = (raw) => String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44);

const deriveCodeFilename = (block, rawLang, ext) => {
    if (ext === 'Dockerfile') return { filename: 'Dockerfile', explicit: true };
    const text = String(block.textContent || '');
    const firstLines = text.split('\n').slice(0, 3).map((l) => l.trim()).filter(Boolean);

    // 1. Explicit filename hint inside leading comments (e.g. // src/app.js, # train.py, <!-- index.html -->)
    for (const line of firstLines) {
        const m = line.match(/^(?:\/\/|#|\/\*|<!--|--)\s*(?:file(?:name)?:\s*)?([a-zA-Z0-9._/-]+\.[a-zA-Z0-9]{1,8})\b/i);
        if (m) {
            const base = m[1].split('/').pop();
            if (base && base.length <= 64) return { filename: base, explicit: true };
        }
    }

    // 2. First Markdown heading for md / plain-text / story snippets
    if (['md', 'markdown', 'txt', 'text', ''].includes(rawLang)) {
        const h = text.match(/^\s*#{1,3}\s+([^\n#]+)/m);
        if (h) {
            const slug = slugifyFilename(h[1]);
            if (slug) return { filename: `${slug}.${ext}`, explicit: true };
        }
    }

    // 3. First class / function / def / fn / export identifier
    const sym = text.match(/\b(?:export\s+default\s+|export\s+)?(?:async\s+)?(?:function|class|def|fn|struct|interface|type)\s+([A-Za-z_][A-Za-z0-9_]{2,36})\b/);
    if (sym) {
        const slug = slugifyFilename(sym[1]);
        if (slug) return { filename: `${slug}.${ext}`, explicit: true };
    }

    // 4. Clean language-based fallback without numeric sequence suffixes
    const labelSlug = slugifyFilename(rawLang || 'code') || 'code';
    return { filename: `${labelSlug}.${ext}`, explicit: false };
};

const decorateCodeBlock = (block) => {
    const pre = block.parentElement;
    if (!pre || pre.dataset.decorated === '1') return;
    pre.dataset.decorated = '1';
    pre.classList.add('code-block');

    const header = document.createElement('div');
    header.className = 'code-block-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'code-header-meta';
    const lang = document.createElement('span');
    lang.className = 'code-lang-name';
    lang.textContent = detectLanguage(block) || 'Code';
    titleWrap.appendChild(lang);

    const rawLangInit = detectRawLanguage(block);
    const extInit = LANG_EXT_MAP[rawLangInit] || 'txt';
    const initialMeta = deriveCodeFilename(block, rawLangInit, extInit);
    const filenameEl = document.createElement('span');
    filenameEl.className = 'code-filename';
    if (initialMeta.explicit) {
        filenameEl.textContent = initialMeta.filename;
        titleWrap.appendChild(filenameEl);
    }

    const actions = document.createElement('div');
    actions.className = 'code-block-actions';

    const linesBtn = document.createElement('button');
    linesBtn.type = 'button';
    linesBtn.className = 'code-action-btn lines-code-btn';
    linesBtn.setAttribute('aria-pressed', 'false');
    linesBtn.setAttribute('aria-label', 'Toggle line numbers');
    linesBtn.textContent = 'Lines';
    let gutterEl = null;
    linesBtn.addEventListener('click', () => {
        const active = pre.classList.toggle('code-numbered');
        linesBtn.setAttribute('aria-pressed', String(active));
        if (active) {
            const count = Math.max(1, (block.textContent || '').replace(/\n$/, '').split('\n').length);
            if (!gutterEl) {
                gutterEl = document.createElement('span');
                gutterEl.className = 'code-gutter';
                gutterEl.setAttribute('aria-hidden', 'true');
            }
            gutterEl.textContent = Array.from({ length: count }, (_, i) => i + 1).join('\n');
            if (!gutterEl.parentElement) pre.insertBefore(gutterEl, block);
        } else if (gutterEl && gutterEl.parentElement) {
            gutterEl.remove();
        }
    });

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'code-action-btn download-code-btn';
    dlBtn.setAttribute('aria-label', 'Download code file');
    dlBtn.textContent = 'Save';
    let cachedFilename = initialMeta.filename;
    dlBtn.addEventListener('click', () => {
        const rawLang = detectRawLanguage(block);
        const ext = LANG_EXT_MAP[rawLang] || 'txt';
        const meta = deriveCodeFilename(block, rawLang, ext);
        const filename = meta.explicit ? meta.filename : cachedFilename;
        const blob = new Blob([block.textContent || ''], { type: 'text/plain;charset=utf-8' });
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

    const wrapBtn = document.createElement('button');
    wrapBtn.type = 'button';
    wrapBtn.className = 'code-action-btn';
    wrapBtn.setAttribute('aria-pressed', 'false');
    wrapBtn.setAttribute('aria-label', 'Toggle line wrapping');
    wrapBtn.textContent = 'Wrap';
    wrapBtn.addEventListener('click', () => {
        const wrapped = pre.classList.toggle('code-wrap');
        wrapBtn.setAttribute('aria-pressed', String(wrapped));
    });

    const attachPreviewIfEligible = () => {
        const rawLang = detectRawLanguage(block);
        if (!['html', 'htm', 'svg'].includes(rawLang) || actions.querySelector('.preview-code-btn')) return;
        const previewBtn = document.createElement('button');
        previewBtn.type = 'button';
        previewBtn.className = 'code-action-btn preview-code-btn';
        previewBtn.setAttribute('aria-pressed', 'false');
        previewBtn.setAttribute('aria-label', 'Toggle static preview');
        previewBtn.textContent = 'Preview';
        let frame = null;
        previewBtn.addEventListener('click', () => {
            if (frame) {
                frame.remove();
                frame = null;
                previewBtn.setAttribute('aria-pressed', 'false');
                previewBtn.textContent = 'Preview';
                return;
            }
            frame = document.createElement('iframe');
            frame.className = 'code-preview-frame';
            // Strict sandbox: no allow-scripts, no allow-same-origin — static HTML/SVG only.
            frame.setAttribute('sandbox', '');
            frame.setAttribute('title', 'Static code preview');
            frame.srcdoc = buildStaticPreviewDoc(block.textContent || '', rawLang);
            pre.appendChild(frame);
            previewBtn.setAttribute('aria-pressed', 'true');
            previewBtn.textContent = 'Code';
        });
        actions.insertBefore(previewBtn, wrapBtn);
    };

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'copy-code-btn';
    copyBtn.setAttribute('aria-label', 'Copy code');
    copyBtn.innerHTML = '<svg class="w-3.5 h-3.5" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M7 3.5A1.5 1.5 0 018.5 2h5A1.5 1.5 0 0115 3.5v5a1.5 1.5 0 01-1.5 1.5h-5A1.5 1.5 0 017 8.5v-5z"/><path d="M5 6.5A1.5 1.5 0 003.5 8v5A1.5 1.5 0 005 14.5h5a1.5 1.5 0 001.5-1.5v-1h-1.5v1h-5v-5h1V6.5H5z"/></svg><span>Copy</span>';
    copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(block.textContent)
            .then(() => flashCopiedState(copyBtn, 'w-3.5 h-3.5'))
            .catch(() => showToast('Failed to copy code', 'error'));
    });

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'code-action-btn open-artifact-btn';
    openBtn.setAttribute('aria-label', 'Open in workspace panel');
    openBtn.textContent = 'Open';
    openBtn.addEventListener('click', () => {
        const rawLang = detectRawLanguage(block);
        const ext = LANG_EXT_MAP[rawLang] || 'txt';
        const meta = deriveCodeFilename(block, rawLang, ext);
        openArtifactDrawer({
            code: block.textContent || '',
            rawLang,
            label: detectLanguage(block) || 'Code',
            filename: meta.explicit ? meta.filename : cachedFilename,
            tab: 'code',
            triggerEl: openBtn,
        });
    });

    actions.appendChild(linesBtn);
    actions.appendChild(wrapBtn);
    actions.appendChild(openBtn);
    actions.appendChild(dlBtn);
    actions.appendChild(copyBtn);
    attachPreviewIfEligible();
    header.appendChild(titleWrap);
    header.appendChild(actions);
    pre.insertBefore(header, block);

    loadHighlightJs().then(() => {
        const better = detectLanguage(block);
        if (better && better !== lang.textContent) lang.textContent = better;
        attachPreviewIfEligible();
    });
};

// 2.4.6 (motion): copy feedback morphs the button itself to a check for ~1.2s
// (inline, at the pointer) — the code-block button used to swap only its text
// ("Copied!") and the message-copy button gave toast-only feedback.
const copyCheckSvg = (size) => `<svg class="${size} text-ok" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.052-.143z" clip-rule="evenodd"/></svg>`;
const copyRestoreHtml = new WeakMap();
const copyFlashTimers = new WeakMap();
const flashCopiedState = (btn, size = 'w-4 h-4') => {
    if (!btn) return;
    if (!copyRestoreHtml.has(btn)) copyRestoreHtml.set(btn, btn.innerHTML);
    btn.innerHTML = copyCheckSvg(size);
    clearTimeout(copyFlashTimers.get(btn));
    copyFlashTimers.set(btn, setTimeout(() => {
        btn.innerHTML = copyRestoreHtml.get(btn);
    }, 1200));
};

export const loadUserChatsFromFirestore = async (userId) => {
    const chatsCollectionRef = state.db.collection('users').doc(userId).collection('chats');
    try {
        // 2.4.12 (PC stuck at splash): a blocked/unreachable
        // Firestore (adblocker filtering *.googleapis.com, captive portal)
        // leaves get() pending forever — enterApp never settles and the splash
        // never lifts. Cap the read so the app always reaches a usable state.
        let loadTimer;
        const timeoutPromise = new Promise((_, reject) => {
            loadTimer = setTimeout(() => reject(new Error('Firestore load timed out')), 6000);
        });
        const snapshot = await Promise.race([
            chatsCollectionRef.orderBy('id', 'desc').get(),
            timeoutPromise,
        ]).finally(() => clearTimeout(loadTimer));
        if (snapshot.empty) {
            console.log("No chats found for user, creating a new one.");
            return false; // Signal that we need to create a new chat
        }

        const remoteChats = {};
        snapshot.forEach(doc => {
            remoteChats[doc.id] = doc.data();
        });
        state.chats = remoteChats; // Overwrite local chats with cloud data
        return true; // Signal that chats were loaded successfully

    } catch (error) {
        console.error("Error loading chats from Firestore:", error);
        // Handle error, maybe show a notification to the user
                        dom.chatList.innerHTML = `<div class="p-4 text-sm text-danger">Could not load chats.</div>`;
        return false;
    }
};

export const renameChat = async (chatId, newName) => {
    // Stop any title-generating animation that might be running
    if (state.titleAnimationInterval) {
        clearInterval(state.titleAnimationInterval);
        state.titleAnimationInterval = null;
    }
    const currentUser = state.auth.currentUser;
    const trimmedName = newName.trim();
    if (!state.chats[chatId] || !trimmedName || !currentUser) return;

    // 1. Update the local state first
    state.chats[chatId].name = trimmedName;

    // 2. Update Firestore in the background
    const chatDocRef = state.db.collection('users').doc(currentUser.uid).collection('chats').doc(chatId);
    chatDocRef.update({ name: trimmedName }).catch(err => console.error("Failed to rename chat in DB", err));

    // 3. Refresh sidebar + header text in place without wiping open drawers/highlighting.
    renderChatList(dom.searchChats?.value || '');
    if (String(chatId) === String(state.activeChatId) && dom.headerChatTitle) {
        dom.headerChatTitle.textContent = trimmedName;
    }
};

export const exportChatMarkdown = (chatId) => {
    if (!state.chats[chatId]) return;
    const chat = state.chats[chatId];
    const lines = [];
    lines.push(`# ${chat.name}`, '');
    lines.push(`_Exported from ABot on ${new Date().toLocaleString()}_`, '', '---', '');
    (chat.messages || []).forEach((msg) => {
        if (msg.isError) return;
        const modelLabel = msg.role === 'assistant'
            ? (MODEL_CONFIG[msg.model]?.name || ((isCustomOpenRouterModel(msg.model) || isCustomEndpointModel(msg.model)) ? formatCustomModelName(stripCustomEndpointPrefix(msg.model)) : (msg.model || 'AI')))
            : null;
        lines.push(msg.role === 'user' ? '### You' : `### ${modelLabel}`, '');
        if (msg.role === 'assistant' && msg.thinking) {
            lines.push('<details><summary>Thought process</summary>', '', String(msg.thinking).trim(), '', '</details>', '');
        }
        const cleaned = msg.role === 'assistant' ? splitInlineThinkTags(msg.content).cleanContent : msg.content;
        lines.push(cleaned || '', '');
        if (msg.role === 'assistant' && Array.isArray(msg.sources) && msg.sources.length) {
            lines.push('**Sources:**');
            msg.sources.forEach((s, i) => {
                const u = safeSourceUrl(s?.url);
                if (u) lines.push(`${i + 1}. [${s.title || u.hostname}](${u.href})`);
            });
            lines.push('');
        }
        lines.push('---', '');
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = chat.name.replace(/[^a-z0-9]/gi, '_').toLowerCase();
    a.download = `abot_chat_${safeName}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Chat exported as Markdown!');
};

export const exportChatHtml = (chatId) => {
    const chat = state.chats[chatId];
    if (!chat) return;
    const bodyRows = (chat.messages || []).map((msg) => {
        if (msg.isError) return '';
        const isUser = msg.role === 'user';
        const label = isUser ? 'You' : (MODEL_CONFIG[msg.model]?.name || ((isCustomOpenRouterModel(msg.model) || isCustomEndpointModel(msg.model)) ? formatCustomModelName(stripCustomEndpointPrefix(msg.model)) : (msg.model || 'AI')));
        const cleaned = isUser ? escapeHtmlStr(msg.content) : renderMarkdownDual(splitInlineThinkTags(msg.content).cleanContent);
        const thinkingHtml = !isUser && msg.thinking
            ? `<details class="think"><summary>Thought process</summary><div>${renderMarkdownDual(String(msg.thinking))}</div></details>`
            : '';
        const sources = !isUser && Array.isArray(msg.sources)
            ? msg.sources.map((s) => ({ title: s?.title, url: safeSourceUrl(s?.url)?.href })).filter((s) => s.url)
            : [];
        const sourcesHtml = sources.length
            ? `<div class="sources"><strong>Sources:</strong><ul>${sources.map((s) => `<li><a href="${escapeHtmlStr(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtmlStr(s.title || s.url)}</a></li>`).join('')}</ul></div>`
            : '';
        return `<article class="msg ${isUser ? 'user' : 'ai'}"><header>${escapeHtmlStr(label)}</header>${thinkingHtml}<div class="body">${cleaned}</div>${sourcesHtml}</article>`;
    }).join('\n');
    const title = escapeHtmlStr(chat.name || 'ABot Chat');
    const exportedAt = escapeHtmlStr(new Date().toLocaleString());
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} — ABot</title><style>:root{--bg:#f7f6f3;--ink:#16130f;--muted:#686058;--card:#efece6;--accent:#7d1f3d;--line:#dbd6cd}@media (prefers-color-scheme:dark){:root{--bg:#141210;--ink:#f5f2ec;--muted:#a8a096;--card:#1f1c19;--accent:#e08a9e;--line:#322e29}}*{box-sizing:border-box}body{margin:0;padding:2rem 1rem;background:var(--bg);color:var(--ink);font:15px/1.65 system-ui,-apple-system,sans-serif}main{max-width:760px;margin:0 auto}h1{font-size:1.5rem;margin:0 0 .25rem}.meta{color:var(--muted);font-size:.82rem;margin-bottom:1.5rem;padding-bottom:1rem;border-bottom:1px solid var(--line)}.msg{margin:1.25rem 0;padding:1rem 1.15rem;border-radius:14px;border:1px solid var(--line);background:var(--card)}.msg.ai{background:transparent;border-color:transparent;padding-inline:0}.msg header{font-size:.75rem;font-weight:700;letter-spacing:.03em;text-transform:uppercase;color:var(--accent);margin-bottom:.45rem}.msg.user .body{white-space:pre-wrap}pre{overflow:auto;padding:.85rem;border-radius:10px;background:var(--card);border:1px solid var(--line)}code{font-family:ui-monospace,Consolas,monospace;font-size:.88em}a{color:var(--accent)}details.think{margin:.4rem 0 .8rem;padding:.5rem .75rem;border-left:2px solid var(--line);color:var(--muted);font-size:.9rem}.sources{margin-top:.75rem;font-size:.85rem;color:var(--muted)}@media print{body{padding:0;background:#fff;color:#000}.msg{break-inside:avoid}}</style></head><body><main><h1>${title}</h1><div class="meta">Exported from ABot · ${exportedAt}</div>${bodyRows}</main></body></html>`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = (chat.name || 'chat').replace(/[^a-z0-9]/gi, '_').toLowerCase();
    a.download = `abot_chat_${safeName}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Chat exported as HTML!');
};

export const exportChat = (chatId) => {
    if (!state.chats[chatId]) return;
    const chat = state.chats[chatId];
    const jsonString = JSON.stringify(chat, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = chat.name.replace(/[^a-z0-9]/gi, '_').toLowerCase();
                    a.download = `abot_chat_${safeName}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("Chat exported successfully!");
};

export const exportChatVault = async (chatId, passphrase) => {
    if (!state.chats[chatId]) return;
    const chat = state.chats[chatId];
    const secret = passphrase !== undefined
        ? passphrase
        : await requestVaultPassphrase({
            mode: 'export',
            title: 'Export Encrypted Vault',
            description: `Encrypt "${chat.name}" locally before downloading.`,
        });
    if (!secret || !secret.trim()) {
        if (passphrase === undefined) showToast('Vault export cancelled.', 'info');
        return;
    }
    try {
        const vaultJson = await encryptVaultDual(chat, secret);
        const blob = new Blob([vaultJson], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const safeName = chat.name.replace(/[^a-z0-9]/gi, '_').toLowerCase();
        a.download = `abot_vault_${safeName}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast('Encrypted vault exported successfully!');
    } catch (err) {
        console.error('Vault export error:', err);
        showToast('Vault export failed.', 'error');
    }
};

export const exportAllChatsVault = async (passphrase) => {
    const allChats = Object.values(state.chats || {});
    if (!allChats.length) {
        showToast('No chats to back up yet.', 'info');
        return;
    }
    const secret = passphrase !== undefined
        ? passphrase
        : await requestVaultPassphrase({
            mode: 'export',
            title: 'Backup All Chats (Vault)',
            description: `Encrypt all ${allChats.length} chat${allChats.length === 1 ? '' : 's'} into one zero-knowledge backup file.`,
        });
    if (!secret || !secret.trim()) {
        if (passphrase === undefined) showToast('Vault backup cancelled.', 'info');
        return;
    }
    try {
        const bundle = { format: 'abot-vault-bundle-v1', exportedAt: Date.now(), chats: allChats };
        const vaultJson = await encryptVaultDual(bundle, secret);
        const blob = new Blob([vaultJson], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const dateTag = new Date().toISOString().slice(0, 10);
        a.download = `abot_all_chats_${dateTag}.vault.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(`Backed up ${allChats.length} chats into encrypted vault!`);
    } catch (err) {
        console.error('All-chats vault export error:', err);
        showToast('Vault backup failed.', 'error');
    }
};

const sanitizeImportedMessages = (rawMsgs) => {
    if (!Array.isArray(rawMsgs)) return [];
    const allowedRoles = new Set(['user', 'assistant', 'system']);
    return rawMsgs
        .filter((m) => m && typeof m === 'object' && allowedRoles.has(m.role) && typeof m.content === 'string')
        .slice(0, 500)
        .map((m) => {
            const clean = {
                role: m.role,
                content: m.content.slice(0, 64000),
            };
            if (typeof m.model === 'string' && MODEL_CONFIG[m.model]) clean.model = m.model;
            if (Number.isFinite(Number(m.ts))) clean.ts = Number(m.ts);
            if (typeof m.thinking === 'string') clean.thinking = m.thinking.slice(0, 64000);
            if (typeof m.searched === 'boolean') clean.searched = m.searched;
            if (typeof m.isError === 'boolean') clean.isError = m.isError;
            if (Number.isFinite(Number(m.thinkingDurationSec))) clean.thinkingDurationSec = Number(m.thinkingDurationSec);
            if (Number.isFinite(Number(m.searchDurationSec))) clean.searchDurationSec = Number(m.searchDurationSec);
            if (Array.isArray(m.searchQueries)) {
                clean.searchQueries = m.searchQueries.filter((q) => typeof q === 'string').slice(0, 12).map((q) => q.slice(0, 200));
            }
            if (Array.isArray(m.sources)) {
                clean.sources = m.sources
                    .map((s) => {
                        const u = safeSourceUrl(s?.url);
                        if (!u) return null;
                        return { title: String(s?.title || u.hostname).slice(0, 140), url: u.href, snippet: String(s?.snippet || '').slice(0, 320) };
                    })
                    .filter(Boolean)
                    .slice(0, 20);
            }
            return clean;
        });
};

const sanitizeImportedChat = (item, newChatId) => {
    const clean = {
        id: newChatId,
        name: String(item.name || 'Imported Chat').trim().slice(0, 200) || 'Imported Chat',
        model: (typeof item.model === 'string' && MODEL_CONFIG[item.model]) ? item.model : Object.keys(MODEL_CONFIG)[0],
        systemPrompt: String(resolveSystemPrompt(item.systemPrompt)).slice(0, 16000),
        messages: sanitizeImportedMessages(item.messages),
        pinned: !!item.pinned,
    };
    if (typeof item.folder === 'string' && item.folder.trim()) {
        clean.folder = item.folder.trim().slice(0, 40);
    }
    if (Array.isArray(item.tags)) {
        const tags = [...new Set(item.tags.filter((t) => typeof t === 'string').map((t) => t.trim().slice(0, 24)).filter(Boolean))].slice(0, 8);
        if (tags.length) clean.tags = tags;
    }
    return clean;
};

export const importChat = (file) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
        const currentUser = state.auth.currentUser;
        if (!currentUser) {
            showToast("You must be logged in to import chats.", "error");
            return;
        }

        try {
            let imported = JSON.parse(e.target.result);
            if (imported && (imported.format === 'abot-vault-v1' || imported.format === 'abot-vault-v2') && imported.encrypted) {
                const passphrase = await requestVaultPassphrase({
                    mode: 'decrypt',
                    title: 'Decrypt Vault Backup',
                    description: 'Enter the passphrase used to lock this vault file.',
                });
                if (!passphrase) {
                    showToast('Import cancelled (passphrase required).', 'info');
                    return;
                }
                imported = await decryptVaultDual(e.target.result, passphrase);
            }
            if (imported && imported.format === 'abot-vault-bundle-v1' && Array.isArray(imported.chats)) {
                let count = 0;
                let lastId = null;
                for (const item of imported.chats) {
                    if (!item || !item.name || !Array.isArray(item.messages)) continue;
                    const newChatId = String(Date.now() + count);
                    const newChatData = sanitizeImportedChat(item, newChatId);
                    await state.db.collection('users').doc(currentUser.uid).collection('chats').doc(newChatId).set(newChatData);
                    state.chats[newChatId] = newChatData;
                    lastId = newChatId;
                    count += 1;
                }
                if (count > 0 && lastId) {
                    switchChat(lastId);
                    showToast(`Imported ${count} chat${count === 1 ? '' : 's'} from vault!`);
                } else {
                    showToast('Vault bundle contained no valid chats.', 'error');
                }
                return;
            }
            if (imported && imported.name && Array.isArray(imported.messages)) {
                const newChatId = String(Date.now());
                const newChatData = sanitizeImportedChat(imported, newChatId);

                await state.db.collection('users').doc(currentUser.uid).collection('chats').doc(newChatId).set(newChatData);

                state.chats[newChatId] = newChatData;
                switchChat(newChatId);
                showToast("Chat imported successfully!");

            } else {
                showToast('Invalid chat file format.', 'error');
            }
        } catch (err) {
            console.error("Import error:", err);
            showToast('Could not decrypt or parse chat file.', 'error');
        }
    };
    reader.readAsText(file);
};

export const deleteChat = (chatId) => {
    const chat = state.chats[chatId];
    if (!chat) return;

    // 1. Configure Modal Text
    dom.deleteModal.querySelector('#modal-title').textContent = "Confirm Deletion";
    dom.deleteModalBody.textContent = 'Are you sure you want to delete the chat: "';
    const strong = document.createElement('strong');
    strong.className = 'font-medium text-ink';
    strong.textContent = chat.name;
    dom.deleteModalBody.appendChild(strong);
    dom.deleteModalBody.appendChild(document.createTextNode('"? This action cannot be undone.'));

    // 2. Configure Button
    const confirmBtn = dom.deleteConfirmBtn;
    confirmBtn.textContent = "Delete";
    // 2.6.10: destructive actions use the danger token, which is deliberately
    // outside the wine accent family (orange-red) so a delete never reads
    // "on-brand". White label on #c2410c is 5.2:1.
    confirmBtn.classList.remove('bg-indigo-600', 'hover:bg-indigo-700', 'bg-coral', 'hover:bg-coral-active', 'text-canvas');
    confirmBtn.classList.add('bg-danger', 'hover:bg-danger/90', 'text-white');
    confirmBtn.dataset.action = 'delete';
    confirmBtn.dataset.chatId = chatId;

    // 3. Show Modal
    dom.deleteModal.classList.remove('hidden');
    setTimeout(() => {
        dom.deletePanel.style.opacity = '1';
        dom.deletePanel.style.transform = 'scale(1)';
        dom.deleteConfirmBtn.focus(); // Set focus
    }, 10);
};

// 2.4.6 (motion): every render rebuilds the whole list, so a plain CSS
// animation would replay for all rows — only chats never rendered before
// get .chat-item-enter (a genuinely new row enters softly once).
const renderedChatIds = new Set();
let chatListPainted = false;

const DRAFTS_KEY = 'abot-drafts-v1';
const readDraftMap = () => {
    try { return JSON.parse(localStorage.getItem(DRAFTS_KEY) || '{}') || {}; } catch { return {}; }
};
export const saveChatDraft = (chatId, text) => {
    if (!chatId) return;
    try {
        const map = readDraftMap();
        if (text && text.trim()) map[String(chatId)] = text;
        else delete map[String(chatId)];
        localStorage.setItem(DRAFTS_KEY, JSON.stringify(map));
    } catch { }
};
export const loadChatDraft = (chatId) => {
    if (!chatId) return '';
    const map = readDraftMap();
    return typeof map[String(chatId)] === 'string' ? map[String(chatId)] : '';
};

export const togglePinChat = async (chatId) => {
    const chat = state.chats[chatId];
    const currentUser = state.auth.currentUser;
    if (!chat || !currentUser) return;
    const nextPinned = !chat.pinned;
    chat.pinned = nextPinned;
    renderChatList(dom.searchChats?.value || '');
    try {
        await state.db.collection('users').doc(currentUser.uid).collection('chats').doc(String(chatId)).update({ pinned: nextPinned });
        showToast(nextPinned ? 'Chat pinned' : 'Chat unpinned', 'info');
    } catch (err) {
        console.error('Failed to update pin state:', err);
        chat.pinned = !nextPinned;
        renderChatList(dom.searchChats?.value || '');
        showToast('Could not update pin state.', 'error');
    }
};

const getChatGroupLabel = (chat) => {
    if (chat.pinned) return 'Pinned';
    const ts = Number(chat.id);
    if (!Number.isFinite(ts) || ts <= 0) return 'Older';
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startYesterday = startToday - 86400000;
    const startWeek = startToday - 6 * 86400000;
    if (ts >= startToday) return 'Today';
    if (ts >= startYesterday) return 'Yesterday';
    if (ts >= startWeek) return 'Last 7 days';
    return 'Older';
};

let activeFolderFilter = '';
let bulkSelectMode = false;
const selectedChatIds = new Set();

export const setActiveFolderFilter = (folder) => {
    activeFolderFilter = String(folder || '');
    renderChatList(dom.searchChats?.value || '');
};

export const setBulkSelectMode = (enabled) => {
    bulkSelectMode = !!enabled;
    if (!bulkSelectMode) selectedChatIds.clear();
    renderChatList(dom.searchChats?.value || '');
};

export const isBulkSelectMode = () => bulkSelectMode;

export const getSelectedChatIds = () => [...selectedChatIds];

export const setChatFolder = async (chatId, rawFolder) => {
    const chat = state.chats[chatId];
    const currentUser = state.auth.currentUser;
    if (!chat || !currentUser) return;
    const clean = String(rawFolder || '').trim().slice(0, 40);
    chat.folder = clean;
    renderChatList(dom.searchChats?.value || '');
    try {
        await state.db.collection('users').doc(currentUser.uid).collection('chats').doc(String(chatId)).update({ folder: clean });
        showToast(clean ? `Moved to "${clean}"` : 'Removed from folder', 'info');
    } catch (err) {
        console.error('Failed to update chat folder:', err);
        showToast('Could not update folder.', 'error');
    }
};

export const exportSelectedChatsVault = async () => {
    const ids = [...selectedChatIds].filter((id) => state.chats[id]);
    if (!ids.length) {
        showToast('Select at least one chat first.', 'info');
        return;
    }
    const chosen = ids.map((id) => state.chats[id]);
    const secret = await requestVaultPassphrase({
        mode: 'export',
        title: `Export ${chosen.length} Selected Chat${chosen.length === 1 ? '' : 's'}`,
        description: 'Encrypt the selected chats into one zero-knowledge vault file.',
    });
    if (!secret || !secret.trim()) {
        showToast('Vault export cancelled.', 'info');
        return;
    }
    try {
        const bundle = { format: 'abot-vault-bundle-v1', exportedAt: Date.now(), chats: chosen };
        const vaultJson = await encryptVaultDual(bundle, secret);
        const blob = new Blob([vaultJson], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const dateTag = new Date().toISOString().slice(0, 10);
        a.download = `abot_selected_${chosen.length}_${dateTag}.vault.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(`Exported ${chosen.length} chats into encrypted vault!`);
        setBulkSelectMode(false);
    } catch (err) {
        console.error('Selected vault export error:', err);
        showToast('Vault export failed.', 'error');
    }
};

export const clearSelectedChats = () => {
    selectedChatIds.clear();
    renderChatList(dom.searchChats?.value || '');
};

const syncBulkActionBar = () => {
    const bar = document.getElementById('bulkActionBar');
    const countEl = document.getElementById('bulkSelectedCount');
    const toggleBtn = document.getElementById('bulkSelectBtn');
    const vaultBtn = document.getElementById('bulkExportVaultBtn');
    const delBtn = document.getElementById('bulkDeleteBtn');
    const count = selectedChatIds.size;
    if (toggleBtn) {
        toggleBtn.setAttribute('aria-pressed', String(bulkSelectMode));
        toggleBtn.textContent = bulkSelectMode ? 'Deselect' : 'Select';
        toggleBtn.setAttribute('aria-label', bulkSelectMode ? (count > 0 ? 'Deselect all chats' : 'Exit select mode') : 'Select multiple chats');
    }
    if (vaultBtn) vaultBtn.disabled = count === 0;
    if (delBtn) delBtn.disabled = count === 0;
    if (!bar) return;
    bar.classList.toggle('hidden', !bulkSelectMode);
    if (countEl) countEl.textContent = `${count} selected`;
};

const renderFolderFilterBar = () => {
    const bar = document.getElementById('folderFilterBar');
    if (!bar) return;
    const folders = [...new Set(Object.values(state.chats).map((c) => String(c.folder || '').trim()).filter(Boolean))].sort();
    if (!folders.length) {
        activeFolderFilter = '';
        bar.innerHTML = '';
        bar.classList.add('hidden');
        return;
    }
    if (activeFolderFilter && !folders.includes(activeFolderFilter)) activeFolderFilter = '';
    bar.classList.remove('hidden');
    bar.innerHTML = '';
    const mkChip = (label, value) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const isActive = activeFolderFilter === value;
        btn.className = `folder-chip${isActive ? ' folder-chip-active' : ''}`;
        btn.setAttribute('aria-pressed', String(isActive));
        btn.textContent = label;
        btn.addEventListener('click', () => setActiveFolderFilter(value));
        return btn;
    };
    bar.appendChild(mkChip('All', ''));
    folders.forEach((f) => bar.appendChild(mkChip(f, f)));
};

export const renderChatList = (searchTerm = '') => {
    renderFolderFilterBar();
    syncBulkActionBar();
    dom.chatList.innerHTML = '';
    const isFirstPaint = !chatListPainted;
    chatListPainted = true;
    const trimmed = searchTerm.trim().toLowerCase();
    const filteredChats = Object.values(state.chats)
        .filter((chat) => {
            if (activeFolderFilter && String(chat.folder || '').trim() !== activeFolderFilter) return false;
            return (chat.name || '').toLowerCase().includes(trimmed);
        })
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (Number(b.id) - Number(a.id)) || String(b.id).localeCompare(String(a.id)));

    let lastGroup = null;
    filteredChats.forEach(chat => {
        if (!trimmed) {
            const group = getChatGroupLabel(chat);
            if (group !== lastGroup) {
                const heading = document.createElement('div');
                heading.className = 'sidebar-group-heading';
                heading.textContent = group;
                dom.chatList.appendChild(heading);
                lastGroup = group;
            }
        }
        const chatKey = String(chat.id);
        const safeChatKey = escapeHtmlStr(chatKey);
        const isNewRow = !isFirstPaint && !renderedChatIds.has(chatKey);
        renderedChatIds.add(chatKey);
        const pinLabel = chat.pinned ? 'Unpin' : 'Pin';
        const folderBadge = chat.folder && !activeFolderFilter
            ? `<span class="chat-folder-badge">${escapeHtmlStr(chat.folder)}</span>`
            : '';
        const checkedAttr = selectedChatIds.has(chatKey) ? ' checked' : '';
        const chatItemContainer = document.createElement('div');
        chatItemContainer.className = `relative chat-list-item group ${String(chat.id) === String(state.activeChatId) ? 'active' : ''}${isNewRow ? ' chat-item-enter' : ''}`;
        chatItemContainer.innerHTML = `<div class="flex items-center justify-between w-full rounded-xl ${String(chat.id) === String(state.activeChatId) ? '' : 'text-body hover:bg-card/70'}">${bulkSelectMode ? `<label class="pl-2.5 pr-1 flex items-center cursor-pointer"><input type="checkbox" class="bulk-chat-cb accent-coral w-4 h-4 rounded" aria-label="Select chat"${checkedAttr}></label>` : ''}<a href="#" class="flex-1 flex items-center gap-1.5 px-3 py-2.5 text-sm truncate min-w-0" data-chat-id="${safeChatKey}">${chat.pinned ? '<svg class="w-3 h-3 text-coral flex-shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z"/></svg>' : ''}<span class="chat-name-span truncate"></span>${folderBadge}</a><input type="text" class="chat-rename-input hidden flex-1 mx-2 p-1 text-sm bg-surface dark:bg-card rounded" value=""><button type="button" class="chat-options-btn p-2 mr-1 rounded-lg hover:bg-card transition-colors${bulkSelectMode ? ' hidden' : ''}" aria-label="Chat options" aria-haspopup="menu" aria-expanded="false" data-tooltip="Chat options" data-tooltip-pos="bottom-right"><svg class="w-4 h-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor"><path d="M10 6a2 2 0 110-4 2 2 0 010 4zM10 12a2 2 0 110-4 2 2 0 010 4zM10 18a2 2 0 110-4 2 2 0 010 4z" /></svg></button></div><div role="menu" aria-label="Chat options" class="absolute right-0 top-full mt-1 w-40 bg-canvas dark:bg-card border border-hairline rounded-xl shadow-lift z-10 hidden chat-options-menu overflow-hidden"><button type="button" role="menuitem" class="pin-chat-btn w-full text-left px-3 py-2 text-sm hover:bg-card">${pinLabel}</button><button type="button" role="menuitem" class="rename-chat-btn w-full text-left px-3 py-2 text-sm hover:bg-card">Rename</button><button type="button" role="menuitem" class="folder-chat-btn w-full text-left px-3 py-2 text-sm hover:bg-card">Set folder</button><button type="button" role="menuitem" class="export-chat-btn w-full text-left px-3 py-2 text-sm hover:bg-card">Export chat</button><button type="button" role="menuitem" class="export-vault-btn w-full text-left px-3 py-2 text-sm hover:bg-card">Export Vault</button><button type="button" role="menuitem" class="delete-chat-btn w-full text-left px-3 py-2 text-sm text-danger hover:bg-card">Delete</button></div>`;
        const nameSpan = chatItemContainer.querySelector('.chat-name-span');
        const renameInput = chatItemContainer.querySelector('.chat-rename-input');
        nameSpan.textContent = chat.name;
        renameInput.value = chat.name;
        const cb = chatItemContainer.querySelector('.bulk-chat-cb');
        if (cb) {
            cb.addEventListener('change', (e) => {
                e.stopPropagation();
                if (cb.checked) selectedChatIds.add(chatKey);
                else selectedChatIds.delete(chatKey);
                syncBulkActionBar();
            });
        }
        const saveRename = () => { renameChat(chat.id, renameInput.value); };
        renameInput.addEventListener('keydown', e => { if (e.key === 'Enter') { saveRename(); renameInput.blur(); } else if (e.key === 'Escape') { renameInput.blur(); } });
        renameInput.addEventListener('blur', () => { nameSpan.classList.remove('hidden'); renameInput.classList.add('hidden'); renderChatList(dom.searchChats.value); });
        chatItemContainer.querySelector('a').addEventListener('click', e => {
            e.preventDefault();
            if (bulkSelectMode && cb) {
                cb.checked = !cb.checked;
                cb.dispatchEvent(new Event('change'));
                return;
            }
            switchChat(chat.id);
        });
        const optionsBtn = chatItemContainer.querySelector('.chat-options-btn');
        const optionsMenu = chatItemContainer.querySelector('.chat-options-menu');
        const optionsItems = [...optionsMenu.querySelectorAll('button')];
        const setOptionsMenuOpen = (open) => {
            optionsMenu.classList.toggle('hidden', !open);
            optionsBtn.setAttribute('aria-expanded', String(open));
        };
        const closeOtherOptionsMenus = () => {
            document.querySelectorAll('.chat-options-menu').forEach((m) => {
                if (m === optionsMenu) return;
                m.classList.add('hidden');
                m.closest('.chat-list-item')?.querySelector('.chat-options-btn')?.setAttribute('aria-expanded', 'false');
            });
        };
        optionsBtn.addEventListener('click', e => {
            e.stopPropagation();
            tick();
            closeOtherOptionsMenus();
            setOptionsMenuOpen(optionsMenu.classList.contains('hidden'));
        });
        optionsBtn.addEventListener('keydown', e => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            e.stopPropagation();
            closeOtherOptionsMenus();
            setOptionsMenuOpen(true);
            (e.key === 'ArrowDown' ? optionsItems[0] : optionsItems[optionsItems.length - 1]).focus();
        });
        optionsMenu.addEventListener('keydown', e => {
            if (e.key === 'Tab') { setOptionsMenuOpen(false); return; }
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            const i = optionsItems.indexOf(document.activeElement);
            const next = e.key === 'ArrowDown'
                ? (i + 1 + optionsItems.length) % optionsItems.length
                : (i - 1 + optionsItems.length) % optionsItems.length;
            optionsItems[next].focus();
        });
        chatItemContainer.querySelector('.pin-chat-btn').addEventListener('click', e => { e.stopPropagation(); tick(); setOptionsMenuOpen(false); togglePinChat(chat.id); });
        chatItemContainer.querySelector('.rename-chat-btn').addEventListener('click', e => { e.stopPropagation(); tick(); nameSpan.classList.add('hidden'); renameInput.classList.remove('hidden'); renameInput.focus(); renameInput.select(); setOptionsMenuOpen(false); });
        chatItemContainer.querySelector('.folder-chat-btn').addEventListener('click', e => { e.stopPropagation(); tick(); setOptionsMenuOpen(false); window.__abotOpenFolderModal?.(chat.id); });
        chatItemContainer.querySelector('.export-chat-btn').addEventListener('click', e => { e.stopPropagation(); tick(); exportChat(chat.id); setOptionsMenuOpen(false); });
        chatItemContainer.querySelector('.export-vault-btn').addEventListener('click', e => { e.stopPropagation(); tick(); exportChatVault(chat.id); setOptionsMenuOpen(false); });
        chatItemContainer.querySelector('.delete-chat-btn').addEventListener('click', e => { e.stopPropagation(); tick(); setOptionsMenuOpen(false); deleteChat(chat.id); });
        dom.chatList.appendChild(chatItemContainer);
    });
};

export function initMessageActions() {
// --- Message Action Helpers ---
// v1.0.6: per-message deletion was removed from the UI. Only
// the copy + edit helpers remain for user rows; AI rows keep copy/speak.
// 2.6.1: edit happens INLINE inside the user bubble — the old
// window.prompt() spawned a detached browser dialog, unlike every mainstream
// chat app. The bubble becomes a textarea; Enter saves, Shift+Enter breaks the
// line, Escape cancels. The saved text replaces the bubble in place, so the
// scroll position never jumps.
const finishInlineEdit = (container, bubble, text) => {
    const editor = container?.querySelector('.user-edit-wrap');
    if (!editor) return;
    const prose = document.createElement('div');
    prose.className = 'prose dark:prose-invert max-w-none whitespace-pre-wrap';
    prose.textContent = text;
    editor.replaceWith(prose);
    if (bubble) bubble.style.width = '';
    container.classList.remove('actions-open');
};

const startInlineEdit = (chatId, msgIndex, container) => {
    const chat = state.chats[chatId];
    const msg = chat?.messages?.[msgIndex];
    const bubble = container?.querySelector('.user-bubble');
    const prose = bubble?.querySelector('.prose');
    if (!msg || !bubble || !prose || container.querySelector('.user-edit-wrap')) return;

    const original = msg.content;
    const pill = container.querySelector('.user-actions-pill');
    // Freeze the bubble width while editing — an empty textarea would otherwise
    // collapse the bubble and make the row jump.
    const width = bubble.getBoundingClientRect().width;
    if (width > 0) bubble.style.width = `${Math.ceil(width)}px`;
    pill?.classList.add('hidden');

    const wrap = document.createElement('div');
    wrap.className = 'user-edit-wrap w-full';
    wrap.innerHTML = `
        <textarea class="user-edit-input w-full bg-transparent border-0 p-0 outline-none resize-none text-[15px] leading-relaxed text-ink" rows="1" aria-label="Edit your message"></textarea>
        <div class="flex items-center justify-end gap-2 mt-2">
            <button type="button" class="user-edit-cancel text-xs font-medium px-2.5 py-1 rounded-btn text-muted hover:text-ink transition-colors">Cancel</button>
            <button type="button" class="user-edit-save text-xs font-semibold px-3 py-1 rounded-btn bg-ink text-canvas hover:opacity-90 transition-opacity">Save</button>
        </div>`;
    const ta = wrap.querySelector('.user-edit-input');
    ta.value = original;
    prose.replaceWith(wrap);

    const grow = () => {
        ta.style.height = 'auto';
        ta.style.height = `${ta.scrollHeight}px`;
    };
    grow();
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(ta.value.length, ta.value.length);

    const restorePill = () => pill?.classList.remove('hidden');
    const cancel = () => { restorePill(); finishInlineEdit(container, bubble, original); };
    const save = () => {
        const value = ta.value.trim();
        if (!value) {
            showToast('Message cannot be empty.', 'info');
            ta.focus();
            return;
        }
        if (value === original) { cancel(); return; }
        const oldContent = msg.content;
        msg.content = value;
        restorePill();
        finishInlineEdit(container, bubble, value);
        state.db.collection('users').doc(state.auth.currentUser.uid).collection('chats').doc(chatId).update({ messages: chat.messages })
            .then(() => showToast("Message edited"))
            .catch(err => {
                console.error(err);
                msg.content = oldContent; // Revert in place, no re-render jump
                const proseNow = bubble.querySelector('.prose');
                if (proseNow) proseNow.textContent = oldContent;
                showToast("Failed to edit", "error");
            });
    };

    ta.addEventListener('input', grow);
    ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); }
        else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    });
    wrap.querySelector('.user-edit-save').addEventListener('click', save);
    wrap.querySelector('.user-edit-cancel').addEventListener('click', cancel);
};

window.editMessage = (chatId, msgIndex, container) => {
    if (!container) return;
    startInlineEdit(chatId, msgIndex, container);
};
}

export const syncStreamControlsForActiveChat = () => {
    const activeStream = state.activeChatId ? state.activeStreams?.[String(state.activeChatId)] : null;
    state.abortController = activeStream ? activeStream.abortController : null;
    state.isStreaming = !!activeStream;
    if (activeStream) {
        dom.stopBtn?.classList.remove('stop-hidden');
        if (dom.modelSelectorBtn) {
            dom.modelSelectorBtn.disabled = true;
            dom.modelSelectorBtn.classList.add('opacity-50', 'cursor-not-allowed');
        }
    } else {
        dom.stopBtn?.classList.add('stop-hidden');
        dom.jumpToLatest?.classList.add('hidden');
        dom.jumpToLatest?.classList.remove('flex', 'jump-enter');
        if (dom.modelSelectorBtn) {
            dom.modelSelectorBtn.disabled = false;
            dom.modelSelectorBtn.classList.remove('opacity-50', 'cursor-not-allowed');
        }
    }
};

export const switchChat = (chatId) => {
    const newChatId = String(chatId);
    if (state.activeChatId === newChatId) {
        closeSidebar();
        return;
    }
    if (state.activeChatId && dom.messageInput) {
        saveChatDraft(state.activeChatId, dom.messageInput.value);
    }
    stopSpeaking();
    if (state.titleAnimationInterval) {
        clearInterval(state.titleAnimationInterval);
        state.titleAnimationInterval = null;
    }
    state.activeChatId = newChatId;
    if (dom.messageInput) {
        const draft = loadChatDraft(newChatId);
        dom.messageInput.value = draft;
        dom.messageInput.style.height = 'auto';
        if (draft) dom.messageInput.style.height = `${dom.messageInput.scrollHeight}px`;
        setUnsentDraft(draft.trim().length > 0);
    }
    renderActiveChat();
    syncStreamControlsForActiveChat();
    renderChatList(dom.searchChats.value);
    updateComposerMeta();
    closeSidebar();
};

export const branchChatFrom = async (msgIndex) => {
    const currentUser = state.auth.currentUser;
    const sourceChat = state.activeChatId ? state.chats[state.activeChatId] : null;
    if (!currentUser || !sourceChat || !Array.isArray(sourceChat.messages)) return;
    const slice = sourceChat.messages.slice(0, msgIndex + 1);
    if (!slice.length) return;
    const newChatId = String(Date.now());
    const baseName = String(sourceChat.name || 'Chat').replace(/ \(fork\)$/, '');
    const forkedChat = {
        id: newChatId,
        name: `${baseName} (fork)`,
        model: sourceChat.model,
        systemPrompt: resolveSystemPrompt(sourceChat.systemPrompt),
        messages: slice.map((m) => ({ ...m })),
        pinned: false,
    };
    try {
        await state.db.collection('users').doc(currentUser.uid).collection('chats').doc(newChatId).set(forkedChat);
        state.chats[newChatId] = forkedChat;
        switchChat(newChatId);
        showToast('Branched into a new chat!');
    } catch (err) {
        console.error('Failed to branch chat:', err);
        showToast('Could not branch chat.', 'error');
    }
};

// 2.3.7: a chat counts as "untouched" while it has no messages —
// a pre-2.3.5 chat still holding only the seeded greeting counts too (see the
// legacy cleanup in renderActiveChat).
const LEGACY_GREETING = 'Hello! How can I assist you today?';
const isEmptyChat = (chat) => !chat || !chat.messages || chat.messages.length === 0
    || (chat.messages.length === 1 && chat.messages[0].role === 'assistant'
        && chat.messages[0].content === LEGACY_GREETING);

export const createNewChat = async () => {
    const currentUser = state.auth.currentUser;
    if (!currentUser) {
        console.error("Cannot create new chat: No user is signed in.");
        return;
    }

    // 2.3.7: tapping New Chat repeatedly (or while an untouched
    // chat already exists) must never pile up empty "New Chat" rows — stay on
    // the untouched chat you are on; otherwise reuse the newest untouched one.
    const activeChat = state.activeChatId ? state.chats[state.activeChatId] : null;
    if (activeChat && isEmptyChat(activeChat)) {
        closeSidebar();
        // 2.3.8: make the no-op visible — an info toast explains
        // why nothing new was created.
        showToast('You already have a new chat open.', 'info');
        return;
    }
    const untouched = Object.values(state.chats)
        .filter((c) => isEmptyChat(c))
        .sort((a, b) => Number(b.id) - Number(a.id))[0];
    if (untouched) {
        switchChat(untouched.id);
        showToast('Switched to your existing new chat.', 'info');
        return;
    }

    dom.newChatBtn.disabled = true;
    dom.newChatSpinner.classList.remove('hidden');

    try {
        const newChatId = String(Date.now());
        const newChatData = {
            id: newChatId,
            name: "New Chat",
            model: Object.keys(MODEL_CONFIG)[0],
            systemPrompt: DEFAULT_SYSTEM_PROMPT,
            messages: []
        };

        // Optimistic update so guest/first-login and New Chat feel instant.
        state.chats[newChatId] = newChatData;
        switchChat(newChatId);

        const saveOp = state.db.collection('users').doc(currentUser.uid).collection('chats').doc(newChatId).set(newChatData);
        Promise.resolve(saveOp).catch((error) => {
            console.error("Error creating new chat in Firestore:", error);
            showToast("Couldn't sync new chat yet — check connection.", "error");
        });

    } catch (error) {
        console.error("Error creating new chat in Firestore:", error);
        showToast("Error creating chat.", "error");
    } finally {
        dom.newChatBtn.disabled = false;
        dom.newChatSpinner.classList.add('hidden');
    }
};

// 2.2.4 (audit): trailing error cards get a Retry action. It replays the
// failed prompt through the regenerate path (pop the error + prompt, refill
// the composer, send again). Error cards deeper in the history must stay
// text-only — regenerate pops everything above the prompt, so retrying a
// stale error would silently drop every message sent after it.
const RETRY_BTN_HTML = `<button type="button" class="retry-btn inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-btn border border-danger/40 text-danger hover:bg-danger/10 transition-colors" aria-label="Retry" data-tooltip="Retry this message"><svg class="w-3.5 h-3.5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" /></svg>Retry</button>`;
const SWITCH_MODEL_BTN_HTML = `<button type="button" class="switch-model-btn inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-btn border border-hairline text-ink hover:border-coral/50 hover:text-coral transition-colors" aria-label="Switch model" data-tooltip="Try a different model">Switch model</button>`;
const ERROR_ACTIONS_HTML = `<div class="flex flex-wrap items-center gap-2 mt-3">${RETRY_BTN_HTML}${SWITCH_MODEL_BTN_HTML}</div>`;

// 2.4.9 : the per-message action buttons, hoisted to module
// scope so the static end-of-reply row reuses the exact same markup.
const COPY_BTN_HTML = `<button class="copy-message-btn p-1.5 rounded-md text-muted hover:text-ink transition-colors" data-tooltip="Copy" aria-label="Copy message"><svg class="w-4 h-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 0 1-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 0 1 1.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 0 0-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 0 1-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 0 0-3.375-3.375h-1.5a1.125 1.125 0 0 1-1.125-1.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H9.75" /></svg></button>`;

const SPEAK_BTN_HTML = `<button class="speak-btn p-1.5 rounded-md transition-colors hover:text-coral text-muted" aria-label="Read aloud" aria-pressed="false" data-tooltip="Read aloud"><svg class="w-4 h-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path d="M13 4.5c0-1.104-.806-2.03-1.886-2.03H11L9.66 5.33A2.5 2.5 0 017.5 6.5H5A2.5 2.5 0 002.5 9v6A2.5 2.5 0 005 17.5h2.5a2.5 2.5 0 012.16 1.17l1.34 2.83h.114C12.194 21.5 13 20.574 13 19.47v-14.97z"/><path d="M16.5 8.5a.75.75 0 011.06 0 5 5 0 010 7 .75.75 0 11-1.06-1.06 3.5 3.5 0 000-4.88.75.75 0 010-1.06z"/><path d="M19.09 5.5a.75.75 0 011.06 0 9 9 0 010 13 .75.75 0 11-1.06-1.06 7.5 7.5 0 000-10.88.75.75 0 010-1.06z"/></svg></button>`;

// 2.4.9 : the static end-of-reply row — copy · read aloud, no
// hover needed, shown only once a reply has finished (stream end, stop, or
// already-persisted history).
// 2.5.10: tooltips stay centered — the clip is fixed with side
// padding on the message area instead of moving the bubble.
const BRANCH_BTN_HTML = `<button type="button" class="branch-msg-btn p-1.5 rounded-md transition-colors hover:text-coral text-muted" aria-label="Fork chat from here" data-tooltip="Fork chat"><svg class="w-4 h-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.6" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 3v12m0 0a3 3 0 103 3m-3-3a3 3 0 10-3 3m15-15a3 3 0 11-6 0 3 3 0 016 0zm-3 3v3a3 3 0 01-3 3H9" /></svg></button>`;

const END_ACTIONS_HTML = `<div class="msg-actions-end flex items-center gap-0.5 mt-2">${COPY_BTN_HTML}${SPEAK_BTN_HTML}</div>`;

// 2.6.0: a short reply keeps copy · read-aloud only on its
// model header line — repeating them under the reply put two identical rows on
// screen at once (the header row is always visible on touch). Only replies long
// enough to have scrolled their header out of the way get the static end row.
const END_ACTIONS_MIN_CHARS = 240;
const replyNeedsEndActions = (text) => String(text || '').trim().length >= END_ACTIONS_MIN_CHARS;

// 2.4.9: bind the action buttons of one message container. Idempotent —
// buttons already wired are skipped, so it can run again when the static end
// row is appended after streaming. Copy works without an index; speak, edit
// and retry need the message's position in state.
// 2.4.10: one document-level closer for tap-revealed user action pills —
// tapping anything outside the bubble/pill dismisses the open row.
document.addEventListener('click', (e) => {
    if (e.target && typeof e.target.closest === 'function'
        && (e.target.closest('.user-bubble') || e.target.closest('.user-actions-pill'))) return;
    document.querySelectorAll('.message-container.actions-open').forEach((m) => m.classList.remove('actions-open'));
});

let activeSpeakMsgIndex = null;
const clearAllSpeakPressed = () => {
    document.querySelectorAll('.speak-btn[aria-pressed="true"]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
};

const wireMessageActions = (container, msgIndex) => {
    const hasIndex = typeof msgIndex === 'number';
    container.querySelectorAll('.copy-message-btn').forEach((btn) => {
        if (btn.dataset.wired) return;
        btn.dataset.wired = '1';
        btn.addEventListener('click', () => {
            const answerEl = container.querySelector('.content-span') || container.querySelector('.prose');
            const raw = answerEl ? answerEl.textContent : '';
            const textToCopy = raw.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
            navigator.clipboard.writeText(textToCopy).then(() => { showToast("Copied!"); flashCopiedState(btn); }).catch(() => showToast("Failed to copy", "error"));
        });
    });
    if (!hasIndex) return;
    const speakBtns = container.querySelectorAll('.speak-btn');
    speakBtns.forEach((btn) => {
        if (btn.dataset.wired) return;
        btn.dataset.wired = '1';
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const msg = state.chats[state.activeChatId]?.messages[msgIndex];
            if (!msg) return;
            if (typeof speechSynthesis === 'undefined') {
                showToast('Read aloud is not supported on this device.', 'info');
                return;
            }
            const wasSameMessage = isSpeaking() && activeSpeakMsgIndex === msgIndex;
            stopSpeaking();
            clearAllSpeakPressed();
            if (wasSameMessage) {
                activeSpeakMsgIndex = null;
                return;
            }
            activeSpeakMsgIndex = msgIndex;
            const markOff = () => {
                if (activeSpeakMsgIndex === msgIndex) activeSpeakMsgIndex = null;
                speakBtns.forEach((b) => b.setAttribute('aria-pressed', 'false'));
            };
            const markOn = () => speakBtns.forEach((b) => b.setAttribute('aria-pressed', 'true'));
            const speakable = msg.role === 'assistant' ? splitInlineThinkTags(msg.content).cleanContent : msg.content;
            speakText(speakable, { onstart: markOn, onend: markOff });
        });
    });
    container.querySelectorAll('.edit-msg-btn').forEach((btn) => {
        if (btn.dataset.wired) return;
        btn.dataset.wired = '1';
        btn.addEventListener('click', (e) => { e.stopPropagation(); window.editMessage(state.activeChatId, msgIndex, container); });
    });
    container.querySelectorAll('.retry-btn').forEach((btn) => {
        if (btn.dataset.wired) return;
        btn.dataset.wired = '1';
        btn.addEventListener('click', (e) => { e.stopPropagation(); regenerateLastResponse(); });
    });
    container.querySelectorAll('.switch-model-btn').forEach((btn) => {
        if (btn.dataset.wired) return;
        btn.dataset.wired = '1';
        btn.addEventListener('click', (e) => { e.stopPropagation(); window.__abotOpenModelPanel?.(); });
    });
    container.querySelectorAll('.branch-msg-btn').forEach((btn) => {
        if (btn.dataset.wired) return;
        btn.dataset.wired = '1';
        btn.addEventListener('click', (e) => { e.stopPropagation(); branchChatFrom(msgIndex); });
    });
};

// 2.4.9: append the static end-of-reply row under a reply that just finished
// streaming (normal end or stop). History rows are built with the row already
// in place, so this guards against doubles.
const attachEndActionRow = (spanEl, msgIndex) => {
    const container = spanEl?.closest('.message-container');
    if (!container || container.querySelector('.msg-actions-end')) return;
    const answerEl = container.querySelector('.content-span') || container.querySelector('.prose');
    if (!answerEl || !replyNeedsEndActions(answerEl.textContent)) return;
    const holder = document.createElement('div');
    holder.innerHTML = END_ACTIONS_HTML;
    const row = holder.firstElementChild;
    container.appendChild(row);
    wireMessageActions(container, msgIndex);
};

const escapeHtmlStr = (t) => String(t || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const safeSourceUrl = (raw) => {
    try {
        const u = new URL(String(raw || ''));
        return (u.protocol === 'https:' || u.protocol === 'http:') ? u : null;
    } catch {
        return null;
    }
};

const splitInlineThinkTags = (raw) => {
    const str = String(raw || '');
    const thoughts = [];
    let cleaned = str.replace(/<(?:think|thought)>([\s\S]*?)<\/(?:think|thought)>|<\|channel>thought([\s\S]*?)<channel\|>/gi, (_, stdInner, gemmaInner) => {
        const inner = stdInner ?? gemmaInner;
        if (inner && inner.trim()) thoughts.push(inner.trim());
        return '';
    });
    // Handle Qwen/Gemma-style prefilled-template output that starts in reasoning and emits only closing marker
    const leadingClose = cleaned.match(/^([\s\S]*?)(?:<\/(?:think|thought)>|<channel\|>)\s*/i);
    if (leadingClose) {
        if (leadingClose[1] && leadingClose[1].trim()) thoughts.push(leadingClose[1].trim());
        cleaned = cleaned.slice(leadingClose[0].length);
    }
    // Handle unclosed <think> / <|channel>thought if stream ended/aborted mid-thought
    const unclosedOpen = cleaned.match(/(?:<(?:think|thought)>|<\|channel>thought)([\s\S]*)$/i);
    if (unclosedOpen) {
        if (unclosedOpen[1] && unclosedOpen[1].trim()) thoughts.push(unclosedOpen[1].trim());
        cleaned = cleaned.slice(0, unclosedOpen.index);
    }
    return { inlineThinking: thoughts.join('\n\n'), cleanContent: cleaned.trimStart() };
};

const createThinkStreamSplitter = () => {
    let insideThink = false;
    let seenOpenThink = false;
    let carry = '';
    const OPEN_RE = /<(?:think|thought)>|<\|channel>thought/i;
    const CLOSE_RE = /<\/(?:think|thought)>|<channel\|>/i;
    const PARTIAL_TAGS = ['<think>', '</think>', '<thought>', '</thought>', '<|channel>thought', '<channel|>'];

    const findPartialTailStart = (text) => {
        const lt = text.lastIndexOf('<');
        if (lt === -1) return -1;
        const tail = text.slice(lt).toLowerCase();
        if (tail.length <= 18 && PARTIAL_TAGS.some((tag) => tag.startsWith(tail))) {
            return lt;
        }
        return -1;
    };

    const feed = (chunk) => {
        let input = carry + String(chunk || '');
        carry = '';
        let thinkingDelta = '';
        let contentDelta = '';
        let retroThink = false;

        while (input.length) {
            if (!insideThink) {
                const openMatch = input.match(OPEN_RE);
                const closeMatch = !seenOpenThink ? input.match(CLOSE_RE) : null;
                if (closeMatch && (!openMatch || closeMatch.index < openMatch.index)) {
                    // Model started directly inside pre-seeded <think> and emitted only </think>
                    thinkingDelta += contentDelta + input.slice(0, closeMatch.index);
                    contentDelta = '';
                    retroThink = true;
                    seenOpenThink = true;
                    input = input.slice(closeMatch.index + closeMatch[0].length);
                    continue;
                }
                if (!openMatch) {
                    const partialIdx = findPartialTailStart(input);
                    if (partialIdx !== -1) {
                        contentDelta += input.slice(0, partialIdx);
                        carry = input.slice(partialIdx);
                        break;
                    }
                    contentDelta += input;
                    break;
                }
                contentDelta += input.slice(0, openMatch.index);
                input = input.slice(openMatch.index + openMatch[0].length);
                insideThink = true;
                seenOpenThink = true;
            } else {
                const closeMatch = input.match(CLOSE_RE);
                if (!closeMatch) {
                    const partialIdx = findPartialTailStart(input);
                    if (partialIdx !== -1) {
                        thinkingDelta += input.slice(0, partialIdx);
                        carry = input.slice(partialIdx);
                        break;
                    }
                    thinkingDelta += input;
                    break;
                }
                thinkingDelta += input.slice(0, closeMatch.index);
                input = input.slice(closeMatch.index + closeMatch[0].length);
                insideThink = false;
            }
        }
        return { thinkingDelta, contentDelta, retroThink };
    };

    const flush = () => {
        const rem = carry;
        carry = '';
        return insideThink
            ? { thinkingDelta: rem, contentDelta: '' }
            : { thinkingDelta: '', contentDelta: rem };
    };

    return { feed, flush };
};

const extractReasoningDelta = (parsed) => {
    const delta = parsed?.choices?.[0]?.delta || parsed?.choices?.[0]?.message;
    if (!delta) return '';
    if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) return delta.reasoning_content;
    if (typeof delta.reasoning === 'string' && delta.reasoning) return delta.reasoning;
    if (Array.isArray(delta.reasoning_details)) {
        return delta.reasoning_details.map((d) => {
            if (!d) return '';
            if (typeof d.text === 'string') return d.text;
            if (typeof d.summary === 'string') return d.summary;
            return '';
        }).join('');
    }
    return '';
};

const extractSearchEventFromPayload = (parsed) => {
    const searching = parsed?.abot_searching && typeof parsed.abot_searching === 'object'
        ? {
            active: true,
            query: typeof parsed.abot_searching.query === 'string' ? parsed.abot_searching.query.trim() : '',
            hasUrls: !!parsed.abot_searching.hasUrls,
        }
        : null;
    const queries = Array.isArray(parsed?.abot_search_queries)
        ? parsed.abot_search_queries.map((q) => String(q || '').trim()).filter(Boolean)
        : [];
    const rawSources = parsed?.abot_sources;
    const hasSourcesEvent = Array.isArray(rawSources);
    return { searching, queries, hasSourcesEvent };
};

const extractSourcesFromPayload = (parsed) => {
    const out = [];
    if (Array.isArray(parsed?.abot_sources)) {
        for (const s of parsed.abot_sources) {
            if (s && safeSourceUrl(s.url)) out.push({ title: s.title || s.url, url: s.url });
        }
    }
    const annotations = parsed?.choices?.[0]?.delta?.annotations || parsed?.choices?.[0]?.message?.annotations;
    if (Array.isArray(annotations)) {
        for (const a of annotations) {
            const cit = a?.type === 'url_citation' ? a.url_citation : null;
            if (cit && safeSourceUrl(cit.url)) {
                out.push({ title: cit.title || cit.url, url: cit.url });
            }
        }
    }
    return out;
};

const CHEVRON_SVG = '<svg class="thinking-chevron" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" /></svg>';

const SOURCES_CHEVRON_SVG = '<svg class="sources-chevron" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" /></svg>';

const TYPING_INDICATOR_HTML = '<div class="typing-indicator" role="status" aria-label="ABot is typing"><svg class="typing-a" viewBox="-4 -4 32 44" aria-hidden="true">'
    + '<circle cx="0" cy="36" r="2.3" style="animation-delay:0ms"/><circle cx="24" cy="36" r="2.3" style="animation-delay:32ms"/>'
    + '<circle cx="0" cy="30" r="2.3" style="animation-delay:22ms"/><circle cx="24" cy="30" r="2.3" style="animation-delay:54ms"/>'
    + '<circle cx="0" cy="24" r="2.3" style="animation-delay:44ms"/><circle cx="24" cy="24" r="2.3" style="animation-delay:76ms"/>'
    + '<circle cx="0" cy="18" r="2.3" style="animation-delay:66ms"/><circle cx="6" cy="18" r="2.3" style="animation-delay:74ms"/><circle cx="12" cy="18" r="2.3" style="animation-delay:82ms"/><circle cx="18" cy="18" r="2.3" style="animation-delay:90ms"/><circle cx="24" cy="18" r="2.3" style="animation-delay:98ms"/>'
    + '<circle cx="0" cy="12" r="2.3" style="animation-delay:88ms"/><circle cx="24" cy="12" r="2.3" style="animation-delay:120ms"/>'
    + '<circle cx="0" cy="6" r="2.3" style="animation-delay:110ms"/><circle cx="24" cy="6" r="2.3" style="animation-delay:142ms"/>'
    + '<circle cx="6" cy="0" r="2.3" style="animation-delay:140ms"/><circle cx="12" cy="0" r="2.3" style="animation-delay:148ms"/><circle cx="18" cy="0" r="2.3" style="animation-delay:156ms"/>'
    + '</svg></div>';

const getModelMonogram = (name, modelId = '') => {
    const id = String(modelId || '').toLowerCase();
    const map = [
        ['gpt-oss-120b', 'G1'], ['gpt-oss-20b', 'G2'],
        ['qwen3.8', 'Q3'], ['qwen4', 'Q4'],
        ['gemini-3.8', '38'], ['gemini-3.7', '37'], ['gemini-3.6', '36'], ['gemini-4-hydrogen', '4H'],
        ['gemini-3.5-flash-lite', 'FL'], ['gemini-3.5-flash', '35'],
        ['gemini-3.1-flash-lite', '3L'], ['gemini-2.5-flash-lite', '2L'], ['gemini-2.5', '25'],
        ['super-vl', 'SV'], ['nemotron-3-ultra', 'NU'], ['lightning', 'NL'],
        ['bolt', 'NB'], ['nano-omni', 'NO'],
        ['kimi', 'K3'], ['glm-5.3-flash', 'GF'], ['glm-5.3', 'GL'],
        ['inkling-2-mini', 'IM'], ['inkling-2', 'I2'], ['step-5', 'S5'], ['minimax', 'MM'],
        ['laguna', 'LX'], ['gemma-3-4b', 'G4'], ['gemma-3', 'G3'], ['gemma-4-31b', '4A'], ['gemma-4-26b', '4B'],
        ['intellect-4', 'I4'], ['particle-1', 'P1'],
        ['openrouter/free', 'OR'], ['lfm-3', 'LF'], ['flint-v1.1', 'F1'],
    ];
    for (const [needle, code] of map) {
        if (id.includes(needle)) return code;
    }
    return String(name || 'AI').replace(/[^a-zA-Z0-9]/g, '').substring(0, 2).toUpperCase() || 'AI';
};

const formatThinkingText = (raw) => {
    const text = String(raw || '').replace(/\r\n/g, '\n').trim();
    if (!text) return '';
    // Preserve output that already contains blank lines, lists, headings, or code fences.
    if (/\n\s*\n|^\s*(?:[-*+]|\d+\.|#{1,6}|```)/m.test(text) || text.length < 220) {
        return text;
    }
    // Split dense single-paragraph reasoning walls cleanly on sentence boundaries
    // into readable 2-sentence paragraphs without breaking decimals or abbreviations.
    const protectedText = text
        .replace(/\b(e\.g|i\.e|vs|etc|Mr|Mrs|Dr|Fig|No)\./gi, '$1__DOT__')
        .replace(/(\d)\.(\d)/g, '$1__DOT__$2');
    const sentences = protectedText
        .split(/(?<=[.!?]["”')]*)\s+(?=[A-Z0-9"“'(`])/)
        .map((s) => s.replace(/__DOT__/g, '.').trim())
        .filter(Boolean);
    if (sentences.length <= 2) return text;
    const paragraphs = [];
    for (let i = 0; i < sentences.length; i += 2) {
        paragraphs.push(sentences.slice(i, i + 2).join(' '));
    }
    return paragraphs.join('\n\n');
};

const buildThinkingHtml = (thinkingText, { live = false, durationSec = null, elapsedSec = null, open = false } = {}) => {
    if (!thinkingText && !live) return '';
    const liveSuffix = Number.isFinite(elapsedSec) && elapsedSec > 0 ? ` (${elapsedSec}s)` : '';
    const label = live
        ? `Thinking…${liveSuffix}`
        : (Number.isFinite(durationSec) && durationSec > 0 ? `Thought for ${durationSec}s` : 'Thought process');
    const pulse = live ? '<span class="thinking-pulse" aria-hidden="true"></span>' : '';
    const formatted = thinkingText ? formatThinkingText(thinkingText) : '';
    const bodyHtml = formatted ? renderMarkdownDual(formatted) : '';
    return `<details class="thinking-block"${open ? ' open' : ''}><summary class="thinking-summary">${CHEVRON_SVG}${pulse}<span class="thinking-label">${escapeHtmlStr(label)}</span></summary><div class="thinking-body">${bodyHtml}</div></details>`;
};

const faviconUrlForHost = (host) => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32`;

const renderSourceLogo = (host, variant = 'circle') => {
    const initial = escapeHtmlStr((host || '?').replace(/^www\./, '').charAt(0).toUpperCase() || '?');
    const cls = variant === 'inline' ? 'source-logo-inline' : 'source-logo-circle';
    return `<span class="${cls}" aria-hidden="true"><span class="source-favicon-fallback">${initial}</span><img class="source-favicon" src="${escapeHtmlStr(faviconUrlForHost(host))}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>`;
};

const collectUniqueSources = (sources = []) => {
    const clean = [];
    const hosts = [];
    const seenHosts = new Set();
    if (!Array.isArray(sources)) return { clean, hosts };
    for (const s of sources) {
        const u = safeSourceUrl(s?.url);
        if (!u) continue;
        const host = u.hostname.replace(/^www\./, '');
        clean.push({ title: s.title || host, url: u.href, host });
        if (!seenHosts.has(host) && hosts.length < 4) {
            seenHosts.add(host);
            hosts.push(host);
        }
    }
    return { clean, hosts };
};

const buildSourcesHtml = (sources = [], { live = false, searched = false, hasUrls = false, queries = [], durationSec = null, elapsedSec = null, open = false } = {}) => {
    const cleanQueries = Array.isArray(queries) ? queries.map((q) => String(q || '').trim()).filter(Boolean) : [];
    const { clean } = collectUniqueSources(sources);

    if (!live && !searched && !clean.length && !cleanQueries.length) return '';

    const sourceCount = clean.length;
    const liveSuffix = Number.isFinite(elapsedSec) && elapsedSec > 0 ? ` (${elapsedSec}s)` : '';
    const durSuffix = Number.isFinite(durationSec) && durationSec > 0 ? ` · ${durationSec}s` : '';
    const label = live
        ? `${hasUrls ? 'Browsing link & web…' : 'Searching the web…'}${liveSuffix}`
        : (sourceCount > 0
            ? `Searched · ${sourceCount} source${sourceCount === 1 ? '' : 's'}${durSuffix}`
            : `Searched web${durSuffix} · 0 results`);
    const pulse = live ? '<span class="thinking-pulse" aria-hidden="true"></span>' : '';
    const queriesHtml = cleanQueries.length
        ? `<div class="search-query-row"><span>Query:</span>${cleanQueries.map((q) => `<span class="search-query-pill">${escapeHtmlStr(q)}</span>`).join('')}</div>`
        : '';
    const emptyBodyHtml = !cleanQueries.length
        ? `<div class="search-query-row"><span>${live ? 'Fetching live web results…' : (sourceCount > 0 ? 'Sources listed below the reply.' : 'No external web snippets returned for this prompt.')}</span></div>`
        : '';
    return `<details class="sources-block"${open ? ' open' : ''}><summary class="sources-summary">${SOURCES_CHEVRON_SVG}${pulse}<span class="sources-label">${escapeHtmlStr(label)}</span></summary><div class="sources-body">${queriesHtml}${emptyBodyHtml}</div></details>`;
};

const buildSourcesFooterHtml = (sources = [], { open = false } = {}) => {
    const { clean } = collectUniqueSources(sources);
    if (!clean.length) return '';
    const pills = clean.map((s) => `<a class="source-pill" href="${escapeHtmlStr(s.url)}" target="_blank" rel="noopener noreferrer">${renderSourceLogo(s.host, 'inline')}<span class="source-pill-title">${escapeHtmlStr(s.title)}</span><span class="source-pill-host">${escapeHtmlStr(s.host)}</span></a>`).join('');
    return `<details class="sources-footer"${open ? ' open' : ''}><summary class="sources-footer-summary"><span>Sources · ${clean.length}</span>${SOURCES_CHEVRON_SVG}</summary><div class="sources-footer-list">${pills}</div></details>`;
};

document.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t.tagName === 'IMG' && t.classList?.contains('source-favicon')) {
        t.style.display = 'none';
    }
}, true);

const LEGACY_STOPPED_RE = /\n{0,2}\*--\s*Generation stopped\s*--\*\s*$/;
const stripLegacyStopped = (raw) => {
    const str = String(raw || '');
    if (!LEGACY_STOPPED_RE.test(str)) return { text: str, wasStopped: false };
    return { text: str.replace(LEGACY_STOPPED_RE, '').trimEnd(), wasStopped: true };
};
const buildStoppedNoticeHtml = (hasContent = false) =>
    `<div class="generation-stopped-row${hasContent ? '' : ' generation-stopped-empty'}" role="status"><span class="generation-stopped-pill"><svg class="w-3 h-3 flex-shrink-0" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.75" /></svg><span>Response stopped</span></span></div>`;

let botMsgSeq = 0;

export const appendMessage = (message, isHistory = false, options = {}) => {
    const { role, content: text, model: messageModel } = message;
    const isUser = role === 'user';
    const showTs = localStorage.getItem('abot-show-timestamps') !== 'false';
    const currentChat = state.chats[state.activeChatId];
    if (!currentChat) return;

    // CORE LOGIC: Use the message's own model, or fall back to the chat's current model.
    const activeMsgModel = messageModel || currentChat.model;
    const modelConf = MODEL_CONFIG[activeMsgModel]
        || (isCustomEndpointModel(activeMsgModel)
            ? { name: formatCustomModelName(stripCustomEndpointPrefix(activeMsgModel)), color: 'custom' }
            : isCustomOpenRouterModel(activeMsgModel)
                ? { name: formatCustomModelName(activeMsgModel), color: 'openrouter-free' }
                : { name: activeMsgModel && activeMsgModel.includes('/') ? formatCustomModelName(activeMsgModel) : 'AI', color: 'indigo-600' });
    const providerColor = getProviderColor(activeMsgModel);

    let messageContent;
    if (message.isError) {
        // v2.0.16 fix: persisted error cards must render their TEXT in every
        // path — as non-history assistant messages they used to fall into the
        // streaming-placeholder branch and show a typing indicator forever
        // (the "error looks like a second loading bubble" bug).
        // 2.2.4 (audit): only the LAST message may carry Retry (see the const above).
        const isTrailingError = typeof options.index === 'number' && options.index === currentChat.messages.length - 1;
        messageContent = `<div class="text-sm leading-6 text-danger select-none" role="alert">⚠️ ${escapeHtmlStr(text)}</div>${isTrailingError ? ERROR_ACTIONS_HTML : ''}`;
    } else if (isUser) {
        messageContent = escapeHtmlStr(text);
    } else {
                        const uniqueId = `bot-msg-${Date.now()}-${++botMsgSeq}`;
        if (isHistory) {
                            const { text: withoutLegacyStop, wasStopped } = stripLegacyStopped(text);
                            const isStopped = !!message.isStopped || wasStopped;
                            const { inlineThinking, cleanContent } = splitInlineThinkTags(withoutLegacyStop);
                            const combinedThinking = [message.thinking, inlineThinking].filter(Boolean).join('\n\n');
                            const thinkingHtml = buildThinkingHtml(combinedThinking, { durationSec: message.thinkingDurationSec, open: false });
                            const sourcesHtml = buildSourcesHtml(message.sources, {
                                searched: !!message.searched,
                                queries: message.searchQueries,
                                durationSec: message.searchDurationSec,
                                open: false,
                            });
                            const sourcesFooterHtml = buildSourcesFooterHtml(message.sources, { open: false });
                            const stoppedHtml = isStopped ? buildStoppedNoticeHtml(!!cleanContent.trim()) : '';
                            messageContent = message.isError
                                ? `<div class="text-sm leading-6 text-danger select-none" role="alert">⚠️ ${escapeHtmlStr(text)}</div>`
                                : `${thinkingHtml}${sourcesHtml}<span id="${uniqueId}" class="content-span">${renderMarkdownDual(cleanContent)}</span>${stoppedHtml}${sourcesFooterHtml}`;
        } else {
            messageContent = `<span id="${uniqueId}">${TYPING_INDICATOR_HTML}</span>`;
        }
    }

    // --- Action Buttons (2.4.9: AI rows keep copy · read aloud on
    // the hover meta line AND get a static end-of-reply row (copy · read
    // aloud) once finished; user rows carry copy · read aloud · edit in the
    // left pill. Nothing is deletable at message level, so there is no
    // destructive affordance to mis-tap on mobile; chats are still deletable
    // from the sidebar. 2.2.8: the per-message regenerate icon was removed
    // — Retry on the error card is the only regenerate
    // affordance.) ---

    // 2.4.15 : error cards are no-copy text — the Retry
    // affordance is all they get; copy · read aloud apply to real replies only.
    const aiActionsHtml = (!isUser && !message.isError)
        ? COPY_BTN_HTML + SPEAK_BTN_HTML + (typeof options.index === 'number' ? BRANCH_BTN_HTML : '')
        : '';
    // Only finished AI replies (history, or a message with a known index) get
    // the static end row — the streaming placeholder must not show it yet,
    // error cards keep Retry alone, and short replies keep their single header
    // row (2.6.0 dedupe).
    const showEndActions = !message.isError && replyNeedsEndActions(text)
        && (isHistory === true || typeof options.index === 'number');

    let userActionsHtml = '';
    if (isUser && typeof options.index === 'number') {
        userActionsHtml = `${SPEAK_BTN_HTML}<button class="edit-msg-btn p-1.5 text-muted hover:text-coral transition-colors" data-tooltip="Edit" aria-label="Edit message"><svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg></button>`;
    }

    const messageEl = document.createElement('div');
    messageEl.className = 'w-full'; // Wrapper
    if (typeof options.index === 'number') messageEl.dataset.msgIndex = String(options.index);
    if (!isHistory) messageEl.classList.add('message-enter');

    const statsText = !message.isError && readResponseStatsPref()
        ? formatResponseStats({ durationSec: message.durationSec, chars: message.chars || (typeof text === 'string' ? text.length : 0), tokens: message.tokens })
        : '';
    let compareHtml = '';
    if (!isUser && !message.isError && message.compare && typeof message.compare === 'object' && message.compare.model) {
        const cmpModelId = message.compare.model;
        const cmpLabel = MODEL_CONFIG[cmpModelId]?.name
            || (isCustomEndpointModel(cmpModelId)
                ? formatCustomModelName(stripCustomEndpointPrefix(cmpModelId))
                : formatCustomModelName(cmpModelId));
        const cmpBody = message.compare.isError
            ? `<div class="text-sm text-danger">⚠️ ${escapeHtmlStr(message.compare.content || 'Compare request failed.')}</div>`
            : renderMarkdownDual(String(message.compare.content || ''));
        compareHtml = `<div class="compare-grid"><div class="compare-col">${messageContent}</div><div class="compare-col"><div class="text-[11px] font-semibold text-muted mb-1.5">${escapeHtmlStr(cmpLabel)}</div><div class="compare-reply-body">${cmpBody}</div></div></div>`;
    }
    const renderedBody = compareHtml || messageContent;
    if (!isUser) {
        // --- AI MESSAGE: full-width clean text + quiet model label (Claude/ChatGPT
        // pattern) — no bubble box, model identity is a small avatar + muted
        // label, content is the star. ---
        messageEl.innerHTML = `
                            <div class="message-container w-full flex flex-col mb-8 group">
                                <div class="flex items-center gap-2.5 mb-1.5 select-none">
                                    <div class="w-5 h-5 rounded-md ${providerColor.dot} flex items-center justify-center flex-shrink-0">
                                         <span class="text-white text-[9.5px] font-semibold leading-none">${getModelMonogram(modelConf.name, messageModel || currentChat.model)}</span>
                                    </div>
                                    <span class="text-xs font-semibold ${providerColor.text}">${escapeHtmlStr(modelConf.name)}</span>
                                    ${showTs ? `<span class="text-[11px] text-muted msg-timestamp">${formatRelativeTime(message.ts)}</span>` : ''}
                                    ${statsText ? `<span class="response-stats-chip">${escapeHtmlStr(statsText)}</span>` : ''}
                                    <div class="ml-auto flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                                        ${aiActionsHtml}
                                    </div>
                                </div>
                                <div class="w-full">
                                    <div class="prose dark:prose-invert max-w-none text-body text-[15px] leading-7">
                                        ${renderedBody}
                                    </div>
                                </div>
                                ${showEndActions ? END_ACTIONS_HTML : ''}
                            </div>
                        `;
    } else {
        const attBadges = Array.isArray(message.attachments) && message.attachments.length
            ? `<div class="msg-attachments">${message.attachments.map((a) => `<span class="msg-attachment-badge">${a.kind === 'image' ? 'IMG' : a.kind === 'pdf' ? 'PDF' : 'FILE'} · ${escapeHtmlStr(a.name || 'file')} (${escapeHtmlStr(formatFileSize(a.size))})</span>`).join('')}</div>`
            : '';
        // --- USER MESSAGE: right-aligned soft-coral bubble (Gemini pattern) ---
        messageEl.innerHTML = `
                            <div class="message-container user-msg w-full flex justify-end mb-9 group">
                                <div class="user-row relative flex flex-col items-end max-w-[85%] md:max-w-[75%] md:flex-row md:items-start">
                                    <div class="user-actions-pill absolute right-0 top-full mt-1 md:static md:mr-2 md:mt-1.5 flex items-center bg-canvas dark:bg-card rounded-lg shadow-sm border border-hairline px-1">
                                        ${COPY_BTN_HTML}
                                        ${userActionsHtml}
                                    </div>
                                    <div class="min-w-0 max-w-full user-bubble bg-coral-soft px-4 py-2.5 text-[15px] leading-relaxed text-ink shadow-soft" tabindex="0">
                                       ${attBadges}<div class="prose dark:prose-invert max-w-none whitespace-pre-wrap">${messageContent}</div>
                                    </div>
                                </div>
                            </div>
                        `;
    }

    // Attach Event Listeners
    wireMessageActions(messageEl, options.index);

    // 2.4.10: a tap on the user bubble reveals its action pill.
    // 2.6.0 (the reveal still failed on a real Android phone
    // after 2.5.12): stop trusting device-detection media queries entirely.
    // The bubble is now focusable (tabindex), so the existing
    // `.user-row:focus-within` CSS rule reveals the pill on ANY tap even if
    // this handler never runs (stale bundle, swallowed click); the handler only
    // keeps the tap-again-to-hide toggle and the explicit `actions-open` state
    // the interaction test asserts. Pointer-device hover is unchanged.
    if (isUser) {
        const rowEl = messageEl.querySelector('.message-container');
        const bubbleEl = messageEl.querySelector('.user-bubble');
        bubbleEl?.addEventListener('click', (e) => {
            // Taps on the pill or inside the inline editor must not toggle the
            // pill (the editor's Save/Cancel would otherwise reopen it).
            if (e.target.closest?.('.user-edit-wrap, .user-actions-pill')) return;
            const willOpen = !rowEl.classList.contains('actions-open');
            document.querySelectorAll('.message-container.actions-open').forEach((m) => {
                if (m === rowEl) return;
                m.classList.remove('actions-open');
                m.querySelector('.user-bubble')?.blur?.();
            });
            if (willOpen) {
                rowEl.classList.add('actions-open');
                bubbleEl.focus({ preventScroll: true });
            } else {
                rowEl.classList.remove('actions-open');
                bubbleEl.blur();
            }
        });
    }

    dom.chatHistory.appendChild(messageEl);
    window.__abotFollowBottom?.(); // v2.0.15: keep up if the user is parked at the bottom

    // Syntax Highlighting + rich KaTeX/Mermaid rendering for AI messages
    if (!isUser) {
        messageEl.querySelectorAll('pre code').forEach(block => {
            highlightWhenReady(block);
            decorateCodeBlock(block); // 2.9.7: header + language label + Lines + Wrap + Save + Copy
        });
        renderRichBlocks(messageEl);
    }

    // 2.2.8: the "Show more" collapse for long replies was removed  — long answers scroll naturally.
};

// ---------------------------------------------------------------------------
// Phase 3: message search
// ---------------------------------------------------------------------------
export const performMessageSearch = (term) => {
    const results = [];
    if (!term || term.length < 2) return results;
    const needle = term.toLowerCase();
    for (const chatId of Object.keys(state.chats)) {
        const chat = state.chats[chatId];
        (chat.messages || []).forEach((msg, index) => {
            const content = (msg.content || '').toLowerCase();
            const pos = content.indexOf(needle);
            if (pos !== -1) {
                const start = Math.max(0, pos - 40);
                const end = Math.min(msg.content.length, pos + term.length + 40);
                const snippet = (start > 0 ? '…' : '') + msg.content.slice(start, end) + (end < msg.content.length ? '…' : '');
                results.push({ chatId, chatName: chat.name || 'Chat', index, snippet, role: msg.role });
            }
        });
    }
    return results.slice(0, 30);
};

export const renderSearchResults = (term) => {
    if (!dom.searchResults) return;
    if (!term || term.length < 2) { dom.searchResults.innerHTML = ''; return; }
    const results = searchChatsDual(state.chats, term, 30);
    if (!results.length) {
        dom.searchResults.innerHTML = '<div class="text-sm text-muted px-2 py-1">No matches found.</div>';
        return;
    }
    const highlightText = (snippet, query) => {
        const raw = String(snippet || '');
        const needle = String(query || '').trim();
        if (!needle) return escapeHtmlStr(raw);
        const idx = raw.toLowerCase().indexOf(needle.toLowerCase());
        if (idx === -1) return escapeHtmlStr(raw);
        return `${escapeHtmlStr(raw.slice(0, idx))}<mark class="search-match">${escapeHtmlStr(raw.slice(idx, idx + needle.length))}</mark>${escapeHtmlStr(raw.slice(idx + needle.length))}`;
    };
    dom.searchResults.innerHTML = results.map((r) => `
        <button type="button" class="search-result w-full text-left px-3 py-2 rounded-btn bg-canvas dark:bg-card border border-hairline hover:border-coral transition-colors"
            data-chat-id="${escapeHtmlStr(r.chatId)}" data-msg-index="${r.index}">
            <span class="flex items-center justify-between gap-2">
                <span class="text-xs font-medium text-coral truncate">${escapeHtmlStr(r.chatName)}</span>
                ${r.matchField && r.matchField !== 'message' ? `<span class="text-[10px] uppercase tracking-wider text-muted">${escapeHtmlStr(r.matchField)}</span>` : ''}
            </span>
            <span class="block text-sm text-body truncate">${highlightText(r.snippet, term)}</span>
        </button>`).join('');
    dom.searchResults.querySelectorAll('.search-result').forEach(btn => {
        btn.addEventListener('click', () => {
            const chatId = btn.dataset.chatId;
            const idx = parseInt(btn.dataset.msgIndex, 10);
            switchChat(chatId);
            dom.searchPanel.classList.add('hidden');
            document.getElementById('searchBackdrop')?.classList.add('hidden');
            const jump = () => {
                const el = dom.chatHistory.querySelector(`[data-msg-index="${idx}"]`);
                if (el) {
                    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    el.classList.add('search-highlight');
                    setTimeout(() => el.classList.remove('search-highlight'), 2000);
                }
            };
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(jump);
            else setTimeout(jump, 0);
        });
    });
};

/* NEW Code to Add (This replaces the old start of the function) */
export const sendMessage = async () => {
    // v2.0.15 / 3.0.2: prevent double-fire on the same chat while allowing
    // other chats (e.g. a newly created chat) to remain usable while this one
    // continues streaming in the background.
    if (state.activeChatId && state.activeStreams?.[String(state.activeChatId)]) return;
    const activeUser = state.auth.currentUser; // Define user ONCE at the top.
    if (!activeUser) {
        console.error("Attempted to send message without an active user.");
        return; // Stop if there's no user.
    }

    // Check for guest user message limit
    if (activeUser.isAnonymous) {
        if (state.guestSessionMessageCount >= GUEST_MESSAGE_LIMIT) {
            showGuestLimitModal();
            return;
        }
    }

    const pendingAttachments = Array.isArray(state.pendingAttachments) ? [...state.pendingAttachments] : [];
    const rawMessage = dom.messageInput.value.trim();
    const message = rawMessage || (pendingAttachments.length ? 'Analyze the attached file(s).' : '');
    if (!message || !state.activeChatId) return;

    const currentChat = state.chats[state.activeChatId];
    if (!currentChat) return;
    const isCustomEndpoint = isCustomEndpointModel(currentChat.model);
    const isCustomOR = !isCustomEndpoint && !MODEL_CONFIG[currentChat.model] && isCustomOpenRouterModel(currentChat.model);
    const byokState = readByokState();
    const byokProvider = getProviderForModel(currentChat.model, isCustomOR);
    const resolvedCustom = isCustomEndpoint ? resolveCustomProviderForModel(currentChat.model) : null;
    const byokKey = isCustomEndpoint
        ? (resolvedCustom?.provider?.apiKey || '')
        : (byokState.keys[byokProvider] || '');
    const byokBaseUrl = isCustomEndpoint ? (resolvedCustom?.provider?.baseUrl || '') : '';
    const byokStripPrefix = !!(resolvedCustom && resolvedCustom.stripPrefix);
    const compareModelId = (state.compareEnabled && state.compareModel && state.compareModel !== currentChat.model && byokKey && hasByokKeyForModel(state.compareModel))
        ? state.compareModel
        : '';
    let comparePromise = null;
    let compareResult = null;
    const requestStartedAt = Date.now();
    let usageTokens = null;
    if (isCustomEndpoint && (!byokKey || !byokBaseUrl)) {
        showToast('Configure your custom provider endpoint & API key in Account → API keys (BYOK).', 'error');
        return;
    }
    if (isCustomOR && !byokKey) {
        showToast(`Add your OpenRouter API key in Account → API keys (BYOK) to use ${currentChat.model}.`, 'error');
        return;
    }
    if (byokState.byokOnly && !byokKey) {
        showToast(`BYOK-only mode is on. Add a ${getByokProviderLabel(byokProvider)} key in Account → API keys (BYOK).`, 'error');
        return;
    }
    if (pendingAttachments.length && !byokKey) {
        showToast('File and image attachments require your own API key (BYOK).', 'error');
        return;
    }
    if (pendingAttachments.some((a) => a.kind === 'pdf') && (isCustomEndpoint || isCustomOR || byokProvider !== 'google')) {
        showToast('PDF attachments are supported on Google Gemini BYOK models. Switch to Gemini or attach a text file.', 'error');
        return;
    }
    if (pendingAttachments.some((a) => a.kind === 'image') && !modelCapabilities(currentChat.model).vision) {
        const modelName = MODEL_CONFIG[currentChat.model]?.name || currentChat.model;
        showToast(`${modelName} is text-only and does not support images. Switch to a vision model (e.g. Gemini 3.8 Flash, Nemotron 3.5 Super VL, or Gemma 4).`, 'error');
        return;
    }
    if (pendingAttachments.length) {
        state.pendingAttachments = [];
        window.__abotRenderAttachments?.();
    }
    const targetChatId = String(currentChat.id || state.activeChatId);
    const isCurrentActive = () => String(state.activeChatId) === targetChatId;

    let fullReply = "";
    let fullThinking = "";
    let thinkingStartedAt = null;
    let thinkingDurationSec = null;
    let userToggledThinking = false;
    const collectedSources = [];
    const seenSourceUrls = new Set();
    const collectedSearchQueries = [];
    const seenSearchQueries = new Set();
    let isSearchingLive = false;
    let didWebSearch = false;
    let hasSearchUrls = /\bhttps?:\/\/[^\s<>"'`]+/i.test(message);
    let searchStartedAt = null;
    let searchDurationSec = null;
    let userToggledSources = false;
    const thinkSplitter = createThinkStreamSplitter();
    let streamFailed = false; // v2.0.13: an SSE/provider error occurred — skip title-gen, persist the error
    let streamAborted = false;
    // 2.1.3 (B-47): stream render throttle state — the chunk handler accumulates
    // text cheaply and flushes the DOM at most every ~100ms (see below).
    let streamFlushNeeded = false;
    let streamFlushScheduled = false;
    let streamDone = false;
    let firstContentRendered = false;

    stopSpeaking(); // any ongoing narration ends when a new message is sent
    const currentAbortController = new AbortController();
    const streamId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (!state.activeStreams) state.activeStreams = {};
    const streamState = {
        abortController: currentAbortController,
        streamId,
        model: currentChat.model,
        startedAt: Date.now(),
        fullReply: '',
        fullThinking: '',
        thinkingStartedAt: null,
        thinkingDurationSec: null,
        collectedSources,
        collectedSearchQueries,
        isSearchingLive: false,
        didWebSearch: false,
        hasSearchUrls,
        searchDurationSec: null,
        userToggledThinking: false,
        userToggledSources: false,
    };
    state.activeStreams[targetChatId] = streamState;
    state.isStreaming = true;
    state.abortController = currentAbortController;

    // Create the user message object, now including the current model.
    // 2.2.4 (audit): every message now carries ts (Date.now()) — rendered as a
    // relative time on AI rows; legacy messages without ts fall back to the
    // old render-time clock.
    // Store lightweight attachment metadata only (never raw base64 in Firestore).
    const userMessage = { role: 'user', content: message, model: currentChat.model, ts: Date.now() };
    if (pendingAttachments.length) {
        userMessage.attachments = pendingAttachments.map(stripAttachmentPayload);
    }
    appendMessage(userMessage, false, { index: currentChat.messages.length });
    currentChat.messages.push(userMessage);
    // 2.3.4: if this send leaves the new-chat landing, capture the landing
    // logo's position first so it can fly to the header mark after the layout
    // swaps (setEmptyMode clears the welcome markup).
    const landingLogoRect = document.body.classList.contains('chat-empty')
        ? document.getElementById('emptyLogo')?.getBoundingClientRect() || null
        : null;
    setEmptyMode(false); // first send leaves the new-chat layout immediately
    if (landingLogoRect) flyLogoToHeader(landingLogoRect);
    // A1: ONE deterministic scroll on send so the reply starts on screen —
    // never again during the stream; the user owns the viewport from here.
    dom.chatHistoryContainer.scrollTop = dom.chatHistoryContainer.scrollHeight;

    // Save the user's message to Firestore immediately to prevent data loss on refresh.
    // 3.0.1: save targeting targetChatId, not state.activeChatId (which can switch mid-operation).
    try {
        const chatDocRef = state.db.collection('users').doc(activeUser.uid).collection('chats').doc(targetChatId);
        await chatDocRef.update({ messages: currentChat.messages });
    } catch (dbError) {
        console.error("Error saving user message to Firestore:", dbError);
        // 2.2.4 (audit, FM-4): this used to `return;` — a transient save error
        // (offline blip, rules hiccup) killed the send entirely and the prompt
        // sat in a dead composer. The message is already on screen and in
        // memory; carry on and let the finally-block save re-attempt
        // persistence with the full exchange.
        showToast("Couldn't save to history — sending anyway.", "error");
    }

    if (state.auth.currentUser && state.auth.currentUser.isAnonymous) {
        state.guestSessionMessageCount++;
    }

    // Check if this is the first user message in a new chat to trigger intelligent naming
    const isFirstUserMessage = currentChat.name === "New Chat" && currentChat.messages.filter(m => m.role === 'user').length === 1;

    if (isFirstUserMessage) {
        // 2.2.8: the sidebar title block was removed — the header title is the
        // only place this animation shows now.
        if (isCurrentActive() && dom.headerChatTitle) {
            dom.headerChatTitle.textContent = "Generating Title.";
        }
        let dotCount = 1;
        // Start the animation and store its ID
        state.titleAnimationInterval = setInterval(() => {
            dotCount = (dotCount % 3) + 1; // Cycle dotCount between 1, 2, 3
            if (isCurrentActive() && dom.headerChatTitle && dom.headerChatTitle.textContent.startsWith("Generating")) { // Only animate if not already renamed
                dom.headerChatTitle.textContent = "Generating Title" + ".".repeat(dotCount);
            }
        }, 500); // Update the text every half-second
    }

    dom.messageInput.value = '';
    dom.messageInput.style.height = 'auto';
    saveChatDraft(targetChatId, '');
    setUnsentDraft(false); // draft shipped — clear leave-guard
    updateComposerMeta();
    // 2.1.3 (B-48): desktop keeps focus for rapid follow-up typing; on mobile
    // the keyboard must DISMISS after send — it stayed open over the reply,
    // squished the viewport behind the composer, and caused mistyped
    // accidental re-sends. Clear the composer border glow on both viewports
    // after send (including any focus left on #sendBtn).
    const composerBox = dom.messageInput.closest('.composer-glass');
    if (window.innerWidth >= 768) {
        dom.messageInput.focus();
    } else {
        dom.messageInput.blur();
        const active = document.activeElement;
        if (active && typeof active.blur === 'function' && composerBox?.contains(active)) {
            active.blur();
        }
    }
    composerBox?.classList.remove('composer-focused');
    // v2.0.26: focusing opens the keyboard → --kb-h grows and the dock lifts;
    // re-sync padding + settle so the reply is never behind dock+keyboard.
    if (typeof window.__abotSyncScrollPadding === 'function') {
        setTimeout(() => { window.__abotSyncScrollPadding(); window.__abotFollowBottom?.(); }, 320);
    }

    // B2: single morphing control — the stop state overlays the send button
    // (same geometry, crossfade), no layout jump.
    syncStreamControlsForActiveChat();

    const isGoogleModel = currentChat.model.startsWith('google/');
    const getLiveBotSpan = () => (isCurrentActive()
        ? dom.chatHistory.querySelector(`span[data-stream-id="${streamId}"]`)
        : null);
    // Append the placeholder message with the current model's info
    if (isCurrentActive()) {
        appendMessage({ role: 'assistant', content: '', model: currentChat.model, ts: streamState.startedAt }, false, { isGoogle: isGoogleModel });
        const allBotSpans = dom.chatHistory.querySelectorAll('span[id^="bot-msg-"]');
        const initialSpan = allBotSpans[allBotSpans.length - 1];
        if (initialSpan) initialSpan.dataset.streamId = streamId;
    }

    if (isCurrentActive() && !getLiveBotSpan()) {
        delete state.activeStreams[targetChatId];
        syncStreamControlsForActiveChat();
        return;
    }

    const messagesToSend = [
        { role: 'system', content: resolveSystemPrompt(currentChat.systemPrompt) },
        ...currentChat.messages.filter(m => m.role === 'user' || m.role === 'assistant').slice(-CONTEXT_WINDOW_MESSAGES)
    ];

    const currentUser = state.auth.currentUser;
    if (!currentUser) {
        delete state.activeStreams[targetChatId];
        syncStreamControlsForActiveChat();
        const span = getLiveBotSpan();
        if (span) span.innerHTML = "<strong>Authentication Error:</strong> You are not signed in.";
        return;
    }

    const pickFasterModel = (excludeModel) => {
        const hasImgs = pendingAttachments.some((a) => a.kind === 'image');
        const hasPdfs = pendingAttachments.some((a) => a.kind === 'pdf');
        const mustHaveByok = !!byokState.byokOnly || pendingAttachments.length > 0;
        const candidates = Object.keys(MODEL_CONFIG).filter((k) => {
            if (k === excludeModel) return false;
            const c = modelCapabilities(k);
            if (hasImgs && !c.vision) return false;
            if (hasPdfs && !c.pdf) return false;
            if (mustHaveByok && !hasByokKeyForModel(k)) return false;
            const h = getModelHealth(k);
            if (h && h.status !== 'ok') return false;
            return true;
        });
        const measuredFast = candidates
            .map((k) => ({ key: k, ms: getModelHealth(k)?.latencyMs || 0 }))
            .filter((x) => x.ms > 0 && x.ms < 5000)
            .sort((a, b) => a.ms - b.ms);
        if (measuredFast.length) return measuredFast[0].key;
        const tierFast = candidates.find((k) => modelSpeedTier(k) === 'fast');
        if (tierFast) return tierFast;
        return candidates.find((k) => modelSpeedTier(k) !== 'slow') || null;
    };

    const liveTicker = setInterval(() => {
        if (streamDone || streamFailed || streamAborted) return;
        const span = getLiveBotSpan();
        if (!span) return;
        if (isSearchingLive && searchStartedAt !== null) {
            const elapsed = Math.max(1, Math.round((Date.now() - searchStartedAt) / 1000));
            const sLabel = span.querySelector('.sources-label');
            if (sLabel) sLabel.textContent = `${hasSearchUrls ? 'Browsing link & web…' : 'Searching the web…'} (${elapsed}s)`;
        }
        if (fullThinking && !fullReply && thinkingStartedAt !== null) {
            const elapsed = Math.max(1, Math.round((Date.now() - thinkingStartedAt) / 1000));
            const tLabel = span.querySelector('.thinking-label');
            if (tLabel) tLabel.textContent = `Thinking… (${elapsed}s)`;
        }
        // Live elapsed timer centered beside A (5s+), with a structured note card + one-row switch actions at 12s+.
        const typingEl = span.querySelector('.typing-indicator');
        if (!fullReply && !fullThinking && typingEl) {
            const waitSec = Math.floor((Date.now() - requestStartedAt) / 1000);
            if (waitSec >= 5) {
                let secLabel = typingEl.querySelector('.typing-sec-label');
                if (!secLabel) {
                    secLabel = document.createElement('span');
                    secLabel.className = 'typing-sec-label';
                    typingEl.appendChild(secLabel);
                }
                secLabel.textContent = `${waitSec}s`;

                if (waitSec >= 12) {
                    let card = span.querySelector('.wait-elapsed-hint');
                    if (!card) {
                        card = document.createElement('div');
                        card.className = 'wait-elapsed-hint';
                        card.setAttribute('role', 'status');

                        const head = document.createElement('div');
                        head.className = 'wait-note-head';
                        head.innerHTML = '<svg class="w-3.5 h-3.5 flex-shrink-0 text-amber" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg><span>Taking longer than usual</span>';

                        const actions = document.createElement('div');
                        actions.className = 'wait-actions-row';

                        const suggestedKey = pickFasterModel(currentChat.model);
                        const suggestedName = suggestedKey ? (MODEL_CONFIG[suggestedKey]?.name || suggestedKey) : '';
                        if (suggestedKey) {
                            const quickBtn = document.createElement('button');
                            quickBtn.type = 'button';
                            quickBtn.className = 'wait-switch-btn wait-switch-btn-primary';
                            quickBtn.textContent = `Switch to ${suggestedName}`;
                            quickBtn.addEventListener('click', (ev) => {
                                ev.stopPropagation();
                                currentAbortController.abort();
                                setTimeout(() => {
                                    const chat = state.chats[targetChatId];
                                    if (!chat) return;
                                    chat.model = suggestedKey;
                                    state.thinkingEnabled = false;
                                    state.webSearchEnabled = false;
                                    if (isCurrentActive()) {
                                        if (dom.modelSelectorLabel) dom.modelSelectorLabel.textContent = suggestedName;
                                        applyModelColorTheme(suggestedKey);
                                        syncComposerChips();
                                        updateComposerMeta();
                                    }
                                    const cu = state.auth?.currentUser;
                                    if (cu && state.db) {
                                        Promise.resolve(state.db.collection('users').doc(cu.uid).collection('chats').doc(targetChatId).update({ model: suggestedKey })).catch(() => {});
                                    }
                                    showToast(`Switched to ${suggestedName}. Send again whenever you're ready.`, 'info');
                                }, 30);
                            });
                            actions.appendChild(quickBtn);
                        }
                        const moreBtn = document.createElement('button');
                        moreBtn.type = 'button';
                        moreBtn.className = 'wait-switch-btn';
                        moreBtn.textContent = suggestedKey ? 'All models' : 'Switch model';
                        moreBtn.addEventListener('click', (ev) => {
                            ev.stopPropagation();
                            window.__abotOpenModelPanel?.();
                        });
                        actions.appendChild(moreBtn);

                        card.append(head, actions);
                        typingEl.insertAdjacentElement('afterend', card);
                    }
                }
            }
        } else {
            span.querySelector('.typing-sec-label')?.remove();
            span.querySelector('.wait-elapsed-hint')?.remove();
        }
    }, 1000);

    try {
        const cleanedMessages = messagesToSend.map(({ role, content }) => ({ role, content }));
        const caps = modelCapabilities(currentChat.model);
        const effectiveWebSearch = caps.alwaysWebSearch || (caps.webSearch && state.webSearchEnabled);
        const effectiveThinking = caps.alwaysThinks || (caps.thinking && state.thinkingEnabled);

        let isFirstChunk = true;
        const ensureStreamShell = (span) => {
            if (!span) return;
            if (!span.querySelector('.content-span')) {
                span.innerHTML = `<span class="thinking-slot"></span><span class="sources-slot"></span><span class="content-span">${TYPING_INDICATOR_HTML}</span><span class="blinking-cursor hidden"></span><span class="sources-footer-slot"></span>`;
            }
            isFirstChunk = false;
        };

        const syncSourcesDom = (live) => {
            if (!live && !didWebSearch && !collectedSources.length && !collectedSearchQueries.length) return;
            const span = getLiveBotSpan();
            if (!span) return;
            ensureStreamShell(span);
            const slot = span.querySelector('.sources-slot');
            if (!slot) return;
            const prevDetails = slot.querySelector('.sources-block');
            const isOpen = userToggledSources ? !!prevDetails?.open : false;
            slot.innerHTML = buildSourcesHtml(collectedSources, {
                live,
                searched: didWebSearch,
                hasUrls: hasSearchUrls,
                queries: collectedSearchQueries,
                durationSec: searchDurationSec,
                open: isOpen,
            });
            const detailsEl = slot.querySelector('.sources-block');
            if (detailsEl) {
                detailsEl.addEventListener('toggle', () => {
                    if (detailsEl.dataset.syncing === '1') return;
                    userToggledSources = true;
                    streamState.userToggledSources = true;
                });
            }
        };

        let usedPlaceholderQuery = false;
        if (effectiveWebSearch) {
            didWebSearch = true;
            isSearchingLive = true;
            searchStartedAt = Date.now();
            streamState.didWebSearch = true;
            streamState.isSearchingLive = true;
            const initialQuery = String(message || '').replace(/\s+/g, ' ').trim().slice(0, 120);
            if (initialQuery && !seenSearchQueries.has(initialQuery)) {
                seenSearchQueries.add(initialQuery);
                collectedSearchQueries.push(initialQuery);
                usedPlaceholderQuery = true;
            }
            syncSourcesDom(true);
        }

        const idToken = await currentUser.getIdToken(true);
        const reqHeaders = {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${idToken}`,
        };
        if (byokKey) reqHeaders['X-Provider-Key'] = byokKey;
        if (byokState.byokOnly) reqHeaders['X-BYOK-Only'] = 'true';
        if (isCustomEndpoint) {
            reqHeaders['X-BYOK-Provider'] = 'custom';
            reqHeaders['X-BYOK-Base-Url'] = byokBaseUrl;
            if (byokStripPrefix) reqHeaders['X-BYOK-Strip-Prefix'] = '1';
        } else if (isCustomOR) {
            reqHeaders['X-BYOK-Provider'] = 'openrouter';
        }

        const reqBody = {
            model: currentChat.model,
            messages: cleanedMessages,
            options: { webSearch: effectiveWebSearch, thinking: effectiveThinking },
        };
        if (byokKey && currentChat.params && typeof currentChat.params === 'object' && Object.keys(currentChat.params).length) {
            reqBody.params = currentChat.params;
        }
        if (byokKey && pendingAttachments.length) {
            reqBody.attachments = pendingAttachments.map(({ kind, name, mimeType, data, text }) => (
                kind === 'text' ? { kind, name, mimeType, text } : { kind, name, mimeType, data }
            ));
        }

        // Launch optional parallel BYOK-only compare stream right beside the primary reply.
        if (compareModelId) {
            const primarySpan = getLiveBotSpan();
            const proseEl = primarySpan?.closest('.prose');
            let cmpColBody = null;
            if (proseEl && !proseEl.querySelector('.compare-grid')) {
                const grid = document.createElement('div');
                grid.className = 'compare-grid';
                const col1 = document.createElement('div');
                col1.className = 'compare-col';
                const col2 = document.createElement('div');
                col2.className = 'compare-col';
                const cmpLabel = MODEL_CONFIG[compareModelId]?.name
                    || formatCustomModelName(isCustomEndpointModel(compareModelId) ? stripCustomEndpointPrefix(compareModelId) : compareModelId);
                const hdr = document.createElement('div');
                hdr.className = 'text-[11px] font-semibold text-muted mb-1.5';
                hdr.textContent = cmpLabel;
                cmpColBody = document.createElement('div');
                cmpColBody.className = 'compare-reply-body';
                cmpColBody.innerHTML = TYPING_INDICATOR_HTML;
                col2.append(hdr, cmpColBody);
                col1.appendChild(primarySpan);
                grid.append(col1, col2);
                proseEl.appendChild(grid);
            }
            const cmpCustomEp = isCustomEndpointModel(compareModelId);
            const cmpCustomOR = !cmpCustomEp && !MODEL_CONFIG[compareModelId] && isCustomOpenRouterModel(compareModelId);
            const cmpResolved = cmpCustomEp ? resolveCustomProviderForModel(compareModelId) : null;
            const cmpProv = getProviderForModel(compareModelId, cmpCustomOR);
            const cmpKey = cmpCustomEp ? (cmpResolved?.provider?.apiKey || '') : (byokState.keys[cmpProv] || '');
            const cmpHeaders = {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${idToken}`,
                'X-Provider-Key': cmpKey,
            };
            if (byokState.byokOnly) cmpHeaders['X-BYOK-Only'] = 'true';
            if (cmpCustomEp && cmpResolved?.provider?.baseUrl) {
                cmpHeaders['X-BYOK-Provider'] = 'custom';
                cmpHeaders['X-BYOK-Base-Url'] = cmpResolved.provider.baseUrl;
                if (cmpResolved.stripPrefix) cmpHeaders['X-BYOK-Strip-Prefix'] = '1';
            } else if (cmpCustomOR) {
                cmpHeaders['X-BYOK-Provider'] = 'openrouter';
            }
            const cmpStart = Date.now();
            comparePromise = (async () => {
                let cmpText = '';
                try {
                    const cmpResp = await fetch('/api/chat', {
                        method: 'POST',
                        headers: cmpHeaders,
                        body: JSON.stringify({
                            model: compareModelId,
                            messages: cleanedMessages,
                            options: { webSearch: false, thinking: false },
                            ...(currentChat.params && Object.keys(currentChat.params).length ? { params: currentChat.params } : {}),
                        }),
                        signal: currentAbortController.signal,
                    });
                    if (!cmpResp.ok || !cmpResp.body) {
                        compareResult = { model: compareModelId, content: `Compare failed (HTTP ${cmpResp.status}).`, isError: true };
                        if (cmpColBody) cmpColBody.innerHTML = `<div class="text-sm text-danger">⚠️ ${escapeHtmlStr(compareResult.content)}</div>`;
                        return;
                    }
                    const cmpReader = cmpResp.body.getReader();
                    const cmpDecoder = new TextDecoder();
                    let cmpBuf = '';
                    while (true) {
                        const { done, value } = await cmpReader.read();
                        if (done) break;
                        cmpBuf += cmpDecoder.decode(value, { stream: true });
                        while (cmpBuf.includes('\n\n')) {
                            const idx = cmpBuf.indexOf('\n\n');
                            const cChunk = cmpBuf.slice(0, idx).trim();
                            cmpBuf = cmpBuf.slice(idx + 2);
                            if (cChunk.startsWith('data: ')) {
                                const j = cChunk.slice(6).trim();
                                if (j === '[DONE]') continue;
                                try {
                                    const p = JSON.parse(j);
                                    const d = p.choices?.[0]?.delta?.content || p.candidates?.[0]?.content?.parts?.[0]?.text || '';
                                    if (typeof d === 'string' && d) {
                                        cmpText += d;
                                        if (cmpColBody) cmpColBody.innerHTML = renderMarkdownDual(cmpText);
                                    }
                                } catch { }
                            }
                        }
                    }
                    compareResult = {
                        model: compareModelId,
                        content: cmpText,
                        durationSec: Math.max(0.1, Math.round((Date.now() - cmpStart) / 100) / 10),
                    };
                    recordModelHealth(compareModelId, { latencyMs: Date.now() - cmpStart, status: 'ok' });
                } catch {
                    compareResult = { model: compareModelId, content: cmpText || 'Compare stream interrupted.', isError: !cmpText };
                    if (cmpColBody && !cmpText) cmpColBody.innerHTML = `<div class="text-sm text-danger">⚠️ Compare stream interrupted.</div>`;
                }
            })();
        }

        const response = await fetch('/api/chat', {
            method: 'POST',
            headers: reqHeaders,
            body: JSON.stringify(reqBody),
            signal: currentAbortController.signal
        });

        if (!response.ok) {
            let errorMsg = "Could not get response from the server.";
            try {
                const errData = await response.json();
                if (errData && typeof errData.error === 'string') {
                    errorMsg = errData.error;
                }
            } catch {
                // Ignore json parse error
            }
            throw new Error(errorMsg);
        }

        if (!response.body) throw new Error("Response body is missing.");

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });

            while (buffer.includes('\n\n')) {
                const endOfChunk = buffer.indexOf('\n\n');
                const chunk = buffer.substring(0, endOfChunk).trim();
                buffer = buffer.substring(endOfChunk + 2);

                if (chunk.startsWith('event: error')) {
                    // v2.0.13: persist the error as a real assistant message.
                    // It used to be DOM-only, and the title-generation rename in
                    // the finally block re-rendered the chat ~2s later — wiping
                    // the error (the "error vanishes" bug).
                    const dataLine = chunk.split('\n').find(l => l.startsWith('data: '));
                    let errMsg = 'Something went wrong while generating a response. Please try again.';
                    try {
                        const errorPayload = dataLine ? JSON.parse(dataLine.substring(6)) : {};
                        errMsg = errorPayload.message || errMsg;
                        if (errorPayload.code === 'rate_limited' || errorPayload.code === 'model_unavailable' || errorPayload.code === 'timeout') {
                            recordModelHealth(currentChat.model, {
                                latencyMs: errorPayload.code === 'timeout' ? (Date.now() - requestStartedAt) : null,
                                status: errorPayload.code,
                            });
                        }
                        console.error('[ABot] stream error:', errorPayload.code || 'unknown', '-', errMsg);
                    } catch { }
                    streamFailed = true;
                    streamDone = true; // 2.1.3: kill any pending throttled flush — it must not overwrite the error card
                    // v2.0.20: the loading bubble BECOMES the error card (in
                    // place) — the user sees one bubble morph, never a second
                    // one appearing next to the placeholder.
                    const safeErr = escapeHtmlStr(errMsg);
                    const errSpan = getLiveBotSpan();
                    if (errSpan) {
                        errSpan.innerHTML =
                            `<div class="text-sm leading-6 text-danger select-none" role="alert">⚠️ ${safeErr}</div>${ERROR_ACTIONS_HTML}`;
                        // 2.2.4 (audit): these morphed-in cards bypass the
                        // index-based wiring inside appendMessage — attach here.
                        errSpan.querySelector('.retry-btn')?.addEventListener('click', (e) => { e.stopPropagation(); regenerateLastResponse(); });
                        errSpan.querySelector('.switch-model-btn')?.addEventListener('click', (e) => { e.stopPropagation(); window.__abotOpenModelPanel?.(); });
                        // 2.4.15: strip the placeholder's copy · speak pair — the
                        // error card morphs in and offers no copy affordance.
                        errSpan.closest('.message-container')?.querySelectorAll('.copy-message-btn, .speak-btn').forEach((btn) => btn.remove());
                    } else if (isCurrentActive()) {
                        dom.chatHistory.querySelector('.typing-indicator')?.closest('.message-container')?.remove();
                        const now = currentChat.messages.length;
                        appendMessage({ role: 'assistant', content: errMsg, model: currentChat.model, isError: true }, false, { index: now });
                    }
                    const errorMsg = { role: 'assistant', content: errMsg, model: currentChat.model, isError: true, ts: Date.now() };
                    currentChat.messages.push(errorMsg);
                    return;
                }

                if (chunk.startsWith('data: ')) {
                    const jsonStr = chunk.substring(6).trim();
                    if (jsonStr === '[DONE]') continue;
                    try {
                        const parsed = JSON.parse(jsonStr);
                        if (parsed.abot_usage && Number.isFinite(parsed.abot_usage.totalTokens)) {
                            usageTokens = parsed.abot_usage.totalTokens;
                        } else if (parsed.usage && Number.isFinite(parsed.usage.total_tokens)) {
                            usageTokens = parsed.usage.total_tokens;
                        }

                        const syncThinkingDom = (live) => {
                            if (!fullThinking) return;
                            const span = getLiveBotSpan();
                            if (!span) return;
                            ensureStreamShell(span);
                            const slot = span.querySelector('.thinking-slot');
                            if (!slot) return;
                            let details = slot.querySelector('.thinking-block');
                            if (!details) {
                                slot.innerHTML = buildThinkingHtml(fullThinking, { live, durationSec: thinkingDurationSec, open: live && !userToggledThinking });
                                details = slot.querySelector('.thinking-block');
                                details?.addEventListener('toggle', () => {
                                    userToggledThinking = true;
                                    streamState.userToggledThinking = true;
                                });
                            } else {
                                const bodyEl = details.querySelector('.thinking-body');
                                if (bodyEl) bodyEl.innerHTML = renderMarkdownDual(fullThinking);
                                const labelEl = details.querySelector('.thinking-label');
                                if (labelEl) {
                                    labelEl.textContent = live
                                        ? 'Thinking…'
                                        : (Number.isFinite(thinkingDurationSec) && thinkingDurationSec > 0 ? `Thought for ${thinkingDurationSec}s` : 'Thought process');
                                }
                                if (!live) {
                                    details.querySelector('.thinking-pulse')?.remove();
                                    if (!userToggledThinking) details.open = false;
                                }
                            }
                        };

                        const searchEvent = extractSearchEventFromPayload(parsed);
                        const incomingSources = extractSourcesFromPayload(parsed);
                        let searchUpdated = false;
                        if (searchEvent.searching) {
                            didWebSearch = true;
                            isSearchingLive = true;
                            if (searchStartedAt === null) searchStartedAt = Date.now();
                            if (searchEvent.searching.hasUrls) hasSearchUrls = true;
                            streamState.didWebSearch = true;
                            streamState.isSearchingLive = true;
                            streamState.hasSearchUrls = hasSearchUrls;
                            if (searchEvent.searching.query && !seenSearchQueries.has(searchEvent.searching.query)) {
                                if (usedPlaceholderQuery) {
                                    seenSearchQueries.clear();
                                    collectedSearchQueries.length = 0;
                                    usedPlaceholderQuery = false;
                                }
                                seenSearchQueries.add(searchEvent.searching.query);
                                collectedSearchQueries.push(searchEvent.searching.query);
                            }
                            searchUpdated = true;
                        }
                        if (searchEvent.queries.length) {
                            didWebSearch = true;
                            streamState.didWebSearch = true;
                            if (usedPlaceholderQuery || (!seenSearchQueries.has(searchEvent.queries[0]) && collectedSearchQueries.length === 1)) {
                                seenSearchQueries.clear();
                                collectedSearchQueries.length = 0;
                                usedPlaceholderQuery = false;
                            }
                            for (const q of searchEvent.queries) {
                                if (!seenSearchQueries.has(q)) {
                                    seenSearchQueries.add(q);
                                    collectedSearchQueries.push(q);
                                }
                            }
                            searchUpdated = true;
                        }
                        if (incomingSources.length) {
                            for (const s of incomingSources) {
                                if (!seenSourceUrls.has(s.url)) {
                                    seenSourceUrls.add(s.url);
                                    collectedSources.push(s);
                                    searchUpdated = true;
                                }
                            }
                        }
                        if (searchEvent.hasSourcesEvent || incomingSources.length) {
                            didWebSearch = true;
                            isSearchingLive = false;
                            if (searchStartedAt !== null && searchDurationSec === null) {
                                searchDurationSec = Math.max(1, Math.round((Date.now() - searchStartedAt) / 1000));
                                streamState.searchDurationSec = searchDurationSec;
                            }
                            streamState.didWebSearch = true;
                            streamState.isSearchingLive = false;
                            searchUpdated = true;
                        }
                        if (searchUpdated) {
                            syncSourcesDom(isSearchingLive);
                        }

                        let reasoningDelta = extractReasoningDelta(parsed);
                        const deltaContent = parsed.choices?.[0]?.delta?.content;
                        const textFromDeltaContent = Array.isArray(deltaContent)
                            ? deltaContent.map((p) => (typeof p === 'string' ? p : (p && typeof p.text === 'string' ? p.text : ''))).join('')
                            : (typeof deltaContent === 'string' ? deltaContent : '');
                        const rawContent = (parsed.candidates?.[0]?.content?.parts?.[0]?.text) || textFromDeltaContent || '';
                        let contentDelta = '';
                        if (rawContent) {
                            const split = thinkSplitter.feed(rawContent);
                            if (split.retroThink) {
                                // Move text streamed prior to unmatched </think> out of convo into thinking block
                                fullThinking = [fullThinking, fullReply, split.thinkingDelta].filter(Boolean).join('');
                                fullReply = '';
                                streamState.fullThinking = fullThinking;
                                streamState.fullReply = '';
                                firstContentRendered = false;
                                if (thinkingStartedAt === null) {
                                    thinkingStartedAt = Date.now();
                                    streamState.thinkingStartedAt = thinkingStartedAt;
                                }
                                const ch = getLiveBotSpan()?.querySelector('.content-span');
                                if (ch) ch.innerHTML = '';
                                syncThinkingDom(!split.contentDelta);
                            } else if (split.thinkingDelta) {
                                reasoningDelta += split.thinkingDelta;
                            }
                            contentDelta = split.contentDelta;
                        }

                        if (reasoningDelta) {
                            if (thinkingStartedAt === null) {
                                thinkingStartedAt = Date.now();
                                streamState.thinkingStartedAt = thinkingStartedAt;
                            }
                            fullThinking += reasoningDelta;
                            streamState.fullThinking = fullThinking;
                            syncThinkingDom(!fullReply);
                        }

                        if (contentDelta) {
                            if (fullThinking && thinkingDurationSec === null && thinkingStartedAt !== null) {
                                thinkingDurationSec = Math.max(1, Math.round((Date.now() - thinkingStartedAt) / 1000));
                                streamState.thinkingDurationSec = thinkingDurationSec;
                                syncThinkingDom(false);
                            }
                            fullReply += contentDelta;
                            streamState.fullReply = fullReply;

                            const activeSpan = getLiveBotSpan();
                            if (!firstContentRendered && activeSpan) {
                                activeSpan.querySelector('.wait-elapsed-hint')?.remove();
                                ensureStreamShell(activeSpan);
                                const ch = activeSpan.querySelector('.content-span');
                                if (ch) ch.innerHTML = renderMarkdownDual(fullReply);
                                activeSpan.querySelector('.blinking-cursor')?.classList.remove('hidden');
                                firstContentRendered = true;
                            } else {
                                // 2.1.3 (B-47): throttle markdown + innerHTML to ~100ms per flush.
                                streamFlushNeeded = true;
                                if (!streamFlushScheduled) {
                                    streamFlushScheduled = true;
                                    setTimeout(() => {
                                        streamFlushScheduled = false;
                                        if (streamDone || !streamFlushNeeded) return;
                                        streamFlushNeeded = false;
                                        const flushSpan = getLiveBotSpan();
                                        if (!flushSpan) return;
                                        ensureStreamShell(flushSpan);
                                        if (fullThinking && !fullReply) syncThinkingDom(true);
                                        const contentHolder = flushSpan.querySelector('.content-span');
                                        if (contentHolder && fullReply) {
                                            contentHolder.innerHTML = renderMarkdownDual(fullReply);
                                            flushSpan.querySelector('.blinking-cursor')?.classList.remove('hidden');
                                        }
                                        window.__abotFollowBottom?.();
                                    }, 100);
                                }
                            }
                        } else if (reasoningDelta) {
                            streamFlushNeeded = true;
                            if (!streamFlushScheduled) {
                                streamFlushScheduled = true;
                                setTimeout(() => {
                                    streamFlushScheduled = false;
                                    if (streamDone || !streamFlushNeeded) return;
                                    streamFlushNeeded = false;
                                    syncThinkingDom(!fullReply);
                                    window.__abotFollowBottom?.();
                                }, 100);
                            }
                        }
                    } catch {
                        console.warn("Could not parse JSON chunk:", jsonStr);
                    }
                }
            }
            // A1: intentionally NO in-stream auto-scroll — the user reads the
            // first lines and scrolls down when they choose (E1 pill covers
            // "catch up" if they scrolled away mid-stream).
        }

        // 2.1.3 (B-47): stream over — flush any trailing inline <think> tail and finalize UI.
        streamDone = true;
        const tail = thinkSplitter.flush();
        if (tail.thinkingDelta) fullThinking += tail.thinkingDelta;
        if (tail.contentDelta) fullReply += tail.contentDelta;
        if (fullThinking && thinkingDurationSec === null && thinkingStartedAt !== null) {
            thinkingDurationSec = Math.max(1, Math.round((Date.now() - thinkingStartedAt) / 1000));
        }
        if (didWebSearch && searchDurationSec === null && searchStartedAt !== null) {
            searchDurationSec = Math.max(1, Math.round((Date.now() - searchStartedAt) / 1000));
        }
        isSearchingLive = false;

        const elapsedMs = Math.max(1, Date.now() - requestStartedAt);
        const durationSec = Math.max(0.1, Math.round(elapsedMs / 100) / 10);
        recordModelHealth(currentChat.model, { latencyMs: elapsedMs, status: 'ok' });
        if (comparePromise) {
            await comparePromise.catch(() => {});
        }
        const assistantMsg = {
            role: 'assistant',
            content: fullReply,
            model: currentChat.model,
            ts: Date.now(),
            durationSec,
            chars: fullReply.length,
        };
        if (Number.isFinite(usageTokens) && usageTokens > 0) assistantMsg.tokens = usageTokens;
        if (compareResult) assistantMsg.compare = compareResult;
        if (fullThinking) assistantMsg.thinking = fullThinking;
        if (Number.isFinite(thinkingDurationSec)) assistantMsg.thinkingDurationSec = thinkingDurationSec;
        if (didWebSearch) assistantMsg.searched = true;
        if (collectedSearchQueries.length) assistantMsg.searchQueries = collectedSearchQueries;
        if (Number.isFinite(searchDurationSec)) assistantMsg.searchDurationSec = searchDurationSec;
        if (collectedSources.length) assistantMsg.sources = collectedSources;
        currentChat.messages.push(assistantMsg);

        const finalSpan = getLiveBotSpan();
        if (finalSpan && readResponseStatsPref()) {
            const hdrRow = finalSpan.closest('.message-container')?.querySelector('.msg-timestamp')?.parentElement;
            if (hdrRow && !hdrRow.querySelector('.response-stats-chip')) {
                const chip = document.createElement('span');
                chip.className = 'response-stats-chip';
                chip.textContent = formatResponseStats({ durationSec, chars: fullReply.length, tokens: usageTokens });
                const actionsBox = hdrRow.querySelector('.ml-auto');
                if (actionsBox) hdrRow.insertBefore(chip, actionsBox);
                else hdrRow.appendChild(chip);
            }
        }

        if (finalSpan) {
            if (!finalSpan.querySelector('.content-span') && (fullThinking || fullReply || didWebSearch || collectedSources.length)) {
                finalSpan.innerHTML = '<span class="thinking-slot"></span><span class="sources-slot"></span><span class="content-span"></span><span class="sources-footer-slot"></span>';
                isFirstChunk = false;
            }
            const thinkingSlot = finalSpan.querySelector('.thinking-slot');
            if (thinkingSlot && fullThinking) {
                thinkingSlot.innerHTML = buildThinkingHtml(fullThinking, { live: false, durationSec: thinkingDurationSec, open: false });
            }
            const contentHolder = finalSpan.querySelector('.content-span');
            const cursor = finalSpan.querySelector('.blinking-cursor');
            if (contentHolder) contentHolder.innerHTML = renderMarkdownDual(fullReply);
            if (cursor) cursor.remove();
            const sourcesSlot = finalSpan.querySelector('.sources-slot');
            if (sourcesSlot && (didWebSearch || collectedSources.length || collectedSearchQueries.length)) {
                sourcesSlot.innerHTML = buildSourcesHtml(collectedSources, {
                    live: false,
                    searched: didWebSearch,
                    hasUrls: hasSearchUrls,
                    queries: collectedSearchQueries,
                    durationSec: searchDurationSec,
                    open: false,
                });
            }
            const sourcesFooterSlot = finalSpan.querySelector('.sources-footer-slot');
            if (sourcesFooterSlot && collectedSources.length) {
                sourcesFooterSlot.innerHTML = buildSourcesFooterHtml(collectedSources, { open: false });
            }

            const proseRoot = finalSpan.closest('.prose');
            proseRoot?.querySelectorAll('pre code').forEach(block => {
                decorateCodeBlock(block); // 2.9.7: header + language label + Lines + Wrap + Save + Copy
                highlightWhenReady(block);
            });
            renderRichBlocks(proseRoot);
            renderPromptNav();

            // 2.4.9: reply finished — reveal the static end-of-reply action row.
            attachEndActionRow(finalSpan, currentChat.messages.length - 1);
            if (localStorage.getItem('abot-auto-tts') === 'true' && fullReply) {
                speakText(fullReply);
            }
        } else if (isFirstChunk) {
            isFirstChunk = false;
        }


    } catch (error) {
        if (error.name === 'AbortError') {
            console.log("Chat generation aborted. Saving partial response.");
            streamDone = true;
            streamAborted = true;
            const tail = thinkSplitter.flush();
            if (tail.thinkingDelta) fullThinking += tail.thinkingDelta;
            if (tail.contentDelta) fullReply += tail.contentDelta;
            if (fullThinking && thinkingDurationSec === null && thinkingStartedAt !== null) {
                thinkingDurationSec = Math.max(1, Math.round((Date.now() - thinkingStartedAt) / 1000));
            }
            if (didWebSearch && searchDurationSec === null && searchStartedAt !== null) {
                searchDurationSec = Math.max(1, Math.round((Date.now() - searchStartedAt) / 1000));
            }
            isSearchingLive = false;
            const finalContent = fullReply || "";
            const abortedMsg = { role: 'assistant', content: finalContent, isStopped: true, model: currentChat.model, ts: Date.now() };
            if (fullThinking) abortedMsg.thinking = fullThinking;
            if (Number.isFinite(thinkingDurationSec)) abortedMsg.thinkingDurationSec = thinkingDurationSec;
            if (didWebSearch) abortedMsg.searched = true;
            if (collectedSearchQueries.length) abortedMsg.searchQueries = collectedSearchQueries;
            if (Number.isFinite(searchDurationSec)) abortedMsg.searchDurationSec = searchDurationSec;
            if (collectedSources.length) abortedMsg.sources = collectedSources;
            currentChat.messages.push(abortedMsg);

            const abortSpan = getLiveBotSpan();
            if (abortSpan) {
                const thHtml = buildThinkingHtml(fullThinking, { live: false, durationSec: thinkingDurationSec, open: false });
                const srcHtml = buildSourcesHtml(collectedSources, {
                    live: false,
                    searched: didWebSearch,
                    hasUrls: hasSearchUrls,
                    queries: collectedSearchQueries,
                    durationSec: searchDurationSec,
                    open: false,
                });
                const sourcesFooterHtml = buildSourcesFooterHtml(collectedSources, { open: false });
                const stoppedHtml = buildStoppedNoticeHtml(!!finalContent.trim());
                abortSpan.innerHTML = `${thHtml}${srcHtml}<span class="content-span">${renderMarkdownDual(finalContent)}</span>${stoppedHtml}${sourcesFooterHtml}`;
                abortSpan.closest('.prose')?.querySelectorAll('pre code').forEach(block => {
                    decorateCodeBlock(block);
                    highlightWhenReady(block);
                });
                renderRichBlocks(abortSpan.closest('.prose'));
                // 2.4.9: a stopped generation is finished too — show the end row.
                attachEndActionRow(abortSpan, currentChat.messages.length - 1);
            }
        } else {
            console.error("sendMessage stream error:", error);
            streamFailed = true;
            streamDone = true; // 2.1.3: pending throttled flush must not overwrite the error card
            const netErrMsg = { role: 'assistant', content: 'Connection error: ' + (error.message || 'could not reach the server.'), model: currentChat.model, isError: true, ts: Date.now() };
            currentChat.messages.push(netErrMsg);
            if (isCurrentActive()) {
                dom.chatHistory.querySelector('.typing-indicator')?.closest('.message-container')?.remove();
                appendMessage(netErrMsg, false, { index: currentChat.messages.length - 1 });
            }
        }
    }
    finally {
        clearInterval(liveTicker);
        // --- 2.4.15 / 3.0.2: clear this chat's stream slot FIRST and sync the
        // composer controls if the user is still viewing targetChatId.
        delete state.activeStreams[targetChatId];
        if (isCurrentActive()) {
            syncStreamControlsForActiveChat();
            syncComposerChips();
            updateComposerMeta();
            window.__abotUnlockScroll?.();
            window.__abotSyncScrollPadding?.();
            window.__abotFollowBottom?.();
        }

        // 2. Save the final state of the chat to Firestore.
        // v2.1.4 audit fix (BUG-1): if the user DELETED this chat mid-stream,
        // skip the save — update() on the missing doc silently re-created a
        // zombie chat containing the streamed reply.
        // 3.0.1: save targeting targetChatId, preventing cross-chat Firestore doc clobbering.
        const chatStillExists = !!state.chats[targetChatId];
        if (!chatStillExists) {
            console.log('[ABot] chat deleted mid-stream — skipping final save');
        }
        try {
        if (chatStillExists) {
            const chatDocRef = state.db.collection('users').doc(activeUser.uid).collection('chats').doc(targetChatId);
            await chatDocRef.update({
                messages: currentChat.messages,
                name: currentChat.name
            });
        }
        } catch (dbError) {
            console.error("Error saving final chat state to Firestore:", dbError);
        }

        // 3. Generate the title if it was the first message.
        // v2.0.13: not after a failed stream — a failed first message keeps
        // "New Chat" (the retry via regenerate will title it on success).
        if (isFirstUserMessage && !streamFailed && !streamAborted) {
            try {
                const conversationForTitle = currentChat.messages.slice(0, 2).map(m => `${m.role}: ${m.content}`).join('\n');
                const titlePrompt = `Based on this conversation, create a concise, 5-word-or-less title. Do not use quotation marks.\n\n---\n${conversationForTitle}`;
                const idToken = await activeUser.getIdToken(true);
                const response = await fetch('/api/chat', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
                    body: JSON.stringify({ model: 'google/gemini-3.5-flash-lite', messages: [{ role: 'user', content: titlePrompt }] }) // 2.2.4 (audit): registry id refreshed (was gemini-2.5-flash, retired)
                });
                if (!response.ok || !response.body) {
                    console.error('Could not generate title: HTTP', response.status);
                    await renameChat(targetChatId, message.substring(0, 30)); // Fallback
                } else {
                    const reader = response.body.getReader();
                    const decoder = new TextDecoder();
                    let title = "";
                    let titleBuf = "";
                    const readTitleLine = (line) => {
                        const trimmed = line.trim();
                        if (!trimmed.startsWith('data:')) return;
                        const jsonStr = trimmed.slice(5).trim();
                        if (!jsonStr || jsonStr === '[DONE]') return;
                        try {
                            const parsed = JSON.parse(jsonStr);
                            title += (parsed.candidates?.[0]?.content?.parts?.[0]?.text) || (parsed.choices?.[0]?.delta?.content) || '';
                        } catch { }
                    };
                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        titleBuf += decoder.decode(value, { stream: true });
                        const lines = titleBuf.split('\n');
                        titleBuf = lines.pop() || '';
                        for (const line of lines) readTitleLine(line);
                    }
                    titleBuf += decoder.decode();
                    if (titleBuf.trim()) {
                        for (const line of titleBuf.split('\n')) readTitleLine(line);
                    }
                    if (title.trim()) {
                        await renameChat(targetChatId, title.trim().replace(/^["']|["']$/g, ''));
                    }
                }
            } catch (titleError) {
                console.error("Could not generate title:", titleError);
                await renameChat(targetChatId, message.substring(0, 30)); // Fallback
            }
        } else if (isFirstUserMessage && streamAborted) {
            await renameChat(targetChatId, message.substring(0, 30));
        }
    }
};

// v1.0.6: the new-chat screen centers the composer and offers
// ready-made prompts UNDER it. `chat-empty` on <body> switches the layout (CSS),
// and the pills live outside the scroll area so they land below the composer
// instead of above it. 2.3.5: the old two-line cards became a
// single-line pill row; still click-to-fill only — zero extra AI calls.
const SUGGESTIONS = [
    { label: 'Explain a concept', prompt: 'Explain how large language models work, in simple terms.' },
    { label: 'Brainstorm ideas', prompt: 'Brainstorm 10 names for a warm, minimal AI chat app.' },
    { label: 'Help me write', prompt: 'Help me write a short, friendly follow-up email to a client.' },
    { label: 'Debug my code', prompt: 'I will paste some code — help me find and fix the bug.' },
    { label: 'Plan a trip', prompt: 'Plan a relaxed 5-day city trip for me, with a light daily schedule.' },
    { label: 'Check my reasoning', prompt: 'I will share an argument — check my reasoning and point out weak spots.' },
    { label: 'Summarize a text', prompt: 'I will paste a long text — summarize it into a few clear bullet points.' },
    { label: 'Translate something', prompt: 'Help me translate a short message into clear, natural English.' },
];

const setEmptyMode = (isEmpty) => {
    document.body.classList.toggle('chat-empty', isEmpty);
    dom.emptyWelcome?.classList.toggle('hidden', !isEmpty);
    dom.emptySuggestions?.classList.toggle('hidden', !isEmpty);
    // 2.3.4: the header centre hosts the brand mark whenever a real chat is on
    // screen; the empty landing keeps its own (bigger) logo instead.
    dom.headerLogo?.classList.toggle('opacity-0', isEmpty);

    if (!isEmpty) {
        if (dom.emptyWelcome) dom.emptyWelcome.innerHTML = '';
        if (dom.emptySuggestions) dom.emptySuggestions.innerHTML = '';
        return;
    }
    if (!dom.emptySuggestions) return;

    dom.emptySuggestions.innerHTML = `
        <div class="flex flex-wrap justify-center gap-2">
            ${SUGGESTIONS.map(sg => `
                <button type="button" class="suggestion-pill suggestion-enter inline-flex items-center whitespace-nowrap px-3.5 py-1.5 rounded-full border border-hairline bg-raised text-xs font-medium text-body cursor-pointer transition-[box-shadow,transform,border-color,color] duration-base ease-out active:scale-[0.98] hover:text-ink" data-prompt="${sg.prompt.replace(/"/g, '&quot;')}">${sg.label}</button>`).join('')}
        </div>`;
    dom.emptySuggestions.classList.remove('hidden');
    dom.emptySuggestions.querySelectorAll('.suggestion-pill').forEach(pill => {
        pill.addEventListener('click', () => { dom.messageInput.value = pill.dataset.prompt; dom.messageInput.focus(); });
    });
};

// 2.3.4: first-send logo flight — the landing logo glides from
// its spot above the composer into the header's centre mark. FLIP: measure both
// rects, animate the header logo from the landing position back to rest
// (transform-only, 300ms, --ease-drawer curve; skipped only on no-WAAPI
// browsers — the reduced-motion skip was removed in 2.4.4).
const flyLogoToHeader = (fromRect) => {
    const logo = dom.headerLogo;
    if (!logo || !fromRect?.width) return;
    if (typeof logo.animate !== 'function') return;
    const to = logo.getBoundingClientRect();
    if (!to.width) return;
    const dx = (fromRect.left + fromRect.width / 2) - (to.left + to.width / 2);
    const dy = (fromRect.top + fromRect.height / 2) - (to.top + to.height / 2);
    const scale = fromRect.width / to.width;
    logo.animate(
        [
            { transform: `translate(${dx}px, ${dy}px) scale(${scale})` },
            { transform: 'none' }
        ],
        { duration: 300, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
    );
};

const renderEmptyState = () => {
    setEmptyMode(true);
    dom.chatHistory.innerHTML = ''; // nothing to scroll — the landing lives in the dock
    // v1.0.6: the greeting renders ABOVE the composer inside the dock, so the
    // whole new-chat block (greeting · composer · suggestions) centres as one
    // unit instead of the old full-height block fighting the fixed dock.
    if (!dom.emptyWelcome) return;
    dom.emptyWelcome.innerHTML = `
        <div class="relative flex flex-col items-center justify-center text-center">
            <div class="empty-glow" aria-hidden="true"></div>
            <img id="emptyLogo" src="/logo.png" alt="" aria-hidden="true" class="logo-mark h-12 w-12 rounded-xl mb-4 select-none shadow-soft" draggable="false">
            <h2 class="font-display text-2xl md:text-3xl leading-tight text-ink mb-2 tracking-tight">How can I help today?</h2>
            <p class="text-muted text-sm max-w-sm">Pick a suggestion below or type your own prompt.</p>
        </div>`;
};

export const renderActiveChat = () => {
    if (!state.activeChatId || !state.chats[state.activeChatId]) {
        renderEmptyState();
        if (dom.headerChatTitle) dom.headerChatTitle.textContent = 'ABot';
        dom.modelSelectorLabel.textContent = 'Select Model';
        return;
    }
    const chat = state.chats[state.activeChatId];
    // 2.0.30: migrate stale model ids — a saved chat holding an id that is no
    // longer in the catalog (e.g. the pre-2.0.30 bare NVIDIA ids like
    // 'z-ai/glm-5.3', re-keyed under the 'nvidia/' routing prefix) would keep
    // sending a dead id to the wrong provider on every message.
    if (!MODEL_CONFIG[chat.model] && !isCustomOpenRouterModel(chat.model) && !isConfiguredCustomEndpointModel(chat.model)) {
        chat.model = Object.keys(MODEL_CONFIG)[0];
        const cu = state.auth.currentUser;
        if (cu && state.db) {
            state.db.collection('users').doc(cu.uid).collection('chats').doc(state.activeChatId)
                .update({ model: chat.model })
                .catch((err) => console.error('Failed to migrate stale model in DB', err));
        }
    }
    dom.chatHistory.innerHTML = '';
    if (chat.messages && chat.messages.length === 1 && isEmptyChat(chat)) {
        chat.messages = [];
    }
    if ((!chat.messages || chat.messages.length === 0) && !state.activeStreams?.[String(state.activeChatId)]) {
        renderEmptyState();
    } else {
        setEmptyMode(false);
        (chat.messages || []).forEach((msg, index) => appendMessage(msg, true, { index }));
        const liveStream = state.activeStreams?.[String(state.activeChatId)];
        if (liveStream) {
            appendMessage(
                { role: 'assistant', content: '', model: liveStream.model, ts: liveStream.startedAt },
                false,
                { isGoogle: liveStream.model.startsWith('google/') }
            );
            const allBotSpans = dom.chatHistory.querySelectorAll('span[id^="bot-msg-"]');
            const span = allBotSpans[allBotSpans.length - 1];
            if (span) {
                span.dataset.streamId = liveStream.streamId;
                if (liveStream.fullThinking || liveStream.fullReply || liveStream.didWebSearch || liveStream.collectedSources.length) {
                    const thHtml = buildThinkingHtml(liveStream.fullThinking, {
                        live: !liveStream.fullReply,
                        durationSec: liveStream.thinkingDurationSec,
                        open: !liveStream.fullReply && !liveStream.userToggledThinking,
                    });
                    const contentHtml = liveStream.fullReply ? renderMarkdownDual(liveStream.fullReply) : TYPING_INDICATOR_HTML;
                    const srcHtml = buildSourcesHtml(liveStream.collectedSources, {
                        live: !!liveStream.isSearchingLive,
                        searched: !!liveStream.didWebSearch,
                        hasUrls: !!liveStream.hasSearchUrls,
                        queries: liveStream.collectedSearchQueries,
                        durationSec: liveStream.searchDurationSec,
                        open: false,
                    });
                    const footerHtml = buildSourcesFooterHtml(liveStream.collectedSources, { open: false });
                    span.innerHTML = `<span class="thinking-slot">${thHtml}</span><span class="sources-slot">${srcHtml}</span><span class="content-span">${contentHtml}</span><span class="blinking-cursor${liveStream.fullReply ? '' : ' hidden'}"></span><span class="sources-footer-slot">${footerHtml}</span>`;
                }
            }
        }
    }
    // Update header elements
    if (dom.headerChatTitle) dom.headerChatTitle.textContent = chat.name;
    dom.modelSelectorLabel.textContent = MODEL_CONFIG[chat.model]?.name
        || (isCustomEndpointModel(chat.model)
            ? formatCustomModelName(stripCustomEndpointPrefix(chat.model))
            : isCustomOpenRouterModel(chat.model)
                ? formatCustomModelName(chat.model)
                : 'Select Model');
    applyModelColorTheme(chat.model);
    syncComposerChips();
    syncStreamControlsForActiveChat();
    updateComposerMeta();
    renderPromptNav();
    // v2.0.18: re-renders (chat switch, model switch, timestamp toggle) land
    // the view wherever the old scroll was — pin to the newest content when
    // the user is in follow mode so replies never sit behind the composer.
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => { window.__abotFollowBottom?.(); window.__abotUpdateScrollProgress?.(); });
    } else {
        window.__abotFollowBottom?.();
        window.__abotUpdateScrollProgress?.();
    }
};

// E2 : drop the trailing assistant reply, keep the last user
// prompt, and send it again. Costs one extra AI call per use.
export const regenerateLastResponse = () => {
    if (state.isStreaming) return;
    const chat = state.chats[state.activeChatId];
    if (!chat || !Array.isArray(chat.messages) || !chat.messages.length) return;
    while (chat.messages.length && chat.messages[chat.messages.length - 1].role === 'assistant') chat.messages.pop();
    const last = chat.messages[chat.messages.length - 1];
    if (!last || last.role !== 'user') return;
    const text = last.content;
    chat.messages.pop(); // sendMessage re-appends it fresh
    renderActiveChat();
    dom.messageInput.value = text;
    sendMessage();
};

export const renderPromptNav = () => {
    const wrap = document.getElementById('promptNavWrap');
    const list = document.getElementById('promptNavList');
    const btn = document.getElementById('promptNavBtn');
    if (!wrap || !list || !btn) return;
    const chat = state.activeChatId ? state.chats[state.activeChatId] : null;
    const prompts = (chat?.messages || [])
        .map((m, index) => ({ role: m.role, content: String(m.content || '').trim(), index }))
        .filter((m) => m.role === 'user' && m.content);
    if (prompts.length < 3) {
        wrap.classList.add('hidden');
        document.getElementById('promptNavPanel')?.classList.add('hidden');
        btn.setAttribute('aria-expanded', 'false');
        list.innerHTML = '';
        return;
    }
    wrap.classList.remove('hidden');
    list.innerHTML = '';
    prompts.forEach((p, pos) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'prompt-nav-item';
        const snippet = p.content.replace(/\s+/g, ' ').slice(0, 56);
        item.textContent = `${pos + 1}. ${snippet}${p.content.length > 56 ? '…' : ''}`;
        item.addEventListener('click', () => {
            document.getElementById('promptNavPanel')?.classList.add('hidden');
            btn.setAttribute('aria-expanded', 'false');
            const target = dom.chatHistory.querySelector(`[data-msg-index="${p.index}"]`);
            if (target) {
                target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                target.classList.add('search-highlight');
                setTimeout(() => target.classList.remove('search-highlight'), 1800);
            }
        });
        list.appendChild(item);
    });
};

export const requestDeleteBulkChats = () => {
    const ids = [...selectedChatIds].filter((id) => state.chats[id]);
    if (!ids.length) {
        showToast('Select at least one chat first.', 'info');
        return;
    }
    dom.deleteModal.querySelector('#modal-title').textContent = 'Delete Selected Chats';
    dom.deleteModalBody.textContent = `Delete ${ids.length} selected chat${ids.length === 1 ? '' : 's'}? This action cannot be undone.`;
    const confirmBtn = dom.deleteConfirmBtn;
    confirmBtn.textContent = `Delete ${ids.length}`;
    confirmBtn.classList.remove('bg-indigo-600', 'hover:bg-indigo-700', 'bg-coral', 'hover:bg-coral-active', 'text-canvas');
    confirmBtn.classList.add('bg-danger', 'hover:bg-danger/90', 'text-white');
    confirmBtn.dataset.action = 'delete-bulk';
    confirmBtn.dataset.chatId = ids.join(',');
    dom.deleteModal.classList.remove('hidden');
    setTimeout(() => {
        dom.deletePanel.style.opacity = '1';
        dom.deletePanel.style.transform = 'scale(1)';
        dom.deleteConfirmBtn.focus();
    }, 10);
};
