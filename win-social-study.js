let activeChatFriendId = '';

/* ==================== مشاركة المشاريع ==================== */
function resolveLocalProjectVideoUrl(idOrPath) {
    if (window.ImageServer && typeof window.ImageServer.resolveVideoUrl === 'function') {
        return window.ImageServer.resolveVideoUrl(idOrPath);
    }
    const str = String(idOrPath || '').trim();
    if (!str) return '';
    if (/^vid_[a-zA-Z0-9_-]{8,40}$/.test(str)) {
        return '/api/videos/' + str;
    }
    if (/^\/api\/videos\/(vid_[a-zA-Z0-9_-]{8,40})$/.test(str) || /^https?:\/\//i.test(str) || /^data:video\/(webm|mp4|ogg)/i.test(str)) {
        return str;
    }
    return '';
}

function resolveLocalProjectVideo(proj) {
    if (!proj || typeof proj !== 'object') return null;
    const raw = proj.video || {
        id: proj.videoId || '',
        url: proj.videoUrl || '',
        mime: proj.videoMime || ''
    };
    if (window.ShareProjectUtils && typeof window.ShareProjectUtils.normalizeShareVideoMeta === 'function') {
        return window.ShareProjectUtils.normalizeShareVideoMeta(raw, {
            allowDataUrl: true,
            resolveById: resolveLocalProjectVideoUrl
        });
    }
    const vid = String((raw && (raw.id || raw.videoId)) || '').trim();
    const mime = String((raw && (raw.mime || raw.videoMime)) || 'video/webm').toLowerCase().split(';')[0].trim();
    if (/^vid_[a-zA-Z0-9_-]{8,40}$/.test(vid)) {
        return { kind: 'id', id: vid, src: resolveLocalProjectVideoUrl(vid), mime };
    }
    const u = String((raw && (raw.src || raw.url || raw.videoUrl)) || '').trim();
    if (!u || /^blob:/i.test(u)) return null;
    if (/^\/api\/videos\/[a-zA-Z0-9_-]{8,40}$/.test(u) || /^https:\/\//i.test(u) || /^data:video\/(webm|mp4|ogg)/i.test(u)) {
        return { kind: /^data:/i.test(u) ? 'data' : 'url', id: '', src: u, mime };
    }
    return null;
}

