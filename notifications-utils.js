/* ==========================================================================
   notifications-utils.js
   Pure helpers for unified bell notifications (messages, friend requests,
   battle invites, and group invites): preview formatting, deduplication,
   unread counting, sorting, and safe plain-text display formatting.
   ========================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.NotificationUtils = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    const VOICE_MARKER_RE = /^\[voice:([a-zA-Z0-9_-]{8,40})(?:\|(\d+)s)?\]$/;
    const IMG_MARKER_RE = /^\[img:([a-zA-Z0-9_-]{8,40})(?:\|([^\]]{0,120}))?\]$/;
    const NOTE_MARKER_PREFIX = '[note:';
    const REPLY_MARKER_RE = /^\[reply:([^\]|]{1,32})\|([^\]]{1,90})\]\n?([\s\S]*)$/;

    function cleanText(val, maxLen) {
        const s = String(val == null ? '' : val).replace(/\s+/g, ' ').trim();
        if (!maxLen || s.length <= maxLen) return s;
        return s.slice(0, Math.max(1, maxLen - 1)).trimEnd() + '…';
    }

    function buildMessagePreview(rawText, maxLen = 72) {
        let s = String(rawText == null ? '' : rawText).trim();
        if (!s) return '';

        const replyMatch = s.match(REPLY_MARKER_RE);
        if (replyMatch) {
            const inner = String(replyMatch[3] || '').trim();
            s = inner || ('رد: ' + String(replyMatch[2] || '').trim());
        }

        const voiceMatch = s.match(VOICE_MARKER_RE);
        if (voiceMatch) {
            const secs = Number(voiceMatch[2] || 0);
            return secs > 0 ? `🎤 رسالة صوتية (${secs} ث)` : '🎤 رسالة صوتية';
        }

        const imgMatch = s.match(IMG_MARKER_RE);
        if (imgMatch) {
            const cap = cleanText(imgMatch[2] || '', 40);
            return cap ? `🖼️ صورة: ${cap}` : '🖼️ صورة مرفقة';
        }

        if (s.startsWith(NOTE_MARKER_PREFIX)) {
            return '📝 ملاحظة مشتركة';
        }

        return cleanText(s, maxLen);
    }

    function normalizeTimestamp(rawVal) {
        if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) return rawVal;
        if (typeof rawVal === 'string') {
            const trimmed = rawVal.trim();
            if (!trimmed) return 0;
            const parsedNum = Number(trimmed);
            if (Number.isFinite(parsedNum) && parsedNum > 0) return parsedNum;
            const parsedDate = Date.parse(trimmed);
            if (Number.isFinite(parsedDate) && parsedDate > 0) return parsedDate;
        }
        return 0;
    }

    function normalizeNotificationRecord(id, raw, sourcePath) {
        const data = raw && typeof raw === 'object' ? raw : {};
        const key = String(id || '').trim();
        let type = String(data.type || '').trim();

        if (!type) {
            if (sourcePath === 'public/invites') type = 'battle_invite';
            else if (sourcePath === 'public/groupInvites') type = 'group_invite';
            else if (data.submissionId) type = 'exam_submission';
            else if (data.conversationId || data.chatId || data.preview) type = 'message';
            else type = 'friend_request';
        }

        const senderId = String(
            data.senderId || data.fromUid || data.from || data.uid || ''
        ).trim();
        const senderStudentId = String(
            data.senderStudentId || data.fromStudentId || data.studentId || data.fromId || ''
        ).replace(/^#/, '').trim();
        const senderName = cleanText(
            data.senderName || data.fromName || data.username || (senderStudentId ? ('طالب #' + senderStudentId) : 'طالب'),
            48
        ) || 'طالب';

        const chatId = String(data.chatId || data.conversationId || '').trim();
        const conversationId = String(data.conversationId || data.chatId || '').trim();
        const submissionId = String(data.submissionId || '').trim();
        const roomCode = String(data.roomCode || '').trim().toUpperCase();
        const roomName = cleanText(data.roomName || '', 60);
        const status = String(data.status || (type === 'battle_invite' || type === 'group_invite' || type === 'friend_request' ? 'pending' : '')).trim();
        const timestamp = normalizeTimestamp(data.timestamp || data.createdAt || data.ts);

        let read = Boolean(data.read);
        if (type === 'battle_invite') {
            read = status !== 'pending';
        } else if (type === 'group_invite') {
            read = status === 'accepted' || status === 'declined' || Boolean(data.read);
        }

        const preview = type === 'message'
            ? buildMessagePreview(data.preview != null ? data.preview : data.text, 72)
            : cleanText(data.preview || '', 110);

        return {
            id: key,
            type,
            senderId,
            senderStudentId,
            senderName,
            preview,
            chatId,
            conversationId,
            submissionId,
            roomCode,
            roomName,
            gname: cleanText(data.gname || data.groupName || '', 48),
            gid: String(data.gid || (type === 'group_invite' ? key : '')).trim(),
            read,
            status,
            timestamp,
            sourcePath: String(sourcePath || 'public/notifications'),
            sources: sourcePath ? [String(sourcePath)] : [],
            raw: data
        };
    }

    function isNotificationUnread(item) {
        if (!item) return false;
        if (item.type === 'battle_invite') return item.status === 'pending';
        if (item.type === 'group_invite') return !item.read && item.status !== 'declined' && item.status !== 'accepted';
        if (item.type === 'friend_request') return !item.read && item.status !== 'declined' && item.status !== 'accepted';
        return !item.read;
    }

    function filterExistingNotificationSources(id, requestedSources, notifsPublic, notifsRoot) {
        const key = String(id || '').trim();
        if (!key) return [];
        const hasPub = Boolean(notifsPublic && Object.prototype.hasOwnProperty.call(notifsPublic, key) && notifsPublic[key]);
        const hasRoot = Boolean(notifsRoot && Object.prototype.hasOwnProperty.call(notifsRoot, key) && notifsRoot[key]);
        const candidates = Array.isArray(requestedSources) && requestedSources.length
            ? requestedSources
            : ['public/notifications', 'notifications'];
        return candidates.filter((base) => {
            if (base === 'public/notifications') return hasPub;
            if (base === 'notifications') return hasRoot;
            return false;
        });
    }

    function dedupeNotifications(items) {
        const map = new Map();
        (Array.isArray(items) ? items : []).forEach((item) => {
            if (!item || !item.id) return;
            const dedupeKey = `${item.type}:${item.id}`;
            if (!map.has(dedupeKey)) {
                map.set(dedupeKey, Object.assign({}, item, {
                    sources: Array.isArray(item.sources) ? item.sources.slice() : (item.sourcePath ? [item.sourcePath] : [])
                }));
                return;
            }
            const existing = map.get(dedupeKey);
            const mergedSources = Array.from(new Set([
                ...(existing.sources || []),
                ...(item.sources || (item.sourcePath ? [item.sourcePath] : []))
            ]));
            const mergedRead = Boolean(existing.read || item.read);
            const mergedStatus = (existing.status && existing.status !== 'pending')
                ? existing.status
                : (item.status || existing.status);
            map.set(dedupeKey, Object.assign({}, existing, item, {
                read: mergedRead,
                status: mergedStatus,
                timestamp: Math.max(existing.timestamp || 0, item.timestamp || 0),
                sources: mergedSources
            }));
        });
        return Array.from(map.values());
    }

    function sortNotifications(items) {
        return (Array.isArray(items) ? items.slice() : []).sort((a, b) => {
            const ua = isNotificationUnread(a) ? 1 : 0;
            const ub = isNotificationUnread(b) ? 1 : 0;
            if (ua !== ub) return ub - ua;
            return (b.timestamp || 0) - (a.timestamp || 0);
        });
    }

    function countUnreadNotifications(items) {
        return (Array.isArray(items) ? items : []).reduce((acc, item) => acc + (isNotificationUnread(item) ? 1 : 0), 0);
    }

    function formatRelativeTime(ts, nowMs) {
        const t = normalizeTimestamp(ts);
        if (!t) return '';
        const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
        const diffSec = Math.max(0, Math.floor((now - t) / 1000));
        if (diffSec < 60) return 'الآن';
        const diffMin = Math.floor(diffSec / 60);
        if (diffMin < 60) return `منذ ${diffMin} د`;
        const diffHr = Math.floor(diffMin / 60);
        if (diffHr < 24) return `منذ ${diffHr} س`;
        const diffDays = Math.floor(diffHr / 24);
        if (diffDays < 7) return `منذ ${diffDays} ي`;
        try {
            return new Date(t).toLocaleDateString('ar', { month: 'short', day: 'numeric' });
        } catch (_) {
            return '';
        }
    }

    function formatNotificationDisplay(item) {
        const n = item || {};
        const sender = n.senderName || 'طالب';
        if (n.type === 'message') {
            const senderName = String(n.senderName || '').trim() || 'شخص';
            return {
                icon: '💬',
                titleText: `أرسل لك ${senderName} محادثة`,
                snippetText: n.preview || 'أرسل لك رسالة جديدة',
                actionHint: 'انقر لفتح المحادثة',
                toastText: `💬 رسالة جديدة من ${senderName}`
            };
        }
        if (n.type === 'friend_request') {
            const sidText = n.senderStudentId ? `ID: #${n.senderStudentId}` : '';
            return {
                icon: '🤝',
                titleText: `${sender} أرسل لك طلب صداقة`,
                snippetText: sidText || n.preview || 'أضافك إلى قائمة أصدقائك',
                actionHint: n.status === 'accepted' ? 'تمت الإضافة إلى أصدقائك' : (n.status === 'declined' ? 'تم تجاهل الطلب' : ''),
                toastText: `🤝 طلب صداقة جديد من ${sender}`
            };
        }
        if (n.type === 'battle_invite') {
            const roomPart = n.roomName || (n.roomCode ? `غرفة #${n.roomCode}` : 'تحدٍّ مباشر في ساحة المعركة');
            const codePart = n.roomCode && n.roomName ? ` (${n.roomCode})` : '';
            return {
                icon: '⚔️',
                titleText: `${sender} دعاك إلى معركة`,
                snippetText: `${roomPart}${codePart}`,
                actionHint: '',
                toastText: `⚔️ دعوة معركة من ${sender}`
            };
        }
        if (n.type === 'group_invite') {
            return {
                icon: '👥',
                titleText: `${sender} دعاك إلى «${n.gname || 'غروب'}»`,
                snippetText: 'دعوة للانضمام إلى غروب دراسي',
                actionHint: '',
                toastText: `👥 دعوة غروب من ${sender}`
            };
        }
        if (n.type === 'exam_submission') {
            return {
                icon: '📝',
                titleText: `سلّم ${sender} حل تمرين للمراجعة`,
                snippetText: n.preview || 'ورقة حل جديدة بانتظار التقييم',
                actionHint: 'انقر لفتح التمارين والتصحيح',
                toastText: `📝 حل جديد من ${sender}`
            };
        }
        if (n.type === 'exam_graded') {
            return {
                icon: '👑',
                titleText: `تم تقييم ورقة إجابتك`,
                snippetText: n.preview || 'اطلع على الدرجة وملاحظات الأستاذ',
                actionHint: 'انقر لعرض النتيجة',
                toastText: '👑 تم تصحيح ورقة إجابتك'
            };
        }
        return {
            icon: '🔔',
            titleText: n.preview || 'إشعار جديد',
            snippetText: '',
            actionHint: '',
            toastText: '🔔 لديك إشعار جديد'
        };
    }

    return {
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
    };
}));
