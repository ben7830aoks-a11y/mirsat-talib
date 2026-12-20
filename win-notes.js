        /* ==================== دفتر الملاحظات (Word Studio Engine) ==================== */
        let wordZoomPercent = 100;
        let isWordFullscreen = false;
        let wordAutoSaveTimer = null;
        let selectedGraphId = null;
        let activeGraphResize = null;

        function getGraphPageRef() {
            return document.getElementById('notePageSheet') || document.getElementById('noteGraphAttachments');
        }
        window.isNoteGraphResizing = function () {
            return Boolean(activeGraphResize);
        };

        function getEditorElement() {
            return document.getElementById('wordRichEditor');
        }

        function getEditorPlainText() {
            const el = getEditorElement();
            if (!el) return '';
            return (el.innerText || el.textContent || '').replace(/\u00A0/g, ' ').trim();
        }

        function getEditorHtmlContent() {
            const el = getEditorElement();
            if (!el) return '';
            const clone = el.cloneNode(true);
            clone.querySelectorAll('img[data-orig-src]').forEach((img) => {
                const orig = img.getAttribute('data-orig-src');
                if (orig) img.setAttribute('src', orig);
            });
            return clone.innerHTML;
        }

        const NOTE_SNAP_KEY = 'ssp_note_snapshots_v1';

        function syncCheckboxDomState(rootEl) {
            if (!rootEl) return;
            rootEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
                if (cb.checked) cb.setAttribute('checked', 'checked');
                else cb.removeAttribute('checked');
                const row = cb.closest('.note-check-row, label');
                if (row) row.classList.toggle('note-check-done', !!cb.checked);
            });
        }

        function bindEditorInteractiveListeners() {
            const el = getEditorElement();
            if (!el || el.dataset.notesV2Bound === '1') return;
            el.dataset.notesV2Bound = '1';
            el.addEventListener('change', (ev) => {
                if (ev.target && ev.target.type === 'checkbox') {
                    syncCheckboxDomState(el);
                    updateCurrentNoteContent();
                }
            });
        }

        function setEditorContentFromNote(note) {
            const el = getEditorElement();
            if (!el) return;
            bindEditorInteractiveListeners();
            if (note.htmlContent && note.htmlContent.trim()) {
                const cleanHtml = (window.Platform && typeof window.Platform.sanitize === 'function')
                    ? window.Platform.sanitize(note.htmlContent)
                    : note.htmlContent;
                el.innerHTML = cleanHtml;
            } else if (note.content && note.content.trim()) {
                el.innerHTML = note.content
                    .split('\n')
                    .map(line => line.trim() ? `<p>${escapeHtml(line)}</p>` : '<p><br></p>')
                    .join('');
            } else {
                el.innerHTML = '';
            }
            el.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
                cb.checked = cb.hasAttribute('checked');
            });
            syncCheckboxDomState(el);
            el.querySelectorAll('img').forEach((img) => {
                const targetSrc = img.getAttribute('data-orig-src') || img.getAttribute('src') || '';
                if (window.ImageServer && typeof window.ImageServer.extractMediaIdFromUrl === 'function' && window.ImageServer.extractMediaIdFromUrl(targetSrc)) {
                    window.ImageServer.attachSafeImage(img, targetSrc, () => {
                        const fig = img.closest('figure');
                        if (fig) fig.classList.add('is-broken');
                    });
                }
            });
            el.querySelectorAll('.is-selected, .is-image-selected').forEach((item) => {
                item.classList.remove('is-selected', 'is-image-selected');
            });
            if (typeof window.decorateNoteEditorBlocks === 'function') {
                window.decorateNoteEditorBlocks();
            }
        }

        function normalizeNoteWithUtils(raw) {
            if (window.NoteGraphPdfUtils && typeof window.NoteGraphPdfUtils.normalizeNoteRecord === 'function') {
                return window.NoteGraphPdfUtils.normalizeNoteRecord(raw);
            }
            const n = raw || {};
            return {
                ...n,
                tag: n.tag || '📌 عام',
                htmlContent: n.htmlContent || '',
                attachments: Array.isArray(n.attachments) ? n.attachments : [],
                pinned: Boolean(n.pinned),
                updatedAt: n.updatedAt || n.id || Date.now()
            };
        }

        function initNotes() {
            let saved = null;
            try { saved = JSON.parse(localStorage.getItem('smartStudentNotes') || 'null'); } catch (_) { saved = null; }
            if (Array.isArray(saved) && saved.length > 0) {
                notesList = saved.map(normalizeNoteWithUtils);
            } else {
                notesList = [normalizeNoteWithUtils({
                    id: Date.now(),
                    title: 'ملاحظة البحث الأولى',
                    tag: '🧠 بحث معركة',
                    pinned: false,
                    updatedAt: Date.now(),
                    attachments: [],
                    content: 'أفضل هيكلة مشروع ويب تعليمي تعتمد على تقسيم الواجهة إلى وحدات واضحة وسهلة الاختبار.\nيمكنني توسيع هذا التحليل أثناء مناظرة الذكاء الاصطناعي.',
                    htmlContent: '<h2>ملاحظة البحث الأولى</h2><p>أفضل هيكلة مشروع ويب تعليمي تعتمد على تقسيم الواجهة إلى وحدات واضحة وسهلة الاختبار.</p><p>يمكنني توسيع هذا التحليل أثناء مناظرة الذكاء الاصطناعي.</p>'
                })];
                saveNotesToStorage();
            }
            activeNoteId = notesList[0].id;
            const savedTheme = localStorage.getItem('smartStudentNotePaperTheme');
            if (savedTheme) notePaperTheme = savedTheme;
            applyNotePaperTheme();
            loadNoteIntoEditor(notesList[0]);
            if (noteViewMode === 'preview') renderFormattedNotePreview();
            updateNoteStats();
        }

        function saveNotesToStorage() {
            let ok = true;
            let quotaError = false;
            try {
                localStorage.setItem('smartStudentNotes', JSON.stringify(notesList));
            } catch (err) {
                ok = false;
                quotaError = Boolean(err && (err.name === 'QuotaExceededError' || err.code === 22));
                console.warn('[win-notes] saveNotesToStorage failed:', err);
            }
            const badge = document.getElementById('wordAutoSaveIndicator');
            if (badge) {
                if (ok) {
                    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                    badge.textContent = `✓ محفوظ تلقائياً (${nowTime})`;
                    badge.style.color = '';
                } else {
                    badge.textContent = quotaError ? '⚠️ مساحة التخزين ممتلئة' : '⚠️ تعذر الحفظ المحلي';
                    badge.style.color = '#dc2626';
                }
            }
            return { ok, quotaError };
        }

        function setSelectedGraphId(graphId) {
            selectedGraphId = graphId ? String(graphId) : null;
            if (selectedGraphId && typeof window.clearNoteSelection === 'function') {
                window.clearNoteSelection({ keepGraph: true });
            }
            const container = document.getElementById('noteGraphAttachments');
            if (!container) return;
            container.querySelectorAll('.note-graph-card').forEach((card) => {
                const isMatch = Boolean(selectedGraphId && String(card.getAttribute('data-graph-id')) === selectedGraphId);
                card.classList.toggle('is-selected', isMatch);
                if (!isMatch) {
                    const ed = card.querySelector('.note-graph-inline-editor');
                    if (ed) ed.classList.add('hidden');
                }
            });
        }
        window.setSelectedGraphId = setSelectedGraphId;
        window.getSelectedGraphId = function () { return selectedGraphId; };

        function computeGraphResizeStep(handle, editorW, startW, startH, dx, dy, aspectRatio, maxPct) {
            const edUtils = window.NoteEditorUtils;
            const boundMax = Number.isFinite(maxPct) ? maxPct : 100;
            if (edUtils && typeof edUtils.computeBoxResize === 'function') {
                return edUtils.computeBoxResize({
                    handle,
                    editorW,
                    startW,
                    startH,
                    dx,
                    dy,
                    minPct: 25,
                    maxPct: boundMax,
                    aspectRatio
                });
            }
            const signX = (handle === 'tr' || handle === 'br' || handle === 'mr') ? 1 : -1;
            const rawPct = ((startW + signX * dx) / Math.max(120, editorW)) * 100;
            return {
                mode: 'corner',
                widthPct: Math.round(Math.min(boundMax, Math.max(25, rawPct)) * 10) / 10,
                heightPx: null
            };
        }

        function attachGraphResizeHandles(card, stage, noteId, graphId, imgWrap, sizeBadge) {
            const handles = ['tl', 'tr', 'bl', 'br', 'ml', 'mr'];
            handles.forEach((corner) => {
                const h = document.createElement('span');
                h.className = `ni-h ni-${corner} no-print`;
                h.setAttribute('contenteditable', 'false');
                h.setAttribute('data-corner', corner);
                h.setAttribute('role', 'slider');
                h.setAttribute('aria-label', 'تغيير حجم المنحنى');
                h.title = 'اسحب لتغيير الحجم مع الحفاظ على التناسب (انقر مرتين لإعادة الحجم الأصلي)';

                h.addEventListener('dblclick', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    window.updateNoteGraphLayout(noteId, graphId, { widthPercent: null, widthCm: null });
                });

                h.addEventListener('pointerdown', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    if (selectedGraphId !== String(graphId)) setSelectedGraphId(graphId);

                    const isFree = card.classList.contains('is-free');
                    const leftPct = isFree ? Math.max(0, parseFloat(card.style.left) || 0) : 0;
                    const maxPct = isFree ? Math.max(25, 100 - leftPct) : 100;
                    const pageEl = getGraphPageRef();
                    const refEl = (isFree && pageEl) ? pageEl : stage;
                    const refRect = refEl.getBoundingClientRect();
                    const cardRect = card.getBoundingClientRect();
                    const editorW = Math.max(160, (refEl.clientWidth || refRect.width || 600));
                    const startW = Math.max(48, cardRect.width || editorW * 0.8);
                    const startH = Math.max(48, cardRect.height || 240);
                    const svgEl = imgWrap.querySelector('svg');
                    const imgEl = imgWrap.querySelector('img');
                    let aspectRatio = startW / Math.max(1, startH);
                    if (svgEl) {
                        const vb = (svgEl.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
                        if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) aspectRatio = vb[2] / vb[3];
                    } else if (imgEl && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
                        aspectRatio = imgEl.naturalWidth / imgEl.naturalHeight;
                    }

                    const startX = ev.clientX;
                    const startY = ev.clientY;
                    let latestPct = Math.round(Math.min(maxPct, Math.max(25, (startW / editorW) * 100)) * 10) / 10;
                    const pointerId = ev.pointerId;
                    if (typeof h.setPointerCapture === 'function') {
                        try { h.setPointerCapture(pointerId); } catch (_) {}
                    }
                    activeGraphResize = { graphId, corner };
                    card.classList.add('is-resizing');
                    document.body.classList.add('is-dragging-note-el');

                    const onMove = (moveEv) => {
                        const dx = moveEv.clientX - startX;
                        const dy = moveEv.clientY - startY;
                        const res = computeGraphResizeStep(corner, editorW, startW, startH, dx, dy, aspectRatio, maxPct);
                        if (typeof res.widthPct === 'number' && Number.isFinite(res.widthPct)) {
                            latestPct = res.widthPct;
                            card.classList.add('is-resized');
                            card.style.width = `${latestPct}%`;
                            if (svgEl) {
                                svgEl.style.width = '100%';
                                svgEl.style.height = 'auto';
                                svgEl.style.maxWidth = '100%';
                            }
                            if (imgEl) {
                                imgEl.style.width = '100%';
                                imgEl.style.height = 'auto';
                            }
                            if (sizeBadge) {
                                const pxPerCm = (window.NoteGraphPdfUtils && window.NoteGraphPdfUtils.PX_PER_CM) || (96 / 2.54);
                                const approxCm = (((latestPct / 100) * 718) / pxPerCm).toFixed(1);
                                sizeBadge.textContent = `${Math.round(latestPct)}% • ${approxCm}cm`;
                                sizeBadge.classList.remove('hidden');
                            }
                        }
                    };

                    const onEnd = () => {
                        h.removeEventListener('pointermove', onMove);
                        h.removeEventListener('pointerup', onEnd);
                        h.removeEventListener('pointercancel', onEnd);
                        if (typeof h.releasePointerCapture === 'function') {
                            try { h.releasePointerCapture(pointerId); } catch (_) {}
                        }
                        card.classList.remove('is-resizing');
                        document.body.classList.remove('is-dragging-note-el');
                        if (sizeBadge) sizeBadge.classList.add('hidden');
                        activeGraphResize = null;
                        window.updateNoteGraphLayout(noteId, graphId, { widthPercent: latestPct });
                    };

                    h.addEventListener('pointermove', onMove);
                    h.addEventListener('pointerup', onEnd);
                    h.addEventListener('pointercancel', onEnd);
                });

                card.appendChild(h);
            });
        }

        function syncPageMinHeightForFreeGraphs() {
            const pageEl = getGraphPageRef();
            if (!pageEl) return;
            const freeCards = Array.from(pageEl.querySelectorAll('.note-graph-card.is-free'));
            if (!freeCards.length) {
                pageEl.style.minHeight = '';
                return;
            }
            const maxBottom = freeCards.reduce((acc, el) => Math.max(acc, el.offsetTop + el.offsetHeight + 32), 0);
            pageEl.style.minHeight = maxBottom > 0 ? `${Math.max(780, Math.round(maxBottom))}px` : '';
        }

        function renderNoteGraphAttachments(note) {
            if (typeof window.cancelActiveNoteDrag === 'function') window.cancelActiveNoteDrag();
            const container = document.getElementById('noteGraphAttachments');
            if (!container) return;
            const utils = window.NoteGraphPdfUtils;
            const graphs = (utils && typeof utils.getGraphAttachments === 'function')
                ? utils.getGraphAttachments(note)
                : ((note && Array.isArray(note.attachments)) ? note.attachments.filter(a => a && a.type === 'graph') : []);

            container.innerHTML = '';
            if (!graphs.length) {
                selectedGraphId = null;
                container.classList.add('hidden');
                syncPageMinHeightForFreeGraphs();
                return;
            }
            if (selectedGraphId && !graphs.some(g => String(g.id) === selectedGraphId)) {
                selectedGraphId = null;
            }
            container.classList.remove('hidden');

            const listWrap = document.createElement('div');
            listWrap.className = 'note-graph-flow-list';

            graphs.forEach((g) => {
                const gid = String(g.id || '');
                const align = (utils && typeof utils.normalizeGraphAlign === 'function') ? utils.normalizeGraphAlign(g.align) : (g.align || 'center');
                const displayMode = (utils && typeof utils.normalizeGraphDisplayMode === 'function') ? utils.normalizeGraphDisplayMode(g.displayMode) : (g.displayMode || 'clean');
                const flow = (utils && typeof utils.normalizeGraphFlow === 'function') ? utils.normalizeGraphFlow(g.flow) : (g.flow || 'block');
                const widthPct = (utils && typeof utils.normalizeGraphWidthPercent === 'function')
                    ? utils.normalizeGraphWidthPercent(g.widthPercent)
                    : (Number.isFinite(Number(g.widthPercent)) && Number(g.widthPercent) > 0 ? Number(g.widthPercent) : null);
                const hasCustomWidth = widthPct !== null;
                const isFullMode = displayMode === 'full';
                const hasStructured = Boolean(g.xAxis || g.yAxis || (Array.isArray(g.points) && g.points.length));

                const isFree = Boolean(g.free && Number.isFinite(Number(g.leftPct)) && Number.isFinite(Number(g.topPx)));
                const freeLeftPct = isFree
                    ? (utils && typeof utils.normalizeGraphLeftPct === 'function' ? utils.normalizeGraphLeftPct(g.leftPct, widthPct || 50) : Number(g.leftPct))
                    : null;
                const freeTopPx = isFree
                    ? (utils && typeof utils.normalizeGraphTopPx === 'function' ? utils.normalizeGraphTopPx(g.topPx) : Number(g.topPx))
                    : null;

                // Outer LTR stage guarantees physical left/center/right alignment never flips under RTL
                const stage = document.createElement('div');
                stage.className = `note-graph-stage align-${align}${!isFree && flow === 'wrap' ? ' is-wrap' : ''}`;
                stage.setAttribute('dir', 'ltr');

                const card = document.createElement('figure');
                card.className = `note-graph-card mode-${displayMode} align-${align}${hasCustomWidth ? ' is-resized' : ''}${isFree ? ' is-free' : ''}${selectedGraphId === gid ? ' is-selected' : ''}`;
                card.setAttribute('dir', 'rtl');
                card.setAttribute('data-note-id', String(note.id));
                card.setAttribute('data-graph-id', gid);
                card.setAttribute('data-align', align);
                card.setAttribute('data-display-mode', displayMode);
                card.setAttribute('data-flow', flow);
                card.setAttribute('tabindex', '0');
                card.setAttribute('draggable', 'false');
                if (hasCustomWidth) {
                    card.style.width = `${widthPct}%`;
                }
                if (isFree) {
                    card.style.position = 'absolute';
                    card.style.left = `${freeLeftPct.toFixed(2)}%`;
                    card.style.top = `${Math.round(freeTopPx)}px`;
                    card.style.margin = '0';
                }

                // Grip handle (matches .note-table-wrap .nt-grip; handled by unified note-editor-v2.js controller)
                const grip = document.createElement('span');
                grip.className = 'nt-grip no-print';
                grip.setAttribute('contenteditable', 'false');
                grip.title = 'اسحب لنقل المنحنى';
                grip.textContent = '⠿ نقل';
                card.appendChild(grip);

                card.addEventListener('keydown', (ev) => {
                    if (ev.key === 'Escape') {
                        if (typeof window.cancelActiveNoteDrag === 'function') window.cancelActiveNoteDrag();
                        setSelectedGraphId(null);
                    } else if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === card) {
                        ev.preventDefault();
                        setSelectedGraphId(gid);
                    }
                });

                // Compact floating action bar (hidden unless graph is selected)
                const floatBar = document.createElement('div');
                floatBar.className = 'note-graph-float-bar no-print';
                floatBar.setAttribute('dir', 'rtl');
                floatBar.setAttribute('role', 'toolbar');
                floatBar.setAttribute('aria-label', 'أدوات المنحنى');

                let editorEl = null;

                const alignDefs = [
                    { key: 'left', label: '◧', title: 'محاذاة إلى اليسار' },
                    { key: 'center', label: '◫', title: 'توسيط المنحنى' },
                    { key: 'right', label: '◨', title: 'محاذاة إلى اليمين' }
                ];
                const alignGroup = document.createElement('div');
                alignGroup.className = 'ng-fb-group';
                alignDefs.forEach((def) => {
                    const ab = document.createElement('button');
                    ab.type = 'button';
                    ab.className = `ng-fb-btn${!isFree && align === def.key ? ' is-active' : ''}`;
                    ab.title = def.title;
                    ab.textContent = def.label;
                    ab.setAttribute('aria-label', def.title);
                    ab.setAttribute('aria-pressed', !isFree && align === def.key ? 'true' : 'false');
                    ab.onclick = (ev) => {
                        ev.stopPropagation();
                        window.updateNoteGraphLayout(note.id, gid, { align: def.key, free: false, leftPct: null, topPx: null });
                    };
                    alignGroup.appendChild(ab);
                });
                floatBar.appendChild(alignGroup);

                const modeBtn = document.createElement('button');
                modeBtn.type = 'button';
                modeBtn.className = `ng-fb-btn ng-fb-text${isFullMode ? ' is-active' : ''}`;
                modeBtn.title = isFullMode ? 'إخفاء التفاصيل (عرض نظيف للامتحان)' : 'إظهار المعادلة والنتيجة والسلم';
                modeBtn.textContent = isFullMode ? '🧹 نظيف' : '📊 التفاصيل';
                modeBtn.onclick = (ev) => {
                    ev.stopPropagation();
                    window.updateNoteGraphLayout(note.id, gid, { displayMode: isFullMode ? 'clean' : 'full' });
                };
                floatBar.appendChild(modeBtn);

                if (align !== 'center' && hasCustomWidth && widthPct <= 75) {
                    const wrapBtn = document.createElement('button');
                    wrapBtn.type = 'button';
                    wrapBtn.className = `ng-fb-btn ng-fb-text${flow === 'wrap' ? ' is-active' : ''}`;
                    wrapBtn.title = flow === 'wrap' ? 'إلغاء التفاف النص' : 'تفعيل تدفق مدمج بمحاذاة الطرف';
                    wrapBtn.textContent = flow === 'wrap' ? '▤ كتلة' : '◧ التفاف';
                    wrapBtn.onclick = (ev) => {
                        ev.stopPropagation();
                        window.updateNoteGraphLayout(note.id, gid, { flow: flow === 'wrap' ? 'block' : 'wrap' });
                    };
                    floatBar.appendChild(wrapBtn);
                }

                if (hasStructured) {
                    const editBtn = document.createElement('button');
                    editBtn.type = 'button';
                    editBtn.className = 'ng-fb-btn ng-fb-text';
                    editBtn.title = 'تعديل سلم المحورين والتسميات';
                    editBtn.textContent = '✏️ السلم';
                    editBtn.onclick = (ev) => {
                        ev.stopPropagation();
                        if (editorEl) editorEl.classList.toggle('hidden');
                    };
                    floatBar.appendChild(editBtn);
                }

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'ng-fb-btn ng-fb-danger';
                delBtn.title = 'إزالة المنحنى المرفق';
                delBtn.textContent = '🗑️';
                delBtn.setAttribute('aria-label', 'إزالة المنحنى المرفق');
                delBtn.onclick = (ev) => {
                    ev.stopPropagation();
                    window.removeNoteGraphAttachment(note.id, gid);
                };
                floatBar.appendChild(delBtn);

                card.appendChild(floatBar);

                const sizeBadge = document.createElement('div');
                sizeBadge.className = 'note-graph-size-badge no-print hidden';
                sizeBadge.setAttribute('dir', 'ltr');
                card.appendChild(sizeBadge);

                // Metadata captions appear ONLY in 'full' display mode; clean-sheet mode is default
                if (isFullMode) {
                    const cap = document.createElement('figcaption');
                    cap.className = 'note-graph-card-head';
                    const titleWrap = document.createElement('div');
                    titleWrap.className = 'note-graph-card-title-wrap';
                    const titleEl = document.createElement('span');
                    titleEl.className = 'note-graph-card-title';
                    titleEl.textContent = g.title || 'منحنى رياضي';
                    titleWrap.appendChild(titleEl);
                    if (g.createdAt) {
                        const dt = document.createElement('span');
                        dt.className = 'note-graph-card-date';
                        dt.textContent = new Date(g.createdAt).toLocaleString('ar-DZ', { dateStyle: 'medium', timeStyle: 'short' });
                        titleWrap.appendChild(dt);
                    }
                    cap.appendChild(titleWrap);
                    card.appendChild(cap);

                    if (g.formula) {
                        const formulaEl = document.createElement('div');
                        formulaEl.className = 'note-graph-formula math-bidi-isolate';
                        formulaEl.setAttribute('dir', 'ltr');
                        formulaEl.style.unicodeBidi = 'isolate';
                        formulaEl.textContent = g.formula;
                        card.appendChild(formulaEl);
                    }

                    if (g.result) {
                        const resultEl = document.createElement('div');
                        resultEl.className = 'note-graph-result';
                        resultEl.setAttribute('dir', 'rtl');
                        const resLabel = document.createElement('span');
                        resLabel.textContent = 'النتيجة: ';
                        const resVal = document.createElement('span');
                        resVal.className = 'math-bidi-isolate';
                        resVal.setAttribute('dir', 'ltr');
                        resVal.style.unicodeBidi = 'isolate';
                        resVal.textContent = g.result;
                        resultEl.append(resLabel, resVal);
                        card.appendChild(resultEl);
                    }

                    const legendText = g.scaleLegend || (g.xAxis && g.yAxis && utils && typeof utils.formatScaleLegend === 'function'
                        ? utils.formatScaleLegend(g.xAxis, g.yAxis)
                        : '');
                    if (legendText) {
                        const legendEl = document.createElement('div');
                        legendEl.className = 'note-graph-scale-legend';
                        legendEl.setAttribute('dir', 'rtl');
                        legendEl.textContent = legendText;
                        card.appendChild(legendEl);
                    }
                }

                if (hasStructured) {
                    const xCfg = g.xAxis || { label: 'الزمن', unit: 's', perCm: 1 };
                    const yCfg = g.yAxis || { label: 'السرعة', unit: 'm/s', perCm: 10 };
                    editorEl = document.createElement('div');
                    editorEl.className = 'note-graph-inline-editor no-print hidden';
                    editorEl.setAttribute('dir', 'rtl');
                    editorEl.innerHTML = `
                        <div class="note-graph-edit-row">
                            <span class="note-graph-edit-label">محور الفواصل (X)</span>
                            <input type="text" class="ng-x-label" placeholder="التسمية" value="${escapeHtml(xCfg.label || '')}">
                            <input type="text" class="ng-x-unit" dir="ltr" placeholder="الوحدة" value="${escapeHtml(xCfg.unit || '')}">
                            <label class="ng-scale-lbl">1cm = <input type="text" class="ng-x-scale" inputmode="decimal" dir="ltr" value="${escapeHtml(String(xCfg.perCm || 1))}"></label>
                        </div>
                        <div class="note-graph-edit-row">
                            <span class="note-graph-edit-label">محور التراتيب (Y)</span>
                            <input type="text" class="ng-y-label" placeholder="التسمية" value="${escapeHtml(yCfg.label || '')}">
                            <input type="text" class="ng-y-unit" dir="ltr" placeholder="الوحدة" value="${escapeHtml(yCfg.unit || '')}">
                            <label class="ng-scale-lbl">1cm = <input type="text" class="ng-y-scale" inputmode="decimal" dir="ltr" value="${escapeHtml(String(yCfg.perCm || 10))}"></label>
                        </div>
                        <div class="note-graph-edit-actions">
                            <button type="button" class="note-graph-save-scale-btn">💾 تطبيق السلم وتحديث الرسم</button>
                            <button type="button" class="note-graph-cancel-scale-btn">إلغاء</button>
                        </div>
                    `;
                    editorEl.querySelector('.note-graph-save-scale-btn').onclick = (ev) => {
                        ev.stopPropagation();
                        const newX = {
                            label: editorEl.querySelector('.ng-x-label').value,
                            unit: editorEl.querySelector('.ng-x-unit').value,
                            perCm: editorEl.querySelector('.ng-x-scale').value
                        };
                        const newY = {
                            label: editorEl.querySelector('.ng-y-label').value,
                            unit: editorEl.querySelector('.ng-y-unit').value,
                            perCm: editorEl.querySelector('.ng-y-scale').value
                        };
                        window.updateNoteGraphScale(note.id, gid, newX, newY);
                    };
                    editorEl.querySelector('.note-graph-cancel-scale-btn').onclick = (ev) => {
                        ev.stopPropagation();
                        editorEl.classList.add('hidden');
                    };
                    card.appendChild(editorEl);
                }

                // Prefer crisp vector SVG regenerated from structured data
                let svgMarkup = '';
                let physW = g.physicalWidthCm || 0;
                let physH = g.physicalHeightCm || 0;
                if (utils && typeof utils.generateVectorGraphSvg === 'function' && Array.isArray(g.points) && g.points.length && g.xAxis && g.yAxis) {
                    const gen = utils.generateVectorGraphSvg({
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
                    svgMarkup = (utils && typeof utils.sanitizeSvgMarkup === 'function')
                        ? utils.sanitizeSvgMarkup(g.svgMarkup)
                        : g.svgMarkup;
                }

                const imgWrap = document.createElement('div');
                if (svgMarkup) {
                    imgWrap.className = `note-graph-svg-wrap${hasCustomWidth ? ' is-resized' : ''}`;
                    imgWrap.setAttribute('dir', 'ltr');
                    imgWrap.innerHTML = svgMarkup;
                    if (hasCustomWidth) {
                        const svgEl = imgWrap.querySelector('svg');
                        if (svgEl) {
                            svgEl.style.width = '100%';
                            svgEl.style.height = 'auto';
                            svgEl.style.maxWidth = '100%';
                        }
                    }
                    if (isFullMode && physW && physH) {
                        const meta = document.createElement('div');
                        meta.className = 'note-graph-svg-meta';
                        meta.setAttribute('dir', 'rtl');
                        meta.textContent = hasCustomWidth
                            ? `عرض مخصص: ${widthPct}%`
                            : `رسم متجهي دقيق — الحجم الطباعي الحقيقي: ${physW}cm × ${physH}cm (كل مربع = 1cm)`;
                        imgWrap.appendChild(meta);
                    }
                } else {
                    imgWrap.className = 'note-graph-img-wrap';
                    const rawSrc = g.imageDataUrl || g.src || g.url || '';
                    const imgSrc = (utils && typeof utils.resolveDisplayImageSrc === 'function')
                        ? utils.resolveDisplayImageSrc(rawSrc)
                        : rawSrc;

                    if (imgSrc) {
                        const img = document.createElement('img');
                        img.className = 'note-graph-img';
                        img.draggable = false;
                        img.alt = g.title || g.formula || 'منحنى رياضي';
                        img.loading = 'eager';
                        if (hasCustomWidth) {
                            img.style.width = '100%';
                            img.style.height = 'auto';
                        }
                        const markFallback = () => {
                            imgWrap.innerHTML = '<div class="pdf-image-fallback-notice">⚠️ تعذر تحميل صورة المنحنى، المعادلة محفوظة بأمان.</div>';
                        };
                        if (window.ImageServer && typeof window.ImageServer.extractMediaIdFromUrl === 'function' && window.ImageServer.extractMediaIdFromUrl(imgSrc)) {
                            window.ImageServer.attachSafeImage(img, imgSrc, markFallback);
                        } else {
                            img.onerror = markFallback;
                            img.src = imgSrc;
                        }
                        imgWrap.appendChild(img);
                    } else {
                        imgWrap.innerHTML = `<div class="pdf-image-fallback-notice">⚠️ تم حفظ المعادلة بدون صورة للمنحنى${g.captureError ? ': ' + escapeHtml(g.captureError) : '.'}</div>`;
                    }
                }

                card.appendChild(imgWrap);
                attachGraphResizeHandles(card, stage, note.id, gid, imgWrap, sizeBadge);
                stage.appendChild(card);
                listWrap.appendChild(stage);
            });

            container.appendChild(listWrap);
            requestAnimationFrame(syncPageMinHeightForFreeGraphs);
        }
        window.renderNoteGraphAttachments = renderNoteGraphAttachments;

        window.updateNoteGraphLayout = function (noteId, graphId, patch) {
            const note = notesList.find(n => String(n.id) === String(noteId));
            if (!note || !Array.isArray(note.attachments)) return;
            const idx = note.attachments.findIndex(a => String(a && a.id) === String(graphId));
            if (idx < 0) return;

            const prev = note.attachments[idx];
            const p = patch || {};
            const utils = window.NoteGraphPdfUtils;
            const nextAlign = ('align' in p)
                ? (utils && utils.normalizeGraphAlign ? utils.normalizeGraphAlign(p.align) : p.align)
                : (prev.align || 'center');
            const nextMode = ('displayMode' in p)
                ? (utils && utils.normalizeGraphDisplayMode ? utils.normalizeGraphDisplayMode(p.displayMode) : p.displayMode)
                : (prev.displayMode || 'clean');
            const nextWidthPct = ('widthPercent' in p)
                ? (utils && utils.normalizeGraphWidthPercent ? utils.normalizeGraphWidthPercent(p.widthPercent) : p.widthPercent)
                : (prev.widthPercent ?? null);
            const nextWidthCm = ('widthCm' in p)
                ? (utils && utils.normalizeGraphWidthCm ? utils.normalizeGraphWidthCm(p.widthCm, nextWidthPct) : p.widthCm)
                : (utils && utils.normalizeGraphWidthCm ? utils.normalizeGraphWidthCm(null, nextWidthPct) : (prev.widthCm ?? null));
            let nextFlow = ('flow' in p)
                ? (utils && utils.normalizeGraphFlow ? utils.normalizeGraphFlow(p.flow) : p.flow)
                : (prev.flow || 'block');
            if (nextAlign === 'center' || (nextWidthPct !== null && nextWidthPct > 75)) {
                nextFlow = 'block';
            }

            const nextFree = ('free' in p) ? Boolean(p.free) : Boolean(prev.free);
            let nextLeftPct = null;
            let nextTopPx = null;
            if (nextFree) {
                const rawLeft = ('leftPct' in p) ? p.leftPct : prev.leftPct;
                const rawTop = ('topPx' in p) ? p.topPx : prev.topPx;
                nextLeftPct = (utils && utils.normalizeGraphLeftPct)
                    ? utils.normalizeGraphLeftPct(rawLeft, nextWidthPct || 50)
                    : (Number.isFinite(Number(rawLeft)) ? Number(rawLeft) : 0);
                nextTopPx = (utils && utils.normalizeGraphTopPx)
                    ? utils.normalizeGraphTopPx(rawTop)
                    : (Number.isFinite(Number(rawTop)) ? Math.max(0, Math.round(Number(rawTop))) : 0);
            }

            note.attachments[idx] = {
                ...prev,
                align: nextAlign,
                displayMode: nextMode,
                flow: nextFlow,
                widthPercent: nextWidthPct,
                widthCm: nextWidthCm,
                free: nextFree,
                leftPct: nextLeftPct,
                topPx: nextTopPx,
                updatedAt: Date.now()
            };
            note.updatedAt = Date.now();
            saveNotesToStorage();
            renderNoteGraphAttachments(note);
            refreshDocSwitcherIfOpen();
        };

        window.reorderNoteGraph = function (noteId, graphId, targetIndex) {
            const note = notesList.find(n => String(n.id) === String(noteId));
            if (!note || !Array.isArray(note.attachments)) return false;
            const utils = window.NoteGraphPdfUtils;
            const graphs = (utils && typeof utils.getGraphAttachments === 'function')
                ? utils.getGraphAttachments(note)
                : note.attachments.filter(a => a && a.type === 'graph');
            const others = note.attachments.filter(a => !a || a.type !== 'graph');
            const fromIdx = graphs.findIndex(g => String(g && g.id) === String(graphId));
            if (fromIdx < 0) return false;

            const clamped = Math.max(0, Math.min(graphs.length - 1, Math.floor(Number(targetIndex) || 0)));
            if (fromIdx === clamped) return false;

            const reordered = graphs.slice();
            const [moved] = reordered.splice(fromIdx, 1);
            reordered.splice(clamped, 0, moved);

            const orderedGraphs = reordered.map((g, idx) => ({ ...g, order: idx }));
            note.attachments = [...others, ...orderedGraphs];
            note.updatedAt = Date.now();
            saveNotesToStorage();
            renderNoteGraphAttachments(note);
            refreshDocSwitcherIfOpen();
            showToast('تم إعادة ترتيب المنحنى داخل الملاحظة');
            return true;
        };

        window.updateNoteGraphScale = function (noteId, graphId, newXRaw, newYRaw) {
            const note = notesList.find(n => String(n.id) === String(noteId));
            if (!note || !Array.isArray(note.attachments)) return;
            const idx = note.attachments.findIndex(a => String(a && a.id) === String(graphId));
            if (idx < 0) return;

            const prev = note.attachments[idx];
            const utils = window.NoteGraphPdfUtils;
            const xAxis = (utils && typeof utils.normalizeAxisConfig === 'function')
                ? utils.normalizeAxisConfig(newXRaw, prev.xAxis || utils.DEFAULT_X_AXIS)
                : { label: String(newXRaw?.label || '').trim(), unit: String(newXRaw?.unit || '').trim(), perCm: Math.max(0.0001, Number(newXRaw?.perCm) || 1) };
            const yAxis = (utils && typeof utils.normalizeAxisConfig === 'function')
                ? utils.normalizeAxisConfig(newYRaw, prev.yAxis || utils.DEFAULT_Y_AXIS)
                : { label: String(newYRaw?.label || '').trim(), unit: String(newYRaw?.unit || '').trim(), perCm: Math.max(0.0001, Number(newYRaw?.perCm) || 10) };

            const updatedPoints = Array.isArray(prev.points) ? prev.points : [];
            const scaleLegend = (utils && typeof utils.formatScaleLegend === 'function')
                ? utils.formatScaleLegend(xAxis, yAxis)
                : `السلم: محور الفواصل 1cm = ${xAxis.perCm}${xAxis.unit || ''} | محور التراتيب 1cm = ${yAxis.perCm}${yAxis.unit || ''}`;
            const evalX = prev.resultMeta ? prev.resultMeta.evalX : undefined;
            const evalY = prev.resultMeta ? prev.resultMeta.evalY : undefined;
            const resultMeta = (utils && typeof utils.computeGraphResultSummary === 'function' && updatedPoints.length)
                ? utils.computeGraphResultSummary(updatedPoints, { yUnit: yAxis.unit, evalX, evalY })
                : prev.resultMeta;

            let svgMarkup = prev.svgMarkup || '';
            let physicalWidthCm = prev.physicalWidthCm || 0;
            let physicalHeightCm = prev.physicalHeightCm || 0;
            let clipped = Boolean(prev.clipped);

            if (utils && typeof utils.generateVectorGraphSvg === 'function' && updatedPoints.length) {
                const gen = utils.generateVectorGraphSvg({
                    id: prev.id,
                    formula: prev.formula,
                    expression: prev.expression,
                    points: updatedPoints,
                    xAxis,
                    yAxis,
                    gridColsCm: prev.gridColsCm,
                    gridRowsCm: prev.gridRowsCm,
                    evalX: resultMeta ? resultMeta.evalX : evalX,
                    evalY: resultMeta ? resultMeta.evalY : evalY
                });
                svgMarkup = gen.svgMarkup;
                physicalWidthCm = gen.physicalWidthCm;
                physicalHeightCm = gen.physicalHeightCm;
                clipped = gen.clipped;
            }

            note.attachments[idx] = {
                ...prev,
                xAxis,
                yAxis,
                scaleLegend,
                resultMeta,
                result: (resultMeta && resultMeta.text) ? resultMeta.text : (prev.result || ''),
                svgMarkup,
                physicalWidthCm,
                physicalHeightCm,
                clipped,
                sizeBytes: svgMarkup ? svgMarkup.length : (prev.sizeBytes || 0),
                updatedAt: Date.now()
            };
            note.updatedAt = Date.now();
            saveNotesToStorage();
            renderNoteGraphAttachments(note);
            refreshDocSwitcherIfOpen();
            showToast('تم تحديث سلم المحورين والرسم المتجهي بنجاح 📏');
        };

        window.appendGraphToActiveNote = function (payload) {
            if (!notesList || !notesList.length) initNotes();
            let note = notesList.find(n => n.id === activeNoteId) || notesList[0];
            activeNoteId = note.id;

            note.attachments = Array.isArray(note.attachments) ? note.attachments : [];
            const utils = window.NoteGraphPdfUtils;
            const normalizedPayload = (utils && typeof utils.buildGraphNotePayload === 'function')
                ? utils.buildGraphNotePayload(payload)
                : payload;
            const att = normalizedPayload.attachment || {
                id: normalizedPayload.id || ('graph_' + Date.now()),
                type: 'graph',
                title: normalizedPayload.title || 'منحنى رياضي',
                formula: normalizedPayload.formula || '',
                expression: normalizedPayload.expression || '',
                result: normalizedPayload.result || '',
                xAxis: normalizedPayload.xAxis || null,
                yAxis: normalizedPayload.yAxis || null,
                scaleLegend: normalizedPayload.scaleLegend || '',
                points: Array.isArray(normalizedPayload.points) ? normalizedPayload.points : [],
                svgMarkup: normalizedPayload.svgMarkup || '',
                align: normalizedPayload.align || 'center',
                displayMode: normalizedPayload.displayMode || 'clean',
                flow: normalizedPayload.flow || 'block',
                widthPercent: normalizedPayload.widthPercent ?? null,
                widthCm: normalizedPayload.widthCm ?? null,
                imageDataUrl: normalizedPayload.imageDataUrl || '',
                createdAt: normalizedPayload.createdAt || Date.now()
            };

            const existingGraphCount = note.attachments.filter(a => a && a.type === 'graph').length;
            att.order = existingGraphCount;
            note.attachments.push(att);
            selectedGraphId = null;
            // Keep formula, result, and scale legend reflected in note.content so search/text export see them too.
            const lines = [`📈 ${att.title || att.formula}`];
            if (att.result) lines.push(`النتيجة: ${att.result}`);
            if (att.scaleLegend) lines.push(att.scaleLegend);
            const graphBlockText = lines.join('\n');
            if (!String(note.content || '').includes(att.formula || lines[0])) {
                note.content = note.content ? `${note.content}\n\n${graphBlockText}` : graphBlockText;
            }
            note.formula = att.formula || note.formula || '';
            note.updatedAt = Date.now();

            const res = saveNotesToStorage();
            if (res && res.quotaError) {
                console.warn('[win-notes] Graph attachment exceeded localStorage quota');
            }
            loadNoteIntoEditor(note);
            refreshDocSwitcherIfOpen();
            return res;
        };

        window.removeNoteGraphAttachment = function (noteId, graphId) {
            const note = notesList.find(n => String(n.id) === String(noteId));
            if (!note || !Array.isArray(note.attachments)) return;
            note.attachments = note.attachments.filter(a => String(a && a.id) !== String(graphId));
            let nextOrder = 0;
            note.attachments = note.attachments.map(a => (a && a.type === 'graph') ? { ...a, order: nextOrder++ } : a);
            if (selectedGraphId === String(graphId)) selectedGraphId = null;
            note.updatedAt = Date.now();
            saveNotesToStorage();
            renderNoteGraphAttachments(note);
            refreshDocSwitcherIfOpen();
            showToast('تمت إزالة المنحنى المرفق');
        };

        function refreshDocSwitcherIfOpen() {
            const modal = document.getElementById('docSwitcherModal');
            if (modal && !modal.classList.contains('hidden')) {
                renderDocSwitcherList();
            }
        }

        function selectNote(id) {
            const note = notesList.find(n => n.id === id);
            if (!note) return;
            if (typeof window.cancelActiveNoteDrag === 'function') window.cancelActiveNoteDrag();
            selectedGraphId = null;
            activeNoteId = note.id;
            refreshDocSwitcherIfOpen();
            loadNoteIntoEditor(note);
            if (noteViewMode === 'preview') renderFormattedNotePreview();
            updateNoteStats();
        }

        function loadNoteIntoEditor(note) {
            const titleInput = document.getElementById('activeNoteTitle');
            const tagSelect = document.getElementById('activeNoteTag');
            const headerTitle = document.getElementById('wordDocHeaderTitle');
            const pinBtn = document.getElementById('notePinBtn');
            if (titleInput) titleInput.value = note.title || '';
            if (tagSelect) tagSelect.value = note.tag || '📌 عام';
            if (headerTitle) headerTitle.textContent = note.title || 'مستند الطالب الذكي';
            if (pinBtn) pinBtn.textContent = note.pinned ? '📌 مثبّت' : '📌 تثبيت';
            setEditorContentFromNote(note);
            renderNoteGraphAttachments(note);
            updateNoteStats();
            if (typeof window.renderNoteAttachments === 'function') window.renderNoteAttachments();
            const outlineDrawer = document.getElementById('noteOutlineDrawer');
            if (outlineDrawer && !outlineDrawer.classList.contains('hidden')) renderNoteOutlineList();
        }

        function togglePinActiveNote() {
            const note = notesList.find(n => n.id === activeNoteId);
            if (!note) return;
            note.pinned = !note.pinned;
            const pinBtn = document.getElementById('notePinBtn');
            if (pinBtn) pinBtn.textContent = note.pinned ? '📌 مثبّت' : '📌 تثبيت';
            saveNotesToStorage();
            refreshDocSwitcherIfOpen();
            showToast(note.pinned ? 'تم تثبيت المستند في أعلى القائمة 📌' : 'تم إلغاء تثبيت المستند');
        }

        function createNewNote() {
            const newNote = {
                id: Date.now(),
                title: `مستند جديد ${notesList.length + 1}`,
                tag: '📚 درس',
                pinned: false,
                updatedAt: Date.now(),
                attachments: [],
                content: '',
                htmlContent: ''
            };
            notesList.unshift(newNote);
            if (typeof window.cancelActiveNoteDrag === 'function') window.cancelActiveNoteDrag();
            activeNoteId = newNote.id;
            selectedGraphId = null;
            saveNotesToStorage();
            refreshDocSwitcherIfOpen();
            loadNoteIntoEditor(newNote);
            if (noteViewMode === 'preview') renderFormattedNotePreview();
            const el = getEditorElement();
            if (el) el.focus();
            showToast('تم إنشاء مستند جديد 📄');
        }

        function deleteNote(id) {
            if (notesList.length <= 1) return;
            notesList = notesList.filter(n => n.id !== id);
            if (activeNoteId === id) activeNoteId = notesList[0].id;
            saveNotesToStorage();
            refreshDocSwitcherIfOpen();
            loadNoteIntoEditor(notesList.find(n => n.id === activeNoteId));
            if (noteViewMode === 'preview') renderFormattedNotePreview();
        }

        function scheduleWordAutoSave() {
            const badge = document.getElementById('wordAutoSaveIndicator');
            if (badge) badge.textContent = '⏳ جاري الحفظ...';
            clearTimeout(wordAutoSaveTimer);
            wordAutoSaveTimer = setTimeout(() => {
                saveNotesToStorage();
            }, 350);
        }

        function updateCurrentNoteTitle() {
            const note = notesList.find(n => n.id === activeNoteId);
            if (!note) return;
            const titleVal = document.getElementById('activeNoteTitle').value;
            note.title = titleVal;
            const headerTitle = document.getElementById('wordDocHeaderTitle');
            if (headerTitle) headerTitle.textContent = titleVal.trim() || 'مستند الطالب الذكي';
            refreshDocSwitcherIfOpen();
            scheduleWordAutoSave();
        }

        function updateCurrentNoteTag() {
            const note = notesList.find(n => n.id === activeNoteId);
            if (!note) return;
            note.tag = document.getElementById('activeNoteTag').value;
            refreshDocSwitcherIfOpen();
            scheduleWordAutoSave();
        }

        function saveActiveNoteTitle() {
            updateCurrentNoteContent();
            saveNotesToStorage();
            showToast('تم حفظ المستند بنجاح 💾');
        }

        function updateCurrentNoteContent() {
            const note = notesList.find(n => n.id === activeNoteId);
            if (!note) return;
            const el = getEditorElement();
            syncCheckboxDomState(el);
            note.content = getEditorPlainText();
            note.htmlContent = getEditorHtmlContent();
            note.attachments = Array.isArray(note.attachments) ? note.attachments : [];
            note.updatedAt = Date.now();
            updateNoteStats();
            scheduleWordAutoSave();
        }

        function updateNoteStats() {
            const text = getEditorPlainText();
            const words = text ? text.trim().split(/\s+/).filter(Boolean).length : 0;
            const chars = text.length;
            const readMins = Math.max(1, Math.ceil(words / 180));
            const counterEl = document.getElementById('noteStatsCounter');
            if (counterEl) {
                counterEl.textContent = words
                    ? `الكلمات: ${words} | الحروف: ${chars} | ⏱️ قراءة ~${readMins} د`
                    : `الكلمات: 0 | الحروف: 0`;
            }
        }

        function switchWordRibbonTab(tabName) {
            ['home', 'insert', 'layout', 'ai'].forEach(t => {
                const panel = document.getElementById(`wordRibbon-${t}`);
                const btn = document.getElementById(`wordTab${t.charAt(0).toUpperCase() + t.slice(1)}Btn`);
                if (panel) panel.classList.toggle('hidden', t !== tabName);
                if (btn) btn.classList.toggle('active', t === tabName);
            });
        }

        function execWordCmd(cmd, value = null) {
            const el = getEditorElement();
            if (!el) return;
            el.focus();
            try {
                if (cmd === 'hiliteColor' && !document.queryCommandSupported('hiliteColor')) {
                    document.execCommand('backColor', false, value);
                } else {
                    document.execCommand(cmd, false, value);
                }
            } catch (e) {}
            updateCurrentNoteContent();
        }

        function applyWordBlockFormat(tagName) {
            if (!tagName) return;
            execWordCmd('formatBlock', tagName);
        }

        function setWordDocDirection(dir) {
            const el = getEditorElement();
            if (!el) return;
            el.setAttribute('dir', dir);
            el.style.textAlign = dir === 'ltr' ? 'left' : 'right';
            updateCurrentNoteContent();
        }

        function insertWordTable() {
            const el = getEditorElement();
            if (!el) return;
            el.focus();
            const tableHtml = `<table class="note-table" style="--tbl-line:#000000;width:100%;max-width:100%;table-layout:fixed"><thead><tr><th>العمود 1</th><th>العمود 2</th><th>العمود 3</th></tr></thead><tbody><tr><td>بيانات 1</td><td>بيانات 2</td><td>بيانات 3</td></tr><tr><td>بيانات 4</td><td>بيانات 5</td><td>بيانات 6</td></tr></tbody></table><p><br></p>`;
            document.execCommand('insertHTML', false, tableHtml);
            updateCurrentNoteContent();
        }

        function insertCodeSnippet() {
            const el = getEditorElement();
            if (!el) return;
            el.focus();
            const codeHtml = `<pre><code>// اكتب الكود هنا\nfunction solve() {\n  return true;\n}</code></pre><p><br></p>`;
            document.execCommand('insertHTML', false, codeHtml);
            updateCurrentNoteContent();
        }

        function insertWordHorizontalRule() {
            const el = getEditorElement();
            if (!el) return;
            el.focus();
            document.execCommand('insertHTML', false, '<hr style="margin:14px 0; border:none; border-top:2px solid var(--sheet-border);"><p><br></p>');
            updateCurrentNoteContent();
        }

        function insertWordChecklist() {
            const el = getEditorElement();
            if (!el) return;
            bindEditorInteractiveListeners();
            el.focus();
            const checkHtml = `<div class="note-check-row" style="margin:6px 0;"><label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;"><input type="checkbox"> <span>مهمة دراسية جديدة</span></label></div><p><br></p>`;
            document.execCommand('insertHTML', false, checkHtml);
            updateCurrentNoteContent();
        }

        function insertNoteCalloutBlock(kind) {
            const el = getEditorElement();
            if (!el) return;
            el.focus();
            const isWarn = kind === 'warn';
            const cls = isWarn ? 'note-callout note-callout-warn' : 'note-callout note-callout-info';
            const icon = isWarn ? '⚠️ تنبيه امتحان مهم:' : '💡 معلومة أو قاعدة أساسية:';
            const html = `<div class="${cls}"><strong>${icon}</strong><p>اكتب هنا الملاحظة المميزة أو القانون الذي تريد مراجعته...</p></div><p><br></p>`;
            document.execCommand('insertHTML', false, html);
            updateCurrentNoteContent();
        }

        function insertNoteToggleBlock() {
            const el = getEditorElement();
            if (!el) return;
            el.focus();
            const html = `<details class="note-toggle-block" open><summary>▸ اضغط للطي أو الفتح — عنوان الفكرة</summary><div class="note-toggle-body"><p>اكتب الشرح التفصيلي أو البرهان هنا...</p></div></details><p><br></p>`;
            document.execCommand('insertHTML', false, html);
            updateCurrentNoteContent();
        }

        function insertNoteTemplate(type) {
            const el = getEditorElement();
            if (!el) return;
            el.focus();
            let tpl = '';
            if (type === 'research') {
                tpl = `<h1>عنوان البحث الجامعي</h1><h2>1. المقدمة والإشكالية</h2><p>اكتب هنا مقدمة البحث والسؤال الإشكالي...</p><h2>2. المنهجية والتحليل</h2><p>استعرض الأدلة والمقارنات الأساسية...</p><h2>3. الخاتمة والتوصيات</h2><p>لخص أهم النتائج...</p>`;
            } else {
                tpl = `<h1>ملخص المحاضرة</h1><h2>📌 الأفكار الأساسية</h2><ul><li>الفكرة الأولى</li><li>الفكرة الثانية</li></ul><h2>💡 أمثلة وتطبيقات</h2><blockquote>مثال توضيحي أو قاعدة مهمة للمراجعة.</blockquote>`;
            }
            document.execCommand('insertHTML', false, tpl);
            updateCurrentNoteContent();
            showToast('تم إدراج القالب في الصفحة ✅');
        }

        function setNotePaperTheme(themeName) {
            notePaperTheme = themeName;
            localStorage.setItem('smartStudentNotePaperTheme', themeName);
            applyNotePaperTheme();
        }

        function applyNotePaperTheme() {
            const sheet = document.getElementById('notePageSheet');
            if (!sheet) return;
            sheet.classList.remove('paper-white', 'paper-cream', 'paper-dark');
            if (notePaperTheme === 'cream') sheet.classList.add('paper-cream');
            else if (notePaperTheme === 'dark') sheet.classList.add('paper-dark');
            else sheet.classList.add('paper-white');
        }

        function adjustWordZoom(delta) {
            wordZoomPercent = Math.min(140, Math.max(70, wordZoomPercent + delta));
            applyWordZoom();
        }

        function resetNotePageSize() {
            wordZoomPercent = 100;
            applyWordZoom();
        }

        function applyWordZoom() {
            const sheet = document.getElementById('notePageSheet');
            const label = document.getElementById('notePageSizeLabel');
            if (sheet) sheet.style.transform = `scale(${wordZoomPercent / 100})`;
            if (label) label.textContent = `التكبير: ${wordZoomPercent}%`;
        }

        function updateNotePageSizeLabel() {
            const label = document.getElementById('notePageSizeLabel');
            if (label) label.textContent = `التكبير: ${wordZoomPercent}%`;
        }

        function toggleWordFullscreen(forceState = null) {
            const shell = document.querySelector('#subtab-notes .word-workspace-shell');
            if (!shell) return;
            const nextState = typeof forceState === 'boolean' ? forceState : !isWordFullscreen;
            isWordFullscreen = nextState;
            shell.classList.toggle('word-fullscreen-mode', isWordFullscreen);
            document.body.style.overflow = isWordFullscreen ? 'hidden' : '';

            const topBtn = document.getElementById('wordFullscreenBtn');
            const statusBtn = document.getElementById('wordStatusFullscreenBtn');
            const labelText = isWordFullscreen ? '🗗 تصغير الشاشة' : '⛶ ملء الشاشة';
            if (topBtn) topBtn.textContent = labelText;
            if (statusBtn) statusBtn.textContent = labelText;

            const editorEl = getEditorElement();
            if (editorEl) setTimeout(() => editorEl.focus(), 40);
        }

        function renderFormattedNotePreview() {
            const note = notesList.find(n => n.id === activeNoteId);
            if (note) setEditorContentFromNote(note);
        }

        function toggleNoteTranslateMenu() {
            const menu = document.getElementById('noteTranslateMenu');
            if (!menu) return;
            menu.style.display = (menu.style.display === 'block') ? 'none' : 'block';
        }

        async function translateSelectedText(targetLang) {
            const menu = document.getElementById('noteTranslateMenu');
            if (menu) menu.style.display = 'none';
            const statusMsg = document.getElementById('translationStatusMsg');
            const editorEl = getEditorElement();
            if (!editorEl) return;

            const sel = window.getSelection();
            const selectedText = sel ? sel.toString().trim() : '';
            if (!selectedText) {
                showToast('ظلل نصاً داخل المستند أولاً ثم اختر لغة الترجمة', true);
                return;
            }

            if (statusMsg) statusMsg.textContent = '⏳ جاري الترجمة...';
            const langPairMap = { ar: 'en|ar', fr: 'en|fr', en: 'ar|en' };
            const pair = langPairMap[targetLang] || 'en|ar';

            try {
                const res = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(selectedText)}&langpair=${encodeURIComponent(pair)}`);
                const data = await res.json();
                const translated = data && data.responseData && data.responseData.translatedText ? data.responseData.translatedText : '';
                if (!translated) throw new Error('EMPTY_TRANS');

                if (sel && sel.rangeCount > 0 && editorEl.contains(sel.anchorNode)) {
                    const range = sel.getRangeAt(0);
                    range.deleteContents();
                    range.insertNode(document.createTextNode(translated));
                    sel.removeAllRanges();
                }
                updateCurrentNoteContent();
                if (statusMsg) statusMsg.textContent = '✓ تم استبدال النص المحدد بالترجمة';
                setTimeout(() => { if (statusMsg) statusMsg.textContent = ''; }, 3000);
                showToast('تمت ترجمة النص المحدد 🌐');
            } catch (err) {
                if (statusMsg) statusMsg.textContent = '⚠️ تعذر الاتصال بخدمة الترجمة';
                showToast('تعذر إتمام الترجمة حالياً', true);
            }
        }

        function getCleanEditorHtmlForExport() {
            const raw = getEditorHtmlContent();
            if (!raw) return '';
            const tmp = document.createElement('div');
            tmp.innerHTML = raw;
            tmp.querySelectorAll('.note-el-del-btn, .nt-grip, .ni-h, .ni-rot, .note-graph-float-bar, .note-graph-inline-editor, .note-graph-size-badge, .graph-card-actions, .drag-ghost').forEach(el => el.remove());
            tmp.querySelectorAll('.is-selected, .is-image-selected, .drag-source').forEach(el => el.classList.remove('is-selected', 'is-image-selected', 'drag-source'));
            return tmp.innerHTML;
        }

        function exportNoteAsWordDoc() {
            const note = notesList.find(n => n.id === activeNoteId) || notesList[0];
            const title = (document.getElementById('activeNoteTitle')?.value || note?.title || 'مستند').trim();
            const bodyHtml = getCleanEditorHtmlForExport() || `<p>${escapeHtml(getEditorPlainText())}</p>`;
            const docHtml = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'><head><meta charset='utf-8'><title>${escapeHtml(title)}</title><style>body{font-family:Tahoma,Arial,sans-serif;line-height:1.8;color:#1e293b;padding:24px;}table{border-collapse:collapse;width:100%;}td,th{border:1px solid #94a3b8;padding:8px;}</style></head><body><h1>${escapeHtml(title)}</h1>${bodyHtml}</body></html>`;
            const blob = new Blob(['\ufeff', docHtml], { type: 'application/msword;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${title.replace(/[\\/:*?"<>|]/g, '_') || 'document'}.doc`;
            a.click();
            URL.revokeObjectURL(url);
            showToast('تم تصدير المستند بصيغة Word (.doc) 📘');
        }

        function exportNoteAsFile() {
            const note = notesList.find(n => n.id === activeNoteId) || notesList[0];
            const title = (document.getElementById('activeNoteTitle')?.value || note?.title || 'مستند').trim();
            const text = getEditorPlainText();
            const blob = new Blob([`${title}\n${'='.repeat(24)}\n\n${text}`], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${title.replace(/[\\/:*?"<>|]/g, '_') || 'document'}.txt`;
            a.click();
            URL.revokeObjectURL(url);
            showToast('تم تصدير المستند كملف نصي (.txt) 📥');
        }

        function setPdfExportStatus(state, message, opts) {
            const bar = document.getElementById('notePdfExportStatus');
            if (!bar) return;
            const options = opts || {};
            if (state === 'hidden') {
                bar.classList.add('hidden');
                bar.innerHTML = '';
                return;
            }
            bar.classList.remove('hidden', 'is-loading', 'is-success', 'is-warn', 'is-error');
            bar.classList.add('is-' + state);
            bar.innerHTML = '';

            const text = document.createElement('span');
            text.className = 'note-pdf-export-status-text';
            text.textContent = message || '';
            bar.appendChild(text);

            const acts = document.createElement('div');
            acts.className = 'note-pdf-export-status-actions';
            if (typeof options.onRetry === 'function') {
                const retryBtn = document.createElement('button');
                retryBtn.type = 'button';
                retryBtn.className = 'word-tool-btn';
                retryBtn.textContent = '🔄 إعادة المحاولة';
                retryBtn.onclick = options.onRetry;
                acts.appendChild(retryBtn);
            }
            if (typeof options.onPrint === 'function') {
                const printBtn = document.createElement('button');
                printBtn.type = 'button';
                printBtn.className = 'word-tool-btn';
                printBtn.textContent = '🖨️ طباعة المتصفح';
                printBtn.onclick = options.onPrint;
                acts.appendChild(printBtn);
            }
            if (state !== 'loading') {
                const closeBtn = document.createElement('button');
                closeBtn.type = 'button';
                closeBtn.className = 'word-tool-btn';
                closeBtn.textContent = '✕';
                closeBtn.onclick = () => setPdfExportStatus('hidden');
                acts.appendChild(closeBtn);
            }
            if (acts.childNodes.length) bar.appendChild(acts);
        }

        function waitTwoAnimationFrames() {
            return new Promise((resolve) => {
                if (typeof requestAnimationFrame !== 'function') {
                    setTimeout(resolve, 32);
                    return;
                }
                requestAnimationFrame(() => requestAnimationFrame(resolve));
            });
        }

        async function inlineCanvasesAndSvgsForPdf(rootEl, utils) {
            if (!rootEl) return;
            // 1. Convert any embedded <canvas> to PNG data URLs so html2canvas never drops them
            const canvases = Array.from(rootEl.querySelectorAll('canvas'));
            for (const canvas of canvases) {
                if (!canvas.parentNode) continue;
                let dataUrl = '';
                try {
                    if (utils && typeof utils.captureCanvasWithWhiteBg === 'function') {
                        const res = utils.captureCanvasWithWhiteBg(canvas, { backgroundColor: '#FFFFFF' });
                        if (res && res.ok && res.dataUrl) dataUrl = res.dataUrl;
                    }
                    if (!dataUrl && canvas.width > 0 && canvas.height > 0) {
                        dataUrl = canvas.toDataURL('image/png');
                    }
                } catch (err) {
                    console.warn('[PDF] Canvas conversion skipped (possibly tainted):', err);
                }
                if (dataUrl) {
                    const img = document.createElement('img');
                    img.src = dataUrl;
                    img.alt = canvas.getAttribute('aria-label') || 'رسم بياني';
                    img.style.cssText = 'max-width:100%;height:auto;display:block;margin:6px auto;background:#ffffff;';
                    canvas.parentNode.replaceChild(img, canvas);
                }
            }

            // 2. Convert inline <svg> math graphs to crisp PNG data URLs so html2canvas renders Arabic labels & cm grids reliably
            if (utils && typeof utils.captureSvgWithWhiteBg === 'function') {
                const svgs = Array.from(rootEl.querySelectorAll('.pdf-graph-svg-wrap svg, .note-graph-svg-wrap svg'));
                for (const svg of svgs) {
                    if (!svg.parentNode) continue;
                    try {
                        const res = await utils.captureSvgWithWhiteBg(svg, { backgroundColor: '#FFFFFF', format: 'image/png' });
                        if (res && res.ok && res.dataUrl) {
                            const img = document.createElement('img');
                            img.src = res.dataUrl;
                            img.alt = svg.getAttribute('aria-label') || 'منحنى رياضي';
                            img.style.cssText = 'max-width:100%;width:100%;height:auto;display:block;margin:0 auto;background:#ffffff;';
                            svg.parentNode.replaceChild(img, svg);
                        }
                    } catch (err) {
                        console.warn('[PDF] SVG rasterization fallback kept inline SVG:', err);
                    }
                }
            }

            // 3. Mark external non-data/non-blob images as CORS-anonymous to prevent tainted canvases
            const imgs = Array.from(rootEl.querySelectorAll('img'));
            for (const img of imgs) {
                const src = String(img.getAttribute('src') || '');
                if (/^https?:\/\//i.test(src) && !img.getAttribute('crossorigin')) {
                    try {
                        const u = new URL(src, window.location.href);
                        if (u.origin !== window.location.origin) {
                            img.setAttribute('crossorigin', 'anonymous');
                        }
                    } catch (_) {}
                }
            }
        }

        async function openCleanPrintView(markupHtml, docTitle) {
            if (!markupHtml || !String(markupHtml).trim()) {
                console.warn('[openCleanPrintView] Aborted print: empty markup');
                showToast('لا يوجد محتوى جاهز للطباعة', true);
                return;
            }
            const prev = document.getElementById('sspPrintOnlyHost');
            if (prev) prev.remove();
            const host = document.createElement('div');
            host.id = 'sspPrintOnlyHost';
            host.setAttribute('dir', 'rtl');
            host.innerHTML = markupHtml;
            document.body.appendChild(host);
            document.body.classList.add('ssp-printing-pdf');

            const utils = window.NoteGraphPdfUtils;
            try {
                if (utils && typeof utils.waitForArabicFonts === 'function') {
                    await utils.waitForArabicFonts(3000);
                } else if (document.fonts && document.fonts.ready) {
                    await document.fonts.ready;
                }
                if (utils && typeof utils.waitForImagesDecoded === 'function') {
                    await utils.waitForImagesDecoded(host, 4000);
                }
                await waitTwoAnimationFrames();
            } catch (_) {}

            const cleanup = () => {
                document.body.classList.remove('ssp-printing-pdf');
                const node = document.getElementById('sspPrintOnlyHost');
                if (node) node.remove();
                window.removeEventListener('afterprint', cleanup);
            };
            window.addEventListener('afterprint', cleanup);
            try {
                const prevTitle = document.title;
                if (docTitle) document.title = docTitle;
                window.print();
                setTimeout(() => { document.title = prevTitle; }, 400);
            } catch (_) {
                cleanup();
            }
        }

        async function runExactSheetPdfExport(sheetEl, opts) {
            const options = opts || {};
            const docTitle = String(options.title || 'مستند').trim();
            const safeName = `${docTitle.replace(/[\\/:*?"<>|]/g, '_') || 'document'}.pdf`;
            const retryFn = () => runExactSheetPdfExport(sheetEl, options);

            setPdfExportStatus('loading', '⏳ جاري إنشاء ملف PDF مباشرةً (تنزيل فوري)...');
            showToast('جاري تجهيز ملف PDF...');

            try {
                const exportFn = (typeof window.exportExactSheetToPdf === 'function')
                    ? window.exportExactSheetToPdf
                    : (window.DirectPdfBuilder && window.DirectPdfBuilder.exportExactSheetToPdf);
                if (typeof exportFn !== 'function') {
                    throw new Error('أداة تصدير PDF (exportExactSheetToPdf) غير متاحة');
                }

                const result = await exportFn(sheetEl, {
                    title: docTitle,
                    filename: safeName
                });

                const failedCount = (result && result.imgStats && result.imgStats.failed) || 0;
                const pageCount = (result && result.pageCount) || 1;
                if (failedCount > 0) {
                    setPdfExportStatus('warn', `✓ تم تنزيل "${safeName}" (${pageCount} صفحة) مع تخطي ${failedCount} صورة غير متاحة.`, {
                        onRetry: retryFn
                    });
                    showToast(`تم تنزيل PDF (${pageCount} صفحة) مع تنبيه حول ${failedCount} صورة`, true);
                } else {
                    setPdfExportStatus('success', `✅ تم تنزيل "${safeName}" (${pageCount} صفحة) مباشرةً بدقة RTL عالية.`);
                    showToast(`تم تنزيل ملف PDF مباشرةً (${pageCount} صفحة) 📄`);
                    setTimeout(() => {
                        const cur = document.getElementById('notePdfExportStatus');
                        if (cur && cur.classList.contains('is-success')) setPdfExportStatus('hidden');
                    }, 5000);
                }
                return result;
            } catch (err) {
                console.error('[exportNotesCollectionAsPDF] PDF export failed:', err);
                const msg = (err && err.message) ? err.message : 'تعذر إنشاء ملف PDF';
                setPdfExportStatus('error', `⚠️ فشل تصدير PDF (${msg}). لم يتم تنزيل ملف فارغ.`, {
                    onRetry: retryFn
                });
                showToast(`فشل تصدير PDF: ${msg} — لم يتم تنزيل ملف فارغ`, true);
            }
        }

        async function exportNotesCollectionAsPDF(targetNotes, opts) {
            const options = opts || {};
            const list = (Array.isArray(targetNotes) ? targetNotes : [targetNotes])
                .filter(Boolean)
                .map(normalizeNoteWithUtils);
            if (!list.length) {
                showToast('لا توجد ملاحظات لتصديرها', true);
                return;
            }
            if (typeof window.cancelActiveNoteDrag === 'function') window.cancelActiveNoteDrag();
            setSelectedGraphId(null);
            updateCurrentNoteContent();

            const docTitle = String(options.title || (list.length > 1 ? 'مجموعة ملاحظات مرساة طالب' : (list[0].title || 'مستند'))).trim();

            // Single active note -> snapshot the exact live #notePageSheet DOM verbatim
            if (list.length === 1 && list[0].id === activeNoteId) {
                const liveSheet = document.getElementById('notePageSheet');
                if (liveSheet) {
                    return runExactSheetPdfExport(liveSheet, { title: docTitle });
                }
            }

            // Multi-note export -> mount each note's exact HTML verbatim inside a temporary RTL sheet and snapshot
            const tempSheet = document.createElement('div');
            tempSheet.className = 'note-page-sheet';
            tempSheet.setAttribute('dir', 'rtl');
            tempSheet.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;background:#ffffff;color:#0f172a;direction:rtl;overflow:visible;';
            list.forEach((n, idx) => {
                const article = document.createElement('article');
                article.setAttribute('dir', 'rtl');
                article.style.cssText = idx > 0 ? 'margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;' : '';
                if (list.length > 1) {
                    const h = document.createElement('h2');
                    h.textContent = `${idx + 1}. ${n.title || 'مستند بدون عنوان'}`;
                    h.style.cssText = 'margin:0 0 10px;color:#1e3a8a;font-size:18px;';
                    article.appendChild(h);
                }
                const body = document.createElement('div');
                body.className = 'word-editor-surface';
                body.setAttribute('dir', 'rtl');
                const safeBody = (n.htmlContent && n.htmlContent.trim())
                    ? ((window.Platform && typeof window.Platform.sanitize === 'function') ? window.Platform.sanitize(n.htmlContent) : n.htmlContent)
                    : (n.content ? n.content.split('\n').map(l => l.trim() ? `<p>${escapeHtml(l)}</p>` : '<p><br></p>').join('') : '<p>(مستند فارغ)</p>');
                body.innerHTML = safeBody;
                article.appendChild(body);
                tempSheet.appendChild(article);
            });
            document.body.appendChild(tempSheet);
            try {
                return await runExactSheetPdfExport(tempSheet, { title: docTitle });
            } finally {
                if (tempSheet.parentNode) tempSheet.parentNode.removeChild(tempSheet);
            }
        }

        async function exportNoteAsPDF() {
            if (typeof window.cancelActiveNoteDrag === 'function') window.cancelActiveNoteDrag();
            setSelectedGraphId(null);
            updateCurrentNoteContent();
            const note = notesList.find(n => n.id === activeNoteId) || notesList[0];
            if (!note) {
                showToast('لا توجد ملاحظة مفتوحة لتصديرها', true);
                return;
            }
            const title = (document.getElementById('activeNoteTitle')?.value || note.title || 'مستند').trim();
            const sheetEl = document.getElementById('notePageSheet');
            if (!sheetEl) {
                return exportNotesCollectionAsPDF([note], { title });
            }
            return runExactSheetPdfExport(sheetEl, { title });
        }

        async function exportAllNotesAsPDF() {
            updateCurrentNoteContent();
            if (!Array.isArray(notesList) || !notesList.length) {
                showToast('لا توجد ملاحظات لتصديرها', true);
                return;
            }
            const ordered = [...notesList].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
            return exportNotesCollectionAsPDF(ordered, {
                title: 'ملاحظات مرساة طالب الكاملة'
            });
        }
        window.exportNoteAsPDF = exportNoteAsPDF;
        window.exportAllNotesAsPDF = exportAllNotesAsPDF;

        /* ==================== Find & Replace, Outline, Snapshots, AI & Flashcards ==================== */
        function toggleNoteFindReplaceBar(forceState) {
            const bar = document.getElementById('noteFindReplaceBar');
            if (!bar) return;
            const show = typeof forceState === 'boolean' ? forceState : bar.classList.contains('hidden');
            bar.classList.toggle('hidden', !show);
            if (show) document.getElementById('noteFindInput')?.focus();
        }

        function findInActiveNote() {
            const term = (document.getElementById('noteFindInput')?.value || '').trim();
            const editor = getEditorElement();
            if (!term || !editor) return;
            const text = getEditorPlainText();
            const matches = text.toLowerCase().split(term.toLowerCase()).length - 1;
            if (!matches) {
                showToast(`لم يتم العثور على "${term}"`, true);
                return;
            }
            if (typeof window.find === 'function') {
                editor.focus();
                window.find(term, false, false, true);
            }
            showToast(`تم العثور على ${matches} تطابق لـ "${term}"`);
        }

        function replaceAllInActiveNote() {
            const findTerm = document.getElementById('noteFindInput')?.value || '';
            const repTerm = document.getElementById('noteReplaceInput')?.value || '';
            const editor = getEditorElement();
            if (!findTerm || !editor) { showToast('أدخل الكلمة المراد البحث عنها', true); return; }

            let replaced = 0;
            const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
            const nodes = [];
            while (walker.nextNode()) nodes.push(walker.currentNode);
            const re = new RegExp(findTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
            nodes.forEach((n) => {
                const matches = n.nodeValue.match(re);
                if (matches && matches.length) {
                    replaced += matches.length;
                    n.nodeValue = n.nodeValue.replace(re, repTerm);
                }
            });
            updateCurrentNoteContent();
            showToast(replaced ? `تم استبدال ${replaced} موضع بنجاح 🔄` : `لا توجد نتائج لـ "${findTerm}"`, !replaced);
        }

        function renderNoteOutlineList() {
            const drawer = document.getElementById('noteOutlineDrawer');
            const editor = getEditorElement();
            if (!drawer || !editor) return;
            drawer.innerHTML = '';

            const head = document.createElement('div');
            head.className = 'note-drawer-head';
            head.innerHTML = '<strong>📑 فهرس عناوين المستند</strong>';
            const close = document.createElement('button');
            close.type = 'button';
            close.className = 'word-tool-btn';
            close.textContent = '✕';
            close.onclick = () => drawer.classList.add('hidden');
            head.appendChild(close);
            drawer.appendChild(head);

            const headings = Array.from(editor.querySelectorAll('h1, h2, h3'));
            if (!headings.length) {
                const empty = document.createElement('div');
                empty.style.cssText = 'font-size:12px;color:#64748b;padding:6px 2px;';
                empty.textContent = 'لا توجد عناوين (H1/H2/H3) بعد — حوّل فقرة إلى عنوان من الشريط الرئيسي.';
                drawer.appendChild(empty);
                return;
            }
            const list = document.createElement('div');
            list.className = 'note-outline-items';
            headings.forEach((h) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'note-outline-item level-' + h.tagName.toLowerCase();
                btn.textContent = (h.innerText || h.textContent || 'عنوان').trim();
                btn.onclick = () => {
                    h.scrollIntoView({ behavior: 'smooth', block: 'center' });
                };
                list.appendChild(btn);
            });
            drawer.appendChild(list);
        }

        function toggleNoteOutlineDrawer() {
            const drawer = document.getElementById('noteOutlineDrawer');
            if (!drawer) return;
            const show = drawer.classList.contains('hidden');
            drawer.classList.toggle('hidden', !show);
            if (show) renderNoteOutlineList();
        }

        function getNoteSnapshotsMap() {
            try { return JSON.parse(localStorage.getItem(NOTE_SNAP_KEY) || '{}') || {}; } catch (_) { return {}; }
        }

        function saveNoteSnapshot(manual) {
            const note = notesList.find(n => n.id === activeNoteId);
            if (!note) return;
            updateCurrentNoteContent();
            const map = getNoteSnapshotsMap();
            const key = String(note.id);
            const list = Array.isArray(map[key]) ? map[key] : [];
            const html = note.htmlContent || '';
            if (list.length && list[0].html === html) {
                if (manual) showToast('النسخة الحالية محفوظة مسبقاً دون تغيير');
                return;
            }
            list.unshift({
                ts: Date.now(),
                title: note.title || 'مستند',
                words: (note.content || '').trim().split(/\s+/).filter(Boolean).length,
                html
            });
            map[key] = list.slice(0, 10);
            try { localStorage.setItem(NOTE_SNAP_KEY, JSON.stringify(map)); } catch (_) {}
            if (manual) showToast('تم حفظ نسخة احتياطية من المستند 📸');
            const hd = document.getElementById('noteHistoryDrawer');
            if (hd && !hd.classList.contains('hidden')) openNoteHistoryModal(true);
        }

        function restoreNoteSnapshot(idx) {
            const note = notesList.find(n => n.id === activeNoteId);
            if (!note) return;
            const list = getNoteSnapshotsMap()[String(note.id)] || [];
            const snap = list[idx];
            if (!snap) return;
            note.htmlContent = snap.html;
            setEditorContentFromNote(note);
            updateCurrentNoteContent();
            saveNotesToStorage();
            document.getElementById('noteHistoryDrawer')?.classList.add('hidden');
            showToast('تمت استعادة النسخة المختارة بنجاح 🕒');
        }

        function openNoteHistoryModal(forceKeepOpen) {
            const drawer = document.getElementById('noteHistoryDrawer');
            if (!drawer) return;
            if (!forceKeepOpen && !drawer.classList.contains('hidden')) {
                drawer.classList.add('hidden');
                return;
            }
            drawer.classList.remove('hidden');
            drawer.innerHTML = '';

            const head = document.createElement('div');
            head.className = 'note-drawer-head';
            head.innerHTML = '<strong>🕒 سجل النسخ المحفوظة لهذا المستند</strong>';
            const acts = document.createElement('div');
            acts.style.cssText = 'display:flex;gap:6px;';
            const saveNowBtn = document.createElement('button');
            saveNowBtn.type = 'button';
            saveNowBtn.className = 'word-tool-btn';
            saveNowBtn.textContent = '+ حفظ نسخة الآن';
            saveNowBtn.onclick = () => saveNoteSnapshot(true);
            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'word-tool-btn';
            closeBtn.textContent = '✕';
            closeBtn.onclick = () => drawer.classList.add('hidden');
            acts.append(saveNowBtn, closeBtn);
            head.appendChild(acts);
            drawer.appendChild(head);

            const list = getNoteSnapshotsMap()[String(activeNoteId)] || [];
            if (!list.length) {
                const empty = document.createElement('div');
                empty.style.cssText = 'font-size:12px;color:#64748b;padding:6px 2px;';
                empty.textContent = 'لا توجد نسخ محفوظة بعد — اضغط "+ حفظ نسخة الآن" قبل التعديلات الكبيرة.';
                drawer.appendChild(empty);
                return;
            }
            list.forEach((snap, idx) => {
                const row = document.createElement('div');
                row.className = 'note-snap-row';
                const info = document.createElement('span');
                const tStr = new Date(snap.ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
                info.textContent = `${tStr} — ${snap.words || 0} كلمة`;
                const rBtn = document.createElement('button');
                rBtn.type = 'button';
                rBtn.className = 'word-tool-btn';
                rBtn.textContent = 'استرجاع ↩️';
                rBtn.onclick = () => restoreNoteSnapshot(idx);
                row.append(info, rBtn);
                drawer.appendChild(row);
            });
        }

        async function runNoteAiAssistant(mode) {
            const editor = getEditorElement();
            if (!editor || !window.Platform || !window.Platform.askAi) {
                showToast('خدمة الذكاء الاصطناعي غير متاحة الآن', true);
                return;
            }
            const statusEl = document.getElementById('noteAiInlineStatus');
            const sel = window.getSelection();
            const hasSelection = sel && sel.rangeCount > 0 && editor.contains(sel.anchorNode) && sel.toString().trim().length > 0;
            const selectedTxt = hasSelection ? sel.toString().trim() : '';
            const noteTxt = getEditorPlainText();
            const targetTxt = (selectedTxt || noteTxt).slice(0, 6000);
            if (!targetTxt) {
                showToast('اكتب بعض المحتوى في الملاحظة أولاً', true);
                return;
            }

            const prompts = {
                improve: `أعد صياغة وتحسين النص التالي بلغة أكاديمية واضحة ومنظمة مع تصحيح أي أخطاء إملائية دون تغيير المعنى:\n\n${targetTxt}`,
                summarize: `لخّص الملاحظة التالية في نقاط مركّزة وواضحة:\n\n${targetTxt}`,
                expand: `وسّع واشرح الفكرة التالية بأسلوب طلابي مبسط مع مثال توضيحي:\n\n${targetTxt}`,
                quiz: `أنشئ 4 أسئلة مراجعة قصيرة مع إجاباتها المختصرة استناداً إلى هذا النص:\n\n${targetTxt}`
            };

            if (statusEl) statusEl.textContent = '⏳ الذكاء الاصطناعي يعالج الملاحظة...';
            try {
                saveNoteSnapshot(false);
                const reply = await window.Platform.askAi(prompts[mode] || prompts.summarize, {
                    taskProfile: mode === 'quiz' ? 'quiz' : 'notes',
                    systemInstruction: 'أنت المساعد الذكي الرسمي لمنصة «مرساة طالب» لمساعدة الطالب في صياغة وتنظيم ملاحظاته بأسلوب واضح وهادئ.'
                });
                const htmlOut = window.Platform.markdownToSafeHtml ? window.Platform.markdownToSafeHtml(reply) : `<p>${escapeHtml(reply)}</p>`;
                if (mode === 'improve' && hasSelection && sel.rangeCount > 0) {
                    const range = sel.getRangeAt(0);
                    range.deleteContents();
                    const frag = range.createContextualFragment(htmlOut);
                    range.insertNode(frag);
                } else {
                    const card = document.createElement('div');
                    card.className = 'note-callout note-callout-info';
                    const titles = {
                        improve: '✨ الصياغة المحسّنة بالـ AI:',
                        summarize: '📝 ملخص الملاحظة بالـ AI:',
                        expand: '🪄 شرح وتوسيع الفكرة:',
                        quiz: '❓ أسئلة مراجعة ذاتية:'
                    };
                    card.innerHTML = `<strong>${titles[mode] || '✨ إضافة AI:'}</strong><div>${htmlOut}</div>`;
                    editor.appendChild(card);
                    const p = document.createElement('p');
                    p.innerHTML = '<br>';
                    editor.appendChild(p);
                }
                updateCurrentNoteContent();
                if (statusEl) statusEl.textContent = '✅ تم الإدراج في الملاحظة';
                setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 3000);
                showToast('تم تنفيذ أداة الذكاء الاصطناعي في الملاحظة ✨');
            } catch (err) {
                if (statusEl) statusEl.textContent = '⚠️ ' + (err.message || 'تعذر المعالجة');
                showToast(err.message || 'تعذر الاتصال بالمساعد الذكي', true);
            }
        }

        async function openNoteFlashcardsModal() {
            const drawer = document.getElementById('noteFlashcardsDrawer');
            const noteTxt = getEditorPlainText().slice(0, 6000);
            if (!drawer) return;
            if (!noteTxt || noteTxt.length < 20) {
                showToast('اكتب محتوى دراسياً في الملاحظة أولاً لتوليد بطاقات مراجعة', true);
                return;
            }
            if (!window.Platform || !window.Platform.askAi) return;

            drawer.classList.remove('hidden');
            drawer.innerHTML = '<div style="font-size:13px; color:#2563eb; padding:8px;">⏳ جاري توليد بطاقات المراجعة التفاعلية من ملاحظتك...</div>';

            try {
                const raw = await window.Platform.askAi(
                    `حوّل هذا المحتوى إلى 5 بطاقات مراجعة (سؤال وجواب قصير). أعد النتيجة حصراً بصيغة JSON array صالحة بدون أي نص خارجي هكذا: [{"q":"السؤال","a":"الجواب"}]\n\nالمحتوى:\n${noteTxt}`,
                    {
                        taskProfile: 'quiz',
                        systemInstruction: 'أعد JSON array فقط بصيغة [{"q":"...","a":"..."}].'
                    }
                );
                const match = String(raw || '').match(/\[[\s\S]*\]/);
                const cards = match ? JSON.parse(match[0]) : [];
                if (!Array.isArray(cards) || !cards.length) throw new Error('تعذر استخراج البطاقات');

                let idx = 0;
                let flipped = false;

                function drawCard() {
                    const c = cards[idx] || { q: '', a: '' };
                    drawer.innerHTML = '';
                    const head = document.createElement('div');
                    head.className = 'note-drawer-head';
                    head.innerHTML = `<strong>🃏 بطاقات المراجعة (${idx + 1} / ${cards.length})</strong>`;
                    const close = document.createElement('button');
                    close.type = 'button';
                    close.className = 'word-tool-btn';
                    close.textContent = '✕';
                    close.onclick = () => drawer.classList.add('hidden');
                    head.appendChild(close);

                    const cardBox = document.createElement('div');
                    cardBox.className = 'note-flashcard-box' + (flipped ? ' flipped' : '');
                    const label = document.createElement('div');
                    label.className = 'note-flashcard-label';
                    label.textContent = flipped ? '✅ الإجابة (اضغط للرجوع للسؤال)' : '❓ السؤال (اضغط لإظهار الإجابة)';
                    const body = document.createElement('div');
                    body.className = 'note-flashcard-text';
                    body.textContent = flipped ? (c.a || '') : (c.q || '');
                    cardBox.append(label, body);
                    cardBox.onclick = () => { flipped = !flipped; drawCard(); };

                    const nav = document.createElement('div');
                    nav.style.cssText = 'display:flex; justify-content:space-between; gap:8px; margin-top:8px;';
                    const prev = document.createElement('button');
                    prev.type = 'button';
                    prev.className = 'word-tool-btn';
                    prev.textContent = '➡️ السابق';
                    prev.disabled = idx === 0;
                    prev.onclick = () => { idx = Math.max(0, idx - 1); flipped = false; drawCard(); };

                    const flipBtn = document.createElement('button');
                    flipBtn.type = 'button';
                    flipBtn.className = 'word-tool-btn';
                    flipBtn.textContent = '🔄 قلب البطاقة';
                    flipBtn.onclick = () => { flipped = !flipped; drawCard(); };

                    const next = document.createElement('button');
                    next.type = 'button';
                    next.className = 'word-tool-btn';
                    next.textContent = 'التالي ⬅️';
                    next.disabled = idx === cards.length - 1;
                    next.onclick = () => { idx = Math.min(cards.length - 1, idx + 1); flipped = false; drawCard(); };

                    nav.append(prev, flipBtn, next);
                    drawer.append(head, cardBox, nav);
                }

                drawCard();
            } catch (err) {
                drawer.innerHTML = `<div style="font-size:12px; color:#e30b0b; padding:8px;">⚠️ ${escapeHtml(err.message || 'تعذر توليد البطاقات الآن')}</div>`;
            }
        }

        async function speakActiveNoteWithTts() {
            if (!window.Platform || !window.Platform.speakText) return;
            const sel = window.getSelection();
            const txt = (sel && sel.toString().trim()) || getEditorPlainText();
            if (!txt) { showToast('لا يوجد نص لقراءته صوتياً', true); return; }
            const statusEl = document.getElementById('noteAiInlineStatus');
            if (statusEl) statusEl.textContent = '⏳ جاري تجهيز الصوت...';
            try {
                await window.Platform.speakText(txt.slice(0, 900));
                if (statusEl) statusEl.textContent = '🔊 قيد التشغيل';
                setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 3000);
            } catch (err) {
                if (statusEl) statusEl.textContent = '⚠️ ' + (err.message || 'تعذر التشغيل الصوتي');
            }
        }

        function openDocSwitcherModal() {
            let modal = document.getElementById('docSwitcherModal');
            if (!modal) {
                modal = document.createElement('div');
                modal.id = 'docSwitcherModal';
                modal.className = 'modal-overlay';
                modal.onclick = (e) => { if (e.target === modal) closeDocSwitcherModal(); };
                modal.innerHTML = `
                    <div class="modal-box" onclick="event.stopPropagation()" style="max-width:440px;">
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
                            <h3 style="color:var(--accent); margin:0;">📚 إدارة المستندات</h3>
                            <button type="button" onclick="closeDocSwitcherModal()" class="word-tool-btn">✕</button>
                        </div>
                        <div style="display:flex; gap:8px; margin-bottom:10px;">
                            <button type="button" class="btn" onclick="createNewNote(); closeDocSwitcherModal();" style="flex:1; background:#10b981; font-size:13px;">+ مستند جديد</button>
                        </div>
                        <input type="text" id="docSwitcherSearch" placeholder="ابحث في المستندات..." style="width:100%; padding:9px 12px; background:var(--bg-dark); color:#0f172a; border:1px solid var(--border); border-radius:8px; font-size:13px; margin-bottom:10px;" oninput="renderDocSwitcherList()">
                        <div id="docSwitcherList" style="max-height:300px; overflow-y:auto; display:flex; flex-direction:column; gap:6px;"></div>
                    </div>
                `;
                document.body.appendChild(modal);
            }
            renderDocSwitcherList();
            modal.classList.remove('hidden');
        }

        function closeDocSwitcherModal() {
            const modal = document.getElementById('docSwitcherModal');
            if (modal) modal.classList.add('hidden');
        }

        function renderDocSwitcherList() {
            const container = document.getElementById('docSwitcherList');
            if (!container) return;
            const query = (document.getElementById('docSwitcherSearch')?.value || '').trim().toLowerCase();
            container.innerHTML = '';
            const filtered = (notesList || [])
                .filter(n => !query || (n.title || '').toLowerCase().includes(query) || (n.tag || '').toLowerCase().includes(query) || (n.content || '').toLowerCase().includes(query))
                .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
            if (!filtered.length) {
                container.innerHTML = '<div style="font-size:12px; color:#64748b; text-align:center; padding:12px;">لا توجد مستندات مطابقة</div>';
                return;
            }
            filtered.forEach(note => {
                const row = document.createElement('div');
                row.className = 'doc-switcher-row' + (note.id === activeNoteId ? ' is-active' : '');

                const pickBtn = document.createElement('button');
                pickBtn.type = 'button';
                pickBtn.className = 'doc-switcher-pick';
                const utils = window.NoteGraphPdfUtils;
                const summary = (utils && typeof utils.getNoteAttachmentSummary === 'function')
                    ? utils.getNoteAttachmentSummary(note)
                    : { graphCount: 0, previewImageSrc: '', latestFormula: '', latestScaleLegend: '' };
                const thumbHtml = summary.previewImageSrc
                    ? `<img class="doc-switcher-thumb" src="${escapeHtml(summary.previewImageSrc)}" alt="${escapeHtml(summary.latestFormula || 'منحنى')}" />`
                    : '';
                const metaBadge = summary.graphCount
                    ? `<span class="doc-switcher-formula math-bidi-isolate" dir="ltr" style="unicode-bidi:isolate;" title="${escapeHtml(summary.latestScaleLegend || '')}">📈 ${escapeHtml(summary.latestFormula || `${summary.graphCount} منحنى`)}</span>`
                    : '';
                pickBtn.innerHTML = `${thumbHtml}<span class="doc-switcher-copy"><span class="doc-switcher-title">${note.pinned ? '📌 ' : ''}${escapeHtml(note.tag || '📝')} ${escapeHtml(note.title || 'بدون عنوان')}</span>${metaBadge}</span><span class="doc-switcher-hint">${note.id === activeNoteId ? 'مفتوح حالياً' : 'فتح ↵'}</span>`;
                pickBtn.onclick = () => { selectNote(note.id); closeDocSwitcherModal(); showToast(`تم فتح المستند: ${note.title || ''}`); };
                row.appendChild(pickBtn);

                if (notesList.length > 1) {
                    const delBtn = document.createElement('button');
                    delBtn.type = 'button';
                    delBtn.className = 'doc-switcher-del';
                    delBtn.title = 'حذف المستند';
                    delBtn.textContent = '🗑️';
                    delBtn.onclick = (e) => {
                        e.stopPropagation();
                        deleteNote(note.id);
                    };
                    row.appendChild(delBtn);
                }
                container.appendChild(row);
            });
        }

