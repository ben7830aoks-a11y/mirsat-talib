const test = require('node:test');
const assert = require('node:assert/strict');
const {
    MAX_LOCAL_VIDEO_BYTES,
    computeShareModalViewportLayout,
    parseShareTags,
    sanitizeShareHttpsUrl,
    sanitizeShareVideoUrl,
    normalizeShareVideoMeta,
    canPersistVideoDataUrlLocally,
    buildVideoShareMetaLines
} = require('../share-project-utils.js');

test('computeShareModalViewportLayout caps height cleanly on desktop', () => {
    const layout = computeShareModalViewportLayout({
        innerHeight: 900,
        vvHeight: 900,
        vvOffsetTop: 0,
        paddingY: 32,
        capHeight: 780
    });
    assert.equal(layout.overlayTop, 0);
    assert.equal(layout.overlayHeight, 900);
    assert.equal(layout.modalMaxHeight, 780);
    assert.equal(layout.isKeyboardOpen, false);
});

test('computeShareModalViewportLayout shrinks modal cleanly when mobile virtual keyboard opens', () => {
    const layout = computeShareModalViewportLayout({
        innerHeight: 844,
        vvHeight: 440,
        vvOffsetTop: 12,
        paddingY: 20,
        capHeight: 780
    });
    assert.equal(layout.overlayTop, 12);
    assert.equal(layout.overlayHeight, 440);
    assert.equal(layout.modalMaxHeight, 420);
    assert.equal(layout.isKeyboardOpen, true);
});

test('computeShareModalViewportLayout preserves usable minimum height on ultra-short viewports', () => {
    const layout = computeShareModalViewportLayout({
        innerHeight: 640,
        vvHeight: 200,
        vvOffsetTop: 0,
        paddingY: 16
    });
    assert.equal(layout.overlayHeight, 240);
    assert.equal(layout.modalMaxHeight, 224);
});

test('parseShareTags splits Arabic/English commas, strips #, deduplicates, and caps length', () => {
    const tags = parseShareTags('#Python، تفاعلي, python-lab, #Python, [تلخيص], tag5, tag6, tag7');
    assert.deepEqual(tags, ['Python', 'تفاعلي', 'python-lab', 'تلخيص', 'tag5', 'tag6']);

    const longTag = parseShareTags('SuperLongUnbrokenTagNameExceedingTwentyFourCharacters');
    assert.equal(longTag[0].length, 24);
});

test('sanitizeShareHttpsUrl permits only valid https URLs', () => {
    assert.equal(sanitizeShareHttpsUrl('  https://github.com/example/repo  '), 'https://github.com/example/repo');
    assert.equal(sanitizeShareHttpsUrl('http://github.com/example/repo'), '');
    assert.equal(sanitizeShareHttpsUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeShareHttpsUrl('not a url'), '');
});

test('sanitizeShareVideoUrl rejects temporary blob URLs and accepts persistent server/https URLs', () => {
    assert.equal(sanitizeShareVideoUrl('blob:https://example.com/1234-5678'), '');
    assert.equal(sanitizeShareVideoUrl('blob:http://localhost:3000/abc', { allowDataUrl: true }), '');
    assert.equal(sanitizeShareVideoUrl('/api/videos/vid_12345678abcdef'), '/api/videos/vid_12345678abcdef');
    assert.equal(sanitizeShareVideoUrl('https://cdn.example.com/demo.webm'), 'https://cdn.example.com/demo.webm');
    assert.equal(sanitizeShareVideoUrl('data:video/webm;base64,AAAA', { allowDataUrl: false }), '');
    assert.equal(sanitizeShareVideoUrl('data:video/webm;base64,AAAA', { allowDataUrl: true }), 'data:video/webm;base64,AAAA');
});

test('normalizeShareVideoMeta attaches persistent server video IDs and strips ephemeral blobs', () => {
    assert.equal(normalizeShareVideoMeta({ url: 'blob:http://localhost:3000/temp', mime: 'video/webm' }, { allowDataUrl: true }), null);

    const serverMeta = normalizeShareVideoMeta({
        kind: 'id',
        id: 'vid_abcdef1234567890',
        mime: 'video/webm;codecs=vp9'
    }, {
        resolveById: (id) => 'https://example.com/api/videos/' + id
    });
    assert.deepEqual(serverMeta, {
        kind: 'id',
        id: 'vid_abcdef1234567890',
        src: 'https://example.com/api/videos/vid_abcdef1234567890',
        mime: 'video/webm'
    });

    assert.deepEqual(buildVideoShareMetaLines(serverMeta), [
        '[pvideo:vid_abcdef1234567890]',
        '[pvideomime:video/webm]'
    ]);
});

