'use strict';
/**
 * Shared feedback & error-report handler (CJS — imported by api/feedback.js and server.js).
 * Validates, redacts, rate-limits, and forwards reports as labeled Issues to a private GitHub repo.
 */

const FEEDBACK_LIMITS = {
    MAX_BODY_BYTES: 16384,
    MAX_DETAILS_CHARS: 2000,
    MAX_ERRORS: 10,
    MAX_ERROR_CHARS: 320,
    MAX_DIAG_FIELD_CHARS: 160,
    MAX_RATE_PER_WINDOW: 5,
    RATE_WINDOW_MS: 60 * 60 * 1000,
};

const VALID_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DEFAULT_FEEDBACK_REPO = 'abustark/abot';

function sanitizeFeedbackText(raw, maxLen = FEEDBACK_LIMITS.MAX_DETAILS_CHARS) {
    // Strip ASCII control chars except tab/LF while preserving readable formatting.
    // eslint-disable-next-line no-control-regex
    const cleaned = String(raw ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    const redacted = cleaned
        .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
        .replace(/\bAIza[A-Za-z0-9_-]{16,}\b/g, '[redacted-key]')
        .replace(/\b(?:sk|gsk|nvapi|or)[-_][A-Za-z0-9_-]{16,}\b/gi, '[redacted-key]')
        .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[redacted-key]')
        .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[redacted-key]')
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
        .replace(/([?&](?:key|token|api_?key|auth|sig|code)=)[^&\s]+/gi, '$1[redacted]');
    return redacted.trim().slice(0, maxLen);
}

function validateFeedbackRequest(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return { ok: false, code: 400, error: 'Invalid feedback payload.' };
    }
    const type = body.type === 'error' || body.type === 'suggestion' ? body.type : '';
    if (!type) {
        return { ok: false, code: 400, error: 'Report type must be "error" or "suggestion".' };
    }
    if (typeof body.details !== 'string') {
        return { ok: false, code: 400, error: 'Please enter details before sending.' };
    }
    const rawTrimmed = body.details.trim();
    if (!rawTrimmed) {
        return { ok: false, code: 400, error: 'Please enter details before sending.' };
    }
    if (rawTrimmed.length > FEEDBACK_LIMITS.MAX_DETAILS_CHARS) {
        return { ok: false, code: 400, error: `Details must be ${FEEDBACK_LIMITS.MAX_DETAILS_CHARS} characters or fewer.` };
    }
    const details = sanitizeFeedbackText(rawTrimmed, FEEDBACK_LIMITS.MAX_DETAILS_CHARS);
    const includeDiag = body.includeDiag === true;

    let diagnostics = null;
    let errors = [];
    if (includeDiag) {
        const d = body.diagnostics && typeof body.diagnostics === 'object' && !Array.isArray(body.diagnostics)
            ? body.diagnostics
            : {};
        diagnostics = {
            version: sanitizeFeedbackText(d.version || 'unknown', 40) || 'unknown',
            theme: d.theme === 'dark' ? 'dark' : 'light',
            viewport: sanitizeFeedbackText(d.viewport || 'unknown', 40) || 'unknown',
            activeModel: sanitizeFeedbackText(d.activeModel || 'none', 120) || 'none',
            engine: sanitizeFeedbackText(d.engine || 'unknown', 80) || 'unknown',
            browser: sanitizeFeedbackText(d.browser || 'unknown', FEEDBACK_LIMITS.MAX_DIAG_FIELD_CHARS) || 'unknown',
        };
        if (Array.isArray(body.errors)) {
            errors = body.errors
                .filter((item) => typeof item === 'string' && item.trim())
                .slice(-FEEDBACK_LIMITS.MAX_ERRORS)
                .map((item) => sanitizeFeedbackText(item, FEEDBACK_LIMITS.MAX_ERROR_CHARS))
                .filter(Boolean);
        }
    }

    return { ok: true, type, details, includeDiag, diagnostics, errors };
}

