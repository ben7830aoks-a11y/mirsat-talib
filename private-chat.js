/* ==========================================================================
   private-chat.js
   Friends & Conversations Hub + Dedicated 1-on-1 Direct Chat View:
   - Safe DM initialization (handles absent conversations, legacy records,
     simultaneous creation races, and token refresh without overwriting owners)
   - Full message history loading with legacy timestamp normalization, bounded
     pagination ("تحميل رسائل أقدم"), clean listener detachment, and surfaced errors
   - RTDB + localStorage readState synchronization and accurate unread badges
   ========================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory(null);
    } else {
        factory(root);
    }
}(typeof self !== 'undefined' ? self : this, function (globalRoot) {
    const MAX_LEN = 500;
    const MSG_PAGE_SIZE = 120;
    const READ_STORE_KEY = 'ssp_pm_read_v1';

    function isPermissionDeniedError(err) {
        if (!err) return false;
        const code = String(err.code || '').toUpperCase();
        const msg = String(err.message || '').toLowerCase();
        return code === 'PERMISSION_DENIED' || msg.includes('permission_denied') || msg.includes('permission denied');
    }

    function convIdWithUids(uidA, uidB) {
        const a = String(uidA || '').trim();
        const b = String(uidB || '').trim();
        if (!a || !b) return '';
        return 'dm_' + [a, b].sort().join('_');
    }

    function resolveDirectConvId(myUid, peerUid, requestedConvId) {
        const canonical = convIdWithUids(myUid, peerUid);
        const req = String(requestedConvId || '').trim();
        if (!req) return canonical;
        if (req === canonical) return canonical;
        if (req.startsWith('dm_') && req.includes(myUid) && req.includes(peerUid)) {
            return req;
        }
        return canonical;
    }

    function extractMsgTimestamp(m) {
        if (!m || typeof m !== 'object') return 0;
        const candidates = [m.createdAt, m.timestamp, m.sentAt, m.ts, m.time, m.date];
        for (const raw of candidates) {
            if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
            if (typeof raw === 'string') {
                const trimmed = raw.trim();
                if (!trimmed) continue;
                const num = Number(trimmed);
                if (Number.isFinite(num) && num > 0) return num;
                const parsed = Date.parse(trimmed);
                if (Number.isFinite(parsed) && parsed > 0) return parsed;
            }
        }
        return 0;
    }

    function sortNormalizedMessages(items) {
        return (Array.isArray(items) ? items.slice() : []).sort((a, b) => {
            const ta = extractMsgTimestamp(a && a.message);
            const tb = extractMsgTimestamp(b && b.message);
            if (ta !== tb) return ta - tb;
            return String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
        });
    }

    function paginateMessages(sortedItems, visibleLimit) {
        const list = Array.isArray(sortedItems) ? sortedItems : [];
        const limit = Math.max(1, Number(visibleLimit) || MSG_PAGE_SIZE);
        if (list.length <= limit) {
            return { items: list, hiddenCount: 0, total: list.length };
        }
        return {
            items: list.slice(list.length - limit),
            hiddenCount: list.length - limit,
            total: list.length
        };
    }

    async function readSnapWithFallback(ref) {
        if (typeof ref.once === 'function') return ref.once('value');
        return ref.get();
    }

    /**
     * Safely open or initialize a 1-on-1 DM conversation without overwriting
     * an existing record's creator/members or losing to a simultaneous open race.
     */
    async function ensureDirectConversation({ d, myUid, peerUid, convId, refreshTokenFn, serverTimestamp }) {
        if (!d || !myUid || !peerUid) {
            throw new Error('بيانات المستخدم أو الطرف الآخر غير مكتملة');
        }
        if (myUid === peerUid) {
            throw new Error('لا يمكن فتح محادثة خاصة مع نفس الحساب');
        }
        const targetConvId = resolveDirectConvId(myUid, peerUid, convId);
        const conversationRef = d.ref('conversations/' + targetConvId);
        const tsVal = serverTimestamp !== undefined ? serverTimestamp : Date.now();

        let snap = null;
        let readErr = null;
        try {
            snap = await readSnapWithFallback(conversationRef);
        } catch (err) {
            readErr = err;
            if (typeof refreshTokenFn === 'function') {
                try {
                    await refreshTokenFn(true);
                    snap = await readSnapWithFallback(conversationRef);
                    readErr = null;
                } catch (err2) {
                    readErr = err2;
                }
            }
        }

        const createPayload = {
            type: 'direct',
            createdBy: myUid,
            createdAt: tsVal,
            members: { [myUid]: true, [peerUid]: true }
        };

        if (readErr) {
            if (!isPermissionDeniedError(readErr)) throw readErr;
            // Under strict RTDB rules, reading a non-existent DM can reject with PERMISSION_DENIED.
            // Attempt safe create; if peer beat us in a simultaneous race, re-read the existing room.
            try {
                await conversationRef.set(createPayload);
                return { convId: targetConvId, created: true, repaired: false };
            } catch (createErr) {
                if (!isPermissionDeniedError(createErr)) throw createErr;
                try {
                    snap = await readSnapWithFallback(conversationRef);
                } catch (reReadErr) {
                    throw new Error('ليست لديك صلاحية الوصول إلى هذه المحادثة الخاصة (' + (reReadErr.code || 'PERMISSION_DENIED') + ')');
                }
            }
        }

        if (!snap || !snap.exists()) {
            try {
                await conversationRef.set(createPayload);
                return { convId: targetConvId, created: true, repaired: false };
            } catch (createErr) {
                if (!isPermissionDeniedError(createErr)) throw createErr;
                // Simultaneous create race: peer created it first. Re-read once and validate.
                snap = await readSnapWithFallback(conversationRef);
            }
        }

        if (!snap || !snap.exists()) {
            throw new Error('تعذر إنشاء سجل المحادثة في قاعدة البيانات');
        }

        const conv = snap.val() || {};
        const members = Object.assign({}, conv.members || {});
        let repaired = false;

        // Repair missing member entry only if the current user owns the conversation record
        // (or self-heal if allowed by rules), without ever mutating createdBy or other keys.
        if (conv.createdBy === myUid) {
            if (members[myUid] !== true) {
                await conversationRef.child('members/' + myUid).set(true);
                members[myUid] = true;
                repaired = true;
            }
            if (members[peerUid] !== true) {
                await conversationRef.child('members/' + peerUid).set(true);
                members[peerUid] = true;
                repaired = true;
            }
        }

        if (members[myUid] !== true || members[peerUid] !== true) {
            throw new Error('المحادثة موجودة لكن عضويتها غير مكتملة؛ لا يمكن فتح الرسائل بأمان');
        }

        return { convId: targetConvId, created: false, repaired };
    }

    const exportedHelpers = {
        isPermissionDeniedError,
        convIdWithUids,
        resolveDirectConvId,
        extractMsgTimestamp,
        sortNormalizedMessages,
        paginateMessages,
        ensureDirectConversation
    };

    if (!globalRoot || typeof document === 'undefined') {
        return exportedHelpers;
    }

    let friends = [];
    let groupsMap = {};
    let groupInvites = [];
    let onlineMap = {};
    let unreadMap = {};
    let rtdbReadMap = {};
    let watchedLastMsg = {};
    let directPeers = {};
    let activeFriend = null;
    let activeConvId = null;
    let activeFilter = 'all'; // 'all' | 'friends' | 'groups'
    let listSearchQuery = '';
    let selectedGroupFriendUids = new Set();
    let msgRef = null;
    let msgListenerCb = null;
    let msgErrCb = null;
    let friendsRef = null;
    let friendsCb = null;
    let userGroupsRef = null;
    let userGroupsCb = null;
    let groupInvitesRef = null;
    let groupInvitesCb = null;
    let readStateRef = null;
    let readStateCb = null;
    let onlineRefs = {};
    let unreadWatchRefs = {};
    let myGroupsListenUid = '';
    let typingCtrl = null;
    let uiEnhanced = false;
    let pendingReply = null;
    let openChatSeq = 0;
    let visibleMsgLimit = MSG_PAGE_SIZE;
    let cachedHistory = [];
    let lastRenderedConvId = '';
    let forceScrollBottom = false;

    const $ = (id) => document.getElementById(id);
    const me = () => (window.getCurrentUid ? window.getCurrentUid() : '');
    const meName = () => (window.currentUser && window.currentUser.username) || 'طالب';
    const db = () => (typeof firebase !== 'undefined' && firebase.apps.length ? firebase.database() : null);
    const toast = (msg, err) => { if (typeof showToast === 'function') showToast(msg, !!err); };

    function getReadMap() {
        let localMap = {};
        try { localMap = JSON.parse(localStorage.getItem(READ_STORE_KEY) || '{}') || {}; } catch (_) { localMap = {}; }
        const merged = Object.assign({}, localMap);
        Object.keys(rtdbReadMap).forEach((cid) => {
            merged[cid] = Math.max(Number(merged[cid]) || 0, Number(rtdbReadMap[cid]) || 0);
        });
        return merged;
    }

    function markConvRead(convId) {
        if (!convId) return;
        const now = Date.now();
        const map = getReadMap();
        map[convId] = Math.max(Number(map[convId]) || 0, now);
        try { localStorage.setItem(READ_STORE_KEY, JSON.stringify(map)); } catch (_) {}
        rtdbReadMap[convId] = map[convId];

        const d = db();
        const u = me();
        if (d && u) {
            const tsVal = (firebase.database && firebase.database.ServerValue && firebase.database.ServerValue.TIMESTAMP) || now;
            d.ref('readState/' + u + '/' + convId).set(tsVal).catch(() => {});
        }

        if (activeFriend && convIdWith(activeFriend.uid) === convId) {
            unreadMap[activeFriend.uid] = 0;
            renderFriends();
        }
        if (window.BellNotifications && typeof window.BellNotifications.markConversationNotificationsRead === 'function') {
            const peerUid = (activeFriend && convIdWith(activeFriend.uid) === convId) ? activeFriend.uid : '';
            window.BellNotifications.markConversationNotificationsRead(convId, peerUid).catch(() => {});
        }
    }

    function convIdWith(otherUid) {
        return convIdWithUids(me(), otherUid);
    }

    function fmtTime(val) {
        const ms = typeof val === 'number' ? val : extractMsgTimestamp({ createdAt: val });
        if (!ms) return '';
        try {
            return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        } catch (_) { return ''; }
    }

    function escapeHtml(str) {
        return String(str || '').replace(/[&<>"']/g, (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
    }

    function getAvailableFriends() {
        const list = friends.slice();
        if (typeof studyRoomFriends !== 'undefined' && Array.isArray(studyRoomFriends)) {
            studyRoomFriends.forEach((sf) => {
                if (sf && sf.uid && !list.some((x) => x.uid === sf.uid)) {
                    list.push({ uid: sf.uid, name: sf.name || 'صديق' });
                }
            });
        }
        Object.keys(directPeers).forEach((pUid) => {
            const p = directPeers[pUid];
            if (p && p.uid && p.uid !== me() && !list.some((x) => x.uid === p.uid)) {
                list.push({ uid: p.uid, name: p.name || 'طالب', isDirectPeer: true });
            }
        });
        return list;
    }

    function clearPendingReply() {
        pendingReply = null;
        const bar = $('pmReplyBar');
        if (bar) { bar.classList.add('hidden'); bar.innerHTML = ''; }
    }

    function setPendingReply(who, snippet) {
        pendingReply = { who: String(who || 'صديق'), snippet: String(snippet || '...') };
        const bar = $('pmReplyBar');
        if (!bar) return;
        bar.classList.remove('hidden');
        bar.innerHTML = '';
        const span = document.createElement('span');
        span.textContent = `↩️ الرد على ${pendingReply.who}: ${pendingReply.snippet.slice(0, 50)}`;
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'vc-reply-cancel';
        cancel.textContent = '✕';
        cancel.onclick = clearPendingReply;
        bar.append(span, cancel);
        $('pmInput')?.focus();
    }

    function applyMessageSearchFilter() {
        const box = $('pmMessages');
        const inp = $('pmMsgSearchInput');
        if (!box || !inp) return;
        const q = inp.value.trim().toLowerCase();
        Array.from(box.children).forEach((el) => {
            if (el.classList && el.classList.contains('pm-load-older-wrap')) return;
            const txt = (el.innerText || el.textContent || '').toLowerCase();
            el.classList.toggle('hidden', !!q && !txt.includes(q));
        });
    }

    function setChatRoomBodyState(isOpen) {
        document.body.classList.toggle('in-chat-room', !!isOpen);
        document.getElementById('appScreen')?.classList.toggle('in-chat-room', !!isOpen);
    }

    function detachActiveMessageListener() {
        if (msgRef && msgListenerCb) {
            try { msgRef.off('value', msgListenerCb); } catch (_) { try { msgRef.off(); } catch (__) {} }
        } else if (msgRef) {
            try { msgRef.off(); } catch (_) {}
        }
        msgRef = null;
        msgListenerCb = null;
        msgErrCb = null;
    }

    function detachAllFriendAndGroupListeners() {
        detachActiveMessageListener();
        if (friendsRef) {
            try { friendsRef.off('value', friendsCb); } catch (_) { try { friendsRef.off(); } catch (__) {} }
            friendsRef = null;
            friendsCb = null;
        }
        if (userGroupsRef) {
            try { userGroupsRef.off('value', userGroupsCb); } catch (_) { try { userGroupsRef.off(); } catch (__) {} }
            userGroupsRef = null;
            userGroupsCb = null;
        }
        if (groupInvitesRef) {
            try { groupInvitesRef.off('value', groupInvitesCb); } catch (_) { try { groupInvitesRef.off(); } catch (__) {} }
            groupInvitesRef = null;
            groupInvitesCb = null;
        }
        if (readStateRef) {
            try { readStateRef.off('value', readStateCb); } catch (_) { try { readStateRef.off(); } catch (__) {} }
            readStateRef = null;
            readStateCb = null;
        }
        Object.keys(onlineRefs).forEach((k) => {
            try { onlineRefs[k].ref.off('value', onlineRefs[k].cb); } catch (_) {}
        });
        onlineRefs = {};
        Object.keys(unreadWatchRefs).forEach((k) => {
            try { unreadWatchRefs[k].ref.off('value', unreadWatchRefs[k].cb); } catch (_) {}
        });
        unreadWatchRefs = {};
        watchedLastMsg = {};
        myGroupsListenUid = '';
    }

    /* ---------- Direct Chat Room Header ---------- */
    function renderPmHeader() {
        const header = $('pmHeader');
        if (!header) return;
        header.innerHTML = '';
        header.classList.add('pm-header-bar');

        const startBox = document.createElement('div');
        startBox.className = 'pm-header-start';

        const backBtn = document.createElement('button');
        backBtn.id = 'pmBackBtn';
        backBtn.type = 'button';
        backBtn.className = 'pm-back-text-btn';
        backBtn.title = 'العودة لقائمة المحادثات';
        backBtn.innerHTML = '<svg class="ds-svg-icon" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg><span>رجوع</span>';
        backBtn.onclick = exitChatToFriendsList;
        startBox.appendChild(backBtn);

        const avatar = document.createElement('div');
        avatar.className = 'pm-header-avatar';
        if (activeFriend) {
            const isOnline = !!onlineMap[activeFriend.uid];
            const initial = (activeFriend.name || 'ص').trim()[0].toUpperCase();
            avatar.innerHTML = `
                <span>${escapeHtml(initial)}</span>
                <span class="pm-avatar-dot ${isOnline ? 'on' : ''}"></span>
            `;
        } else {
            avatar.innerHTML = '<svg class="ds-svg-icon" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
        }
        startBox.appendChild(avatar);

        const info = document.createElement('div');
        info.className = 'pm-header-user-info';
        if (activeFriend) {
            const isOnline = !!onlineMap[activeFriend.uid];
            info.innerHTML = `
                <div class="pm-header-name" title="${escapeHtml(activeFriend.name)}">${escapeHtml(activeFriend.name)}</div>
                <div class="pm-header-status ${isOnline ? 'is-online' : ''}">${isOnline ? 'متصل الآن' : 'غير متصل'}</div>
            `;
        } else {
            info.innerHTML = `
                <div class="pm-header-name">محادثة خاصة</div>
                <div class="pm-header-status">اختر صديقاً من القائمة</div>
            `;
        }
        startBox.appendChild(info);

        const acts = document.createElement('div');
        acts.className = 'pm-room-header-tools';

        const callBtn = document.createElement('button');
        callBtn.id = 'pmVoiceCallBtn';
        callBtn.type = 'button';
        callBtn.className = 'pm-room-tool-btn pm-tool-icon-only-sm' + (activeFriend ? '' : ' hidden');
        callBtn.title = 'مكالمة صوتية';
        callBtn.innerHTML = '<svg class="ds-svg-icon" viewBox="0 0 24 24"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg><span class="pm-tool-label">اتصال</span>';
        callBtn.onclick = () => {
            if (!activeFriend) { toast('اختر صديقاً أولاً', true); return; }
            if (window.DmCallManager) {
                window.DmCallManager.startCall(activeFriend.uid, activeFriend.name);
            }
        };

        const searchToggle = document.createElement('button');
        searchToggle.type = 'button';
        searchToggle.className = 'pm-room-tool-btn' + (activeFriend ? '' : ' hidden');
        searchToggle.title = 'بحث في الرسائل';
        searchToggle.innerHTML = '<svg class="ds-svg-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
        searchToggle.onclick = () => {
            const inp = $('pmMsgSearchInput');
            if (!inp) return;
            const willShow = inp.classList.contains('hidden');
            inp.classList.toggle('hidden', !willShow);
            searchToggle.classList.toggle('is-active', willShow);
            if (willShow) inp.focus();
            else { inp.value = ''; applyMessageSearchFilter(); }
        };

        const aiBtn = document.createElement('button');
        aiBtn.id = 'pmAiSummaryBtn';
        aiBtn.type = 'button';
        aiBtn.className = 'pm-room-tool-btn pm-tool-ai' + (activeFriend ? '' : ' hidden');
        aiBtn.title = 'تلخيص المحادثة بالذكاء الاصطناعي';
        aiBtn.innerHTML = '<svg class="ds-svg-icon" viewBox="0 0 24 24"><path d="M12 3l1.9 5.8L20 10.7l-5.2 3.7L16.7 20 12 16.5 7.3 20l1.9-5.6L4 10.7l6.1-1.9z"/></svg><span>ملخص AI</span>';
        aiBtn.onclick = () => {
            if (window.VoiceComms && window.VoiceComms.summarizeVisibleChat) {
                const who = activeFriend ? activeFriend.name : 'المحادثة الخاصة';
                window.VoiceComms.summarizeVisibleChat(who, 'pmMessages', 'pmAiSummaryBox');
            }
        };
        acts.append(callBtn, searchToggle, aiBtn);
        header.append(startBox, acts);
    }

    function exitChatToFriendsList() {
        openChatSeq += 1;
        activeFriend = null;
        activeConvId = null;
        cachedHistory = [];
        lastRenderedConvId = '';
        detachActiveMessageListener();
        const wrap = document.querySelector('#section-messages .pm-wrap');
        if (wrap) {
            wrap.classList.remove('view-chat');
            wrap.classList.add('view-list');
        }
        $('section-messages')?.classList.remove('chat-open');
        setChatRoomBodyState(false);
        const searchInp = $('pmMsgSearchInput');
        if (searchInp) { searchInp.classList.add('hidden'); searchInp.value = ''; }
        $('pmAiSummaryBox')?.classList.add('hidden');
        renderPmHeader();
        const input = $('pmInput');
        const sendBtn = $('pmSend');
        if (input) { input.disabled = true; input.value = ''; }
        if (sendBtn) sendBtn.disabled = true;
        renderFriends();
    }
    window.exitChatToFriendsList = exitChatToFriendsList;

    /* ---------- Mutually Exclusive Popover / Sheet Menu State (activeMenu) ---------- */
    let activeMenu = null;

    function setPmActiveMenu(nextMenu) {
        const normalized = (nextMenu === 'createGroup' || nextMenu === 'addFriend') ? nextMenu : null;
        activeMenu = normalized;

        const addDrawer = $('pmAddFriendBoxWrap');
        const addBtn = $('pmToggleAddFriendBtn');
        const cgDrawer = $('pmCreateGroupView');
        const cgBtn = $('pmOpenCreateGroupBtn');
        const backdrop = $('pmMenuBackdrop');

        const isAdd = normalized === 'addFriend';
        const isCg = normalized === 'createGroup';

        if (addDrawer) addDrawer.classList.toggle('hidden', !isAdd);
        if (addBtn) {
            addBtn.classList.toggle('is-active', isAdd);
            addBtn.setAttribute('aria-expanded', isAdd ? 'true' : 'false');
        }
        if (cgDrawer) cgDrawer.classList.toggle('hidden', !isCg);
        if (cgBtn) {
            cgBtn.classList.toggle('is-active', isCg);
            cgBtn.setAttribute('aria-expanded', isCg ? 'true' : 'false');
        }
        if (backdrop) {
            backdrop.classList.toggle('is-open', Boolean(normalized));
            backdrop.setAttribute('aria-hidden', normalized ? 'false' : 'true');
        }

        if (isAdd) {
            setTimeout(() => $('pmAddFriendInput')?.focus(), 25);
        }
        if (isCg) {
            selectedGroupFriendUids.clear();
            if ($('pmCgNameInput')) $('pmCgNameInput').value = '';
            if ($('pmCgFriendSearch')) $('pmCgFriendSearch').value = '';
            if ($('pmCgStatus')) $('pmCgStatus').textContent = '';
            renderCreateGroupFriendsPicker();
            setTimeout(() => $('pmCgNameInput')?.focus(), 25);
        }
    }

    window.setPmActiveMenu = setPmActiveMenu;
    window.closePmActiveMenu = function () {
        setPmActiveMenu(null);
    };
    window.togglePmMenu = function (menuKey) {
        setPmActiveMenu(activeMenu === menuKey ? null : menuKey);
    };

    window.toggleInlineAddFriend = function (forceOpen) {
        const willOpen = typeof forceOpen === 'boolean' ? forceOpen : activeMenu !== 'addFriend';
        setPmActiveMenu(willOpen ? 'addFriend' : null);
    };

    function renderCreateGroupFriendsPicker() {
        const listEl = $('pmCgFriendsPickList');
        const countEl = $('pmCgSelectedCount');
        const q = ($('pmCgFriendSearch')?.value || '').trim().toLowerCase();
        if (!listEl) return;

        const avail = getAvailableFriends();
        const filtered = q
            ? avail.filter((f) => String(f.name || '').toLowerCase().includes(q))
            : avail;

        listEl.innerHTML = '';
        if (!filtered.length) {
            listEl.innerHTML = `<div class="pm-empty-messenger" style="padding:18px;">${
                avail.length
                    ? 'لا يوجد أصدقاء مطابقون للبحث'
                    : 'لا يوجد أصدقاء في قائمتك بعد — يمكنك إنشاء الغروب الآن ثم دعوة الأصدقاء لاحقاً.'
            }</div>`;
        } else {
            filtered.forEach((f) => {
                const checked = selectedGroupFriendUids.has(f.uid);
                const isOnline = !!onlineMap[f.uid];
                const initial = (f.name || 'ص').trim()[0].toUpperCase();
                const row = document.createElement('label');
                row.className = 'pm-cg-pick-row' + (checked ? ' is-selected' : '');
                row.innerHTML = `
                    <input type="checkbox" class="pm-cg-checkbox" ${checked ? 'checked' : ''}>
                    <div class="pm-friend-avatar pm-avatar-sm">
                        <span>${escapeHtml(initial)}</span>
                        <span class="pm-avatar-dot ${isOnline ? 'on' : ''}"></span>
                    </div>
                    <div class="pm-friend-info">
                        <span class="pm-friend-name">${escapeHtml(f.name)}</span>
                        <span class="pm-friend-sub">${isOnline ? 'متصل الآن' : 'صديق'}</span>
                    </div>
                `;
                const cb = row.querySelector('input');
                cb.onchange = () => {
                    if (cb.checked) selectedGroupFriendUids.add(f.uid);
                    else selectedGroupFriendUids.delete(f.uid);
                    row.classList.toggle('is-selected', cb.checked);
                    if (countEl) countEl.textContent = `تم اختيار ${selectedGroupFriendUids.size}`;
                };
                listEl.appendChild(row);
            });
        }
        if (countEl) countEl.textContent = `تم اختيار ${selectedGroupFriendUids.size}`;
    }

    window.openInlineCreateGroup = function () {
        const wrap = document.querySelector('#section-messages .pm-wrap');
        if (wrap) {
            wrap.classList.remove('view-chat');
            wrap.classList.add('view-list');
        }
        $('section-messages')?.classList.remove('chat-open');
        setChatRoomBodyState(false);
        setPmActiveMenu('createGroup');
    };

    window.closeInlineCreateGroup = function () {
        if (activeMenu === 'createGroup') setPmActiveMenu(null);
        else $('pmCreateGroupView')?.classList.add('hidden');
    };

    window.submitInlineCreateGroup = async function () {
        const d = db();
        const u = me();
        const statusEl = $('pmCgStatus');
        const submitBtn = $('pmCgSubmitBtn');
        const name = String($('pmCgNameInput')?.value || '').trim().slice(0, 60);

        if (!d || !u) {
            if (statusEl) { statusEl.textContent = 'سجّل الدخول أولاً لإنشاء غروب'; statusEl.style.color = '#dc2626'; }
            return;
        }
        if (!name) {
            if (statusEl) { statusEl.textContent = 'اكتب اسم الغروب أولاً'; statusEl.style.color = '#dc2626'; }
            $('pmCgNameInput')?.focus();
            return;
        }

        if (submitBtn) submitBtn.disabled = true;
        if (statusEl) { statusEl.textContent = 'جاري إنشاء الغروب وإرسال الدعوات...'; statusEl.style.color = 'var(--ds-accent)'; }

        const gid = 'g_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
        try {
            await d.ref('conversations/' + gid).set({
                type: 'group',
                name,
                createdBy: u,
                createdAt: firebase.database.ServerValue.TIMESTAMP,
                members: { [u]: true }
            });
            await d.ref('userGroups/' + u + '/' + gid).set({ name });

            const invitedUids = Array.from(selectedGroupFriendUids);
            await Promise.all(invitedUids.map((fUid) =>
                d.ref('public/groupInvites/' + fUid + '/' + gid).set({
                    fromUid: u,
                    senderUid: u,
                    fromName: meName(),
                    gname: name,
                    createdAt: firebase.database.ServerValue.TIMESTAMP
                }).catch(() => {})
            ));

            window.closeInlineCreateGroup();
            toast(invitedUids.length
                ? `تم إنشاء غروب «${name}» وإرسال ${invitedUids.length} دعوة`
                : `تم إنشاء غروب «${name}»`);

            if (typeof window.openGroupChatRoom === 'function') {
                window.openGroupChatRoom(gid, { returnToMessages: true });
            } else if (typeof window.openGroups === 'function') {
                window.openGroups($('navSocial'));
            }
        } catch (err) {
            if (statusEl) {
                statusEl.textContent = 'تعذر إنشاء الغروب: ' + ((err && (err.code || err.message)) || 'خطأ');
                statusEl.style.color = '#dc2626';
            }
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    };

    function ensureEnhancedUi() {
        if (uiEnhanced) return;
        const aside = document.querySelector('#section-messages .pm-friends');
        const chatSec = document.querySelector('#section-messages .pm-chat');
        const inputRow = document.querySelector('#section-messages .pm-input-row');
        if (!aside || !chatSec || !inputRow) return;
        uiEnhanced = true;

        const drawer = $('pmAddFriendBoxWrap');
        if (drawer && !$('pmAddFriendInput')) {
            const box = document.createElement('div');
            box.className = 'pm-add-friend-box';
            const inp = document.createElement('input');
            inp.id = 'pmAddFriendInput';
            inp.className = 'pm-input';
            inp.placeholder = 'أضف صديق برقم الـ ID (مثال: 2045)';
            inp.maxLength = 12;
            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'pm-primary-action-btn';
            addBtn.textContent = 'إضافة';
            const doAdd = () => addFriendById(inp.value);
            addBtn.onclick = doAdd;
            inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
            box.append(inp, addBtn);
            drawer.appendChild(box);
        }

        $('pmListSearchInput')?.addEventListener('input', (e) => {
            listSearchQuery = String(e.target.value || '').trim().toLowerCase();
            renderFriends();
        });
        document.querySelectorAll('#section-messages .pm-filter-tab').forEach((tab) => {
            tab.onclick = () => {
                const key = tab.dataset.filter || 'all';
                setPmActiveMenu(null);
                if (key === 'studyRoom') {
                    if (typeof window.showMainSection === 'function') {
                        window.showMainSection('studyRoom', $('navSocial'));
                    }
                    return;
                }
                if (key === 'projects') {
                    if (typeof window.showMainSection === 'function') {
                        window.showMainSection('sharing', $('navSharing'));
                    }
                    return;
                }
                activeFilter = key;
                document.querySelectorAll('#section-messages .pm-filter-tab').forEach((t) => {
                    const isAct = t === tab;
                    t.classList.toggle('active', isAct);
                    t.setAttribute('aria-selected', isAct ? 'true' : 'false');
                });
                renderFriends();
            };
        });
        if (!window.__pmEscBound) {
            window.__pmEscBound = true;
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && activeMenu) {
                    setPmActiveMenu(null);
                }
            });
        }
        $('pmCgFriendSearch')?.addEventListener('input', renderCreateGroupFriendsPicker);
        $('pmCgNameInput')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); window.submitInlineCreateGroup(); }
        });

        renderPmHeader();
        if (!$('pmMsgSearchInput')) {
            const searchInp = document.createElement('input');
            searchInp.id = 'pmMsgSearchInput';
            searchInp.type = 'text';
            searchInp.className = 'vc-chat-search hidden';
            searchInp.placeholder = 'ابحث داخل المحادثة...';
            searchInp.oninput = applyMessageSearchFilter;
            chatSec.insertBefore(searchInp, $('pmMessages'));

            const sumBox = document.createElement('div');
            sumBox.id = 'pmAiSummaryBox';
            sumBox.className = 'vc-ai-summary hidden';
            chatSec.insertBefore(sumBox, $('pmMessages'));
        }

        if (!$('pmTypingIndicator')) {
            const typingEl = document.createElement('div');
            typingEl.id = 'pmTypingIndicator';
            typingEl.className = 'vc-typing-line';
            chatSec.insertBefore(typingEl, inputRow);
            if (window.VoiceComms) {
                typingCtrl = window.VoiceComms.attachTypingIndicator($('pmInput'), () => activeConvId, typingEl);
            }
        }

        if (!$('pmReplyBar')) {
            const replyBar = document.createElement('div');
            replyBar.id = 'pmReplyBar';
            replyBar.className = 'vc-reply-bar hidden';
            chatSec.insertBefore(replyBar, inputRow);
        }

        if (!$('pmVoiceTools') && window.VoiceComms) {
            const tools = document.createElement('div');
            tools.id = 'pmVoiceTools';
            tools.className = 'vc-chat-tools';
            window.VoiceComms.mountVoiceNoteControl(tools, async (marker) => {
                await sendRawText(marker);
            }, { getRoomId: () => activeConvId });
            if (typeof window.VoiceComms.mountImageAttachControl === 'function') {
                window.VoiceComms.mountImageAttachControl(tools, async (marker) => {
                    await sendRawText(marker);
                }, {
                    inputEl: $('pmInput'),
                    canSend: () => {
                        if (!activeConvId) { toast('اختر صديقاً أولاً', true); return false; }
                        return true;
                    }
                });
            }
            const noteBtn = document.createElement('button');
            noteBtn.type = 'button';
            noteBtn.className = 'vc-tool-icon-btn';
            noteBtn.title = 'مشاركة ملاحظتك الحالية';
            noteBtn.textContent = '📝';
            noteBtn.onclick = async () => {
                if (!activeConvId) { toast('اختر صديقاً أولاً', true); return; }
                const marker = window.VoiceComms.buildCurrentNoteShareMarker();
                if (!marker) { toast('افتح أو اكتب ملاحظة أولاً للمشاركة', true); return; }
                await sendRawText(marker);
            };
            tools.appendChild(noteBtn);
            inputRow.insertBefore(tools, $('pmInput'));
        }
    }

    async function addFriendById(raw) {
        const d = db();
        const u = me();
        const sid = String(raw || '').replace(/^#/, '').trim();
        if (!d || !u) { toast('سجّل الدخول أولاً', true); return; }
        if (!sid) { toast('أدخل رقم ID الصديق', true); return; }
        if (window.currentUser && sid === String(window.currentUser.id)) {
            toast('هذا هو رقم ID الخاص بك', true);
            return;
        }
        try {
            const targetUid = window.resolveUidByStudentId ? await window.resolveUidByStudentId(sid) : null;
            if (!targetUid) { toast('لم يتم العثور على طالب بهذا الـ ID', true); return; }
            const profSnap = await d.ref('publicProfiles/' + targetUid).get();
            const prof = profSnap.exists() ? (profSnap.val() || {}) : {};
            const name = String(prof.username || prof.name || ('طالب #' + sid)).slice(0, 40);
            await d.ref('friends/' + u + '/' + targetUid).set({
                uid: targetUid,
                id: sid,
                name,
                addedAt: Date.now()
            });
            if (window.BellNotifications && typeof window.BellNotifications.sendFriendRequestNotification === 'function') {
                window.BellNotifications.sendFriendRequestNotification({ recipientUid: targetUid }).catch(() => {});
            }
            const inp = $('pmAddFriendInput');
            if (inp) inp.value = '';
            window.toggleInlineAddFriend(false);
            toast('تمت إضافة ' + name + ' إلى أصدقائك');
        } catch (err) {
            toast('تعذر إضافة الصديق: ' + ((err && err.code) || 'خطأ'), true);
        }
    }

    function watchFriendUnread(fUid) {
        const d = db();
        const u = me();
        if (!d || !u || !fUid || fUid === u || watchedLastMsg[fUid]) return;
        const cid = convIdWith(fUid);
        if (!cid) return;
        watchedLastMsg[fUid] = true;
        const ref = d.ref('messages/' + cid).orderByChild('createdAt').limitToLast(12);
        const cb = (snap) => {
            if (activeConvId === cid) {
                markConvRead(cid);
                return;
            }
            const readAt = getReadMap()[cid] || 0;
            let cnt = 0;
            snap.forEach((child) => {
                const m = child.val() || {};
                const ts = extractMsgTimestamp(m);
                if (m.senderId && m.senderId !== me() && ts > readAt) {
                    cnt++;
                }
            });
            unreadMap[fUid] = cnt;
            renderFriends();
        };
        const errCb = (err) => {
            // Conversation may not exist yet; allow retrying once opened or notified.
            delete watchedLastMsg[fUid];
            delete unreadWatchRefs[fUid];
            if (err && !isPermissionDeniedError(err)) {
                console.warn('[private-chat] unread watch error:', err.code || err.message);
            }
        };
        ref.on('value', cb, errCb);
        unreadWatchRefs[fUid] = { ref, cb };
    }

    // ---- friends & groups sync ----
    function listenFriends() {
        const d = db();
        const u = me();
        if (!d || !u) return;

        if (myGroupsListenUid && myGroupsListenUid !== u) {
            detachAllFriendAndGroupListeners();
        }

        if (!readStateRef) {
            readStateRef = d.ref('readState/' + u);
            readStateCb = (snap) => {
                const val = (snap && snap.exists()) ? (snap.val() || {}) : {};
                rtdbReadMap = Object.assign({}, val);
                friends.forEach((f) => {
                    const cid = convIdWith(f.uid);
                    if (rtdbReadMap[cid] && unreadMap[f.uid] && activeConvId !== cid) {
                        // Re-evaluate unread count with refreshed readAt
                        if (!watchedLastMsg[f.uid]) watchFriendUnread(f.uid);
                    }
                });
            };
            readStateRef.on('value', readStateCb, () => {});
        }

        if (!friendsRef) {
            friendsRef = d.ref('friends/' + u);
            friendsCb = (snap) => {
                friends = [];
                snap.forEach((child) => {
                    const v = child.val() || {};
                    if (child.key && child.key !== u) {
                        const fUid = child.key;
                        friends.push({ uid: fUid, name: v.name || v.id || 'صديق' });
                        if (!onlineRefs[fUid]) {
                            onlineMap[fUid] = false;
                            const oRef = d.ref('publicProfiles/' + fUid + '/online');
                            const oCb = (s) => {
                                onlineMap[fUid] = s.val() === true;
                                renderFriends();
                                if (activeFriend && activeFriend.uid === fUid) {
                                    renderPmHeader();
                                }
                            };
                            oRef.on('value', oCb, () => {});
                            onlineRefs[fUid] = { ref: oRef, cb: oCb };
                        }
                        watchFriendUnread(fUid);
                    }
                });
                renderFriends();
                if (!$('pmCreateGroupView')?.classList.contains('hidden')) {
                    renderCreateGroupFriendsPicker();
                }
            };
            friendsRef.on('value', friendsCb, (err) => {
                console.warn('[private-chat] friends listener error:', err && (err.code || err.message));
            });
        }

        if (myGroupsListenUid !== u) {
            myGroupsListenUid = u;
            userGroupsRef = d.ref('userGroups/' + u);
            userGroupsCb = (snap) => {
                groupsMap = {};
                snap.forEach((c) => {
                    groupsMap[c.key] = c.val() || {};
                });
                renderFriends();
            };
            userGroupsRef.on('value', userGroupsCb, () => {});

            groupInvitesRef = d.ref('public/groupInvites/' + u);
            groupInvitesCb = (snap) => {
                groupInvites = [];
                snap.forEach((c) => {
                    groupInvites.push(Object.assign({ gid: c.key }, c.val() || {}));
                });
                renderInlineGroupInvites();
            };
            groupInvitesRef.on('value', groupInvitesCb, () => {});
        }
    }

    function renderInlineGroupInvites() {
        const box = $('pmGroupInvitesInline');
        const d = db();
        const u = me();
        if (!box) return;
        if (!groupInvites.length) {
            box.classList.add('hidden');
            box.innerHTML = '';
            return;
        }
        box.classList.remove('hidden');
        box.innerHTML = '<div style="font-size:12px; font-weight:700; color:var(--ds-muted); margin-bottom:6px;">دعوات غروبات واردة</div>';
        groupInvites.forEach((inv) => {
            const row = document.createElement('div');
            row.className = 'pm-invite-row';
            const txt = document.createElement('span');
            txt.textContent = `${inv.fromName || 'طالب'} دعاك إلى «${inv.gname || 'غروب'}»`;
            const acts = document.createElement('div');
            acts.style.cssText = 'display:flex; gap:6px; flex-shrink:0;';
            const ok = document.createElement('button');
            ok.type = 'button';
            ok.className = 'pm-primary-action-btn';
            ok.style.padding = '5px 10px';
            ok.textContent = 'قبول';
            ok.onclick = () => {
                if (typeof window.grpAcceptInvite === 'function') {
                    window.grpAcceptInvite(inv.gid, inv);
                }
            };
            const no = document.createElement('button');
            no.type = 'button';
            no.className = 'pm-secondary-action-btn';
            no.style.padding = '5px 10px';
            no.textContent = 'رفض';
            no.onclick = () => {
                if (d && u) {
                    d.ref('public/groupInvites/' + u + '/' + inv.gid).remove()
                        .catch((err) => toast('تعذر رفض الدعوة: ' + ((err && err.code) || 'خطأ'), true));
                }
            };
            acts.append(ok, no);
            row.append(txt, acts);
            box.appendChild(row);
        });
    }

    function renderFriends() {
        const list = $('pmFriendList');
        if (!list) return;
        list.innerHTML = '';

        const availFriends = getAvailableFriends().filter((f) =>
            !listSearchQuery || String(f.name || '').toLowerCase().includes(listSearchQuery)
        );
        const groupEntries = Object.keys(groupsMap).map((gid) => ({
            gid,
            name: (groupsMap[gid] && groupsMap[gid].name) || 'غروب'
        })).filter((g) => !listSearchQuery || g.name.toLowerCase().includes(listSearchQuery));

        const showFriends = activeFilter === 'all' || activeFilter === 'friends';
        const showGroups = activeFilter === 'all' || activeFilter === 'groups';

        const renderedFriends = showFriends ? availFriends : [];
        const renderedGroups = showGroups ? groupEntries : [];

        if (!renderedFriends.length && !renderedGroups.length) {
            list.innerHTML = `
                <div class="pm-empty-messenger">
                    <div style="font-size:32px; margin-bottom:8px;">💬</div>
                    <div style="font-weight:700; font-size:14px; margin-bottom:4px; color:#0f172a;">${
                        listSearchQuery ? 'لا توجد نتائج مطابقة' : 'لا توجد محادثات أو أصدقاء بعد'
                    }</div>
                    <div style="font-size:12px; color:var(--c-muted);">استخدم أيقونات الإضافة الجانبية لإضافة صديق أو إنشاء غروب.</div>
                </div>
            `;
            return;
        }

        if (renderedFriends.length) {
            if (activeFilter === 'all' && renderedGroups.length) {
                const lbl = document.createElement('div');
                lbl.className = 'pm-section-divider-label';
                lbl.textContent = 'الأصدقاء والمحادثات المباشرة';
                list.appendChild(lbl);
            }
            renderedFriends.forEach((f) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'pm-friend' + (activeFriend && activeFriend.uid === f.uid ? ' active' : '');

                const isOnline = !!onlineMap[f.uid];
                const unread = unreadMap[f.uid] || 0;
                const initial = (f.name || 'ص').trim()[0].toUpperCase();

                b.innerHTML = `
                    <div class="pm-friend-avatar">
                        <span>${escapeHtml(initial)}</span>
                        <span class="pm-avatar-dot ${isOnline ? 'on' : ''}"></span>
                    </div>
                    <div class="pm-friend-info">
                        <span class="pm-friend-name">${escapeHtml(f.name)}</span>
                        <span class="pm-friend-sub">${isOnline ? 'متصل الآن · انقر لفتح المحادثة' : 'انقر لفتح المحادثة'}</span>
                    </div>
                    ${unread > 0 ? `<span class="pm-unread-badge">${unread > 9 ? '9+' : unread}</span>` : '<span class="pm-row-chevron">‹</span>'}
                `;
                b.onclick = () => openChat(f);
                list.appendChild(b);
            });
        }

        if (renderedGroups.length) {
            if (activeFilter === 'all' && renderedFriends.length) {
                const lbl = document.createElement('div');
                lbl.className = 'pm-section-divider-label';
                lbl.textContent = 'الغروبات';
                list.appendChild(lbl);
            }
            renderedGroups.forEach((g) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'pm-friend pm-group-item';
                b.innerHTML = `
                    <div class="pm-friend-avatar pm-group-avatar">
                        <svg class="ds-svg-icon" style="width:18px;height:18px;" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
                    </div>
                    <div class="pm-friend-info">
                        <span class="pm-friend-name">${escapeHtml(g.name)}</span>
                        <span class="pm-friend-sub">غروب دراسي · انقر لفتح الغرفة</span>
                    </div>
                    <span class="pm-row-chevron">‹</span>
                `;
                b.onclick = () => {
                    if (typeof window.openGroupChatRoom === 'function') {
                        window.openGroupChatRoom(g.gid, { returnToMessages: true });
                    } else if (typeof window.openGroups === 'function') {
                        window.openGroups($('navSocial'));
                    }
                };
                list.appendChild(b);
            });
        }
    }

    function renderChatErrorState(message, retryFriend) {
        const box = $('pmMessages');
        if (!box) return;
        box.innerHTML = '';
        const wrap = document.createElement('div');
        wrap.className = 'pm-empty-messenger';
        wrap.style.padding = '24px 16px';
        const title = document.createElement('div');
        title.style.cssText = 'font-weight:700; color:#dc2626; margin-bottom:6px; font-size:13.5px;';
        title.textContent = message || 'تعذر تحميل المحادثة';
        wrap.appendChild(title);
        if (retryFriend) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'pm-primary-action-btn';
            btn.style.marginTop = '8px';
            btn.textContent = '🔄 إعادة المحاولة';
            btn.onclick = () => openChat(retryFriend);
            wrap.appendChild(btn);
        }
        box.appendChild(wrap);
    }

    function renderChatLoadingState() {
        const box = $('pmMessages');
        if (!box) return;
        box.innerHTML = '<div class="pm-empty-messenger" style="padding:24px; color:var(--c-muted);">⏳ جاري تجهيز المحادثة وتحميل الرسائل...</div>';
    }

    // ---- open a 1-on-1 conversation with a friend or direct peer ----
    async function openChat(friend) {
        const d = db();
        const u = me();
        if (!d || !u) { toast('سجّل الدخول أولاً', true); return; }
        window.closeInlineCreateGroup();
        const fUid = String((friend && friend.uid) || '').trim();
        if (!fUid) return;

        const seq = ++openChatSeq;
        const targetConvId = resolveDirectConvId(u, fUid, friend && friend.convId);
        const resolvedName = String((friend && friend.name) || (directPeers[fUid] && directPeers[fUid].name) || 'طالب').trim() || 'طالب';
        activeFriend = { uid: fUid, name: resolvedName };
        if (!friends.some((x) => x.uid === fUid)) {
            directPeers[fUid] = { uid: fUid, name: resolvedName };
        }
        activeConvId = targetConvId;
        visibleMsgLimit = MSG_PAGE_SIZE;
        cachedHistory = [];
        lastRenderedConvId = targetConvId;
        forceScrollBottom = true;
        clearPendingReply();
        detachActiveMessageListener();

        const wrap = document.querySelector('#section-messages .pm-wrap');
        if (wrap) {
            wrap.classList.remove('view-list');
            wrap.classList.add('view-chat');
        }
        $('section-messages')?.classList.add('chat-open');
        setChatRoomBodyState(true);

        renderFriends();
        renderPmHeader();
        const inp = $('pmInput');
        const sendBtn = $('pmSend');
        if (inp) inp.disabled = true;
        if (sendBtn) sendBtn.disabled = true;
        renderChatLoadingState();

        if (resolvedName === 'طالب' || resolvedName === 'صديق') {
            d.ref('publicProfiles/' + fUid).get().then((s) => {
                if (!s.exists()) return;
                const prof = s.val() || {};
                const realName = String(prof.username || prof.name || '').trim().slice(0, 40);
                if (realName) {
                    if (directPeers[fUid]) directPeers[fUid].name = realName;
                    if (activeFriend && activeFriend.uid === fUid) {
                        activeFriend.name = realName;
                        renderPmHeader();
                    }
                    renderFriends();
                }
            }).catch(() => {});
        }

        try {
            const refreshFn = (typeof window.getFirebaseIdToken === 'function') ? window.getFirebaseIdToken : null;
            const serverTs = (typeof firebase !== 'undefined' && firebase.database && firebase.database.ServerValue)
                ? firebase.database.ServerValue.TIMESTAMP
                : Date.now();
            await ensureDirectConversation({
                d,
                myUid: u,
                peerUid: fUid,
                convId: targetConvId,
                refreshTokenFn: refreshFn,
                serverTimestamp: serverTs
            });
        } catch (err) {
            if (seq !== openChatSeq) return;
            const reason = (err && (err.message || err.code)) || 'خطأ غير معروف';
            const displayMsg = 'تعذر تجهيز المحادثة للمكالمة والرسائل: ' + reason;
            console.warn('[private-chat] openChat failed:', err);
            toast(displayMsg, true);
            renderChatErrorState(displayMsg, friend);
            return;
        }

        if (seq !== openChatSeq || me() !== u || activeConvId !== targetConvId) return;

        if (inp) inp.disabled = false;
        if (sendBtn) sendBtn.disabled = false;
        markConvRead(targetConvId);

        // Attach the message listener first so history is never delayed by WS startup.
        listenMessages(targetConvId, seq);

        if (window.VoiceComms) {
            window.VoiceComms.joinRoom(targetConvId).then(() => {
                if (seq === openChatSeq && typingCtrl) typingCtrl.registerRoom(targetConvId);
            }).catch(() => {});
        }
        setTimeout(() => $('pmInput')?.focus(), 40);
    }

    function renderMessagesFromCache(targetConvId, preserveScroll) {
        const box = $('pmMessages');
        if (!box || activeConvId !== targetConvId) return;

        const prevScrollHeight = box.scrollHeight;
        const prevScrollTop = box.scrollTop;
        const wasNearBottom = (prevScrollHeight - prevScrollTop - box.clientHeight) < 80;

        box.innerHTML = '';
        const paged = paginateMessages(cachedHistory, visibleMsgLimit);

        if (paged.hiddenCount > 0) {
            const olderWrap = document.createElement('div');
            olderWrap.className = 'pm-load-older-wrap';
            olderWrap.style.cssText = 'text-align:center; padding:6px 0 10px;';
            const olderBtn = document.createElement('button');
            olderBtn.type = 'button';
            olderBtn.className = 'pm-secondary-action-btn';
            olderBtn.style.cssText = 'font-size:12px; padding:5px 12px;';
            olderBtn.textContent = `⬆️ عرض رسائل أقدم (${paged.hiddenCount})`;
            olderBtn.onclick = () => {
                visibleMsgLimit += MSG_PAGE_SIZE;
                renderMessagesFromCache(targetConvId, true);
            };
            olderWrap.appendChild(olderBtn);
            box.appendChild(olderWrap);
        }

        if (!paged.items.length) {
            const empty = document.createElement('div');
            empty.className = 'pm-empty-messenger';
            empty.style.padding = '28px 16px';
            empty.textContent = 'لا توجد رسائل بعد — ابدأ المحادثة الآن 👋';
            box.appendChild(empty);
            return;
        }

        const myUid = me();
        const frag = document.createDocumentFragment();
        paged.items.forEach(({ id, message: m }) => {
            const row = document.createElement('div');
            const mine = m.senderId === myUid;
            row.className = 'pm-msg ' + (mine ? 'pm-msg-mine' : 'pm-msg-theirs');
            row.dataset.msgId = String(id || '');

            const meta = document.createElement('div');
            meta.className = 'pm-msg-meta';
            meta.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px;';
            const tSpan = document.createElement('span');
            tSpan.textContent = fmtTime(extractMsgTimestamp(m)) || '';
            const rBtn = document.createElement('button');
            rBtn.type = 'button';
            rBtn.className = 'vc-msg-reply-btn';
            rBtn.textContent = '↩️';
            rBtn.title = 'رد على الرسالة';
            rBtn.onclick = () => setPendingReply(mine ? 'أنت' : (activeFriend ? activeFriend.name : 'صديق'), m.text || '');
            meta.append(tSpan, rBtn);
            row.appendChild(meta);

            const body = document.createElement('div');
            if (window.VoiceComms && window.VoiceComms.renderMessageBody) {
                window.VoiceComms.renderMessageBody(body, m.text || '', targetConvId);
            } else {
                body.textContent = m.text || '';
            }
            row.appendChild(body);
            frag.appendChild(row);
        });
        box.appendChild(frag);
        applyMessageSearchFilter();

        if (preserveScroll) {
            const delta = box.scrollHeight - prevScrollHeight;
            box.scrollTop = Math.max(0, prevScrollTop + delta);
        } else if (forceScrollBottom || wasNearBottom) {
            box.scrollTop = box.scrollHeight;
            forceScrollBottom = false;
        }
    }

    function listenMessages(targetConvId, seq) {
        const d = db();
        const cid = targetConvId || activeConvId;
        if (!d || !cid) return;
        detachActiveMessageListener();

        msgRef = d.ref('messages/' + cid);
        msgListenerCb = (snap) => {
            if (seq !== openChatSeq || activeConvId !== cid) return;
            markConvRead(cid);
            const byId = new Map();
            snap.forEach((child) => {
                if (!child.key) return;
                byId.set(child.key, { id: child.key, message: child.val() || {} });
            });
            cachedHistory = sortNormalizedMessages(Array.from(byId.values()));
            renderMessagesFromCache(cid, false);
        };
        msgErrCb = (err) => {
            if (seq !== openChatSeq || activeConvId !== cid) return;
            const code = (err && (err.code || err.message)) || 'خطأ غير معروف';
            console.warn('[private-chat] listenMessages error:', code);
            toast('تعذر تحميل الرسائل: ' + code, true);
            renderChatErrorState('تعذر تحميل سجل الرسائل: ' + code, activeFriend ? Object.assign({}, activeFriend, { convId: cid }) : null);
        };
        msgRef.on('value', msgListenerCb, msgErrCb);
    }

    async function sendRawText(rawText) {
        let composed = String(rawText || '').trim();
        if (pendingReply && window.VoiceComms && typeof window.VoiceComms.encodeReplyPrefix === 'function') {
            composed = window.VoiceComms.encodeReplyPrefix(pendingReply.who, pendingReply.snippet) + composed;
        }
        const text = composed.slice(0, MAX_LEN);
        const targetConvId = activeConvId;
        const targetFriend = activeFriend ? Object.assign({}, activeFriend) : null;
        const myUid = me();
        if (!text || !targetConvId || !myUid) return false;
        const d = db();
        if (!d) return false;

        try {
            const messageRef = d.ref('messages/' + targetConvId).push();
            await messageRef.set({
                senderId: myUid,
                text,
                createdAt: firebase.database.ServerValue.TIMESTAMP
            });
            forceScrollBottom = true;
            if (targetFriend && targetFriend.uid && targetFriend.uid !== myUid
                && window.BellNotifications && typeof window.BellNotifications.sendMessageNotification === 'function') {
                window.BellNotifications.sendMessageNotification({
                    recipientUid: targetFriend.uid,
                    chatId: targetConvId,
                    conversationId: targetConvId,
                    messageId: messageRef.key,
                    rawText: text
                }).catch((err) => {
                    console.warn('[dm] message notification write failed:', err && (err.code || err.message));
                    toast('أُرسلت الرسالة، لكن تعذر إنشاء إشعار الجرس للمستلم', true);
                });
            }
            clearPendingReply();
            markConvRead(targetConvId);
            if (window.VoiceComms) window.VoiceComms.sendWs({ type: 'chat:typing', typing: false });
            return true;
        } catch (err) {
            toast('تعذر إرسال الرسالة: ' + ((err && (err.code || err.message)) || 'خطأ'), true);
            return false;
        }
    }

    async function sendMessage() {
        const input = $('pmInput');
        if (!input || input.disabled) return;
        const text = String(input.value || '').trim().slice(0, MAX_LEN);
        if (!text || !activeConvId) return;
        input.value = '';
        const ok = await sendRawText(text);
        if (!ok) input.value = text;
    }

    function syncDirectPeersFromBell(items) {
        const list = Array.isArray(items) ? items : (window.BellNotifications ? window.BellNotifications.getItems() : []);
        const u = me();
        if (!u) return;
        let changed = false;
        const bellUnreadCounts = {};
        const messageSendersInBell = new Set();

        list.forEach((n) => {
            if (!n || n.type !== 'message' || !n.senderId || n.senderId === u) return;
            messageSendersInBell.add(n.senderId);
            const prev = directPeers[n.senderId];
            if (!prev || (n.senderName && (prev.name === 'طالب' || prev.name === 'صديق'))) {
                directPeers[n.senderId] = { uid: n.senderId, name: n.senderName || 'طالب' };
                changed = true;
            }
            if (window.NotificationUtils && window.NotificationUtils.isNotificationUnread(n)) {
                bellUnreadCounts[n.senderId] = (bellUnreadCounts[n.senderId] || 0) + 1;
            }
            // Retry unread watcher if a new DM notification arrived for a peer whose watcher previously had no conversation
            if (!watchedLastMsg[n.senderId]) {
                watchFriendUnread(n.senderId);
            }
        });

        messageSendersInBell.forEach((sUid) => {
            const bellCnt = bellUnreadCounts[sUid] || 0;
            const prevCnt = unreadMap[sUid] || 0;
            if (bellCnt > 0 && bellCnt !== prevCnt) {
                unreadMap[sUid] = Math.max(prevCnt, bellCnt);
                changed = true;
            } else if (bellCnt === 0 && prevCnt > 0 && !friends.some((f) => f.uid === sUid)) {
                unreadMap[sUid] = 0;
                changed = true;
            }
        });

        if (changed) renderFriends();
    }

    window.addEventListener('ssp:notifications-updated', (e) => {
        syncDirectPeersFromBell(e && e.detail ? e.detail.items : null);
    });

    window.addEventListener('ssp:auth-changed', () => {
        exitChatToFriendsList();
        detachAllFriendAndGroupListeners();
        friends = [];
        groupsMap = {};
        groupInvites = [];
        onlineMap = {};
        unreadMap = {};
        rtdbReadMap = {};
        directPeers = {};
        if (me()) {
            listenFriends();
            syncDirectPeersFromBell();
        } else {
            renderFriends();
        }
    });

    window.openPrivateMessages = function openPrivateMessages(btnEl) {
        if (typeof showMainSection === 'function') showMainSection('messages', btnEl || $('navMessages'));
        else {
            document.querySelectorAll('.main-section').forEach((s) => s.classList.add('hidden'));
            $('section-messages')?.classList.remove('hidden');
        }
        document.body.classList.add('in-messenger-view');
        document.getElementById('appScreen')?.classList.add('in-messenger-view');
        ensureEnhancedUi();
        window.closeInlineCreateGroup();
        syncDirectPeersFromBell();
        const wrap = document.querySelector('#section-messages .pm-wrap');
        if (wrap && !activeFriend) {
            wrap.classList.remove('view-chat');
            wrap.classList.add('view-list');
            setChatRoomBodyState(false);
        } else if (activeFriend) {
            setChatRoomBodyState(true);
        }
        renderPmHeader();
        listenFriends();
    };

    window.openPrivateChatWithFriend = async function openPrivateChatWithFriend(uid, name, convId) {
        window.openPrivateMessages($('navMessages'));
        if (uid) {
            await openChat({ uid, name: name || 'طالب', convId: convId || '' });
        }
    };

    window.PrivateChatHelpers = exportedHelpers;

    document.addEventListener('DOMContentLoaded', () => {
        ensureEnhancedUi();
        $('pmSend')?.addEventListener('click', sendMessage);
        $('pmInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendMessage(); } });
    });

    return exportedHelpers;
}));
