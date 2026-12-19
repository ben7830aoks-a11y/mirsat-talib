        /* ==================== دفتر الملاحظات (Word Studio Engine) ==================== */
        let wordZoomPercent = 100;
        let isWordFullscreen = false;
        let wordAutoSaveTimer = null;
        let selectedGraphId = null;
        let graphSelectionListenersBound = false;
        let activeGraphResize = null;
        let activeGraphDrag = null;
        let graphPressState = null;
        let graphSuppressNextClick = false;
        const GRAPH_LONG_PRESS_MS = 400;
        const GRAPH_PRESS_MOVE_TOLERANCE_PX = 8;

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

        function cancelGraphPress() {
            if (!graphPressState) return;
            clearTimeout(graphPressState.timer);
            if (graphPressState.card) graphPressState.card.classList.remove('is-pressing');
            graphPressState = null;
        }

        function clearGraphSnapGuides() {
            const container = document.getElementById('noteGraphAttachments');
            if (!container) return;
            container.querySelectorAll('.graph-snap-guide').forEach(el => el.remove());
        }

        function renderGraphSnapGuides(container, guides, cardRect, stageRect, sheetRect) {
            if (!container) return;
            clearGraphSnapGuides();
            if (!guides) return;
            const cRect = container.getBoundingClientRect();
            const makeGuide = (cls, styleCss) => {
                const line = document.createElement('div');
                line.className = `graph-snap-guide ${cls} no-print`;
                line.setAttribute('aria-hidden', 'true');
                line.style.cssText = styleCss;
                container.appendChild(line);
            };
            if (guides.left) {
                makeGuide('is-vertical', `left:${Math.round(sheetRect.left - cRect.left)}px;top:0;bottom:0;`);
            }
            if (guides.right) {
                makeGuide('is-vertical', `left:${Math.round(sheetRect.right - cRect.left)}px;top:0;bottom:0;`);
            }
            if (guides.centerX) {
                makeGuide('is-vertical is-center', `left:${Math.round((sheetRect.left + sheetRect.width / 2) - cRect.left)}px;top:0;bottom:0;`);
            }
            if (guides.originY && stageRect && cardRect) {
                const originMidY = (stageRect.top - cRect.top) + (cardRect.height / 2);
                makeGuide('is-horizontal', `top:${Math.round(originMidY)}px;left:0;right:0;`);
            }
        }

        function cancelGraphDrag(restorePosition) {
            if (!activeGraphDrag) return;
            const d = activeGraphDrag;
            activeGraphDrag = null;
            clearGraphSnapGuides();
            if (d.card) {
                d.card.classList.remove('drag-source', 'is-dragging', 'is-pressing');
                if (restorePosition) {
                    const rx = d.startOffsetX || 0;
                    const ry = d.startOffsetY || 0;
                    d.card.style.transform = (rx !== 0 || ry !== 0) ? `translate(${rx}px, ${ry}px)` : '';
                }
                if (typeof d.card.releasePointerCapture === 'function' && d.pointerId != null) {
                    try { d.card.releasePointerCapture(d.pointerId); } catch (_) {}
                }
            }
            if (d.sizeBadge) d.sizeBadge.classList.add('hidden');
            if (d.stage) d.stage.classList.remove('is-dragging');
            const container = document.getElementById('noteGraphAttachments');
            if (container) container.classList.remove('is-dragging-graph');
        }

        function startGraphDrag(noteId, graphId, stage, card, pointerId, clientX, clientY, startOffsetX, startOffsetY) {
            if (activeGraphDrag || activeGraphResize) return;
            if (document.body && document.body.classList && document.body.classList.contains('ssp-printing-pdf')) return;
            if (!card || !stage || !card.isConnected) return;

            const container = document.getElementById('noteGraphAttachments');
            if (!container) return;

            setSelectedGraphId(graphId);
            const cardRect = card.getBoundingClientRect();
            const stageRect = stage.getBoundingClientRect();
            const sheetEl = document.getElementById('wordRichEditor') || container;
            const sheetRect = sheetEl.getBoundingClientRect();
            const sizeBadge = card.querySelector('.note-graph-size-badge');

            const baseLeft = cardRect.left - (startOffsetX || 0);
            card.classList.remove('is-pressing');
            card.classList.add('is-dragging');
            stage.classList.add('is-dragging');
            container.classList.add('is-dragging-graph');
            if (typeof card.setPointerCapture === 'function' && pointerId != null) {
                try { card.setPointerCapture(pointerId); } catch (_) {}
            }
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                try { navigator.vibrate(25); } catch (_) {}
            }

            activeGraphDrag = {
                noteId,
                graphId: String(graphId),
                container,
                stage,
                card,
                sizeBadge,
                pointerId,
                startClientX: clientX,
                startClientY: clientY,
                startOffsetX: Number(startOffsetX) || 0,
                startOffsetY: Number(startOffsetY) || 0,
                currentX: Number(startOffsetX) || 0,
                currentY: Number(startOffsetY) || 0,
                baseLeft,
                cardWidth: cardRect.width,
                cardRect,
                stageRect,
                sheetRect,
                moved: false
            };
        }

        function applyGraphDragMove(clientX, clientY) {
            if (!activeGraphDrag) return;
            const d = activeGraphDrag;
            const rawX = d.startOffsetX + (clientX - d.startClientX);
            const rawY = d.startOffsetY + (clientY - d.startClientY);
            const utils = window.NoteGraphPdfUtils;
            const snapped = (utils && typeof utils.computeGraphSnapOffset === 'function')
                ? utils.computeGraphSnapOffset({
                    rawX,
                    rawY,
                    baseLeft: d.baseLeft,
                    cardWidth: d.cardWidth,
                    sheetLeft: d.sheetRect.left,
                    sheetWidth: d.sheetRect.width,
                    snapThreshold: 8
                })
                : { x: Math.round(rawX * 10) / 10, y: Math.round(rawY * 10) / 10, guides: { left: false, right: false, centerX: false, originY: false } };

            d.currentX = snapped.x;
            d.currentY = snapped.y;
            d.moved = d.moved || Math.hypot(clientX - d.startClientX, clientY - d.startClientY) > 2;
            d.card.style.transform = (snapped.x !== 0 || snapped.y !== 0) ? `translate(${snapped.x}px, ${snapped.y}px)` : '';
            d.card.classList.toggle('has-offset', snapped.x !== 0 || snapped.y !== 0);
            renderGraphSnapGuides(d.container, snapped.guides, d.cardRect, d.stageRect, d.sheetRect);

            if (d.sizeBadge) {
                const tag = snapped.guides.centerX ? ' • وسط' : (snapped.guides.left ? ' • هامش يسار' : (snapped.guides.right ? ' • هامش يمين' : ''));
                d.sizeBadge.textContent = `x: ${Math.round(snapped.x)}px, y: ${Math.round(snapped.y)}px${tag}`;
                d.sizeBadge.classList.remove('hidden');
            }
        }

        function setSelectedGraphId(graphId) {
            selectedGraphId = graphId ? String(graphId) : null;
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
            container.classList.toggle('has-selected-graph', Boolean(selectedGraphId));
        }
        window.setSelectedGraphId = setSelectedGraphId;
        window.getSelectedGraphId = function () { return selectedGraphId; };

        function bindGraphSelectionDismissListeners() {
            if (graphSelectionListenersBound) return;
            graphSelectionListenersBound = true;
            document.addEventListener('pointerdown', (ev) => {
                if (activeGraphResize || activeGraphDrag) return;
                if (!selectedGraphId) return;
                const target = ev.target;
                if (!target || typeof target.closest !== 'function') {
                    cancelGraphPress();
                    setSelectedGraphId(null);
                    return;
                }
                const insideCard = target.closest('.note-graph-card');
                if (insideCard && String(insideCard.getAttribute('data-graph-id')) === selectedGraphId) {
                    return;
                }
                cancelGraphPress();
                setSelectedGraphId(null);
            }, true);

            document.addEventListener('pointermove', (ev) => {
                if (activeGraphDrag) {
                    ev.preventDefault();
                    applyGraphDragMove(ev.clientX, ev.clientY);
                    return;
                }
                if (graphPressState) {
                    const dist = Math.hypot(ev.clientX - graphPressState.startX, ev.clientY - graphPressState.startY);
                    // On desktop mouse, moving > 4px starts free-drag immediately without waiting 400ms
                    if (graphPressState.pointerType === 'mouse' && dist > 4) {
                        const ps = graphPressState;
                        cancelGraphPress();
                        startGraphDrag(ps.noteId, ps.graphId, ps.stage, ps.card, ps.pointerId, ps.startX, ps.startY, ps.startOffsetX, ps.startOffsetY);
                        applyGraphDragMove(ev.clientX, ev.clientY);
                        return;
                    }
                    // On touch/pen, early movement/scroll cancels the long-press cleanly
                    if (dist > GRAPH_PRESS_MOVE_TOLERANCE_PX) {
                        cancelGraphPress();
                    }
                }
            }, { passive: false });

            const finishGraphPointer = (ev, cancelled) => {
                if (graphPressState) cancelGraphPress();
                if (!activeGraphDrag) return;
                const { noteId, graphId, currentX, currentY, moved } = activeGraphDrag;
                cancelGraphDrag(cancelled);
                if (moved) {
                    graphSuppressNextClick = true;
                    setTimeout(() => { graphSuppressNextClick = false; }, 120);
                }
                if (!cancelled && moved && typeof window.updateNoteGraphLayout === 'function') {
                    window.updateNoteGraphLayout(noteId, graphId, { x: currentX, y: currentY });
                }
            };

            document.addEventListener('pointerup', (ev) => finishGraphPointer(ev, false));
            document.addEventListener('pointercancel', (ev) => finishGraphPointer(ev, true));

            document.addEventListener('contextmenu', (ev) => {
                if (graphPressState || activeGraphDrag) {
                    ev.preventDefault();
                    return;
                }
                if (ev.target && ev.target.closest && ev.target.closest('.note-graph-card')) {
                    ev.preventDefault();
                }
            });

            document.addEventListener('keydown', (ev) => {
                if (ev.key === 'Escape') {
                    const hadActive = Boolean(selectedGraphId || graphPressState || activeGraphDrag);
                    if (graphPressState) cancelGraphPress();
                    if (activeGraphDrag) cancelGraphDrag(true);
                    if (selectedGraphId) setSelectedGraphId(null);
                    if (hadActive) ev.stopPropagation();
                }
            });
        }

        function computeGraphResizeStep(handle, editorW, startW, startH, dx, dy, aspectRatio) {
            const edUtils = window.NoteEditorUtils;
            if (edUtils && typeof edUtils.computeBoxResize === 'function') {
                return edUtils.computeBoxResize({
                    handle,
                    editorW,
                    startW,
                    startH,
                    dx,
                    dy,
                    minPct: 25,
                    maxPct: 100,
                    aspectRatio
                });
            }
            const signX = (handle === 'tr' || handle === 'br' || handle === 'mr') ? 1 : -1;
            const rawPct = ((startW + signX * dx) / Math.max(120, editorW)) * 100;
            return {
                mode: 'corner',
                widthPct: Math.round(Math.min(100, Math.max(25, rawPct)) * 10) / 10,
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

                    const stageRect = stage.getBoundingClientRect();
                    const cardRect = card.getBoundingClientRect();
                    const editorW = Math.max(160, stageRect.width || 600);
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
                    let latestPct = Math.round(Math.min(100, Math.max(25, (startW / editorW) * 100)) * 10) / 10;
                    const pointerId = ev.pointerId;
                    if (typeof h.setPointerCapture === 'function') {
                        try { h.setPointerCapture(pointerId); } catch (_) {}
                    }
                    activeGraphResize = { graphId, corner };
                    card.classList.add('is-resizing');

                    const onMove = (moveEv) => {
                        const dx = moveEv.clientX - startX;
                        const dy = moveEv.clientY - startY;
                        const res = computeGraphResizeStep(corner, editorW, startW, startH, dx, dy, aspectRatio);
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

        function renderNoteGraphAttachments(note) {
            bindGraphSelectionDismissListeners();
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
                container.classList.remove('has-selected-graph');
                return;
            }
            if (selectedGraphId && !graphs.some(g => String(g.id) === selectedGraphId)) {
                selectedGraphId = null;
            }
            container.classList.remove('hidden');
            container.classList.toggle('has-selected-graph', Boolean(selectedGraphId));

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

                const offsetX = (utils && typeof utils.normalizeGraphOffset === 'function') ? utils.normalizeGraphOffset(g.x, 800) : (Number(g.x) || 0);
                const offsetY = (utils && typeof utils.normalizeGraphOffset === 'function') ? utils.normalizeGraphOffset(g.y, 1200) : (Number(g.y) || 0);
                const hasOffset = offsetX !== 0 || offsetY !== 0;

                // Outer LTR stage guarantees physical left/center/right alignment never flips under RTL
                const stage = document.createElement('div');
                stage.className = `note-graph-stage align-${align}${flow === 'wrap' ? ' is-wrap' : ''}`;
                stage.setAttribute('dir', 'ltr');

                const card = document.createElement('figure');
                card.className = `note-graph-card mode-${displayMode} align-${align}${hasCustomWidth ? ' is-resized' : ''}${hasOffset ? ' has-offset' : ''}${selectedGraphId === gid ? ' is-selected' : ''}`;
                card.setAttribute('dir', 'rtl');
                card.setAttribute('data-graph-id', gid);
                card.setAttribute('data-align', align);
                card.setAttribute('data-display-mode', displayMode);
                card.setAttribute('data-flow', flow);
                card.setAttribute('data-x', String(offsetX));
                card.setAttribute('data-y', String(offsetY));
                card.setAttribute('tabindex', '0');
                if (hasCustomWidth) {
                    card.style.width = `${widthPct}%`;
                }
                if (hasOffset) {
                    card.style.transform = `translate(${offsetX}px, ${offsetY}px)`;
                }

                // Free-drag: immediate on desktop mouse drag, long-press (~400ms) on touch/pen
                card.addEventListener('pointerdown', (ev) => {
                    if (document.body && document.body.classList && document.body.classList.contains('ssp-printing-pdf')) return;
                    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
                    if (ev.target && ev.target.closest && ev.target.closest('.note-graph-float-bar, .note-graph-inline-editor, .ni-h')) {
                        return;
                    }
                    cancelGraphPress();
                    const pId = ev.pointerId;
                    const pType = ev.pointerType || 'mouse';
                    const sx = ev.clientX;
                    const sy = ev.clientY;
                    let timer = null;
                    if (pType !== 'mouse') {
                        card.classList.add('is-pressing');
                        timer = setTimeout(() => {
                            if (!graphPressState || graphPressState.card !== card) return;
                            graphPressState = null;
                            startGraphDrag(note.id, gid, stage, card, pId, sx, sy, offsetX, offsetY);
                        }, GRAPH_LONG_PRESS_MS);
                    }
                    graphPressState = { timer, graphId: gid, noteId: note.id, card, stage, pointerId: pId, pointerType: pType, startX: sx, startY: sy, startOffsetX: offsetX, startOffsetY: offsetY };
                });

                // Click-to-select behavior (like image blocks in a document editor)
                card.addEventListener('click', (ev) => {
                    if (graphSuppressNextClick) {
                        ev.preventDefault();
                        ev.stopPropagation();
                        return;
                    }
                    if (ev.target && ev.target.closest && ev.target.closest('.note-graph-float-bar, .note-graph-inline-editor, .ni-h')) {
                        return;
                    }
                    ev.stopPropagation();
                    setSelectedGraphId(gid);
                });
                card.addEventListener('keydown', (ev) => {
                    if (ev.key === 'Escape') {
                        cancelGraphPress();
                        cancelGraphDrag(true);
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
                    ab.className = `ng-fb-btn${align === def.key ? ' is-active' : ''}`;
                    ab.title = def.title;
                    ab.textContent = def.label;
                    ab.setAttribute('aria-label', def.title);
                    ab.setAttribute('aria-pressed', align === def.key ? 'true' : 'false');
                    ab.onclick = (ev) => {
                        ev.stopPropagation();
                        window.updateNoteGraphLayout(note.id, gid, { align: def.key, x: 0 });
                    };
                    alignGroup.appendChild(ab);
                });
                floatBar.appendChild(alignGroup);

                if (hasOffset) {
                    const resetPosBtn = document.createElement('button');
                    resetPosBtn.type = 'button';
                    resetPosBtn.className = 'ng-fb-btn ng-fb-text';
                    resetPosBtn.title = 'إعادة ضبط موضع المنحنى (x=0, y=0)';
                    resetPosBtn.textContent = '↺ الموضع';
                    resetPosBtn.onclick = (ev) => {
                        ev.stopPropagation();
                        window.updateNoteGraphLayout(note.id, gid, { x: 0, y: 0 });
                    };
                    floatBar.appendChild(resetPosBtn);
                }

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
            const nextX = ('x' in p)
                ? (utils && utils.normalizeGraphOffset ? utils.normalizeGraphOffset(p.x, 800) : (Number(p.x) || 0))
                : (utils && utils.normalizeGraphOffset ? utils.normalizeGraphOffset(prev.x, 800) : (Number(prev.x) || 0));
            const nextY = ('y' in p)
                ? (utils && utils.normalizeGraphOffset ? utils.normalizeGraphOffset(p.y, 1200) : (Number(p.y) || 0))
                : (utils && utils.normalizeGraphOffset ? utils.normalizeGraphOffset(prev.y, 1200) : (Number(prev.y) || 0));

            note.attachments[idx] = {
                ...prev,
                align: nextAlign,
                displayMode: nextMode,
                flow: nextFlow,
                widthPercent: nextWidthPct,
                widthCm: nextWidthCm,
                x: nextX,
                y: nextY,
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
            cancelGraphPress();
            cancelGraphDrag();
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
            cancelGraphPress();
            cancelGraphDrag();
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
            tmp.querySelectorAll('.note-el-del-btn, .nt-grip, .ni-h, .ni-rot, .note-graph-float-bar, .note-graph-inline-editor, .note-graph-size-badge, .graph-card-actions, .graph-drop-indicator, .graph-snap-guide, .drag-ghost').forEach(el => el.remove());
            tmp.querySelectorAll('.is-selected, .is-image-selected, .is-dragging, .is-pressing, .drag-source, .is-dragging-graph').forEach(el => el.classList.remove('is-selected', 'is-image-selected', 'is-dragging', 'is-pressing', 'drag-source', 'is-dragging-graph'));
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

        function openCleanPrintView(markupHtml, docTitle) {
            const prev = document.getElementById('sspPrintOnlyHost');
            if (prev) prev.remove();
            const host = document.createElement('div');
            host.id = 'sspPrintOnlyHost';
            host.setAttribute('dir', 'rtl');
            host.innerHTML = markupHtml;
            document.body.appendChild(host);
            document.body.classList.add('ssp-printing-pdf');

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

        async function exportNotesCollectionAsPDF(targetNotes, opts) {
            const options = opts || {};
            const list = (Array.isArray(targetNotes) ? targetNotes : [targetNotes])
                .filter(Boolean)
                .map(normalizeNoteWithUtils);
            if (!list.length) {
                showToast('لا توجد ملاحظات لتصديرها', true);
                return;
            }
            // Exit any active selection/press/drag before flushing and building print markup
            cancelGraphPress();
            cancelGraphDrag();
            setSelectedGraphId(null);
            // Keep active note edits flushed before reading notesList
            updateCurrentNoteContent();

            const docTitle = String(options.title || (list.length > 1 ? 'مجموعة ملاحظات مرساة طالب' : (list[0].title || 'مستند'))).trim();
            const safeName = `${docTitle.replace(/[\\/:*?"<>|]/g, '_') || 'document'}.pdf`;
            const retryFn = () => exportNotesCollectionAsPDF(targetNotes, options);
            const utils = window.NoteGraphPdfUtils;

            setPdfExportStatus('loading', '⏳ جاري تجهيز الخط العربي والمنحنيات لتصدير PDF...');
            showToast('جاري تجهيز ملف PDF...');

            let sandbox = null;
            try {
                // 1. Wait for Arabic fonts (IBM Plex Sans Arabic / Cairo) so text shapes cleanly
                if (utils && typeof utils.waitForArabicFonts === 'function') {
                    await utils.waitForArabicFonts(4000);
                }

                // 2. Build dedicated clean RTL print/PDF markup (white bg, isolated math, avoid page splits)
                const markupHtml = (utils && typeof utils.buildPdfDocumentMarkup === 'function')
                    ? utils.buildPdfDocumentMarkup(list, {
                        title: docTitle,
                        pageBreakBetweenNotes: Boolean(options.pageBreakBetweenNotes)
                    })
                    : `<div dir="rtl" style="font-family:'IBM Plex Sans Arabic',Tahoma,Arial,sans-serif;background:#fff;color:#0f172a;padding:24px;"><h1>${escapeHtml(docTitle)}</h1>${getCleanEditorHtmlForExport()}</div>`;

                const printFallback = () => openCleanPrintView(markupHtml, docTitle);

                // 3. Render in an offscreen fixed 190mm (718px at 96dpi) A4 printable-width container
                // so SVG grids sized in physical cm map 1:1 to real centimeters on printed A4 paper.
                const pdfWidthPx = (utils && Number(utils.PRINTABLE_A4_WIDTH_PX)) || 718;
                sandbox = document.createElement('div');
                sandbox.className = 'ssp-pdf-sandbox';
                sandbox.setAttribute('dir', 'rtl');
                sandbox.style.cssText = `position:fixed;left:-10000px;top:0;width:${pdfWidthPx}px;max-width:${pdfWidthPx}px;background:#ffffff;color:#0f172a;z-index:-1;pointer-events:none;`;
                sandbox.innerHTML = markupHtml;
                document.body.appendChild(sandbox);

                // Ensure any protected /api/images/... sources are converted to safe blob URLs before decode
                const imgEls = Array.from(sandbox.querySelectorAll('img'));
                if (window.ImageServer && typeof window.ImageServer.fetchAuthorizedBlobUrl === 'function') {
                    for (const img of imgEls) {
                        const raw = img.getAttribute('src') || '';
                        if (raw && typeof window.ImageServer.isProtectedApiMediaUrl === 'function' && window.ImageServer.isProtectedApiMediaUrl(raw)) {
                            try {
                                const blobUrl = await window.ImageServer.fetchAuthorizedBlobUrl(raw);
                                if (blobUrl) img.setAttribute('src', blobUrl);
                            } catch (_) {}
                        }
                    }
                }

                // 4. Await img.complete + img.decode() and substitute clear notices for any broken images
                let imgReport = { total: 0, loaded: 0, failed: 0, failedItems: [] };
                if (utils && typeof utils.waitForImagesDecoded === 'function') {
                    imgReport = await utils.waitForImagesDecoded(sandbox, 6000);
                }

                if (typeof window.html2pdf !== 'function') {
                    setPdfExportStatus('warn', '⚠️ مكتبة PDF غير متاحة حالياً — استخدم طباعة المتصفح لحفظ PDF بدقة RTL.', {
                        onRetry: retryFn,
                        onPrint: printFallback
                    });
                    printFallback();
                    return;
                }

                setPdfExportStatus('loading', `⏳ جاري إنشاء صفحات PDF (${list.length} ${list.length > 1 ? 'ملاحظات' : 'ملاحظة'}${imgReport.loaded ? `، ${imgReport.loaded} صورة` : ''})...`);

                await window.html2pdf().set({
                    margin: [10, 10, 10, 10],
                    filename: safeName,
                    image: { type: 'jpeg', quality: 0.94 },
                    html2canvas: {
                        scale: 2,
                        useCORS: true,
                        allowTaint: false,
                        backgroundColor: '#ffffff',
                        windowWidth: 794,
                        scrollX: 0,
                        scrollY: 0,
                        letterRendering: false
                    },
                    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
                    pagebreak: {
                        mode: ['css', 'legacy'],
                        avoid: ['.pdf-graph-card', '.pdf-image-fallback-notice', '.katex-formula-block', '.note-callout', 'figure', '.note-img', 'table', 'tr']
                    }
                }).from(sandbox).save();

                if (imgReport.failed > 0) {
                    setPdfExportStatus('warn', `✓ تم تصدير PDF بنجاح مع تعذر تضمين ${imgReport.failed} صورة (تم وضع تنبيه بديل مكانها).`, {
                        onRetry: retryFn,
                        onPrint: printFallback
                    });
                    showToast(`تم تحميل PDF مع تنبيه حول ${imgReport.failed} صورة`, true);
                } else {
                    setPdfExportStatus('success', `✅ تم تصدير "${safeName}" بنجاح بدقة RTL عالية.`);
                    showToast('تم تحميل المستند بصيغة PDF 📄');
                    setTimeout(() => {
                        const cur = document.getElementById('notePdfExportStatus');
                        if (cur && cur.classList.contains('is-success')) setPdfExportStatus('hidden');
                    }, 5000);
                }
            } catch (err) {
                console.error('[exportNoteAsPDF]', err);
                const msg = (err && err.message) ? err.message : 'تعذر إنشاء ملف PDF';
                const utils2 = window.NoteGraphPdfUtils;
                const fallbackMarkup = (utils2 && typeof utils2.buildPdfDocumentMarkup === 'function')
                    ? utils2.buildPdfDocumentMarkup(list, { title: docTitle, pageBreakBetweenNotes: Boolean(options.pageBreakBetweenNotes) })
                    : '';
                setPdfExportStatus('error', `⚠️ فشل تصدير PDF (${msg}). يمكنك إعادة المحاولة أو الحفظ عبر طباعة المتصفح.`, {
                    onRetry: retryFn,
                    onPrint: fallbackMarkup ? (() => openCleanPrintView(fallbackMarkup, docTitle)) : (() => window.print())
                });
                showToast('تعذر تصدير PDF — جرب إعادة المحاولة أو طباعة المتصفح', true);
            } finally {
                if (sandbox && sandbox.parentNode) sandbox.parentNode.removeChild(sandbox);
            }
        }

        async function exportNoteAsPDF() {
            updateCurrentNoteContent();
            const note = notesList.find(n => n.id === activeNoteId) || notesList[0];
            if (!note) {
                showToast('لا توجد ملاحظة مفتوحة لتصديرها', true);
                return;
            }
            const title = (document.getElementById('activeNoteTitle')?.value || note.title || 'مستند').trim();
            const liveNote = { ...note, title, htmlContent: getCleanEditorHtmlForExport(), content: getEditorPlainText() };
            return exportNotesCollectionAsPDF([liveNote], { title, pageBreakBetweenNotes: false });
        }

        async function exportAllNotesAsPDF() {
            updateCurrentNoteContent();
            if (!Array.isArray(notesList) || !notesList.length) {
                showToast('لا توجد ملاحظات لتصديرها', true);
                return;
            }
            const ordered = [...notesList].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
            return exportNotesCollectionAsPDF(ordered, {
                title: 'ملاحظات مرساة طالب الكاملة',
                pageBreakBetweenNotes: false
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

