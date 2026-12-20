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
