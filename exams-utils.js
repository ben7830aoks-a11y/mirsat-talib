/* ==========================================================================
   exams-utils.js
   Pure helpers for exams submissions, teacher grading, and student history sync
   ========================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.ExamsUtils = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    const SPECS = { info: 'إعلام آلي', math: 'رياضيات' };
    const SUBJECTS = { algebra: 'جبر', analysis: 'تحليل' };
    const YEARS = { y1: 'السنة الأولى', y2: 'السنة الثانية', y3: 'السنة الثالثة' };

    function resolveYearLabel(raw) {
        if (!raw) return 'السنة الأولى';
        if (YEARS[raw]) return YEARS[raw];
        return String(raw);
    }

    function resolveMajorLabel(raw) {
        if (!raw) return 'إعلام آلي';
        if (SPECS[raw]) return SPECS[raw];
        return String(raw);
    }

    function resolveSubjectLabel(raw) {
        if (!raw) return 'جبر';
        if (SUBJECTS[raw]) return SUBJECTS[raw];
        return String(raw);
    }

    const IMG_ID_RE = /^(im|img)_[a-zA-Z0-9_-]{8,40}$/;
    const VID_ID_RE = /^vid_[a-zA-Z0-9_-]{8,40}$/;

    function isValidImageId(val) {
        return IMG_ID_RE.test(String(val || '').trim());
    }

    function isValidVideoId(val) {
        return VID_ID_RE.test(String(val || '').trim());
    }

    function sanitizeMediaUrl(raw, kind) {
        const val = String(raw || '').trim();
        if (!val) return '';
        const isVideo = kind === 'video';
        if (isVideo) {
            if (VID_ID_RE.test(val)) {
                return (typeof root !== 'undefined' && root.ImageServer && typeof root.ImageServer.resolveVideoUrl === 'function')
                    ? root.ImageServer.resolveVideoUrl(val)
                    : ('/api/videos/' + val);
            }
            if (/^vid_/i.test(val)) return '';
            if (/^\/api\/videos\/(vid_[a-zA-Z0-9_-]{8,40})$/.test(val)) {
                return (typeof root !== 'undefined' && root.ImageServer && typeof root.ImageServer.apiUrl === 'function')
                    ? root.ImageServer.apiUrl(val)
                    : val;
            }
            if (val.startsWith('/api/videos/')) return '';
            if (/^https?:\/\//i.test(val) || /^data:video\/(webm|mp4|ogg)/i.test(val)) return val;
            return '';
        }
        if (IMG_ID_RE.test(val)) {
            return (typeof root !== 'undefined' && root.ImageServer && typeof root.ImageServer.resolveUrl === 'function')
                ? root.ImageServer.resolveUrl(val)
                : ('/api/images/' + val);
        }
        if (/^(im|img|vid)_/i.test(val)) return '';
        if (/^\/api\/(images|chat-images)\/((?:im|img)_[a-zA-Z0-9_-]{8,40})$/.test(val)) {
            return (typeof root !== 'undefined' && root.ImageServer && typeof root.ImageServer.apiUrl === 'function')
                ? root.ImageServer.apiUrl(val)
                : val;
        }
        if (val.startsWith('/api/images/') || val.startsWith('/api/chat-images/')) return '';
        if (val.startsWith('/api/')) {
            return (typeof root !== 'undefined' && root.ImageServer && typeof root.ImageServer.apiUrl === 'function')
                ? root.ImageServer.apiUrl(val)
                : val;
        }
        if (/^https?:\/\//i.test(val) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(val) || /^blob:/i.test(val)) {
            return val;
        }
        return '';
    }

    function extractImageUrls(rawImages) {
        if (!rawImages) return [];
        const arr = Array.isArray(rawImages)
            ? rawImages
            : (typeof rawImages === 'object' ? Object.values(rawImages) : []);
        return arr.map(item => {
            if (typeof item === 'string') return sanitizeMediaUrl(item, 'image');
            if (!item || typeof item !== 'object') return '';
            if (item.url) {
                const s = sanitizeMediaUrl(item.url, 'image');
                if (s) return s;
            }
            if (item.serverUrl) {
                const s = sanitizeMediaUrl(item.serverUrl, 'image');
                if (s) return s;
            }
            if (item.data && item.mime) {
                const mime = String(item.mime).toLowerCase().split(';')[0].trim();
                if (/^image\/(png|jpeg|jpg|webp|gif)$/.test(mime)) {
                    return 'data:' + mime + ';base64,' + String(item.data).replace(/^data:[^;]+;base64,/, '');
                }
            }
            if (item.id && IMG_ID_RE.test(String(item.id).trim())) {
                return sanitizeMediaUrl(String(item.id).trim(), 'image');
            }
            return '';
        }).filter(Boolean);
    }

    const PRESET_TEACHERS = [
        { id: 'T-101', name: 'أ. أمين', role: 'خوارزميات وجبر' },
        { id: 'T-102', name: 'د. بلقاسم', role: 'رياضيات وتحليل' },
        { id: 'T-103', name: 'أ. سارة', role: 'نظم وهندسة برمجيات' }
    ];

    function normalizeAccountId(raw) {
        if (!raw) return '';
        return String(raw).replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6);
    }

    function normalizeTeacherId(raw) {
        if (!raw) return '';
        let s = String(raw).trim().toUpperCase();
        if (/^\d{2,6}$/.test(s)) {
            s = 'T-' + s;
        } else if (!s.startsWith('T-') && !s.startsWith('PROF-')) {
            s = 'T-' + s;
        }
        return s.replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
    }

    function validateTeacherId(raw, isOptional = false) {
        const cleaned = normalizeTeacherId(raw);
        if (!cleaned) {
            if (isOptional) return { valid: true, teacherId: '', name: 'بدون توجيه خاص (الكل)' };
            return { valid: false, teacherId: '', error: 'يرجى إدخال أو اختيار معرّف الأستاذ (مثال: T-101)' };
        }
        if (cleaned.length < 3) {
            return { valid: false, teacherId: cleaned, error: 'معرّف الأستاذ قصير جداً (مثال: T-101)' };
        }
        const preset = PRESET_TEACHERS.find(t => t.id === cleaned);
        const name = preset ? `${preset.name} (${preset.role})` : `الأستاذ (${cleaned})`;
        return { valid: true, teacherId: cleaned, name, preset: !!preset };
    }

    function resolveTeacherName(teacherId) {
        if (!teacherId) return '';
        const cleaned = normalizeTeacherId(teacherId);
        const preset = PRESET_TEACHERS.find(t => t.id === cleaned);
        return preset ? preset.name : `الأستاذ #${cleaned}`;
    }

    function extractMistakesList(raw) {
        if (!raw) return [];
        const arr = Array.isArray(raw) ? raw : (typeof raw === 'object' ? Object.values(raw) : []);
        return arr.map((item, idx) => {
            if (!item || typeof item !== 'object') return null;
            const itemNumber = String(item.itemNumber || item.number || (idx + 1)).trim();
            const title = String(item.title || item.name || ('خطأ #' + itemNumber)).trim();
            const mistake = String(item.mistake || item.error || item.desc || '').trim();
            const correction = String(item.correction || item.fix || item.correct || '').trim();
            const penalty = Number(item.penalty != null ? item.penalty : (item.deduction != null ? item.deduction : 0)) || 0;
            const box = Array.isArray(item.box_2d) ? item.box_2d : (Array.isArray(item.box) ? item.box : null);
            return {
                id: 'm_' + idx,
                itemNumber,
                title,
                mistake,
                correction,
                penalty: Math.abs(penalty),
                box_2d: box
            };
        }).filter(Boolean);
    }

    function normalizeSubmission(rawId, data) {
        const d = (data && typeof data === 'object') ? data : {};
        const id = String(rawId || d.id || '').trim();
        const exerciseId = String(d.exerciseId || d.exId || '').trim();
        const exerciseTitle = String(d.exerciseTitle || d.exercise || d.title || 'تمرين').trim() || 'تمرين';
        const exercisePrompt = String(d.exercisePrompt || d.statement || '').trim();
        const referenceSolution = String(d.referenceSolution || d.solution || '').trim();

        const year = resolveYearLabel(d.year || d.yearKey);
        const major = resolveMajorLabel(d.major || d.spec || d.majorKey);
        const subject = resolveSubjectLabel(d.subject || d.sub || d.subjectKey);
        const yearKey = String(d.yearKey || (Object.keys(YEARS).find(k => YEARS[k] === d.year)) || d.year || 'y1');
        const majorKey = String(d.majorKey || (Object.keys(SPECS).find(k => SPECS[k] === d.major)) || d.major || 'math');
        const subjectKey = String(d.subjectKey || (Object.keys(SUBJECTS).find(k => SUBJECTS[k] === d.subject)) || d.subject || 'algebra');

        const accountId = normalizeAccountId(d.accountId || d.studentAccountId || '');
        const studentId = String(d.studentId || accountId || d.id || '').replace(/^#/, '').trim() || '1001';
        const studentUid = String(d.studentUid || d.uid || '').trim();
        const studentName = String(d.studentName || d.name || ('طالب #' + studentId)).trim() || 'طالب';

        // Teacher routing (supports both 6-char account IDs and legacy T-* IDs)
        const rawTeacher = String(d.teacherId || d.targetTeacherId || '').trim();
        const teacherAccountId = normalizeAccountId(d.teacherAccountId || (/^[A-Za-z0-9]{1,6}$/.test(rawTeacher) ? rawTeacher : ''));
        const teacherId = /^[A-Za-z0-9]{6}$/.test(rawTeacher) ? rawTeacher.toUpperCase() : normalizeTeacherId(rawTeacher);
        const teacherName = String(d.teacherName || (teacherAccountId ? `الأستاذ #${teacherAccountId}` : resolveTeacherName(teacherId))).trim();

        const images = extractImageUrls(d.images || d.shots);
        const submittedAt = Number(d.submittedAt || d.timestamp || d.createdAt || 0);

        let status = String(d.status || '').trim();
        let grade = (d.grade !== undefined && d.grade !== null) ? Number(d.grade) : ((d.score !== undefined && d.score !== null) ? Number(d.score) : null);
        if (grade !== null && isNaN(grade)) grade = null;

        if (!status) {
            status = grade !== null ? 'graded' : 'pending_teacher';
        }

        const teacherFeedback = String(d.teacherFeedback || d.feedback || '').trim();
        const gradedAt = d.gradedAt ? Number(d.gradedAt) : (status === 'graded' ? (submittedAt || Date.now()) : null);

        // AI Mistakes breakdown & annotated paper image
        const mistakes = extractMistakesList(d.mistakes);
        const annotatedImageUrl = String(d.annotatedImageUrl || d.correctedImageUrl || '').trim();
        const annotations = Array.isArray(d.annotations) ? d.annotations : [];

        const recipientUid = String(d.recipientUid || d.teacherUid || '').trim();
        const recipientName = String(d.recipientName || teacherName || '').trim();
        const elapsedSeconds = Number(d.elapsedSeconds || 0);

        return {
            id,
            exerciseId,
            exerciseTitle,
            exercisePrompt,
            referenceSolution,
            year,
            major,
            subject,
            yearKey,
            majorKey,
            subjectKey,
            accountId: accountId || normalizeAccountId(studentId),
            studentId,
            studentUid,
            studentName,
            teacherId,
            teacherAccountId,
            teacherName,
            recipientUid,
            recipientName,
            elapsedSeconds,
            images,
            submittedAt,
            status,
            grade,
            teacherFeedback,
            gradedAt,
            mistakes,
            annotatedImageUrl,
            annotations
        };
    }

    function resolveRecipientProfile(uid, publicProf, userProf, fallbackId) {
        const cleanUid = String(uid || '').trim();
        const pub = publicProf && typeof publicProf === 'object' ? publicProf : {};
        const usr = userProf && typeof userProf === 'object' ? userProf : {};
        const name = String(
            pub.username || pub.name || pub.displayName ||
            usr.username || usr.name || usr.displayName || ''
        ).trim();
        const rawAccountId = String(
            pub.studentId || pub.accountId || pub.id ||
            usr.studentId || usr.accountId || usr.id || fallbackId || ''
        ).replace(/^#/, '').trim();
        const accountId = normalizeAccountId(rawAccountId) || rawAccountId;
        const found = Boolean(cleanUid && (name || accountId));
        return {
            found,
            uid: cleanUid,
            name: name || (accountId ? `حساب #${accountId}` : ''),
            accountId,
            online: Boolean(pub.online || usr.online)
        };
    }

    function matchesExerciseIdQuery(exercise, commentsList, rawQuery) {
        const q = normalizeAccountId(rawQuery);
        if (!q) return true;
        const ex = exercise || {};
        const candidates = [
            ex.teacherId,
            ex.authorId,
            ex.studentId,
            ex.accountId,
            ex.createdBy
        ].map(v => String(v || '').replace(/^#/, '').toUpperCase());

        if (candidates.some(c => c && c.includes(q))) return true;

        const comms = Array.isArray(commentsList) ? commentsList : [];
        for (const c of comms) {
            if (!c) continue;
            const cId = String(c.authorId || c.authorUid || '').replace(/^#/, '').toUpperCase();
            if (cId && cId.includes(q)) return true;
            const replies = Array.isArray(c.replies) ? c.replies : (c.replies && typeof c.replies === 'object' ? Object.values(c.replies) : []);
            for (const r of replies) {
                if (!r) continue;
                const rId = String(r.authorId || r.authorUid || '').replace(/^#/, '').toUpperCase();
                if (rId && rId.includes(q)) return true;
            }
        }
        return false;
    }

    function filterSubmissions(submissionsList, opts) {
        const list = Array.isArray(submissionsList) ? submissionsList : [];
        const { filterMode, currentYear, currentMajor, currentSubject, filterTeacherId, myTeacherId, myUid, searchId } = opts || {};
        const normSearchId = normalizeAccountId(searchId || '');

        return list.filter(sub => {
            if (!sub) return false;

            // Search by 6-char ID across student and teacher IDs
            if (normSearchId) {
                const idCandidates = [
                    sub.accountId,
                    sub.studentId,
                    sub.teacherId,
                    sub.teacherAccountId,
                    sub.studentUid,
                    sub.recipientUid
                ].map(v => String(v || '').replace(/^#/, '').toUpperCase());
                if (!idCandidates.some(v => v && v.includes(normSearchId))) {
                    return false;
                }
            }

            // Teacher ID routing filter
            if (filterTeacherId === 'mine') {
                const rawMine = String(myTeacherId || '').trim().toUpperCase();
                const normMine = normalizeTeacherId(myTeacherId);
                const acctMine = normalizeAccountId(myTeacherId);
                const uidMine = String(myUid || '').trim();
                if (uidMine && sub.recipientUid && sub.recipientUid === uidMine) {
                    // Explicitly addressed to current user's UID
                } else if (rawMine && sub.teacherId) {
                    const matches = sub.teacherId === rawMine || sub.teacherId === normMine || sub.teacherAccountId === acctMine;
                    if (!matches) return false;
                }
            } else if (filterTeacherId && filterTeacherId !== 'all') {
                const targetTeacher = normalizeTeacherId(filterTeacherId);
                const rawTarget = String(filterTeacherId).trim().toUpperCase();
                if (sub.teacherId !== targetTeacher && sub.teacherId !== rawTarget && sub.teacherAccountId !== rawTarget) {
                    return false;
                }
            }

            if (filterMode === 'all_pending') {
                return sub.status === 'pending_teacher' || sub.grade === null;
            }
            if (filterMode === 'graded') {
                return sub.status === 'graded' && sub.grade !== null;
            }
            if (filterMode === 'current_subject') {
                const yearMatch = !currentYear || sub.yearKey === currentYear || sub.year === resolveYearLabel(currentYear);
                const majorMatch = !currentMajor || sub.majorKey === currentMajor || sub.major === resolveMajorLabel(currentMajor);
                const subjectMatch = !currentSubject || sub.subjectKey === currentSubject || sub.subject === resolveSubjectLabel(currentSubject);
                return yearMatch && majorMatch && subjectMatch;
            }
            return true; // 'all'
        }).sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
    }

    function validateGrade(gradeVal) {
        if (gradeVal === '' || gradeVal === null || gradeVal === undefined) {
            return { valid: false, grade: null, error: 'أدخل العلامة المستحقة للطالب' };
        }
        let num = typeof gradeVal === 'number' ? gradeVal : NaN;
        if (typeof gradeVal !== 'number') {
            let s = String(gradeVal).trim();
            s = s.replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
            s = s.replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06F0));
            s = s.replace(/[\u2212\u2013]/g, '-').replace(/[\u066B\u060C,]/g, '.').replace(/\s+/g, '');
            if (!s || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) {
                return { valid: false, grade: null, error: 'العلامة يجب أن تكون رقماً' };
            }
            num = Number(s);
        }
        if (!Number.isFinite(num)) {
            return { valid: false, grade: null, error: 'العلامة يجب أن تكون رقماً' };
        }
        if (num < 0 || num > 20) {
            return { valid: false, grade: null, error: 'العلامة يجب أن تكون بين 0 و 20' };
        }
        const rounded = Math.round(num * 100) / 100;
        return { valid: true, grade: rounded };
    }

    function validateStudentId(idVal) {
        const s = String(idVal || '').trim();
        if (!s) {
            return { valid: false, studentId: '', error: 'يرجى إدخال معرّف الطالب (Student ID)' };
        }
        return { valid: true, studentId: s };
    }

    function formatTimerDigits(totalSeconds) {
        const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
        const hrs = Math.floor(secs / 3600);
        const mins = Math.floor((secs % 3600) / 60);
        const remSecs = secs % 60;
        const mm = String(mins).padStart(2, '0');
        const ss = String(remSecs).padStart(2, '0');
        if (hrs > 0) {
            const hh = String(hrs).padStart(2, '0');
            return `${hh}:${mm}:${ss}`;
        }
        return `${mm}:${ss}`;
    }

    function formatDurationAr(totalSeconds) {
        const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
        if (secs < 60) {
            const secUnit = secs === 1 ? 'ثانية' : secs === 2 ? 'ثانيتان' : (secs >= 3 && secs <= 10 ? 'ثوان' : 'ثانية');
            return `${secs} ${secUnit}`;
        }
        const hrs = Math.floor(secs / 3600);
        const mins = Math.floor((secs % 3600) / 60);
        const remSecs = secs % 60;
        const parts = [];
        if (hrs > 0) parts.push(`${hrs} ${hrs === 1 ? 'ساعة' : hrs === 2 ? 'ساعتان' : (hrs >= 3 && hrs <= 10 ? 'ساعات' : 'ساعة')}`);
        if (mins > 0) parts.push(`${mins} ${mins === 1 ? 'دقيقة' : mins === 2 ? 'دقيقتان' : (mins >= 3 && mins <= 10 ? 'دقائق' : 'دقيقة')}`);
        if (remSecs > 0 && hrs === 0) {
            const secUnit = remSecs === 1 ? 'ثانية' : remSecs === 2 ? 'ثانيتان' : (remSecs >= 3 && remSecs <= 10 ? 'ثوان' : 'ثانية');
            parts.push(`${remSecs} ${secUnit}`);
        }
        return parts.join(' و ') || '0 ثانية';
    }



    function stripAiThinkingAndFences(rawText) {
        let s = String(rawText || '').trim();
        if (!s) return '';
        // Remove <think>...</think> reasoning blocks emitted by Nemotron/reasoning models
        s = s.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '');
        if (/<think\b/i.test(s) && !/<\/think>/i.test(s)) {
            const idx = s.search(/[\{\[]/);
            if (idx > -1) s = s.slice(idx);
        }
        s = s.replace(/```(?:json)?\s*/gi, '').replace(/```/g, '').trim();
        return s;
    }

    function extractBalancedJson(text, openChar, closeChar) {
        const start = text.indexOf(openChar);
        if (start === -1) return '';
        let depth = 0;
        let inString = false;
        let escaped = false;
        for (let i = start; i < text.length; i++) {
            const ch = text[i];
            if (escaped) {
                escaped = false;
                continue;
            }
            if (ch === '\\' && inString) {
                escaped = true;
                continue;
            }
            if (ch === '"') {
                inString = !inString;
                continue;
            }
            if (!inString) {
                if (ch === openChar) depth++;
                else if (ch === closeChar) {
                    depth--;
                    if (depth === 0) return text.slice(start, i + 1);
                }
            }
        }
        return '';
    }

    function parseSafeJsonReply(rawInput) {
        if (rawInput && typeof rawInput === 'object') return rawInput;
        const cleaned = stripAiThinkingAndFences(rawInput);
        if (!cleaned) return null;
        try {
            return JSON.parse(cleaned);
        } catch (_) {}

        const objIdx = cleaned.indexOf('{');
        const arrIdx = cleaned.indexOf('[');
        const tryOrder = (arrIdx !== -1 && (objIdx === -1 || arrIdx < objIdx))
            ? [['[', ']'], ['{', '}']]
            : [['{', '}'], ['[', ']']];

        for (let i = 0; i < tryOrder.length; i++) {
            const candidate = extractBalancedJson(cleaned, tryOrder[i][0], tryOrder[i][1]);
            if (candidate) {
                try {
                    return JSON.parse(candidate);
                } catch (_) {}
            }
        }
        return null;
    }

    function extractAiJsonObject(rawInput) {
        if (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)) {
            return rawInput;
        }
        const parsed = parseSafeJsonReply(rawInput);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed;
        }
        if (Array.isArray(parsed) && parsed.length === 1 && parsed[0] && typeof parsed[0] === 'object') {
            return parsed[0];
        }
        return null;
    }

    function parseGradingServerResponse(opts) {
        const o = opts || {};
        const ok = Boolean(o.ok);
        const status = Number(o.status) || 0;
        const contentType = String(o.contentType || '').toLowerCase();
        const rawText = String(o.rawText || '').trim();

        let parsed = null;
        if (rawText) {
            try {
                parsed = JSON.parse(rawText);
            } catch (_) {
                parsed = extractAiJsonObject(rawText);
            }
        }

        if (!ok) {
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                const msg = String(parsed.error || parsed.message || '').trim();
                const code = String(parsed.code || '').trim();
                if (msg) {
                    return { ok: false, status, code, error: msg };
                }
            }
            if (status === 413) {
                return {
                    ok: false,
                    status,
                    code: 'PAYLOAD_TOO_LARGE',
                    error: 'حجم صورة الورقة كبير جداً بالنسبة للخادم (413). يرجى تقليل دقة الصورة أو حجمها والمحاولة مجدداً.'
                };
            }
            if (status === 401 || status === 403) {
                return {
                    ok: false,
                    status,
                    code: 'INVALID_API_KEY',
                    error: 'مفتاح خدمة الذكاء الاصطناعي غير صالح أو غير مصرح به (' + status + '). تحقق من الإعدادات.'
                };
            }
            if (status === 429) {
                return {
                    ok: false,
                    status,
                    code: 'RATE_LIMITED',
                    error: 'تم تجاوز حد الاستخدام المؤقت لخدمة التصحيح (' + status + '). يرجى الانتظار بضع ثوانٍ ثم المحاولة.'
                };
            }
            if (status === 503) {
                return {
                    ok: false,
                    status,
                    code: 'MISSING_API_KEY',
                    error: 'خدمة التصحيح بالذكاء الاصطناعي غير مفعّلة حالياً على الخادم (503). يرجى إعداد مفتاح NVIDIA_API_KEY أو GEMINI_API_KEY.'
                };
            }
            if (status === 502 || status === 504) {
                return {
                    ok: false,
                    status,
                    code: 'UPSTREAM_ERROR',
                    error: 'تعذر الحصول على استجابة صالحة من خادم التصحيح (' + status + '). يرجى المحاولة بعد قليل.'
                };
            }
            const isHtml = contentType.includes('text/html') || /^<!doctype|^<html/i.test(rawText);
            return {
                ok: false,
                status,
                code: isHtml ? 'HTML_ERROR_RESPONSE' : 'HTTP_ERROR',
                error: 'خطأ من خادم التصحيح (' + (status || 'غير معروف') + '): تعذر قراءة استجابة الخادم.'
            };
        }

        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            const isHtml = contentType.includes('text/html') || /^<!doctype|^<html/i.test(rawText);
            return {
                ok: false,
                status,
                code: isHtml ? 'HTML_FALLBACK_RESPONSE' : 'INVALID_JSON',
                error: isHtml
                    ? 'أعاد الخادم صفحة HTML بدلاً من نتيجة التصحيح JSON (/api/ai-grade-paper). تحقق من تشغيل الخادم الخلفي.'
                    : 'استجابة غير صالحة من خادم التصحيح (تنسيق غير مفهوم).'
            };
        }

        if (parsed.ok === false && parsed.error) {
            return {
                ok: false,
                status,
                code: String(parsed.code || ''),
                error: String(parsed.error)
            };
        }

        const hasGradingField = (
            parsed.grade !== undefined ||
            parsed.score !== undefined ||
            parsed.mistakes !== undefined ||
            parsed.errors !== undefined ||
            parsed.annotations !== undefined ||
            parsed.summary !== undefined ||
            parsed.feedback !== undefined ||
            parsed.overallFeedback !== undefined
        );
        if (!hasGradingField) {
            return {
                ok: false,
                status,
                code: 'MISSING_GRADING_FIELDS',
                error: 'استجابة خادم التصحيح تفتقر إلى حقول النتيجة المتوقعة (العلامة أو الملاحظات).'
            };
        }

        return { ok: true, status, data: parsed };
    }

    function normalizeAiGradingResult(raw) {
        let obj = raw;
        if (typeof raw === 'string') {
            obj = extractAiJsonObject(raw) || {};
        }
        if (!obj || typeof obj !== 'object') obj = {};

        let grade = (obj.grade !== undefined && obj.grade !== null) ? Number(obj.grade) : null;
        if (grade === null || isNaN(grade)) {
            grade = 15; // default fallback if unparseable
        }
        grade = Math.max(0, Math.min(20, Math.round(grade * 10) / 10));

        const summary = String(obj.summary || obj.feedback || obj.overallFeedback || 'تم فحص الورقة وتحديد الملاحظات.').trim();
        const mistakes = extractMistakesList(obj.mistakes || obj.errors);
        const annotations = Array.isArray(obj.annotations) ? obj.annotations.map(a => {
            if (!a || typeof a !== 'object') return null;
            return {
                type: String(a.type || 'wrong').toLowerCase(),
                label: String(a.label || a.title || 'ملاحظة').trim(),
                comment: String(a.comment || a.note || '').trim(),
                box_2d: Array.isArray(a.box_2d) ? a.box_2d : (Array.isArray(a.box) ? a.box : null)
            };
        }).filter(Boolean) : [];

        return {
            grade,
            maxGrade: 20,
            summary,
            mistakes,
            annotations
        };
    }

    function summarizePersonActivity(exercisesList, commentsMap, submissionsList, rawQuery) {
        const q = normalizeAccountId(rawQuery);
        if (!q) return { query: '', exercisesCount: 0, submissionsCount: 0 };
        const exArr = Array.isArray(exercisesList) ? exercisesList : [];
        const comms = commentsMap && typeof commentsMap === 'object' ? commentsMap : {};
        const subArr = Array.isArray(submissionsList) ? submissionsList : [];

        const exercisesCount = exArr.filter(ex => matchesExerciseIdQuery(ex, comms[ex && ex.id], q)).length;
        const submissionsCount = filterSubmissions(subArr, { filterMode: 'all', searchId: q }).length;
        return {
            query: q,
            exercisesCount,
            submissionsCount
        };
    }

    function sanitizeBackendBaseUrl(raw) {
        const s = String(raw || '').trim().replace(/\/+$/, '');
        if (!s) return '';
        try {
            const u = new URL(s);
            if (u.protocol === 'https:' || u.protocol === 'http:') {
                return u.origin;
            }
        } catch (_) {}
        return '';
    }

    function isStaticHostOrigin(loc) {
        const target = loc || (typeof location !== 'undefined' ? location : null);
        if (!target) return false;
        const h = String(target.hostname || '').toLowerCase();
        const p = String(target.protocol || '').toLowerCase();
        return p === 'file:'
            || h.endsWith('.github.io')
            || h.endsWith('.gitlab.io')
            || h.endsWith('.pages.dev')
            || h.endsWith('.netlify.app')
            || h.endsWith('.vercel.app')
            || h.endsWith('.surge.sh')
            || h.endsWith('.bitbucket.io');
    }

    function resolveAiGradeEndpoint(opts) {
        const o = opts || {};
        const rawFull = String(o.appAiGradeUrl || '').trim();
        if (rawFull) {
            try {
                const parsed = new URL(rawFull);
                if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
                    const href = parsed.pathname && parsed.pathname !== '/'
                        ? parsed.href.replace(/\/+$/, '')
                        : (parsed.origin + '/api/ai-grade-paper');
                    return { url: href, canCallServer: true, isStaticHost: isStaticHostOrigin(o.location), reason: '' };
                }
            } catch (_) {}
        }

        const baseCandidates = [
            o.appBackendUrl,
            o.appImageServerUrl,
            o.storedBackendUrl,
            o.platformApiBase,
            o.imageServerBackendUrl
        ];
        let base = '';
        for (let i = 0; i < baseCandidates.length; i++) {
            const clean = sanitizeBackendBaseUrl(baseCandidates[i]);
            if (clean) {
                base = clean;
                break;
            }
        }

        const staticHost = isStaticHostOrigin(o.location);
        if (base) {
            return { url: base + '/api/ai-grade-paper', canCallServer: true, isStaticHost: staticHost, reason: '' };
        }
        if (staticHost) {
            return { url: '', canCallServer: false, isStaticHost: true, reason: 'static_host_no_backend' };
        }
        return { url: '/api/ai-grade-paper', canCallServer: true, isStaticHost: false, reason: '' };
    }

    function isPermissionDeniedError(err) {
        if (!err) return false;
        const code = String(err.code || '').toUpperCase();
        const message = String(err.message || '').toLowerCase();
        return code === 'PERMISSION_DENIED' || message.includes('permission_denied') || message.includes('permission denied');
    }

    function formatFirebaseErrorAr(err, fallbackPrefix) {
        const prefix = String(fallbackPrefix || 'تعذر إتمام العملية').trim();
        if (isPermissionDeniedError(err)) {
            return prefix + ': لا تملك صلاحية التعديل أو النشر في قاعدة البيانات (PERMISSION_DENIED). تأكد من تسجيل الدخول وصلاحيات قواعد Firebase Realtime Database (/exercises).';
        }
        const code = err && err.code ? String(err.code) : '';
        return prefix + ': ' + (code || 'تحقق من الاتصال بالشبكة');
    }

    function getExerciseAuthorUid(post) {
        if (!post || typeof post !== 'object') return '';
        const authorUid = typeof post.authorUid === 'string' ? post.authorUid.trim() : '';
        const createdBy = typeof post.createdBy === 'string' ? post.createdBy.trim() : '';
        if (authorUid && createdBy && authorUid !== createdBy) return '';
        return authorUid || createdBy || '';
    }

    function isExerciseOwner(post, authUid) {
        const currentUid = typeof authUid === 'string' ? authUid.trim() : '';
        const ownerUid = getExerciseAuthorUid(post);
        return Boolean(currentUid && ownerUid && currentUid === ownerUid);
    }

    function isModeratorRole(role) {
        const normalized = typeof role === 'string' ? role.trim().toLowerCase() : '';
        return normalized === 'teacher' || normalized === 'admin' || normalized === 'moderator';
    }

    function canDeleteExercise(post, authUid, options) {
        const currentUid = typeof authUid === 'string' ? authUid.trim() : '';
        if (!currentUid || !post || typeof post !== 'object') return false;
        if (post.isSeed === true) return false;
        if (isExerciseOwner(post, currentUid)) return true;
        const isAuthorizedModerator = Boolean(options && options.isAuthorizedModerator === true);
        return isAuthorizedModerator;
    }

    return {
        SPECS,
        SUBJECTS,
        YEARS,
        PRESET_TEACHERS,
        resolveYearLabel,
        resolveMajorLabel,
        resolveSubjectLabel,
        isValidImageId,
        isValidVideoId,
        sanitizeMediaUrl,
        extractImageUrls,
        normalizeAccountId,
        normalizeTeacherId,
        validateTeacherId,
        resolveTeacherName,
        extractMistakesList,
        normalizeSubmission,
        matchesExerciseIdQuery,
        summarizePersonActivity,
        filterSubmissions,
        validateGrade,
        validateStudentId,
        formatTimerDigits,
        formatDurationAr,
        normalizeAiGradingResult,
        stripAiThinkingAndFences,
        parseSafeJsonReply,
        extractAiJsonObject,
        parseGradingServerResponse,
        sanitizeBackendBaseUrl,
        isStaticHostOrigin,
        resolveAiGradeEndpoint,
        isPermissionDeniedError,
        formatFirebaseErrorAr,
        resolveRecipientProfile,
        getExerciseAuthorUid,
        isExerciseOwner,
        isModeratorRole,
        canDeleteExercise
    };
}));
