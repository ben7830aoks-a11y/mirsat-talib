const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const builder = require('../direct-pdf-builder.js');

test('exportExactSheetToPdf computes A4 slice plan accurately without trailing micro-slices', () => {
    const single = builder.computeA4SlicePlan(1588, 1800, { marginMm: 8 });
    assert.equal(single.length, 1);
    assert.equal(single[0].srcY, 0);
    assert.equal(single[0].widthMm, 194);

    const multi = builder.computeA4SlicePlan(1588, 4800, { marginMm: 8 });
    assert.equal(multi.length, 3);
    assert.equal(multi[0].srcY, 0);
    assert.ok(multi[1].srcY > 0);
    assert.ok(multi[2].srcY > multi[1].srcY);
    assert.ok(multi.every((s) => s.srcH > 4 && s.heightMm > 0));
});

test('exportExactSheetToPdf freezes live <canvas> elements into temporary <img> data URLs and restores live DOM', () => {
    const nodes = [];
    const fakeCanvas = {
        width: 400,
        height: 240,
        className: 'math-canvas',
        style: { cssText: 'width: 100%;' },
        getAttribute: (k) => (k === 'aria-label' ? 'منحنى رياضي' : ''),
        closest: () => null,
        toDataURL: () => 'data:image/png;base64,AAA'
    };
    const fakeParent = {
        children: [fakeCanvas],
        replaceChild(newNode, oldNode) {
            const idx = this.children.indexOf(oldNode);
            if (idx !== -1) this.children[idx] = newNode;
            if (oldNode.parentNode === this) oldNode.parentNode = null;
            newNode.parentNode = this;
        },
        insertBefore(newNode) {
            this.children.push(newNode);
            newNode.parentNode = this;
        }
    };
    fakeCanvas.parentNode = fakeParent;
    fakeCanvas.nextSibling = null;

    global.document = {
        createElement: (tag) => ({
            tagName: tag.toUpperCase(),
            style: {},
            attrs: {},
            setAttribute(k, v) { this.attrs[k] = v; },
            getAttribute(k) { return this.attrs[k] || ''; }
        })
    };

    try {
        const fakeSheet = {
            querySelectorAll: (sel) => (sel === 'canvas' ? [fakeCanvas] : nodes)
        };
        const { frozen, restore } = builder.freezeCanvasesInElement(fakeSheet);
        assert.equal(frozen.length, 1);
        assert.equal(fakeParent.children[0].tagName, 'IMG');
        assert.equal(fakeParent.children[0].src, 'data:image/png;base64,AAA');
        assert.equal(fakeParent.children[0].getAttribute('data-pdf-frozen-canvas'), '1');

        restore();
        assert.equal(fakeParent.children[0], fakeCanvas, 'live DOM canvas must be restored in finally');
    } finally {
        delete global.document;
    }
});

