        /* ==================== الآلة الحاسبة والرسوم البيانية ==================== */
        function toggleAdvancedMenu() {
            const p = document.getElementById('advancedPanel'), b = document.getElementById('toggleAdvBtn'); p.classList.toggle('hidden');
            b.textContent = p.classList.contains('hidden') ? '🔽 الرموز الرياضية والمتغيرات (π, e, x, y, √)' : '🔼 إخفاء الرموز المتقدمة';
        }
        function calcPress(val) { const s = document.getElementById('calcScreen'); s.value = (s.value || '') + val; notifyWatcherActivity('calc'); }
        function calcClear() { document.getElementById('calcScreen').value = ''; }
        function calcBack() { const s = document.getElementById('calcScreen'); s.value = s.value.slice(0, -1); }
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
            return String(raw || '')
                .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
                .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0))
                .replace(/[\u2212\u2013]/g, '-')
                .replace(/[\u066B\u060C,]/g, '.');
        }
        function calcEval() {
            const s = document.getElementById('calcScreen'); let expr = normalizeMathInputString(s.value); if (!expr.trim()) return;
            expr = expr.replace(/π/g, 'Math.PI').replace(/\be\b/g, 'Math.E').replace(/\^2/g, '**2').replace(/\^/g, '**').replace(/sqrt\(/g, 'Math.sqrt(').replace(/abs\(/g, 'Math.abs(').replace(/sin\(/g, 'Math.sin(').replace(/cos\(/g, 'Math.cos(').replace(/tan\(/g, 'Math.tan(').replace(/ln\(/g, 'Math.log(').replace(/exp\(/g, 'Math.exp(');
            try { const res = Function('"use strict";return (' + expr + ')')(); s.value = (typeof res === 'number' && !Number.isInteger(res)) ? parseFloat(res.toFixed(6)) : res; }
            catch (err) { s.value = 'خطأ رياضي'; }
        }
        let currentGpaLevel = localStorage.getItem('smartStudentGpaLevel') || '';

        function toggleGpaMode() {
            const panel = document.getElementById('gpaPanel');
            panel.classList.toggle('hidden');
            if (!panel.classList.contains('hidden')) {
                renderGpaPanelState();
            }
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
        function drawGraph() {
            if (typeof window.Chart === 'undefined') {
                showToast('مكتبة الرسوم البيانية غير متاحة حالياً', true);
                return;
            }
            const exprInput = normalizeMathInputString((document.getElementById('funcInput')?.value || 'x * x').trim());
            const labels = [], dataPoints = [];
            for (let x = -10; x <= 10; x += 0.5) {
                labels.push(x.toFixed(1));
                try {
                    const safeExpr = exprInput
                        .replace(/\^/g, '**')
                        .replace(/π/g, 'Math.PI')
                        .replace(/\be\b/g, 'Math.E')
                        .replace(/sin\(/g, 'Math.sin(')
                        .replace(/cos\(/g, 'Math.cos(')
                        .replace(/tan\(/g, 'Math.tan(')
                        .replace(/sqrt\(/g, 'Math.sqrt(')
                        .replace(/abs\(/g, 'Math.abs(')
                        .replace(/ln\(/g, 'Math.log(')
                        .replace(/exp\(/g, 'Math.exp(');
                    const y = Function('x', '"use strict";return (' + safeExpr + ')')(x);
                    dataPoints.push(Number.isFinite(y) ? y : null);
                } catch (e) { dataPoints.push(null); }
            }
            const ctx = document.getElementById('mathChart').getContext('2d');
            if (mathChartInstance) mathChartInstance.destroy();
            mathChartInstance = new Chart(ctx, {
                type: 'line',
                data: { labels, datasets: [{ label: `f(x) = ${exprInput}`, data: dataPoints, borderColor: selectedGender === 'female' ? '#db2777' : '#2563eb', backgroundColor: selectedGender === 'female' ? 'rgba(244,114,182,0.1)' : 'rgba(37,99,235,0.1)', borderWidth: 3, pointRadius: 1, tension: 0.25 }] },
                options: { responsive: true, maintainAspectRatio: false, scales: { x: { ticks: { color: '#475569' }, grid: { color: '#e2e8f0' } }, y: { ticks: { color: '#475569' }, grid: { color: '#e2e8f0' } } }, plugins: { legend: { labels: { color: '#0f172a', font: { size: 14 } } } } }
            });
        }