test('canPersistVideoDataUrlLocally enforces safe localStorage byte threshold', () => {
    assert.equal(canPersistVideoDataUrlLocally(0), false);
    assert.equal(canPersistVideoDataUrlLocally(512 * 1024), true);
    assert.equal(canPersistVideoDataUrlLocally(MAX_LOCAL_VIDEO_BYTES), true);
    assert.equal(canPersistVideoDataUrlLocally(MAX_LOCAL_VIDEO_BYTES + 1), false);
});

test('parseProjectContentMeta separates technical specs, tags, links, and media cleanly for both desktop and mobile', () => {
    const { parseProjectContentMeta } = require('../share-project-utils.js');
    const raw = [
        'ملخص المشروع التفاعلي للطلاب',
        'عدد الشرائح: 6',
        'المدة الإجمالية: 18 ثانية',
        'demo-video.webm',
        '[ptags:علوم، فيزياء]',
        '[plink:https://github.com/example/physics-lab]'
    ].join('\n');
    const meta = parseProjectContentMeta(raw, { id: 'p1' });
    assert.equal(meta.summaryText, 'ملخص المشروع التفاعلي للطلاب');
    assert.deepEqual(meta.techSpecs, [
        'عدد الشرائح: 6',
        'المدة الإجمالية: 18 ثانية',
        'demo-video.webm'
    ]);
    assert.deepEqual(meta.tags, ['علوم', 'فيزياء']);
    assert.equal(meta.link, 'https://github.com/example/physics-lab');
});

test('shared project card wiring eliminates legacy duplicate mobile/error branches across JS and CSS', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const spuSrc = fs.readFileSync(path.resolve(__dirname, '../share-project-utils.js'), 'utf8');
    const appSrc = fs.readFileSync(path.resolve(__dirname, '../app.js'), 'utf8');
    const socialSrc = fs.readFileSync(path.resolve(__dirname, '../win-social-study.js'), 'utf8');
    const cssSrc = fs.readFileSync(path.resolve(__dirname, '../design-system.css'), 'utf8');

    // Single shared card & detail dialog component
    assert.match(spuSrc, /function buildProjectCardElement/);
    assert.match(spuSrc, /function openProjectDetailDialog/);
    assert.match(spuSrc, /إرسال إلى الملاحظات/);
    assert.match(spuSrc, /عرض التفاصيل/);
    assert.match(spuSrc, /معاينة الفيديو غير متوفرة حالياً/);
    assert.match(spuSrc, /sp-social-card/);
    assert.doesNotMatch(spuSrc, /sp-video-error/);
    assert.doesNotMatch(spuSrc, /isMobile/);

    // Both cloud and local modules reuse the single shared component (no old red banner or cluttered card branch)
    assert.match(appSrc, /buildProjectCardElement/);
    assert.match(appSrc, /openProjectDetailDialog/);
    assert.match(socialSrc, /buildProjectCardElement/);
    assert.match(socialSrc, /openProjectDetailDialog/);
    assert.doesNotMatch(appSrc, /sp-video-error/);
    assert.doesNotMatch(socialSrc, /sp-video-error/);
    assert.doesNotMatch(socialSrc, /onclick[\s\S]{0,20}markProjectUseful\(/);
    assert.doesNotMatch(socialSrc, /onclick[\s\S]{0,20}reportProject\(/);
    assert.doesNotMatch(socialSrc, /sp-card-badges/);

    // Responsive CSS: desktop centered feed + inline publish + bot clearance, mobile compact + bottom nav clearance
    assert.match(cssSrc, /@media\s*\(min-width:\s*768px\)[\s\S]*#section-sharing\s*>\s*\.card\.sp-shell-card[\s\S]*max-width:\s*760px/);
    assert.match(cssSrc, /@media\s*\(min-width:\s*768px\)[\s\S]*\.sp-header-compact\s*\{[^}]*justify-content:\s*flex-start/);
    assert.match(cssSrc, /padding-inline-end:\s*96px/);
    assert.match(cssSrc, /calc\(96px \+ env\(safe-area-inset-bottom\)\)/);
    assert.doesNotMatch(cssSrc, /\.sp-header-row\s*>\s*button\s*\{\s*width:\s*100%/);
    assert.doesNotMatch(cssSrc, /\.sp-video-error\s*\{[^}]*#fca5a5/);
});