test('exportExactSheetToPdf removes separate exercise rebuilding/graph moving and preserves WYSIWYG DOM snapshot contract', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const winNotes = fs.readFileSync(path.join(__dirname, '..', 'win-notes.js'), 'utf8');
    const builderSrc = fs.readFileSync(path.join(__dirname, '..', 'direct-pdf-builder.js'), 'utf8');

    assert.match(html, /html2canvas@1\.4\.1\/dist\/html2canvas\.min\.js/);
    assert.match(html, /jspdf@2\.5\.2\/dist\/jspdf\.umd\.min\.js/);
    assert.match(html, /direct-pdf-builder\.js/);

    // Must implement exportExactSheetToPdf WYSIWYG snapshot pipeline with resilient jsPDF loading & cleanup
    assert.match(builderSrc, /async function exportExactSheetToPdf/);
    assert.match(builderSrc, /resolveJsPdfConstructor/);
    assert.match(builderSrc, /extractJsPdfFromHtml2Pdf/);
    assert.match(builderSrc, /loadScriptSequential/);
    assert.match(builderSrc, /snapshotInlineMathBoxes/);
    assert.match(builderSrc, /freezeCanvasesInElement/);
    assert.match(builderSrc, /cleanupTemporarySnapshotNodes/);
    assert.match(builderSrc, /SHEET_WIDTH_PX = 794/);
    assert.match(builderSrc, /overflow:visible/);
    assert.match(builderSrc, /direction:rtl/);
    assert.match(builderSrc, /requestAnimationFrame/);
    assert.match(builderSrc, /document\.fonts\.ready/);
    assert.match(builderSrc, /html2canvasFn/);
    assert.match(builderSrc, /data-pdf-ignore/);
    assert.match(builderSrc, /doc\.addImage/);
    assert.match(builderSrc, /doc\.addPage/);
    assert.match(builderSrc, /finally\s*\{[\s\S]*freezeState\.restore\(\)[\s\S]*mathBoxState\.restore\(\)[\s\S]*cleanupTemporarySnapshotNodes\(sheetEl\)/);
    assert.match(builderSrc, /triggerBlobDownload/);

    // Must NOT contain separate exercise rebuilding / graph moving / print dialog
    assert.doesNotMatch(builderSrc, /attachGraphsToExerciseBlocks/);
    assert.doesNotMatch(builderSrc, /window\.print/);

    // win-notes.js exports directly via exportExactSheetToPdf without window.print
    const startIdx = winNotes.indexOf('async function runExactSheetPdfExport');
    const endIdx = winNotes.indexOf('window.exportAllNotesAsPDF = exportAllNotesAsPDF;', startIdx);
    assert.ok(startIdx !== -1 && endIdx > startIdx);
    const exportSection = winNotes.slice(startIdx, endIdx);

    assert.match(exportSection, /exportExactSheetToPdf/);
    assert.match(exportSection, /getElementById\('notePageSheet'\)/);
    assert.match(exportSection, /console\.error\('\[exportNotesCollectionAsPDF\] PDF export failed:', err\);/);
    assert.match(exportSection, /لم يتم تنزيل ملف فارغ/);
    assert.doesNotMatch(exportSection, /window\.print/);
});

test('resolveJsPdfConstructor handles window.jspdf.jsPDF, window.jsPDF, and html2pdf bundle extraction fallback', async () => {
    function FakeJsPDF() {}
    global.window = { jspdf: { jsPDF: FakeJsPDF } };
    try {
        assert.equal(await builder.resolveJsPdfConstructor(), FakeJsPDF);

        global.window = { jsPDF: FakeJsPDF };
        assert.equal(await builder.resolveJsPdfConstructor(), FakeJsPDF);

        // Simulate missing global window.jspdf where html2pdf internal bundle provides the constructor
        global.document = {
            createElement: () => ({ textContent: '' })
        };
        global.window = {
            html2pdf: () => ({
                from: () => ({
                    toPdf: () => ({
                        get: async (key) => (key === 'pdf'
                            ? new (class ExtractedPdf {
                                addPage() {}
                                addImage() {}
                            })()
                            : null)
                    })
                })
            })
        };
        const extracted = await builder.resolveJsPdfConstructor();
        assert.equal(typeof extracted, 'function');
        assert.equal(extracted.name, 'ExtractedPdf');
    } finally {
        delete global.window;
        delete global.document;
    }
});

