'use strict';
/**
 * ABot — tools/make-logo-variants.js
 *
 * The brand mark is a violet glyph. The UI needs it as a flat black silhouette
 * on the light theme and white on the dark theme, and a *favicon* cannot be
 * CSS-filtered — so the tab icon needs two real files.
 *
 * This script regenerates them from logo.png:
 *     node tools/make-logo-variants.js
 * Outputs (repo root):
 *     favicon-32.png        — 32×32 white mark in rounded #141210 square (default fallback)
 *     favicon-32-light.png  — 32×32 white mark in rounded #141210 square (prefers-color-scheme: light)
 *     favicon-32-dark.png   — 32×32 white mark on transparent (prefers-color-scheme: dark)
 *     icon-192.png          — 192×192 white mark in rounded #141210 square (PWA "any")
 *     icon-512.png          — 512×512 white mark in full-bleed #141210 square (PWA "any maskable")
 *     apple-touch-icon.png  — 180×180 white mark in full-bleed #141210 square (iOS home screen)
 *
 * No dependencies: PNG decode/encode is done with Node's zlib.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const SIZE = 32;

// --- PNG decode (8-bit RGBA only, which is what logo.png is) ------------------
function decodePng(buf) {
    let pos = 8;
    let ihdr = null;
    const idat = [];
    while (pos < buf.length) {
        const len = buf.readUInt32BE(pos);
        const type = buf.toString('ascii', pos + 4, pos + 8);
        const data = buf.slice(pos + 8, pos + 8 + len);
        if (type === 'IHDR') {
            ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], colorType: data[9] };
        } else if (type === 'IDAT') {
            idat.push(data);
        }
        pos += 12 + len;
    }
    if (!ihdr || ihdr.depth !== 8 || ihdr.colorType !== 6) {
        throw new Error(`unsupported PNG (depth=${ihdr && ihdr.depth}, colorType=${ihdr && ihdr.colorType})`);
    }
    const bpp = 4;
    const stride = ihdr.w * bpp;
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const out = Buffer.alloc(ihdr.h * stride);
    let rp = 0;
    for (let y = 0; y < ihdr.h; y++) {
        const filter = raw[rp++];
        const line = raw.slice(rp, rp + stride); rp += stride;
        const prev = y === 0 ? Buffer.alloc(stride) : out.slice((y - 1) * stride, y * stride);
        const cur = out.slice(y * stride, (y + 1) * stride);
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? cur[x - bpp] : 0;
            const b = prev[x];
            const c = x >= bpp ? prev[x - bpp] : 0;
            let v = line[x];
            if (filter === 1) v += a;
            else if (filter === 2) v += b;
            else if (filter === 3) v += (a + b) >> 1;
            else if (filter === 4) {
                const p = a + b - c;
                const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
                v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
            }
            cur[x] = v & 0xff;
        }
    }
    return { w: ihdr.w, h: ihdr.h, data: out };
}

function alphaBounds(img) {
    let minX = img.w, minY = img.h, maxX = -1, maxY = -1;
    for (let y = 0; y < img.h; y++) {
        for (let x = 0; x < img.w; x++) {
            if (img.data[(y * img.w + x) * 4 + 3] > 16) {
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
            }
        }
    }
    if (maxX < minX) return { x: 0, y: 0, w: img.w, h: img.h };
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function roundedRectCoverage(px, py, size, radius) {
    // Rounded-corner SDF (4x4 supersampled); full-bleed when radius <= 0.
    if (radius <= 0) return 1;
    const half = size / 2;
    const inner = half - radius;
    let hits = 0;
    for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
            const x = Math.abs(px + (sx + 0.5) / 4 - half) - inner;
            const y = Math.abs(py + (sy + 0.5) / 4 - half) - inner;
            const dx = Math.max(x, 0);
            const dy = Math.max(y, 0);
            const dist = Math.hypot(dx, dy) + Math.min(Math.max(x, y), 0) - radius;
            if (dist <= 0) hits++;
        }
    }
    return hits / 16;
}

// --- Box-downsample centered glyph, optionally composited on a rounded badge ---
function downsample(img, size, rgb, opts = {}) {
    const { bg = null, radius = 7, padding = 0.16 } = opts;
    const bounds = alphaBounds(img);
    const maxDim = Math.max(bounds.w, bounds.h);
    const usable = size * (1 - padding * 2);
    const scale = maxDim / usable;
    const drawW = bounds.w / scale;
    const drawH = bounds.h / scale;
    const offsetX = (size - drawW) / 2;
    const offsetY = (size - drawH) / 2;

    const out = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            let fgA = 0;
            // 4x4 supersample the glyph coverage inside the fitted square.
            for (let sy = 0; sy < 4; sy++) {
                for (let sx = 0; sx < 4; sx++) {
                    const fx = (x + (sx + 0.5) / 4 - offsetX) * scale + bounds.x;
                    const fy = (y + (sy + 0.5) / 4 - offsetY) * scale + bounds.y;
                    if (fx < bounds.x || fy < bounds.y || fx >= bounds.x + bounds.w || fy >= bounds.y + bounds.h) continue;
                    const ix = Math.min(img.w - 1, Math.floor(fx));
                    const iy = Math.min(img.h - 1, Math.floor(fy));
                    fgA += img.data[(iy * img.w + ix) * 4 + 3] / 255;
                }
            }
            fgA /= 16;
            const o = (y * size + x) * 4;
            if (!bg) {
                out[o] = rgb[0];
                out[o + 1] = rgb[1];
                out[o + 2] = rgb[2];
                out[o + 3] = Math.round(fgA * 255);
                continue;
            }
            const bgA = roundedRectCoverage(x, y, size, radius);
            // Porter-Duff source-over: white glyph over rounded #141210 square.
            const outA = fgA + bgA * (1 - fgA);
            if (outA <= 0) continue;
            const r = (rgb[0] * fgA + bg[0] * bgA * (1 - fgA)) / outA;
            const g = (rgb[1] * fgA + bg[1] * bgA * (1 - fgA)) / outA;
            const b = (rgb[2] * fgA + bg[2] * bgA * (1 - fgA)) / outA;
            out[o] = Math.round(r);
            out[o + 1] = Math.round(g);
            out[o + 2] = Math.round(b);
            out[o + 3] = Math.round(outA * 255);
        }
    }
    return out;
}

// --- PNG encode ---------------------------------------------------------------
const CRC_TABLE = (() => {
    const table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c;
    }
    return table;
})();

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
}

function encodePng(rgba, size) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;   // bit depth
    ihdr[9] = 6;   // RGBA
    const stride = size * 4;
    const rawWithFilters = Buffer.alloc((stride + 1) * size);
    for (let y = 0; y < size; y++) {
        rawWithFilters[y * (stride + 1)] = 0; // filter: none
        rgba.copy(rawWithFilters, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
    }
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(rawWithFilters, { level: 9 })),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

// --- Run ----------------------------------------------------------------------
const source = decodePng(fs.readFileSync(path.join(ROOT, 'logo.png')));
const targets = [
    { file: 'favicon-32.png', size: SIZE, rgb: [255, 255, 255], bg: [20, 18, 16], radius: 7, padding: 0.16 },
    { file: 'favicon-32-light.png', size: SIZE, rgb: [255, 255, 255], bg: [20, 18, 16], radius: 7, padding: 0.16 },
    { file: 'favicon-32-dark.png', size: SIZE, rgb: [255, 255, 255], bg: null, padding: 0.08 },
    { file: 'icon-192.png', size: 192, rgb: [255, 255, 255], bg: [20, 18, 16], radius: 42, padding: 0.20 },
    { file: 'icon-512.png', size: 512, rgb: [255, 255, 255], bg: [20, 18, 16], radius: 0, padding: 0.22 },
    { file: 'apple-touch-icon.png', size: 180, rgb: [255, 255, 255], bg: [20, 18, 16], radius: 0, padding: 0.20 },
];
for (const { file, size, rgb, ...opts } of targets) {
    const png = encodePng(downsample(source, size, rgb, opts), size);
    fs.writeFileSync(path.join(ROOT, file), png);
    console.log(`${file}: ${png.length} bytes (${size}x${size}, rgb(${rgb.join(',')})${opts.bg ? `, bg(${opts.bg.join(',')})` : ''})`);
}
