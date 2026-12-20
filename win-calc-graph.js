        /* ==================== الآلة الحاسبة والرسوم البيانية (Workbench) ==================== */
        const CALC_HISTORY_KEY = 'mirsatCalcHistoryV1';
        const CALC_ANGLE_KEY = 'mirsatCalcAngleModeV1';
        let calcAngleMode = (function () {
            try { return localStorage.getItem(CALC_ANGLE_KEY) === 'DEG' ? 'DEG' : 'RAD'; } catch (_) { return 'RAD'; }
        })();
        let calcHistory = (function () {
            try {
                const parsed = JSON.parse(localStorage.getItem(CALC_HISTORY_KEY) || '[]');
                return Array.isArray(parsed) ? parsed : [];
            } catch (_) { return []; }
        })();
        let calcLastAns = '';
        let calcLastEvaluatedResult = '';
        let calcActiveDrawerKey = null;
        let calcGraphVisible = false;

        const CALC_DRAWER_TITLES = {
            fx: 'الرموز العلمية',
            history: 'سجل المعادلات',
            gpa: 'حساب المعدل الفصلي'
        };

        function getCalcEngine() {
            return window.CalcEngineUtils || null;
        }

        function saveCalcHistory() {
            try { localStorage.setItem(CALC_HISTORY_KEY, JSON.stringify(calcHistory.slice(0, 40))); } catch (_) {}
        }

        function syncCalcAngleUi() {
            const degBtn = document.getElementById('calcDegBtn');
            const radBtn = document.getElementById('calcRadBtn');
            const ind = document.getElementById('calcAngleIndicator');
            const isDeg = calcAngleMode === 'DEG';
            if (degBtn) {
                degBtn.classList.toggle('is-active', isDeg);
                degBtn.setAttribute('aria-pressed', isDeg ? 'true' : 'false');
            }
            if (radBtn) {
                radBtn.classList.toggle('is-active', !isDeg);
                radBtn.setAttribute('aria-pressed', !isDeg ? 'true' : 'false');
            }
            if (ind) {
                ind.textContent = calcAngleMode;
                ind.setAttribute('title', isDeg ? 'النظام الحالي: درجات (DEG) — اضغط للتبديل إلى RAD' : 'النظام الحالي: راديان (RAD) — اضغط للتبديل إلى DEG');
            }
        }

        function setCalcAngleMode(mode) {
            calcAngleMode = String(mode || '').toUpperCase() === 'DEG' ? 'DEG' : 'RAD';
            try { localStorage.setItem(CALC_ANGLE_KEY, calcAngleMode); } catch (_) {}
            syncCalcAngleUi();
            updateCalcDisplayState(false);
            if (calcGraphVisible && typeof drawGraph === 'function') {
                drawGraph({ instant: true, silent: true });
            }
        }

        function toggleCalcAngleMode() {
            setCalcAngleMode(calcAngleMode === 'DEG' ? 'RAD' : 'DEG');
        }

        function closeCalcDrawer() {
            calcActiveDrawerKey = null;
            const drawer = document.getElementById('calcDrawer');
            const backdrop = document.getElementById('calcDrawerBackdrop');
            if (drawer) drawer.classList.add('hidden');
            if (backdrop) {
                backdrop.classList.remove('is-open');
                backdrop.setAttribute('aria-hidden', 'true');
            }
            document.querySelectorAll('#subtab-calcGraph .calc-rail-btn[data-calc-drawer]').forEach((btn) => {
                btn.classList.remove('is-active');
                btn.setAttribute('aria-expanded', 'false');
            });
        }

        function openCalcDrawer(paneKey) {
            if (!paneKey) return;
            const drawer = document.getElementById('calcDrawer');
            const backdrop = document.getElementById('calcDrawerBackdrop');
            const titleEl = document.getElementById('calcDrawerTitle');
            if (!drawer) return;

            if (calcActiveDrawerKey === paneKey) {
                closeCalcDrawer();
                return;
            }
            calcActiveDrawerKey = paneKey;
            drawer.classList.remove('hidden');
            if (backdrop) {
                backdrop.classList.add('is-open');
                backdrop.setAttribute('aria-hidden', 'false');
            }
            if (titleEl && CALC_DRAWER_TITLES[paneKey]) {
                titleEl.textContent = CALC_DRAWER_TITLES[paneKey];
            }
            drawer.querySelectorAll('.calc-drawer-pane[data-calc-pane]').forEach((pane) => {
                pane.classList.toggle('hidden', pane.dataset.calcPane !== paneKey);
            });
            document.querySelectorAll('#subtab-calcGraph .calc-rail-btn[data-calc-drawer]').forEach((btn) => {
                const active = btn.dataset.calcDrawer === paneKey;
                btn.classList.toggle('is-active', active);
                btn.setAttribute('aria-expanded', active ? 'true' : 'false');
            });
            if (paneKey === 'history') renderCalcHistory();
            if (paneKey === 'gpa') renderGpaPanelState();
            if (paneKey === 'fx') syncCalcAngleUi();
        }

        function toggleAdvancedMenu() {
            openCalcDrawer('fx');
        }

        function toggleCalcGraphView(forceState) {
            const view = document.getElementById('calcGraphView');
            const btn = document.getElementById('calcToolGraphBtn');
            if (!view) return;
            const nextState = typeof forceState === 'boolean' ? forceState : !calcGraphVisible;
            calcGraphVisible = nextState;
            closeCalcDrawer();
            view.classList.toggle('hidden', !nextState);
            if (btn) {
                btn.classList.toggle('is-active', nextState);
                btn.setAttribute('aria-pressed', nextState ? 'true' : 'false');
            }
            if (nextState) {
                plotCurrentExpressionInGraph();
                setTimeout(() => {
                    if (typeof mathChartInstance !== 'undefined' && mathChartInstance) {
                        try { mathChartInstance.resize(); } catch (_) {}
                    }
                }, 60);
            }
        }

        function plotCurrentExpressionInGraph() {
            const screen = document.getElementById('calcScreen');
            const funcInput = document.getElementById('funcInput');
            if (!funcInput) return;
            const expr = (screen && screen.value || '').trim();
            if (expr) {
                const eng = getCalcEngine();
                const looksLikeFormula = /[a-zA-Zπ√^*/+\-]/.test(expr);
                if (looksLikeFormula) {
                    const normalized = eng ? eng.normalizeExpression(expr) : expr;
                    // Plot directly without requiring retyping
                    if (eng && eng.compileFunction(normalized, calcAngleMode)) {
                        funcInput.value = expr;
                    }
                }
            }
            if (typeof notifyWatcherActivity === 'function') notifyWatcherActivity('graph');
            drawGraph({ instant: true, silent: true });
        }

        function updateCalcMathPreview(raw) {
            const previewEl = document.getElementById('calcMathPreview');
            if (!previewEl) return;
            const trimmed = String(raw || '').trim();
            if (!trimmed) {
                previewEl.innerHTML = '';
                previewEl.classList.add('is-empty');
                return;
            }
            previewEl.classList.remove('is-empty');
            const eng = getCalcEngine();
            if (window.katex && typeof window.katex.render === 'function' && eng && typeof eng.expressionToLatex === 'function') {
                const tex = eng.expressionToLatex(trimmed);
                if (tex) {
                    try {
                        window.katex.render(tex, previewEl, { throwOnError: false, displayMode: false });
                        return;
                    } catch (_) {}
                }
            }
            if (eng && typeof eng.formatMathHtml === 'function') {
                previewEl.innerHTML = eng.formatMathHtml(trimmed);
            } else {
                previewEl.textContent = trimmed;
            }
        }

        function setCalcResultFooter(text, mode) {
            const el = document.getElementById('calcResultValue');
            if (!el) return;
            el.textContent = text;
            el.classList.remove('is-preview', 'is-error', 'is-symbolic');
            if (mode === 'preview') el.classList.add('is-preview');
            else if (mode === 'error') el.classList.add('is-error');
            else if (mode === 'symbolic') el.classList.add('is-symbolic');
        }

        function updateCalcDisplayState(isExplicitEval) {
            const s = document.getElementById('calcScreen');
            if (!s) return;
            const raw = s.value || '';
            updateCalcMathPreview(raw);

            // Auto-adjust textarea height smoothly within max-height
            s.style.height = 'auto';
            const nextH = Math.min(150, Math.max(58, s.scrollHeight));
            s.style.height = nextH + 'px';

            if (!raw.trim()) {
                calcLastEvaluatedResult = '';
                setCalcResultFooter('0', 'final');
                return;
            }

            const eng = getCalcEngine();
            if (!eng) return;

            const vars = {};
            if (calcLastAns && Number.isFinite(Number(calcLastAns))) {
                vars.ans = Number(calcLastAns);
            }
            const res = eng.evaluateExpression(raw, { angleMode: calcAngleMode, vars });
            if (res.ok) {
                calcLastEvaluatedResult = res.formatted;
                setCalcResultFooter(res.formatted, isExplicitEval ? 'final' : 'preview');
                if (isExplicitEval) {
                    calcLastAns = res.formatted;
                    calcHistory = eng.addHistoryEntry(calcHistory, {
                        expression: raw.trim(),
                        result: res.formatted,
                        angleMode: calcAngleMode
                    });
                    saveCalcHistory();
                    syncCalcHistoryBadge();
                    if (calcActiveDrawerKey === 'history') renderCalcHistory();
                }
            } else if (res.isSymbolic) {
                calcLastEvaluatedResult = '';
                setCalcResultFooter(res.error, 'symbolic');
                if (isExplicitEval) {
                    toggleCalcGraphView(true);
                }
            } else if (isExplicitEval) {
                calcLastEvaluatedResult = '';
                setCalcResultFooter(res.error || 'خطأ رياضي', 'error');
            } else {
                // Keep quiet live feedback while user is still typing
                setCalcResultFooter('…', 'preview');
            }
        }

        function calcPress(val) {
            const s = document.getElementById('calcScreen');
            if (!s) return;
            const start = typeof s.selectionStart === 'number' ? s.selectionStart : s.value.length;
            const end = typeof s.selectionEnd === 'number' ? s.selectionEnd : s.value.length;
            const selected = s.value.slice(start, end);
            let insertStr = String(val);

            // Wrap selected text inside function call e.g. sin(selected)
            if (selected && insertStr.endsWith('(')) {
                insertStr = insertStr + selected + ')';
                s.value = s.value.slice(0, start) + insertStr + s.value.slice(end);
                const caret = start + insertStr.length;
                try { s.setSelectionRange(caret, caret); } catch (_) {}
            } else {
                s.value = s.value.slice(0, start) + insertStr + s.value.slice(end);
                const caret = start + insertStr.length;
                try { s.setSelectionRange(caret, caret); } catch (_) {}
            }

            // Keep horizontal scroll following insertion near end
            if (caretNearEnd(s)) {
                s.scrollLeft = s.scrollWidth;
                s.scrollTop = s.scrollHeight;
            }
            updateCalcDisplayState(false);
            if (typeof notifyWatcherActivity === 'function') notifyWatcherActivity('calc');
        }

        function caretNearEnd(el) {
            return (typeof el.selectionEnd !== 'number') || (el.selectionEnd >= el.value.length - 1);
        }

        function calcInsertAns() {
            if (!calcLastAns) {
                if (typeof showToast === 'function') showToast('لا توجد نتيجة سابقة (Ans)', true);
                return;
            }
            calcPress(calcLastAns);
        }

        function calcClear() {
            const s = document.getElementById('calcScreen');
            if (s) s.value = '';
            calcLastEvaluatedResult = '';
            updateCalcDisplayState(false);
        }

        function calcBack() {
            const s = document.getElementById('calcScreen');
            if (!s || !s.value) return;
            const start = typeof s.selectionStart === 'number' ? s.selectionStart : s.value.length;
            const end = typeof s.selectionEnd === 'number' ? s.selectionEnd : s.value.length;
            if (start !== end) {
                s.value = s.value.slice(0, start) + s.value.slice(end);
                try { s.setSelectionRange(start, start); } catch (_) {}
            } else if (start > 0) {
                // Smart backspace for multi-letter function names like 'sin('
                const before = s.value.slice(0, start);
                const fnMatch = before.match(/(asin|acos|atan|sinh|cosh|tanh|sqrt|cbrt|log2|sin|cos|tan|log|exp|abs|ln)\($/i);
                const cutLen = fnMatch ? fnMatch[0].length : 1;
                s.value = before.slice(0, start - cutLen) + s.value.slice(end);
                const nextPos = start - cutLen;
                try { s.setSelectionRange(nextPos, nextPos); } catch (_) {}
            }
            updateCalcDisplayState(false);
        }

        function parseLocaleDecimal(raw) {
            if (window.Img2VidUtils && typeof window.Img2VidUtils.parseLocaleNumber === 'function') {
                return window.Img2VidUtils.parseLocaleNumber(raw, NaN);
            }
            let s = String(raw == null ? '' : raw).trim();
            if (!s) return NaN;
            s = s.replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660));
            s = s.replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0));
            s = s.replace(/[\u2212\u2013]/g, '-').replace(/[\u066B\u060C,]/g, '.').replace(/\s+/g, '');
            if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
            const n = Number(s);
            return Number.isFinite(n) ? n : NaN;
        }

        function normalizeMathInputString(raw) {
            const eng = getCalcEngine();
            if (eng && typeof eng.normalizeExpression === 'function') {
                return eng.normalizeExpression(raw);
            }
            return String(raw || '')
                .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
                .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0))
                .replace(/[\u2212\u2013]/g, '-')
                .replace(/[\u066B\u060C,]/g, '.');
        }

        function calcEval() {
            const s = document.getElementById('calcScreen');
            if (!s || !s.value.trim()) return;
            updateCalcDisplayState(true);
            if (typeof notifyWatcherActivity === 'function') notifyWatcherActivity('calc');
        }

        function calcCopyResult() {
            const s = document.getElementById('calcScreen');
            const toCopy = calcLastEvaluatedResult || (s ? s.value.trim() : '');
            if (typeof copyTextToClipboard === 'function') {
                copyTextToClipboard(toCopy, 'تم نسخ نتيجة الآلة الحاسبة 📋');
            }
        }

        function calcSendToNote() {
            const s = document.getElementById('calcScreen');
            const expr = s ? s.value.trim() : '';
            if (!expr && !calcLastEvaluatedResult) {
                if (typeof showToast === 'function') showToast('لا توجد نتيجة لإرسالها', true);
                return;
            }
            const line = calcLastEvaluatedResult
                ? `🔢 ${expr} = ${calcLastEvaluatedResult} (${calcAngleMode})`
                : `🔢 ${expr}`;
            if (typeof appendToActiveNote === 'function') {
                appendToActiveNote(line, 'تم إرسال النتيجة إلى ملاحظتك 📝');
            }
        }

        function syncCalcHistoryBadge() {
            const badge = document.getElementById('calcHistoryBadge');
            const countEl = document.getElementById('calcHistoryCount');
            const len = calcHistory.length;
            if (badge) {
                badge.textContent = len > 99 ? '99+' : String(len);
                badge.classList.toggle('hidden', len === 0);
            }
            if (countEl) {
                countEl.textContent = `${len} ${len === 1 ? 'عملية' : 'عمليات'}`;
            }
        }

        function renderCalcHistory() {
            syncCalcHistoryBadge();
            const listEl = document.getElementById('calcHistoryList');
            if (!listEl) return;
            if (!calcHistory.length) {
                listEl.innerHTML = '<div class="calc-history-empty">لا توجد معادلات محفوظة بعد.</div>';
                return;
            }
            const eng = getCalcEngine();
            const esc = (v) => eng ? eng.escapeHtml(v) : String(v || '').replace(/[&<>"']/g, '');
            listEl.innerHTML = '';
            calcHistory.forEach((item, idx) => {
                const row = document.createElement('div');
                row.className = 'calc-history-item';
                const reuseBtn = document.createElement('button');
                reuseBtn.type = 'button';
                reuseBtn.className = 'calc-history-reuse';
                reuseBtn.title = 'إعادة استخدام هذه المعادلة';
                reuseBtn.innerHTML = `
                    <span class="calc-history-expr">${esc(item.expression)}</span>
                    <span class="calc-history-meta">
                        <span class="calc-history-res">= ${esc(item.result)}</span>
                        <span class="calc-history-mode">${esc(item.angleMode || 'RAD')}</span>
                    </span>
                `;
                reuseBtn.addEventListener('click', () => {
                    const s = document.getElementById('calcScreen');
                    if (!s) return;
                    if (item.angleMode) setCalcAngleMode(item.angleMode);
                    s.value = item.expression;
                    closeCalcDrawer();
                    updateCalcDisplayState(false);
                    try { s.focus(); } catch (_) {}
                });

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'calc-history-del';
                delBtn.setAttribute('aria-label', 'حذف من السجل');
                delBtn.title = 'حذف';
                delBtn.textContent = '✕';
                delBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    calcHistory.splice(idx, 1);
                    saveCalcHistory();
                    renderCalcHistory();
                });

                row.append(reuseBtn, delBtn);
                listEl.appendChild(row);
            });
        }

        function clearCalcHistory() {
            calcHistory = [];
            saveCalcHistory();
            renderCalcHistory();
            if (typeof showToast === 'function') showToast('تم مسح سجل المعادلات');
        }

        let currentGpaLevel = localStorage.getItem('smartStudentGpaLevel') || '';

        function toggleGpaMode() {
            openCalcDrawer('gpa');
        }

        function selectGpaLevel(level) {
            currentGpaLevel = level;
            try { localStorage.setItem('smartStudentGpaLevel', level); } catch (_) {}
            renderGpaPanelState();
        }

        function changeGpaLevel() {
            currentGpaLevel = '';
            try { localStorage.removeItem('smartStudentGpaLevel'); } catch (_) {}
            renderGpaPanelState();
        }

        function renderGpaPanelState() {
            const levelSelectView = document.getElementById('gpaLevelSelectView');
            const calcView = document.getElementById('gpaCalculatorView');
            if (!currentGpaLevel) {
                if (levelSelectView) levelSelectView.classList.remove('hidden');
                if (calcView) calcView.classList.add('hidden');
            } else {
                if (levelSelectView) levelSelectView.classList.add('hidden');
                if (calcView) calcView.classList.remove('hidden');
                const levelNames = { middle: 'الطور المتوسط', high: 'الطور الثانوي', university: 'الطور الجامعي (LMD)' };
                const titleEl = document.getElementById('gpaPanelTitle');
                if (titleEl) titleEl.textContent = `حساب المعدل الفصلي — ${levelNames[currentGpaLevel] || ''}`;
                renderGpaInputForm();
                renderGpaList();
            }
        }

        function renderGpaInputForm() {
            const container = document.getElementById('gpaFormContainer');
            if (!container) return;
            if (currentGpaLevel === 'university') {
                container.innerHTML = `
                    <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
                        <input type="text" id="gpaSubj" placeholder="اسم المقياس (مثال: التحليل الرياضي)" style="flex:1; min-width:140px; padding:10px; background:var(--bg-dark); color:#0f172a; border:1px solid var(--border); border-radius:8px;">
                        <input type="text" inputmode="decimal" dir="ltr" id="gpaCoeff" value="3" placeholder="المعامل" style="width:75px; padding:10px; background:var(--bg-dark); color:#0f172a; border:1px solid var(--border); border-radius:8px;" title="المعامل">
                        <input type="text" inputmode="decimal" dir="ltr" id="gpaTd" placeholder="أعمال موجهة TD (/20)" style="width:130px; padding:10px; background:var(--bg-dark); color:#0f172a; border:1px solid var(--border); border-radius:8px;" title="الأعمال الموجهة أو التطبيقية (اختياري)">
                        <input type="text" inputmode="decimal" dir="ltr" id="gpaExam" placeholder="الامتحان (/20)*" style="width:115px; padding:10px; background:var(--bg-dark); color:#0f172a; border:1px solid var(--border); border-radius:8px;" title="علامة الامتحان">
                        <select id="gpaWeight" style="padding:10px; background:var(--bg-dark); color:#0f172a; border:1px solid var(--border); border-radius:8px; font-size:12px;" title="وزن التنقيط">
                            <option value="40">40% TD / 60% امتحان</option>
                            <option value="50">50% TD / 50% امتحان</option>
                            <option value="100">امتحان فقط (100%)</option>
                        </select>
                        <button class="btn" onclick="addGpaItem()" style="background:var(--accent); color:#fff; padding:10px 16px; font-weight:700;">إضافة المقياس</button>
                    </div>
                `;
            } else {
                container.innerHTML = `
                    <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
                        <input type="text" id="gpaSubj" placeholder="اسم المادة (مثال: الرياضيات)" style="flex:1; min-width:140px; padding:10px; background:var(--bg-dark); color:#0f172a; border:1px solid var(--border); border-radius:8px;">
                        <input type="text" inputmode="decimal" dir="ltr" id="gpaCoeff" value="2" placeholder="المعامل" style="width:70px; padding:10px; background:var(--bg-dark); color:#0f172a; border:1px solid var(--border); border-radius:8px;" title="المعامل">
                        <input type="text" inputmode="decimal" dir="ltr" id="gpaCont" placeholder="التقويم (/20)" style="width:90px; padding:10px; background:var(--bg-dark); color:#0f172a; border:1px solid var(--border); border-radius:8px;" title="التقويم المستمر">
                        <input type="text" inputmode="decimal" dir="ltr" id="gpaTest1" placeholder="الفرض 1 (/20)" style="width:90px; padding:10px; background:var(--bg-dark); color:#0f172a; border:1px solid var(--border); border-radius:8px;" title="الفرض الأول">
                        <input type="text" inputmode="decimal" dir="ltr" id="gpaTest2" placeholder="الفرض 2 (/20)" style="width:90px; padding:10px; background:var(--bg-dark); color:#0f172a; border:1px solid var(--border); border-radius:8px; display:none;" id="gpaTest2Input" title="الفرض الثاني">
                        <input type="text" inputmode="decimal" dir="ltr" id="gpaExam" placeholder="الاختبار (/20)*" style="width:105px; padding:10px; background:var(--bg-dark); color:#0f172a; border:1px solid var(--border); border-radius:8px;" title="الاختبار">
                        <button type="button" class="btn" id="gpaToggleTest2Btn" style="background:transparent; border:1px dashed var(--border); color:var(--accent); font-size:11px; padding:8px 10px;" onclick="toggleGpaTest2Input()">+ فرض 2</button>
                        <button class="btn" onclick="addGpaItem()" style="background:var(--accent); color:#fff; padding:10px 16px; font-weight:700;">إضافة المادة</button>
                    </div>
                `;
            }
        }

        function toggleGpaTest2Input() {
            const t2Input = document.getElementById('gpaTest2') || document.getElementById('gpaTest2Input');
            const btn = document.getElementById('gpaToggleTest2Btn');
            if (t2Input) {
                const isHidden = t2Input.style.display === 'none';
                t2Input.style.display = isHidden ? 'inline-block' : 'none';
                if (btn) btn.textContent = isHidden ? 'إخفاء فرض 2' : '+ فرض 2';
            }
        }

        function saveGpaItemsStorage() {
            try { localStorage.setItem('smartStudentGpaItems', JSON.stringify(gpaItems)); } catch (_) {}
        }

        function addGpaItem() {
            const subj = document.getElementById('gpaSubj').value.trim();
            const coeffEl = document.getElementById('gpaCoeff');
            const coeff = parseLocaleDecimal(coeffEl?.value);
            if (!subj) { showToast('يرجى إدخال اسم المادة أو المقياس', true); return; }
            if (!Number.isFinite(coeff) || coeff <= 0) { showToast('يرجى إدخال معامل صحيح', true); return; }

            let calculatedGrade = 0;
            let inputDetails = {};

            if (currentGpaLevel === 'university') {
                const examEl = document.getElementById('gpaExam');
                const tdEl = document.getElementById('gpaTd');
                const weightEl = document.getElementById('gpaWeight');
                const exam = parseLocaleDecimal(examEl?.value);
                const td = parseLocaleDecimal(tdEl?.value);
                const weight = weightEl ? weightEl.value : '100';

                if (!Number.isFinite(exam) || exam < 0 || exam > 20) {
                    showToast('يرجى إدخال علامة امتحان صالحة (0-20)', true);
                    return;
                }

                inputDetails = { td: Number.isFinite(td) ? td : '', exam, weight };

                if (weight === '40' && Number.isFinite(td) && td >= 0 && td <= 20) {
                    calculatedGrade = (td * 0.4) + (exam * 0.6);
                } else if (weight === '50' && Number.isFinite(td) && td >= 0 && td <= 20) {
                    calculatedGrade = (td * 0.5) + (exam * 0.5);
                } else {
                    calculatedGrade = exam;
                }
            } else {
                const examEl = document.getElementById('gpaExam');
                const contEl = document.getElementById('gpaCont');
                const t1El = document.getElementById('gpaTest1');
                const t2El = document.getElementById('gpaTest2') || document.getElementById('gpaTest2Input');

                const exam = parseLocaleDecimal(examEl?.value);
                const cont = parseLocaleDecimal(contEl?.value);
                const t1 = parseLocaleDecimal(t1El?.value);
                const t2 = t2El && t2El.style.display !== 'none' ? parseLocaleDecimal(t2El.value) : NaN;

                if (!Number.isFinite(exam) || exam < 0 || exam > 20) {
                    showToast('يرجى إدخال علامة اختبار صالحة (0-20)', true);
                    return;
                }

                inputDetails = {
                    cont: Number.isFinite(cont) ? cont : '',
                    test1: Number.isFinite(t1) ? t1 : '',
                    test2: Number.isFinite(t2) ? t2 : '',
                    exam
                };

                const validTests = [];
                if (Number.isFinite(cont) && cont >= 0 && cont <= 20) validTests.push(cont);
                if (Number.isFinite(t1) && t1 >= 0 && t1 <= 20) validTests.push(t1);
                if (Number.isFinite(t2) && t2 >= 0 && t2 <= 20) validTests.push(t2);

                if (validTests.length > 0) {
                    const testsAvg = validTests.reduce((a, b) => a + b, 0) / validTests.length;
                    calculatedGrade = (testsAvg + (exam * 2)) / 3;
                } else {
                    calculatedGrade = exam;
                }
            }

            calculatedGrade = parseFloat(calculatedGrade.toFixed(2));

            gpaItems.push({
                level: currentGpaLevel,
                subject: subj,
                coeff,
                grade: calculatedGrade,
                inputs: inputDetails
            });

            saveGpaItemsStorage();

            document.getElementById('gpaSubj').value = '';
            if (coeffEl) coeffEl.value = currentGpaLevel === 'university' ? '3' : '2';
            ['gpaExam', 'gpaCont', 'gpaTest1', 'gpaTest2', 'gpaTest2Input', 'gpaTd'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.value = '';
            });

            renderGpaList();
            showToast('تمت إضافة المادة وحساب المعدل بنجاح 🎓');
        }

        function removeGpaItem(i) {
            gpaItems.splice(i, 1);
            saveGpaItemsStorage();
            renderGpaList();
        }

        function clearGpaItems() {
            if (confirm('هل أنت متأكد من مسح جميع المواد والمقاييس؟')) {
                gpaItems = [];
                saveGpaItemsStorage();
                renderGpaList();
                showToast('تم مسح جميع المواد');
            }
        }

        function renderGpaList() {
            const list = document.getElementById('gpaList');
            if (!list) return;
            list.innerHTML = '';
            let sumWeighted = 0, sumCoeff = 0;

            if (!gpaItems || gpaItems.length === 0) {
                list.innerHTML = '<div style="text-align:center; color:#64748b; font-size:12px; padding:12px;">لا توجد مواد مضافة بعد. أضف موادك أعلاه لحساب المعدل.</div>';
                document.getElementById('gpaResult').textContent = 'المعدل الفصلي: 0.00 / 20';
                return;
            }

            gpaItems.forEach((item, idx) => {
                sumWeighted += item.grade * item.coeff;
                sumCoeff += item.coeff;

                const d = document.createElement('div');
                d.className = 'list-item';
                d.style.cssText = 'background:var(--card-bg); padding:10px 12px; border-radius:8px; border:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;';

                let detailsText = '';
                if (item.inputs) {
                    if (item.level === 'university') {
                        const parts = [];
                        if (item.inputs.td !== '') parts.push(`TD: ${item.inputs.td}`);
                        parts.push(`الامتحان: ${item.inputs.exam}`);
                        if (item.inputs.weight) {
                            parts.push(item.inputs.weight === '100' ? '100% امتحان' : `${item.inputs.weight}% TD`);
                        }
                        detailsText = parts.join(' | ');
                    } else {
                        const parts = [];
                        if (item.inputs.cont !== '') parts.push(`التقويم: ${item.inputs.cont}`);
                        if (item.inputs.test1 !== '') parts.push(`ف1: ${item.inputs.test1}`);
                        if (item.inputs.test2 !== '') parts.push(`ف2: ${item.inputs.test2}`);
                        parts.push(`الاختبار: ${item.inputs.exam}`);
                        detailsText = parts.join(' | ');
                    }
                }

                d.innerHTML = `
                    <div style="flex:1; min-width:180px;">
                        <div style="font-weight:700; color:#0f172a; font-size:13px;">${escapeHtml(item.subject)} <span style="font-size:11px; color:var(--accent); font-weight:normal;">(معامل ${item.coeff})</span></div>
                        <div style="font-size:11px; color:#64748b; margin-top:3px;">${detailsText}</div>
                    </div>
                    <div style="display:flex; align-items:center; gap:10px;">
                        <span style="font-weight:800; color:#0b815a; font-size:13px;">${item.grade} / 20</span>
                        <button type="button" class="btn btn-danger" style="padding:4px 8px; font-size:11px;" onclick="removeGpaItem(${idx})">حذف</button>
                    </div>
                `;
                list.appendChild(d);
            });

            const finalGpa = sumCoeff > 0 ? (sumWeighted / sumCoeff).toFixed(2) : '0.00';
            const resultEl = document.getElementById('gpaResult');
            if (resultEl) resultEl.textContent = `المعدل الفصلي: ${finalGpa} / 20`;
        }

        function sendGpaToNote() {
            if (!gpaItems || gpaItems.length === 0) {
                showToast('لا توجد مواد مضافة لإرسالها', true);
                return;
            }
            const levelNames = { middle: 'الطور المتوسط', high: 'الطور الثانوي', university: 'الطور الجامعي (LMD)' };
            const levelName = levelNames[currentGpaLevel] || 'عام';
            let sumWeighted = 0, sumCoeff = 0;
            gpaItems.forEach(i => { sumWeighted += i.grade * i.coeff; sumCoeff += i.coeff; });
            const finalAvg = sumCoeff > 0 ? (sumWeighted / sumCoeff).toFixed(2) : '0.00';

            let report = `🎓 تقرير المعدل الفصلي (${levelName})\nالمعدل النهائي: ${finalAvg} / 20\n\nتفاصيل المواد:`;
            gpaItems.forEach(i => {
                let detailsStr = '';
                if (i.inputs) {
                    if (i.level === 'university') {
                        detailsStr = `TD: ${i.inputs.td !== '' ? i.inputs.td : '—'}, الامتحان: ${i.inputs.exam} (${i.inputs.weight === '100' ? 'امتحان فقط' : i.inputs.weight + '% TD'})`;
                    } else {
                        const parts = [];
                        if (i.inputs.cont !== '') parts.push(`التقويم: ${i.inputs.cont}`);
                        if (i.inputs.test1 !== '') parts.push(`فرض 1: ${i.inputs.test1}`);
                        if (i.inputs.test2 !== '') parts.push(`فرض 2: ${i.inputs.test2}`);
                        parts.push(`الاختبار: ${i.inputs.exam}`);
                        detailsStr = parts.join(' | ');
                    }
                }
                report += `\n• ${i.subject} (معامل ${i.coeff}): ${detailsStr} → المعدل: ${i.grade}/20`;
            });
            appendToActiveNote(report, 'تم إرسال تفاصيل المعدل إلى ملاحظتك 📝');
        }
        const whiteBgChartPlugin = {
            id: 'sspWhiteCanvasBg',
            beforeDraw(chart) {
                const c = chart && chart.canvas;
                const ctx = chart && chart.ctx;
                if (!c || !ctx) return;
                ctx.save();
                ctx.globalCompositeOperation = 'destination-over';
                ctx.fillStyle = '#FFFFFF';
                ctx.fillRect(0, 0, c.width, c.height);
                ctx.restore();
            }
        };

        let graphControlsTimer = null;

        function compileMathExpression(rawExpr) {
            const eng = getCalcEngine();
            if (eng && typeof eng.compileFunction === 'function') {
                const compiled = eng.compileFunction(rawExpr, calcAngleMode);
                if (!compiled) return null;
                return {
                    normalized: compiled.normalized,
                    fn: (xVal) => compiled.evaluate(xVal)
                };
            }
            return null;
        }

        function evaluateFunctionExpression(rawExpr, xVal) {
            const compiled = compileMathExpression(rawExpr);
            if (!compiled) return NaN;
            try {
                const y = compiled.fn(xVal);
                return Number.isFinite(y) ? y : NaN;
            } catch (_) {
                return NaN;
            }
        }

        function getGraphAxisConfig() {
            const utils = window.NoteGraphPdfUtils;
            const rawX = {
                label: document.getElementById('xAxisLabelInput')?.value ?? 'الزمن',
                unit: document.getElementById('xAxisUnitInput')?.value ?? 's',
                perCm: document.getElementById('xAxisPerCmInput')?.value ?? '1'
            };
            const rawY = {
                label: document.getElementById('yAxisLabelInput')?.value ?? 'السرعة',
                unit: document.getElementById('yAxisUnitInput')?.value ?? 'm/s',
                perCm: document.getElementById('yAxisPerCmInput')?.value ?? '10'
            };
            const evalXRaw = document.getElementById('graphEvalXInput')?.value ?? '';
            const evalX = parseLocaleDecimal(evalXRaw);

            if (utils && typeof utils.normalizeAxisConfig === 'function') {
                return {
                    xAxis: utils.normalizeAxisConfig(rawX, utils.DEFAULT_X_AXIS),
                    yAxis: utils.normalizeAxisConfig(rawY, utils.DEFAULT_Y_AXIS),
                    evalX: Number.isFinite(evalX) ? evalX : NaN
                };
            }
            const xPer = parseLocaleDecimal(rawX.perCm);
            const yPer = parseLocaleDecimal(rawY.perCm);
            return {
                xAxis: { label: String(rawX.label || '').trim(), unit: String(rawX.unit || '').trim(), perCm: Number.isFinite(xPer) && xPer > 0 ? xPer : 1 },
                yAxis: { label: String(rawY.label || '').trim(), unit: String(rawY.unit || '').trim(), perCm: Number.isFinite(yPer) && yPer > 0 ? yPer : 10 },
                evalX: Number.isFinite(evalX) ? evalX : NaN
            };
        }

        function sampleGraphPoints(rawExpr, xAxis, opts) {
            const options = opts || {};
            const colsCm = Math.max(6, Math.min(14, Math.round(Number(options.gridColsCm) || 12)));
            const halfCols = Math.floor(colsCm / 2);
            const xMin = Number.isFinite(options.xMin) ? Number(options.xMin) : -halfCols * xAxis.perCm;
            const xMax = Number.isFinite(options.xMax) ? Number(options.xMax) : (colsCm - halfCols) * xAxis.perCm;
            const sampleCount = Math.max(60, Math.min(360, Number(options.sampleCount) || 240));
            const compiled = compileMathExpression(rawExpr);
            const points = [];
            if (!compiled) return { points, xMin, xMax, normalized: normalizeMathInputString(rawExpr) };

            const span = Math.max(1e-9, xMax - xMin);
            for (let i = 0; i <= sampleCount; i++) {
                const x = xMin + (span * i) / sampleCount;
                let y = null;
                try {
                    const val = compiled.fn(x);
                    y = Number.isFinite(val) ? parseFloat(val.toFixed(4)) : null;
                } catch (_) {
                    y = null;
                }
                points.push({ x: parseFloat(x.toFixed(4)), y });
            }
            return { points, xMin, xMax, normalized: compiled.normalized };
        }

        function updateScaleLegendPreview(xAxis, yAxis, resultText) {
            const utils = window.NoteGraphPdfUtils;
            const legendEl = document.getElementById('graphScaleLegendPreview');
            if (legendEl) {
                legendEl.textContent = (utils && typeof utils.formatScaleLegend === 'function')
                    ? utils.formatScaleLegend(xAxis, yAxis)
                    : `السلم: محور الفواصل 1cm = ${xAxis.perCm}${xAxis.unit || ''} | محور التراتيب 1cm = ${yAxis.perCm}${yAxis.unit || ''}`;
            }
            const readoutEl = document.getElementById('graphResultReadout');
            if (readoutEl) {
                readoutEl.textContent = resultText || '—';
            }
        }

        function updateGraphFromControls() {
            const { xAxis, yAxis } = getGraphAxisConfig();
            updateScaleLegendPreview(xAxis, yAxis);
            clearTimeout(graphControlsTimer);
            graphControlsTimer = setTimeout(() => {
                if (document.getElementById('mathChart') && typeof window.Chart !== 'undefined') {
                    drawGraph({ instant: true });
                }
            }, 140);
        }
        window.updateGraphFromControls = updateGraphFromControls;

        function drawGraph(opts) {
            const options = opts || {};
            const utils = window.NoteGraphPdfUtils;
            const rawExpr = (document.getElementById('funcInput')?.value || 'x * x').trim();
            const { xAxis, yAxis, evalX } = getGraphAxisConfig();
            const colsCm = 12;
            const rowsCm = 8;
            const sampled = sampleGraphPoints(rawExpr, xAxis, { gridColsCm: colsCm, sampleCount: 200 });
            const evalY = Number.isFinite(evalX) ? evaluateFunctionExpression(rawExpr, evalX) : NaN;
            const resultMeta = (utils && typeof utils.computeGraphResultSummary === 'function')
                ? utils.computeGraphResultSummary(sampled.points, { yUnit: yAxis.unit, evalX, evalY })
                : { text: Number.isFinite(evalY) ? `f(${evalX}) = ${parseFloat(evalY.toFixed(4))}` : '' };

            updateScaleLegendPreview(xAxis, yAxis, resultMeta.text);

            if (typeof window.Chart === 'undefined') {
                if (!options.silent) showToast('مكتبة الرسوم البيانية غير متاحة حالياً', true);
                return false;
            }
            const canvasEl = document.getElementById('mathChart');
            if (!canvasEl) return false;
            const ctx = canvasEl.getContext('2d');
            if (mathChartInstance) mathChartInstance.destroy();

            const xTitle = (utils && typeof utils.formatAxisTitle === 'function') ? utils.formatAxisTitle(xAxis) : (xAxis.unit ? `${xAxis.label} (${xAxis.unit})` : xAxis.label);
            const yTitle = (utils && typeof utils.formatAxisTitle === 'function') ? utils.formatAxisTitle(yAxis) : (yAxis.unit ? `${yAxis.label} (${yAxis.unit})` : yAxis.label);
            const validYs = sampled.points.filter(p => p.y !== null).map(p => p.y);
            const rawYMin = validYs.length ? Math.min(...validYs) : -rowsCm * yAxis.perCm / 2;
            const rawYMax = validYs.length ? Math.max(...validYs) : rowsCm * yAxis.perCm / 2;
            let yMin = Math.floor(rawYMin / yAxis.perCm) * yAxis.perCm;
            let yMax = Math.ceil(rawYMax / yAxis.perCm) * yAxis.perCm;
            if (yMax <= yMin) { yMin = 0; yMax = rowsCm * yAxis.perCm; }
            // Keep reasonable tick density on the live Chart.js preview
            const maxYSpan = yAxis.perCm * 20;
            if (yMax - yMin > maxYSpan) {
                yMax = yMin + maxYSpan;
            }

            const datasets = [{
                label: `f(x) = ${sampled.normalized || rawExpr}`,
                data: sampled.points.map(p => ({ x: p.x, y: p.y })),
                borderColor: selectedGender === 'female' ? '#db2777' : '#2563eb',
                backgroundColor: selectedGender === 'female' ? 'rgba(244,114,182,0.12)' : 'rgba(37,99,235,0.10)',
                borderWidth: 2.8,
                pointRadius: 0,
                spanGaps: false,
                tension: 0.15
            }];
            if (Number.isFinite(evalX) && Number.isFinite(evalY)) {
                datasets.push({
                    label: `(${evalX}, ${parseFloat(evalY.toFixed(3))})`,
                    data: [{ x: evalX, y: evalY }],
                    borderColor: '#dc2626',
                    backgroundColor: '#dc2626',
                    pointRadius: 5,
                    showLine: false
                });
            }

            mathChartInstance = new Chart(ctx, {
                type: 'line',
                plugins: [whiteBgChartPlugin],
                data: { datasets },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    animation: options.instant ? false : { duration: 220 },
                    parsing: false,
                    scales: {
                        x: {
                            type: 'linear',
                            min: sampled.xMin,
                            max: sampled.xMax,
                            title: {
                                display: Boolean(xTitle),
                                text: xTitle,
                                color: '#0f172a',
                                font: { size: 13, weight: '700', family: "'IBM Plex Sans Arabic', Tahoma, sans-serif" }
                            },
                            ticks: {
                                stepSize: xAxis.perCm,
                                color: '#334155',
                                maxTicksLimit: 16
                            },
                            grid: {
                                color: (c) => (c.tick && Math.abs(c.tick.value) < 1e-9) ? '#0f172a' : '#cbd5e1',
                                lineWidth: (c) => (c.tick && Math.abs(c.tick.value) < 1e-9) ? 1.6 : 1
                            }
                        },
                        y: {
                            type: 'linear',
                            min: yMin,
                            max: yMax,
                            title: {
                                display: Boolean(yTitle),
                                text: yTitle,
                                color: '#0f172a',
                                font: { size: 13, weight: '700', family: "'IBM Plex Sans Arabic', Tahoma, sans-serif" }
                            },
                            ticks: {
                                stepSize: yAxis.perCm,
                                color: '#334155',
                                maxTicksLimit: 14
                            },
                            grid: {
                                color: (c) => (c.tick && Math.abs(c.tick.value) < 1e-9) ? '#0f172a' : '#cbd5e1',
                                lineWidth: (c) => (c.tick && Math.abs(c.tick.value) < 1e-9) ? 1.6 : 1
                            }
                        }
                    },
                    plugins: {
                        legend: {
                            labels: {
                                color: '#0f172a',
                                font: { size: 13, family: "'IBM Plex Sans Arabic', Tahoma, sans-serif" }
                            }
                        }
                    }
                }
            });
            return true;
        }

        async function captureAndSendGraphToNote() {
            const btn = document.getElementById('sendGraphToNoteBtn');
            const exprInput = document.getElementById('funcInput');
            const expr = (exprInput ? exprInput.value : '').trim();
            if (!expr) {
                showToast('أدخل دالة أولاً قبل إرسال المنحنى', true);
                return;
            }
            if (btn && btn.dataset.busy === '1') return;

            const prevHtml = btn ? btn.innerHTML : '';
            const prevTitle = btn ? (btn.getAttribute('title') || 'إرسال منحنى إلى ملاحظة') : '';
            if (btn) {
                btn.dataset.busy = '1';
                btn.disabled = true;
                btn.setAttribute('title', 'جاري تجهيز المنحنى...');
                btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke-dasharray="28 18"/></svg>';
            }

            const utils = window.NoteGraphPdfUtils;
            const formula = `f(x) = ${expr}`;
            const title = `منحنى الدالة ${formula}`;
            const createdAt = Date.now();
            const { xAxis, yAxis, evalX } = getGraphAxisConfig();
            const gridColsCm = 12;
            const gridRowsCm = 8;

            try {
                // Keep the live chart synchronized with current inputs before sending
                if (typeof window.Chart !== 'undefined') {
                    drawGraph({ instant: true, silent: true });
                }

                const sampled = sampleGraphPoints(expr, xAxis, { gridColsCm, sampleCount: 240 });
                const evalY = Number.isFinite(evalX) ? evaluateFunctionExpression(expr, evalX) : NaN;
                const resultMeta = (utils && typeof utils.computeGraphResultSummary === 'function')
                    ? utils.computeGraphResultSummary(sampled.points, { yUnit: yAxis.unit, evalX, evalY })
                    : { text: Number.isFinite(evalY) ? `f(${evalX}) = ${parseFloat(evalY.toFixed(4))}` : '', evalX: Number.isFinite(evalX) ? evalX : null, evalY: Number.isFinite(evalY) ? evalY : null };
                const scaleLegend = (utils && typeof utils.formatScaleLegend === 'function')
                    ? utils.formatScaleLegend(xAxis, yAxis)
                    : `السلم: محور الفواصل 1cm = ${xAxis.perCm}${xAxis.unit || ''} | محور التراتيب 1cm = ${yAxis.perCm}${yAxis.unit || ''}`;

                // Generate crisp, lightweight true-cm vector SVG (no heavy raster screenshot)
                let svgGen = null;
                let imageDataUrl = '';
                let captureFailed = false;
                let captureError = '';

                if (utils && typeof utils.generateVectorGraphSvg === 'function') {
                    svgGen = utils.generateVectorGraphSvg({
                        id: `graph_${createdAt}`,
                        formula,
                        expression: expr,
                        points: sampled.points,
                        xAxis,
                        yAxis,
                        gridColsCm,
                        gridRowsCm,
                        xMin: sampled.xMin,
                        xMax: sampled.xMax,
                        evalX: resultMeta.evalX,
                        evalY: resultMeta.evalY,
                        strokeColor: selectedGender === 'female' ? '#db2777' : '#1d4ed8'
                    });
                } else {
                    // Rare fallback if SVG utility failed to load
                    const canvasEl = document.getElementById('mathChart');
                    if (utils && typeof utils.captureGraphVisual === 'function' && canvasEl) {
                        const cRes = await utils.captureGraphVisual(canvasEl, { maxWidth: 900, quality: 0.86, backgroundColor: '#FFFFFF' });
                        if (cRes.ok) imageDataUrl = cRes.dataUrl || '';
                        else { captureFailed = true; captureError = cRes.error || ''; }
                    }
                }

                const payload = (utils && typeof utils.buildGraphNotePayload === 'function')
                    ? utils.buildGraphNotePayload({
                        id: `graph_${createdAt}`,
                        title,
                        formula,
                        expression: expr,
                        result: resultMeta.text || '',
                        resultMeta,
                        xAxis,
                        yAxis,
                        scaleLegend,
                        points: sampled.points,
                        svgMarkup: svgGen ? svgGen.svgMarkup : '',
                        physicalWidthCm: svgGen ? svgGen.physicalWidthCm : 0,
                        physicalHeightCm: svgGen ? svgGen.physicalHeightCm : 0,
                        gridColsCm: svgGen ? svgGen.gridColsCm : gridColsCm,
                        gridRowsCm: svgGen ? svgGen.gridRowsCm : gridRowsCm,
                        clipped: svgGen ? svgGen.clipped : false,
                        imageDataUrl,
                        captureFailed,
                        captureError,
                        createdAt
                    })
                    : {
                        id: `graph_${createdAt}`,
                        type: 'graph',
                        title,
                        formula,
                        expression: expr,
                        result: resultMeta.text || '',
                        xAxis,
                        yAxis,
                        scaleLegend,
                        points: sampled.points,
                        svgMarkup: svgGen ? svgGen.svgMarkup : '',
                        imageDataUrl,
                        createdAt
                    };

                if (typeof window.appendGraphToActiveNote === 'function') {
                    const saveResult = window.appendGraphToActiveNote(payload);
                    if (saveResult && saveResult.quotaError) {
                        showToast('⚠️ مساحة التخزين ممتلئة — احذف ملاحظات قديمة ثم أعد المحاولة', true);
                    } else if (svgGen && svgGen.clipped) {
                        showToast('تم إرسال المعادلة والرسم المتجهي (بعض القيم خارج مدى السلم الحالي — يمكنك تعديل السلم داخل الملاحظة) 📈');
                    } else {
                        showToast('تم إرسال المعادلة والرسم والنتيجة والسلم إلى ملاحظتك 📈');
                    }
                } else if (typeof appendToActiveNote === 'function') {
                    appendToActiveNote(`📈 ${title}\n${scaleLegend}`, 'تم إرسال المعادلة والرسم');
                }
            } catch (err) {
                showToast(`تعذر تجهيز المنحنى (${(err && err.message) || 'حاول إعادة الرسم'})`, true);
            } finally {
                if (btn) {
                    btn.dataset.busy = '0';
                    btn.disabled = false;
                    btn.innerHTML = prevHtml || '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';
                    btn.setAttribute('title', prevTitle || 'إرسال منحنى إلى ملاحظة');
                }
            }
        }
        window.captureAndSendGraphToNote = captureAndSendGraphToNote;
        window.openCalcDrawer = openCalcDrawer;
        window.closeCalcDrawer = closeCalcDrawer;
        window.toggleCalcGraphView = toggleCalcGraphView;
        window.plotCurrentExpressionInGraph = plotCurrentExpressionInGraph;
        window.setCalcAngleMode = setCalcAngleMode;
        window.toggleCalcAngleMode = toggleCalcAngleMode;
        window.calcInsertAns = calcInsertAns;
        window.calcCopyResult = calcCopyResult;
        window.calcSendToNote = calcSendToNote;
        window.clearCalcHistory = clearCalcHistory;

        function initCalcWorkbench() {
            const screen = document.getElementById('calcScreen');
            if (screen && !screen.__calcBound) {
                screen.__calcBound = true;
                screen.addEventListener('input', () => {
                    updateCalcDisplayState(false);
                    if (typeof notifyWatcherActivity === 'function') notifyWatcherActivity('calc');
                });
                screen.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        calcEval();
                    }
                });
            }

            document.querySelectorAll('#subtab-calcGraph .calc-rail-btn[data-calc-drawer]').forEach((btn) => {
                if (btn.__calcDrawerBound) return;
                btn.__calcDrawerBound = true;
                btn.addEventListener('click', () => openCalcDrawer(btn.dataset.calcDrawer));
            });

            const graphBtn = document.getElementById('calcToolGraphBtn');
            if (graphBtn && !graphBtn.__calcGraphBound) {
                graphBtn.__calcGraphBound = true;
                graphBtn.addEventListener('click', () => toggleCalcGraphView());
            }

            const closeBtn = document.getElementById('calcDrawerCloseBtn');
            if (closeBtn && !closeBtn.__calcCloseBound) {
                closeBtn.__calcCloseBound = true;
                closeBtn.addEventListener('click', closeCalcDrawer);
            }

            const backdrop = document.getElementById('calcDrawerBackdrop');
            if (backdrop && !backdrop.__calcBackdropBound) {
                backdrop.__calcBackdropBound = true;
                backdrop.addEventListener('click', closeCalcDrawer);
            }

            if (!window.__calcEscBound) {
                window.__calcEscBound = true;
                document.addEventListener('keydown', (e) => {
                    if (e.key === 'Escape' && calcActiveDrawerKey) {
                        closeCalcDrawer();
                    }
                });
            }

            syncCalcAngleUi();
            syncCalcHistoryBadge();
            updateCalcDisplayState(false);
        }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initCalcWorkbench);
        } else {
            initCalcWorkbench();
        }


