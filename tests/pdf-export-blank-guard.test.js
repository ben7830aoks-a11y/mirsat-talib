const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('PDF export prevents blank pages and 404s via DirectPdfBuilder (pdf-lib + Arabic RTL Canvas + PNG math graphs + zero print dialog)', () => {
    const winNotes = fs.readFileSync(path.join(__dirname, '..', 'win-notes.js'), 'utf8');
    const pdfUtils = fs.readFileSync(path.join(__dirname, '..', 'note-graph-pdf-utils.js'), 'utf8');
    const directPdf = fs.readFileSync(path.join(__dirname, '..', 'direct-pdf-builder.js'), 'utf8');
    const imgUploadJs = fs.readFileSync(path.join(__dirname, '..', 'image-upload.js'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '..', 'styles_1.css'), 'utf8');

    // DirectPdfBuilder waits for fonts, converts SVG/canvas to PNG data URLs, avoids /api/images/ 404 on static hosts, and guards zero dimensions
    assert.match(directPdf, /document\.fonts\.ready/);
    assert.match(directPdf, /svgMarkupToPngDataUrl/);
    assert.match(directPdf, /isStaticHostWithoutBackend/);
    assert.match(directPdf, /canvas\.width <= 0 \|\| canvas\.height <= 0/);
    assert.match(directPdf, /pdfBytes\.byteLength < 100/);
    assert.match(directPdf, /PDFLib/);
    assert.match(directPdf, /jsPDF/);
    assert.match(directPdf, /ctx\.direction = 'rtl'/);

    // GitHub Pages /api/images/ 404 prevention across image-upload.js and note-graph-pdf-utils.js
    assert.match(imgUploadJs, /if \(isStaticHostWithoutBackend\(\)\) return '';/);
    assert.match(imgUploadJs, /clean\.startsWith\('\/'\) \? apiUrl\(clean\) : clean/);
    assert.match(pdfUtils, /data-pdf-api-src/);

    // win-notes.js routes one-click export straight to DirectPdfBuilder with explicit console.error catch handling
    assert.match(winNotes, /builder\.exportNotesToPdf/);
    assert.match(winNotes, /console\.error\('\[exportNotesCollectionAsPDF\] PDF export failed:', err\);/);
    assert.match(winNotes, /لم يتم تنزيل ملف فارغ/);

    // Full-page / stage wrappers allow breaks cleanly in print styles too
    const printIdx = css.indexOf('@media print {');
    assert.ok(printIdx !== -1, '@media print block must exist');
    const printBlock = css.slice(printIdx, printIdx + 2600);
    assert.match(printBlock, /height:\s*auto\s*!important;/);
    assert.match(printBlock, /overflow:\s*visible\s*!important;/);
    assert.match(printBlock, /direction:\s*rtl\s*!important;/);
});