function resolveLocalProjectImages(proj) {
    if (!proj || !Array.isArray(proj.images)) return [];
    const list = [];
    proj.images.slice(0, 4).forEach((item) => {
        if (!item) return;
        const rawId = String(item.id || '').trim();
        const isValidId = (window.ImageServer && typeof window.ImageServer.isValidImageId === 'function')
            ? window.ImageServer.isValidImageId(rawId)
            : /^(im|img)_[a-zA-Z0-9_-]{8,40}$/.test(rawId);
        if (item.kind === 'id' && isValidId) {
            const src = (window.ImageServer && typeof window.ImageServer.resolveUrl === 'function')
                ? window.ImageServer.resolveUrl(rawId)
                : ('/api/images/' + rawId);
            if (src) list.push({ kind: 'id', id: rawId, src });
        } else if (item.url || item.src) {
            const raw = String(item.url || item.src || '').trim();
            if (/^https:\/\//i.test(raw)) list.push({ kind: 'url', src: raw });
        }
    });
    return list;
}

function sanitizeStoredProjectEntry(proj) {
    if (!proj || typeof proj !== 'object') return proj;
    const copy = Object.assign({}, proj);
    const cleanVid = resolveLocalProjectVideo(copy);
    if (cleanVid) {
        copy.video = cleanVid;
        copy.videoId = cleanVid.id || '';
        copy.videoUrl = cleanVid.src || '';
        copy.videoMime = cleanVid.mime || '';
        copy.mediaType = 'video';
    } else {
        if (copy.video && typeof copy.video === 'object' && /^blob:/i.test(String(copy.video.url || copy.video.src || ''))) {
            copy.video = null;
        }
        if (/^blob:/i.test(String(copy.videoUrl || ''))) {
            copy.videoUrl = '';
        }
    }
    return copy;
}

function initSharedProjects() {
    let saved = null;
    try {
        saved = JSON.parse(localStorage.getItem('smartStudentSharedProjects') || 'null');
    } catch (_) {
        saved = null;
    }
    sharedProjects = Array.isArray(saved)
        ? saved.map(sanitizeStoredProjectEntry)
        : [];
    saveSharedProjects(false);
}

function saveSharedProjects(pushRemote = true) {
    try {
        localStorage.setItem('smartStudentSharedProjects', JSON.stringify(sharedProjects));
    } catch (err) {
        // Handle QuotaExceededError gracefully by stripping inline base64 videos first
        const stripped = sharedProjects.map((p) => {
            if (!p || typeof p !== 'object') return p;
            const c = Object.assign({}, p);
            if (c.video && /^data:/i.test(String(c.video.src || c.video.url || ''))) c.video = null;
            if (/^data:/i.test(String(c.videoUrl || ''))) c.videoUrl = '';
            return c;
        });
        try {
            localStorage.setItem('smartStudentSharedProjects', JSON.stringify(stripped));
            if (typeof showToast === 'function') showToast('مساحة التخزين المحلي ممتلئة — تم حفظ المشروع بدون فيديو مضمّن', true);
        } catch (_) {}
    }
    if (syncChannel) syncChannel.postMessage({ type: 'shared_projects_updated', projects: sharedProjects });
    if (pushRemote && freeDbUrl && firebaseAuthToken) syncSharedProjectsWithFreeDb(true);
}

window.addLocalSharedProject = function addLocalSharedProject(proj) {
    if (!Array.isArray(sharedProjects)) sharedProjects = [];
    const clean = sanitizeStoredProjectEntry(proj);
    sharedProjects.unshift(clean);
    saveSharedProjects(true);
    if (typeof window.renderSharedProjects === 'function') {
        window.renderSharedProjects();
    } else {
        renderSharedProjects();
    }
    return clean;
};

let __shareModalViewportCleanup = null;

function syncShareModalViewport() {
    const overlay = document.getElementById('shareProjectModal');
    if (!overlay || overlay.classList.contains('hidden')) return;
    const box = overlay.querySelector('.sp-modal-box');
    if (!box) return;

    const vv = window.visualViewport;
    const vvHeight = vv && Number(vv.height) > 0 ? vv.height : window.innerHeight;
    const vvOffsetTop = vv && Number.isFinite(vv.offsetTop) ? vv.offsetTop : 0;
    const isNarrow = window.innerWidth <= 640;

    let layout;
    if (window.ShareProjectUtils && typeof window.ShareProjectUtils.computeShareModalViewportLayout === 'function') {
        layout = window.ShareProjectUtils.computeShareModalViewportLayout({
            innerHeight: window.innerHeight,
            vvHeight,
            vvOffsetTop,
            paddingY: isNarrow ? 16 : 32,
            capHeight: 780
        });
    } else {
        const h = Math.max(240, Math.round(vvHeight));
        layout = {
            overlayTop: Math.max(0, Math.round(vvOffsetTop)),
            overlayHeight: h,
            modalMaxHeight: Math.min(780, Math.max(220, h - (isNarrow ? 16 : 32))),
            isKeyboardOpen: vvHeight < window.innerHeight - 80
        };
    }

    overlay.style.top = layout.overlayTop + 'px';
    overlay.style.height = layout.overlayHeight + 'px';
    overlay.style.bottom = 'auto';
    box.style.maxHeight = layout.modalMaxHeight + 'px';
}

function bindShareModalViewportListeners() {
    if (__shareModalViewportCleanup) return;
    const overlay = document.getElementById('shareProjectModal');
    const bodyEl = document.getElementById('shareProjModalBody');

    const onResize = () => syncShareModalViewport();
    const onKeyDown = (e) => {
        if (e.key === 'Escape') closeShareModal();
    };
    const onFocusIn = (e) => {
        syncShareModalViewport();
        const target = e.target;
        if (target && bodyEl && bodyEl.contains(target) && typeof target.scrollIntoView === 'function') {
            setTimeout(() => {
                try { target.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_) {}
            }, 90);
        }
    };

    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', onResize);
        window.visualViewport.addEventListener('scroll', onResize);
    }
    window.addEventListener('resize', onResize);
    document.addEventListener('keydown', onKeyDown);
    if (overlay) overlay.addEventListener('focusin', onFocusIn);

    __shareModalViewportCleanup = () => {
        if (window.visualViewport) {
            window.visualViewport.removeEventListener('resize', onResize);
            window.visualViewport.removeEventListener('scroll', onResize);
        }
        window.removeEventListener('resize', onResize);
        document.removeEventListener('keydown', onKeyDown);
        if (overlay) overlay.removeEventListener('focusin', onFocusIn);
        __shareModalViewportCleanup = null;
    };
}

