const test = require('node:test');
const assert = require('node:assert/strict');
const {
    normalizeSubmission,
    filterSubmissions,
    validateGrade,
    validateStudentId,
    formatTimerDigits,
    formatDurationAr,
    extractImageUrls
} = require('../exams-utils.js');

test('formatTimerDigits formats MM:SS and HH:MM:SS cleanly', () => {
    assert.equal(formatTimerDigits(0), '00:00');
    assert.equal(formatTimerDigits(45), '00:45');
    assert.equal(formatTimerDigits(65), '01:05');
    assert.equal(formatTimerDigits(1800), '30:00');
    assert.equal(formatTimerDigits(3665), '01:01:05');
});

test('formatDurationAr formats elapsed time in clean Arabic labels', () => {
    assert.equal(formatDurationAr(45), '45 ثانية');
    assert.equal(formatDurationAr(60), '1 دقيقة');
    assert.equal(formatDurationAr(120), '2 دقيقتان');
    assert.equal(formatDurationAr(185), '3 دقائق و 5 ثوان');
    assert.equal(formatDurationAr(3600), '1 ساعة');
    assert.equal(formatDurationAr(3660), '1 ساعة و 1 دقيقة');
});

test('validateStudentId validates non-empty student ID', () => {
    assert.deepEqual(validateStudentId('STU-1234'), { valid: true, studentId: 'STU-1234' });
    assert.deepEqual(validateStudentId('  1001  '), { valid: true, studentId: '1001' });

    assert.equal(validateStudentId('').valid, false);
    assert.equal(validateStudentId('   ').valid, false);
    assert.equal(validateStudentId(null).valid, false);
});

test('extractImageUrls handles array of strings, object maps, and base64 descriptors', () => {
    const urls = extractImageUrls([
        'https://example.com/img1.jpg',
        { url: 'https://example.com/img2.jpg' },
        { mime: 'image/jpeg', data: 'abcd' }
    ]);
    assert.equal(urls.length, 3);
    assert.equal(urls[0], 'https://example.com/img1.jpg');
    assert.equal(urls[1], 'https://example.com/img2.jpg');
    assert.equal(urls[2], 'data:image/jpeg;base64,abcd');
});

test('normalizeSubmission normalizes pending student photo submission with academic labels', () => {
    const sub = normalizeSubmission('sub_101', {
        exerciseId: 'm1a1',
        exerciseTitle: 'استقلال المتجهات',
        exercisePrompt: 'أثبت أن المتجهات مرتبطة خطياً',
        referenceSolution: 'w = u + v',
        year: 'y1',
        major: 'math',
        subject: 'algebra',
        studentId: '2045',
        studentUid: 'uid_2045',
        studentName: 'ياسين',
        images: ['https://example.com/solution1.jpg'],
        submittedAt: 1700000000000
    });

    assert.equal(sub.id, 'sub_101');
    assert.equal(sub.exerciseId, 'm1a1');
    assert.equal(sub.year, 'السنة الأولى');
    assert.equal(sub.major, 'رياضيات');
    assert.equal(sub.subject, 'جبر');
    assert.equal(sub.studentId, '2045');
    assert.equal(sub.studentUid, 'uid_2045');
    assert.equal(sub.studentName, 'ياسين');
    assert.equal(sub.status, 'pending_teacher');
    assert.equal(sub.grade, null);
    assert.equal(sub.teacherFeedback, '');
});

