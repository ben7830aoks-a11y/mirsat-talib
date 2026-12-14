/* ==========================================================================
   profile.js
   Unified Profile & Account Settings Hub:
   - Tapping the profile icon opens this clean unified account view/sheet.
   - All settings and controls available inline as direct buttons and toggles:
     * Profile & Stats (edit name, ID, points, avatars)
     * Show/Hide Teacher Robot (direct toggle)
     * Quick Screen Lock & PIN controls
     * Backup & Restore (.json)
     * Quick Student Guide
     * Privacy & Security (auto-lock and protection)
   ========================================================================== */
(function () {
    const AVATARS = ['🎓', '📚', '🧠', '🔬', '💻', '📐', '🎨', '🚀', '🦉', '🌟', '🏆', '🧑‍🏫'];
    const LANG_KEY = 'ssp_lang';
    let chosenAvatar = null;

    const $ = (id) => document.getElementById(id);
    const status = (msg, isError) => {
        const el = $('profileStatus');
        if (!el) return;
        el.textContent = msg || '';
        el.style.color = isError ? '#ef4444' : '#10b981';
    };
    const uid = () => (window.getCurrentUid ? window.getCurrentUid() : '');
    const db = () => (typeof firebase !== 'undefined' && firebase.apps.length ? firebase.database() : null);

    function renderAvatarGrid(selected) {
        const grid = $('profileAvatarGrid');
        if (!grid) return;
        grid.innerHTML = '';
        AVATARS.forEach(a => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'profile-avatar-choice' + (a === selected ? ' selected' : '');
            b.textContent = a;
            b.onclick = () => { chosenAvatar = a; renderAvatarGrid(a); };
            grid.appendChild(b);
        });
    }

    function applyAvatarToSidebar(a) {
        const el = document.getElementById('navAvatar') || document.getElementById('profileAvatarView');
        if (el) el.textContent = a;
        const view = $('profileAvatarView');
        if (view) view.textContent = a;
        const bannerAvatar = $('bannerProfileAvatar');
        if (bannerAvatar) bannerAvatar.textContent = a;
    }

    async function loadProfile() {
        try {
            const u = window.currentUser || {};
            const name = u.username || $('navUsername')?.textContent || 'طالب';
            const studentId = u.id || localStorage.getItem('ssp_ff_player_id') || '1001';

            if ($('profileName')) $('profileName').textContent = name;
            if ($('profileIdLine')) $('profileIdLine').textContent = 'ID: #' + studentId;
            if ($('profilePointsBadge')) $('profilePointsBadge').textContent = 'نقاط التفاعل: 142 XP';

            const sel = $('profileLangSelect');
            if (sel) sel.value = localStorage.getItem(LANG_KEY) || 'ar';

            // Sync robot toggle state
            const robotBtn = $('profileRobotToggleBtn');
            const isBotHidden = document.getElementById('floatingBotWrapper')?.classList.contains('hidden') || localStorage.getItem('smartStudentBotHidden') === '1';
            if (robotBtn) {
                robotBtn.textContent = isBotHidden ? '🤖 إظهار المعلم المراقب' : '🤖 إخفاء المعلم المراقب';
            }

            // Sync PIN status state
            const pinStatus = $('profilePinStatusText');
            if (pinStatus) {
                let sec = {};
                try { sec = JSON.parse(localStorage.getItem('ssp_security_cfg') || '{}') || {}; } catch (_) {}
                pinStatus.textContent = sec.pinHash ? 'الحالة: رمز PIN مفعّل 🔒' : 'الحالة: غير مفعّل';
            }

            let current = '🎓';
            try {
                const d = db();
                if (d && uid()) {
                    const snap = await d.ref('publicProfiles/' + uid() + '/avatar').get();
                    if (snap.exists()) current = String(snap.val());
                }
            } catch (_) {}
            chosenAvatar = current;
            renderAvatarGrid(current);
            applyAvatarToSidebar(current);
        } catch (err) {
            console.error('Error loading profile:', err);
        }
    }

    window.toggleAvatarChooser = function toggleAvatarChooser(forceState) {
        try {
            const wrap = $('profileAvatarChooserWrap');
            const btn = $('profileToggleAvatarBtn');
            if (!wrap) return;
            const shouldOpen = typeof forceState === 'boolean' ? forceState : wrap.classList.contains('hidden');
            wrap.classList.toggle('hidden', !shouldOpen);
            if (btn) {
                btn.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
                btn.textContent = shouldOpen ? 'إخفاء الأيقونات' : 'تغيير الأيقونة';
            }
        } catch (err) {
            console.error('Error toggling avatar chooser:', err);
        }
    };

    window.openProfileWindow = function openProfileWindow(btnEl) {
        try {
            window.__sspUserNavigated = true;
            const hub = document.getElementById('appCategoryHub');
            if (hub) hub.classList.add('hidden');
            document.body.classList.remove('in-hub-view', 'in-hub-home', 'in-messenger-view', 'in-chat-room', 'in-study-room');

            if (typeof showMainSection === 'function') {
                showMainSection('profile', btnEl || $('navProfile'));
            } else {
                document.querySelectorAll('.main-section').forEach(s => s.classList.add('hidden'));
                $('section-profile')?.classList.remove('hidden');
                document.body.classList.add('in-profile-view');
            }
            if (typeof window.toggleAvatarChooser === 'function') {
                window.toggleAvatarChooser(false);
            }
            status('');
            if (typeof loadProfile === 'function') {
                loadProfile();
            }
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (err) {
            console.error('Error opening profile window:', err);
        }
    };

    window.saveProfileAvatar = async function saveProfileAvatar() {
        const d = db();
        if (!d || !uid()) {
            applyAvatarToSidebar(chosenAvatar);
            window.toggleAvatarChooser(false);
            status('تم حفظ الأيقونة محلياً ✅');
            return;
        }
        if (!chosenAvatar) { status('اختر أيقونة أولاً', true); return; }
        try {
            await d.ref('publicProfiles/' + uid() + '/avatar').set(chosenAvatar);
            applyAvatarToSidebar(chosenAvatar);
            window.toggleAvatarChooser(false);
            status('تم حفظ الأيقونة ✅');
        } catch (err) {
            status('تعذر حفظ الأيقونة: ' + ((err && err.code) || 'خطأ'), true);
        }
    };

    function applyLanguage(lang) {
        const dict = (typeof i18n !== 'undefined' && i18n[lang]) ? i18n[lang] : null;
        if (!dict) return;
        document.documentElement.lang = lang;
        document.documentElement.dir = dict.dir || (lang === 'ar' ? 'rtl' : 'ltr');
        if (dict.pageTitle) document.title = dict.pageTitle;
        Object.keys(dict).forEach(key => {
            const el = document.getElementById(key);
            if (el && typeof dict[key] === 'string' && el.children.length === 0) el.textContent = dict[key];
        });
    }

    window.saveProfileLanguage = function saveProfileLanguage() {
        const lang = $('profileLangSelect')?.value || 'ar';
        localStorage.setItem(LANG_KEY, lang);
        applyLanguage(lang);
        status('تم حفظ اللغة وتطبيقها ✅');
    };

    window.changeProfilePassword = async function changeProfilePassword() {
        const p1 = $('profileNewPass')?.value || '';
        const p2 = $('profileNewPass2')?.value || '';
        if (p1.length < 6) { status('كلمة المرور يجب أن تكون 6 أحرف على الأقل', true); return; }
        if (p1 !== p2) { status('كلمتا المرور غير متطابقتين', true); return; }
        const user = (typeof firebase !== 'undefined' && firebase.auth) ? firebase.auth().currentUser : null;
        if (!user) { status('سجّل الدخول أولاً أو استخدم وضع الحساب المحلي', true); return; }
        try {
            await user.updatePassword(p1);
            $('profileNewPass').value = '';
            $('profileNewPass2').value = '';
            status('تم تغيير كلمة المرور ✅');
        } catch (err) {
            if (err && err.code === 'auth/requires-recent-login') {
                status('للأمان، سجّل الخروج ثم الدخول من جديد، ثم أعد المحاولة', true);
            } else {
                status('تعذر تغيير كلمة المرور: ' + ((err && err.code) || 'خطأ'), true);
            }
        }
    };

    // Direct Profile Action Triggers
    window.profileToggleRobot = function () {
        if (typeof toggleBotVisibility === 'function') toggleBotVisibility();
        setTimeout(loadProfile, 50);
    };

    window.profileLockScreen = function () {
        if (typeof lockScreenNow === 'function') lockScreenNow();
    };

    window.profileOpenBackup = function () {
        if (typeof openBackupModal === 'function') openBackupModal();
    };

    window.profileOpenGuide = function () {
        if (typeof openGuideModal === 'function') openGuideModal();
    };

    window.profileOpenPrivacy = function () {
        if (typeof openPrivacySecurityModal === 'function') openPrivacySecurityModal();
    };

    // Inject profile icon button into workspace header and mobile navigation if not present
    function injectProfileHeaderTrigger() {
        const topBar = document.getElementById('workspaceTopBar');
        if (topBar && !document.getElementById('headerProfileIconButton')) {
            const endZone = topBar.querySelector('.wtb-zone-end');
            if (endZone) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.id = 'headerProfileIconButton';
                btn.className = 'wtb-icon-btn';
                btn.title = 'الملف الشخصي والحساب';
                btn.setAttribute('aria-label', 'الملف الشخصي والحساب');
                btn.innerHTML = '<span style="font-size:16px;">👤</span><span class="wtb-btn-label">الحساب</span>';
                btn.onclick = () => window.openProfileWindow();
                endZone.insertBefore(btn, endZone.firstChild);
            }
        }
    }

    const applySaved = () => { const l = localStorage.getItem(LANG_KEY); if (l) applyLanguage(l); };
    window.addEventListener('load', () => {
        setTimeout(() => { applySaved(); if (uid()) loadProfile(); injectProfileHeaderTrigger(); }, 2000);
        setTimeout(applySaved, 5000);
    });

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('ssp:auth-changed', () => {
            if (uid()) loadProfile();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', injectProfileHeaderTrigger);
    } else {
        injectProfileHeaderTrigger();
    }
})();
