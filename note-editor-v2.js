/* ==========================================================================
   note-editor-v2.js  (rewritten)
   Images and tables are placed as blocks in the note:
   - Insert: at the cursor's block (or the end). Never depends on execCommand.
   - Move: images by long-press; tables by their grip. A ghost follows the pointer,
     and the element is dropped between blocks under the pointer.
   - Resize: four corner handles for images and tables (aspect ratio kept).
   - Table size picker and table line colour (black by default).
   ========================================================================== */
(function () {
    const MAX_IMG_WIDTH = 1600;
    const LONG_PRESS_MS = 450;

    const ed = () => document.getElementById('wordRichEditor');
    const pageRef = () => document.getElementById('notePageSheet') || ed();
    const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const syncNote = () => { if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent(); };

    // ---------- selection tracking (the toolbar takes focus away from the editor) ----------
    let lastRange = null;
    document.addEventListener('selectionchange', () => {
        const sel = window.getSelection();
        const e = ed();
        if (sel && sel.rangeCount && e && e.contains(sel.getRangeAt(0).commonAncestorContainer)) {
            lastRange = sel.getRangeAt(0).cloneRange();
        }
    });

    // The direct child of the editor that contains a node (the block to insert next to).
    function topBlock(node) {
        const e = ed();
        let cur = node.nodeType === 1 ? node : node.parentElement;
        while (cur && cur.parentElement && cur.parentElement !== e) cur = cur.parentElement;
        return cur && cur.parentElement === e ? cur : null;
    }

    function spacerAfter(node) {
        const next = node.nextElementSibling;
        if (next && next.tagName === 'P' && !next.textContent.trim()) return next;
        const p = document.createElement('p');
        p.innerHTML = '<br>';
        node.after(p);
        return p;
    }

    // Insert a block at the cursor (or at the end), then put the cursor after it.
    function insertBlock(node) {
        const e = ed();
        if (!e) return;
        const block = lastRange && e.contains(lastRange.startContainer) ? topBlock(lastRange.startContainer) : null;
        if (block) block.after(node); else e.appendChild(node);
        const sp = spacerAfter(node);
        lastRange = document.createRange();
        lastRange.setStart(sp, 0);
        lastRange.collapse(true);
        syncNote();
    }

    // ---------- table size picker ----------
    let picker = null;
    let pickerAnchor = null;
    const closePicker = () => {
        if (picker) { picker.remove(); picker = null; }
        pickerAnchor = null;
    };

    function positionTablePicker(anchor) {
        if (!picker) return;
        const margin = 12;
        const vw = document.documentElement.clientWidth || window.innerWidth || 360;
        const vh = document.documentElement.clientHeight || window.innerHeight || 640;
        const rect = (anchor && anchor.getBoundingClientRect)
            ? anchor.getBoundingClientRect()
            : { top: 64, bottom: 64, left: vw / 2, right: vw / 2 };

        picker.style.position = 'fixed';
        picker.style.maxWidth = `calc(100vw - ${margin * 2}px)`;

        const pr = picker.getBoundingClientRect();
        const isMobile = vw <= 640;
        const isRtl = (document.documentElement.dir || getComputedStyle(picker).direction) === 'rtl';

        let left;
        if (isMobile) {
            left = Math.round((vw - pr.width) / 2);
        } else {
            left = isRtl ? (rect.right - pr.width) : rect.left;
        }
        left = Math.max(margin, Math.min(vw - pr.width - margin, left));

        let top = rect.bottom + 8;
        if (top + pr.height > vh - margin && rect.top - pr.height - 8 >= margin) {
            top = rect.top - pr.height - 8;
        }
        top = Math.max(margin, Math.min(Math.max(margin, vh - pr.height - margin), top));

        picker.style.left = Math.round(left) + 'px';
        picker.style.top = Math.round(top) + 'px';
        picker.style.right = 'auto';
    }

    const ALL_HANDLES = (typeof window !== 'undefined' && window.NoteEditorUtils && window.NoteEditorUtils.ALL_RESIZE_HANDLES)
        || ['tl', 'tm', 'tr', 'ml', 'mr', 'bl', 'bm', 'br'];
    const TRASH_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>';
    const ROTATE_ICON_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"></path><polyline points="21 3 21 9 15 9"></polyline></svg>';

    function makeDeleteBtn(kind) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'note-el-del-btn note-' + kind + '-del-btn';
        btn.contentEditable = 'false';
        btn.dataset.noteDel = kind;
        const label = kind === 'img' ? 'حذف الصورة' : 'حذف الجدول';
        btn.setAttribute('aria-label', label);
        btn.title = label;
        btn.innerHTML = TRASH_ICON_SVG;
        return btn;
    }

    function makeRotateBtn() {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ni-rot';
        btn.contentEditable = 'false';
        btn.setAttribute('aria-label', 'تدوير الصورة');
        btn.title = 'اسحب لتدوير الصورة (نقر مزدوج لإعادة الضبط)';
        btn.innerHTML = ROTATE_ICON_SVG;
        return btn;
    }

    function ensureHandlesOnBox(box, isImage) {
        if (!box) return;
        ALL_HANDLES.forEach((c) => {
            if (!box.querySelector('.ni-h.ni-' + c)) {
                const h = document.createElement('span');
                h.className = 'ni-h ni-' + c;
                h.contentEditable = 'false';
                h.dataset.corner = c;
                box.appendChild(h);
            }
        });
        if (isImage && !box.querySelector('.ni-rot')) {
            box.appendChild(makeRotateBtn());
        }
    }

    function tableWrapHtml(rows, cols) {
        const head = '<tr>' + Array.from({ length: cols }, (_, c) => `<th>عمود ${c + 1}</th>`).join('') + '</tr>';
        const body = Array.from({ length: rows - 1 }, () =>
            '<tr>' + Array.from({ length: cols }, () => '<td><br></td>').join('') + '</tr>').join('');
        return `<div class="note-table-wrap" data-w="100" style="width:100%;max-width:100%;box-sizing:border-box">`
            + `<span class="nt-grip" contenteditable="false" title="اسحب لنقل الجدول">⠿ نقل</span>`
            + `<button type="button" class="note-el-del-btn note-table-del-btn" contenteditable="false" data-note-del="table" aria-label="حذف الجدول" title="حذف الجدول">${TRASH_ICON_SVG}</button>`
            + `<table class="note-table" style="--tbl-line:#000000;width:100%;max-width:100%;table-layout:fixed"><thead>${head}</thead><tbody>${body}</tbody></table>`
            + ALL_HANDLES.map(c => `<span class="ni-h ni-${c}" contenteditable="false" data-corner="${c}"></span>`).join('')
            + `</div>`;
    }

    function insertTable(rows, cols) {
        const wrap = document.createElement('div');
        wrap.innerHTML = tableWrapHtml(rows, cols);
        insertBlock(wrap.firstElementChild);
    }

    function openTablePicker(anchor) {
        closePicker();
        pickerAnchor = anchor;
        picker = document.createElement('div');
        picker.className = 'note-table-picker';
        const label = document.createElement('div');
        label.className = 'ntp-label';
        label.textContent = 'اختر الحجم: 1 × 1';
        const grid = document.createElement('div');
        grid.className = 'ntp-grid';
        const N = 8;
        for (let r = 1; r <= N; r++) for (let c = 1; c <= N; c++) {
            const cell = document.createElement('span');
            cell.className = 'ntp-cell';
            cell.onmouseenter = () => {
                grid.querySelectorAll('.ntp-cell').forEach(x => x.classList.toggle('on', +x.dataset.r <= r && +x.dataset.c <= c));
                label.textContent = `اختر الحجم: ${r} × ${c}`;
            };
            cell.dataset.r = r; cell.dataset.c = c;
            cell.onclick = () => { closePicker(); insertTable(r, c); };
            grid.appendChild(cell);
        }
        const custom = document.createElement('div');
        custom.className = 'ntp-custom';
        custom.innerHTML = '<label>صفوف <input type="number" min="1" max="30" value="3"></label>'
            + '<label>أعمدة <input type="number" min="1" max="12" value="3"></label><button type="button">إدراج</button>';
        custom.querySelector('button').onclick = () => {
            const [rIn, cIn] = custom.querySelectorAll('input');
            const r = Math.min(30, Math.max(1, parseInt(rIn.value, 10) || 3));
            const c = Math.min(12, Math.max(1, parseInt(cIn.value, 10) || 3));
            closePicker();
            insertTable(r, c);
        };
        picker.append(label, grid, custom);
        document.body.appendChild(picker);
        positionTablePicker(anchor);
    }

    window.insertWordTable = function () {
        openTablePicker(document.querySelector('[onclick*="insertWordTable"]') || document.body);
    };
    window.addEventListener('resize', () => {
        if (picker) positionTablePicker(pickerAnchor);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && picker) closePicker();
    });
    document.addEventListener('pointerdown', (e) => {
        if (picker && !picker.contains(e.target) && !(e.target.closest && e.target.closest('[onclick*="insertWordTable"]'))) closePicker();
    });

    // ---------- images ----------
    function safeNoteImgSrc(raw) {
        const val = String(raw || '').trim();
        if (!val) return '';
        if (window.ImageServer && typeof window.ImageServer.resolveUrl === 'function') {
            return window.ImageServer.resolveUrl(val);
        }
        if (/^(im|img)_[a-zA-Z0-9_-]{8,40}$/.test(val)) return '/api/images/' + val;
        if (/^(im|img|vid)_/i.test(val)) return '';
        if (val.startsWith('/api/') || /^https?:\/\//i.test(val)) return val;
        if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(val)) return val;
        return '';
    }

    function makeFigure(src, alt) {
        const fig = document.createElement('figure');
        fig.className = 'note-img';
        fig.contentEditable = 'false';
        fig.dataset.w = '50';
        fig.style.width = '50%';
        const img = document.createElement('img');
        const safe = safeNoteImgSrc(src);
        img.alt = String(alt || '');
        img.draggable = false;
        img.loading = 'lazy';
        const markMissing = () => {
            fig.classList.add('is-broken');
            img.removeAttribute('src');
            if (!img.alt) img.alt = 'الصورة غير متوفرة حالياً';
        };
        if (safe) {
            if (window.ImageServer && typeof window.ImageServer.attachSafeImage === 'function') {
                window.ImageServer.attachSafeImage(img, safe, markMissing);
            } else {
                img.onerror = markMissing;
                img.src = safe;
            }
        } else {
            markMissing();
        }
        fig.appendChild(img);
        fig.appendChild(makeDeleteBtn('img'));
        ensureHandlesOnBox(fig, true);
        return fig;
    }

    async function fileToDataUrl(file) {
        const img = await new Promise((resolve, reject) => {
            const url = URL.createObjectURL(file);
            const i = new Image();
            i.onload = () => { URL.revokeObjectURL(url); resolve(i); };
            i.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
            i.src = url;
        });
        const scale = Math.min(1, MAX_IMG_WIDTH / img.naturalWidth);
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.9);
    }

    async function uploadAndInsertNoteImage(file) {
        if (!ed() || !file) return false;
        if (window.ImageServer && typeof window.ImageServer.uploadFile === 'function') {
            const up = await window.ImageServer.uploadFile(file, {
                scope: 'notes',
                maxDim: MAX_IMG_WIDTH,
                quality: 0.86,
                allowFallbackDataUrl: true
            });
            const src = up.fullUrl || up.url || up.previewSrc || '';
            if (!src) return false;
            insertBlock(makeFigure(src, file.name));
            return up.fromServer;
        }
        const dataUrl = await fileToDataUrl(file);
        insertBlock(makeFigure(dataUrl, file.name));
        return false;
    }

    window.handleNoteImageFilesSelected = async function (event) {
        const files = Array.from((event && event.target && event.target.files) || []).filter(f => f && f.type && f.type.startsWith('image/'));
        if (event && event.target) event.target.value = '';
        if (!ed() || !files.length) return;
        let uploadedCount = 0;
        let serverCount = 0;
        for (const f of files) {
            try {
                const onServer = await uploadAndInsertNoteImage(f);
                uploadedCount++;
                if (onServer) serverCount++;
            } catch (_) {}
        }
        if (uploadedCount && typeof showToast === 'function') {
            showToast(serverCount
                ? (uploadedCount === 1 ? 'تم رفع الصورة على الخادم وإدراجها في الملاحظة 🖼️' : `تم رفع وإدراج ${uploadedCount} صور على الخادم 🖼️`)
                : 'تمت إضافة الصورة في الملاحظة 🖼️');
        }
    };

    document.addEventListener('paste', async (e) => {
        const target = e.target;
        const editor = ed();
        if (!editor || !target || !editor.contains(target)) return;
        const items = e.clipboardData && e.clipboardData.items;
        if (!items) return;
        const imgFiles = [];
        for (let i = 0; i < items.length; i++) {
            if (items[i].type && items[i].type.startsWith('image/')) {
                const f = items[i].getAsFile();
                if (f) imgFiles.push(f);
            }
        }
        if (!imgFiles.length) return;
        e.preventDefault();
        for (const f of imgFiles) {
            try { await uploadAndInsertNoteImage(f); } catch (_) {}
        }
    });

    document.addEventListener('drop', async (e) => {
        const editor = ed();
        if (!editor || !e.target || !editor.contains(e.target)) return;
        const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []).filter(f => f && f.type && f.type.startsWith('image/'));
        if (!files.length) return;
        e.preventDefault();
        for (const f of files) {
            try { await uploadAndInsertNoteImage(f); } catch (_) {}
        }
    });

    // ---------- table line colour (black by default) ----------
    function tableAtSelection() {
        const n = lastRange && lastRange.commonAncestorContainer;
        const el = n && (n.nodeType === 1 ? n : n.parentElement);
        return el ? el.closest('table.note-table') : null;
    }
    function applyTableLineColor(color, all) {
        const e = ed();
        if (!e) return;
        const targets = all ? e.querySelectorAll('table.note-table') : [tableAtSelection()].filter(Boolean);
        if (!targets.length) {
            if (typeof showToast === 'function') showToast('ضع المؤشر داخل الجدول، أو اختر "كل الجداول"');
            return;
        }
        targets.forEach(t => t.style.setProperty('--tbl-line', color));
        syncNote();
    }
    function addTableColorControl() {
        const tableBtn = document.querySelector('[onclick*="insertWordTable"]');
        if (!tableBtn || document.getElementById('tableLineColorWrap')) return;
        const wrap = document.createElement('span');
        wrap.id = 'tableLineColorWrap';
        wrap.className = 'table-line-color-wrap';
        wrap.innerHTML = '<label title="لون خطوط الجدول">🎨 لون الجدول <input type="color" value="#000000"></label>'
            + '<button type="button" class="word-tool-btn">كل الجداول</button>';
        tableBtn.after(wrap);
        const input = wrap.querySelector('input[type="color"]');
        input.addEventListener('input', () => applyTableLineColor(input.value, false));
        wrap.querySelector('button').addEventListener('click', () => applyTableLineColor(input.value, true));
    }

    // ---------- selection, resize (8 handles), and rotation ----------
    const BLOCK_SELECTOR = '.note-img, .note-inserted-image-block, .note-table-wrap';
    const IMG_BLOCK_SELECTOR = '.note-img, .note-inserted-image-block';
    const GRAPH_BLOCK_SELECTOR = '.note-graph-card';

    function clearNoteSelection(opts) {
        const e0 = ed();
        if (e0) {
            e0.querySelectorAll('.is-selected, .is-image-selected').forEach((el) => {
                el.classList.remove('is-selected', 'is-image-selected');
            });
        }
        if (!(opts && opts.keepGraph) && typeof window.setSelectedGraphId === 'function') {
            window.setSelectedGraphId(null);
        }
    }
    window.clearNoteSelection = clearNoteSelection;

    function selectNoteBlock(box) {
        if (!box) return;
        if (box.matches(GRAPH_BLOCK_SELECTOR)) {
            clearNoteSelection({ keepGraph: true });
            const gid = box.getAttribute('data-graph-id');
            if (gid && typeof window.setSelectedGraphId === 'function') {
                window.setSelectedGraphId(gid);
            }
            return;
        }
        const e0 = ed();
        if (!e0 || !e0.contains(box)) return;
        if (typeof window.setSelectedGraphId === 'function') {
            window.setSelectedGraphId(null);
        }
        e0.querySelectorAll('.is-selected, .is-image-selected').forEach((el) => {
            if (el !== box) el.classList.remove('is-selected', 'is-image-selected');
        });
        box.classList.add('is-selected');
        if (box.matches(IMG_BLOCK_SELECTOR)) {
            box.classList.add('is-image-selected');
        }
    }

    function getGeometryUtils() {
        if (typeof window !== 'undefined' && window.NoteEditorUtils) return window.NoteEditorUtils;
        return {
            getHandleMode(h) {
                const k = String(h || '').toLowerCase();
                if (k === 'ml' || k === 'mr') return 'width';
                if (k === 'tm' || k === 'bm') return 'height';
                return 'corner';
            },
            computeTableMinPct(cols, edW, maxPct) {
                return Math.min(maxPct, Math.max(22, ((cols * 34) / Math.max(120, edW)) * 100));
            },
            computeBoxResize(p) {
                const mode = this.getHandleMode(p.handle);
                const clamp = (lo, hi, v) => Math.min(hi, Math.max(lo, v));
                if (mode === 'height') {
                    const signY = p.handle === 'bm' ? 1 : -1;
                    return { mode, heightPx: Math.round(clamp(p.minH, p.maxH, p.startH + signY * p.dy)) };
                }
                if (mode === 'width') {
                    const signX = p.handle === 'mr' ? 1 : -1;
                    return { mode, widthPct: Math.round(clamp(p.minPct, p.maxPct, ((p.startW + signX * p.dx) / p.editorW) * 100) * 10) / 10 };
                }
                const signX = (p.handle === 'tr' || p.handle === 'br') ? 1 : -1;
                const signY = (p.handle === 'bl' || p.handle === 'br') ? 1 : -1;
                const dw = Math.abs(p.dx) >= Math.abs(p.dy) ? signX * p.dx : signY * p.dy * (p.aspectRatio || 1);
                return { mode: 'corner', widthPct: Math.round(clamp(p.minPct, p.maxPct, ((p.startW + dw) / p.editorW) * 100) * 10) / 10, heightPx: null };
            },
            computeRotationAngleDeg(center, pointer, thresh = 4) {
                let deg = (Math.atan2(pointer.y - center.y, pointer.x - center.x) * 180) / Math.PI + 90;
                while (deg > 180) deg -= 360;
                while (deg < -180) deg += 360;
                for (const t of [0, 90, -90, 180, -180, 45, -45, 135, -135]) {
                    if (Math.abs(deg - t) <= (t % 90 === 0 ? thresh : Math.max(0, thresh - 1))) {
                        deg = t === -180 ? 180 : t;
                        break;
                    }
                }
                return Math.round(deg);
            }
        };
    }

    let resizing = null;
    let rotating = null;

    function beginResize(e, box, corner) {
        const edEl = ed();
        const utils = getGeometryUtils();
        const edW = (edEl && (edEl.clientWidth || edEl.getBoundingClientRect().width)) || 300;
        const isFree = box.classList.contains('is-free');
        const leftPct = isFree ? Math.max(0, parseFloat(box.style.left) || 0) : 0;
        const maxPct = isFree ? Math.max(20, 100 - leftPct) : 100;
        const isTable = box.classList.contains('note-table-wrap');
        const cols = isTable
            ? Math.max(1, box.querySelectorAll('tr:first-child th, tr:first-child td').length || 1)
            : 1;
        const minPct = isTable
            ? utils.computeTableMinPct(cols, edW, maxPct)
            : 15;
        const innerTarget = isTable ? box.querySelector('table') : box.querySelector('img');
        const targetRect = (innerTarget || box).getBoundingClientRect();
        const rect = box.getBoundingClientRect();
        resizing = {
            box,
            isTable,
            innerTarget,
            corner: String(corner || 'br').toLowerCase(),
            startX: e.clientX,
            startY: e.clientY,
            startW: rect.width,
            startH: targetRect.height || rect.height || 120,
            aspectRatio: (targetRect.height > 0 ? targetRect.width / targetRect.height : 1),
            edW,
            minPct,
            maxPct,
            minH: isTable ? 64 : 44,
            maxH: 900
        };
        e.preventDefault();
        e.stopPropagation();
    }

    function beginRotate(e, box) {
        const r = box.getBoundingClientRect();
        rotating = {
            box,
            centerX: r.left + r.width / 2,
            centerY: r.top + r.height / 2
        };
        e.preventDefault();
        e.stopPropagation();
    }

    // ---------- moving: ghost follows the pointer, drop freely on pageRef ----------
    let drag = null, pressTimer = null, pressEl = null, pressPointerId = null, pressX = 0, pressY = 0, pressLastX = 0, pressLastY = 0, pressTolerance = 8;

    function clearPressState() {
        clearTimeout(pressTimer);
        pressTimer = null;
        if (pressEl) pressEl.classList.remove('is-pressing');
        pressEl = null;
        pressPointerId = null;
    }

    function startDrag(e, el) {
        if (!el || !el.isConnected) return;
        if (document.body && document.body.classList && document.body.classList.contains('ssp-printing-pdf')) return;
        if (typeof window.isNoteGraphResizing === 'function' && window.isNoteGraphResizing()) return;
        const isGraph = el.classList.contains('note-graph-card');
        const r = el.getBoundingClientRect();
        const sheet = pageRef();
        const pageW = Math.max(160, (sheet && (sheet.clientWidth || sheet.getBoundingClientRect().width)) || r.width || 600);
        const startWidthPct = parseFloat(el.style.width) || Math.round(((r.width / pageW) * 100) * 10) / 10;

        const ghost = el.cloneNode(true);
        if (isGraph) {
            ghost.querySelectorAll('.note-graph-float-bar, .note-graph-inline-editor, .note-graph-size-badge, .ni-h, .nt-grip').forEach(node => node.remove());
            ghost.classList.remove('is-selected', 'drag-source', 'is-free', 'is-pressing');
        }
        ghost.classList.add('drag-ghost');
        ghost.style.position = 'fixed';
        ghost.style.width = r.width + 'px';
        ghost.style.left = r.left + 'px';
        ghost.style.top = r.top + 'px';
        ghost.style.margin = '0';
        document.body.appendChild(ghost);

        el.classList.remove('is-pressing');
        el.classList.add('drag-source', 'is-dragging');
        document.body.classList.add('is-dragging-note-el');

        drag = {
            el,
            ghost,
            isGraph,
            noteId: isGraph ? el.getAttribute('data-note-id') : null,
            graphId: isGraph ? el.getAttribute('data-graph-id') : null,
            pointerId: (e && e.pointerId !== undefined) ? e.pointerId : null,
            dx: (e ? e.clientX : r.left) - r.left,
            dy: (e ? e.clientY : r.top) - r.top,
            startWidthPct
        };
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
    }

    // Side-by-side placement: the element and a block share a row (flex).
    const isRow = (n) => n && n.classList && n.classList.contains('note-row');

    function placeBeside(el, target, side) {
        const e = ed();
        let row = isRow(target.parentElement) ? target.parentElement : null;
        if (!row) {
            row = document.createElement('div');
            row.className = 'note-row';
            target.before(row);
            row.appendChild(target);
        }
        el.style.width = '42%';
        el.dataset.w = '42';
        if (side === 'left') row.insertBefore(el, target); else row.appendChild(el);
        if (side === 'left' && el.nextElementSibling !== target) row.insertBefore(el, target);
        return row;
    }

    function tidyRow(row) {
        if (!row || !row.isConnected) return;
        const kids = [...row.children];
        if (kids.length === 1) row.replaceWith(kids[0]);
        else if (kids.length === 0) row.remove();
    }

    // Free placement: an image, table, or graph can be dropped anywhere inside the A4 page.
    // It is positioned absolutely: left in % of the page width, top in px.
    function finishDrag(x, y) {
        if (!drag) return;
        const { el, ghost, dx, dy, isGraph, noteId, graphId, startWidthPct } = drag;
        drag = null;
        ghost.remove();
        el.classList.remove('drag-source', 'is-dragging');
        document.body.classList.remove('is-dragging-note-el');

        const utils = getGeometryUtils();
        if (isGraph) {
            const sheet = pageRef();
            if (!sheet) return;
            const sr = sheet.getBoundingClientRect();
            const resolvedWidth = startWidthPct >= 99 ? 42 : startWidthPct;
            let dropPos = null;
            if (typeof utils.computeFreeDropPosition === 'function') {
                dropPos = utils.computeFreeDropPosition({
                    clientX: x,
                    clientY: y,
                    dx,
                    dy,
                    containerRect: sr,
                    clientLeft: sheet.clientLeft || 0,
                    clientTop: sheet.clientTop || 0,
                    clientWidth: sheet.clientWidth || sr.width,
                    scrollTop: sheet.scrollTop || 0,
                    widthPct: resolvedWidth,
                    minWidthPct: 25,
                    maxWidthPct: 100,
                    minTop: 0
                });
            } else if (!(x < sr.left - 60 || x > sr.right + 60 || y < sr.top - 40 || y > sr.bottom + 200)) {
                const originX = sr.left + (sheet.clientLeft || 0);
                const originY = sr.top + (sheet.clientTop || 0);
                const pageW = sheet.clientWidth || sr.width;
                const widthPct = Math.max(25, Math.min(100, resolvedWidth));
                const maxLeft = Math.max(0, 100 - widthPct);
                dropPos = {
                    widthPct,
                    leftPct: Math.max(0, Math.min(maxLeft, ((x - dx - originX) / pageW) * 100)),
                    topPx: Math.max(0, Math.round(y - dy - originY + (sheet.scrollTop || 0)))
                };
            }
            if (!dropPos) return;
            if (typeof window.updateNoteGraphLayout === 'function' && graphId) {
                window.updateNoteGraphLayout(noteId, graphId, {
                    free: true,
                    leftPct: dropPos.leftPct,
                    topPx: dropPos.topPx,
                    widthPercent: dropPos.widthPct
                });
            }
            return;
        }

        const e = ed();
        if (!e) return;
        const er = e.getBoundingClientRect();
        const rawWidthPct = (el.classList.contains('note-table-wrap') && parseFloat(el.style.width) >= 99)
            ? 42
            : (parseFloat(el.style.width) || 40);
        const minTop = el.classList.contains('note-table-wrap') ? 14 : 0;
        let dropPos = null;
        if (typeof utils.computeFreeDropPosition === 'function') {
            dropPos = utils.computeFreeDropPosition({
                clientX: x,
                clientY: y,
                dx,
                dy,
                containerRect: er,
                clientLeft: e.clientLeft,
                clientTop: e.clientTop,
                clientWidth: e.clientWidth,
                scrollTop: e.scrollTop,
                widthPct: rawWidthPct,
                minWidthPct: 15,
                maxWidthPct: 100,
                minTop
            });
        } else if (!(x < er.left - 60 || x > er.right + 60 || y < er.top - 40 || y > er.bottom + 200)) {
            const originX = er.left + e.clientLeft;
            const originY = er.top + e.clientTop;
            const pageW = e.clientWidth || er.width;
            const widthPct = Math.max(15, Math.min(100, rawWidthPct));
            const maxLeft = Math.max(0, 100 - widthPct);
            dropPos = {
                widthPct,
                leftPct: Math.max(0, Math.min(maxLeft, (x - dx - originX) / pageW * 100)),
                topPx: Math.max(minTop, Math.round(y - dy - originY + e.scrollTop))
            };
        }
        if (!dropPos) return; // outside: stay

        const oldParent = el.parentElement;
        el.remove();
        if (oldParent && isRow(oldParent)) tidyRow(oldParent);

        if (el.classList.contains('note-table-wrap')) {
            el.dataset.w = String(Math.round(dropPos.widthPct));
        }
        el.style.width = dropPos.widthPct.toFixed(1) + '%';
        el.style.maxWidth = '100%';
        el.classList.add('is-free');
        el.style.position = 'absolute';
        el.style.left = dropPos.leftPct.toFixed(2) + '%';
        el.style.top = dropPos.topPx + 'px';
        el.style.margin = '0';
        e.appendChild(el);
        syncNote();
    }

    // Double-click a free object to return it into the text flow (above or below a block).
    function toFlow(el) {
        const e = ed();
        const top = el.getBoundingClientRect().top;
        el.remove();
        el.classList.remove('is-free');
        el.style.position = '';
        el.style.left = '';
        el.style.top = '';
        el.style.margin = '';
        const before = [...e.children].find(k => {
            const kr = k.getBoundingClientRect();
            return top < kr.top + kr.height / 2;
        });
        if (before) before.before(el); else e.appendChild(el);
        spacerAfter(el);
        syncNote();
    }

    document.addEventListener('dblclick', (e) => {
        const el = e.target.closest && e.target.closest('.is-free');
        if (!el) return;
        if (el.classList.contains('note-graph-card')) {
            if (e.target.closest && e.target.closest('.note-graph-float-bar, .note-graph-inline-editor, .ni-h, .nt-grip')) return;
            const sheet = pageRef();
            if (sheet && sheet.contains(el) && typeof window.updateNoteGraphLayout === 'function') {
                e.preventDefault();
                e.stopPropagation();
                window.updateNoteGraphLayout(el.getAttribute('data-note-id'), el.getAttribute('data-graph-id'), {
                    free: false,
                    leftPct: null,
                    topPx: null
                });
            }
            return;
        }
        if (ed() && ed().contains(el)) toFlow(el);
    });

    // ---------- delete controls + Undo for images and tables ----------
    let deleteUndoTimer = null;
    let lastDeletedSnapshot = null;

    function showDeleteUndoBar(kindLabel) {
        const shell = document.querySelector('#subtab-notes .word-workspace-shell');
        if (!shell) return;
        let bar = document.getElementById('noteDeleteUndoBar');
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'noteDeleteUndoBar';
            bar.className = 'note-undo-bar hidden';
            bar.setAttribute('role', 'status');
            bar.setAttribute('aria-live', 'polite');
            shell.appendChild(bar);
        }
        bar.innerHTML = '';
        const msg = document.createElement('span');
        msg.textContent = `تم حذف ${kindLabel}`;
        const undoBtn = document.createElement('button');
        undoBtn.type = 'button';
        undoBtn.className = 'note-undo-btn';
        undoBtn.textContent = '↩️ تراجع';
        undoBtn.onclick = () => {
            const e0 = ed();
            if (e0 && lastDeletedSnapshot !== null) {
                e0.innerHTML = lastDeletedSnapshot;
                decorateNoteEditorBlocks();
                syncNote();
                if (typeof showToast === 'function') showToast(`تمت استعادة ${kindLabel} ↩️`);
            }
            lastDeletedSnapshot = null;
            clearTimeout(deleteUndoTimer);
            bar.classList.add('hidden');
        };
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.setAttribute('aria-label', 'إغلاق');
        closeBtn.textContent = '✕';
        closeBtn.style.cssText = 'background:transparent;border:none;color:#94a3b8;cursor:pointer;font-size:13px;padding:0 2px;';
        closeBtn.onclick = () => bar.classList.add('hidden');
        bar.append(msg, undoBtn, closeBtn);
        bar.classList.remove('hidden');
        clearTimeout(deleteUndoTimer);
        deleteUndoTimer = setTimeout(() => {
            bar.classList.add('hidden');
        }, 6500);
    }

    function deleteNoteBlock(boxEl, kind) {
        const e0 = ed();
        if (!e0 || !boxEl || !e0.contains(boxEl)) return;
        clearNoteSelection();
        lastDeletedSnapshot = e0.innerHTML;
        const oldParent = boxEl.parentElement;
        boxEl.remove();
        if (oldParent && isRow(oldParent)) tidyRow(oldParent);
        syncNote();
        showDeleteUndoBar(kind === 'img' ? 'الصورة' : 'الجدول');
    }

    function decorateNoteEditorBlocks() {
        const e0 = ed();
        if (!e0) return;

        // Ensure standalone tables get wrapped with grip + trash button + 8 handles
        Array.from(e0.querySelectorAll('table')).forEach((tbl) => {
            if (tbl.closest('.note-table-wrap')) return;
            const wrap = document.createElement('div');
            wrap.className = 'note-table-wrap';
            wrap.dataset.w = '100';
            wrap.style.cssText = 'width:100%;max-width:100%;box-sizing:border-box';
            const grip = document.createElement('span');
            grip.className = 'nt-grip';
            grip.contentEditable = 'false';
            grip.title = 'اسحب لنقل الجدول';
            grip.textContent = '⠿ نقل';
            tbl.classList.add('note-table');
            tbl.before(wrap);
            wrap.append(grip, makeDeleteBtn('table'), tbl);
            ensureHandlesOnBox(wrap, false);
        });

        e0.querySelectorAll('.note-table-wrap').forEach((wrap) => {
            let del = wrap.querySelector('.note-table-del-btn');
            if (!del) {
                const grip = wrap.querySelector('.nt-grip');
                del = makeDeleteBtn('table');
                if (grip) grip.after(del);
                else wrap.prepend(del);
            } else if (!del.querySelector('svg')) {
                del.innerHTML = TRASH_ICON_SVG;
                del.setAttribute('aria-label', 'حذف الجدول');
                del.title = 'حذف الجدول';
            }
            ensureHandlesOnBox(wrap, false);
        });

        // Ensure images (.note-img, .note-inserted-image-block, or standalone img) have trash button, 8 handles, and rotation handle
        Array.from(e0.querySelectorAll('img')).forEach((img) => {
            if (img.closest(IMG_BLOCK_SELECTOR)) return;
            const fig = document.createElement('figure');
            fig.className = 'note-img';
            fig.contentEditable = 'false';
            fig.dataset.w = '50';
            fig.style.width = '50%';
            img.before(fig);
            fig.appendChild(img);
        });

        e0.querySelectorAll(IMG_BLOCK_SELECTOR).forEach((fig) => {
            let del = fig.querySelector('.note-img-del-btn');
            if (!del) {
                fig.appendChild(makeDeleteBtn('img'));
            } else if (!del.querySelector('svg')) {
                del.innerHTML = TRASH_ICON_SVG;
                del.setAttribute('aria-label', 'حذف الصورة');
                del.title = 'حذف الصورة';
            }
            ensureHandlesOnBox(fig, true);
        });
    }
    window.decorateNoteEditorBlocks = decorateNoteEditorBlocks;

    // ---------- unified Pointer Events controller (images, tables, graphs) ----------
    function blurEditableIfFocused() {
        const active = document.activeElement;
        if (!active || active === document.body || active === document.documentElement) return;
        const tag = (active.tagName || '').toUpperCase();
        if (active.id === 'wordRichEditor' || active.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
            if (!active.closest || !active.closest('.note-graph-inline-editor')) {
                try { active.blur(); } catch (_) {}
            }
        }
    }

    function cancelActiveDrag() {
        clearPressState();
        if (drag) {
            if (drag.ghost) drag.ghost.remove();
            if (drag.el) drag.el.classList.remove('drag-source', 'is-dragging');
            drag = null;
        }
        document.body.classList.remove('is-dragging-note-el');
    }
    window.cancelActiveNoteDrag = cancelActiveDrag;

    function onPointerDown(e) {
        if (document.body && document.body.classList && document.body.classList.contains('ssp-printing-pdf')) {
            cancelActiveDrag();
            clearNoteSelection();
            return;
        }
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        const sheet = pageRef();
        const e0 = ed();
        if (!sheet && !e0) return;
        const container = sheet || e0;

        if (!container.contains(e.target)) {
            if (!(e.target.closest && e.target.closest('#noteDeleteUndoBar'))) {
                clearPressState();
                clearNoteSelection();
            }
            return;
        }

        const graphCardFromTool = e.target.closest && e.target.closest('.note-graph-float-bar, .note-graph-inline-editor');
        if (graphCardFromTool) {
            const gCard = graphCardFromTool.closest(GRAPH_BLOCK_SELECTOR);
            if (gCard) selectNoteBlock(gCard);
            return;
        }

        const delBtn = e.target.closest && e.target.closest('.note-el-del-btn');
        if (delBtn) {
            e.preventDefault();
            e.stopPropagation();
            return;
        }

        const rotHandle = e.target.closest && e.target.closest('.ni-rot');
        if (rotHandle) {
            const box = rotHandle.closest(IMG_BLOCK_SELECTOR);
            if (box) {
                selectNoteBlock(box);
                beginRotate(e, box);
            }
            return;
        }

        const handle = e.target.closest && e.target.closest('.ni-h');
        if (handle) {
            if (handle.closest(GRAPH_BLOCK_SELECTOR)) return;
            const box = handle.closest(BLOCK_SELECTOR);
            if (box) {
                selectNoteBlock(box);
                beginResize(e, box, handle.dataset.corner);
            }
            return;
        }

        const grip = e.target.closest && e.target.closest('.nt-grip');
        if (grip) {
            const dragBox = grip.closest('.note-table-wrap, .note-graph-card');
            if (dragBox) {
                blurEditableIfFocused();
                clearPressState();
                selectNoteBlock(dragBox);
                startDrag(e, dragBox);
            }
            return;
        }

        const pressTarget = e.target.closest && e.target.closest('.note-img, .note-inserted-image-block, .note-graph-card');
        if (pressTarget) {
            blurEditableIfFocused();
            selectNoteBlock(pressTarget);
            clearPressState();
            pressEl = pressTarget;
            pressPointerId = e.pointerId;
            pressX = e.clientX;
            pressY = e.clientY;
            pressLastX = e.clientX;
            pressLastY = e.clientY;
            pressTolerance = (e.pointerType === 'touch' || e.pointerType === 'pen') ? 12 : 8;
            pressTarget.classList.add('is-pressing');
            const pType = e.pointerType;
            const pId = e.pointerId;
            pressTimer = setTimeout(() => {
                if (pressEl !== pressTarget) return;
                clearPressState();
                startDrag({ pointerId: pId, pointerType: pType, clientX: pressLastX, clientY: pressLastY }, pressTarget);
            }, LONG_PRESS_MS);
            return;
        }

        const tableWrap = e.target.closest && e.target.closest('.note-table-wrap');
        if (tableWrap) {
            selectNoteBlock(tableWrap);
            return;
        }

        // Clicked/tapped inside editor text/whitespace outside any block -> deselect immediately
        clearPressState();
        clearNoteSelection();
    }

    document.addEventListener('pointerdown', onPointerDown);

    document.addEventListener('dblclick', (e) => {
        const e0 = ed();
        if (!e0 || !e0.contains(e.target)) return;
        const rotHandle = e.target.closest && e.target.closest('.ni-rot');
        if (rotHandle) {
            const box = rotHandle.closest(IMG_BLOCK_SELECTOR);
            if (box) {
                box.dataset.rot = '0';
                box.style.transform = '';
                syncNote();
            }
            return;
        }
        const vHandle = e.target.closest && e.target.closest('.ni-h.ni-tm, .ni-h.ni-bm');
        if (vHandle) {
            const box = vHandle.closest(BLOCK_SELECTOR);
            if (box) {
                const target = box.querySelector(box.classList.contains('note-table-wrap') ? 'table' : 'img');
                if (target) {
                    target.style.height = '';
                    target.style.objectFit = '';
                }
                syncNote();
            }
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            cancelActiveDrag();
            clearNoteSelection();
        }
    });

    document.addEventListener('click', (e) => {
        const e0 = ed();
        if (!e0 || !e0.contains(e.target)) return;
        const delBtn = e.target.closest && e.target.closest('.note-el-del-btn');
        if (!delBtn) return;
        e.preventDefault();
        e.stopPropagation();
        const box = delBtn.closest(BLOCK_SELECTOR);
        const kind = delBtn.dataset.noteDel === 'table' || (box && box.classList.contains('note-table-wrap')) ? 'table' : 'img';
        deleteNoteBlock(box, kind);
    });

    function onPointerMove(e) {
        if (resizing) {
            const { box, isTable, innerTarget, corner, startX, startY, startW, startH, aspectRatio, edW, minPct, maxPct, minH, maxH } = resizing;
            const res = getGeometryUtils().computeBoxResize({
                handle: corner,
                dx: e.clientX - startX,
                dy: e.clientY - startY,
                startW,
                startH,
                editorW: edW,
                minPct,
                maxPct,
                minH,
                maxH,
                aspectRatio
            });
            if (typeof res.widthPct === 'number') {
                box.style.width = res.widthPct.toFixed(1) + '%';
                box.style.maxWidth = '100%';
                box.dataset.w = Math.round(res.widthPct);
                if (!isTable && box.classList.contains('note-inserted-image-block') && innerTarget) {
                    innerTarget.style.width = '100%';
                }
            }
            if (res.heightPx === null && !isTable && innerTarget) {
                innerTarget.style.height = 'auto';
                innerTarget.style.objectFit = '';
            } else if (typeof res.heightPx === 'number' && innerTarget) {
                innerTarget.style.height = res.heightPx + 'px';
                if (!isTable) innerTarget.style.objectFit = 'fill';
            }
            return;
        }
        if (rotating) {
            const deg = getGeometryUtils().computeRotationAngleDeg(
                { x: rotating.centerX, y: rotating.centerY },
                { x: e.clientX, y: e.clientY },
                4
            );
            rotating.box.dataset.rot = String(deg);
            rotating.box.style.transform = deg === 0 ? '' : `rotate(${deg}deg)`;
            return;
        }
        if (drag) {
            if (drag.pointerId != null && e.pointerId != null && e.pointerId !== drag.pointerId) return;
            drag.ghost.style.left = (e.clientX - drag.dx) + 'px';
            drag.ghost.style.top = (e.clientY - drag.dy) + 'px';
            return;
        }
        if (pressEl) {
            if (pressPointerId != null && e.pointerId != null && e.pointerId !== pressPointerId) return;
            pressLastX = e.clientX;
            pressLastY = e.clientY;
            if (Math.hypot(e.clientX - pressX, e.clientY - pressY) > pressTolerance) {
                clearPressState();
            }
        }
    }

    function onTouchMove(e) {
        if (!drag && !resizing && !rotating) return;
        if (e.cancelable) e.preventDefault();
        if (drag && e.touches && e.touches[0]) {
            drag.ghost.style.left = (e.touches[0].clientX - drag.dx) + 'px';
            drag.ghost.style.top = (e.touches[0].clientY - drag.dy) + 'px';
        }
    }

    function onPointerUp(e) {
        if (pressEl && (pressPointerId == null || e.pointerId == null || e.pointerId === pressPointerId)) {
            clearPressState();
        }
        if (resizing) { resizing = null; syncNote(); return; }
        if (rotating) { rotating = null; syncNote(); return; }
        if (drag) {
            if (drag.pointerId != null && e.pointerId != null && e.pointerId !== drag.pointerId) return;
            finishDrag(e.clientX, e.clientY);
        }
    }

    function onPointerCancel(e) {
        if (pressEl && (pressPointerId == null || !e || e.pointerId == null || e.pointerId === pressPointerId)) {
            clearPressState();
        }
        if (resizing || rotating) {
            resizing = null;
            rotating = null;
        }
        if (drag && (!e || drag.pointerId == null || e.pointerId == null || e.pointerId === drag.pointerId)) {
            cancelActiveDrag();
        }
    }

    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerCancel);

    document.addEventListener('focusin', (e) => {
        const t = e.target;
        if (!t) return;
        const tag = (t.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.id === 'wordRichEditor') {
            cancelActiveDrag();
        }
    });

    document.addEventListener('dragstart', (e) => {
        if (e.target && e.target.closest && e.target.closest('.note-img, .note-table-wrap, .note-graph-card')) {
            e.preventDefault();
        }
    });

    document.addEventListener('contextmenu', (e) => {
        if (e.target && e.target.closest && e.target.closest('.note-graph-inline-editor input, .note-graph-inline-editor textarea')) return;
        if (e.target && e.target.closest && e.target.closest('.note-img, .nt-grip, .note-graph-card')) {
            e.preventDefault();
        }
    });

    // Remove stray handles left by older versions of the editor and ensure selection/delete controls stay attached.
    let decorateQueued = false;
    new MutationObserver(() => {
        document.querySelectorAll('.img-side-resize-handle').forEach(h => h.remove());
        if (!decorateQueued) {
            decorateQueued = true;
            requestAnimationFrame(() => {
                decorateQueued = false;
                decorateNoteEditorBlocks();
            });
        }
    }).observe(document.body, { childList: true, subtree: true });

    decorateNoteEditorBlocks();
    addTableColorControl();
})();
