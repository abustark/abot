/**
 * ABot Service Worker
 * Provides offline caching for local assets only
 */

const CACHE_NAME = 'abot-cache-v121'; // 3.6.5: confirm modal for Clear all keys + sidebar bottom safe-area cushion
const STATIC_ASSETS = [
    '/',
    '/index.html',
    '/favicon-32.png',
    '/favicon-32-light.png',
    '/favicon-32-dark.png',
    '/logo.png',
    '/dist/output.css?v=p69',
    '/js/app.js?v=p65',
    '/js/config.js',
    '/js/byok.js',
    '/js/attachments.js',
    '/js/dom.js',
    '/js/palette.js',
    '/js/state.js',
    '/js/utils.js',
    '/js/ui.js',
    '/js/auth.js',
    '/js/chat.js',
    '/js/wasm-engine.js',
    '/js/sparkles.js',
    '/js/auth-preview.js',
    '/js/dotloader.js',
    '/js/haptics.js',
    '/vendor/marked.min.js',
    '/vendor/wasm/abot_wasm.js',
    '/vendor/wasm/abot_wasm_bg.wasm',
    // A1/A2 (v1.0.5): atom-one-dark.css is injected with the lazy highlight.js
    // load, and the Inter faces are gone — neither belongs in the precache.
    '/manifest.json',
    '/dist/fonts/plus-jakarta-sans-latin-wght-normal.woff2',
    '/dist/fonts/cabinet-grotesk-latin-700-normal.woff2',
    '/dist/fonts/source-serif-4-latin-400-normal.woff2',
    '/dist/fonts/source-serif-4-latin-600-normal.woff2',
    '/dist/fonts/jetbrains-mono-latin-400-normal.woff2',
    '/dist/fonts/jetbrains-mono-latin-500-normal.woff2',
    '/dist/fonts/jetbrains-mono-latin-600-normal.woff2'
];

// Install event - cache static assets
self.addEventListener('install', (event) => {
    console.log('[SW] Installing service worker...');
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => {
                console.log('[SW] Caching static assets');
                return cache.addAll(STATIC_ASSETS);
            })
            .catch((error) => {
                console.log('[SW] Cache failed:', error);
            })
    );
});

// Allow the page's "Refresh" update toast to activate a waiting worker on demand
self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

// Activate event - clean up old caches
self.addEventListener('activate', (event) => {
    console.log('[SW] Activating service worker...');
    event.waitUntil(
        caches.keys()
            .then((cacheNames) => {
                return Promise.all(
                    cacheNames
                        .filter((name) => name !== CACHE_NAME)
                        .map((name) => {
                            console.log('[SW] Deleting old cache:', name);
                            return caches.delete(name);
                        })
                );
            })
            .then(() => self.clients.claim())
    );
});

// Fetch event
self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);

    // Only intercept same-origin requests
    if (url.origin !== self.location.origin) return;

    // Skip API requests
    if (url.pathname.startsWith('/api/')) return;

    // Only handle GET requests
    if (event.request.method !== 'GET') return;

    // STRATEGY: Network-First for main page (navigation) and mutable app code/styles
    // (/js/*, /dist/output.css) so deployments never mix new HTML with stale CSS/JS;
    // Cache-First for immutable fonts, vendor libraries, and icons.
    const isAppShellAsset = url.pathname.startsWith('/js/') || url.pathname === '/dist/output.css';
    if (event.request.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html' || isAppShellAsset) {
        const fetchReq = isAppShellAsset ? fetch(event.request, { cache: 'no-cache' }) : fetch(event.request);
        event.respondWith(
            fetchReq
                .then((networkResponse) => {
                    if (networkResponse && networkResponse.ok) {
                        const responseToCache = networkResponse.clone();
                        caches.open(CACHE_NAME).then((cache) => {
                            cache.put(event.request, responseToCache);
                        });
                    }
                    return networkResponse;
                })
                .catch(() => caches.match(event.request).then((hit) => hit || (event.request.mode === 'navigate' ? caches.match('/index.html') : Response.error())))
        );
        return;
    }

    // Default: Cache-First for static assets
    event.respondWith(
        caches.match(event.request)
            .then((cachedResponse) => {
                if (cachedResponse) return cachedResponse;
                return fetch(event.request).then((networkResponse) => {
                    if (networkResponse && networkResponse.ok) {
                        const responseToCache = networkResponse.clone();
                        caches.open(CACHE_NAME).then((cache) => {
                            cache.put(event.request, responseToCache);
                        });
                    }
                    return networkResponse;
                });
            })
    );
});
