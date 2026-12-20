const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
    SECTION_MENUS,
    resolveSectionKey,
    getSectionMenuTitle,
    getSectionMenuItems,
    resolveActiveItemId,
    activeSectionWindows
} = require('../nav-section-menu.js');

const ROOT = path.resolve(__dirname, '..');

test('projects section menu contains strictly the 5 required windows in order', () => {
    const items = getSectionMenuItems('projects', { activeId: 'notes' });
    assert.equal(items.length, 5);
    assert.deepEqual(
        items.map((i) => ({ id: i.id, label: i.label })),
        [
            { id: 'calcGraph', label: 'الآلة والرسوم' },
            { id: 'notes', label: 'دفتر الملاحظات' },
            { id: 'workshop', label: 'ورشة المهام' },
            { id: 'img2vid', label: 'صور إلى فيديو' },
            { id: 'pdfTools', label: 'معالجات PDF' }
        ]
    );
    assert.equal(items.find((i) => i.id === 'notes').active, true);
    assert.equal(items.filter((i) => i.active).length, 1);
});

test('no tool leaks across sections in the section-keyed menu config', () => {
    const allKeys = Object.keys(SECTION_MENUS);
    assert.deepEqual(allKeys, ['projects', 'learning', 'exams', 'social', 'battles', 'account']);

    const projectsIds = new Set(getSectionMenuItems('projects').map((i) => i.id));
    for (const otherKey of ['exams', 'social', 'battles', 'account']) {
        const otherIds = getSectionMenuItems(otherKey, { isTeacherMode: true }).map((i) => i.id);
        for (const id of otherIds) {
            assert.equal(projectsIds.has(id), false, `Item "${id}" from ${otherKey} leaked into projects`);
        }
    }

    const socialLabels = getSectionMenuItems('social').map((i) => i.label);
    assert.equal(socialLabels.includes('دفتر الملاحظات'), false);
    assert.equal(socialLabels.includes('الآلة والرسوم'), false);
    assert.equal(socialLabels.includes('إنشاء غرفة'), false);

    const battleIds = getSectionMenuItems('battles').map((i) => i.id);
    assert.deepEqual(battleIds, ['create', 'join', 'invites']);
});

test('exams menu hides teacher item unless teacher mode is enabled', () => {
    const studentItems = getSectionMenuItems('exams', { isTeacherMode: false, activeId: 'list' });
    assert.deepEqual(studentItems.map((i) => i.id), ['list', 'correct', 'history']);
    assert.equal(studentItems[0].active, true);

    const teacherItems = getSectionMenuItems('exams', { isTeacherMode: true, activeId: 'teacher' });
    assert.deepEqual(teacherItems.map((i) => i.id), ['list', 'correct', 'history', 'teacher']);
    assert.equal(teacherItems[3].active, true);
});

test('resolveSectionKey maps all 4 main sections and hides menu on Home, AI, and live battle match', () => {
    assert.equal(resolveSectionKey({ hubVisible: true, hubView: 'home' }), null);
    assert.equal(resolveSectionKey({ hubVisible: true, hubView: 'learning' }), 'learning');
    assert.equal(resolveSectionKey({ hubVisible: true, hubView: 'social' }), 'social');
    assert.equal(resolveSectionKey({ hubVisible: true, hubView: 'battles' }), 'battles');
    assert.equal(resolveSectionKey({ hubVisible: true, hubView: 'account' }), 'account');

    assert.equal(resolveSectionKey({ hubVisible: false, activeSectionId: 'projects' }), 'projects');
    assert.equal(resolveSectionKey({ hubVisible: false, activeSectionId: 'exams' }), 'exams');
    assert.equal(resolveSectionKey({ hubVisible: false, activeSectionId: 'sharing' }), 'social');
    assert.equal(resolveSectionKey({ hubVisible: false, activeSectionId: 'messages' }), 'social');
    assert.equal(resolveSectionKey({ hubVisible: false, activeSectionId: 'groups' }), 'social');
    assert.equal(resolveSectionKey({ hubVisible: false, activeSectionId: 'studyRoom' }), 'social');
    assert.equal(resolveSectionKey({ hubVisible: false, activeSectionId: 'arena2', inActiveBattleMatch: false }), 'battles');
    assert.equal(resolveSectionKey({ hubVisible: false, activeSectionId: 'arena2', inActiveBattleMatch: true }), null);
    assert.equal(resolveSectionKey({ hubVisible: false, activeSectionId: 'profile' }), 'account');
    assert.equal(resolveSectionKey({ hubVisible: false, activeSectionId: 'aiAssistant' }), null);
});

