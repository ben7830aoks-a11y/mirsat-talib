/* ==========================================================================
   nav-tabs.js
   Horizontal open-tabs / chips bar (#navTabs) has been removed permanently
   to keep the single-row header clean and give the workspace full vertical space.
   Retains a safe window.AppNavTabs compatibility shim.
   ========================================================================== */
(function () {
    const $ = (id) => document.getElementById(id);

    function removeLegacyTabsBar() {
        const existing = $('navTabs');
        if (existing && existing.parentNode) {
            existing.parentNode.removeChild(existing);
        }
    }

    function activate(id) {
        const sec = $(id);
        if (!sec) return;
        document.querySelectorAll('.main-section').forEach((s) => s.classList.add('hidden'));
        sec.classList.remove('hidden');
    }

    function closeTab(id) {
        const sec = $(id);
        if (sec) sec.classList.add('hidden');
        const proj = $('section-projects');
        if (proj) proj.classList.remove('hidden');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', removeLegacyTabsBar);
    } else {
        removeLegacyTabsBar();
    }

    window.AppNavTabs = {
        closeTab,
        activate
    };
})();
