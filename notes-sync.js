/* ==========================================================================
   notes-sync.js
   Notes belong to the account:
   - Per-account device cache: smartStudentNotes:{uid} (works offline).
   - Cloud copy: userNotes/{uid}/{noteId}.
   - "Synced" fingerprints are stored on the device. A note is uploaded whenever
     its fingerprint differs from the stored one, so changes made offline (or when
     the page was closed) are sent later, when the connection returns.
   - Upload is triggered by: an edit, sign-in, the browser going online, and
     the tab being hidden or closed.
   - Notes removed on this device are removed from the cloud too.
   Not synced: the extracted text of PDF attachments (it stays on the device).
   ========================================================================== */
(function () {
    const LEGACY_KEY = 'smartStudentNotes';
    const DEBOUNCE_MS = 600;
    let started = false;
    let timer = null;
    let busy = false;
    let sigs = {};

    const $ = (id) => document.getElementById(id);
    const uid = () => (window.getCurrentUid ? window.getCurrentUid() : '');
    const db = () => (typeof firebase !== 'undefined' && firebase.apps.length ? firebase.database() : null);
    const keyOf = (id) => String(id).replace(/[.#$\[\]\/]/g, '_');
    const clean = (o) => JSON.parse(JSON.stringify(o));
    const localKey = () => LEGACY_KEY + ':' + uid();
    const sigsKey = () => 'ssp_note_sigs:' + uid();
    const syncedKey = () => 'ssp_synced_note_ids:' + uid();
    const indicator = (text, bad) => {
        const el = $('wordAutoSaveIndicator');
        if (!el) return;
        el.textContent = text;
        el.style.color = bad ? '#f87171' : '';
    };
    const readJson = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? fallback; } catch (_) { return fallback; } };
    const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
    const sigOf = (n) => JSON.stringify([n.title, n.content, n.htmlContent, n.attachments || [], n.paperTheme || '']);

    function storeLocal() {
        if (uid()) writeJson(localKey(), notesList);
    }
    function loadLocal() {
        const list = readJson(localKey(), []);
        notesList = Array.isArray(list) ? list : [];
    }

    async function pull() {
        const d = db(); const u = uid();
        if (!d || !u) return;
        const snap = await d.ref('userNotes/' + u).get();
        snap.forEach(c => {
            const cn = c.val() || {};
            const i = notesList.findIndex(n => keyOf(n.id) === c.key);
            if (i < 0) {
                const added = Object.assign({}, cn, { id: cn.id != null ? cn.id : c.key });
                notesList.push(added);
                sigs[keyOf(added.id)] = sigOf(added);          // came from the cloud: already synced
            } else if ((cn.updatedAt || 0) > (notesList[i].updatedAt || 0)) {
                notesList[i] = Object.assign({}, notesList[i], cn, { id: notesList[i].id });
                sigs[keyOf(notesList[i].id)] = sigOf(notesList[i]);
            }
            // a newer local copy is kept; its fingerprint differs, so it is uploaded below
        });
        storeLocal();
        writeJson(sigsKey(), sigs);
    }

    async function push() {
        if (busy) { schedule(); return; }
        const d = db(); const u = uid();
        if (!d || !u) return;
        if (navigator.onLine === false) { indicator('💾 محفوظة على الجهاز، ستُرفع عند عودة الإنترنت'); return; }
        busy = true;
        try {
            const now = new Set();
            const jobs = [];
            let changed = false;
            for (const n of notesList) {
                const k = keyOf(n.id);
                now.add(k);
                const sg = sigOf(n);
                if (sigs[k] === sg) continue;
                n.updatedAt = Date.now();
                changed = true;
                const payload = clean(Object.assign({}, n, { id: String(n.id) }));
                const sgNow = sigOf(n);
                jobs.push(d.ref('userNotes/' + u + '/' + k).set(payload).then(() => {
                    sigs[k] = sgNow;
                    writeJson(sigsKey(), sigs);
                }));
            }
            for (const k of readJson(syncedKey(), [])) {
                if (!now.has(k)) {
                    jobs.push(d.ref('userNotes/' + u + '/' + k).remove().then(() => {
                        delete sigs[k];
                        writeJson(sigsKey(), sigs);
                    }));
                }
            }
            if (changed) storeLocal();
            if (jobs.length) {
                indicator('⏳ جاري المزامنة...');
                await Promise.all(jobs);
            }
            writeJson(syncedKey(), [...now]);
            indicator('☁️ تمت المزامنة');
        } catch (err) {
            console.error('[notes-sync]', err);
            indicator('⚠️ تعذرت المزامنة، ستُعاد المحاولة', true);
        } finally {
            busy = false;
        }
    }

    function schedule() {
        clearTimeout(timer);
        timer = setTimeout(push, DEBOUNCE_MS);
    }

    let startedUid = '';
    let listenersBound = false;

    function refreshNotesUi() {
        if (typeof window.renderNotesList === 'function') {
            try { window.renderNotesList(); } catch (_) {}
        }
    }

    function start(forceUid) {
        const u = String(forceUid !== undefined ? forceUid : uid() || '').trim();
        if (!u || !db() || typeof notesList === 'undefined') return;
        if (started && startedUid === u) return;

        clearTimeout(timer);
        timer = null;
        busy = false;
        started = true;
        startedUid = u;

        // The old shared cache moves to the first account that signs in on this device.
        try {
            const legacy = localStorage.getItem(LEGACY_KEY);
            if (legacy !== null) {
                if (localStorage.getItem(localKey()) === null) localStorage.setItem(localKey(), legacy);
                localStorage.removeItem(LEGACY_KEY);
            }
        } catch (_) {}
        loadLocal();
        sigs = readJson(sigsKey(), {});
        window.saveNotesToStorage = function () {
            storeLocal();
            indicator('✓ محفوظ تلقائياً');
            if (started) schedule();
        };
        if (!listenersBound) {
            listenersBound = true;
            const flush = () => { clearTimeout(timer); push(); };
            document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
            window.addEventListener('pagehide', flush);
            window.addEventListener('online', schedule);
        }
        pull().then(() => {
            refreshNotesUi();
            schedule();
        }).catch(err => {
            console.error('[notes-sync] pull', err);
            indicator('⚠️ تعذر جلب ملاحظاتك من الحساب', true);
            schedule();
        });
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('ssp:auth-changed', (e) => {
            const nextUid = e && e.detail ? String(e.detail.uid || '') : uid();
            if (!nextUid) {
                clearTimeout(timer);
                started = false;
                startedUid = '';
                sigs = {};
                return;
            }
            start(nextUid);
        });
    }

    const poll = setInterval(() => {
        if (started) { clearInterval(poll); return; }
        if (uid() && typeof notesList !== 'undefined' && db()) {
            clearInterval(poll);
            start();
        }
    }, 800);
})();
