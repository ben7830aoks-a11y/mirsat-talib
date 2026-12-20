/* ==========================================================================
   note-graph-pdf-utils.js
   Pure & browser helpers for:
   1. White-backed graph visual capture (Canvas & SVG) with resize/compression
   2. Unified graph-to-note payload creation & lossless note normalization
   3. Arabic RTL math bidi isolation (unicode-bidi: isolate)
   4. Clean, fault-tolerant multi-note PDF markup & font/image readiness checks
   UMD: usable in both browser scripts and Node.js unit tests (node:test).
   ========================================================================== */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    if (root && typeof root === 'object') {
        root.NoteGraphPdfUtils = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const MAX_GRAPH_WIDTH = 900;
    const DEFAULT_JPEG_QUALITY = 0.86;
    const DEFAULT_MAX_DATA_URL_BYTES = 220 * 1024;
    const MAX_LOCAL_IMAGE_DATA_URL_BYTES = 350 * 1024;
    const ARABIC_FONT_STACK = "'IBM Plex Sans Arabic', 'Cairo', 'Noto Sans Arabic', Tahoma, Arial, sans-serif";
    const PX_PER_CM = 96 / 2.54; // 37.7952755906 px per physical cm at 96 dpi
    const MAX_PDF_PLOT_WIDTH_CM = 14;
    const MAX_PDF_PLOT_HEIGHT_CM = 9;
    const DEFAULT_PLOT_COLS_CM = 12;
    const DEFAULT_PLOT_ROWS_CM = 8;
    const DEFAULT_X_AXIS = { label: 'الزمن', unit: 's', perCm: 1 };
    const DEFAULT_Y_AXIS = { label: 'السرعة', unit: 'm/s', perCm: 10 };
    const SVG_PAD_CM = { left: 1.7, right: 0.7, top: 0.65, bottom: 1.25 };
    const PRINTABLE_A4_WIDTH_PX = 718; // 190mm (210mm - 10mm - 10mm) at 96 dpi
    const DEFAULT_GRAPH_ALIGN = 'center';
    const DEFAULT_GRAPH_DISPLAY_MODE = 'clean';
    const DEFAULT_GRAPH_FLOW = 'block';
    const MIN_GRAPH_WIDTH_PCT = 25;
    const MAX_GRAPH_WIDTH_PCT = 100;

    function escapeHtml(text) {
        if (text === null || text === undefined) return '';
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function computeScaledDimensions(srcW, srcH, maxWidth) {
        const w = Math.max(1, Number(srcW) || 0);
        const h = Math.max(1, Number(srcH) || 0);
        const cap = Math.max(100, Number(maxWidth) || MAX_GRAPH_WIDTH);
        if (w <= cap) {
            return { width: Math.round(w), height: Math.round(h), scale: 1 };
        }
        const scale = cap / w;
        return {
            width: Math.round(w * scale),
            height: Math.max(1, Math.round(h * scale)),
            scale
        };
    }

    function estimateDataUrlBytes(dataUrl) {
        const str = String(dataUrl || '');
        const comma = str.indexOf(',');
        if (comma < 0) return 0;
        const b64 = str.slice(comma + 1);
        const padding = b64.endsWith('==') ? 2 : (b64.endsWith('=') ? 1 : 0);
        return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
    }

    function formatFileBytes(bytes) {
        const b = Math.max(0, Number(bytes) || 0);
        if (b < 1024) return b + ' B';
        if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
        return (b / (1024 * 1024)).toFixed(2) + ' MB';
    }

    function isValidPersistableImageSrc(raw) {
        const val = String(raw || '').trim();
        if (!val) return false;
        if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(val)) return true;
        if (/^https?:\/\//i.test(val)) return true;
        if (/^\/api\/(?:images|chat-images)\/(?:im|img)_[a-zA-Z0-9_-]{8,40}$/.test(val)) return true;
        if (/^(?:im|img)_[a-zA-Z0-9_-]{8,40}$/.test(val)) return true;
        return false;
    }

    function isApiImagePathOrId(raw) {
        const val = String(raw || '').trim();
        return /^\/api\/(?:images|chat-images)\//i.test(val) || /^(?:im|img)_[a-zA-Z0-9_-]{8,40}$/.test(val);
    }

    function resolveDisplayImageSrc(raw) {
        const val = String(raw || '').trim();
        if (!val) return '';
        const imgServer = (typeof window !== 'undefined' && window.ImageServer) ? window.ImageServer : null;
        if (isApiImagePathOrId(val) && imgServer && typeof imgServer.isStaticHostWithoutBackend === 'function' && imgServer.isStaticHostWithoutBackend()) {
            return '';
        }
        if (imgServer && typeof imgServer.resolveUrl === 'function') {
            const r = imgServer.resolveUrl(val);
            if (r) return r;
        }
        if (/^(?:im|img)_[a-zA-Z0-9_-]{8,40}$/.test(val)) return '';
        if (/^\/api\/(?:images|chat-images)\//i.test(val)) return '';
        if (isValidPersistableImageSrc(val)) return val;
        if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(val)) return val;
        return '';
    }

    function makeGraphId(now) {
        const ts = Number(now) || Date.now();
        const rand = Math.random().toString(36).slice(2, 7);
        return `graph_${ts}_${rand}`;
    }

    function normalizeGraphAlign(raw) {
        const v = String(raw || '').trim().toLowerCase();
        if (v === 'left' || v === 'right' || v === 'center') return v;
        return DEFAULT_GRAPH_ALIGN;
    }

    function normalizeGraphDisplayMode(raw) {
        const v = String(raw || '').trim().toLowerCase();
        if (v === 'full' || v === 'metadata' || v === 'detailed') return 'full';
        return DEFAULT_GRAPH_DISPLAY_MODE;
    }

    function normalizeGraphFlow(raw) {
        const v = String(raw || '').trim().toLowerCase();
        if (v === 'wrap' || v === 'inline') return 'wrap';
        return DEFAULT_GRAPH_FLOW;
    }

    function normalizeGraphWidthPercent(raw) {
        if (raw === null || raw === undefined || raw === '') return null;
        const n = Number(raw);
        if (!Number.isFinite(n) || n <= 0) return null;
        return Math.round(Math.min(MAX_GRAPH_WIDTH_PCT, Math.max(MIN_GRAPH_WIDTH_PCT, n)) * 10) / 10;
    }

    function normalizeGraphWidthCm(raw, widthPercent) {
        if (raw !== null && raw !== undefined && raw !== '') {
            const n = Number(raw);
            if (Number.isFinite(n) && n > 0) {
                return Math.round(Math.min(19, Math.max(2, n)) * 100) / 100;
            }
        }
        if (widthPercent !== null && widthPercent !== undefined) {
            const wp = normalizeGraphWidthPercent(widthPercent);
            if (wp !== null) {
                const maxCm = PRINTABLE_A4_WIDTH_PX / PX_PER_CM;
                return Math.round(((wp / 100) * maxCm) * 100) / 100;
            }
        }
        return null;
    }

    function normalizeGraphOrder(raw) {
        if (raw === null || raw === undefined || raw === '') return null;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0) return null;
        return Math.floor(n);
    }

    function sortGraphsByOrder(graphs) {
        if (!Array.isArray(graphs)) return [];
        return graphs
            .map((g, idx) => ({ g, idx, order: normalizeGraphOrder(g && g.order) }))
            .sort((a, b) => {
                const aHas = a.order !== null;
                const bHas = b.order !== null;
                if (aHas && bHas && a.order !== b.order) return a.order - b.order;
                if (aHas && !bHas) return -1;
                if (!aHas && bHas) return 1;
                return a.idx - b.idx;
            })
            .map(entry => entry.g);
    }

    function normalizeGraphLeftPct(raw, widthPct) {
        if (raw === null || raw === undefined || raw === '') return null;
        const n = Number(raw);
        if (!Number.isFinite(n)) return null;
        const wp = normalizeGraphWidthPercent(widthPct) || MIN_GRAPH_WIDTH_PCT;
        const maxLeft = Math.max(0, 100 - wp);
        const clamped = Math.max(0, Math.min(maxLeft, n));
        const rounded = Math.round(clamped * 100) / 100;
        return Object.is(rounded, -0) ? 0 : rounded;
    }

    function normalizeGraphTopPx(raw) {
        if (raw === null || raw === undefined || raw === '') return null;
        const n = Number(raw);
        if (!Number.isFinite(n)) return null;
        const clamped = Math.max(0, Math.min(4000, Math.round(n)));
        return Object.is(clamped, -0) ? 0 : clamped;
    }

    function getGraphAlignMarginCss(align) {
        const a = normalizeGraphAlign(align);
        if (a === 'left') return 'margin-left:0;margin-right:auto;';
        if (a === 'right') return 'margin-left:auto;margin-right:0;';
        return 'margin-left:auto;margin-right:auto;';
    }

    function parseLocaleFloat(raw, fallback) {
        if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
        let s = String(raw == null ? '' : raw).trim();
        if (!s) return fallback;
        s = s.replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660));
        s = s.replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0));
        s = s.replace(/[\u2212\u2013]/g, '-').replace(/[\u066B\u060C,]/g, '.').replace(/\s+/g, '');
        if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return fallback;
        const n = Number(s);
        return Number.isFinite(n) ? n : fallback;
    }

    function formatScaleNumber(val) {
        const num = Number(val);
        if (!Number.isFinite(num)) return '0';
        const abs = Math.abs(num);
        if (abs < 1e-10) return '0';
        if (abs >= 10000 || (abs > 0 && abs < 0.001)) {
            return num.toExponential(2).replace(/\.?0+e/, 'e');
        }
        return String(parseFloat(num.toFixed(4)));
    }

    function normalizeAxisConfig(raw, defaults) {
        const def = defaults || { label: '', unit: '', perCm: 1 };
        let label = '';
        let unit = '';
        let perCm = def.perCm;

        if (raw && typeof raw === 'object') {
            label = String(raw.label != null ? raw.label : def.label).trim();
            unit = String(raw.unit != null ? raw.unit : '').trim();
            perCm = parseLocaleFloat(raw.perCm != null ? raw.perCm : raw.scale, def.perCm);
        } else if (typeof raw === 'string') {
            label = raw.trim();
        } else {
            label = String(def.label || '').trim();
            unit = String(def.unit || '').trim();
        }

        // If user entered combined label like "الزمن (s)" and left unit empty, split it cleanly
        if (!unit && label) {
            const m = label.match(/^(.+?)\s*\(([^()]{1,20})\)\s*$/);
            if (m) {
                label = m[1].trim();
                unit = m[2].trim();
            }
        }
        if (!label && !unit && raw && typeof raw === 'object' && raw.label === '') {
            label = '';
        } else if (!label && def.label && !(raw && typeof raw === 'object' && raw.label === '')) {
            label = String(def.label);
        }
        if (!Number.isFinite(perCm) || perCm <= 0) {
            perCm = Number.isFinite(def.perCm) && def.perCm > 0 ? def.perCm : 1;
        }
        return {
            label: label.slice(0, 48),
            unit: unit.slice(0, 20),
            perCm: parseFloat(perCm.toFixed(6))
        };
    }

    function formatAxisTitle(axis) {
        const a = axis || {};
        const lbl = String(a.label || '').trim();
        const u = String(a.unit || '').trim();
        if (lbl && u) {
            return lbl.includes(`(${u})`) ? lbl : `${lbl} (${u})`;
        }
        return lbl || (u ? `(${u})` : '');
    }

    function formatScaleValue(perCm, unit) {
        const numStr = formatScaleNumber(perCm);
        const u = String(unit || '').trim();
        return u ? `${numStr}${u}` : numStr;
    }

    function formatScaleLegend(xAxis, yAxis) {
        const x = normalizeAxisConfig(xAxis, DEFAULT_X_AXIS);
        const y = normalizeAxisConfig(yAxis, DEFAULT_Y_AXIS);
        const xVal = formatScaleValue(x.perCm, x.unit);
        const yVal = formatScaleValue(y.perCm, y.unit);
        return `السلم: محور الفواصل 1cm = ${xVal} | محور التراتيب 1cm = ${yVal}`;
    }

    function normalizePoints(rawPoints, maxPoints) {
        if (!Array.isArray(rawPoints)) return [];
        const cap = Math.max(10, Number(maxPoints) || 400);
        const cleaned = [];
        for (let i = 0; i < rawPoints.length; i++) {
            const p = rawPoints[i];
            if (!p || typeof p !== 'object') continue;
            const x = Number(p.x);
            if (!Number.isFinite(x)) continue;
            const yRaw = p.y;
            const y = (yRaw === null || yRaw === undefined || yRaw === '') ? null : Number(yRaw);
            cleaned.push({
                x: parseFloat(x.toFixed(4)),
                y: (y !== null && Number.isFinite(y)) ? parseFloat(y.toFixed(4)) : null
            });
        }
        if (cleaned.length <= cap) return cleaned;
        const step = (cleaned.length - 1) / (cap - 1);
        const sampled = [];
        for (let i = 0; i < cap; i++) {
            sampled.push(cleaned[Math.round(i * step)]);
        }
        return sampled;
    }

    function computeGraphResultSummary(points, opts) {
        const options = opts || {};
        const pts = normalizePoints(points, 1000);
        const valid = pts.filter(p => p.y !== null && Number.isFinite(p.y));
        const yUnit = String(options.yUnit || '').trim();
        const unitSuffix = yUnit ? ` ${yUnit}` : '';

        let xMin = null;
        let xMax = null;
        let yMin = null;
        let yMax = null;
        let yAtZero = null;

        if (valid.length) {
            xMin = valid[0].x;
            xMax = valid[0].x;
            yMin = valid[0].y;
            yMax = valid[0].y;
            let zeroBestDist = Infinity;
            for (let i = 0; i < valid.length; i++) {
                const p = valid[i];
                if (p.x < xMin) xMin = p.x;
                if (p.x > xMax) xMax = p.x;
                if (p.y < yMin) yMin = p.y;
                if (p.y > yMax) yMax = p.y;
                const d = Math.abs(p.x);
                if (d < zeroBestDist && d <= 0.15) {
                    zeroBestDist = d;
                    yAtZero = p.y;
                }
            }
        }

        const evalX = parseLocaleFloat(options.evalX, NaN);
        const evalY = parseLocaleFloat(options.evalY, NaN);
        const parts = [];
        if (Number.isFinite(evalX) && Number.isFinite(evalY)) {
            parts.push(`f(${formatScaleNumber(evalX)}) = ${formatScaleNumber(evalY)}${unitSuffix}`);
        }
        if (yAtZero !== null && (!Number.isFinite(evalX) || Math.abs(evalX) > 1e-6)) {
            parts.push(`f(0) = ${formatScaleNumber(yAtZero)}${unitSuffix}`);
        }
        if (yMin !== null && yMax !== null) {
            parts.push(`المدى: [${formatScaleNumber(yMin)} ; ${formatScaleNumber(yMax)}]${unitSuffix}`);
        }

        return {
            text: parts.join(' | '),
            sampleCount: valid.length,
            xMin: xMin !== null ? parseFloat(xMin.toFixed(4)) : null,
            xMax: xMax !== null ? parseFloat(xMax.toFixed(4)) : null,
            yMin: yMin !== null ? parseFloat(yMin.toFixed(4)) : null,
            yMax: yMax !== null ? parseFloat(yMax.toFixed(4)) : null,
            yAtZero: yAtZero !== null ? parseFloat(yAtZero.toFixed(4)) : null,
            evalX: Number.isFinite(evalX) ? parseFloat(evalX.toFixed(4)) : null,
            evalY: Number.isFinite(evalY) ? parseFloat(evalY.toFixed(4)) : null
        };
    }

    function sanitizeSvgMarkup(rawSvg) {
        const s = String(rawSvg || '').trim();
        if (!s || !/^<svg[\s>]/i.test(s) || !/<\/svg>\s*$/i.test(s)) return '';
        return s
            .replace(/<script[\s\S]*?<\/script>/gi, '')
            .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
            .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
            .replace(/(?:href|xlink:href)\s*=\s*["']\s*javascript:[^"']*["']/gi, '');
    }

    function svgToDataUrl(svgMarkup) {
        const clean = sanitizeSvgMarkup(svgMarkup);
        if (!clean) return '';
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(clean);
    }

    function roundCm(val) {
        return parseFloat(Number(val).toFixed(2));
    }

    function computeAlignedBounds(minVal, maxVal, perCm, cellsCm, preferZeroStart) {
        const step = Math.max(1e-9, Number(perCm) || 1);
        const cells = Math.max(2, Math.round(Number(cellsCm) || 8));
        const span = cells * step;

        if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
            const half = Math.floor(cells / 2);
            return { min: roundCm(-half * step), max: roundCm((cells - half) * step) };
        }

        if (preferZeroStart && minVal >= 0 && maxVal <= span) {
            return { min: 0, max: parseFloat(span.toFixed(6)) };
        }

        if (minVal < 0 && maxVal > 0 && (maxVal - minVal) <= span) {
            // Keep 0 snapped strictly on a major 1 cm grid line
            const negCellsNeeded = Math.ceil(Math.abs(minVal) / step);
            const posCellsNeeded = Math.ceil(maxVal / step);
            const slack = cells - (negCellsNeeded + posCellsNeeded);
            const negCells = Math.max(1, Math.min(cells - 1, negCellsNeeded + Math.floor(slack / 2)));
            const posCells = cells - negCells;
            return {
                min: parseFloat((-negCells * step).toFixed(6)),
                max: parseFloat((posCells * step).toFixed(6))
            };
        }

        const mid = (minVal + maxVal) / 2;
        const snappedMid = Math.round(mid / step) * step;
        const half = Math.floor(cells / 2);
        const minOut = snappedMid - half * step;
        const maxOut = minOut + span;
        return {
            min: parseFloat(minOut.toFixed(6)),
            max: parseFloat(maxOut.toFixed(6))
        };
    }

    function generateVectorGraphSvg(params) {
        const src = params || {};
        const xAxis = normalizeAxisConfig(src.xAxis, DEFAULT_X_AXIS);
        const yAxis = normalizeAxisConfig(src.yAxis, DEFAULT_Y_AXIS);
        const points = normalizePoints(src.points, 500);
        const validPts = points.filter(p => p.y !== null && Number.isFinite(p.y));

        const gridColsCm = Math.max(6, Math.min(MAX_PDF_PLOT_WIDTH_CM, Math.round(Number(src.gridColsCm) || DEFAULT_PLOT_COLS_CM)));
        const gridRowsCm = Math.max(4, Math.min(MAX_PDF_PLOT_HEIGHT_CM, Math.round(Number(src.gridRowsCm) || DEFAULT_PLOT_ROWS_CM)));

        const rawXMin = validPts.length ? Math.min(...validPts.map(p => p.x)) : NaN;
        const rawXMax = validPts.length ? Math.max(...validPts.map(p => p.x)) : NaN;
        const rawYMin = validPts.length ? Math.min(...validPts.map(p => p.y)) : NaN;
        const rawYMax = validPts.length ? Math.max(...validPts.map(p => p.y)) : NaN;

        const xBounds = (Number.isFinite(src.xMin) && Number.isFinite(src.xMax) && src.xMax > src.xMin)
            ? { min: Number(src.xMin), max: Number(src.xMin) + gridColsCm * xAxis.perCm }
            : computeAlignedBounds(rawXMin, rawXMax, xAxis.perCm, gridColsCm, true);

        const yBounds = (Number.isFinite(src.yMin) && Number.isFinite(src.yMax) && src.yMax > src.yMin)
            ? { min: Number(src.yMin), max: Number(src.yMin) + gridRowsCm * yAxis.perCm }
            : computeAlignedBounds(rawYMin, rawYMax, yAxis.perCm, gridRowsCm, rawYMin >= 0 && rawYMax <= gridRowsCm * yAxis.perCm);

        const totalWCm = roundCm(SVG_PAD_CM.left + gridColsCm + SVG_PAD_CM.right);
        const totalHCm = roundCm(SVG_PAD_CM.top + gridRowsCm + SVG_PAD_CM.bottom);
        const vbW = totalWCm * PX_PER_CM;
        const vbH = totalHCm * PX_PER_CM;

        const plotX = SVG_PAD_CM.left * PX_PER_CM;
        const plotY = SVG_PAD_CM.top * PX_PER_CM;
        const plotW = gridColsCm * PX_PER_CM;
        const plotH = gridRowsCm * PX_PER_CM;

        const xSpan = Math.max(1e-9, xBounds.max - xBounds.min);
        const ySpan = Math.max(1e-9, yBounds.max - yBounds.min);
        const toSvgX = (x) => plotX + ((x - xBounds.min) / xSpan) * plotW;
        const toSvgY = (y) => plotY + plotH - ((y - yBounds.min) / ySpan) * plotH;

        const clipId = 'sspPlotClip_' + String(src.id || 'g').replace(/[^a-zA-Z0-9_-]/g, '') + '_' + gridColsCm + 'x' + gridRowsCm;
        const strokeColor = /^#[0-9a-fA-F]{3,8}$/.test(String(src.strokeColor || '')) ? src.strokeColor : '#1d4ed8';

        const gridLines = [];
        // 0.5 cm minor grid lines
        for (let i = 0; i <= gridColsCm * 2; i++) {
            const xPos = (plotX + (i * 0.5) * PX_PER_CM).toFixed(2);
            const isMajor = i % 2 === 0;
            gridLines.push(`<line x1="${xPos}" y1="${plotY.toFixed(2)}" x2="${xPos}" y2="${(plotY + plotH).toFixed(2)}" stroke="${isMajor ? '#cbd5e1' : '#f1f5f9'}" stroke-width="${isMajor ? '0.9' : '0.6'}" />`);
        }
        for (let j = 0; j <= gridRowsCm * 2; j++) {
            const yPos = (plotY + (j * 0.5) * PX_PER_CM).toFixed(2);
            const isMajor = j % 2 === 0;
            gridLines.push(`<line x1="${plotX.toFixed(2)}" y1="${yPos}" x2="${(plotX + plotW).toFixed(2)}" y2="${yPos}" stroke="${isMajor ? '#cbd5e1' : '#f1f5f9'}" stroke-width="${isMajor ? '0.9' : '0.6'}" />`);
        }

        // Principal axes position: x=0 / y=0 if inside plot, else clamped to plot border
        const xAxisY = (yBounds.min <= 0 && yBounds.max >= 0) ? toSvgY(0) : (plotY + plotH);
        const yAxisX = (xBounds.min <= 0 && xBounds.max >= 0) ? toSvgX(0) : plotX;

        const tickEls = [];
        const labelSkipX = gridColsCm > 10 && xAxis.perCm >= 1000 ? 2 : 1;
        for (let i = 0; i <= gridColsCm; i += labelSkipX) {
            const val = xBounds.min + i * xAxis.perCm;
            const px = plotX + i * PX_PER_CM;
            tickEls.push(`<line x1="${px.toFixed(2)}" y1="${(xAxisY - 3).toFixed(2)}" x2="${px.toFixed(2)}" y2="${(xAxisY + 3).toFixed(2)}" stroke="#0f172a" stroke-width="1" />`);
            const lblY = (xAxisY + 13 <= plotY + plotH + 15) ? (xAxisY + 13) : (plotY + plotH + 13);
            if (!(Math.abs(val) < 1e-9 && yAxisX > plotX + 4 && yAxisX < plotX + plotW - 4 && xAxisY > plotY + 4 && xAxisY < plotY + plotH - 4)) {
                tickEls.push(`<text x="${px.toFixed(2)}" y="${lblY.toFixed(2)}" text-anchor="middle" font-size="9.5" fill="#334155" font-family="'IBM Plex Mono', 'IBM Plex Sans Arabic', monospace">${escapeHtml(formatScaleNumber(val))}</text>`);
            }
        }
        for (let j = 0; j <= gridRowsCm; j++) {
            const val = yBounds.min + j * yAxis.perCm;
            const py = plotY + plotH - j * PX_PER_CM;
            tickEls.push(`<line x1="${(yAxisX - 3).toFixed(2)}" y1="${py.toFixed(2)}" x2="${(yAxisX + 3).toFixed(2)}" y2="${py.toFixed(2)}" stroke="#0f172a" stroke-width="1" />`);
            const lblX = (yAxisX - 6 >= plotX - 6) ? (yAxisX - 6) : (plotX - 6);
            tickEls.push(`<text x="${lblX.toFixed(2)}" y="${(py + 3).toFixed(2)}" text-anchor="end" font-size="9.5" fill="#334155" font-family="'IBM Plex Mono', 'IBM Plex Sans Arabic', monospace">${escapeHtml(formatScaleNumber(val))}</text>`);
        }

        // Build crisp SVG path breaking cleanly on null/NaN gaps
        let dParts = [];
        let penDown = false;
        let clipped = false;
        for (let i = 0; i < points.length; i++) {
            const p = points[i];
            if (p.y === null || !Number.isFinite(p.y)) {
                penDown = false;
                continue;
            }
            if (p.x < xBounds.min - xSpan * 0.25 || p.x > xBounds.max + xSpan * 0.25) {
                penDown = false;
                continue;
            }
            if (p.y < yBounds.min || p.y > yBounds.max) {
                clipped = true;
            }
            const sx = toSvgX(p.x);
            const sy = toSvgY(p.y);
            if (!Number.isFinite(sx) || !Number.isFinite(sy) || Math.abs(sy) > vbH * 12) {
                penDown = false;
                continue;
            }
            dParts.push(`${penDown ? 'L' : 'M'}${sx.toFixed(2)},${sy.toFixed(2)}`);
            penDown = true;
        }
        const pathMarkup = dParts.length
            ? `<path d="${dParts.join(' ')}" fill="none" stroke="${strokeColor}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" clip-path="url(#${clipId})" />`
            : '';

        // Optional highlight marker for evaluated point f(evalX) = evalY
        let evalDot = '';
        const evalX = parseLocaleFloat(src.evalX, NaN);
        const evalY = parseLocaleFloat(src.evalY, NaN);
        if (Number.isFinite(evalX) && Number.isFinite(evalY) &&
            evalX >= xBounds.min && evalX <= xBounds.max &&
            evalY >= yBounds.min && evalY <= yBounds.max) {
            const ex = toSvgX(evalX).toFixed(2);
            const ey = toSvgY(evalY).toFixed(2);
            evalDot = `<line x1="${ex}" y1="${xAxisY.toFixed(2)}" x2="${ex}" y2="${ey}" stroke="#dc2626" stroke-width="0.9" stroke-dasharray="3,3" clip-path="url(#${clipId})" />` +
                `<line x1="${yAxisX.toFixed(2)}" y1="${ey}" x2="${ex}" y2="${ey}" stroke="#dc2626" stroke-width="0.9" stroke-dasharray="3,3" clip-path="url(#${clipId})" />` +
                `<circle cx="${ex}" cy="${ey}" r="4" fill="#dc2626" stroke="#ffffff" stroke-width="1.4" />`;
        }

        const xTitle = formatAxisTitle(xAxis);
        const yTitle = formatAxisTitle(yAxis);
        const xTitleEl = xTitle
            ? `<text x="${(plotX + plotW / 2).toFixed(2)}" y="${(vbH - 10).toFixed(2)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#0f172a" font-family="${ARABIC_FONT_STACK}">${escapeHtml(xTitle)}</text>`
            : '';
        const yTitleEl = yTitle
            ? `<text x="16" y="${(plotY + plotH / 2).toFixed(2)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#0f172a" font-family="${ARABIC_FONT_STACK}" transform="rotate(-90 16 ${(plotY + plotH / 2).toFixed(2)})">${escapeHtml(yTitle)}</text>`
            : '';

        const xArrow = `<polygon points="${(plotX + plotW + 6).toFixed(2)},${xAxisY.toFixed(2)} ${(plotX + plotW - 1).toFixed(2)},${(xAxisY - 3.5).toFixed(2)} ${(plotX + plotW - 1).toFixed(2)},${(xAxisY + 3.5).toFixed(2)}" fill="#0f172a" />`;
        const yArrow = `<polygon points="${yAxisX.toFixed(2)},${(plotY - 6).toFixed(2)} ${(yAxisX - 3.5).toFixed(2)},${(plotY + 1).toFixed(2)} ${(yAxisX + 3.5).toFixed(2)},${(plotY + 1).toFixed(2)}" fill="#0f172a" />`;

        const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" class="ssp-vector-graph" width="${totalWCm}cm" height="${totalHCm}cm" viewBox="0 0 ${vbW.toFixed(2)} ${vbH.toFixed(2)}" data-cols-cm="${gridColsCm}" data-rows-cm="${gridRowsCm}" data-x-per-cm="${xAxis.perCm}" data-y-per-cm="${yAxis.perCm}" role="img" aria-label="${escapeHtml(src.formula || xTitle || 'منحنى رياضي')}" style="width:${totalWCm}cm;height:${totalHCm}cm;background:#FFFFFF;display:block;direction:ltr;">` +
            `<defs><clipPath id="${clipId}"><rect x="${plotX.toFixed(2)}" y="${plotY.toFixed(2)}" width="${plotW.toFixed(2)}" height="${plotH.toFixed(2)}" /></clipPath></defs>` +
            `<rect x="0" y="0" width="${vbW.toFixed(2)}" height="${vbH.toFixed(2)}" fill="#FFFFFF" />` +
            `<rect x="${plotX.toFixed(2)}" y="${plotY.toFixed(2)}" width="${plotW.toFixed(2)}" height="${plotH.toFixed(2)}" fill="#FFFFFF" stroke="#94a3b8" stroke-width="1" />` +
            gridLines.join('') +
            `<line x1="${plotX.toFixed(2)}" y1="${xAxisY.toFixed(2)}" x2="${(plotX + plotW + 2).toFixed(2)}" y2="${xAxisY.toFixed(2)}" stroke="#0f172a" stroke-width="1.5" />` +
            `<line x1="${yAxisX.toFixed(2)}" y1="${(plotY - 2).toFixed(2)}" x2="${yAxisX.toFixed(2)}" y2="${(plotY + plotH).toFixed(2)}" stroke="#0f172a" stroke-width="1.5" />` +
            xArrow + yArrow +
            tickEls.join('') +
            pathMarkup +
            evalDot +
            xTitleEl + yTitleEl +
            `</svg>`;

        return {
            svgMarkup,
            physicalWidthCm: totalWCm,
            physicalHeightCm: totalHCm,
            gridColsCm,
            gridRowsCm,
            xMin: xBounds.min,
            xMax: xBounds.max,
            yMin: yBounds.min,
            yMax: yBounds.max,
            clipped,
            sizeBytes: svgMarkup.length
        };
    }

    function buildGraphNotePayload(input) {
        const src = input || {};
        const createdAt = Number(src.createdAt) || Date.now();
        const expr = String(src.expression || src.expr || '').trim();
        const rawFormula = String(src.formula || (expr ? `f(x) = ${expr}` : '')).trim();
        const title = String(src.title || (rawFormula ? `منحنى الدالة ${rawFormula}` : 'منحنى رياضي')).trim().slice(0, 160);
        const imageDataUrl = isValidPersistableImageSrc(src.imageDataUrl) ? String(src.imageDataUrl).trim() : '';
        const url = isValidPersistableImageSrc(src.url) ? String(src.url).trim() : '';
        const imageId = String(src.imageId || '').trim();
        const mime = String(src.mime || (imageDataUrl ? (imageDataUrl.startsWith('data:image/png') ? 'image/png' : 'image/jpeg') : 'image/svg+xml')).toLowerCase();
        const width = Math.max(0, Math.round(Number(src.width) || 0));
        const height = Math.max(0, Math.round(Number(src.height) || 0));
        const id = String(src.id || makeGraphId(createdAt)).trim();
        const persistedSrc = imageDataUrl || url || (imageId ? `/api/images/${imageId}` : '');

        const hasAxisInput = Boolean(src.xAxis || src.yAxis || src.points || src.svgMarkup);
        const xAxis = hasAxisInput ? normalizeAxisConfig(src.xAxis, DEFAULT_X_AXIS) : null;
        const yAxis = hasAxisInput ? normalizeAxisConfig(src.yAxis, DEFAULT_Y_AXIS) : null;
        const points = Array.isArray(src.points) ? normalizePoints(src.points, 500) : [];
        const scaleLegend = src.scaleLegend
            ? String(src.scaleLegend).trim()
            : (xAxis && yAxis ? formatScaleLegend(xAxis, yAxis) : '');

        const resultMeta = (src.resultMeta && typeof src.resultMeta === 'object')
            ? { ...src.resultMeta }
            : (points.length ? computeGraphResultSummary(points, { yUnit: yAxis ? yAxis.unit : '', evalX: src.evalX, evalY: src.evalY }) : null);
        const resultText = String(src.result != null ? src.result : (resultMeta ? resultMeta.text : '')).trim();

        let svgMarkup = sanitizeSvgMarkup(src.svgMarkup);
        let physicalWidthCm = Number(src.physicalWidthCm) || 0;
        let physicalHeightCm = Number(src.physicalHeightCm) || 0;
        let gridColsCm = Math.round(Number(src.gridColsCm) || DEFAULT_PLOT_COLS_CM);
        let gridRowsCm = Math.round(Number(src.gridRowsCm) || DEFAULT_PLOT_ROWS_CM);
        let clipped = Boolean(src.clipped);

        // Auto-generate lightweight true-cm vector SVG from structured points when not supplied
        if (!svgMarkup && points.length && xAxis && yAxis) {
            const gen = generateVectorGraphSvg({
                id,
                formula: rawFormula,
                expression: expr,
                points,
                xAxis,
                yAxis,
                gridColsCm,
                gridRowsCm,
                evalX: resultMeta ? resultMeta.evalX : src.evalX,
                evalY: resultMeta ? resultMeta.evalY : src.evalY,
                strokeColor: src.strokeColor
            });
            svgMarkup = gen.svgMarkup;
            physicalWidthCm = gen.physicalWidthCm;
            physicalHeightCm = gen.physicalHeightCm;
            gridColsCm = gen.gridColsCm;
            gridRowsCm = gen.gridRowsCm;
            clipped = gen.clipped;
        }

        const sizeBytes = Number(src.sizeBytes) || (svgMarkup ? svgMarkup.length : (imageDataUrl ? estimateDataUrlBytes(imageDataUrl) : 0));
        const align = normalizeGraphAlign(src.align);
        const displayMode = normalizeGraphDisplayMode(src.displayMode);
        const flow = normalizeGraphFlow(src.flow);
        const widthPercent = normalizeGraphWidthPercent(src.widthPercent);
        const widthCm = normalizeGraphWidthCm(src.widthCm, widthPercent);
        const order = normalizeGraphOrder(src.order);
        const free = Boolean(src.free && src.leftPct !== null && src.leftPct !== undefined && Number.isFinite(Number(src.leftPct)));
        const leftPct = free ? normalizeGraphLeftPct(src.leftPct, widthPercent || 50) : null;
        const topPx = free ? normalizeGraphTopPx(src.topPx != null ? src.topPx : 0) : null;

        const attachment = {
            id,
            type: 'graph',
            title,
            formula: rawFormula,
            expression: expr,
            result: resultText,
            resultMeta,
            xAxis,
            yAxis,
            scaleLegend,
            points,
            svgMarkup,
            physicalWidthCm,
            physicalHeightCm,
            gridColsCm,
            gridRowsCm,
            clipped,
            align,
            displayMode,
            flow,
            widthPercent,
            widthCm,
            order,
            free,
            leftPct,
            topPx,
            format: svgMarkup ? 'svg' : (persistedSrc ? 'raster' : 'formula'),
            mime,
            width,
            height,
            sizeBytes,
            imageDataUrl,
            url: url || (imageId ? `/api/images/${imageId}` : ''),
            imageId,
            src: persistedSrc,
            hasImage: Boolean(persistedSrc || svgMarkup),
            hasVisual: Boolean(persistedSrc || svgMarkup || points.length),
            captureFailed: Boolean(src.captureFailed),
            captureError: String(src.captureError || '').slice(0, 240),
            createdAt
        };

        return {
            id,
            type: 'graph',
            title,
            formula: rawFormula,
            expression: expr,
            result: resultText,
            resultMeta,
            xAxis,
            yAxis,
            scaleLegend,
            points,
            svgMarkup,
            physicalWidthCm,
            physicalHeightCm,
            align,
            displayMode,
            flow,
            widthPercent,
            widthCm,
            free,
            leftPct,
            topPx,
            imageDataUrl,
            attachment,
            createdAt
        };
    }

    function normalizeAttachment(att) {
        if (!att || typeof att !== 'object') return null;
        if (att.type === 'graph' || att.formula || att.imageDataUrl || att.expression || att.svgMarkup || att.xAxis || att.yAxis) {
            const imgSrc = isValidPersistableImageSrc(att.imageDataUrl)
                ? String(att.imageDataUrl).trim()
                : (isValidPersistableImageSrc(att.src) ? String(att.src).trim() : '');
            const urlSrc = isValidPersistableImageSrc(att.url) ? String(att.url).trim() : '';
            const createdAt = Number(att.createdAt || att.addedAt) || Date.now();
            const id = String(att.id || makeGraphId(createdAt));
            const formula = String(att.formula || (att.expression ? `f(x) = ${att.expression}` : '')).trim();
            const expression = String(att.expression || '').trim();
            const hasStructured = Boolean(att.xAxis || att.yAxis || att.points || att.svgMarkup);
            const xAxis = hasStructured ? normalizeAxisConfig(att.xAxis, DEFAULT_X_AXIS) : null;
            const yAxis = hasStructured ? normalizeAxisConfig(att.yAxis, DEFAULT_Y_AXIS) : null;
            const points = Array.isArray(att.points) ? normalizePoints(att.points, 500) : [];
            const scaleLegend = att.scaleLegend
                ? String(att.scaleLegend).trim()
                : (xAxis && yAxis ? formatScaleLegend(xAxis, yAxis) : '');
            const svgMarkup = sanitizeSvgMarkup(att.svgMarkup);
            const resultMeta = (att.resultMeta && typeof att.resultMeta === 'object')
                ? { ...att.resultMeta }
                : (points.length ? computeGraphResultSummary(points, { yUnit: yAxis ? yAxis.unit : '' }) : null);
            const result = String(att.result != null ? att.result : (resultMeta ? resultMeta.text : '')).trim();
            const physicalWidthCm = Number(att.physicalWidthCm) || 0;
            const physicalHeightCm = Number(att.physicalHeightCm) || 0;
            const align = normalizeGraphAlign(att.align);
            const displayMode = normalizeGraphDisplayMode(att.displayMode);
            const flow = normalizeGraphFlow(att.flow);
            const widthPercent = normalizeGraphWidthPercent(att.widthPercent);
            const widthCm = normalizeGraphWidthCm(att.widthCm, widthPercent);
            const order = normalizeGraphOrder(att.order);
            const free = Boolean(att.free && att.leftPct !== null && att.leftPct !== undefined && Number.isFinite(Number(att.leftPct)));
            const leftPct = free ? normalizeGraphLeftPct(att.leftPct, widthPercent || 50) : null;
            const topPx = free ? normalizeGraphTopPx(att.topPx != null ? att.topPx : 0) : null;

            return {
                ...att,
                id,
                type: att.type || 'graph',
                title: String(att.title || (formula ? `منحنى الدالة ${formula}` : 'رسم بياني')).trim(),
                formula,
                expression,
                result,
                resultMeta,
                xAxis,
                yAxis,
                scaleLegend,
                points,
                svgMarkup,
                physicalWidthCm,
                physicalHeightCm,
                gridColsCm: Math.round(Number(att.gridColsCm) || DEFAULT_PLOT_COLS_CM),
                gridRowsCm: Math.round(Number(att.gridRowsCm) || DEFAULT_PLOT_ROWS_CM),
                clipped: Boolean(att.clipped),
                align,
                displayMode,
                flow,
                widthPercent,
                widthCm,
                order,
                free,
                leftPct,
                topPx,
                format: svgMarkup ? 'svg' : ((imgSrc || urlSrc) ? 'raster' : 'formula'),
                imageDataUrl: imgSrc.startsWith('data:') ? imgSrc : (isValidPersistableImageSrc(att.imageDataUrl) ? String(att.imageDataUrl).trim() : ''),
                url: urlSrc,
                imageId: String(att.imageId || '').trim(),
                src: imgSrc || urlSrc,
                mime: String(att.mime || (svgMarkup ? 'image/svg+xml' : 'image/jpeg')),
                width: Math.max(0, Math.round(Number(att.width) || 0)),
                height: Math.max(0, Math.round(Number(att.height) || 0)),
                sizeBytes: Math.max(0, Math.round(Number(att.sizeBytes) || (svgMarkup ? svgMarkup.length : (imgSrc.startsWith('data:') ? estimateDataUrlBytes(imgSrc) : 0)))),
                hasImage: Boolean(imgSrc || urlSrc || svgMarkup),
                hasVisual: Boolean(imgSrc || urlSrc || svgMarkup || points.length),
                createdAt
            };
        }
        // Preserve PDF or other attachment types untouched
        return { ...att };
    }

    function normalizeNoteRecord(raw) {
        const n = (raw && typeof raw === 'object') ? raw : {};
        const rawAttachments = Array.isArray(n.attachments)
            ? n.attachments
            : (n.attachments && typeof n.attachments === 'object' ? Object.values(n.attachments) : []);
        const attachments = rawAttachments.map(normalizeAttachment).filter(Boolean);

        // Migrate any legacy graphAttachments array into attachments without duplication
        const rawLegacyGraphs = Array.isArray(n.graphAttachments)
            ? n.graphAttachments
            : (n.graphAttachments && typeof n.graphAttachments === 'object' ? Object.values(n.graphAttachments) : []);
        rawLegacyGraphs.forEach((g) => {
            const norm = normalizeAttachment({ ...g, type: 'graph' });
            if (norm && !attachments.some(a => a.id === norm.id)) {
                attachments.push(norm);
            }
        });

        const normalized = {
            ...n,
            id: n.id !== undefined && n.id !== null ? n.id : Date.now(),
            title: typeof n.title === 'string' ? n.title : 'مستند بدون عنوان',
            tag: n.tag || '📌 عام',
            pinned: Boolean(n.pinned),
            content: typeof n.content === 'string' ? n.content : '',
            htmlContent: typeof n.htmlContent === 'string' ? n.htmlContent : '',
            paperTheme: n.paperTheme || '',
            attachments,
            updatedAt: Number(n.updatedAt) || Number(n.id) || Date.now()
        };

        if (n.createdAt) normalized.createdAt = Number(n.createdAt);
        if (n.formula) normalized.formula = String(n.formula);
        if (n.imageDataUrl && isValidPersistableImageSrc(n.imageDataUrl)) {
            normalized.imageDataUrl = String(n.imageDataUrl).trim();
        }
        return normalized;
    }

    function getGraphAttachments(note) {
        if (!note || !Array.isArray(note.attachments)) return [];
        return sortGraphsByOrder(note.attachments.filter(a => a && a.type === 'graph'));
    }

    function getNoteAttachmentSummary(note) {
        const graphs = getGraphAttachments(note);
        const pdfs = (note && Array.isArray(note.attachments))
            ? note.attachments.filter(a => a && a.type !== 'graph')
            : [];
        const firstGraphWithRaster = graphs.find(g => isValidPersistableImageSrc(g.imageDataUrl || g.src || g.url));
        const firstGraphWithSvg = graphs.find(g => Boolean(g.svgMarkup || (g.points && g.points.length && g.xAxis && g.yAxis)));
        let previewImageSrc = '';
        if (firstGraphWithSvg) {
            const svgStr = firstGraphWithSvg.svgMarkup || generateVectorGraphSvg(firstGraphWithSvg).svgMarkup;
            previewImageSrc = svgToDataUrl(svgStr);
        } else if (firstGraphWithRaster) {
            previewImageSrc = firstGraphWithRaster.imageDataUrl || firstGraphWithRaster.src || firstGraphWithRaster.url;
        }
        const latestGraph = graphs.length ? graphs[graphs.length - 1] : null;
        return {
            graphCount: graphs.length,
            pdfCount: pdfs.length,
            hasFormula: graphs.length > 0 || Boolean(note && (note.formula || /f\s*\(\s*x\s*\)\s*=/.test(String(note.content || '')))),
            previewImageSrc,
            latestFormula: latestGraph ? (latestGraph.formula || '') : String((note && note.formula) || ''),
            latestResult: latestGraph ? (latestGraph.result || '') : '',
            latestScaleLegend: latestGraph ? (latestGraph.scaleLegend || '') : ''
        };
    }

    /* ---------- Graph Visual Capture (Canvas & SVG -> White-backed Canvas) ---------- */
    function isCanvasBlank(canvas) {
        try {
            const w = canvas.width || 0;
            const h = canvas.height || 0;
            if (w <= 0 || h <= 0) return true;
            const ctx = canvas.getContext('2d');
            if (!ctx) return false;
            const sampleW = Math.min(w, 64);
            const sampleH = Math.min(h, 64);
            const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
            for (let i = 3; i < data.length; i += 4) {
                if (data[i] !== 0) return false;
            }
            return true;
        } catch (_) {
            // If tainted canvas throws SecurityError, let caller catch during toDataURL
            return false;
        }
    }

    function encodeWhiteCanvas(canvas, qualityStart, maxBytes) {
        const qList = [
            Number(qualityStart) || DEFAULT_JPEG_QUALITY,
            0.74,
            0.62,
            0.5
        ].filter((q, idx, arr) => q > 0 && q <= 1 && arr.indexOf(q) === idx);
        const budget = Math.max(40 * 1024, Number(maxBytes) || DEFAULT_MAX_DATA_URL_BYTES);

        let lastUrl = '';
        let lastBytes = 0;
        for (let i = 0; i < qList.length; i++) {
            const q = qList[i];
            const dataUrl = canvas.toDataURL('image/jpeg', q);
            const sizeBytes = estimateDataUrlBytes(dataUrl);
            lastUrl = dataUrl;
            lastBytes = sizeBytes;
            if (sizeBytes <= budget) {
                return { dataUrl, mime: 'image/jpeg', sizeBytes, quality: q };
            }
        }
        return { dataUrl: lastUrl, mime: 'image/jpeg', sizeBytes: lastBytes, quality: qList[qList.length - 1] };
    }

    function drawSourceToWhiteCanvas(sourceDrawable, srcW, srcH, opts) {
        const options = opts || {};
        const maxWidth = Number(options.maxWidth) || MAX_GRAPH_WIDTH;
        const padding = Number.isFinite(options.padding) ? Math.max(0, options.padding) : 0;
        const bgColor = options.backgroundColor || '#FFFFFF';

        const scaled = computeScaledDimensions(srcW, srcH, Math.max(100, maxWidth - padding * 2));
        const outW = scaled.width + padding * 2;
        const outH = scaled.height + padding * 2;

        const out = document.createElement('canvas');
        out.width = outW;
        out.height = outH;
        const ctx = out.getContext('2d');
        if (!ctx) throw new Error('CANVAS_CONTEXT_UNAVAILABLE');

        // Explicit solid white background so transparent pixels never turn black in JPEG/PDF
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, outW, outH);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(sourceDrawable, padding, padding, scaled.width, scaled.height);

        const encoded = encodeWhiteCanvas(out, options.quality || DEFAULT_JPEG_QUALITY, options.maxBytes || DEFAULT_MAX_DATA_URL_BYTES);
        if (!encoded.dataUrl || encoded.dataUrl.length < 32) {
            throw new Error('EMPTY_IMAGE_DATA');
        }
        return {
            ok: true,
            dataUrl: encoded.dataUrl,
            mime: encoded.mime,
            width: outW,
            height: outH,
            sizeBytes: encoded.sizeBytes,
            quality: encoded.quality
        };
    }

    function captureCanvasWithWhiteBg(canvas, opts) {
        if (!canvas || typeof canvas.getContext !== 'function') {
            return { ok: false, error: 'لم يتم العثور على لوحة الرسم البياني (Canvas).' };
        }
        const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
        const srcW = canvas.width || (rect ? rect.width : 0);
        const srcH = canvas.height || (rect ? rect.height : 0);
        if (srcW <= 0 || srcH <= 0) {
            return { ok: false, error: 'لوحة الرسم البياني فارغة أو غير مرئية بعد.' };
        }
        if (isCanvasBlank(canvas)) {
            return { ok: false, error: 'لا يوجد منحنى مرسوم بعد على اللوحة.' };
        }
        try {
            return drawSourceToWhiteCanvas(canvas, srcW, srcH, {
                maxWidth: MAX_GRAPH_WIDTH,
                padding: 12,
                backgroundColor: '#FFFFFF',
                ...(opts || {})
            });
        } catch (err) {
            return { ok: false, error: (err && err.message) || 'تعذر التقاط صورة المنحنى من اللوحة.' };
        }
    }

    function normalizeSvgForSerialization(svgEl) {
        const clone = svgEl.cloneNode(true);
        if (!clone.getAttribute('xmlns')) {
            clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        }
        if (!clone.getAttribute('xmlns:xlink')) {
            clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
        }
        const rect = typeof svgEl.getBoundingClientRect === 'function' ? svgEl.getBoundingClientRect() : { width: 0, height: 0 };
        const viewBox = (svgEl.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
        const vbW = viewBox.length === 4 && Number.isFinite(viewBox[2]) && viewBox[2] > 0 ? viewBox[2] : 0;
        const vbH = viewBox.length === 4 && Number.isFinite(viewBox[3]) && viewBox[3] > 0 ? viewBox[3] : 0;
        const width = Math.max(1, Math.round(Number(svgEl.getAttribute('width')) || rect.width || vbW || 800));
        const height = Math.max(1, Math.round(Number(svgEl.getAttribute('height')) || rect.height || vbH || 400));
        clone.setAttribute('width', String(width));
        clone.setAttribute('height', String(height));
        clone.style.background = '#FFFFFF';
        return { clone, width, height };
    }

    function captureSvgWithWhiteBg(svgEl, opts) {
        return new Promise((resolve) => {
            if (!svgEl || typeof XMLSerializer === 'undefined') {
                resolve({ ok: false, error: 'تعذر قراءة رسم SVG.' });
                return;
            }
            let objUrl = '';
            try {
                const { clone, width, height } = normalizeSvgForSerialization(svgEl);
                const svgStr = new XMLSerializer().serializeToString(clone);
                const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
                objUrl = URL.createObjectURL(blob);
                const img = new Image();
                const timer = setTimeout(() => {
                    if (objUrl) URL.revokeObjectURL(objUrl);
                    resolve({ ok: false, error: 'انتهت مهلة تحويل SVG إلى صورة.' });
                }, 5000);
                img.onload = () => {
                    clearTimeout(timer);
                    try {
                        const result = drawSourceToWhiteCanvas(img, img.naturalWidth || width, img.naturalHeight || height, {
                            maxWidth: MAX_GRAPH_WIDTH,
                            padding: 12,
                            backgroundColor: '#FFFFFF',
                            ...(opts || {})
                        });
                        if (objUrl) URL.revokeObjectURL(objUrl);
                        resolve(result);
                    } catch (err) {
                        if (objUrl) URL.revokeObjectURL(objUrl);
                        resolve({ ok: false, error: (err && err.message) || 'تعذر رسم SVG على اللوحة البيضاء.' });
                    }
                };
                img.onerror = () => {
                    clearTimeout(timer);
                    if (objUrl) URL.revokeObjectURL(objUrl);
                    resolve({ ok: false, error: 'تعذر تحميل صورة SVG المؤقتة.' });
                };
                img.src = objUrl;
            } catch (err) {
                if (objUrl) URL.revokeObjectURL(objUrl);
                resolve({ ok: false, error: (err && err.message) || 'تعذر تحويل رسم SVG.' });
            }
        });
    }

    async function captureGraphVisual(targetEl, opts) {
        if (!targetEl) {
            return { ok: false, error: 'عنصر الرسم البياني غير موجود.' };
        }
        const tag = String(targetEl.tagName || '').toUpperCase();
        if (tag === 'CANVAS') {
            return captureCanvasWithWhiteBg(targetEl, opts);
        }
        if (tag === 'SVG') {
            return captureSvgWithWhiteBg(targetEl, opts);
        }
        const canvas = typeof targetEl.querySelector === 'function' ? targetEl.querySelector('canvas') : null;
        if (canvas) {
            const cRes = captureCanvasWithWhiteBg(canvas, opts);
            if (cRes.ok) return cRes;
            const svgFallback = targetEl.querySelector('svg');
            if (svgFallback) return captureSvgWithWhiteBg(svgFallback, opts);
            return cRes;
        }
        const svg = typeof targetEl.querySelector === 'function' ? targetEl.querySelector('svg') : null;
        if (svg) {
            return captureSvgWithWhiteBg(svg, opts);
        }
        return { ok: false, error: 'لم يتم العثور على Canvas أو SVG داخل حاوية الرسم البياني.' };
    }

    /* ---------- Arabic RTL Math Bidi Isolation ---------- */
    // Matches inline LaTeX $$...$$ / $...$ or standalone function equations like f(x) = x^2 - 2x + 1
    const MATH_INLINE_RE = /(\$\$[\s\S]+?\$\$|\$(?!\s)(?:\\.|[^$\n])+?(?<!\s)\$|\b[a-zA-Z]\s*\(\s*[a-zA-Z0-9,\s]+\s*\)\s*=\s*[^\u0600-\u06FF<>\n;]{1,80})/g;

    function isolatePlainTextMath(text) {
        return String(text || '').replace(MATH_INLINE_RE, (match) => {
            const trimmed = match.trim();
            if (!trimmed) return match;
            return `<span class="math-bidi-isolate" dir="ltr" style="unicode-bidi:isolate;direction:ltr;display:inline-block;">${escapeHtml(trimmed)}</span>`;
        });
    }

    function wrapMathBidiHtml(rawHtml) {
        const html = String(rawHtml || '');
        if (!html.trim()) return '';

        // In browser DOM mode, walk text nodes safely without altering tags/attributes/existing math nodes
        if (typeof document !== 'undefined' && typeof NodeFilter !== 'undefined') {
            const wrapper = document.createElement('div');
            wrapper.innerHTML = html;

            // Ensure existing katex / latex / equation blocks are explicitly isolated LTR
            wrapper.querySelectorAll('.katex, .katex-display, .katex-formula-block, [data-latex], .note-graph-formula, code').forEach((el) => {
                el.setAttribute('dir', 'ltr');
                el.style.unicodeBidi = 'isolate';
                el.style.direction = 'ltr';
            });

            const walker = document.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT);
            const nodes = [];
            while (walker.nextNode()) {
                const n = walker.currentNode;
                const parent = n.parentElement;
                if (!parent) continue;
                if (parent.closest('.math-bidi-isolate, .katex, .katex-display, .katex-formula-block, [data-latex], code, pre, script, style, svg')) {
                    continue;
                }
                if (n.nodeValue && MATH_INLINE_RE.test(n.nodeValue)) {
                    nodes.push(n);
                }
                MATH_INLINE_RE.lastIndex = 0;
            }

            nodes.forEach((textNode) => {
                const original = textNode.nodeValue || '';
                MATH_INLINE_RE.lastIndex = 0;
                const frag = document.createDocumentFragment();
                let lastIdx = 0;
                let m;
                while ((m = MATH_INLINE_RE.exec(original)) !== null) {
                    if (m.index > lastIdx) {
                        frag.appendChild(document.createTextNode(original.slice(lastIdx, m.index)));
                    }
                    const rawMatch = m[0];
                    const trimmed = rawMatch.replace(/[\s.,;:!?،؛]+$/, '');
                    const tail = rawMatch.slice(trimmed.length);
                    const span = document.createElement('span');
                    span.className = 'math-bidi-isolate';
                    span.setAttribute('dir', 'ltr');
                    span.style.cssText = 'unicode-bidi:isolate;direction:ltr;display:inline-block;';
                    span.textContent = trimmed;
                    frag.appendChild(span);
                    if (tail) frag.appendChild(document.createTextNode(tail));
                    lastIdx = m.index + rawMatch.length;
                }
                if (lastIdx < original.length) {
                    frag.appendChild(document.createTextNode(original.slice(lastIdx)));
                }
                if (textNode.parentNode) {
                    textNode.parentNode.replaceChild(frag, textNode);
                }
            });

            return wrapper.innerHTML;
        }

        // Pure Node.js fallback: split by HTML tags so tag attributes are never mutated
        const parts = html.split(/(<[^>]+>)/g);
        let skipDepth = 0;
        const skipTags = new Set(['script', 'style', 'code', 'pre', 'svg']);
        return parts.map((part) => {
            if (part.startsWith('<')) {
                const m = part.match(/^<\s*(\/?)\s*([a-zA-Z0-9-]+)/);
                if (m) {
                    const tagName = m[2].toLowerCase();
                    if (skipTags.has(tagName) && !part.endsWith('/>')) {
                        if (m[1]) skipDepth = Math.max(0, skipDepth - 1);
                        else skipDepth += 1;
                    }
                }
                return part;
            }
            if (skipDepth > 0 || !part) return part;
            MATH_INLINE_RE.lastIndex = 0;
            return part.replace(MATH_INLINE_RE, (match) => {
                const trimmed = match.replace(/[\s.,;:!?،؛]+$/, '');
                const tail = match.slice(trimmed.length);
                return `<span class="math-bidi-isolate" dir="ltr" style="unicode-bidi:isolate;direction:ltr;display:inline-block;">${trimmed}</span>${tail}`;
            });
        }).join('');
    }

    /* ---------- Font & Image Readiness Helpers ---------- */
    async function waitForArabicFonts(timeoutMs) {
        if (typeof document === 'undefined' || !document.fonts) return { ok: true, loaded: [] };
        const maxWait = Math.max(500, Number(timeoutMs) || 4000);
        const loads = [];
        try {
            if (typeof document.fonts.load === 'function') {
                loads.push(document.fonts.load('400 14px "IBM Plex Sans Arabic"').catch(() => []));
                loads.push(document.fonts.load('700 18px "IBM Plex Sans Arabic"').catch(() => []));
                loads.push(document.fonts.load('400 14px "Cairo"').catch(() => []));
            }
        } catch (_) {}
        const readyPromise = Promise.allSettled([
            document.fonts.ready ? document.fonts.ready.catch(() => null) : Promise.resolve(null),
            ...loads
        ]);
        await Promise.race([readyPromise, new Promise(r => setTimeout(r, maxWait))]);
        const loaded = [];
        try {
            document.fonts.forEach((f) => {
                if (f.status === 'loaded' && /arabic|cairo|ibm plex/i.test(f.family || '')) {
                    loaded.push(f.family);
                }
            });
        } catch (_) {}
        return { ok: true, loaded: [...new Set(loaded)] };
    }

    function decodeSingleImage(img, timeoutMs) {
        return new Promise((resolve) => {
            if (!img) { resolve({ ok: false, reason: 'missing_element' }); return; }
            const src = (img.getAttribute && (img.getAttribute('src') || img.getAttribute('data-orig-src'))) || '';
            if (!src) { resolve({ ok: false, reason: 'empty_src' }); return; }

            let settled = false;
            const done = (res) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                img.removeEventListener('load', onLoad);
                img.removeEventListener('error', onError);
                resolve(res);
            };
            const timer = setTimeout(() => {
                if (img.complete && img.naturalWidth > 0) done({ ok: true });
                else done({ ok: false, reason: 'timeout' });
            }, Math.max(800, Number(timeoutMs) || 6000));

            const runDecode = () => {
                if (typeof img.decode === 'function') {
                    img.decode()
                        .then(() => done({ ok: img.naturalWidth > 0, reason: img.naturalWidth > 0 ? '' : 'zero_width' }))
                        .catch(() => done({ ok: img.complete && img.naturalWidth > 0, reason: 'decode_failed' }));
                } else {
                    done({ ok: img.complete && img.naturalWidth > 0, reason: img.naturalWidth > 0 ? '' : 'zero_width' });
                }
            };

            const onLoad = () => runDecode();
            const onError = () => done({ ok: false, reason: 'load_error' });

            if (img.complete) {
                if (img.naturalWidth > 0) runDecode();
                else done({ ok: false, reason: 'broken_image' });
                return;
            }
            img.addEventListener('load', onLoad);
            img.addEventListener('error', onError);
        });
    }

    async function waitForImagesDecoded(rootEl, timeoutMs) {
        if (!rootEl || typeof rootEl.querySelectorAll !== 'function') {
            return { total: 0, loaded: 0, failed: 0, failedItems: [] };
        }
        const imgs = Array.from(rootEl.querySelectorAll('img'));
        let loaded = 0;
        let failed = 0;
        const failedItems = [];

        for (const img of imgs) {
            // Ensure eager loading for PDF rendering
            img.loading = 'eager';
            const res = await decodeSingleImage(img, timeoutMs || 6000);
            if (res.ok) {
                loaded++;
                img.style.maxWidth = '100%';
                img.style.height = 'auto';
            } else {
                failed++;
                const label = img.getAttribute('alt') || 'صورة مرفقة';
                failedItems.push({ label, reason: res.reason });
                // Replace broken image with a clear inline fallback notice so PDF never silently clips or fails
                if (img.parentNode && typeof document !== 'undefined') {
                    const notice = document.createElement('div');
                    notice.className = 'pdf-image-fallback-notice';
                    notice.setAttribute('dir', 'rtl');
                    notice.style.cssText = 'border:1px dashed #d97706;background:#fffbeb;color:#92400e;border-radius:8px;padding:10px 14px;font-size:12px;text-align:center;margin:8px 0;break-inside:avoid;page-break-inside:avoid;';
                    notice.textContent = `⚠️ تعذر تضمين الصورة (${label}) في ملف PDF.`;
                    img.parentNode.replaceChild(notice, img);
                }
            }
        }
        return { total: imgs.length, loaded, failed, failedItems };
    }

    /* ---------- Clean Single / Multi-Note RTL PDF Markup Builder ---------- */
    function buildGraphCardHtmlForPdf(att) {
        const g = normalizeAttachment(att);
        if (!g) return '';
        const isFullMode = g.displayMode === 'full';
        const align = normalizeGraphAlign(g.align);
        const widthPct = normalizeGraphWidthPercent(g.widthPercent);
        const hasCustomWidth = widthPct !== null;
        const alignMarginCss = getGraphAlignMarginCss(align);

        const dateStr = g.createdAt ? new Date(g.createdAt).toLocaleString('ar-DZ', { dateStyle: 'medium', timeStyle: 'short' }) : '';
        const headerHtml = isFullMode
            ? `<figcaption style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;font-size:12.5px;color:#1e293b;font-weight:700;">
                <span>📈 ${escapeHtml(g.title || 'منحنى رياضي')}</span>
                ${dateStr ? `<span style="font-size:11px;font-weight:500;color:#64748b;">${escapeHtml(dateStr)}</span>` : ''}
            </figcaption>`
            : '';
        const formulaHtml = (isFullMode && g.formula)
            ? `<div class="pdf-graph-formula" dir="ltr" style="unicode-bidi:isolate;direction:ltr;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:7px 12px;font-family:'IBM Plex Mono',monospace;font-size:13px;font-weight:600;color:#0f172a;text-align:center;margin:6px 0;word-break:break-word;">${escapeHtml(g.formula)}</div>`
            : '';
        const resultHtml = (isFullMode && g.result)
            ? `<div class="pdf-graph-result" dir="rtl" style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:7px;padding:5px 10px;font-size:12px;font-weight:600;color:#065f46;text-align:right;margin:5px 0;">النتيجة: <span class="math-bidi-isolate" dir="ltr" style="unicode-bidi:isolate;direction:ltr;display:inline-block;">${escapeHtml(g.result)}</span></div>`
            : '';
        const legendText = g.scaleLegend || (g.xAxis && g.yAxis ? formatScaleLegend(g.xAxis, g.yAxis) : '');
        const legendHtml = (isFullMode && legendText)
            ? `<div class="pdf-graph-scale-legend" dir="rtl" style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:7px;padding:5px 10px;font-size:11.5px;font-weight:700;color:#1e3a8a;text-align:center;margin:5px 0 8px;">${escapeHtml(legendText)}</div>`
            : '';

        // Prefer true-cm vector SVG regenerated from structured data when available
        let svgMarkup = '';
        let physW = g.physicalWidthCm || 0;
        let physH = g.physicalHeightCm || 0;
        if (g.points && g.points.length && g.xAxis && g.yAxis) {
            const gen = generateVectorGraphSvg({
                id: g.id,
                formula: g.formula,
                expression: g.expression,
                points: g.points,
                xAxis: g.xAxis,
                yAxis: g.yAxis,
                gridColsCm: g.gridColsCm,
                gridRowsCm: g.gridRowsCm,
                evalX: g.resultMeta ? g.resultMeta.evalX : undefined,
                evalY: g.resultMeta ? g.resultMeta.evalY : undefined
            });
            svgMarkup = gen.svgMarkup;
            physW = gen.physicalWidthCm;
            physH = gen.physicalHeightCm;
        } else if (g.svgMarkup) {
            svgMarkup = sanitizeSvgMarkup(g.svgMarkup);
        }

        // If user explicitly resized the graph, scale SVG responsively while preserving aspect ratio
        let renderSvg = svgMarkup;
        if (renderSvg && hasCustomWidth) {
            renderSvg = renderSvg.replace(
                /style="[^"]*"/i,
                'style="width:100%;height:auto;max-width:100%;background:#FFFFFF;display:block;direction:ltr;"'
            );
        }

        let visualHtml = '';
        if (renderSvg) {
            const sizeNote = (isFullMode && physW && physH)
                ? `<div class="pdf-graph-physical-note" style="font-size:10px;color:#475569;text-align:center;margin-top:4px;">${hasCustomWidth ? `عرض مخصص: ${widthPct}%` : `شبكة بمقياس طباعي حقيقي (1cm لكل مربع رئيسي) — الأبعاد الكلية: ${physW}cm × ${physH}cm`}</div>`
                : '';
            const wrapClass = hasCustomWidth ? 'pdf-graph-svg-wrap is-resized' : 'pdf-graph-svg-wrap';
            visualHtml = `<div class="${wrapClass}" dir="ltr" style="background:#ffffff;border:${isFullMode ? '1px solid #e2e8f0' : 'none'};border-radius:6px;padding:${isFullMode ? '4px 0' : '0'};text-align:center;overflow:visible;">${renderSvg}${sizeNote}</div>`;
        } else {
            const src = resolveDisplayImageSrc(g.imageDataUrl || g.src || g.url);
            visualHtml = src
                ? `<div class="pdf-graph-img-wrap" style="background:#ffffff;border:${isFullMode ? '1px solid #e2e8f0' : 'none'};border-radius:6px;padding:${isFullMode ? '6px' : '0'};text-align:center;"><img src="${escapeHtml(src)}" alt="${escapeHtml(g.title || g.formula || 'منحنى رياضي')}" style="max-width:100%;width:${hasCustomWidth ? '100%' : 'auto'};height:auto;display:block;margin:0 auto;background:#ffffff;border-radius:4px;" /></div>`
                : `<div class="pdf-image-fallback-notice" dir="rtl" style="border:1px dashed #d97706;background:#fffbeb;color:#92400e;border-radius:8px;padding:10px 14px;font-size:12px;text-align:center;">⚠️ تم حفظ المعادلة بدون صورة للمنحنى.</div>`;
        }

        const isFree = Boolean(g.free && g.leftPct !== null && Number.isFinite(Number(g.leftPct)));
        const freeLeftPct = isFree ? normalizeGraphLeftPct(g.leftPct, widthPct || 50) : null;
        const freeTopPx = isFree ? normalizeGraphTopPx(g.topPx != null ? g.topPx : 0) : null;

        const figureWidthCss = hasCustomWidth ? `width:${widthPct}%;` : 'width:fit-content;max-width:100%;';
        const figureChromeCss = isFullMode
            ? 'padding:10px;border:1px solid #cbd5e1;border-radius:10px;'
            : 'padding:2px;border:none;border-radius:0;';
        const canWrap = (!isFree && g.flow === 'wrap' && align !== 'center' && hasCustomWidth && widthPct <= 75);
        const placementCss = isFree
            ? `margin-left:${freeLeftPct}%;margin-right:auto;`
            : (canWrap
                ? `float:${align};margin:6px ${align === 'left' ? '14px 10px 0' : '0 10px 14px'};`
                : `${alignMarginCss}`);

        const stageClass = `pdf-graph-stage align-${align}${canWrap ? ' is-wrap' : ''}`;
        const figureClass = `pdf-graph-card mode-${g.displayMode} align-${align}${hasCustomWidth ? ' is-resized' : ''}${isFree ? ' is-free-positioned' : ''}`;

        return `<div class="${stageClass}" dir="ltr" style="width:100%;margin:14px 0;display:block;break-inside:auto;page-break-inside:auto;overflow:visible;">
            <figure class="${figureClass}" dir="rtl" data-align="${align}" data-display-mode="${g.displayMode}"${hasCustomWidth ? ` data-width-pct="${widthPct}"` : ''}${isFree ? ` data-free="true" data-left-pct="${freeLeftPct}" data-top-px="${freeTopPx}"` : ''} style="${figureWidthCss}${placementCss}max-width:100%;${figureChromeCss}background:#ffffff;break-inside:avoid;page-break-inside:avoid;-webkit-column-break-inside:avoid;">
                ${headerHtml}
                ${formulaHtml}
                ${resultHtml}
                ${legendHtml}
                ${visualHtml}
            </figure>
        </div>`;
    }

    function stripEditorUiChromeHtml(rawHtml) {
        let html = String(rawHtml || '');
        if (!html) return '';
        if (typeof document !== 'undefined') {
            const tmp = document.createElement('div');
            tmp.innerHTML = html;
            tmp.querySelectorAll('.note-el-del-btn, .nt-grip, .ni-h, .ni-rot, .note-undo-bar, .graph-card-actions, .note-graph-float-bar, .note-graph-inline-editor, .note-graph-size-badge, .drag-ghost, button, .no-print').forEach(el => el.remove());
            tmp.querySelectorAll('.is-selected, .is-image-selected, .is-free, .drag-source, .is-dragging, .is-pressing').forEach(el => {
                el.classList.remove('is-selected', 'is-image-selected', 'is-free', 'drag-source', 'is-dragging', 'is-pressing');
                el.style.position = '';
                el.style.left = '';
                el.style.top = '';
            });
            tmp.querySelectorAll('img').forEach(img => {
                const orig = img.getAttribute('data-orig-src');
                if (orig && isValidPersistableImageSrc(orig)) img.setAttribute('src', orig);
                const curSrc = String(img.getAttribute('src') || '').trim();
                if (isApiImagePathOrId(curSrc)) {
                    // Defer API image src so mounting sandbox HTML never triggers a 404 on GitHub Pages
                    img.setAttribute('data-pdf-api-src', curSrc);
                    img.removeAttribute('src');
                }
                img.style.maxWidth = '100%';
                img.style.height = 'auto';
                img.style.background = '#FFFFFF';
                img.loading = 'eager';
            });
            tmp.querySelectorAll('figure, table, .note-img, .note-callout, .katex-formula-block, tr').forEach(el => {
                el.style.breakInside = 'avoid';
                el.style.pageBreakInside = 'avoid';
            });
            return tmp.innerHTML;
        }
        const chromeClassRe = /(?:^|\s)(?:note-el-del-btn|nt-grip|ni-h|ni-rot|note-undo-bar|graph-card-actions|note-graph-float-bar|note-graph-inline-editor|note-graph-size-badge|drag-ghost|no-print)(?:\s|$)/;
        const selectedClassRe = /\b(?:is-selected|is-image-selected|is-free|drag-source|is-dragging|is-pressing)\b/g;
        const tokenRe = /<\/?([a-zA-Z][\w:-]*)(\s[^>]*?)?(\/?)>/g;
        let out = '';
        let cursor = 0;
        let skipDepth = 0;
        let skipTag = '';
        let m;
        while ((m = tokenRe.exec(html)) !== null) {
            const full = m[0];
            const isClose = full.startsWith('</');
            const tag = m[1].toLowerCase();
            const attrs = m[2] || '';
            const isVoid = Boolean(m[3]) || /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(tag);

            if (skipDepth > 0) {
                if (tag === skipTag && !isVoid) {
                    skipDepth += isClose ? -1 : 1;
                }
                cursor = tokenRe.lastIndex;
                continue;
            }

            if (m.index > cursor) out += html.slice(cursor, m.index);
            cursor = tokenRe.lastIndex;

            if (!isClose) {
                const classMatch = attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
                const classVal = classMatch ? (classMatch[1] ?? classMatch[2] ?? '') : '';
                if (tag === 'button' || (classVal && chromeClassRe.test(classVal))) {
                    if (!isVoid) {
                        skipDepth = 1;
                        skipTag = tag;
                    }
                    continue;
                }
                if (classVal && selectedClassRe.test(classVal)) {
                    const cleanedClass = classVal.replace(selectedClassRe, '').replace(/\s{2,}/g, ' ').trim();
                    const updatedAttrs = attrs.replace(/\bclass\s*=\s*(?:"[^"]*"|'[^']*')/i, cleanedClass ? `class="${cleanedClass}"` : '');
                    out += `<${m[1]}${updatedAttrs}${m[3]}>`;
                    continue;
                }
            }
            out += full;
        }
        if (skipDepth === 0 && cursor < html.length) out += html.slice(cursor);
        return out;
    }

    function buildPdfStylesBlock() {
        return `<style>
            .ssp-pdf-root, .ssp-pdf-root * { box-sizing: border-box; }
            .ssp-pdf-root {
                direction: rtl;
                text-align: right;
                font-family: ${ARABIC_FONT_STACK};
                color: #0f172a;
                background: #ffffff;
                line-height: 1.85;
                font-size: 13.5px;
                padding: 12px 0;
                width: 100%;
                max-width: ${PRINTABLE_A4_WIDTH_PX}px;
                height: auto !important;
                min-height: 0 !important;
                max-height: none !important;
                overflow: visible !important;
                break-inside: auto !important;
                page-break-inside: auto !important;
                margin: 0 auto;
                word-wrap: break-word;
                overflow-wrap: break-word;
            }
            .ssp-pdf-doc-header {
                border-bottom: 2px solid #1d4ed8;
                padding-bottom: 12px;
                margin-bottom: 18px;
                break-inside: avoid;
                page-break-inside: avoid;
            }
            .ssp-pdf-doc-title {
                margin: 0 0 6px;
                font-size: 21px;
                font-weight: 700;
                color: #0f172a;
                line-height: 1.4;
            }
            .ssp-pdf-doc-meta {
                font-size: 11.5px;
                color: #475569;
                display: flex;
                gap: 12px;
                flex-wrap: wrap;
            }
            .pdf-note-block {
                margin-bottom: 22px;
                padding-bottom: 16px;
                border-bottom: 1px solid #e2e8f0;
                height: auto !important;
                overflow: visible !important;
                break-inside: auto !important;
                page-break-inside: auto !important;
            }
            .pdf-note-block:last-child { border-bottom: none; margin-bottom: 0; }
            .pdf-note-head {
                display: flex;
                justify-content: space-between;
                align-items: baseline;
                gap: 10px;
                flex-wrap: wrap;
                margin-bottom: 10px;
                break-after: avoid;
                page-break-after: avoid;
            }
            .pdf-note-title {
                margin: 0;
                font-size: 17px;
                font-weight: 700;
                color: #1e3a8a;
            }
            .pdf-note-tag {
                font-size: 11px;
                color: #334155;
                background: #f1f5f9;
                border: 1px solid #cbd5e1;
                border-radius: 999px;
                padding: 2px 10px;
                white-space: nowrap;
            }
            .pdf-note-body p { margin: 0 0 8px; }
            .pdf-note-body h1, .pdf-note-body h2, .pdf-note-body h3 {
                color: #0f172a;
                margin: 12px 0 6px;
                break-after: avoid;
                page-break-after: avoid;
            }
            .pdf-note-body img, .pdf-graph-card img {
                max-width: 100% !important;
                max-height: 235px !important;
                width: auto !important;
                height: auto !important;
                background: #ffffff !important;
                display: block;
                margin: 6px auto;
            }
            .pdf-graph-svg-wrap svg {
                max-width: 100% !important;
                max-height: 235px !important;
                height: auto !important;
                flex-shrink: 0;
                background: #ffffff !important;
                display: block;
                margin: 0 auto;
            }
            .pdf-graph-svg-wrap.is-resized svg {
                width: 100% !important;
                max-width: 100% !important;
                max-height: 245px !important;
                height: auto !important;
            }
            .pdf-graph-stage, .pdf-graph-card, .pdf-graphs-section {
                break-before: auto !important;
                page-break-before: auto !important;
            }
            .pdf-graphs-section::after {
                content: '';
                display: block;
                clear: both;
            }
            .pdf-note-body table {
                width: 100% !important;
                border-collapse: collapse;
                margin: 10px 0;
                break-inside: avoid;
                page-break-inside: avoid;
            }
            .pdf-note-body th, .pdf-note-body td {
                border: 1px solid #94a3b8;
                padding: 6px 8px;
                text-align: right;
            }
            .pdf-note-body tr { break-inside: avoid; page-break-inside: avoid; }
            .pdf-graph-card, .pdf-image-fallback-notice, .katex-formula-block, .note-callout {
                break-inside: avoid !important;
                page-break-inside: avoid !important;
            }
            .math-bidi-isolate, .pdf-graph-formula, .katex, .katex-formula-block, [data-latex] {
                unicode-bidi: isolate !important;
                direction: ltr !important;
            }
            .math-bidi-isolate { display: inline-block; padding: 0 2px; }
            .note-el-del-btn, .nt-grip, .ni-h, .ni-rot, .note-undo-bar, .graph-card-actions, .note-graph-float-bar, .note-graph-inline-editor, .note-graph-size-badge, .drag-ghost, .no-print, button {
                display: none !important;
            }
            .pdf-graph-card, .note-graph-card {
                pointer-events: none !important;
                user-select: text !important;
                -webkit-touch-callout: default !important;
            }
            .pdf-page-break {
                break-before: page;
                page-break-before: always;
            }
        </style>`;
    }

    function injectGraphsInlineInBodyHtml(bodyHtml, graphs) {
        let html = String(bodyHtml || '');
        const list = Array.isArray(graphs) ? graphs.filter(Boolean) : [];
        if (!list.length) return { html, remainingHtml: '' };

        const remaining = [];
        for (const g of list) {
            const gid = String(g.id || '');
            // 1. Skip attachments already rendered inline inside the note DOM
            if (gid && (html.includes(`data-graph-id="${gid}"`) || html.includes(`data-graph-id='${gid}'`))) {
                continue;
            }
            const cardHtml = buildGraphCardHtmlForPdf(g);
            if (!cardHtml) continue;

            // 2. Replace explicit [[GRAPH:id]] token in exact DOM order
            if (gid && html.includes(`[[GRAPH:${gid}]]`)) {
                html = html.replace(`[[GRAPH:${gid}]]`, cardHtml);
                continue;
            }

            // 3. Place inside owning exercise section (before next exercise heading) if exercise blocks exist
            const exHeadingRe = /<(h[1-4]|p|div|section)\b[^>]*>\s*(?:<strong>)?\s*(?:التمرين|تمرين|السؤال|المسألة|الوضعية|الجزء|Exercise|Ex\.?)\s*(?:الأول|الاول|الثاني|الثالث|الرابع|الخامس|السادس|[\d\u0660-\u0669]+|[أبجدهـ]|[IVX]+)?[\s\S]*?<\/\1>/gi;
            const matches = [];
            let m;
            while ((m = exHeadingRe.exec(html)) !== null) {
                matches.push({ start: m.index, end: m.index + m[0].length, text: m[0].replace(/<[^>]+>/g, ' ') });
            }
            if (matches.length) {
                const gLabel = `${g.title || ''} ${g.formula || ''} ${g.exerciseTitle || ''}`;
                let targetIdx = -1;
                const symMatch = gLabel.match(/\(\s*C\s*_?\s*([A-Za-z0-9])\s*\)|\b([fgh])\s*\(\s*x\s*\)/i);
                const symChar = symMatch ? (symMatch[1] || symMatch[2] || '').toLowerCase() : '';
                if (symChar) {
                    targetIdx = matches.findIndex((ex, idx) => {
                        const segEnd = idx + 1 < matches.length ? matches[idx + 1].start : html.length;
                        const segText = html.slice(ex.start, segEnd).replace(/<[^>]+>/g, ' ');
                        return new RegExp(`\\(\\s*C\\s*_?\\s*${symChar}\\s*\\)|\\b${symChar}\\s*\\(\\s*x\\s*\\)`, 'i').test(segText);
                    });
                }
                if (targetIdx === -1) {
                    targetIdx = Math.min(remaining.length, matches.length - 1);
                }
                const insertPos = targetIdx + 1 < matches.length ? matches[targetIdx + 1].start : html.length;
                html = html.slice(0, insertPos) + cardHtml + html.slice(insertPos);
                continue;
            }

            remaining.push(cardHtml);
        }

        return { html, remainingHtml: remaining.join('') };
    }

    function buildPdfDocumentMarkup(notesInput, opts) {
        const options = opts || {};
        const list = (Array.isArray(notesInput) ? notesInput : [notesInput])
            .filter(Boolean)
            .map(normalizeNoteRecord);
        const isMulti = list.length > 1;
        const docTitle = String(options.title || (isMulti ? 'مجموعة ملاحظات مرساة طالب' : (list[0]?.title || 'مستند الطالب'))).trim();
        const exportDate = new Date(Number(options.exportedAt) || Date.now()).toLocaleString('ar-DZ', {
            dateStyle: 'long',
            timeStyle: 'short'
        });
        const totalGraphs = list.reduce((sum, n) => sum + getGraphAttachments(n).length, 0);

        const sectionsHtml = list.map((note, idx) => {
            const cleanedBody = stripEditorUiChromeHtml(
                note.htmlContent && note.htmlContent.trim()
                    ? note.htmlContent
                    : (note.content ? note.content.split('\n').map(l => l.trim() ? `<p>${escapeHtml(l)}</p>` : '<p><br></p>').join('') : '')
            );
            const isolatedBody = wrapMathBidiHtml(cleanedBody);
            const graphs = getGraphAttachments(note);
            const injected = injectGraphsInlineInBodyHtml(isolatedBody, graphs);
            const bodyWithGraphs = injected.html + (injected.remainingHtml || '');
            const pageBreakClass = (isMulti && idx > 0 && options.pageBreakBetweenNotes) ? ' pdf-page-break' : '';

            return `<article class="pdf-note-block${pageBreakClass}" dir="rtl">
                ${isMulti ? `<div class="pdf-note-head">
                    <h2 class="pdf-note-title">${idx + 1}. ${escapeHtml(note.title || 'مستند بدون عنوان')}</h2>
                    <span class="pdf-note-tag">${escapeHtml(note.tag || '📌 عام')}</span>
                </div>` : ''}
                <div class="pdf-note-body" dir="rtl">${bodyWithGraphs || (!graphs.length ? '<p style="color:#64748b;">(ملاحظة فارغة)</p>' : '')}</div>
            </article>`;
        }).join('');

        return `${buildPdfStylesBlock()}
        <div class="ssp-pdf-root" dir="rtl" lang="ar">
            <header class="ssp-pdf-doc-header">
                <h1 class="ssp-pdf-doc-title">${escapeHtml(docTitle)}</h1>
                <div class="ssp-pdf-doc-meta">
                    <span>📚 مرساة طالب</span>
                    <span>📅 ${escapeHtml(exportDate)}</span>
                    ${isMulti ? `<span>📄 عدد الملاحظات: ${list.length}</span>` : ''}
                    ${totalGraphs ? `<span>📈 عدد المنحنيات: ${totalGraphs}</span>` : ''}
                </div>
            </header>
            <main>${sectionsHtml}</main>
        </div>`;
    }

    return {
        MAX_GRAPH_WIDTH,
        DEFAULT_JPEG_QUALITY,
        DEFAULT_MAX_DATA_URL_BYTES,
        MAX_LOCAL_IMAGE_DATA_URL_BYTES,
        ARABIC_FONT_STACK,
        PX_PER_CM,
        PRINTABLE_A4_WIDTH_PX,
        MAX_PDF_PLOT_WIDTH_CM,
        MAX_PDF_PLOT_HEIGHT_CM,
        DEFAULT_PLOT_COLS_CM,
        DEFAULT_PLOT_ROWS_CM,
        DEFAULT_X_AXIS,
        DEFAULT_Y_AXIS,
        DEFAULT_GRAPH_ALIGN,
        DEFAULT_GRAPH_DISPLAY_MODE,
        DEFAULT_GRAPH_FLOW,
        MIN_GRAPH_WIDTH_PCT,
        MAX_GRAPH_WIDTH_PCT,
        escapeHtml,
        parseLocaleFloat,
        formatScaleNumber,
        normalizeAxisConfig,
        formatAxisTitle,
        formatScaleValue,
        formatScaleLegend,
        normalizeGraphAlign,
        normalizeGraphDisplayMode,
        normalizeGraphFlow,
        normalizeGraphWidthPercent,
        normalizeGraphWidthCm,
        normalizeGraphOrder,
        sortGraphsByOrder,
        normalizeGraphLeftPct,
        normalizeGraphTopPx,
        getGraphAlignMarginCss,
        normalizePoints,
        computeGraphResultSummary,
        sanitizeSvgMarkup,
        svgToDataUrl,
        generateVectorGraphSvg,
        computeScaledDimensions,
        estimateDataUrlBytes,
        formatFileBytes,
        isValidPersistableImageSrc,
        resolveDisplayImageSrc,
        buildGraphNotePayload,
        normalizeAttachment,
        normalizeNoteRecord,
        getGraphAttachments,
        getNoteAttachmentSummary,
        captureCanvasWithWhiteBg,
        captureSvgWithWhiteBg,
        captureGraphVisual,
        isolatePlainTextMath,
        wrapMathBidiHtml,
        waitForArabicFonts,
        waitForImagesDecoded,
        buildGraphCardHtmlForPdf,
        stripEditorUiChromeHtml,
        buildPdfDocumentMarkup
    };
});