function openShareModal() {
    const activeNote = (Array.isArray(notesList) && (notesList.find(n => n.id === activeNoteId) || notesList[0])) || null;
    const titleEl = document.getElementById('shareProjTitle');
    const contentEl = document.getElementById('shareProjContent');
    if (titleEl && !titleEl.value.trim()) titleEl.value = activeNote ? (activeNote.title || '') : '';
    if (contentEl && !contentEl.value.trim()) {
        const plain = typeof getEditorPlainText === 'function' ? getEditorPlainText() : '';
        contentEl.value = plain || (activeNote ? (activeNote.content || '') : '');
    }
    const overlay = document.getElementById('shareProjectModal');
    if (overlay) {
        overlay.classList.remove('hidden');
        const bodyEl = document.getElementById('shareProjModalBody');
        if (bodyEl) bodyEl.scrollTop = 0;
        bindShareModalViewportListeners();
        syncShareModalViewport();
    }
}
function closeShareModal() {
    const overlay = document.getElementById('shareProjectModal');
    if (overlay) {
        overlay.classList.add('hidden');
        overlay.style.top = '';
        overlay.style.height = '';
        overlay.style.bottom = '';
        const box = overlay.querySelector('.sp-modal-box');
        if (box) box.style.maxHeight = '';
    }
    if (typeof __shareModalViewportCleanup === 'function') {
        __shareModalViewportCleanup();
    }
}
function submitSharedProject() {
    const title = document.getElementById('shareProjTitle').value.trim(), domain = document.getElementById('shareProjDomain').value, content = document.getElementById('shareProjContent').value.trim();
    if (!title || !content) { showToast('يرجى إدخال عنوان المشروع ومحتواه', true); return; }
    sharedProjects.unshift({ id: Date.now(), author: currentUser ? currentUser.username : 'طالب', authorId: currentUser ? currentUser.id : '#1001', title, domain, content, likes: 0, dislikes: 0, userReactions: {}, comments: [] });
    saveSharedProjects(true); closeShareModal(); renderSharedProjects(); showToast('تم نشر مشروعك بنجاح 🚀');
}
function toggleProjectReaction(projectId, reactionType) {
    const proj = sharedProjects.find(p => String(p.id) === String(projectId)); if (!proj) return;
    const actorKey = (currentUser && currentUser.id) ? currentUser.id : 'guest_user';
    if (!proj.userReactions || typeof proj.userReactions !== 'object') proj.userReactions = {};
    const prev = proj.userReactions[actorKey] || null;
    if (prev === 'like') proj.likes = Math.max(0, (proj.likes || 0) - 1);
    if (prev === 'dislike') proj.dislikes = Math.max(0, (proj.dislikes || 0) - 1);
    if (prev === reactionType) { delete proj.userReactions[actorKey]; showToast('تم إلغاء التفاعل'); }
    else { proj.userReactions[actorKey] = reactionType; if (reactionType === 'like') { proj.likes = (proj.likes || 0) + 1; showToast('أعجبك المشروع 👍'); } else { proj.dislikes = (proj.dislikes || 0) + 1; showToast('تم تسجيل ديسلايك 👎'); } }
    saveSharedProjects(true); renderSharedProjects();
}
function toggleCommentsDrawer(projectId) { if (openCommentsDrawerIds.has(projectId)) openCommentsDrawerIds.delete(projectId); else openCommentsDrawerIds.add(projectId); renderSharedProjects(); }
function addProjectComment(projectId) {
    const inp = document.getElementById(`commentInput-${projectId}`), text = inp ? inp.value.trim() : ''; if (!text) { showToast('اكتب تعليقاً أولاً', true); return; }
    const proj = sharedProjects.find(p => String(p.id) === String(projectId)); if (!proj) return;
    if (!Array.isArray(proj.comments)) proj.comments = [];
    proj.comments.push({ author: currentUser ? currentUser.username : 'طالب', text }); openCommentsDrawerIds.add(projectId);
    saveSharedProjects(true); renderSharedProjects(); showToast('تم إضافة تعليقك 💬');
}

const expandedLocalProjectIds = new Set();

