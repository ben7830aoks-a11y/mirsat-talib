/* ==========================================================================
   note-editor-utils.js
   Pure selection, handle resizing, bounds clamping, and rotation math helpers
   shared between note-editor-v2.js and node:test unit tests.
   ========================================================================== */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    if (root && typeof root === 'object') {
        root.NoteEditorUtils = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const ALL_RESIZE_HANDLES = ['tl', 'tm', 'tr', 'ml', 'mr', 'bl', 'bm', 'br'];
    const CORNER_HANDLES = ['tl', 'tr', 'bl', 'br'];
    const EDGE_H_HANDLES = ['ml', 'mr'];
    const EDGE_V_HANDLES = ['tm', 'bm'];

    function clampNum(min, max, val) {
        const lo = Number.isFinite(min) ? min : 0;
        const hi = Number.isFinite(max) ? Math.max(lo, max) : lo;
        const num = Number.isFinite(val) ? val : lo;
        return Math.min(hi, Math.max(lo, num));
    }

    function getHandleMode(handle) {
        const h = String(handle || '').toLowerCase();
        if (EDGE_H_HANDLES.includes(h)) return 'width';
        if (EDGE_V_HANDLES.includes(h)) return 'height';
        return 'corner';
    }

    function computeBoxResize(params) {
        const p = params || {};
        const handle = String(p.handle || 'br').toLowerCase();
        const mode = getHandleMode(handle);
        const editorW = Math.max(120, Number(p.editorW) || 300);
        const startW = Math.max(24, Number(p.startW) || editorW * 0.5);
        const startH = Math.max(24, Number(p.startH) || 120);
        const dx = Number(p.dx) || 0;
        const dy = Number(p.dy) || 0;
        const minPct = Number.isFinite(p.minPct) ? p.minPct : 15;
        const maxPct = Number.isFinite(p.maxPct) ? p.maxPct : 100;
        const minH = Number.isFinite(p.minH) ? p.minH : 44;
        const maxH = Number.isFinite(p.maxH) ? p.maxH : 900;
        const aspectRatio = Number.isFinite(p.aspectRatio) && p.aspectRatio > 0 ? p.aspectRatio : (startW / startH);

        if (mode === 'width') {
            const signX = handle === 'mr' ? 1 : -1;
            const rawPct = ((startW + signX * dx) / editorW) * 100;
            const widthPct = Math.round(clampNum(minPct, maxPct, rawPct) * 10) / 10;
            return { mode, widthPct, heightPx: undefined };
        }

        if (mode === 'height') {
            const signY = handle === 'bm' ? 1 : -1;
            const heightPx = Math.round(clampNum(minH, maxH, startH + signY * dy));
            return { mode, widthPct: undefined, heightPx };
        }

        const signX = (handle === 'tr' || handle === 'br') ? 1 : -1;
        const signY = (handle === 'bl' || handle === 'br') ? 1 : -1;
        const primaryDeltaX = signX * dx;
        const projectedDeltaY = signY * dy * aspectRatio;
        const deltaW = Math.abs(dx) >= Math.abs(dy) ? primaryDeltaX : projectedDeltaY;
        const rawPct = ((startW + deltaW) / editorW) * 100;
        const widthPct = Math.round(clampNum(minPct, maxPct, rawPct) * 10) / 10;
        return { mode, widthPct, heightPx: null };
    }

    function computeRotationAngleDeg(center, pointer, snapThreshold) {
        if (!center || !pointer) return 0;
        const cx = Number(center.x) || 0;
        const cy = Number(center.y) || 0;
        const px = Number(pointer.x) || 0;
        const py = Number(pointer.y) || 0;
        let deg = (Math.atan2(py - cy, px - cx) * 180) / Math.PI + 90;
        while (deg > 180) deg -= 360;
        while (deg < -180) deg += 360;

        const thresh = Number.isFinite(snapThreshold) ? snapThreshold : 4;
        const snapTargets = [0, 90, -90, 180, -180, 45, -45, 135, -135];
        for (let i = 0; i < snapTargets.length; i++) {
            const target = snapTargets[i];
            const dist = Math.abs(deg - target);
            const activeThresh = (target % 90 === 0) ? thresh : Math.max(0, thresh - 1);
            if (dist <= activeThresh) {
                deg = target === -180 ? 180 : target;
                break;
            }
        }
        return Math.round(deg);
    }

    function computeTableMinPct(cols, editorW, maxPct) {
        const safeCols = Math.max(1, Number(cols) || 1);
        const safeEditorW = Math.max(120, Number(editorW) || 300);
        const safeMax = Number.isFinite(maxPct) ? maxPct : 100;
        return Math.min(safeMax, Math.max(22, ((safeCols * 34) / safeEditorW) * 100));
    }

    function computeFreeDropPosition(params) {
        const p = params || {};
        const x = Number(p.clientX);
        const y = Number(p.clientY);
        const dx = Number(p.dx) || 0;
        const dy = Number(p.dy) || 0;
        const rect = p.containerRect || {};
        const left = Number(rect.left) || 0;
        const right = Number(rect.right) || (left + (Number(rect.width) || 600));
        const top = Number(rect.top) || 0;
        const bottom = Number(rect.bottom) || (top + (Number(rect.height) || 600));
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        if (x < left - 60 || x > right + 60 || y < top - 40 || y > bottom + 200) return null;

        const originX = left + (Number(p.clientLeft) || 0);
        const originY = top + (Number(p.clientTop) || 0);
        const pageW = Math.max(120, Number(p.clientWidth) || Number(rect.width) || (right - left));
        const leftPx = x - dx - originX;
        const topPxRaw = y - dy - originY + (Number(p.scrollTop) || 0);

        const minWidthPct = Number.isFinite(p.minWidthPct) ? p.minWidthPct : 15;
        const maxWidthPct = Number.isFinite(p.maxWidthPct) ? p.maxWidthPct : 100;
        const widthPct = Math.round(clampNum(minWidthPct, maxWidthPct, Number(p.widthPct) || 40) * 10) / 10;
        const maxLeft = Math.max(0, 100 - widthPct);
        const leftPct = Math.round(clampNum(0, maxLeft, (leftPx / pageW) * 100) * 100) / 100;
        const minTop = Number.isFinite(p.minTop) ? p.minTop : 0;
        const topPx = Math.max(minTop, Math.round(topPxRaw));

        return { widthPct, leftPct, topPx };
    }

    return {
        ALL_RESIZE_HANDLES,
        CORNER_HANDLES,
        EDGE_H_HANDLES,
        EDGE_V_HANDLES,
        clampNum,
        getHandleMode,
        computeBoxResize,
        computeRotationAngleDeg,
        computeTableMinPct,
        computeFreeDropPosition
    };
});
