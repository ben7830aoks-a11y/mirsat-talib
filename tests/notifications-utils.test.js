const test = require('node:test');
const assert = require('node:assert/strict');
const {
    buildMessagePreview,
    normalizeTimestamp,
    normalizeNotificationRecord,
    isNotificationUnread,
    filterExistingNotificationSources,
    dedupeNotifications,
    sortNotifications,
    countUnreadNotifications,
    formatRelativeTime,
    formatNotificationDisplay
} = require('../notifications-utils.js');

test('buildMessagePreview formats plain text, reply prefixes, voice, image, and note markers cleanly', () => {
    assert.equal(buildMessagePreview('مرحباً   كيف   حالك؟'), 'مرحباً كيف حالك؟');
    assert.equal(buildMessagePreview('[reply:أحمد|السؤال الأول]\nنعم فهمت الحل تماماً'), 'نعم فهمت الحل تماماً');
    assert.equal(buildMessagePreview('[voice:abc12345_xyz|14s]'), '🎤 رسالة صوتية (14 ث)');
    assert.equal(buildMessagePreview('[img:img_12345678|ملخص الفيزياء]'), '🖼️ صورة: ملخص الفيزياء');
    assert.equal(buildMessagePreview('[img:img_12345678]'), '🖼️ صورة مرفقة');
    assert.equal(buildMessagePreview('[note:abc|عنوان]'), '📝 ملاحظة مشتركة');

    const longMsg = 'أ'.repeat(90);
    const trimmed = buildMessagePreview(longMsg, 30);
    assert.equal(trimmed.length, 30);
    assert.equal(trimmed.endsWith('…'), true);
});

test('normalizeTimestamp handles numeric, stringified integer, and ISO date strings', () => {
    assert.equal(normalizeTimestamp(1700000000000), 1700000000000);
    assert.equal(normalizeTimestamp('1700000005000'), 1700000005000);
    const isoMs = Date.parse('2026-05-10T14:30:00.000Z');
    assert.equal(normalizeTimestamp('2026-05-10T14:30:00.000Z'), isoMs);
    assert.equal(normalizeTimestamp('not-a-date'), 0);
});

test('normalizeNotificationRecord handles message, friend_request, battle_invite, group_invite, and exam types', () => {
    const msg = normalizeNotificationRecord('m1', {
        type: 'message',
        senderId: 'uidA',
        senderName: 'سارة',
        preview: 'هل نبدأ المراجعة؟',
        conversationId: 'dm_uidA_uidB',
        read: false,
        timestamp: 1700000000000
    }, 'public/notifications');
    assert.equal(msg.type, 'message');
    assert.equal(msg.senderId, 'uidA');
    assert.equal(msg.conversationId, 'dm_uidA_uidB');
    assert.equal(msg.chatId, 'dm_uidA_uidB');
    assert.equal(isNotificationUnread(msg), true);

    const fr = normalizeNotificationRecord('fr1', {
        type: 'friend_request',
        senderId: 'uidC',
        senderStudentId: '#2045',
        senderName: 'عمر',
        read: false,
        timestamp: 1700000005000
    }, 'public/notifications');
    assert.equal(fr.type, 'friend_request');
    assert.equal(fr.senderStudentId, '2045');
    assert.equal(isNotificationUnread(fr), true);

    const battle = normalizeNotificationRecord('b1', {
        fromName: 'ليلى',
        roomCode: 'r7742',
        roomName: 'معركة ليلى',
        status: 'pending'
    }, 'public/invites');
    assert.equal(battle.type, 'battle_invite');
    assert.equal(battle.roomCode, 'R7742');
    assert.equal(battle.roomName, 'معركة ليلى');
    assert.equal(isNotificationUnread(battle), true);

    const acceptedBattle = normalizeNotificationRecord('b2', {
        fromName: 'ليلى',
        status: 'accepted'
    }, 'public/invites');
    assert.equal(isNotificationUnread(acceptedBattle), false);

    const examSub = normalizeNotificationRecord('ex1', {
        type: 'exam_submission',
        senderId: 'uidStudent',
        senderName: 'كريم',
        submissionId: 'sub_123',
        preview: 'سلّم ورقة اختبار الفيزياء',
        read: false,
        timestamp: 1700000009000
    }, 'public/notifications');
    assert.equal(examSub.type, 'exam_submission');
    assert.equal(examSub.submissionId, 'sub_123');
    assert.equal(isNotificationUnread(examSub), true);
});