function buildLocalProjectMeta(proj) {
    const spu = window.ShareProjectUtils;
    if (spu && typeof spu.parseProjectContentMeta === 'function') {
        return spu.parseProjectContentMeta(proj && proj.content, proj, {
            allowDataUrl: true,
            resolveVideoUrl: resolveLocalProjectVideoUrl,
            resolveImageUrl: (id) => (window.ImageServer && typeof window.ImageServer.resolveUrl === 'function')
                ? window.ImageServer.resolveUrl(id)
                : ('/api/images/' + id)
        });
    }
    return {
        cleanText: String((proj && proj.content) || '').trim(),
        summaryText: String((proj && proj.content) || '').trim(),
        techSpecs: [],
        images: resolveLocalProjectImages(proj),
        tags: Array.isArray(proj && proj.tags) ? proj.tags : [],
        link: '',
        video: resolveLocalProjectVideo(proj)
    };
}

function sendProjectSummaryToNotes(proj, meta) {
    const m = meta || buildLocalProjectMeta(proj);
    const videoNotePart = (m.video && m.video.src && !/^data:/i.test(m.video.src))
        ? ('\nرابط الفيديو: ' + m.video.src)
        : '';
    const summary = `مشروع: ${proj.title || 'بدون عنوان'} (${proj.domain || 'عام'})\nبواسطة: ${proj.authorName || proj.author || 'طالب'}\n\n${m.cleanText || ''}${videoNotePart}${m.link ? '\nالرابط: ' + m.link : ''}`;
    if (typeof window.appendToActiveNote === 'function') {
        window.appendToActiveNote(summary, 'تم حفظ المشروع في دفتر ملاحظاتك');
    } else {
        openProjectInNotebook(proj.id);
    }
}

function buildLocalCommentsDrawer(proj) {
    const drawer = document.createElement('div');
    drawer.className = 'comments-drawer';
    if (Array.isArray(proj.comments) && proj.comments.length) {
        proj.comments.forEach(c => {
            const row = document.createElement('div');
            row.className = 'comment-item-box sp-comment-row';
            const body = document.createElement('div');
            body.className = 'sp-comment-body';
            const st = document.createElement('strong');
            st.style.color = 'var(--ds-accent, #2563eb)';
            st.textContent = `${c.author || 'طالب'}: `;
            const sp = document.createElement('span');
            sp.textContent = c.text || '';
            body.append(st, sp);
            row.appendChild(body);
            drawer.appendChild(row);
        });
    } else {
        const emptyC = document.createElement('div');
        emptyC.style.cssText = 'font-size:12px;color:#64748b;margin-bottom:8px;';
        emptyC.textContent = 'لا توجد تعليقات بعد.';
        drawer.appendChild(emptyC);
    }
    const form = document.createElement('div');
    form.className = 'sp-comment-form';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.id = `commentInput-${proj.id}`;
    inp.className = 'sp-comment-input';
    inp.placeholder = 'اكتب تعليقاً...';
    inp.setAttribute('aria-label', 'اكتب تعليقاً');
    inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            addProjectComment(proj.id);
        }
    });
    const sendB = document.createElement('button');
    sendB.type = 'button';
    sendB.className = 'sp-comment-submit';
    sendB.textContent = 'إرسال';
    sendB.onclick = () => addProjectComment(proj.id);
    form.append(inp, sendB);
    drawer.appendChild(form);
    return drawer;
}