test('resolveActiveItemId and titles resolve cleanly for each section', () => {
    assert.equal(resolveActiveItemId('projects', { activeSubTabId: 'pdfTools' }), 'pdfTools');
    assert.equal(resolveActiveItemId('exams', { activeExamView: 'correct' }), 'correct');
    assert.equal(resolveActiveItemId('social', { activeSectionId: 'sharing' }), 'sharing');
    assert.equal(resolveActiveItemId('battles', { hubVisible: false, activeBattleTab: 'invites' }), 'invites');
    assert.equal(getSectionMenuTitle('projects'), 'بناء مشاريع');
    assert.equal(getSectionMenuTitle('social'), 'المذاكرة والتواصل');
});

test('battle invites badge count propagates into battles menu', () => {
    const items = getSectionMenuItems('battles', {
        activeId: 'create',
        badges: { battleInvites: 3 }
    });
    const invites = items.find((i) => i.id === 'invites');
    assert.equal(invites.badgeCount, 3);
});

test('horizontal open-tabs bar and secondary switcher strip are removed in code and CSS', () => {
    const navTabsSrc = fs.readFileSync(path.join(ROOT, 'nav-tabs.js'), 'utf8');
    const navHubSrc = fs.readFileSync(path.join(ROOT, 'nav-hub.js'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(ROOT, 'design-system.css'), 'utf8');
    const htmlSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

    assert.equal(navTabsSrc.includes("createElement('div')"), false);
    assert.equal(navTabsSrc.includes('removeLegacyTabsBar'), true);

    assert.equal(navHubSrc.includes('renderDirectBar'), false);
    assert.equal(navHubSrc.includes('removeLegacyDirectBar'), true);
    assert.equal(navHubSrc.includes('NavSectionMenu'), true);

    assert.match(cssSrc, /#navTabs,\s*#navDirectGroupBar,[\s\S]*?display:\s*none\s*!important/);
    assert.match(cssSrc, /#section-projects \.project-subnav,\s*\.project-subnav,\s*#section-exams \.ex-tabs,\s*#section-arena2 #ar2LobbyTabs\s*\{\s*display:\s*none\s*!important;/);
    assert.match(cssSrc, /@media \(min-width: 768px\)\s*\{\s*\.social-tabs\s*\{\s*display:\s*none\s*!important;/);
    assert.equal(htmlSrc.includes('id="workspaceHomeBtn"'), true);
    assert.equal(htmlSrc.includes('id="workspaceSectionPlusBtn"'), true);
    assert.equal(htmlSrc.includes('id="workspaceSectionPlusMenu"'), true);
    assert.equal(htmlSrc.includes('id="mobileBottomNav"'), true);
    assert.equal(navHubSrc.includes('activeSectionWindows'), true);

    const activeWin = activeSectionWindows({ hubVisible: false, activeSectionId: 'projects', activeSubTabId: 'pdfTools' });
    assert.equal(activeWin.sectionKey, 'projects');
    assert.equal(activeWin.windows.length, 5);
    assert.equal(activeWin.windows.find((w) => w.id === 'pdfTools').label, 'معالجات PDF');
    assert.equal(activeWin.windows.find((w) => w.id === 'pdfTools').active, true);
});

test('top horizontal section-switcher pill bar (أقسام المنصة الرئيسية / التعلم / الاجتماعي) is removed cleanly', () => {
    const hubJs = fs.readFileSync(path.join(ROOT, 'app-hub-pages.js'), 'utf8');
    const hubCss = fs.readFileSync(path.join(ROOT, 'app-hub-styles.css'), 'utf8');
    const dsCss = fs.readFileSync(path.join(ROOT, 'design-system.css'), 'utf8');
    const styles1 = fs.readFileSync(path.join(ROOT, 'styles_1.css'), 'utf8');
    const themeCss = fs.readFileSync(path.join(ROOT, 'theme-layout.css'), 'utf8');

    assert.equal(hubJs.includes('أقسام المنصة الرئيسية'), false);
    assert.equal(hubJs.includes('initHubButtonInSidebar'), false);
    assert.equal(hubJs.includes('removeLegacySidebarHubBtn'), true);
    assert.equal(hubCss.includes('.hub-sidebar-btn'), false);
    assert.equal(dsCss.includes('.hub-sidebar-btn'), false);

    assert.match(themeCss, /\.sidebar\s*\{\s*display:\s*none;\s*\}/);
    assert.match(dsCss, /@media \(max-width: 767px\)\s*\{\s*\.sidebar\s*\{\s*display:\s*none\s*!important;/);
    assert.match(styles1, /@media \(max-width: 767px\)\s*\{\s*\.sidebar\s*\{\s*display:\s*none\s*!important;/);
    assert.equal(styles1.includes('.sidebar .nav-group-btn { width: auto;'), false);
});
