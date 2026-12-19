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
    let activeRecognition = null;
    let activeMediaRecorder = null;
    let isRecordingVoice = false;

    const SEND_ARROW_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
    const SEND_SPIN_SVG = '<svg class="ai-spin-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke-dasharray="40" stroke-dashoffset="12"/></svg>';

    function syncAiSendButtonState() {
        const input = document.getElementById('aiChatInput');
        const sendBtn = document.getElementById('aiSendBtn');
        if (!sendBtn) return;
        const hasText = Boolean(input && String(input.value || '').trim().length > 0);
        const hasImages = typeof aiChatAttachedImages !== 'undefined' && Array.isArray(aiChatAttachedImages) && aiChatAttachedImages.length > 0;
        const canSend = !isSending && (hasText || hasImages);
        sendBtn.disabled = !canSend;
        sendBtn.classList.toggle('is-ready', canSend);
        sendBtn.classList.toggle('is-sending', isSending);
        sendBtn.innerHTML = isSending ? SEND_SPIN_SVG : SEND_ARROW_SVG;
        sendBtn.setAttribute('title', isSending ? 'جاري الإرسال...' : 'إرسال');
        sendBtn.setAttribute('aria-label', isSending ? 'جاري الإرسال' : 'إرسال');
    }
    window.syncAiSendButtonState = syncAiSendButtonState;

    function toggleAiPlusMenu(forceState) {
        const pop = document.getElementById('aiPlusPopover');
        const backdrop = document.getElementById('aiPlusBackdrop');
        const btn = document.getElementById('aiPlusBtn');
        if (!pop) return;
        const willOpen = typeof forceState === 'boolean' ? forceState : pop.classList.contains('hidden');
        pop.classList.toggle('hidden', !willOpen);
        if (backdrop) backdrop.classList.toggle('hidden', !willOpen);
        if (btn) btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    }
    window.toggleAiPlusMenu = toggleAiPlusMenu;

    function runAiPlusAction(action) {
        toggleAiPlusMenu(false);
        if (action === 'images') {
            document.getElementById('aiChatImageFileInput')?.click();
        } else if (action === 'summarize' && typeof aiSummarizeActiveNote === 'function') {
            aiSummarizeActiveNote();
        } else if (action === 'keypoints' && typeof aiExtractKeyPoints === 'function') {
            aiExtractKeyPoints();
        } else if (action === 'quiz' && typeof aiGenerateQuizFromNotes === 'function') {
            aiGenerateQuizFromNotes();
        } else if (action === 'gpa' && typeof aiReviewTasksAndGpa === 'function') {
            aiReviewTasksAndGpa();
        } else if (action === 'plan') {
            const inp = document.getElementById('aiChatInput');
            if (inp) inp.value = 'ساعدني في إعداد خطة مراجعة عملية للامتحان في 3 أيام';
            syncAiSendButtonState();
            window.sendAiMessage();
        }
    }
    window.runAiPlusAction = runAiPlusAction;

    function stopAiVoiceInput() {
        isRecordingVoice = false;
        const micBtn = document.getElementById('aiMicBtn');
        if (micBtn) {
            micBtn.classList.remove('is-recording');
            micBtn.setAttribute('aria-pressed', 'false');
        }
        if (activeRecognition) {
            try { activeRecognition.stop(); } catch (_) {}
            activeRecognition = null;
        }
        if (activeMediaRecorder && activeMediaRecorder.state !== 'inactive') {
            try { activeMediaRecorder.stop(); } catch (_) {}
        }
    }

    function appendTranscriptToInput(text) {
        const clean = String(text || '').trim();
        const inp = document.getElementById('aiChatInput');
        if (!clean || !inp) return;
        inp.value = inp.value ? `${inp.value.trim()} ${clean}` : clean;
        inp.focus();
        syncAiSendButtonState();
    }

    async function toggleAiVoiceInput() {
        const micBtn = document.getElementById('aiMicBtn');
        if (isRecordingVoice) {
            stopAiVoiceInput();
            return;
        }
        const notify = (msg, isErr) => {
            if (typeof showToast === 'function') showToast(msg, isErr);
        };

        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (SpeechRec) {
            try {
                const rec = new SpeechRec();
                rec.lang = 'ar-DZ';
                rec.interimResults = false;
                rec.maxAlternatives = 1;
                activeRecognition = rec;
                isRecordingVoice = true;
                if (micBtn) {
                    micBtn.classList.add('is-recording');
                    micBtn.setAttribute('aria-pressed', 'true');
                }
                rec.onresult = (ev) => {
                    const transcript = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript : '';
                    appendTranscriptToInput(transcript);
                };
                rec.onerror = (ev) => {
                    const code = ev && ev.error ? ev.error : '';
                    if (code === 'not-allowed' || code === 'service-not-allowed') {
                        notify('يرجى السماح بالوصول إلى الميكروفون للإدخال الصوتي.', true);
                    } else if (code && code !== 'no-speech' && code !== 'aborted') {
                        notify('تعذر التعرف على الصوت الآن.', true);
                    }
                };
                rec.onend = () => {
                    isRecordingVoice = false;
                    activeRecognition = null;
                    if (micBtn) {
                        micBtn.classList.remove('is-recording');
                        micBtn.setAttribute('aria-pressed', 'false');
                    }
                };
                rec.start();
                return;
            } catch (_) {
                stopAiVoiceInput();
            }
        }

        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia && typeof MediaRecorder !== 'undefined' && window.Platform && typeof window.Platform.transcribeAudio === 'function') {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                const chunks = [];
                const recorder = new MediaRecorder(stream);
                activeMediaRecorder = recorder;
                isRecordingVoice = true;
                if (micBtn) {
                    micBtn.classList.add('is-recording');
                    micBtn.setAttribute('aria-pressed', 'true');
                }
                recorder.ondataavailable = (ev) => {
                    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
                };
                recorder.onstop = async () => {
                    stream.getTracks().forEach(t => t.stop());
                    activeMediaRecorder = null;
                    isRecordingVoice = false;
                    if (micBtn) {
                        micBtn.classList.remove('is-recording');
                        micBtn.setAttribute('aria-pressed', 'false');
                    }
                    const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
                    if (!blob.size) return;
                    try {
                        const reader = new FileReader();
                        reader.onloadend = async () => {
                            const dataUrl = String(reader.result || '');
                            const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
                            if (!base64) return;
                            try {
                                const text = await window.Platform.transcribeAudio({ mime: blob.type || 'audio/webm', dataBase64: base64 });
                                appendTranscriptToInput(text);
                            } catch (_) {
                                notify('تعذر تحويل التسجيل الصوتي إلى نص.', true);
                            }
                        };
                        reader.readAsDataURL(blob);
                    } catch (_) {}
                };
                recorder.start();
                return;
            } catch (_) {
                stopAiVoiceInput();
                notify('يرجى السماح بالوصول إلى الميكروفون.', true);
                return;
            }
        }

        notify('الإدخال الصوتي غير مدعوم على هذا المتصفح.', true);
    }
    window.toggleAiVoiceInput = toggleAiVoiceInput;

    function startNewAiChat() {
        stopAiVoiceInput();
        toggleAiPlusMenu(false);
        history.length = 0;
        lastFailedQuery = '';
        const inp = document.getElementById('aiChatInput');
        if (inp) inp.value = '';
        if (typeof aiChatAttachedImages !== 'undefined') aiChatAttachedImages = [];
        if (typeof renderAiChatPreviews === 'function') renderAiChatPreviews();
        const memDrawer = document.getElementById('aiMemoryDrawer');
        if (memDrawer) memDrawer.classList.add('hidden');
        const b = box();
        if (b) b.innerHTML = '';
        renderWelcomeEmpty();
        syncAiSendButtonState();
    }
    window.startNewAiChat = startNewAiChat;

    function goBackFromAiAssistant() {
        stopAiVoiceInput();
        toggleAiPlusMenu(false);
        const cameFromHub = Boolean(window.__sspCameFromHub);
        const prevSec = String(window.__sspPrevSectionId || '');
        if (!cameFromHub && prevSec && prevSec !== 'aiAssistant' && typeof jumpToSection === 'function') {
            jumpToSection(prevSec);
            return;
        }
        if (typeof openPlatformHub === 'function') {
            openPlatformHub();
            return;
        }
        if (typeof jumpToSection === 'function') {
            jumpToSection('projects');
        }
    }
    window.goBackFromAiAssistant = goBackFromAiAssistant;

    function renderWelcomeEmpty() {
        const b = box();
        if (!b || b.children.length > 0) return;
        const wrap = document.createElement('div');
        wrap.className = 'ai-clean-empty';
        wrap.id = 'aiWelcomeEmpty';
        wrap.innerHTML = '<div class="ai-clean-empty-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z"/></svg></div><p>كيف يمكنني مساعدتك اليوم؟</p>';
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
        row.style.cssText = 'margin:8px 0; padding:10px 14px; border-radius:14px; font-size:14px; line-height:1.75; max-width:65ch; '
            + (isUser
                ? 'background:rgba(37,99,235,0.12); color:#0f172a; margin-inline-start:auto; border-end-start-radius:4px;'
                : 'background:var(--ds-card, #ffffff); color:#0f172a; border:1px solid var(--ds-border, rgba(100,116,139,0.22)); border-start-end-radius:4px;');

        const cleanWho = String(who || '').replace(/^[:\s]+|[:\s]+$/g, '') || (isUser ? 'أنت' : 'المساعد');
        const label = document.createElement('div');
        label.className = 'ai-msg-author ' + (isUser ? 'is-user' : 'is-ai');
        label.setAttribute('dir', 'auto');
        label.textContent = cleanWho;

        const body = document.createElement('div');
        body.className = 'ai-msg-body';
        body.setAttribute('dir', 'auto');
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
                syncAiSendButtonState();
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
        toggleAiPlusMenu(false);
        const input = document.getElementById('aiChatInput');
        const qText = String((input && input.value) || '').trim();
        const hasImages = typeof aiChatAttachedImages !== 'undefined' && aiChatAttachedImages.length > 0;
        if (!qText && !hasImages) {
            syncAiSendButtonState();
            return;
        }

        const q = qText || 'اشرح هذه الصورة';
        const currentImages = hasImages ? aiChatAttachedImages.slice() : [];
        if (input) input.value = '';
        if (typeof aiChatAttachedImages !== 'undefined') {
            aiChatAttachedImages = [];
        }
        if (typeof renderAiChatPreviews === 'function') {
            renderAiChatPreviews();
        }
        syncAiSendButtonState();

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
        syncAiSendButtonState();
        let thinking = bubble('المساعد', '<em>⏳ جاري التفكير وإعداد الشرح...</em>', false);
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
                        streamBody = streamBubble ? streamBubble.querySelector('.ai-msg-body') : null;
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
            syncAiSendButtonState();
        }
    };

    function bindAiUiEvents() {
        renderWelcomeEmpty();
        const inp = document.getElementById('aiChatInput');
        if (inp) {
            inp.addEventListener('input', syncAiSendButtonState);
        }
        document.addEventListener('keydown', (ev) => {
            if (ev.key === 'Escape') {
                const pop = document.getElementById('aiPlusPopover');
                if (pop && !pop.classList.contains('hidden')) {
                    toggleAiPlusMenu(false);
                }
            }
        });
        syncAiSendButtonState();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindAiUiEvents);
    } else {
        bindAiUiEvents();
    }
})();
