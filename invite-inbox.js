/* ==========================================================================
   invite-inbox.js
   Unified notification bell (#invBell / #invPanel) visible across screens:
   - Incoming 1-on-1 messages (even without a prior friend request)
   - Incoming friend requests (with accept / dismiss actions)
   - Incoming battle invites & group invites
   ========================================================================== */
(function () {
    let started = false;
    let startedUid = '';
    let battle = {};
    let groups = {};
    let notifsPublic = {};
    let notifsRoot = {};
    let open = false;
    let seenUnreadIds = new Set();
    let initialLoadPending = true;
    const refs = [];

    const $ = (id) => document.getElementById(id);
    const uid = () => (window.getCurrentUid ? window.getCurrentUid() : '');
    const db = () => (typeof firebase !== 'undefined' && firebase.apps && firebase.apps.length ? firebase.database() : null);
    const U = () => window.NotificationUtils || null;

    function getMyMeta() {
        const cur = window.currentUser || {};
        const myUid = uid() || cur.uid || '';
        const mySid = String(cur.id || (() => {
            try { return localStorage.getItem('ssp_ff_player_id') || ''; } catch (_) { return ''; }
        })()).replace(/^#/, '').trim();
        const myName = String(cur.username || $('navUsername')?.textContent || (mySid ? ('طالب #' + mySid) : 'طالب')).trim().slice(0, 48) || 'طالب';
        return { uid: myUid, studentId: mySid, name: myName };
    }

    function getAllNormalizedItems() {
        const utils = U();
        if (!utils) return [];
        const rawList = [];

        Object.keys(notifsPublic).forEach((id) => {
            rawList.push(utils.normalizeNotificationRecord(id, notifsPublic[id], 'public/notifications'));
        });
        Object.keys(notifsRoot).forEach((id) => {
            rawList.push(utils.normalizeNotificationRecord(id, notifsRoot[id], 'notifications'));
        });
        Object.keys(battle).forEach((id) => {
            rawList.push(utils.normalizeNotificationRecord(id, battle[id], 'public/invites'));
        });
        Object.keys(groups).forEach((id) => {
            rawList.push(utils.normalizeNotificationRecord(id, groups[id], 'public/groupInvites'));
        });

        const deduped = utils.dedupeNotifications(rawList);
        return utils.sortNotifications(deduped);
    }

    function countUnread(items) {
        const utils = U();
        const list = items || getAllNormalizedItems();
        if (!utils) return 0;
        return utils.countUnreadNotifications(list);
    }

    function mountBellIntoHost(bell) {
        if (!bell) return;
        const topBarEnd = document.querySelector('#workspaceTopBar .wtb-zone-end');
        if (topBarEnd) {
            if (bell.parentElement !== topBarEnd) {
                topBarEnd.insertBefore(bell, topBarEnd.firstChild);
            }
            bell.classList.add('inv-bell-docked');
            return;
        }
        if (bell.parentElement !== document.body) {
            document.body.appendChild(bell);
        }
        bell.classList.remove('inv-bell-docked');
    }

    function positionPanel() {
        const p = $('invPanel');
        const b = $('invBell');
        if (!p || p.classList.contains('hidden')) return;
        const vw = document.documentElement.clientWidth || window.innerWidth || 360;
        const vh = document.documentElement.clientHeight || window.innerHeight || 640;
        const margin = 10;
        const maxW = Math.min(340, vw - margin * 2);
        p.style.width = maxW + 'px';
        p.style.right = 'auto';
        p.style.bottom = 'auto';

        if (!b || !b.offsetParent) {
            p.style.top = '58px';
            p.style.left = Math.round(Math.max(margin, (vw - maxW) / 2)) + 'px';
            return;
        }
        const rect = b.getBoundingClientRect();
        const isRtl = (document.documentElement.dir || getComputedStyle(document.body).direction) === 'rtl';
        let left = isRtl ? rect.left : (rect.right - maxW);
        left = Math.max(margin, Math.min(vw - maxW - margin, left));
        const top = Math.max(margin, Math.min(vh - 160, rect.bottom + 8));
        p.style.left = Math.round(left) + 'px';
        p.style.top = Math.round(top) + 'px';
    }

    function buildUi() {
        let bell = $('invBell');
        if (!bell) {
            bell = document.createElement('button');
            bell.id = 'invBell';
            bell.type = 'button';
            bell.title = 'الإشعارات والدعوات';
            bell.setAttribute('aria-label', 'الإشعارات والدعوات');
            bell.setAttribute('aria-expanded', 'false');
            bell.innerHTML = '🔔<span id="invCount" class="inv-count hidden">0</span>';
            bell.onclick = (e) => {
                e.stopPropagation();
                toggle(!open);
            };
        }
        mountBellIntoHost(bell);

        let panel = $('invPanel');
        if (!panel) {
            panel = document.createElement('div');
            panel.id = 'invPanel';
            panel.className = 'inv-panel hidden';
            panel.setAttribute('role', 'region');
            panel.setAttribute('aria-label', 'قائمة الإشعارات');
            panel.onclick = (e) => e.stopPropagation();
            document.body.appendChild(panel);
        }
    }

    function toggle(on) {
        buildUi();
        open = Boolean(on);
        const p = $('invPanel');
        const b = $('invBell');
        if (p) {
            p.classList.toggle('hidden', !open);
            if (open) positionPanel();
        }
        if (b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    async function writeNotificationPatch(id, sources, patch) {
        const d = db();
        const u = uid();
        if (!id || !patch) return;

        // Optimistically update local cache for responsive UI
        if (notifsPublic[id]) notifsPublic[id] = Object.assign({}, notifsPublic[id], patch);
        if (notifsRoot[id]) notifsRoot[id] = Object.assign({}, notifsRoot[id], patch);
        render();

        if (!d || !u) return;
        const paths = Array.isArray(sources) && sources.length
            ? sources.filter((s) => s === 'notifications' || s === 'public/notifications')
            : ['public/notifications', 'notifications'];
        const targetPaths = paths.length ? paths : ['public/notifications', 'notifications'];
        await Promise.allSettled(
            targetPaths.map((base) => d.ref(base + '/' + u + '/' + id).update(patch))
        );
    }

    async function markNotificationRead(itemOrId, extraPatch) {
        const isObj = itemOrId && typeof itemOrId === 'object';
        const id = isObj ? itemOrId.id : String(itemOrId || '').trim();
        if (!id) return;
        const sources = isObj && Array.isArray(itemOrId.sources)
            ? itemOrId.sources
            : ['public/notifications', 'notifications'];
        const patch = Object.assign({ read: true }, extraPatch || {});
        await writeNotificationPatch(id, sources, patch);
    }

    async function markAllRead() {
        const items = getAllNormalizedItems();
        const utils = U();
        if (!utils) return;
        const targets = items.filter((n) =>
            (n.type === 'message' || n.type === 'friend_request') && utils.isNotificationUnread(n)
        );
        if (!targets.length) return;
        await Promise.allSettled(targets.map((n) => markNotificationRead(n)));
    }

    async function markConversationNotificationsRead(convId, senderId) {
        const cid = String(convId || '').trim();
        const sid = String(senderId || '').trim();
        if (!cid && !sid) return;
        const utils = U();
        if (!utils) return;
        const targets = getAllNormalizedItems().filter((n) => {
            if (n.type !== 'message' || !utils.isNotificationUnread(n)) return false;
            if (cid && (n.conversationId === cid || n.chatId === cid)) return true;
            if (sid && n.senderId === sid) return true;
            return false;
        });
        if (!targets.length) return;
        await Promise.allSettled(targets.map((n) => markNotificationRead(n)));
    }

    async function pushNotification(recipientUid, payload) {
        const d = db();
        const sender = getMyMeta();
        const toUid = String(recipientUid || '').trim();
        if (!d || !sender.uid || !toUid || toUid === sender.uid) return false;

        const type = String((payload && payload.type) || 'message').trim();
        const chatId = String((payload && (payload.chatId || payload.conversationId)) || '').trim();
        const conversationId = String((payload && (payload.conversationId || payload.chatId)) || '').trim();
        const tsVal = (firebase.database && firebase.database.ServerValue && firebase.database.ServerValue.TIMESTAMP)
            ? firebase.database.ServerValue.TIMESTAMP
            : Date.now();

        const record = {
            type,
            senderId: sender.uid,
            senderStudentId: String((payload && payload.senderStudentId) || sender.studentId || '').replace(/^#/, ''),
            senderName: String((payload && payload.senderName) || sender.name || 'طالب').slice(0, 48),
            preview: String((payload && payload.preview) || '').slice(0, 120),
            chatId,
            conversationId,
            messageId: String((payload && payload.messageId) || '').trim(),
            read: false,
            status: String((payload && payload.status) || (type === 'friend_request' ? 'pending' : '')),
            timestamp: tsVal
        };

        let key = '';
        try {
            key = d.ref('public/notifications/' + toUid).push().key || '';
        } catch (_) {}
        if (!key) {
            key = 'n_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        }

        // The deployed rules allow verified message notifications only under
        // public/notifications. Writing the legacy root path in parallel can
        // silently fail and must not be treated as successful delivery.
        await d.ref('public/notifications/' + toUid + '/' + key).set(record);
        return true;
    }

    async function sendMessageNotification(opts) {
        const o = opts || {};
        const utils = U();
        const preview = utils
            ? utils.buildMessagePreview(o.rawText != null ? o.rawText : o.preview, 72)
            : String(o.preview || o.rawText || '').slice(0, 72);
        return pushNotification(o.recipientUid, {
            type: 'message',
            chatId: o.chatId || o.conversationId || '',
            conversationId: o.conversationId || o.chatId || '',
            messageId: String(o.messageId || '').trim(),
            preview: preview || 'أرسل لك رسالة جديدة',
            status: ''
        });
    }

    async function sendFriendRequestNotification(opts) {
        const o = opts || {};
        return pushNotification(o.recipientUid, {
            type: 'friend_request',
            preview: o.preview || 'أرسل لك طلب صداقة',
            status: 'pending'
        });
    }

    async function acceptFriendRequest(item) {
        const d = db();
        const myUid = uid();
        if (!d || !myUid) return;
        const senderUid = String(item.senderId || '').trim();
        if (senderUid && senderUid !== myUid) {
            try {
                await d.ref('friends/' + myUid + '/' + senderUid).set({
                    uid: senderUid,
                    id: String(item.senderStudentId || ''),
                    name: item.senderName || 'صديق',
                    addedAt: Date.now()
                });
            } catch (_) {}
        }
        await markNotificationRead(item, { status: 'accepted' });
        if (typeof showToast === 'function') {
            showToast('تمت إضافة ' + (item.senderName || 'الصديق') + ' إلى أصدقائك ✅');
        }
    }

    async function declineFriendRequest(item) {
        await markNotificationRead(item, { status: 'declined' });
    }

    function renderMessageRow(item, disp, utils) {
        const unread = utils.isNotificationUnread(item);
        const row = document.createElement('div');
        row.className = 'inv-item inv-item-message ' + (unread ? 'is-unread' : 'is-read');

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'inv-msg-btn';
        btn.setAttribute('aria-label', `${disp.titleText}: ${disp.snippetText}`);

        const top = document.createElement('div');
        top.className = 'inv-meta-row';

        const titleSpan = document.createElement('span');
        titleSpan.className = 'inv-item-title';
        titleSpan.textContent = `${disp.icon} ${disp.titleText}`;

        const rightMeta = document.createElement('span');
        rightMeta.className = 'inv-item-time';
        const rel = utils.formatRelativeTime(item.timestamp);
        if (unread) {
            const dot = document.createElement('span');
            dot.className = 'inv-unread-dot';
            dot.title = 'غير مقروء';
            rightMeta.appendChild(dot);
        }
        if (rel) {
            const timeTxt = document.createElement('span');
            timeTxt.textContent = rel;
            rightMeta.appendChild(timeTxt);
        }
        top.append(titleSpan, rightMeta);

        const snippet = document.createElement('div');
        snippet.className = 'inv-snippet';
        snippet.textContent = disp.snippetText;

        const hint = document.createElement('div');
        hint.className = 'inv-hint';
        hint.textContent = disp.actionHint;

        btn.append(top, snippet, hint);
        btn.onclick = async () => {
            await markNotificationRead(item);
            toggle(false);
            const convId = item.conversationId || item.chatId || '';
            if (typeof window.openPrivateChatWithFriend === 'function' && item.senderId) {
                await window.openPrivateChatWithFriend(item.senderId, item.senderName, convId);
            } else if (typeof window.openPrivateMessages === 'function') {
                window.openPrivateMessages($('navMessages'));
            }
        };

        row.appendChild(btn);
        return row;
    }

    function renderFriendRequestRow(item, disp, utils) {
        const unread = utils.isNotificationUnread(item);
        const row = document.createElement('div');
        row.className = 'inv-item inv-item-friend ' + (unread ? 'is-unread' : 'is-read');

        const top = document.createElement('div');
        top.className = 'inv-meta-row';

        const titleSpan = document.createElement('span');
        titleSpan.className = 'inv-item-title';
        titleSpan.textContent = `${disp.icon} ${disp.titleText}`;

        const timeSpan = document.createElement('span');
        timeSpan.className = 'inv-item-time';
        timeSpan.textContent = utils.formatRelativeTime(item.timestamp);
        top.append(titleSpan, timeSpan);
        row.appendChild(top);

        if (disp.snippetText) {
            const sub = document.createElement('div');
            sub.className = 'inv-snippet';
            sub.textContent = disp.snippetText;
            row.appendChild(sub);
        }

        if (item.status === 'accepted' || item.status === 'declined') {
            const done = document.createElement('div');
            done.className = 'inv-hint';
            done.textContent = disp.actionHint;
            row.appendChild(done);
            if (item.status === 'accepted' && item.senderId) {
                const acts = document.createElement('div');
                acts.className = 'inv-acts';
                const chatBtn = document.createElement('button');
                chatBtn.type = 'button';
                chatBtn.textContent = '💬 مراسلة';
                chatBtn.onclick = async () => {
                    await markNotificationRead(item);
                    toggle(false);
                    if (typeof window.openPrivateChatWithFriend === 'function') {
                        window.openPrivateChatWithFriend(item.senderId, item.senderName);
                    }
                };
                acts.appendChild(chatBtn);
                row.appendChild(acts);
            }
            return row;
        }

        const acts = document.createElement('div');
        acts.className = 'inv-acts';
        const ok = document.createElement('button');
        ok.type = 'button';
        ok.textContent = 'قبول وإضافة';
        ok.onclick = () => acceptFriendRequest(item).catch(() => {});

        const no = document.createElement('button');
        no.type = 'button';
        no.textContent = 'تجاهل';
        no.onclick = () => declineFriendRequest(item).catch(() => {});

        acts.append(ok, no);
        row.appendChild(acts);
        return row;
    }

    function renderInviteRow(text, onAccept, onDecline) {
        const row = document.createElement('div');
        row.className = 'inv-item is-unread';
        const label = document.createElement('div');
        label.className = 'inv-item-title';
        label.textContent = text;
        const acts = document.createElement('div');
        acts.className = 'inv-acts';
        const ok = document.createElement('button');
        ok.type = 'button';
        ok.textContent = 'قبول';
        ok.onclick = onAccept;
        const no = document.createElement('button');
        no.type = 'button';
        no.textContent = 'رفض';
        no.onclick = () => { Promise.resolve(onDecline()).catch(() => {}); };
        acts.append(ok, no);
        row.append(label, acts);
        return row;
    }

    function render() {
        buildUi();
        const utils = U();
        const items = getAllNormalizedItems();
        const n = countUnread(items);

        const badge = $('invCount');
        if (badge) {
            badge.textContent = n > 99 ? '99+' : String(n);
            badge.classList.toggle('hidden', n === 0);
        }

        const panel = $('invPanel');
        if (!panel) return;
        panel.innerHTML = '';

        const header = document.createElement('div');
        header.className = 'inv-header';

        const title = document.createElement('div');
        title.className = 'inv-title';
        title.textContent = 'الإشعارات' + (n ? ` (${n})` : '');
        header.appendChild(title);

        if (n > 0) {
            const hasMarkable = utils && items.some((it) =>
                (it.type === 'message' || it.type === 'friend_request') && utils.isNotificationUnread(it)
            );
            if (hasMarkable) {
                const markAllBtn = document.createElement('button');
                markAllBtn.type = 'button';
                markAllBtn.id = 'invMarkAllBtn';
                markAllBtn.className = 'inv-mark-all';
                markAllBtn.textContent = 'تحديد الكل كمقروء';
                markAllBtn.onclick = () => markAllRead().catch(() => {});
                header.appendChild(markAllBtn);
            }
        }
        panel.appendChild(header);

        const visibleItems = utils
            ? items.filter((it) => utils.isNotificationUnread(it) || it.type === 'message' || it.type === 'friend_request').slice(0, 20)
            : [];

        if (!visibleItems.length) {
            const e = document.createElement('div');
            e.className = 'inv-empty';
            e.textContent = 'لا توجد إشعارات جديدة';
            panel.appendChild(e);
            return;
        }

        visibleItems.forEach((it) => {
            const disp = utils.formatNotificationDisplay(it);
            if (it.type === 'message') {
                panel.appendChild(renderMessageRow(it, disp, utils));
            } else if (it.type === 'friend_request') {
                panel.appendChild(renderFriendRequestRow(it, disp, utils));
            } else if (it.type === 'battle_invite') {
                if (it.status !== 'pending') return;
                panel.appendChild(renderInviteRow(
                    `${disp.icon} ${disp.titleText}`,
                    () => {
                        window.ar2AcceptInvite && window.ar2AcceptInvite(it.id, it.raw);
                        if (window.openArenaV2) window.openArenaV2();
                        toggle(false);
                    },
                    () => db() && uid() && db().ref('public/invites/' + uid() + '/' + it.id).update({ status: 'declined' })
                ));
            } else if (it.type === 'group_invite') {
                panel.appendChild(renderInviteRow(
                    `${disp.icon} ${disp.titleText}`,
                    () => {
                        window.grpAcceptInvite && window.grpAcceptInvite(it.id, it.raw);
                        if (window.openGroups) window.openGroups();
                        toggle(false);
                    },
                    () => db() && uid() && db().ref('public/groupInvites/' + uid() + '/' + it.id).remove()
                ));
            }
        });
    }

    function notifyIfNew() {
        const utils = U();
        if (!utils) return;
        const items = getAllNormalizedItems();
        const unreadItems = items.filter((it) => utils.isNotificationUnread(it));
        const newArrivals = unreadItems.filter((it) => !seenUnreadIds.has(`${it.type}:${it.id}`));

        if (initialLoadPending) {
            unreadItems.forEach((it) => seenUnreadIds.add(`${it.type}:${it.id}`));
            initialLoadPending = false;
            return;
        }

        unreadItems.forEach((it) => seenUnreadIds.add(`${it.type}:${it.id}`));
        if (newArrivals.length && typeof showToast === 'function') {
            const disp = utils.formatNotificationDisplay(newArrivals[0]);
            showToast(disp.toastText);
        }
    }

    function detachRefs() {
        while (refs.length) {
            const entry = refs.pop();
            try { entry.ref.off('value', entry.cb); } catch (_) {}
        }
    }

    function bindRef(ref, cb) {
        ref.on('value', cb, () => {});
        refs.push({ ref, cb });
    }

    function start(forceUid) {
        const d = db();
        const u = String(forceUid || uid() || '').trim();
        if (!d || !u) return;
        if (started && startedUid === u) return;

        detachRefs();
        started = true;
        startedUid = u;
        battle = {};
        groups = {};
        notifsPublic = {};
        notifsRoot = {};
        seenUnreadIds = new Set();
        initialLoadPending = true;

        bindRef(d.ref('public/invites/' + u), (snap) => {
            battle = {};
            snap.forEach((c) => { battle[c.key] = c.val() || {}; });
            render();
            notifyIfNew();
        });
        bindRef(d.ref('public/groupInvites/' + u), (snap) => {
            groups = {};
            snap.forEach((c) => { groups[c.key] = c.val() || {}; });
            render();
            notifyIfNew();
        });
        bindRef(d.ref('public/notifications/' + u), (snap) => {
            notifsPublic = {};
            snap.forEach((c) => { notifsPublic[c.key] = c.val() || {}; });
            render();
            notifyIfNew();
            dispatchBellUpdate();
        });
        bindRef(d.ref('notifications/' + u), (snap) => {
            notifsRoot = {};
            snap.forEach((c) => { notifsRoot[c.key] = c.val() || {}; });
            render();
            notifyIfNew();
            dispatchBellUpdate();
        });

        render();
    }

    function dispatchBellUpdate() {
        try {
            const items = getAllNormalizedItems();
            window.dispatchEvent(new CustomEvent('ssp:notifications-updated', { detail: { items } }));
        } catch (_) {}
    }

    window.BellNotifications = {
        start,
        render,
        toggle,
        getItems: getAllNormalizedItems,
        getUnreadCount: () => countUnread(),
        pushNotification,
        sendMessageNotification,
        sendFriendRequestNotification,
        markNotificationRead,
        markConversationNotificationsRead,
        markAllRead
    };

    document.addEventListener('click', () => {
        if (open) toggle(false);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && open) toggle(false);
    });
    window.addEventListener('resize', () => {
        if (open) positionPanel();
    });
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => buildUi());
    } else {
        buildUi();
    }

    // Start as soon as the user is signed in
    const timer = setInterval(() => {
        if (uid()) {
            start();
            clearInterval(timer);
        }
    }, 600);
})();