test('snapshotInlineMathBoxes and cleanupTemporarySnapshotNodes restore inline math boxes and purge temporary nodes', () => {
    const mathEl = {
        className: 'math-bidi-isolate',
        style: { cssText: 'display:inline-block;width:auto;' },
        attrs: { dir: 'ltr' },
        getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
        setAttribute(k, v) { this.attrs[k] = v; },
        removeAttribute(k) { delete this.attrs[k]; }
    };

    const tempNodesRemoved = [];
    const makeTempNode = (id) => ({
        id,
        parentNode: {
            removeChild(n) { tempNodesRemoved.push(n.id); }
        }
    });
    const hostNode = makeTempNode('host');
    const tempNode = makeTempNode('temp');

    global.document = {
        querySelectorAll: (sel) => (sel.includes('data-pdf-snapshot-host') ? [hostNode] : [])
    };

    try {
        const fakeSheet = {
            querySelectorAll: (sel) => {
                if (sel.includes('.math-bidi-isolate')) return [mathEl];
                if (sel.includes('data-pdf-temp')) return [tempNode];
                return [];
            }
        };

        const state = builder.snapshotInlineMathBoxes(fakeSheet);
        // Simulate accidental stretching mutation during export
        mathEl.style.cssText = 'width:794px;display:block;';
        mathEl.setAttribute('dir', 'rtl');
        mathEl.className = 'stretched';

        state.restore();
        assert.equal(mathEl.style.cssText, 'display:inline-block;width:auto;');
        assert.equal(mathEl.getAttribute('dir'), 'ltr');
        assert.equal(mathEl.className, 'math-bidi-isolate');

        builder.cleanupTemporarySnapshotNodes(fakeSheet);
        assert.deepEqual(tempNodesRemoved, ['host', 'temp']);
    } finally {
        delete global.document;
    }
});

test('freezeCanvasesInElement preserves getBoundingClientRect aspect ratio with object-fit contain, drops stretched classes, and skips empty toDataURL', () => {
    const validCanvas = {
        width: 800,
        height: 400,
        className: 'stretched-chart-class w-full',
        style: { cssText: 'width: 100%;' },
        getBoundingClientRect: () => ({ width: 520, height: 260 }),
        getAttribute: (k) => (k === 'aria-label' ? 'رسم بياني للدالة' : ''),
        closest: () => null,
        toDataURL: () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    };
    const emptyCanvas = {
        width: 300,
        height: 150,
        className: 'empty-chart',
        style: { cssText: '' },
        getBoundingClientRect: () => ({ width: 300, height: 150 }),
        getAttribute: () => '',
        closest: () => null,
        toDataURL: () => 'data:,'
    };
    const parent = {
        children: [validCanvas, emptyCanvas],
        replaceChild(newNode, oldNode) {
            const idx = this.children.indexOf(oldNode);
            if (idx !== -1) this.children[idx] = newNode;
            newNode.parentNode = this;
        },
        insertBefore(newNode) {
            this.children.push(newNode);
        }
    };
    validCanvas.parentNode = parent;
    emptyCanvas.parentNode = parent;

    global.document = {
        createElement: (tag) => ({
            tagName: tag.toUpperCase(),
            className: '',
            style: {},
            attrs: {},
            setAttribute(k, v) { this.attrs[k] = v; },
            getAttribute(k) { return this.attrs[k] || ''; }
        })
    };

    try {
        const fakeSheet = { querySelectorAll: (sel) => (sel === 'canvas' ? [validCanvas, emptyCanvas] : []) };
        const state = builder.freezeCanvasesInElement(fakeSheet);
        assert.equal(state.frozen.length, 1);

        const frozenImg = parent.children[0];
        assert.equal(frozenImg.tagName, 'IMG');
        assert.equal(frozenImg.className, '', 'must not copy stretched classes onto frozen img');
        assert.equal(frozenImg.style.objectFit, 'contain');
        assert.equal(frozenImg.style.width, '520px');
        assert.equal(frozenImg.style.height, '260px');

        // Empty toDataURL canvas must NOT be replaced
        assert.equal(parent.children[1], emptyCanvas);
        state.restore();
        assert.equal(parent.children[0], validCanvas);
    } finally {
        delete global.document;
    }
});

