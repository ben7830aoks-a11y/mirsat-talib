/* ==========================================================================
   presence.js
   Shows how many students are connected to the server right now.
   - While signed in, presence/{uid} = true. Firebase sets it to false by itself
     when the tab closes or the connection drops (onDisconnect).
   - Only the number is shown; no names.
   ========================================================================== */
(function () {
    let activeUid = '';
    let connRef = null;
    let connCb = null;
    let mineRef = null;
    let unloadBound = false;

    const uid = () => (window.getCurrentUid ? window.getCurrentUid() : '');
    const db = () => (typeof firebase !== 'undefined' && firebase.apps.length ? firebase.database() : null);

    function detach(markOffline) {
        if (connRef && connCb) {
            try { connRef.off('value', connCb); } catch (_) {}
        }
        connRef = null;
        connCb = null;
        if (mineRef) {
            try { mineRef.onDisconnect().cancel().catch(() => {}); } catch (_) {}
            if (markOffline) {
                try { mineRef.set(false).catch(() => {}); } catch (_) {}
            }
        }
        mineRef = null;
        activeUid = '';
    }

    function start(forceUid) {
        const d = db();
        const u = String(forceUid !== undefined ? forceUid : uid() || '').trim();
        if (!d || !u) {
            if (activeUid) detach(true);
            return;
        }
        if (activeUid === u && connRef) return;
        if (activeUid && activeUid !== u) detach(true);

        activeUid = u;
        mineRef = d.ref('presence/' + u);
        connRef = d.ref('.info/connected');
        connCb = (snap) => {
            if (!snap || snap.val() !== true || !mineRef) return;
            // Mark offline automatically if the connection drops.
            try {
                mineRef.onDisconnect().set(false).then(() => {
                    if (mineRef) mineRef.set(true).catch(() => {});
                }).catch(() => {});
            } catch (_) {}
        };
        connRef.on('value', connCb);

        if (!unloadBound) {
            unloadBound = true;
            window.addEventListener('beforeunload', () => {
                if (mineRef) {
                    try { mineRef.set(false).catch(() => {}); } catch (_) {}
                }
            });
        }
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('ssp:auth-changed', (e) => {
            const nextUid = e && e.detail ? String(e.detail.uid || '') : uid();
            start(nextUid || '');
        });
    }

    const poll = setInterval(() => {
        if (activeUid) { clearInterval(poll); return; }
        if (uid() && db()) start();
    }, 1000);
})();
