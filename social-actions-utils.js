(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SocialActionsUtils = factory();
    }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const SHARE_TOAST_MESSAGE = 'تم نسخ الرابط';

    /**
     * Computes normalized like count and active state for a project card.
     * Supports user-scoped `reactions/$uid` (database.rules.json compliant),
     * legacy `reactions/likes/$uid`, legacy `likes/$uid`, and local fallback state.
     */
    function computeProjectLikeState(proj, uid, fallbackKey, localLikesMap) {
        const project = proj && typeof proj === 'object' ? proj : {};
        const reactions = project.reactions && typeof project.reactions === 'object' ? project.reactions : {};
        const legacyLikes = reactions.likes && typeof reactions.likes === 'object' ? reactions.likes : {};
        const rootLikes = project.likes && typeof project.likes === 'object' ? project.likes : {};
        const likedKeys = new Set();

        Object.keys(reactions).forEach((key) => {
            if (key === 'likes' || key === 'dislikes') return;
            const val = reactions[key];
            if (val === true || val === 'like') {
                likedKeys.add(key);
            }
        });

        Object.keys(legacyLikes).forEach((key) => {
            if (legacyLikes[key] === true || legacyLikes[key] === 'like') {
                likedKeys.add(key);
            }
        });

        Object.keys(rootLikes).forEach((key) => {
            if (rootLikes[key] === true || rootLikes[key] === 'like') {
                likedKeys.add(key);
            }
        });

        const cleanUid = String(uid || '').trim();
        const cleanFallback = String(fallbackKey || '').trim();
        const projId = String(project.id || '').trim();
        const hasLocal = Boolean(projId && localLikesMap && localLikesMap[projId] === true);
        if (hasLocal && (cleanUid || cleanFallback)) {
            likedKeys.add(cleanUid || cleanFallback);
        }

        const liked = Boolean(
            (cleanUid && likedKeys.has(cleanUid)) ||
            (cleanFallback && likedKeys.has(cleanFallback)) ||
            hasLocal
        );

        let count = likedKeys.size;
        if (!count && typeof project.likes === 'number' && project.likes > 0) {
            count = Math.floor(project.likes);
        }

        return { count, liked };
    }

    /**
     * Counts project comments cleanly whether stored as RTDB map or array.
     */
    function countProjectComments(proj) {
        if (!proj || !proj.comments) return 0;
        if (Array.isArray(proj.comments)) return proj.comments.length;
        if (typeof proj.comments === 'object') {
            return Object.keys(proj.comments).filter((k) => Boolean(proj.comments[k])).length;
        }
        return 0;
    }

    function buildDirectUrl(baseUrl, params) {
        const fallbackOrigin = 'https://ben7830aoks-a11y.github.io/mirsat-talib/';
        let raw = String(baseUrl || '').trim();
        if (!raw && typeof window !== 'undefined' && window.location && window.location.href) {
            raw = window.location.href;
        }
        try {
            const url = new URL(raw || fallbackOrigin);
            if (url.protocol !== 'http:' && url.protocol !== 'https:') {
                return '';
            }
            url.hash = '';
            const cleanParams = new URLSearchParams();
            Object.keys(params || {}).forEach((k) => {
                const v = String(params[k] || '').trim();
                if (v) cleanParams.set(k, v);
            });
            url.search = cleanParams.toString();
            return url.toString();
        } catch (_) {
            return '';
        }
    }

    function buildProjectShareData(proj, meta, baseUrl) {
        const p = proj && typeof proj === 'object' ? proj : {};
        const m = meta && typeof meta === 'object' ? meta : {};
        const title = String(p.title || 'مشروع طلابي').trim();
        const domain = String(p.domain || 'عام').trim();
        const author = String(p.authorName || p.author || 'طالب').trim();
        const cleanText = String(m.cleanText || p.content || '').trim();
        const snippet = cleanText.length > 260 ? cleanText.slice(0, 257).trim() + '...' : cleanText;
        const url = buildDirectUrl(baseUrl, {
            section: 'sharing',
            proj: p.id ? String(p.id) : ''
        });

        const lines = [`🚀 ${title} (${domain})`, `بواسطة: ${author}`];
        if (snippet) lines.push('', snippet);
        if (url) lines.push('', url);

        return {
            title,
            text: lines.join('\n'),
            url: url || '',
            clipboardText: url ? `${title}\n${url}` : lines.join('\n')
        };
    }

    function buildExerciseShareData(ex, labels, baseUrl) {
        const it = ex && typeof ex === 'object' ? ex : {};
        const l = labels && typeof labels === 'object' ? labels : {};
        const title = String(it.title || 'تمرين').trim();
        const shortId = String(it.teacherId || it.authorId || it.id || '').replace(/^#/, '').toUpperCase();
        const metaParts = [l.yearLabel, l.specLabel, l.subjectLabel].filter(Boolean);
        const statement = String(it.statement || '').trim();
        const snippet = statement.length > 280 ? statement.slice(0, 277).trim() + '...' : statement;
        const url = buildDirectUrl(baseUrl, {
            section: 'exams',
            y: l.y || '',
            s: l.s || '',
            sub: l.sub || '',
            ex: it.id ? String(it.id) : ''
        });

        const header = shortId ? `📚 ${title} (#${shortId})` : `📚 ${title}`;
        const lines = [header];
        if (metaParts.length) lines.push(metaParts.join(' · '));
        if (snippet) lines.push('', snippet);
        if (url) lines.push('', url);

        return {
            title,
            text: lines.join('\n'),
            url: url || '',
            clipboardText: url ? `${header}\n${url}` : lines.join('\n')
        };
    }

    /**
     * Copies direct link / summary via navigator.clipboard.writeText (with DOM textarea fallback)
     * or falls back to Web Share API when clipboard is unavailable, then shows the toast notification.
     */
    async function shareCardContent(payload, deps) {
        const d = deps && typeof deps === 'object' ? deps : {};
        const nav = d.navigator !== undefined ? d.navigator : (typeof navigator !== 'undefined' ? navigator : null);
        const doc = d.document !== undefined ? d.document : (typeof document !== 'undefined' ? document : null);
        const notify = typeof d.showToast === 'function'
            ? d.showToast
            : (typeof showToast === 'function' ? showToast : null);

        const data = payload && typeof payload === 'object' ? payload : { clipboardText: String(payload || '') };
        const textToCopy = String(data.clipboardText || data.url || data.text || '').trim();
        if (!textToCopy) return { ok: false, method: 'none' };

        let copied = false;
        let method = 'none';

        if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
            try {
                await nav.clipboard.writeText(textToCopy);
                copied = true;
                method = 'clipboard';
            } catch (_) {
                copied = false;
            }
        }

        if (!copied && doc && doc.body && typeof doc.createElement === 'function') {
            try {
                const ta = doc.createElement('textarea');
                ta.value = textToCopy;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                ta.style.pointerEvents = 'none';
                doc.body.appendChild(ta);
                if (typeof ta.select === 'function') ta.select();
                if (typeof doc.execCommand === 'function' && doc.execCommand('copy')) {
                    copied = true;
                    method = 'execCommand';
                }
                doc.body.removeChild(ta);
            } catch (_) {
                copied = false;
            }
        }

        if (!copied && nav && typeof nav.share === 'function') {
            try {
                await nav.share({
                    title: data.title || 'مرساة طالب',
                    text: data.text || textToCopy,
                    url: data.url || undefined
                });
                copied = true;
                method = 'webshare';
            } catch (_) {
                copied = false;
            }
        }

        if (copied && notify) {
            notify(SHARE_TOAST_MESSAGE, false);
        } else if (!copied && notify) {
            notify('تعذر نسخ الرابط تلقائياً', true);
        }

        return { ok: copied, method, text: textToCopy };
    }

    return {
        SHARE_TOAST_MESSAGE,
        computeProjectLikeState,
        countProjectComments,
        buildDirectUrl,
        buildProjectShareData,
        buildExerciseShareData,
        shareCardContent
    };
}));