test('prepareClonedSheetForSnapshot forces transform none, zoom 1, and overflow visible on sheet and chart/math ancestors', () => {
    const makeEl = (cls) => ({
        className: cls,
        classList: {
            contains: (c) => cls.split(/\s+/).includes(c),
            remove: () => {}
        },
        style: { transform: 'scale(0.85)', zoom: '0.85', overflow: 'hidden', maxHeight: '300px' },
        attrs: {},
        getAttribute(k) { return this.attrs[k] || ''; },
        setAttribute(k, v) { this.attrs[k] = v; },
        removeAttribute() {},
        remove() {}
    });

    const ancestorWrap = makeEl('note-graph-stage');
    const svgWrap = makeEl('note-graph-svg-wrap');
    const svgNode = makeEl('ssp-vector-graph');
    svgNode.attrs = { width: '600', height: '400' };
    svgWrap.parentNode = ancestorWrap;
    svgNode.parentNode = svgWrap;

    const sheetClone = makeEl('note-page-sheet');
    ancestorWrap.parentNode = sheetClone;

    sheetClone.querySelectorAll = (sel) => {
        if (sel.includes('.note-graph-svg-wrap') || sel.includes('.note-graph-stage')) {
            return [ancestorWrap, svgWrap];
        }
        if (sel === 'img, svg, canvas, .note-graph-card, .math-bidi-isolate, [data-latex], .katex') {
            return [svgNode];
        }
        if (sel === 'svg') return [svgNode];
        return [];
    };

    builder.prepareClonedSheetForSnapshot(sheetClone);

    for (const el of [sheetClone, ancestorWrap, svgWrap]) {
        assert.equal(el.style.transform, 'none');
        assert.equal(el.style.zoom, '1');
        assert.equal(el.style.overflow, 'visible');
        assert.equal(el.style.maxHeight, 'none');
    }
    assert.equal(svgNode.getAttribute('viewBox'), '0 0 600 400');
    assert.equal(svgNode.style.maxWidth, '100%');
    assert.equal(svgNode.style.transform, 'none');
});

test('computeA4SlicePlan maps html2canvas pixel dimensions without double-scaling and isCanvasSliceBlank checks full canvas', () => {
    // 1588px canvas (794px @ scale:2) maps directly to 194mm printable width
    const slices = builder.computeA4SlicePlan(1588, 3000, { marginMm: 8 });
    assert.equal(slices.length, 2);
    assert.equal(slices[0].srcX, 0);
    assert.equal(slices[0].srcW, 1588);
    assert.equal(slices[1].srcW, 1588);
    assert.equal(slices[0].srcH + slices[1].srcH, 3000);
    // Verify aspect ratio preserved: widthMm / heightMm === srcW / srcH
    const ratioPx = slices[0].srcW / slices[0].srcH;
    const ratioMm = slices[0].widthMm / slices[0].heightMm;
    assert.ok(Math.abs(ratioPx - ratioMm) < 0.0001);

    // Content on the far right (RTL side, x = 1400 > 200) must NOT be misclassified as blank
    const w = 1588;
    const h = 400;
    const buf = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 10; y < 300; y++) {
        for (let x = 1200; x < 1550; x++) {
            const idx = (y * w + x) * 4;
            buf[idx] = 20;
            buf[idx + 1] = 20;
            buf[idx + 2] = 20;
            buf[idx + 3] = 255;
        }
    }
    const nonBlankRtlCanvas = {
        width: w,
        height: h,
        getContext: () => ({ getImageData: () => ({ data: buf }) })
    };
    assert.equal(builder.isCanvasSliceBlank(nonBlankRtlCanvas), false);

    const allWhiteCanvas = {
        width: 400,
        height: 400,
        getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(400 * 400 * 4).fill(255) }) })
    };
    assert.equal(builder.isCanvasSliceBlank(allWhiteCanvas), true);
});

test('waitForFontsAndFrames explicitly loads IBM Plex Sans Arabic and awaits document.fonts.ready', async () => {
    const loadedSpecs = [];
    let readyAwaited = false;
    global.document = {
        fonts: {
            load: async (spec) => { loadedSpecs.push(spec); },
            ready: Promise.resolve().then(() => { readyAwaited = true; })
        }
    };
    try {
        await builder.waitForFontsAndFrames();
        assert.ok(loadedSpecs.some((s) => s.includes('IBM Plex Sans Arabic')));
        assert.equal(readyAwaited, true);
    } finally {
        delete global.document;
    }
});

