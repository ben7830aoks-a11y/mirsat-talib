const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('unified المحادثات والأصدقاء workspace uses unclipped header and horizontal icon-only toolbar above search', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '..', 'window-social-workbench.css'), 'utf8');
    const js = fs.readFileSync(path.join(__dirname, '..', 'private-chat.js'), 'utf8');

    // تثبيت التطبيق removed from main workspace sidebar
    assert.doesNotMatch(html, /id="sidebarInstallPwaBtn"/);

    // window-social-workbench.css loaded after design-system.css so overrides win cleanly
    const dsIdx = html.indexOf('design-system.css');
    const wbIdx = html.indexOf('window-social-workbench.css');
    assert.ok(dsIdx !== -1 && wbIdx > dsIdx, 'window-social-workbench.css must load after design-system.css');

    const startIdx = html.indexOf('id="section-messages"');
    const endIdx = html.indexOf('id="section-arena2"', startIdx);
    assert.ok(startIdx !== -1 && endIdx > startIdx, 'section-messages must exist');
    const section = html.slice(startIdx, endIdx);

    // Ordering: unclipped title -> toolbar row -> search input
    const titleIdx = section.indexOf('المحادثات والأصدقاء');
    const toolbarIdx = section.indexOf('pm-toolbar-row');
    const filtersIdx = section.indexOf('pm-toolbar-filters');
    const actionsIdx = section.indexOf('pm-toolbar-actions');
    const searchIdx = section.indexOf('id="pmListSearchInput"');
    assert.ok(titleIdx !== -1 && toolbarIdx > titleIdx, 'header title must sit in its own row before toolbar');
    assert.ok(filtersIdx > toolbarIdx && actionsIdx > filtersIdx, 'filters must sit at RTL start and actions at RTL end');
    assert.ok(searchIdx > actionsIdx, 'toolbar row must sit directly above the search input');

    // No floating vertical side rails left in markup or CSS
    assert.doesNotMatch(section, /pm-icon-rail|pm-filter-rail|pm-action-rail/);
    assert.doesNotMatch(css, /position:\s*sticky/);

    // 5 icon-only filter buttons with zero visible text
    const expectedFilters = ['all', 'friends', 'groups', 'studyRoom', 'projects'];
    for (const key of expectedFilters) {
        const re = new RegExp(`<button[^>]*data-filter="${key}"[^>]*>([\\s\\S]*?)<\\/button>`);
        const m = section.match(re);
        assert.ok(m, `missing filter button ${key}`);
        assert.match(m[0], /aria-label="[^"]+"/);
        assert.match(m[0], /title="[^"]+"/);
        const textOnly = m[1].replace(/<[^>]+>/g, '').trim();
        assert.equal(textOnly, '', `filter button ${key} must have zero visible text`);
        assert.doesNotMatch(m[1], /<span/, `filter button ${key} must not contain extra text spans`);
    }

    // 2 icon-only creation action buttons with zero visible text
    const addIdx = section.indexOf('id="pmToggleAddFriendBtn"');
    const groupIdx = section.indexOf('id="pmOpenCreateGroupBtn"');
    assert.ok(addIdx !== -1 && groupIdx > addIdx, 'add friend icon must appear before create group icon');
    for (const id of ['pmToggleAddFriendBtn', 'pmOpenCreateGroupBtn']) {
        const re = new RegExp(`<button[^>]*id="${id}"[^>]*>([\\s\\S]*?)<\\/button>`);
        const m = section.match(re);
        assert.ok(m, `missing action button ${id}`);
        assert.match(m[0], /aria-label="[^"]+"/);
        assert.match(m[0], /title="[^"]+"/);
        const textOnly = m[1].replace(/<[^>]+>/g, '').trim();
        assert.equal(textOnly, '', `action button ${id} must have zero visible text`);
        assert.doesNotMatch(m[1], /<span/, `action button ${id} must not contain extra text spans`);
    }

    // CSS horizontal toolbar & 44x44px hit targets
    assert.match(css, /\.pm-toolbar-row[\s\S]*?display:\s*flex;[\s\S]*?align-items:\s*center;[\s\S]*?justify-content:\s*space-between;/);
    assert.match(css, /min-width:\s*44px;/);
    assert.match(css, /min-height:\s*44px;/);

    // JS mutually exclusive activeMenu + studyRoom/projects routing + Escape dismissal
    assert.match(js, /let activeMenu = null;/);
    assert.match(js, /function setPmActiveMenu\(/);
    assert.match(js, /key === 'studyRoom'/);
    assert.match(js, /key === 'projects'/);
    assert.match(js, /e\.key === 'Escape'/);

    // Leading search icon inside #pmListSearchInput wrapper with RTL start padding
    assert.match(section, /class="pm-search-field"[\s\S]*?class="pm-search-ico"[\s\S]*?id="pmListSearchInput"/);
    assert.match(css, /\.pm-search-ico[\s\S]*?inset-inline-start:\s*12px;/);
    assert.match(css, /\.pm-list-search[\s\S]*?padding-inline-start:\s*38px\s*!important;/);

    // Icon-only 44x44px back button in Project Sharing header returning to المحادثات والأصدقاء
    const sharingStart = html.indexOf('id="section-sharing"');
    assert.ok(sharingStart !== -1, 'section-sharing must exist');
    const sharingHead = html.slice(sharingStart, sharingStart + 900);
    const backMatch = sharingHead.match(/<button[^>]*id="sharingBackBtn"[^>]*>([\s\S]*?)<\/button>/);
    assert.ok(backMatch, 'missing #sharingBackBtn in Project Sharing header');
    assert.match(backMatch[0], /aria-label="رجوع"/);
    assert.match(backMatch[0], /title="رجوع"/);
    assert.match(backMatch[0], /openPrivateMessages/);
    assert.equal(backMatch[1].replace(/<[^>]+>/g, '').trim(), '', 'sharingBackBtn must be icon-only');
    assert.match(css, /#section-sharing \.sp-back-btn[\s\S]*?width:\s*44px;[\s\S]*?height:\s*44px;/);

    // Direct entry: openCategory('social') skips intermediate hub cards and enters المحادثات والأصدقاء directly
    const hubJs = fs.readFileSync(path.join(__dirname, '..', 'app-hub-pages.js'), 'utf8');
    assert.match(hubJs, /id:\s*'social'[\s\S]*?action:\s*\(\)\s*=>\s*openCategory\('social'\)/);
    assert.match(hubJs, /if\s*\(catId === 'social'\)\s*\{[\s\S]*?hub\.classList\.add\('hidden'\)[\s\S]*?window\.openPrivateMessages\(/);

    // Semantic icons: studyRoom uses collaborative whiteboard/presentation, projects uses Share2 with "مشاركة المشاريع"
    const studyBtn = section.match(/<button[^>]*data-filter="studyRoom"[^>]*>([\s\S]*?)<\/button>/);
    const projBtn = section.match(/<button[^>]*data-filter="projects"[^>]*>([\s\S]*?)<\/button>/);
    assert.match(studyBtn[0], /aria-label="غرف المذاكرة"/);
    assert.match(studyBtn[0], /title="غرف المذاكرة"/);
    assert.match(studyBtn[1], /m7 21 5-5 5 5/);
    assert.doesNotMatch(studyBtn[1], /M12 1a3 3/);
    assert.match(projBtn[0], /aria-label="مشاركة المشاريع"/);
    assert.match(projBtn[0], /title="مشاركة المشاريع"/);
    assert.match(projBtn[1], /<circle cx="18" cy="5" r="3"/);
    assert.doesNotMatch(projBtn[1], /M22 19a2 2/);

    // Direct entry: openCategory('battles') skips intermediate hub cards and opens ساحة المعارك التعليمية directly
    assert.match(hubJs, /id:\s*'battles'[\s\S]*?action:\s*\(\)\s*=>\s*openCategory\('battles'\)/);
    assert.match(hubJs, /if\s*\(catId === 'battles'\)\s*\{[\s\S]*?hub\.classList\.add\('hidden'\)[\s\S]*?window\.openArenaV2\(/);
});
