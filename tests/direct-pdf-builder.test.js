const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const builder = require('../direct-pdf-builder.js');

test('DirectPdfBuilder wraps Arabic RTL text cleanly and hard-wraps oversized unbroken tokens', () => {
    const measure = (s) => s.length * 8;
    const lines = builder.wrapTextLines(measure, 'اختبار مادة الرياضيات للصف الثالث الثانوي حول الدوال الأسية', 160);
    assert.ok(lines.length >= 2, 'should wrap into multiple lines');
    assert.ok(lines.every((l) => measure(l) <= 160), 'every wrapped line must respect max width');

    const longTokenLines = builder.wrapTextLines(measure, 'f(x)=sin(x)+cos(x)+tan(x)+ln(x)+sqrt(x^2+1)', 80);
    assert.ok(longTokenLines.length >= 3, 'long equation token must hard-wrap safely');
});

test('DirectPdfBuilder paginates deterministically without creating blank pages', () => {
    const items = [
        { type: 'heading', height: 60 },
        { type: 'textLines', height: 220 },
        { type: 'graphCard', height: 300 },
        { type: 'pageBreak', height: 0 },
        { type: 'pageBreak', height: 0 },
        { type: 'textLines', height: 180 },
        { type: 'graphCard', height: 260 }
    ];
    const pages = builder.paginateItems(items, { firstPageCapacity: 400, nextPageCapacity: 400 });
    assert.equal(pages.length, 4, 'must split into exactly 4 non-empty pages with consecutive pageBreaks collapsed');
    assert.ok(pages.every((p) => p.length > 0), 'zero blank pages allowed');
});

test('DirectPdfBuilder strips internal "### مواصفات الرسم البياني (Cf)" draft blocks from markdown and HTML', () => {
    const markdown = [
        'التمرين الأول:',
        'نعتبر الدالة f(x) = x^2 - 1 على ℝ.',
        '### مواصفات الرسم البياني (Cf)',
        '- المعلم: متعامد ومتجانس (O; i, j)',
        '- المقارب: y = 0',
        '- النقاط المساعدة: (0 ; -1), (1 ; 0)',
        '',
        'التمرين الثاني:',
        'احسب نهاية الدالة g(x) = ln(x).'
    ].join('\n');

    const cleaned = builder.stripGraphDraftSpecBlocks(markdown);
    assert.doesNotMatch(cleaned, /مواصفات الرسم البياني/);
    assert.doesNotMatch(cleaned, /النقاط المساعدة/);
    assert.match(cleaned, /التمرين الأول:/);
    assert.match(cleaned, /التمرين الثاني:/);

    const html = '<h3>التمرين الأول</h3><p>ارسم المنحنى (Cf)</p><h3>مواصفات الرسم البياني (Cf)</h3><ul><li>المجال: [-2, 4]</li><li>السلم: 1cm</li></ul><h3>التمرين الثاني</h3><p>ادرس تغيرات g(x)</p>';
    const blocks = builder.extractBlocksFromHtml(html, { includeAnchors: true });
    const texts = blocks.map((b) => b.text || '').join(' ');
    assert.doesNotMatch(texts, /مواصفات الرسم البياني/);
    assert.doesNotMatch(texts, /المجال:/);
    assert.ok(blocks.some((b) => b.type === 'graphSlotAnchor' && b.symbol === 'Cf'), 'keeps an internal anchor for placing (Cf) inline');
});

test('DirectPdfBuilder places math graphs inline inside their owning exercise block (not at end on a separate page)', () => {
    const html = [
        '<h3>التمرين الأول</h3>',
        '<p>نعتبر الدالة f(x) = e^x - 1 ومنحناها البياني (Cf).</p>',
        '<h3>مواصفات الرسم البياني (Cf)</h3>',
        '<ul><li>المقارب: y = -1</li></ul>',
        '<h3>التمرين الثاني</h3>',
        '<p>نعتبر الدالة g(x) = ln(x) ومنحناها البياني (Cg).</p>',
        '<p>📈 منحنى f(x)</p>'
    ].join('');

    const parsed = builder.extractBlocksFromHtml(html, { includeAnchors: true });
    const graphs = [
        { id: 'g_cg', type: 'graph', title: 'منحنى g(x) (Cg)', formula: 'g(x) = ln(x)' },
        { id: 'g_cf', type: 'graph', title: 'منحنى f(x) (Cf)', formula: 'f(x) = e^x - 1' }
    ];

    const merged = builder.attachGraphsToExerciseBlocks(parsed, graphs);
    const ex1Idx = merged.findIndex((b) => b.text && b.text.includes('التمرين الأول'));
    const ex2Idx = merged.findIndex((b) => b.text && b.text.includes('التمرين الثاني'));
    const cfIdx = merged.findIndex((b) => b.type === 'graphAttachment' && b.attachment.id === 'g_cf');
    const cgIdx = merged.findIndex((b) => b.type === 'graphAttachment' && b.attachment.id === 'g_cg');

    assert.ok(ex1Idx !== -1 && ex2Idx !== -1);
    assert.ok(cfIdx > ex1Idx && cfIdx < ex2Idx, '(Cf) graph must sit inline inside Exercise 1 before Exercise 2');
    assert.ok(cgIdx > ex2Idx, '(Cg) graph must sit inline inside Exercise 2');
});

