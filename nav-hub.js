/* ==========================================================================
   nav-hub.js
   - Removes the legacy secondary horizontal group strip (#navDirectGroupBar).
   - Preserves inline desktop sidebar group expansion.
   - Powers the context-aware circular "+" dropdown menu in #workspaceTopBar
     using window.NavSectionMenu (strictly scoped to the active section).
   ========================================================================== */
(function () {
    let activeGroupEl = null;
    let isMenuOpen = false;
    let lastRenderedKey = '';
    let lastRenderedSignature = '';

    const $ = (id) => document.getElementById(id);

    function removeLegacyDirectBar() {
        const bar = $('navDirectGroupBar');
        if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
        const legacyHub = $('navHub');
        if (legacyHub && legacyHub.parentNode) legacyHub.parentNode.removeChild(legacyHub);
    }

    function getVisibleItems(group) {
        if (!group) return [];
        return Array.from(group.querySelectorAll('.nav-group-items .nav-btn'))
            .filter((btn) => !btn.classList.contains('nav-hidden'));
    }

    function openGroupDirectly(groupBtn, options) {
        const opts = options || {};
        if (!groupBtn) return;
        const group = groupBtn.parentElement;
        if (!group) return;

        const allGroups = Array.from(document.querySelectorAll('.sidebar .nav-group'));
        const itemsWrap = group.querySelector('.nav-group-items');
        const wasOpen = group.classList.contains('is-open') && itemsWrap && !itemsWrap.classList.contains('hidden');

        allGroups.forEach((g) => {
            const wrap = g.querySelector('.nav-group-items');
            const gBtn = g.querySelector('.nav-group-btn');
            if (g === group) {
                g.classList.add('is-open');
                if (gBtn) gBtn.classList.add('is-open');
                if (wrap) wrap.classList.remove('hidden');
            } else {
                g.classList.remove('is-open');
                if (gBtn) gBtn.classList.remove('is-open');
                if (wrap) wrap.classList.add('hidden');
            }
        });

        activeGroupEl = group;

        if (opts.fromClick) {
            const gText = (groupBtn.textContent || '').trim();
            let catId = '';
            if (gText.includes('التعلم')) catId = 'learning';
            else if (gText.includes('الاجتماعي')) catId = 'social';
            else if (gText.includes('المعارك')) catId = 'battles';
            else if (gText.includes('الحساب')) catId = 'account';

            if (catId && window.AppHub && typeof window.AppHub.openCategory === 'function') {
                window.AppHub.openCategory(catId);
            } else {
                const visibleItems = getVisibleItems(group);
                if (visibleItems.length === 1) {
                    visibleItems[0].click();
                } else if (!wasOpen && visibleItems.length > 1) {
                    const alreadyActiveInGroup = visibleItems.some((b) => b.classList.contains('active'));
                    if (!alreadyActiveInGroup && visibleItems[0]) {
                        visibleItems[0].click();
                    }
                }
            }
            syncActiveHighlights();
        }
    }

    let isSyncing = false;
    function syncActiveHighlights() {
        if (isSyncing) return;
        isSyncing = true;
        try {
            const activeBtn = document.querySelector('.sidebar .nav-btn.active');
            if (activeBtn) {
                const ownerGroup = activeBtn.closest('.nav-group');
                if (!ownerGroup) {
                    if (activeGroupEl !== null) {
                        document.querySelectorAll('.sidebar .nav-group').forEach((g) => {
                            g.classList.remove('is-open');
                            g.querySelector('.nav-group-btn')?.classList.remove('is-open');
                            g.querySelector('.nav-group-items')?.classList.add('hidden');
                        });
                        activeGroupEl = null;
                    }
                    return;
                }
                if (ownerGroup !== activeGroupEl) {
                    const gBtn = ownerGroup.querySelector('.nav-group-btn');
                    if (gBtn) openGroupDirectly(gBtn, { fromClick: false });
                }
            }
        } finally {
            isSyncing = false;
        }
    }

    /* ==================== Context-Aware Circular "+" Dropdown Menu ==================== */
    function readCurrentNavState() {
        const hub = $('appCategoryHub');
        const hubVisible = !!(hub && !hub.classList.contains('hidden'));
        const hubView = hubVisible ? ((hub.dataset && hub.dataset.hubView) || 'home') : '';

        let sectionId = '';
        const visibleSection = document.querySelector('.main-section:not(.hidden)');
        if (visibleSection && visibleSection.id) {
            sectionId = visibleSection.id.replace(/^section-/, '');
        } else if (typeof activeSectionId !== 'undefined' && activeSectionId) {
            sectionId = String(activeSectionId);
        }

        let subTabId = 'calcGraph';
        const activeSub = document.querySelector('#section-projects .subtab-content:not(.hidden)');
        if (activeSub && activeSub.id) {
            subTabId = activeSub.id.replace(/^subtab-/, '');
        } else if (typeof activeSubTabId !== 'undefined' && activeSubTabId) {
            subTabId = String(activeSubTabId);
        }

        const activeExamBtn = document.querySelector('#section-exams .ex-tab.active');
        const activeExamView = activeExamBtn ? (activeExamBtn.getAttribute('data-view') || 'list') : 'list';
        const teacherTab = $('exTabTeacher');
        const isTeacherMode = !!(teacherTab && !teacherTab.classList.contains('hidden'));

        const lobbyView = $('ar2LobbyView');
        const inActiveBattleMatch = sectionId === 'arena2' && !!lobbyView && lobbyView.classList.contains('hidden');
        const activeBattleBtn = document.querySelector('#ar2LobbyTabs .ar2-tab-btn.active');
        const activeBattleTab = activeBattleBtn ? (activeBattleBtn.getAttribute('data-tab') || 'create') : 'create';
        const invBadgeEl = $('ar2InvitesTabCount');
        const battleInvites = invBadgeEl && !invBadgeEl.classList.contains('hidden')
            ? (parseInt(invBadgeEl.textContent, 10) || 0)
            : 0;

        return {
            hubVisible,
            hubView,
            activeSectionId: sectionId,
            activeSubTabId: subTabId,
            activeExamView,
            isTeacherMode,
            inActiveBattleMatch,
            activeBattleTab,
            battleInvites
        };
    }

    function executeSectionMenuAction(sectionKey, itemId) {
        closeSectionPlusMenu();

        if (sectionKey === 'projects') {
            const btnMap = {
                calcGraph: 'subBtnCalc',
                notes: 'subBtnNotes',
                workshop: 'subBtnWorkshop',
                img2vid: 'subBtnImg2Vid',
                pdfTools: 'subBtnPdfTools'
            };
            const btnEl = $(btnMap[itemId]);
            if (typeof showSubTab === 'function') {
                showSubTab(itemId, btnEl);
            } else if (btnEl) {
                btnEl.click();
            }
            if (typeof window.syncWorkspaceTopBarMenu === 'function') {
                window.syncWorkspaceTopBarMenu();
            }
            return;
        }

        if (sectionKey === 'learning') {
            if (window.AppHub && typeof window.AppHub.activateHubItem === 'function') {
                window.AppHub.activateHubItem(itemId);
            } else {
                $(itemId)?.click();
            }
            return;
        }

        if (sectionKey === 'exams') {
            if (typeof window.exSetView === 'function') {
                window.exSetView(itemId);
            } else {
                document.querySelector(`#section-exams .ex-tab[data-view="${itemId}"]`)?.click();
            }
            setTimeout(() => renderSectionPlusMenu(), 20);
            return;
        }

        if (sectionKey === 'social') {
            if (window.AppHub && typeof window.AppHub.activateHubItem === 'function') {
                const map = {
                    messages: 'navMessages',
                    groups: 'navGroups',
                    studyRoom: 'navStudyRoom',
                    sharing: 'navSharing'
                };
                window.AppHub.activateHubItem(map[itemId] || 'navSharing');
                return;
            }
            if (itemId === 'messages' && typeof window.openPrivateMessages === 'function') {
                window.openPrivateMessages($('navSocial'));
            } else if (itemId === 'groups' && typeof window.openGroups === 'function') {
                window.openGroups($('navSocial'));
            } else if (typeof showMainSection === 'function') {
                showMainSection(itemId, itemId === 'sharing' ? $('navSharing') : $('navSocial'));
            }
            return;
        }

        if (sectionKey === 'battles') {
            const state = readCurrentNavState();
            if (state.hubVisible && typeof window.openArenaV2 === 'function') {
                window.openArenaV2($('navBattleArena'));
            }
            if (typeof window.ar2SwitchLobbyTab === 'function') {
                window.ar2SwitchLobbyTab(itemId);
            } else {
                document.querySelector(`#ar2LobbyTabs .ar2-tab-btn[data-tab="${itemId}"]`)?.click();
            }
            setTimeout(() => renderSectionPlusMenu(), 20);
            return;
        }

        if (sectionKey === 'account') {
            const state = readCurrentNavState();
            if (state.hubVisible && typeof window.openProfileWindow === 'function') {
                window.openProfileWindow($('navProfile'));
            }
            if (itemId === 'avatar') {
                if (typeof window.toggleAvatarChooser === 'function') {
                    window.toggleAvatarChooser(true);
                } else {
                    $('profileToggleAvatarBtn')?.click();
                }
            } else if (itemId === 'lock') {
                if (typeof window.profileLockScreen === 'function') window.profileLockScreen();
                else if (typeof lockScreenNow === 'function') lockScreenNow();
            } else if (itemId === 'backup') {
                if (typeof window.profileOpenBackup === 'function') window.profileOpenBackup();
                else if (typeof openBackupModal === 'function') openBackupModal();
            } else if (itemId === 'privacy') {
                if (typeof window.profileOpenPrivacy === 'function') window.profileOpenPrivacy();
                else if (typeof openPrivacySecurityModal === 'function') openPrivacySecurityModal();
            } else if (itemId === 'guide') {
                if (typeof window.profileOpenGuide === 'function') window.profileOpenGuide();
                else if (typeof openGuideModal === 'function') openGuideModal();
            }
        }
    }

    function escapeText(str) {
        return String(str || '').replace(/[&<>"']/g, (c) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[c]));
    }

    function renderSectionPlusMenu(force) {
        const menuLib = window.NavSectionMenu;
        const wrap = $('workspaceSectionPlusWrap');
        const btn = $('workspaceSectionPlusBtn');
        const menu = $('workspaceSectionPlusMenu');
        if (!menuLib || !btn || !menu) return;

        const state = readCurrentNavState();
        const activeModel = typeof menuLib.activeSectionWindows === 'function'
            ? menuLib.activeSectionWindows(state)
            : {
                sectionKey: menuLib.resolveSectionKey(state),
                title: '',
                activeId: '',
                windows: []
            };
        const sectionKey = activeModel.sectionKey;

        if (!sectionKey) {
            if (wrap) wrap.classList.add('hidden');
            btn.classList.add('hidden');
            btn.setAttribute('aria-expanded', 'false');
            menu.classList.add('hidden');
            isMenuOpen = false;
            lastRenderedKey = '';
            lastRenderedSignature = '';
            return;
        }

        const items = activeModel.windows || [];

        if (!items.length) {
            if (wrap) wrap.classList.add('hidden');
            btn.classList.add('hidden');
            menu.classList.add('hidden');
            isMenuOpen = false;
            return;
        }

        if (wrap) wrap.classList.remove('hidden');
        btn.classList.remove('hidden');

        // Keep button title context-aware
        const sectionTitle = activeModel.title || menuLib.getSectionMenuTitle(sectionKey);
        if (sectionTitle) {
            btn.title = 'التبديل داخل ' + sectionTitle;
            btn.setAttribute('aria-label', 'قائمة نوافذ ' + sectionTitle);
        }

        const signature = sectionKey + '|' + items.map((i) => `${i.id}:${i.active ? 1 : 0}:${i.badgeCount}`).join(',');
        if (!force && signature === lastRenderedSignature && sectionKey === lastRenderedKey) {
            return;
        }

        if (lastRenderedKey && lastRenderedKey !== sectionKey && isMenuOpen) {
            closeSectionPlusMenu();
        }

        lastRenderedKey = sectionKey;
        lastRenderedSignature = signature;

        const listHtml = items.map((item) => {
            const badgeHtml = item.badgeCount > 0
                ? `<span class="wtb-plus-badge">${item.badgeCount > 99 ? '99+' : item.badgeCount}</span>`
                : '';
            const checkHtml = item.active
                ? '<svg class="wtb-plus-check" viewBox="0 0 24 24" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>'
                : '';
            return `
                <button type="button"
                        role="menuitem"
                        class="wtb-plus-item${item.active ? ' is-active' : ''}"
                        data-section-key="${escapeText(sectionKey)}"
                        data-item-id="${escapeText(item.id)}"
                        aria-current="${item.active ? 'true' : 'false'}">
                    <span class="wtb-plus-item-icon" aria-hidden="true">${item.icon}</span>
                    <span class="wtb-plus-item-label">${escapeText(item.label)}</span>
                    ${badgeHtml}
                    ${checkHtml}
                </button>
            `;
        }).join('');

        menu.innerHTML = `<div class="wtb-plus-menu-list">${listHtml}</div>`;
    }

    function openSectionPlusMenu() {
        const btn = $('workspaceSectionPlusBtn');
        const menu = $('workspaceSectionPlusMenu');
        if (!btn || !menu || btn.classList.contains('hidden')) return;
        renderSectionPlusMenu(true);
        isMenuOpen = true;
        menu.classList.remove('hidden');
        btn.setAttribute('aria-expanded', 'true');
        btn.classList.add('is-open');
    }

    function closeSectionPlusMenu() {
        const btn = $('workspaceSectionPlusBtn');
        const menu = $('workspaceSectionPlusMenu');
        isMenuOpen = false;
        if (menu) menu.classList.add('hidden');
        if (btn) {
            btn.setAttribute('aria-expanded', 'false');
            btn.classList.remove('is-open');
        }
    }

    function toggleSectionPlusMenu(e) {
        if (e && e.stopPropagation) e.stopPropagation();
        if (isMenuOpen) closeSectionPlusMenu();
        else openSectionPlusMenu();
    }

    window.toggleWorkspaceSectionMenu = toggleSectionPlusMenu;
    window.closeWorkspaceSectionMenu = closeSectionPlusMenu;
    window.syncWorkspaceTopBarMenu = () => renderSectionPlusMenu(false);

    let syncTimer = null;
    function scheduleMenuSync() {
        if (syncTimer) return;
        syncTimer = setTimeout(() => {
            syncTimer = null;
            renderSectionPlusMenu(false);
        }, 16);
    }

    function init() {
        removeLegacyDirectBar();

        const firstGroupBtn = document.querySelector('.sidebar .nav-group-btn');
        if (firstGroupBtn) {
            openGroupDirectly(firstGroupBtn, { fromClick: false });
        }

        document.addEventListener('click', (e) => {
            const target = e.target;
            const plusItem = target.closest && target.closest('#workspaceSectionPlusMenu .wtb-plus-item');
            if (plusItem) {
                e.preventDefault();
                e.stopPropagation();
                const sk = plusItem.getAttribute('data-section-key') || '';
                const iid = plusItem.getAttribute('data-item-id') || '';
                if (sk && iid) executeSectionMenuAction(sk, iid);
                return;
            }

            const plusBtn = target.closest && target.closest('#workspaceSectionPlusBtn');
            if (plusBtn) {
                e.preventDefault();
                e.stopPropagation();
                toggleSectionPlusMenu();
                return;
            }

            if (isMenuOpen && !(target.closest && target.closest('#workspaceSectionPlusWrap'))) {
                closeSectionPlusMenu();
            }

            const groupBtn = target.closest && target.closest('.nav-group-btn');
            if (groupBtn) {
                e.preventDefault();
                openGroupDirectly(groupBtn, { fromClick: true });
                return;
            }
            const itemBtn = target.closest && target.closest('.nav-group-items .nav-btn');
            if (itemBtn) {
                setTimeout(() => {
                    syncActiveHighlights();
                    scheduleMenuSync();
                }, 20);
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && isMenuOpen) {
                closeSectionPlusMenu();
                $('workspaceSectionPlusBtn')?.focus();
            }
        });

        const sidebar = document.querySelector('.sidebar');
        if (sidebar) {
            new MutationObserver(() => syncActiveHighlights())
                .observe(sidebar, { subtree: true, attributes: true, attributeFilter: ['class'] });
        }

        // Observe section/hub/subtab/exam/battle tab state changes so "+" menu always matches active context
        const observeTargets = [
            ...document.querySelectorAll('.main-section'),
            ...document.querySelectorAll('#section-projects .subtab-content'),
            $('appCategoryHub'),
            $('exTabTeacher'),
            $('ar2LobbyView'),
            $('ar2InvitesTabCount'),
            $('section-exams')?.querySelector('.ex-tabs'),
            $('ar2LobbyTabs')
        ].filter(Boolean);

        const stateObserver = new MutationObserver(() => scheduleMenuSync());
        observeTargets.forEach((el) => {
            stateObserver.observe(el, {
                attributes: true,
                attributeFilter: ['class', 'data-hub-view'],
                childList: el.id === 'ar2InvitesTabCount',
                characterData: el.id === 'ar2InvitesTabCount',
                subtree: el.id === 'exTabs' || el.classList?.contains('ex-tabs') || el.id === 'ar2LobbyTabs'
            });
        });

        // Also wrap showSubTab / showMainSection safely if already defined
        renderSectionPlusMenu(true);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
