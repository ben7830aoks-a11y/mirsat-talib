/* ==========================================================================
   platform-libs.js
   Single entry point for third-party helpers used by the platform.
   Every helper degrades gracefully when its library failed to load.
   Load order: vendor scripts (in index.html) -> platform-libs.js -> app.js
   ========================================================================== */
(function () {
    const Platform = {};
    if (typeof window !== 'undefined') {
        window.Platform = Platform;
    }

    /* ---------- status ---------- */
    Platform.status = function () {
        const w = typeof window !== 'undefined' ? window : {};
        return {
            DOMPurify: typeof w.DOMPurify !== 'undefined',
            MiniSearch: typeof w.MiniSearch !== 'undefined',
            html2pdf: typeof w.html2pdf !== 'undefined',
            docx: typeof w.docx !== 'undefined',
            idb: typeof w.idb !== 'undefined',
            imageCompression: typeof w.imageCompression !== 'undefined',
            Zod: typeof w.Zod !== 'undefined',
            marked: typeof w.marked !== 'undefined'
        };
    };
    if (typeof window !== 'undefined') {
        const statusTimer = setTimeout(() => {
            const s = Platform.status();
            const missing = Object.keys(s).filter(k => !s[k]);
            if (missing.length) console.warn('[platform-libs] libraries not loaded:', missing.join(', '));
        }, 1500);
        if (statusTimer && typeof statusTimer.unref === 'function') statusTimer.unref();
    }

    /* ---------- 1. Sanitizing HTML (security) ---------- */
    // Fallback cleaner used only if DOMPurify is unavailable.
    function fallbackSanitize(html) {
        const tpl = document.createElement('template');
        tpl.innerHTML = String(html || '');
        tpl.content.querySelectorAll('script,iframe,object,embed,link,meta,style').forEach(n => n.remove());
        tpl.content.querySelectorAll('*').forEach(el => {
            [...el.attributes].forEach(a => {
                const name = a.name.toLowerCase();
                const val = a.value.trim().toLowerCase();
                if (name.startsWith('on') || ((name === 'href' || name === 'src') && val.startsWith('javascript:'))) {
                    el.removeAttribute(a.name);
                }
            });
        });
        return tpl.innerHTML;
    }
    Platform.sanitize = function (html) {
        if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
            return window.DOMPurify.sanitize(String(html || ''), { USE_PROFILES: { html: true } });
        }
        return fallbackSanitize(html);
    };
    // Markdown -> safe HTML
    Platform.markdownToSafeHtml = function (md) {
        const raw = (window.marked && typeof window.marked.parse === 'function')
            ? window.marked.parse(String(md || ''))
            : String(md || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
        return Platform.sanitize(raw);
    };

    /* ---------- 2. Search over notes/projects (MiniSearch) ---------- */
    Platform.createSearchIndex = function (docs, fields = ['title', 'text']) {
        if (!window.MiniSearch) return null;
        const ms = new window.MiniSearch({
            fields,
            storeFields: ['id', 'title'],
            searchOptions: { prefix: true, fuzzy: 0.2, boost: { title: 2 } }
        });
        ms.addAll(docs || []);
        return ms;
    };
    Platform.search = function (index, query, limit = 20) {
        if (!index || !String(query || '').trim()) return [];
        return index.search(String(query).trim()).slice(0, limit);
    };

    /* ---------- 3. Export PDF (html2pdf.js) ---------- */
    Platform.exportElementToPdf = function (element, filename = 'note.pdf') {
        if (!window.html2pdf || !element) return false;
        window.html2pdf().set({
            margin: 10,
            filename,
            image: { type: 'jpeg', quality: 0.95 },
            html2canvas: { scale: 2, useCORS: true },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
        }).from(element).save();
        return true;
    };

    /* ---------- 4. Export Word (docx) ---------- */
    Platform.exportTextToDocx = async function (title, text, filename = 'note.docx') {
        if (!window.docx) return false;
        const { Document, Packer, Paragraph, TextRun, HeadingLevel } = window.docx;
        const children = [new Paragraph({ heading: HeadingLevel.HEADING_1, bidirectional: true,
            children: [new TextRun({ text: String(title || ''), rightToLeft: true })] })];
        String(text || '').split(/\n/).forEach(line => {
            children.push(new Paragraph({ bidirectional: true,
                children: [new TextRun({ text: line, rightToLeft: true })] }));
        });
        const blob = await Packer.toBlob(new Document({ sections: [{ children }] }));
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = filename;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return true;
    };

    /* ---------- 5. Offline storage (idb) ---------- */
    let dbPromise = null;
    Platform.db = function () {
        if (!window.idb) return null;
        if (!dbPromise) {
            dbPromise = window.idb.openDB('ssp-platform', 2, {
                upgrade(db) {
                    if (!db.objectStoreNames.contains('notes')) db.createObjectStore('notes', { keyPath: 'id' });
                    if (!db.objectStoreNames.contains('attachments')) db.createObjectStore('attachments', { keyPath: 'id' });
                }
            });
        }
        return dbPromise;
    };
    Platform.saveNoteLocal = async function (note) {
        const db = Platform.db();
        if (!db) return false;
        await (await db).put('notes', { ...note, updatedAt: Date.now() });
        return true;
    };
    // Extracted PDF text lives in IndexedDB (too large for localStorage).
    Platform.saveAttachmentText = async function (id, text) {
        const db = Platform.db();
        if (!db) return false;
        await (await db).put('attachments', { id, text, savedAt: Date.now() });
        return true;
    };
    Platform.getAttachmentText = async function (id) {
        const db = Platform.db();
        if (!db) return '';
        const rec = await (await db).get('attachments', id);
        return rec ? rec.text : '';
    };
    Platform.deleteAttachmentText = async function (id) {
        const db = Platform.db();
        if (db) await (await db).delete('attachments', id);
    };
    Platform.getAllNotesLocal = async function () {
        const db = Platform.db();
        return db ? (await db).getAll('notes') : [];
    };

    /* ---------- 6. Image compression before saving ---------- */
    Platform.compressImage = async function (file, maxSizeMB = 0.5, maxWidthOrHeight = 1600) {
        if (!window.imageCompression) return file;
        try {
            return await window.imageCompression(file, { maxSizeMB, maxWidthOrHeight, useWebWorker: true });
        } catch (_) {
            return file;
        }
    };

    /* ---------- 7. Validate AI JSON replies (Zod) ---------- */
    Platform.zod = function () {
        return window.Zod ? (window.Zod.z || window.Zod) : null;
    };
    Platform.parseAiJson = function (text, schema) {
        const clean = String(text || '')
            .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
            .replace(/```(?:json)?|```/gi, '')
            .trim();
        let data;
        try { data = JSON.parse(clean); } catch (_) { return { ok: false, error: 'invalid_json' }; }
        if (!schema || typeof schema.safeParse !== 'function') return { ok: true, data };
        const r = schema.safeParse(data);
        return r.success ? { ok: true, data: r.data } : { ok: false, error: 'schema_mismatch' };
    };

    /* ---------- 8. Semantic ranking, loaded only on demand (Transformers.js) ---------- */
    let embedderPromise = null;
    Platform.loadEmbedder = function () {
        if (!embedderPromise) {
            embedderPromise = import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.0.2/+esm')
                .then(m => m.pipeline('feature-extraction', 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'))
                .catch(err => { console.warn('[platform-libs] embedder unavailable', err); embedderPromise = null; return null; });
        }
        return embedderPromise;
    };
    Platform.semanticRank = async function (query, docs) {
        const embed = await Platform.loadEmbedder();
        if (!embed) return [];
        const vec = async t => Array.from((await embed(t, { pooling: 'mean', normalize: true })).data);
        const q = await vec(query);
        const scored = [];
        for (const d of docs) {
            const v = await vec(String(d.text || '').slice(0, 1000));
            scored.push({ doc: d, score: q.reduce((s, x, i) => s + x * v[i], 0) });
        }
        return scored.sort((a, b) => b.score - a.score);
    };

    /* ---------- 9. AI requests through a server-side proxy (no keys in the browser) ---------- */
    function resolveConfiguredApiBase() {
        const candidates = [];
        if (typeof window !== 'undefined') {
            if (window.APP_BACKEND_URL) candidates.push(window.APP_BACKEND_URL);
            if (window.APP_IMAGE_SERVER_URL) candidates.push(window.APP_IMAGE_SERVER_URL);
        }
        try {
            const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('ssp_backend_url') : '';
            if (saved) candidates.push(saved);
        } catch (_) {}
        for (let i = 0; i < candidates.length; i++) {
            try {
                const u = new URL(String(candidates[i] || '').trim());
                if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
            } catch (_) {}
        }
        if (typeof location !== 'undefined' && location.hostname && location.hostname.toLowerCase().endsWith('github.io')) {
            return 'https://amine-student-platform.onrender.com';
        }
        return '';
    }
    const API_BASE = resolveConfiguredApiBase();
    Platform.API_BASE = API_BASE;
    Platform.AI_PROXY_URL = (typeof location !== 'undefined' && location.hostname && location.hostname.endsWith('github.io'))
        ? 'https://ai-proxy.amine-student.workers.dev'
        : '/api/ai-proxy';

    async function getAuthHeaders(extra = {}, forceRefresh = false) {
        if (typeof window !== 'undefined' && typeof window.getAuthHeaders === 'function') {
            return window.getAuthHeaders(extra, forceRefresh);
        }
        const headers = Object.assign({}, extra || {});
        try {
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
        let headers = await getAuthHeaders(extraHeaders, false);
        if (requireAuthToken && !headers['Authorization']) {
            headers = await getAuthHeaders(extraHeaders, true);
            if (!headers['Authorization']) {
                return { unauthenticated: true, res: null };
            }
        }
        let res = await fetch(url, buildInit(headers));
        if (res.status === 401) {
            const refreshedHeaders = await getAuthHeaders(extraHeaders, true);
            if (refreshedHeaders['Authorization']) {
                res = await fetch(url, buildInit(refreshedHeaders));
            }
        }
        return { unauthenticated: false, res };
    }

    Platform.askAi = async function (prompt, options = {}) {
        if (typeof window !== 'undefined' && window.AiService && typeof window.AiService.ask === 'function') {
            return window.AiService.ask(prompt, options);
        }
        if (!Platform.AI_PROXY_URL) throw new Error('AI proxy URL not configured');
        const payload = {
            prompt: String(prompt || '').slice(0, 16000),
            taskProfile: options.taskProfile || 'teacher_assistant'
        };
        if (options.systemInstruction) payload.systemInstruction = String(options.systemInstruction).slice(0, 3000);
        if (Array.isArray(options.history) && options.history.length) payload.history = options.history.slice(-12);
        if (Array.isArray(options.images) && options.images.length) payload.images = options.images.slice(0, 4);

        const body = JSON.stringify(payload);
        const { unauthenticated, res } = await fetchWithAuthRetry(
            Platform.AI_PROXY_URL,
            (headers) => ({ method: 'POST', headers, body }),
            { 'Content-Type': 'application/json' },
            { requireAuthToken: typeof firebase !== 'undefined' || (typeof window !== 'undefined' && typeof window.getAuthHeaders === 'function') }
        );
        if (unauthenticated || !res) {
            const authErr = new Error('يرجى تسجيل الدخول أولاً لاستخدام المساعد الذكي.');
            authErr.status = 401;
            authErr.code = 'UNAUTHENTICATED';
            throw authErr;
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const msg = res.status === 401
                ? (data.error || 'انتهت جلسة الدخول. يرجى تحديث الصفحة أو إعادة تسجيل الدخول.')
                : (data.error || ('AI proxy error ' + res.status));
            const err = new Error(msg);
            err.status = res.status;
            err.code = data.code || '';
            throw err;
        }
        return String(data.text || '');
    };

    Platform.transcribeAudio = async function (payload) {
        const body = JSON.stringify(payload || {});
        const hasAuthProvider = typeof firebase !== 'undefined' || (typeof window !== 'undefined' && (typeof window.getAuthHeaders === 'function' || typeof window.getFirebaseIdToken === 'function'));
        const { unauthenticated, res } = await fetchWithAuthRetry(
            API_BASE + '/api/ai-transcribe',
            (headers) => ({ method: 'POST', mode: 'cors', credentials: 'omit', headers, body }),
            { 'Content-Type': 'application/json' },
            { requireAuthToken: hasAuthProvider }
        );
        if (unauthenticated || !res) {
            const err = new Error('يرجى تسجيل الدخول لاستخدام ميزة التفريغ الصوتي.');
            err.status = 401;
            err.code = 'UNAUTHENTICATED';
            throw err;
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const msg = res.status === 401
                ? (data.error || 'انتهت جلسة الدخول أو تعذر التحقق منها (401). أعد تسجيل الدخول وحاول مجدداً.')
                : (data.error || ('تعذر تفريغ الصوت (' + res.status + ')'));
            const err = new Error(msg);
            err.status = res.status;
            err.code = data.code || '';
            throw err;
        }
        return String(data.text || '').trim();
    };

    let activeTtsAudio = null;
    Platform.speakText = async function (text) {
        const clean = String(text || '').trim().slice(0, 1800);
        if (!clean) return;
        if (activeTtsAudio) {
            try { activeTtsAudio.pause(); } catch (_) {}
            activeTtsAudio = null;
        }
        try {
            const body = JSON.stringify({ text: clean });
            const hasAuthProvider = typeof firebase !== 'undefined' || (typeof window !== 'undefined' && (typeof window.getAuthHeaders === 'function' || typeof window.getFirebaseIdToken === 'function'));
            const { unauthenticated, res } = await fetchWithAuthRetry(
                API_BASE + '/api/ai-tts',
                (headers) => ({ method: 'POST', headers, body }),
                { 'Content-Type': 'application/json' },
                { requireAuthToken: hasAuthProvider }
            );
            if (!unauthenticated && res && res.ok) {
                const data = await res.json();
                if (data && data.dataBase64) {
                    const audio = new Audio('data:' + (data.mime || 'audio/wav') + ';base64,' + data.dataBase64);
                    activeTtsAudio = audio;
                    await audio.play();
                    return;
                }
            }
        } catch (_) {}
        if (typeof window.speechSynthesis !== 'undefined') {
            window.speechSynthesis.cancel();
            const utt = new SpeechSynthesisUtterance(clean);
            utt.lang = /[\u0600-\u06FF]/.test(clean) ? 'ar-SA' : 'en-US';
            window.speechSynthesis.speak(utt);
        }
    };

    /* ---------- 9b. Model hook used by the AI section (app.js askAiDirectEngine) ---------- */
    if (typeof window !== 'undefined') {
        window.callGeminiOrAiModel = async function callGeminiOrAiModel(prompt) {
            return Platform.askAi(prompt); // throws if no proxy is configured; the engine then falls back
        };

        /* ---------- 10. Assistant entry point called by shell-bot.js ----------
           Placeholder: defines the hook so shell-bot.js no longer warns. It does
           nothing else until the assistant is connected to Platform.askAi. */
        if (typeof window.initAiAssistant !== 'function') {
            window.initAiAssistant = function initAiAssistant() {
                console.info('[assistant] ready; AI proxy configured:', !!Platform.AI_PROXY_URL);
            };
        }
    }
    if (typeof module === 'object' && module.exports) {
        module.exports = Platform;
    }
})();
