/* ==========================================================================
   voice-comms.js
   Real-time WebSocket + WebRTC voice room, voice notes (MediaRecorder),
   AI audio transcription (gemini-3.5-transcribe), typing indicators,
   shared note cards, and in-chat AI discussion helper.
   ========================================================================== */
(function () {
    const VOICE_MARKER_RE = /^\[voice:([a-zA-Z0-9_-]{8,40})\|(\d+)s\]$/;
    const IMG_MARKER_RE = /^\[img:((?:im|img)_[a-zA-Z0-9_-]{8,40})(?:\|([^\]]{0,120}))?\]$/;
    const NOTE_MARKER_PREFIX = '[note:';
    const REPLY_MARKER_RE = /^\[reply:([^\]|]{1,32})\|([^\]]{1,90})\]\n?([\s\S]*)$/;
    const RTC_CONFIG = {
        iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' }
        ]
    };

    const $ = (id) => document.getElementById(id);
    const toast = (msg, err) => {
        if (typeof showToast === 'function') showToast(msg, !!err);
        else console.log('[voice-comms]', msg);
    };
    const me = () => {
        const u = window.currentUser || {};
        return {
            uid: (window.getCurrentUid ? window.getCurrentUid() : '') || u.uid || '',
            studentId: String(u.id || localStorage.getItem('ssp_ff_player_id') || '1001'),
            name: String(u.username || $('navUsername')?.textContent || 'طالب').trim() || 'طالب'
        };
    };

    /* ==================== 1. Shared WebSocket client (/ws) ==================== */
    let ws = null;
    let wsPeerId = '';
    let wsUid = '';
    let wsConnected = false;
    let wsAuthed = false;
    let wsForceReconnect = false;
    let wsEverOpened = false;
    let wsFailedAttempts = 0;
    let wsDisabledReason = '';
    let currentRoom = '';
    let reconnectTimer = null;
    const roomListeners = new Set();
    const typingListeners = new Map(); // room -> Set<fn>
    const wbListeners = new Set();
    const dmCallListeners = new Set();
    const arenaListeners = new Set();
    let roomPeers = [];
    let joinedRoomId = '';
    let joinRequestedRoomId = '';
    const authWaiters = new Set();
    const roomJoinWaiters = new Map();
    const pendingIceByPeer = new Map(); // remotePeerId -> RTCIceCandidateInit[]

    function settleRoomJoinWaiters(roomId, ok) {
        const waiters = roomJoinWaiters.get(roomId);
        if (!waiters) return;
        roomJoinWaiters.delete(roomId);
        waiters.forEach((finish) => finish(ok));
    }

    function waitForWsAuth(timeoutMs = 12000) {
        if (wsConnected && wsAuthed) return Promise.resolve(true);
        return new Promise((resolve) => {
            let timer = null;
            const finish = (ok) => {
                if (timer) clearTimeout(timer);
                authWaiters.delete(finish);
                resolve(Boolean(ok));
            };
            authWaiters.add(finish);
            timer = setTimeout(() => finish(false), timeoutMs);
            connectWs();
        });
    }

    function waitForRoomJoin(roomId, timeoutMs = 12000) {
        if (joinedRoomId === roomId) return Promise.resolve(true);
        return new Promise((resolve) => {
            let timer = null;
            let waiters = roomJoinWaiters.get(roomId);
            if (!waiters) {
                waiters = new Set();
                roomJoinWaiters.set(roomId, waiters);
            }
            const finish = (ok) => {
                if (timer) clearTimeout(timer);
                const current = roomJoinWaiters.get(roomId);
                if (current) {
                    current.delete(finish);
                    if (!current.size) roomJoinWaiters.delete(roomId);
                }
                resolve(Boolean(ok));
            };
            waiters.add(finish);
            timer = setTimeout(() => finish(false), timeoutMs);
        });
    }

    function requestCurrentRoomJoin() {
        if (!wsConnected || !wsAuthed || !currentRoom) return false;
        if (joinedRoomId === currentRoom || joinRequestedRoomId === currentRoom) return true;
        joinRequestedRoomId = currentRoom;
        const sent = sendWs({
            type: 'room:join',
            room: currentRoom,
            inVoice: voiceState.inVoice && currentRoom.startsWith('study:'),
            muted: voiceState.muted
        });
        if (!sent) joinRequestedRoomId = '';
        return sent;
    }

    async function getAuthToken(forceRefresh = false) {
        try {
            if (typeof window.getFirebaseIdToken === 'function') {
                return await window.getFirebaseIdToken(forceRefresh);
            }
            if (typeof firebase !== 'undefined' && firebase.auth && firebase.auth().currentUser) {
                return await firebase.auth().currentUser.getIdToken(Boolean(forceRefresh));
            }
        } catch (_) {}
        return '';
    }

    async function getAuthHeaders(extraHeaders = {}, forceRefresh = false) {
        if (typeof window.getAuthHeaders === 'function') {
            return window.getAuthHeaders(extraHeaders, forceRefresh);
        }
        const headers = Object.assign({}, extraHeaders || {});
        const tok = await getAuthToken(forceRefresh);
        if (tok) headers['Authorization'] = 'Bearer ' + tok;
        return headers;
    }

    async function fetchAuthorizedMediaBlobUrl(url) {
        if (window.ImageServer && typeof window.ImageServer.fetchAuthorizedBlobUrl === 'function') {
            return window.ImageServer.fetchAuthorizedBlobUrl(url);
        }
        let headers = await getAuthHeaders({});
        let res = await fetch(url, { method: 'GET', headers });
        if (res.status === 401) {
            headers = await getAuthHeaders({}, true);
            res = await fetch(url, { method: 'GET', headers });
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const blob = await res.blob();
        return URL.createObjectURL(blob);
    }

    function getBackendBaseUrl() {
        const raw = window.APP_BACKEND_URL || (() => { try { return localStorage.getItem('ssp_backend_url') || ''; } catch (_) { return ''; } })();
        const clean = String(raw || '').trim().replace(/\/+$/, '');
        if (clean) return clean;
        if (window.ImageServer && typeof window.ImageServer.getBackendUrl === 'function') {
            return String(window.ImageServer.getBackendUrl() || '').trim().replace(/\/+$/, '');
        }
        const h = (typeof location !== 'undefined' && location.hostname || '').toLowerCase();
        if (h.endsWith('.github.io')) return 'https://amine-student-platform.onrender.com';
        return '';
    }

    function apiUrl(path) {
        const p = String(path || '');
        const base = getBackendBaseUrl();
        if (base) return base + p;
        return p;
    }

    function isStaticHostWithoutBackend() {
        if (window.ImageServer && typeof window.ImageServer.isStaticHostWithoutBackend === 'function') {
            return window.ImageServer.isStaticHostWithoutBackend();
        }
        if (getBackendBaseUrl()) return false;
        const h = (location.hostname || '').toLowerCase();
        return h.endsWith('.github.io') || h.endsWith('.gitlab.io') || h.endsWith('.pages.dev') || h.endsWith('.netlify.app') || h.endsWith('.vercel.app') || h.endsWith('.surge.sh') || h.endsWith('.bitbucket.io') || location.protocol === 'file:';
    }

    function wsUrl() {
        const base = getBackendBaseUrl();
        if (base) {
            return base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:') + '/ws';
        }
        const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        return proto + '//' + location.host + '/ws';
    }

    function sendWs(payload) {
        if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(payload));
            return true;
        }
        return false;
    }

    let lastSentWsToken = '';

    async function authenticateWsSocket(forceRefresh = false) {
        const token = await getAuthToken(forceRefresh);
        if (!token) return false;
        wsUid = me().uid || '';
        lastSentWsToken = token;
        return sendWs({ type: 'ws:auth', token });
    }

    function forceCloseWsForReauth(shouldReconnect = true) {
        clearTimeout(reconnectTimer);
        wsConnected = false;
        wsAuthed = false;
        joinedRoomId = '';
        joinRequestedRoomId = '';
        lastSentWsToken = '';
        wsForceReconnect = Boolean(shouldReconnect);
        if (ws) {
            const oldWs = ws;
            ws = null;
            try { oldWs.onmessage = null; } catch (_) {}
            try { oldWs.onerror = null; } catch (_) {}
            try { oldWs.onclose = null; } catch (_) {}
            if (oldWs.readyState === WebSocket.OPEN) {
                try { oldWs.close(1000, 'reauth'); } catch (_) {}
            } else if (oldWs.readyState === WebSocket.CONNECTING) {
                // Defer closing until handshake completes so Chrome does not emit
                // "WebSocket is closed before the connection is established".
                try {
                    oldWs.onopen = () => {
                        try { oldWs.close(1000, 'reauth'); } catch (_) {}
                    };
                } catch (_) {}
            }
        }
        if (shouldReconnect && me().uid) {
            wsDisabledReason = '';
            connectWs();
        }
    }

    async function refreshAuth(forceRefreshToken = true) {
        const nextUid = me().uid || '';
        if (!nextUid) {
            wsUid = '';
            forceCloseWsForReauth(false);
            return;
        }
        if (ws && ws.readyState === WebSocket.CONNECTING && wsUid && wsUid === nextUid) {
            // Connection handshake is already underway for this UID; onopen will authenticate it.
            return;
        }
        if (ws && ws.readyState === WebSocket.OPEN && wsAuthed && wsUid && wsUid === nextUid) {
            const token = await getAuthToken(Boolean(forceRefreshToken));
            if (token && token === lastSentWsToken) {
                return;
            }
            if (token && sendWs({ type: 'ws:refresh-token', token })) {
                lastSentWsToken = token;
                return;
            }
        }
        wsUid = nextUid;
        forceCloseWsForReauth(true);
    }

    function connectWs() {
        if (wsDisabledReason) return;
        if (isStaticHostWithoutBackend()) {
            wsDisabledReason = 'يتطلب تشغيل خادم المنصة للتواصل الفوري';
            renderStudyVoiceUi();
            return;
        }
        const currentUid = me().uid || '';
        if (!currentUid) return;
        if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
        wsUid = currentUid;
        try {
            ws = new WebSocket(wsUrl());
        } catch (_) {
            wsDisabledReason = 'تعذر إنشاء اتصال الخادم الفوري';
            return;
        }

        ws.onopen = async () => {
            wsConnected = true;
            wsAuthed = false;
            wsForceReconnect = false;
            ws._retriedAuth = false;
            wsEverOpened = true;
            wsFailedAttempts = 0;
            wsDisabledReason = '';
            await authenticateWsSocket(false);
        };

        ws.onmessage = async (ev) => {
            let msg;
            try { msg = JSON.parse(ev.data); } catch (_) { return; }
            if (!msg || !msg.type) return;

            if (msg.type === 'ws:welcome') {
                wsPeerId = msg.peerId || '';
                return;
            }
            if (msg.type === 'ws:authed') {
                wsAuthed = true;
                wsUid = msg.uid || wsUid || me().uid || '';
                ws._retriedAuth = false;
                Array.from(authWaiters).forEach((finish) => finish(true));
                requestCurrentRoomJoin();
                return;
            }
            if (msg.type === 'ws:token-refreshed') {
                wsAuthed = true;
                wsUid = msg.uid || wsUid || me().uid || '';
                return;
            }
            if (msg.type === 'ws:auth-error') {
                if (msg.code === 'ALREADY_AUTHENTICATED') {
                    // Live WS identity is immutable; open a fresh socket cleanly instead of re-sending ws:auth.
                    forceCloseWsForReauth(Boolean(me().uid));
                    return;
                }
                wsAuthed = false;
                if (!ws._retriedAuth) {
                    ws._retriedAuth = true;
                    await authenticateWsSocket(true);
                } else {
                    Array.from(authWaiters).forEach((finish) => finish(false));
                }
                return;
            }
            if (msg.type === 'room:error') {
                if (msg.room) {
                    if (joinRequestedRoomId === msg.room) joinRequestedRoomId = '';
                    settleRoomJoinWaiters(msg.room, false);
                }
                if (msg.code === 'ROOM_ACCESS_DENIED') {
                    toast(msg.error || 'غير مصرح لك بالانضمام إلى هذه الغرفة', true);
                }
                return;
            }
            if (msg.type === 'room:peers' || msg.type === 'room:peer-joined' || msg.type === 'room:peer-left' || msg.type === 'voice:peers') {
                if (msg.peerId && !wsPeerId && msg.type === 'room:peers') wsPeerId = msg.peerId;
                if (msg.type === 'room:peers' && msg.room) {
                    joinedRoomId = msg.room;
                    joinRequestedRoomId = msg.room;
                    settleRoomJoinWaiters(msg.room, true);
                }
                roomPeers = Array.isArray(msg.peers) ? msg.peers : [];
                roomListeners.forEach((fn) => { try { fn(msg, roomPeers); } catch (_) {} });
                handleVoicePeersUpdate(msg, roomPeers);
                return;
            }
            if (msg.type === 'voice:speaking') {
                roomPeers = roomPeers.map((p) => p.peerId === msg.peerId ? Object.assign({}, p, { speaking: !!msg.speaking }) : p);
                renderStudyVoiceUi();
                return;
            }
            if (msg.type === 'voice:offer' || msg.type === 'voice:answer' || msg.type === 'voice:ice') {
                handleRtcSignal(msg);
                return;
            }
            if (msg.type === 'chat:typing') {
                const cbs = typingListeners.get(msg.room);
                if (cbs) cbs.forEach((fn) => { try { fn(msg); } catch (_) {} });
                return;
            }
            if (msg.type === 'wb:state' || msg.type === 'wb:stroke' || msg.type === 'wb:clear') {
                wbListeners.forEach((fn) => { try { fn(msg); } catch (_) {} });
                return;
            }
            if (msg.type === 'arena:chat' || msg.type === 'arena:react') {
                arenaListeners.forEach((fn) => { try { fn(msg); } catch (_) {} });
                return;
            }
            if (msg.type.startsWith('dm-call:')) {
                dmCallListeners.forEach((fn) => { try { fn(msg); } catch (_) {} });
            }
        };

        ws.onclose = () => {
            const shouldFastReconnect = wsForceReconnect;
            wsForceReconnect = false;
            wsConnected = false;
            wsAuthed = false;
            joinedRoomId = '';
            joinRequestedRoomId = '';
            Array.from(authWaiters).forEach((finish) => finish(false));
            Array.from(roomJoinWaiters.keys()).forEach((roomId) => settleRoomJoinWaiters(roomId, false));
            clearTimeout(reconnectTimer);
            if (!me().uid) return;
            if (!wsEverOpened && !shouldFastReconnect) {
                wsFailedAttempts++;
                if (wsFailedAttempts >= 2) {
                    wsDisabledReason = 'خادم الصوت الفوري غير متاح على هذا الرابط';
                    renderStudyVoiceUi();
                    return;
                }
            }
            reconnectTimer = setTimeout(connectWs, shouldFastReconnect ? 50 : (wsEverOpened ? 3000 : 4000));
        };
    }

    async function joinWsRoom(roomId) {
        const clean = String(roomId || '').replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 80);
        if (!clean) return false;
        const changed = currentRoom && currentRoom !== clean;
        if (changed && voiceState.inVoice) {
            for (const pid of Array.from(voiceState.peers.keys())) {
                cleanupPeerConnection(pid);
            }
        }
        currentRoom = clean;
        if (changed || (joinRequestedRoomId && joinRequestedRoomId !== clean)) joinRequestedRoomId = '';
        connectWs();
        if (!(await waitForWsAuth())) return false;
        requestCurrentRoomJoin();
        return waitForRoomJoin(clean);
    }

    async function sendWsWhenReady(payload, roomId) {
        if (roomId) {
            if (!(await joinWsRoom(roomId))) return false;
        } else {
            connectWs();
            if (!(await waitForWsAuth())) return false;
        }
        if (sendWs(payload)) return true;

        // The socket may have closed between readiness confirmation and send.
        // Reconnect, re-authenticate, and retry once instead of reporting a
        // false "ring could not be sent" for a transient connection race.
        wsAuthed = false;
        connectWs();
        if (!(await waitForWsAuth(15000))) return false;
        if (roomId && !(await joinWsRoom(roomId))) return false;
        return sendWs(payload);
    }

    /* ==================== 2. Live WebRTC Voice Room (Study Room) ==================== */
    const voiceState = {
        inVoice: false,
        muted: false,
        deafened: false,
        speaking: false,
        localStream: null,
        audioCtx: null,
        meterTimer: null,
        peers: new Map(), // remotePeerId -> { pc, audioEl }
        remoteStreams: new Map()
    };

    function getStudyVoiceRoomId() {
        const ch = (typeof window.ACTIVE_STUDY_CHANNEL === 'string' && window.ACTIVE_STUDY_CHANNEL)
            ? window.ACTIVE_STUDY_CHANNEL
            : 'general-study-room';
        return 'study:' + ch.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 50);
    }

    function stopLocalMeter() {
        if (voiceState.meterTimer) {
            clearInterval(voiceState.meterTimer);
            voiceState.meterTimer = null;
        }
        if (voiceState.audioCtx) {
            try { voiceState.audioCtx.close(); } catch (_) {}
            voiceState.audioCtx = null;
        }
    }

    function startLocalMeter(stream) {
        stopLocalMeter();
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            const ctx = new Ctx();
            const src = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            src.connect(analyser);
            const buf = new Uint8Array(analyser.frequencyBinCount);
            voiceState.audioCtx = ctx;
            voiceState.meterTimer = setInterval(() => {
                if (!voiceState.inVoice || voiceState.muted) {
                    if (voiceState.speaking) {
                        voiceState.speaking = false;
                        sendWs({ type: 'voice:speaking', speaking: false });
                        renderStudyVoiceUi();
                    }
                    return;
                }
                analyser.getByteFrequencyData(buf);
                let sum = 0;
                for (let i = 0; i < buf.length; i++) sum += buf[i];
                const avg = sum / buf.length;
                const speakingNow = avg > 14;
                if (speakingNow !== voiceState.speaking) {
                    voiceState.speaking = speakingNow;
                    sendWs({ type: 'voice:speaking', speaking: speakingNow });
                    renderStudyVoiceUi();
                }
            }, 180);
        } catch (_) {}
    }

    function cleanupPeerConnection(remotePeerId) {
        pendingIceByPeer.delete(remotePeerId);
        const entry = voiceState.peers.get(remotePeerId);
        if (!entry) return;
        try { entry.pc.close(); } catch (_) {}
        if (entry.audioEl && entry.audioEl.parentNode) entry.audioEl.remove();
        voiceState.peers.delete(remotePeerId);
    }

    async function flushPendingIce(remotePeerId, pc) {
        const list = pendingIceByPeer.get(remotePeerId);
        if (!list || !list.length || !pc || !pc.remoteDescription) return;
        pendingIceByPeer.delete(remotePeerId);
        for (const cand of list) {
            try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch (_) {}
        }
    }

    function createPeerConnection(remotePeerId, initiator) {
        if (voiceState.peers.has(remotePeerId)) return voiceState.peers.get(remotePeerId).pc;
        const pc = new RTCPeerConnection(RTC_CONFIG);

        if (voiceState.localStream) {
            voiceState.localStream.getTracks().forEach((track) => {
                pc.addTrack(track, voiceState.localStream);
            });
        }

        const audioEl = document.createElement('audio');
        audioEl.autoplay = true;
        audioEl.playsInline = true;
        audioEl.muted = voiceState.deafened;
        audioEl.style.display = 'none';
        document.body.appendChild(audioEl);

        pc.ontrack = (ev) => {
            if (ev.streams && ev.streams[0]) {
                audioEl.srcObject = ev.streams[0];
                audioEl.muted = voiceState.deafened;
                audioEl.play().catch(() => {});
            }
        };

        pc.onicecandidate = (ev) => {
            if (ev.candidate) {
                sendWs({
                    type: 'voice:ice',
                    targetPeerId: remotePeerId,
                    candidate: ev.candidate
                });
            }
        };

        pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
                cleanupPeerConnection(remotePeerId);
            }
        };

        voiceState.peers.set(remotePeerId, { pc, audioEl });

        if (initiator) {
            pc.createOffer()
                .then((offer) => pc.setLocalDescription(offer))
                .then(() => {
                    sendWs({
                        type: 'voice:offer',
                        targetPeerId: remotePeerId,
                        sdp: pc.localDescription
                    });
                })
                .catch((err) => console.warn('[rtc offer]', err));
        }

        return pc;
    }

    async function handleRtcSignal(msg) {
        if (!voiceState.inVoice || !msg.fromPeerId) return;
        const fromId = msg.fromPeerId;
        if (msg.type === 'voice:offer' && msg.sdp) {
            const pc = createPeerConnection(fromId, false);
            try {
                await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
                await flushPendingIce(fromId, pc);
                const ans = await pc.createAnswer();
                await pc.setLocalDescription(ans);
                sendWs({ type: 'voice:answer', targetPeerId: fromId, sdp: pc.localDescription });
            } catch (err) {
                console.warn('[rtc answer]', err);
            }
            return;
        }
        const entry = voiceState.peers.get(fromId);
        if (msg.type === 'voice:ice' && msg.candidate) {
            if (!entry || !entry.pc.remoteDescription) {
                const queue = pendingIceByPeer.get(fromId) || [];
                if (queue.length < 50) {
                    queue.push(msg.candidate);
                    pendingIceByPeer.set(fromId, queue);
                }
                return;
            }
            try { await entry.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch (_) {}
            return;
        }
        if (!entry) return;
        if (msg.type === 'voice:answer' && msg.sdp) {
            try {
                await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
                await flushPendingIce(fromId, entry.pc);
            } catch (_) {}
        }
    }

    function handleVoicePeersUpdate(msg, peers) {
        if (currentRoom !== getStudyVoiceRoomId()) return;
        const activeIds = new Set(peers.filter((p) => p.inVoice).map((p) => p.peerId));
        for (const pid of Array.from(voiceState.peers.keys())) {
            if (!activeIds.has(pid) || !voiceState.inVoice) cleanupPeerConnection(pid);
        }
        if (voiceState.inVoice && wsPeerId) {
            peers.forEach((p) => {
                if (p.inVoice && p.peerId !== wsPeerId && !voiceState.peers.has(p.peerId)) {
                    // Deterministic initiator avoids glare
                    const initiator = wsPeerId < p.peerId;
                    createPeerConnection(p.peerId, initiator);
                }
            });
        }
        renderStudyVoiceUi();
    }

    async function joinStudyVoice() {
        if (voiceState.inVoice) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            toast('متصفحك لا يدعم تشغيل الميكروفون المباشر', true);
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            });
            voiceState.localStream = stream;
            voiceState.inVoice = true;
            voiceState.muted = false;
            const joined = await joinWsRoom(getStudyVoiceRoomId());
            if (!voiceState.inVoice) return;
            startLocalMeter(stream);
            if (joined) {
                sendWs({ type: 'voice:state', inVoice: true, muted: false, speaking: false });
            }
            handleVoicePeersUpdate({}, roomPeers);
            renderStudyVoiceUi();
            toast('تم الانضمام للغرفة الصوتية بالميكروفون 🎙️');
        } catch (err) {
            console.warn('[mic]', err);
            toast('تعذر الوصول إلى الميكروفون. امنح إذن الميكروفون من المتصفح.', true);
        }
    }

    function leaveStudyVoice() {
        voiceState.inVoice = false;
        voiceState.muted = false;
        voiceState.speaking = false;
        stopLocalMeter();
        for (const pid of Array.from(voiceState.peers.keys())) {
            cleanupPeerConnection(pid);
        }
        if (voiceState.localStream) {
            voiceState.localStream.getTracks().forEach((t) => t.stop());
            voiceState.localStream = null;
        }
        sendWs({ type: 'voice:state', inVoice: false, muted: false, speaking: false });
        renderStudyVoiceUi();
        toast('غادرت الغرفة الصوتية');
    }

    function toggleStudyMicMute() {
        if (!voiceState.inVoice || !voiceState.localStream) return;
        voiceState.muted = !voiceState.muted;
        voiceState.localStream.getAudioTracks().forEach((t) => { t.enabled = !voiceState.muted; });
        if (voiceState.muted) voiceState.speaking = false;
        sendWs({ type: 'voice:state', inVoice: true, muted: voiceState.muted, speaking: false });
        renderStudyVoiceUi();
    }

    function toggleStudyDeafen() {
        voiceState.deafened = !voiceState.deafened;
        for (const entry of voiceState.peers.values()) {
            if (entry.audioEl) entry.audioEl.muted = voiceState.deafened;
        }
        renderStudyVoiceUi();
    }

    function renderStudyVoiceUi() {
        const bar = $('studyVoiceBar');
        if (!bar) return;
        const joinBtn = $('studyVoiceJoinBtn');
        const muteBtn = $('studyVoiceMuteBtn');
        const deafBtn = $('studyVoiceDeafBtn');
        const listEl = $('studyVoicePeersList');
        const statusEl = $('studyVoiceStatus');

        if (joinBtn) {
            joinBtn.textContent = voiceState.inVoice ? '📞 مغادرة الصوت' : '🎙️ انضمام للصوت (ميكروفون)';
            joinBtn.className = 'vc-btn ' + (voiceState.inVoice ? 'vc-btn-danger' : 'vc-btn-primary');
        }
        if (muteBtn) {
            muteBtn.classList.toggle('hidden', !voiceState.inVoice);
            muteBtn.textContent = voiceState.muted ? '🔇 الميكروفون مكتوم' : '🎙️ الميكروفون مفتوح';
            muteBtn.className = 'vc-btn ' + (voiceState.muted ? 'vc-btn-warn' : 'vc-btn-ok');
        }
        if (deafBtn) {
            deafBtn.classList.toggle('hidden', !voiceState.inVoice);
            deafBtn.textContent = voiceState.deafened ? '🔇 الصوت مكتوم' : '🎧 السماعة مفعّلة';
        }

        const voicePeers = roomPeers.filter((p) => p.inVoice);
        if (statusEl) {
            if (wsDisabledReason && !voiceState.inVoice) {
                statusEl.textContent = wsDisabledReason;
            } else {
                statusEl.textContent = voicePeers.length
                    ? `${voicePeers.length} في المكالمة الصوتية`
                    : 'الغرفة الصوتية هادئة — اضغط للحديث مع زملائك';
            }
        }
        if (listEl) {
            listEl.innerHTML = '';
            voicePeers.forEach((p) => {
                const isSelf = p.peerId === wsPeerId;
                const speaking = isSelf ? voiceState.speaking : p.speaking;
                const muted = isSelf ? voiceState.muted : p.muted;
                const chip = document.createElement('span');
                chip.className = 'vc-peer-chip' + (speaking ? ' speaking' : '') + (muted ? ' muted' : '');
                chip.textContent = `${muted ? '🔇' : (speaking ? '🔊' : '🎙️')} ${p.name}${isSelf ? ' (أنت)' : ''}`;
                listEl.appendChild(chip);
            });
        }
    }

    function initStudyRoomEnhancements() {
        const studySection = $('section-studyRoom');
        if (!studySection || $('studyVoiceBar')) return;
        const voiceDrawer = $('studyVoiceDrawer');
        const pomoCard = $('studyPomodoroCard');
        const bar = document.createElement('div');
        bar.id = 'studyVoiceBar';
        bar.className = 'vc-voice-bar';
        bar.innerHTML = `
            <div class="vc-voice-top">
                <div class="vc-voice-info">
                    <span class="vc-voice-title">🎙️ القناة الصوتية المباشرة للمذاكرة</span>
                    <span id="studyVoiceStatus" class="vc-voice-sub">الغرفة الصوتية هادئة — اضغط للحديث مع زملائك</span>
                </div>
                <div class="vc-voice-actions">
                    <button type="button" id="studyVoiceJoinBtn" class="vc-btn vc-btn-primary">🎙️ انضمام للصوت (ميكروفون)</button>
                    <button type="button" id="studyVoiceMuteBtn" class="vc-btn vc-btn-ok hidden">🎙️ الميكروفون مفتوح</button>
                    <button type="button" id="studyVoiceDeafBtn" class="vc-btn vc-btn-ghost hidden">🎧 السماعة مفعّلة</button>
                    <button type="button" id="studyAiAssistBtn" class="vc-btn vc-btn-ai">✨ لخّص النقاش بالـ AI</button>
                </div>
            </div>
            <div id="studyVoicePeersList" class="vc-peers-list"></div>
            <div id="studyAiSummaryBox" class="vc-ai-summary hidden"></div>
        `;
        if (voiceDrawer) {
            voiceDrawer.appendChild(bar);
        } else if (pomoCard && pomoCard.parentNode) {
            pomoCard.parentNode.insertBefore(bar, pomoCard.nextSibling);
        } else {
            const card = studySection.querySelector('.card');
            if (card) card.insertBefore(bar, card.firstChild);
        }

        $('studyVoiceJoinBtn').onclick = () => (voiceState.inVoice ? leaveStudyVoice() : joinStudyVoice());
        $('studyVoiceMuteBtn').onclick = toggleStudyMicMute;
        $('studyVoiceDeafenBtn');
        $('studyVoiceDeafBtn').onclick = toggleStudyDeafen;
        $('studyAiAssistBtn').onclick = () => summarizeVisibleChat('غرفة المذاكرة', 'studyChatMessages', 'studyAiSummaryBox');

        // Mount voice note recorder + share note + typing indicator in Study Room chat row
        const chatInput = $('studyChatInput');
        const inputRow = chatInput && chatInput.parentElement;
        if (inputRow && !$('studyVoiceNoteWrap')) {
            const wrap = document.createElement('div');
            wrap.id = 'studyVoiceNoteWrap';
            wrap.className = 'vc-chat-tools';
            mountVoiceNoteControl(wrap, async (marker) => {
                if (chatInput) {
                    chatInput.value = marker;
                    const sendBtn = inputRow.querySelector('button[onclick*="sendStudyMessage"]');
                    if (sendBtn) sendBtn.click();
                    else if (typeof sendStudyMessage === 'function') sendStudyMessage();
                }
            }, { getRoomId: getStudyVoiceRoomId });
            mountImageAttachControl(wrap, async (marker) => {
                if (chatInput) {
                    chatInput.value = marker;
                    const sendBtn = inputRow.querySelector('button[onclick*="sendStudyMessage"]');
                    if (sendBtn) sendBtn.click();
                    else if (typeof sendStudyMessage === 'function') sendStudyMessage();
                }
            }, { inputEl: chatInput });
            const shareNoteBtn = document.createElement('button');
            shareNoteBtn.type = 'button';
            shareNoteBtn.className = 'vc-tool-icon-btn';
            shareNoteBtn.title = 'مشاركة ملاحظتك الحالية في الغرفة';
            shareNoteBtn.textContent = '📝';
            shareNoteBtn.onclick = () => {
                const marker = buildCurrentNoteShareMarker();
                if (!marker) { toast('افتح أو اكتب ملاحظة أولاً للمشاركة', true); return; }
                chatInput.value = marker;
                const sendBtn = inputRow.querySelector('button[onclick*="sendStudyMessage"]');
                if (sendBtn) sendBtn.click();
            };
            wrap.appendChild(shareNoteBtn);
            inputRow.insertBefore(wrap, chatInput);

            // Typing indicator
            const typingEl = document.createElement('div');
            typingEl.id = 'studyTypingIndicator';
            typingEl.className = 'vc-typing-line';
            inputRow.parentNode.insertBefore(typingEl, inputRow);
            attachTypingIndicator(chatInput, () => getStudyVoiceRoomId(), typingEl);
        }

        joinWsRoom(getStudyVoiceRoomId());
        renderStudyVoiceUi();
    }

    /* ==================== 3. Voice Note Recorder (MediaRecorder) ==================== */
    function blobToBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    }

    function pickAudioMime() {
        const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
        if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
        return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    }

    function mountVoiceNoteControl(hostEl, onSendMarker, options = {}) {
        if (!hostEl) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'vc-tool-icon-btn';
        btn.title = 'تسجيل رسالة صوتية بالميكروفون';
        btn.textContent = '🎙️';

        const recBar = document.createElement('div');
        recBar.className = 'vc-rec-bar hidden';
        const timerSpan = document.createElement('span');
        timerSpan.className = 'vc-rec-timer';
        timerSpan.textContent = '🔴 00:00';
        const sendBtn = document.createElement('button');
        sendBtn.type = 'button';
        sendBtn.className = 'vc-rec-send';
        sendBtn.textContent = 'إرسال 📤';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'vc-rec-cancel';
        cancelBtn.textContent = '✕';
        recBar.append(timerSpan, sendBtn, cancelBtn);
        hostEl.append(btn, recBar);

        let mediaRec = null;
        let stream = null;
        let chunks = [];
        let startTs = 0;
        let tick = null;
        let canceled = false;

        function reset() {
            clearInterval(tick);
            tick = null;
            if (stream) {
                stream.getTracks().forEach((t) => t.stop());
                stream = null;
            }
            mediaRec = null;
            chunks = [];
            btn.classList.remove('hidden');
            recBar.classList.add('hidden');
        }

        btn.onclick = async () => {
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
                toast('المتصفح لا يدعم تسجيل الصوت بالميكروفون', true);
                return;
            }
            try {
                stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                const mime = pickAudioMime();
                mediaRec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
                chunks = [];
                canceled = false;
                startTs = Date.now();
                mediaRec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
                mediaRec.onstop = async () => {
                    const dur = Math.max(1, Math.round((Date.now() - startTs) / 1000));
                    const blobMime = (mediaRec && mediaRec.mimeType) || mime || 'audio/webm';
                    const blob = new Blob(chunks, { type: blobMime });
                    const wasCanceled = canceled;
                    reset();
                    if (wasCanceled || !blob.size) return;
                    try {
                        const roomId = typeof options.getRoomId === 'function' ? String(options.getRoomId() || '').trim() : '';
                        if (!roomId) throw new Error('اختر المحادثة أو الغرفة قبل تسجيل الرسالة الصوتية.');
                        const dataBase64 = await blobToBase64(blob);
                        const payload = JSON.stringify({ mime: blobMime, dataBase64, durationSec: dur, roomId });
                        let headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
                        if (!headers['Authorization']) {
                            headers = await getAuthHeaders({ 'Content-Type': 'application/json' }, true);
                        }
                        if (!headers['Authorization']) {
                            throw new Error('يرجى تسجيل الدخول لإرسال الرسائل الصوتية');
                        }
                        let res = await fetch(apiUrl('/api/voice-notes'), {
                            method: 'POST',
                            headers,
                            body: payload
                        });
                        if (res.status === 401) {
                            const refreshedHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' }, true);
                            if (refreshedHeaders['Authorization']) {
                                res = await fetch(apiUrl('/api/voice-notes'), {
                                    method: 'POST',
                                    headers: refreshedHeaders,
                                    body: payload
                                });
                            }
                        }
                        const data = await res.json().catch(() => ({}));
                        if (!res.ok || !data.id) throw new Error(data.error || 'Upload failed');
                        const marker = `[voice:${data.id}|${dur}s]`;
                        await onSendMarker(marker);
                    } catch (err) {
                        toast('تعذر إرسال الرسالة الصوتية: ' + (err.message || ''), true);
                    }
                };
                mediaRec.start(250);
                btn.classList.add('hidden');
                recBar.classList.remove('hidden');
                timerSpan.textContent = '🔴 00:00';
                tick = setInterval(() => {
                    const s = Math.floor((Date.now() - startTs) / 1000);
                    const mm = String(Math.floor(s / 60)).padStart(2, '0');
                    const ss = String(s % 60).padStart(2, '0');
                    timerSpan.textContent = `🔴 ${mm}:${ss}`;
                    if (s >= 120 && mediaRec && mediaRec.state === 'recording') {
                        mediaRec.stop();
                    }
                }, 400);
            } catch (_) {
                reset();
                toast('اسمح للمتصفح بالوصول إلى الميكروفون للتسجيل', true);
            }
        };

        sendBtn.onclick = () => {
            if (mediaRec && mediaRec.state === 'recording') {
                canceled = false;
                mediaRec.stop();
            } else {
                reset();
            }
        };

        cancelBtn.onclick = () => {
            canceled = true;
            if (mediaRec && mediaRec.state === 'recording') mediaRec.stop();
            else reset();
        };
    }

    /* ==================== 3b. Image Attachment & Lightbox in Chats ==================== */
    function openImageLightbox(src, caption) {
        let modal = $('vcImgLightbox');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'vcImgLightbox';
            modal.className = 'vc-lightbox hidden';
            const inner = document.createElement('div');
            inner.className = 'vc-lightbox-inner';
            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'vc-lightbox-close';
            closeBtn.textContent = '✕';
            closeBtn.onclick = () => modal.classList.add('hidden');
            const img = document.createElement('img');
            img.id = 'vcLightboxImg';
            img.alt = 'معاينة الصورة';
            const cap = document.createElement('div');
            cap.id = 'vcLightboxCap';
            cap.className = 'vc-lightbox-cap';
            inner.append(closeBtn, img, cap);
            modal.appendChild(inner);
            modal.addEventListener('click', (e) => {
                if (e.target === modal) modal.classList.add('hidden');
            });
            document.body.appendChild(modal);
        }
        const imgEl = $('vcLightboxImg');
        const capEl = $('vcLightboxCap');
        if (imgEl) {
            if (window.ImageServer && typeof window.ImageServer.attachSafeImage === 'function') {
                window.ImageServer.attachSafeImage(imgEl, src, () => {
                    modal.classList.add('hidden');
                    toast('تعذر عرض الصورة — الملف غير متوفر حالياً', true);
                });
            } else {
                imgEl.src = src;
            }
        }
        if (capEl) {
            capEl.textContent = caption || '';
            capEl.classList.toggle('hidden', !caption);
        }
        modal.classList.remove('hidden');
    }

    function compressImageFile(file) {
        if (window.ImageServer && typeof window.ImageServer.compressImage === 'function') {
            return window.ImageServer.compressImage(file, { maxDim: 1280, quality: 0.84 });
        }
        return new Promise((resolve, reject) => {
            const type = (file && file.type ? file.type.toLowerCase() : '');
            if (type === 'image/gif' && file.size <= 1.8 * 1024 * 1024) {
                blobToBase64(file).then((dataBase64) => resolve({ mime: 'image/gif', dataBase64 })).catch(reject);
                return;
            }
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error('ملف الصورة غير صالح'));
                img.onload = () => {
                    const maxDim = 1280;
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
                    const outMime = type === 'image/png' && file.size < 450 * 1024 ? 'image/png' : 'image/jpeg';
                    const dataUrl = cvs.toDataURL(outMime, 0.84);
                    resolve({ mime: outMime, dataBase64: dataUrl.split(',')[1] || '' });
                };
                img.src = String(reader.result || '');
            };
            reader.readAsDataURL(file);
        });
    }

    function mountImageAttachControl(hostEl, onSendMarker, options) {
        if (!hostEl) return;
        const opts = options || {};
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'vc-tool-icon-btn';
        btn.title = 'إرفاق وإرسال صورة';
        btn.textContent = '🖼️';

        const fileInp = document.createElement('input');
        fileInp.type = 'file';
        fileInp.accept = 'image/png,image/jpeg,image/webp,image/gif';
        fileInp.style.display = 'none';

        async function uploadAndSend(file) {
            if (!file) return;
            if (typeof opts.canSend === 'function' && !opts.canSend()) return;
            const staticBlocked = window.ImageServer
                ? window.ImageServer.isStaticHostWithoutBackend()
                : isStaticHostWithoutBackend();
            if (staticBlocked) {
                toast('اربط رابط خادم رفع الصور من إعدادات الربط أو افتح المنصة من الخادم', true);
                return;
            }
            const origText = btn.textContent;
            btn.disabled = true;
            btn.textContent = '⏳';
            try {
                let uploaded;
                if (window.ImageServer && typeof window.ImageServer.uploadFile === 'function') {
                    uploaded = await window.ImageServer.uploadFile(file, { scope: 'chat', maxDim: 1280, quality: 0.84 });
                } else {
                    const payload = await compressImageFile(file);
                    const body = JSON.stringify({ mime: payload.mime, dataBase64: payload.dataBase64, scope: 'chat' });
                    let headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
                    if (!headers['Authorization']) {
                        headers = await getAuthHeaders({ 'Content-Type': 'application/json' }, true);
                    }
                    if (!headers['Authorization']) {
                        throw new Error('يرجى تسجيل الدخول لرفع الصورة');
                    }
                    let res = await fetch(apiUrl('/api/images'), {
                        method: 'POST',
                        headers,
                        body
                    });
                    if (res.status === 401) {
                        const refreshedHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' }, true);
                        if (refreshedHeaders['Authorization']) {
                            res = await fetch(apiUrl('/api/images'), {
                                method: 'POST',
                                headers: refreshedHeaders,
                                body
                            });
                        }
                    }
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok || !data.id) {
                        throw new Error(data.error || 'تعذر رفع الصورة على الخادم');
                    }
                    uploaded = data;
                }
                const cap = opts.inputEl && opts.inputEl.value ? opts.inputEl.value.replace(/[\[\]|\n\r]/g, ' ').trim().slice(0, 80) : '';
                if (cap && opts.inputEl) opts.inputEl.value = '';
                const marker = cap ? `[img:${uploaded.id}|${cap}]` : `[img:${uploaded.id}]`;
                await onSendMarker(marker);
                toast('تم إرسال الصورة 🖼️');
            } catch (err) {
                toast((err && err.message) || 'تعذر إرسال الصورة', true);
            } finally {
                btn.disabled = false;
                btn.textContent = origText;
                fileInp.value = '';
            }
        }

        btn.onclick = () => {
            if (typeof opts.canSend === 'function' && !opts.canSend()) return;
            fileInp.click();
        };
        fileInp.onchange = () => {
            const f = fileInp.files && fileInp.files[0];
            if (f) uploadAndSend(f);
        };
        if (opts.inputEl) {
            opts.inputEl.addEventListener('paste', (e) => {
                const items = e.clipboardData && e.clipboardData.items;
                if (!items) return;
                for (let i = 0; i < items.length; i++) {
                    if (items[i].type && items[i].type.startsWith('image/')) {
                        const f = items[i].getAsFile();
                        if (f) {
                            e.preventDefault();
                            uploadAndSend(f);
                            break;
                        }
                    }
                }
            });
        }
        hostEl.append(btn, fileInp);
    }

    /* ==================== 4. Render Voice Notes & Shared Notes in Any Chat ==================== */
    function buildCurrentNoteShareMarker() {
        let title = '';
        let text = '';
        if (typeof notesList !== 'undefined' && Array.isArray(notesList) && notesList.length) {
            const active = notesList.find((n) => n.id === activeNoteId) || notesList[0];
            if (active) {
                title = String(active.title || 'ملاحظة').replace(/[\[\]|]/g, ' ').trim().slice(0, 60);
                const tmp = document.createElement('div');
                tmp.innerHTML = active.content || '';
                text = (tmp.innerText || tmp.textContent || '').replace(/[\[\]|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 260);
            }
        }
        if (!text) {
            const ed = $('wordRichEditor');
            if (ed) text = (ed.innerText || ed.textContent || '').replace(/[\[\]|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 260);
        }
        if (!title && !text) return '';
        return `[note:${title || 'ملاحظة دراسية'}|${text || '...'}]`;
    }

    function encodeReplyPrefix(senderName, snippetText) {
        const cleanSender = String(senderName || 'عضو').replace(/[\[\]|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 22) || 'عضو';
        const cleanSnippet = String(snippetText || '...').replace(/[\[\]|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || '...';
        return `[reply:${cleanSender}|${cleanSnippet}]\n`;
    }

    function renderCoreMessageBody(container, rawText, roomId) {
        if (!container) return;
        const txt = String(rawText || '').trim();
        const voiceMatch = txt.match(VOICE_MARKER_RE);
        if (voiceMatch) {
            const voiceId = voiceMatch[1];
            const dur = voiceMatch[2];

            const card = document.createElement('div');
            card.className = 'vc-audio-bubble';

            const top = document.createElement('div');
            top.className = 'vc-audio-top';
            const badge = document.createElement('span');
            badge.className = 'vc-audio-badge';
            badge.textContent = `🎙️ رسالة صوتية (${dur} ث)`;

            const trBtn = document.createElement('button');
            trBtn.type = 'button';
            trBtn.className = 'vc-transcribe-btn';
            trBtn.textContent = '📝 تفريغ بالـ AI';

            top.append(badge, trBtn);

            if (isStaticHostWithoutBackend()) {
                const offlineNote = document.createElement('div');
                offlineNote.className = 'vc-transcript-box';
                offlineNote.textContent = 'الرسالة الصوتية غير متاحة حالياً لعدم اتصال خادم الوسائط.';
                card.append(top, offlineNote);
            } else {
                const audio = document.createElement('audio');
                audio.controls = true;
                audio.preload = 'metadata';
                audio.className = 'vc-audio-player';

                const trOut = document.createElement('div');
                trOut.className = 'vc-transcript-box hidden';

                const showAudioExpired = () => {
                    audio.classList.add('hidden');
                    trOut.textContent = 'انتهت صلاحية الرسالة الصوتية المؤقتة على الخادم.';
                    trOut.classList.remove('hidden');
                };

                audio.addEventListener('error', showAudioExpired);
                const contextRoomId = String(roomId || '').trim();
                if (contextRoomId) {
                    fetchAuthorizedMediaBlobUrl(apiUrl('/api/voice-notes/' + voiceId + '?roomId=' + encodeURIComponent(contextRoomId)))
                        .then((blobUrl) => { audio.src = blobUrl; })
                        .catch(showAudioExpired);
                } else {
                    showAudioExpired();
                }

                trBtn.onclick = async () => {
                    if (!window.Platform || !window.Platform.transcribeAudio) return;
                    trBtn.disabled = true;
                    trBtn.textContent = '⏳ جاري التفريغ...';
                    try {
                        const out = await window.Platform.transcribeAudio({ voiceNoteId: voiceId, roomId: contextRoomId });
                        trOut.textContent = out || 'لم يتم التقاط كلام واضح في التسجيل.';
                        trOut.classList.remove('hidden');
                        trBtn.textContent = '✅ تم التفريغ';
                    } catch (err) {
                        trOut.textContent = err.message || 'تعذر التفريغ الصوتي';
                        trOut.classList.remove('hidden');
                        trBtn.textContent = '📝 إعادة المحاولة';
                        trBtn.disabled = false;
                    }
                };

                card.append(top, audio, trOut);
            }
            container.appendChild(card);
            return;
        }

        const imgMatch = txt.match(IMG_MARKER_RE);
        if (imgMatch) {
            const imgId = imgMatch[1];
            const caption = (imgMatch[2] || '').trim();
            const imgSrc = (window.ImageServer && typeof window.ImageServer.resolveUrl === 'function')
                ? window.ImageServer.resolveUrl(imgId)
                : apiUrl('/api/images/' + imgId);

            const wrap = document.createElement('div');
            wrap.className = 'vc-img-bubble';

            const imgEl = document.createElement('img');
            imgEl.className = 'vc-chat-img';
            imgEl.loading = 'lazy';
            imgEl.alt = caption || 'صورة مرسلة';
            const handleImgUnavailable = () => {
                imgEl.classList.add('hidden');
                const note = document.createElement('div');
                note.className = 'ex-img-fallback';
                note.textContent = 'انتهت صلاحية الصورة المؤقتة على الخادم';
                wrap.insertBefore(note, wrap.firstChild);
            };
            imgEl.onclick = () => {
                if (!imgEl.classList.contains('hidden')) openImageLightbox(imgSrc, caption);
            };
            wrap.appendChild(imgEl);
            if (window.ImageServer && typeof window.ImageServer.attachSafeImage === 'function') {
                window.ImageServer.attachSafeImage(imgEl, imgId, handleImgUnavailable);
            } else if (imgSrc) {
                imgEl.onerror = handleImgUnavailable;
                imgEl.src = imgSrc;
            } else {
                handleImgUnavailable();
            }

            if (caption) {
                const capEl = document.createElement('div');
                capEl.className = 'vc-img-caption';
                capEl.textContent = caption;
                wrap.appendChild(capEl);
            }

            const acts = document.createElement('div');
            acts.className = 'vc-img-actions';
            const zoomBtn = document.createElement('button');
            zoomBtn.type = 'button';
            zoomBtn.className = 'vc-transcribe-btn';
            zoomBtn.textContent = '🔍 تكبير';
            zoomBtn.onclick = () => openImageLightbox(imgSrc, caption);

            const saveNoteBtn = document.createElement('button');
            saveNoteBtn.type = 'button';
            saveNoteBtn.className = 'vc-transcribe-btn';
            saveNoteBtn.textContent = '📝 للملاحظة';
            saveNoteBtn.onclick = () => {
                const editor = document.getElementById('wordRichEditor');
                if (!editor) { toast('افتح دفتر الملاحظات لإدراج الصورة', true); return; }
                const fig = document.createElement('figure');
                fig.className = 'note-img';
                const inserted = document.createElement('img');
                inserted.alt = caption || 'صورة محادثة';
                if (window.ImageServer && typeof window.ImageServer.attachSafeImage === 'function') {
                    window.ImageServer.attachSafeImage(inserted, imgId || imgSrc);
                } else {
                    inserted.src = imgSrc;
                }
                fig.appendChild(inserted);
                editor.appendChild(fig);
                if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
                toast('تم إدراج الصورة في الملاحظة الحالية 📝');
            };
            acts.append(zoomBtn, saveNoteBtn);
            wrap.appendChild(acts);
            container.appendChild(wrap);
            return;
        }

        if (txt.startsWith(NOTE_MARKER_PREFIX) && txt.endsWith(']')) {
            const inner = txt.slice(NOTE_MARKER_PREFIX.length, -1);
            const sep = inner.indexOf('|');
            if (sep > 0) {
                const title = inner.slice(0, sep);
                const body = inner.slice(sep + 1);
                const card = document.createElement('div');
                card.className = 'vc-shared-note-card';
                const tEl = document.createElement('div');
                tEl.className = 'vc-shared-note-title';
                tEl.textContent = '📝 ' + title;
                const bEl = document.createElement('div');
                bEl.className = 'vc-shared-note-body';
                bEl.textContent = body;
                const saveBtn = document.createElement('button');
                saveBtn.type = 'button';
                saveBtn.className = 'vc-transcribe-btn';
                saveBtn.textContent = '💾 حفظ في ملاحظاتي';
                saveBtn.onclick = () => {
                    if (typeof sendTextToActiveNote === 'function') sendTextToActiveNote(body, title);
                    else toast('تمت القراءة: ' + title);
                };
                card.append(tEl, bEl, saveBtn);
                container.appendChild(card);
                return;
            }
        }

        const p = document.createElement('div');
        p.textContent = txt;
        container.appendChild(p);
    }

    function renderMessageBody(container, rawText, roomId) {
        if (!container) return;
        container.innerHTML = '';
        const txt = String(rawText || '').trim();
        const replyMatch = txt.match(REPLY_MARKER_RE);
        if (replyMatch) {
            const quoteBox = document.createElement('div');
            quoteBox.className = 'vc-reply-quote';
            const qWho = document.createElement('span');
            qWho.className = 'vc-reply-quote-who';
            qWho.textContent = '↩️ ' + replyMatch[1];
            const qText = document.createElement('span');
            qText.className = 'vc-reply-quote-txt';
            qText.textContent = replyMatch[2];
            quoteBox.append(qWho, qText);
            container.appendChild(quoteBox);
            renderCoreMessageBody(container, replyMatch[3] || '', roomId);
            return;
        }
        renderCoreMessageBody(container, txt, roomId);
    }

    /* ==================== 5. Typing Indicator Helper ==================== */
    function attachTypingIndicator(inputEl, getRoomFn, indicatorEl) {
        if (!inputEl || !indicatorEl) return;
        const activeTypers = new Map(); // peerId -> { name, expiresAt }
        let lastSentTyping = 0;
        let stopTimer = null;

        function refreshText() {
            const now = Date.now();
            const names = [];
            for (const [pid, info] of activeTypers.entries()) {
                if (info.expiresAt <= now) activeTypers.delete(pid);
                else names.push(info.name);
            }
            const nextText = names.length
                ? `✍️ ${names.slice(0, 2).join('، ')} يكتب الآن...`
                : '';
            if (indicatorEl.textContent !== nextText) {
                indicatorEl.textContent = nextText;
            }
        }

        setInterval(refreshText, 1200);

        function registerRoom(room) {
            if (!room) return;
            if (!typingListeners.has(room)) typingListeners.set(room, new Set());
            typingListeners.get(room).add((msg) => {
                if (!msg || !msg.peerId) return;
                if (msg.typing) {
                    activeTypers.set(msg.peerId, { name: msg.name || 'صديق', expiresAt: Date.now() + 3500 });
                } else {
                    activeTypers.delete(msg.peerId);
                }
                refreshText();
            });
        }

        inputEl.addEventListener('input', () => {
            const room = typeof getRoomFn === 'function' ? getRoomFn() : '';
            if (!room) return;
            registerRoom(room);
            if (currentRoom !== room) joinWsRoom(room);
            const now = Date.now();
            if (now - lastSentTyping > 1200) {
                lastSentTyping = now;
                sendWs({ type: 'chat:typing', typing: true });
            }
            clearTimeout(stopTimer);
            stopTimer = setTimeout(() => {
                sendWs({ type: 'chat:typing', typing: false });
            }, 1800);
        });

        return { registerRoom };
    }

    /* ==================== 6. In-Chat AI Summary & Helper ==================== */
    async function summarizeVisibleChat(contextTitle, messagesBoxId, outputBoxId) {
        const box = $(messagesBoxId);
        const out = $(outputBoxId);
        if (!box || !out) return;
        const lines = Array.from(box.children)
            .map((el) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim())
            .filter(Boolean)
            .slice(-25);

        if (!lines.length) {
            toast('لا توجد رسائل كافية في المحادثة لتحليلها بعد', true);
            return;
        }

        out.classList.remove('hidden');
        out.innerHTML = '<em>⏳ جاري تلخيص النقاش واستخراج أهم الأفكار بالذكاء الاصطناعي...</em>';

        const prompt = `لخّص هذه المحادثة الدراسية في (${contextTitle}) بالعربية بشكل مرتب:
1) أهم الأفكار والمعلومات المذكورة.
2) أي أسئلة مفتوحة أو مهام مقترحة للمتابعة.

الرسائل:
${lines.join('\n')}`;

        try {
            const reply = await window.Platform.askAi(prompt, {
                systemInstruction: 'أنت مساعد دراسي ذكي تلخّص نقاشات الطلاب بوضوح وإيجاز.'
            });
            out.innerHTML = '';
            const head = document.createElement('div');
            head.className = 'vc-ai-sum-head';
            const titleSpan = document.createElement('strong');
            titleSpan.textContent = '✨ ملخص المساعد الذكي AI للنقاش';
            const btns = document.createElement('div');
            btns.style.cssText = 'display:flex; gap:6px;';
            const saveBtn = document.createElement('button');
            saveBtn.type = 'button';
            saveBtn.className = 'vc-transcribe-btn';
            saveBtn.textContent = '📝 حفظ في ملاحظة';
            saveBtn.onclick = () => {
                if (typeof sendTextToActiveNote === 'function') sendTextToActiveNote(reply, 'ملخص: ' + contextTitle);
            };
            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'vc-transcribe-btn';
            closeBtn.textContent = '✕';
            closeBtn.onclick = () => out.classList.add('hidden');
            btns.append(saveBtn, closeBtn);
            head.append(titleSpan, btns);

            const body = document.createElement('div');
            body.className = 'vc-ai-sum-body';
            body.innerHTML = window.Platform.markdownToSafeHtml(reply);
            out.append(head, body);
        } catch (err) {
            out.textContent = err.message || 'تعذر الاتصال بالمساعد الذكي حالياً.';
        }
    }

    /* ==================== 7. Voice Dictation Mic for AI Inputs ==================== */
    function mountDictationButton(inputEl, onTranscribed) {
        if (!inputEl || !inputEl.parentElement) return;
        const parent = inputEl.parentElement;
        if (parent.querySelector('.vc-dictate-btn')) return;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'vc-tool-icon-btn vc-dictate-btn';
        btn.title = 'تحدّث بالميكروفون لتحويل كلامك إلى سؤال';
        btn.textContent = '🎙️';

        let mediaRec = null;
        let stream = null;
        let chunks = [];
        let recording = false;

        function stopCleanup() {
            recording = false;
            btn.classList.remove('recording');
            btn.textContent = '🎙️';
            if (stream) {
                stream.getTracks().forEach((t) => t.stop());
                stream = null;
            }
        }

        btn.onclick = async () => {
            if (recording && mediaRec && mediaRec.state === 'recording') {
                mediaRec.stop();
                return;
            }
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
                toast('المتصفح لا يدعم الميكروفون', true);
                return;
            }
            try {
                stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                const mime = pickAudioMime();
                mediaRec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
                chunks = [];
                recording = true;
                btn.classList.add('recording');
                btn.textContent = '⏹️';
                toast('تحدّث الآن... اضغط ⏹️ عند الانتهاء');

                mediaRec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
                mediaRec.onstop = async () => {
                    const blobMime = (mediaRec && mediaRec.mimeType) || mime || 'audio/webm';
                    const blob = new Blob(chunks, { type: blobMime });
                    stopCleanup();
                    if (!blob.size) return;
                    btn.textContent = '⏳';
                    btn.disabled = true;
                    try {
                        const dataBase64 = await blobToBase64(blob);
                        const text = await window.Platform.transcribeAudio({ mime: blobMime, dataBase64 });
                        if (text) {
                            inputEl.value = (inputEl.value ? inputEl.value + ' ' : '') + text;
                            inputEl.focus();
                            if (typeof onTranscribed === 'function') onTranscribed(text);
                        } else {
                            toast('لم يُلتقط صوت واضح، حاول مجدداً', true);
                        }
                    } catch (err) {
                        toast(err.message || 'تعذر تفريغ الصوت', true);
                    } finally {
                        btn.disabled = false;
                        btn.textContent = '🎙️';
                    }
                };
                mediaRec.start(250);
            } catch (_) {
                stopCleanup();
                toast('اسمح للمتصفح بالوصول إلى الميكروفون', true);
            }
        };

        parent.insertBefore(btn, inputEl.nextSibling);
    }

    window.VoiceComms = {
        connectWs,
        refreshAuth,
        joinRoom: joinWsRoom,
        sendWs,
        sendWsWhenReady,
        apiUrl,
        isRealtimeAvailable: () => !wsDisabledReason && !isStaticHostWithoutBackend(),
        getCurrentRoom: () => currentRoom,
        getPeerId: () => wsPeerId,
        getStudyVoiceRoomId,
        onWhiteboardMessage: (fn) => { if (typeof fn === 'function') wbListeners.add(fn); },
        onDmCallSignal: (fn) => { if (typeof fn === 'function') dmCallListeners.add(fn); },
        onArenaMessage: (fn) => { if (typeof fn === 'function') arenaListeners.add(fn); },
        mountVoiceNoteControl,
        mountImageAttachControl,
        openImageLightbox,
        compressImageFile,
        isStaticHostWithoutBackend,
        renderMessageBody,
        encodeReplyPrefix,
        buildCurrentNoteShareMarker,
        attachTypingIndicator,
        summarizeVisibleChat,
        mountDictationButton,
        initStudyRoomEnhancements
    };

    function boot() {
        initStudyRoomEnhancements();
        mountDictationButton($('aiChatInput'));
        mountDictationButton($('botMiniInput'));
        window.addEventListener('ssp:auth-changed', (e) => {
            const nextUid = e && e.detail ? String(e.detail.uid || '') : me().uid;
            if (voiceState.inVoice) leaveStudyVoice();
            if (!nextUid) {
                forceCloseWsForReauth(false);
            } else {
                refreshAuth();
            }
        });
        if (typeof firebase !== 'undefined' && firebase.auth && typeof firebase.auth === 'function') {
            try {
                firebase.auth().onIdTokenChanged((user) => {
                    if (user && ws && ws.readyState === WebSocket.OPEN && wsAuthed && wsUid === user.uid) {
                        refreshAuth(false);
                    }
                });
            } catch (_) {}
        }
        // Connect WS once user logs in
        const waitLogin = setInterval(() => {
            if (window.currentUser && window.currentUser.uid) {
                clearInterval(waitLogin);
                connectWs();
                initStudyRoomEnhancements();
            }
        }, 900);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
