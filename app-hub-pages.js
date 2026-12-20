/* ==========================================================================
   app-hub-pages.js
   Mobile-first Entry/Home Hub & Category Pages:
   - Deep Royal Blue top banner (Home + live Bell actions, title, subtitle, search)
   - Quick-access action pills row (Projects, Tests, AI Tools, Battles)
   - Clean feature cards stack (Learning, Social & Study, Calculator & Graphs, Battles)
   - Live search across platform tools + 3-tab dark-navy mobile bottom nav sync
   ========================================================================== */
(function () {
    const HUB_CARDS = [
        {
            id: 'learning',
            title: 'التعلّم',
            desc: 'بناء المشاريع، الاختبارات، التمارين المصححة والمساعد الذكي',
            badge: '3 أدوات متاحة',
            tone: 'blue',
            keywords: 'تعلم مشاريع اختبارات تمارين ذكاء اصطناعي ملاحظات pdf',
            action: () => openCategory('learning'),
            svg: `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <rect x="10" y="28" width="44" height="24" rx="5" fill="#DBEAFE" stroke="#2563EB" stroke-width="2.2"/>
                <path d="M32 30V51" stroke="#2563EB" stroke-width="2" stroke-linecap="round"/>
                <path d="M17 36H26M17 42H25M38 36H47M38 42H45" stroke="#3B82F6" stroke-width="2" stroke-linecap="round"/>
                <path d="M32 10L54 19L32 28L10 19L32 10Z" fill="#1D4ED8" stroke="#1E3A8A" stroke-width="2" stroke-linejoin="round"/>
                <path d="M49 21.5V31" stroke="#F59E0B" stroke-width="2.5" stroke-linecap="round"/>
                <circle cx="49" cy="32.5" r="2.5" fill="#F59E0B"/>
            </svg>`
        },
        {
            id: 'social',
            title: 'المذاكرة والتواصل',
            desc: 'غرفة المذاكرة الصوتية، المحادثات الخاصة، المجموعات ومشاركة المشاريع',
            badge: '5 أدوات متاحة',
            tone: 'green',
            keywords: 'مذاكرة تواصل اجتماعي غرف صوتية محادثات رسائل خاصة مجموعات مشاريع اصدقاء',
            action: () => openCategory('social'),
            svg: `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <rect x="10" y="13" width="30" height="22" rx="7" fill="#D1FAE5" stroke="#059669" stroke-width="2.2"/>
                <path d="M16 35L13 42L22 35" fill="#D1FAE5" stroke="#059669" stroke-width="2.2" stroke-linejoin="round"/>
                <path d="M17 22H32M17 27H27" stroke="#047857" stroke-width="2.2" stroke-linecap="round"/>
                <rect x="25" y="29" width="29" height="20" rx="7" fill="#10B981" stroke="#047857" stroke-width="2"/>
                <path d="M48 49L51 55L42 49" fill="#10B981" stroke="#047857" stroke-width="2" stroke-linejoin="round"/>
                <circle cx="34" cy="39" r="2" fill="#FFFFFF"/>
                <circle cx="40" cy="39" r="2" fill="#FFFFFF"/>
                <circle cx="46" cy="39" r="2" fill="#FFFFFF"/>
            </svg>`
        },
        {
            id: 'calcGraphs',
            title: 'الحاسبة والرسوم البيانية',
            desc: 'آلة حاسبة علمية متقدمة، رسم الدوال وحساب المعدل الفصلي',
            badge: 'أدوات الرياضيات',
            tone: 'amber',
            keywords: 'حاسبة علمية رسوم بيانية دوال رياضيات معدل فصلي معادلات',
            action: () => openCalcGraphs(),
            svg: `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <rect x="13" y="9" width="38" height="46" rx="7" fill="#FEF3C7" stroke="#D97706" stroke-width="2.2"/>
                <rect x="19" y="15" width="26" height="14" rx="3.5" fill="#FFFFFF" stroke="#F59E0B" stroke-width="1.8"/>
                <path d="M21 25C24.5 18 28.5 18 32 22C35.5 26 39.5 26 43 19" stroke="#2563EB" stroke-width="2.2" stroke-linecap="round"/>
                <rect x="19" y="34" width="6.5" height="5.5" rx="1.8" fill="#F59E0B"/>
                <rect x="28.75" y="34" width="6.5" height="5.5" rx="1.8" fill="#F59E0B"/>
                <rect x="38.5" y="34" width="6.5" height="5.5" rx="1.8" fill="#2563EB"/>
                <rect x="19" y="43" width="6.5" height="5.5" rx="1.8" fill="#F59E0B"/>
                <rect x="28.75" y="43" width="6.5" height="5.5" rx="1.8" fill="#F59E0B"/>
                <rect x="38.5" y="43" width="6.5" height="5.5" rx="1.8" fill="#2563EB"/>
            </svg>`
        },
        {
            id: 'battles',
            title: 'ساحة المعارك والتحديات',
            desc: 'معارك الأسئلة 1v1 والفرق حتى 4v4 في الرياضيات والبرمجة',
            badge: 'تحدي مباشر',
            tone: 'purple',
            keywords: 'معارك تحديات اسئلة منافسة برمجة متصدرين',
            action: () => openCategory('battles'),
            svg: `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <path d="M21 14H43V26C43 32.5 38 38 32 38C26 38 21 32.5 21 26V14Z" fill="#EDE9FE" stroke="#7C3AED" stroke-width="2.2"/>
                <path d="M21 18H14C14 25 17 28 21 28M43 18H50C50 25 47 28 43 28" stroke="#7C3AED" stroke-width="2.2" stroke-linecap="round"/>
                <path d="M32 38V47M24 50H40" stroke="#6D28D9" stroke-width="2.4" stroke-linecap="round"/>
                <path d="M32 19L34 23.5L38.8 24L35.2 27.2L36.2 32L32 29.5L27.8 32L28.8 27.2L25.2 24L30 23.5L32 19Z" fill="#F59E0B"/>
            </svg>`
        }
    ];

    const CATEGORIES = [
        {
            id: 'learning',
            title: 'التعلّم والمشاريع',
            desc: 'بناء المشاريع والاختبارات والذكاء الاصطناعي',
            accent: '#2563eb',
            items: [
                { id: 'navProjects', label: 'بناء مشاريع', icon: '🚀', desc: 'الحاسبة، دفتر الملاحظات، الورشة والفيديوهات' },
                { id: 'navExams', label: 'الاختبارات والتمارين', icon: '📝', desc: 'حل وتصحيح التمارين والامتحانات بالذكاء الاصطناعي' },
                { id: 'navAiAssistant', label: 'المساعد الذكي AI', icon: '🤖', desc: 'المساعد الذكي للدراسة والإجابة عن الأسئلة' }
            ]
        },
        {
            id: 'social',
            title: 'التواصل الاجتماعي والمذاكرة',
            desc: 'غرفة المذاكرة الصوتية، المحادثات الخاصة، المجموعات ومشاركة المشاريع',
            accent: '#059669',
            items: [
                { id: 'navMessages', label: 'المحادثات الخاصة', icon: '💬', desc: 'مراسلة الأصدقاء بالـ ID والصور' },
                { id: 'navGroups', label: 'المجموعات الدراسية', icon: '👥', desc: 'مجموعات مذاكرة مشتركة' },
                { id: 'navStudyRoom', label: 'غرفة المذاكرة الصوتية', icon: '🎙️', desc: 'تواصل صوتي ومشاركة السبورة' },
                { id: 'navSocial', label: 'المحادثات والمذاكرة', icon: '🗨️', desc: 'الانتقال السريع بين الأصدقاء والمجموعات وغرفة المذاكرة' },
                { id: 'navSharing', label: 'مشاركة المشاريع', icon: '🤝', desc: 'نشر واستعراض مشاريع البرمجة والعلوم' }
            ]
        },
        {
            id: 'battles',
            title: 'ساحة المعارك والتحديات',
            desc: 'معارك الأسئلة الفردية والثنائية (1v1 إلى 4v4) في البرمجة والرياضيات',
            accent: '#7c3aed',
            items: [
                { id: 'navBattleArena', label: 'ساحة المعارك التعليمية', icon: '⚔️', desc: 'تحديات فورية، غرف معركة وجداول المتصدرين' }
            ]
        },
        {
            id: 'account',
            title: 'إعدادات الحساب والأمان',
            desc: 'الملف الشخصي والأمان وإعدادات المنصة',
            accent: '#d97706',
            items: [
                { id: 'navProfile', label: 'الملف الشخصي والإعدادات', icon: '👤', desc: 'إدارة الحساب، المعلم، القفل والأمان في صفحة واحدة' }
            ]
        }
    ];

    const QUICK_PILLS = [
        {
            id: 'projects',
            label: 'المشاريع',
            icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>'
        },
        {
            id: 'exams',
            label: 'الاختبارات',
            icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 14l2 2 4-4"/></svg>'
        },
        {
            id: 'aiAssistant',
            label: 'أدوات الذكاء',
            icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/></svg>'
        },
        {
            id: 'battleArena',
            label: 'المعارك',
            icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/></svg>'
        }
    ];

    const SEARCHABLE_TOOLS = [
        { title: 'الآلة الحاسبة والرسوم البيانية', desc: 'حساب الدوال والمعادلات والمعدل', icon: '🧮', keywords: 'آلة حاسبة رسوم دوال معدل رياضيات', run: () => openCalcGraphs() },
        { title: 'دفتر الملاحظات الذكي', desc: 'كتابة ملاحظات A4، جداول، KaTeX وتصدير PDF', icon: '📝', keywords: 'دفتر ملاحظات كتابة جدول pdf word', run: () => activateSubTab('notes') },
        { title: 'الاختبارات والتمارين', desc: 'تمارين تفاعلية وتصحيح بالصور', icon: '📋', keywords: 'اختبارات تمارين تصحيح صور استاذ', run: () => quickJump('exams') },
        { title: 'أدوات الذكاء الاصطناعي', desc: 'المساعد الذكي والملخصات الدراسية', icon: '🤖', keywords: 'ذكاء اصطناعي مساعد تلخيص شرح ai', run: () => quickJump('aiAssistant') },
        { title: 'غرفة المذاكرة الصوتية', desc: 'مذاكرة جماعية، بومودورو وسبورة', icon: '🎙️', keywords: 'غرفة مذاكرة صوتية بومودورو سبورة', run: () => activateHubItem('navStudyRoom') },
        { title: 'المجموعات الدراسية', desc: 'مجموعات الدراسة والمناقشة', icon: '👥', keywords: 'غروبات مجموعات جروب دراسة', run: () => activateHubItem('navGroups') },
        { title: 'المحادثات الخاصة', desc: 'مراسلة الزملاء بالـ ID', icon: '💬', keywords: 'رسائل خاصة محادثات اصدقاء id', run: () => activateHubItem('navMessages') },
        { title: 'مشاركة المشاريع', desc: 'استعراض ونشر المشاريع', icon: '🤝', keywords: 'مشاركة مشاريع برمجة علوم', run: () => activateHubItem('navSharing') },
        { title: 'ساحة المعارك التعليمية', desc: 'منافسات 1v1 حتى 4v4', icon: '⚔️', keywords: 'معارك تحدي مسابقة أسئلة', run: () => quickJump('battleArena') },
        { title: 'ورشة المهام ومعالجات PDF', desc: 'إدارة المهام، دمج وتقسيم PDF', icon: '🛠️', keywords: 'ورشة مهام pdf دمج تحويل', run: () => activateSubTab('pdfTools') },
        { title: 'الملف الشخصي وإعدادات الحساب', desc: 'الاسم، الـ ID، القفل والنسخ الاحتياطي', icon: '👤', keywords: 'ملف شخصي حساب أمان قفل نسخة احتياطية', run: () => openCategory('account') }
    ];

    let activeQuickPill = 'projects';
    let currentSearchQuery = '';

    function escHtml(s) {
        return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function ensureHubContainer() {
        const area = document.querySelector('.main-area');
        if (!area) return null;
        let hub = document.getElementById('appCategoryHub');
        if (!hub) {
            hub = document.createElement('div');
            hub.id = 'appCategoryHub';
            hub.className = 'app-category-hub hidden';
            area.appendChild(hub);
        }
        return hub;
    }

    function syncBodyHubClasses(viewMode) {
        const hub = ensureHubContainer();
        const isOpen = !!(hub && !hub.classList.contains('hidden'));
        if (hub) hub.dataset.hubView = viewMode || 'home';
        document.body.classList.toggle('in-hub-view', isOpen);
        document.body.classList.toggle('in-hub-home', isOpen && viewMode === 'home');
        if (isOpen) {
            const titleEl = document.getElementById('workspaceActiveTitle');
            if (titleEl) {
                const cat = viewMode && viewMode !== 'home' ? CATEGORIES.find(c => c.id === viewMode) : null;
                titleEl.textContent = cat ? cat.title : 'الرئيسية';
            }
        }
        if (typeof window.updateMobileNavActive === 'function') {
            window.updateMobileNavActive();
        }
    }

    function syncHubBellBadge() {
        const badge = document.getElementById('hubBellBadge');
        if (!badge) return;
        let count = 0;
        if (window.BellNotifications && typeof window.BellNotifications.getUnreadCount === 'function') {
            count = Number(window.BellNotifications.getUnreadCount()) || 0;
        } else {
            const invCount = document.getElementById('invCount');
            count = invCount ? (parseInt(invCount.textContent, 10) || 0) : 0;
        }
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.classList.toggle('hidden', count <= 0);
    }

    function toggleNotifications(e) {
        if (e && e.stopPropagation) e.stopPropagation();
        if (window.BellNotifications && typeof window.BellNotifications.toggle === 'function') {
            const panel = document.getElementById('invPanel');
            const isCurrentlyOpen = !!(panel && !panel.classList.contains('hidden'));
            window.BellNotifications.toggle(!isCurrentlyOpen);
            return;
        }
        const bell = document.getElementById('invBell');
        if (bell) bell.click();
    }

    function renderCardHtml(card) {
        return `
            <button type="button" class="hub-feature-card" data-hub-card="${card.id}" aria-label="${escHtml(card.title)}">
                <div class="hub-feature-body">
                    <h3 class="hub-feature-title">${escHtml(card.title)}</h3>
                    <p class="hub-feature-desc">${escHtml(card.desc)}</p>
                    <span class="hub-feature-pill is-${card.tone}">${escHtml(card.badge)}</span>
                </div>
                <div class="hub-feature-illustration is-${card.tone}">
                    ${card.svg}
                </div>
            </button>
        `;
    }

    function renderSearchResultsAndCards() {
        const listEl = document.getElementById('hubFeatureList');
        const resultsEl = document.getElementById('hubSearchResults');
        const clearBtn = document.getElementById('hubSearchClearBtn');
        const q = currentSearchQuery.trim().toLowerCase();

        if (clearBtn) clearBtn.classList.toggle('hidden', !q);

        if (!q) {
            if (resultsEl) {
                resultsEl.classList.add('hidden');
                resultsEl.innerHTML = '';
            }
            if (listEl) {
                listEl.innerHTML = HUB_CARDS.map(renderCardHtml).join('');
                bindFeatureCardClicks(listEl);
            }
            return;
        }

        const matchedCards = HUB_CARDS.filter(c =>
            (c.title + ' ' + c.desc + ' ' + c.keywords).toLowerCase().includes(q)
        );
        const matchedTools = SEARCHABLE_TOOLS.filter(t =>
            (t.title + ' ' + t.desc + ' ' + t.keywords).toLowerCase().includes(q)
        );

        if (listEl) {
            listEl.innerHTML = matchedCards.map(renderCardHtml).join('');
            bindFeatureCardClicks(listEl);
        }

        if (resultsEl) {
            resultsEl.classList.remove('hidden');
            if (!matchedTools.length && !matchedCards.length) {
                resultsEl.innerHTML = `
                    <div class="hub-empty-search">
                        <span>لم يتم العثور على نتائج مطابقة لـ «${escHtml(currentSearchQuery.trim())}»</span>
                        <button type="button" class="hub-reset-search-btn" onclick="window.AppHub.clearSearch()">عرض جميع الأقسام</button>
                    </div>
                `;
            } else if (matchedTools.length) {
                resultsEl.innerHTML = `
                    <div class="hub-search-hits-title">أدوات ونتائج مطابقة (${matchedTools.length})</div>
                    <div class="hub-search-hits-list">
                        ${matchedTools.map((t, idx) => `
                            <button type="button" class="hub-search-hit" data-tool-idx="${idx}">
                                <span class="hub-hit-icon" aria-hidden="true">${t.icon}</span>
                                <span class="hub-hit-text">
                                    <strong>${escHtml(t.title)}</strong>
                                    <small>${escHtml(t.desc)}</small>
                                </span>
                                <span class="hub-hit-arrow" aria-hidden="true">←</span>
                            </button>
                        `).join('')}
                    </div>
                `;
                resultsEl.querySelectorAll('.hub-search-hit').forEach(btn => {
                    const idx = Number(btn.getAttribute('data-tool-idx'));
                    const tool = matchedTools[idx];
                    if (tool) btn.onclick = () => tool.run();
                });
            } else {
                resultsEl.classList.add('hidden');
                resultsEl.innerHTML = '';
            }
        }
    }

    function bindFeatureCardClicks(container) {
        if (!container) return;
        container.querySelectorAll('.hub-feature-card').forEach(el => {
            const id = el.getAttribute('data-hub-card');
            const card = HUB_CARDS.find(c => c.id === id);
            if (card) el.onclick = () => card.action();
        });
    }

    function renderMainHubCards() {
        const hub = ensureHubContainer();
        if (!hub) return;
        const isOpen = !hub.classList.contains('hidden');

        hub.innerHTML = `
            <header class="hub-royal-banner">
                <div class="hub-banner-actions">
                    <button type="button" class="hub-banner-pill-btn" onclick="openPlatformHub()">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/></svg>
                        <span>الرئيسية</span>
                    </button>
                    <button type="button" id="hubBellBtn" class="hub-banner-pill-btn hub-bell-btn" onclick="window.AppHub.toggleNotifications(event)" aria-label="الإشعارات والدعوات" title="الإشعارات والدعوات">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
                        <span id="hubBellBadge" class="hub-bell-badge hidden">0</span>
                    </button>
                </div>

                <div class="hub-banner-copy">
                    <h1 class="hub-banner-title">مرساة طالب</h1>
                    <p class="hub-banner-subtitle">اختر مسارك الدراسي للوصول السريع إلى التمارين، المشاريع، المذاكرة الجماعية أو أدوات الحساب.</p>
                </div>

                <div class="hub-banner-search">
                    <svg class="hub-search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7.5"/><line x1="20" y1="20" x2="16.4" y2="16.4"/></svg>
                    <input type="search" id="hubSearchInput" value="${escHtml(currentSearchQuery)}"
                           placeholder="ابحث في التمارين، الأدوات أو المجموعات..."
                           aria-label="ابحث في التمارين، الأدوات أو المجموعات"
                           oninput="window.AppHub.onSearchInput(this.value)">
                    <button type="button" id="hubSearchClearBtn" class="hub-search-clear ${currentSearchQuery ? '' : 'hidden'}" aria-label="مسح البحث" onclick="window.AppHub.clearSearch()">✕</button>
                </div>
            </header>

            <div class="hub-home-body">
                <div class="hub-quick-pills" role="navigation" aria-label="اختصارات الأقسام">
                    ${QUICK_PILLS.map(p => `
                        <button type="button" class="hub-quick-pill ${activeQuickPill === p.id ? 'is-active' : ''}" data-qpill="${p.id}" onclick="window.AppHub.quickJump('${p.id}')">
                            ${p.icon}
                            <span>${escHtml(p.label)}</span>
                        </button>
                    `).join('')}
                </div>

                <div id="hubSearchResults" class="hub-search-results hidden"></div>

                <div id="hubFeatureList" class="hub-feature-list"></div>
            </div>
        `;

        renderSearchResultsAndCards();
        syncHubBellBadge();
        if (isOpen) syncBodyHubClasses('home');
    }

    function openCategory(catId) {
        if (catId === 'account' && typeof window.openProfileWindow === 'function') {
            window.openProfileWindow();
            return;
        }
        if (catId === 'social') {
            const hub = ensureHubContainer();
            if (hub) hub.classList.add('hidden');
            document.body.classList.remove('in-hub-view', 'in-hub-home');
            window.__sspUserNavigated = true;
            if (typeof window.openPrivateMessages === 'function') {
                window.openPrivateMessages(document.getElementById('navSocial'));
            } else {
                activateHubItem('navSocial');
            }
            if (typeof window.updateMobileNavActive === 'function') {
                window.updateMobileNavActive();
            }
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        if (catId === 'battles') {
            const hub = ensureHubContainer();
            if (hub) hub.classList.add('hidden');
            document.body.classList.remove('in-hub-view', 'in-hub-home');
            window.__sspUserNavigated = true;
            if (typeof window.openArenaV2 === 'function') {
                window.openArenaV2(document.getElementById('navBattleArena'));
            } else {
                activateHubItem('navBattleArena');
            }
            if (typeof window.updateMobileNavActive === 'function') {
                window.updateMobileNavActive();
            }
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        const cat = CATEGORIES.find(c => c.id === catId);
        const hub = ensureHubContainer();
        if (!cat || !hub) return;

        window.__sspUserNavigated = true;
        document.body.classList.remove('in-messenger-view', 'in-chat-room', 'in-study-room', 'in-profile-view');
        document.getElementById('appScreen')?.classList.remove('in-messenger-view', 'in-chat-room', 'in-study-room');
        document.querySelectorAll('.main-section').forEach(s => s.classList.add('hidden'));
        hub.classList.remove('hidden');

        hub.innerHTML = `
            <div class="hub-subview-shell">
                <div class="hub-subview-header">
                    <button type="button" class="hub-back-btn" onclick="window.AppHub.backToHub()">→ الرئيسية</button>
                    <div class="hub-subview-title-wrap">
                        <h2>${escHtml(cat.title)}</h2>
                        <p>${escHtml(cat.desc)}</p>
                    </div>
                </div>
                <div class="hub-subview-grid">
                    ${cat.items.map(item => `
                        <button type="button" class="hub-sub-item-card" aria-label="${escHtml(item.label)}"
                                onclick="window.AppHub.activateHubItem('${item.id}')">
                            <div class="hub-sub-icon" style="background: ${cat.accent}16; color: ${cat.accent};" aria-hidden="true">${item.icon}</div>
                            <div class="hub-sub-text">
                                <h4>${escHtml(item.label)}</h4>
                                <p>${escHtml(item.desc)}</p>
                            </div>
                            <span class="hub-sub-arrow" aria-hidden="true">←</span>
                        </button>
                    `).join('')}
                </div>
            </div>
        `;
        syncBodyHubClasses(catId);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function backToHub() {
        const hub = ensureHubContainer();
        if (hub) hub.classList.remove('hidden');
        renderMainHubCards();
        syncBodyHubClasses('home');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function activateSubTab(tabId) {
        const hub = ensureHubContainer();
        if (hub) hub.classList.add('hidden');
        document.body.classList.remove('in-hub-view', 'in-hub-home');
        window.__sspUserNavigated = true;
        if (typeof jumpToSection === 'function') {
            jumpToSection('projects', tabId);
        } else {
            activateHubItem('navProjects');
        }
    }

    function openCalcGraphs() {
        activateSubTab('calcGraph');
    }

    function quickJump(id) {
        activeQuickPill = id;
        if (id === 'exams') {
            activateHubItem('navExams');
        } else if (id === 'aiAssistant') {
            activateHubItem('navAiAssistant');
        } else if (id === 'battleArena') {
            activateHubItem('navBattleArena');
        } else {
            activateHubItem('navProjects');
        }
    }

    function openStudyMode() {
        openCategory('learning');
    }

    function onSearchInput(val) {
        currentSearchQuery = String(val || '');
        renderSearchResultsAndCards();
    }

    function clearSearch() {
        currentSearchQuery = '';
        const inp = document.getElementById('hubSearchInput');
        if (inp) {
            inp.value = '';
            inp.focus();
        }
        renderSearchResultsAndCards();
    }

    function activateHubItem(itemId) {
        const hub = ensureHubContainer();
        if (hub) hub.classList.add('hidden');
        document.body.classList.remove('in-hub-view', 'in-hub-home');
        window.__sspUserNavigated = true;

        if (itemId === 'lockScreenNow' && typeof lockScreenNow === 'function') {
            lockScreenNow();
            return;
        }
        if (itemId === 'openBackupModal' && typeof openBackupModal === 'function') {
            openBackupModal();
            return;
        }
        if (itemId === 'openGuideModal' && typeof openGuideModal === 'function') {
            openGuideModal();
            return;
        }
        if (itemId === 'openPrivacySecurityModal' && typeof openPrivacySecurityModal === 'function') {
            openPrivacySecurityModal();
            return;
        }
        if (itemId === 'botVisibilityNavBtn' && typeof toggleBotVisibility === 'function') {
            toggleBotVisibility();
            return;
        }

        const el = document.getElementById(itemId);
        if (el) {
            el.click();
        } else {
            const btn = [...document.querySelectorAll('.nav-btn, .subnav-btn')]
                .find(b => b.id === itemId || (b.getAttribute('onclick') && b.getAttribute('onclick').includes(itemId)));
            if (btn) btn.click();
        }
        if (typeof window.updateMobileNavActive === 'function') {
            window.updateMobileNavActive();
        }
    }

    function removeLegacySidebarHubBtn() {
        const legacy = document.getElementById('sidebarHubBtn');
        if (legacy && legacy.parentNode) legacy.parentNode.removeChild(legacy);
    }

    window.openPlatformHub = function () {
        document.body.classList.remove('in-messenger-view', 'in-chat-room', 'in-study-room', 'in-profile-view');
        document.getElementById('appScreen')?.classList.remove('in-messenger-view', 'in-chat-room', 'in-study-room');
        document.querySelectorAll('.main-section').forEach(s => s.classList.add('hidden'));
        const hub = ensureHubContainer();
        if (hub) {
            hub.classList.remove('hidden');
            renderMainHubCards();
            syncBodyHubClasses('home');
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (typeof showMainSection === 'function') {
            showMainSection('projects');
        }
    };

    window.AppHub = {
        openCategory,
        backToHub,
        activateHubItem,
        renderMainHubCards,
        quickJump,
        openCalcGraphs,
        openStudyMode,
        toggleNotifications,
        onSearchInput,
        clearSearch
    };

    let mobileLandingApplied = false;
    function maybeOpenMobileHomeOnEntry() {
        if (mobileLandingApplied || window.innerWidth > 767) return;
        const appScreen = document.getElementById('appScreen');
        if (!appScreen || appScreen.classList.contains('hidden')) return;
        mobileLandingApplied = true;
        setTimeout(() => {
            window.openPlatformHub();
        }, 90);
    }

    function init() {
        removeLegacySidebarHubBtn();
        renderMainHubCards();
        window.addEventListener('ssp:notifications-updated', syncHubBellBadge);

        const appScreen = document.getElementById('appScreen');
        if (appScreen) {
            new MutationObserver(() => maybeOpenMobileHomeOnEntry())
                .observe(appScreen, { attributes: true, attributeFilter: ['class'] });
            maybeOpenMobileHomeOnEntry();
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
