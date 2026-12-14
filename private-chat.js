/* ==========================================================================
   private-chat.js
   Friends & Conversations Hub + Dedicated 1-on-1 Direct Chat View:
   - Clean Friends/Chats main list with live online dots & unread badges
   - Prominent "إنشاء غروب" inline multi-friend selector flow -> opens group room
   - Dedicated 1-on-1 Direct Chat view with clear "رجوع" button & tucked tools
   ========================================================================== */
(function () {
    const MAX_LEN = 500;
    const READ_STORE_KEY = 'ssp_pm_read_v1';
    let friends = [];
    let groupsMap = {};
    let groupInvites = [];
    let onlineMap = {};
    let unreadMap = {};
    let watchedLastMsg = {};
    let directPeers = {};
    let activeFriend = null;
    let activeConvId = null;
    let activeFilter = 'all'; // 'all' | 'friends' | 'groups'
    let listSearchQuery = '';
    let selectedGroupFriendUids = new Set();
    let msgRef = null;
    let friendsRef = null;
    let myGroupsListenDone = false;
    let typingCtrl = null;
    let uiEnhanced = false;
    let pendingReply = null;

    const $ = (id) => document.getElementById(id);
    const me = () => (window.getCurrentUid ? window.getCurrentUid() : '');
    const meName = () => (window.currentUser && window.currentUser.username) || 'طالب';
    const db = () => (typeof firebase !== 'undefined' && firebase.apps.length ? firebase.database() : null);
    const toast = (msg, err) => { if (typeof showToast === 'function') showToast(msg, !!err); };

    function getReadMap() {
        try { return JSON.parse(localStorage.getItem(READ_STORE_KEY) || '{}') || {}; } catch (_) { return {}; }
    }
    function markConvRead(convId) {
        if (!convId) return;
        const map = getReadMap();
        map[convId] = Date.now();
        try { localStorage.setItem(READ_STORE_KEY, JSON.stringify(map)); } catch (_) {}
        if (activeFriend) {
            unreadMap[activeFriend.uid] = 0;
            renderFriends();
        }
        if (window.BellNotifications && typeof window.BellNotifications.markConversationNotificationsRead === 'function') {
            window.BellNotifications.markConversationNotificationsRead(convId, activeFriend ? activeFriend.uid : '').catch(() => {});
        }
    }

    function convIdWith(otherUid) {
        return 'dm_' + [me(), otherUid].sort().join('_');
    }

    function fmtTime(ts) {
        if (!ts || typeof ts !== 'number') return '';
        try {
            return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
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
            const txt = (el.innerText || el.textContent || '').toLowerCase();
            el.classList.toggle('hidden', !!q && !txt.includes(q));
        });
    }

    function setChatRoomBodyState(isOpen) {
        document.body.classList.toggle('in-chat-room', !!isOpen);
        document.getElementById('appScreen')?.classList.toggle('in-chat-room', !!isOpen);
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
        activeFriend = null;
        activeConvId = null;
        if (msgRef) {
            msgRef.off();
            msgRef = null;
        }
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

    /* ---------- Inline Add Friend Drawer & Create Group Flow ---------- */
    window.toggleInlineAddFriend = function (forceOpen) {
        const drawer = $('pmAddFriendBoxWrap');
        const btn = $('pmToggleAddFriendBtn');
        if (!drawer) return;
        const willOpen = typeof forceOpen === 'boolean' ? forceOpen : drawer.classList.contains('hidden');
        drawer.classList.toggle('hidden', !willOpen);
        if (btn) btn.classList.toggle('is-active', willOpen);
        if (willOpen) {
            setTimeout(() => $('pmAddFriendInput')?.focus(), 20);
        }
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
        const listView = $('pmListMainView');
        const cgView = $('pmCreateGroupView');
        if (!listView || !cgView) return;
        selectedGroupFriendUids.clear();
        if ($('pmCgNameInput')) $('pmCgNameInput').value = '';
        if ($('pmCgFriendSearch')) $('pmCgFriendSearch').value = '';
        if ($('pmCgStatus')) $('pmCgStatus').textContent = '';

        // Switch to Friends/Chats list view first if currently inside a chat
        const wrap = document.querySelector('#section-messages .pm-wrap');
        if (wrap) {
            wrap.classList.remove('view-chat');
            wrap.classList.add('view-list');
        }
        $('section-messages')?.classList.remove('chat-open');
        setChatRoomBodyState(false);

        listView.classList.add('hidden');
        cgView.classList.remove('hidden');
        renderCreateGroupFriendsPicker();
        setTimeout(() => $('pmCgNameInput')?.focus(), 30);
    };

    window.closeInlineCreateGroup = function () {
        $('pmCreateGroupView')?.classList.add('hidden');
        $('pmListMainView')?.classList.remove('hidden');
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
                    fromName: meName(),
                    gname: name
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

        // 1) Mount collapsible Add Friend by ID inside drawer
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

        // Wire search and filter tabs
        $('pmListSearchInput')?.addEventListener('input', (e) => {
            listSearchQuery = String(e.target.value || '').trim().toLowerCase();
            renderFriends();
        });
        document.querySelectorAll('#section-messages .pm-filter-tab').forEach((tab) => {
            tab.onclick = () => {
                activeFilter = tab.dataset.filter || 'all';
                document.querySelectorAll('#section-messages .pm-filter-tab').forEach((t) => {
                    t.classList.toggle('active', t === tab);
                });
                renderFriends();
            };
        });
        $('pmCgFriendSearch')?.addEventListener('input', renderCreateGroupFriendsPicker);
        $('pmCgNameInput')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); window.submitInlineCreateGroup(); }
        });

        // 2) Direct Chat Header + hidden Search & AI Summary boxes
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

        // 3) Typing line + reply bar + voice note + share note controls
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
        if (!d || !fUid || watchedLastMsg[fUid]) return;
        const cid = convIdWith(fUid);
        watchedLastMsg[fUid] = true;
        d.ref('messages/' + cid).orderByChild('createdAt').limitToLast(5).on('value', (snap) => {
            if (activeConvId === cid) {
                markConvRead(cid);
                return;
            }
            const readAt = getReadMap()[cid] || 0;
            let cnt = 0;
            snap.forEach((child) => {
                const m = child.val() || {};
                if (m.senderId && m.senderId !== me() && typeof m.createdAt === 'number' && m.createdAt > readAt) {
                    cnt++;
                }
            });
            unreadMap[fUid] = cnt;
            renderFriends();
        }, () => {});
    }

    // ---- friends & groups sync ----
    function listenFriends() {
        const d = db();
        const u = me();
        if (!d || !u) return;

        if (!friendsRef) {
            friendsRef = d.ref('friends/' + u);
            friendsRef.on('value', (snap) => {
                friends = [];
                snap.forEach((child) => {
                    const v = child.val() || {};
                    if (child.key && child.key !== u) {
                        const fUid = child.key;
                        friends.push({ uid: fUid, name: v.name || v.id || 'صديق' });
                        if (onlineMap[fUid] === undefined) {
                            onlineMap[fUid] = false;
                            d.ref('publicProfiles/' + fUid + '/online').on('value', (s) => {
                                onlineMap[fUid] = s.val() === true;
                                renderFriends();
                                if (activeFriend && activeFriend.uid === fUid) {
                                    renderPmHeader();
                                }
                            });
                        }
                        watchFriendUnread(fUid);
                    }
                });
                renderFriends();
                if (!$('pmCreateGroupView')?.classList.contains('hidden')) {
                    renderCreateGroupFriendsPicker();
                }
            });
        }

        if (!myGroupsListenDone) {
            myGroupsListenDone = true;
            d.ref('userGroups/' + u).on('value', (snap) => {
                groupsMap = {};
                snap.forEach((c) => {
                    groupsMap[c.key] = c.val() || {};
                });
                renderFriends();
            });
            d.ref('public/groupInvites/' + u).on('value', (snap) => {
                groupInvites = [];
                snap.forEach((c) => {
                    groupInvites.push(Object.assign({ gid: c.key }, c.val() || {}));
                });
                renderInlineGroupInvites();
            });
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
            no.onclick = () => d && u && d.ref('public/groupInvites/' + u + '/' + inv.gid).remove();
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
                    <div style="font-size:12px; color:var(--c-muted);">أضف صديقاً عبر زر «إضافة صديق» أو أنشئ غروباً جديداً للمذاكرة.</div>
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

    // ---- open a 1-on-1 conversation with a friend or direct peer ----
    async function openChat(friend) {
        const d = db();
        if (!d || !me()) { toast('سجّل الدخول أولاً', true); return; }
        window.closeInlineCreateGroup();
        const fUid = String((friend && friend.uid) || '').trim();
        if (!fUid) return;
        const resolvedName = String((friend && friend.name) || (directPeers[fUid] && directPeers[fUid].name) || 'طالب').trim() || 'طالب';
        activeFriend = { uid: fUid, name: resolvedName };
        if (!friends.some((x) => x.uid === fUid)) {
            directPeers[fUid] = { uid: fUid, name: resolvedName };
        }
        activeConvId = (friend && friend.convId) || convIdWith(fUid);
        clearPendingReply();
        markConvRead(activeConvId);

        const wrap = document.querySelector('#section-messages .pm-wrap');
        if (wrap) {
            wrap.classList.remove('view-list');
            wrap.classList.add('view-chat');
        }
        $('section-messages')?.classList.add('chat-open');
        setChatRoomBodyState(true);

        renderFriends();
        renderPmHeader();
        $('pmInput').disabled = false;
        $('pmSend').disabled = false;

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
            const conversationRef = d.ref('conversations/' + activeConvId);
            const existingConversation = await conversationRef.once('value');
            if (!existingConversation.exists()) {
                // Create only if absent. A peer opening an existing DM must not
                // overwrite its creator/members record and trigger RTDB permission_denied.
                await conversationRef.set({
                    type: 'direct',
                    createdBy: me(),
                    createdAt: firebase.database.ServerValue.TIMESTAMP,
                    members: { [me()]: true, [fUid]: true }
                });
            } else {
                const conversation = existingConversation.val() || {};
                const members = conversation.members || {};
                if (members[me()] !== true || members[fUid] !== true) {
                    toast('المحادثة موجودة لكن عضويتها غير مكتملة؛ لا يمكن فتح الرسائل بأمان.', true);
                    return;
                }
            }
        } catch (err) {
            toast('تعذر تجهيز المحادثة للمكالمة والرسائل: ' + ((err && err.code) || err.message || 'خطأ'), true);
            return;
        }

        // The server verifies conversations/<dm_uid_uid> before accepting a
        // WebSocket room join or DM call ring. Join only after Firebase confirms
        // that this conversation record has been written.
        if (window.VoiceComms) {
            await window.VoiceComms.joinRoom(activeConvId);
            if (typingCtrl) typingCtrl.registerRoom(activeConvId);
        }
        listenMessages();
        setTimeout(() => $('pmInput')?.focus(), 40);
    }

    function listenMessages() {
        const d = db();
        if (msgRef) msgRef.off();
        // Load the complete conversation node and sort locally. Legacy messages
        // may lack createdAt or use older timestamp formats, so orderByChild +
        // limitToLast can silently omit history from the chat view.
        msgRef = d.ref('messages/' + activeConvId);
        msgRef.on('value', (snap) => {
            const box = $('pmMessages');
            if (!box) return;
            box.innerHTML = '';
            markConvRead(activeConvId);
            const history = [];
            snap.forEach((child) => history.push({ id: child.key, message: child.val() || {} }));
            history.sort((a, b) => {
                const ta = Number(a.message.createdAt) || 0;
                const tb = Number(b.message.createdAt) || 0;
                return ta - tb || String(a.id).localeCompare(String(b.id));
            });
            history.slice(-200).forEach(({ message: m }) => {
                const row = document.createElement('div');
                const mine = m.senderId === me();
                row.className = 'pm-msg ' + (mine ? 'pm-msg-mine' : 'pm-msg-theirs');

                const meta = document.createElement('div');
                meta.className = 'pm-msg-meta';
                meta.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px;';
                const tSpan = document.createElement('span');
                tSpan.textContent = fmtTime(m.createdAt) || '';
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
                    window.VoiceComms.renderMessageBody(body, m.text || '', activeConvId);
                } else {
                    body.textContent = m.text || '';
                }
                row.appendChild(body);
                box.appendChild(row);
            });
            applyMessageSearchFilter();
            box.scrollTop = box.scrollHeight;
        }, (err) => toast('تعذر تحميل الرسائل: ' + ((err && err.code) || 'خطأ'), true));
    }

    async function sendRawText(rawText) {
        let composed = String(rawText || '').trim();
        if (pendingReply && window.VoiceComms && typeof window.VoiceComms.encodeReplyPrefix === 'function') {
            composed = window.VoiceComms.encodeReplyPrefix(pendingReply.who, pendingReply.snippet) + composed;
        }
        const text = composed.slice(0, MAX_LEN);
        if (!text || !activeConvId) return false;
        const d = db();
        try {
            const messageRef = d.ref('messages/' + activeConvId).push();
            await messageRef.set({
                senderId: me(),
                text,
                createdAt: firebase.database.ServerValue.TIMESTAMP
            });
            if (activeFriend && activeFriend.uid && activeFriend.uid !== me()
                && window.BellNotifications && typeof window.BellNotifications.sendMessageNotification === 'function') {
                window.BellNotifications.sendMessageNotification({
                    recipientUid: activeFriend.uid,
                    chatId: activeConvId,
                    conversationId: activeConvId,
                    messageId: messageRef.key,
                    rawText: text
                }).catch((err) => {
                    console.warn('[dm] message notification write failed:', err && (err.code || err.message));
                    toast('أُرسلت الرسالة، لكن تعذر إنشاء إشعار الجرس للمستلم', true);
                });
            }
            clearPendingReply();
            markConvRead(activeConvId);
            if (window.VoiceComms) window.VoiceComms.sendWs({ type: 'chat:typing', typing: false });
            return true;
        } catch (err) {
            toast('تعذر إرسال الرسالة: ' + ((err && err.code) || 'خطأ'), true);
            return false;
        }
    }

    async function sendMessage() {
        const input = $('pmInput');
        const text = String(input.value || '').trim().slice(0, MAX_LEN);
        if (!text || !activeConvId) return;
        input.value = '';
        const ok = await sendRawText(text);
        if (!ok) input.value = text;
    }

    function syncDirectPeersFromBell(items) {
        const list = Array.isArray(items) ? items : (window.BellNotifications ? window.BellNotifications.getItems() : []);
        let changed = false;
        list.forEach((n) => {
            if (!n || n.type !== 'message' || !n.senderId || n.senderId === me()) return;
            const prev = directPeers[n.senderId];
            if (!prev || (n.senderName && prev.name === 'طالب')) {
                directPeers[n.senderId] = { uid: n.senderId, name: n.senderName || 'طالب' };
                changed = true;
            }
            if (window.NotificationUtils && window.NotificationUtils.isNotificationUnread(n)) {
                if (!unreadMap[n.senderId]) {
                    unreadMap[n.senderId] = 1;
                    changed = true;
                }
            }
        });
        if (changed) renderFriends();
    }

    window.addEventListener('ssp:notifications-updated', (e) => {
        syncDirectPeersFromBell(e && e.detail ? e.detail.items : null);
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

    document.addEventListener('DOMContentLoaded', () => {
        ensureEnhancedUi();
        $('pmSend')?.addEventListener('click', sendMessage);
        $('pmInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendMessage(); } });
    });
})();