function escapeBlockquoteLines(text) {
    return String(text || '').replace(/```/g, '`\u200b``');
}

function buildGitHubIssuePayload(validated, { isAnonymous = false, now = new Date() } = {}) {
    const firstLine = validated.details.split('\n')[0].replace(/\s+/g, ' ').trim();
    const prefix = validated.type === 'error' ? '[Error Log]' : '[Suggestion]';
    const maxSubject = 68;
    const summary = firstLine.length > maxSubject ? `${firstLine.slice(0, maxSubject - 1)}…` : firstLine;
    const title = `${prefix} ${summary || (validated.type === 'error' ? 'Runtime error report' : 'User suggestion')}`;
    const labels = validated.type === 'error' ? ['bug', 'user-report'] : ['enhancement', 'user-report'];

    const lines = [
        `### ${validated.type === 'error' ? 'Error Log Report' : 'Feature / UI Suggestion'}`,
        '',
        `- **Submitted:** ${now.toISOString()}`,
        `- **Account tier:** ${isAnonymous ? 'Guest' : 'Signed-in user'}`,
        '',
        '#### Details',
        escapeBlockquoteLines(validated.details),
    ];

    if (validated.includeDiag && validated.diagnostics) {
        const d = validated.diagnostics;
        lines.push(
            '',
            '#### Diagnostics',
            '| Field | Value |',
            '| --- | --- |',
            `| Version | \`${d.version.replace(/`/g, '')}\` |`,
            `| Theme | ${d.theme} |`,
            `| Viewport | \`${d.viewport.replace(/`/g, '')}\` |`,
            `| Active model | \`${d.activeModel.replace(/`/g, '')}\` |`,
            `| Engine | ${d.engine.replace(/\|/g, '/')} |`,
            `| Browser | ${d.browser.replace(/\|/g, '/')} |`
        );
        lines.push('', `#### Captured Runtime Errors (${validated.errors.length})`);
        if (validated.errors.length) {
            lines.push('```text');
            validated.errors.forEach((entry, idx) => {
                lines.push(`${idx + 1}. ${escapeBlockquoteLines(entry)}`);
            });
            lines.push('```');
        } else {
            lines.push('None captured this session.');
        }
    }

    return {
        title,
        body: lines.join('\n'),
        labels,
    };
}

async function submitGitHubIssue({ token, repo = DEFAULT_FEEDBACK_REPO, payload, fetchFn = globalThis.fetch } = {}) {
    const cleanToken = typeof token === 'string' ? token.trim() : '';
    if (!cleanToken) {
        return {
            ok: false,
            code: 503,
            error: 'Direct sending is not configured yet on the server. Use Copy report or Download .txt instead.',
        };
    }
    const cleanRepo = String(repo || DEFAULT_FEEDBACK_REPO).trim();
    if (!VALID_REPO_RE.test(cleanRepo)) {
        console.error('[feedback] invalid GITHUB_FEEDBACK_REPO format');
        return {
            ok: false,
            code: 500,
            error: 'Feedback destination is misconfigured. Use Copy report or Download .txt instead.',
        };
    }
    if (typeof fetchFn !== 'function') {
        return {
            ok: false,
            code: 500,
            error: 'Could not deliver report right now. Use Copy report or Download .txt instead.',
        };
    }

    const endpoint = `https://api.github.com/repos/${cleanRepo}/issues`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const resp = await fetchFn(endpoint, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${cleanToken}`,
                Accept: 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28',
                'User-Agent': 'ABot-Feedback',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
            signal: controller.signal,
        });
        if (!resp.ok) {
            console.error(`[feedback] github api returned ${resp.status}`);
            return {
                ok: false,
                code: 502,
                error: 'Could not deliver report right now. Use Copy report or Download .txt instead.',
            };
        }
        let data = null;
        try { data = await resp.json(); } catch { }
        const issueNumber = data && Number.isInteger(data.number) ? data.number : null;
        // Do not return html_url because the target repository is private.
        return { ok: true, issueNumber };
    } catch (err) {
        if (err && err.name === 'AbortError') {
            return {
                ok: false,
                code: 504,
                error: 'Report delivery timed out. Use Copy report or Download .txt instead.',
            };
        }
        console.error('[feedback] network error delivering report');
        return {
            ok: false,
            code: 502,
            error: 'Could not deliver report right now. Use Copy report or Download .txt instead.',
        };
    } finally {
        clearTimeout(timer);
    }
}

module.exports = {
    FEEDBACK_LIMITS,
    DEFAULT_FEEDBACK_REPO,
    sanitizeFeedbackText,
    validateFeedbackRequest,
    buildGitHubIssuePayload,
    submitGitHubIssue,
};
