/* ==========================================================================
   direct-pdf-builder.js
   Programmatic one-click A4 PDF downloader for Mirsat Talib:
   - Single-cursorY jsPDF flow (mm units) across text blocks & doc.addImage(...)
     calls so math graphs render inline inside their owning exercise block
     instead of on a separate trailing page.
   - Only calls doc.addPage() when cursorY + drawH > pageHeight - margin.
   - Constrains chart image height (65-85mm, default 80mm max) while preserving
     aspect ratio and right-aligning inside RTL margins.
   - Strips internal "### مواصفات الرسم البياني (Cf)" draft blocks and isolates
     mixed Arabic + math expressions via Unicode bidi isolates (\u2066...\u2069).
   - Uses HarfBuzz/ICU browser Canvas shaping for crisp RTL Arabic strips,
     with automatic pdf-lib fallback and instant <a download> Blob delivery.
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
    const PAGE_WIDTH_MM = 210;
    const PAGE_HEIGHT_MM = 297;
    const MARGIN_MM = 13;
    const FOOTER_RESERVE_MM = 10;
    const CONTENT_W_MM = PAGE_WIDTH_MM - MARGIN_MM * 2; // 184mm
    const MIN_CHART_HEIGHT_MM = 65;
    const MAX_CHART_HEIGHT_MM = 80; // upper bound within 65-85mm when explicitly requested
    const INLINE_CHART_MAX_HEIGHT_MM = 60; // compact inline height (~226px) matching editor preview
    const INLINE_CHART_MAX_WIDTH_MM = 128; // compact inline width (~69% of A4 content width)
    const BLOCK_GAP_MM = 1.5;
    const CHART_GAP_MM = 3;

    const LOGICAL_W = 794;
    const LOGICAL_H = 1123;
    const PX_TO_MM = PAGE_WIDTH_MM / LOGICAL_W; // ~0.26448 mm per logical px
    const MM_TO_PT = 72 / 25.4;
    const RENDER_SCALE = 2;
    const MARGIN_X = Math.round(MARGIN_MM / PX_TO_MM); // ~49px
    const MARGIN_TOP = 50;
    const MARGIN_BOTTOM = 54;
    const CONTENT_W = LOGICAL_W - MARGIN_X * 2;
    const CONTENT_BOTTOM_Y = LOGICAL_H - MARGIN_BOTTOM;
    const ARABIC_FONT = '"IBM Plex Sans Arabic", "Cairo", "Segoe UI", Tahoma, Arial, sans-serif';
    const MONO_FONT = '"IBM Plex Mono", Consolas, "Courier New", monospace';

    const LRI = '\u2066';
    const PDI = '\u2069';

    function isApiImagePathOrId(raw) {
        const val = String(raw || '').trim();
        return /^\/api\/(?:images|chat-images)\//i.test(val) || /^(?:im|img)_[a-zA-Z0-9_-]{8,40}$/.test(val);
    }

    function normalizeSpaces(text) {
        return String(text || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
    }

    function normalizeArabicDigits(str) {
        return String(str || '')
            .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
            .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06F0));
    }

    /* ---------- 1. Draft Spec Stripping ("### مواصفات الرسم البياني (Cf)") ---------- */
    const DRAFT_SPEC_HEADING_RE = /^\s*(?:#{1,6}\s*)?(?:\*{1,2})?\s*مواصفات\s+الرسم\s+البياني(?:\s*\([^)]*\))?(?:\*{1,2})?\s*:?\s*$/i;
    const DRAFT_SPEC_LINE_PREFIX_RE = /^\s*(?:[-*•+]|\d+[.)]|#{2,6}\s*(?:المعلم|المجال|السلم|النقاط|المقارب|الذروة|العناصر|المحور|التمثيل))/i;
    const DRAFT_SPEC_KEYVAL_RE = /^\s*(?:المعلم|المجال|مجال\s+الرسم|السلم|سلم\s+الرسم|النقاط(?:\s+المساعدة|\s+المميزة)?|نقاط\s+التقاطع|المقاربات?|المستقيم(?:ات)?\s+المقاربة|الذروة|القيم\s+الحدية|اتجاه\s+التغير|المحاور|الدالة|المنحنى)\s*:/i;
    const EXERCISE_HEADING_RE = /^\s*(?:#{1,6}\s*)?(?:\*{1,2})?\s*(?:(?:التمرين|تمرين|السؤال|المسألة|الوضعية|الجزء|Exercise|Ex\.?)\s+(?:الأول|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|[\d\u0660-\u0669]+|[أبجدهـ]|[IVX]+)(?:\s*[:\-–—.(]|\s|$)|(?:التمرين|المسألة|الوضعية)(?:\s*[:\-–—(]|$))/i;

    function extractDraftSymbolFromHeading(line) {
        const m = String(line || '').match(/مواصفات\s+الرسم\s+البياني\s*\(([^)]+)\)/i);
        return m ? normalizeSpaces(m[1]) : '';
    }

    function isDraftSpecHeadingText(text) {
        return DRAFT_SPEC_HEADING_RE.test(normalizeSpaces(text));
    }

    function isDraftSpecBodyText(text) {
        const s = normalizeSpaces(text);
        if (!s) return false;
        if (DRAFT_SPEC_LINE_PREFIX_RE.test(s) || DRAFT_SPEC_KEYVAL_RE.test(s)) return true;
        return false;
    }

    function stripGraphDraftSpecBlocks(rawInput) {
        const input = String(rawInput || '');
        if (!input.trim()) return '';

        // If input looks like HTML, remove matching heading + adjacent spec list/paragraphs safely
        if (/<[a-z][\s\S]*>/i.test(input)) {
            if (typeof document !== 'undefined') {
                const host = document.createElement('div');
                host.innerHTML = input;
                const nodes = Array.from(host.childNodes);
                let skipping = false;
                for (const node of nodes) {
                    if (node.nodeType === 3) {
                        const txt = normalizeSpaces(node.textContent);
                        if (!txt) {
                            if (skipping) node.remove();
                            continue;
                        }
                        if (isDraftSpecHeadingText(txt)) {
                            skipping = true;
                            node.remove();
                            continue;
                        }
                        if (skipping && (isDraftSpecBodyText(txt) || /^[-*•]/.test(txt))) {
                            node.remove();
                            continue;
                        }
                        skipping = false;
                        continue;
                    }
                    if (node.nodeType !== 1) continue;
                    const tag = node.tagName.toLowerCase();
                    const txt = normalizeSpaces(node.textContent);
                    if (isDraftSpecHeadingText(txt)) {
                        skipping = true;
                        node.remove();
                        continue;
                    }
                    if (skipping) {
                        if (tag === 'hr' || EXERCISE_HEADING_RE.test(txt) || (/^h[1-4]$/.test(tag) && !isDraftSpecBodyText(txt))) {
                            skipping = false;
                        } else if (tag === 'ul' || tag === 'ol' || tag === 'li' || isDraftSpecBodyText(txt) || /^[-*•]/.test(txt) || !txt) {
                            node.remove();
                            continue;
                        } else {
                            skipping = false;
                        }
                    }
                }
                return host.innerHTML;
            }
        }

        // Plain text / Markdown line scanner
        const lines = input.split(/\r?\n/);
        const kept = [];
        let skipping = false;
        let sawBlankInsideSpec = false;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();

            if (DRAFT_SPEC_HEADING_RE.test(trimmed)) {
                skipping = true;
                sawBlankInsideSpec = false;
                continue;
            }

            if (skipping) {
                if (!trimmed) {
                    sawBlankInsideSpec = true;
                    continue;
                }
                if (/^([-*_])\1{2,}$/.test(trimmed)) {
                    skipping = false;
                    sawBlankInsideSpec = false;
                    kept.push(line);
                    continue;
                }
                if (EXERCISE_HEADING_RE.test(trimmed)) {
                    skipping = false;
                    sawBlankInsideSpec = false;
                    kept.push(line);
                    continue;
                }
                if (/^#{1,6}\s+/.test(trimmed) && !DRAFT_SPEC_LINE_PREFIX_RE.test(trimmed)) {
                    skipping = false;
                    sawBlankInsideSpec = false;
                    kept.push(line);
                    continue;
                }
                if (sawBlankInsideSpec && !DRAFT_SPEC_LINE_PREFIX_RE.test(trimmed) && !DRAFT_SPEC_KEYVAL_RE.test(trimmed)) {
                    skipping = false;
                    sawBlankInsideSpec = false;
                    kept.push(line);
                    continue;
                }
                // Still inside draft spec block
                sawBlankInsideSpec = false;
                continue;
            }

            kept.push(line);
        }

        return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    }

    /* ---------- 2. RTL / LTR Bidirectional Math Isolation ---------- */
    const HAS_ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
    const MATH_ISOLATE_TOKEN_RE = /(?:(?:\(|\[|\]|⟨)?(?:[A-Za-z\u0391-\u03C9ℝℕℤℚℂ∞√∫∑∏∀∃∅Δ]|lim|ln|log|exp|sin|cos|tan)|(?:\d+(?:[.,]\d+)?\s*[=+\-*/^<>≤≥≠÷×±;])|(?:\[\s*[+-]?(?:\d+|∞)\s*[;,]\s*[+-]?(?:\d+|∞)\s*[\]\[]|\]\s*[+-]?(?:\d+|∞)\s*[;,]\s*[+-]?(?:\d+|∞)\s*[\[\]]))(?:[A-Za-z0-9\u0391-\u03C9ℝℕℤℚℂ∞√∫∑∏∀∃∅Δ'′_^{}()[\].,;:+\-*/=<>≤≥≠÷×±|\s]*[A-Za-z0-9\u0391-\u03C9ℝℕℤℚℂ∞√Δ'′)\]|∞])?/g;

    function isolateRtlMathText(text) {
        const raw = String(text || '');
        if (!raw) return '';
        // Only apply LRI/PDI isolates when Arabic is mixed with Latin/math tokens
        if (!HAS_ARABIC_RE.test(raw)) return raw;
        // Strip existing isolate markers cleanly before re-isolating idempotently
        const clean = raw.replace(/[\u2066\u2067\u2068\u2069]/g, '');
        MATH_ISOLATE_TOKEN_RE.lastIndex = 0;
        return clean.replace(MATH_ISOLATE_TOKEN_RE, (match) => {
            const trimmed = match.replace(/[\s.,;:!?،؛]+$/, '');
            if (!trimmed) return match;
            const tail = match.slice(trimmed.length);
            return `${LRI}${trimmed}${PDI}${tail}`;
        });
    }

    function balanceIsolatesPerLine(lines) {
        const out = [];
        let open = false;
        for (const line of lines) {
            let cur = line;
            if (open && cur) cur = LRI + cur;
            let depth = 0;
            for (let i = 0; i < cur.length; i++) {
                if (cur[i] === LRI) depth++;
                else if (cur[i] === PDI && depth > 0) depth--;
            }
            if (depth > 0) {
                cur = cur + PDI.repeat(depth);
                open = true;
            } else {
                open = false;
            }
            out.push(cur);
        }
        return out;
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
        return balanceIsolatesPerLine(out);
    }

    /* ---------- 3. Chart Geometry & Single-cursorY Flow Planner ---------- */
    function computeInlineChartRectMm(natW, natH, opts) {
        const options = opts || {};
        const pageWidthMm = Number(options.pageWidthMm) || PAGE_WIDTH_MM;
        const marginMm = Number(options.marginMm) || MARGIN_MM;
        const fullContentW = pageWidthMm - marginMm * 2;
        const widthPct = (options.widthPercent != null && Number(options.widthPercent) > 0)
            ? Math.max(25, Math.min(100, Number(options.widthPercent)))
            : null;
        const widthCmMm = (options.widthCm != null && Number(options.widthCm) > 0)
            ? Math.max(25, Math.min(fullContentW, Number(options.widthCm) * 10))
            : null;
        const pctWidthMm = widthPct ? (fullContentW * (widthPct / 100)) : null;
        const maxWidthMm = Math.min(
            fullContentW,
            widthCmMm || pctWidthMm || Number(options.maxWidthMm) || fullContentW
        );
        const requestedMaxH = Number(options.maxHeightMm) || INLINE_CHART_MAX_HEIGHT_MM;
        const maxHeightMm = Math.max(30, Math.min(85, requestedMaxH));

        const srcW = Math.max(1, Number(natW) || 600);
        const srcH = Math.max(1, Number(natH) || 400);
        const aspect = srcW / srcH;

        // Convert natural pixels at 96dpi (~3.78 px/mm) and cap height compactly
        const natMmH = srcH / 3.78;
        let drawH = Math.min(maxHeightMm, Math.max(28, natMmH));
        let drawW = drawH * aspect;

        if (pctWidthMm || widthCmMm) {
            drawW = Math.min(maxWidthMm, drawW);
            drawH = drawW / aspect;
        }
        if (drawW > maxWidthMm) {
            drawW = maxWidthMm;
            drawH = drawW / aspect;
        }
        if (drawH > maxHeightMm) {
            drawH = maxHeightMm;
            drawW = drawH * aspect;
        }

        // Right-aligned inside RTL margins: pageWidth - margin - drawW
        const drawX = Math.max(marginMm, pageWidthMm - marginMm - drawW);

        return {
            drawX: Math.round(drawX * 100) / 100,
            drawW: Math.round(drawW * 100) / 100,
            drawH: Math.round(drawH * 100) / 100
        };
    }

    function planCursorYFlow(items, opts) {
        const options = opts || {};
        const pageWidth = Number(options.pageWidthMm) || PAGE_WIDTH_MM;
        const pageHeight = Number(options.pageHeightMm) || PAGE_HEIGHT_MM;
        const margin = Number(options.marginMm) || MARGIN_MM;
        const footerReserve = Number(options.footerReserveMm ?? FOOTER_RESERVE_MM);
        const headerHeightMm = Math.max(0, Number(options.headerHeightMm) || 0);
        const maxChartHeightMm = Number(options.maxChartHeightMm) || INLINE_CHART_MAX_HEIGHT_MM;
        const contentW = pageWidth - margin * 2;
        const bottomLimit = pageHeight - margin - footerReserve;

        let pageIndex = 0;
        let cursorY = margin + headerHeightMm;
        const placements = [];
        let pageAddCount = 0;

        for (let i = 0; i < (items || []).length; i++) {
            const item = items[i];
            if (!item) continue;

            if (item.type === 'pageBreak') {
                if (cursorY > margin + 0.5 && placements.some((p) => p.pageIndex === pageIndex)) {
                    pageIndex++;
                    cursorY = margin;
                    pageAddCount++;
                }
                continue;
            }

            let drawW = contentW;
            let drawH = Math.max(0, Number(item.heightMm) || 0);
            let drawX = margin;
            let isChart = false;

            if (item.type === 'chart' || item.type === 'image' || item.type === 'svg') {
                isChart = true;
                const rect = computeInlineChartRectMm(item.natW || item.width || 600, item.natH || item.height || 400, {
                    pageWidthMm: pageWidth,
                    marginMm: margin,
                    maxWidthMm: item.maxWidthMm || contentW,
                    maxHeightMm: item.maxHeightMm || maxChartHeightMm,
                    widthPercent: item.widthPercent ?? null,
                    widthCm: item.widthCm ?? null
                });
                drawW = rect.drawW;
                drawH = rect.drawH;
                drawX = rect.drawX; // Right-aligned inside RTL margins
            }

            let pageBreakTriggered = false;
            const pageTopMin = pageIndex === 0 ? (margin + headerHeightMm + 0.5) : (margin + 0.5);
            if (cursorY + drawH > bottomLimit && cursorY > pageTopMin) {
                pageIndex++;
                cursorY = margin;
                pageAddCount++;
                pageBreakTriggered = true;
            }

            placements.push({
                index: i,
                item,
                isChart,
                pageIndex,
                xMm: drawX,
                yMm: Math.round(cursorY * 100) / 100,
                drawW,
                drawH: Math.round(drawH * 100) / 100,
                pageBreakTriggered
            });

            cursorY += drawH + (isChart ? (Number(item.gapMm ?? CHART_GAP_MM)) : (Number(item.gapMm ?? 0)));
        }

        const totalPages = placements.length
            ? (Math.max(...placements.map((p) => p.pageIndex)) + 1)
            : 0;

        return {
            placements,
            totalPages,
            pageAddCount,
            pageWidthMm: pageWidth,
            pageHeightMm: pageHeight,
            marginMm: margin,
            bottomLimitMm: bottomLimit
        };
    }

    // Legacy logical-px pagination helper kept compatible with existing tests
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

    /* ---------- 4. HTML / Markdown Extraction & Exercise Ownership ---------- */
    function stripChromeFromElement(container) {
        if (!container || typeof container.querySelectorAll !== 'function') return;
        container.querySelectorAll(
            '.note-el-del-btn, .nt-grip, .ni-h, .ni-rot, .note-undo-bar, .graph-card-actions, ' +
            '.note-graph-float-bar, .note-graph-inline-editor, .note-graph-size-badge, ' +
            '.drag-ghost, .no-print, button, script, style'
        ).forEach((el) => el.remove());
    }

    function extractBlocksFromHtml(rawHtml, opts) {
        const includeAnchors = Boolean(opts && opts.includeAnchors);
        const html = String(rawHtml || '').trim();
        if (!html) return [];

        if (typeof document === 'undefined') {
            const stripped = html
                .replace(/<script[\s\S]*?<\/script>/gi, '')
                .replace(/<style[\s\S]*?<\/style>/gi, '')
                .replace(/<button[\s\S]*?<\/button>/gi, '');
            const rawBlocks = [];
            const re = /<(hr)\b[^>]*\/?>|<(h[1-4]|p|li)\b[^>]*>([\s\S]*?)<\/\2>/gi;
            let m;
            while ((m = re.exec(stripped)) !== null) {
                if (m[1]) {
                    rawBlocks.push({ type: 'divider' });
                    continue;
                }
                const tag = m[2].toLowerCase();
                const text = normalizeSpaces((m[3] || '').replace(/<[^>]+>/g, ' '));
                if (!text) continue;
                if (tag.startsWith('h')) {
                    rawBlocks.push({ type: 'heading', level: Math.min(3, Number(tag[1]) || 2), text });
                } else if (tag === 'li') {
                    rawBlocks.push({ type: 'listItem', bullet: '•', text });
                } else {
                    rawBlocks.push({ type: 'paragraph', text });
                }
            }
            if (!rawBlocks.length) {
                const cleanText = stripGraphDraftSpecBlocks(stripped.replace(/<[^>]+>/g, ' '));
                const fallback = normalizeSpaces(cleanText);
                if (fallback) rawBlocks.push({ type: 'paragraph', text: fallback });
            }
            return filterDraftSpecBlocks(rawBlocks, includeAnchors);
        }

        const host = document.createElement('div');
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
                const cardHost = node.closest ? node.closest('[data-graph-id], .note-graph-card, .note-img') : null;
                const graphId = (cardHost && cardHost.getAttribute('data-graph-id')) || node.getAttribute('data-graph-id') || '';
                const widthAttr = (cardHost && (cardHost.getAttribute('data-width-pct') || (cardHost.style && cardHost.style.width))) || (node.style && node.style.width) || '';
                const pctMatch = String(widthAttr).match(/(\d+(?:\.\d+)?)\s*%/);
                blocks.push({
                    type: 'image',
                    src: rawSrc,
                    alt: node.getAttribute('alt') || 'صورة مرفقة',
                    graphId,
                    widthPercent: pctMatch ? Number(pctMatch[1]) : null,
                    isApi: Boolean(deferred || isApiImagePathOrId(rawSrc))
                });
                return;
            }

            if (tag === 'svg') {
                const cardHost = node.closest ? node.closest('[data-graph-id], .note-graph-card') : null;
                const graphId = (cardHost && cardHost.getAttribute('data-graph-id')) || node.getAttribute('data-graph-id') || '';
                const widthAttr = (cardHost && (cardHost.getAttribute('data-width-pct') || (cardHost.style && cardHost.style.width))) || (node.style && node.style.width) || '';
                const pctMatch = String(widthAttr).match(/(\d+(?:\.\d+)?)\s*%/);
                blocks.push({
                    type: 'svg',
                    svgMarkup: node.outerHTML || '',
                    alt: node.getAttribute('aria-label') || 'منحنى رياضي',
                    graphId,
                    widthPercent: pctMatch ? Number(pctMatch[1]) : null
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
                const cardHost = node.closest ? node.closest('[data-graph-id], .note-graph-card') : null;
                const graphId = (cardHost && cardHost.getAttribute('data-graph-id')) || node.getAttribute('data-graph-id') || '';
                blocks.push({
                    type: 'image',
                    src: dataUrl,
                    alt: node.getAttribute('aria-label') || 'رسم بياني',
                    graphId,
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

            Array.from(node.childNodes).forEach(walk);
        }

        Array.from(host.childNodes).forEach(walk);
        return filterDraftSpecBlocks(blocks, includeAnchors);
    }

    function filterDraftSpecBlocks(blocks, includeAnchors) {
        const out = [];
        let skipSpec = false;

        for (const b of (blocks || [])) {
            if (!b) continue;
            const txt = normalizeSpaces(b.text || '');

            if ((b.type === 'heading' || b.type === 'paragraph') && isDraftSpecHeadingText(txt)) {
                skipSpec = true;
                if (includeAnchors) {
                    out.push({
                        type: 'graphSlotAnchor',
                        symbol: extractDraftSymbolFromHeading(txt)
                    });
                }
                continue;
            }

            if (skipSpec) {
                if (b.type === 'divider') {
                    skipSpec = false;
                    out.push(b);
                    continue;
                }
                if (b.type === 'svg' || b.type === 'image' || b.type === 'table') {
                    skipSpec = false;
                    out.push(b);
                    continue;
                }
                if (b.type === 'heading') {
                    if (DRAFT_SPEC_LINE_PREFIX_RE.test(txt)) continue;
                    skipSpec = false;
                    out.push(b);
                    continue;
                }
                if (b.type === 'listItem' || isDraftSpecBodyText(txt) || /^[-*•]/.test(txt)) {
                    continue;
                }
                if (EXERCISE_HEADING_RE.test(txt)) {
                    skipSpec = false;
                    out.push(b);
                    continue;
                }
                // Non-spec prose ends the draft spec block
                skipSpec = false;
            }

            // Also handle markdown-style headings embedded in paragraphs ("### التمرين الأول")
            if (b.type === 'paragraph' && /^#{1,3}\s+/.test(txt)) {
                const hashMatch = txt.match(/^(#{1,3})\s+(.+)$/);
                if (hashMatch) {
                    const cleanHeading = normalizeSpaces(hashMatch[2]);
                    if (isDraftSpecHeadingText(cleanHeading)) {
                        skipSpec = true;
                        if (includeAnchors) {
                            out.push({ type: 'graphSlotAnchor', symbol: extractDraftSymbolFromHeading(cleanHeading) });
                        }
                        continue;
                    }
                    out.push({ type: 'heading', level: hashMatch[1].length, text: cleanHeading });
                    continue;
                }
            }

            out.push(b);
        }
        return out;
    }

    function parseExerciseNumberFromText(text) {
        const clean = normalizeArabicDigits(normalizeSpaces(text));
        if (!clean) return null;
        const wordMap = {
            'الأول': 1, 'الاول': 1, 'أول': 1, 'اول': 1,
            'الثاني': 2, 'ثاني': 2,
            'الثالث': 3, 'ثالث': 3,
            'الرابع': 4, 'رابع': 4,
            'الخامس': 5, 'خامس': 5,
            'السادس': 6, 'سادس': 6,
            'السابع': 7, 'سابع': 7,
            'الثامن': 8, 'ثامن': 8
        };
        const mWord = clean.match(/(?:التمرين|تمرين|السؤال|المسألة|الجزء|Exercise|Ex\.?)\s+(الأول|الاول|أول|اول|الثاني|ثاني|الثالث|ثالث|الرابع|رابع|الخامس|خامس|السادس|سادس|السابع|سابع|الثامن|ثامن)/i);
        if (mWord && wordMap[mWord[1]]) return wordMap[mWord[1]];
        const mNum = clean.match(/(?:التمرين|تمرين|السؤال|المسألة|الجزء|Exercise|Ex\.?)\s*(\d+)/i);
        if (mNum) return Number(mNum[1]);
        return null;
    }

    function extractCurveSymbols(text) {
        const symbols = new Set();
        const s = String(text || '');
        const cRe = /\(\s*C\s*_?\s*([A-Za-z0-9])\s*\)|\(\s*Γ\s*_?\s*([A-Za-z0-9])?\s*\)/gi;
        let m;
        while ((m = cRe.exec(s)) !== null) {
            const sym = (m[1] || m[2] || '').toLowerCase();
            if (sym) symbols.add(`c_${sym}`);
        }
        const fnRe = /\b([fghkpuv])\s*\(\s*[xt]\s*\)/g;
        while ((m = fnRe.exec(s)) !== null) {
            symbols.add(`fn_${m[1].toLowerCase()}`);
        }
        return Array.from(symbols);
    }

    function attachGraphsToExerciseBlocks(blocks, graphs) {
        const blockList = Array.isArray(blocks) ? blocks.slice() : [];
        const rawGraphs = Array.isArray(graphs) ? graphs.filter(Boolean) : [];

        // Deduplicate any graph attachment that is ALREADY embedded inline inside the note DOM
        const inlineGraphIds = new Set();
        for (const b of blockList) {
            if (b && b.graphId) inlineGraphIds.add(String(b.graphId));
        }
        const graphList = rawGraphs.filter((g) => !(g.id && inlineGraphIds.has(String(g.id))));

        if (!graphList.length) {
            return blockList.filter((b) => b && b.type !== 'graphSlotAnchor');
        }

        // 1. Identify exercise sections [startIdx .. endIdx]
        const exercises = [];
        for (let i = 0; i < blockList.length; i++) {
            const b = blockList[i];
            if (!b) continue;
            const txt = normalizeSpaces(b.text || '');
            const isExStart = (b.type === 'heading' || b.type === 'paragraph') && EXERCISE_HEADING_RE.test(txt);
            if (isExStart) {
                if (exercises.length > 0) {
                    exercises[exercises.length - 1].endIdx = i - 1;
                }
                exercises.push({
                    idx: exercises.length,
                    startIdx: i,
                    endIdx: blockList.length - 1,
                    title: txt,
                    exNumber: parseExerciseNumberFromText(txt) || (exercises.length + 1),
                    symbols: new Set(),
                    mentionsGraph: false,
                    anchorIndices: [],
                    assignedGraphs: []
                });
            }
        }

        // Collect symbols & anchors within each exercise
        for (const ex of exercises) {
            for (let i = ex.startIdx; i <= ex.endIdx; i++) {
                const b = blockList[i];
                if (!b) continue;
                if (b.type === 'graphSlotAnchor') {
                    ex.anchorIndices.push({ index: i, symbol: String(b.symbol || '').toLowerCase() });
                    ex.mentionsGraph = true;
                    if (b.symbol) {
                        extractCurveSymbols(`(${b.symbol})`).forEach((sym) => ex.symbols.add(sym));
                    }
                    continue;
                }
                const txt = b.text || (b.rows ? b.rows.map((r) => r.cells.join(' ')).join(' ') : '');
                if (txt) {
                    extractCurveSymbols(txt).forEach((sym) => ex.symbols.add(sym));
                    if (/(?:منحنى|رسم\s*بياني|تمثيل\s*بياني|بيانياً|المعلم|Cf|Cg|\(C[a-z]\))/i.test(txt)) {
                        ex.mentionsGraph = true;
                    }
                }
            }
        }

        // Track anchor placements & end-of-exercise placements
        const insertAfterIndex = new Map(); // blockIdx -> graph[]
        const replaceAnchorIndex = new Map(); // anchorIdx -> graph[]
        const trailingGraphs = [];
        const stubLinesToDrop = new Set();
        let fallbackExCursor = 0;

        const queueAfter = (blockIdx, graph) => {
            if (!insertAfterIndex.has(blockIdx)) insertAfterIndex.set(blockIdx, []);
            insertAfterIndex.get(blockIdx).push(graph);
        };

        for (const g of graphList) {
            const gId = String(g.id || '');
            const gText = `${g.title || ''} ${g.caption || ''} ${g.exerciseTitle || ''} ${g.targetHeading || ''} ${g.formula || ''} ${g.expression || ''}`;
            let placed = false;

            // Priority 1: Explicit [[GRAPH:id]] placeholder token inside blocks
            if (gId) {
                for (let i = 0; i < blockList.length; i++) {
                    const b = blockList[i];
                    if (b && b.text && b.text.includes(`[[GRAPH:${gId}]]`)) {
                        b.text = normalizeSpaces(b.text.replace(`[[GRAPH:${gId}]]`, ''));
                        queueAfter(i, g);
                        placed = true;
                        break;
                    }
                }
            }
            if (placed) continue;

            // Priority 2: Explicit exerciseNumber / exerciseIndex on attachment or title
            const explicitExNum = (g.exerciseNumber != null ? Number(g.exerciseNumber) : null)
                || (g.exerciseIndex != null ? Number(g.exerciseIndex) + 1 : null)
                || parseExerciseNumberFromText(`${g.exerciseTitle || ''} ${g.targetHeading || ''} ${g.title || ''}`);
            if (explicitExNum && exercises.length) {
                const targetEx = exercises.find((ex) => ex.exNumber === explicitExNum) || exercises[explicitExNum - 1];
                if (targetEx) {
                    const anchor = targetEx.anchorIndices.shift();
                    targetEx.assignedGraphs.push(g);
                    if (anchor) {
                        replaceAnchorIndex.set(anchor.index, [g]);
                    } else {
                        queueAfter(targetEx.endIdx, g);
                    }
                    placed = true;
                }
            }
            if (placed) continue;

            // Priority 3: Curve/function symbol matching (Cf / f(x) vs Cg / g(x))
            const gSymbols = extractCurveSymbols(gText);
            if (gSymbols.length && exercises.length) {
                let targetEx = exercises.find((ex) => ex.anchorIndices.some((a) => gSymbols.some((sym) => a.symbol.includes(sym.replace(/^(c_|fn_)/, '')))));
                if (!targetEx) {
                    targetEx = exercises.find((ex) => gSymbols.some((sym) => ex.symbols.has(sym)) && ex.assignedGraphs.length === 0)
                        || exercises.find((ex) => gSymbols.some((sym) => ex.symbols.has(sym)));
                }
                if (targetEx) {
                    const anchor = targetEx.anchorIndices.shift();
                    targetEx.assignedGraphs.push(g);
                    if (anchor) {
                        replaceAnchorIndex.set(anchor.index, [g]);
                    } else {
                        queueAfter(targetEx.endIdx, g);
                    }
                    placed = true;
                }
            }
            if (placed) continue;

            // Priority 4: Place inside an exercise block instead of appending at the end
            if (exercises.length) {
                const targetEx = exercises.find((ex) => ex.anchorIndices.length > 0 && ex.assignedGraphs.length === 0)
                    || exercises.find((ex) => ex.mentionsGraph && ex.assignedGraphs.length === 0)
                    || exercises.find((ex) => ex.assignedGraphs.length === 0)
                    || exercises[fallbackExCursor % exercises.length];
                fallbackExCursor++;
                if (targetEx) {
                    const anchor = targetEx.anchorIndices.shift();
                    targetEx.assignedGraphs.push(g);
                    if (anchor) {
                        replaceAnchorIndex.set(anchor.index, [g]);
                    } else {
                        queueAfter(targetEx.endIdx, g);
                    }
                    placed = true;
                }
            }

            if (!placed) {
                trailingGraphs.push(g);
            }

            if (placed && (g.title || g.formula)) {
                stubLinesToDrop.add(`📈 ${g.title || g.formula}`);
            }
        }

        // Rebuild block stream with graphs inline inside their owning exercise block
        const merged = [];
        for (let i = 0; i < blockList.length; i++) {
            const b = blockList[i];
            if (!b) continue;
            if (b.type === 'graphSlotAnchor') {
                const anchored = replaceAnchorIndex.get(i);
                if (anchored) {
                    anchored.forEach((g) => merged.push({ type: 'graphAttachment', attachment: g }));
                }
                continue;
            }
            if (b.type === 'paragraph' && b.text && stubLinesToDrop.has(normalizeSpaces(b.text))) {
                // Skip redundant trailing stub line added by appendGraphToActiveNote
                continue;
            }
            merged.push(b);
            const after = insertAfterIndex.get(i);
            if (after) {
                after.forEach((g) => merged.push({ type: 'graphAttachment', attachment: g }));
            }
        }

        for (const g of trailingGraphs) {
            merged.push({ type: 'graphAttachment', attachment: g });
        }

        return merged;
    }

    /* ---------- 5. Canvas & Image Helpers ---------- */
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

    function imageElementToPngDataUrl(img) {
        if (!img || !img.naturalWidth || !img.naturalHeight) return '';
        try {
            const c = createOffscreenCanvas(img.naturalWidth, img.naturalHeight);
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, c.width, c.height);
            ctx.drawImage(img, 0, 0, c.width, c.height);
            return c.toDataURL('image/png');
        } catch (_) {
            return '';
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

    /* ---------- 6. Build Flow Items (Text + Inline Exercise Graphs) ---------- */
    async function buildFlowItems(notesList, utils) {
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
                items.push({ type: 'pageBreak', height: 0, heightMm: 0 });
            }

            if (isMulti) {
                const headingText = isolateRtlMathText(`${nIdx + 1}. ${note.title || 'مستند بدون عنوان'}`);
                const font = `700 17px ${ARABIC_FONT}`;
                const lines = wrapTextLines(measureWithFont(font), headingText, CONTENT_W - 12);
                const hPx = (nIdx > 0 ? 14 : 2) + lines.length * 26 + 8;
                items.push({
                    type: 'heading',
                    level: 1,
                    lines,
                    font,
                    lineHeight: 26,
                    padTop: nIdx > 0 ? 14 : 2,
                    padBottom: 8,
                    color: '#1E3A8A',
                    height: hPx,
                    heightMm: hPx * PX_TO_MM,
                    gapMm: 0
                });
            }

            const rawBodyHtml = (note.htmlContent && String(note.htmlContent).trim())
                ? stripGraphDraftSpecBlocks(note.htmlContent)
                : (note.content
                    ? stripGraphDraftSpecBlocks(note.content)
                        .split('\n')
                        .map((l) => (l.trim() ? `<p>${l}</p>` : ''))
                        .join('')
                    : '');

            const parsedBlocks = extractBlocksFromHtml(rawBodyHtml, { includeAnchors: true });
            const graphs = (utils && typeof utils.getGraphAttachments === 'function')
                ? utils.getGraphAttachments(note)
                : (Array.isArray(note.attachments) ? note.attachments.filter((a) => a && a.type === 'graph') : []);

            const flowBlocks = attachGraphsToExerciseBlocks(parsedBlocks, graphs);

            for (const b of flowBlocks) {
                if (b.type === 'divider') {
                    items.push({ type: 'divider', height: 16, heightMm: 16 * PX_TO_MM, gapMm: 0 });
                } else if (b.type === 'heading') {
                    const size = b.level === 1 ? 18 : (b.level === 2 ? 15.5 : 14);
                    const font = `700 ${size}px ${ARABIC_FONT}`;
                    const lh = size + 10;
                    const isolated = isolateRtlMathText(b.text);
                    const lines = wrapTextLines(measureWithFont(font), isolated, CONTENT_W);
                    const hPx = 10 + lines.length * lh + 5;
                    items.push({
                        type: 'heading',
                        level: b.level,
                        lines,
                        font,
                        lineHeight: lh,
                        padTop: 10,
                        padBottom: 5,
                        color: '#0F172A',
                        height: hPx,
                        heightMm: hPx * PX_TO_MM,
                        gapMm: 0
                    });
                } else if (b.type === 'paragraph') {
                    const font = `400 13.5px ${ARABIC_FONT}`;
                    const lh = 23;
                    const isolated = isolateRtlMathText(b.text);
                    const lines = wrapTextLines(measureWithFont(font), isolated, CONTENT_W);
                    if (!lines.length) continue;
                    for (let k = 0; k < lines.length; k += 10) {
                        const chunk = lines.slice(k, k + 10);
                        const padBottom = (k + 10 >= lines.length) ? 6 : 2;
                        const hPx = chunk.length * lh + padBottom;
                        items.push({
                            type: 'textLines',
                            lines: chunk,
                            font,
                            lineHeight: lh,
                            color: '#0F172A',
                            padBottom,
                            height: hPx,
                            heightMm: hPx * PX_TO_MM,
                            gapMm: 0
                        });
                    }
                } else if (b.type === 'listItem') {
                    const font = `400 13.5px ${ARABIC_FONT}`;
                    const lh = 23;
                    const isolated = isolateRtlMathText(b.text);
                    const lines = wrapTextLines(measureWithFont(font), isolated, CONTENT_W - 24);
                    const hPx = Math.max(lh, lines.length * lh) + 5;
                    items.push({
                        type: 'listItem',
                        bullet: b.bullet || '•',
                        lines,
                        font,
                        lineHeight: lh,
                        height: hPx,
                        heightMm: hPx * PX_TO_MM,
                        gapMm: 0
                    });
                } else if (b.type === 'callout' || b.type === 'formula') {
                    const isFormula = b.type === 'formula';
                    const font = isFormula ? `600 13px ${MONO_FONT}` : `500 13px ${ARABIC_FONT}`;
                    const lh = 22;
                    const textVal = isFormula ? b.text : isolateRtlMathText(b.text);
                    const lines = wrapTextLines(measureWithFont(font), textVal, CONTENT_W - 28);
                    const hPx = 18 + lines.length * lh + 8;
                    items.push({
                        type: isFormula ? 'formula' : 'callout',
                        lines,
                        font,
                        lineHeight: lh,
                        height: hPx,
                        heightMm: hPx * PX_TO_MM,
                        gapMm: BLOCK_GAP_MM
                    });
                } else if (b.type === 'table') {
                    const colCount = Math.max(1, ...b.rows.map((r) => r.cells.length));
                    const colW = CONTENT_W / colCount;
                    for (const row of b.rows) {
                        const font = `${row.isHeader ? '700' : '400'} 12px ${ARABIC_FONT}`;
                        const measure = measureWithFont(font);
                        const wrappedCells = row.cells.map((c) => wrapTextLines(measure, isolateRtlMathText(c), colW - 14));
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
                            height: rowH,
                            heightMm: rowH * PX_TO_MM,
                            gapMm: 0
                        });
                    }
                    items.push({ type: 'spacer', height: 8, heightMm: 8 * PX_TO_MM, gapMm: 0 });
                } else if (b.type === 'svg') {
                    imgStats.total++;
                    const conv = await svgMarkupToPngDataUrl(b.svgMarkup, utils);
                    if (conv.ok) {
                        const loaded = await loadImageElement(conv.dataUrl, 4000);
                        if (loaded.ok) {
                            imgStats.loaded++;
                            items.push({
                                type: 'chart',
                                pngDataUrl: conv.dataUrl,
                                img: loaded.img,
                                natW: loaded.width,
                                natH: loaded.height,
                                widthPercent: b.widthPercent ?? null,
                                maxWidthMm: INLINE_CHART_MAX_WIDTH_MM,
                                maxHeightMm: INLINE_CHART_MAX_HEIGHT_MM,
                                gapMm: CHART_GAP_MM
                            });
                            continue;
                        }
                    }
                    imgStats.failed++;
                    items.push({
                        type: 'fallbackNotice',
                        text: `⚠️ تعذر تضمين الرسم (${b.alt || 'منحنى رياضي'}).`,
                        height: 44,
                        heightMm: 44 * PX_TO_MM,
                        gapMm: BLOCK_GAP_MM
                    });
                } else if (b.type === 'image') {
                    imgStats.total++;
                    const loaded = await resolveSafeImageSource(b.src, b.isApi);
                    if (loaded.ok) {
                        imgStats.loaded++;
                        const pngUrl = /^data:image\/png/i.test(String(b.src || ''))
                            ? b.src
                            : (imageElementToPngDataUrl(loaded.img) || b.src);
                        items.push({
                            type: 'chart',
                            pngDataUrl: pngUrl,
                            img: loaded.img,
                            natW: loaded.width,
                            natH: loaded.height,
                            widthPercent: b.widthPercent ?? null,
                            maxWidthMm: INLINE_CHART_MAX_WIDTH_MM,
                            maxHeightMm: INLINE_CHART_MAX_HEIGHT_MM,
                            gapMm: CHART_GAP_MM
                        });
                    } else {
                        imgStats.failed++;
                        items.push({
                            type: 'fallbackNotice',
                            text: `⚠️ تم تخطي صورة غير متاحة (${b.alt || 'صورة مرفقة'}).`,
                            height: 44,
                            heightMm: 44 * PX_TO_MM,
                            gapMm: BLOCK_GAP_MM
                        });
                    }
                } else if (b.type === 'graphAttachment') {
                    const g = (utils && typeof utils.normalizeAttachment === 'function')
                        ? utils.normalizeAttachment(b.attachment)
                        : b.attachment;
                    if (!g) continue;
                    const isFull = g.displayMode === 'full';
                    let graphImg = null;
                    let chartPngUrl = '';

                    if (g.svgMarkup || g.imageDataUrl || g.src || g.url) {
                        imgStats.total++;
                        if (g.svgMarkup) {
                            const conv = await svgMarkupToPngDataUrl(g.svgMarkup, utils);
                            if (conv.ok) {
                                const loaded = await loadImageElement(conv.dataUrl, 4000);
                                if (loaded.ok) {
                                    graphImg = loaded.img;
                                    chartPngUrl = conv.dataUrl;
                                    imgStats.loaded++;
                                }
                            }
                        }
                        if (!graphImg && (g.imageDataUrl || g.src || g.url)) {
                            const rawSrc = g.imageDataUrl || g.src || g.url;
                            const loaded = await resolveSafeImageSource(rawSrc, isApiImagePathOrId(rawSrc));
                            if (loaded.ok) {
                                graphImg = loaded.img;
                                chartPngUrl = /^data:image\/png/i.test(String(rawSrc))
                                    ? rawSrc
                                    : imageElementToPngDataUrl(loaded.img);
                                imgStats.loaded++;
                            }
                        }
                        if (!graphImg) imgStats.failed++;
                    }

                    if (isFull) {
                        const titleLines = wrapTextLines(
                            measureWithFont(`700 13px ${ARABIC_FONT}`),
                            isolateRtlMathText(`📈 ${g.title || 'منحنى رياضي'}`),
                            CONTENT_W - 20
                        );
                        const formulaLines = g.formula ? wrapTextLines(measureWithFont(`600 12.5px ${MONO_FONT}`), g.formula, CONTENT_W - 36) : [];
                        const resultLines = g.result ? wrapTextLines(measureWithFont(`600 12px ${ARABIC_FONT}`), isolateRtlMathText(`النتيجة: ${g.result}`), CONTENT_W - 28) : [];
                        const legendLines = g.scaleLegend ? wrapTextLines(measureWithFont(`600 11.5px ${ARABIC_FONT}`), isolateRtlMathText(g.scaleLegend), CONTENT_W - 28) : [];

                        let metaH = 8;
                        if (titleLines.length) metaH += titleLines.length * 20 + 4;
                        if (formulaLines.length) metaH += formulaLines.length * 18 + 14;
                        if (resultLines.length) metaH += resultLines.length * 18 + 10;
                        if (legendLines.length) metaH += legendLines.length * 18 + 10;

                        if (metaH > 10) {
                            items.push({
                                type: 'graphMeta',
                                titleLines,
                                formulaLines,
                                resultLines,
                                legendLines,
                                height: metaH,
                                heightMm: metaH * PX_TO_MM,
                                gapMm: 1
                            });
                        }
                    }

                    if (graphImg && chartPngUrl) {
                        items.push({
                            type: 'chart',
                            pngDataUrl: chartPngUrl,
                            img: graphImg,
                            natW: graphImg.naturalWidth,
                            natH: graphImg.naturalHeight,
                            widthPercent: g.widthPercent ?? null,
                            widthCm: g.widthCm ?? null,
                            maxWidthMm: INLINE_CHART_MAX_WIDTH_MM,
                            maxHeightMm: INLINE_CHART_MAX_HEIGHT_MM,
                            gapMm: CHART_GAP_MM
                        });
                    } else {
                        items.push({
                            type: 'fallbackNotice',
                            text: '⚠️ تم حفظ المعادلة بدون صورة للمنحنى.',
                            height: 40,
                            heightMm: 40 * PX_TO_MM,
                            gapMm: BLOCK_GAP_MM
                        });
                    }
                }
            }
        }

        if (!items.length) {
            const hPx = 31;
            items.push({
                type: 'textLines',
                lines: ['(مستند فارغ)'],
                font: `400 13.5px ${ARABIC_FONT}`,
                lineHeight: 23,
                color: '#64748B',
                padBottom: 8,
                height: hPx,
                heightMm: hPx * PX_TO_MM,
                gapMm: 0
            });
        }

        return { items, imgStats };
    }

    /* ---------- 7. Canvas Strip Renderers (2x Retina Arabic RTL) ---------- */
    function renderHeaderStripToDataUrl(docTitle, exportDate) {
        const measureC = createOffscreenCanvas(CONTENT_W, 40);
        const mctx = measureC.getContext('2d');
        mctx.direction = 'rtl';
        mctx.font = `700 20px ${ARABIC_FONT}`;
        const titleLines = wrapTextLines((s) => mctx.measureText(s).width, isolateRtlMathText(docTitle || 'مستند مرساة طالب'), CONTENT_W).slice(0, 2);

        const hPx = titleLines.length * 28 + 38;
        const canvas = createOffscreenCanvas(CONTENT_W * RENDER_SCALE, hPx * RENDER_SCALE);
        const ctx = canvas.getContext('2d');
        ctx.scale(RENDER_SCALE, RENDER_SCALE);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, CONTENT_W, hPx);

        ctx.direction = 'rtl';
        ctx.textBaseline = 'top';
        ctx.textAlign = 'right';

        let y = 0;
        ctx.font = `700 20px ${ARABIC_FONT}`;
        ctx.fillStyle = '#0F172A';
        for (const line of titleLines) {
            ctx.fillText(line, CONTENT_W, y);
            y += 28;
        }
        ctx.font = `500 11.5px ${ARABIC_FONT}`;
        ctx.fillStyle = '#475569';
        ctx.fillText(`مرساة طالب  •  ${exportDate}`, CONTENT_W, y + 2);
        y += 22;

        ctx.fillStyle = '#1D4ED8';
        ctx.fillRect(0, y, CONTENT_W, 2.5);

        return {
            dataUrl: canvas.toDataURL('image/png'),
            heightMm: hPx * PX_TO_MM
        };
    }

    function renderFooterStripToDataUrl(pageNum, totalPages) {
        const hPx = 22;
        const canvas = createOffscreenCanvas(CONTENT_W * RENDER_SCALE, hPx * RENDER_SCALE);
        const ctx = canvas.getContext('2d');
        ctx.scale(RENDER_SCALE, RENDER_SCALE);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, CONTENT_W, hPx);

        ctx.fillStyle = '#E2E8F0';
        ctx.fillRect(0, 2, CONTENT_W, 1);

        ctx.font = `500 10.5px ${ARABIC_FONT}`;
        ctx.fillStyle = '#64748B';
        ctx.direction = 'rtl';
        ctx.textBaseline = 'top';
        ctx.textAlign = 'right';
        ctx.fillText('مرساة طالب — تصدير A4 مباشر', CONTENT_W, 6);
        ctx.textAlign = 'left';
        ctx.fillText(`صفحة ${pageNum} من ${totalPages}`, 0, 6);

        return {
            dataUrl: canvas.toDataURL('image/png'),
            heightMm: hPx * PX_TO_MM
        };
    }

    function renderFlowBlockStripToDataUrl(item) {
        const hPx = Math.max(2, Math.ceil(Number(item.height) || 10));
        const canvas = createOffscreenCanvas(CONTENT_W * RENDER_SCALE, hPx * RENDER_SCALE);
        const ctx = canvas.getContext('2d');
        ctx.scale(RENDER_SCALE, RENDER_SCALE);

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, CONTENT_W, hPx);
        ctx.direction = 'rtl';
        ctx.textBaseline = 'top';

        let y = 0;

        if (item.type === 'divider') {
            ctx.fillStyle = '#CBD5E1';
            ctx.fillRect(0, Math.floor(hPx / 2), CONTENT_W, 1);
        } else if (item.type === 'heading') {
            y += item.padTop || 0;
            ctx.font = item.font;
            ctx.fillStyle = item.color || '#0F172A';
            ctx.textAlign = 'right';
            for (const line of item.lines) {
                ctx.fillText(line, CONTENT_W, y);
                y += item.lineHeight;
            }
        } else if (item.type === 'textLines') {
            ctx.font = item.font;
            ctx.fillStyle = item.color || '#0F172A';
            ctx.textAlign = 'right';
            for (const line of item.lines) {
                if (line) ctx.fillText(line, CONTENT_W, y);
                y += item.lineHeight;
            }
        } else if (item.type === 'listItem') {
            ctx.font = item.font;
            ctx.fillStyle = '#1D4ED8';
            ctx.textAlign = 'right';
            ctx.fillText(item.bullet || '•', CONTENT_W, y);
            ctx.fillStyle = '#0F172A';
            for (const line of item.lines) {
                ctx.fillText(line, CONTENT_W - 20, y);
                y += item.lineHeight;
            }
        } else if (item.type === 'callout' || item.type === 'formula') {
            const boxH = hPx - 6;
            const isFormula = item.type === 'formula';
            drawRoundedRect(ctx, 0, 2, CONTENT_W, boxH, 8);
            ctx.fillStyle = isFormula ? '#F8FAFC' : '#EFF6FF';
            ctx.fill();
            ctx.strokeStyle = isFormula ? '#CBD5E1' : '#93C5FD';
            ctx.lineWidth = 1;
            ctx.stroke();

            if (!isFormula) {
                ctx.fillStyle = '#2563EB';
                ctx.fillRect(CONTENT_W - 4, 8, 3, boxH - 12);
            }

            ctx.font = item.font;
            ctx.fillStyle = '#0F172A';
            ctx.direction = isFormula ? 'ltr' : 'rtl';
            ctx.textAlign = isFormula ? 'center' : 'right';
            let ty = 10;
            for (const line of item.lines) {
                ctx.fillText(line, isFormula ? (CONTENT_W / 2) : (CONTENT_W - 14), ty);
                ty += item.lineHeight;
            }
        } else if (item.type === 'tableRow') {
            ctx.fillStyle = item.isHeader ? '#F1F5F9' : '#FFFFFF';
            ctx.fillRect(0, 0, CONTENT_W, hPx);
            ctx.strokeStyle = '#94A3B8';
            ctx.lineWidth = 1;
            ctx.strokeRect(0, 0, CONTENT_W, hPx);

            ctx.font = item.font;
            ctx.fillStyle = '#0F172A';
            ctx.textAlign = 'right';
            for (let c = 0; c < item.colCount; c++) {
                const cellRight = CONTENT_W - c * item.colW;
                if (c > 0) {
                    ctx.beginPath();
                    ctx.moveTo(cellRight, 0);
                    ctx.lineTo(cellRight, hPx);
                    ctx.stroke();
                }
                const lines = item.wrappedCells[c] || [];
                let ty = 6;
                for (const ln of lines) {
                    ctx.fillText(ln, cellRight - 7, ty);
                    ty += item.lineHeight;
                }
            }
        } else if (item.type === 'fallbackNotice') {
            const boxH = hPx - 6;
            ctx.save();
            drawRoundedRect(ctx, 0, 2, CONTENT_W, boxH, 8);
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
            ctx.fillText(item.text, CONTENT_W / 2, 12);
        } else if (item.type === 'graphMeta') {
            let cy = 2;
            if (item.titleLines && item.titleLines.length) {
                ctx.font = `700 13px ${ARABIC_FONT}`;
                ctx.fillStyle = '#1E293B';
                ctx.textAlign = 'right';
                for (const ln of item.titleLines) {
                    ctx.fillText(ln, CONTENT_W, cy);
                    cy += 20;
                }
                cy += 4;
            }
            if (item.formulaLines && item.formulaLines.length) {
                const fh = item.formulaLines.length * 18 + 10;
                drawRoundedRect(ctx, 0, cy, CONTENT_W, fh, 6);
                ctx.fillStyle = '#F8FAFC';
                ctx.fill();
                ctx.strokeStyle = '#CBD5E1';
                ctx.stroke();
                ctx.font = `600 12.5px ${MONO_FONT}`;
                ctx.fillStyle = '#0F172A';
                ctx.direction = 'ltr';
                ctx.textAlign = 'center';
                let fy = cy + 5;
                for (const ln of item.formulaLines) {
                    ctx.fillText(ln, CONTENT_W / 2, fy);
                    fy += 18;
                }
                ctx.direction = 'rtl';
                cy += fh + 4;
            }
            if (item.resultLines && item.resultLines.length) {
                const rh = item.resultLines.length * 18 + 8;
                drawRoundedRect(ctx, 0, cy, CONTENT_W, rh, 6);
                ctx.fillStyle = '#ECFDF5';
                ctx.fill();
                ctx.font = `600 12px ${ARABIC_FONT}`;
                ctx.fillStyle = '#065F46';
                ctx.textAlign = 'right';
                let ry = cy + 4;
                for (const ln of item.resultLines) {
                    ctx.fillText(ln, CONTENT_W - 8, ry);
                    ry += 18;
                }
                cy += rh + 4;
            }
            if (item.legendLines && item.legendLines.length) {
                const lh = item.legendLines.length * 18 + 8;
                drawRoundedRect(ctx, 0, cy, CONTENT_W, lh, 6);
                ctx.fillStyle = '#EFF6FF';
                ctx.fill();
                ctx.font = `600 11.5px ${ARABIC_FONT}`;
                ctx.fillStyle = '#1E3A8A';
                ctx.textAlign = 'center';
                let ly = cy + 4;
                for (const ln of item.legendLines) {
                    ctx.fillText(ln, CONTENT_W / 2, ly);
                    ly += 18;
                }
            }
        }

        if (canvas.width <= 0 || canvas.height <= 0) {
            throw new Error('فشل توليد كتلة PDF (أبعاد صفرية)');
        }
        return canvas.toDataURL('image/png');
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

    /* ---------- 8. Main Single-cursorY PDF Export Entry ---------- */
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

        // 1. Wait for Arabic fonts so HarfBuzz shapes letters crisply
        if (utils && typeof utils.waitForArabicFonts === 'function') {
            await utils.waitForArabicFonts(4000);
        }
        if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
            await Promise.race([
                document.fonts.ready.catch(() => null),
                new Promise((r) => setTimeout(r, 2000))
            ]);
        }

        // 2. Parse notes, strip draft blocks, place graphs inline inside owning exercises
        const { items, imgStats } = await buildFlowItems(list, utils);
        const headerStrip = renderHeaderStripToDataUrl(docTitle, exportDate);

        // 3. Single cursorY layout plan (in mm) across text strips & chart images
        const flowPlan = planCursorYFlow(items, {
            pageWidthMm: PAGE_WIDTH_MM,
            pageHeightMm: PAGE_HEIGHT_MM,
            marginMm: MARGIN_MM,
            footerReserveMm: FOOTER_RESERVE_MM,
            headerHeightMm: headerStrip.heightMm,
            maxChartHeightMm: INLINE_CHART_MAX_HEIGHT_MM
        });

        if (!flowPlan.placements.length || flowPlan.totalPages < 1) {
            throw new Error('المستند فارغ — لا يوجد محتوى للتصدير');
        }

        // Pre-render non-chart text/table strips to PNG data URLs
        const renderedStrips = new Map();
        for (const p of flowPlan.placements) {
            if (p.isChart || p.item.type === 'spacer') continue;
            renderedStrips.set(p.index, renderFlowBlockStripToDataUrl(p.item));
        }

        // 4A. Primary Engine: jsPDF in mm units with single cursorY & right-aligned doc.addImage(...)
        const jsPdfCtor = (typeof window !== 'undefined' && ((window.jspdf && window.jspdf.jsPDF) || window.jsPDF)) || null;
        if (jsPdfCtor) {
            try {
                const doc = new jsPdfCtor({ unit: 'mm', format: 'a4', orientation: 'portrait' });
                const pageHeight = doc.internal.pageSize.getHeight();
                const pageWidth = doc.internal.pageSize.getWidth();
                const margin = MARGIN_MM;
                let cursorY = margin;
                let currentPage = 0;

                // Draw document header at top of page 1
                doc.addImage(headerStrip.dataUrl, 'PNG', margin, cursorY, CONTENT_W_MM, headerStrip.heightMm);
                cursorY += headerStrip.heightMm;

                for (const p of flowPlan.placements) {
                    const drawH = p.drawH;
                    const drawW = p.drawW;
                    if (cursorY + drawH > pageHeight - margin - FOOTER_RESERVE_MM && cursorY > (currentPage === 0 ? margin + headerStrip.heightMm + 0.5 : margin + 0.5)) {
                        doc.addPage();
                        currentPage++;
                        cursorY = margin;
                    }

                    if (p.isChart) {
                        const drawX = pageWidth - margin - drawW; // right-aligned inside RTL margins
                        doc.addImage(p.item.pngDataUrl, 'PNG', drawX, cursorY, drawW, drawH);
                        cursorY += drawH + (Number(p.item.gapMm ?? CHART_GAP_MM));
                    } else if (p.item.type !== 'spacer') {
                        const stripUrl = renderedStrips.get(p.index);
                        if (stripUrl) {
                            doc.addImage(stripUrl, 'PNG', margin, cursorY, CONTENT_W_MM, drawH);
                        }
                        cursorY += drawH + (Number(p.item.gapMm ?? 0));
                    } else {
                        cursorY += drawH;
                    }
                }

                // Draw subtle page footers
                const totalPages = doc.getNumberOfPages();
                for (let pg = 1; pg <= totalPages; pg++) {
                    doc.setPage(pg);
                    const footerStrip = renderFooterStripToDataUrl(pg, totalPages);
                    doc.addImage(footerStrip.dataUrl, 'PNG', margin, pageHeight - margin - 4, CONTENT_W_MM, footerStrip.heightMm);
                }

                const arrayBuf = doc.output('arraybuffer');
                if (!arrayBuf || arrayBuf.byteLength < 100) {
                    throw new Error('ملف PDF الناتج فارغ');
                }
                triggerBlobDownload(new Uint8Array(arrayBuf), safeName);
                return { ok: true, engine: 'jspdf', pageCount: totalPages, byteLength: arrayBuf.byteLength, imgStats, filename: safeName };
            } catch (jsPdfErr) {
                console.warn('[DirectPdfBuilder] jsPDF path fell back to pdf-lib:', jsPdfErr);
            }
        }

        // 4B. Secondary Engine: pdf-lib using identical cursorY placements (mm -> pt)
        const pdfLib = typeof window !== 'undefined' ? window.PDFLib : null;
        if (pdfLib && pdfLib.PDFDocument) {
            const pdfDoc = await pdfLib.PDFDocument.create();
            pdfDoc.setTitle(docTitle);
            pdfDoc.setCreator('Mirsat Talib');

            const pages = [];
            for (let pg = 0; pg < flowPlan.totalPages; pg++) {
                pages.push(pdfDoc.addPage([A4_PT_W, A4_PT_H]));
            }

            const headerImg = await pdfDoc.embedPng(dataUrlToUint8Array(headerStrip.dataUrl));
            pages[0].drawImage(headerImg, {
                x: MARGIN_MM * MM_TO_PT,
                y: A4_PT_H - (MARGIN_MM + headerStrip.heightMm) * MM_TO_PT,
                width: CONTENT_W_MM * MM_TO_PT,
                height: headerStrip.heightMm * MM_TO_PT
            });

            for (const p of flowPlan.placements) {
                const page = pages[p.pageIndex];
                if (!page || p.item.type === 'spacer') continue;
                const dataUrl = p.isChart ? p.item.pngDataUrl : renderedStrips.get(p.index);
                if (!dataUrl) continue;
                const bytes = dataUrlToUint8Array(dataUrl);
                const embedded = /^data:image\/jpe?g/i.test(dataUrl)
                    ? await pdfDoc.embedJpg(bytes)
                    : await pdfDoc.embedPng(bytes);
                page.drawImage(embedded, {
                    x: p.xMm * MM_TO_PT,
                    y: A4_PT_H - (p.yMm + p.drawH) * MM_TO_PT,
                    width: p.drawW * MM_TO_PT,
                    height: p.drawH * MM_TO_PT
                });
            }

            for (let pg = 0; pg < pages.length; pg++) {
                const footerStrip = renderFooterStripToDataUrl(pg + 1, pages.length);
                const footerImg = await pdfDoc.embedPng(dataUrlToUint8Array(footerStrip.dataUrl));
                pages[pg].drawImage(footerImg, {
                    x: MARGIN_MM * MM_TO_PT,
                    y: (MARGIN_MM - 2) * MM_TO_PT,
                    width: CONTENT_W_MM * MM_TO_PT,
                    height: footerStrip.heightMm * MM_TO_PT
                });
            }

            const pdfBytes = await pdfDoc.save();
            if (!pdfBytes || pdfBytes.byteLength < 100) {
                throw new Error('ملف PDF الناتج فارغ');
            }
            triggerBlobDownload(pdfBytes, safeName);
            return { ok: true, engine: 'pdf-lib', pageCount: pages.length, byteLength: pdfBytes.byteLength, imgStats, filename: safeName };
        }

        throw new Error('مكتبة إنشاء PDF غير محمّلة حالياً (jsPDF / pdf-lib)');
    }

    return {
        A4_PT_W,
        A4_PT_H,
        PAGE_WIDTH_MM,
        PAGE_HEIGHT_MM,
        MARGIN_MM,
        CONTENT_W_MM,
        MIN_CHART_HEIGHT_MM,
        MAX_CHART_HEIGHT_MM,
        LOGICAL_W,
        LOGICAL_H,
        RENDER_SCALE,
        isApiImagePathOrId,
        stripGraphDraftSpecBlocks,
        isolateRtlMathText,
        computeInlineChartRectMm,
        attachGraphsToExerciseBlocks,
        planCursorYFlow,
        wrapTextLines,
        paginateItems,
        extractBlocksFromHtml,
        svgMarkupToPngDataUrl,
        exportNotesToPdf
    };
});
