        /* ==================== الروبوت الذكي العائم المراقب ==================== */
        function getBotToggleUtils() {
            if (typeof window !== 'undefined' && window.BotToggleUtils) return window.BotToggleUtils;
            return {
                safeReadStorage(s, k, fb = null) { try { return s ? (s.getItem(k) ?? fb) : fb; } catch (_) { return fb; } },
                safeWriteStorage(s, k, v) { try { if (s) { s.setItem(k, String(v)); return true; } } catch (_) {} return false; },
                safeParseJson(raw, fb = null) { try { return raw ? JSON.parse(raw) : fb; } catch (_) { return fb; } },
                resolveNextDrawerState(isHidden, force) { return typeof force === 'boolean' ? force : Boolean(isHidden); },
                resolveNextVisibilityState(curr, force) { return typeof force === 'boolean' ? force : !Boolean(curr); },
                shouldIgnoreClickAfterDrag(moved, lastEnd, now = Date.now(), ms = 350) { return Boolean(moved) || (Boolean(lastEnd) && now - lastEnd >= 0 && now - lastEnd < ms); },
                computeSafePosition(pos, vp, sz, m = 8) {
                    if (!pos || typeof pos.left !== 'number' || typeof pos.top !== 'number' || Number.isNaN(pos.left) || Number.isNaN(pos.top)) return null;
                    const maxL = Math.max(m, vp.width - sz.width - m), maxT = Math.max(m, vp.height - sz.height - m);
                    return { left: Math.round(Math.min(maxL, Math.max(m, pos.left))), top: Math.round(Math.min(maxT, Math.max(m, pos.top))) };
                },
                computeDrawerAnchorRect(fabRect, drawerSize, viewport, gap = 10, margin = 10) {
                    const vw = Math.max(240, viewport.width || 1024), vh = Math.max(240, viewport.height || 768);
                    const rawW = drawerSize.width || 330, rawH = drawerSize.height || 380;
                    const width = Math.round(Math.min(rawW, vw - margin * 2));
                    const spaceAbove = Math.max(0, fabRect.top - margin - gap);
                    const spaceBelow = Math.max(0, vh - fabRect.bottom - margin - gap);
                    const placeAbove = spaceAbove >= Math.min(rawH, 260) || spaceAbove >= spaceBelow;
                    const maxHeight = Math.round(Math.max(160, Math.min(rawH, placeAbove ? spaceAbove : spaceBelow)));
                    const top = placeAbove
                        ? Math.round(Math.max(margin, fabRect.top - gap - maxHeight))
                        : Math.round(Math.min(vh - margin - maxHeight, fabRect.bottom + gap));
                    const center = fabRect.left + (fabRect.right - fabRect.left) / 2;
                    const prefL = center > vw / 2 ? fabRect.right - width : fabRect.left;
                    const left = Math.round(Math.min(Math.max(margin, vw - width - margin), Math.max(margin, prefL)));
                    return { left, top, width, maxHeight };
                },
                formatRobotToggleLabels(hidden) {
                    const h = Boolean(hidden);
                    return {
                        navLabel: h ? '🤖 إظهار الروبوت' : '🤖 إخفاء الروبوت',
                        profileLabel: h ? '🤖 إظهار المعلم المراقب' : '🤖 إخفاء المعلم المراقب',
                        showBtnAriaExpanded: h ? 'false' : 'true',
                        showBtnVisible: h
                    };
                }
            };
        }

        function positionBotDrawerNearFab() {
            try {
                const drawer = document.getElementById('botInspectorDrawer');
                const fab = document.getElementById('botFabBtn');
                if (!drawer || drawer.classList.contains('hidden') || !fab) return;
                const fabRect = fab.getBoundingClientRect();
                if (!fabRect.width || !fabRect.height) return;
                const vw = window.innerWidth, vh = window.innerHeight;
                if (vw <= 767) {
                    drawer.style.left = '';
                    drawer.style.top = '';
                    drawer.style.right = '';
                    drawer.style.bottom = '';
                    drawer.style.width = '';
                    drawer.style.maxHeight = '';
                    return;
                }
                const naturalH = Math.min(Math.max(drawer.scrollHeight || 360, 260), 460);
                const anchor = getBotToggleUtils().computeDrawerAnchorRect(
                    fabRect,
                    { width: 340, height: naturalH },
                    { width: vw, height: vh },
                    10,
                    10
                );
                drawer.style.left = anchor.left + 'px';
                drawer.style.top = anchor.top + 'px';
                drawer.style.right = 'auto';
                drawer.style.bottom = 'auto';
                drawer.style.width = anchor.width + 'px';
                drawer.style.maxHeight = anchor.maxHeight + 'px';
            } catch (_) {}
        }

        function getBotBottomInset() {
            return (typeof window !== 'undefined' && window.innerWidth <= 767) ? 84 : 8;
        }

        function clampBotIntoViewport() {
            try {
                const wrapper = document.getElementById('floatingBotWrapper');
                if (!wrapper || wrapper.classList.contains('hidden')) return;
                if (wrapper.offsetWidth <= 0 || wrapper.offsetHeight <= 0) return;
                if (!wrapper.style.left || wrapper.style.left === 'auto') return;
                const l = parseFloat(wrapper.style.left), t = parseFloat(wrapper.style.top);
                if (Number.isNaN(l) || Number.isNaN(t)) return;
                const safePos = getBotToggleUtils().computeSafePosition(
                    { left: l, top: t },
                    { width: window.innerWidth, height: window.innerHeight },
                    { width: wrapper.offsetWidth, height: wrapper.offsetHeight },
                    8,
                    getBotBottomInset()
                );
                if (!safePos) return;
                wrapper.style.left = safePos.left + 'px';
                wrapper.style.top = safePos.top + 'px';
                positionBotDrawerNearFab();
            } catch (_) {}
        }

        function applyBotVisibilityState() {
            const utils = getBotToggleUtils();
            const isHidden = Boolean(typeof botHiddenCompletely !== 'undefined' ? botHiddenCompletely : false);
            const labels = utils.formatRobotToggleLabels(isHidden);
            const w = document.getElementById('floatingBotWrapper');
            const showBtn = document.getElementById('botShowBtn');
            const hideBtn = document.getElementById('botHideX');
            const navBtn = document.getElementById('botVisibilityNavBtn');
            const profileBtn = document.getElementById('profileRobotToggleBtn');

            if (w) {
                w.classList.toggle('hidden', isHidden);
                w.setAttribute('aria-hidden', isHidden ? 'true' : 'false');
            }
            if (showBtn) {
                showBtn.classList.toggle('hidden', !labels.showBtnVisible);
                showBtn.setAttribute('aria-expanded', labels.showBtnAriaExpanded);
            }
            if (hideBtn) {
                hideBtn.setAttribute('aria-expanded', isHidden ? 'false' : 'true');
            }
            if (navBtn) navBtn.textContent = labels.navLabel;
            if (profileBtn) profileBtn.textContent = labels.profileLabel;
        }

        function toggleBotVisibility(forceHidden = null) {
            const utils = getBotToggleUtils();
            const curr = Boolean(typeof botHiddenCompletely !== 'undefined' ? botHiddenCompletely : false);
            botHiddenCompletely = utils.resolveNextVisibilityState(curr, typeof forceHidden === 'boolean' ? forceHidden : null);
            utils.safeWriteStorage(typeof localStorage !== 'undefined' ? localStorage : null, 'smartStudentBotHidden', botHiddenCompletely ? '1' : '0');
            if (botHiddenCompletely) toggleBotDrawer(false);
            applyBotVisibilityState();
            if (!botHiddenCompletely) clampBotIntoViewport();
        }

        function toggleBotQuietMode() {
            const utils = getBotToggleUtils();
            botQuietMode = !Boolean(typeof botQuietMode !== 'undefined' ? botQuietMode : false);
            utils.safeWriteStorage(typeof localStorage !== 'undefined' ? localStorage : null, 'smartStudentBotQuiet', botQuietMode ? '1' : '0');
            applyBotQuietVisual();
        }

        function applyBotQuietVisual() {
            const b = document.getElementById('botSpeechBubble');
            const q = document.getElementById('botQuietToggleBtn');
            if (b) b.classList.toggle('hidden', Boolean(botQuietMode));
            if (q) {
                q.textContent = botQuietMode ? '💬' : '🔕';
                q.title = botQuietMode ? 'إظهار التلميح السريع' : 'إخفاء التلميح السريع';
            }
        }

        function syncFloatingBotLayout() {
            try {
                applyBotVisibilityState();
                applyBotQuietVisual();
                clampBotIntoViewport();
            } catch (_) {}
        }

        function bindBotControlListeners() {
            const bindOnce = (id, fn) => {
                const el = document.getElementById(id);
                if (!el || el.dataset.botControlBound === '1') return;
                el.dataset.botControlBound = '1';
                el.addEventListener('click', (e) => {
                    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
                    fn(e);
                });
            };
            bindOnce('botHideX', () => toggleBotVisibility(true));
            bindOnce('botShowBtn', () => toggleBotVisibility(false));
            bindOnce('botDrawerCloseBtn', () => toggleBotDrawer(false));
            bindOnce('botQuietToggleBtn', () => toggleBotQuietMode());
            const bubble = document.getElementById('botSpeechBubble');
            if (bubble && bubble.dataset.botControlBound !== '1') {
                bubble.dataset.botControlBound = '1';
                bubble.addEventListener('click', () => toggleBotDrawer());
                bubble.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleBotDrawer();
                    }
                });
            }
        }

        function initFloatingBotWatcher() {
            const utils = getBotToggleUtils();
            bindBotControlListeners();
            const wrapper = document.getElementById('floatingBotWrapper');
            const fab = document.getElementById('botFabBtn');
            if (!wrapper || !fab) return;

            if (!fab.dataset.botInit) {
                fab.dataset.botInit = 'true';
                const storage = typeof localStorage !== 'undefined' ? localStorage : null;
                botQuietMode = utils.safeReadStorage(storage, 'smartStudentBotQuiet', '0') === '1';
                botHiddenCompletely = utils.safeReadStorage(storage, 'smartStudentBotHidden', '0') === '1';
                applyBotQuietVisual();
                applyBotVisibilityState();

                const savedPos = utils.safeParseJson(utils.safeReadStorage(storage, 'smartStudentBotPos', null), null);
                if (savedPos && typeof savedPos.left === 'number' && typeof savedPos.top === 'number' && !Number.isNaN(savedPos.left) && !Number.isNaN(savedPos.top)) {
                    const safePos = utils.computeSafePosition(savedPos, { width: window.innerWidth, height: window.innerHeight }, { width: 72, height: 72 }, 8, getBotBottomInset());
                    if (safePos) {
                        wrapper.style.left = safePos.left + 'px';
                        wrapper.style.top = safePos.top + 'px';
                        wrapper.style.bottom = 'auto';
                        wrapper.style.right = 'auto';
                        positionBotDrawerNearFab();
                    }
                }

                window.addEventListener('resize', clampBotIntoViewport);
                document.addEventListener('mousemove', function(e) {
                    const le = document.getElementById('botEyeLeft'), re = document.getElementById('botEyeRight');
                    if (!le || !re) return;
                    const r = fab.getBoundingClientRect();
                    if (!r.width || !r.height) return;
                    const ang = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
                    const dist = Math.min(2.6, Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) / 140);
                    const t = `translate(${Math.cos(ang) * dist}px, ${Math.sin(ang) * dist}px)`;
                    le.style.transform = t;
                    re.style.transform = t;
                });

                let dragInfo = null;
                let lastDragEndAt = 0;

                fab.addEventListener('pointerdown', function(e) {
                    if (e.button !== 0 && e.pointerType === 'mouse') return;
                    const r = wrapper.getBoundingClientRect();
                    dragInfo = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origLeft: r.left, origTop: r.top, moved: false };
                    try { if (typeof fab.setPointerCapture === 'function') fab.setPointerCapture(e.pointerId); } catch (_) {}
                });

                const handleDragMove = function(e) {
                    if (!dragInfo || dragInfo.pointerId !== e.pointerId) return;
                    const dx = e.clientX - dragInfo.startX, dy = e.clientY - dragInfo.startY;
                    if (Math.hypot(dx, dy) > 6) dragInfo.moved = true;
                    if (!dragInfo.moved) return;
                    const safePos = utils.computeSafePosition(
                        { left: dragInfo.origLeft + dx, top: dragInfo.origTop + dy },
                        { width: window.innerWidth, height: window.innerHeight },
                        { width: wrapper.offsetWidth || 72, height: wrapper.offsetHeight || 72 },
                        8,
                        getBotBottomInset()
                    );
                    if (safePos) {
                        wrapper.style.left = safePos.left + 'px';
                        wrapper.style.top = safePos.top + 'px';
                        wrapper.style.bottom = 'auto';
                        wrapper.style.right = 'auto';
                        positionBotDrawerNearFab();
                    }
                };

                const finishDrag = function(e) {
                    if (!dragInfo || (e.pointerId !== undefined && dragInfo.pointerId !== e.pointerId)) return;
                    try {
                        if (typeof fab.hasPointerCapture === 'function' && fab.hasPointerCapture(dragInfo.pointerId)) {
                            fab.releasePointerCapture(dragInfo.pointerId);
                        }
                    } catch (_) {}
                    if (dragInfo.moved) {
                        const r = wrapper.getBoundingClientRect();
                        utils.safeWriteStorage(storage, 'smartStudentBotPos', JSON.stringify({ left: Math.round(r.left), top: Math.round(r.top) }));
                        lastDragEndAt = Date.now();
                    }
                    dragInfo = null;
                };

                fab.addEventListener('pointermove', handleDragMove);
                window.addEventListener('pointermove', handleDragMove);
                fab.addEventListener('pointerup', finishDrag);
                fab.addEventListener('pointercancel', finishDrag);
                window.addEventListener('pointerup', finishDrag);
                window.addEventListener('pointercancel', finishDrag);

                fab.addEventListener('click', function() {
                    if (utils.shouldIgnoreClickAfterDrag(false, lastDragEndAt, Date.now(), 350)) return;
                    toggleBotDrawer();
                });

                const mc = document.getElementById('botMiniChat');
                if (mc && mc.children.length === 0) appendBotMiniMsg('المساعد الذكي 🤖', 'أهلاً! أنا جاهز لمساعدتك في القسم الحالي.', false);
                refreshBotLiveObservation('');
            } else {
                syncFloatingBotLayout();
            }
        }

        function getCurrentLiveContextSummary() {
            const sec = typeof activeSectionId !== 'undefined' ? activeSectionId : 'projects';
            const sub = typeof activeSubTabId !== 'undefined' ? activeSubTabId : 'calcGraph';
            const subLabels = {
                calcGraph: '🔢 الآلة الحاسبة والرسوم',
                notes: '📝 دفتر الملاحظات',
                workshop: '🛠️ ورشة المهام',
                img2vid: '🎬 تحويل الصور إلى فيديو',
                pdfTools: '📄 معالجات PDF'
            };
            const secLabels = {
                projects: '🚀 بناء المشاريع',
                exams: '📝 الاختبارات والتصحيح',
                aiAssistant: '🤖 المساعد الذكي',
                studyRoom: '👥 غرفة المذاكرة',
                messages: '💬 الرسائل الخاصة',
                groups: '👥 المجموعات الدراسية',
                sharing: '🤝 مجتمع المشاريع',
                battleArena: '⚔️ ساحة المعارك',
                arena2: '⚔️ ساحة المعارك',
                profile: '⚙️ الحساب والملف الشخصي'
            };
            if (sec === 'projects' && sub === 'notes') {
                const title = document.getElementById('activeNoteTitle')?.value.trim() || 'مستند جديد';
                return { windowName: '📝 دفتر الملاحظات', mood: '✍️', shortBubble: `دفتر الملاحظات: ${title}`, detail: `المستند الحالي: "${title}"` };
            }
            if (sec === 'projects') {
                const subTitle = subLabels[sub] || 'بناء المشاريع';
                return { windowName: subTitle, mood: '✨', shortBubble: subTitle, detail: `القسم الحالي: ${subTitle}` };
            }
            const secTitle = secLabels[sec] || 'مرساة طالب';
            return { windowName: secTitle, mood: '🤖', shortBubble: secTitle, detail: `القسم الحالي: ${secTitle}` };
        }

        function refreshBotLiveObservation() {
            try {
                const ctx = getCurrentLiveContextSummary();
                const b = document.getElementById('botSpeechBubble');
                const cb = document.getElementById('botLiveContextBox');
                if (b) b.textContent = ctx.shortBubble;
                if (cb) {
                    const safeDetail = typeof escapeHtml === 'function' ? escapeHtml(ctx.detail) : String(ctx.detail || '');
                    cb.innerHTML = `<strong style="color:var(--accent);">السياق الحالي:</strong><br>${safeDetail}`;
                }
            } catch (_) {}
        }

        function notifyWatcherActivity() { refreshBotLiveObservation(); }

        function toggleBotDrawer(forceState = null) {
            const d = document.getElementById('botInspectorDrawer');
            const fab = document.getElementById('botFabBtn');
            if (!d) return false;
            const utils = getBotToggleUtils();
            const open = utils.resolveNextDrawerState(d.classList.contains('hidden'), forceState);
            d.classList.toggle('hidden', !open);
            d.setAttribute('aria-hidden', open ? 'false' : 'true');
            if (fab) fab.setAttribute('aria-expanded', open ? 'true' : 'false');
            if (open) {
                try { refreshBotLiveObservation(); } catch (_) {}
                try { clampBotIntoViewport(); } catch (_) {}
                try { positionBotDrawerNearFab(); } catch (_) {}
            }
            return open;
        }

        function appendBotMiniMsg(sender, text, isUser) {
            const box = document.getElementById('botMiniChat');
            if (!box) return;
            const esc = typeof escapeHtml === 'function' ? escapeHtml : (v) => String(v || '');
            const div = document.createElement('div');
            div.style.padding = '7px 10px';
            div.style.borderRadius = '8px';
            div.style.fontSize = '12px';
            div.style.whiteSpace = 'pre-wrap';
            div.style.background = isUser ? 'var(--primary)' : 'var(--card-bg)';
            div.style.color = isUser ? '#fff' : '#0f172a';
            div.style.border = isUser ? 'none' : '1px solid var(--border)';
            div.innerHTML = `<strong style="font-size:10px;opacity:0.85;">${esc(sender)}:</strong><br>${esc(text)}`;
            box.appendChild(div);
            box.scrollTop = box.scrollHeight;
        }

        function analyzeCurrentActivityWithBot() {
            const ctx = getCurrentLiveContextSummary();
            lastBotInsight = `[${ctx.windowName}] ${ctx.detail}`;
            appendBotMiniMsg('المساعد الذكي 🤖', ctx.detail, false);
        }

        function sendBotMiniPrompt() {
            const inp = document.getElementById('botMiniInput'), text = (inp && inp.value) ? inp.value.trim() : '';
            if (!text) return;
            appendBotMiniMsg(typeof currentUser !== 'undefined' && currentUser ? currentUser.username : 'أنت', text, true);
            if (inp) inp.value = '';
            if (window.Platform && typeof window.Platform.askAi === 'function') {
                window.Platform.askAi(text, { taskProfile: 'teacher_assistant' })
                    .then(reply => {
                        lastBotInsight = reply;
                        appendBotMiniMsg('المساعد الذكي 🤖', reply, false);
                    })
                    .catch(err => {
                        appendBotMiniMsg('المساعد الذكي 🤖', (err && err.message) || 'تعذر الحصول على الرد الآن.', false);
                    });
            } else {
                const reply = 'أهلاً بك! تم استلام سؤالك وجاري المتابعة.';
                lastBotInsight = reply;
                setTimeout(() => appendBotMiniMsg('المساعد الذكي 🤖', reply, false), 250);
            }
        }

        function sendBotInsightToNote() {
            if (!lastBotInsight) analyzeCurrentActivityWithBot();
            if (typeof appendToActiveNote === 'function') {
                appendToActiveNote(`🤖 ملاحظة المساعد:\n${lastBotInsight}`);
            }
        }

        if (typeof window !== 'undefined') {
            window.initFloatingBotWatcher = initFloatingBotWatcher;
            window.toggleBotDrawer = toggleBotDrawer;
            window.toggleBotVisibility = toggleBotVisibility;
            window.toggleBotQuietMode = toggleBotQuietMode;
            window.syncFloatingBotLayout = syncFloatingBotLayout;
            window.sendBotMiniPrompt = sendBotMiniPrompt;
        }

        if (typeof document !== 'undefined') {
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', initFloatingBotWatcher);
            } else {
                initFloatingBotWatcher();
            }
        }

        /* ==================== التنقل ولوحة الأوامر ==================== */
        const navBtnMap = { projects: 'navProjects', battleArena: 'navBattleArena', sharing: 'navSharing', studyRoom: 'navStudyRoom', aiAssistant: 'navAiAssistant' };
        const subTabBtnMap = { calcGraph: 'subBtnCalc', notes: 'subBtnNotes', workshop: 'subBtnWorkshop', img2vid: 'subBtnImg2Vid', pdfTools: 'subBtnPdfTools' };
        function saveNavigationState() { localStorage.setItem('smartStudentNavState', JSON.stringify({ section: activeSectionId, subTab: activeSubTabId })); }
        function restoreLastNavigation() {
            if (window.innerWidth <= 767 && typeof window.openPlatformHub === 'function' && !window.__sspUserNavigated) {
                window.openPlatformHub();
                return;
            }
            const s = JSON.parse(localStorage.getItem('smartStudentNavState') || 'null'); if (!s || !s.section) return;
            showMainSection(s.section, document.getElementById(navBtnMap[s.section]));
            if (s.section === 'projects' && subTabBtnMap[s.subTab]) showSubTab(s.subTab, document.getElementById(subTabBtnMap[s.subTab]));
        }
        function updateMobileNavActive() {
            const hub = document.getElementById('appCategoryHub');
            const isHubVisible = !!(hub && !hub.classList.contains('hidden'));
            const hubMode = (hub && hub.dataset && hub.dataset.hubView) || 'home';
            document.querySelectorAll('#mobileBottomNav .mobile-nav-item').forEach(item => {
                const k = item.getAttribute('data-mnav');
                let isActive = false;
                if (isHubVisible) {
                    if (hubMode === 'account') isActive = (k === 'account');
                    else if (hubMode === 'learning' || hubMode === 'social' || hubMode === 'battles') isActive = (k === 'study');
                    else isActive = (k === 'home');
                } else if (activeSectionId === 'profile') {
                    isActive = (k === 'account');
                } else {
                    isActive = (k === 'study');
                }
                item.classList.toggle('active', isActive);
            });
        }
        window.updateMobileNavActive = updateMobileNavActive;
        function jumpToSection(sectionId, subTabId = null) { showMainSection(sectionId, document.getElementById(navBtnMap[sectionId])); if (sectionId === 'projects' && subTabId && subTabBtnMap[subTabId]) showSubTab(subTabId, document.getElementById(subTabBtnMap[subTabId])); window.scrollTo({ top: 0, behavior: 'smooth' }); }
        function showMainSection(sectionId, btnEl) {
            const wasInHub = document.body.classList.contains('in-hub-view') || document.body.classList.contains('in-hub-home');
            const prevSec = typeof activeSectionId !== 'undefined' ? activeSectionId : '';
            if (sectionId === 'aiAssistant' && prevSec !== 'aiAssistant') {
                window.__sspCameFromHub = wasInHub;
                window.__sspPrevSectionId = prevSec || '';
            }
            activeSectionId = sectionId;
            window.__sspUserNavigated = true;
            const hub = document.getElementById('appCategoryHub');
            if (hub) hub.classList.add('hidden');
            document.body.classList.remove('in-hub-view', 'in-hub-home');
            document.querySelectorAll('.main-section').forEach(sec => sec.classList.add('hidden'));
            const targetSec = document.getElementById('section-' + sectionId);
            if (targetSec) targetSec.classList.remove('hidden');

            const appScreen = document.getElementById('appScreen');
            if (sectionId === 'messages' || sectionId === 'groups') {
                document.body.classList.add('in-messenger-view');
                if (appScreen) appScreen.classList.add('in-messenger-view');
                const isRoomOpen = !!(targetSec && targetSec.classList.contains('chat-open'));
                document.body.classList.toggle('in-chat-room', isRoomOpen);
                if (appScreen) appScreen.classList.toggle('in-chat-room', isRoomOpen);
            } else {
                document.body.classList.remove('in-messenger-view', 'in-chat-room');
                if (appScreen) appScreen.classList.remove('in-messenger-view', 'in-chat-room');
            }
            document.body.classList.toggle('in-study-room', sectionId === 'studyRoom');
            if (appScreen) appScreen.classList.toggle('in-study-room', sectionId === 'studyRoom');
            document.body.classList.toggle('in-ai-view', sectionId === 'aiAssistant');
            if (appScreen) appScreen.classList.toggle('in-ai-view', sectionId === 'aiAssistant');
            document.body.classList.toggle('in-profile-view', sectionId === 'profile');

            document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
            if (btnEl) btnEl.classList.add('active');

            if (sectionId === 'sharing') {
                if (typeof syncSharedProjectsWithFreeDb === 'function') syncSharedProjectsWithFreeDb(false);
                if (typeof renderSharedProjects === 'function') renderSharedProjects();
            }
            if (sectionId === 'studyRoom' && typeof renderStudyRoomMembers === 'function') {
                renderStudyRoomMembers();
            }
            if (sectionId === 'battleArena') {
                if (typeof window.setupBattleTeams === 'function') window.setupBattleTeams();
                if (typeof window.syncAiOpponentUi === 'function') {
                    window.syncAiOpponentUi(window.activeAiOpponentId || (typeof activeAiOpponentId !== 'undefined' ? activeAiOpponentId : '#3109'));
                }
            }
            if (sectionId === 'aiAssistant') {
                if (typeof updateAiLibrariesBadge === 'function') updateAiLibrariesBadge();
                if (typeof window.syncAiSendButtonState === 'function') window.syncAiSendButtonState();
            }
            if (sectionId === 'projects' && activeSubTabId === 'calcGraph' && typeof mathChartInstance !== 'undefined' && mathChartInstance) {
                setTimeout(() => mathChartInstance.resize(), 40);
            }
            if (sectionId === 'projects' && activeSubTabId === 'notes') {
                if (typeof updateNotePageSizeLabel === 'function') updateNotePageSizeLabel();
                if (typeof noteViewMode !== 'undefined' && noteViewMode === 'preview' && typeof renderFormattedNotePreview === 'function') {
                    renderFormattedNotePreview();
                }
            }
            updateMobileNavActive();
            saveNavigationState();
            refreshBotLiveObservation('فتح القسم');
        }
        function showSubTab(tabId, btnEl) {
            activeSubTabId = tabId; document.querySelectorAll('.subtab-content').forEach(t => t.classList.add('hidden')); document.getElementById('subtab-' + tabId).classList.remove('hidden');
            document.querySelectorAll('.subnav-btn').forEach(b => b.classList.remove('active-sub')); if (btnEl) btnEl.classList.add('active-sub');
            if (tabId === 'calcGraph' && mathChartInstance) setTimeout(() => mathChartInstance.resize(), 40); if (tabId === 'notes') { updateNotePageSizeLabel(); if (noteViewMode === 'preview') renderFormattedNotePreview(); }
            updateMobileNavActive(); saveNavigationState(); refreshBotLiveObservation('تغيير التبويب');
        }

        const commandActions = [
            { title: '📲 تثبيت التطبيق على الجهاز', tag: 'PWA', keywords: 'تثبيت تحميل تطبيق هاتف', run: () => triggerPwaInstall() },
            { title: '🔢 الآلة الحاسبة والرسوم البيانية', tag: 'بناء مشاريع', keywords: 'الة حاسبة معدل منحنى', run: () => jumpToSection('projects', 'calcGraph') },
            { title: '📝 دفتر الملاحظات الذكي', tag: 'بناء مشاريع', keywords: 'ملاحظات ترجمة', run: () => jumpToSection('projects', 'notes') },
            { title: '🛠️ ورشة المهام اليومية', tag: 'بناء مشاريع', keywords: 'مهام بومودورو', run: () => jumpToSection('projects', 'workshop') },
            { title: '⚔️ ساحة المعارك', tag: 'قسم رئيسي', keywords: 'معركة battle', run: () => { jumpToSection('battleArena'); switchArenaMode('classic'); } },
            { title: '🧠 معركة AI ضد AI', tag: 'إجراء سريع', keywords: 'ذكاء اصطناعي ai', run: () => { jumpToSection('battleArena'); switchArenaMode('aiVsAi'); } },
            { title: '🌐 جسر دعوة وربط ID (مجاني)', tag: 'مشاركة', keywords: 'دعوة رابط id مجاني', run: () => openExternalBridgeModal() },
            { title: '🛡️ الخصوصية والقفل التلقائي', tag: 'أمان', keywords: 'خصوصية قفل تلقائي', run: () => openPrivacySecurityModal() },
            { title: '💾 نسخة احتياطية JSON', tag: 'أداة', keywords: 'نسخة احتياطية', run: () => openBackupModal() }
        ];
        function openCommandPalette() { const m = document.getElementById('commandPaletteModal'), i = document.getElementById('cmdSearchInput'); cmdSelectedIndex = 0; i.value = ''; m.classList.remove('hidden'); renderCommandList(); setTimeout(() => i.focus(), 30); }
        function closeCommandPalette() { document.getElementById('commandPaletteModal').classList.add('hidden'); }
        function getFilteredCommands() { const q = (document.getElementById('cmdSearchInput')?.value || '').trim().toLowerCase(); return !q ? commandActions : commandActions.filter(x => x.title.toLowerCase().includes(q) || x.keywords.toLowerCase().includes(q)); }
        function renderCommandList() {
            const listEl = document.getElementById('cmdResultsList'), items = getFilteredCommands();
            if (cmdSelectedIndex >= items.length) cmdSelectedIndex = 0; listEl.innerHTML = '';
            items.forEach((item, idx) => {
                const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'cmd-item-btn' + (idx === cmdSelectedIndex ? ' selected' : '');
                btn.innerHTML = `<span>${escapeHtml(item.title)}</span><span class="cmd-item-tag">${escapeHtml(item.tag)}</span>`;
                btn.onclick = () => { closeCommandPalette(); item.run(); }; listEl.appendChild(btn);
            });
        }
        function handleCommandKeyDown(e) {
            const items = getFilteredCommands();
            if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) { cmdSelectedIndex = (cmdSelectedIndex + 1) % items.length; renderCommandList(); } }
            else if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { cmdSelectedIndex = (cmdSelectedIndex - 1 + items.length) % items.length; renderCommandList(); } }
            else if (e.key === 'Enter') { e.preventDefault(); if (items[cmdSelectedIndex]) { const a = items[cmdSelectedIndex]; closeCommandPalette(); a.run(); } }
            else if (e.key === 'Escape') closeCommandPalette();
        }
        document.addEventListener('keydown', function(e) {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                if (!document.getElementById('appScreen').classList.contains('hidden') && !screenLocked) {
                    e.preventDefault(); const o = !document.getElementById('commandPaletteModal').classList.contains('hidden');
                    if (o) closeCommandPalette(); else openCommandPalette();
                }
            }
            if (e.key === 'Escape') {
                if (typeof isWordFullscreen !== 'undefined' && isWordFullscreen) { toggleWordFullscreen(false); }
                closeCommandPalette(); closeCreateBattleRoomModal(); closeAddCompetitorModal(); closeAddFriendModal();
                closeShareModal(); closeBackupModal(); closeGuideModal(); closePrivacySecurityModal();
                closeExternalBridgeModal(); toggleBotDrawer(false);
                const tm = document.getElementById('noteTranslateMenu'); if (tm) tm.style.display = 'none';
            }
        });

        /* ==================== إرسال للملاحظة ==================== */
        function appendToActiveNote(textToAppend, successMessage) {
            if (!notesList || !notesList.length) initNotes();
            let note = notesList.find(n => n.id === activeNoteId) || notesList[0];
            activeNoteId = note.id;
            const currentPlain = getEditorPlainText();
            const updatedPlain = currentPlain ? `${currentPlain}\n\n${textToAppend}` : textToAppend;
            const safeHtmlLine = `<p>${escapeHtml(textToAppend).replace(/\n/g, '<br>')}</p>`;
            note.htmlContent = (note.htmlContent && note.htmlContent.trim()) ? `${note.htmlContent}${safeHtmlLine}` : safeHtmlLine;
            note.content = updatedPlain;
            saveNotesToStorage();
            loadNoteIntoEditor(note);
            if (typeof refreshDocSwitcherIfOpen === 'function') refreshDocSwitcherIfOpen();
            showToast(successMessage || 'تم إرسال النص إلى ملاحظتك بنجاح 📝');
        }
        function sendCalcToNote() { const val = document.getElementById('calcScreen').value.trim(); if (!val) { showToast('لا توجد نتيجة لإرسالها', true); return; } appendToActiveNote(`🔢 نتيجة الآلة الحاسبة: ${val}`, 'تم إرسال النتيجة إلى ملاحظتك 📝'); }
        function sendFunctionToNote() {
            if (typeof window.captureAndSendGraphToNote === 'function') {
                return window.captureAndSendGraphToNote();
            }
            const expr = (document.getElementById('funcInput')?.value || '').trim();
            if (!expr) { showToast('أدخل دالة أولاً', true); return; }
            appendToActiveNote(`📈 دالة رياضية: f(x) = ${expr}`, 'تم إرسال المعادلة فقط — تعذر التقاط صورة المنحنى');
        }

        /* ==================== تهيئة عامة ==================== */
        function initWorkspaceData() {
            try {
                const savedGpa = JSON.parse(localStorage.getItem('smartStudentGpaItems') || 'null');
                gpaItems = Array.isArray(savedGpa) ? savedGpa : [];
            } catch (_) {
                gpaItems = [];
            }
            if (typeof renderGpaList === 'function') renderGpaList();
            if (typeof initNotes === 'function') initNotes();
            if (typeof initTasks === 'function') initTasks();
            if (typeof initSharedProjects === 'function') initSharedProjects();
            if (typeof initStudyRoom === 'function') initStudyRoom();

            if (typeof window.initAiAssistant === 'function') {
                window.initAiAssistant();
            } else {
                console.warn('Non-blocking init warning: initAiAssistant is not defined');
            }

            if (typeof window.loadOpponentRefsRegistry === 'function') window.loadOpponentRefsRegistry();
            if (typeof window.syncAiOpponentUi === 'function') {
                window.syncAiOpponentUi(window.activeAiOpponentId || (typeof activeAiOpponentId !== 'undefined' ? activeAiOpponentId : '#3109'));
            }
            if (typeof window.updateBattleRoomBanner === 'function') window.updateBattleRoomBanner();
            if (typeof window.setupBattleTeams === 'function') window.setupBattleTeams();
        }
        function escapeHtml(text) { if (!text) return ''; return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;'); }

        // Sign-in is handled only by Firebase Authentication (firebase-auth.js).
        // The old local login bootstrap is removed: it bypassed Firebase and left
        // currentUser without a uid, which breaks every database rule.
        window.addEventListener('DOMContentLoaded', () => {
            if (typeof initDynamicPwaManifest === 'function') initDynamicPwaManifest();
            try { localStorage.removeItem('smartStudentUser'); } catch (_) {}
        });