test('filterSubmissions filters by all_pending, graded, and current_subject accurately', () => {
    const s1 = normalizeSubmission('1', { status: 'pending_teacher', grade: null, year: 'y1', major: 'math', subject: 'algebra' });
    const s2 = normalizeSubmission('2', { status: 'graded', grade: 18, year: 'y1', major: 'math', subject: 'algebra' });
    const s3 = normalizeSubmission('3', { status: 'pending_teacher', grade: null, year: 'y2', major: 'info', subject: 'analysis' });

    const allPending = filterSubmissions([s1, s2, s3], { filterMode: 'all_pending' });
    assert.equal(allPending.length, 2);
    assert.equal(allPending.map(x => x.id).sort().join(','), '1,3');

    const graded = filterSubmissions([s1, s2, s3], { filterMode: 'graded' });
    assert.equal(graded.length, 1);
    assert.equal(graded[0].id, '2');

    const curSub = filterSubmissions([s1, s2, s3], { filterMode: 'current_subject', currentYear: 'y1', currentMajor: 'math', currentSubject: 'algebra' });
    assert.equal(curSub.length, 2);
    assert.equal(curSub.map(x => x.id).sort().join(','), '1,2');
});

test('validateGrade validates score between 0 and 20 and rejects invalid inputs', () => {
    assert.deepEqual(validateGrade('18.5'), { valid: true, grade: 18.5 });
    assert.deepEqual(validateGrade('18,5'), { valid: true, grade: 18.5 });
    assert.deepEqual(validateGrade('١٦٫٢٥'), { valid: true, grade: 16.25 });
    assert.deepEqual(validateGrade(20), { valid: true, grade: 20 });
    assert.deepEqual(validateGrade(0), { valid: true, grade: 0 });

    assert.equal(validateGrade('-1').valid, false);
    assert.equal(validateGrade('25').valid, false);
    assert.equal(validateGrade('abc').valid, false);
    assert.equal(validateGrade('').valid, false);
});

test('normalizeTeacherId and validateTeacherId format teacher identifiers cleanly', () => {
    const { normalizeTeacherId, validateTeacherId, resolveTeacherName } = require('../exams-utils.js');
    assert.equal(normalizeTeacherId('101'), 'T-101');
    assert.equal(normalizeTeacherId('t-101'), 'T-101');
    assert.equal(normalizeTeacherId('prof-amine'), 'PROF-AMINE');
    assert.equal(normalizeTeacherId(''), '');

    const validPreset = validateTeacherId('101');
    assert.equal(validPreset.valid, true);
    assert.equal(validPreset.teacherId, 'T-101');
    assert.match(validPreset.name, /أمين/);

    const validCustom = validateTeacherId('T-KARIM');
    assert.equal(validCustom.valid, true);
    assert.equal(validCustom.teacherId, 'T-KARIM');

    const emptyRequired = validateTeacherId('', false);
    assert.equal(emptyRequired.valid, false);

    const emptyOptional = validateTeacherId('', true);
    assert.equal(emptyOptional.valid, true);

    assert.equal(resolveTeacherName('T-101'), 'أ. أمين');
    assert.equal(resolveTeacherName('T-999'), 'الأستاذ #T-999');
});

test('filterSubmissions filters accurately by teacherId and myTeacherId', () => {
    const { normalizeSubmission, filterSubmissions } = require('../exams-utils.js');
    const s1 = normalizeSubmission('1', { teacherId: 'T-101', status: 'pending_teacher' });
    const s2 = normalizeSubmission('2', { teacherId: 'T-102', status: 'pending_teacher' });
    const s3 = normalizeSubmission('3', { teacherId: 'T-101', status: 'graded', grade: 17 });
    const s4 = normalizeSubmission('4', { teacherId: '', status: 'pending_teacher' });

    // Filter mine (T-101)
    const mine = filterSubmissions([s1, s2, s3, s4], { filterTeacherId: 'mine', myTeacherId: 'T-101' });
    assert.equal(mine.length, 3); // s1, s3 match T-101, s4 has no specific teacher
    assert.equal(mine.some(x => x.id === '2'), false);

    // Filter specific teacher (T-102)
    const t102Only = filterSubmissions([s1, s2, s3, s4], { filterTeacherId: 'T-102' });
    assert.equal(t102Only.length, 1);
    assert.equal(t102Only[0].id, '2');
});