test('DirectPdfBuilder single-cursorY planner constrains chart height (<=85mm), preserves aspect ratio, right-aligns RTL, and only adds page when cursorY + drawH > pageHeight - margin', () => {
    // 1. Check chart geometry constraint and RTL right-alignment
    const rect = builder.computeInlineChartRectMm(1200, 800, { pageWidthMm: 210, marginMm: 13, maxHeightMm: 80 });
    assert.ok(rect.drawH >= 65 && rect.drawH <= 85, `expected height 65-85mm, got ${rect.drawH}`);
    const expectedRatio = 1200 / 800;
    assert.ok(Math.abs((rect.drawW / rect.drawH) - expectedRatio) < 0.02, 'aspect ratio must be preserved');
    assert.ok(Math.abs(rect.drawX - (210 - 13 - rect.drawW)) < 0.05, 'chart must be right-aligned inside RTL margins');

    // 2. Check cursorY keeps text + inline chart on page 1 when it fits, and only adds page on overflow
    const fittingPlan = builder.planCursorYFlow([
        { type: 'heading', heightMm: 14 },
        { type: 'textLines', heightMm: 45 },
        { type: 'chart', natW: 800, natH: 500, maxHeightMm: 80, gapMm: 4 },
        { type: 'heading', heightMm: 14 },
        { type: 'textLines', heightMm: 30 }
    ], { headerHeightMm: 22 });

    assert.equal(fittingPlan.totalPages, 1, 'Exercise 1 + inline chart + Exercise 2 fit together on page 1 without pushing chart to page 2');
    assert.equal(fittingPlan.pageAddCount, 0);

    // 3. Overflow triggers addPage only when cursorY + drawH > pageHeight - margin - footerReserve
    const overflowPlan = builder.planCursorYFlow([
        { type: 'heading', heightMm: 14 },
        { type: 'textLines', heightMm: 175 },
        { type: 'chart', natW: 900, natH: 600, maxHeightMm: 80, gapMm: 4 }
    ], { headerHeightMm: 22 });

    assert.equal(overflowPlan.totalPages, 2);
    assert.equal(overflowPlan.pageAddCount, 1);
    assert.equal(overflowPlan.placements[2].pageIndex, 1);
    assert.equal(overflowPlan.placements[2].pageBreakTriggered, true);
    assert.equal(overflowPlan.placements[2].yMm, builder.MARGIN_MM);

    // 4. Compact inline editor-preview dimensions keep longer exercises + charts together on Page 1
    const compactRect = builder.computeInlineChartRectMm(900, 600, { widthPercent: 55 });
    assert.ok(compactRect.drawH <= 62, `compact editor preview chart height should fit comfortably inline (got ${compactRect.drawH}mm)`);
    const compactExamPlan = builder.planCursorYFlow([
        { type: 'heading', heightMm: 14 },
        { type: 'textLines', heightMm: 120 },
        { type: 'chart', natW: 900, natH: 600, widthPercent: 55, gapMm: 3 },
        { type: 'heading', heightMm: 14 },
        { type: 'textLines', heightMm: 45 }
    ], { headerHeightMm: 20 });
    assert.equal(compactExamPlan.placements[2].pageIndex, 0, 'Compact inline chart must stay inside its exercise on Page 1 without being pushed to a separate page');
});

