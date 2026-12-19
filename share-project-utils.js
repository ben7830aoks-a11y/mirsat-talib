(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.ShareProjectUtils = factory();
    }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    /**
     * Computes viewport-safe dimensions for #shareProjectModal and .sp-modal-box
     * so the scrollable form body and bottom Publish/Cancel footer stay visible
     * even when mobile virtual keyboards reduce visualViewport height.
     */
    function computeShareModalViewportLayout(params) {
        const p = params || {};
        const innerHeight = Number(p.innerHeight) > 0 ? Number(p.innerHeight) : 844;
        const vvHeight = Number(p.vvHeight) > 0 ? Number(p.vvHeight) : innerHeight;
        const vvOffsetTop = Number.isFinite(Number(p.vvOffsetTop)) ? Math.max(0, Number(p.vvOffsetTop)) : 0;
        const paddingY = Number.isFinite(Number(p.paddingY)) ? Math.max(0, Number(p.paddingY)) : 24;
        const capHeight = Number(p.capHeight) > 0 ? Number(p.capHeight) : 780;

        const overlayTop = Math.round(vvOffsetTop);
        const overlayHeight = Math.max(240, Math.round(vvHeight));
        const availableBoxHeight = Math.max(220, overlayHeight - paddingY);
        const modalMaxHeight = Math.min(capHeight, availableBoxHeight);
        const isKeyboardOpen = vvHeight < innerHeight - 80;

        return {
            overlayTop,
            overlayHeight,
            modalMaxHeight,
            isKeyboardOpen
        };
    }

    /**
     * Normalizes comma / Arabic-comma separated tags into a clean deduplicated list.
     */
    function parseShareTags(rawTags, maxTags) {
        const limit = Number(maxTags) > 0 ? Number(maxTags) : 6;
        const source = Array.isArray(rawTags)
            ? rawTags
            : String(rawTags || '').split(/[,،]+/);
        const clean = [];
        for (let i = 0; i < source.length; i++) {
            const normalized = String(source[i] || '')
                .replace(/[\[\]\r\n]+/g, ' ')
                .trim()
                .replace(/^#+/, '')
                .trim()
                .slice(0, 24);
            if (normalized && clean.indexOf(normalized) === -1) {
                clean.push(normalized);
                if (clean.length >= limit) break;
            }
        }
        return clean;
    }

    /**
     * Validates an HTTPS URL cleanly for preview/repository links and remote image URLs.
     */
    function sanitizeShareHttpsUrl(rawUrl) {
        const trimmed = String(rawUrl || '').trim();
        if (!trimmed) return '';
        try {
            const parsed = new URL(trimmed);
            if (parsed.protocol === 'https:') return parsed.href;
        } catch (_) {}
        return '';
    }

    const VIDEO_ID_RE = /^vid_[a-zA-Z0-9_-]{8,40}$/;
    const MAX_LOCAL_VIDEO_BYTES = Math.floor(2.2 * 1024 * 1024);

    /**
     * Validates persistent video URLs (/api/videos/..., https://..., or optional data:video/*;base64,...)
     * and strictly rejects temporary blob: URLs that break across reloads or devices.
     */
    function sanitizeShareVideoUrl(rawUrl, options) {
        const opts = options || {};
        const trimmed = String(rawUrl || '').trim();
        if (!trimmed) return '';
        if (/^blob:/i.test(trimmed)) return '';
        if (/^\/api\/videos\/[a-zA-Z0-9_-]{8,40}$/.test(trimmed)) {
            return trimmed;
        }
        if (opts.allowDataUrl && /^data:video\/(webm|mp4|ogg)(?:;[a-z0-9.+-]+=[^;,]+)*;base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
            return trimmed;
        }
        try {
            const parsed = new URL(trimmed);
            if (parsed.protocol === 'https:') return parsed.href;
            if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') && /^\/api\/videos\/[a-zA-Z0-9_-]{8,40}$/.test(parsed.pathname)) {
                return parsed.href;
            }
        } catch (_) {}
        return '';
    }

    function normalizeVideoMime(rawMime) {
        const base = String(rawMime || '').toLowerCase().split(';')[0].trim();
        if (base === 'video/mp4' || base === 'video/ogg' || base === 'video/webm') {
            return base;
        }
        return 'video/webm';
    }

    /**
     * Normalizes a video attachment descriptor and strips invalid or temporary blob: sources.
     */
    function normalizeShareVideoMeta(rawVideo, options) {
        if (!rawVideo) return null;
        const opts = options || {};
        const allowDataUrl = Boolean(opts.allowDataUrl);
        const resolveById = typeof opts.resolveById === 'function'
            ? opts.resolveById
            : function (id) { return '/api/videos/' + id; };

        if (typeof rawVideo === 'string') {
            const trimmed = rawVideo.trim();
            if (VIDEO_ID_RE.test(trimmed)) {
                return {
                    kind: 'id',
                    id: trimmed,
                    src: resolveById(trimmed),
                    mime: 'video/webm'
                };
            }
            const safeUrl = sanitizeShareVideoUrl(trimmed, { allowDataUrl: allowDataUrl });
            if (!safeUrl) return null;
            return {
                kind: /^data:/i.test(safeUrl) ? 'data' : 'url',
                id: '',
                src: safeUrl,
                mime: 'video/webm'
            };
        }

        if (typeof rawVideo !== 'object') return null;
        const rawId = String(rawVideo.id || rawVideo.videoId || '').trim();
        const mime = normalizeVideoMime(rawVideo.mime || rawVideo.videoMime);
        if (VIDEO_ID_RE.test(rawId)) {
            const safeGiven = sanitizeShareVideoUrl(rawVideo.src || rawVideo.url || '', { allowDataUrl: false });
            return {
                kind: 'id',
                id: rawId,
                src: safeGiven || resolveById(rawId),
                mime: mime
            };
        }

        const safeUrl = sanitizeShareVideoUrl(rawVideo.src || rawVideo.url || rawVideo.videoUrl || '', { allowDataUrl: allowDataUrl });
        if (!safeUrl) return null;

        return {
            kind: /^data:/i.test(safeUrl) ? 'data' : 'url',
            id: '',
            src: safeUrl,
            mime: mime
        };
    }

    function canPersistVideoDataUrlLocally(byteSize, maxLocalBytes) {
        const limit = Number(maxLocalBytes) > 0 ? Number(maxLocalBytes) : MAX_LOCAL_VIDEO_BYTES;
        const size = Number(byteSize);
        return Number.isFinite(size) && size > 0 && size <= limit;
    }

    function buildVideoShareMetaLines(videoMeta) {
        const normalized = normalizeShareVideoMeta(videoMeta, { allowDataUrl: false });
        if (!normalized) return [];
        const lines = [];
        if (normalized.kind === 'id' && normalized.id) {
            lines.push('[pvideo:' + normalized.id + ']');
        } else if (normalized.src) {
            lines.push('[pvideourl:' + normalized.src + ']');
        }
        if (normalized.mime) {
            lines.push('[pvideomime:' + normalized.mime + ']');
        }
        return lines;
    }

    function formatRelativeTimeAr(ts) {
        const num = Number(ts || 0);
        if (!num) return 'الآن';
        const diffSec = Math.max(0, Math.floor((Date.now() - num) / 1000));
        if (diffSec < 60) return 'الآن';
        const mins = Math.floor(diffSec / 60);
        if (mins < 60) return `منذ ${mins} د`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 24) return `منذ ${hrs} س`;
        const days = Math.floor(hrs / 24);
        if (days < 7) return `منذ ${days} ي`;
        try {
            return new Date(num).toLocaleDateString('ar-DZ');
        } catch (_) {
            return '';
        }
    }

    function parseProjectContentMeta(rawContent, proj, options) {
        const opts = options || {};
        const pObj = proj && typeof proj === 'object' ? proj : {};
        const resolveApiUrl = typeof opts.resolveApiUrl === 'function'
            ? opts.resolveApiUrl
            : (p) => p;
        const resolveImageUrl = typeof opts.resolveImageUrl === 'function'
            ? opts.resolveImageUrl
            : (id) => resolveApiUrl('/api/images/' + id);
        const resolveVideoUrl = typeof opts.resolveVideoUrl === 'function'
            ? opts.resolveVideoUrl
            : (id) => resolveApiUrl('/api/videos/' + id);
        const isValidImageId = typeof opts.isValidImageId === 'function'
            ? opts.isValidImageId
            : (id) => /^(im|img)_[a-zA-Z0-9_-]{8,40}$/.test(String(id || '').trim());
        const allowDataUrl = opts.allowDataUrl !== undefined ? Boolean(opts.allowDataUrl) : Boolean(pObj.__localFallback);

        const images = [];
        const tags = [];
        let link = '';
        let inlineVideoId = '';
        let inlineVideoUrl = '';
        let inlineVideoMime = '';
        const lines = String(rawContent || pObj.content || '').split(/\r?\n/);
        const cleanLines = [];

        lines.forEach((line) => {
            const trimmed = line.trim();
            const imgIdMatch = trimmed.match(/^\[pimg:([a-zA-Z0-9_-]{8,40})\]$/);
            if (imgIdMatch) {
                const id = imgIdMatch[1];
                const imgSrc = isValidImageId(id) ? resolveImageUrl(id) : '';
                if (imgSrc) images.push({ kind: 'id', id, src: imgSrc });
                return;
            }
            const imgUrlMatch = trimmed.match(/^\[pimgurl:(https:\/\/[^\s\]]+)\]$/);
            if (imgUrlMatch) {
                const safeUrl = sanitizeShareHttpsUrl(imgUrlMatch[1]);
                if (safeUrl) images.push({ kind: 'url', src: safeUrl });
                return;
            }
            const vidIdMatch = trimmed.match(/^\[pvideo:(vid_[a-zA-Z0-9_-]{8,40})\]$/);
            if (vidIdMatch) {
                inlineVideoId = vidIdMatch[1];
                return;
            }
            const vidUrlMatch = trimmed.match(/^\[pvideourl:([^\s\]]+)\]$/);
            if (vidUrlMatch) {
                inlineVideoUrl = vidUrlMatch[1];
                return;
            }
            const vidMimeMatch = trimmed.match(/^\[pvideomime:(video\/[a-z0-9.+-]+)\]$/i);
            if (vidMimeMatch) {
                inlineVideoMime = vidMimeMatch[1].toLowerCase();
                return;
            }
            const tagsMatch = trimmed.match(/^\[ptags:([^\]\n]+)\]$/);
            if (tagsMatch) {
                parseShareTags(tagsMatch[1], 6).forEach((cleanTag) => {
                    if (cleanTag && tags.length < 6 && !tags.includes(cleanTag)) tags.push(cleanTag);
                });
                return;
            }
            const linkMatch = trimmed.match(/^\[plink:(https:\/\/[^\s\]]+)\]$/);
            if (linkMatch) {
                const safeLink = sanitizeShareHttpsUrl(linkMatch[1]);
                if (safeLink && !link) link = safeLink;
                return;
            }
            cleanLines.push(line);
        });

        if (Array.isArray(pObj.images) && !images.length) {
            pObj.images.slice(0, 4).forEach((item) => {
                if (!item) return;
                const rawId = String(item.id || '').trim();
                if (item.kind === 'id' && isValidImageId(rawId)) {
                    const imgSrc = resolveImageUrl(rawId);
                    if (imgSrc) images.push({ kind: 'id', id: rawId, src: imgSrc });
                } else if (item.url || item.src) {
                    const safe = sanitizeShareHttpsUrl(item.url || item.src);
                    if (safe) images.push({ kind: 'url', src: safe });
                }
            });
        }

        if (Array.isArray(pObj.tags) && !tags.length) {
            pObj.tags.slice(0, 6).forEach((t) => {
                const s = String(t || '').trim().slice(0, 24);
                if (s && !tags.includes(s)) tags.push(s);
            });
        }

        const video = normalizeShareVideoMeta(
            pObj.video || {
                id: pObj.videoId || inlineVideoId,
                url: pObj.videoUrl || inlineVideoUrl,
                mime: pObj.videoMime || inlineVideoMime
            },
            { allowDataUrl, resolveById: resolveVideoUrl }
        );

        const fullCleanText = cleanLines.join('\n').trim();
        const techSpecs = [];
        const summaryLines = [];
        const techLineRe = /^(?:[•\-*]\s*)?(?:عدد الشرائح|المدة الإجمالية|المدة|الحركة|الانتقال|الأبعاد|اسم الملف)\s*:/;
        const webmFileRe = /\b[\w.-]+\.(?:webm|mp4|mov)\b/i;

        cleanLines.forEach((rawLine) => {
            const line = String(rawLine || '').trim();
            if (!line) {
                if (summaryLines.length && summaryLines[summaryLines.length - 1] !== '') {
                    summaryLines.push('');
                }
                return;
            }
            if (techLineRe.test(line)) {
                techSpecs.push(line.replace(/^[•\-*]\s*/, ''));
                return;
            }
            if (webmFileRe.test(line) && line.length < 90 && !/https?:\/\//i.test(line)) {
                techSpecs.push(line.replace(/^[•\-*]\s*/, ''));
                return;
            }
            summaryLines.push(rawLine);
        });

        return {
            cleanText: fullCleanText,
            summaryText: summaryLines.join('\n').trim(),
            techSpecs,
            images: images.slice(0, 4),
            tags,
            link,
            video
        };
    }

    function closeAllProjectCardMenus(doc) {
        const d = doc || (typeof document !== 'undefined' ? document : null);
        if (!d) return;
        d.querySelectorAll('.sp-card-menu.is-open').forEach((m) => m.classList.remove('is-open'));
        d.querySelectorAll(".sp-more-btn[aria-expanded='true']").forEach((b) => b.setAttribute('aria-expanded', 'false'));
    }

    function openProjectDetailDialog(proj, meta, options) {
        const opts = options || {};
        const doc = opts.document || (typeof document !== 'undefined' ? document : null);
        if (!doc || !proj) return false;
        const modal = doc.getElementById('spProjectDetailModal');
        const titleEl = doc.getElementById('spDetailTitle');
        const bodyEl = doc.getElementById('spDetailBody');
        if (!modal || !bodyEl) return false;
        closeAllProjectCardMenus(doc);

        const safeMeta = meta || parseProjectContentMeta(proj.content, proj);
        const authorName = String(proj.authorName || proj.author || 'طالب').trim();
        const imgServer = opts.imageServer || (typeof window !== 'undefined' ? window.ImageServer : null);

        if (titleEl) {
            titleEl.setAttribute('dir', 'auto');
            titleEl.textContent = proj.title || 'تفاصيل المشروع';
        }
        bodyEl.innerHTML = '';

        const authorLine = doc.createElement('div');
        authorLine.className = 'sp-detail-meta';
        const relTime = formatRelativeTimeAr(proj.createdAt);
        const parts = [authorName];
        if (proj.domain) parts.push(proj.domain);
        if (relTime) parts.push(relTime);
        authorLine.textContent = parts.join(' · ');
        bodyEl.appendChild(authorLine);

        if (safeMeta.video && safeMeta.video.src) {
            const vWrap = doc.createElement('div');
            vWrap.className = 'sp-media-rounded sp-video-soft-wrap';
            const vEl = doc.createElement('video');
            vEl.className = 'sp-video-player';
            vEl.controls = true;
            vEl.playsInline = true;
            vEl.setAttribute('playsinline', '');
            vEl.preload = 'metadata';
            vEl.setAttribute('aria-label', proj.title || 'فيديو المشروع');
            const showPoster = () => {
                vWrap.classList.add('is-poster-fallback');
                const poster = doc.createElement('div');
                poster.className = 'sp-media-poster-fallback is-compact';
                poster.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><polygon points="10 9 15 12 10 15 10 9"/></svg><span class="sp-poster-title">معاينة الفيديو غير متوفرة حالياً</span>';
                vWrap.replaceChildren(poster);
            };
            if (imgServer && typeof imgServer.attachSafeVideo === 'function') {
                imgServer.attachSafeVideo(
                    vEl,
                    safeMeta.video.id || safeMeta.video.src,
                    (safeMeta.images[0] && safeMeta.images[0].src) || '',
                    showPoster
                );
            } else {
                vEl.addEventListener('error', showPoster);
                vEl.src = safeMeta.video.src;
                if (safeMeta.images[0] && safeMeta.images[0].src) vEl.poster = safeMeta.images[0].src;
            }
            vWrap.appendChild(vEl);
            bodyEl.appendChild(vWrap);
        }

        const detailImages = safeMeta.video ? safeMeta.images.slice(1) : safeMeta.images;
        if (detailImages && detailImages.length) {
            const imgBox = doc.createElement('div');
            imgBox.className = 'sp-detail-media';
            const img = doc.createElement('img');
            img.alt = proj.title || 'معاينة المشروع';
            img.referrerPolicy = 'no-referrer';
            const onErr = () => {
                const fb = doc.createElement('div');
                fb.className = 'sp-media-poster-fallback is-compact is-image-soft';
                fb.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5L5 20"/></svg><span class="sp-poster-title">المعاينة غير متوفرة حالياً</span>';
                imgBox.replaceChildren(fb);
            };
            if (imgServer && typeof imgServer.attachSafeImage === 'function') {
                imgServer.attachSafeImage(img, detailImages[0].id || detailImages[0].src, onErr);
            } else {
                img.onerror = onErr;
                img.src = detailImages[0].src;
            }
            imgBox.appendChild(img);
            bodyEl.appendChild(imgBox);
        }

        if (safeMeta.summaryText || safeMeta.cleanText) {
            const desc = doc.createElement('div');
            desc.className = 'sp-detail-desc';
            desc.setAttribute('dir', 'auto');
            desc.textContent = safeMeta.summaryText || safeMeta.cleanText;
            bodyEl.appendChild(desc);
        }

        if (safeMeta.tags && safeMeta.tags.length) {
            const tagsEl = doc.createElement('div');
            tagsEl.className = 'sp-detail-tags';
            tagsEl.textContent = safeMeta.tags.map((t) => `#${t}`).join('  ·  ');
            bodyEl.appendChild(tagsEl);
        }

        if (safeMeta.techSpecs && safeMeta.techSpecs.length) {
            const specWrap = doc.createElement('div');
            specWrap.className = 'sp-detail-specs';
            const specTitle = doc.createElement('div');
            specTitle.className = 'sp-detail-specs-title';
            specTitle.textContent = 'معلومات تقنية';
            specWrap.appendChild(specTitle);
            safeMeta.techSpecs.forEach((line) => {
                const row = doc.createElement('div');
                row.className = 'sp-detail-spec-row';
                const colonIdx = line.indexOf(':');
                if (colonIdx > 0) {
                    const k = doc.createElement('span');
                    k.className = 'sp-spec-key';
                    k.textContent = line.slice(0, colonIdx).trim();
                    const v = doc.createElement('span');
                    v.className = 'sp-spec-val';
                    v.setAttribute('dir', 'auto');
                    v.textContent = line.slice(colonIdx + 1).trim();
                    row.append(k, v);
                } else {
                    row.textContent = line;
                }
                specWrap.appendChild(row);
            });
            bodyEl.appendChild(specWrap);
        }

        const footRow = doc.createElement('div');
        footRow.className = 'sp-detail-actions';
        if (safeMeta.link) {
            const linkEl = doc.createElement('a');
            linkEl.href = safeMeta.link;
            linkEl.target = '_blank';
            linkEl.rel = 'noopener noreferrer';
            linkEl.className = 'sp-detail-link-btn';
            linkEl.textContent = 'فتح رابط المشروع';
            footRow.appendChild(linkEl);
        }
        if (typeof opts.onSendToNotes === 'function') {
            const noteBtn = doc.createElement('button');
            noteBtn.type = 'button';
            noteBtn.className = 'sp-detail-secondary-btn';
            noteBtn.textContent = 'إرسال إلى الملاحظات';
            noteBtn.onclick = () => {
                modal.classList.add('hidden');
                opts.onSendToNotes(proj, safeMeta);
            };
            footRow.appendChild(noteBtn);
        }
        if (footRow.childElementCount) {
            bodyEl.appendChild(footRow);
        }

        modal.classList.remove('hidden');
        return true;
    }

    /**
     * Single shared project card component used identically across desktop and mobile
     * (and across both cloud and local fallback renders).
     */
    function buildProjectCardElement(proj, meta, options) {
        const opts = options || {};
        const doc = opts.document || (typeof document !== 'undefined' ? document : null);
        if (!doc || !proj) return null;

        const safeMeta = meta || parseProjectContentMeta(proj.content, proj);
        const authorName = String(proj.authorName || proj.author || 'طالب').trim();
        const likesCount = Math.max(0, Number(opts.likesCount) || 0);
        const commentsCount = Math.max(0, Number(opts.commentsCount) || 0);
        const userLiked = Boolean(opts.userLiked);
        const commentsOpen = Boolean(opts.commentsOpen);
        const isExpanded = Boolean(opts.isExpanded);
        const canDelete = Boolean(opts.canDelete && typeof opts.onDelete === 'function');
        const imgServer = opts.imageServer || (typeof window !== 'undefined' ? window.ImageServer : null);

        const card = doc.createElement('article');
        card.className = 'sp-card project-feed-card sp-social-card';
        card.setAttribute('data-project-id', String(proj.id || ''));

        // 1. Calm Top Row: Avatar, Title/Author/Date, and ••• Overflow Menu
        const topRow = doc.createElement('div');
        topRow.className = 'sp-card-top sp-social-top';

        const authorWrap = doc.createElement('div');
        authorWrap.className = 'sp-author-wrap';

        const avatar = doc.createElement('div');
        avatar.className = 'sp-author-avatar sp-social-avatar';
        avatar.textContent = authorName.charAt(0).toUpperCase() || 'ط';

        const authorMeta = doc.createElement('div');
        authorMeta.className = 'sp-author-meta';

        const titleEl = doc.createElement('h4');
        titleEl.className = 'sp-card-title sp-social-title';
        titleEl.setAttribute('dir', 'auto');
        titleEl.textContent = proj.title || 'مشروع بدون عنوان';

        const authorSub = doc.createElement('div');
        authorSub.className = 'sp-author-sub sp-social-meta';
        const relTime = formatRelativeTimeAr(proj.createdAt);
        const metaParts = [authorName];
        if (relTime) metaParts.push(relTime);
        authorSub.textContent = metaParts.join(' · ');

        authorMeta.append(titleEl, authorSub);
        authorWrap.append(avatar, authorMeta);

        const menuWrap = doc.createElement('div');
        menuWrap.className = 'sp-menu-wrap';

        const moreBtn = doc.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'sp-more-btn';
        moreBtn.setAttribute('aria-label', 'خيارات المشروع');
        moreBtn.setAttribute('aria-haspopup', 'menu');
        moreBtn.setAttribute('aria-expanded', 'false');
        moreBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';

        const menuPop = doc.createElement('div');
        menuPop.className = 'sp-card-menu';
        menuPop.setAttribute('role', 'menu');
        menuPop.setAttribute('dir', 'rtl');

        moreBtn.onclick = (ev) => {
            if (ev && ev.stopPropagation) ev.stopPropagation();
            const willOpen = !menuPop.classList.contains('is-open');
            closeAllProjectCardMenus(doc);
            if (willOpen) {
                menuPop.classList.add('is-open');
                moreBtn.setAttribute('aria-expanded', 'true');
            }
        };

        const addMenuItem = (label, onClick, isDanger) => {
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = 'sp-menu-item' + (isDanger ? ' is-danger' : '');
            btn.setAttribute('role', 'menuitem');
            btn.textContent = label;
            btn.onclick = (ev) => {
                if (ev && ev.stopPropagation) ev.stopPropagation();
                onClick(btn);
            };
            menuPop.appendChild(btn);
            return btn;
        };

        if (typeof opts.onSendToNotes === 'function') {
            addMenuItem('إرسال إلى الملاحظات', () => {
                closeAllProjectCardMenus(doc);
                opts.onSendToNotes(proj, safeMeta);
            });
        }

        if (typeof opts.onOpenDetails === 'function') {
            addMenuItem('عرض التفاصيل', () => {
                closeAllProjectCardMenus(doc);
                opts.onOpenDetails(proj, safeMeta);
            });
        }

        if (typeof opts.onCopyLink === 'function') {
            addMenuItem('نسخ الرابط', () => {
                closeAllProjectCardMenus(doc);
                opts.onCopyLink(proj, safeMeta);
            });
        }

        if (canDelete) {
            let confirmTimer = null;
            addMenuItem('حذف', (btn) => {
                if (btn.dataset.confirm === '1') {
                    clearTimeout(confirmTimer);
                    closeAllProjectCardMenus(doc);
                    opts.onDelete(proj);
                    return;
                }
                btn.dataset.confirm = '1';
                btn.textContent = 'تأكيد الحذف؟';
                confirmTimer = setTimeout(() => {
                    btn.dataset.confirm = '';
                    btn.textContent = 'حذف';
                }, 3000);
            }, true);
        }

        menuWrap.append(moreBtn, menuPop);
        topRow.append(authorWrap, menuWrap);
        card.appendChild(topRow);

        // 2. Body: Short calm text, max 2 subtle tags, soft rounded media preview/poster
        const displayText = safeMeta.summaryText || '';
        if (displayText) {
            const isLong = displayText.length > 220 || displayText.split('\n').length > 4;
            const contentEl = doc.createElement('p');
            contentEl.className = 'sp-social-text' + (isLong && !isExpanded ? ' is-clamped' : '');
            contentEl.setAttribute('dir', 'auto');
            contentEl.textContent = displayText;
            card.appendChild(contentEl);

            if (isLong && typeof opts.onToggleExpand === 'function') {
                const toggleMoreBtn = doc.createElement('button');
                toggleMoreBtn.type = 'button';
                toggleMoreBtn.className = 'sp-expand-link';
                toggleMoreBtn.textContent = isExpanded ? 'عرض أقل' : 'عرض المزيد';
                toggleMoreBtn.onclick = () => opts.onToggleExpand(proj);
                card.appendChild(toggleMoreBtn);
            }
        }

        const subtleTags = [];
        if (proj.domain && proj.domain !== 'عام') subtleTags.push({ label: proj.domain, type: 'domain' });
        (safeMeta.tags || []).forEach((t) => {
            if (subtleTags.length < 2) subtleTags.push({ label: `#${t}`, raw: t, type: 'tag' });
        });
        if (subtleTags.length) {
            const tagsRow = doc.createElement('div');
            tagsRow.className = 'sp-social-tags';
            subtleTags.slice(0, 2).forEach((tObj, idx) => {
                if (idx > 0) {
                    const sep = doc.createElement('span');
                    sep.className = 'sp-tag-sep';
                    sep.setAttribute('aria-hidden', 'true');
                    sep.textContent = '·';
                    tagsRow.appendChild(sep);
                }
                const tBtn = doc.createElement('button');
                tBtn.type = 'button';
                tBtn.className = 'sp-subtle-tag';
                tBtn.textContent = tObj.label;
                tBtn.onclick = () => {
                    if (typeof opts.onTagClick === 'function') opts.onTagClick(tObj);
                };
                tagsRow.appendChild(tBtn);
            });
            card.appendChild(tagsRow);
        }

        if (safeMeta.video && safeMeta.video.src) {
            const videoWrap = doc.createElement('div');
            videoWrap.className = 'sp-media-rounded sp-video-soft-wrap';
            const videoEl = doc.createElement('video');
            videoEl.className = 'sp-video-player';
            videoEl.controls = true;
            videoEl.playsInline = true;
            videoEl.setAttribute('playsinline', '');
            videoEl.preload = 'metadata';
            videoEl.setAttribute('aria-label', proj.title || 'فيديو المشروع');
            const showVideoFallback = () => {
                videoWrap.classList.add('is-poster-fallback');
                const poster = doc.createElement('button');
                poster.type = 'button';
                poster.className = 'sp-media-poster-fallback';
                poster.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><polygon points="10 9 15 12 10 15 10 9"/></svg><span class="sp-poster-title">معاينة الفيديو غير متوفرة حالياً</span><span class="sp-poster-sub">عرض التفاصيل</span>';
                poster.onclick = () => {
                    if (typeof opts.onOpenDetails === 'function') opts.onOpenDetails(proj, safeMeta);
                };
                videoWrap.replaceChildren(poster);
            };
            if (imgServer && typeof imgServer.attachSafeVideo === 'function') {
                imgServer.attachSafeVideo(
                    videoEl,
                    safeMeta.video.id || safeMeta.video.src,
                    (safeMeta.images[0] && safeMeta.images[0].src) || '',
                    showVideoFallback
                );
            } else {
                videoEl.addEventListener('error', showVideoFallback);
                videoEl.src = safeMeta.video.src;
                if (safeMeta.images[0] && safeMeta.images[0].src) {
                    videoEl.poster = safeMeta.images[0].src;
                }
            }
            videoWrap.appendChild(videoEl);
            card.appendChild(videoWrap);
        }

        const showGalleryImages = safeMeta.video ? safeMeta.images.slice(1) : safeMeta.images;
        if (showGalleryImages.length) {
            const gallery = doc.createElement('div');
            gallery.className = 'sp-gallery ' + (showGalleryImages.length === 1 ? 'sp-gallery-single' : 'sp-gallery-grid');
            showGalleryImages.forEach((imgObj, idx) => {
                const figure = doc.createElement('div');
                figure.className = 'sp-media-rounded sp-gallery-soft-item';
                const imgEl = doc.createElement('img');
                imgEl.loading = 'lazy';
                imgEl.referrerPolicy = 'no-referrer';
                imgEl.alt = `${proj.title || 'صورة مشروع'} (${idx + 1})`;
                const markBrokenImage = () => {
                    const fallbackBox = doc.createElement('div');
                    fallbackBox.className = 'sp-media-poster-fallback is-image-soft';
                    fallbackBox.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5L5 20"/></svg><span class="sp-poster-title">الصورة غير متوفرة حالياً</span>';
                    figure.replaceChildren(fallbackBox);
                };
                imgEl.onclick = () => {
                    if (typeof opts.onImageClick === 'function') opts.onImageClick(imgObj.src, proj.title || 'صورة المشروع');
                };
                figure.appendChild(imgEl);
                if (imgServer && typeof imgServer.attachSafeImage === 'function') {
                    imgServer.attachSafeImage(imgEl, imgObj.id || imgObj.src, markBrokenImage);
                } else {
                    imgEl.onerror = markBrokenImage;
                    imgEl.src = imgObj.src;
                }
                gallery.appendChild(figure);
            });
            card.appendChild(gallery);
        }

        // 3. Unified Footer: Compact counts row + 3-button action bar (أعجبني / تعليق / مشاركة)
        if (likesCount > 0 || commentsCount > 0) {
            const countsRow = doc.createElement('div');
            countsRow.className = 'sp-counts-row';
            const bits = [];
            if (likesCount > 0) bits.push(`${likesCount} إعجاب`);
            if (commentsCount > 0) bits.push(`${commentsCount} تعليق`);
            countsRow.textContent = bits.join(' · ');
            card.appendChild(countsRow);
        }

        const actionsBar = doc.createElement('div');
        actionsBar.className = 'sp-fb-actions fb-card-actions';
        actionsBar.setAttribute('role', 'group');
        actionsBar.setAttribute('aria-label', 'تفاعلات المشروع');

        const likeBtn = doc.createElement('button');
        likeBtn.type = 'button';
        likeBtn.className = 'fb-action-btn' + (userLiked ? ' is-liked' : '');
        likeBtn.setAttribute('aria-pressed', userLiked ? 'true' : 'false');
        likeBtn.innerHTML = '<svg class="fb-action-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg><span>أعجبني</span>';
        likeBtn.onclick = () => {
            if (typeof opts.onToggleLike === 'function') opts.onToggleLike(proj);
        };

        const commentsBtn = doc.createElement('button');
        commentsBtn.type = 'button';
        commentsBtn.className = 'fb-action-btn' + (commentsOpen ? ' is-active' : '');
        commentsBtn.setAttribute('aria-expanded', commentsOpen ? 'true' : 'false');
        commentsBtn.innerHTML = '<svg class="fb-action-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg><span>تعليق</span>';
        commentsBtn.onclick = () => {
            if (typeof opts.onToggleComments === 'function') opts.onToggleComments(proj);
        };

        const shareBtn = doc.createElement('button');
        shareBtn.type = 'button';
        shareBtn.className = 'fb-action-btn';
        shareBtn.innerHTML = '<svg class="fb-action-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg><span>مشاركة</span>';
        shareBtn.onclick = () => {
            if (typeof opts.onShare === 'function') opts.onShare(proj, safeMeta);
        };

        actionsBar.append(likeBtn, commentsBtn, shareBtn);
        card.appendChild(actionsBar);

        if (opts.commentsDrawer) {
            card.appendChild(opts.commentsDrawer);
        }

        return card;
    }

    return {
        MAX_LOCAL_VIDEO_BYTES,
        computeShareModalViewportLayout,
        parseShareTags,
        sanitizeShareHttpsUrl,
        sanitizeShareVideoUrl,
        normalizeShareVideoMeta,
        canPersistVideoDataUrlLocally,
        buildVideoShareMetaLines,
        formatRelativeTimeAr,
        parseProjectContentMeta,
        closeAllProjectCardMenus,
        openProjectDetailDialog,
        buildProjectCardElement
    };
}));