test('normalizeAiGradingResult sanitizes mistakes list and visual annotations', () => {
    const { normalizeAiGradingResult } = require('../exams-utils.js');
    const parsed = normalizeAiGradingResult({
        grade: '16.5',
        summary: 'إجابة جيدة مع خطأ طفيف في الحساب',
        mistakes: [
            { itemNumber: 1, title: 'إشارة سالبة مفقودة', mistake: 'نسي الطالب إشارة الناقص', correction: 'الناتج الصحيح هو -5', penalty: 1.5, box_2d: [100, 200, 300, 400] }
        ],
        annotations: [
            { type: 'wrong', label: '❌ -1.5', comment: 'انتبه للإشارة', box_2d: [100, 200, 300, 400] }
        ]
    });

    assert.equal(parsed.grade, 16.5);
    assert.equal(parsed.maxGrade, 20);
    assert.equal(parsed.mistakes.length, 1);
    assert.equal(parsed.mistakes[0].penalty, 1.5);
    assert.deepEqual(parsed.mistakes[0].box_2d, [100, 200, 300, 400]);
    assert.equal(parsed.annotations.length, 1);
    assert.equal(parsed.annotations[0].type, 'wrong');
});

test('normalizeAccountId enforces 6-character uppercase alphanumeric IDs', () => {
    const { normalizeAccountId, normalizeSubmission, filterSubmissions } = require('../exams-utils.js');
    assert.equal(normalizeAccountId('a1b2-c345'), 'A1B2C3');
    assert.equal(normalizeAccountId('  998877  '), '998877');
    assert.equal(normalizeAccountId(''), '');

    const sub = normalizeSubmission('sub_acct', {
        accountId: 'ab12cd',
        teacherId: 'xy98zt',
        studentName: 'أمين'
    });
    assert.equal(sub.accountId, 'AB12CD');
    assert.equal(sub.studentId, 'AB12CD');
    assert.equal(sub.teacherId, 'XY98ZT');
    assert.equal(sub.teacherAccountId, 'XY98ZT');

    const mine = filterSubmissions([sub], { filterTeacherId: 'mine', myTeacherId: 'xy98zt' });
    assert.equal(mine.length, 1);
});

test('matchesExerciseIdQuery matches exercise teacher/author IDs and comment/reply author IDs', () => {
    const { matchesExerciseIdQuery } = require('../exams-utils.js');
    const ex = { id: 'e1', teacherId: 'T98765', authorId: 'STD111' };
    const comments = [
        {
            id: 'c1',
            authorId: 'CMT222',
            replies: {
                r1: { id: 'r1', authorId: 'RPL333' }
            }
        }
    ];

    assert.equal(matchesExerciseIdQuery(ex, comments, ''), true);
    assert.equal(matchesExerciseIdQuery(ex, comments, 'std111'), true);
    assert.equal(matchesExerciseIdQuery(ex, comments, 'T98765'), true);
    assert.equal(matchesExerciseIdQuery(ex, comments, 'cmt222'), true);
    assert.equal(matchesExerciseIdQuery(ex, comments, 'rpl333'), true);
    assert.equal(matchesExerciseIdQuery(ex, comments, 'ZZZZZZ'), false);
});

test('filterSubmissions filters by searchId across student and teacher IDs', () => {
    const { normalizeSubmission, filterSubmissions } = require('../exams-utils.js');
    const s1 = normalizeSubmission('1', { accountId: 'AB12CD', teacherId: 'TCH111', status: 'pending_teacher' });
    const s2 = normalizeSubmission('2', { accountId: 'XY98ZT', teacherId: 'TCH222', status: 'graded', grade: 19 });

    const byStudent = filterSubmissions([s1, s2], { filterMode: 'all', searchId: 'ab12' });
    assert.equal(byStudent.length, 1);
    assert.equal(byStudent[0].id, '1');

    const byTeacher = filterSubmissions([s1, s2], { filterMode: 'all', searchId: '#TCH222' });
    assert.equal(byTeacher.length, 1);
    assert.equal(byTeacher[0].id, '2');

    const noMatch = filterSubmissions([s1, s2], { filterMode: 'all', searchId: '000000' });
    assert.equal(noMatch.length, 0);
});

