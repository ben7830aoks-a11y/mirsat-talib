/* ==========================================================================
   study-collab.js
   1) Real-time Collaborative Whiteboard (pen, highlighter, line, rect, eraser,
      undo, clear, PNG download, insert into active note) synced over /ws
   2) Real-time 1-on-1 DM WebRTC Voice Call Manager across Private Chat & app
   ========================================================================== */
(function () {
    const $ = (id) => document.getElementById(id);
    const toast = (msg, err) => {
        if (typeof showToast === 'function') showToast(msg, !!err);
        else console.log('[study-collab]', msg);
    };

    const RTC_CONFIG = {
        iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' }
        ]
    };

    /* ==================== 1. Interactive Collaborative Whiteboard ==================== */
    const boards = new Map(); // roomId -> { strokes: [], darkBg: true, instances: Set<inst> }

    function ensureBoardState(roomId) {
        if (!boards.has(roomId)) {
            boards.set(roomId, { strokes: [], darkBg: true, instances: new Set() });
        }
        return boards.get(roomId);
    }

    function drawSingleStroke(ctx, w, h, stroke, darkBg) {
        if (!stroke || !Array.isArray(stroke.points) || !stroke.points.length) return;
        const pts = stroke.points;
        const scale = Math.max(1, w / 800);
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        if (stroke.tool === 'eraser') {
            ctx.strokeStyle = darkBg ? '#0f172a' : '#ffffff';
            ctx.lineWidth = (stroke.size || 6) * 2.2 * scale;
            ctx.globalAlpha = 1;
        } else if (stroke.tool === 'highlighter') {
            ctx.strokeStyle = stroke.color || '#facc15';
            ctx.lineWidth = Math.max(10, (stroke.size || 4) * 3.2) * scale;
            ctx.globalAlpha = 0.35;
        } else {
            ctx.strokeStyle = stroke.color || '#38bdf8';
            ctx.lineWidth = (stroke.size || 3) * scale;
            ctx.globalAlpha = 1;
        }

        if (stroke.tool === 'line' && pts.length >= 2) {
            const p0 = pts[0];
            const p1 = pts[pts.length - 1];
            ctx.beginPath();
            ctx.moveTo(p0.x * w, p0.y * h);
            ctx.lineTo(p1.x * w, p1.y * h);
            ctx.stroke();
            ctx.restore();
            return;
        }

        if (stroke.tool === 'rect' && pts.length >= 2) {
            const p0 = pts[0];
            const p1 = pts[pts.length - 1];
            const rx = Math.min(p0.x, p1.x) * w;
            const ry = Math.min(p0.y, p1.y) * h;
            const rw = Math.abs(p1.x - p0.x) * w;
            const rh = Math.abs(p1.y - p0.y) * h;
            ctx.strokeRect(rx, ry, rw, rh);
            ctx.restore();
            return;
        }

        ctx.beginPath();
        ctx.moveTo(pts[0].x * w, pts[0].y * h);
        if (pts.length === 1) {
            ctx.lineTo(pts[0].x * w + 0.5, pts[0].y * h + 0.5);
        } else {
            for (let i = 1; i < pts.length; i++) {
                ctx.lineTo(pts[i].x * w, pts[i].y * h);
            }
        }
        ctx.stroke();
        ctx.restore();
    }

    function renderBoardCanvas(inst) {
        const canvas = inst.canvas;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        const state = ensureBoardState(inst.getRoomId());
        const w = canvas.width;
        const h = canvas.height;
        ctx.save();
        ctx.fillStyle = state.darkBg ? '#0f172a' : '#ffffff';
        ctx.fillRect(0, 0, w, h);

        // Subtle study grid
        ctx.strokeStyle = state.darkBg ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.07)';
        ctx.lineWidth = 1;
        const step = 32;
        ctx.beginPath();
        for (let x = step; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
        for (let y = step; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
        ctx.stroke();
        ctx.restore();

        state.strokes.forEach((st) => drawSingleStroke(ctx, w, h, st, state.darkBg));
        if (inst.previewStroke) {
            drawSingleStroke(ctx, w, h, inst.previewStroke, state.darkBg);
        }
    }

    function renderAllForRoom(roomId) {
        const st = boards.get(roomId);
        if (!st) return;
        st.instances.forEach((inst) => renderBoardCanvas(inst));
    }

    let wbSocketBound = false;
    function ensureWbSocketListener() {
        if (wbSocketBound || !window.VoiceComms || !window.VoiceComms.onWhiteboardMessage) return;
        wbSocketBound = true;
        window.VoiceComms.onWhiteboardMessage((msg) => {
            if (!msg || !msg.room) return;
            const st = ensureBoardState(msg.room);
            if (msg.type === 'wb:state') {
                st.strokes = Array.isArray(msg.strokes) ? msg.strokes : [];
                renderAllForRoom(msg.room);
            } else if (msg.type === 'wb:stroke' && msg.stroke) {
                const idx = st.strokes.findIndex((s) => s.id === msg.stroke.id);
                if (idx >= 0) st.strokes[idx] = msg.stroke;
                else {
                    st.strokes.push(msg.stroke);
                    if (st.strokes.length > 350) st.strokes.shift();
                }
                renderAllForRoom(msg.room);
            } else if (msg.type === 'wb:clear') {
                st.strokes = [];
                renderAllForRoom(msg.room);
            }
        });
    }

    function mountWhiteboard(hostEl, options) {
        if (!hostEl) return null;
        if (hostEl.dataset.wbMounted === '1') return null;
        hostEl.dataset.wbMounted = '1';
        ensureWbSocketListener();

        const getRoomId = typeof options.getRoomId === 'function'
            ? options.getRoomId
            : () => (window.VoiceComms && window.VoiceComms.getCurrentRoom()) || 'study:general-study-room';

        const wrap = document.createElement('div');
        wrap.className = 'wb-panel hidden';
        wrap.innerHTML = `
            <div class="wb-toolbar">
                <div class="wb-tool-group">
                    <button type="button" class="wb-btn active" data-tool="pen" title="قلم">✏️ قلم</button>
                    <button type="button" class="wb-btn" data-tool="highlighter" title="قلم تحديد">🖍️ تظليل</button>
                    <button type="button" class="wb-btn" data-tool="line" title="خط مستقيم">╱ خط</button>
                    <button type="button" class="wb-btn" data-tool="rect" title="مستطيل">▭ مربع</button>
                    <button type="button" class="wb-btn" data-tool="eraser" title="ممحاة">🧽 محو</button>
                </div>
                <div class="wb-tool-group">
                    <button type="button" class="wb-swatch active" data-color="#38bdf8" style="background:#2563eb;" title="أزرق سماوي"></button>
                    <button type="button" class="wb-swatch" data-color="#f87171" style="background:#f87171;" title="أحمر"></button>
                    <button type="button" class="wb-swatch" data-color="#34d399" style="background:#34d399;" title="أخضر"></button>
                    <button type="button" class="wb-swatch" data-color="#facc15" style="background:#facc15;" title="أصفر"></button>
                    <button type="button" class="wb-swatch" data-color="#ffffff" style="background:#ffffff;" title="أبيض"></button>
                    <input type="color" class="wb-color-picker" value="#38bdf8" title="لون مخصص">
                    <label class="wb-size-wrap">السُمك:
                        <input type="range" class="wb-size-slider" min="2" max="16" value="3">
                    </label>
                </div>
                <div class="wb-tool-group">
                    <button type="button" class="wb-btn wb-bg-btn" title="تبديل خلفية السبورة">⬜ خلفية</button>
                    <button type="button" class="wb-btn wb-undo-btn" title="تراجع">↩️ تراجع</button>
                    <button type="button" class="wb-btn wb-clear-btn" title="مسح السبورة للجميع">🗑️ مسح</button>
                    <button type="button" class="wb-btn wb-save-btn" title="حفظ كصورة PNG">💾 حفظ</button>
                    <button type="button" class="wb-btn wb-note-btn" title="إدراج رسم السبورة في الملاحظة الحالية">📝 للملاحظة</button>
                </div>
            </div>
            <div class="wb-canvas-wrap">
                <canvas class="wb-canvas" width="960" height="460"></canvas>
            </div>
        `;
        hostEl.appendChild(wrap);

        const canvas = wrap.querySelector('.wb-canvas');
        const colorPicker = wrap.querySelector('.wb-color-picker');
        const sizeSlider = wrap.querySelector('.wb-size-slider');

        let currentTool = 'pen';
        let currentColor = '#38bdf8';
        let currentSize = 3;
        let drawing = false;
        let activeStroke = null;
        let lastSentAt = 0;

        const inst = {
            wrap,
            canvas,
            getRoomId,
            previewStroke: null,
            toggle(forceOpen) {
                const show = typeof forceOpen === 'boolean' ? forceOpen : wrap.classList.contains('hidden');
                wrap.classList.toggle('hidden', !show);
                if (show) {
                    const rid = getRoomId();
                    ensureBoardState(rid).instances.add(inst);
                    if (window.VoiceComms) {
                        window.VoiceComms.joinRoom(rid);
                        window.VoiceComms.sendWs({ type: 'wb:sync-req' });
                    }
                    renderBoardCanvas(inst);
                }
                return show;
            },
            switchRoom(newRoomId) {
                ensureBoardState(newRoomId).instances.add(inst);
                renderBoardCanvas(inst);
                if (!wrap.classList.contains('hidden') && window.VoiceComms) {
                    window.VoiceComms.sendWs({ type: 'wb:sync-req' });
                }
            }
        };

        ensureBoardState(getRoomId()).instances.add(inst);

        wrap.querySelectorAll('.wb-btn[data-tool]').forEach((b) => {
            b.onclick = () => {
                currentTool = b.dataset.tool || 'pen';
                wrap.querySelectorAll('.wb-btn[data-tool]').forEach((x) => x.classList.remove('active'));
                b.classList.add('active');
            };
        });

        wrap.querySelectorAll('.wb-swatch').forEach((s) => {
            s.onclick = () => {
                currentColor = s.dataset.color || '#38bdf8';
                colorPicker.value = currentColor;
                wrap.querySelectorAll('.wb-swatch').forEach((x) => x.classList.remove('active'));
                s.classList.add('active');
            };
        });

        colorPicker.oninput = () => {
            currentColor = colorPicker.value;
            wrap.querySelectorAll('.wb-swatch').forEach((x) => x.classList.remove('active'));
        };
        sizeSlider.oninput = () => {
            currentSize = Number(sizeSlider.value) || 3;
        };

        wrap.querySelector('.wb-bg-btn').onclick = () => {
            const st = ensureBoardState(getRoomId());
            st.darkBg = !st.darkBg;
            renderAllForRoom(getRoomId());
        };

        wrap.querySelector('.wb-undo-btn').onclick = () => {
            const rid = getRoomId();
            if (window.VoiceComms && window.VoiceComms.sendWs({ type: 'wb:undo' })) {
                return;
            }
            const st = ensureBoardState(rid);
            st.strokes.pop();
            renderAllForRoom(rid);
        };

        wrap.querySelector('.wb-clear-btn').onclick = () => {
            const rid = getRoomId();
            const st = ensureBoardState(rid);
            st.strokes = [];
            renderAllForRoom(rid);
            if (window.VoiceComms) window.VoiceComms.sendWs({ type: 'wb:clear' });
        };

        wrap.querySelector('.wb-save-btn').onclick = () => {
            const url = canvas.toDataURL('image/png');
            const a = document.createElement('a');
            a.href = url;
            a.download = `whiteboard-${Date.now()}.png`;
            a.click();
            toast('تم حفظ صورة السبورة 🎨');
        };

        wrap.querySelector('.wb-note-btn').onclick = () => {
            const dataUrl = canvas.toDataURL('image/png');
            const editor = $('wordRichEditor');
            if (!editor) {
                toast('افتح دفتر الملاحظات أولاً', true);
                return;
            }
            const fig = document.createElement('figure');
            fig.className = 'note-img';
            fig.style.width = '70%';
            fig.dataset.w = '70';
            const img = document.createElement('img');
            img.src = dataUrl;
            img.alt = 'رسم السبورة التفاعلية';
            img.style.width = '100%';
            img.style.borderRadius = '8px';
            fig.appendChild(img);
            editor.appendChild(fig);
            const p = document.createElement('p');
            p.innerHTML = '<br>';
            editor.appendChild(p);
            if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
            toast('تم إدراج رسم السبورة في ملاحظتك الحالية 📝');
        };

        function getNormPos(ev) {
            const rect = canvas.getBoundingClientRect();
            const clientX = ev.touches && ev.touches[0] ? ev.touches[0].clientX : ev.clientX;
            const clientY = ev.touches && ev.touches[0] ? ev.touches[0].clientY : ev.clientY;
            const x = Math.max(0, Math.min(1, (clientX - rect.left) / (rect.width || 1)));
            const y = Math.max(0, Math.min(1, (clientY - rect.top) / (rect.height || 1)));
            return { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
        }

        function emitStroke(stroke) {
            if (!window.VoiceComms) return;
            const rid = getRoomId();
            if (window.VoiceComms.getCurrentRoom() !== rid) {
                window.VoiceComms.joinRoom(rid);
            }
            window.VoiceComms.sendWs({ type: 'wb:stroke', stroke });
        }

        canvas.addEventListener('pointerdown', (ev) => {
            ev.preventDefault();
            canvas.setPointerCapture(ev.pointerId);
            drawing = true;
            const pt = getNormPos(ev);
            activeStroke = {
                id: 'wb_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
                tool: currentTool,
                color: currentColor,
                size: currentSize,
                points: [pt]
            };
            inst.previewStroke = activeStroke;
            renderBoardCanvas(inst);
        });

        canvas.addEventListener('pointermove', (ev) => {
            if (!drawing || !activeStroke) return;
            const pt = getNormPos(ev);
            if (activeStroke.tool === 'line' || activeStroke.tool === 'rect') {
                activeStroke.points = [activeStroke.points[0], pt];
            } else {
                const last = activeStroke.points[activeStroke.points.length - 1];
                const dist = Math.hypot(pt.x - last.x, pt.y - last.y);
                if (dist < 0.0025) return;
                if (activeStroke.points.length >= 175) {
                    // Commit current chunk and seamlessly start continuation
                    const rid = getRoomId();
                    ensureBoardState(rid).strokes.push(activeStroke);
                    emitStroke(activeStroke);
                    activeStroke = {
                        id: 'wb_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
                        tool: currentTool,
                        color: currentColor,
                        size: currentSize,
                        points: [last, pt]
                    };
                } else {
                    activeStroke.points.push(pt);
                }
                const now = Date.now();
                if (now - lastSentAt >= 45) {
                    lastSentAt = now;
                    emitStroke(activeStroke);
                }
            }
            inst.previewStroke = activeStroke;
            renderBoardCanvas(inst);
        });

        function finishStroke() {
            if (!drawing || !activeStroke) return;
            drawing = false;
            const rid = getRoomId();
            const st = ensureBoardState(rid);
            const idx = st.strokes.findIndex((s) => s.id === activeStroke.id);
            if (idx >= 0) st.strokes[idx] = activeStroke;
            else {
                st.strokes.push(activeStroke);
                if (st.strokes.length > 350) st.strokes.shift();
            }
            emitStroke(activeStroke);
            activeStroke = null;
            inst.previewStroke = null;
            renderAllForRoom(rid);
        }

        canvas.addEventListener('pointerup', finishStroke);
        canvas.addEventListener('pointercancel', finishStroke);

        return inst;
    }

    /* ==================== 2. 1-on-1 DM WebRTC Voice Call Manager ==================== */
    const callState = {
        active: false,
        ringingIncoming: false,
        callId: '',
        peerUid: '',
        peerName: '',
        peerId: '',
        pc: null,
        localStream: null,
        remoteAudio: null,
        muted: false,
        startedAt: 0,
        timer: null,
        ringTimeoutId: null,
        disconnectGraceId: null,
        pendingIce: [],
        listeners: new Set()
    };
    let dmCallSignalsBound = false;

    function notifyCallUi() {
        callState.listeners.forEach((fn) => { try { fn(Object.assign({}, callState)); } catch (_) {} });
        renderGlobalCallBanners();
    }

    function ensureGlobalCallDom() {
        if ($('dmCallFloatingBanner')) return;
        const banner = document.createElement('div');
        banner.id = 'dmCallFloatingBanner';
        banner.className = 'dm-call-floating hidden';
        document.body.appendChild(banner);
    }

    function fmtDuration(sec) {
        const m = String(Math.floor(sec / 60)).padStart(2, '0');
        const s = String(sec % 60).padStart(2, '0');
        return `${m}:${s}`;
    }

    function renderGlobalCallBanners() {
        ensureGlobalCallDom();
        const banner = $('dmCallFloatingBanner');
        if (!banner) return;

        if (!callState.active && !callState.ringingIncoming) {
            banner.classList.add('hidden');
            banner.innerHTML = '';
            return;
        }
        banner.classList.remove('hidden');

        if (callState.ringingIncoming && !callState.active) {
            banner.innerHTML = `
                <div class="dm-call-card ringing">
                    <div>
                        <div class="dm-call-title">📞 مكالمة صوتية واردة</div>
                        <div class="dm-call-sub">${escapeSafe(callState.peerName || 'صديق')} يتصل بك الآن...</div>
                    </div>
                    <div class="dm-call-actions">
                        <button type="button" id="dmAcceptCallBtn" class="vc-btn vc-btn-ok">قبول 📞</button>
                        <button type="button" id="dmRejectCallBtn" class="vc-btn vc-btn-danger">رفض ✕</button>
                    </div>
                </div>
            `;
            $('dmAcceptCallBtn').onclick = () => acceptIncomingCall();
            $('dmRejectCallBtn').onclick = () => rejectIncomingCall();
            return;
        }

        const elapsed = callState.startedAt ? Math.floor((Date.now() - callState.startedAt) / 1000) : 0;
        const statusTxt = callState.startedAt ? `متصل · ${fmtDuration(elapsed)}` : 'جاري الرنين...';
        banner.innerHTML = `
            <div class="dm-call-card active">
                <div>
                    <div class="dm-call-title">🎙️ مكالمة مع ${escapeSafe(callState.peerName || 'صديق')}</div>
                    <div class="dm-call-sub" id="dmGlobalCallTimer">${statusTxt}</div>
                </div>
                <div class="dm-call-actions">
                    <button type="button" id="dmToggleMuteBtn" class="vc-btn ${callState.muted ? 'vc-btn-warn' : 'vc-btn-ghost'}">${callState.muted ? '🔇 مكتوم' : '🎙️ كتم'}</button>
                    <button type="button" id="dmHangupCallBtn" class="vc-btn vc-btn-danger">إنهاء 📵</button>
                </div>
            </div>
        `;
        $('dmToggleMuteBtn').onclick = () => toggleCallMute();
        $('dmHangupCallBtn').onclick = () => endCall(true);
    }

    function escapeSafe(s) {
        return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function startTimerLoop() {
        clearInterval(callState.timer);
        callState.startedAt = Date.now();
        callState.timer = setInterval(() => {
            const el = $('dmGlobalCallTimer');
            if (el && callState.startedAt) {
                el.textContent = 'متصل · ' + fmtDuration(Math.floor((Date.now() - callState.startedAt) / 1000));
            }
        }, 1000);
    }

    function cleanupCallResources() {
        clearInterval(callState.timer);
        callState.timer = null;
        clearTimeout(callState.ringTimeoutId);
        callState.ringTimeoutId = null;
        clearTimeout(callState.disconnectGraceId);
        callState.disconnectGraceId = null;
        callState.pendingIce = [];
        if (callState.pc) {
            try { callState.pc.close(); } catch (_) {}
            callState.pc = null;
        }
        if (callState.localStream) {
            callState.localStream.getTracks().forEach((t) => t.stop());
            callState.localStream = null;
        }
        if (callState.remoteAudio) {
            try { callState.remoteAudio.pause(); callState.remoteAudio.srcObject = null; } catch (_) {}
            if (callState.remoteAudio.parentNode) callState.remoteAudio.remove();
            callState.remoteAudio = null;
        }
        callState.active = false;
        callState.ringingIncoming = false;
        callState.callId = '';
        callState.peerUid = '';
        callState.peerName = '';
        callState.peerId = '';
        callState.muted = false;
        callState.startedAt = 0;
        notifyCallUi();
    }

    async function flushDmPendingIce(pc) {
        if (!pc || !pc.remoteDescription || !callState.pendingIce.length) return;
        const queued = callState.pendingIce.splice(0, callState.pendingIce.length);
        for (const cand of queued) {
            try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch (_) {}
        }
    }

    function buildDmPeerConnection() {
        const pc = new RTCPeerConnection(RTC_CONFIG);
        if (callState.localStream) {
            callState.localStream.getTracks().forEach((t) => pc.addTrack(t, callState.localStream));
        }
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.playsInline = true;
        audio.style.display = 'none';
        document.body.appendChild(audio);
        callState.remoteAudio = audio;

        pc.ontrack = (ev) => {
            if (ev.streams && ev.streams[0]) {
                audio.srcObject = ev.streams[0];
                audio.play().catch(() => {});
            }
        };
        pc.onicecandidate = (ev) => {
            if (ev.candidate && window.VoiceComms) {
                window.VoiceComms.sendWs({
                    type: 'dm-call:ice',
                    callId: callState.callId,
                    targetUid: callState.peerUid,
                    targetPeerId: callState.peerId,
                    candidate: ev.candidate
                });
            }
        };
        pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'connected') {
                clearTimeout(callState.disconnectGraceId);
                callState.disconnectGraceId = null;
                if (!callState.startedAt) {
                    startTimerLoop();
                    notifyCallUi();
                }
            } else if (pc.connectionState === 'disconnected') {
                clearTimeout(callState.disconnectGraceId);
                const cidSnapshot = callState.callId;
                callState.disconnectGraceId = setTimeout(() => {
                    if (callState.active && callState.callId === cidSnapshot && callState.pc && callState.pc.connectionState === 'disconnected') {
                        toast('انقطع اتصال المكالمة الصوتية', true);
                        endCall(true);
                    }
                }, 6000);
            } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
                cleanupCallResources();
            }
        };
        callState.pc = pc;
        return pc;
    }

    async function startCall(targetUid, targetName) {
        if (!targetUid) return;
        if (callState.active || callState.ringingIncoming) {
            toast('لديك مكالمة جارية بالفعل', true);
            return;
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            toast('المتصفح لا يدعم المكالمات الصوتية', true);
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            });
            callState.localStream = stream;
            callState.active = true;
            callState.ringingIncoming = false;
            callState.callId = 'dmc_' + Date.now().toString(36);
            callState.peerUid = targetUid;
            callState.peerName = targetName || 'صديق';
            callState.muted = false;
            callState.startedAt = 0;

            if (!window.VoiceComms || typeof window.VoiceComms.sendWsWhenReady !== 'function') {
                toast('تعذر الاتصال بخادم المكالمات، حاول مجدداً', true);
                cleanupCallResources();
                return;
            }
            const ringSent = await window.VoiceComms.sendWsWhenReady({
                type: 'dm-call:ring',
                callId: callState.callId,
                targetUid
            });
            if (!ringSent) {
                toast('تعذر إرسال رنين المكالمة إلى الخادم، تحقق من الاتصال وحاول مجدداً', true);
                cleanupCallResources();
                return;
            }
            const activeCallId = callState.callId;
            clearTimeout(callState.ringTimeoutId);
            callState.ringTimeoutId = setTimeout(() => {
                if (callState.active && callState.callId === activeCallId && !callState.pc) {
                    toast('لم يرد الصديق على المكالمة');
                    endCall(true);
                }
            }, 45000);
            notifyCallUi();
        } catch (_) {
            toast('يرجى السماح بالوصول إلى الميكروفون لبدء المكالمة', true);
        }
    }

    async function acceptIncomingCall() {
        if (!callState.ringingIncoming) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            toast('المتصفح لا يدعم الميكروفون', true);
            rejectIncomingCall();
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            });
            callState.localStream = stream;
            callState.active = true;
            callState.ringingIncoming = false;
            buildDmPeerConnection();
            if (window.VoiceComms) {
                window.VoiceComms.sendWs({
                    type: 'dm-call:accept',
                    callId: callState.callId,
                    targetUid: callState.peerUid,
                    targetPeerId: callState.peerId
                });
            }
            startTimerLoop();
            notifyCallUi();
        } catch (_) {
            toast('تعذر فتح الميكروفون للرد على المكالمة', true);
            rejectIncomingCall();
        }
    }

    function rejectIncomingCall() {
        if (window.VoiceComms && callState.callId) {
            window.VoiceComms.sendWs({
                type: 'dm-call:reject',
                callId: callState.callId,
                targetUid: callState.peerUid,
                targetPeerId: callState.peerId
            });
        }
        cleanupCallResources();
    }

    function endCall(sendSignal) {
        if (sendSignal && window.VoiceComms && callState.callId) {
            window.VoiceComms.sendWs({
                type: 'dm-call:end',
                callId: callState.callId,
                targetUid: callState.peerUid,
                targetPeerId: callState.peerId
            });
        }
        cleanupCallResources();
    }

    function toggleCallMute() {
        if (!callState.active || !callState.localStream) return;
        callState.muted = !callState.muted;
        callState.localStream.getAudioTracks().forEach((t) => { t.enabled = !callState.muted; });
        notifyCallUi();
    }

    function bindDmCallSignals() {
        if (dmCallSignalsBound || !window.VoiceComms || !window.VoiceComms.onDmCallSignal) return;
        dmCallSignalsBound = true;
        window.VoiceComms.onDmCallSignal(async (msg) => {
            if (!msg || !msg.type) return;
            if (msg.type === 'dm-call:ring') {
                if (callState.active || callState.ringingIncoming) {
                    window.VoiceComms.sendWs({
                        type: 'dm-call:reject',
                        callId: msg.callId,
                        targetUid: msg.fromUid,
                        targetPeerId: msg.fromPeerId
                    });
                    return;
                }
                callState.ringingIncoming = true;
                callState.callId = msg.callId || '';
                callState.peerUid = msg.fromUid || '';
                callState.peerName = msg.fromName || 'صديق';
                callState.peerId = msg.fromPeerId || '';
                notifyCallUi();
                toast(`📞 مكالمة صوتية واردة من ${callState.peerName}`);
                return;
            }
            if (msg.type === 'dm-call:error') {
                if (!msg.callId || callState.callId === msg.callId) {
                    toast(msg.error || 'تعذر إنشاء المكالمة', true);
                    cleanupCallResources();
                }
                return;
            }
            if (msg.type === 'dm-call:offline') {
                if (callState.active && callState.callId === msg.callId) {
                    toast('الصديق غير متصل بالمنصة حالياً لتلقي المكالمة', true);
                    cleanupCallResources();
                }
                return;
            }
            if (msg.type === 'dm-call:reject' || msg.type === 'dm-call:end') {
                if (callState.callId === msg.callId || !msg.callId) {
                    toast(msg.type === 'dm-call:reject' ? 'لم يرد الصديق على المكالمة' : 'تم إنهاء المكالمة الصوتية');
                    cleanupCallResources();
                }
                return;
            }
            if (msg.type === 'dm-call:accept' && callState.active && callState.callId === msg.callId) {
                clearTimeout(callState.ringTimeoutId);
                callState.ringTimeoutId = null;
                callState.peerId = msg.fromPeerId || callState.peerId;
                const pc = buildDmPeerConnection();
                startTimerLoop();
                notifyCallUi();
                try {
                    const offer = await pc.createOffer();
                    await pc.setLocalDescription(offer);
                    window.VoiceComms.sendWs({
                        type: 'dm-call:offer',
                        callId: callState.callId,
                        targetUid: callState.peerUid,
                        targetPeerId: callState.peerId,
                        sdp: pc.localDescription
                    });
                } catch (_) {}
                return;
            }
            if (msg.type === 'dm-call:offer' && callState.active && callState.callId === msg.callId && msg.sdp) {
                callState.peerId = msg.fromPeerId || callState.peerId;
                const pc = callState.pc || buildDmPeerConnection();
                try {
                    await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
                    await flushDmPendingIce(pc);
                    const ans = await pc.createAnswer();
                    await pc.setLocalDescription(ans);
                    window.VoiceComms.sendWs({
                        type: 'dm-call:answer',
                        callId: callState.callId,
                        targetUid: callState.peerUid,
                        targetPeerId: callState.peerId,
                        sdp: pc.localDescription
                    });
                } catch (_) {}
                return;
            }
            if (msg.type === 'dm-call:answer' && callState.pc && msg.sdp) {
                try {
                    await callState.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
                    await flushDmPendingIce(callState.pc);
                } catch (_) {}
                return;
            }
            if (msg.type === 'dm-call:ice' && msg.candidate && callState.active && (!msg.callId || callState.callId === msg.callId)) {
                if (!callState.pc || !callState.pc.remoteDescription) {
                    if (callState.pendingIce.length < 50) {
                        callState.pendingIce.push(msg.candidate);
                    }
                    return;
                }
                try { await callState.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch (_) {}
            }
        });
    }

    /* ==================== 3. Study Room Channel Bar & Whiteboard Integration ==================== */
    const STUDY_CHANNELS = [
        { id: 'general-study-room', label: '📚 المذاكرة العامة' },
        { id: 'math-study-room', label: '📐 الرياضيات' },
        { id: 'coding-study-room', label: '💻 البرمجة' },
        { id: 'quiet-study-room', label: '🤫 مراجعة صامتة' }
    ];

    let studyWbInst = null;

    function initStudyChannelsAndWhiteboard() {
        const studySection = $('section-studyRoom');
        if (!studySection) return;
        const card = studySection.querySelector('.card');
        if (!card) return;

        // 1) Multi-topic Study Room channel tabs
        if (!$('studyChannelsBar')) {
            window.ACTIVE_STUDY_CHANNEL = window.ACTIVE_STUDY_CHANNEL || 'general-study-room';
            const chBar = document.createElement('div');
            chBar.id = 'studyChannelsBar';
            chBar.className = 'study-channels-bar';
            STUDY_CHANNELS.forEach((ch) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'study-ch-pill' + (ch.id === window.ACTIVE_STUDY_CHANNEL ? ' active' : '');
                b.dataset.chid = ch.id;
                b.textContent = ch.label;
                b.onclick = () => {
                    window.ACTIVE_STUDY_CHANNEL = ch.id;
                    chBar.querySelectorAll('.study-ch-pill').forEach((x) => x.classList.toggle('active', x.dataset.chid === ch.id));
                    if (typeof window.switchStudyChannel === 'function') {
                        window.switchStudyChannel(ch.id, ch.label);
                    }
                    const wsRoom = 'study:' + ch.id;
                    if (window.VoiceComms) window.VoiceComms.joinRoom(wsRoom);
                    if (studyWbInst) studyWbInst.switchRoom(wsRoom);
                };
                chBar.appendChild(b);
            });
            const chDrawer = $('studyChannelsDrawer');
            const voiceBar = $('studyVoiceBar');
            if (chDrawer) {
                chDrawer.appendChild(chBar);
            } else if (voiceBar && voiceBar.parentNode === card) {
                card.insertBefore(chBar, voiceBar);
            } else {
                const pomo = $('studyPomodoroCard');
                if (pomo && pomo.parentNode === card) card.insertBefore(chBar, pomo.nextSibling);
                else card.prepend(chBar);
            }
        }

        // 2) Live Collaborative Whiteboard mount inside Study Room (toggled from header)
        if (!$('studyWhiteboardMount')) {
            const wbMount = document.createElement('div');
            wbMount.id = 'studyWhiteboardMount';
            const chatFocused = studySection.querySelector('.study-chat-focused') || studySection.querySelector('.study-grid');
            if (chatFocused && chatFocused.parentNode === card) {
                card.insertBefore(wbMount, chatFocused);
            } else {
                card.appendChild(wbMount);
            }
            studyWbInst = mountWhiteboard(wbMount, {
                getRoomId: () => 'study:' + (window.ACTIVE_STUDY_CHANNEL || 'general-study-room')
            });
        }

        const voiceActions = document.querySelector('#studyVoiceBar .vc-voice-actions');
        if (voiceActions && !$('studyWbToggleBtn')) {
            const wbBtn = document.createElement('button');
            wbBtn.type = 'button';
            wbBtn.id = 'studyWbToggleBtn';
            wbBtn.className = 'vc-btn vc-btn-ghost';
            wbBtn.textContent = '🎨 السبورة التفاعلية';
            wbBtn.onclick = () => window.toggleStudyRoomWhiteboard(wbBtn);
            voiceActions.appendChild(wbBtn);
        }

        // 3) Reply quote bar + collapsible message search filter above Study Room chat
        const chatBox = $('studyChatMessages');
        const inputRow = $('studyChatInput') && $('studyChatInput').parentElement;
        if (chatBox && chatBox.parentElement && !$('studyChatSearchInput')) {
            const searchInp = document.createElement('input');
            searchInp.type = 'text';
            searchInp.id = 'studyChatSearchInput';
            searchInp.className = 'vc-chat-search hidden';
            searchInp.placeholder = '🔍 ابحث في رسائل الغرفة...';
            searchInp.oninput = () => {
                const q = searchInp.value.trim().toLowerCase();
                Array.from(chatBox.children).forEach((el) => {
                    const txt = (el.innerText || el.textContent || '').toLowerCase();
                    el.classList.toggle('hidden', !!q && !txt.includes(q));
                });
            };
            chatBox.parentElement.insertBefore(searchInp, chatBox);
        }
        if (inputRow && !$('studyReplyBar')) {
            const replyBar = document.createElement('div');
            replyBar.id = 'studyReplyBar';
            replyBar.className = 'vc-reply-bar hidden';
            inputRow.parentNode.insertBefore(replyBar, inputRow);
        }
    }

    window.toggleStudyMobileTools = function (btnEl) {
        const bar = $('studyRoomToolsBar');
        if (!bar) return;
        const willOpen = !bar.classList.contains('is-open');
        bar.classList.toggle('is-open', willOpen);
        const toggleBtn = btnEl || $('studyMobileToolsToggle');
        if (toggleBtn) {
            toggleBtn.classList.toggle('is-active', willOpen);
            toggleBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        }
    };

    window.toggleStudyRoomDrawer = function (drawerName, btnEl) {
        const ids = {
            channels: 'studyChannelsDrawer',
            pomodoro: 'studyPomodoroDrawer',
            voice: 'studyVoiceDrawer',
            members: 'studyMembersDrawer'
        };
        const target = $(ids[drawerName]);
        if (!target) return;
        const willOpen = target.classList.contains('hidden');
        Object.keys(ids).forEach((k) => {
            const el = $(ids[k]);
            if (el) el.classList.toggle('hidden', k !== drawerName || !willOpen);
        });
        document.querySelectorAll('#section-studyRoom .study-tool-toggle[data-drawer]').forEach((b) => {
            b.classList.toggle('active', willOpen && b.dataset.drawer === drawerName);
        });
        if (btnEl) btnEl.classList.toggle('active', willOpen);
    };

    window.toggleStudyRoomWhiteboard = function (btnEl) {
        if (!studyWbInst) initStudyChannelsAndWhiteboard();
        if (!studyWbInst) return;
        const open = studyWbInst.toggle();
        if (btnEl) btnEl.classList.toggle('active', open);
    };

    window.triggerStudyRoomAiSummary = function () {
        const drawer = $('studyVoiceDrawer');
        if (drawer && drawer.classList.contains('hidden')) {
            window.toggleStudyRoomDrawer('voice');
        }
        if (window.VoiceComms && window.VoiceComms.summarizeVisibleChat) {
            window.VoiceComms.summarizeVisibleChat('غرفة المذاكرة', 'studyChatMessages', 'studyAiSummaryBox');
        }
    };

    window.StudyWhiteboard = { mount: mountWhiteboard };
    window.DmCallManager = {
        startCall,
        endCall,
        acceptIncomingCall,
        rejectIncomingCall,
        toggleMute: toggleCallMute,
        getState: () => Object.assign({}, callState),
        subscribe: (fn) => { if (typeof fn === 'function') callState.listeners.add(fn); }
    };

    function boot() {
        bindDmCallSignals();
        window.addEventListener('ssp:auth-changed', () => {
            if (callState.active) endCall(true);
            else if (callState.ringingIncoming) rejectIncomingCall();
            else cleanupCallResources();
        });
        window.addEventListener('beforeunload', () => {
            if (callState.active) endCall(true);
        });
        setTimeout(initStudyChannelsAndWhiteboard, 150);
        const waitLogin = setInterval(() => {
            if (window.currentUser && window.currentUser.uid) {
                clearInterval(waitLogin);
                bindDmCallSignals();
                initStudyChannelsAndWhiteboard();
            }
        }, 1000);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
