/* ==========================================================================
   bot-academic.js
   Turns the teacher's drawer into the academic AI assistant.
   - Uses real Gemini model via Platform.askAi with active section/note context
   - No blocking window.confirm() dialog inside iframe
   - Quick actions and voice/TTS reply support
   ========================================================================== */
(function () {
    const MAX_PROMPT = 7000;

    const SYSTEM = [
        'أنت المساعد الذكي الرسمي لمنصة «مرساة طالب» لمرافقة الطالب. أجب بالعربية الواضحة وبأسلوب هادئ ومناسب للطلاب.',
        'اشرح خطوة بخطوة، واطرح سؤالاً توجيهياً عند الحاجة، ولا تكتب الحل النهائي لواجب مطلوب تسليمه إلا إذا طلب الطالب ذلك صراحة.',
        'اعتمد على المحتوى المعطى لك، وقل بوضوح إن لم تكن متأكداً.',
        'لا تنسخ نصوص الكتب، واكتب بكلماتك.'
    ].join(' ');

    const drawerTitle = () => document.querySelector('#botInspectorDrawer strong');
    const chatBox = () => document.getElementById('botMiniChat');
    const input = () => document.getElementById('botMiniInput');

    function currentContext() {
        const sec = (typeof activeSectionId !== 'undefined' && activeSectionId) || 'الصفحة الرئيسية';
        let note = '';
        try {
            if (typeof getActiveNotePlainText === 'function') {
                const n = getActiveNotePlainText();
                if (n && n.text) note = `${n.title}: ${n.text.slice(0, 1500)}`;
            } else if (typeof getEditorPlainText === 'function') {
                note = getEditorPlainText().slice(0, 1500);
            }
        } catch (_) {}
        return `القسم المفتوح: ${sec}` + (note ? `\nالملاحظة المفتوحة (مقتطف):\n${note}` : '');
    }

    function setBotState(state, ms) {
        const w = document.getElementById('floatingBotWrapper');
        if (!w) return;
        w.classList.remove('bot-thinking', 'bot-speaking', 'bot-nod', 'bot-error');
        if (state) w.classList.add(state);
        if (state && ms) setTimeout(() => w.classList.remove(state), ms);
    }

    function appendMsg(sender, html, isUser, rawPlain) {
        const box = chatBox();
        if (!box) return;
        const div = document.createElement('div');
        div.style.cssText = 'padding:7px 10px; margin-bottom:6px; border-radius:8px; font-size:12px; line-height:1.6; '
            + (isUser ? 'background:rgba(37,99,235,0.22); color:#0f172a;' : 'background:rgba(248, 250, 252, 0.92); color:#0f172a; border:1px solid rgba(100, 116, 139, 0.4);');
        const label = document.createElement('strong');
        label.style.color = isUser ? '#38bdf8' : '#34d399';
        label.textContent = sender + ': ';
        const body = document.createElement('span');
        if (isUser) body.textContent = html; else body.innerHTML = html;
        div.append(label, body);

        if (!isUser && rawPlain) {
            const acts = document.createElement('div');
            acts.className = 'ai-reply-actions';
            const saveBtn = document.createElement('button');
            saveBtn.type = 'button';
            saveBtn.className = 'ai-reply-btn';
            saveBtn.textContent = '📝 حفظ';
            saveBtn.onclick = () => typeof sendTextToActiveNote === 'function' && sendTextToActiveNote(rawPlain, 'رد المعلم الذكي');
            const speakBtn = document.createElement('button');
            speakBtn.type = 'button';
            speakBtn.className = 'ai-reply-btn';
            speakBtn.textContent = '🔊';
            speakBtn.title = 'استماع للرد';
            speakBtn.onclick = () => window.Platform && window.Platform.speakText && window.Platform.speakText(rawPlain);
            acts.append(saveBtn, speakBtn);
            div.appendChild(acts);
        }

        box.appendChild(div);
        box.scrollTop = box.scrollHeight;
    }

    async function ask(question) {
        const q = String(question || '').trim();
        if (!q) return;
        if (!window.Platform || (!window.Platform.AI_PROXY_URL && typeof window.Platform.askAi !== 'function') || typeof window.Platform.askAi !== 'function') {
            appendMsg('المساعد', 'المساعد الأكاديمي غير مربوط بالخادم بعد.', false);
            return;
        }

        appendMsg(window.currentUser?.username || 'أنت', q, true);
        appendMsg('المساعد', '<em>جاري التفكير...</em>', false);
        setBotState('bot-thinking');
        const thinking = chatBox()?.lastElementChild;

        let streamDiv = null;
        let streamBody = null;
        const prompt = `${currentContext()}\n\nسؤال الطالب:\n${q}`.slice(0, MAX_PROMPT);
        try {
            const reply = await window.Platform.askAi(prompt, {
                systemInstruction: SYSTEM,
                taskProfile: 'teacher_assistant',
                onChunk: (delta, accumulated) => {
                    if (thinking) { thinking.remove(); thinking = null; }
                    if (!streamDiv) {
                        appendMsg('المساعد', '', false);
                        const box = chatBox();
                        streamDiv = box ? box.lastElementChild : null;
                        streamBody = streamDiv ? streamDiv.querySelector('span') : null;
                    }
                    if (streamBody) {
                        streamBody.innerHTML = (window.Platform && typeof window.Platform.markdownToSafeHtml === 'function')
                            ? window.Platform.markdownToSafeHtml(accumulated)
                            : String(accumulated).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
                    }
                }
            });
            const clean = String(reply || '').trim() || 'لم يصل رد.';
            const html = (window.Platform && typeof window.Platform.markdownToSafeHtml === 'function')
                ? window.Platform.markdownToSafeHtml(clean)
                : String(clean).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
            if (thinking) { thinking.remove(); thinking = null; }
            if (!streamDiv) {
                appendMsg('المساعد', html, false, clean);
            } else if (streamBody) {
                streamBody.innerHTML = html;
                if (clean && !streamDiv.querySelector('.ai-reply-actions')) {
                    const acts = document.createElement('div');
                    acts.className = 'ai-reply-actions';
                    const saveBtn = document.createElement('button');
                    saveBtn.type = 'button';
                    saveBtn.className = 'ai-reply-btn';
                    saveBtn.textContent = '📝 حفظ';
                    saveBtn.onclick = () => typeof sendTextToActiveNote === 'function' && sendTextToActiveNote(clean, 'رد المعلم الذكي');
                    const speakBtn = document.createElement('button');
                    speakBtn.type = 'button';
                    speakBtn.className = 'ai-reply-btn';
                    speakBtn.textContent = '🔊';
                    speakBtn.title = 'استماع للرد';
                    speakBtn.onclick = () => window.Platform && window.Platform.speakText && window.Platform.speakText(clean);
                    acts.append(saveBtn, speakBtn);
                    streamDiv.appendChild(acts);
                }
            }
            setBotState('bot-speaking', 2600);
            setTimeout(() => setBotState('bot-nod', 1400), 600);
        } catch (err) {
            console.warn('[academic-assistant]', {
                message: err && err.message ? err.message : String(err || ''),
                status: (err && err.status) || 0,
                code: (err && err.code) || ''
            });
            if (thinking) thinking.remove();
            const safeErrText = String((err && err.message) || 'تعذر الحصول على الرد الآن.')
                .replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
            appendMsg('المساعد', safeErrText, false);
            setBotState('bot-error', 1600);
        }
    }

    const QUICK = [
        { label: '📖 اشرح الملاحظة', q: 'اشرح لي محتوى الملاحظة المفتوحة بشكل مبسط مع النقاط الأساسية.' },
        { label: '🧭 حل خطوة بخطوة', q: 'ساعدني أحل هذه المسألة خطوة بخطوة، واسألني عن كل خطوة قبل الانتقال للتالية.' },
        { label: '❓ اختبرني', q: 'اطرح عليّ 3 أسئلة من محتوى الملاحظة المفتوحة، وانتظر إجابتي قبل التصحيح.' },
        { label: '✍️ صحّح صياغتي', q: 'راجع صياغة الفقرة في الملاحظة المفتوحة واقترح تحسينات على الترابط والوضوح، دون أن تكتبها بدلاً عني.' }
    ];

    function buildQuickActions() {
        const drawer = document.getElementById('botInspectorDrawer');
        const row = drawer && drawer.querySelector('#botMiniInput')?.parentElement;
        if (!drawer || !row || document.getElementById('botAcademicQuick')) return;
        const wrap = document.createElement('div');
        wrap.id = 'botAcademicQuick';
        wrap.style.cssText = 'display:flex; flex-wrap:wrap; gap:5px; margin-bottom:8px;';
        QUICK.forEach((item) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = item.label;
            b.style.cssText = 'font-size:11px; padding:5px 8px; border-radius:7px; border:1px solid var(--accent); background:transparent; color:#0f172a; cursor:pointer;';
            b.onclick = () => ask(item.q);
            wrap.appendChild(b);
        });
        drawer.insertBefore(wrap, row);
    }

    window.sendBotMiniPrompt = function sendBotMiniPrompt() {
        const inp = input();
        const text = (inp?.value || '').trim();
        if (!text) return;
        inp.value = '';
        ask(text);
    };

    function initAcademicDrawer() {
        try {
            const t = drawerTitle();
            if (t) t.textContent = '🤖 المساعد الأكاديمي';
            buildQuickActions();
            const box = chatBox();
            if (box && box.children.length === 0) {
                appendMsg('المساعد', 'أهلاً! اسألني عن أي موضوع دراسي، أو استخدم الأزرار السريعة أو زر الميكروفون 🎙️.', false);
            }
        } catch (err) {
            console.warn('[bot-academic] non-blocking init warning:', err);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initAcademicDrawer);
    } else {
        initAcademicDrawer();
    }
})();