test('summarizePersonActivity counts matching exercises and submissions for a unified person ID', () => {
    const { normalizeSubmission, summarizePersonActivity } = require('../exams-utils.js');
    const exercises = [
        { id: 'e1', teacherId: 'AB12CD', authorId: 'AB12CD' },
        { id: 'e2', teacherId: 'OTHER1', authorId: 'OTHER1' }
    ];
    const commentsMap = {
        e2: [{ id: 'c1', authorId: 'AB12CD' }]
    };
    const submissions = [
        normalizeSubmission('1', { accountId: 'AB12CD', status: 'pending_teacher' }),
        normalizeSubmission('2', { accountId: 'XY99ZZ', teacherId: 'AB12CD', status: 'graded', grade: 18 }),
        normalizeSubmission('3', { accountId: 'XY99ZZ', teacherId: 'OTHER1', status: 'pending_teacher' })
    ];

    const summary = summarizePersonActivity(exercises, commentsMap, submissions, '#ab12-cd');
    assert.equal(summary.query, 'AB12CD');
    assert.equal(summary.exercisesCount, 2);
    assert.equal(summary.submissionsCount, 2);
});

test('sanitizeMediaUrl and extractImageUrls reject malformed img_ identifiers and keep valid URLs', () => {
    const {
        isValidImageId,
        isValidVideoId,
        sanitizeMediaUrl,
        extractImageUrls
    } = require('../exams-utils.js');

    assert.equal(isValidImageId('img_a1b2c3d4e5f6'), true);
    assert.equal(isValidImageId('im_12345678'), true);
    assert.equal(isValidImageId('img_123'), false);
    assert.equal(isValidImageId('bad_identifier'), false);
    assert.equal(isValidVideoId('vid_1234567890ab'), true);
    assert.equal(isValidVideoId('vid_12'), false);

    assert.equal(sanitizeMediaUrl('img_broken'), '');
    assert.equal(sanitizeMediaUrl('img_123'), '');
    assert.equal(sanitizeMediaUrl('/api/images/bad'), '');
    assert.equal(sanitizeMediaUrl('img_a1b2c3d4e5f6'), '/api/images/img_a1b2c3d4e5f6');
    assert.equal(sanitizeMediaUrl('/api/images/img_a1b2c3d4e5f6'), '/api/images/img_a1b2c3d4e5f6');
    assert.equal(sanitizeMediaUrl('https://example.com/ok.png'), 'https://example.com/ok.png');

    const extracted = extractImageUrls([
        'img_broken',
        'img_123',
        '/api/images/short',
        'https://example.com/good.png',
        { id: 'img_a1b2c3d4e5f6' },
        { id: 'img_bad' }
    ]);
    assert.deepEqual(extracted, [
        'https://example.com/good.png',
        '/api/images/img_a1b2c3d4e5f6'
    ]);
});

test('isStaticHostOrigin and resolveAiGradeEndpoint prevent 405 POSTs on static hosts without backend', () => {
    const { isStaticHostOrigin, resolveAiGradeEndpoint } = require('../exams-utils.js');

    assert.equal(isStaticHostOrigin({ hostname: 'user.github.io', protocol: 'https:' }), true);
    assert.equal(isStaticHostOrigin({ hostname: 'demo.pages.dev', protocol: 'https:' }), true);
    assert.equal(isStaticHostOrigin({ hostname: 'app.netlify.app', protocol: 'https:' }), true);
    assert.equal(isStaticHostOrigin({ hostname: '', protocol: 'file:' }), true);
    assert.equal(isStaticHostOrigin({ hostname: 'localhost', protocol: 'http:' }), false);
    assert.equal(isStaticHostOrigin({ hostname: 'amine-student-platform.onrender.com', protocol: 'https:' }), false);

    const staticNoBackend = resolveAiGradeEndpoint({
        location: { hostname: 'student.github.io', protocol: 'https:' }
    });
    assert.equal(staticNoBackend.isStaticHost, true);
    assert.equal(staticNoBackend.canCallServer, false);
    assert.equal(staticNoBackend.url, '');

    const staticWithBackend = resolveAiGradeEndpoint({
        location: { hostname: 'student.github.io', protocol: 'https:' },
        appBackendUrl: 'https://api.example.com/v1'
    });
    assert.equal(staticWithBackend.canCallServer, true);
    assert.equal(staticWithBackend.url, 'https://api.example.com/api/ai-grade-paper');

    const staticWithCustomEndpoint = resolveAiGradeEndpoint({
        location: { hostname: 'student.github.io', protocol: 'https:' },
        appAiGradeUrl: 'https://grader.example.com/custom-grade/'
    });
    assert.equal(staticWithCustomEndpoint.canCallServer, true);
    assert.equal(staticWithCustomEndpoint.url, 'https://grader.example.com/custom-grade');

    const dynamicOrigin = resolveAiGradeEndpoint({
        location: { hostname: 'localhost', protocol: 'http:' }
    });
    assert.equal(dynamicOrigin.canCallServer, true);
    assert.equal(dynamicOrigin.url, '/api/ai-grade-paper');
});

