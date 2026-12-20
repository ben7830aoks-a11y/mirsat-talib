/* ==========================================================================
   direct-pdf-builder.js
   Programmatic one-click A4 PDF downloader for Mirsat Talib:
   - Direct canvas-to-PDF assembly with no browser print dialog or DOM screenshotter.
   - Uses browser-native HarfBuzz/ICU Arabic RTL text shaping onto 2x Retina
     A4 canvas pages, then embeds pages directly into pdf-lib (PDFDocument)
     with automatic jsPDF fallback and instant <a download> Blob delivery.
   - Pre-converts math graph <svg> / <canvas> to PNG data URLs with safe
     tainted-canvas and broken/404 image fallbacks.
   - Deterministic multi-page pagination with zero blank pages.
   ========================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.DirectPdfBuilder = factory();
    }
})(typeof window !== 'undefined' ? window : globalThis, function () {
    const A4_PT_W = 595.28;
    const A4_PT_H = 841.89;
    const LOGICAL_W = 794;
    const LOGICAL_H = 1123;
    const RENDER_SCALE = 2;
    const MARGIN_X = 48;
    const MARGIN_TOP = 50;
    const MARGIN_BOTTOM = 54;
    const CONTENT_W = LOGICAL_W - MARGIN_X * 2;
    const CONTENT_BOTTOM_Y = LOGICAL_H - MARGIN_BOTTOM;
    const ARABIC_FONT = '"IBM Plex Sans Arabic", "Cairo", "Segoe UI", Tahoma, Arial, sans-serif';
    const MONO_FONT = '"IBM Plex Mono", Consolas, "Courier New", monospace';

    function isApiImagePathOrId(raw) {
        const val = String(raw || '').trim();
        return /^\/api\/(?:images|chat-images)\//i.test(val) || /^(?:im|img)_[a-zA-Z0-9_-]{8,40}$/.test(val);
    }

    function normalizeSpaces(text) {
        return String(text || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
    }

    function wrapTextLines(measureFn, text, maxWidth) {
        const raw = String(text || '');
        if (!raw.trim()) return [];
        const widthLimit = Math.max(40, Number(maxWidth) || 200);
        const measure = typeof measureFn === 'function' ? measureFn : ((s) => s.length * 7.5);
        const out = [];

        const paragraphs = raw.split(/\r?\n/);
        for (const para of paragraphs) {
            const cleanPara = para.replace(/\s+/g, ' ').trim();
            if (!cleanPara) {
                out.push('');
                continue;
            }
            const words = cleanPara.split(' ');
            let line = '';
            for (const word of words) {
                const candidate = line ? (line + ' ' + word) : word;
                if (measure(candidate) <= widthLimit) {
                    line = candidate;
                    continue;
                }
                if (line) {
                    out.push(line);
                    line = '';
                }
                if (measure(word) <= widthLimit) {
                    line = word;
                } else {
                    // Hard-wrap very long unbroken tokens (URLs, massive equations)
                    let chunk = '';
                    for (const ch of word) {
                        const next = chunk + ch;
                        if (chunk && measure(next) > widthLimit) {
                            out.push(chunk);
                            chunk = ch;
                        } else {
                            chunk = next;
                        }
                    }
                    line = chunk;
                }
            }
            if (line) out.push(line);
        }
        return out;
    }

    function paginateItems(items, options) {
        const opts = options || {};
        const firstPageCapacity = Math.max(60, Number(opts.firstPageCapacity) || (CONTENT_BOTTOM_Y - MARGIN_TOP));
        const nextPageCapacity = Math.max(60, Number(opts.nextPageCapacity) || (CONTENT_BOTTOM_Y - MARGIN_TOP));
        const pages = [];
        let cur = [];
        let used = 0;
        let cap = firstPageCapacity;

        for (let i = 0; i < (items || []).length; i++) {
            const item = items[i];
            if (!item) continue;
            if (item.type === 'pageBreak') {
                if (cur.length > 0) {
                    pages.push(cur);
                    cur = [];
                    used = 0;
                    cap = nextPageCapacity;
                }
                continue;
            }
            const h = Math.max(0, Number(item.height) || 0);
            if (cur.length > 0 && used + h > cap) {
                pages.push(cur);
                cur = [];
                used = 0;
                cap = nextPageCapacity;
            }
            cur.push(item);
            used += h;
        }
        if (cur.length > 0) pages.push(cur);
        return pages;
    }

    function stripChromeFromElement(container) {
        if (!container || typeof container.querySelectorAll !== 'function') return;
        container.querySelectorAll(
            '.note-el-del-btn, .nt-grip, .ni-h, .ni-rot, .note-undo-bar, .graph-card-actions, ' +
            '.note-graph-float-bar, .note-graph-inline-editor, .note-graph-size-badge, ' +
            '.drag-ghost, .no-print, button, script, style'
        ).forEach((el) => el.remove());
    }

    function extractBlocksFromHtml(rawHtml) {
        const html = String(rawHtml || '').trim();
        if (!html) return [];
        if (typeof document === 'undefined') {
            // Node.js fallback parser for unit testing
            const stripped = html
                .replace(/<script[\s\S]*?<\/script>/gi, '')
                .replace(/<style[\s\S]*?<\/style>/gi, '')
                .replace(/<button[\s\S]*?<\/button>/gi, '');
            const blocks = [];
            const re = /<(h[1-3]|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
            let m;
            while ((m = re.exec(stripped)) !== null) {
                const tag = m[1].toLowerCase();
                const text = normalizeSpaces(m[2].replace(/<[^>]+>/g, ' '));
                if (!text) continue;
                if (tag.startsWith('h')) {
                    blocks.push({ type: 'heading', level: Number(tag[1]) || 2, text });
                } else if (tag === 'li') {
                    blocks.push({ type: 'listItem', bullet: '•', text });
                } else {
                    blocks.push({ type: 'paragraph', text });
                }
            }
            if (!blocks.length) {
                const fallback = normalizeSpaces(stripped.replace(/<[^>]+>/g, ' '));
                if (fallback) blocks.push({ type: 'paragraph', text: fallback });
            }
            return blocks;
        }

        const host = document.createElement('div');
        // Neutralize relative /api/images/... src BEFORE setting innerHTML so static hosts never fire 404
        const safeHtml = html.replace(
            /(<img\b[^>]*?)\s+src=(["'])(\/api\/(?:images|chat-images)\/[^"']+)\2/gi,
            '$1 data-pdf-api-src=$2$3$2'
        );
        host.innerHTML = safeHtml;
        stripChromeFromElement(host);

        const blocks = [];

        function walk(node) {
            if (!node) return;
            if (node.nodeType === 3) {
                const txt = normalizeSpaces(node.textContent);
                if (txt) blocks.push({ type: 'paragraph', text: txt });
                return;
            }
            if (node.nodeType !== 1) return;
            const tag = node.tagName.toLowerCase();

            if (tag === 'br' || tag === 'hr') {
                if (tag === 'hr') blocks.push({ type: 'divider' });
                return;
            }

            if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
                const text = normalizeSpaces(node.textContent);
                if (text) blocks.push({ type: 'heading', level: Math.min(3, Number(tag[1]) || 2), text });
                return;
            }

            if (tag === 'img') {
                const deferred = node.getAttribute('data-pdf-api-src') || '';
                const orig = node.getAttribute('data-orig-src') || '';
                const rawSrc = deferred || orig || node.getAttribute('src') || '';
                blocks.push({
                    type: 'image',
                    src: rawSrc,
                    alt: node.getAttribute('alt') || 'صورة مرفقة',
                    isApi: Boolean(deferred || isApiImagePathOrId(rawSrc))
                });
                return;
            }

            if (tag === 'svg') {
                blocks.push({
                    type: 'svg',
                    svgMarkup: node.outerHTML || '',
                    alt: node.getAttribute('aria-label') || 'منحنى رياضي'
                });
                return;
            }

            if (tag === 'canvas') {
                let dataUrl = '';
                try {
                    if (node.width > 0 && node.height > 0) {
                        dataUrl = node.toDataURL('image/png');
                    }
                } catch (_) {
                    dataUrl = '';
                }
                blocks.push({
                    type: 'image',
                    src: dataUrl,
                    alt: node.getAttribute('aria-label') || 'رسم بياني',
                    isApi: false
                });
                return;
            }

            if (tag === 'table') {
                const rows = [];
                node.querySelectorAll('tr').forEach((tr) => {
                    const cells = [];
                    let isHeader = false;
                    tr.querySelectorAll('th, td').forEach((cell) => {
                        if (cell.tagName.toLowerCase() === 'th') isHeader = true;
                        cells.push(normalizeSpaces(cell.textContent));
                    });
                    if (cells.length) rows.push({ isHeader, cells });
                });
                if (rows.length) blocks.push({ type: 'table', rows });
                return;
            }

            if (tag === 'ul' || tag === 'ol') {
                let idx = 1;
                Array.from(node.children).forEach((child) => {
                    if (child.tagName && child.tagName.toLowerCase() === 'li') {
                        const text = normalizeSpaces(child.textContent);
                        if (text) {
                            blocks.push({
                                type: 'listItem',
                                bullet: tag === 'ol' ? `${idx}.` : '•',
                                text
                            });
                            idx++;
                        }
                    }
                });
                return;
            }

            if (node.classList && (node.classList.contains('note-callout') || node.classList.contains('katex-formula-block'))) {
                const isFormula = node.classList.contains('katex-formula-block');
                const text = normalizeSpaces(node.textContent);
                if (text) {
                    blocks.push({
                        type: isFormula ? 'formula' : 'callout',
                        text
                    });
                }
                return;
            }

            if (tag === 'p') {
                const hasRichChild = node.querySelector('img, svg, canvas, table');
                if (hasRichChild) {
                    Array.from(node.childNodes).forEach(walk);
                } else {
                    const text = normalizeSpaces(node.textContent);
                    if (text) blocks.push({ type: 'paragraph', text });
                }
                return;
            }

            // Generic container (div, section, article, figure, etc.)
            Array.from(node.childNodes).forEach(walk);
        }

        Array.from(host.childNodes).forEach(walk);
        return blocks;
    }

    function createOffscreenCanvas(w, h) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w));
        canvas.height = Math.max(1, Math.round(h));
        return canvas;
    }

    function loadImageElement(src, timeoutMs) {
        return new Promise((resolve) => {
            if (!src || typeof Image === 'undefined') {
                resolve({ ok: false, reason: 'empty_src' });
                return;
            }
            const img = new Image();
            if (/^https?:\/\//i.test(src)) {
                try {
                    const u = new URL(src, window.location.href);
                    if (u.origin !== window.location.origin) {
                        img.crossOrigin = 'anonymous';
                    }
                } catch (_) {}
            }
            let settled = false;
            const finish = (res) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(res);
            };
            const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), timeoutMs || 5000);
            img.onload = () => {
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    finish({ ok: true, img, width: img.naturalWidth, height: img.naturalHeight });
                } else {
                    finish({ ok: false, reason: 'zero_dimensions' });
                }
            };
            img.onerror = () => finish({ ok: false, reason: 'load_error' });
            img.src = src;
        });
    }

    async function svgMarkupToPngDataUrl(svgMarkup, utils) {
        const raw = String(svgMarkup || '').trim();
        if (!raw) return { ok: false, reason: 'empty_svg' };
        let svgStr = raw;
        if (!/xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(svgStr)) {
            svgStr = svgStr.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
        }
        // Prefer existing NoteGraphPdfUtils helper when available in browser
        if (utils && typeof utils.captureSvgWithWhiteBg === 'function' && typeof DOMParser !== 'undefined') {
            try {
                const doc = new DOMParser().parseFromString(svgStr, 'image/svg+xml');
                const svgEl = doc.querySelector('svg');
                if (svgEl) {
                    const res = await utils.captureSvgWithWhiteBg(svgEl, { backgroundColor: '#FFFFFF', format: 'image/png' });
                    if (res && res.ok && res.dataUrl) {
                        return { ok: true, dataUrl: res.dataUrl, width: res.width || 0, height: res.height || 0 };
                    }
                }
            } catch (_) {}
        }
        // Pure Blob -> Image -> Canvas PNG fallback
        if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof document === 'undefined') {
            return { ok: false, reason: 'no_browser_api' };
        }
        let objUrl = '';
        try {
            const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
            objUrl = URL.createObjectURL(blob);
            const loaded = await loadImageElement(objUrl, 5000);
            if (!loaded.ok) {
                URL.revokeObjectURL(objUrl);
                return { ok: false, reason: loaded.reason };
            }
            const w = Math.max(1, Math.min(1800, loaded.width || 600));
            const h = Math.max(1, Math.min(1800, loaded.height || 400));
            const c = createOffscreenCanvas(w + 24, h + 24);
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, c.width, c.height);
            ctx.drawImage(loaded.img, 12, 12, w, h);
            const dataUrl = c.toDataURL('image/png');
            URL.revokeObjectURL(objUrl);
            return { ok: true, dataUrl, width: c.width, height: c.height };
        } catch (err) {
            if (objUrl) { try { URL.revokeObjectURL(objUrl); } catch (_) {} }
            return { ok: false, reason: (err && err.message) || 'svg_tainted' };
        }
    }

    async function resolveSafeImageSource(src, isApi) {
        const clean = String(src || '').trim();
        if (!clean) return { ok: false, reason: 'empty_src' };
        if (/^data:image\//i.test(clean) || /^blob:/i.test(clean)) {
            return loadImageElement(clean, 5000);
        }
        const imgServer = (typeof window !== 'undefined' && window.ImageServer) ? window.ImageServer : null;
        if (isApi || isApiImagePathOrId(clean)) {
            if (!imgServer) return { ok: false, reason: 'no_backend' };
            if (typeof imgServer.isStaticHostWithoutBackend === 'function' && imgServer.isStaticHostWithoutBackend()) {
                return { ok: false, reason: 'static_host_no_backend' };
            }
            if (typeof imgServer.fetchAuthorizedBlobUrl === 'function') {
                try {
                    const blobUrl = await imgServer.fetchAuthorizedBlobUrl(clean);
                    if (blobUrl) return loadImageElement(blobUrl, 5000);
                } catch (err) {
                    console.warn('[DirectPdfBuilder] Skipped unreachable API image:', clean, err);
                    return { ok: false, reason: 'api_unreachable' };
                }
            }
            return { ok: false, reason: 'api_unavailable' };
        }
        return loadImageElement(clean, 5000);
    }

    function drawRoundedRect(ctx, x, y, w, h, r) {
        const rad = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + rad, y);
        ctx.lineTo(x + w - rad, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
        ctx.lineTo(x + w, y + h - rad);
        ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
        ctx.lineTo(x + rad, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
        ctx.lineTo(x, y + rad);
        ctx.quadraticCurveTo(x, y, x + rad, y);
        ctx.closePath();
    }

    function initPageCanvas(pageNum, totalPages, docTitle, exportDate, includeHeader) {
        const canvas = createOffscreenCanvas(LOGICAL_W * RENDER_SCALE, LOGICAL_H * RENDER_SCALE);
        const ctx = canvas.getContext('2d');
        ctx.scale(RENDER_SCALE, RENDER_SCALE);

        // Crisp pure white background
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

        ctx.direction = 'rtl';
        ctx.textBaseline = 'top';

        let cursorY = MARGIN_TOP;

        if (includeHeader) {
            ctx.textAlign = 'right';
            ctx.font = `700 21px ${ARABIC_FONT}`;
            ctx.fillStyle = '#0F172A';
            const titleLines = wrapTextLines((s) => ctx.measureText(s).width, docTitle || 'مستند مرساة طالب', CONTENT_W);
            for (const line of titleLines.slice(0, 2)) {
                ctx.fillText(line, LOGICAL_W - MARGIN_X, cursorY);
                cursorY += 30;
            }
            ctx.font = `500 11.5px ${ARABIC_FONT}`;
            ctx.fillStyle = '#475569';
            ctx.fillText(`مرساة طالب  •  ${exportDate}`, LOGICAL_W - MARGIN_X, cursorY + 2);
            cursorY += 24;

            ctx.fillStyle = '#1D4ED8';
            ctx.fillRect(MARGIN_X, cursorY, CONTENT_W, 2.5);
            cursorY += 18;
        }

        // Subtle footer rule & page numbering
        ctx.fillStyle = '#E2E8F0';
        ctx.fillRect(MARGIN_X, LOGICAL_H - MARGIN_BOTTOM + 14, CONTENT_W, 1);

        ctx.font = `500 10.5px ${ARABIC_FONT}`;
        ctx.fillStyle = '#64748B';
        ctx.direction = 'rtl';
        ctx.textAlign = 'right';
        ctx.fillText('مرساة طالب — تصدير A4 مباشر', LOGICAL_W - MARGIN_X, LOGICAL_H - MARGIN_BOTTOM + 22);
        ctx.textAlign = 'left';
        ctx.fillText(`صفحة ${pageNum} من ${totalPages}`, MARGIN_X, LOGICAL_H - MARGIN_BOTTOM + 22);

        return { canvas, ctx, cursorY };
    }

    async function buildLayoutItems(notesList, utils) {
        const measureCanvas = createOffscreenCanvas(200, 50);
        const mctx = measureCanvas.getContext('2d');
        mctx.direction = 'rtl';

        const measureWithFont = (font) => {
            mctx.font = font;
            return (text) => mctx.measureText(String(text || '')).width;
        };

        const items = [];
        const imgStats = { total: 0, loaded: 0, failed: 0 };
        const isMulti = notesList.length > 1;

        for (let nIdx = 0; nIdx < notesList.length; nIdx++) {
            const rawNote = notesList[nIdx];
            const note = (utils && typeof utils.normalizeNoteRecord === 'function')
                ? utils.normalizeNoteRecord(rawNote)
                : rawNote;
            if (!note) continue;

            if (isMulti && nIdx > 0 && rawNote.__pageBreakBefore) {
                items.push({ type: 'pageBreak', height: 0 });
            }

            if (isMulti) {
                const headingText = `${nIdx + 1}. ${note.title || 'مستند بدون عنوان'}`;
                const font = `700 17px ${ARABIC_FONT}`;
                const lines = wrapTextLines(measureWithFont(font), headingText, CONTENT_W - 12);
                items.push({
                    type: 'heading',
                    level: 1,
                    lines,
                    font,
                    lineHeight: 26,
                    padTop: nIdx > 0 ? 14 : 2,
                    padBottom: 8,
                    color: '#1E3A8A',
                    height: (nIdx > 0 ? 14 : 2) + lines.length * 26 + 8
                });
            }

            const bodyHtml = (note.htmlContent && String(note.htmlContent).trim())
                ? note.htmlContent
                : (note.content ? String(note.content).split('\n').map((l) => l.trim() ? `<p>${l}</p>` : '').join('') : '');
            const blocks = extractBlocksFromHtml(bodyHtml);

            for (const b of blocks) {
                if (b.type === 'divider') {
                    items.push({ type: 'divider', height: 18 });
                } else if (b.type === 'heading') {
                    const size = b.level === 1 ? 18 : (b.level === 2 ? 15.5 : 14);
                    const font = `700 ${size}px ${ARABIC_FONT}`;
                    const lh = size + 10;
                    const lines = wrapTextLines(measureWithFont(font), b.text, CONTENT_W);
                    items.push({
                        type: 'heading',
                        level: b.level,
                        lines,
                        font,
                        lineHeight: lh,
                        padTop: 10,
                        padBottom: 6,
                        color: '#0F172A',
                        height: 10 + lines.length * lh + 6
                    });
                } else if (b.type === 'paragraph') {
                    const font = `400 13.5px ${ARABIC_FONT}`;
                    const lh = 23;
                    const lines = wrapTextLines(measureWithFont(font), b.text, CONTENT_W);
                    if (!lines.length) continue;
                    // Split very long paragraphs into chunks of 12 lines so pagination flows smoothly
                    for (let k = 0; k < lines.length; k += 12) {
                        const chunk = lines.slice(k, k + 12);
                        const padBottom = (k + 12 >= lines.length) ? 8 : 2;
                        items.push({
                            type: 'textLines',
                            lines: chunk,
                            font,
                            lineHeight: lh,
                            color: '#0F172A',
                            padBottom,
                            height: chunk.length * lh + padBottom
                        });
                    }
                } else if (b.type === 'listItem') {
                    const font = `400 13.5px ${ARABIC_FONT}`;
                    const lh = 23;
                    const lines = wrapTextLines(measureWithFont(font), b.text, CONTENT_W - 24);
                    items.push({
                        type: 'listItem',
                        bullet: b.bullet || '•',
                        lines,
                        font,
                        lineHeight: lh,
                        height: Math.max(lh, lines.length * lh) + 5
                    });
                } else if (b.type === 'callout' || b.type === 'formula') {
                    const isFormula = b.type === 'formula';
                    const font = isFormula ? `600 13px ${MONO_FONT}` : `500 13px ${ARABIC_FONT}`;
                    const lh = 22;
                    const lines = wrapTextLines(measureWithFont(font), b.text, CONTENT_W - 28);
                    items.push({
                        type: isFormula ? 'formula' : 'callout',
                        lines,
                        font,
                        lineHeight: lh,
                        height: 20 + lines.length * lh + 10
                    });
                } else if (b.type === 'table') {
                    const colCount = Math.max(1, ...b.rows.map((r) => r.cells.length));
                    const colW = CONTENT_W / colCount;
                    for (const row of b.rows) {
                        const font = `${row.isHeader ? '700' : '400'} 12px ${ARABIC_FONT}`;
                        const measure = measureWithFont(font);
                        const wrappedCells = row.cells.map((c) => wrapTextLines(measure, c, colW - 14));
                        const maxLines = Math.max(1, ...wrappedCells.map((arr) => arr.length));
                        const rowH = maxLines * 19 + 12;
                        items.push({
                            type: 'tableRow',
                            isHeader: row.isHeader,
                            wrappedCells,
                            colCount,
                            colW,
                            font,
                            lineHeight: 19,
                            height: rowH
                        });
                    }
                    items.push({ type: 'spacer', height: 10 });
                } else if (b.type === 'svg') {
                    imgStats.total++;
                    const conv = await svgMarkupToPngDataUrl(b.svgMarkup, utils);
                    if (conv.ok) {
                        const loaded = await loadImageElement(conv.dataUrl, 4000);
                        if (loaded.ok) {
                            imgStats.loaded++;
                            const maxW = CONTENT_W - 16;
                            const maxH = 520;
                            const scale = Math.min(1, maxW / loaded.width, maxH / loaded.height);
                            const drawW = Math.max(20, loaded.width * scale);
                            const drawH = Math.max(20, loaded.height * scale);
                            items.push({ type: 'image', img: loaded.img, drawW, drawH, height: drawH + 18 });
                            continue;
                        }
                    }
                    imgStats.failed++;
                    items.push({ type: 'fallbackNotice', text: `⚠️ تعذر تضمين الرسم (${b.alt || 'منحنى رياضي'}).`, height: 48 });
                } else if (b.type === 'image') {
                    imgStats.total++;
                    const loaded = await resolveSafeImageSource(b.src, b.isApi);
                    if (loaded.ok) {
                        imgStats.loaded++;
                        const maxW = CONTENT_W - 12;
                        const maxH = 520;
                        const scale = Math.min(1, maxW / loaded.width, maxH / loaded.height);
                        const drawW = Math.max(20, loaded.width * scale);
                        const drawH = Math.max(20, loaded.height * scale);
                        items.push({ type: 'image', img: loaded.img, drawW, drawH, height: drawH + 18 });
                    } else {
                        imgStats.failed++;
                        items.push({
                            type: 'fallbackNotice',
                            text: `⚠️ تم تخطي صورة غير متاحة (${b.alt || 'صورة مرفقة'}).`,
                            height: 48
                        });
                    }
                }
            }

            // Structured Math Graph Attachments (SVG or PNG data URL, crisp bordered card)
            const graphs = (utils && typeof utils.getGraphAttachments === 'function')
                ? utils.getGraphAttachments(note)
                : (Array.isArray(note.attachments) ? note.attachments : []);

            for (const att of graphs) {
                const g = (utils && typeof utils.normalizeAttachment === 'function') ? utils.normalizeAttachment(att) : att;
                if (!g) continue;
                const isFull = g.displayMode === 'full';
                const cardW = CONTENT_W;
                let graphImg = null;
                let graphDrawW = 0;
                let graphDrawH = 0;

                if (g.svgMarkup || g.imageDataUrl || g.src || g.url) {
                    imgStats.total++;
                    if (g.svgMarkup) {
                        const conv = await svgMarkupToPngDataUrl(g.svgMarkup, utils);
                        if (conv.ok) {
                            const loaded = await loadImageElement(conv.dataUrl, 4000);
                            if (loaded.ok) {
                                graphImg = loaded.img;
                                imgStats.loaded++;
                            }
                        }
                    }
                    if (!graphImg && (g.imageDataUrl || g.src || g.url)) {
                        const rawSrc = g.imageDataUrl || g.src || g.url;
                        const loaded = await resolveSafeImageSource(rawSrc, isApiImagePathOrId(rawSrc));
                        if (loaded.ok) {
                            graphImg = loaded.img;
                            imgStats.loaded++;
                        }
                    }
                    if (!graphImg) imgStats.failed++;
                }

                if (graphImg) {
                    const maxGW = cardW - 28;
                    const maxGH = 460;
                    const scale = Math.min(1, maxGW / graphImg.naturalWidth, maxGH / graphImg.naturalHeight);
                    graphDrawW = Math.max(40, graphImg.naturalWidth * scale);
                    graphDrawH = Math.max(40, graphImg.naturalHeight * scale);
                }

                let innerH = 20;
                const titleLines = isFull ? wrapTextLines(measureWithFont(`700 13px ${ARABIC_FONT}`), `📈 ${g.title || 'منحنى رياضي'}`, cardW - 28) : [];
                const formulaLines = (isFull && g.formula) ? wrapTextLines(measureWithFont(`600 12.5px ${MONO_FONT}`), g.formula, cardW - 44) : [];
                const resultLines = (isFull && g.result) ? wrapTextLines(measureWithFont(`600 12px ${ARABIC_FONT}`), `النتيجة: ${g.result}`, cardW - 36) : [];
                const legendLines = (isFull && g.scaleLegend) ? wrapTextLines(measureWithFont(`600 11.5px ${ARABIC_FONT}`), g.scaleLegend, cardW - 36) : [];

                if (titleLines.length) innerH += titleLines.length * 20 + 6;
                if (formulaLines.length) innerH += formulaLines.length * 18 + 18;
                if (resultLines.length) innerH += resultLines.length * 18 + 12;
                if (legendLines.length) innerH += legendLines.length * 18 + 12;
                innerH += graphImg ? (graphDrawH + 14) : 44;

                items.push({
                    type: 'graphCard',
                    isFull,
                    titleLines,
                    formulaLines,
                    resultLines,
                    legendLines,
                    graphImg,
                    graphDrawW,
                    graphDrawH,
                    cardW,
                    height: innerH + 14
                });
            }
        }

        if (!items.length) {
            items.push({
                type: 'textLines',
                lines: ['(مستند فارغ)'],
                font: `400 13.5px ${ARABIC_FONT}`,
                lineHeight: 23,
                color: '#64748B',
                padBottom: 8,
                height: 31
            });
        }

        return { items, imgStats };
    }

    function drawItemOnContext(ctx, item, startY) {
        let y = startY;
        ctx.direction = 'rtl';
        ctx.textBaseline = 'top';

        if (item.type === 'divider') {
            ctx.fillStyle = '#CBD5E1';
            ctx.fillRect(MARGIN_X, y + 8, CONTENT_W, 1);
            return;
        }
        if (item.type === 'spacer') return;

        if (item.type === 'heading') {
            y += item.padTop || 0;
            ctx.font = item.font;
            ctx.fillStyle = item.color || '#0F172A';
            ctx.textAlign = 'right';
            for (const line of item.lines) {
                ctx.fillText(line, LOGICAL_W - MARGIN_X, y);
                y += item.lineHeight;
            }
            return;
        }

        if (item.type === 'textLines') {
            ctx.font = item.font;
            ctx.fillStyle = item.color || '#0F172A';
            ctx.textAlign = 'right';
            for (const line of item.lines) {
                if (line) ctx.fillText(line, LOGICAL_W - MARGIN_X, y);
                y += item.lineHeight;
            }
            return;
        }

        if (item.type === 'listItem') {
            ctx.font = item.font;
            ctx.fillStyle = '#1D4ED8';
            ctx.textAlign = 'right';
            ctx.fillText(item.bullet || '•', LOGICAL_W - MARGIN_X, y);
            ctx.fillStyle = '#0F172A';
            for (const line of item.lines) {
                ctx.fillText(line, LOGICAL_W - MARGIN_X - 20, y);
                y += item.lineHeight;
            }
            return;
        }

        if (item.type === 'callout' || item.type === 'formula') {
            const boxH = item.height - 10;
            const isFormula = item.type === 'formula';
            drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, boxH, 8);
            ctx.fillStyle = isFormula ? '#F8FAFC' : '#EFF6FF';
            ctx.fill();
            ctx.strokeStyle = isFormula ? '#CBD5E1' : '#93C5FD';
            ctx.lineWidth = 1;
            ctx.stroke();

            if (!isFormula) {
                ctx.fillStyle = '#2563EB';
                ctx.fillRect(LOGICAL_W - MARGIN_X - 4, y + 6, 3, boxH - 12);
            }

            ctx.font = item.font;
            ctx.fillStyle = '#0F172A';
            ctx.direction = isFormula ? 'ltr' : 'rtl';
            ctx.textAlign = isFormula ? 'center' : 'right';
            let ty = y + 10;
            for (const line of item.lines) {
                ctx.fillText(line, isFormula ? (LOGICAL_W / 2) : (LOGICAL_W - MARGIN_X - 14), ty);
                ty += item.lineHeight;
            }
            ctx.direction = 'rtl';
            return;
        }

        if (item.type === 'tableRow') {
            const rowH = item.height;
            ctx.fillStyle = item.isHeader ? '#F1F5F9' : '#FFFFFF';
            ctx.fillRect(MARGIN_X, y, CONTENT_W, rowH);
            ctx.strokeStyle = '#94A3B8';
            ctx.lineWidth = 1;
            ctx.strokeRect(MARGIN_X, y, CONTENT_W, rowH);

            ctx.font = item.font;
            ctx.fillStyle = '#0F172A';
            ctx.textAlign = 'right';
            for (let c = 0; c < item.colCount; c++) {
                // RTL column order: index 0 on the right
                const cellRight = LOGICAL_W - MARGIN_X - c * item.colW;
                const cellLeft = cellRight - item.colW;
                if (c > 0) {
                    ctx.beginPath();
                    ctx.moveTo(cellRight, y);
                    ctx.lineTo(cellRight, y + rowH);
                    ctx.stroke();
                }
                const lines = item.wrappedCells[c] || [];
                let ty = y + 6;
                for (const ln of lines) {
                    ctx.fillText(ln, cellRight - 7, ty);
                    ty += item.lineHeight;
                }
                void cellLeft;
            }
            return;
        }

        if (item.type === 'image') {
            const x = (LOGICAL_W - item.drawW) / 2;
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(x - 2, y + 4, item.drawW + 4, item.drawH + 4);
            ctx.drawImage(item.img, x, y + 6, item.drawW, item.drawH);
            return;
        }

        if (item.type === 'fallbackNotice') {
            const boxH = item.height - 10;
            ctx.save();
            drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, boxH, 8);
            ctx.fillStyle = '#FFFBEB';
            ctx.fill();
            ctx.setLineDash([5, 4]);
            ctx.strokeStyle = '#D97706';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.restore();

            ctx.font = `600 12px ${ARABIC_FONT}`;
            ctx.fillStyle = '#92400E';
            ctx.textAlign = 'center';
            ctx.fillText(item.text, LOGICAL_W / 2, y + 12);
            return;
        }

        if (item.type === 'graphCard') {
            const cardH = item.height - 14;
            const x = MARGIN_X;
            drawRoundedRect(ctx, x, y, item.cardW, cardH, 10);
            ctx.fillStyle = '#FFFFFF';
            ctx.fill();
            ctx.strokeStyle = item.isFull ? '#CBD5E1' : '#E2E8F0';
            ctx.lineWidth = 1;
            ctx.stroke();

            let cy = y + 10;
            if (item.titleLines && item.titleLines.length) {
                ctx.font = `700 13px ${ARABIC_FONT}`;
                ctx.fillStyle = '#1E293B';
                ctx.textAlign = 'right';
                for (const ln of item.titleLines) {
                    ctx.fillText(ln, x + item.cardW - 14, cy);
                    cy += 20;
                }
                cy += 4;
            }
            if (item.formulaLines && item.formulaLines.length) {
                const fh = item.formulaLines.length * 18 + 12;
                drawRoundedRect(ctx, x + 14, cy, item.cardW - 28, fh, 6);
                ctx.fillStyle = '#F8FAFC';
                ctx.fill();
                ctx.strokeStyle = '#CBD5E1';
                ctx.stroke();
                ctx.font = `600 12.5px ${MONO_FONT}`;
                ctx.fillStyle = '#0F172A';
                ctx.direction = 'ltr';
                ctx.textAlign = 'center';
                let fy = cy + 6;
                for (const ln of item.formulaLines) {
                    ctx.fillText(ln, LOGICAL_W / 2, fy);
                    fy += 18;
                }
                ctx.direction = 'rtl';
                cy += fh + 6;
            }
            if (item.resultLines && item.resultLines.length) {
                const rh = item.resultLines.length * 18 + 8;
                drawRoundedRect(ctx, x + 14, cy, item.cardW - 28, rh, 6);
                ctx.fillStyle = '#ECFDF5';
                ctx.fill();
                ctx.font = `600 12px ${ARABIC_FONT}`;
                ctx.fillStyle = '#065F46';
                ctx.textAlign = 'right';
                let ry = cy + 4;
                for (const ln of item.resultLines) {
                    ctx.fillText(ln, x + item.cardW - 20, ry);
                    ry += 18;
                }
                cy += rh + 4;
            }
            if (item.legendLines && item.legendLines.length) {
                const lh = item.legendLines.length * 18 + 8;
                drawRoundedRect(ctx, x + 14, cy, item.cardW - 28, lh, 6);
                ctx.fillStyle = '#EFF6FF';
                ctx.fill();
                ctx.font = `600 11.5px ${ARABIC_FONT}`;
                ctx.fillStyle = '#1E3A8A';
                ctx.textAlign = 'center';
                let ly = cy + 4;
                for (const ln of item.legendLines) {
                    ctx.fillText(ln, LOGICAL_W / 2, ly);
                    ly += 18;
                }
                cy += lh + 6;
            }

            if (item.graphImg) {
                const gx = (LOGICAL_W - item.graphDrawW) / 2;
                ctx.drawImage(item.graphImg, gx, cy + 4, item.graphDrawW, item.graphDrawH);
            } else {
                drawRoundedRect(ctx, x + 14, cy, item.cardW - 28, 34, 6);
                ctx.fillStyle = '#FFFBEB';
                ctx.fill();
                ctx.font = `600 11.5px ${ARABIC_FONT}`;
                ctx.fillStyle = '#92400E';
                ctx.textAlign = 'center';
                ctx.fillText('⚠️ تم حفظ المعادلة بدون صورة للمنحنى.', LOGICAL_W / 2, cy + 10);
            }
        }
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

    async function exportNotesToPdf(notesInput, opts) {
        const options = opts || {};
        const list = (Array.isArray(notesInput) ? notesInput : [notesInput]).filter(Boolean);
        if (!list.length) {
            throw new Error('لا توجد ملاحظات لتصديرها');
        }
        if (options.pageBreakBetweenNotes) {
            list.forEach((n, idx) => { if (idx > 0) n.__pageBreakBefore = true; });
        }

        const utils = (typeof window !== 'undefined' && window.NoteGraphPdfUtils) || null;
        const docTitle = String(options.title || (list.length > 1 ? 'مجموعة ملاحظات مرساة طالب' : (list[0].title || 'مستند'))).trim();
        const safeName = String(options.filename || `${docTitle.replace(/[\\/:*?"<>|]/g, '_') || 'document'}.pdf`);
        const exportDate = new Date().toLocaleString('ar-DZ', { dateStyle: 'long', timeStyle: 'short' });

        // 1. Wait for Arabic fonts so HarfBuzz shapes letters crisply on Canvas
        if (utils && typeof utils.waitForArabicFonts === 'function') {
            await utils.waitForArabicFonts(4000);
        }
        if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
            await Promise.race([
                document.fonts.ready.catch(() => null),
                new Promise((r) => setTimeout(r, 2000))
            ]);
        }

        // 2. Parse notes & pre-convert SVG/canvas math graphs + safe images into ready-to-draw items
        const { items, imgStats } = await buildLayoutItems(list, utils);

        // 3. Deterministic pagination (guarantees zero blank pages)
        const headerHeightEstimate = 84;
        const firstCap = CONTENT_BOTTOM_Y - (MARGIN_TOP + headerHeightEstimate);
        const nextCap = CONTENT_BOTTOM_Y - MARGIN_TOP;
        const pagedItems = paginateItems(items, { firstPageCapacity: firstCap, nextPageCapacity: nextCap });
        if (!pagedItems.length) {
            throw new Error('المستند فارغ — لا يوجد محتوى للتصدير');
        }

        // 4. Render each page onto a crisp 2x Retina A4 canvas directly
        const pageDataUrls = [];
        for (let pIdx = 0; pIdx < pagedItems.length; pIdx++) {
            const { canvas, ctx, cursorY: startY } = initPageCanvas(
                pIdx + 1,
                pagedItems.length,
                docTitle,
                exportDate,
                pIdx === 0
            );
            let y = startY;
            for (const item of pagedItems[pIdx]) {
                drawItemOnContext(ctx, item, y);
                y += Math.max(0, Number(item.height) || 0);
            }
            if (canvas.width <= 0 || canvas.height <= 0) {
                throw new Error('فشل توليد صفحة PDF (أبعاد صفرية)');
            }
            pageDataUrls.push(canvas.toDataURL('image/jpeg', 0.92));
        }

        // 5. Assemble standards-compliant A4 PDF directly via pdf-lib (preferred) or jsPDF fallback
        const pdfLib = typeof window !== 'undefined' ? window.PDFLib : null;
        if (pdfLib && pdfLib.PDFDocument) {
            const pdfDoc = await pdfLib.PDFDocument.create();
            pdfDoc.setTitle(docTitle);
            pdfDoc.setCreator('Mirsat Talib');
            for (const dataUrl of pageDataUrls) {
                const jpgBytes = dataUrlToUint8Array(dataUrl);
                const embedded = await pdfDoc.embedJpg(jpgBytes);
                const page = pdfDoc.addPage([A4_PT_W, A4_PT_H]);
                page.drawImage(embedded, { x: 0, y: 0, width: A4_PT_W, height: A4_PT_H });
            }
            const pdfBytes = await pdfDoc.save();
            if (!pdfBytes || pdfBytes.byteLength < 100) {
                throw new Error('ملف PDF الناتج فارغ');
            }
            triggerBlobDownload(pdfBytes, safeName);
            return { ok: true, engine: 'pdf-lib', pageCount: pageDataUrls.length, byteLength: pdfBytes.byteLength, imgStats, filename: safeName };
        }

        const jsPdfCtor = (typeof window !== 'undefined' && ((window.jspdf && window.jspdf.jsPDF) || window.jsPDF)) || null;
        if (jsPdfCtor) {
            const doc = new jsPdfCtor({ unit: 'pt', format: 'a4', orientation: 'portrait' });
            pageDataUrls.forEach((dataUrl, i) => {
                if (i > 0) doc.addPage();
                doc.addImage(dataUrl, 'JPEG', 0, 0, A4_PT_W, A4_PT_H);
            });
            const arrayBuf = doc.output('arraybuffer');
            if (!arrayBuf || arrayBuf.byteLength < 100) {
                throw new Error('ملف PDF الناتج فارغ');
            }
            triggerBlobDownload(new Uint8Array(arrayBuf), safeName);
            return { ok: true, engine: 'jspdf', pageCount: pageDataUrls.length, byteLength: arrayBuf.byteLength, imgStats, filename: safeName };
        }

        throw new Error('مكتبة إنشاء PDF غير محمّلة حالياً (pdf-lib / jsPDF)');
    }

    return {
        A4_PT_W,
        A4_PT_H,
        LOGICAL_W,
        LOGICAL_H,
        RENDER_SCALE,
        isApiImagePathOrId,
        wrapTextLines,
        paginateItems,
        extractBlocksFromHtml,
        svgMarkupToPngDataUrl,
        exportNotesToPdf
    };
});
