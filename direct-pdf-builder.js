/* ==========================================================================
   direct-pdf-builder.js
   WYSIWYG DOM snapshot PDF exporter for Mirsat Talib (`exportExactSheetToPdf`):
   - Preserves exact live DOM layout & order (never rebuilds exercises
     separately or appends/moves math graphs onto another page).
   - Resolves `jsPDF` & `html2canvas` reliably via global checks,
     html2pdf extraction, dynamic script injection, ESM import fallback,
     plus `PDFLib` fallback if offline.
   - Freezes live <canvas> graphs into temporary <img> data URLs and snapshots
     inline math boxes (e.g. x^2+3) before cloning `sheetEl` into a 794px RTL
     off-screen wrapper (`overflow: visible`), waits for `requestAnimationFrame`
     and `document.fonts.ready`, skips `[data-pdf-ignore]`, captures with
     `html2canvas`, and slices cleanly into A4 pages in `jsPDF`.
   - Always cleans up temporary snapshot/clone nodes and restores frozen
     canvases & inline math boxes in `finally`, then triggers a one-click
     direct download (no browser print dialog).
   ========================================================================== */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    if (root && typeof root === 'object') {
        root.DirectPdfBuilder = api;
        root.exportExactSheetToPdf = api.exportExactSheetToPdf;
    }
})(typeof window !== 'undefined' ? window : globalThis, function () {
    const SHEET_WIDTH_PX = 794;
    const A4_WIDTH_MM = 210;
    const A4_HEIGHT_MM = 297;
    const A4_PT_W = 595.28;
    const A4_PT_H = 841.89;
    const MM_TO_PT = 72 / 25.4;
    const MARGIN_MM = 8;
    const PRINTABLE_WIDTH_MM = A4_WIDTH_MM - MARGIN_MM * 2; // 194mm
    const PRINTABLE_HEIGHT_MM = A4_HEIGHT_MM - MARGIN_MM * 2; // 281mm

    const JSPDF_SCRIPT_URLS = [
        'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js',
        'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
        'https://unpkg.com/jspdf@2.5.2/dist/jspdf.umd.min.js'
    ];
    const HTML2CANVAS_SCRIPT_URLS = [
        'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js',
        'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js'
    ];

    function isApiImagePathOrId(raw) {
        const val = String(raw || '').trim();
        return /^\/api\/(?:images|chat-images)\//i.test(val) || /^(?:im|img)_[a-zA-Z0-9_-]{8,40}$/.test(val);
    }

    function sanitizeFilename(title, explicitFilename) {
        if (explicitFilename && String(explicitFilename).trim()) {
            const name = String(explicitFilename).trim();
            return name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf`;
        }
        const base = String(title || 'مستند').trim().replace(/[\\/:*?"<>|]/g, '_') || 'document';
        return `${base}.pdf`;
    }

    function waitAnimationFrame() {
        return new Promise((resolve) => {
            if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(() => resolve());
            } else {
                setTimeout(resolve, 16);
            }
        });
    }

    async function waitForFontsAndFrames() {
        const utils = (typeof window !== 'undefined' && window.NoteGraphPdfUtils) || null;
        if (utils && typeof utils.waitForArabicFonts === 'function') {
            await utils.waitForArabicFonts(4000).catch(() => null);
        }
        if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
            await Promise.race([
                document.fonts.ready.catch(() => null),
                new Promise((r) => setTimeout(r, 2500))
            ]);
        }
        await waitAnimationFrame();
        await waitAnimationFrame();
    }

    /* ---------- Resilient Library Loaders (global -> html2pdf -> script -> ESM) ---------- */
    function loadScriptSequential(urls, checkFn, timeoutMs) {
        if (typeof document === 'undefined' || !document.head) return Promise.resolve(null);
        return (async () => {
            for (const src of urls) {
                const existing = checkFn();
                if (existing) return existing;
                try {
                    await new Promise((resolve, reject) => {
                        const existingTag = document.querySelector(`script[src="${src}"]`);
                        if (existingTag && existingTag.dataset.loaded === '1') {
                            resolve();
                            return;
                        }
                        const s = document.createElement('script');
                        s.src = src;
                        s.async = true;
                        const timer = setTimeout(() => {
                            s.remove();
                            reject(new Error('Script load timeout: ' + src));
                        }, timeoutMs || 6000);
                        s.onload = () => {
                            clearTimeout(timer);
                            s.dataset.loaded = '1';
                            resolve();
                        };
                        s.onerror = () => {
                            clearTimeout(timer);
                            s.remove();
                            reject(new Error('Script load error: ' + src));
                        };
                        document.head.appendChild(s);
                    });
                    const loaded = checkFn();
                    if (loaded) return loaded;
                } catch (err) {
                    console.warn('[exportExactSheetToPdf] CDN fallback attempt failed:', src, err);
                }
            }
            return checkFn();
        })();
    }

    function readGlobalJsPdfCtor() {
        if (typeof window === 'undefined') return null;
        const candidates = [
            window.jspdf && window.jspdf.jsPDF,
            window.jspdf && window.jspdf.default,
            window.jsPDF,
            typeof window.jspdf === 'function' ? window.jspdf : null
        ];
        return candidates.find((fn) => typeof fn === 'function') || null;
    }

    async function extractJsPdfFromHtml2Pdf() {
        if (typeof window === 'undefined' || typeof window.html2pdf !== 'function' || typeof document === 'undefined') {
            return null;
        }
        try {
            const probe = document.createElement('div');
            probe.textContent = ' ';
            const pdf = await window.html2pdf().from(probe).toPdf().get('pdf');
            if (pdf && typeof pdf.addPage === 'function' && typeof pdf.addImage === 'function') {
                return pdf.constructor;
            }
        } catch (err) {
            console.warn('[exportExactSheetToPdf] Could not extract jsPDF from html2pdf:', err);
        }
        return null;
    }

    async function resolveJsPdfConstructor() {
        const direct = readGlobalJsPdfCtor();
        if (direct) return direct;

        const fromBundle = await extractJsPdfFromHtml2Pdf();
        if (typeof fromBundle === 'function') return fromBundle;

        const fromScript = await loadScriptSequential(JSPDF_SCRIPT_URLS, readGlobalJsPdfCtor, 6000);
        if (fromScript) return fromScript;

        // ESM dynamic import fallback
        try {
            const mod = await import('https://cdn.jsdelivr.net/npm/jspdf@2.5.2/+esm');
            const ctor = (mod && (mod.jsPDF || mod.default)) || null;
            if (typeof ctor === 'function') return ctor;
        } catch (err) {
            console.warn('[exportExactSheetToPdf] jsPDF ESM fallback unavailable:', err);
        }
        return null;
    }

    function readGlobalHtml2Canvas() {
        if (typeof window === 'undefined') return null;
        const candidates = [
            window.html2canvas,
            window.html2pdf && window.html2pdf.html2canvas
        ];
        return candidates.find((fn) => typeof fn === 'function') || null;
    }

    async function resolveHtml2Canvas() {
        const direct = readGlobalHtml2Canvas();
        if (direct) return direct;

        const fromScript = await loadScriptSequential(HTML2CANVAS_SCRIPT_URLS, readGlobalHtml2Canvas, 6000);
        if (fromScript) return fromScript;

        try {
            const mod = await import('https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/+esm');
            const fn = (mod && (mod.default || mod.html2canvas)) || null;
            if (typeof fn === 'function') return fn;
        } catch (err) {
            console.warn('[exportExactSheetToPdf] html2canvas ESM fallback unavailable:', err);
        }
        return null;
    }

    /* ---------- Canvas & Inline Math Box Freezing / Restoration ---------- */
    function snapshotInlineMathBoxes(sheetEl) {
        const saved = [];
        if (!sheetEl || typeof sheetEl.querySelectorAll !== 'function') {
            return { saved, restore: () => {} };
        }
        const selector = '.math-bidi-isolate, .katex, .katex-display, .katex-formula-block, .note-graph-formula, [data-latex], .math-box';
        sheetEl.querySelectorAll(selector).forEach((el) => {
            saved.push({
                el,
                cssText: el.style ? el.style.cssText : '',
                dir: el.getAttribute ? el.getAttribute('dir') : null,
                className: el.className || ''
            });
        });

        const restore = () => {
            for (let i = saved.length - 1; i >= 0; i--) {
                const entry = saved[i];
                try {
                    if (entry.el && entry.el.style) entry.el.style.cssText = entry.cssText;
                    if (entry.el && entry.el.setAttribute) {
                        if (entry.dir === null) entry.el.removeAttribute('dir');
                        else entry.el.setAttribute('dir', entry.dir);
                    }
                    if (entry.el && typeof entry.className === 'string') entry.el.className = entry.className;
                } catch (_) {}
            }
        };

        return { saved, restore };
    }

    function freezeCanvasesInElement(sheetEl) {
        const frozen = [];
        if (!sheetEl || typeof sheetEl.querySelectorAll !== 'function') {
            return { frozen, restore: () => {} };
        }
        const canvases = Array.from(sheetEl.querySelectorAll('canvas'));
        for (const canvas of canvases) {
            if (canvas.closest && canvas.closest('[data-pdf-ignore]')) continue;
            if (!canvas.width || !canvas.height || canvas.width <= 0 || canvas.height <= 0) continue;

            const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
            let dataUrl = '';
            try {
                dataUrl = canvas.toDataURL('image/png');
            } catch (err) {
                console.warn('[exportExactSheetToPdf] Skipped tainted canvas:', err);
                continue;
            }
            if (!dataUrl || dataUrl === 'data:,' || !dataUrl.split(',')[1]) continue;

            const intrinsicW = Number(canvas.width) || 0;
            const intrinsicH = Number(canvas.height) || 0;
            const rectW = (rect && rect.width > 0) ? Math.round(rect.width * 100) / 100 : (Number(canvas.clientWidth) || intrinsicW);
            const rectH = (rect && rect.height > 0) ? Math.round(rect.height * 100) / 100 : (Number(canvas.clientHeight) || intrinsicH);

            const tempImg = document.createElement('img');
            tempImg.src = dataUrl;
            tempImg.alt = canvas.getAttribute('aria-label') || 'رسم بياني';
            // Intentionally do NOT copy stretched inline/editor classes onto frozen snapshot image
            tempImg.setAttribute('data-pdf-frozen-canvas', '1');
            tempImg.setAttribute('data-pdf-temp', '1');
            tempImg.style.display = 'block';
            tempImg.style.objectFit = 'contain';
            tempImg.style.maxWidth = '100%';
            tempImg.style.boxSizing = 'border-box';
            tempImg.style.background = '#ffffff';
            if (rectW > 0) {
                tempImg.style.width = `${rectW}px`;
            }
            if (rectH > 0) {
                tempImg.style.height = `${rectH}px`;
            } else if (rectW > 0 && intrinsicW > 0 && intrinsicH > 0) {
                tempImg.style.height = `${Math.round((rectW * intrinsicH / intrinsicW) * 100) / 100}px`;
            } else {
                tempImg.style.height = 'auto';
            }

            const parent = canvas.parentNode;
            const nextSibling = canvas.nextSibling;
            if (parent) {
                parent.replaceChild(tempImg, canvas);
                frozen.push({ canvas, tempImg, parent, nextSibling });
            }
        }

        const restore = () => {
            for (let i = frozen.length - 1; i >= 0; i--) {
                const entry = frozen[i];
                try {
                    if (entry.tempImg && entry.tempImg.parentNode === entry.parent) {
                        entry.parent.replaceChild(entry.canvas, entry.tempImg);
                    } else if (entry.parent && !entry.canvas.parentNode) {
                        entry.parent.insertBefore(entry.canvas, entry.nextSibling || null);
                    }
                } catch (_) {}
            }
        };

        return { frozen, restore };
    }

    function cleanupTemporarySnapshotNodes(rootEl) {
        if (typeof document === 'undefined') return;
        document.querySelectorAll('[data-pdf-snapshot-host], [data-pdf-temp]').forEach((node) => {
            try {
                if (node.parentNode) node.parentNode.removeChild(node);
            } catch (_) {}
        });
        if (rootEl && typeof rootEl.querySelectorAll === 'function') {
            rootEl.querySelectorAll('[data-pdf-temp], [data-pdf-frozen-canvas]').forEach((node) => {
                try {
                    if (node.parentNode) node.parentNode.removeChild(node);
                } catch (_) {}
            });
        }
    }

    function prepareClonedSheetForSnapshot(cloned) {
        if (!cloned || typeof cloned.querySelectorAll !== 'function') return cloned;

        // Remove explicit PDF-ignored elements & editor UI chrome inside the clone
        cloned.querySelectorAll(
            '[data-pdf-ignore], .no-print, .note-el-del-btn, .nt-grip, .ni-h, .ni-rot, ' +
            '.note-undo-bar, .graph-card-actions, .note-graph-float-bar, ' +
            '.note-graph-inline-editor, .note-graph-size-badge, .drag-ghost, script, style'
        ).forEach((el) => el.remove());

        // Remove contenteditable and interactive selection/drag classes in the clone
        cloned.querySelectorAll('[contenteditable]').forEach((el) => el.removeAttribute('contenteditable'));
        cloned.querySelectorAll('.is-selected, .is-image-selected, .drag-source, .is-dragging, .is-pressing').forEach((el) => {
            el.classList.remove('is-selected', 'is-image-selected', 'drag-source', 'is-dragging', 'is-pressing');
        });

        // Force transform: none, zoom: 1, and overflow: visible on sheet & all chart/math ancestors
        const resetAncestorsAndContainers = (el) => {
            if (!el || !el.style) return;
            el.style.transform = 'none';
            el.style.zoom = '1';
            el.style.overflow = 'visible';
            el.style.overflowX = 'visible';
            el.style.overflowY = 'visible';
            el.style.maxHeight = 'none';
        };
        resetAncestorsAndContainers(cloned);

        cloned.querySelectorAll(
            '.word-editor-surface, .word-editor-wrap, #wordRichEditor, .note-page-sheet, ' +
            '.note-graph-attachments, .note-graph-flow-list, .note-graph-stage, ' +
            '.note-graph-card, .note-graph-svg-wrap, .note-graph-img-wrap, ' +
            '.note-img, .note-table-wrap, .katex-formula-block, .katex-display, ' +
            '[class*="graph"], [class*="chart"]'
        ).forEach((el) => {
            resetAncestorsAndContainers(el);
            if (!el.classList || !el.classList.contains('is-free')) {
                el.style.height = 'auto';
                el.style.minHeight = '0';
            }
        });

        // Walk ancestors of every chart, image, SVG, and math box inside cloned so none crop horizontally/vertically
        cloned.querySelectorAll('img, svg, canvas, .note-graph-card, .math-bidi-isolate, [data-latex], .katex').forEach((node) => {
            let cur = node.parentNode;
            while (cur && cur !== cloned.parentNode) {
                resetAncestorsAndContainers(cur);
                if (cur === cloned) break;
                cur = cur.parentNode;
            }
        });

        // Keep inline math boxes (e.g. x^2+3) compact and isolated without stretching across 794px
        cloned.querySelectorAll('.math-bidi-isolate, [data-latex]').forEach((el) => {
            if (el.classList && !el.classList.contains('katex-formula-block') && !el.classList.contains('note-graph-formula')) {
                el.style.display = 'inline-block';
                el.style.width = 'auto';
                el.style.maxWidth = '100%';
                el.style.direction = 'ltr';
                el.style.unicodeBidi = 'isolate';
            }
        });

        // Guard against 404 / broken images on static hosts (GitHub Pages) & preserve aspect ratio
        const imgServer = (typeof window !== 'undefined' && window.ImageServer) ? window.ImageServer : null;
        const isStaticNoBackend = Boolean(imgServer && typeof imgServer.isStaticHostWithoutBackend === 'function' && imgServer.isStaticHostWithoutBackend());

        cloned.querySelectorAll('img').forEach((img) => {
            const orig = img.getAttribute('data-orig-src') || '';
            const cur = img.getAttribute('src') || '';
            const candidate = orig || cur;
            if (!candidate || (isStaticNoBackend && isApiImagePathOrId(candidate))) {
                img.remove();
                return;
            }
            if (/^https?:\/\//i.test(candidate)) {
                try {
                    const u = new URL(candidate, window.location.href);
                    if (u.origin !== window.location.origin) {
                        img.crossOrigin = 'anonymous';
                    }
                } catch (_) {}
            }
            img.loading = 'eager';
            img.style.maxWidth = '100%';
            img.style.objectFit = 'contain';
        });

        // Ensure inline SVGs carry explicit XML namespace and scale inside 794px without clipping
        cloned.querySelectorAll('svg').forEach((svg) => {
            if (!svg.getAttribute('xmlns')) {
                svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
            }
            if (!svg.getAttribute('viewBox')) {
                const rawW = parseFloat(svg.getAttribute('width') || '0');
                const rawH = parseFloat(svg.getAttribute('height') || '0');
                if (rawW > 0 && rawH > 0) {
                    svg.setAttribute('viewBox', `0 0 ${rawW} ${rawH}`);
                }
            }
            if (svg.style) {
                svg.style.maxWidth = '100%';
                svg.style.height = 'auto';
                svg.style.overflow = 'visible';
                svg.style.transform = 'none';
            }
        });

        // Prevent free-positioned cards from overflowing the 794px sheet edge
        cloned.querySelectorAll('.note-graph-card.is-free').forEach((card) => {
            if (!card.style) return;
            const leftPct = parseFloat(card.style.left || '');
            const widthPct = parseFloat(card.style.width || '');
            if (Number.isFinite(leftPct) && Number.isFinite(widthPct) && leftPct + widthPct > 100) {
                card.style.left = `${Math.max(0, 100 - widthPct).toFixed(2)}%`;
            }
        });

        return cloned;
    }

    async function waitAndPruneCloneImages(clonedRoot) {
        if (!clonedRoot || typeof clonedRoot.querySelectorAll !== 'function') return { total: 0, loaded: 0, failed: 0 };
        const imgs = Array.from(clonedRoot.querySelectorAll('img'));
        let loaded = 0;
        let failed = 0;
        for (const img of imgs) {
            const src = img.getAttribute('src') || '';
            if (!src) {
                failed++;
                img.remove();
                continue;
            }
            if (img.complete) {
                if (img.naturalWidth > 0) loaded++;
                else {
                    failed++;
                    img.remove();
                }
                continue;
            }
            const ok = await new Promise((resolve) => {
                let done = false;
                const finish = (val) => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    resolve(val);
                };
                const timer = setTimeout(() => finish(img.complete && img.naturalWidth > 0), 4000);
                img.addEventListener('load', () => finish(img.naturalWidth > 0), { once: true });
                img.addEventListener('error', () => finish(false), { once: true });
            });
            if (ok) loaded++;
            else {
                failed++;
                img.remove();
            }
        }
        return { total: imgs.length, loaded, failed };
    }

    function isCanvasSliceBlank(canvas) {
        if (!canvas || !canvas.width || !canvas.height) return true;
        try {
            const ctx = canvas.getContext('2d');
            const w = canvas.width;
            const h = canvas.height;
            const data = ctx.getImageData(0, 0, w, h).data;
            const stepX = Math.max(1, Math.floor(w / 160));
            const stepY = Math.max(1, Math.floor(h / 160));
            for (let y = 0; y < h; y += stepY) {
                const rowOffset = y * w * 4;
                for (let x = 0; x < w; x += stepX) {
                    const i = rowOffset + x * 4;
                    if (data[i + 3] > 8 && (data[i] < 248 || data[i + 1] < 248 || data[i + 2] < 248)) {
                        return false;
                    }
                }
            }
            return true;
        } catch (_) {
            return false;
        }
    }

    function computeA4SlicePlan(canvasWidth, canvasHeight, opts) {
        const options = opts || {};
        const w = Math.floor(Number(canvasWidth) || 0);
        const h = Math.floor(Number(canvasHeight) || 0);
        if (w <= 0 || h <= 0) return [];
        const marginMm = Number(options.marginMm ?? MARGIN_MM);
        const printableW = (Number(options.pageWidthMm) || A4_WIDTH_MM) - marginMm * 2;
        const printableH = (Number(options.pageHeightMm) || A4_HEIGHT_MM) - marginMm * 2;
        // html2canvas output is already scaled; map output pixels directly to A4 mm (zero double-scaling)
        const pxPerMm = w / printableW;
        const slicePx = Math.max(1, Math.floor(printableH * pxPerMm));
        const slices = [];

        for (let y = 0; y < h; y += slicePx) {
            const curH = Math.min(slicePx, h - y);
            if (slices.length > 0 && curH <= 4) break;
            slices.push({
                srcX: 0,
                srcY: y,
                srcW: w,
                srcH: curH,
                marginMm,
                widthMm: printableW,
                heightMm: (curH / w) * printableW
            });
        }
        return slices;
    }

    function dataUrlToUint8Array(dataUrl) {
        const idx = dataUrl.indexOf(',');
        const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
        return bytes;
    }

    function triggerBlobDownload(bytes, filename) {
        const blob = new Blob([bytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            a.remove();
            try { URL.revokeObjectURL(url); } catch (_) {}
        }, 1500);
    }

    async function exportExactSheetToPdf(sheetEl, opts) {
        const options = opts || {};
        if (!sheetEl || typeof document === 'undefined') {
            throw new Error('تعذر العثور على ورقة المستند للتصدير');
        }

        const safeName = sanitizeFilename(options.title, options.filename);
        let offscreenHost = null;
        let freezeState = { frozen: [], restore: () => {} };
        let mathBoxState = { saved: [], restore: () => {} };

        try {
            const html2canvasFn = await resolveHtml2Canvas();
            if (typeof html2canvasFn !== 'function') {
                throw new Error('تعذر تحميل مكتبة التصوير (html2canvas)');
            }

            const jsPdfCtor = await resolveJsPdfConstructor();
            const pdfLib = (typeof window !== 'undefined' && window.PDFLib) || null;
            if (typeof jsPdfCtor !== 'function' && !(pdfLib && pdfLib.PDFDocument)) {
                throw new Error('تعذر تحميل مكتبة إنشاء PDF (jsPDF / pdf-lib)');
            }

            mathBoxState = snapshotInlineMathBoxes(sheetEl);
            freezeState = freezeCanvasesInElement(sheetEl);

            // Build 794px RTL off-screen wrapper with transform: none, zoom: 1, overflow: visible
            offscreenHost = document.createElement('div');
            offscreenHost.setAttribute('dir', 'rtl');
            offscreenHost.setAttribute('data-pdf-snapshot-host', '1');
            offscreenHost.style.cssText = [
                'position:fixed',
                'left:-10000px',
                'top:0',
                `width:${SHEET_WIDTH_PX}px`,
                `max-width:${SHEET_WIDTH_PX}px`,
                `min-width:${SHEET_WIDTH_PX}px`,
                'height:auto',
                'max-height:none',
                'overflow:visible',
                'transform:none',
                'zoom:1',
                'background:#ffffff',
                'color:#0f172a',
                'direction:rtl',
                'box-sizing:border-box',
                'padding:0',
                'margin:0',
                'z-index:-9999',
                'pointer-events:none'
            ].join(';');

            const cloned = sheetEl.cloneNode(true);
            cloned.removeAttribute('id');
            cloned.setAttribute('dir', 'rtl');
            cloned.style.width = '100%';
            cloned.style.maxWidth = '100%';
            cloned.style.height = 'auto';
            cloned.style.minHeight = '0';
            cloned.style.maxHeight = 'none';
            cloned.style.overflow = 'visible';
            cloned.style.transform = 'none';
            cloned.style.zoom = '1';
            cloned.style.boxSizing = 'border-box';
            cloned.style.padding = '24px 28px';
            cloned.style.boxShadow = 'none';
            cloned.style.border = 'none';
            cloned.style.margin = '0';
            cloned.style.background = '#ffffff';

            prepareClonedSheetForSnapshot(cloned);
            offscreenHost.appendChild(cloned);
            document.body.appendChild(offscreenHost);

            const imgStats = await waitAndPruneCloneImages(cloned);
            await waitForFontsAndFrames();

            const rect = offscreenHost.getBoundingClientRect();
            const captureW = Math.max(SHEET_WIDTH_PX, Math.ceil(offscreenHost.scrollWidth || (rect ? rect.width : 0) || SHEET_WIDTH_PX));
            const captureH = Math.ceil(offscreenHost.scrollHeight || (rect ? rect.height : 0) || 0);
            if (captureW <= 0 || captureH <= 0) {
                throw new Error('أبعاد المستند فارغة قبل التصوير');
            }

            const capturedCanvas = await html2canvasFn(offscreenHost, {
                scale: 2,
                useCORS: true,
                allowTaint: false,
                backgroundColor: '#ffffff',
                width: captureW,
                height: captureH,
                windowWidth: captureW,
                windowHeight: captureH,
                x: 0,
                y: 0,
                scrollX: 0,
                scrollY: 0,
                logging: false,
                ignoreElements: (el) => Boolean(el && ((el.hasAttribute && el.hasAttribute('data-pdf-ignore')) || (el.classList && el.classList.contains('no-print'))))
            });

            if (!capturedCanvas || capturedCanvas.width <= 0 || capturedCanvas.height <= 0) {
                throw new Error('فشل التقاط صورة المستند (أبعاد صفرية)');
            }

            const slices = computeA4SlicePlan(capturedCanvas.width, capturedCanvas.height, {
                marginMm: MARGIN_MM,
                pageWidthMm: A4_WIDTH_MM,
                pageHeightMm: A4_HEIGHT_MM
            });

            if (!slices.length) {
                throw new Error('المستند فارغ — لا توجد صفحات للتصدير');
            }

            const pageSlices = [];
            for (let i = 0; i < slices.length; i++) {
                const s = slices[i];
                const pageCanvas = document.createElement('canvas');
                pageCanvas.width = s.srcW;
                pageCanvas.height = s.srcH;
                const pctx = pageCanvas.getContext('2d');
                pctx.fillStyle = '#ffffff';
                pctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
                pctx.drawImage(
                    capturedCanvas,
                    s.srcX, s.srcY, s.srcW, s.srcH,
                    0, 0, pageCanvas.width, pageCanvas.height
                );

                // Drop any trailing blank pageCanvas slice cleanly
                if (i > 0 && isCanvasSliceBlank(pageCanvas)) {
                    continue;
                }

                pageSlices.push({
                    dataUrl: pageCanvas.toDataURL('image/jpeg', 0.94),
                    marginMm: s.marginMm,
                    widthMm: s.widthMm,
                    heightMm: s.heightMm
                });
            }

            if (!pageSlices.length) {
                throw new Error('ملف PDF الناتج فارغ');
            }

            // Primary engine: jsPDF A4 slicing
            if (typeof jsPdfCtor === 'function') {
                const doc = new jsPdfCtor({ unit: 'mm', format: 'a4', orientation: 'portrait' });
                pageSlices.forEach((ps, idx) => {
                    if (idx > 0) doc.addPage();
                    doc.addImage(ps.dataUrl, 'JPEG', ps.marginMm, ps.marginMm, ps.widthMm, ps.heightMm);
                });
                const arrayBuf = doc.output('arraybuffer');
                if (!arrayBuf || arrayBuf.byteLength < 100) {
                    throw new Error('ملف PDF الناتج فارغ');
                }
                triggerBlobDownload(new Uint8Array(arrayBuf), safeName);
                return {
                    ok: true,
                    engine: 'jspdf',
                    pageCount: pageSlices.length,
                    byteLength: arrayBuf.byteLength,
                    imgStats,
                    filename: safeName
                };
            }

            // Offline fallback engine: PDFLib
            const pdfDoc = await pdfLib.PDFDocument.create();
            for (const ps of pageSlices) {
                const jpgBytes = dataUrlToUint8Array(ps.dataUrl);
                const embedded = await pdfDoc.embedJpg(jpgBytes);
                const page = pdfDoc.addPage([A4_PT_W, A4_PT_H]);
                const wPt = ps.widthMm * MM_TO_PT;
                const hPt = ps.heightMm * MM_TO_PT;
                const mPt = ps.marginMm * MM_TO_PT;
                page.drawImage(embedded, {
                    x: mPt,
                    y: A4_PT_H - mPt - hPt,
                    width: wPt,
                    height: hPt
                });
            }
            const pdfBytes = await pdfDoc.save();
            if (!pdfBytes || pdfBytes.byteLength < 100) {
                throw new Error('ملف PDF الناتج فارغ');
            }
            triggerBlobDownload(pdfBytes, safeName);
            return {
                ok: true,
                engine: 'pdf-lib',
                pageCount: pageSlices.length,
                byteLength: pdfBytes.byteLength,
                imgStats,
                filename: safeName
            };
        } finally {
            freezeState.restore();
            mathBoxState.restore();
            cleanupTemporarySnapshotNodes(sheetEl);
            if (offscreenHost && offscreenHost.parentNode) {
                offscreenHost.parentNode.removeChild(offscreenHost);
            }
        }
    }

    return {
        SHEET_WIDTH_PX,
        A4_WIDTH_MM,
        A4_HEIGHT_MM,
        MARGIN_MM,
        PRINTABLE_WIDTH_MM,
        PRINTABLE_HEIGHT_MM,
        isApiImagePathOrId,
        sanitizeFilename,
        resolveJsPdfConstructor,
        resolveHtml2Canvas,
        snapshotInlineMathBoxes,
        freezeCanvasesInElement,
        cleanupTemporarySnapshotNodes,
        prepareClonedSheetForSnapshot,
        isCanvasSliceBlank,
        computeA4SlicePlan,
        exportExactSheetToPdf
    };
});