test('prepareClonedSheetForSnapshot enforces dir=rtl, unicode-bidi=isolate, letter-spacing=0 on headings and CSS removes non-zero heading letter-spacing', () => {
    const styles1 = fs.readFileSync(path.join(__dirname, '..', 'styles_1.css'), 'utf8');
    const dsCss = fs.readFileSync(path.join(__dirname, '..', 'design-system.css'), 'utf8');
    assert.match(styles1, /:where\(#wordRichEditor\) h1, :where\(#wordRichEditor\) h2 \{ letter-spacing:\s*0;/);
    assert.match(dsCss, /h1, h2, h3, h4 \{[^}]*letter-spacing:\s*0;/);

    const spanChild = {
        classList: { contains: () => false },
        closest: () => null,
        style: {
            props: {},
            setProperty(k, v, p) { this.props[k] = `${v}${p ? ' !' + p : ''}`; }
        }
    };
    const h2 = {
        tagName: 'H2',
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = v; },
        getAttribute(k) { return this.attrs[k] || ''; },
        querySelectorAll: () => [spanChild],
        style: {
            props: {},
            setProperty(k, v, p) { this.props[k] = `${v}${p ? ' !' + p : ''}`; }
        }
    };
    const sheetClone = {
        style: {},
        querySelectorAll: (sel) => (sel.includes('h1, h2, h3') ? [h2] : [])
    };

    builder.prepareClonedSheetForSnapshot(sheetClone);

    assert.equal(h2.getAttribute('dir'), 'rtl');
    assert.equal(h2.style.props.direction, 'rtl !important');
    assert.equal(h2.style.props['unicode-bidi'], 'isolate !important');
    assert.equal(h2.style.props['letter-spacing'], '0px !important');
    assert.equal(spanChild.style.props['letter-spacing'], '0px !important');
});

test('snapshotDisconnectedHeadingsAsHighDpiImages converts disconnected Arabic headings to high-DPI RTL canvas img and restores in finally', () => {
    const fakeCtx = {
        scale() {},
        clearRect() {},
        measureText: (t) => ({ width: t.length * 10 }),
        fillText() {},
        fillRect() {}
    };
    const heading = {
        tagName: 'H2',
        textContent: 'التمرين الرابع : (07 نقاط) - الدوال العددية',
        style: {
            letterSpacing: '0.2px',
            fontSize: '20px',
            fontWeight: '700',
            fontFamily: '"IBM Plex Sans Arabic", sans-serif',
            color: '#2563eb'
        },
        getBoundingClientRect: () => ({ width: 680, height: 36 }),
        closest: () => null
    };
    const parent = {
        children: [heading],
        replaceChild(newNode, oldNode) {
            const idx = this.children.indexOf(oldNode);
            if (idx !== -1) this.children[idx] = newNode;
            newNode.parentNode = this;
        },
        insertBefore(newNode) {
            this.children.push(newNode);
        }
    };
    heading.parentNode = parent;
    heading.nextSibling = null;

    global.document = {
        createElement: (tag) => {
            if (tag === 'canvas') {
                return {
                    width: 0,
                    height: 0,
                    getContext: () => fakeCtx,
                    toDataURL: () => 'data:image/png;base64,HEADINGIMG'
                };
            }
            return {
                tagName: tag.toUpperCase(),
                style: {},
                attrs: {},
                setAttribute(k, v) { this.attrs[k] = v; },
                getAttribute(k) { return this.attrs[k] || ''; }
            };
        }
    };

    try {
        const fakeRoot = { querySelectorAll: () => [heading] };
        const state = builder.snapshotDisconnectedHeadingsAsHighDpiImages(fakeRoot);
        assert.equal(state.snapshots.length, 1);
        assert.equal(parent.children[0].tagName, 'IMG');
        assert.equal(parent.children[0].getAttribute('data-pdf-heading-snapshot'), '1');
        assert.equal(parent.children[0].src, 'data:image/png;base64,HEADINGIMG');
        assert.equal(fakeCtx.direction, 'rtl');

        state.restore();
        assert.equal(parent.children[0], heading);
    } finally {
        delete global.document;
    }
});

test('main top title (h1 / #wordDocHeaderTitle) always uses high-DPI RTL canvas snapshot even with letter-spacing 0 while preserving inline charts', () => {
    const fakeCtx = {
        scale() {},
        clearRect() {},
        fillRect() {},
        strokeRect() {},
        measureText: (t) => ({ width: t.length * 10 }),
        fillText() {}
    };

    const h1 = {
        tagName: 'H1',
        id: '',
        className: '',
        textContent: 'موضوع الامتحان النموذجي (20 نقطة)',
        style: {
            letterSpacing: '0px',
            fontSize: '24px',
            fontWeight: '700',
            fontFamily: '"IBM Plex Sans Arabic", sans-serif',
            color: '#0f172a',
            backgroundColor: '#eff6ff',
            borderBottomWidth: '2px',
            borderBottomColor: '#2563eb'
        },
        getBoundingClientRect: () => ({ width: 700, height: 48 }),
        querySelector: () => null,
        closest: () => null
    };
    const headerTitle = {
        tagName: 'SPAN',
        id: 'wordDocHeaderTitle',
        className: '',
        textContent: 'موضوع الامتحان النموذجي (20 نقطة)',
        style: {
            display: 'inline-block',
            letterSpacing: '0px',
            fontSize: '11px',
            fontWeight: '600',
            fontFamily: '"IBM Plex Sans Arabic", sans-serif',
            color: '#64748b'
        },
        getBoundingClientRect: () => ({ width: 220, height: 18 }),
        querySelector: () => null,
        closest: () => null
    };
    const chartWrapperHeading = {
        tagName: 'H2',
        id: '',
        className: '',
        textContent: 'التمرين الرابع',
        style: { letterSpacing: '0px' },
        // Contains an inline chart -> must never be replaced
        querySelector: (sel) => (sel.includes('svg') ? { tagName: 'SVG' } : null),
        closest: () => null
    };

    const container = {
        children: [headerTitle, h1, chartWrapperHeading],
        replaceChild(newNode, oldNode) {
            const idx = this.children.indexOf(oldNode);
            if (idx !== -1) this.children[idx] = newNode;
            newNode.parentNode = this;
        },
        insertBefore(newNode) {
            this.children.push(newNode);
        }
    };
    headerTitle.parentNode = container;
    h1.parentNode = container;
    chartWrapperHeading.parentNode = container;

    global.document = {
        createElement: (tag) => {
            if (tag === 'canvas') {
                return {
                    width: 0,
                    height: 0,
                    getContext: () => fakeCtx,
                    toDataURL: () => 'data:image/png;base64,MAINTITLEIMG'
                };
            }
            return {
                tagName: tag.toUpperCase(),
                style: {},
                attrs: {},
                setAttribute(k, v) { this.attrs[k] = v; },
                getAttribute(k) { return this.attrs[k] || ''; }
            };
        }
    };

    try {
        const fakeRoot = {
            querySelectorAll: (sel) => (sel.includes('h1') ? [headerTitle, h1, chartWrapperHeading] : [])
        };
        const state = builder.snapshotDisconnectedHeadingsAsHighDpiImages(fakeRoot);
        assert.equal(state.snapshots.length, 2);
        assert.equal(container.children[0].tagName, 'IMG');
        assert.equal(container.children[0].style.display, 'inline-block');
        assert.equal(container.children[1].tagName, 'IMG');
        assert.equal(container.children[1].style.display, 'block');
        assert.equal(container.children[2], chartWrapperHeading, 'element containing inline chart must stay intact');

        state.restore();
        assert.equal(container.children[0], headerTitle);
        assert.equal(container.children[1], h1);
    } finally {
        delete global.document;
    }
});




