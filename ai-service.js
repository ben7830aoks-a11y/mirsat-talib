/* ==========================================================================
   ai-service.js
   Centralized AI Service Layer for Smart Student Platform
   Primary Engine: NVIDIA Nemotron 3 Ultra (nvidia/nemotron-3-ultra-253b-a30b)
   Secondary / Resilience Engine: Gemini SDK via secure server proxy
   ========================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        const targetRoot = root || (typeof window !== 'undefined' ? window : globalThis);
        targetRoot.AiService = factory();
        if (!targetRoot.Platform) targetRoot.Platform = {};
        targetRoot.Platform.askAi = targetRoot.AiService.ask;
        targetRoot.callGeminiOrAiModel = targetRoot.AiService.ask;
    }
}(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function () {

    const NVIDIA_NIM_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';
    const NVIDIA_MODEL_ID = 'nvidia/nemotron-3-ultra-550b-a55b';
    function getBackendBaseUrl() {
        const w = typeof window !== 'undefined' ? window : {};
        const raw = w.APP_BACKEND_URL || (() => { try { return typeof localStorage !== 'undefined' ? localStorage.getItem('ssp_backend_url') || '' : ''; } catch (_) { return ''; } })();
        const clean = String(raw || '').trim().replace(/\/+$/, '');
        if (clean) return clean;
        const h = (typeof location !== 'undefined' && location.hostname || '').toLowerCase();
        if (h.endsWith('.github.io')) return 'https://amine-student-platform.onrender.com';
        return '';
    }

    function apiUrl(path) {
        const p = String(path || '');
        const base = getBackendBaseUrl();
        if (base) return base + p;
        return p;
    }

    const PROXY_URL = apiUrl('/api/ai-proxy');

    /**
     * Task Profiles as required by NVIDIA Nemotron 3 Ultra specifications:
     * - teacher_assistant / chat: lower reasoning overhead & moderate temp (~0.5) for fast replies
     * - grading / math_science / quiz: lower temp (~0.2) & deeper reasoning for accurate step-by-step logic
     * - notes: temp (~0.3) for concise, structured summaries
     */
    const TASK_PROFILES = {
        teacher_assistant: {
            id: 'teacher_assistant',
            name: 'المعلم المرافق / المحادثة السريعة',
            temperature: 0.5,
            top_p: 0.95,
            max_tokens: 3500,
            systemPrefix: 'أنت المساعد الأكاديمي الذكي الرسمي لمنصة «مرساة طالب» والمرافق الدراسي للطالب. أجب بأسلوب تربوي واضح وهادئ ومبسط، واشرح خطوة بخطوة مع توجيه ذكي.'
        },
        chat: {
            id: 'chat',
            name: 'المساعد الأكاديمي الذكي',
            temperature: 0.5,
            top_p: 0.95,
            max_tokens: 3500,
            systemPrefix: 'أنت المساعد الأكاديمي الذكي المخصص لطلاب الجامعات والمدارس. أجب بالعربية الفصحى الواضحة والمنظمة خطوة بخطوة.'
        },
        grading: {
            id: 'grading',
            name: 'تصحيح الأوراق والتمارين',
            temperature: 0.2,
            top_p: 0.90,
            max_tokens: 4096,
            systemPrefix: 'أنت أستاذ أكاديمي خبير ومصحح دقيق لأوراق الامتحانات والتمارين (مدعوم بنموذج NVIDIA Nemotron 3 Ultra). حلل كل خطوة رياضية ومنطقية بدقة متناهية، واكتشف الأخطاء ونقاط الضعف مع تقييم أكاديمي منصف من 20 درجة.'
        },
        math_science: {
            id: 'math_science',
            name: 'الاستدلال الرياضي والعلمي',
            temperature: 0.2,
            top_p: 0.90,
            max_tokens: 4096,
            systemPrefix: 'أنت خبير في الاستدلال الرياضي والعلمي والهندسي. حلل المعادلات والمسائل المعقدة بدقة متناهية واكتب الرموز بصيغ LaTeX منضبطة.'
        },
        quiz: {
            id: 'quiz',
            name: 'توليد الأسئلة والمسابقات',
            temperature: 0.2,
            top_p: 0.90,
            max_tokens: 3000,
            systemPrefix: 'أنت مصمم اختبارات وبطاقات تعليمية ذكي. صمم أسئلة واضحة وشاملة بصيغة JSON منضبطة بدون أي نصوص خارجية.'
        },
        notes: {
            id: 'notes',
            name: 'تلخيص وتنسيق الملاحظات',
            temperature: 0.3,
            top_p: 0.92,
            max_tokens: 3500,
            systemPrefix: 'أنت مساعد دراسي متخصص في صياغة وتلخيص الملاحظات الأكاديمية بنقاط مكثفة ومنظمة خالية من الحشو.'
        }
    };

    /**
     * Master Strict Arabic-First System Prompt
     */
    const MASTER_ARABIC_PROMPT = `أنت المساعد الذكي الرسمي لمنصة «مرساة طالب» الأكاديمية، تخاطب الطلاب بأسلوب واضح وهادئ ومناسب للدراسة.
التزم دائماً بالقواعد الصارمة التالية:
1. الصياغة بالعربية الفصحى المبسطة: يجب أن تكون الإجابات بلغة عربية فصحى سليمة، مبسطة، ومناسبة للطلاب، وتجنب الخلط اللغوي غير المبرر.
2. سلامة المعادلات والرموز العلمية: حافظ على دقة الصيغ والرموز الرياضية والفيزيائية والكيميائية (LaTeX / KaTeX مثل $f(x) = \dots$) مع مراعاة الترتيب المنطقي الصحيح للرموز.
3. الترتيب والوضوح: نظّم الحل والشرح في نقاط وعناوين واضحة وخطوات مرقمة ومترابطة.
4. الأمانة الأكاديمية: قدّم إجابات موثوقة ومثبتة، وإن كانت هناك نقطة تحتمل التقدير فبين ذلك بصراحة.`;

    function resolveClientApiKey() {
        // Security hardening: API keys must stay strictly on the server/worker.
        return '';
    }

    /**
     * Builds the full Arabic-first system prompt for a given task profile.
     */
    function composeSystemPrompt(profileKey, customInstruction) {
        const profile = TASK_PROFILES[profileKey] || TASK_PROFILES.teacher_assistant;
        const chunks = [
            MASTER_ARABIC_PROMPT,
            profile.systemPrefix
        ];
        if (customInstruction && typeof customInstruction === 'string' && customInstruction.trim()) {
            chunks.push('تعليمات خاصة بالمهمة:\n' + customInstruction.trim());
        }
        return chunks.join('\n\n');
    }

    /**
     * Formats user-facing Arabic error feedback.
     */
    function formatArabicError(err, fallbackAttempted) {
        if (!err) return 'حدث خطأ غير متوقع أثناء معالجة طلب الذكاء الاصطناعي.';
        const msg = String(err.message || err.error || err || '');
        const code = String(err.code || (err.data && err.data.code) || '');
        const status = Number(err.status) || 0;

        if (err.name === 'AbortError' || /timeout|aborted/i.test(msg)) {
            return 'استغرق نموذج الذكاء الاصطناعي وقتاً أطول من المعتاد (انتهت مهلة الانتظار). يرجى إعادة المحاولة.';
        }
        if (status === 413 || code === 'PAYLOAD_TOO_LARGE') {
            return 'حجم البيانات أو الصورة المرسلة كبير جداً على الخادم (413). يرجى تقليل الحجم والمحاولة مجدداً.';
        }
        if (
            code === 'MISSING_API_KEY' ||
            /MISSING_API_KEY|GEMINI_API_KEY is not configured|مفتاح Gemini غير مضبوط/i.test(msg)
        ) {
            return 'مفتاح Gemini غير مضبوط على الخادم. تحقق من GEMINI_API_KEY في إعدادات Render.';
        }
        if (status === 503) {
            return 'خدمة Gemini غير متاحة مؤقتاً (503). المفتاح موجود بحسب إعدادات الخادم، لكن مزود الخدمة لم يقبل الطلب أو لم يتمكن من معالجته.';
        }
        if (code === 'INVALID_API_KEY' || /API_KEY_INVALID|Invalid API key/i.test(msg)) {
            return 'مفتاح Gemini غير صالح أو غير معتمد. تحقق من صلاحية GEMINI_API_KEY في إعدادات Render.';
        }
        if (
            status === 401 ||
            code === 'UNAUTHORIZED' ||
            code === 'UNAUTHENTICATED' ||
            code === 'INVALID_AUTH_TOKEN' ||
            code === 'TOKEN_EXPIRED' ||
            /401|unauthorized|unauthenticated/i.test(msg)
        ) {
            return 'تعذر التحقق من جلسة الدخول (401). يرجى تسجيل الدخول أو تحديث الصفحة ثم المحاولة مجدداً.';
        }
        if (status === 403 || code === 'FORBIDDEN_ORIGIN' || /403|forbidden/i.test(msg)) {
            return 'تم رفض الطلب من نطاق الموقع الحالي (403). تأكد من اعتماد نطاق الموقع في إعدادات ALLOWED_ORIGIN / ALLOWED_ORIGINS للخادم.';
        }
        if (status === 429 || /429|rate limit|quota/i.test(msg)) {
            return 'تم تجاوز حد الاستخدام المؤقت لخدمة الذكاء الاصطناعي. يرجى الانتظار بضع ثوانٍ ثم المحاولة.';
        }
        if (status === 502 || status === 504) {
            return msg && !msg.startsWith('HTTP ')
                ? msg
                : 'تعذر الحصول على رد صالح من خادم الذكاء الاصطناعي (' + status + '). يرجى المحاولة بعد قليل.';
        }
        if (err instanceof TypeError || /Failed to fetch|NetworkError|Load failed|CORS/i.test(msg)) {
            return 'تعذر الاتصال بخدمة الذكاء الاصطناعي (قد يكون السبب انقطاع الشبكة أو رفض CORS على خادم الـ AI Proxy). تحقق من الاتصال وإعدادات Access-Control-Allow-Headers في الـ Worker ثم أعد المحاولة.';
        }
        if (fallbackAttempted) {
            return 'تعذر إتمام الطلب عبر محرك NVIDIA Nemotron 3 Ultra والمزود الاحتياطي: ' + msg;
        }
        return msg.startsWith('HTTP')
            ? 'تعذر الاتصال بخدمة الذكاء الاصطناعي (' + msg + '). حاول مجدداً.'
            : msg;
    }

    function hasAuthProvider() {
        return typeof firebase !== 'undefined'
            || (typeof window !== 'undefined' && (typeof window.getAuthHeaders === 'function' || typeof window.getFirebaseIdToken === 'function'));
    }

    async function buildAiAuthHeaders(forceRefresh = false) {
        let headers = { 'Content-Type': 'application/json' };
        if (typeof window !== 'undefined' && typeof window.getAuthHeaders === 'function') {
            headers = await window.getAuthHeaders(headers, Boolean(forceRefresh));
        } else if (typeof window !== 'undefined' && typeof window.getFirebaseIdToken === 'function') {
            const tok = await window.getFirebaseIdToken(Boolean(forceRefresh));
            if (tok) headers['Authorization'] = 'Bearer ' + tok;
        }
        return headers;
    }

    async function postToAiProxy(payload, headers, signal, timeoutMs, onChunk) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const init = {
                method: 'POST',
                headers: {
                    ...headers,
                    ...(onChunk ? { 'Accept': 'text/event-stream' } : {})
                },
                body: JSON.stringify(payload),
                signal: signal || controller.signal
            };
            if (!/^https?:\/\//i.test(PROXY_URL)) {
                init.credentials = 'same-origin';
            }
            const res = await fetch(PROXY_URL, init);
            if (onChunk && res.ok && (res.headers.get('content-type') || '').includes('text/event-stream') && res.body && typeof res.body.getReader === 'function') {
                const reader = res.body.getReader();
                const decoder = new TextDecoder();
                let buffer = '';
                let fullText = '';
                let streamError = null;
                const consumeSseLine = (line) => {
                    const trimmed = line.trim();
                    // SSE comments are keep-alive heartbeats, not response data.
                    if (!trimmed || trimmed.startsWith(':') || !trimmed.startsWith('data:')) return;
                    const dataStr = trimmed.slice(5).trim();
                    if (!dataStr || dataStr === '[DONE]') return;
                    try {
                        const parsed = JSON.parse(dataStr);
                        if (parsed && parsed.error) {
                            streamError = new Error(String(parsed.error));
                            streamError.code = parsed.code || 'AI_STREAM_ERROR';
                            streamError.status = Number(parsed.status) || 502;
                            return;
                        }
                        if (parsed && typeof parsed.text === 'string' && parsed.text) {
                            fullText += parsed.text;
                            onChunk(parsed.text, fullText);
                        }
                    } catch (_) {
                        // Ignore malformed/unknown SSE frames without discarding valid chunks.
                    }
                };
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split('\n');
                    buffer = lines.pop() || '';
                    for (const line of lines) consumeSseLine(line);
                    if (streamError) {
                        try { await reader.cancel(); } catch (_) {}
                        throw streamError;
                    }
                }
                buffer += decoder.decode();
                if (buffer.trim()) consumeSseLine(buffer);
                if (streamError) throw streamError;
                return {
                    ok: true,
                    status: 200,
                    headers: res.headers,
                    text: async () => JSON.stringify({ ok: true, text: fullText })
                };
            }
            return res;
        } finally {
            clearTimeout(timeoutId);
        }
    }

    /**
     * Main unified AI execution method with task profiles, Arabic prompts,
     * timeout handling, 401 token-refresh retry, and clear diagnostics.
     */
    async function ask(prompt, options = {}) {
        const textPrompt = String(prompt || '').trim();
        if (!textPrompt) throw new Error('الرجاء إدخال نص السؤال أو المسألة.');

        const taskProfileKey = options.taskProfile || options.profile || 'teacher_assistant';
        const profile = TASK_PROFILES[taskProfileKey] || TASK_PROFILES.teacher_assistant;
        const systemInstruction = composeSystemPrompt(taskProfileKey, options.systemInstruction);

        const payload = {
            prompt: textPrompt,
            taskProfile: profile.id,
            systemInstruction,
            temperature: typeof options.temperature === 'number' ? options.temperature : profile.temperature
        };

        if (Array.isArray(options.history) && options.history.length) {
            payload.history = options.history.slice(-12);
        }
        if (Array.isArray(options.images) && options.images.length) {
            payload.images = options.images.slice(0, 4);
        }

        let headers = await buildAiAuthHeaders(false);
        const timeoutMs = Number(options.timeoutMs) || 120000;

        try {
            if (hasAuthProvider() && !headers['Authorization']) {
                headers = await buildAiAuthHeaders(true);
                if (!headers['Authorization']) {
                    const unauthErr = new Error('UNAUTHENTICATED');
                    unauthErr.status = 401;
                    unauthErr.code = 'UNAUTHENTICATED';
                    throw unauthErr;
                }
            }

            let res = await postToAiProxy(payload, headers, options.signal, timeoutMs, options.onChunk);

            const contentType = () => (res.headers && typeof res.headers.get === 'function'
                ? String(res.headers.get('content-type') || '').toLowerCase()
                : 'application/json');

            let rawText = await res.text().catch(() => '');
            let data = null;
            if (rawText) {
                try {
                    data = JSON.parse(rawText);
                } catch (_) {
                    data = null;
                }
            }

            // If Firebase auth token was stale/expired (not an upstream API key error), force-refresh once and retry.
            if (res.status === 401 && (!data || data.code !== 'INVALID_API_KEY')) {
                const refreshedHeaders = await buildAiAuthHeaders(true);
                if (refreshedHeaders['Authorization']) {
                    res = await postToAiProxy(payload, refreshedHeaders, options.signal, timeoutMs, options.onChunk);
                    rawText = await res.text().catch(() => '');
                    data = null;
                    if (rawText) {
                        try {
                            data = JSON.parse(rawText);
                        } catch (_) {
                            data = null;
                        }
                    }
                }
            }

            if (!res.ok) {
                const errObj = new Error((data && data.error) || ('HTTP ' + res.status));
                errObj.status = res.status;
                errObj.code = (data && data.code) || '';
                errObj.data = data || {};
                throw errObj;
            }

            const ct = contentType();
            if (!data || typeof data !== 'object' || (!ct.includes('application/json') && !data.text)) {
                const badRespErr = new Error('تعذر الاتصال بخدمة الذكاء الاصطناعي (استجابة غير صالحة من الخادم).');
                badRespErr.status = res.status || 200;
                badRespErr.code = 'INVALID_SERVER_RESPONSE';
                badRespErr.contentType = ct;
                badRespErr.snippet = rawText.slice(0, 120);
                throw badRespErr;
            }

            const outputText = String(data.text || '').trim();
            if (!outputText) {
                throw new Error('لم يرسل نموذج الذكاء الاصطناعي إجابة نصية. أعد صياغة السؤال وحاول مجدداً.');
            }

            // Expose active engine metadata for UI badges if needed
            if (typeof window !== 'undefined' && data.provider) {
                window.__LAST_AI_PROVIDER__ = data.provider;
                window.__LAST_AI_MODEL__ = data.model || NVIDIA_MODEL_ID;
            }

            return outputText;
        } catch (err) {
            const userFriendly = formatArabicError(err);
            const errCode = (err && err.code) || '';
            const errStatus = (err && err.status) || 0;
            console.warn('[AiService.ask]', {
                message: err && err.message ? err.message : String(err || ''),
                status: errStatus,
                code: errCode,
                contentType: (err && err.contentType) || '',
                proxyUrl: PROXY_URL
            });
            const enrichedErr = new Error(userFriendly);
            enrichedErr.code = errCode;
            enrichedErr.status = errStatus;
            enrichedErr.originalError = err;
            throw enrichedErr;
        }
    }

    /**
     * Task-Specific Convenience Wrappers
     */
    async function teacherAssist(prompt, options = {}) {
        return ask(prompt, {
            ...options,
            taskProfile: 'teacher_assistant'
        });
    }

    async function gradeExercise(exercisePrompt, images = [], referenceSolution = '', options = {}) {
        let fullPrompt = exercisePrompt;
        if (referenceSolution) {
            fullPrompt += '\n\nالحل المرجعي المطلوب مطابقته:\n' + referenceSolution;
        }
        return ask(fullPrompt, {
            ...options,
            images,
            taskProfile: 'grading'
        });
    }

    async function summarizeNote(noteText, mode = 'summarize', options = {}) {
        const modesMap = {
            summarize: 'لخّص الملاحظة التالية في نقاط واضحة ومكثفة ومترابطة بدون حشو:\n\n',
            improve: 'أعد صياغة وتحسين النص التالي بلغة أكاديمية راقية وتصحيح أي أخطاء لغوية مع الحفاظ على الأفكار الأصلية:\n\n',
            expand: 'اشرح ووسّع المفاهيم التالية بأسلوب تعليمي رصين مع أمثلة تطبيقية:\n\n'
        };
        const prompt = (modesMap[mode] || modesMap.summarize) + noteText;
        return ask(prompt, {
            ...options,
            taskProfile: 'notes'
        });
    }

    async function generateQuiz(topic, count = 4, difficulty = 'medium', sourceText = '', options = {}) {
        const diffMap = {
            easy: 'سهل ومباشر للتمارين السريعة',
            medium: 'متوسط ومتنوع التحدي',
            hard: 'متقدم ويتطلب تحليلاً دقيقاً'
        };
        let prompt = `أنشئ ${Math.min(10, Math.max(2, count))} أسئلة اختيار من متعدد (4 خيارات لكل سؤال) باللغة العربية في موضوع: «${topic}».
مستوى الصعوبة: ${diffMap[difficulty] || diffMap.medium}.
أعد النتيجة حصراً بصيغة JSON array صالحة هكذا:
[{"q":"نص السؤال","options":["أ","ب","ج","د"],"answer":0,"explanation":"شرح سبب صحة الإجابة"}]`;
        if (sourceText) {
            prompt += `\n\nالاعتماد على هذا المحتوى الدراسي:\n${sourceText}`;
        }

        const raw = await ask(prompt, {
            ...options,
            taskProfile: 'quiz',
            systemInstruction: 'أعد JSON array صالحة فقط بدون أي نصوص خارجية.'
        });

        const cleanedRaw = String(raw || '')
            .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
            .replace(/```(?:json)?|```/gi, '')
            .trim();
        const match = cleanedRaw.match(/\[[\s\S]*\]/);
        if (!match) throw new Error('تعذر استخراج أسئلة الاختبار بصيغة مهيكلة.');
        return JSON.parse(match[0]);
    }

    async function mathScienceReasoning(problemText, options = {}) {
        return ask(problemText, {
            ...options,
            taskProfile: 'math_science'
        });
    }

    return {
        ask,
        teacherAssist,
        gradeExercise,
        summarizeNote,
        generateQuiz,
        mathScienceReasoning,
        composeSystemPrompt,
        resolveClientApiKey,
        TASK_PROFILES,
        NVIDIA_MODEL_ID,
        NVIDIA_NIM_ENDPOINT
    };
}));
