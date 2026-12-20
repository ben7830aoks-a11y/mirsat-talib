/* ==========================================================================
   image-upload.js
   Unified instant image upload client used across ALL platform sections:
   - Private Messages, Groups & Study Room
   - Project Sharing & Image-to-Video
   - Smart Notes (toolbar upload, drag/drop, clipboard paste)
   - Exams & Exercises sharing / grading
   - AI Handwriting OCR
   ========================================================================== */
(function () {
    const BACKEND_STORAGE_KEY = 'ssp_backend_url';
    const DEFAULT_BACKEND = 'https://amine-student-platform.onrender.com';
    const DEFAULT_MAX_DIM = 1440;
    const DEFAULT_QUALITY = 0.85;

    function sanitizeBaseUrl(raw) {
        const s = String(raw || '').trim().replace(/\/+$/, '');
        if (!s) return '';
        try {
            const u = new URL(s);
            if (u.protocol === 'https:' || u.protocol === 'http:') {
                return u.origin;
            }
        } catch (_) {}
        return '';
    }

    const IMG_ID_RE = /^(im|img)_[a-zA-Z0-9_-]{8,40}$/;
    const VID_ID_RE = /^vid_[a-zA-Z0-9_-]{8,40}$/;
    const mediaAvailabilityCache = new Map();
    const pendingMediaChecks = new Map(); // id -> Promise<boolean>
    const queuedMediaBatchResolvers = new Map(); // id -> Array<(ok:boolean)=>void>
    let mediaBatchScheduled = false;
    let cacheEpoch = 0;
    const authorizedBlobCache = new Map();
    const MAX_AUTHORIZED_BLOB_CACHE = 120;
    let backendCapsPromise = null;
    let lastMediaAuthWarnAt = 0;

    function clearMediaCaches() {
        cacheEpoch++;
        mediaAvailabilityCache.clear();
        pendingMediaChecks.clear();
        for (const resolvers of queuedMediaBatchResolvers.values()) {
            resolvers.forEach((resolve) => {
                try { resolve(false); } catch (_) {}
            });
        }
        queuedMediaBatchResolvers.clear();
        mediaBatchScheduled = false;
        for (const [, blobUrl] of authorizedBlobCache.entries()) {
            if (blobUrl) {
                try { URL.revokeObjectURL(blobUrl); } catch (_) {}
            }
        }
        authorizedBlobCache.clear();
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('ssp:auth-changed', () => {
            clearMediaCaches();
        });
    }

    async function buildAuthHeaders(extraHeaders = {}, forceRefresh = false) {
        const headers = Object.assign({}, extraHeaders || {});
        try {
            if (typeof window !== 'undefined' && typeof window.getAuthHeaders === 'function') {
                return await window.getAuthHeaders(headers, forceRefresh);
            }
            if (typeof window !== 'undefined' && typeof window.getFirebaseIdToken === 'function') {
                const tok = await window.getFirebaseIdToken(forceRefresh);
                if (tok) headers['Authorization'] = 'Bearer ' + tok;
                return headers;
            }
            if (typeof firebase !== 'undefined' && firebase.auth) {
                const auth = firebase.auth();
                if (!auth.currentUser && typeof auth.authStateReady === 'function') {
                    await Promise.race([auth.authStateReady(), new Promise((r) => setTimeout(r, 2000))]).catch(() => {});
                }
                if (auth.currentUser) {
                    const tok = await auth.currentUser.getIdToken(Boolean(forceRefresh));
                    if (tok) headers['Authorization'] = 'Bearer ' + tok;
                }
            }
        } catch (_) {}
        return headers;
    }

    async function fetchWithAuthRetry(url, buildInit, extraHeaders = {}, options = {}) {
        const requireAuthToken = Boolean(options.requireAuthToken);
        let headers = await buildAuthHeaders(extraHeaders, false);
        if (requireAuthToken && !headers['Authorization']) {
            headers = await buildAuthHeaders(extraHeaders, true);
            if (!headers['Authorization']) {
                return { unauthenticated: true, res: null };
            }
        }
        let res = await fetch(url, buildInit(headers));
        if (res.status === 401) {
            const refreshedHeaders = await buildAuthHeaders(extraHeaders, true);
            if (refreshedHeaders['Authorization']) {
                res = await fetch(url, buildInit(refreshedHeaders));
            }
        }
        return { unauthenticated: false, res };
    }

    function isProtectedApiMediaUrl(url) {
        const s = String(url || '').trim();
        if (!s || /^data:/i.test(s) || /^blob:/i.test(s)) return false;
        try {
            const p = s.startsWith('/') ? s : new URL(s).pathname;
            return /^\/api\/(?:images|chat-images|videos|voice-notes)\/[a-zA-Z0-9_-]{6,60}$/.test(p);
        } catch (_) {
            return false;
        }
    }

    async function fetchAuthorizedBlobUrl(rawUrl) {
        const clean = String(rawUrl || '').trim();
        if (!clean) return '';
        if (!isProtectedApiMediaUrl(clean)) return clean;
        if (isStaticHostWithoutBackend()) return '';

        const targetUrl = clean.startsWith('/') ? apiUrl(clean) : clean;
        if (authorizedBlobCache.has(targetUrl)) {
            return authorizedBlobCache.get(targetUrl);
        }

        const { unauthenticated, res } = await fetchWithAuthRetry(
            targetUrl,
            (headers) => ({ method: 'GET', headers }),
            {},
            { requireAuthToken: true }
        );
        if (unauthenticated || !res) {
            throw new Error('Authentication required');
        }
        if (!res.ok) {
            throw new Error('HTTP ' + res.status);
        }
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        if (authorizedBlobCache.size >= MAX_AUTHORIZED_BLOB_CACHE) {
            const oldestKey = authorizedBlobCache.keys().next().value;
            const oldestVal = authorizedBlobCache.get(oldestKey);
            authorizedBlobCache.delete(oldestKey);
            if (oldestVal) {
                try { URL.revokeObjectURL(oldestVal); } catch (_) {}
            }
        }
        authorizedBlobCache.set(clean, blobUrl);
        return blobUrl;
    }

    function isStaticHost() {
        const h = (typeof location !== 'undefined' && location.hostname || '').toLowerCase();
        const p = (typeof location !== 'undefined' && location.protocol) || '';
        return p === 'file:'
            || h.endsWith('.github.io')
            || h.endsWith('.gitlab.io')
            || h.endsWith('.pages.dev')
            || h.endsWith('.netlify.app')
            || h.endsWith('.vercel.app')
            || h.endsWith('.surge.sh')
            || h.endsWith('.bitbucket.io');
    }

    function getConfiguredBackendUrl() {
        const winVal = sanitizeBaseUrl(window.APP_IMAGE_SERVER_URL || window.APP_BACKEND_URL || '');
        if (winVal) return winVal;
        try {
            const saved = sanitizeBaseUrl(localStorage.getItem(BACKEND_STORAGE_KEY) || '');
            if (saved) return saved;
        } catch (_) {}
        return '';
    }

    function getBackendUrl() {
        const explicit = getConfiguredBackendUrl();
        if (explicit) return explicit;
        // On GitHub Pages fallback to default backend if no explicit override is set;
        // on other static hosts without an explicit backend return '' cleanly.
        const h = (typeof location !== 'undefined' && location.hostname || '').toLowerCase();
        if (h.endsWith('.github.io')) return DEFAULT_BACKEND;
        return '';
    }

    function setBackendUrl(rawUrl) {
        const clean = sanitizeBaseUrl(rawUrl);
        try {
            if (clean) localStorage.setItem(BACKEND_STORAGE_KEY, clean);
            else localStorage.removeItem(BACKEND_STORAGE_KEY);
        } catch (_) {}
        backendCapsPromise = null;
        mediaAvailabilityCache.clear();
        return clean;
    }

    function isStaticHostWithoutBackend() {
        if (getBackendUrl()) return false;
        return isStaticHost();
    }

    function apiUrl(path) {
        const p = String(path || '');
        if (/^https?:\/\//i.test(p)) return p;
        const base = getBackendUrl();
        return base ? (base + p) : p;
    }

    function isValidImageId(val) {
        return IMG_ID_RE.test(String(val || '').trim());
    }

    function isValidVideoId(val) {
        return VID_ID_RE.test(String(val || '').trim());
    }

    function resolveUrl(idOrPath) {
        const raw = String(idOrPath || '').trim();
        if (!raw) return '';
        if (IMG_ID_RE.test(raw)) {
            return apiUrl('/api/images/' + raw);
        }
        // Reject malformed bare img_/im_/vid_ identifiers so browsers never request /img_... -> 404
        if (/^(im|img|vid)_/i.test(raw)) {
            return '';
        }
        if (/^\/api\/(images|chat-images)\/((?:im|img)_[a-zA-Z0-9_-]{8,40})$/.test(raw)) {
            return apiUrl(raw);
        }
        if (raw.startsWith('/api/images/') || raw.startsWith('/api/chat-images/')) {
            return '';
        }
        if (raw.startsWith('/api/')) {
            return apiUrl(raw);
        }
        if (/^https?:\/\//i.test(raw) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(raw) || /^blob:/i.test(raw)) {
            return raw;
        }
        return '';
    }

    function blobToBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                const res = String(reader.result || '');
                const idx = res.indexOf(',');
                resolve(idx >= 0 ? res.slice(idx + 1) : res);
            };
            reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
            reader.readAsDataURL(blob);
        });
    }

    function compressImage(file, opts) {
        const options = opts || {};
        const maxDim = Number(options.maxDim) || DEFAULT_MAX_DIM;
        const quality = Number(options.quality) || DEFAULT_QUALITY;
        return new Promise((resolve, reject) => {
            if (!file) {
                reject(new Error('لم يتم اختيار ملف صورة'));
                return;
            }
            const type = (file.type || '').toLowerCase();
            if (type === 'image/gif' && file.size <= 2.4 * 1024 * 1024) {
                blobToBase64(file)
                    .then((dataBase64) => resolve({
                        mime: 'image/gif',
                        dataBase64,
                        dataUrl: 'data:image/gif;base64,' + dataBase64,
                        width: 0,
                        height: 0
                    }))
                    .catch(reject);
                return;
            }

            const objUrl = URL.createObjectURL(file);
            const img = new Image();
            img.onerror = () => {
                URL.revokeObjectURL(objUrl);
                reject(new Error('ملف الصورة غير صالح أو تالف'));
            };
            img.onload = () => {
                let w = img.naturalWidth || img.width || 800;
                let h = img.naturalHeight || img.height || 600;
                if (w > maxDim || h > maxDim) {
                    const scale = Math.min(maxDim / w, maxDim / h);
                    w = Math.max(1, Math.round(w * scale));
                    h = Math.max(1, Math.round(h * scale));
                }
                const cvs = document.createElement('canvas');
                cvs.width = w;
                cvs.height = h;
                const ctx = cvs.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                URL.revokeObjectURL(objUrl);

                const keepPng = (type === 'image/png' && file.size < 600 * 1024) || options.preferPng;
                const outMime = keepPng ? 'image/png' : 'image/jpeg';
                const dataUrl = cvs.toDataURL(outMime, quality);
                const dataBase64 = dataUrl.split(',')[1] || '';
                resolve({ mime: outMime, dataBase64, dataUrl, width: w, height: h });
            };
            img.src = objUrl;
        });
    }

    async function uploadBase64(mime, dataBase64, opts) {
        const options = opts || {};
        if (isStaticHostWithoutBackend()) {
            throw new Error('اربط رابط خادم رفع الصور من إعدادات الربط لاستخدام الرفع الفوري على هذه الاستضافة');
        }
        const cleanBase64 = String(dataBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
        const payload = JSON.stringify({
            mime: String(mime || 'image/jpeg').toLowerCase(),
            dataBase64: cleanBase64,
            scope: String(options.scope || 'general').slice(0, 32),
            name: String(options.name || '').slice(0, 80)
        });
        const { unauthenticated, res } = await fetchWithAuthRetry(
            apiUrl('/api/images'),
            (headers) => ({ method: 'POST', headers, body: payload }),
            { 'Content-Type': 'application/json' },
            { requireAuthToken: true }
        );
        if (unauthenticated || !res) {
            throw new Error('يرجى تسجيل الدخول لإتمام رفع الصورة إلى الخادم');
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.id) {
            throw new Error(data.error || (res.status === 401 ? 'انتهت جلسة الدخول. يرجى تسجيل الدخول والمحاولة مجدداً' : 'تعذر رفع الصورة إلى الخادم'));
        }
        const relUrl = data.url || ('/api/images/' + data.id);
        return {
            ok: true,
            id: data.id,
            url: relUrl,
            fullUrl: apiUrl(relUrl),
            mime: data.mime || mime,
            size: data.size || 0
        };
    }

    async function uploadFile(file, opts) {
        const options = opts || {};
        const compressed = await compressImage(file, options);
        try {
            const uploaded = await uploadBase64(compressed.mime, compressed.dataBase64, {
                scope: options.scope || 'general',
                name: (file && file.name) || ''
            });
            return {
                ...uploaded,
                dataBase64: compressed.dataBase64,
                dataUrl: compressed.dataUrl,
                previewSrc: uploaded.fullUrl,
                width: compressed.width,
                height: compressed.height,
                fromServer: true
            };
        } catch (err) {
            if (options.allowFallbackDataUrl) {
                return {
                    ok: true,
                    id: '',
                    url: compressed.dataUrl,
                    fullUrl: compressed.dataUrl,
                    mime: compressed.mime,
                    dataBase64: compressed.dataBase64,
                    dataUrl: compressed.dataUrl,
                    previewSrc: compressed.dataUrl,
                    width: compressed.width,
                    height: compressed.height,
                    fromServer: false,
                    fallbackReason: err && err.message ? err.message : 'offline'
                };
            }
            throw err;
        }
    }

    async function checkHealth() {
        if (isStaticHostWithoutBackend()) {
            return { ok: false, reason: 'static-host' };
        }
        try {
            const res = await fetch(apiUrl('/api/images/health'), { method: 'GET' });
            const json = await res.json().catch(() => ({}));
            return { ok: !!(res.ok && json.ok), ...json };
        } catch (err) {
            return { ok: false, reason: (err && err.message) || 'unreachable' };
        }
    }

    function resolveVideoUrl(idOrPath) {
        const raw = String(idOrPath || '').trim();
        if (!raw) return '';
        if (VID_ID_RE.test(raw)) {
            return apiUrl('/api/videos/' + raw);
        }
        if (/^vid_/i.test(raw)) {
            return '';
        }
        if (/^\/api\/videos\/(vid_[a-zA-Z0-9_-]{8,40})$/.test(raw)) {
            return apiUrl(raw);
        }
        if (raw.startsWith('/api/videos/')) {
            return '';
        }
        if (raw.startsWith('/api/')) {
            return apiUrl(raw);
        }
        if (/^https?:\/\//i.test(raw) || /^data:video\/(webm|mp4|ogg)/i.test(raw)) {
            return raw;
        }
        return '';
    }

    function extractMediaIdFromUrl(src) {
        const raw = String(src || '').trim();
        if (!raw) return '';
        if (IMG_ID_RE.test(raw) || VID_ID_RE.test(raw)) return raw;
        try {
            const pathname = raw.startsWith('/')
                ? raw
                : new URL(raw).pathname;
            const m = pathname.match(/^\/api\/(?:images|chat-images|videos)\/([a-zA-Z0-9_-]{8,40})$/);
            if (m && (IMG_ID_RE.test(m[1]) || VID_ID_RE.test(m[1]))) {
                return m[1];
            }
        } catch (_) {}
        return '';
    }

    async function probeBackendCapabilities() {
        if (isStaticHostWithoutBackend()) {
            return { ok: false, mediaCheck: false, aiGradePaper: false, unreachable: true };
        }
        if (backendCapsPromise) return backendCapsPromise;
        backendCapsPromise = (async () => {
            try {
                const res = await fetch(apiUrl('/api/images/health'), { method: 'GET' });
                if (!res.ok) {
                    return { ok: false, mediaCheck: false, aiGradePaper: false, unreachable: true };
                }
                const json = await res.json().catch(() => ({}));
                const caps = (json && json.capabilities) || {};
                return {
                    ok: Boolean(json && json.ok),
                    mediaCheck: Boolean(caps.mediaCheck),
                    aiGradePaper: Boolean(caps.aiGradePaper),
                    unreachable: false
                };
            } catch (_) {
                return { ok: false, mediaCheck: false, aiGradePaper: false, unreachable: true };
            }
        })();
        return backendCapsPromise;
    }

    async function executeMediaAvailabilityBatch(ids, epochSnapshot) {
        if (!ids.length) return {};
        const out = {};

        if (isStaticHostWithoutBackend()) {
            ids.forEach((id) => {
                if (epochSnapshot === cacheEpoch) mediaAvailabilityCache.set(id, false);
                out[id] = false;
            });
            return out;
        }

        const caps = await probeBackendCapabilities();
        if (!caps.ok || caps.unreachable) {
            ids.forEach((id) => {
                if (epochSnapshot === cacheEpoch) mediaAvailabilityCache.set(id, false);
                out[id] = false;
            });
            return out;
        }

        if (!caps.mediaCheck) {
            // Older remote server without /api/media/exists: don't pre-block, let <img>/<video> onerror handle it
            ids.forEach((id) => {
                out[id] = true;
            });
            return out;
        }

        for (let offset = 0; offset < ids.length; offset += 60) {
            const chunk = ids.slice(offset, offset + 60);
            let handled = false;
            try {
                const payload = JSON.stringify({ ids: chunk });
                const { unauthenticated, res } = await fetchWithAuthRetry(
                    apiUrl('/api/media/exists'),
                    (headers) => ({ method: 'POST', headers, body: payload }),
                    { 'Content-Type': 'application/json' },
                    { requireAuthToken: true }
                );
                if (!unauthenticated && res && res.ok) {
                    const data = await res.json().catch(() => ({}));
                    const avail = (data && data.available) || {};
                    chunk.forEach((id) => {
                        const exists = Boolean(avail[id]);
                        if (epochSnapshot === cacheEpoch) {
                            mediaAvailabilityCache.set(id, exists);
                        }
                        out[id] = exists;
                    });
                    handled = true;
                } else if ((unauthenticated || (res && res.status === 401)) && Date.now() - lastMediaAuthWarnAt > 15000) {
                    lastMediaAuthWarnAt = Date.now();
                    console.warn('[image-upload] Skipping protected media probe without valid Firebase auth token.');
                }
            } catch (_) {}
            if (!handled) {
                chunk.forEach((id) => {
                    out[id] = false;
                });
            }
        }
        return out;
    }

    function flushQueuedMediaChecks() {
        mediaBatchScheduled = false;
        const batchIds = Array.from(queuedMediaBatchResolvers.keys());
        if (!batchIds.length) return;
        const resolversById = new Map(queuedMediaBatchResolvers);
        queuedMediaBatchResolvers.clear();
        const epochSnapshot = cacheEpoch;

        executeMediaAvailabilityBatch(batchIds, epochSnapshot)
            .then((map) => {
                batchIds.forEach((id) => {
                    if (epochSnapshot === cacheEpoch && pendingMediaChecks.get(id)) {
                        pendingMediaChecks.delete(id);
                    }
                    const exists = Boolean(map && map[id]);
                    const list = resolversById.get(id) || [];
                    list.forEach((resolve) => resolve(exists));
                });
            })
            .catch(() => {
                batchIds.forEach((id) => {
                    if (epochSnapshot === cacheEpoch && pendingMediaChecks.get(id)) {
                        pendingMediaChecks.delete(id);
                    }
                    const list = resolversById.get(id) || [];
                    list.forEach((resolve) => resolve(false));
                });
            });
    }

    async function checkMediaAvailability(idsInput) {
        const list = Array.isArray(idsInput) ? idsInput : [idsInput];
        const result = {};
        const waitPromises = [];

        for (let i = 0; i < list.length; i++) {
            const id = extractMediaIdFromUrl(list[i]) || String(list[i] || '').trim();
            if (!id || (!IMG_ID_RE.test(id) && !VID_ID_RE.test(id))) continue;
            if (Object.prototype.hasOwnProperty.call(result, id)) continue;

            if (mediaAvailabilityCache.has(id)) {
                result[id] = mediaAvailabilityCache.get(id);
                continue;
            }

            result[id] = false;
            let p = pendingMediaChecks.get(id);
            if (!p) {
                p = new Promise((resolve) => {
                    let arr = queuedMediaBatchResolvers.get(id);
                    if (!arr) {
                        arr = [];
                        queuedMediaBatchResolvers.set(id, arr);
                    }
                    arr.push(resolve);
                });
                pendingMediaChecks.set(id, p);
            }
            waitPromises.push(p.then((exists) => {
                result[id] = Boolean(exists);
            }));
        }

        if (!waitPromises.length) return result;

        if (queuedMediaBatchResolvers.size > 0 && !mediaBatchScheduled) {
            mediaBatchScheduled = true;
            Promise.resolve().then(flushQueuedMediaChecks);
        }

        await Promise.all(waitPromises);
        return result;
    }

    function attachSafeImage(imgEl, rawSrc, onUnavailable) {
        if (!imgEl) return;
        const resolved = resolveUrl(rawSrc);
        const fail = () => {
            if (typeof onUnavailable === 'function') onUnavailable(imgEl);
        };
        if (!resolved) {
            fail();
            return;
        }
        imgEl.onerror = fail;
        const mediaId = extractMediaIdFromUrl(resolved);
        if (!mediaId) {
            if (isProtectedApiMediaUrl(resolved)) {
                imgEl.setAttribute('data-orig-src', resolved);
                fetchAuthorizedBlobUrl(resolved)
                    .then((blobUrl) => { imgEl.src = blobUrl; })
                    .catch(fail);
            } else {
                imgEl.src = resolved;
            }
            return;
        }
        checkMediaAvailability([mediaId]).then((map) => {
            if (!map[mediaId]) {
                fail();
                return;
            }
            imgEl.setAttribute('data-orig-src', resolved);
            return fetchAuthorizedBlobUrl(resolved).then((blobUrl) => {
                imgEl.src = blobUrl;
            });
        }).catch(fail);
    }

    function attachSafeVideo(videoEl, rawSrc, posterSrc, onUnavailable) {
        if (!videoEl) return;
        const resolved = resolveVideoUrl(rawSrc);
        const fail = () => {
            if (typeof onUnavailable === 'function') onUnavailable(videoEl);
        };
        if (!resolved) {
            fail();
            return;
        }
        const safePoster = posterSrc ? resolveUrl(posterSrc) : '';
        if (safePoster) {
            const posterId = extractMediaIdFromUrl(safePoster);
            if (!posterId) {
                if (isProtectedApiMediaUrl(safePoster)) {
                    fetchAuthorizedBlobUrl(safePoster).then((u) => { videoEl.poster = u; }).catch(() => {});
                } else {
                    videoEl.poster = safePoster;
                }
            } else {
                checkMediaAvailability([posterId]).then((map) => {
                    if (map[posterId]) {
                        return fetchAuthorizedBlobUrl(safePoster).then((u) => { videoEl.poster = u; });
                    }
                }).catch(() => {});
            }
        }
        videoEl.addEventListener('error', fail);
        const mediaId = extractMediaIdFromUrl(resolved);
        if (!mediaId) {
            if (isProtectedApiMediaUrl(resolved)) {
                fetchAuthorizedBlobUrl(resolved).then((u) => { videoEl.src = u; }).catch(fail);
            } else {
                videoEl.src = resolved;
            }
            return;
        }
        checkMediaAvailability([mediaId]).then((map) => {
            if (!map[mediaId]) {
                fail();
                return;
            }
            return fetchAuthorizedBlobUrl(resolved).then((u) => { videoEl.src = u; });
        }).catch(fail);
    }

    async function uploadVideoBlob(blob, opts) {
        const options = opts || {};
        if (!blob || typeof blob.size !== 'number' || blob.size <= 0) {
            throw new Error('ملف الفيديو فارغ أو غير صالح');
        }
        if (isStaticHostWithoutBackend()) {
            throw new Error('لا يوجد خادم وسائط متصل لرفع الفيديو سحابياً');
        }
        const rawMime = String(blob.type || 'video/webm').toLowerCase().split(';')[0].trim();
        const mime = (rawMime === 'video/mp4' || rawMime === 'video/ogg' || rawMime === 'video/webm')
            ? rawMime
            : 'video/webm';
        const scope = encodeURIComponent(String(options.scope || 'projects').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'projects');
        const { unauthenticated, res } = await fetchWithAuthRetry(
            apiUrl('/api/videos?scope=' + scope),
            (headers) => ({ method: 'POST', headers, body: blob }),
            { 'Content-Type': mime },
            { requireAuthToken: true }
        );
        if (unauthenticated || !res) {
            throw new Error('يرجى تسجيل الدخول لإتمام رفع الفيديو إلى الخادم');
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.id) {
            throw new Error(data.error || (res.status === 401 ? 'انتهت جلسة الدخول. يرجى تسجيل الدخول والمحاولة مجدداً' : 'تعذر رفع الفيديو إلى الخادم'));
        }
        const relUrl = data.url || ('/api/videos/' + data.id);
        mediaAvailabilityCache.set(data.id, true);
        return {
            ok: true,
            id: data.id,
            url: relUrl,
            fullUrl: apiUrl(relUrl),
            mime: data.mime || mime,
            size: data.size || blob.size,
            fromServer: true
        };
    }

    const imageServerApi = {
        getBackendUrl,
        getConfiguredBackendUrl,
        setBackendUrl,
        isStaticHost,
        isStaticHostWithoutBackend,
        apiUrl,
        buildAuthHeaders,
        fetchAuthorizedBlobUrl,
        isProtectedApiMediaUrl,
        isValidImageId,
        isValidVideoId,
        extractMediaIdFromUrl,
        resolveUrl,
        resolveVideoUrl,
        probeBackendCapabilities,
        checkMediaAvailability,
        attachSafeImage,
        attachSafeVideo,
        compressImage,
        uploadBase64,
        uploadFile,
        uploadVideoBlob,
        checkHealth,
        clearMediaCaches
    };
    if (typeof window !== 'undefined') {
        window.ImageServer = imageServerApi;
    }
    if (typeof module === 'object' && module.exports) {
        module.exports = imageServerApi;
    }
})();