test('isPermissionDeniedError and formatFirebaseErrorAr produce clear Arabic permission feedback', () => {
    const { isPermissionDeniedError, formatFirebaseErrorAr } = require('../exams-utils.js');

    assert.equal(isPermissionDeniedError({ code: 'PERMISSION_DENIED' }), true);
    assert.equal(isPermissionDeniedError(new Error('set at /exercises/y1/info/algebra failed: permission_denied')), true);
    assert.equal(isPermissionDeniedError({ code: 'NETWORK_ERROR' }), false);

    const msgDenied = formatFirebaseErrorAr({ code: 'PERMISSION_DENIED' }, 'تعذر نشر التمرين');
    assert.match(msgDenied, /تعذر نشر التمرين/);
    assert.match(msgDenied, /صلاحية/);
    assert.match(msgDenied, /\/exercises/);

    const msgNet = formatFirebaseErrorAr({ code: 'NETWORK_ERROR' }, 'تعذر الحفظ');
    assert.equal(msgNet, 'تعذر الحفظ: NETWORK_ERROR');
});

test('extractAiJsonObject and parseSafeJsonReply handle <think> blocks, markdown fences, and embedded JSON', () => {
    const { extractAiJsonObject, parseSafeJsonReply, normalizeAiGradingResult } = require('../exams-utils.js');

    const nemotronReply = '<think>تحليل الخطوات... {ignored inside think}</think>\n```json\n{"grade": 17.5, "summary": "ممتاز", "mistakes": [], "annotations": []}\n```';
    const obj = extractAiJsonObject(nemotronReply);
    assert.equal(obj.grade, 17.5);
    assert.equal(obj.summary, 'ممتاز');

    const normalized = normalizeAiGradingResult(nemotronReply);
    assert.equal(normalized.grade, 17.5);
    assert.equal(normalized.summary, 'ممتاز');

    const withPreamble = 'إليك النتيجة المطلوبة:\n{"empty": false, "transcript": "x = 2"}\nانتهى.';
    const readRes = parseSafeJsonReply(withPreamble);
    assert.equal(readRes.empty, false);
    assert.equal(readRes.transcript, 'x = 2');

    assert.equal(extractAiJsonObject('نص عادي بدون JSON'), null);
});

