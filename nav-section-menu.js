/* ==========================================================================
   nav-section-menu.js
   Single section-keyed configuration driving the context-aware circular "+"
   dropdown menu across all 4 main sections of Mirsat Talib.
   Strictly scopes each section's menu to ONLY its own sub-tabs/windows.
   ========================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.NavSectionMenu = factory();
    }
})(typeof window !== 'undefined' ? window : globalThis, function () {
    const SECTION_MENUS = Object.freeze({
        // 1A. Section: بناء مشاريع (#section-projects) — STRICTLY 5 windows
        projects: Object.freeze({
            title: 'بناء مشاريع',
            items: Object.freeze([
                Object.freeze({ id: 'calcGraph', label: 'الآلة والرسوم', icon: '🧮' }),
                Object.freeze({ id: 'notes', label: 'دفتر الملاحظات', icon: '📝' }),
                Object.freeze({ id: 'workshop', label: 'ورشة المهام', icon: '🛠️' }),
                Object.freeze({ id: 'img2vid', label: 'صور إلى فيديو', icon: '🎬' }),
                Object.freeze({ id: 'pdfTools', label: 'معالجات PDF', icon: '📄' })
            ])
        }),

        // 1B. Hub category: التعلّم والمشاريع
        learning: Object.freeze({
            title: 'التعلّم والمشاريع',
            items: Object.freeze([
                Object.freeze({ id: 'navProjects', label: 'بناء مشاريع', icon: '🚀' }),
                Object.freeze({ id: 'navExams', label: 'الاختبارات والتمارين', icon: '📝' }),
                Object.freeze({ id: 'navAiAssistant', label: 'المساعد الذكي AI', icon: '🤖' })
            ])
        }),

        // 1C. Sub-workspace: الاختبارات (#section-exams)
        exams: Object.freeze({
            title: 'الاختبارات والتمارين',
            items: Object.freeze([
                Object.freeze({ id: 'list', label: 'التمارين', icon: '📋' }),
                Object.freeze({ id: 'correct', label: 'تصحيح بالصور', icon: '📷' }),
                Object.freeze({ id: 'history', label: 'سجلّي', icon: '🕘' }),
                Object.freeze({ id: 'teacher', label: 'أستاذ وتصحيح', icon: '👨‍🏫', teacherOnly: true })
            ])
        }),

        // 2. Section: التواصل الاجتماعي والمذاكرة
        social: Object.freeze({
            title: 'المذاكرة والتواصل',
            items: Object.freeze([
                Object.freeze({ id: 'messages', label: 'المحادثات الخاصة', icon: '💬' }),
                Object.freeze({ id: 'groups', label: 'المجموعات الدراسية', icon: '👥' }),
                Object.freeze({ id: 'studyRoom', label: 'غرفة المذاكرة', icon: '🎙️' }),
                Object.freeze({ id: 'sharing', label: 'مشاركة المشاريع', icon: '🤝' })
            ])
        }),

        // 3. Section: ساحة المعارك
        battles: Object.freeze({
            title: 'ساحة المعارك',
            items: Object.freeze([
                Object.freeze({ id: 'create', label: 'إنشاء غرفة', icon: '⚔️' }),
                Object.freeze({ id: 'join', label: 'انضمام بالكود', icon: '🔑' }),
                Object.freeze({ id: 'invites', label: 'الدعوات', icon: '📩', badgeKey: 'battleInvites' })
            ])
        }),

        // 4. Section: الحساب والإعدادات
        account: Object.freeze({
            title: 'الحساب والإعدادات',
            items: Object.freeze([
                Object.freeze({ id: 'avatar', label: 'تغيير الأيقونة', icon: '🎭' }),
                Object.freeze({ id: 'lock', label: 'قفل الشاشة', icon: '🔒' }),
                Object.freeze({ id: 'backup', label: 'النسخ الاحتياطي', icon: '💾' }),
                Object.freeze({ id: 'privacy', label: 'الخصوصية والأمان', icon: '🛡️' }),
                Object.freeze({ id: 'guide', label: 'دليل الطالب', icon: '🧭' })
            ])
        })
    });

    function resolveSectionKey(state) {
        const s = state || {};
        if (s.hubVisible) {
            const hv = String(s.hubView || 'home');
            if (hv === 'learning' || hv === 'social' || hv === 'battles' || hv === 'account') {
                return hv;
            }
            return null;
        }
        const sec = String(s.activeSectionId || '');
        if (!sec || sec === 'aiAssistant') return null;
        if (sec === 'projects') return 'projects';
        if (sec === 'exams') return 'exams';
        if (sec === 'messages' || sec === 'groups' || sec === 'studyRoom' || sec === 'sharing') {
            return 'social';
        }
        if (sec === 'arena2' || sec === 'battleArena') {
            return s.inActiveBattleMatch ? null : 'battles';
        }
        if (sec === 'profile') return 'account';
        return null;
    }

    function getSectionMenuTitle(sectionKey) {
        const cfg = sectionKey && SECTION_MENUS[sectionKey];
        return cfg ? cfg.title : '';
    }

    function getSectionMenuItems(sectionKey, ctx) {
        const cfg = sectionKey && SECTION_MENUS[sectionKey];
        if (!cfg) return [];
        const options = ctx || {};
        return cfg.items
            .filter((item) => {
                if (item.teacherOnly && !options.isTeacherMode) return false;
                return true;
            })
            .map((item) => {
                const badgeCount = item.badgeKey && options.badges
                    ? Math.max(0, Number(options.badges[item.badgeKey]) || 0)
                    : 0;
                return {
                    id: item.id,
                    label: item.label,
                    icon: item.icon,
                    badgeKey: item.badgeKey || '',
                    badgeCount,
                    active: Boolean(options.activeId && options.activeId === item.id)
                };
            });
    }

    function resolveActiveItemId(sectionKey, state) {
        const s = state || {};
        if (sectionKey === 'projects') return String(s.activeSubTabId || 'calcGraph');
        if (sectionKey === 'exams') return String(s.activeExamView || 'list');
        if (sectionKey === 'social') {
            const sec = String(s.activeSectionId || '');
            if (sec === 'messages' || sec === 'groups' || sec === 'studyRoom' || sec === 'sharing') {
                return sec;
            }
            return '';
        }
        if (sectionKey === 'battles') {
            return s.hubVisible ? '' : String(s.activeBattleTab || 'create');
        }
        if (sectionKey === 'learning') return '';
        if (sectionKey === 'account') return '';
        return '';
    }

    function activeSectionWindows(state) {
        const s = state || {};
        const sectionKey = resolveSectionKey(s);
        if (!sectionKey) {
            return { sectionKey: null, title: '', activeId: '', windows: [] };
        }
        const activeId = resolveActiveItemId(sectionKey, s);
        const windows = getSectionMenuItems(sectionKey, {
            activeId,
            isTeacherMode: Boolean(s.isTeacherMode),
            badges: { battleInvites: Number(s.battleInvites) || 0 }
        });
        return {
            sectionKey,
            title: getSectionMenuTitle(sectionKey),
            activeId,
            windows
        };
    }

    return {
        SECTION_MENUS,
        resolveSectionKey,
        getSectionMenuTitle,
        getSectionMenuItems,
        resolveActiveItemId,
        activeSectionWindows
    };
});
