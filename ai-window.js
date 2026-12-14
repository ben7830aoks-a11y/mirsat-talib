/* ==========================================================================
   ai-window.js
   Enhanced "المساعد الذكي AI" handler:
   - Multi-turn conversation history + student's saved memory facts + active note context
   - No blocking window.confirm() dialogs inside iframe
   - Built-in action buttons on every reply: Save to Note, Copy, Speak (TTS)
   ========================================================================== */
(function () {
    const SYSTEM = [
        'أنت المساعد الذكي الرسمي لمنصة «مرساة طالب»، ترافق الطالب بأسلوب واضح وهادئ ومناسب للدراسة.',
        'أجب بلغة الطالب (العربية الواضحة غالباً)، واشرح خطوة بخطوة بأسلوب مرتب.',
        'لا تكتب الحل النهائي لواجب مطلوب تسليمه إلا إذا طلب الطالب ذلك صراحة.',
        'اعتمد على سياق الملاحظة والذاكرة المرفقة عند وجودها، وإن لم تكن متأكداً فقل ذلك بوضوح.'
    ].join(' ');

    const history = []; // { role: 'user'|'model', text }
    const box = () => document.getElementById('aiChatMessages');
    let isSending = false;
    let lastFailedQuery = '';

    function renderWelcomeEmpty() {
        const b = box();
        if (!b || b.children.length > 0) return;
        const wrap = document.createElement('div');
        wrap.className = 'ai-welcome-empty';
        wrap.id = 'aiWelcomeEmpty';
        wrap.innerHTML = `
            <h4>👋 مرحباً بك في المساعد الأكاديمي</h4>
            <p>اسألني عن مفهوم غير واضح، اطلب خطة مراجعة سريعة، أو لخّص ملاحظتك الحالية خطوة بخطوة.</p>
            <div class="ai-starter-list">
                <button type="button" class="ai-starter-btn" data-q="اشرح لي مفهوم الفضاءات الشعاعية بأسلوب مبسط مع مثال">💡 شرح مفهوم مع مثال</button>
                <button type="button" class="ai-starter-btn" data-q="ساعدني في إعداد خطة مراجعة عملية للامتحان في 3 أيام">📅 خطة مراجعة للامتحان</button>
                <button type="button" class="ai-starter-btn" data-q="أعطني 3 أسئلة تدريبية لاختبار فهمي خطوة بخطوة">🎯 أسئلة تدريبية سريعة</button>
            </div>
        `;
        wrap.querySelectorAll('.ai-starter-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const inp = document.getElementById('aiChatInput');
                if (inp) inp.value = btn.getAttribute('data-q') || '';
                window.sendAiMessage();
            });
        });
        b.appendChild(wrap);
    }

    function getStudentContext() {
        const parts = [];
        try {
            if (typeof aiCustomFacts !== 'undefined' && Array.isArray(aiCustomFacts) && aiCustomFacts.length) {
                parts.push('معلومات محفوظة عن الطالب:\n- ' + aiCustomFacts.slice(-10).map((f) => f.text).join('\n- '));
            }
        } catch (_) {}
        try {
            if (typeof getActiveNotePlainText === 'function') {
                const note = getActiveNotePlainText();
                if (note && note.text) {
                    parts.push(`الملاحظة المفتوحة (${note.title}):\n${note.text.slice(0, 1200)}`);
                }
            }
        } catch (_) {}
        return parts.join('\n\n');
    }

    function bubble(who, html, isUser, rawPlain, retryQuery) {
        const b = box();
        if (!b) return null;
        const welcome = document.getElementById('aiWelcomeEmpty');
        if (welcome) welcome.remove();

        const row = document.createElement('div');
        row.className = 'chat-msg ' + (isUser ? 'user' : 'ai');
        row.style.cssText = 'margin:8px 0; padding:10px 14px; border-radius:12px; font-size:13.5px; line-height:1.75; max-width:65ch; '
            + (isUser
                ? 'background:rgba(37,99,235,0.14); color:#0f172a; margin-inline-start:auto;'
                : 'background:var(--ds-card, #ffffff); color:#0f172a; border:1px solid var(--ds-border, rgba(100,116,139,0.28));');

        const label = document.createElement('strong');
        label.style.color = isUser ? '#1d4ed8' : '#059669';
        label.textContent = who + ': ';

        const body = document.createElement('span');
        body.innerHTML = html;

        row.append(label, body);

        if (retryQuery) {
            const retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'ai-retry-inline';
            retryBtn.textContent = '↻ إعادة المحاولة';
            retryBtn.onclick = () => {
                row.remove();
                const inp = document.getElementById('aiChatInput');
                if (inp) inp.value = retryQuery;
                window.sendAiMessage();
            };
            row.appendChild(document.createElement('br'));
            row.appendChild(retryBtn);
        }

        if (!isUser && rawPlain) {
            const acts = document.createElement('div');
            acts.className = 'ai-reply-actions';

            const saveBtn = document.createElement('button');
            saveBtn.type = 'button';
            saveBtn.className = 'ai-reply-btn';
            saveBtn.textContent = '📝 أضف للملاحظة';
            saveBtn.onclick = () => {
                if (typeof sendTextToActiveNote === 'function') {
                    sendTextToActiveNote(rawPlain, 'رد المساعد الذكي');
                }
            };

            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'ai-reply-btn';
            copyBtn.textContent = '📋 نسخ';
            copyBtn.onclick = () => {
                if (typeof copyTextToClipboard === 'function') copyTextToClipboard(rawPlain, 'تم نسخ الرد 📋');
                else navigator.clipboard?.writeText(rawPlain).catch(() => {});
            };

            const speakBtn = document.createElement('button');
            speakBtn.type = 'button';
            speakBtn.className = 'ai-reply-btn';
            speakBtn.textContent = '🔊 استماع';
            speakBtn.onclick = () => {
                if (window.Platform && window.Platform.speakText) window.Platform.speakText(rawPlain);
            };

            acts.append(saveBtn, copyBtn, speakBtn);
            row.appendChild(acts);
        }

        b.appendChild(row);
        b.scrollTop = b.scrollHeight;
        return row;
    }

    const toSafeHtml = (text) => {
        if (window.Platform && typeof window.Platform.markdownToSafeHtml === 'function') {
            return window.Platform.markdownToSafeHtml(text);
        }
        return String(text || '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])).replace(/\n/g, '<br>');
    };

    window.sendAiMessage = async function sendAiMessage() {
        if (isSending) return;
        const input = document.getElementById('aiChatInput');
        const sendBtn = document.getElementById('aiSendBtn');
        const qText = String((input && input.value) || '').trim();
        const hasImages = typeof aiChatAttachedImages !== 'undefined' && aiChatAttachedImages.length > 0;
        if (!qText && !hasImages) return;

        const q = qText || 'اشرح هذه الصورة';
        const currentImages = hasImages ? aiChatAttachedImages.slice() : [];
        if (input) input.value = '';
        if (typeof aiChatAttachedImages !== 'undefined') {
            aiChatAttachedImages = [];
        }
        if (typeof renderAiChatPreviews === 'function') {
            renderAiChatPreviews();
        }

        let userBubbleHtml = toSafeHtml(qText || 'اشرح هذه الصورة');
        if (currentImages.length) {
            userBubbleHtml += `<div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:6px;">` +
                currentImages.map(img => `<img src="${img.url || ('data:' + (img.mime || 'image/jpeg') + ';base64,' + img.data)}" style="max-height:100px; max-width:120px; border-radius:6px; border:1px solid var(--border);">`).join('') +
                `</div>`;
        }
        bubble((window.currentUser && window.currentUser.username) || 'أنت', userBubbleHtml, true);

        // Learn explicit memory facts if user says "تذكر أن..." or "احفظ أن..."
        if (!hasImages && typeof extractAndLearnFactFromUserText === 'function') {
            const learned = extractAndLearnFactFromUserText(qText);
            if (learned) {
                bubble('المساعد', toSafeHtml(`🧠 تم حفظ المعلومة في ذاكرتك الدائمة: **${learned}**`), false, learned);
                return;
            }
        }

        if (!window.Platform || typeof window.Platform.askAi !== 'function') {
            bubble('المساعد', 'المساعد غير مربوط بالخادم بعد.', false);
            return;
        }

        isSending = true;
        lastFailedQuery = q;
        if (sendBtn) {
            sendBtn.disabled = true;
            sendBtn.innerHTML = '<span>⏳...</span>';
        }
        const thinking = bubble('المساعد', '<em>⏳ جاري التفكير وإعداد الشرح...</em>', false);
        const ctx = getStudentContext();
        const sys = ctx ? (SYSTEM + '\n\n' + ctx) : SYSTEM;

        let streamBubble = null;
        let streamBody = null;
        try {
            const aiOptions = {
                taskProfile: 'teacher_assistant',
                systemInstruction: sys,
                history: history.slice(-10),
                onChunk: (delta, accumulated) => {
                    if (thinking) { thinking.remove(); thinking = null; }
                    if (!streamBubble) {
                        streamBubble = bubble('المساعد', '', false);
                        streamBody = streamBubble ? streamBubble.querySelector('span') : null;
                    }
                    if (streamBody) {
                        streamBody.innerHTML = toSafeHtml(accumulated);
                    }
                }
            };
            if (currentImages.length) {
                aiOptions.images = currentImages.map(img => ({
                    mime: img.mime || img.mimeType || 'image/jpeg',
                    data: img.data || img.base64
                }));
            }
            const reply = await window.Platform.askAi(q, aiOptions);
            if (thinking) thinking.remove();
            const cleanReply = String(reply || '').trim() || 'لم يصل رد.';
            history.push({ role: 'user', text: q });
            history.push({ role: 'model', text: cleanReply });
            if (history.length > 20) history.splice(0, history.length - 20);
            lastFailedQuery = '';

            if (!streamBubble) {
                bubble('المساعد', toSafeHtml(cleanReply), false, cleanReply);
            } else if (streamBody) {
                streamBody.innerHTML = toSafeHtml(cleanReply);
                if (cleanReply) {
                    const acts = document.createElement('div');
                    acts.className = 'ai-reply-actions';

                    const saveBtn = document.createElement('button');
                    saveBtn.type = 'button';
                    saveBtn.className = 'ai-reply-btn';
                    saveBtn.textContent = '📝 أضف للملاحظة';
                    saveBtn.onclick = () => {
                        if (typeof sendTextToActiveNote === 'function') {
                            sendTextToActiveNote(cleanReply, 'رد المساعد الذكي');
                        }
                    };

                    const copyBtn = document.createElement('button');
                    copyBtn.type = 'button';
                    copyBtn.className = 'ai-reply-btn';
                    copyBtn.textContent = '📋 نسخ';
                    copyBtn.onclick = () => {
                        if (typeof copyTextToClipboard === 'function') copyTextToClipboard(cleanReply, 'تم نسخ الرد 📋');
                        else navigator.clipboard?.writeText(cleanReply).catch(() => {});
                    };

                    const speakBtn = document.createElement('button');
                    speakBtn.type = 'button';
                    speakBtn.className = 'ai-reply-btn';
                    speakBtn.textContent = '🔊 استماع';
                    speakBtn.onclick = () => {
                        if (window.Platform && window.Platform.speakText) window.Platform.speakText(cleanReply);
                    };

                    acts.append(saveBtn, copyBtn, speakBtn);
                    streamBubble.appendChild(acts);
                }
            }
        } catch (err) {
            console.warn('[ai-window]', err && err.message ? err.message : err);
            if (thinking) thinking.remove();
            const errMsg = (err && err.message) ? err.message : 'تعذر الحصول على الرد الآن. تحقق من الاتصال أو من الخادم.';
            bubble('المساعد', toSafeHtml(errMsg), false, '', lastFailedQuery);
        } finally {
            isSending = false;
            if (sendBtn) {
                sendBtn.disabled = false;
                sendBtn.innerHTML = '<span>إرسال</span><svg class="ds-svg-icon" viewBox="0 0 24 24" style="width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2.5;"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
                sendBtn.setAttribute('title', 'إرسال');
                sendBtn.setAttribute('aria-label', 'إرسال');
            }
        }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', renderWelcomeEmpty);
    } else {
        renderWelcomeEmpty();
    }
})();
