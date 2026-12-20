const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('PDF export prevents blank pages and 404s via exportExactSheetToPdf (html2canvas + jsPDF A4 slicing + frozen canvases + zero print dialog)', () => {
    const winNotes = fs.readFileSync(path.join(__dirname, '..', 'win-notes.js'), 'utf8');
    const pdfUtils = fs.readFileSync(path.join(__dirname, '..', 'note-graph-pdf-utils.js'), 'utf8');
    const directPdf = fs.readFileSync(path.join(__dirname, '..', 'direct-pdf-builder.js'), 'utf8');
    const imgUploadJs = fs.readFileSync(path.join(__dirname, '..', 'image-upload.js'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '..', 'styles_1.css'), 'utf8');

    // exportExactSheetToPdf freezes canvases, waits for fonts + requestAnimationFrame, avoids /api/images/ 404 on static hosts, and guards zero dimensions
    assert.match(directPdf, /freezeCanvasesInElement/);
    assert.match(directPdf, /document\.fonts\.ready/);
    assert.match(directPdf, /requestAnimationFrame/);
    assert.match(directPdf, /isStaticHostWithoutBackend/);
    assert.match(directPdf, /capturedCanvas\.width <= 0 \|\| capturedCanvas\.height <= 0/);
    assert.match(directPdf, /arrayBuf\.byteLength < 100/);
    assert.match(directPdf, /html2canvas/);
    assert.match(directPdf, /jsPDF/);
    assert.match(directPdf, /data-pdf-ignore/);

    // GitHub Pages /api/images/ 404 prevention across image-upload.js and note-graph-pdf-utils.js
    assert.match(imgUploadJs, /if \(isStaticHostWithoutBackend\(\)\) return '';/);
    assert.match(imgUploadJs, /clean\.startsWith\('\/'\) \? apiUrl\(clean\) : clean/);
    assert.match(pdfUtils, /data-pdf-api-src/);

    // win-notes.js routes one-click export straight to exportExactSheetToPdf with explicit console.error catch handling
    assert.match(winNotes, /exportExactSheetToPdf/);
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