function renderSharedProjects() {
    const feed = document.getElementById('sharedProjectsFeed');
    if (!feed) return;
    const spu = window.ShareProjectUtils;
    if (!spu || typeof spu.buildProjectCardElement !== 'function') return;

    feed.innerHTML = '';
    if (!Array.isArray(sharedProjects) || !sharedProjects.length) {
        const empty = document.createElement('div');
        empty.className = 'sp-empty-state';
        empty.textContent = 'لا توجد مشاريع منشورة بعد. اضغط على «+ نشر مشروع» لإضافة أول مشروع.';
        feed.appendChild(empty);
        return;
    }

    const actorKey = (currentUser && currentUser.id) ? currentUser.id : 'guest_user';
    sharedProjects.forEach(proj => {
        const meta = buildLocalProjectMeta(proj);
        const commentsCount = Array.isArray(proj.comments) ? proj.comments.length : 0;
        const isDrawerOpen = openCommentsDrawerIds.has(proj.id);
        const myReaction = (proj.userReactions && proj.userReactions[actorKey]) || null;
        const likesCount = Number(proj.likes) || 0;

        const card = spu.buildProjectCardElement(proj, meta, {
            likesCount,
            commentsCount,
            userLiked: myReaction === 'like',
            commentsOpen: isDrawerOpen,
            isExpanded: expandedLocalProjectIds.has(proj.id),
            canDelete: false,
            onSendToNotes: (p, m) => sendProjectSummaryToNotes(p, m),
            onOpenDetails: (p, m) => spu.openProjectDetailDialog(p, m, {
                onSendToNotes: (dp, dm) => sendProjectSummaryToNotes(dp, dm)
            }),
            onCopyLink: (p, m) => {
                const linkToCopy = m.link || (window.location ? window.location.href : '') || `${p.title || ''}`;
                if (typeof copyTextToClipboard === 'function') copyTextToClipboard(linkToCopy, 'تم نسخ الرابط');
            },
            onToggleExpand: (p) => {
                if (expandedLocalProjectIds.has(p.id)) expandedLocalProjectIds.delete(p.id);
                else expandedLocalProjectIds.add(p.id);
                renderSharedProjects();
            },
            onToggleLike: (p) => toggleProjectReaction(p.id, 'like'),
            onToggleComments: (p) => toggleCommentsDrawer(p.id),
            onShare: async (p, m) => {
                const socialUtils = window.SocialActionsUtils;
                if (socialUtils && typeof socialUtils.buildProjectShareData === 'function' && typeof socialUtils.shareCardContent === 'function') {
                    const payload = socialUtils.buildProjectShareData(p, m);
                    await socialUtils.shareCardContent(payload);
                } else if (typeof copyTextToClipboard === 'function') {
                    copyTextToClipboard(`${p.title || ''}\n\n${m.cleanText || ''}`.trim(), 'تم نسخ الرابط');
                }
            },
            onImageClick: (src, caption) => {
                if (typeof openProjectImageLightbox === 'function') {
                    openProjectImageLightbox(src, caption);
                }
            },
            commentsDrawer: isDrawerOpen ? buildLocalCommentsDrawer(proj) : null
        });
        if (card) feed.appendChild(card);
    });
}

function getProjectStatusBadge(proj) {
    const status = proj.status || 'ready';
    if (status === 'draft') return `<span style="background:rgba(234,179,8,0.15); color:#ca8a04; font-size:11px; padding:2px 8px; border-radius:6px; font-weight:700;">قيد العمل ⏳</span>`;
    return `<span style="background:rgba(16,185,129,0.15); color:#047857; font-size:11px; padding:2px 8px; border-radius:6px; font-weight:700;">مكتمل ✅</span>`;
}

function showStudentProfileModal(author, authorId) {
    let modal = document.getElementById('studentProfileModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'studentProfileModal';
        modal.className = 'modal-overlay';
        modal.onclick = (e) => { if (e.target === modal) modal.classList.add('hidden'); };
        document.body.appendChild(modal);
    }
    modal.innerHTML = `
        <div class="modal-box" onclick="event.stopPropagation()" style="max-width:380px; text-align:center;">
            <div style="width:64px; height:64px; border-radius:50%; background:var(--accent); color:#fff; font-size:24px; font-weight:bold; display:flex; align-items:center; justify-content:center; margin:0 auto 12px;">👤</div>
            <h3 style="color:#0f172a; margin-bottom:4px; overflow-wrap:anywhere; word-break:break-word;" class="sensitive-content">${escapeHtml(author || 'طالب')}</h3>
            <div style="font-size:13px; color:var(--accent); font-weight:700; margin-bottom:12px;" class="player-id-pill">${escapeHtml(authorId || '#1001')}</div>
            <p style="font-size:12px; color:#64748b; line-height:1.6; margin-bottom:16px;">طالب نشط في مرساة طالب. يشارك بانتظام في المشاريع البرمجية والمناظرات العلمية.</p>
            <div style="display:flex; gap:8px; justify-content:center;">
                <button type="button" class="btn" onclick="document.getElementById('studentProfileModal').classList.add('hidden')" style="background:#cbd5e1; color:#0f172a; font-size:12px;">إغلاق</button>
            </div>
        </div>
    `;
    modal.classList.remove('hidden');
}

