/* ==========================================================================
   groups.js  (Group Chats — Dedicated Groups List & Focused Group Chat View)
   - Separate Groups List View and Focused Group Chat Room View
   - Clear "رجوع" button returning to Friends/Chats or Groups list
   - Group Members / Invite Admin drawer, Search, Whiteboard & AI summary
     cleanly tucked into header toggles (hidden until opened)
   - Preserves #grpHeaderTitle fix so RTDB updates never wipe header buttons
   ========================================================================== */
(function () {
    const MAX_LEN = 500;
    const GRP_PAGE_SIZE = 100;
    const GRP_READ_KEY = 'ssp_grp_read_v1';
    let friends = [];
    let activeGid = null;
    let returnToMessagesOnExit = false;
    let groupRef = null, groupCb = null;
    let msgRef = null, msgCb = null;
    let invRef = null, invCb = null;
    let userGroupsRef = null, userGroupsCb = null;
    let friendsRef = null, friendsCb = null;
    let readStateRef = null, readStateCb = null;
    let myGroupsListenUid = '';
    let friendsListenUid = '';
    let myGroups = {};
    let unreadGroups = {};
    let rtdbReadMap = {};
    let watchedGroups = {};
    let watchedGroupRefs = {};
    const acceptingGroupInvites = new Set();
    let activeMeta = null;
    let profileNames = {};
    let typingCtrl = null;
    let uiEnhanced = false;
    let grpWbInst = null;
    let pendingReply = null;
    let openGroupSeq = 0;
    let visibleMsgLimit = GRP_PAGE_SIZE;
    let cachedHistory = [];
    let forceScrollBottom = false;

    const $ = (id) => document.getElementById(id);
    const me = () => (window.getCurrentUid ? window.getCurrentUid() : '');
    const meName = () => (window.currentUser && window.currentUser.username) || 'طالب';
    const db = () => (typeof firebase !== 'undefined' && firebase.apps.length ? firebase.database() : null);
    const ts = () => firebase.database.ServerValue.TIMESTAMP;
    const errText = (err) => (err && (err.code || err.message)) || 'خطأ';
    const gmsg = (msg, err) => { const el = $('grpStatus'); if (el) { el.textContent = msg || ''; el.style.color = err ? '#dc2626' : '#059669'; } };

    function extractTimestamp(m) {
        if (window.PrivateChatHelpers && typeof window.PrivateChatHelpers.extractMsgTimestamp === 'function') {
            return window.PrivateChatHelpers.extractMsgTimestamp(m);
        }
        if (!m || typeof m !== 'object') return 0;
        for (const raw of [m.createdAt, m.timestamp, m.sentAt, m.ts, m.time]) {
            if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
            if (typeof raw === 'string' && raw.trim()) {
                const n = Number(raw.trim());
                if (Number.isFinite(n) && n > 0) return n;
                const p = Date.parse(raw.trim());
                if (Number.isFinite(p) && p > 0) return p;
            }
        }
        return 0;
    }

    function getReadMap() {
        let localMap = {};
        try { localMap = JSON.parse(localStorage.getItem(GRP_READ_KEY) || '{}') || {}; } catch (_) { localMap = {}; }
        const merged = Object.assign({}, localMap);
        Object.keys(rtdbReadMap).forEach((gid) => {
            merged[gid] = Math.max(Number(merged[gid]) || 0, Number(rtdbReadMap[gid]) || 0);
        });
        return merged;
    }
    function markGroupRead(gid) {
        if (!gid) return;
        const now = Date.now();
        const map = getReadMap();
        map[gid] = Math.max(Number(map[gid]) || 0, now);
        try { localStorage.setItem(GRP_READ_KEY, JSON.stringify(map)); } catch (_) {}
        rtdbReadMap[gid] = map[gid];
        const d = db();
        const u = me();
        if (d && u) {
            d.ref('readState/' + u + '/' + gid).set(ts()).catch(() => {});
        }
        unreadGroups[gid] = 0;
        renderGroupList();
    }

    function fmtTime(val) {
        const ms = typeof val === 'number' ? val : extractTimestamp({ createdAt: val });
        if (!ms) return '';
        try { return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
        catch (_) { return ''; }
    }

    function clearPendingReply() {
        pendingReply = null;
        const bar = $('grpReplyBar');
        if (bar) { bar.classList.add('hidden'); bar.innerHTML = ''; }
    }

    function setPendingReply(who, snippet) {
        pendingReply = { who: String(who || 'عضو'), snippet: String(snippet || '...') };
        const bar = $('grpReplyBar');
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
        $('grpInput')?.focus();
    }

    function applyGrpSearchFilter() {
        const box = $('grpMessages');
        const inp = $('grpMsgSearchInput');
        if (!box || !inp) return;
        const q = inp.value.trim().toLowerCase();
        Array.from(box.children).forEach((el) => {
            const txt = (el.innerText || el.textContent || '').toLowerCase();
            el.classList.toggle('hidden', !!q && !txt.includes(q));
        });
    }

    function escapeHtml(str) {
        return String(str || '').replace(/[&<>"']/g, (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
    }

    function updateGroupHeaderMeta() {
        const titleEl = $('grpHeaderTitle');
        const subEl = $('grpHeaderSub');
        if (!titleEl) return;
        if (activeGid && activeMeta) {
            const isOwner = activeMeta.createdBy === me();
            const count = activeMeta.members ? Object.keys(activeMeta.members).length : 1;
            titleEl.textContent = activeMeta.name || 'غروب';
            if (subEl) {
                subEl.textContent = `${count} أعضاء${isOwner ? ' · أنت المشرف' : ''}`;
            }
        } else {
            titleEl.textContent = 'غروبات المذاكرة';
            if (subEl) subEl.textContent = 'اختر غروباً للدخول';
        }
    }

    function setChatRoomBodyState(isOpen) {
        document.body.classList.toggle('in-chat-room', !!isOpen);
        document.getElementById('appScreen')?.classList.toggle('in-chat-room', !!isOpen);
    }

    function renderGrpHeader() {
        const header = $('grpHeader');
        if (!header) return;
        header.innerHTML = '';
        header.classList.add('pm-header-bar');

        const leftBox = document.createElement('div');
        leftBox.className = 'pm-header-start';

        const backBtn = document.createElement('button');
        backBtn.id = 'grpBackBtn';
        backBtn.type = 'button';
        backBtn.className = 'pm-back-text-btn';
        backBtn.title = 'العودة لقائمة المحادثات';
        backBtn.innerHTML = '<svg class="ds-svg-icon" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg><span>رجوع</span>';
        backBtn.onclick = exitGroupToGroupsList;
        leftBox.appendChild(backBtn);

        const avatar = document.createElement('div');
        avatar.className = 'pm-header-avatar pm-group-avatar';
        avatar.innerHTML = '<svg class="ds-svg-icon" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
        leftBox.appendChild(avatar);

        const info = document.createElement('div');
        info.className = 'pm-header-user-info';
        info.innerHTML = `
            <div id="grpHeaderTitle" class="pm-header-name"></div>
            <div id="grpHeaderSub" class="pm-header-status"></div>
        `;
        leftBox.appendChild(info);

        const acts = document.createElement('div');
        acts.className = 'pm-room-header-tools';

        const membersBtn = document.createElement('button');
        membersBtn.id = 'grpMembersToggleBtn';
        membersBtn.type = 'button';
        membersBtn.className = 'pm-room-tool-btn pm-tool-icon-only-sm' + (activeGid ? '' : ' hidden');
        membersBtn.title = 'معلومات الغرفة والأعضاء';
        membersBtn.innerHTML = '<svg class="ds-svg-icon" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg><span class="pm-tool-label">الأعضاء</span>';
        membersBtn.onclick = () => {
            const box = $('grpAdminBox');
            if (!box) return;
            const willShow = box.classList.contains('hidden');
            box.classList.toggle('hidden', !willShow);
            membersBtn.classList.toggle('is-active', willShow);
            const inviteRow = box.querySelector('.pm-admin-invite-row');
            if (inviteRow && activeMeta) {
                inviteRow.classList.toggle('hidden', activeMeta.createdBy !== me());
            }
        };

        const wbBtn = document.createElement('button');
        wbBtn.id = 'grpWbToggleBtn';
        wbBtn.type = 'button';
        wbBtn.className = 'pm-room-tool-btn pm-tool-icon-only-sm' + (activeGid ? '' : ' hidden');
        wbBtn.title = 'السبورة التفاعلية';
        wbBtn.innerHTML = '<svg class="ds-svg-icon" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/></svg><span class="pm-tool-label">سبورة</span>';
        wbBtn.onclick = () => {
            const wbMount = $('grpWhiteboardMount');
            if (!grpWbInst && window.StudyWhiteboard && wbMount) {
                grpWbInst = window.StudyWhiteboard.mount(wbMount, { getRoomId: () => activeGid || 'group:default' });
            }
            if (!grpWbInst) return;
            const open = grpWbInst.toggle();
            wbBtn.classList.toggle('is-active', open);
        };

        const searchBtn = document.createElement('button');
        searchBtn.type = 'button';
        searchBtn.className = 'pm-room-tool-btn' + (activeGid ? '' : ' hidden');
        searchBtn.title = 'بحث في الرسائل';
        searchBtn.innerHTML = '<svg class="ds-svg-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
        searchBtn.onclick = () => {
            const inp = $('grpMsgSearchInput');
            if (!inp) return;
            const willShow = inp.classList.contains('hidden');
            inp.classList.toggle('hidden', !willShow);
            searchBtn.classList.toggle('is-active', willShow);
            if (willShow) inp.focus();
            else { inp.value = ''; applyGrpSearchFilter(); }
        };

        const aiBtn = document.createElement('button');
        aiBtn.type = 'button';
        aiBtn.className = 'pm-room-tool-btn pm-tool-ai' + (activeGid ? '' : ' hidden');
        aiBtn.title = 'تلخيص النقاش بالذكاء الاصطناعي';
        aiBtn.innerHTML = '<svg class="ds-svg-icon" viewBox="0 0 24 24"><path d="M12 3l1.9 5.8L20 10.7l-5.2 3.7L16.7 20 12 16.5 7.3 20l1.9-5.6L4 10.7l6.1-1.9z"/></svg><span>ملخص AI</span>';
        aiBtn.onclick = () => {
            if (window.VoiceComms && window.VoiceComms.summarizeVisibleChat) {
                const gname = (activeMeta && activeMeta.name) || 'الغروب';
                window.VoiceComms.summarizeVisibleChat(gname, 'grpMessages', 'grpAiSummaryBox');
            }
        };

        acts.append(searchBtn, wbBtn, aiBtn, membersBtn);
        header.append(leftBox, acts);
        updateGroupHeaderMeta();
    }

    function detachActiveGroupListeners() {
        if (msgRef && msgCb) {
            try { msgRef.off('value', msgCb); } catch (_) { try { msgRef.off(); } catch (__) {} }
        } else if (msgRef) {
            try { msgRef.off(); } catch (_) {}
        }
        msgRef = null;
        msgCb = null;

        if (groupRef && groupCb) {
            try { groupRef.off('value', groupCb); } catch (_) { try { groupRef.off(); } catch (__) {} }
        } else if (groupRef) {
            try { groupRef.off(); } catch (_) {}
        }
        groupRef = null;
        groupCb = null;
    }

    function detachAllGroupDirectoryListeners() {
        detachActiveGroupListeners();
        if (friendsRef) {
            try { friendsRef.off('value', friendsCb); } catch (_) { try { friendsRef.off(); } catch (__) {} }
            friendsRef = null; friendsCb = null;
        }
        if (userGroupsRef) {
            try { userGroupsRef.off('value', userGroupsCb); } catch (_) { try { userGroupsRef.off(); } catch (__) {} }
            userGroupsRef = null; userGroupsCb = null;
        }
        if (invRef) {
            try { invRef.off('value', invCb); } catch (_) { try { invRef.off(); } catch (__) {} }
            invRef = null; invCb = null;
        }
        if (readStateRef) {
            try { readStateRef.off('value', readStateCb); } catch (_) { try { readStateRef.off(); } catch (__) {} }
            readStateRef = null; readStateCb = null;
        }
        Object.keys(watchedGroupRefs).forEach((k) => {
            try { watchedGroupRefs[k].ref.off('value', watchedGroupRefs[k].cb); } catch (_) {}
        });
        watchedGroupRefs = {};
        watchedGroups = {};
        friendsListenUid = '';
        myGroupsListenUid = '';
    }

    function exitGroupToGroupsList() {
        openGroupSeq += 1;
        const shouldReturnToMessages = returnToMessagesOnExit;
        returnToMessagesOnExit = false;
        activeGid = null;
        activeMeta = null;
        cachedHistory = [];
        detachActiveGroupListeners();
        const wrap = document.querySelector('#section-groups .pm-wrap');
        if (wrap) {
            wrap.classList.remove('view-chat');
            wrap.classList.add('view-list');
        }
        $('section-groups')?.classList.remove('chat-open');
        setChatRoomBodyState(false);
        $('grpAdminBox')?.classList.add('hidden');
        const searchInp = $('grpMsgSearchInput');
        if (searchInp) { searchInp.classList.add('hidden'); searchInp.value = ''; }
        $('grpAiSummaryBox')?.classList.add('hidden');
        renderGrpHeader();
        const input = $('grpInput');
        const sendBtn = $('grpSend');
        if (input) { input.disabled = true; input.value = ''; }
        if (sendBtn) sendBtn.disabled = true;
        renderGroupList();

        if (shouldReturnToMessages && typeof window.openPrivateMessages === 'function') {
            window.openPrivateMessages($('navSocial'));
        }
    }
    window.exitGroupToGroupsList = exitGroupToGroupsList;

    window.openCreateGroupFromGroups = function () {
        if (typeof window.openPrivateMessages === 'function' && typeof window.openInlineCreateGroup === 'function') {
            window.openPrivateMessages($('navSocial'));
            window.openInlineCreateGroup();
        } else {
            const drawer = $('grpQuickCreateDrawer');
            if (drawer) {
                drawer.classList.toggle('hidden');
                if (!drawer.classList.contains('hidden')) $('grpName')?.focus();
            }
        }
    };

    function ensureEnhancedUi() {
        if (uiEnhanced) return;
        const chatSec = document.querySelector('#section-groups .pm-chat');
        const inputRow = document.querySelector('#section-groups .pm-input-row');
        const header = $('grpHeader');
        if (!chatSec || !inputRow || !header) return;
        uiEnhanced = true;

        renderGrpHeader();

        const wbMount = document.createElement('div');
        wbMount.id = 'grpWhiteboardMount';
        chatSec.insertBefore(wbMount, $('grpMessages'));
        if (window.StudyWhiteboard) {
            grpWbInst = window.StudyWhiteboard.mount(wbMount, {
                getRoomId: () => activeGid || 'group:default'
            });
        }

        const searchInp = document.createElement('input');
        searchInp.id = 'grpMsgSearchInput';
        searchInp.type = 'text';
        searchInp.className = 'vc-chat-search hidden';
        searchInp.placeholder = 'ابحث في رسائل الغروب...';
        searchInp.oninput = applyGrpSearchFilter;
        chatSec.insertBefore(searchInp, $('grpMessages'));

        const sumBox = document.createElement('div');
        sumBox.id = 'grpAiSummaryBox';
        sumBox.className = 'vc-ai-summary hidden';
        chatSec.insertBefore(sumBox, $('grpMessages'));

        const typingEl = document.createElement('div');
        typingEl.id = 'grpTypingIndicator';
        typingEl.className = 'vc-typing-line';
        chatSec.insertBefore(typingEl, inputRow);

        const replyBar = document.createElement('div');
        replyBar.id = 'grpReplyBar';
        replyBar.className = 'vc-reply-bar hidden';
        chatSec.insertBefore(replyBar, inputRow);

        if (window.VoiceComms) {
            typingCtrl = window.VoiceComms.attachTypingIndicator($('grpInput'), () => activeGid, typingEl);

            const tools = document.createElement('div');
            tools.className = 'vc-chat-tools';
            window.VoiceComms.mountVoiceNoteControl(tools, async (marker) => {
                await sendRawGroupText(marker);
            }, { getRoomId: () => activeGid });
            if (typeof window.VoiceComms.mountImageAttachControl === 'function') {
                window.VoiceComms.mountImageAttachControl(tools, async (marker) => {
                    await sendRawGroupText(marker);
                }, {
                    inputEl: $('grpInput'),
                    canSend: () => {
                        if (!activeGid) { gmsg('اختر غروباً أولاً', true); return false; }
                        return true;
                    }
                });
            }
            const noteBtn = document.createElement('button');
            noteBtn.type = 'button';
            noteBtn.className = 'vc-tool-icon-btn';
            noteBtn.title = 'مشاركة ملاحظتك الحالية مع الغروب';
            noteBtn.textContent = '📝';
            noteBtn.onclick = async () => {
                if (!activeGid) { gmsg('اختر غروباً أولاً', true); return; }
                const marker = window.VoiceComms.buildCurrentNoteShareMarker();
                if (!marker) { gmsg('افتح أو اكتب ملاحظة أولاً للمشاركة', true); return; }
                await sendRawGroupText(marker);
            };
            tools.appendChild(noteBtn);
            inputRow.insertBefore(tools, $('grpInput'));
        }
    }

    async function resolveProfileName(uid) {
        if (!uid) return 'عضو';
        if (uid === me()) return meName();
        if (profileNames[uid]) return profileNames[uid];
        const f = friends.find((x) => x.uid === uid);
        if (f && f.name) {
            profileNames[uid] = f.name;
            return f.name;
        }
        const d = db();
        if (!d) return uid.slice(0, 8) + '…';
        try {
            const snap = await d.ref('publicProfiles/' + uid + '/username').get();
            if (snap.exists() && snap.val()) {
                profileNames[uid] = String(snap.val());
                return profileNames[uid];
            }
        } catch (_) {}
        return uid.slice(0, 8) + '…';
    }

    function listenFriends() {
        const d = db(); const u = me();
        if (!d || !u || friendsListenUid === u) return;
        friendsListenUid = u;
        if (friendsRef) {
            try { friendsRef.off('value', friendsCb); } catch (_) {}
        }
        friendsRef = d.ref('friends/' + u);
        friendsCb = (snap) => {
            friends = [];
            snap.forEach((c) => {
                if (c.key !== u) {
                    const name = (c.val() || {}).name || 'صديق';
                    profileNames[c.key] = name;
                    friends.push({ uid: c.key, name });
                }
            });
            const sel = $('grpInviteSelect');
            if (sel) {
                sel.innerHTML = '';
                friends.forEach((f) => { const o = document.createElement('option'); o.value = f.uid; o.textContent = f.name; sel.appendChild(o); });
            }
        };
        friendsRef.on('value', friendsCb, () => {});
    }

    function watchGroupUnread(gid) {
        const d = db();
        if (!d || !gid || watchedGroups[gid]) return;
        watchedGroups[gid] = true;
        const ref = d.ref('messages/' + gid).orderByChild('createdAt').limitToLast(10);
        const cb = (snap) => {
            if (activeGid === gid) { markGroupRead(gid); return; }
            const readAt = getReadMap()[gid] || 0;
            let cnt = 0;
            snap.forEach((c) => {
                const m = c.val() || {};
                const mTs = extractTimestamp(m);
                if (m.senderId && m.senderId !== me() && mTs > readAt) {
                    cnt++;
                }
            });
            unreadGroups[gid] = cnt;
            renderGroupList();
        };
        ref.on('value', cb, () => {
            delete watchedGroups[gid];
            delete watchedGroupRefs[gid];
        });
        watchedGroupRefs[gid] = { ref, cb };
    }

    function listenMyGroups() {
        const d = db(); const u = me();
        if (!d || !u) return;
        if (myGroupsListenUid && myGroupsListenUid !== u) {
            detachAllGroupDirectoryListeners();
        }
        if (myGroupsListenUid === u) return;
        myGroupsListenUid = u;

        readStateRef = d.ref('readState/' + u);
        readStateCb = (snap) => {
            rtdbReadMap = (snap && snap.exists()) ? (snap.val() || {}) : {};
        };
        readStateRef.on('value', readStateCb, () => {});

        userGroupsRef = d.ref('userGroups/' + u);
        userGroupsCb = (snap) => {
            myGroups = {};
            snap.forEach((c) => {
                myGroups[c.key] = c.val() || {};
                watchGroupUnread(c.key);
            });
            renderGroupList();
        };
        userGroupsRef.on('value', userGroupsCb, (err) => gmsg('تعذر تحميل الغروبات: ' + errText(err), true));

        invRef = d.ref('public/groupInvites/' + u);
        invCb = (snap) => {
            const box = $('grpInvites');
            const sec = $('grpInvitesSection');
            if (!box) return;
            box.innerHTML = '';
            let any = false;
            snap.forEach((c) => {
                any = true;
                const inv = c.val() || {};
                const row = document.createElement('div');
                row.className = 'pm-invite-row';
                const span = document.createElement('span');
                span.textContent = `${inv.fromName || 'مشرف'} دعاك إلى «${inv.gname || 'غروب'}»`;
                const acts = document.createElement('div');
                acts.style.cssText = 'display:flex; gap:6px; flex-shrink:0;';
                const ok = document.createElement('button');
                ok.type = 'button';
                ok.className = 'pm-primary-action-btn';
                ok.style.padding = '5px 10px';
                ok.textContent = 'قبول';
                ok.onclick = () => acceptGroupInvite(c.key, inv);
                const no = document.createElement('button');
                no.type = 'button';
                no.className = 'pm-secondary-action-btn';
                no.style.padding = '5px 10px';
                no.textContent = 'رفض';
                no.onclick = () => d.ref('public/groupInvites/' + u + '/' + c.key).remove().catch((e) => gmsg('تعذر الرفض: ' + errText(e), true));
                acts.append(ok, no);
                row.append(span, acts);
                box.appendChild(row);
            });
            if (sec) sec.classList.toggle('hidden', !any);
        };
        invRef.on('value', invCb, () => {});
    }

    function renderGroupList() {
        const box = $('grpList'); if (!box) return;
        box.innerHTML = '';
        const keys = Object.keys(myGroups);
        if (!keys.length) {
            box.innerHTML = `
                <div class="pm-empty-messenger">
                    <div style="font-size:32px; margin-bottom:6px;">👥</div>
                    <div style="font-weight:700; font-size:13px; color:#0f172a;">لست عضواً في أي غروب بعد</div>
                    <div style="font-size:11.5px; color:var(--c-muted);">اضغط على «إنشاء غروب» بالأعلى لاختيار أصدقائك وبدء المحادثة</div>
                </div>
            `;
            return;
        }
        keys.forEach((gid) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'pm-friend' + (gid === activeGid ? ' active' : '');
            const gname = myGroups[gid].name || 'غروب';
            const unread = unreadGroups[gid] || 0;

            b.innerHTML = `
                <div class="pm-friend-avatar pm-group-avatar">
                    <svg class="ds-svg-icon" style="width:18px;height:18px;" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
                </div>
                <div class="pm-friend-info">
                    <span class="pm-friend-name">${escapeHtml(gname)}</span>
                    <span class="pm-friend-sub">مجموعة مذاكرة · انقر للدخول</span>
                </div>
                ${unread > 0 ? `<span class="pm-unread-badge">${unread > 9 ? '9+' : unread}</span>` : '<span class="pm-row-chevron">‹</span>'}
            `;
            b.onclick = () => openGroup(gid);
            box.appendChild(b);
        });
    }

    // ---- create (admin) ----
    window.grpCreate = async function () {
        const d = db(); const u = me();
        if (!d || !u) { gmsg('سجّل الدخول أولاً', true); return; }
        const name = String(($('grpName') && $('grpName').value) || '').trim().slice(0, 60);
        if (!name) { gmsg('اكتب اسم الغروب', true); return; }
        const gid = 'g_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
        try {
            await d.ref('conversations/' + gid).set({
                type: 'group', name, createdBy: u, createdAt: ts(),
                members: { [u]: true }
            });
            await d.ref('userGroups/' + u + '/' + gid).set({ name });
            if ($('grpName')) $('grpName').value = '';
            $('grpQuickCreateDrawer')?.classList.add('hidden');
            gmsg('تم إنشاء الغروب');
            openGroup(gid);
        } catch (err) { gmsg('تعذر إنشاء الغروب: ' + errText(err), true); }
    };

    // ---- invite (admin) ----
    window.grpInvite = async function () {
        const d = db();
        if (!activeGid || !activeMeta || activeMeta.createdBy !== me()) { gmsg('المشرف فقط يدعو الأعضاء', true); return; }
        const sel = $('grpInviteSelect');
        const uid = sel && sel.value;
        if (!uid) { gmsg('اختر صديقاً', true); return; }
        try {
            await d.ref('public/groupInvites/' + uid + '/' + activeGid).set({
                fromUid: me(), senderUid: me(), fromName: meName(), gname: activeMeta.name || 'غروب', createdAt: ts()
            });
            gmsg('تم إرسال الدعوة بنجاح');
        } catch (err) { gmsg('تعذر إرسال الدعوة: ' + errText(err), true); }
    };

    // ---- accept (invitee): join, then remove the invite ----
    async function acceptGroupInvite(gid, inv) {
        const d = db(); const u = me();
        if (!d || !u || !gid || acceptingGroupInvites.has(gid)) return;
        acceptingGroupInvites.add(gid);
        try {
            await d.ref('conversations/' + gid + '/members/' + u).set(true);
            await d.ref('userGroups/' + u + '/' + gid).set({ name: (inv && inv.gname) || 'غروب' });
            await d.ref('public/groupInvites/' + u + '/' + gid).remove();
            gmsg('انضممت إلى الغروب');
            window.openGroupChatRoom(gid, { returnToMessages: true });
        } catch (err) { gmsg('تعذر الانضمام: ' + errText(err), true); }
        finally { acceptingGroupInvites.delete(gid); }
    }

    function renderGroupMessagesFromCache(gid, preserveScroll) {
        const box = $('grpMessages');
        if (!box || activeGid !== gid) return;
        const prevScrollHeight = box.scrollHeight;
        const prevScrollTop = box.scrollTop;
        const wasNearBottom = (prevScrollHeight - prevScrollTop - box.clientHeight) < 80;

        box.innerHTML = '';
        const list = cachedHistory;
        const limit = Math.max(1, visibleMsgLimit);
        const hiddenCount = Math.max(0, list.length - limit);
        const shown = hiddenCount > 0 ? list.slice(hiddenCount) : list;

        if (hiddenCount > 0) {
            const olderWrap = document.createElement('div');
            olderWrap.style.cssText = 'text-align:center; padding:6px 0 10px;';
            const olderBtn = document.createElement('button');
            olderBtn.type = 'button';
            olderBtn.className = 'pm-secondary-action-btn';
            olderBtn.style.cssText = 'font-size:12px; padding:5px 12px;';
            olderBtn.textContent = `⬆️ عرض رسائل أقدم (${hiddenCount})`;
            olderBtn.onclick = () => {
                visibleMsgLimit += GRP_PAGE_SIZE;
                renderGroupMessagesFromCache(gid, true);
            };
            olderWrap.appendChild(olderBtn);
            box.appendChild(olderWrap);
        }

        const u = me();
        const frag = document.createDocumentFragment();
        shown.forEach(({ message: m }) => {
            const mine = m.senderId === u;
            const row = document.createElement('div');
            row.className = 'pm-msg ' + (mine ? 'pm-msg-mine' : 'pm-msg-theirs');

            const tStr = fmtTime(extractTimestamp(m));
            const cachedWho = mine ? '' : (m.senderName || (m.senderId && profileNames[m.senderId]) || 'عضو');
            const meta = document.createElement('div');
            meta.className = 'pm-msg-meta';
            meta.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px;';
            const whoSpan = document.createElement('span');
            whoSpan.textContent = [cachedWho, tStr].filter(Boolean).join(' · ');
            if (!mine && !m.senderName && m.senderId && !profileNames[m.senderId]) {
                resolveProfileName(m.senderId).then((resolved) => {
                    if (resolved && whoSpan.isConnected) {
                        whoSpan.textContent = [resolved, tStr].filter(Boolean).join(' · ');
                    }
                });
            }
            const rBtn = document.createElement('button');
            rBtn.type = 'button';
            rBtn.className = 'vc-msg-reply-btn';
            rBtn.textContent = '↩️';
            rBtn.title = 'رد على الرسالة';
            rBtn.onclick = () => {
                const senderLabel = mine ? 'أنت' : (m.senderName || (m.senderId && profileNames[m.senderId]) || 'عضو');
                setPendingReply(senderLabel, m.text || '');
            };
            meta.append(whoSpan, rBtn);
            row.appendChild(meta);

            const body = document.createElement('div');
            if (window.VoiceComms && window.VoiceComms.renderMessageBody) {
                window.VoiceComms.renderMessageBody(body, m.text || '', gid);
            } else {
                body.textContent = m.text || '';
            }
            row.appendChild(body);
            frag.appendChild(row);
        });
        box.appendChild(frag);
        applyGrpSearchFilter();

        if (preserveScroll) {
            const delta = box.scrollHeight - prevScrollHeight;
            box.scrollTop = Math.max(0, prevScrollTop + delta);
        } else if (forceScrollBottom || wasNearBottom) {
            box.scrollTop = box.scrollHeight;
            forceScrollBottom = false;
        }
    }

    // ---- open a group ----
    function openGroup(gid) {
        const d = db(); const u = me();
        if (!d || !u || !gid) return;
        const seq = ++openGroupSeq;
        activeGid = gid;
        visibleMsgLimit = GRP_PAGE_SIZE;
        cachedHistory = [];
        forceScrollBottom = true;
        clearPendingReply();
        markGroupRead(gid);
        detachActiveGroupListeners();

        const wrap = document.querySelector('#section-groups .pm-wrap');
        if (wrap) {
            wrap.classList.remove('view-list');
            wrap.classList.add('view-chat');
        }
        $('section-groups')?.classList.add('chat-open');
        setChatRoomBodyState(true);
        // Keep admin/members drawer tucked until user toggles it
        $('grpAdminBox')?.classList.add('hidden');

        renderGrpHeader();
        if (window.VoiceComms) {
            window.VoiceComms.joinRoom(gid).catch(() => {});
            if (typingCtrl) typingCtrl.registerRoom(gid);
        }
        if (grpWbInst) grpWbInst.switchRoom(gid);

        groupRef = d.ref('conversations/' + gid);
        groupCb = (snap) => {
            if (seq !== openGroupSeq || activeGid !== gid) return;
            if (!snap.exists()) {
                const titleEl = $('grpHeaderTitle');
                if (titleEl) titleEl.textContent = 'الغروب غير متاح';
                return;
            }
            activeMeta = snap.val() || {};
            updateGroupHeaderMeta();
            $('grpInput').disabled = false;
            $('grpSend').disabled = false;
            const inviteRow = $('grpAdminBox')?.querySelector('.pm-admin-invite-row');
            if (inviteRow) {
                inviteRow.classList.toggle('hidden', activeMeta.createdBy !== u);
            }
            drawMembers();
            renderGroupList();
        };
        groupRef.on('value', groupCb, (err) => gmsg('تعذر فتح الغروب: ' + errText(err), true));

        msgRef = d.ref('messages/' + gid);
        msgCb = (snap) => {
            if (seq !== openGroupSeq || activeGid !== gid) return;
            markGroupRead(gid);
            const byId = new Map();
            snap.forEach((c) => {
                if (c.key) byId.set(c.key, { id: c.key, message: c.val() || {} });
            });
            cachedHistory = Array.from(byId.values()).sort((a, b) => {
                const ta = extractTimestamp(a.message);
                const tb = extractTimestamp(b.message);
                return ta - tb || String(a.id).localeCompare(String(b.id));
            });
            renderGroupMessagesFromCache(gid, false);
        };
        msgRef.on('value', msgCb, (err) => gmsg('تعذر تحميل الرسائل: ' + errText(err), true));
        setTimeout(() => $('grpInput')?.focus(), 40);
    }

    async function drawMembers() {
        const box = $('grpMembers'); if (!box || !activeMeta) return;
        box.innerHTML = '';
        const members = activeMeta.members || {};
        for (const uid of Object.keys(members)) {
            const row = document.createElement('div');
            row.className = 'pm-member-row';
            const span = document.createElement('span');
            const label = await resolveProfileName(uid);
            span.textContent = (uid === activeMeta.createdBy ? '👑 ' : '👤 ') + label;
            row.appendChild(span);
            if (activeMeta.createdBy === me() && uid !== me()) {
                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'pm-secondary-action-btn';
                del.style.padding = '3px 8px';
                del.textContent = 'إخراج';
                del.onclick = () => db().ref('conversations/' + activeGid + '/members/' + uid).remove().catch((e) => gmsg('تعذر الإخراج: ' + errText(e), true));
                row.appendChild(del);
            }
            box.appendChild(row);
        }
    }

    async function sendRawGroupText(rawText) {
        const d = db();
        const u = me();
        let composed = String(rawText || '').trim();
        if (pendingReply && window.VoiceComms && typeof window.VoiceComms.encodeReplyPrefix === 'function') {
            composed = window.VoiceComms.encodeReplyPrefix(pendingReply.who, pendingReply.snippet) + composed;
        }
        const text = composed.slice(0, MAX_LEN);
        if (!text || !activeGid || !d || !u) return false;
        if (activeMeta && activeMeta.members && !activeMeta.members[u]) {
            gmsg('لم تعد عضواً في هذا الغروب', true);
            return false;
        }
        try {
            await d.ref('messages/' + activeGid).push().set({ senderId: u, text, createdAt: ts() });
            clearPendingReply();
            markGroupRead(activeGid);
            if (window.VoiceComms) window.VoiceComms.sendWs({ type: 'chat:typing', typing: false });
            return true;
        } catch (err) {
            gmsg('تعذر الإرسال: ' + errText(err), true);
            return false;
        }
    }

    async function sendGroupMessage() {
        const input = $('grpInput');
        const text = String(input.value || '').trim().slice(0, MAX_LEN);
        if (!text || !activeGid) return;
        input.value = '';
        const ok = await sendRawGroupText(text);
        if (!ok) input.value = text;
    }

    window.grpAcceptInvite = acceptGroupInvite;

    window.openGroupChatRoom = function (gid, opts) {
        returnToMessagesOnExit = !!(opts && opts.returnToMessages);
        window.openGroups($('navSocial'));
        if (gid) openGroup(gid);
    };

    window.openGroups = function (btnEl) {
        if (typeof showMainSection === 'function') showMainSection('groups', btnEl || $('navGroups'));
        else { document.querySelectorAll('.main-section').forEach((s) => s.classList.add('hidden')); $('section-groups')?.classList.remove('hidden'); }
        document.body.classList.add('in-messenger-view');
        document.getElementById('appScreen')?.classList.add('in-messenger-view');
        ensureEnhancedUi();
        const wrap = document.querySelector('#section-groups .pm-wrap');
        if (wrap && !activeGid) {
            wrap.classList.remove('view-chat');
            wrap.classList.add('view-list');
            setChatRoomBodyState(false);
        } else if (activeGid) {
            setChatRoomBodyState(true);
        }
        renderGrpHeader();
        listenFriends(); listenMyGroups();
    };

    window.addEventListener('ssp:auth-changed', () => {
        exitGroupToGroupsList();
        detachAllGroupDirectoryListeners();
        friends = [];
        myGroups = {};
        unreadGroups = {};
        rtdbReadMap = {};
        if (me()) {
            listenFriends();
            listenMyGroups();
        } else {
            renderGroupList();
        }
    });

    document.addEventListener('DOMContentLoaded', () => {
        ensureEnhancedUi();
        $('grpSend')?.addEventListener('click', sendGroupMessage);
        $('grpInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendGroupMessage(); } });
    });
})();
