const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const utils = require('../note-graph-pdf-utils.js');

const SAMPLE_DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

test('computeScaledDimensions caps width at 900px and keeps aspect ratio', () => {
    const down = utils.computeScaledDimensions(1800, 900, 900);
    assert.equal(down.width, 900);
    assert.equal(down.height, 450);
    assert.equal(down.scale, 0.5);

    const same = utils.computeScaledDimensions(640, 360, 900);
    assert.equal(same.width, 640);
    assert.equal(same.height, 360);
    assert.equal(same.scale, 1);
});

test('buildGraphNotePayload emits unified payload and rejects unsafe image URLs', () => {
    const createdAt = 1734567890000;
    const payload = utils.buildGraphNotePayload({
        expression: 'x^2 - 2*x + 1',
        imageDataUrl: SAMPLE_DATA_URL,
        width: 900,
        height: 450,
        mime: 'image/jpeg',
        createdAt
    });
    assert.equal(payload.type, 'graph');
    assert.equal(payload.formula, 'f(x) = x^2 - 2*x + 1');
    assert.match(payload.title, /f\(x\) = x\^2 - 2\*x \+ 1/);
    assert.equal(payload.imageDataUrl, SAMPLE_DATA_URL);
    assert.equal(payload.createdAt, createdAt);
    assert.equal(payload.attachment.hasImage, true);
    assert.equal(payload.attachment.imageDataUrl, SAMPLE_DATA_URL);
    assert.equal(payload.attachment.width, 900);
    assert.equal(payload.attachment.height, 450);

    const unsafe = utils.buildGraphNotePayload({
        formula: 'f(x) = sin(x)',
        imageDataUrl: 'javascript:alert(1)',
        url: 'blob:https://example.com/temp',
        captureFailed: true,
        captureError: 'Canvas blank'
    });
    assert.equal(unsafe.imageDataUrl, '');
    assert.equal(unsafe.attachment.url, '');
    assert.equal(unsafe.attachment.hasImage, false);
    assert.equal(unsafe.attachment.captureFailed, true);
});

test('normalizeNoteRecord preserves graph attachments across save/edit/reload and migrates legacy graphAttachments', () => {
    const note = utils.normalizeNoteRecord({
        id: 42,
        title: 'ملخص الدوال التربيعية',
        content: 'تحليل دالة من الدرجة الثانية',
        htmlContent: '<p>الدالة الأساسية هي f(x) = x^2 - 4</p>',
        attachments: [
            { id: 'pdf_1', type: 'pdf', name: 'lesson.pdf' },
            { id: 'graph_1', type: 'graph', formula: 'f(x) = x^2 - 4', imageDataUrl: SAMPLE_DATA_URL, createdAt: 1000 }
        ],
        graphAttachments: [
            { id: 'graph_1', formula: 'f(x) = x^2 - 4', imageDataUrl: SAMPLE_DATA_URL },
            { id: 'graph_2', formula: 'f(x) = sin(x)', imageDataUrl: SAMPLE_DATA_URL, createdAt: 2000 }
        ]
    });

    assert.equal(note.attachments.length, 3);
    const graphs = utils.getGraphAttachments(note);
    assert.equal(graphs.length, 2);
    assert.equal(graphs[0].imageDataUrl, SAMPLE_DATA_URL);
    assert.equal(graphs[1].formula, 'f(x) = sin(x)');

    const summary = utils.getNoteAttachmentSummary(note);
    assert.equal(summary.graphCount, 2);
    assert.equal(summary.pdfCount, 1);
    assert.equal(summary.previewImageSrc, SAMPLE_DATA_URL);
    assert.equal(summary.latestFormula, 'f(x) = sin(x)');
});