function openProjectPreview(projectId) {
    const proj = sharedProjects.find(p => String(p.id) === String(projectId));
    if (!proj) return;
    const meta = buildLocalProjectMeta(proj);
    const spu = window.ShareProjectUtils;
    if (spu && typeof spu.openProjectDetailDialog === 'function') {
        spu.openProjectDetailDialog(proj, meta, {
            onSendToNotes: (p, m) => sendProjectSummaryToNotes(p, m)
        });
    }
}

function openProjectInNotebook(projectId) {
    const proj = sharedProjects.find(p => String(p.id) === String(projectId));
    if (!proj) return;
    const videoMeta = resolveLocalProjectVideo(proj);
    if (typeof jumpToSection === 'function') jumpToSection('projects', 'notes');
    if (typeof createNewNote === 'function') createNewNote();
    const titleEl = document.getElementById('activeNoteTitle');
    if (titleEl) {
        titleEl.value = `مشروع: ${proj.title}`;
        if (typeof updateCurrentNoteTitle === 'function') updateCurrentNoteTitle();
    }
    const editor = document.getElementById('wordRichEditor');
    if (editor) {
        const videoSnippet = (videoMeta && videoMeta.src && !/^data:/i.test(videoMeta.src))
            ? `<p><b>رابط الفيديو:</b> ${escapeHtml(videoMeta.src)}</p>`
            : (videoMeta ? `<p><b>نوع المشروع:</b> مشروع فيديو</p>` : '');
        editor.innerHTML = `<h2>${escapeHtml(proj.title)}</h2><p><b>المجال:</b> ${escapeHtml(proj.domain)} | <b>بواسطة:</b> ${escapeHtml(proj.author)} (${escapeHtml(proj.authorId || '#1001')})</p>${videoSnippet}<pre style="background:#f1f5f9; padding:12px; border-radius:8px; direction:ltr; text-align:left;">${escapeHtml(proj.content)}</pre>`;
        if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
    }
    showToast('تم فتح المشروع في دفتر الملاحظات بنجاح 📝');
}

function markProjectUseful(projectId) {
    showToast('شكراً لتصويتك بأن المشروع مفيد! 👍');
}

function reportProject(projectId) {
    showToast('تم إرسال بلاغ عن المشروع للمراجعة الإدارية ⚠️');
}


/* ==================== غرفة المذاكرة ==================== */
function selectChatFriend(friendId, friendName) {
    activeChatFriendId = String(friendId || '').trim();
    renderStudyRoomMembers();
    if (activeChatFriendId && typeof pollRoomMessagesFromFreeDb === 'function') {
        pollRoomMessagesFromFreeDb();
    }
    if (typeof showToast === 'function' && activeChatFriendId) {
        showToast(`غرفة المحادثة مع ${friendName || activeChatFriendId} (${activeChatFriendId}) 💬`);
    }
}

