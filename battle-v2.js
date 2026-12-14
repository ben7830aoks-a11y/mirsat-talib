/* ==========================================================================
   battle-v2.js  (Enhanced Real-Time & AI Battle Arena)
   Clean 3-State Flow:
   1. Lobby & Setup (Topics, Custom AI Topic, Difficulty, 1v1 / Teams / Sudden Death)
   2. Active Battle Arena (HUD, Speed Bonus, Streak Multipliers, 50/50, +5s, AI Hint, AI Explanation)
   3. Post-Match Summary & Mistake Review (Accuracy, Max Streak, Save to Smart Notebook, Play Again)
   ========================================================================== */
(function (window) {
    const BASE_POINTS = 10;
    const MAX_SPEED_BONUS = 6;
    const RENDER_BACKEND_URL = 'https://amine-student-platform.onrender.com';
    const MISTAKES_STORAGE_KEY = 'ssp_arena_mistakes_v1';

    function getBattleApiBase(opts) {
        const cfg = opts || {};
        const imgServer = cfg.imageServer || (typeof window !== 'undefined' ? window.ImageServer : null);
        if (imgServer && typeof imgServer.getBackendUrl === 'function') {
            const url = String(imgServer.getBackendUrl() || '').trim().replace(/\/+$/, '');
            if (url) return url;
        }
        const winObj = cfg.windowObj || (typeof window !== 'undefined' ? window : null);
        const explicit = winObj && String(winObj.APP_IMAGE_SERVER_URL || winObj.APP_BACKEND_URL || '').trim();
        if (explicit) return explicit.replace(/\/+$/, '');
        try {
            const storage = cfg.storage || (typeof localStorage !== 'undefined' ? localStorage : null);
            const stored = storage ? String(storage.getItem('ssp_backend_url') || '').trim() : '';
            if (stored) return stored.replace(/\/+$/, '');
        } catch (_) {}
        const loc = cfg.locationObj || (typeof location !== 'undefined' ? location : null);
        const host = loc && String(loc.hostname || '').toLowerCase();
        if (host && (host === 'github.io' || host.endsWith('.github.io'))) {
            return RENDER_BACKEND_URL;
        }
        return '';
    }

    function doesRoomNeedServerReset(room) {
        if (!room) return false;
        if (room.status === 'finished') return true;
        if (Number(room.round || 0) > 0) return true;
        if (room.roundResults && Object.keys(room.roundResults).length > 0) return true;
        if (room.question) return true;
        const players = room.players || {};
        return Object.values(players).some((p) => {
            if (!p) return false;
            return Number(p.score || 0) > 0
                || Number(p.processedRound || 0) > 0
                || Number(p.streak || 0) > 0
                || !!p.eliminated;
        });
    }

    function mapBattleApiError(code, fallbackMsg) {
        switch (String(code || '')) {
            case 'BATTLE_SCORING_UNAVAILABLE':
                return 'خدمة اعتماد نقاط المعارك غير مهيأة على الخادم حالياً.';
            case 'HOST_ONLY':
                return 'هذه العملية متاحة لمضيف الغرفة فقط.';
            case 'MATCH_STILL_ACTIVE':
                return 'لا يمكن إعادة ضبط مباراة ما زالت نشطة.';
            case 'BATTLE_NOT_FOUND':
                return 'الغرفة غير موجودة أو انتهت.';
            case 'AUTH_REQUIRED':
                return 'انتهت جلسة تسجيل الدخول، أعد تسجيل الدخول للمتابعة.';
            case 'ANSWER_KEY_UNAVAILABLE':
                return 'تعذر التحقق من مفتاح إجابة الجولة على الخادم.';
            default:
                return fallbackMsg || 'تعذر تنفيذ العملية على الخادم.';
        }
    }

    function generateBattleRoomCode() {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let suffix = '';
        for (let i = 0; i < 6; i++) {
            suffix += chars[Math.floor(Math.random() * chars.length)];
        }
        return 'R' + suffix;
    }

    let roomCode = null;
    let roomRef = null;
    let battleRoundAnswersRef = null;
    let battleRoundAnswersPath = '';
    let serverTimeOffsetRef = null;
    let firebaseServerTimeOffset = 0;
    let invitesRef = null;
    let friendsRef = null;
    let friendsList = [];
    let invitedInRoom = new Set();
    let sentInviteRefs = [];
    const acceptingInvites = new Set();
    let startingMatchLock = false;
    let lastRoom = null;
    let localMode = false;
    let hostTimer = null;
    let tickTimer = null;
    let botTimer = null;
    let autoAdvanceTimer = null;

    let answeredRound = 0;
    let selectedIdxForRound = {};
    let myStreak = 0;
    let myMaxStreak = 0;
    let myEliminated = false;

    let used5050 = false;
    let usedExtraTime = false;
    let usedHint = false;
    let hidden5050Round = {};
    let extraTimeRoundMs = {};
    let explanationCache = {};
    let explanationOpenedRound = 0;

    let matchLogs = []; // { round, q, options, chosenIdx, correctIdx, correct, timedOut, explanation }
    let generatedDeck = [];
    let usedQuestionTexts = new Set();
    let arenaWsBound = false;
    let hostAdvanceLock = false;
    const hostProcessedAnswers = new Set();
    const multiplayerFeedbackRounds = new Set();
    let hostAnswerProcessing = null;
    let hostExtraTimeProcessing = null;
    const revealingRounds = new Set();
    const botAnswerScheduled = new Set();
    let soundEnabled = true;
    let lobbyTab = 'create';

    const $ = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
    const me = () => (typeof window !== 'undefined' && window.getCurrentUid ? window.getCurrentUid() : '') || 'local_player';
    const realUid = () => (typeof window !== 'undefined' && window.getCurrentUid ? window.getCurrentUid() : '');
    const meName = () => (typeof window !== 'undefined' && window.currentUser && window.currentUser.username) || 'طالب';
    const meId = () => (typeof window !== 'undefined' && window.currentUser && window.currentUser.id) || '';
    const db = () => (typeof firebase !== 'undefined' && firebase.apps && firebase.apps.length ? firebase.database() : null);
    const ts = () => (typeof firebase !== 'undefined' && firebase.database ? firebase.database.ServerValue.TIMESTAMP : Date.now());
    // Firebase's shared server clock prevents a guest's inaccurate device clock
    // from making a freshly started multiplayer round appear already expired.
    const battleNow = () => Date.now() + firebaseServerTimeOffset;
    const errText = (err) => (err && (err.message || err.code)) || 'خطأ غير معروف';
    const isHost = () => !!lastRoom && lastRoom.hostUid === me();
    const toast = (msg, err) => { if (typeof showToast === 'function') showToast(msg, !!err); };

    function dispatchNotificationsUpdated() {
        try {
            if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
                window.dispatchEvent(new CustomEvent('ssp:notifications-updated'));
            }
        } catch (_) {}
    }

    async function fetchBattleApi(apiPath, body, opts) {
        const cfg = opts || {};
        const fetchFn = cfg.fetchImpl || fetch;
        const getTokenFn = cfg.getToken || (async (forceRefresh) => {
            if (typeof window !== 'undefined' && typeof window.getFirebaseIdToken === 'function') {
                return window.getFirebaseIdToken(!!forceRefresh);
            }
            const authUser = (typeof firebase !== 'undefined' && firebase.auth) ? firebase.auth().currentUser : null;
            if (!authUser || typeof authUser.getIdToken !== 'function') return '';
            return authUser.getIdToken(!!forceRefresh);
        });

        let token = await getTokenFn(!!cfg.forceRefresh);
        if (!token) {
            const err = new Error(mapBattleApiError('AUTH_REQUIRED'));
            err.code = 'AUTH_REQUIRED';
            throw err;
        }

        const apiBase = cfg.apiBase !== undefined ? cfg.apiBase : getBattleApiBase();
        const url = apiBase + apiPath;

        const sendOnce = async (bearer) => {
            const response = await fetchFn(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + bearer
                },
                body: JSON.stringify(body || {})
            });
            const payload = await response.json().catch(() => ({}));
            return { response, payload };
        };

        let result = await sendOnce(token);
        if (result.response.status === 401 && !cfg.forceRefresh) {
            const refreshed = await getTokenFn(true);
            if (refreshed) {
                result = await sendOnce(refreshed);
            }
        }
        return result;
    }

    const DOMAIN_LABELS = {
        mixed: 'مختلط',
        programming: 'البرمجة',
        math: 'الرياضيات',
        science: 'العلوم والفيزياء',
        general: 'ثقافة ومنطق',
        ai_note: 'ملاحظتي (AI)',
        custom_topic: 'موضوع مخصص'
    };

    const DIFFICULTY_LABELS = {
        easy: 'سهل',
        medium: 'متوسط',
        hard: 'تحدّي'
    };

    function status(msg, isError) {
        const el = $('ar2Status');
        if (!el) return;
        el.textContent = msg || '';
        el.style.color = isError ? '#dc2626' : '#059669';
    }

    function playTone(type) {
        if (!soundEnabled) return;
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            const ctx = new Ctx();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            const now = ctx.currentTime;
            if (type === 'correct') {
                osc.type = 'sine';
                osc.frequency.setValueAtTime(523.25, now);
                osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.14);
                gain.gain.setValueAtTime(0.08, now);
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
                osc.start(now);
                osc.stop(now + 0.23);
            } else if (type === 'wrong') {
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(240, now);
                osc.frequency.exponentialRampToValueAtTime(160, now + 0.18);
                gain.gain.setValueAtTime(0.08, now);
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
                osc.start(now);
                osc.stop(now + 0.23);
            } else if (type === 'win') {
                osc.type = 'sine';
                osc.frequency.setValueAtTime(523.25, now);
                osc.frequency.setValueAtTime(659.25, now + 0.09);
                osc.frequency.setValueAtTime(783.99, now + 0.18);
                gain.gain.setValueAtTime(0.09, now);
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
                osc.start(now);
                osc.stop(now + 0.37);
            }
            setTimeout(() => { try { ctx.close(); } catch (_) {} }, 500);
        } catch (_) {}
    }

    window.ar2ToggleSound = function () {
        soundEnabled = !soundEnabled;
        const btn = $('ar2SoundToggleBtn');
        if (btn) {
            btn.textContent = soundEnabled ? '🔊' : '🔇';
            btn.setAttribute('aria-pressed', soundEnabled ? 'true' : 'false');
        }
    };

    function syncArenaBellBadge() {
        const badge = $('ar2BellBadge');
        if (!badge) return;
        let count = 0;
        if (window.BellNotifications && typeof window.BellNotifications.getUnreadCount === 'function') {
            count = Number(window.BellNotifications.getUnreadCount()) || 0;
        } else {
            const invCount = $('invCount');
            count = invCount ? (parseInt(invCount.textContent, 10) || 0) : 0;
        }
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.classList.toggle('hidden', count <= 0);
    }

    window.ar2ToggleNotifications = function (e) {
        if (e && e.stopPropagation) e.stopPropagation();
        if (window.BellNotifications && typeof window.BellNotifications.toggle === 'function') {
            const panel = $('invPanel');
            const isCurrentlyOpen = !!(panel && !panel.classList.contains('hidden'));
            window.BellNotifications.toggle(!isCurrentlyOpen);
            return;
        }
        const bell = $('invBell');
        if (bell) bell.click();
    };

    function renderLobbyTabs(inRoom) {
        const tabsBar = $('ar2LobbyTabs');
        if (tabsBar) tabsBar.classList.toggle('hidden', !!inRoom);
        const panels = {
            create: $('ar2TabCreate'),
            join: $('ar2TabJoin'),
            invites: $('ar2TabInvites')
        };
        const buttons = {
            create: $('ar2TabBtnCreate'),
            join: $('ar2TabBtnJoin'),
            invites: $('ar2TabBtnInvites')
        };
        Object.keys(panels).forEach((key) => {
            const isActive = key === lobbyTab;
            panels[key]?.classList.toggle('hidden', !isActive);
            const btn = buttons[key];
            if (btn) {
                btn.classList.toggle('active', isActive);
                btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
            }
        });
    }

    window.ar2SwitchLobbyTab = function (tabName) {
        if (tabName !== 'create' && tabName !== 'join' && tabName !== 'invites') return;
        lobbyTab = tabName;
        const inRoom = !!roomCode && !!lastRoom;
        renderLobbyTabs(inRoom);
        if (tabName === 'join') {
            setTimeout(() => $('ar2JoinCode')?.focus(), 30);
        }
    };

    function getCacheKey(domain, difficulty, customTopic) {
        return `ssp_battle_cache_${domain}_${difficulty}_${encodeURIComponent(String(customTopic || '').trim())}`;
    }

    async function loadCachedQuestions(domain, difficulty, customTopic) {
        let items = [];
        try {
            const raw = localStorage.getItem(getCacheKey(domain, difficulty, customTopic));
            const parsed = raw ? JSON.parse(raw) : [];
            if (Array.isArray(parsed)) items = parsed;
        } catch (_) {}
        try {
            const uid = me();
            const dbRef = db();
            if (uid && dbRef && uid !== 'local_player') {
                const snap = await dbRef.ref(`users/${uid}/battleCache/${domain}_${difficulty}`).get();
                if (snap.exists() && Array.isArray(snap.val())) {
                    const remoteItems = snap.val();
                    items = [...items, ...remoteItems];
                }
            }
        } catch (_) {}
        return items;
    }

    async function saveCachedQuestions(domain, difficulty, customTopic, items) {
        try {
            const existing = await loadCachedQuestions(domain, difficulty, customTopic);
            const combined = [...items, ...existing].slice(0, 40);
            localStorage.setItem(getCacheKey(domain, difficulty, customTopic), JSON.stringify(combined));
            const uid = me();
            const dbRef = db();
            if (uid && dbRef && uid !== 'local_player') {
                dbRef.ref(`users/${uid}/battleCache/${domain}_${difficulty}`).set(combined.slice(0, 20)).catch(() => {});
            }
        } catch (_) {}
    }

    async function preFetchBattleQuestions(domain, difficulty, customTopic) {
        const wantAi = ($('ar2AiGenerateToggle') && $('ar2AiGenerateToggle').checked) || domain === 'ai_note' || domain === 'custom_topic';
        if (!wantAi || !window.Platform || !window.Platform.askAi) return;
        const cached = await loadCachedQuestions(domain, difficulty, customTopic);
        if (cached.length >= 8) return;

        try {
            let topicDesc = DOMAIN_LABELS[domain] || 'مختلط';
            let sourceBlock = '';
            if (domain === 'custom_topic') {
                const ct = String(customTopic || ($('ar2CustomTopic') && $('ar2CustomTopic').value) || '').trim();
                if (!ct) return;
                topicDesc = ct;
            } else if (domain === 'ai_note') {
                const editor = $('wordRichEditor');
                const noteText = (editor ? (editor.innerText || editor.textContent || '') : '').trim().slice(0, 4000);
                if (!noteText || noteText.length < 25) return;
                topicDesc = 'ملاحظات الطالب';
                sourceBlock = `\n\nبناءً على النص الدراسي:\n${noteText}`;
            }

            const raw = await window.Platform.askAi(
                `أنشئ 5 أسئلة اختيار من متعدد سريعة (4 خيارات قصيرة، index الصحيح، شرح من جملة واحدة) باللغة العربية في موضوع: «${topicDesc}». أعد JSON array فقط: [{"q":"...","options":["أ","ب","ج","د"],"answer":0,"explanation":"..."}]${sourceBlock}`,
                { taskProfile: 'quiz', systemInstruction: 'أعد JSON array صالحة فقط.' }
            );
            const match = String(raw || '').match(/\[[\s\S]*\]/);
            const parsed = match ? JSON.parse(match[0]) : [];
            if (Array.isArray(parsed) && parsed.length) {
                const valid = parsed
                    .filter((x) => x && typeof x.q === 'string' && x.q.trim() && Array.isArray(x.options) && x.options.length === 4 && Number.isInteger(x.answer) && x.answer >= 0 && x.answer < 4)
                    .map((x) => ({ domain: topicDesc, q: x.q.trim(), options: x.options.map(o => o.trim()), answer: x.answer, explanation: typeof x.explanation === 'string' ? x.explanation.trim() : '' }));
                if (valid.length) {
                    saveCachedQuestions(domain, difficulty, customTopic, valid);
                }
            }
        } catch (_) {}
    }

    window.ar2OnDomainChange = function () {
        const domain = ($('ar2Domain') && $('ar2Domain').value) || 'mixed';
        const difficulty = ($('ar2Difficulty') && $('ar2Difficulty').value) || 'medium';
        const customTopic = ($('ar2CustomTopic') && $('ar2CustomTopic').value) || '';
        $('ar2CustomTopicWrap')?.classList.toggle('hidden', domain !== 'custom_topic');
        if (domain === 'custom_topic') {
            setTimeout(() => $('ar2CustomTopic')?.focus(), 30);
        }
        preFetchBattleQuestions(domain, difficulty, customTopic);
    };

    function getStreakMultiplier(streak) {
        if (!streak || streak <= 1) return 1.0;
        return Math.min(2.0, Number((1 + (streak - 1) * 0.2).toFixed(1)));
    }

    function getPoolForDomain(domain) {
        const bank = window.platformQuestionBank || {};
        if (domain === 'programming') return [...(bank.programming || [])];
        if (domain === 'math') return [...(bank.math || [])];
        if (domain === 'science') return [...(bank.science || [])];
        if (domain === 'general') return [...(bank.general || [])];
        return [
            ...(bank.programming || []),
            ...(bank.math || []),
            ...(bank.science || []),
            ...(bank.general || [])
        ];
    }

    function pickFallbackQuestion(domain) {
        const all = getPoolForDomain(domain);
        if (!all.length) {
            return {
                q: 'ما لغة توصيف هيكل صفحات الويب؟',
                options: ['HTML', 'SQL', 'PNG', 'TCP'],
                answer: 0,
                domain: DOMAIN_LABELS[domain] || 'عام',
                explanation: 'لغة HTML هي اللغة الأساسية لبناء هيكلة عناصر صفحات الويب.'
            };
        }
        let available = all.filter((item) => !usedQuestionTexts.has(item.q));
        if (!available.length) {
            usedQuestionTexts.clear();
            available = all;
        }
        const q = available[Math.floor(Math.random() * available.length)];
        usedQuestionTexts.add(q.q);
        return {
            q: q.q,
            options: Array.isArray(q.options) ? q.options.slice(0, 4) : [],
            answer: Number.isInteger(q.answer) ? q.answer : 0,
            domain: q.domain || DOMAIN_LABELS[domain] || 'عام',
            explanation: q.explanation || ''
        };
    }

    async function prepareBattleQuestions(count, domain, difficulty, customTopic) {
        generatedDeck = [];
        const wantAi = ($('ar2AiGenerateToggle') && $('ar2AiGenerateToggle').checked) || domain === 'ai_note' || domain === 'custom_topic';
        if (!wantAi || !window.Platform || !window.Platform.askAi) return false;

        let topicDesc = DOMAIN_LABELS[domain] || 'مختلط';
        let sourceBlock = '';
        if (domain === 'custom_topic') {
            const ct = String(customTopic || ($('ar2CustomTopic') && $('ar2CustomTopic').value) || '').trim();
            if (!ct) return false;
            topicDesc = ct;
        } else if (domain === 'ai_note') {
            const editor = $('wordRichEditor');
            const noteText = (editor ? (editor.innerText || editor.textContent || '') : '').trim().slice(0, 4000);
            if (!noteText || noteText.length < 25) return false;
            topicDesc = 'ملاحظات الطالب';
            sourceBlock = `\n\nبناءً على النص الدراسي:\n${noteText}`;
        }

        // 1. Instant load from local cache if available (0ms delay)
        const cached = await loadCachedQuestions(domain, difficulty, customTopic);
        if (cached.length >= count) {
            generatedDeck = cached.slice(0, count);
            preFetchBattleQuestions(domain, difficulty, customTopic);
            return true;
        }
        if (cached.length > 0) {
            generatedDeck = cached.slice(0, count);
            preFetchBattleQuestions(domain, difficulty, customTopic);
            return true;
        }

        const diffDesc = difficulty === 'easy' ? 'سهل' : (difficulty === 'hard' ? 'صعب' : 'متوسط');
        status('⏳ بدء المعركة السريعة وتحميل الأسئلة...');
        try {
            const raw = await window.Platform.askAi(
                `أنشئ ${Math.min(10, Math.max(3, count))} أسئلة اختيار من متعدد سريعة (4 خيارات قصيرة، index الصحيح، شرح من جملة واحدة) باللغة العربية في موضوع: «${topicDesc}» (${diffDesc}). أعد JSON array فقط: [{"q":"...","options":["أ","ب","ج","د"],"answer":0,"explanation":"..."}]${sourceBlock}`,
                { taskProfile: 'quiz', systemInstruction: 'أعد JSON array صالحة فقط.' }
            );
            const match = String(raw || '').match(/\[[\s\S]*\]/);
            const parsed = match ? JSON.parse(match[0]) : [];
            if (Array.isArray(parsed) && parsed.length) {
                generatedDeck = parsed
                    .filter((x) => x && typeof x.q === 'string' && x.q.trim() && Array.isArray(x.options) && x.options.length === 4 && Number.isInteger(x.answer) && x.answer >= 0 && x.answer < 4)
                    .map((x) => ({ domain: topicDesc, q: x.q.trim(), options: x.options.map(o => o.trim()), answer: x.answer, explanation: typeof x.explanation === 'string' ? x.explanation.trim() : '' }));
                if (generatedDeck.length) {
                    saveCachedQuestions(domain, difficulty, customTopic, generatedDeck);
                    return true;
                }
            }
        } catch (_) {}
        return false;
    }

    function pickRoundQuestion(roundNum, domain) {
        if (generatedDeck.length) {
            const idx = (roundNum - 1);
            if (generatedDeck[idx]) {
                return generatedDeck[idx];
            }
        }
        return pickFallbackQuestion(domain);
    }

    /* ---------- 3-State Screen Router (Lobby / Playing / Summary) ---------- */
    function syncViewState() {
        const lobbyView = $('ar2LobbyView');
        const lobbyGrid = $('ar2LobbyGrid');
        const waitingCard = $('ar2WaitingCard');
        const gameView = $('ar2Game');
        const sumView = $('ar2Summary');

        const codeSpan = $('ar2RoomCode');
        const copyBtn = $('ar2CopyCodeBtn');
        const leaveBtn = $('ar2LeaveBtn');

        const inRoom = !!roomCode && !!lastRoom;
        const st = inRoom ? (lastRoom.status || 'waiting') : 'idle';

        if (codeSpan) {
            codeSpan.textContent = inRoom ? `غرفة ${roomCode}` : '';
            codeSpan.classList.toggle('hidden', !inRoom);
        }
        copyBtn?.classList.toggle('hidden', !inRoom);
        leaveBtn?.classList.toggle('hidden', !inRoom);

        if (st === 'playing') {
            lobbyView?.classList.add('hidden');
            sumView?.classList.add('hidden');
            gameView?.classList.remove('hidden');
        } else if (st === 'finished') {
            lobbyView?.classList.add('hidden');
            gameView?.classList.add('hidden');
            sumView?.classList.remove('hidden');
        } else {
            gameView?.classList.add('hidden');
            sumView?.classList.add('hidden');
            lobbyView?.classList.remove('hidden');
            lobbyGrid?.classList.toggle('hidden', inRoom);
            waitingCard?.classList.toggle('hidden', !inRoom);
            renderLobbyTabs(inRoom);
        }

        const startBtn = $('ar2StartBtn');
        const addBotBtn = $('ar2AddBotBtn');
        if (startBtn && inRoom && st === 'waiting') {
            startBtn.classList.toggle('hidden', !isHost());
        }
        if (addBotBtn && inRoom && st === 'waiting') {
            const players = lastRoom.players || {};
            const hasBot = !!players.bot_ai;
            const playerCount = Object.keys(players).length;
            addBotBtn.classList.toggle('hidden', !isHost() || hasBot || playerCount > 1);
        }
    }

    function clearAllTimers() {
        clearInterval(hostTimer); hostTimer = null;
        clearInterval(tickTimer); tickTimer = null;
        clearTimeout(botTimer); botTimer = null;
        clearTimeout(autoAdvanceTimer); autoAdvanceTimer = null;
    }

    function resetMatchClientState() {
        hostProcessedAnswers.clear();
        botAnswerScheduled.clear();
        multiplayerFeedbackRounds.clear();
        answeredRound = 0;
        selectedIdxForRound = {};
        myStreak = 0;
        myMaxStreak = 0;
        myEliminated = false;
        used5050 = false;
        usedExtraTime = false;
        usedHint = false;
        hidden5050Round = {};
        extraTimeRoundMs = {};
        explanationCache = {};
        explanationOpenedRound = 0;
        matchLogs = [];
        usedQuestionTexts.clear();
        clearTimeout(botTimer); botTimer = null;
        clearTimeout(autoAdvanceTimer); autoAdvanceTimer = null;

        const hintBox = $('ar2HintBox');
        if (hintBox) { hintBox.classList.add('hidden'); hintBox.textContent = ''; }
        const fbWrap = $('ar2RoundFeedbackWrap');
        if (fbWrap) fbWrap.classList.add('hidden');
        const fb = $('ar2RoundFeedback');
        if (fb) fb.textContent = '';
        const expBox = $('ar2AiExplainBox');
        if (expBox) { expBox.classList.add('hidden'); expBox.textContent = ''; }
        $('ar2EliminatedBanner')?.classList.add('hidden');
        $('ar2NextRoundBtn')?.classList.add('hidden');
        updateLifelineButtons();
    }

    function updateLifelineButtons() {
        const playing = !!lastRoom && lastRoom.status === 'playing' && !lastRoom.answersClosed;
        const r = lastRoom ? lastRoom.round : 0;
        const answeredThis = playing && answeredRound === r;
        const locked = !playing || answeredThis || myEliminated;

        const b50 = $('ar2Btn5050');
        const bTime = $('ar2BtnExtraTime');
        const bHint = $('ar2BtnHint');
        if (b50) {
            b50.disabled = used5050 || locked;
            b50.textContent = used5050 ? '✂️ 50/50 (مستخدمة)' : '✂️ حذف إجابتين (50/50)';
        }
        if (bTime) {
            bTime.disabled = usedExtraTime || locked;
            bTime.textContent = usedExtraTime ? '⏱️ +5 ث (مستخدمة)' : '⏱️ +5 ثوانٍ';
        }
        if (bHint) {
            bHint.disabled = usedHint || locked;
            bHint.textContent = usedHint ? '💡 تلميح AI (مستخدم)' : '💡 تلميح AI';
        }
    }

    /* ---------- WebSocket Arena Chat & Reactions ---------- */
    function bindArenaWs() {
        if (arenaWsBound || !window.VoiceComms || !window.VoiceComms.onArenaMessage) return;
        arenaWsBound = true;
        window.VoiceComms.onArenaMessage((msg) => {
            if (!msg || !roomCode || msg.room !== ('arena:' + roomCode)) return;
            const feed = $('ar2ChatFeed');
            if (!feed) return;
            const row = document.createElement('div');
            row.className = 'ar2-chat-line';
            if (msg.type === 'arena:react') {
                row.textContent = `${msg.emoji} ${msg.name || 'لاعب'} تفاعل!`;
            } else {
                const who = document.createElement('strong');
                who.textContent = (msg.name || 'لاعب') + ': ';
                const txt = document.createElement('span');
                txt.textContent = msg.text || '';
                row.append(who, txt);
            }
            feed.appendChild(row);
            while (feed.children.length > 40) feed.removeChild(feed.firstChild);
            feed.scrollTop = feed.scrollHeight;
        });
    }

    function joinArenaWsRoom() {
        if (!roomCode || !window.VoiceComms || localMode) return;
        bindArenaWs();
        window.VoiceComms.joinRoom('arena:' + roomCode);
    }

    window.ar2SendChat = async function () {
        const inp = $('ar2ChatInput');
        if (!inp || !roomCode) return;
        const text = inp.value.trim();
        if (!text) return;
        if (localMode || !window.VoiceComms || typeof window.VoiceComms.sendWsWhenReady !== 'function') {
            toast('دردشة غرفة الانتظار تتطلب اتصالاً مباشراً بخادم المنصة', true);
            return;
        }
        const sent = await window.VoiceComms.sendWsWhenReady(
            { type: 'arena:chat', text },
            'arena:' + roomCode
        );
        if (!sent) {
            toast('تعذر الانضمام إلى دردشة غرفة الانتظار. أعد المحاولة بعد استقرار الاتصال.', true);
            return;
        }
        if (inp.value.trim() === text) inp.value = '';
    };

    window.ar2SendReaction = async function (emoji) {
        if (!roomCode || localMode || !window.VoiceComms || typeof window.VoiceComms.sendWsWhenReady !== 'function') return;
        const sent = await window.VoiceComms.sendWsWhenReady(
            { type: 'arena:react', emoji },
            'arena:' + roomCode
        );
        if (sent) toast(`${emoji}`);
    };

    /* ---------- Friends Quick-Invite Sync ---------- */
    function listenFriendsForInvite() {
        const d = db();
        const u = realUid();
        if (!d || !u || friendsRef) return;
        friendsRef = d.ref('friends/' + u);
        friendsRef.on('value', (snap) => {
            friendsList = [];
            snap.forEach((c) => {
                const v = c.val() || {};
                if (c.key && c.key !== u) {
                    friendsList.push({ uid: c.key, name: v.name || v.id || 'صديق' });
                }
            });
            renderFriendsQuickInvite();
        });
    }

    function renderFriendsQuickInvite() {
        const box = $('ar2FriendsQuickInvite');
        if (!box) return;
        box.innerHTML = '';
        if (!friendsList.length) {
            box.innerHTML = '<span class="ar2-empty">لا يوجد أصدقاء مضافون بعد</span>';
            return;
        }
        friendsList.forEach((f) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ar2-friend-invite-chip';
            const alreadyInvited = invitedInRoom.has(f.uid) || !!(lastRoom && lastRoom.players && lastRoom.players[f.uid]);
            btn.disabled = alreadyInvited;
            btn.textContent = alreadyInvited ? `✓ ${f.name}` : `دعوة ${f.name}`;
            btn.onclick = () => inviteFriendByUid(f.uid, f.name);
            box.appendChild(btn);
        });
    }

    async function inviteFriendByUid(targetUid, displayName) {
        const d = db();
        const uid = realUid();
        if (!d || !uid || !roomCode || localMode) { status('أنشئ غرفة أونلاين أولاً', true); return; }
        if (!targetUid || targetUid === uid) { status('لا يمكنك دعوة نفسك', true); return; }
        if (!lastRoom || lastRoom.status !== 'waiting') {
            status('يمكن إرسال الدعوات فقط أثناء انتظار اللاعبين قبل بدء المعركة', true);
            return;
        }
        const players = lastRoom.players || {};
        if (players[targetUid]) {
            status('هذا الصديق منضم للغرفة بالفعل', false);
            return;
        }
        if (Object.keys(players).length >= (Number(lastRoom.maxPlayers) || 2)) {
            status('الغرفة ممتلئة بالفعل', true);
            return;
        }
        if (invitedInRoom.has(targetUid)) {
            status(`تم إرسال دعوة مسبقاً إلى ${displayName || 'صديقك'}`, false);
            return;
        }
        try {
            const inviteRef = d.ref('public/invites/' + targetUid).push();
            await inviteRef.set({
                senderUid: uid,
                fromUid: uid,
                fromId: meId(),
                fromName: meName(),
                roomCode,
                roomName: (lastRoom && lastRoom.roomName) || ('معركة ' + meName()),
                status: 'pending',
                createdAt: ts()
            });
            invitedInRoom.add(targetUid);
            if (inviteRef.key) {
                sentInviteRefs.push({ targetUid, inviteId: inviteRef.key });
            }
            renderFriendsQuickInvite();
            status(`تم إرسال دعوة إلى ${displayName || 'صديقك'} ✅`);
        } catch (err) {
            status('تعذر إرسال الدعوة: ' + errText(err), true);
        }
    }

    /* ---------- Room Creation, Join & Leaving ---------- */
    function readLobbyConfig() {
        const domain = ($('ar2Domain') && $('ar2Domain').value) || 'mixed';
        const customTopic = String(($('ar2CustomTopic') && $('ar2CustomTopic').value) || '').trim();
        const difficulty = ($('ar2Difficulty') && $('ar2Difficulty').value) || 'medium';
        const maxPlayers = parseInt(($('ar2Mode') && $('ar2Mode').value) || '2', 10) || 2;
        const paceMode = ($('ar2PaceMode') && $('ar2PaceMode').value) || 'standard';
        const rounds = Math.max(1, Math.min(15, parseInt(($('ar2Rounds') && $('ar2Rounds').value) || '5', 10) || 5));
        const roundSec = Math.max(10, Math.min(60, parseInt(($('ar2RoundSec') && $('ar2RoundSec').value) || '20', 10) || 20));
        return { domain, customTopic, difficulty, maxPlayers, paceMode, rounds, roundSec };
    }

    window.ar2CreateRoom = async function () {
        const d = db();
        const uid = realUid();
        if (!d || !uid) {
            status('سجّل الدخول لإنشاء غرفة جماعية، أو اختر «تحدّي سريع ضد AI» للعب فوراً.', true);
            return;
        }
        const cfg = readLobbyConfig();
        if (cfg.domain === 'custom_topic' && !cfg.customTopic) {
            status('اكتب اسم الموضوع المخصص أولاً', true);
            $('ar2CustomTopic')?.focus();
            return;
        }
        if (roomRef) { roomRef.off(); roomRef = null; }
        if (battleRoundAnswersRef) { battleRoundAnswersRef.off(); battleRoundAnswersRef = null; battleRoundAnswersPath = ''; }
        if (serverTimeOffsetRef) { serverTimeOffsetRef.off(); serverTimeOffsetRef = null; }
        firebaseServerTimeOffset = 0;
        clearAllTimers();
        localMode = false;
        invitedInRoom.clear();
        sentInviteRefs = [];
        resetMatchClientState();

        let createdCode = null;
        let lastErr = null;
        for (let attempt = 0; attempt < 5; attempt++) {
            const candidate = generateBattleRoomCode();
            try {
                const existingSnap = await d.ref('public/battles/' + candidate).get();
                if (existingSnap.exists()) continue;
                await d.ref('public/battles/' + candidate).set({
                    hostUid: uid,
                    hostName: meName(),
                    roomName: 'معركة ' + meName(),
                    status: 'waiting',
                    maxPlayers: cfg.maxPlayers,
                    rounds: cfg.rounds,
                    roundSec: cfg.roundSec,
                    domain: cfg.domain,
                    customTopic: cfg.customTopic,
                    difficulty: cfg.difficulty,
                    paceMode: cfg.paceMode,
                    round: 0,
                    createdAt: ts()
                });
                createdCode = candidate;
                break;
            } catch (err) {
                lastErr = err;
                const codeStr = String((err && (err.code || err.message)) || '').toLowerCase();
                if (!codeStr.includes('permission')) break;
            }
        }

        if (!createdCode) {
            roomCode = null;
            status('تعذر إنشاء الغرفة: ' + errText(lastErr || new Error('تعذر حجز كود غرفة متاح')), true);
            return;
        }

        roomCode = createdCode;
        try {
            await d.ref('public/battles/' + roomCode + '/players/' + uid).set({
                name: meName(),
                score: 0,
                maxStreak: 0,
                team: 'A',
                streak: 0,
                eliminated: false,
                joinedAt: ts(),
                processedRound: 0
            });
            if ($('ar2ChatFeed')) $('ar2ChatFeed').innerHTML = '';
            listenRoom();
            listenFriendsForInvite();
            joinArenaWsRoom();
            status('تم إنشاء الغرفة ✅ شارك الكود أو ادعُ أصدقاءك، ثم اضغط ابدأ المعركة.');
        } catch (err) {
            roomCode = null;
            status('تعذر إنشاء الغرفة: ' + errText(err), true);
        }
    };

    window.ar2StartSoloVsAi = async function () {
        const cfg = readLobbyConfig();
        if (cfg.domain === 'custom_topic' && !cfg.customTopic) {
            status('اكتب اسم الموضوع المخصص أولاً', true);
            $('ar2CustomTopic')?.focus();
            return;
        }
        clearAllTimers();
        if (roomRef) { roomRef.off(); roomRef = null; }
        localMode = true;
        roomCode = 'SOLO-' + Math.floor(100 + Math.random() * 900);
        resetMatchClientState();
        lastRoom = {
            hostUid: me(),
            hostName: meName(),
            roomName: 'تحدي سريع',
            status: 'waiting',
            maxPlayers: 2,
            rounds: cfg.rounds,
            roundSec: cfg.roundSec,
            domain: cfg.domain,
            customTopic: cfg.customTopic,
            difficulty: cfg.difficulty,
            paceMode: cfg.paceMode,
            round: 0,
            players: {
                [me()]: { name: meName(), score: 0, maxStreak: 0, team: 'A', streak: 0, eliminated: false },
                bot_ai: { name: 'منافس ذكي AI', score: 0, maxStreak: 0, team: 'B', streak: 0, eliminated: false, isBot: true }
            },
            answers: {}
        };
        await startMatchCommon(cfg);
    };

    window.ar2StartWithAiBot = async function () {
        if (!lastRoom || !isHost()) return;
        if (localMode) {
            await window.ar2StartGame();
            return;
        }
        const d = db();
        if (!d || !roomCode) return;
        const botPayload = {
            name: 'منافس ذكي AI',
            score: 0,
            maxStreak: 0,
            team: 'B',
            streak: 0,
            eliminated: false,
            isBot: true,
            joinedAt: ts(),
            processedRound: 0
        };
        try {
            const botRef = d.ref('public/battles/' + roomCode + '/players/bot_ai');
            const existingBot = await botRef.get();
            if (!existingBot.exists()) {
                await botRef.set(botPayload);
            }
            lastRoom.players = {
                ...(lastRoom.players || {}),
                bot_ai: existingBot.exists() ? (existingBot.val() || botPayload) : botPayload
            };
            await window.ar2StartGame();
        } catch (err) {
            status('تعذر إضافة المنافس الذكي: ' + errText(err), true);
        }
    };

    window.ar2CopyRoomCode = async function () {
        if (!roomCode) return;
        try {
            await navigator.clipboard.writeText(roomCode);
            toast('تم نسخ كود الغرفة: ' + roomCode + ' 📋');
        } catch (_) {
            toast('كود الغرفة: ' + roomCode);
        }
    };

    window.ar2LeaveRoom = function () {
        const d = db();
        const wasHostWaiting = !localMode && !!d && !!lastRoom && isHost() && lastRoom.status === 'waiting';
        if (wasHostWaiting && sentInviteRefs.length) {
            const pendingToCancel = sentInviteRefs.slice();
            pendingToCancel.forEach((item) => {
                try {
                    d.ref(`public/invites/${item.targetUid}/${item.inviteId}`).get().then((snap) => {
                        if (snap.exists() && (snap.val() || {}).status === 'pending') {
                            return d.ref(`public/invites/${item.targetUid}/${item.inviteId}`).update({ status: 'cancelled' });
                        }
                    }).catch(() => {});
                } catch (_) {}
            });
        }
        if (roomRef) { roomRef.off(); roomRef = null; }
        clearAllTimers();
        roomCode = null;
        lastRoom = null;
        localMode = false;
        invitedInRoom.clear();
        sentInviteRefs = [];
        resetMatchClientState();
        if ($('ar2Players')) $('ar2Players').innerHTML = '';
        syncViewState();
        status('غادرت غرفة المعركة');
    };

    window.ar2BackToLobby = function () {
        window.ar2LeaveRoom();
        status('');
    };

    window.ar2SwitchTeam = async function () {
        if (!lastRoom || lastRoom.status !== 'waiting') return;
        const myData = (lastRoom.players && lastRoom.players[me()]) || {};
        const nextTeam = myData.team === 'A' ? 'B' : 'A';
        if (localMode) {
            if (lastRoom.players && lastRoom.players[me()]) lastRoom.players[me()].team = nextTeam;
            renderWaitingRoom();
            return;
        }
        const d = db();
        if (!d || !roomCode) return;
        try {
            await d.ref('public/battles/' + roomCode + '/players/' + me() + '/team').set(nextTeam);
            status('انتقلت إلى الفريق ' + nextTeam + ' 🔄');
        } catch (err) {
            status('تعذر تغيير الفريق: ' + errText(err), true);
        }
    };

    async function joinRoomByCodeInternal(code) {
        const d = db();
        const cleanCode = String(code || '').replace(/^#/, '').trim().toUpperCase();
        if (!d || !realUid()) { status('سجّل الدخول أولاً للانضمام', true); return false; }
        if (!cleanCode) { status('أدخل كود الغرفة أولاً', true); return false; }
        try {
            const roomSnap = await d.ref('public/battles/' + cleanCode).get();
            if (!roomSnap.exists()) { status('الغرفة غير موجودة أو انتهت', true); return false; }
            const room = roomSnap.val() || {};
            const players = room.players || {};
            const count = Object.keys(players).length;
            if (!players[me()]) {
                if (room.status !== 'waiting') { status('المعركة بدأت بالفعل في هذه الغرفة', true); return false; }
                if (count >= (room.maxPlayers || 2)) { status('الغرفة ممتلئة حالياً', true); return false; }
                const teamACount = Object.values(players).filter((p) => p && p.team === 'A').length;
                const teamBCount = Object.values(players).filter((p) => p && p.team === 'B').length;
                const team = teamACount <= teamBCount ? 'A' : 'B';
                await d.ref('public/battles/' + cleanCode + '/players/' + me()).set({
                    name: meName(),
                    score: 0,
                    maxStreak: 0,
                    team,
                    streak: 0,
                    eliminated: false,
                    joinedAt: ts(),
                    processedRound: 0
                });
            }
            localMode = false;
            invitedInRoom.clear();
            roomCode = cleanCode;
            resetMatchClientState();
            if ($('ar2ChatFeed')) $('ar2ChatFeed').innerHTML = '';
            listenRoom();
            listenFriendsForInvite();
            joinArenaWsRoom();
            return true;
        } catch (err) {
            status('تعذر الانضمام: ' + errText(err), true);
            return false;
        }
    }

    window.ar2JoinByCode = async function () {
        const inp = $('ar2JoinCode');
        const code = inp ? inp.value : '';
        const ok = await joinRoomByCodeInternal(code);
        if (ok && inp) {
            inp.value = '';
            status('انضممت إلى الغرفة ' + roomCode + ' ✅');
        }
    };

    window.ar2SendInvite = async function () {
        const d = db();
        const target = String(($('ar2Target') && $('ar2Target').value) || '').replace(/^#/, '').trim();
        if (!roomCode || localMode) { status('أنشئ غرفة أولاً', true); return; }
        if (!target) { status('أدخل ID الصديق', true); return; }
        if (target === meId()) { status('لا يمكنك دعوة نفسك', true); return; }
        try {
            const tUid = await window.resolveUidByStudentId(target);
            if (!tUid) { status('هذا ID غير مسجّل', true); return; }
            await inviteFriendByUid(tUid, 'صديق #' + target);
            if ($('ar2Target')) $('ar2Target').value = '';
        } catch (err) {
            status('تعذر إرسال الدعوة: ' + errText(err), true);
        }
    };

    function listenInvites() {
        const d = db();
        const uid = realUid();
        if (!d || !uid || invitesRef) return;
        invitesRef = d.ref('public/invites/' + uid);
        invitesRef.on('value', (snap) => {
            const box = $('ar2Invites');
            if (!box) return;
            box.innerHTML = '';
            let pendingCount = 0;
            snap.forEach((child) => {
                const inv = child.val() || {};
                if (inv.status !== 'pending') return;
                pendingCount += 1;
                const row = document.createElement('div');
                row.className = 'ar2-item';
                const label = document.createElement('span');
                label.textContent = `${inv.fromName || 'صديق'} دعاك إلى ${inv.roomName || 'معركة'} (${inv.roomCode || ''})`;
                const acts = document.createElement('div');
                acts.style.cssText = 'display:flex;gap:6px;flex-shrink:0;';
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'ar2-btn-primary';
                btn.style.padding = '6px 12px';
                btn.textContent = 'قبول';
                const noBtn = document.createElement('button');
                noBtn.type = 'button';
                noBtn.className = 'ar2-btn-ghost';
                noBtn.style.padding = '6px 10px';
                noBtn.textContent = 'رفض';
                btn.onclick = async () => {
                    btn.disabled = true;
                    noBtn.disabled = true;
                    try {
                        await acceptInvite(child.key, inv);
                    } finally {
                        btn.disabled = false;
                        noBtn.disabled = false;
                    }
                };
                noBtn.onclick = async () => {
                    btn.disabled = true;
                    noBtn.disabled = true;
                    try {
                        await d.ref('public/invites/' + uid + '/' + child.key).update({ status: 'declined' });
                        dispatchNotificationsUpdated();
                    } catch (_) {
                        btn.disabled = false;
                        noBtn.disabled = false;
                    }
                };
                acts.append(btn, noBtn);
                row.append(label, acts);
                box.appendChild(row);
            });
            const invTabCount = $('ar2InvitesTabCount');
            if (invTabCount) {
                invTabCount.textContent = pendingCount > 0 ? `(${pendingCount})` : '';
                invTabCount.classList.toggle('hidden', pendingCount <= 0);
            }
            if (pendingCount === 0) box.innerHTML = '<span class="ar2-empty">لا توجد دعوات حالياً</span>';
        }, (err) => {
            console.warn('[arena-v2] invite listener failed:', err && (err.code || err.message || err));
        });
    }

    async function acceptInvite(inviteId, inv) {
        const d = db();
        const uid = realUid();
        if (!d || !uid || !inv || !inv.roomCode) {
            status('هذه الدعوة غير صالحة أو انتهت', true);
            return false;
        }
        if (acceptingInvites.has(inviteId)) return false;
        acceptingInvites.add(inviteId);
        const cleanCode = String(inv.roomCode || '').replace(/^#/, '').trim().toUpperCase();
        try {
            const roomSnap = await d.ref('public/battles/' + cleanCode).get();
            if (!roomSnap.exists()) {
                await d.ref('public/invites/' + uid + '/' + inviteId).update({ status: 'expired' }).catch(() => {});
                dispatchNotificationsUpdated();
                status('انتهت هذه الغرفة أو تم إغلاقها', true);
                return false;
            }
            const room = roomSnap.val() || {};
            const players = room.players || {};
            if (!players[uid]) {
                if (room.status !== 'waiting') {
                    await d.ref('public/invites/' + uid + '/' + inviteId).update({ status: 'expired' }).catch(() => {});
                    dispatchNotificationsUpdated();
                    status('بدأت المعركة بالفعل أو انتهت في هذه الغرفة', true);
                    return false;
                }
                if (Object.keys(players).length >= (room.maxPlayers || 2)) {
                    status('الغرفة ممتلئة حالياً', true);
                    return false;
                }
            }

            const ok = await joinRoomByCodeInternal(cleanCode);
            if (ok) {
                await d.ref('public/invites/' + uid + '/' + inviteId).update({ status: 'accepted' }).catch(() => {});
                dispatchNotificationsUpdated();
                status('انضممت إلى الغرفة ' + cleanCode + ' ✅');
            }
            return ok;
        } catch (err) {
            status('تعذر قبول الدعوة: ' + errText(err), true);
            return false;
        } finally {
            acceptingInvites.delete(inviteId);
        }
    }
    window.ar2AcceptInvite = acceptInvite;

    /* ---------- Start / Rematch ---------- */
    async function startMatchCommon(cfgOverride) {
        if (!lastRoom || startingMatchLock) return;
        // Fail early with an actionable message instead of cascading null DB errors.
        if (!localMode && (!roomCode || !db())) {
            status('تعذر بدء المعركة: اتصال قاعدة Firebase غير جاهز. أعد تسجيل الدخول وتحقق من إعداد قاعدة البيانات.', true);
            return;
        }
        if (!localMode && !realUid()) {
            status('تعذر بدء المعركة: جلسة تسجيل الدخول غير صالحة. سجّل الدخول مجدداً.', true);
            return;
        }
        if (!isHost()) {
            status('المضيف فقط يستطيع بدء المعركة.', true);
            return;
        }
        startingMatchLock = true;
        const cfg = cfgOverride || {
            domain: lastRoom.domain || 'mixed',
            customTopic: lastRoom.customTopic || '',
            difficulty: lastRoom.difficulty || 'medium',
            maxPlayers: lastRoom.maxPlayers || 2,
            paceMode: lastRoom.paceMode || 'standard',
            rounds: lastRoom.rounds || 5,
            roundSec: lastRoom.roundSec || 20
        };

        resetMatchClientState();

        const startBtn = $('ar2StartBtn');
        const soloBtn = $('ar2SoloBtn');
        const botBtn = $('ar2AddBotBtn');
        [startBtn, soloBtn, botBtn].forEach((b) => { if (b) b.disabled = true; });

        try {
            const okAi = await prepareBattleQuestions(cfg.rounds, cfg.domain, cfg.difficulty, cfg.customTopic);
            if ((cfg.domain === 'ai_note' || cfg.domain === 'custom_topic') && !okAi) {
                toast('تعذر توليد أسئلة مخصصة الآن — تم استخدام بنك الأسئلة المختلط', true);
            }

            const players = lastRoom.players || {};
            if (localMode) {
                Object.keys(players).forEach((uid) => {
                    players[uid].score = 0;
                    players[uid].streak = 0;
                    players[uid].maxStreak = 0;
                    players[uid].eliminated = false;
                });
                lastRoom.answers = {};
                lastRoom.rounds = cfg.rounds;
                lastRoom.roundSec = cfg.roundSec;
                lastRoom.domain = cfg.domain;
                lastRoom.customTopic = cfg.customTopic;
                lastRoom.difficulty = cfg.difficulty;
                lastRoom.paceMode = cfg.paceMode;
                await beginRound(1);
            } else {
                const d = db();
                if (doesRoomNeedServerReset(lastRoom)) {
                    const { response: resetResponse, payload: resetPayload } = await fetchBattleApi(
                        '/api/battle/reset-match',
                        { roomCode }
                    );
                    if (!resetResponse.ok) {
                        throw new Error(mapBattleApiError(resetPayload.code, resetPayload.error || 'تعذر إعادة ضبط نتائج المباراة'));
                    }
                }
                await d.ref('public/battles/' + roomCode).update({
                    rounds: cfg.rounds,
                    roundSec: cfg.roundSec,
                    domain: cfg.domain,
                    customTopic: cfg.customTopic,
                    difficulty: cfg.difficulty,
                    paceMode: cfg.paceMode
                });
                await beginRound(1);
            }
            status('بدأت المعركة ⚔️ بالتوفيق!');
        } catch (err) {
            status('تعذر بدء المعركة: ' + errText(err), true);
        } finally {
            startingMatchLock = false;
            [startBtn, soloBtn, botBtn].forEach((b) => { if (b) b.disabled = false; });
        }
    }

    window.ar2StartGame = async function () {
        if (!lastRoom || !isHost()) { status('المضيف فقط يبدأ المعركة', true); return; }
        const players = Object.keys(lastRoom.players || {});
        const teamA = players.filter((u) => lastRoom.players[u].team === 'A').length;
        const teamB = players.filter((u) => lastRoom.players[u].team === 'B').length;
        if (teamA < 1 || teamB < 1) {
            if (players.length === 1 && !(lastRoom.players && lastRoom.players.bot_ai)) {
                await window.ar2StartWithAiBot();
                return;
            }
            status('كل فريق (A و B) يحتاج لاعباً واحداً على الأقل — استخدم تبديل الفريق', true);
            return;
        }
        await startMatchCommon();
    };

    window.ar2PlayAgain = async function () {
        if (!lastRoom) {
            window.ar2LeaveRoom();
            return;
        }
        if (localMode || isHost()) {
            await startMatchCommon();
        } else {
            status('بانتظار المضيف لبدء معركة جديدة...');
        }
    };

    async function beginRound(n) {
        if (!lastRoom) throw new Error('غرفة المعركة لم تعد متاحة.');
        if (!Number.isInteger(Number(n)) || Number(n) < 1) throw new Error('رقم الجولة غير صالح.');
        if (!localMode && (!roomCode || !db())) throw new Error('قاعدة Firebase غير متاحة لبدء الجولة.');
        const domain = lastRoom.domain || 'mixed';
        const roundSec = lastRoom.roundSec || 20;
        const q = pickRoundQuestion(n, domain);
        if (!q || typeof q.q !== 'string' || !Array.isArray(q.options) || q.options.length < 2 ||
            !Number.isInteger(Number(q.answer)) || Number(q.answer) < 0 || Number(q.answer) >= q.options.length) {
            throw new Error('لم يتم العثور على سؤال صالح لهذه الجولة. تحقق من بنك الأسئلة ثم أعد المحاولة.');
        }
        if (localMode) {
            const endsAt = battleNow() + roundSec * 1000;
            Object.assign(lastRoom, {
                status: 'playing',
                round: n,
                question: q,
                roundSec,
                roundEndsAt: endsAt,
                answersClosed: false
            });
            onRoomStateUpdated(true);
        } else {
            const d = db();
            const publicQuestion = { ...q };
            delete publicQuestion.answer;
            delete publicQuestion.explanation;
            publicQuestion.revealed = false;
            const { response: prepareResponse, payload: preparePayload } = await fetchBattleApi(
                '/api/battle/prepare-round',
                { roomCode, round: n, question: { q: q.q, options: q.options, answer: q.answer, explanation: q.explanation || '' } }
            );
            if (!prepareResponse.ok) {
                throw new Error(mapBattleApiError(preparePayload.code, preparePayload.error || 'تعذر تجهيز بيانات الجولة على الخادم'));
            }
            // The authenticated backend starts the round and sets roundEndsAt
            // from its own clock; host-device time is not authoritative.
            Object.assign(lastRoom, {
                status: 'playing',
                round: n,
                question: publicQuestion,
                roundSec,
                answersClosed: false
            });
            onRoomStateUpdated(true);
        }
    }

    async function scheduleBotAnswerIfNeeded() {
        clearTimeout(botTimer);
        if (!lastRoom || !isHost() || lastRoom.status !== 'playing' || lastRoom.answersClosed || (lastRoom.question && lastRoom.question.revealed)) return;
        const players = lastRoom.players || {};
        const bot = players.bot_ai;
        if (!bot || bot.eliminated) return;

        const r = lastRoom.round;
        const scheduleKey = roomCode + ':' + r;
        if (botAnswerScheduled.has(scheduleKey)) return;
        botAnswerScheduled.add(scheduleKey);
        if (localMode) {
            const answers = (lastRoom.answers && lastRoom.answers[r]) || {};
            if (answers.bot_ai) return;
        } else {
            try {
                const existing = await db().ref(`battleAnswers/${roomCode}/${r}/bot_ai`).get();
                if (existing.exists()) return;
            } catch (err) {
                botAnswerScheduled.delete(scheduleKey);
                status('تعذر التحقق من إجابة المنافس الذكي: ' + errText(err), true);
                return;
            }
        }

        const diff = lastRoom.difficulty || 'medium';
        const accRate = diff === 'easy' ? 0.55 : (diff === 'hard' ? 0.86 : 0.72);
        const delayMs = 2200 + Math.floor(Math.random() * 3200);

        botTimer = setTimeout(async () => {
            if (!lastRoom || lastRoom.status !== 'playing' || lastRoom.round !== r || lastRoom.answersClosed) { botAnswerScheduled.delete(scheduleKey); return; }
            const q = lastRoom.question || {};
            let correctIdx = Number.isInteger(q.answer) ? q.answer : 0;
            if (!localMode) {
                try {
                    const secretSnap = await db().ref(`battleSecrets/${roomCode}/${r}`).get();
                    const secret = secretSnap.val() || {};
                    if (!Number.isInteger(secret.answer)) {
                        botAnswerScheduled.delete(scheduleKey);
                        return;
                    }
                    correctIdx = secret.answer;
                } catch (err) {
                    botAnswerScheduled.delete(scheduleKey);
                    status('تعذر تحميل سؤال المنافس الذكي: ' + errText(err), true);
                    return;
                }
            }
            const optsLen = (q.options || []).length || 4;
            const botCorrect = Math.random() < accRate;
            let chosen = correctIdx;
            if (!botCorrect) {
                const wrong = [];
                for (let i = 0; i < optsLen; i++) if (i !== correctIdx) wrong.push(i);
                chosen = wrong.length ? wrong[Math.floor(Math.random() * wrong.length)] : 0;
            }
            const leftMs = Math.max(0, (lastRoom.roundEndsAt || 0) - battleNow());
            const totalMs = Math.max(1000, (lastRoom.roundSec || 20) * 1000);
            const speedBonus = botCorrect ? Math.round((leftMs / totalMs) * MAX_SPEED_BONUS) : 0;
            const prevStreak = Number(bot.streak) || 0;
            const nextStreak = botCorrect ? prevStreak + 1 : 0;
            const mult = getStreakMultiplier(nextStreak);
            const earned = botCorrect ? Math.round((BASE_POINTS + speedBonus) * mult) : 0;
            const botElim = !botCorrect && lastRoom.paceMode === 'sudden_death';

            if (localMode) {
                lastRoom.answers[r] = lastRoom.answers[r] || {};
                lastRoom.answers[r].bot_ai = { idx: chosen, correct: botCorrect, earned };
                bot.score = (Number(bot.score) || 0) + earned;
                bot.streak = nextStreak;
                bot.maxStreak = Math.max(Number(bot.maxStreak) || 0, nextStreak);
                if (botElim) bot.eliminated = true;
                onRoomStateUpdated(false);
                checkAutoAdvanceLocal();
            } else {
                const d = db();
                try {
                    await d.ref(`battleAnswers/${roomCode}/${r}/bot_ai`).set({ idx: chosen, at: ts() });
                } catch (err) {
                    botAnswerScheduled.delete(scheduleKey);
                    status('تعذر تسجيل إجابة المنافس الذكي: ' + errText(err), true);
                }
            }
        }, delayMs);
    }

    /* ---------- Answering & Timeout Recording ---------- */
    function getEffectiveRoundEndsAt() {
        if (!lastRoom) return 0;
        const r = lastRoom.round || 0;
        return (lastRoom.roundEndsAt || 0) + (extraTimeRoundMs[r] || 0);
    }

    async function recordPlayerOutcome(idx, timedOut) {
        if (!lastRoom || lastRoom.status !== 'playing' || lastRoom.answersClosed || (lastRoom.question && lastRoom.question.revealed)) return;
        // Reject a late manual tap locally; the server scores submitted answers using its
        // own receipt timestamp to avoid host-device clock drift causing false zeroes.
        if (!timedOut && Date.now() > getEffectiveRoundEndsAt()) {
            status('انتهى وقت الإجابة لهذه الجولة.', true);
            return;
        }
        const r = lastRoom.round;
        if (answeredRound === r) return;
        answeredRound = r;
        selectedIdxForRound[r] = idx;

        const q = lastRoom.question || {};
        if (!localMode) {
            const d = db();
            try {
                await d.ref(`battleAnswers/${roomCode}/${r}/${me()}`).set({ idx, at: ts() });
                const fbWrap = $('ar2RoundFeedbackWrap');
                const fb = $('ar2RoundFeedback');
                if (fbWrap && fb) {
                    fbWrap.classList.remove('hidden');
                    fb.textContent = timedOut
                        ? '⏱ انتهى وقت الجولة. بانتظار اعتماد النتيجة...'
                        : 'تم تسجيل إجابتك. انتظر بقية اللاعبين لإظهار النتيجة.';
                    fb.style.color = timedOut ? '#d97706' : '#2563eb';
                }
                drawGame();
            } catch (err) {
                const errStr = String((err && (err.code || err.message)) || '').toLowerCase();
                if (timedOut && errStr.includes('permission')) {
                    const fbWrap = $('ar2RoundFeedbackWrap');
                    const fb = $('ar2RoundFeedback');
                    if (fbWrap && fb) {
                        fbWrap.classList.remove('hidden');
                        fb.textContent = '⏱ انتهى وقت الجولة. بانتظار اعتماد النتيجة...';
                        fb.style.color = '#d97706';
                    }
                    drawGame();
                    return;
                }
                answeredRound = 0;
                delete selectedIdxForRound[r];
                status('تعذر تسجيل الإجابة: ' + errText(err), true);
            }
            return;
        }
        const correctIdx = Number.isInteger(q.answer) ? q.answer : 0;
        const correct = !timedOut && idx === correctIdx;

        const totalMs = Math.max(1000, ((lastRoom.roundSec || 20) * 1000) + (extraTimeRoundMs[r] || 0));
        const leftMs = Math.max(0, getEffectiveRoundEndsAt() - battleNow());
        const speedBonus = correct ? Math.round((leftMs / totalMs) * MAX_SPEED_BONUS) : 0;

        if (correct) {
            myStreak += 1;
            if (myStreak > myMaxStreak) myMaxStreak = myStreak;
        } else {
            myStreak = 0;
            if (lastRoom.paceMode === 'sudden_death') {
                myEliminated = true;
            }
        }

        const mult = getStreakMultiplier(myStreak);
        const earned = correct ? Math.round((BASE_POINTS + speedBonus) * mult) : 0;

        matchLogs = matchLogs.filter((m) => m.round !== r);
        matchLogs.push({
            round: r,
            q: q.q || '',
            options: q.options || [],
            chosenIdx: idx,
            correctIdx,
            correct,
            timedOut: !!timedOut,
            explanation: q.explanation || ''
        });

        playTone(correct ? 'correct' : 'wrong');

        lastRoom.answers[r] = lastRoom.answers[r] || {};
        lastRoom.answers[r][me()] = { idx, correct, earned };
        const p = lastRoom.players[me()];
        if (p) {
            p.score = (Number(p.score) || 0) + earned;
            p.streak = myStreak;
            p.maxStreak = Math.max(Number(p.maxStreak) || 0, myMaxStreak);
            p.eliminated = myEliminated;
        }
        showRoundFeedback(correct, timedOut, earned, speedBonus, mult, q, correctIdx);
        drawGame();
        checkAutoAdvanceLocal();
    }

    function showRoundFeedback(correct, timedOut, earned, speedBonus, mult, q, correctIdx) {
        const wrap = $('ar2RoundFeedbackWrap');
        const fb = $('ar2RoundFeedback');
        const nextBtn = $('ar2NextRoundBtn');
        if (!wrap || !fb) return;
        wrap.classList.remove('hidden');

        if (correct) {
            const bonusParts = [`أساسي ${BASE_POINTS}`];
            if (speedBonus > 0) bonusParts.push(`سرعة +${speedBonus}`);
            if (mult > 1) bonusParts.push(`مضاعف ×${mult}`);
            fb.textContent = `✅ إجابة صحيحة! +${earned} نقطة (${bonusParts.join(' · ')})`;
            fb.style.color = '#059669';
        } else if (timedOut) {
            fb.textContent = `⏱ انتهى الوقت — الإجابة الصحيحة: ${(q.options || [])[correctIdx] || ''}`;
            fb.style.color = '#d97706';
        } else {
            const elimTxt = myEliminated ? ' · 💀 تم إقصاؤك (الموت المفاجئ)' : '';
            fb.textContent = `❌ إجابة خاطئة — الصحيحة: ${(q.options || [])[correctIdx] || ''}${elimTxt}`;
            fb.style.color = '#dc2626';
        }

        if (nextBtn) {
            const showNext = isHost() || localMode;
            nextBtn.classList.toggle('hidden', !showNext);
            nextBtn.textContent = (lastRoom && lastRoom.round >= (lastRoom.rounds || 5))
                ? 'عرض ملخص المعركة ←'
                : 'الجولة التالية ←';
        }
    }

    /* ---------- Tactical Power-Ups ---------- */
    window.ar2Use5050 = async function () {
        if (used5050 || !lastRoom || lastRoom.status !== 'playing' || lastRoom.answersClosed || myEliminated) return;
        const r = lastRoom.round;
        if (answeredRound === r) return;
        const q = lastRoom.question || {};
        if (localMode) {
            const wrongIndices = (q.options || []).map((_, i) => i).filter((i) => i !== q.answer);
            if (wrongIndices.length < 2) return;
            wrongIndices.sort(() => Math.random() - 0.5);
            hidden5050Round[r] = new Set(wrongIndices.slice(0, 2));
        } else {
            try {
                const snap = await db().ref(`battleLifelines/${roomCode}/${r}/${me()}`).get();
                const hidden = snap.val() && snap.val().hiddenIndices;
                if (!Array.isArray(hidden) || hidden.length < 2) {
                    toast('تعذر تحميل مساعدة 50/50، حاول مجدداً', true);
                    return;
                }
                hidden5050Round[r] = new Set(hidden);
            } catch (err) {
                status('تعذر استخدام مساعدة 50/50: ' + errText(err), true);
                return;
            }
        }
        used5050 = true;
        drawGame();
        toast('تم حذف خيارين خاطئين ✂️');
    };

    window.ar2UseExtraTime = async function () {
        if (usedExtraTime || !lastRoom || lastRoom.status !== 'playing' || myEliminated || lastRoom.answersClosed) return;
        const r = lastRoom.round;
        if (answeredRound === r) return;
        try {
            if (localMode) {
                lastRoom.roundEndsAt = (lastRoom.roundEndsAt || battleNow()) + 5000;
                usedExtraTime = true;
                toast('تمت إضافة +5 ثوانٍ للجولة الحالية ⏱️');
            } else if (isHost()) {
                const newEnd = (lastRoom.roundEndsAt || battleNow()) + 5000;
                await db().ref('public/battles/' + roomCode).update({ roundEndsAt: newEnd });
                usedExtraTime = true;
                toast('تمت إضافة +5 ثوانٍ للجولة الحالية ⏱️');
            } else {
                const requestRef = db().ref(`public/battles/${roomCode}/extraTimeRequests/${r}/${me()}`);
                const existing = await requestRef.get();
                if (!existing.exists()) await requestRef.set(r);
                usedExtraTime = true;
                toast('تم إرسال طلب +5 ثوانٍ إلى المضيف ⏱️');
            }
            updateLifelineButtons();
        } catch (err) {
            status('تعذر إضافة الوقت: ' + errText(err), true);
        }
    };

    window.ar2UseAiHint = async function () {
        if (usedHint || !lastRoom || lastRoom.status !== 'playing' || lastRoom.answersClosed || myEliminated) return;
        const q = lastRoom.question || {};
        if (!q.q) return;
        usedHint = true;
        updateLifelineButtons();
        const hintBox = $('ar2HintBox');
        if (hintBox) {
            hintBox.classList.remove('hidden');
            hintBox.textContent = '⏳ جاري تجهيز تلميح ذكي...';
        }
        try {
            if (window.Platform && window.Platform.askAi) {
                const hint = await window.Platform.askAi(
                    `أعطِ تلميحاً تعليمياً قصيراً جداً (جملة واحدة فقط) يساعد الطالب على استنتاج إجابة هذا السؤال دون أن تذكر الإجابة النهائية مباشرة:\n${q.q}`,
                    { systemInstruction: 'أعطِ تلميحاً تعليمياً من جملة واحدة بالعربية دون كشف الإجابة.' }
                );
                if (hintBox) hintBox.textContent = '💡 تلميح: ' + String(hint || '').trim();
                return;
            }
        } catch (_) {}
        if (hintBox) hintBox.textContent = '💡 ركّز على الكلمات المفتاحية والتعريف الأساسي في السؤال.';
    };

    /* ---------- On-Demand AI Explanation ---------- */
    async function fetchQuestionExplanation(qObj, chosenIdx) {
        const correctIdx = Number.isInteger(qObj.answer) ? qObj.answer : 0;
        const opts = qObj.options || [];
        const correctText = opts[correctIdx] || '';
        const chosenText = (chosenIdx >= 0 && opts[chosenIdx]) ? opts[chosenIdx] : 'لم يتم اختيار إجابة (انتهاء الوقت)';

        if (window.Platform && window.Platform.askAi) {
            try {
                const reply = await window.Platform.askAi(
                    `السؤال: ${qObj.q}
الخيارات: ${opts.join(' | ')}
إجابة الطالب: ${chosenText}
الإجابة الصحيحة: ${correctText}

اشرح للطالب بالعربية بوضوح وإيجاز (جملتين إلى 3 جمل) لماذا «${correctText}» هي الإجابة الصحيحة${chosenIdx >= 0 && chosenIdx !== correctIdx ? `، ولماذا «${chosenText}» غير دقيقة` : ''}.`,
                    { systemInstruction: 'أنت معلم يشرح إجابة سؤال مسابقة للطالب بأسلوب مبسط وواضح في جملتين إلى ثلاث جمل.' }
                );
                const clean = String(reply || '').trim();
                if (clean) return clean;
            } catch (_) {}
        }
        return qObj.explanation || `الإجابة الصحيحة هي «${correctText}» لأنها تطابق المفهوم العلمي المطلوب في السؤال.`;
    }

    window.ar2ExplainCurrentQuestion = async function () {
        if (!lastRoom) return;
        const r = lastRoom.round;
        const q = lastRoom.question || {};
        const box = $('ar2AiExplainBox');
        const btn = $('ar2ExplainBtn');
        if (!box) return;

        explanationOpenedRound = r;
        clearTimeout(autoAdvanceTimer);
        autoAdvanceTimer = null;

        box.classList.remove('hidden');
        if (explanationCache[r]) {
            box.textContent = explanationCache[r];
            return;
        }
        if (btn) btn.disabled = true;
        box.textContent = '⏳ جاري إعداد الشرح بالذكاء الاصطناعي...';

        const chosenIdx = selectedIdxForRound[r] !== undefined ? selectedIdxForRound[r] : -1;
        const explanation = await fetchQuestionExplanation(q, chosenIdx);
        explanationCache[r] = explanation;
        const logEntry = matchLogs.find((m) => m.round === r);
        if (logEntry) logEntry.explanation = explanation;

        box.textContent = explanation;
        if (btn) btn.disabled = false;
    };

    /* ---------- Round Advancement & Sudden Death Check ---------- */
    function shouldFinishSuddenDeath(room) {
        if (!room || room.paceMode !== 'sudden_death') return false;
        const players = Object.values(room.players || {});
        if (players.length < 2) return false;
        const aliveA = players.some((p) => p && p.team === 'A' && !p.eliminated);
        const aliveB = players.some((p) => p && p.team === 'B' && !p.eliminated);
        return !(aliveA && aliveB);
    }

    async function advanceRoundOrFinish() {
        if (hostAdvanceLock || !lastRoom || lastRoom.status !== 'playing') return;
        hostAdvanceLock = true;
        clearTimeout(autoAdvanceTimer);
        autoAdvanceTimer = null;
        try {
            if (!localMode) {
                if (!lastRoom.question || !lastRoom.question.revealed) {
                    const ok = await revealCurrentRound();
                    if (!ok) return;
                }
            }
            const finishNow = shouldFinishSuddenDeath(lastRoom) || lastRoom.round >= (lastRoom.rounds || 5);
            if (localMode) {
                if (finishNow) {
                    lastRoom.status = 'finished';
                    onRoomStateUpdated(false);
                } else {
                    await beginRound(lastRoom.round + 1);
                }
            } else {
                const d = db();
                if (finishNow) {
                    await d.ref('public/battles/' + roomCode).update({ status: 'finished' });
                } else {
                    await beginRound(lastRoom.round + 1);
                }
            }
        } finally {
            setTimeout(() => { hostAdvanceLock = false; }, 600);
        }
    }

    window.ar2AdvanceRoundNow = function () {
        if (isHost() || localMode) {
            advanceRoundOrFinish();
        }
    };

    function checkAutoAdvanceLocal() {
        if (!localMode || !lastRoom || lastRoom.status !== 'playing') return;
        const r = lastRoom.round;
        const activePlayers = Object.keys(lastRoom.players || {}).filter((uid) => !lastRoom.players[uid].eliminated);
        const answers = (lastRoom.answers && lastRoom.answers[r]) || {};
        const allAnswered = activePlayers.every((uid) => !!answers[uid]);
        if (allAnswered && !autoAdvanceTimer && explanationOpenedRound !== r) {
            autoAdvanceTimer = setTimeout(() => {
                if (explanationOpenedRound !== r) advanceRoundOrFinish();
            }, 3400);
        }
    }

    async function processHostRoundAnswersInternal() {
        if (!lastRoom || !isHost() || localMode || lastRoom.status !== 'playing') return null;
        try {
            const { response, payload } = await fetchBattleApi(
                '/api/battle/process-round',
                { roomCode, round: Number(lastRoom.round) }
            );
            if (!response.ok) {
                if (payload.code === 'ROUND_NOT_ACTIVE') return null;
                throw new Error(mapBattleApiError(payload.code, payload.error || 'تعذر اعتماد النتائج'));
            }
            if (payload.pending > 0 && payload.processed === 0 && battleNow() >= Number(lastRoom.roundEndsAt || 0)) {
                status('جارٍ التحقق من إجابات الجولة على الخادم...');
            }
            return payload;
        } catch (err) {
            status('تعذر اعتماد النتائج على الخادم: ' + errText(err), true);
            return null;
        }
    }

    async function processHostRoundAnswers() {
        if (hostAnswerProcessing) return hostAnswerProcessing;
        hostAnswerProcessing = processHostRoundAnswersInternal();
        try {
            return await hostAnswerProcessing;
        } finally {
            hostAnswerProcessing = null;
        }
    }

    async function revealCurrentRound() {
        if (!lastRoom || !isHost() || localMode || !lastRoom.question || lastRoom.question.revealed) return false;
        const d = db();
        const round = Number(lastRoom.round) || 0;
        if (revealingRounds.has(round)) return false;
        revealingRounds.add(round);
        try {
            // 1. Close reception of answers immediately
            if (!lastRoom.answersClosed) {
                await d.ref(`public/battles/${roomCode}`).update({ answersClosed: true });
                lastRoom.answersClosed = true;
            }

            // 2. Wait for in-flight answer writes to complete in the database if needed
            const activePlayers = Object.keys(lastRoom.players || {}).filter((uid) => !lastRoom.players[uid].eliminated);
            let answered = 0;
            try {
                const snap = await d.ref(`battleAnswers/${roomCode}/${round}`).get();
                answered = snap.exists() ? snap.numChildren() : 0;
            } catch (_) {}

            if (answered < activePlayers.length) {
                // If some active players haven't answered yet, allow brief network settling time
                await new Promise((resolve) => setTimeout(resolve, 1000));
            }

            // 3. Process round answers and compute scores on authoritative server
            const scorePayload = await processHostRoundAnswers();
            if (!scorePayload || scorePayload.pending > 0) {
                status('جارٍ اعتماد نقاط الجولة على الخادم قبل عرض النتيجة...');
                return false;
            }

            // 4. Verify all active players have their score and processedRound saved in Firebase
            const roomSnap = await d.ref(`public/battles/${roomCode}`).get();
            const roomData = roomSnap.val() || lastRoom;
            const roundPlayers = roomData.players || {};
            const scoringIncomplete = Object.values(roundPlayers).some((player) =>
                player && !player.eliminated && Number(player.processedRound || 0) < round
            );
            if (scoringIncomplete) {
                status('الخادم لم يكمل تحديث لوحة النقاط بعد، ستتم إعادة المحاولة تلقائياً...');
                return false;
            }

            // 5. Read verified results and publish round results + answer reveal
            const secretSnap = await d.ref(`battleSecrets/${roomCode}/${round}`).get();
            const secret = secretSnap.val() || {};
            if (!Number.isInteger(secret.answer)) return false;
            const resultsSnap = await d.ref(`battleSecrets/${roomCode}/${round}/results`).get();
            const q = roomData.question || {};
            await d.ref(`public/battles/${roomCode}/roundResults/${round}`).set({
                answer: secret.answer,
                explanation: secret.explanation || '',
                q: q.q || secret.q || '',
                options: q.options || secret.options || [],
                results: resultsSnap.val() || {}
            });
            await d.ref(`public/battles/${roomCode}/question`).update({
                answer: secret.answer,
                explanation: secret.explanation || '',
                revealed: true
            });
            return true;
        } catch (err) {
            status('تعذر إظهار نتيجة الجولة: ' + errText(err), true);
            return false;
        } finally {
            revealingRounds.delete(round);
        }
    }

    async function applyHostExtraTimeRequestsInternal() {
        if (!lastRoom || !isHost() || localMode || lastRoom.status !== 'playing' || lastRoom.answersClosed) return;
        const d = db();
        const round = Number(lastRoom.round) || 0;
        const requestsSnap = await d.ref(`public/battles/${roomCode}/extraTimeRequests/${round}`).get();
        const requests = requestsSnap.val() || {};
        for (const uid of Object.keys(requests)) {
            const markerRef = d.ref(`battleSecrets/${roomCode}/${round}/extraTimeApplied/${uid}`);
            const marker = await markerRef.get();
            if (marker.exists()) continue;
            const roomSnap = await d.ref(`public/battles/${roomCode}`).get();
            const room = roomSnap.val() || lastRoom;
            if (room.status !== 'playing' || room.answersClosed) return;
            const updates = {};
            const newEnd = (Number(room.roundEndsAt) || battleNow()) + 5000;
            updates[`public/battles/${roomCode}/roundEndsAt`] = newEnd;
            updates[`battleSecrets/${roomCode}/${round}/extraTimeApplied/${uid}`] = true;
            await d.ref().update(updates);
            if (lastRoom && Number(lastRoom.round) === round) lastRoom.roundEndsAt = newEnd;
        }
    }

    async function applyHostExtraTimeRequests() {
        if (hostExtraTimeProcessing) return hostExtraTimeProcessing;
        hostExtraTimeProcessing = applyHostExtraTimeRequestsInternal();
        try {
            await hostExtraTimeProcessing;
        } finally {
            hostExtraTimeProcessing = null;
        }
    }

    async function hostTick() {
        if (hostAdvanceLock || !lastRoom || !isHost() || lastRoom.status !== 'playing' || localMode) return;
        const d = db();
        await applyHostExtraTimeRequests();
        const now = battleNow();
        const r = lastRoom.round;
        const activePlayers = Object.keys(lastRoom.players || {}).filter((uid) => !lastRoom.players[uid].eliminated);
        let answered = 0;
        try {
            const snap = await d.ref(`battleAnswers/${roomCode}/${r}`).get();
            answered = snap.exists() ? snap.numChildren() : 0;
        } catch (_) {}

        const allDone = activePlayers.length > 0 && answered >= activePlayers.length;
        const timeUp = now >= (lastRoom.roundEndsAt || 0);

        if (!allDone && !timeUp) {
            await processHostRoundAnswers();
            return;
        }

        const revealed = lastRoom.question && lastRoom.question.revealed ? true : await revealCurrentRound();
        if (!revealed) return;

        if (!autoAdvanceTimer && explanationOpenedRound !== r) {
            autoAdvanceTimer = setTimeout(() => {
                if (explanationOpenedRound !== r) advanceRoundOrFinish();
            }, allDone ? 3000 : 2500);
        }
    }

    /* ---------- Room Listener & Renderers ---------- */
    function syncMultiplayerRoundResults() {
        if (!lastRoom) return;
        const player = (lastRoom.players && lastRoom.players[me()]) || null;
        if (player) {
            myStreak = Number(player.streak) || 0;
            myMaxStreak = Number(player.maxStreak) || 0;
            myEliminated = !!player.eliminated;
        }
        if (localMode) return;
        const rounds = lastRoom.roundResults || {};
        Object.keys(rounds).sort((a, b) => Number(a) - Number(b)).forEach((roundKey) => {
            const entry = rounds[roundKey] || {};
            const result = entry.results && entry.results[me()];
            if (!result) return;
            const round = Number(roundKey);
            if (!matchLogs.some((item) => item.round === round)) {
                matchLogs.push({
                    round,
                    q: entry.q || '',
                    options: entry.options || [],
                    chosenIdx: Number(result.idx),
                    correctIdx: Number(entry.answer),
                    correct: !!result.correct,
                    timedOut: !!result.timedOut,
                    explanation: entry.explanation || ''
                });
                matchLogs.sort((a, b) => a.round - b.round);
            }
            if (round === Number(lastRoom.round) && lastRoom.question && lastRoom.question.revealed && !multiplayerFeedbackRounds.has(round)) {
                const q = { q: entry.q || '', options: entry.options || [] };
                showRoundFeedback(!!result.correct, !!result.timedOut, Number(result.earned) || 0, Number(result.speedBonus) || 0, Number(result.multiplier) || 1, q, Number(entry.answer));
                playTone(result.correct ? 'correct' : 'wrong');
                multiplayerFeedbackRounds.add(round);
            }
        });
    }

    function onRoomStateUpdated(isNewRound) {
        if (!lastRoom) return;
        syncMultiplayerRoundResults();
        if (isNewRound) {
            const hintBox = $('ar2HintBox');
            if (hintBox) { hintBox.classList.add('hidden'); hintBox.textContent = ''; }
            const fbWrap = $('ar2RoundFeedbackWrap');
            if (fbWrap) fbWrap.classList.add('hidden');
            const fb = $('ar2RoundFeedback');
            if (fb) fb.textContent = '';
            const expBox = $('ar2AiExplainBox');
            if (expBox) { expBox.classList.add('hidden'); expBox.textContent = ''; }
            $('ar2NextRoundBtn')?.classList.add('hidden');
            clearTimeout(autoAdvanceTimer);
            autoAdvanceTimer = null;
        }

        syncViewState();
        if (lastRoom.status === 'waiting') {
            clearInterval(hostTimer); hostTimer = null;
            clearInterval(tickTimer); tickTimer = null;
            renderWaitingRoom();
        } else if (lastRoom.status === 'playing') {
            drawGame();
            scheduleBotAnswerIfNeeded();
        } else if (lastRoom.status === 'finished') {
            clearInterval(hostTimer); hostTimer = null;
            clearInterval(tickTimer); tickTimer = null;
            playTone('win');
            renderEndSummary();
        }
    }

    async function syncOwnPrivateBattleAnswer(round) {
        if (localMode || !roomCode || !realUid()) return;
        try {
            const snap = await db().ref(`battleAnswers/${roomCode}/${round}/${me()}`).get();
            if (!snap.exists() || !lastRoom || localMode || Number(lastRoom.round) !== Number(round) || lastRoom.status !== 'playing') return;
            const answer = snap.val() || {};
            answeredRound = Number(round);
            selectedIdxForRound[round] = Number(answer.idx);
            drawGame();
            updateLifelineButtons();
        } catch (_) {
            // A transient read failure must not interrupt the room listener.
        }
    }

    function listenRoom() {
        const d = db();
        if (!d || !roomCode || localMode) return;
        if (roomRef) roomRef.off();
        roomRef = d.ref('public/battles/' + roomCode);
        if (serverTimeOffsetRef) serverTimeOffsetRef.off();
        serverTimeOffsetRef = d.ref('.info/serverTimeOffset');
        serverTimeOffsetRef.on('value', (offsetSnap) => {
            const offset = Number(offsetSnap.val());
            if (Number.isFinite(offset)) firebaseServerTimeOffset = offset;
        });
        roomRef.on('value', (snap) => {
            if (!snap.exists()) {
                status('انتهت الغرفة أو لم تعد متاحة', true);
                window.ar2LeaveRoom();
                return;
            }
            const prevRound = lastRoom ? lastRoom.round : 0;
            const prevStatus = lastRoom ? lastRoom.status : '';
            lastRoom = snap.val() || {};
            const isNewRound = (lastRoom.round !== prevRound) || (lastRoom.status === 'playing' && prevStatus !== 'playing');
            onRoomStateUpdated(isNewRound);
            if (lastRoom.status === 'playing') syncOwnPrivateBattleAnswer(lastRoom.round);
            if (isHost()) {
                // Trigger trusted score processing as soon as private answer writes
                // reach Firebase; do not depend only on the one-second host timer.
                const answerPath = `battleAnswers/${roomCode}/${Number(lastRoom.round)}`;
                if (lastRoom.status === 'playing' && answerPath !== battleRoundAnswersPath) {
                    if (battleRoundAnswersRef) battleRoundAnswersRef.off();
                    battleRoundAnswersPath = answerPath;
                    battleRoundAnswersRef = d.ref(answerPath);
                    battleRoundAnswersRef.on('value', () => processHostRoundAnswers());
                } else if (lastRoom.status !== 'playing' && battleRoundAnswersRef) {
                    battleRoundAnswersRef.off();
                    battleRoundAnswersRef = null;
                    battleRoundAnswersPath = '';
                }
                processHostRoundAnswers();
                if (!hostTimer) hostTimer = setInterval(hostTick, 1000);
            }
        }, (err) => status('تعذر تحديث الغرفة: ' + errText(err), true));
    }

    function renderWaitingRoom() {
        if (!lastRoom) return;
        const codeTxt = $('ar2WaitingCodeText');
        if (codeTxt) codeTxt.textContent = roomCode || '';

        const meta = $('ar2WaitingMeta');
        if (meta) {
            const domainLbl = lastRoom.domain === 'custom_topic' && lastRoom.customTopic
                ? lastRoom.customTopic
                : (DOMAIN_LABELS[lastRoom.domain] || 'مختلط');
            const diffLbl = DIFFICULTY_LABELS[lastRoom.difficulty] || 'متوسط';
            const paceLbl = lastRoom.paceMode === 'sudden_death' ? 'الموت المفاجئ' : 'قياسي';
            meta.textContent = `${domainLbl} · ${diffLbl} · ${paceLbl} · ${lastRoom.rounds || 5} جولات (${lastRoom.roundSec || 20} ث)`;
        }

        const box = $('ar2Players');
        if (box) {
            box.innerHTML = '';
            const players = lastRoom.players || {};
            ['A', 'B'].forEach((teamKey) => {
                const col = document.createElement('div');
                col.className = 'ar2-team-col';
                const head = document.createElement('div');
                head.className = 'ar2-team-col-head ' + (teamKey === 'A' ? 'team-a' : 'team-b');
                head.textContent = teamKey === 'A' ? 'الفريق A (الأزرق)' : 'الفريق B (الوردي)';
                col.appendChild(head);

                const teamMembers = Object.keys(players)
                    .filter((uid) => (players[uid].team || 'A') === teamKey)
                    .map((uid) => Object.assign({ uid }, players[uid]));

                if (!teamMembers.length) {
                    const empty = document.createElement('div');
                    empty.className = 'ar2-empty';
                    empty.style.padding = '8px 4px';
                    empty.textContent = 'بانتظار انضمام لاعب...';
                    col.appendChild(empty);
                } else {
                    teamMembers.forEach((p) => {
                        const row = document.createElement('div');
                        row.className = 'ar2-item';
                        const name = document.createElement('span');
                        name.textContent = `${p.name || 'لاعب'}${p.uid === lastRoom.hostUid ? ' 👑' : ''}${p.uid === me() ? ' (أنت)' : ''}`;
                        row.appendChild(name);
                        col.appendChild(row);
                    });
                }
                box.appendChild(col);
            });
        }
        renderFriendsQuickInvite();
    }

    function drawGame() {
        const g = $('ar2Game');
        if (!g || !lastRoom || lastRoom.status !== 'playing') return;

        const players = lastRoom.players || {};
        const sums = { A: 0, B: 0 };
        Object.keys(players).forEach((u) => {
            const p = players[u] || {};
            const t = String(p.team || 'A').toUpperCase() === 'B' ? 'B' : 'A';
            sums[t] = (sums[t] || 0) + (Number(p.score) || 0);
        });

        const scoresEl = $('ar2Scores');
        if (scoresEl) {
            scoresEl.innerHTML = `
                <div class="ar2-score-side team-a">
                    <span>الفريق A</span>
                    <strong>${sums.A}</strong>
                </div>
                <div class="ar2-score-vs">VS</div>
                <div class="ar2-score-side team-b">
                    <span>الفريق B</span>
                    <strong>${sums.B}</strong>
                </div>
            `;
        }

        const q = lastRoom.question || {};
        const mult = getStreakMultiplier(myStreak);
        if ($('ar2RoundBadge')) $('ar2RoundBadge').textContent = `الجولة ${lastRoom.round || 1} / ${lastRoom.rounds || 5}`;
        if ($('ar2DomainBadge')) $('ar2DomainBadge').textContent = q.domain || DOMAIN_LABELS[lastRoom.domain] || 'مختلط';
        if ($('ar2DifficultyBadge')) $('ar2DifficultyBadge').textContent = DIFFICULTY_LABELS[lastRoom.difficulty] || 'متوسط';
        if ($('ar2StreakBadge')) $('ar2StreakBadge').textContent = `🔥 سلسلة: ${myStreak} (×${mult})`;
        if ($('ar2Question')) $('ar2Question').textContent = q.q || '';

        $('ar2EliminatedBanner')?.classList.toggle('hidden', !myEliminated);

        const opts = $('ar2Options');
        if (opts) {
            opts.innerHTML = '';
            const r = lastRoom.round;
            const done = answeredRound === r;
            const chosen = selectedIdxForRound[r];
            const hiddenSet = hidden5050Round[r];
            const letters = ['أ', 'ب', 'ج', 'د'];

            (q.options || []).forEach((text, i) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'ar2-opt';
                const isEliminatedOpt = hiddenSet && hiddenSet.has(i);
                b.disabled = done || myEliminated || lastRoom.status !== 'playing' || lastRoom.answersClosed || isEliminatedOpt;
                if (isEliminatedOpt) b.style.opacity = '0.25';

                b.innerHTML = `<span class="ar2-opt-key">${letters[i] || (i + 1)}</span><span class="ar2-opt-txt"></span>`;
                b.querySelector('.ar2-opt-txt').textContent = text;

                if (done && (localMode || q.revealed === true)) {
                    if (i === q.answer) b.classList.add('right');
                    else if (i === chosen && i !== q.answer) b.classList.add('wrong');
                }
                b.onclick = () => recordPlayerOutcome(i, false);
                opts.appendChild(b);
            });
        }

        updateLifelineButtons();

        if (!tickTimer) {
            tickTimer = setInterval(() => {
                const timerEl = $('ar2Timer');
                const fillEl = $('ar2TimerFill');
                if (!lastRoom || lastRoom.status !== 'playing') {
                    if (timerEl) timerEl.textContent = '';
                    if (fillEl) fillEl.style.width = '0%';
                    return;
                }
                const r = lastRoom.round;
                const totalMs = Math.max(1000, ((lastRoom.roundSec || 20) * 1000) + (extraTimeRoundMs[r] || 0));
                const leftMs = Math.max(0, getEffectiveRoundEndsAt() - battleNow());
                const leftSec = Math.ceil(leftMs / 1000);

                if (timerEl) {
                    timerEl.textContent = `⏱ ${leftSec} ث`;
                    timerEl.classList.toggle('is-urgent', leftSec <= 5 && leftSec > 0);
                }
                if (fillEl) {
                    const pct = Math.max(0, Math.min(100, (leftMs / totalMs) * 100));
                    fillEl.style.width = `${pct}%`;
                    fillEl.classList.toggle('is-urgent', leftSec <= 5);
                }

                // Auto-record timeout for player if timer hits 0 and they haven't answered
                if (leftMs <= 0 && answeredRound !== r && !myEliminated) {
                    recordPlayerOutcome(-1, true);
                }
            }, 200);
        }
    }

    /* ---------- Post-Match Summary & Mistake Review ---------- */
    function saveMistakesLocally(mistakes, summaryLine) {
        if (!mistakes.length) return;
        try {
            const existing = JSON.parse(localStorage.getItem(MISTAKES_STORAGE_KEY) || '[]');
            const entry = {
                roomCode,
                date: new Date().toISOString(),
                summary: summaryLine,
                mistakes: mistakes.map((m) => ({
                    q: m.q,
                    correctAnswer: (m.options || [])[m.correctIdx] || '',
                    explanation: m.explanation || ''
                }))
            };
            existing.unshift(entry);
            localStorage.setItem(MISTAKES_STORAGE_KEY, JSON.stringify(existing.slice(0, 20)));
        } catch (_) {}
    }

    function renderEndSummary() {
        const sumEl = $('ar2Summary');
        if (!sumEl || !lastRoom) return;
        sumEl.innerHTML = '';

        const players = lastRoom.players || {};
        const sums = { A: 0, B: 0 };
        Object.keys(players).forEach((u) => {
            const p = players[u] || {};
            const t = String(p.team || 'A').toUpperCase() === 'B' ? 'B' : 'A';
            sums[t] = (sums[t] || 0) + (Number(p.score) || 0);
        });

        const sortedPlayers = Object.keys(players)
            .map((uid) => Object.assign({ uid }, players[uid]))
            .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));

        const myPlayer = players[me()] || {};
        const myScore = Number(myPlayer.score) || 0;
        const myRankIdx = sortedPlayers.findIndex((p) => p.uid === me());
        const myRank = myRankIdx >= 0 ? (myRankIdx + 1) : 1;

        const totalAnswered = matchLogs.length;
        const correctCount = matchLogs.filter((m) => m.correct).length;
        const accuracy = totalAnswered ? Math.round((correctCount / totalAnswered) * 100) : 0;
        const bestStreak = Math.max(myMaxStreak, Number(myPlayer.maxStreak) || 0);

        const winTxt = sums.A === sums.B
            ? '🤝 تعادل مثير بين الفريقين!'
            : (sums.A > sums.B ? '🏆 فاز الفريق A بالمعركة!' : '🏆 فاز الفريق B بالمعركة!');
        const mvp = sortedPlayers[0];

        const card = document.createElement('div');
        card.className = 'ar2-panel ar2-summary-card';

        const head = document.createElement('div');
        head.className = 'ar2-summary-head';
        head.innerHTML = `
            <h3>${winTxt}</h3>
            <p class="ar2-summary-sub">النتيجة النهائية — الفريق A: ${sums.A} نقطة · الفريق B: ${sums.B} نقطة${mvp ? ` · نجم المعركة: ${escapeHtml(mvp.name || 'لاعب')}` : ''}</p>
        `;
        card.appendChild(head);

        // 4 Clean Metric Cells
        const kpiGrid = document.createElement('div');
        kpiGrid.className = 'ar2-stats-grid';
        kpiGrid.innerHTML = `
            <div class="ar2-stat-box">
                <span class="ar2-stat-label">نقاطك النهائية</span>
                <strong class="ar2-stat-val">${myScore}</strong>
            </div>
            <div class="ar2-stat-box">
                <span class="ar2-stat-label">الترتيب</span>
                <strong class="ar2-stat-val">#${myRank} / ${sortedPlayers.length || 1}</strong>
            </div>
            <div class="ar2-stat-box">
                <span class="ar2-stat-label">نسبة الدقة</span>
                <strong class="ar2-stat-val">${accuracy}% (${correctCount}/${totalAnswered || 0})</strong>
            </div>
            <div class="ar2-stat-box">
                <span class="ar2-stat-label">أعلى سلسلة</span>
                <strong class="ar2-stat-val">🔥 ${bestStreak}</strong>
            </div>
        `;
        card.appendChild(kpiGrid);

        // Standings
        const standWrap = document.createElement('div');
        standWrap.className = 'ar2-standings-wrap';
        const standTitle = document.createElement('h4');
        standTitle.className = 'ar2-section-label';
        standTitle.textContent = 'ترتيب اللاعبين';
        standWrap.appendChild(standTitle);

        sortedPlayers.forEach((p, idx) => {
            const row = document.createElement('div');
            row.className = 'ar2-item';
            const left = document.createElement('span');
            left.textContent = `${idx + 1}. ${p.name || 'لاعب'}${p.uid === me() ? ' (أنت)' : ''} · فريق ${p.team || '-'}${p.eliminated ? ' · مُقصى' : ''}`;
            const right = document.createElement('strong');
            right.textContent = `${p.score || 0} نقطة`;
            row.append(left, right);
            standWrap.appendChild(row);
        });
        card.appendChild(standWrap);

        // Missed Questions Review
        const mistakes = matchLogs.filter((m) => !m.correct);
        const mSection = document.createElement('div');
        mSection.className = 'ar2-mistakes-section';
        const mTitle = document.createElement('h4');
        mTitle.className = 'ar2-section-label';
        mTitle.textContent = mistakes.length
            ? `مراجعة الأخطاء (${mistakes.length})`
            : 'تقييم الأداء';
        mSection.appendChild(mTitle);

        if (mistakes.length) {
            mistakes.forEach((m) => {
                const item = document.createElement('div');
                item.className = 'ar2-mistake-item';

                const qDiv = document.createElement('div');
                qDiv.className = 'ar2-mistake-q';
                qDiv.textContent = `جولة ${m.round}: ${m.q}`;

                const yourTxt = m.timedOut
                    ? 'انتهى الوقت دون إجابة'
                    : ((m.options || [])[m.chosenIdx] || '—');
                const rightTxt = (m.options || [])[m.correctIdx] || '';

                const ansRow = document.createElement('div');
                ansRow.className = 'ar2-mistake-answers';
                ansRow.innerHTML = `
                    <span class="ar2-ans-bad">إجابتك: ${escapeHtml(yourTxt)}</span>
                    <span class="ar2-ans-good">الصحيح: ${escapeHtml(rightTxt)}</span>
                `;

                const expDiv = document.createElement('div');
                expDiv.className = 'ar2-explain-box' + (m.explanation ? '' : ' hidden');
                if (m.explanation) expDiv.textContent = m.explanation;

                item.append(qDiv, ansRow);

                if (!m.explanation) {
                    const expBtn = document.createElement('button');
                    expBtn.type = 'button';
                    expBtn.className = 'ar2-btn-ghost';
                    expBtn.style.marginTop = '6px';
                    expBtn.textContent = '✨ شرح الإجابة بالـ AI';
                    expBtn.onclick = async () => {
                        expBtn.disabled = true;
                        expBtn.textContent = '⏳ جاري الشرح...';
                        const txt = await fetchQuestionExplanation({ q: m.q, options: m.options, answer: m.correctIdx }, m.chosenIdx);
                        m.explanation = txt;
                        expDiv.textContent = txt;
                        expDiv.classList.remove('hidden');
                        expBtn.remove();
                    };
                    item.appendChild(expBtn);
                }
                item.appendChild(expDiv);
                mSection.appendChild(item);
            });
        } else {
            const perf = document.createElement('div');
            perf.className = 'ar2-mistake-item ar2-perfect-box';
            perf.textContent = '🌟 أداء ممتاز! أجبت عن جميع الأسئلة بشكل صحيح دون أي أخطاء.';
            mSection.appendChild(perf);
        }
        card.appendChild(mSection);

        // Action Buttons
        const acts = document.createElement('div');
        acts.className = 'ar2-summary-actions';

        const saveBtn = document.createElement('button');
        saveBtn.id = 'ar2SaveMistakesBtn';
        saveBtn.type = 'button';
        saveBtn.className = 'ar2-btn-secondary';
        saveBtn.textContent = mistakes.length ? '📝 حفظ الأخطاء للمراجعة' : '📝 حفظ الملخص في الملاحظات';
        saveBtn.onclick = () => {
            const headerLine = `⚔️ ملخص معركة (${roomCode}) — النقاط: ${myScore} · الدقة: ${accuracy}% · أعلى سلسلة: ${bestStreak}`;
            const lines = [headerLine];
            if (mistakes.length) {
                lines.push('\n📌 الأخطاء للمراجعة:');
                mistakes.forEach((m) => {
                    lines.push(`• جولة ${m.round}: ${m.q}`);
                    lines.push(`  - الصحيح: ${(m.options || [])[m.correctIdx] || ''}`);
                    if (m.explanation) lines.push(`  - الشرح: ${m.explanation}`);
                });
                saveMistakesLocally(mistakes, headerLine);
            } else {
                matchLogs.forEach((m) => {
                    lines.push(`• جولة ${m.round}: ${m.q} -> ${(m.options || [])[m.correctIdx] || ''}`);
                });
            }
            if (typeof sendTextToActiveNote === 'function') {
                sendTextToActiveNote(lines.join('\n'), mistakes.length ? ('مراجعة أخطاء المعركة ' + roomCode) : ('ملخص معركة ' + roomCode));
            } else {
                toast('تم حفظ الأخطاء للمراجعة محلياً ✅');
            }
        };
        acts.appendChild(saveBtn);

        if (isHost() || localMode) {
            const rematchBtn = document.createElement('button');
            rematchBtn.id = 'ar2PlayAgainBtn';
            rematchBtn.type = 'button';
            rematchBtn.className = 'ar2-btn-success';
            rematchBtn.textContent = '🔄 إعادة المعركة';
            rematchBtn.onclick = () => window.ar2PlayAgain();
            acts.appendChild(rematchBtn);
        }

        const lobbyBtn = document.createElement('button');
        lobbyBtn.id = 'ar2BackLobbyBtn';
        lobbyBtn.type = 'button';
        lobbyBtn.className = 'ar2-btn-ghost';
        lobbyBtn.textContent = 'العودة للإعدادات';
        lobbyBtn.onclick = () => window.ar2BackToLobby();
        acts.appendChild(lobbyBtn);

        card.appendChild(acts);
        sumEl.appendChild(card);
    }

    function escapeHtml(str) {
        return String(str || '').replace(/[&<>"']/g, (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
    }

    window.openArenaV2 = function (btnEl) {
        if (typeof showMainSection === 'function') showMainSection('arena2', btnEl || $('navBattleArena'));
        else {
            document.querySelectorAll('.main-section').forEach((s) => s.classList.add('hidden'));
            $('section-arena2')?.classList.remove('hidden');
        }
        // Send lightweight warm-up ping to wake up Render backend cold start
        try {
            const backendBase = (typeof getBattleApiBase === 'function') ? getBattleApiBase() : '';
            if (backendBase) {
                fetch(backendBase + '/api/images/health', { method: 'GET' }).catch(() => {});
            }
        } catch (_) {}

        listenInvites();
        listenFriendsForInvite();
        bindArenaWs();
        syncViewState();
        syncArenaBellBadge();
        if (roomCode && !localMode) {
            listenRoom();
            joinArenaWsRoom();
        }
        const domain = ($('ar2Domain') && $('ar2Domain').value) || 'mixed';
        const difficulty = ($('ar2Difficulty') && $('ar2Difficulty').value) || 'medium';
        preFetchBattleQuestions(domain, difficulty, '');
    };

    function resetArenaOnAuthChange() {
        if (invitesRef) { invitesRef.off(); invitesRef = null; }
        if (friendsRef) { friendsRef.off(); friendsRef = null; }
        if (roomRef) { roomRef.off(); roomRef = null; }
        clearAllTimers();
        roomCode = null;
        lastRoom = null;
        localMode = false;
        friendsList = [];
        invitedInRoom.clear();
        sentInviteRefs = [];
        resetMatchClientState();
        if ($('ar2Invites')) $('ar2Invites').innerHTML = '<span class="ar2-empty">لا توجد دعوات حالياً</span>';
        const invTabCount = $('ar2InvitesTabCount');
        if (invTabCount) { invTabCount.textContent = ''; invTabCount.classList.add('hidden'); }
        if ($('ar2Players')) $('ar2Players').innerHTML = '';
        syncViewState();
        syncArenaBellBadge();
        if (realUid()) {
            listenInvites();
            listenFriendsForInvite();
        }
    }

    const ArenaV2Helpers = {
        getBattleApiBase,
        doesRoomNeedServerReset,
        mapBattleApiError,
        generateBattleRoomCode,
        fetchBattleApi
    };

    if (window) {
        window.ArenaV2Helpers = ArenaV2Helpers;
        if (typeof window.addEventListener === 'function') {
            window.addEventListener('ssp:notifications-updated', syncArenaBellBadge);
            window.addEventListener('ssp:auth-changed', resetArenaOnAuthChange);
        }
    }

    if (typeof document !== 'undefined') {
        document.addEventListener('DOMContentLoaded', () => {
            $('ar2ChatInput')?.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') { e.preventDefault(); window.ar2SendChat(); }
            });
            $('ar2JoinCode')?.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') { e.preventDefault(); window.ar2JoinByCode(); }
            });
            syncViewState();
            syncArenaBellBadge();
        });
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = ArenaV2Helpers;
    }
})(typeof window !== 'undefined' ? window : {});
