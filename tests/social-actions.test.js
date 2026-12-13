const test = require('node:test');
const assert = require('node:assert/strict');
const {
    SHARE_TOAST_MESSAGE,
    computeProjectLikeState,
    countProjectComments,
    buildProjectShareData,
    buildExerciseShareData,
    shareCardContent
} = require('../social-actions-utils.js');

test('computeProjectLikeState handles user-scoped reactions/$uid and legacy reactions/likes/$uid without double counting', () => {
    const proj = {
        id: 'proj_1',
        reactions: {
            uid_alice: true,
            uid_bob: 'like',
            uid_carol: false,
            likes: {
                uid_alice: true,
                uid_dave: true
            },
            dislikes: {
                uid_eve: true
            }
        }
    };

    const aliceState = computeProjectLikeState(proj, 'uid_alice', '', {});
    assert.deepEqual(aliceState, { count: 3, liked: true });

    const eveState = computeProjectLikeState(proj, 'uid_eve', '', {});
    assert.deepEqual(eveState, { count: 3, liked: false });

    const localState = computeProjectLikeState({ id: 'proj_2' }, 'uid_alice', '', { proj_2: true });
    assert.deepEqual(localState, { count: 1, liked: true });
});

test('countProjectComments supports RTDB maps and local arrays cleanly', () => {
    assert.equal(countProjectComments({}), 0);
    assert.equal(countProjectComments({ comments: { c1: { text: 'أحسنت' }, c2: { text: 'رائع' } } }), 2);
    assert.equal(countProjectComments({ comments: [{ text: 'أحسنت' }] }), 1);
});

test('buildProjectShareData builds a clean direct link and summary', () => {
    const data = buildProjectShareData(
        { id: '-O123abc', title: 'محاكاة الفيزياء', domain: 'الرياضيات والعلوم', authorName: 'أمين' },
        { cleanText: 'تجربة تفاعلية لحساب المسار' },
        'https://ben7830aoks-a11y.github.io/mirsat-talib/'
    );
    assert.equal(data.url, 'https://ben7830aoks-a11y.github.io/mirsat-talib/?section=sharing&proj=-O123abc');
    assert.match(data.clipboardText, /محاكاة الفيزياء/);
    assert.match(data.clipboardText, /\?section=sharing&proj=-O123abc/);
});

test('buildExerciseShareData builds a clean direct link and formatted summary', () => {
    const data = buildExerciseShareData(
        { id: 'm1a1', title: 'استقلال المتجهات', statement: 'أثبت أن المتجهات مرتبطة خطياً' },
        { y: 'y1', s: 'math', sub: 'algebra', yearLabel: 'السنة الأولى', specLabel: 'رياضيات', subjectLabel: 'جبر' },
        'https://ben7830aoks-a11y.github.io/mirsat-talib/'
    );
    assert.equal(data.url, 'https://ben7830aoks-a11y.github.io/mirsat-talib/?section=exams&y=y1&s=math&sub=algebra&ex=m1a1');
    assert.match(data.text, /استقلال المتجهات/);
    assert.match(data.clipboardText, /\?section=exams&y=y1&s=math&sub=algebra&ex=m1a1/);
});

test('shareCardContent copies via navigator.clipboard.writeText and emits "تم نسخ الرابط" toast', async () => {
    let copiedText = '';
    let toastMsg = '';
    let toastErr = null;

    const res = await shareCardContent(
        { title: 'مشروع', text: 'ملخص', url: 'https://example.com/?section=sharing&proj=1', clipboardText: 'https://example.com/?section=sharing&proj=1' },
        {
            navigator: {
                clipboard: {
                    writeText: async (val) => { copiedText = val; }
                }
            },
            document: null,
            showToast: (msg, isErr) => { toastMsg = msg; toastErr = isErr; }
        }
    );

    assert.equal(res.ok, true);
    assert.equal(res.method, 'clipboard');
    assert.equal(copiedText, 'https://example.com/?section=sharing&proj=1');
    assert.equal(toastMsg, SHARE_TOAST_MESSAGE);
    assert.equal(toastErr, false);
});

test('shareCardContent falls back to Web Share API if clipboard fails and shows "تم نسخ الرابط"', async () => {
    let sharedPayload = null;
    let toastMsg = '';

    const res = await shareCardContent(
        { title: 'تمرين', text: 'نص التمرين', url: 'https://example.com/?section=exams&ex=m1a1', clipboardText: 'https://example.com/?section=exams&ex=m1a1' },
        {
            navigator: {
                clipboard: {
                    writeText: async () => { throw new Error('denied'); }
                },
                share: async (obj) => { sharedPayload = obj; }
            },
            document: null,
            showToast: (msg) => { toastMsg = msg; }
        }
    );

    assert.equal(res.ok, true);
    assert.equal(res.method, 'webshare');
    assert.equal(sharedPayload.title, 'تمرين');
    assert.equal(toastMsg, 'تم نسخ الرابط');
});