test('wrapMathBidiHtml isolates math expressions in Arabic RTL without mutating HTML attributes or code blocks', () => {
    const input = '<p>نرسم الدالة f(x) = (x - 2)^2 + 1 على المجال المطلوب، ثم نحسب $a + b = c$.</p><code>f(x) = x</code><img src="https://example.com/a.png" alt="f(x) = x" />';
    const out = utils.wrapMathBidiHtml(input);

    assert.match(out, /unicode-bidi:isolate;direction:ltr;display:inline-block;">f\(x\) = \(x - 2\)\^2 \+ 1<\/span>/);
    assert.match(out, /unicode-bidi:isolate;direction:ltr;display:inline-block;">\$a \+ b = c\$<\/span>/);
    assert.match(out, /<code>f\(x\) = x<\/code>/, 'must not rewrite inside <code>');
    assert.match(out, /alt="f\(x\) = x"/, 'must not mutate HTML attribute values');
});

test('buildPdfDocumentMarkup generates clean RTL multi-note markup with fonts, bidi isolation, break protection, and image fallbacks', () => {
    const notes = [
        {
            id: 1,
            title: 'الدوال التربيعية',
            tag: '📐 رياضيات',
            htmlContent: '<p>ندرس المنحنى f(x) = x^2 - 1 في معلم متعامد.</p>',
            attachments: [
                { id: 'g1', type: 'graph', title: 'منحنى f(x) = x^2 - 1', formula: 'f(x) = x^2 - 1', imageDataUrl: SAMPLE_DATA_URL, createdAt: 1734567890000 }
            ]
        },
        {
            id: 2,
            title: 'الدوال المثلثية',
            tag: '📚 درس',
            htmlContent: '<p>مثال بدون صورة للمنحنى.</p>',
            attachments: [
                { id: 'g2', type: 'graph', title: 'منحنى f(x) = cos(x)', formula: 'f(x) = cos(x)', imageDataUrl: '', createdAt: 1734567895000 }
            ]
        }
    ];

    const html = utils.buildPdfDocumentMarkup(notes, { title: 'مراجعة الرياضيات' });
    assert.match(html, /dir="rtl"/);
    assert.match(html, /IBM Plex Sans Arabic/);
    assert.match(html, /unicode-bidi:\s*isolate/);
    assert.match(html, /break-inside:\s*avoid/);
    assert.match(html, /page-break-inside:\s*avoid/);
    assert.match(html, /max-width:\s*100%/);
    assert.match(html, /height:\s*auto/);
    assert.match(html, /عدد الملاحظات: 2/);
    assert.match(html, /عدد المنحنيات: 2/);
    assert.match(html, /data:image\/jpeg;base64,/);
    assert.match(html, /تم حفظ المعادلة بدون صورة للمنحنى/);
    assert.match(html, /display:\s*none\s*!important/, 'interactive controls must be hidden in PDF');
});

test('captureGraphVisual returns clear error when target element is missing', async () => {
    const res = await utils.captureGraphVisual(null);
    assert.equal(res.ok, false);
    assert.ok(res.error);
});

test('normalizeAxisConfig parses combined label/unit strings, Arabic digits, and rejects invalid perCm', () => {
    const parsed = utils.normalizeAxisConfig({ label: 'الزمن (s)', unit: '', perCm: '٢٫٥' });
    assert.equal(parsed.label, 'الزمن');
    assert.equal(parsed.unit, 's');
    assert.equal(parsed.perCm, 2.5);

    const fallback = utils.normalizeAxisConfig({ label: 'السرعة', unit: 'm/s', perCm: -5 }, utils.DEFAULT_Y_AXIS);
    assert.equal(fallback.perCm, 10);

    const legend = utils.formatScaleLegend(
        { label: 'الزمن', unit: 's', perCm: 1 },
        { label: 'السرعة', unit: 'm/s', perCm: 10 }
    );
    assert.equal(legend, 'السلم: محور الفواصل 1cm = 1s | محور التراتيب 1cm = 10m/s');
});

test('computeGraphResultSummary computes f(evalX), f(0), and range', () => {
    const pts = [
        { x: -2, y: 4 },
        { x: 0, y: 0 },
        { x: 2, y: 4 },
        { x: 4, y: 16 }
    ];
    const summary = utils.computeGraphResultSummary(pts, { yUnit: 'm/s', evalX: 3, evalY: 9 });
    assert.equal(summary.evalX, 3);
    assert.equal(summary.evalY, 9);
    assert.equal(summary.yAtZero, 0);
    assert.equal(summary.yMin, 0);
    assert.equal(summary.yMax, 16);
    assert.match(summary.text, /f\(3\) = 9 m\/s/);
    assert.match(summary.text, /f\(0\) = 0 m\/s/);
    assert.match(summary.text, /المدى: \[0 ; 16\] m\/s/);
});

test('generateVectorGraphSvg emits true-cm SVG with #FFFFFF bg, discontinuity gap splitting, and escaped labels', () => {
    const pts = [
        { x: -2, y: 4 },
        { x: -1, y: 1 },
        { x: 0, y: null },
        { x: 1, y: 2 },
        { x: 2, y: 8 }
    ];
    const gen = utils.generateVectorGraphSvg({
        id: 'test_svg_1',
        formula: 'f(x) = x^2',
        points: pts,
        xAxis: { label: 'الزمن <script>', unit: 's', perCm: 1 },
        yAxis: { label: 'السرعة', unit: 'm/s', perCm: 10 },
        gridColsCm: 12,
        gridRowsCm: 8,
        evalX: 2,
        evalY: 8
    });

    assert.equal(gen.gridColsCm, 12);
    assert.equal(gen.gridRowsCm, 8);
    assert.ok(gen.physicalWidthCm > 12 && gen.physicalWidthCm <= 16);
    assert.ok(gen.physicalHeightCm > 8 && gen.physicalHeightCm <= 12);
    assert.match(gen.svgMarkup, new RegExp(`width="${gen.physicalWidthCm}cm"`));
    assert.match(gen.svgMarkup, new RegExp(`height="${gen.physicalHeightCm}cm"`));
    assert.match(gen.svgMarkup, /fill="#FFFFFF"/);
    assert.match(gen.svgMarkup, /data-x-per-cm="1"/);
    assert.match(gen.svgMarkup, /data-y-per-cm="10"/);
    assert.doesNotMatch(gen.svgMarkup, /<script>/i);
    assert.match(gen.svgMarkup, /&lt;script&gt;/);
    // Two separate M commands because y=null creates a discontinuity gap
    const pathMatch = gen.svgMarkup.match(/<path d="([^"]+)"/);
    assert.ok(pathMatch, 'expected SVG <path>');
    assert.equal((pathMatch[1].match(/M/g) || []).length, 2, 'null point must split path into 2 segments');
    assert.match(gen.svgMarkup, /<circle /);
});

test('buildGraphNotePayload auto-generates lightweight SVG and preserves structured metadata on normalizeNoteRecord', () => {
    const payload = utils.buildGraphNotePayload({
        expression: '2*x',
        xAxis: { label: 'الزمن', unit: 's', perCm: 1 },
        yAxis: { label: 'السرعة', unit: 'm/s', perCm: 10 },
        points: [{ x: 0, y: 0 }, { x: 2, y: 4 }, { x: 4, y: 8 }],
        evalX: 2,
        evalY: 4,
        createdAt: 1734567900000
    });

    assert.equal(payload.attachment.format, 'svg');
    assert.equal(payload.attachment.hasVisual, true);
    assert.equal(payload.attachment.align, 'center');
    assert.equal(payload.attachment.displayMode, 'clean');
    assert.equal(payload.attachment.flow, 'block');
    assert.equal(payload.attachment.widthPercent, null);
    assert.equal(payload.attachment.widthCm, null);
    assert.equal(payload.attachment.scaleLegend, 'السلم: محور الفواصل 1cm = 1s | محور التراتيب 1cm = 10m/s');
    assert.match(payload.attachment.result, /f\(2\) = 4 m\/s/);
    assert.ok(payload.attachment.svgMarkup.startsWith('<svg'));
    assert.equal(payload.attachment.imageDataUrl, '');

    const reloaded = utils.normalizeNoteRecord({
        id: 77,
        title: 'حركة مستقيمة',
        attachments: [payload.attachment]
    });
    const g = utils.getGraphAttachments(reloaded)[0];
    assert.equal(g.xAxis.unit, 's');
    assert.equal(g.yAxis.perCm, 10);
    assert.equal(g.points.length, 3);
    assert.equal(g.align, 'center');
    assert.equal(g.displayMode, 'clean');
    assert.equal(g.flow, 'block');
    assert.equal(g.scaleLegend, payload.attachment.scaleLegend);

    const summary = utils.getNoteAttachmentSummary(reloaded);
    assert.ok(summary.previewImageSrc.startsWith('data:image/svg+xml;charset=utf-8,'));
    assert.equal(summary.latestScaleLegend, payload.attachment.scaleLegend);

    // Clean-sheet default omits cluttering captions/metadata in PDF while keeping vector SVG & RTL stage
    const cleanPdfHtml = utils.buildPdfDocumentMarkup([reloaded], { title: 'تقرير الفيزياء' });
    assert.match(cleanPdfHtml, /<div class="pdf-graph-stage align-center" dir="ltr"/);
    assert.match(cleanPdfHtml, /class="pdf-graph-svg-wrap"/);
    assert.match(cleanPdfHtml, /<svg/);
    assert.match(cleanPdfHtml, /break-inside:\s*avoid/);
    assert.doesNotMatch(cleanPdfHtml, /class="pdf-graph-scale-legend"/);
    assert.doesNotMatch(cleanPdfHtml, /class="pdf-graph-result"/);
    assert.doesNotMatch(cleanPdfHtml, /class="pdf-graph-formula"/);
    assert.doesNotMatch(cleanPdfHtml, /class="pdf-graph-physical-note"/);
    assert.match(cleanPdfHtml, /max-width:\s*718px/);
    assert.match(cleanPdfHtml, /max-width:\s*none\s*!important/);

    // Explicit full mode renders equation, result, and scale legend captions
    const fullNote = utils.normalizeNoteRecord({
        id: 78,
        title: 'حركة مستقيمة — تفصيلي',
        attachments: [{ ...payload.attachment, displayMode: 'full' }]
    });
    const fullPdfHtml = utils.buildPdfDocumentMarkup([fullNote], { title: 'تقرير الفيزياء' });
    assert.match(fullPdfHtml, /class="pdf-graph-scale-legend"/);
    assert.match(fullPdfHtml, /class="pdf-graph-result"/);
    assert.match(fullPdfHtml, /class="pdf-graph-formula"/);
    assert.match(fullPdfHtml, /السلم: محور الفواصل 1cm = 1s \| محور التراتيب 1cm = 10m\/s/);
});

test('graph layout normalizers clamp width bounds and preserve explicit alignment, displayMode, and flow', () => {
    assert.equal(utils.normalizeGraphAlign('left'), 'left');
    assert.equal(utils.normalizeGraphAlign('right'), 'right');
    assert.equal(utils.normalizeGraphAlign('invalid'), 'center');

    assert.equal(utils.normalizeGraphDisplayMode('full'), 'full');
    assert.equal(utils.normalizeGraphDisplayMode('clean'), 'clean');
    assert.equal(utils.normalizeGraphDisplayMode('unknown'), 'clean');

    assert.equal(utils.normalizeGraphFlow('wrap'), 'wrap');
    assert.equal(utils.normalizeGraphFlow('inline'), 'wrap');
    assert.equal(utils.normalizeGraphFlow('block'), 'block');
    assert.equal(utils.normalizeGraphFlow('unknown'), 'block');

    assert.equal(utils.normalizeGraphWidthPercent(10), 25);
    assert.equal(utils.normalizeGraphWidthPercent(140), 100);
    assert.equal(utils.normalizeGraphWidthPercent(62.46), 62.5);
    assert.equal(utils.normalizeGraphWidthPercent('bad'), null);
    assert.equal(utils.normalizeGraphWidthPercent(null), null);

    assert.equal(utils.normalizeGraphWidthCm(11.345), 11.35);
    assert.equal(utils.normalizeGraphWidthCm(-2), null);
    assert.equal(utils.normalizeGraphWidthCm(0), null);

    assert.equal(utils.getGraphAlignMarginCss('left'), 'margin-left:0;margin-right:auto;');
    assert.equal(utils.getGraphAlignMarginCss('right'), 'margin-left:auto;margin-right:0;');
    assert.equal(utils.getGraphAlignMarginCss('center'), 'margin-left:auto;margin-right:auto;');
});

test('PDF export honors physical LTR-safe alignment, resized SVG width, wrap float, and strips editor chrome', () => {
    const base = utils.buildGraphNotePayload({
        expression: 'x^2',
        points: [{ x: -2, y: 4 }, { x: 0, y: 0 }, { x: 2, y: 4 }],
        align: 'left',
        displayMode: 'clean',
        flow: 'wrap',
        widthPercent: 55,
        widthCm: 10.45
    });

    const leftWrapNote = utils.normalizeNoteRecord({ id: 90, title: 'محاذاة يسار مع التفاف', attachments: [base.attachment] });
    const leftHtml = utils.buildPdfDocumentMarkup([leftWrapNote], { title: 'اختبار المحاذاة' });
    assert.match(leftHtml, /class="pdf-graph-stage align-left is-wrap" dir="ltr"/);
    assert.match(leftHtml, /float:left;/);
    assert.match(leftHtml, /width:55%;/);
    assert.match(leftHtml, /class="pdf-graph-svg-wrap is-resized"/);
    assert.match(leftHtml, /width:100%;height:auto;max-width:100%;/);

    const rightBlock = utils.buildGraphNotePayload({
        expression: 'x^2',
        points: [{ x: -2, y: 4 }, { x: 0, y: 0 }, { x: 2, y: 4 }],
        align: 'right',
        flow: 'block',
        widthPercent: 60
    });
    const rightHtml = utils.buildPdfDocumentMarkup([utils.normalizeNoteRecord({ id: 91, title: 'محاذاة يمين', attachments: [rightBlock.attachment] })]);
    assert.match(rightHtml, /class="pdf-graph-stage align-right" dir="ltr"/);
    assert.match(rightHtml, /margin-left:auto;margin-right:0;/);
    assert.match(rightHtml, /width:60%;/);

    // Center or oversized (>75%) wrap requests must NOT float
    const centerNoWrap = utils.buildGraphNotePayload({
        expression: 'x',
        points: [{ x: 0, y: 0 }, { x: 2, y: 2 }],
        align: 'center',
        flow: 'wrap',
        widthPercent: 50
    });
    const centerHtml = utils.buildPdfDocumentMarkup([utils.normalizeNoteRecord({ id: 92, title: 'وسط', attachments: [centerNoWrap.attachment] })]);
    const centerBody = centerHtml.replace(/<style[\s\S]*?<\/style>/i, '');
    assert.doesNotMatch(centerBody, /is-wrap/);
    assert.doesNotMatch(centerBody, /float:/);

    // Editor chrome stripping removes handles, floating toolbar, size badge, inline editor, actions, drop indicator, drag ghost, and selection/drag classes
    const dirtyEditor = [
        '<div class="note-graph-card is-selected is-free drag-source is-dragging is-pressing" style="position:absolute;left:22%;top:120px;" data-graph-id="g1">',
        '<span class="nt-grip no-print">⠿ نقل</span>',
        '<div class="note-graph-float-bar no-print"><button>حذف</button></div>',
        '<div class="note-graph-size-badge no-print">60% • 11.4cm</div>',
        '<div class="drag-ghost no-print">ghost</div>',
        '<span class="ni-h ni-br no-print"></span>',
        '<div class="note-graph-inline-editor no-print"><input /></div>',
        '<div class="graph-card-actions no-print"><button>تعديل</button></div>',
        '<p>نص الملاحظة</p>',
        '</div>'
    ].join('');
    const cleaned = utils.stripEditorUiChromeHtml(dirtyEditor);
    assert.doesNotMatch(cleaned, /note-graph-float-bar/);
    assert.doesNotMatch(cleaned, /note-graph-size-badge/);
    assert.doesNotMatch(cleaned, /nt-grip/);
    assert.doesNotMatch(cleaned, /drag-ghost/);
    assert.doesNotMatch(cleaned, /ni-h/);
    assert.doesNotMatch(cleaned, /note-graph-inline-editor/);
    assert.doesNotMatch(cleaned, /graph-card-actions/);
    assert.doesNotMatch(cleaned, /is-selected/);
    assert.doesNotMatch(cleaned, /is-free/);
    assert.doesNotMatch(cleaned, /drag-source/);
    assert.doesNotMatch(cleaned, /is-dragging/);
    assert.doesNotMatch(cleaned, /is-pressing/);
    assert.match(cleaned, /نص الملاحظة/);
});

test('normalizeGraphOrder and sortGraphsByOrder preserve persisted drag order in editor and PDF export', () => {
    assert.equal(utils.normalizeGraphOrder(0), 0);
    assert.equal(utils.normalizeGraphOrder(2.9), 2);
    assert.equal(utils.normalizeGraphOrder(-1), null);
    assert.equal(utils.normalizeGraphOrder('bad'), null);
    assert.equal(utils.normalizeGraphOrder(null), null);

    const gA = utils.buildGraphNotePayload({ id: 'g_a', formula: 'f(x) = x + 1', order: 2, points: [{ x: 0, y: 1 }, { x: 2, y: 3 }] }).attachment;
    const gB = utils.buildGraphNotePayload({ id: 'g_b', formula: 'f(x) = x^2', order: 0, points: [{ x: 0, y: 0 }, { x: 2, y: 4 }] }).attachment;
    const gC = utils.buildGraphNotePayload({ id: 'g_c', formula: 'f(x) = 3*x', order: 1, points: [{ x: 0, y: 0 }, { x: 2, y: 6 }] }).attachment;
    const gUnordered = utils.buildGraphNotePayload({ id: 'g_u', formula: 'f(x) = 5', points: [{ x: 0, y: 5 }, { x: 2, y: 5 }] }).attachment;

    const note = utils.normalizeNoteRecord({
        id: 101,
        title: 'ملاحظة مرتبة',
        attachments: [gA, gUnordered, gB, gC]
    });
    const orderedIds = utils.getGraphAttachments(note).map(g => g.id);
    assert.deepEqual(orderedIds, ['g_b', 'g_c', 'g_a', 'g_u']);

    // Verify full-mode PDF renders graphs in the persisted drag order
    const fullNote = utils.normalizeNoteRecord({
        id: 102,
        title: 'ترتيب الطباعة',
        attachments: [
            { ...gA, displayMode: 'full' },
            { ...gB, displayMode: 'full' },
            { ...gC, displayMode: 'full' }
        ]
    });
    const pdfHtml = utils.buildPdfDocumentMarkup([fullNote], { title: 'ترتيب المنحنيات' });
    const posB = pdfHtml.indexOf('f(x) = x^2');
    const posC = pdfHtml.indexOf('f(x) = 3*x');
    const posA = pdfHtml.indexOf('f(x) = x + 1');
    assert.ok(posB > 0 && posC > posB && posA > posC, 'PDF must honor persisted graph order');
});

test('normalizeGraphLeftPct and normalizeGraphTopPx persist free placement and PDF preserves horizontal placement cleanly', () => {
    assert.equal(utils.normalizeGraphLeftPct(null, 55), null);
    assert.equal(utils.normalizeGraphLeftPct('bad', 55), null);
    assert.equal(utils.normalizeGraphLeftPct(-10, 55), 0);
    assert.equal(utils.normalizeGraphLeftPct(80, 55), 45);
    assert.equal(utils.normalizeGraphLeftPct(24.567, 55), 24.57);

    assert.equal(utils.normalizeGraphTopPx(null), null);
    assert.equal(utils.normalizeGraphTopPx('bad'), null);
    assert.equal(utils.normalizeGraphTopPx(-25), 0);
    assert.equal(utils.normalizeGraphTopPx(148.6), 149);
    assert.equal(utils.normalizeGraphTopPx(9000), 4000);

    const positioned = utils.buildGraphNotePayload({
        expression: 'x^2',
        points: [{ x: -2, y: 4 }, { x: 0, y: 0 }, { x: 2, y: 4 }],
        widthPercent: 55,
        free: true,
        leftPct: 32.4,
        topPx: 140
    });
    const note = utils.normalizeNoteRecord({ id: 202, title: 'موضع حر', attachments: [positioned.attachment] });
    const g = utils.getGraphAttachments(note)[0];
    assert.equal(g.free, true);
    assert.equal(g.leftPct, 32.4);
    assert.equal(g.topPx, 140);

    const pdfHtml = utils.buildPdfDocumentMarkup([note], { title: 'امتحان' });
    assert.match(pdfHtml, /margin-left:32\.4%;margin-right:auto;/);
    assert.match(pdfHtml, /data-free="true" data-left-pct="32\.4" data-top-px="140"/);
    assert.match(pdfHtml, /break-inside:avoid/);
    assert.doesNotMatch(pdfHtml, /translate3d/);
});

test('Pipeline integration wiring exists in index.html, win-calc-graph.js, win-notes.js, note-editor-v2.js, note-editor-utils.js, notes-sync.js, and styles_1.css', () => {
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    const calcJs = fs.readFileSync(path.resolve(__dirname, '../win-calc-graph.js'), 'utf8');
    const notesJs = fs.readFileSync(path.resolve(__dirname, '../win-notes.js'), 'utf8');
    const editorV2Js = fs.readFileSync(path.resolve(__dirname, '../note-editor-v2.js'), 'utf8');
    const editorUtilsJs = fs.readFileSync(path.resolve(__dirname, '../note-editor-utils.js'), 'utf8');
    const graphPdfUtilsJs = fs.readFileSync(path.resolve(__dirname, '../note-graph-pdf-utils.js'), 'utf8');
    const syncJs = fs.readFileSync(path.resolve(__dirname, '../notes-sync.js'), 'utf8');
    const stylesCss = fs.readFileSync(path.resolve(__dirname, '../styles_1.css'), 'utf8');

    assert.match(indexHtml, /note-graph-pdf-utils\.js/);
    assert.match(indexHtml, /id="sendGraphToNoteBtn"/);
    assert.match(indexHtml, /id="xAxisLabelInput"/);
    assert.match(indexHtml, /id="xAxisUnitInput"/);
    assert.match(indexHtml, /id="xAxisPerCmInput"/);
    assert.match(indexHtml, /id="yAxisLabelInput"/);
    assert.match(indexHtml, /id="yAxisUnitInput"/);
    assert.match(indexHtml, /id="yAxisPerCmInput"/);
    assert.match(indexHtml, /id="graphScaleLegendPreview"/);
    assert.match(indexHtml, /id="noteGraphAttachments"/);
    assert.match(indexHtml, /id="notePdfExportStatus"/);
    assert.match(indexHtml, /exportAllNotesAsPDF/);

    assert.match(calcJs, /#FFFFFF/);
    assert.match(calcJs, /generateVectorGraphSvg/);
    assert.match(calcJs, /updateGraphFromControls/);
    assert.match(calcJs, /captureAndSendGraphToNote/);
    assert.match(calcJs, /تم إرسال المعادلة والرسم/);

    assert.match(notesJs, /appendGraphToActiveNote/);
    assert.match(notesJs, /renderNoteGraphAttachments/);
    assert.match(notesJs, /updateNoteGraphScale/);
    assert.match(notesJs, /updateNoteGraphLayout/);
    assert.match(notesJs, /reorderNoteGraph/);
    assert.match(notesJs, /data-note-id/);
    assert.match(notesJs, /draggable.*false/);
    assert.match(notesJs, /nt-grip/);
    assert.match(notesJs, /is-free/);
    assert.match(notesJs, /clearNoteSelection/);
    assert.match(notesJs, /cancelActiveNoteDrag/);
    assert.match(notesJs, /isNoteGraphResizing/);
    assert.match(notesJs, /selectedGraphId/);
    assert.match(notesJs, /setSelectedGraphId/);
    assert.match(notesJs, /Escape/);
    assert.match(notesJs, /computeBoxResize/);
    assert.match(notesJs, /note-graph-float-bar/);
    assert.match(notesJs, /note-graph-size-badge/);
    assert.match(notesJs, /note-graph-inline-editor/);
    assert.match(notesJs, /PRINTABLE_A4_WIDTH_PX/);
    assert.match(notesJs, /waitForArabicFonts/);
    assert.match(notesJs, /waitForImagesDecoded/);
    assert.match(notesJs, /exportAllNotesAsPDF/);
    assert.match(notesJs, /QuotaExceededError/);

    assert.match(editorUtilsJs, /computeFreeDropPosition/);
    assert.match(editorV2Js, /computeFreeDropPosition/);
    assert.match(editorV2Js, /LONG_PRESS_MS\s*=\s*450/);
    assert.match(editorV2Js, /pageRef/);
    assert.match(editorV2Js, /notePageSheet/);
    assert.match(editorV2Js, /onPointerDown/);
    assert.match(editorV2Js, /onPointerMove/);
    assert.match(editorV2Js, /onPointerUp/);
    assert.match(editorV2Js, /onPointerCancel/);
    assert.match(editorV2Js, /onTouchMove/);
    assert.match(editorV2Js, /startDrag/);
    assert.match(editorV2Js, /finishDrag/);
    assert.match(editorV2Js, /cancelActiveDrag/);
    assert.match(editorV2Js, /cancelActiveNoteDrag/);
    assert.match(editorV2Js, /setSelectedGraphId/);
    assert.match(editorV2Js, /isNoteGraphResizing/);
    assert.match(editorV2Js, /drag-ghost/);
    assert.match(editorV2Js, /drag-source/);
    assert.match(editorV2Js, /is-dragging/);
    assert.match(editorV2Js, /is-pressing/);
    assert.match(editorV2Js, /dragstart/);
    assert.match(editorV2Js, /pointercancel/);
    assert.match(editorV2Js, /dblclick/);

    // Ensure removed custom graph-only drag/snap/two-finger/keyboard-blocker code does not remain
    const forbiddenPattern = /graph-drag-ghost|graph-snap-guide|computeGraphSnapOffset|renderGraphSnapGuides|secondFingerTapState|armGraphMove|armedGraphMove|moveGraphToClientPoint|graphPressState|activeGraphDrag|startGraphDrag|finishGraphDrag|cancelGraphDrag|cancelGraphPress|isMobileKeyboardOpen/;
    assert.doesNotMatch(notesJs, forbiddenPattern);
    assert.doesNotMatch(editorV2Js, forbiddenPattern);
    assert.doesNotMatch(graphPdfUtilsJs, forbiddenPattern);
    assert.doesNotMatch(stylesCss, forbiddenPattern);

    assert.match(syncJs, /normalizeNoteRecord/);
    assert.match(syncJs, /loadNoteIntoEditor/);

    assert.match(stylesCss, /body\.ssp-printing-pdf/);
    assert.match(stylesCss, /\.graph-scale-controls/);
    assert.match(stylesCss, /\.note-page-sheet\s*\{[^}]*position:\s*relative/);
    assert.match(stylesCss, /\.note-graph-attachments\s*\{[^}]*position:\s*static/);
    assert.doesNotMatch(stylesCss, /#wordRichEditor\s*\{[^}]*45vh/);
    assert.match(stylesCss, /\.note-graph-stage/);
    assert.match(stylesCss, /\.note-graph-card\s*\{[^}]*touch-action:\s*auto/);
    assert.match(stylesCss, /\.note-graph-card\.is-selected/);
    assert.match(stylesCss, /\.note-graph-card\.is-pressing/);
    assert.match(stylesCss, /\.note-graph-card\.is-dragging[^}]*touch-action:\s*none/);
    assert.match(stylesCss, /\.note-graph-card\s+\.nt-grip/);
    assert.match(stylesCss, /\.note-graph-card\.is-free/);
    assert.match(stylesCss, /\.note-graph-card\.drag-source/);
    assert.match(stylesCss, /\.drag-ghost/);
    assert.match(stylesCss, /-webkit-touch-callout:\s*none/);
    assert.match(stylesCss, /\.note-graph-float-bar[^}]*bottom:\s*-48px/);
    assert.match(stylesCss, /\.note-graph-svg-wrap svg[^}]*pointer-events:\s*none/);
    assert.match(stylesCss, /\.note-graph-img[^}]*pointer-events:\s*none/);
    assert.match(stylesCss, /\.note-graph-svg-wrap\.is-resized svg/);
    assert.match(stylesCss, /\.pdf-graph-svg-wrap:not\(\.is-resized\) svg/);
    assert.match(stylesCss, /\.pdf-graph-svg-wrap\.is-resized svg/);
    assert.match(stylesCss, /break-inside:\s*avoid/);
    assert.match(stylesCss, /unicode-bidi:\s*isolate/);
});