test('filterExistingNotificationSources prevents phantom read-only mirror writes on non-existent paths', () => {
    const pub = { n1: { type: 'message', read: false }, n2: { type: 'exam_graded', read: false } };
    const root = { n1: { type: 'message', read: false } };

    assert.deepEqual(
        filterExistingNotificationSources('n1', ['public/notifications', 'notifications'], pub, root),
        ['public/notifications', 'notifications']
    );
    assert.deepEqual(
        filterExistingNotificationSources('n2', ['public/notifications', 'notifications'], pub, root),
        ['public/notifications']
    );
    assert.deepEqual(
        filterExistingNotificationSources('missing', undefined, pub, root),
        []
    );
});

test('dedupeNotifications merges mirrored paths and preserves read state and sources', () => {
    const a = normalizeNotificationRecord('n101', {
        type: 'message',
        senderId: 'uid1',
        senderName: 'زيد',
        preview: 'سلام',
        read: false,
        timestamp: 1000
    }, 'public/notifications');
    const b = normalizeNotificationRecord('n101', {
        type: 'message',
        senderId: 'uid1',
        senderName: 'زيد',
        preview: 'سلام',
        read: true,
        timestamp: 1000
    }, 'notifications');

    const deduped = dedupeNotifications([a, b]);
    assert.equal(deduped.length, 1);
    assert.equal(deduped[0].read, true);
    assert.deepEqual(deduped[0].sources.sort(), ['notifications', 'public/notifications']);
    assert.equal(countUnreadNotifications(deduped), 0);
});

test('countUnreadNotifications and sortNotifications combine message, friend_request, and invite items accurately', () => {
    const items = [
        normalizeNotificationRecord('oldReadMsg', {
            type: 'message',
            senderId: 'u1',
            senderName: 'أنس',
            preview: 'شكراً',
            read: true,
            timestamp: 5000
        }, 'public/notifications'),
        normalizeNotificationRecord('unreadFr', {
            type: 'friend_request',
            senderId: 'u2',
            senderName: 'مريم',
            read: false,
            timestamp: 2000
        }, 'public/notifications'),
        normalizeNotificationRecord('unreadMsg', {
            type: 'message',
            senderId: 'u3',
            senderName: 'خالد',
            preview: 'تفضل الملف',
            read: false,
            timestamp: 4000
        }, 'public/notifications'),
        normalizeNotificationRecord('grp1', {
            fromName: 'نور',
            gname: 'الرياضيات'
        }, 'public/groupInvites')
    ];

    assert.equal(countUnreadNotifications(items), 3);
    const sorted = sortNotifications(items);
    assert.equal(sorted[0].id, 'unreadMsg');
    assert.equal(sorted[1].id, 'unreadFr');
    assert.equal(sorted[2].id, 'grp1');
    assert.equal(sorted[3].id, 'oldReadMsg');
});

test('formatNotificationDisplay and formatRelativeTime produce clean Arabic labels for all types', () => {
    const msgDisp = formatNotificationDisplay({
        type: 'message',
        senderName: 'يوسف',
        preview: 'راجع السؤال الثالث'
    });
    assert.equal(msgDisp.icon, '💬');
    assert.equal(msgDisp.titleText, 'أرسل لك يوسف محادثة');
    assert.equal(msgDisp.snippetText, 'راجع السؤال الثالث');

    const frDisp = formatNotificationDisplay({
        type: 'friend_request',
        senderName: 'هدى',
        senderStudentId: '3312',
        status: 'pending'
    });
    assert.equal(frDisp.icon, '🤝');
    assert.equal(frDisp.titleText, 'هدى أرسل لك طلب صداقة');
    assert.equal(frDisp.snippetText, 'ID: #3312');

    const battleDisp = formatNotificationDisplay({
        type: 'battle_invite',
        senderName: 'سامي',
        roomName: 'تحدي الرياضيات',
        roomCode: 'R8821'
    });
    assert.equal(battleDisp.icon, '⚔️');
    assert.match(battleDisp.snippetText, /تحدي الرياضيات.*R8821/);

    const gradedDisp = formatNotificationDisplay({
        type: 'exam_graded',
        senderName: 'الأستاذ',
        preview: 'حصلت على 18/20'
    });
    assert.equal(gradedDisp.icon, '👑');
    assert.equal(gradedDisp.snippetText, 'حصلت على 18/20');

    assert.equal(formatRelativeTime(100000, 115000), 'الآن');
    assert.equal(formatRelativeTime(100000, 100000 + 5 * 60000), 'منذ 5 د');
    assert.equal(formatRelativeTime(100000, 100000 + 2 * 3600000), 'منذ 2 س');
});
