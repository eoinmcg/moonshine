const CACHE_NAME = 'moonshine-v4';

const PRECACHE_URLS = [
    './',
    './index.html',
    './game.css',
    './game.min.js',
    './lib/game/data.js',
    './patches.js',
    './mobile-controls.js',
    './manifest.webmanifest',
    './favicon.ico',
    './icons/apple-touch-icon.png',
    './icons/icon-192.png',
    './icons/icon-512.png',
    './icons/icon-maskable-512.png',
    './media/background3.png',
    './media/background_play.png',
    './media/background_splash.png',
    './media/background_tiles.gif',
    './media/bday.jpg',
    './media/bone.font.gif',
    './media/bone.font.png',
    './media/brick.png',
    './media/bricks.gif',
    './media/button.png',
    './media/cake.gif',
    './media/cloud.png',
    './media/font.gif',
    './media/font2.png',
    './media/joystick.png',
    './media/joystick_pos.png',
    './media/lightning.png',
    './media/moonshine_w.png',
    './media/orientate.png',
    './media/sniglet.font.png',
    './media/sparkle.png',
    './media/sparklydiamond.png',
    './media/stars.png',
    './media/thud.gif',
    './media/tower.gif',
    './media/wendy.font.16.gif',
    './media/sfx/bday.mp3',
    './media/sfx/bday.ogg',
    './media/sfx/collect.mp3',
    './media/sfx/collect.ogg',
    './media/sfx/combo.mp3',
    './media/sfx/combo.ogg',
    './media/sfx/dead.mp3',
    './media/sfx/dead.ogg',
    './media/sfx/fall.mp3',
    './media/sfx/fall.ogg',
    './media/sfx/lightning.mp3',
    './media/sfx/lightning.ogg',
    './media/sfx/newhi.mp3',
    './media/sfx/newhi.ogg',
    './media/sfx/ohno.mp3',
    './media/sfx/ohno.ogg',
    './media/sfx/thud.mp3',
    './media/sfx/thud.ogg',
    './media/sfx/wow.mp3',
    './media/sfx/wow.ogg'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(PRECACHE_URLS))
    );
});

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(
                keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

async function handleRangeRequest(request, cachedResponse) {
    const rangeHeader = request.headers.get('range');
    const arrayBuffer = await cachedResponse.arrayBuffer();
    const total = arrayBuffer.byteLength;
    const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
    if (!match) {
        return new Response(arrayBuffer, {
            status: 200,
            headers: cachedResponse.headers
        });
    }
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
    if (start >= total || start > end) {
        return new Response(null, {
            status: 416,
            headers: { 'Content-Range': `bytes */${total}` }
        });
    }
    const sliced = arrayBuffer.slice(start, end + 1);
    const headers = new Headers(cachedResponse.headers);
    headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
    headers.set('Content-Length', String(sliced.byteLength));
    headers.set('Accept-Ranges', 'bytes');
    return new Response(sliced, {
        status: 206,
        statusText: 'Partial Content',
        headers
    });
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') {
        return;
    }

    const url = new URL(request.url);
    if (url.origin !== self.location.origin) {
        return;
    }

    event.respondWith((async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request, { ignoreSearch: true });

        if (cached) {
            if (request.headers.has('range')) {
                return handleRangeRequest(request, cached);
            }
            return cached;
        }

        try {
            const response = await fetch(request);
            if (response && response.status === 200 && response.type === 'basic') {
                cache.put(request, response.clone());
            }
            return response;
        } catch (err) {
            if (request.mode === 'navigate') {
                const fallback = await cache.match('./index.html');
                if (fallback) {
                    return fallback;
                }
            }
            throw err;
        }
    })());
});