function initStudyRoom() {
    const savedFriends = JSON.parse(localStorage.getItem('smartStudentStudyFriends') || 'null');
    studyRoomFriends = Array.isArray(savedFriends) ? savedFriends : [];
    updateStudyPomodoroDisplay();
    // When Firebase RTDB is active, bindStudyRoomPublicSync in app.js owns #onlineStudentsList and #studyChatMessages.
    const fbActive = typeof firebase !== 'undefined' && firebase.apps && firebase.apps.length > 0;
    if (!fbActive) {
        renderStudyRoomMembers();
    }
    if (typeof startRoomMessagesPolling === 'function') startRoomMessagesPolling();
}
function saveStudyRoomFriends() { localStorage.setItem('smartStudentStudyFriends', JSON.stringify(studyRoomFriends)); }
function openAddFriendModal() { document.getElementById('friendNameOrIdInput').value = ''; document.getElementById('friendTopicInput').value = ''; document.getElementById('lookupUserResultBox').textContent = ''; document.getElementById('addFriendModal').classList.remove('hidden'); setTimeout(() => document.getElementById('friendNameOrIdInput').focus(), 30); }
function closeAddFriendModal() { document.getElementById('addFriendModal').classList.add('hidden'); }
async function submitAddFriend() {
    const raw = (document.getElementById('friendNameOrIdInput')?.value || '').trim();
    const topic = (document.getElementById('friendTopicInput')?.value || '').trim();
    if (!raw) { showToast('اكتب اسم الصديق أو الـ ID أولاً', true); return; }

    let name = raw;
    let studentId = '';
    const idMatch = raw.match(/#\d{2,6}/);
    if (idMatch) {
        studentId = idMatch[0];
        name = raw.replace(idMatch[0], '').trim();
    } else if (/^\d{3,6}$/.test(raw)) {
        studentId = '#' + raw;
    }

    let matchedUid = '';
    if (typeof lookupRegisteredUserById === 'function') {
        const matchedUser = await lookupRegisteredUserById();
        if (matchedUser) {
            name = matchedUser.username || name || `طالب ${matchedUser.id}`;
            studentId = matchedUser.id || studentId;
            matchedUid = matchedUser.uid || '';
        }
    }

    const cleanSid = studentId.replace(/^#/, '');
    if (!matchedUid && cleanSid && typeof window.resolveUidByStudentId === 'function') {
        matchedUid = await window.resolveUidByStudentId(cleanSid);
    }

    if (!matchedUid) {
        showToast('لم يتم العثور على طالب مسجل بهذا الـ ID. تأكد من الرقم الصحيح.', true);
        return;
    }

    const myUid = window.getCurrentUid ? window.getCurrentUid() : '';
    if (myUid && typeof firebase !== 'undefined' && firebase.apps.length) {
        try {
            await firebase.database().ref(`friends/${myUid}/${matchedUid}`).set({
                uid: matchedUid,
                id: cleanSid,
                name: name || `طالب #${cleanSid}`,
                addedAt: Date.now()
            });
            if (window.BellNotifications && typeof window.BellNotifications.sendFriendRequestNotification === 'function') {
                window.BellNotifications.sendFriendRequestNotification({ recipientUid: matchedUid }).catch(() => {});
            }
        } catch (_) {}
    }

    if (!studyRoomFriends.some(f => f.studentId === '#' + cleanSid)) {
        studyRoomFriends.push({ name: name || `طالب #${cleanSid}`, studentId: '#' + cleanSid, status: topic || 'متصل للمذاكرة 📚' });
        saveStudyRoomFriends();
    }
    activeChatFriendId = '#' + cleanSid;
    closeAddFriendModal();
    showToast(`تمت إضافة ${name} (#${cleanSid}) إلى أصدقائك ✅`);
}
function renderStudyRoomMembers() {
    if (typeof firebase !== 'undefined' && firebase.apps && firebase.apps.length > 0 && window.ACTIVE_STUDY_CHANNEL) return;
    const container = document.getElementById('onlineStudentsList'); if (!container) return; container.innerHTML = '';
    const meDiv = document.createElement('div'); meDiv.style.marginBottom = '10px'; meDiv.style.fontSize = '13px';
    meDiv.innerHTML = `🟢 <strong class="sensitive-content">${escapeHtml(currentUser ? currentUser.username : 'أنت')}</strong> <span class="player-id-pill">${escapeHtml(currentUser ? currentUser.id : '#1001')}</span> <span style="color:#64748b;font-size:11px;">(أنت)</span>`;
    container.appendChild(meDiv);
    studyRoomFriends.forEach(f => {
        const isSelected = activeChatFriendId === f.studentId;
        const div = document.createElement('div');
        div.style.marginBottom = '10px';
        div.style.fontSize = '13px';
        div.style.cursor = 'pointer';
        div.style.padding = '6px 8px';
        div.style.borderRadius = '8px';
        div.style.background = isSelected ? 'rgba(56, 189, 248, 0.14)' : 'transparent';
        div.style.border = isSelected ? '1px solid rgba(56, 189, 248, 0.45)' : '1px solid transparent';
        div.onclick = () => selectChatFriend(f.studentId, f.name);
        div.innerHTML = `🟢 <strong class="sensitive-content">${escapeHtml(f.name)}</strong> <span class="player-id-pill">${escapeHtml(f.studentId)}</span> ${isSelected ? '<span style="color:#2563eb;font-size:11px;font-weight:bold;">(غرفة المحادثة النشطة)</span>' : ''}<div style="color:#64748b;font-size:11px;padding-right:18px;">${escapeHtml(f.status)}</div>`;
        container.appendChild(div);
    });
    const totalOnline = 1 + studyRoomFriends.length;
    const countBadge = document.getElementById('studyActiveCountBadge');
    if (countBadge) {
        countBadge.textContent = totalOnline <= 1 ? '🟢 متصل الآن' : (totalOnline === 2 ? '🟢 طالبان متصلان' : `🟢 ${totalOnline} طلاب متصلون`);
    }
}
function announceStudyStatus() { const st = document.getElementById('myStudyStatus').value; appendStudyChatMessage('النظام', `${currentUser ? currentUser.username : 'أنت'} غيّر حالته إلى: ${st}`, false); }
async function sendStudyMessage() {
    const inp = document.getElementById('studyChatInput');
    const txt = (inp?.value || '').trim();
    if (!txt) return;

    const senderName = currentUser ? currentUser.username : 'أنت';
    const senderId = currentUser ? currentUser.id : '#1001';
    const targetFriendId = activeChatFriendId || (studyRoomFriends[0]?.studentId || '');
    const msgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    if (typeof registerSeenStudyMessage === 'function') {
        registerSeenStudyMessage(msgId);
    }

    appendStudyChatMessage(senderName, txt, true);
    if (inp) inp.value = '';

    if (syncChannel) {
        syncChannel.postMessage({
            type: 'room_chat',
            id: msgId,
            sender: senderName,
            senderId,
            toId: targetFriendId,
            text: txt
        });
    }

    if (typeof sendRoomMessageToFreeDb === 'function' && freeDbUrl && firebaseAuthToken) {
        const sentToPair = targetFriendId
            ? await sendRoomMessageToFreeDb({
                id: msgId,
                sender: senderName,
                senderId,
                toId: targetFriendId,
                roomCode: battleRoomInfo?.code || '#ROOM-101',
                text: txt,
                sentAt: Date.now()
            }, targetFriendId)
            : true;

        const sentToRoom = await sendRoomMessageToFreeDb({
            id: msgId,
            sender: senderName,
            senderId,
            toId: targetFriendId,
            roomCode: battleRoomInfo?.code || '#ROOM-101',
            text: txt,
            sentAt: Date.now()
        }, '');

        if (!sentToPair && !sentToRoom && typeof showToast === 'function') {
            showToast('تعذر إرسال الرسالة عبر الخادم؛ تحقق من الاتصال أو الصلاحيات', true);
        }
    }
}
function appendStudyChatMessage(sender, text, isSelf) {
    const box = document.getElementById('studyChatMessages'), div = document.createElement('div');
    div.className = 'chat-msg ' + (isSelf ? 'chat-msg-user' : 'chat-msg-other');
    div.innerHTML = `<div style="font-size:11px;opacity:0.8;margin-bottom:3px;"><strong>${escapeHtml(sender)}</strong></div><div class="sensitive-content">${escapeHtml(text)}</div>`;
    box.appendChild(div); box.scrollTop = box.scrollHeight;
}
function updateStudyPomodoroDisplay() { const m = String(Math.floor(studyPomoSeconds / 60)).padStart(2, '0'), s = String(studyPomoSeconds % 60).padStart(2, '0'); document.getElementById('studyPomodoroTimer').textContent = `${m}:${s}`; }
function setStudyPomodoroMode(mode) { clearInterval(studyPomoInterval); studyPomoRunning = false; studyPomoMode = mode; studyPomoSeconds = mode === 'focus' ? 25 * 60 : 5 * 60; document.getElementById('studyPomoModeBadge').textContent = mode === 'focus' ? '🎯 وقت التركيز' : '☕ استراحة قصيرة'; document.getElementById('studyPomoToggleBtn').textContent = '▶️ بدء'; updateStudyPomodoroDisplay(); }
function toggleStudyPomodoro() {
    const btn = document.getElementById('studyPomoToggleBtn');
    if (studyPomoRunning) { clearInterval(studyPomoInterval); studyPomoRunning = false; btn.textContent = '▶️ بدء'; }
    else { studyPomoRunning = true; btn.textContent = '⏸️ إيقاف'; studyPomoInterval = setInterval(() => { if (studyPomoSeconds > 0) { studyPomoSeconds--; updateStudyPomodoroDisplay(); } else { clearInterval(studyPomoInterval); studyPomoRunning = false; btn.textContent = '▶️ بدء'; playGentleChime(); showToast(studyPomoMode === 'focus' ? 'انتهى وقت التركيز!' : 'انتهت الاستراحة!'); } }, 1000); }
}
