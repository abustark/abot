// @ts-check
/**
 * ABot — attachments.js
 * Client-side preparation for BYOK-only image, PDF, and text/code attachments.
 *
 * Storage invariant:
 * - Raw base64 / full text payloads are kept in memory for sending only.
 * - `stripAttachmentPayload()` returns compact metadata for Firestore so
 *   documents never approach Firestore's 1 MiB limit.
 */

export const MAX_ATTACHMENTS = 4;
const MAX_IMAGE_DIM = 1536;
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const MAX_PDF_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_CHARS = 80000;

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const IMAGE_EXT_RE = /\.(png|jpe?g|webp)$/i;
const TEXT_EXT_RE = /\.(txt|md|markdown|csv|tsv|json|js|mjs|cjs|ts|tsx|jsx|py|html|htm|css|scss|sql|yaml|yml|xml|log|sh|bash|rs|go|java|c|cpp|h|hpp|toml|ini|env\.example)$/i;

const normalizeImageMime = (mime, name) => {
    const m = String(mime || '').toLowerCase();
    if (m === 'image/jpg' || m === 'image/jpeg') return 'image/jpeg';
    if (m === 'image/png' || m === 'image/webp') return m;
    if (/\.png$/i.test(name)) return 'image/png';
    if (/\.webp$/i.test(name)) return 'image/webp';
    return 'image/jpeg';
};

export const formatFileSize = (bytes) => {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

const safeFilename = (raw) => String(raw || 'file')
    // eslint-disable-next-line no-control-regex
    .replace(/[/\\:*?"<>|\u0000-\u001F]+/g, '_')
    .trim()
    .slice(0, 120) || 'file';

const fileToDataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(blob);
});

const fileToBase64 = async (blob) => {
    const res = await fileToDataUrl(blob);
    const comma = res.indexOf(',');
    return comma >= 0 ? res.slice(comma + 1) : res;
};

const estimateBase64Bytes = (b64) => Math.floor((String(b64 || '').length * 3) / 4);

const loadImageSource = async (file, dataUrl) => {
    // Prefer createImageBitmap (bypasses img-src CSP completely — blob: URLs are
    // intentionally disallowed in CSP, which caused URL.createObjectURL to fail).
    if (typeof createImageBitmap === 'function') {
        try {
            const bitmap = await createImageBitmap(file);
            return {
                source: bitmap,
                width: bitmap.width,
                height: bitmap.height,
                cleanup: () => { try { bitmap.close(); } catch { } },
            };
        } catch {
            // Fall through to data: URL Image() decode.
        }
    }
    const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Invalid image file.'));
        el.src = dataUrl;
    });
    return {
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => {},
    };
};

const compressImageFile = async (file, name) => {
    const rawMime = normalizeImageMime(file.type, name);
    if (typeof document === 'undefined' || (typeof Image === 'undefined' && typeof createImageBitmap !== 'function')) {
        const data = await fileToBase64(file);
        return { mimeType: rawMime, data, size: estimateBase64Bytes(data) };
    }
    const fallbackDataUrl = await fileToDataUrl(file);
    const loaded = await loadImageSource(file, fallbackDataUrl);
    try {
        let w = loaded.width || 1;
        let h = loaded.height || 1;
        const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(w, h, 1));
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));

        const needsResize = scale < 1;
        const isSmallPng = rawMime === 'image/png' && file.size <= 900 * 1024 && !needsResize;
        if (isSmallPng || (rawMime === 'image/webp' && file.size <= MAX_IMAGE_BYTES && !needsResize)) {
            const comma = fallbackDataUrl.indexOf(',');
            const data = comma >= 0 ? fallbackDataUrl.slice(comma + 1) : '';
            return { mimeType: rawMime, data, size: estimateBase64Bytes(data) };
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            const comma = fallbackDataUrl.indexOf(',');
            const data = comma >= 0 ? fallbackDataUrl.slice(comma + 1) : '';
            return { mimeType: rawMime, data, size: estimateBase64Bytes(data) };
        }
        ctx.drawImage(loaded.source, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        const comma = dataUrl.indexOf(',');
        const data = comma >= 0 ? dataUrl.slice(comma + 1) : '';
        return { mimeType: 'image/jpeg', data, size: estimateBase64Bytes(data) };
    } finally {
        loaded.cleanup();
    }
};

export const stripAttachmentPayload = (att) => ({
    name: safeFilename(att?.name),
    kind: att?.kind === 'image' || att?.kind === 'pdf' ? att.kind : 'text',
    mimeType: String(att?.mimeType || 'text/plain').slice(0, 64),
    size: Number(att?.size) || 0,
});

export const readAttachmentsFromFiles = async (fileList, existingCount = 0) => {
    const files = Array.from(fileList || []);
    const added = [];
    const errors = [];
    let slotsLeft = Math.max(0, MAX_ATTACHMENTS - existingCount);

    for (const file of files) {
        if (slotsLeft <= 0) {
            errors.push(`Maximum ${MAX_ATTACHMENTS} attachments per message.`);
            break;
        }
        const name = safeFilename(file.name);
        const mime = String(file.type || '').toLowerCase();

        if (IMAGE_TYPES.has(mime) || (!mime && IMAGE_EXT_RE.test(name))) {
            try {
                const compressed = await compressImageFile(file, name);
                if (!compressed.data || compressed.size > MAX_IMAGE_BYTES) {
                    errors.push(`${name}: image is too large after compression (max 1.5 MB).`);
                    continue;
                }
                added.push({
                    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    name,
                    kind: 'image',
                    mimeType: compressed.mimeType,
                    size: compressed.size,
                    data: compressed.data,
                });
                slotsLeft--;
            } catch {
                errors.push(`${name}: could not process image.`);
            }
            continue;
        }

        if (mime === 'application/pdf' || /\.pdf$/i.test(name)) {
            if (file.size > MAX_PDF_BYTES) {
                errors.push(`${name}: PDF exceeds 2 MB limit.`);
                continue;
            }
            try {
                const data = await fileToBase64(file);
                if (estimateBase64Bytes(data) > MAX_PDF_BYTES) {
                    errors.push(`${name}: PDF exceeds 2 MB limit.`);
                    continue;
                }
                added.push({
                    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    name,
                    kind: 'pdf',
                    mimeType: 'application/pdf',
                    size: file.size,
                    data,
                });
                slotsLeft--;
            } catch {
                errors.push(`${name}: could not read PDF.`);
            }
            continue;
        }

        if (mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml' || TEXT_EXT_RE.test(name)) {
            if (file.size > MAX_TEXT_CHARS * 4) {
                errors.push(`${name}: text file is too large (max ~80k chars).`);
                continue;
            }
            try {
                const text = await file.text();
                if (text.length > MAX_TEXT_CHARS) {
                    errors.push(`${name}: truncated to ${MAX_TEXT_CHARS.toLocaleString()} characters.`);
                }
                const trimmed = text.slice(0, MAX_TEXT_CHARS);
                added.push({
                    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    name,
                    kind: 'text',
                    mimeType: mime || 'text/plain',
                    size: trimmed.length,
                    text: trimmed,
                });
                slotsLeft--;
            } catch {
                errors.push(`${name}: could not read text file.`);
            }
            continue;
        }

        errors.push(`${name}: unsupported file type.`);
    }

    return { added, errors };
};