test('parseGradingServerResponse maps HTTP errors, HTML pages, missing fields, and valid payloads into clean Arabic outcomes', () => {
    const { parseGradingServerResponse } = require('../exams-utils.js');

    // Valid JSON response
    const valid = parseGradingServerResponse({
        ok: true,
        status: 200,
        contentType: 'application/json',
        rawText: JSON.stringify({ ok: true, grade: 18, summary: 'أحسنت', mistakes: [], annotations: [] })
    });
    assert.equal(valid.ok, true);
    assert.equal(valid.data.grade, 18);

    // 503 with Arabic server JSON
    const missingKey = parseGradingServerResponse({
        ok: false,
        status: 503,
        contentType: 'application/json',
        rawText: JSON.stringify({ ok: false, code: 'MISSING_API_KEY', error: 'لم يتم العثور على مفتاح NVIDIA_API_KEY أو GEMINI_API_KEY على الخادم.' })
    });
    assert.equal(missingKey.ok, false);
    assert.equal(missingKey.code, 'MISSING_API_KEY');
    assert.match(missingKey.error, /NVIDIA_API_KEY/);

    // 413 HTML response from proxy/middleware
    const tooLargeHtml = parseGradingServerResponse({
        ok: false,
        status: 413,
        contentType: 'text/html',
        rawText: '<html><body>Payload Too Large</body></html>'
    });
    assert.equal(tooLargeHtml.ok, false);
    assert.equal(tooLargeHtml.code, 'PAYLOAD_TOO_LARGE');
    assert.match(tooLargeHtml.error, /413/);

    // 200 HTML fallback page (SPA index.html returned instead of API JSON)
    const html200 = parseGradingServerResponse({
        ok: true,
        status: 200,
        contentType: 'text/html; charset=utf-8',
        rawText: '<!DOCTYPE html><html><title>SPA</title></html>'
    });
    assert.equal(html200.ok, false);
    assert.equal(html200.code, 'HTML_FALLBACK_RESPONSE');
    assert.match(html200.error, /HTML/);

    // 200 JSON missing grading fields
    const emptyJson = parseGradingServerResponse({
        ok: true,
        status: 200,
        contentType: 'application/json',
        rawText: JSON.stringify({ ok: true })
    });
    assert.equal(emptyJson.ok, false);
    assert.equal(emptyJson.code, 'MISSING_GRADING_FIELDS');
});

test('resolveRecipientProfile extracts real recipient name and account ID from publicProfiles/users', () => {
    const { resolveRecipientProfile, normalizeSubmission, filterSubmissions } = require('../exams-utils.js');

    const fromPublic = resolveRecipientProfile('uid_abc123', { username: 'أ. محمد أمين', studentId: '482910', online: true }, null);
    assert.equal(fromPublic.found, true);
    assert.equal(fromPublic.uid, 'uid_abc123');
    assert.equal(fromPublic.name, 'أ. محمد أمين');
    assert.equal(fromPublic.accountId, '482910');
    assert.equal(fromPublic.online, true);

    const fromUserFallback = resolveRecipientProfile('uid_xyz789', null, { username: 'د. سارة بلقاسم', studentId: '910234' });
    assert.equal(fromUserFallback.found, true);
    assert.equal(fromUserFallback.name, 'د. سارة بلقاسم');
    assert.equal(fromUserFallback.accountId, '910234');

    const empty = resolveRecipientProfile('', null, null);
    assert.equal(empty.found, false);

    const sub = normalizeSubmission('sub_uid', {
        accountId: '123456',
        teacherId: '482910',
        recipientUid: 'uid_abc123',
        recipientName: 'أ. محمد أمين',
        elapsedSeconds: 320
    });
    assert.equal(sub.recipientUid, 'uid_abc123');
    assert.equal(sub.recipientName, 'أ. محمد أمين');
    assert.equal(sub.elapsedSeconds, 320);

    const matchedByUid = filterSubmissions([sub], { filterTeacherId: 'mine', myUid: 'uid_abc123', myTeacherId: 'OTHER1' });
    assert.equal(matchedByUid.length, 1);
});