test('DirectPdfBuilder handles exercise headings with points and deduplicates DOM-embedded graphs', () => {
    const blocks = [
        { type: 'heading', level: 3, text: 'التمرين الأول (6 نقاط)' },
        { type: 'paragraph', text: 'نعتبر الدالة f(x) = x^2.' },
        { type: 'svg', svgMarkup: '<svg></svg>', graphId: 'g_dom' },
        { type: 'heading', level: 3, text: 'التمرين الثاني (7 نقاط)' },
        { type: 'paragraph', text: 'ادرس الدالة g(x) = ln(x).' }
    ];
    const graphs = [
        { id: 'g_dom', type: 'graph', title: 'منحنى f(x)', formula: 'f(x) = x^2' },
        { id: 'g_ex2', type: 'graph', title: 'منحنى الثانية', formula: 'g(x) = ln(x)' }
    ];
    const merged = builder.attachGraphsToExerciseBlocks(blocks, graphs);
    const graphAttachments = merged.filter((b) => b.type === 'graphAttachment');
    assert.equal(graphAttachments.length, 1, 'DOM-embedded g_dom must not be duplicated at the end');
    assert.equal(graphAttachments[0].attachment.id, 'g_ex2');
    const ex2Idx = merged.findIndex((b) => b.text && b.text.includes('التمرين الثاني'));
    const ex2GraphIdx = merged.findIndex((b) => b.type === 'graphAttachment' && b.attachment.id === 'g_ex2');
    assert.ok(ex2GraphIdx > ex2Idx, 'g_ex2 must stay inside Exercise 2');

    const pdfUtils = require('../note-graph-pdf-utils.js');
    const markup = pdfUtils.buildPdfDocumentMarkup([{
        id: 1,
        title: 'اختبار',
        htmlContent: '<h3>التمرين الأول</h3><p>ارسم (Cf)</p><h3>التمرين الثاني</h3><p>احسب النهاية</p>',
        attachments: [{ id: 'g1', type: 'graph', title: 'منحنى (Cf)', formula: 'f(x) = x^2', svgMarkup: '<svg width="400" height="240"></svg>' }]
    }]);
    const markupBody = markup.replace(/<style[\s\S]*?<\/style>/i, '');
    assert.doesNotMatch(markupBody, /pdf-graphs-section/, 'graphs must stay inside their owning exercise rather than a separate trailing section');
    assert.ok(markupBody.indexOf('<svg') > markupBody.indexOf('التمرين الأول') && markupBody.indexOf('<svg') < markupBody.indexOf('التمرين الثاني'));
});

test('DirectPdfBuilder isolates mixed Arabic + math expressions with RTL/LTR Unicode isolates', () => {
    const input = 'نعتبر الدالة f(x) = x^2 - 3x + 2 على ℝ ومنحناها (Cf) عند النقطة A(1 ; 0).';
    const isolated = builder.isolateRtlMathText(input);
    assert.match(isolated, /\u2066f\(x\) = x\^2 - 3x \+ 2\u2069/);
    assert.match(isolated, /\u2066\(Cf\)\u2069/);
    assert.match(isolated, /\u2066A\(1 ; 0\)\u2069/);
});

test('DirectPdfBuilder extracts structured blocks and detects relative /api/images/ paths', () => {
    assert.equal(builder.isApiImagePathOrId('/api/images/img_1234567890'), true);
    assert.equal(builder.isApiImagePathOrId('im_abcdefghij'), true);
    assert.equal(builder.isApiImagePathOrId('data:image/png;base64,abc'), false);

    const blocks = builder.extractBlocksFromHtml('<h2>عنوان الدرس</h2><p>شرح الدالة الأسية</p><ul><li>ملاحظة أولى</li></ul><button>حذف</button>');
    assert.equal(blocks.length, 3);
    assert.equal(blocks[0].type, 'heading');
    assert.equal(blocks[1].type, 'paragraph');
    assert.equal(blocks[2].type, 'listItem');
});

test('win-notes.js uses DirectPdfBuilder directly (zero html2canvas, zero window.print() in exportNotesCollectionAsPDF)', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const winNotes = fs.readFileSync(path.join(__dirname, '..', 'win-notes.js'), 'utf8');
    const builderSrc = fs.readFileSync(path.join(__dirname, '..', 'direct-pdf-builder.js'), 'utf8');

    assert.match(html, /direct-pdf-builder\.js/);
    assert.match(builderSrc, /PDFLib/);
    assert.match(builderSrc, /pdfDoc\.embedJpg/);
    assert.match(builderSrc, /doc\.addImage/);
    assert.match(builderSrc, /doc\.addPage/);
    assert.match(builderSrc, /cursorY \+ drawH > pageHeight/);
    assert.match(builderSrc, /ctx\.direction = 'rtl'/);
    assert.match(builderSrc, /triggerBlobDownload/);
    assert.doesNotMatch(builderSrc, /html2canvas/);
    assert.doesNotMatch(builderSrc, /window\.print/);

    const fnStart = winNotes.indexOf('async function exportNotesCollectionAsPDF');
    const fnEnd = winNotes.indexOf('async function exportNoteAsPDF', fnStart);
    assert.ok(fnStart !== -1 && fnEnd > fnStart);
    const fnBody = winNotes.slice(fnStart, fnEnd);

    assert.match(fnBody, /builder\.exportNotesToPdf/);
    assert.doesNotMatch(fnBody, /html2canvas/);
    assert.doesNotMatch(fnBody, /window\.print/);
    assert.match(fnBody, /console\.error\('\[exportNotesCollectionAsPDF\] PDF export failed:', err\);/);
    assert.match(fnBody, /لم يتم تنزيل ملف فارغ/);
});