test('exercise delete authorization enforces strict UID ownership and authorized moderator roles', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const {
        getExerciseAuthorUid,
        isExerciseOwner,
        isModeratorRole,
        canDeleteExercise
    } = require('../exams-utils.js');

    const alicePost = { id: 'p1', authorUid: 'uid_alice', createdBy: 'uid_alice', studentName: 'Amine' };
    const legacyAlicePost = { id: 'p2', createdBy: 'uid_alice', studentName: 'Amine' };
    const authorOnlyPost = { id: 'p3', authorUid: 'uid_alice', studentName: 'Amine' };
    const sameNameBobPost = { id: 'p4', authorUid: 'uid_bob', createdBy: 'uid_bob', studentName: 'Amine' };
    const mismatchedPost = { id: 'p5', authorUid: 'uid_alice', createdBy: 'uid_bob', studentName: 'Amine' };
    const seedPost = { id: 'm1a1', isSeed: true, source: 'platform' };
    const ownerlessPost = { id: 'p6', studentName: 'Amine' };

    assert.equal(getExerciseAuthorUid(alicePost), 'uid_alice');
    assert.equal(getExerciseAuthorUid(legacyAlicePost), 'uid_alice');
    assert.equal(getExerciseAuthorUid(authorOnlyPost), 'uid_alice');
    assert.equal(getExerciseAuthorUid(mismatchedPost), '');
    assert.equal(getExerciseAuthorUid(ownerlessPost), '');

    assert.equal(isExerciseOwner(alicePost, 'uid_alice'), true);
    assert.equal(isExerciseOwner(sameNameBobPost, 'uid_alice'), false);
    assert.equal(isExerciseOwner(mismatchedPost, 'uid_alice'), false);
    assert.equal(isExerciseOwner(mismatchedPost, 'uid_bob'), false);
    assert.equal(isExerciseOwner(ownerlessPost, 'uid_alice'), false);
    assert.equal(isExerciseOwner(alicePost, ''), false);

    assert.equal(isModeratorRole('teacher'), true);
    assert.equal(isModeratorRole('admin'), true);
    assert.equal(isModeratorRole('moderator'), true);
    assert.equal(isModeratorRole('student'), false);
    assert.equal(isModeratorRole(''), false);

    assert.equal(canDeleteExercise(alicePost, 'uid_alice', { isAuthorizedModerator: false }), true);
    assert.equal(canDeleteExercise(legacyAlicePost, 'uid_alice', { isAuthorizedModerator: false }), true);
    assert.equal(canDeleteExercise(authorOnlyPost, 'uid_alice', { isAuthorizedModerator: false }), true);
    assert.equal(canDeleteExercise(sameNameBobPost, 'uid_alice', { isAuthorizedModerator: false }), false);
    assert.equal(canDeleteExercise(mismatchedPost, 'uid_alice', { isAuthorizedModerator: false }), false);
    assert.equal(canDeleteExercise(ownerlessPost, 'uid_alice', { isAuthorizedModerator: false }), false);
    assert.equal(canDeleteExercise(alicePost, '', { isAuthorizedModerator: true }), false);
    assert.equal(canDeleteExercise(seedPost, 'uid_alice', { isAuthorizedModerator: true }), false);
    assert.equal(canDeleteExercise(sameNameBobPost, 'uid_mod', { isAuthorizedModerator: true }), true);

    const rules = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../database.rules.json'), 'utf8')).rules;
    assert.equal(rules.exercises['.write'], undefined, 'exercises parent must not override child delete ownership rules');
    const exRule = rules.exercises['$year']['$major']['$subject']['$exerciseId'];
    assert.match(exRule['.write'], /!newData\.exists\(\)/);
    assert.match(exRule['.write'], /data\.child\('authorUid'\)\.val\(\) == auth\.uid/);
    assert.match(exRule['.write'], /data\.child\('createdBy'\)\.val\(\) == auth\.uid/);
    assert.match(exRule['.write'], /root\.child\('teachers'\)\.child\(auth\.uid\)\.exists\(\)/);
    assert.match(exRule['.write'], /role'\)\.val\(\) == 'admin'/);
    assert.match(exRule['.write'], /role'\)\.val\(\) == 'moderator'/);
    assert.match(exRule['.validate'], /newData\.child\('createdBy'\)\.val\(\) == data\.child\('createdBy'\)\.val\(\)/);
    assert.match(exRule['.validate'], /newData\.child\('authorUid'\)\.val\(\) == data\.child\('authorUid'\)\.val\(\)/);
    assert.match(rules.users['$uid']['.validate'], /!= 'moderator'/);
});

