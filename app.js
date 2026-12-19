/* ===== Inline Script #1 ===== */
(function () {
            const loadedUrls = new Set();
            function loadScriptOnce(url) {
                if (loadedUrls.has(url)) return Promise.resolve();
                loadedUrls.add(url);
                return new Promise((resolve, reject) => {
                    const s = document.createElement('script');
                    s.src = url;
                    s.async = true;
                    s.onload = () => resolve();
                    s.onerror = () => reject(new Error('Failed to load ' + url));
                    document.head.appendChild(s);
                });
            }
            window.ensureAiLabLibrariesLoaded = function () {
                return Promise.all([
                    loadScriptOnce('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js'),
                    loadScriptOnce('https://cdn.jsdelivr.net/npm/brain.js@2.0.0-beta.24/dist/browser.min.js')
                ]).catch(() => {});
            };
            window.ensureOcrLibraryLoaded = function () {
                return loadScriptOnce('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js').catch(() => {});
            };
            document.addEventListener('DOMContentLoaded', () => {
                const aiBtn = document.getElementById('navAiAssistant');
                const aiMobileBtn = document.querySelector('[data-mnav="aiAssistant"]');
                const triggerLoad = () => {
                    window.ensureAiLabLibrariesLoaded();
                    window.ensureOcrLibraryLoaded();
                };
                if (aiBtn) aiBtn.addEventListener('click', triggerLoad, { once: true });
                if (aiMobileBtn) aiMobileBtn.addEventListener('click', triggerLoad, { once: true });
            });
        })();

/* ===== Inline Script #2 ===== */
(function () {
            const firebaseConfig = {
                apiKey: "AIzaSyCibfAnFN0BACS9-OKf5wmals4KpKc_FKY",
                authDomain: "smart-student-platform-f6eaf.firebaseapp.com",
                databaseURL: "https://smart-student-platform-f6eaf-default-rtdb.firebaseio.com",
                projectId: "smart-student-platform-f6eaf",
                storageBucket: "smart-student-platform-f6eaf.firebasestorage.app",
                messagingSenderId: "112366788977",
                appId: "1:112366788977:web:9e3e00e2c53f6d3e4a96d0",
                measurementId: "G-W99PJPCHQ8"
            };

            function sanitizePlayerId(raw) {
                return String(raw || '').replace(/^#/, '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
            }

            function getActivePlayerId() {
                if (typeof currentUser !== 'undefined' && currentUser && currentUser.id) {
                    const cleaned = sanitizePlayerId(currentUser.id);
                    if (cleaned) return cleaned;
                }
                let localId = sanitizePlayerId(localStorage.getItem('ssp_ff_player_id'));
                if (!localId) {
                    localId = String(Math.floor(100000 + Math.random() * 900000));
                    localStorage.setItem('ssp_ff_player_id', localId);
                }
                return localId;
            }

            function getActivePlayerName() {
                if (typeof currentUser !== 'undefined' && currentUser && currentUser.username) {
                    return String(currentUser.username).trim().slice(0, 40) || 'طالب';
                }
                return (document.getElementById('navUsername')?.textContent || 'طالب').trim().slice(0, 40) || 'طالب';
            }

            let rtdb = null;
            let lastFoundFriend = null;
            let friendsListenerAttachedFor = '';

            function initFirebaseFriendSystem() {
                const statusBadge = document.getElementById('ffFirebaseSyncStatus');
                const myIdBadge = document.getElementById('ffMyIdBadge');
                const myId = getActivePlayerId();
                if (myIdBadge) myIdBadge.textContent = 'ID: #' + myId;

                const hasValidConfig = firebaseConfig && firebaseConfig.apiKey && !firebaseConfig.apiKey.startsWith('YOUR_');
                if (!hasValidConfig || typeof firebase === 'undefined' || !firebase.database) {
                    if (statusBadge) statusBadge.textContent = 'الوضع المحلي (المزامنة السحابية غير مفعّلة)';
                    renderLocalFallbackFriends();
                    return;
                }

                try {
                    if (!firebase.apps.length) {
                        firebase.initializeApp(firebaseConfig);
                    }
                    rtdb = firebase.database();
                    if (statusBadge) {
                        statusBadge.textContent = 'متصل بالمزامنة السحابية';
                        statusBadge.style.color = '#1d845f';
                    }
                    syncCurrentStudentToFirebase();
                    attachFirebaseFriendsListener();
                } catch (err) {
                    console.error(err);
                    if (statusBadge) {
                        statusBadge.textContent = 'الوضع المحلي';
                        statusBadge.style.color = '#8e6703';
                    }
                    renderLocalFallbackFriends();
                }
            }

            async function syncCurrentStudentToFirebase() {
                const myId = getActivePlayerId();
                const myName = getActivePlayerName();
                const myIdBadge = document.getElementById('ffMyIdBadge');
                if (myIdBadge) myIdBadge.textContent = 'ID: #' + myId;

                if (!rtdb) return;
                try {
                    const myUid = window.getCurrentUid ? window.getCurrentUid() : '';
                    if (!myUid) return;
                    await rtdb.ref('users/' + myUid).update({
                        studentId: myId,
                        name: myName,
                        lastSeen: Date.now()
                    });
                } catch (_) {}
            }

            function renderFriendsChips(friendsArray) {
                const container = document.getElementById('ffFriendsChipsContainer');
                const countEl = document.getElementById('ffFriendsCountLabel');
                if (!container) return;
                container.innerHTML = '';

                const list = Array.isArray(friendsArray) ? friendsArray : [];
                if (countEl) countEl.textContent = String(list.length);

                if (!list.length) {
                    const emptyChip = document.createElement('span');
                    emptyChip.className = 'ff-friend-chip';
                    emptyChip.textContent = 'لا يوجد أصدقاء مضافون بعد';
                    container.appendChild(emptyChip);
                    return;
                }

                list.forEach((f) => {
                    const chip = document.createElement('span');
                    chip.className = 'ff-friend-chip';
                    chip.textContent = (f.name || 'طالب') + ' (#' + f.id + ')';
                    container.appendChild(chip);
                });
            }

            function renderLocalFallbackFriends() {
                const myId = getActivePlayerId();
                try {
                    const raw = JSON.parse(localStorage.getItem('ssp_ff_friends_' + myId) || '[]');
                    renderFriendsChips(Array.isArray(raw) ? raw : []);
                } catch (_) {
                    renderFriendsChips([]);
                }
            }

            let activeFriendsRef = null;
            let activeFriendsCb = null;

            function attachFirebaseFriendsListener() {
                const myId = getActivePlayerId();
                const friendsUid = window.getCurrentUid ? window.getCurrentUid() : '';
                if (!rtdb || !friendsUid) return;
                if (friendsListenerAttachedFor === friendsUid && activeFriendsRef) return;
                if (activeFriendsRef && activeFriendsCb) {
                    try { activeFriendsRef.off('value', activeFriendsCb); } catch (_) {}
                }
                friendsListenerAttachedFor = friendsUid;
                activeFriendsRef = rtdb.ref('friends/' + friendsUid);
                activeFriendsCb = (snap) => {
                    const arr = [];
                    if (snap && snap.exists()) {
                        snap.forEach((child) => {
                            const val = child.val() || {};
                            arr.push({
                                id: sanitizePlayerId(val.id || child.key),
                                name: String(val.name || 'طالب').slice(0, 40)
                            });
                        });
                    }
                    localStorage.setItem('ssp_ff_friends_' + myId, JSON.stringify(arr));
                    renderFriendsChips(arr);
                };
                activeFriendsRef.on('value', activeFriendsCb, () => {});
            }

            if (typeof window !== 'undefined' && !window.__sspFfAuthBound) {
                window.__sspFfAuthBound = true;
                window.addEventListener('ssp:auth-changed', () => {
                    friendsListenerAttachedFor = '';
                    syncCurrentStudentToFirebase();
                    attachFirebaseFriendsListener();
                });
            }

            window.ffCopyMyPlayerId = async function () {
                const myId = '#' + getActivePlayerId();
                if (typeof copyTextToClipboard === 'function') {
                    copyTextToClipboard(myId, 'تم نسخ الـ ID الخاص بك ' + myId);
                    return;
                }
                try {
                    await navigator.clipboard.writeText(myId);
                } catch (_) {}
            };

            window.ffSearchAndPreviewFriend = async function () {
                const input = document.getElementById('ffSearchFriendIdInput');
                const feedback = document.getElementById('ffSearchFeedback');
                const foundBox = document.getElementById('ffFoundFriendBox');
                lastFoundFriend = null;

                if (foundBox) {
                    foundBox.classList.add('hidden');
                    foundBox.innerHTML = '';
                }

                const targetId = sanitizePlayerId(input ? input.value : '');
                const myId = getActivePlayerId();

                if (!targetId) {
                    if (feedback) feedback.textContent = 'أدخل رقم ID صحيحاً للبحث عن صديقك.';
                    return;
                }
                if (targetId === myId) {
                    if (feedback) feedback.textContent = 'هذا هو الـ ID الخاص بك (#' + myId + ').';
                    return;
                }

                if (!rtdb) {
                    if (feedback) feedback.textContent = 'أدخل بيانات firebaseConfig في الملف لتفعيل البحث عن الأصدقاء عبر السحابة.';
                    return;
                }

                if (feedback) feedback.textContent = 'جاري البحث عن #' + targetId + '...';

                try {
                    const resolvedUid = await window.resolveUidByStudentId(targetId);
                    if (!resolvedUid) {
                        if (feedback) feedback.textContent = 'لم يتم العثور على مستخدم مسجل بالـ ID #' + targetId + '.';
                        return;
                    }
                    const snap = await rtdb.ref('publicProfiles/' + resolvedUid).get();
                    if (!snap.exists()) {
                        if (feedback) feedback.textContent = 'لم يتم العثور على مستخدم مسجل بالـ ID #' + targetId + '.';
                        return;
                    }

                    const data = snap.val() || {};
                    lastFoundFriend = {
                        id: targetId,
                        uid: resolvedUid,
                        name: String(data.username || data.name || 'طالب').slice(0, 40)
                    };

                    if (feedback) feedback.textContent = '';
                    if (foundBox) {
                        const infoWrap = document.createElement('div');
                        const nameStrong = document.createElement('strong');
                        nameStrong.style.color = '#0f172a';
                        nameStrong.textContent = lastFoundFriend.name;
                        const idSpan = document.createElement('span');
                        idSpan.style.cssText = 'color:#2563eb; margin-inline-start:8px; font-family:monospace;';
                        idSpan.textContent = '#' + lastFoundFriend.id;
                        infoWrap.append(nameStrong, idSpan);

                        const addBtn = document.createElement('button');
                        addBtn.type = 'button';
                        addBtn.className = 'add-friend-btn';
                        addBtn.textContent = '➕ إضافة صديق';
                        addBtn.onclick = () => window.ffConfirmAddFriend(lastFoundFriend);

                        foundBox.append(infoWrap, addBtn);
                        foundBox.classList.remove('hidden');
                    }
                } catch (err) {
                    console.error(err);
                    if (feedback) feedback.textContent = 'تعذر إتمام البحث الآن. تحقق من الاتصال وقواعد الأمان.';
                }
            };

            window.ffConfirmAddFriend = async function (friendObj) {
                const target = friendObj || lastFoundFriend;
                const feedback = document.getElementById('ffSearchFeedback');
                const foundBox = document.getElementById('ffFoundFriendBox');
                const myId = getActivePlayerId();

                if (!target || !target.id) return;
                if (!rtdb) {
                    if (feedback) feedback.textContent = 'فعّل firebaseConfig أولاً لحفظ الصديق في قاعدة البيانات.';
                    return;
                }

                try {
                    const myFriendsUid = window.getCurrentUid ? window.getCurrentUid() : '';
                    await rtdb.ref('friends/' + myFriendsUid + '/' + target.uid).set({
                        uid: target.uid,
                        id: target.id,
                        name: target.name || 'طالب',
                        addedAt: Date.now()
                    });
                    if (window.BellNotifications && typeof window.BellNotifications.sendFriendRequestNotification === 'function') {
                        window.BellNotifications.sendFriendRequestNotification({ recipientUid: target.uid }).catch(() => {});
                    }
                    if (foundBox) {
                        foundBox.classList.add('hidden');
                        foundBox.innerHTML = '';
                    }
                    if (feedback) {
                        feedback.textContent = 'تمت إضافة ' + target.name + ' (#' + target.id + ') إلى قائمة أصدقائك.';
                    }
                    if (typeof showToast === 'function') {
                        showToast('تمت إضافة الصديق #' + target.id);
                    }
                } catch (err) {
                    console.error(err);
                    if (feedback) feedback.textContent = 'تعذر إضافة الصديق. تحقق من صلاحيات Rules.';
                }
            };

            document.addEventListener('DOMContentLoaded', () => {
                initFirebaseFriendSystem();
                setTimeout(syncCurrentStudentToFirebase, 800);
            });
        })();

/* ===== Inline Script #3 ===== */
(function () {
            window.triggerInsertImageIntoNote = function () {
                const input = document.getElementById('noteInsertImageInput');
                if (input) {
                    input.value = '';
                    input.click();
                }
            };

            function attachSideDimensionControls(figure, img) {
                if (!figure || !img) return;

                figure.querySelectorAll('.img-side-resize-handle').forEach(h => h.remove());

                const sizeLabel = figure.querySelector('.img-scale-badge-label');
                const rangeSlider = figure.querySelector('.img-scale-range-input');
                const numInput = figure.querySelector('.img-scale-num-input');

                function applyScalePercent(rawPct) {
                    const parsed = parseInt(rawPct, 10);
                    const clamped = Math.max(20, Math.min(100, Number.isNaN(parsed) ? 80 : parsed));
                    img.setAttribute('data-scale-pct', String(clamped));
                    img.style.width = clamped + '%';
                    img.style.maxWidth = '100%';
                    img.style.height = 'auto';
                    if (rangeSlider) rangeSlider.value = String(clamped);
                    if (numInput) numInput.value = String(clamped);
                    if (sizeLabel) sizeLabel.textContent = 'الأبعاد: ' + clamped + '%';
                    if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
                }

                figure.__applyImageScalePercent = applyScalePercent;

                function bindSideHandle(side) {
                    const handle = document.createElement('button');
                    handle.type = 'button';
                    handle.className = 'img-side-resize-handle handle-' + side;
                    handle.textContent = side === 'left' ? '⬅' : '➡';
                    handle.title = side === 'left'
                        ? 'اسحب من جهة اليسار لتغيير أبعاد الصورة (20% - 100%)'
                        : 'اسحب من جهة اليمين لتغيير أبعاد الصورة (20% - 100%)';

                    handle.addEventListener('pointerdown', (e) => {
                        e.preventDefault();
                        e.stopPropagation();

                        const container = figure.parentElement || document.getElementById('wordRichEditor');
                        const containerWidth = Math.max(200, (container ? container.clientWidth : figure.clientWidth) - 24);
                        const startX = e.clientX;
                        const startWidthPx = img.getBoundingClientRect().width || (containerWidth * 0.8);

                        handle.setPointerCapture?.(e.pointerId);

                        function onMove(ev) {
                            const dx = ev.clientX - startX;
                            const deltaWidth = side === 'right' ? dx : -dx;
                            const nextWidthPx = startWidthPx + deltaWidth;
                            const nextPct = Math.round((nextWidthPx / containerWidth) * 100);
                            applyScalePercent(nextPct);
                        }

                        function onUp() {
                            window.removeEventListener('pointermove', onMove);
                            window.removeEventListener('pointerup', onUp);
                            if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
                        }

                        window.addEventListener('pointermove', onMove);
                        window.addEventListener('pointerup', onUp);
                    });

                    figure.appendChild(handle);
                }

                bindSideHandle('left');
                bindSideHandle('right');
            }

            function insertFigureElementIntoEditor(dataUrl, fileName) {
                const editor = document.getElementById('wordRichEditor');
                if (!editor) return;

                let savedRange = null;
                const prevSel = window.getSelection();
                if (prevSel && prevSel.rangeCount > 0 && editor.contains(prevSel.anchorNode)) {
                    savedRange = prevSel.getRangeAt(0).cloneRange();
                }

                const figure = document.createElement('figure');
                figure.className = 'note-inserted-image-block';
                figure.contentEditable = 'false';
                figure.style.cssText = 'position:relative; margin:14px 0; padding:12px 20px; border:1px solid #cbd5e1; border-radius:10px; background:#f8fafc; text-align:center;';

                const img = document.createElement('img');
                img.src = dataUrl;
                img.alt = fileName || 'صورة الملاحظة';
                img.setAttribute('data-scale-pct', '80');
                img.style.cssText = 'width:80%; max-width:100%; height:auto; border-radius:8px; display:block; margin:0 auto; transition:width 0.1s ease;';

                const caption = document.createElement('figcaption');
                caption.contentEditable = 'true';
                caption.textContent = fileName || 'تعليق على الصورة';
                caption.style.cssText = 'margin-top:6px; font-size:12px; color:#475569; outline:none;';

                const controls = document.createElement('div');
                controls.style.cssText = 'margin-top:8px; display:flex; gap:6px; justify-content:center; align-items:center; flex-wrap:wrap;';

                const sizeLabel = document.createElement('span');
                sizeLabel.className = 'img-scale-badge-label';
                sizeLabel.style.cssText = 'font-size:11px; color:#334155; font-weight:700;';
                sizeLabel.textContent = 'الأبعاد: 80%';

                const shrinkFromRightBtn = document.createElement('button');
                shrinkFromRightBtn.type = 'button';
                shrinkFromRightBtn.textContent = '➡ تصغير يمين';
                shrinkFromRightBtn.style.cssText = 'padding:3px 7px; font-size:11px; border-radius:6px; border:1px solid #94a3b8; background:#fff; color:#0f172a; cursor:pointer;';
                shrinkFromRightBtn.onclick = () => {
                    const cur = parseInt(img.getAttribute('data-scale-pct') || '80', 10);
                    figure.__applyImageScalePercent?.(cur - 10);
                };

                const rangeSlider = document.createElement('input');
                rangeSlider.type = 'range';
                rangeSlider.className = 'img-scale-range-input';
                rangeSlider.min = '20';
                rangeSlider.max = '100';
                rangeSlider.step = '1';
                rangeSlider.value = '80';
                rangeSlider.title = 'تحكم بالأبعاد من 20% إلى 100%';
                rangeSlider.style.cssText = 'width:105px; cursor:pointer; accent-color:#2563eb;';

                const numInput = document.createElement('input');
                numInput.type = 'number';
                numInput.className = 'img-scale-num-input';
                numInput.min = '20';
                numInput.max = '100';
                numInput.step = '1';
                numInput.value = '80';
                numInput.style.cssText = 'width:54px; padding:3px 5px; font-size:11px; border-radius:6px; border:1px solid #94a3b8; background:#fff; color:#0f172a; text-align:center;';

                const pctSign = document.createElement('span');
                pctSign.textContent = '%';
                pctSign.style.cssText = 'font-size:11px; color:#334155; font-weight:700;';

                const shrinkFromLeftBtn = document.createElement('button');
                shrinkFromLeftBtn.type = 'button';
                shrinkFromLeftBtn.textContent = '⬅ تصغير يسار';
                shrinkFromLeftBtn.style.cssText = 'padding:3px 7px; font-size:11px; border-radius:6px; border:1px solid #94a3b8; background:#fff; color:#0f172a; cursor:pointer;';
                shrinkFromLeftBtn.onclick = () => {
                    const cur = parseInt(img.getAttribute('data-scale-pct') || '80', 10);
                    figure.__applyImageScalePercent?.(cur - 10);
                };

                const expandBothSidesBtn = document.createElement('button');
                expandBothSidesBtn.type = 'button';
                expandBothSidesBtn.textContent = '⇿ توسيع يمين/يسار';
                expandBothSidesBtn.style.cssText = 'padding:3px 8px; font-size:11px; border-radius:6px; border:1px solid #2563eb; background:#eff6ff; color:#1d4ed8; cursor:pointer;';
                expandBothSidesBtn.onclick = () => {
                    const cur = parseInt(img.getAttribute('data-scale-pct') || '80', 10);
                    figure.__applyImageScalePercent?.(cur + 10);
                };

                const moveFigureBy = (step) => {
                    if (step < 0 && figure.previousElementSibling) {
                        editor.insertBefore(figure, figure.previousElementSibling);
                    } else if (step > 0 && figure.nextElementSibling) {
                        editor.insertBefore(figure.nextElementSibling, figure);
                    }
                    if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
                };

                const upBtn = document.createElement('button');
                upBtn.type = 'button';
                upBtn.textContent = '⬆️ لأعلى';
                upBtn.style.cssText = 'padding:3px 8px; font-size:11px; border-radius:6px; border:1px solid #94a3b8; background:#fff; color:#0f172a; cursor:pointer;';
                upBtn.onclick = () => moveFigureBy(-1);

                const downBtn = document.createElement('button');
                downBtn.type = 'button';
                downBtn.textContent = '⬇️ لأسفل';
                downBtn.style.cssText = 'padding:3px 8px; font-size:11px; border-radius:6px; border:1px solid #94a3b8; background:#fff; color:#0f172a; cursor:pointer;';
                downBtn.onclick = () => moveFigureBy(1);

                const placeAtCursorBtn = document.createElement('button');
                placeAtCursorBtn.type = 'button';
                placeAtCursorBtn.textContent = '📍 نقل لموضع المؤشر';
                placeAtCursorBtn.style.cssText = 'padding:3px 8px; font-size:11px; border-radius:6px; border:1px solid #2563eb; background:#eff6ff; color:#1d4ed8; cursor:pointer;';
                placeAtCursorBtn.onclick = () => {
                    if (typeof showToast === 'function') {
                        showToast('انقر داخل الملاحظة في المكان الذي تريد نقل الصورة إليه 📍');
                    }
                    const onPickTarget = (ev) => {
                        if (!editor.contains(ev.target) || figure.contains(ev.target)) return;
                        ev.preventDefault();
                        ev.stopPropagation();
                        let targetBlock = ev.target;
                        while (targetBlock && targetBlock.parentElement !== editor) {
                            targetBlock = targetBlock.parentElement;
                        }
                        if (targetBlock && targetBlock !== figure) {
                            targetBlock.after(figure);
                        } else {
                            editor.appendChild(figure);
                        }
                        editor.removeEventListener('click', onPickTarget, true);
                        if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
                        if (typeof showToast === 'function') showToast('تم نقل الصورة إلى المكان المحدد ✅');
                    };
                    editor.addEventListener('click', onPickTarget, true);
                };

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.textContent = '🗑️ حذف';
                delBtn.style.cssText = 'padding:3px 9px; font-size:11px; border-radius:6px; border:1px solid #ef4444; background:#fee2e2; color:#991b1b; cursor:pointer;';
                delBtn.onclick = function () {
                    figure.remove();
                    if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
                };

                controls.append(
                    sizeLabel,
                    shrinkFromRightBtn,
                    rangeSlider,
                    numInput,
                    pctSign,
                    shrinkFromLeftBtn,
                    expandBothSidesBtn,
                    upBtn,
                    downBtn,
                    placeAtCursorBtn,
                    delBtn
                );
                figure.append(img, caption, controls);
                attachSideDimensionControls(figure, img);

                rangeSlider.addEventListener('input', () => figure.__applyImageScalePercent?.(rangeSlider.value));
                numInput.addEventListener('change', () => figure.__applyImageScalePercent?.(numInput.value));
                numInput.addEventListener('input', () => {
                    if (numInput.value === '') return;
                    const v = parseInt(numInput.value, 10);
                    if (!Number.isNaN(v) && v >= 20 && v <= 100) {
                        figure.__applyImageScalePercent?.(v);
                    }
                });

                editor.focus();
                if (savedRange) {
                    savedRange.deleteContents();
                    savedRange.insertNode(figure);
                    const trailingP = document.createElement('p');
                    trailingP.innerHTML = '<br>';
                    figure.after(trailingP);
                    const nextRange = document.createRange();
                    nextRange.setStart(trailingP, 0);
                    nextRange.collapse(true);
                    const s = window.getSelection();
                    if (s) {
                        s.removeAllRanges();
                        s.addRange(nextRange);
                    }
                } else {
                    editor.appendChild(figure);
                    const trailingP = document.createElement('p');
                    trailingP.innerHTML = '<br>';
                    editor.appendChild(trailingP);
                }

                if (typeof isQuillModeActive !== 'undefined' && isQuillModeActive && typeof quillNoteEditor !== 'undefined' && quillNoteEditor) {
                    quillNoteEditor.root.innerHTML = editor.innerHTML;
                }

                if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
                if (typeof notifyWatcherActivity === 'function') notifyWatcherActivity('notes');
            }

            window.handleNoteImageFilesSelected = async function (event) {
                const files = Array.from((event && event.target && event.target.files) || []).filter(
                    f => f && f.type && f.type.startsWith('image/')
                );
                if (event && event.target) event.target.value = '';
                if (!files.length) return;

                let addedCount = 0;
                for (const file of files) {
                    try {
                        let imgSrc = '';
                        if (window.ImageServer && typeof window.ImageServer.uploadFile === 'function') {
                            const up = await window.ImageServer.uploadFile(file, { scope: 'notes', allowFallbackDataUrl: true });
                            imgSrc = up.fullUrl || up.url || up.previewSrc || '';
                        } else {
                            imgSrc = await new Promise((resolve) => {
                                const reader = new FileReader();
                                reader.onload = (ev) => resolve((ev && ev.target ? ev.target.result : '') || '');
                                reader.onerror = () => resolve('');
                                reader.readAsDataURL(file);
                            });
                        }
                        if (!imgSrc) continue;
                        insertFigureElementIntoEditor(imgSrc, file.name);
                        addedCount++;
                    } catch (_) {}
                }
                if (addedCount && typeof showToast === 'function') {
                    showToast(addedCount === 1 ? 'تم رفع وإدراج الصورة في الملاحظة 🖼️' : `تم رفع وإدراج ${addedCount} صور في الملاحظة 🖼️`);
                }
            };
        })();

/* ===== Inline Script #4 ===== */
function insertMathFormulaBlock() {
            const editor = document.getElementById('wordRichEditor');
            if (!editor) return;
            const formula = prompt('أدخل صيغة LaTeX (مثال: \int_0^1 x^2\,dx أو \frac{-b \pm \sqrt{b^2-4ac}}{2a}):', '\frac{-b \pm \sqrt{b^2-4ac}}{2a}');
            if (!formula || !formula.trim()) return;

            const cleanFormula = formula.trim();
            const wrapper = document.createElement('div');
            wrapper.className = 'katex-formula-block';
            wrapper.setAttribute('data-latex', cleanFormula);
            wrapper.style.cssText = 'margin:10px 0; padding:10px 14px; border-radius:8px; background:#f8fafc; border:1px solid #cbd5e1; color:#0f172a; text-align:center; direction:ltr;';

            if (window.katex && typeof window.katex.render === 'function') {
                try {
                    window.katex.render(cleanFormula, wrapper, { displayMode: true, throwOnError: false });
                } catch (_) {
                    wrapper.textContent = '$$' + cleanFormula + '$$';
                }
            } else {
                wrapper.textContent = '$$' + cleanFormula + '$$';
            }

            editor.focus();
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0 && editor.contains(sel.anchorNode)) {
                const range = sel.getRangeAt(0);
                range.deleteContents();
                range.insertNode(wrapper);
                range.setStartAfter(wrapper);
                range.collapse(true);
                sel.removeAllRanges();
                sel.addRange(range);
            } else {
                editor.appendChild(wrapper);
            }

            if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
            if (typeof notifyWatcherActivity === 'function') notifyWatcherActivity('notes');
        }

        function renderAllMathInNote() {
            const editor = document.getElementById('wordRichEditor');
            if (!editor || !window.katex) return;

            editor.querySelectorAll('[data-latex]').forEach(el => {
                const tex = el.getAttribute('data-latex');
                if (tex) {
                    try {
                        window.katex.render(tex, el, { displayMode: true, throwOnError: false });
                    } catch (_) {}
                }
            });

            if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
        }

        let quillNoteEditor = null;
        let isQuillModeActive = false;

        function insertMarkdownIntoNote() {
            const editor = document.getElementById('wordRichEditor');
            if (!editor) return;
            if (typeof marked === 'undefined') {
                if (typeof showToast === 'function') showToast('مكتبة Marked.js غير متاحة حالياً');
                return;
            }
            const md = prompt('أدخل نص Markdown لتحويله إلى تنسيق منسق:', '### عنوان فرعي\n- **نقطة مهمة:** شرح مختصر\n- `code_example()`');
            if (!md || !md.trim()) return;
            const htmlOut = (window.Platform && window.Platform.markdownToSafeHtml)
                ? window.Platform.markdownToSafeHtml(md)
                : md.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
            const holder = document.createElement('div');
            holder.innerHTML = htmlOut;
            editor.appendChild(holder);
            if (window.hljs && typeof window.hljs.highlightElement === 'function') {
                holder.querySelectorAll('pre code').forEach(b => window.hljs.highlightElement(b));
            }
            if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
            if (typeof notifyWatcherActivity === 'function') notifyWatcherActivity('notes');
        }

        function highlightCodeBlocksInNote() {
            const editor = document.getElementById('wordRichEditor');
            if (!editor) return;
            if (!window.hljs || typeof window.hljs.highlightElement !== 'function') {
                if (typeof showToast === 'function') showToast('مكتبة Highlight.js غير متاحة حالياً');
                return;
            }
            editor.querySelectorAll('pre, code').forEach(el => {
                window.hljs.highlightElement(el);
            });
            if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
        }

        function toggleQuillModernMode() {
            const box = document.getElementById('quillModernContainer');
            const wordSheet = document.getElementById('notePageSheet');
            const editor = document.getElementById('wordRichEditor');
            if (!box || !wordSheet || !editor) return;

            if (!isQuillModeActive) {
                if (typeof Quill === 'undefined') {
                    if (typeof showToast === 'function') showToast('مكتبة Quill.js غير متاحة حالياً');
                    return;
                }
                if (!quillNoteEditor) {
                    quillNoteEditor = new Quill('#quillModernEditor', {
                        theme: 'snow',
                        modules: {
                            toolbar: [
                                [{ header: [1, 2, 3, false] }],
                                ['bold', 'italic', 'underline', 'strike'],
                                [{ list: 'ordered' }, { list: 'bullet' }],
                                ['blockquote', 'code-block'],
                                ['clean']
                            ]
                        }
                    });
                }
                quillNoteEditor.root.innerHTML = editor.innerHTML;
                box.classList.remove('hidden');
                wordSheet.classList.add('hidden');
                isQuillModeActive = true;
            } else {
                if (quillNoteEditor) {
                    editor.innerHTML = quillNoteEditor.root.innerHTML;
                }
                box.classList.add('hidden');
                wordSheet.classList.remove('hidden');
                isQuillModeActive = false;
                if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
            }
        }

        function insertSymbolIntoNote(sym) {
            const editor = document.getElementById('wordRichEditor');
            if (!editor) return;
            editor.focus();
            if (document.queryCommandSupported && document.queryCommandSupported('insertText')) {
                document.execCommand('insertText', false, sym);
            } else {
                editor.textContent = (editor.textContent || '') + sym;
            }
            if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
            if (typeof notifyWatcherActivity === 'function') notifyWatcherActivity('notes');
        }

        function organizeNoteTopLayout() {
            const shell = document.querySelector('.word-workspace-shell');
            const strip = document.querySelector('.top-symbols-strip');
            const tabs = document.querySelector('.word-ribbon-tabs');
            if (shell && strip && tabs && tabs.parentElement === shell) {
                shell.insertBefore(strip, tabs);
            }
            if (typeof showToast === 'function') showToast('تم تنظيم الرموز في الأعلى ⬆️');
        }

        document.addEventListener('DOMContentLoaded', () => {
            setTimeout(() => {
                renderAllMathInNote();
                highlightCodeBlocksInNote();
            }, 400);
        });

/* ===== Inline Script #5 ===== */
(function () {
            const fileInput = document.getElementById('i2vFileInput');
            const dropzone = document.getElementById('i2vDropzone');
            const slideList = document.getElementById('i2vSlideList');
            const clearBtn = document.getElementById('i2vClearBtn');
            const previewBtn = document.getElementById('i2vPreviewBtn');
            const generateBtn = document.getElementById('i2vGenerateBtn');
            const stopBtn = document.getElementById('i2vStopBtn');
            const clearVideoBtn = document.getElementById('i2vClearVideoBtn');
            const canvas = document.getElementById('i2vCanvas');
            const progressBar = document.getElementById('i2vProgressBar');
            const statusEl = document.getElementById('i2vStatus');
            const countBadge = document.getElementById('i2vSlideCountBadge');
            const durationBadge = document.getElementById('i2vTotalDurationBadge');
            const durationInput = document.getElementById('i2vDuration');
            const motionSelect = document.getElementById('i2vMotion');
            const ratioSelect = document.getElementById('i2vRatio');
            const fpsSelect = document.getElementById('i2vFps');
            const captionInput = document.getElementById('i2vCaption');
            const audioInput = document.getElementById('i2vAudioInput');
            const resultBox = document.getElementById('i2vResultBox');
            const resultVideo = document.getElementById('i2vResultVideo');
            const downloadLink = document.getElementById('i2vDownloadLink');
            const playResultBtn = document.getElementById('i2vPlayResultBtn');
            const deleteResultInlineBtn = document.getElementById('i2vDeleteResultInlineBtn');
            const sendToNoteBtn = document.getElementById('i2vSendToNoteBtn');
            const publishProjectBtn = document.getElementById('i2vPublishProjectBtn');

            if (!fileInput || !canvas) return;
            if (window.__img2vidStudioReady) return;

            let userSlides = [];
            let isRunning = false;
            let stopRequested = false;
            let activeRecorder = null;
            let currentVideoUrl = '';

            window.addSampleSlides = function () { return []; };
            window.loadSampleSlides = function () { return []; };
            window.getSlides = function () { return userSlides.slice(); };

            function setStatus(msg) {
                if (statusEl) statusEl.textContent = msg;
            }

            function setProgress(pct) {
                if (progressBar) progressBar.style.width = Math.max(0, Math.min(100, pct)) + '%';
            }

            function getRatioDimensions() {
                const ratio = ratioSelect ? ratioSelect.value : '16:9';
                if (ratio === '1:1') return { width: 1080, height: 1080 };
                if (ratio === '9:16') return { width: 720, height: 1280 };
                return { width: 1280, height: 720 };
            }

            function updateSummary() {
                const perSlide = Math.max(0.5, parseFloat(durationInput?.value) || 2.5);
                if (countBadge) countBadge.textContent = 'عدد الصور: ' + userSlides.length;
                if (durationBadge) durationBadge.textContent = 'المدة التقديرية: ' + (userSlides.length * perSlide).toFixed(1) + ' ثانية';
            }

            function moveSlide(index, delta) {
                const target = index + delta;
                if (target < 0 || target >= userSlides.length) return;
                const copy = userSlides.slice();
                const [item] = copy.splice(index, 1);
                copy.splice(target, 0, item);
                userSlides = copy;
                renderSlideList();
            }

            function removeSlide(index) {
                const removed = userSlides[index];
                if (removed && removed.url) {
                    try { URL.revokeObjectURL(removed.url); } catch (_) {}
                }
                userSlides.splice(index, 1);
                renderSlideList();
            }

            function renderSlideList() {
                updateSummary();
                if (!slideList) return;
                slideList.innerHTML = '';

                if (!userSlides.length) {
                    const empty = document.createElement('div');
                    empty.className = 'slide-sub';
                    empty.style.cssText = 'text-align:center; padding:14px;';
                    empty.textContent = 'لا توجد صور مضافة بعد. أضف صورك ليتم استخدامها فقط في الفيديو.';
                    slideList.appendChild(empty);
                    return;
                }

                userSlides.forEach((slide, idx) => {
                    const row = document.createElement('div');
                    row.className = 'slide-item';
                    row.draggable = true;

                    row.addEventListener('dragstart', (e) => {
                        e.dataTransfer.setData('text/plain', String(idx));
                    });
                    row.addEventListener('dragover', (e) => e.preventDefault());
                    row.addEventListener('drop', (e) => {
                        e.preventDefault();
                        const fromIdx = parseInt(e.dataTransfer.getData('text/plain'), 10);
                        if (!Number.isNaN(fromIdx) && fromIdx !== idx) {
                            const copy = userSlides.slice();
                            const [moved] = copy.splice(fromIdx, 1);
                            copy.splice(idx, 0, moved);
                            userSlides = copy;
                            renderSlideList();
                        }
                    });

                    const thumb = document.createElement('img');
                    thumb.src = slide.url;
                    thumb.alt = slide.name;
                    thumb.className = 'slide-thumb';

                    const meta = document.createElement('div');
                    meta.className = 'slide-meta';
                    const title = document.createElement('div');
                    title.className = 'slide-title';
                    title.textContent = (idx + 1) + '. ' + slide.name;
                    const sub = document.createElement('div');
                    sub.className = 'slide-sub';
                    sub.textContent = (slide.width || 0) + '×' + (slide.height || 0);
                    meta.appendChild(title);
                    meta.appendChild(sub);

                    const actions = document.createElement('div');
                    actions.className = 'slide-actions';

                    const upBtn = document.createElement('button');
                    upBtn.type = 'button';
                    upBtn.className = 'icon-btn';
                    upBtn.textContent = '↑';
                    upBtn.disabled = idx === 0;
                    upBtn.onclick = () => moveSlide(idx, -1);

                    const downBtn = document.createElement('button');
                    downBtn.type = 'button';
                    downBtn.className = 'icon-btn';
                    downBtn.textContent = '↓';
                    downBtn.disabled = idx === userSlides.length - 1;
                    downBtn.onclick = () => moveSlide(idx, 1);

                    const delBtn = document.createElement('button');
                    delBtn.type = 'button';
                    delBtn.className = 'icon-btn';
                    delBtn.textContent = '✕';
                    delBtn.onclick = () => removeSlide(idx);

                    actions.appendChild(upBtn);
                    actions.appendChild(downBtn);
                    actions.appendChild(delBtn);

                    row.appendChild(thumb);
                    row.appendChild(meta);
                    row.appendChild(actions);
                    slideList.appendChild(row);
                });
            }

            function loadImageElement(srcUrl) {
                return new Promise((resolve, reject) => {
                    const img = new Image();
                    img.onload = () => resolve(img);
                    img.onerror = () => reject(new Error('تعذر تحميل الصورة'));
                    img.src = srcUrl;
                });
            }

            async function addFiles(fileList) {
                if (!fileList || !fileList.length) return;
                const imageFiles = Array.from(fileList).filter(f => f && f.type && f.type.startsWith('image/'));
                for (const file of imageFiles) {
                    const url = URL.createObjectURL(file);
                    try {
                        const img = await loadImageElement(url);
                        userSlides.push({
                            name: file.name,
                            url: url,
                            img: img,
                            width: img.naturalWidth || img.width,
                            height: img.naturalHeight || img.height
                        });
                    } catch (_) {
                        try { URL.revokeObjectURL(url); } catch (__) {}
                    }
                }
                renderSlideList();
                setStatus('تمت إضافة ' + userSlides.length + ' صورة من جهازك.');
            }

            function drawUserSlideFrame(ctx, w, h, slide, progress) {
                ctx.fillStyle = '#090d16';
                ctx.fillRect(0, 0, w, h);

                const img = slide.img;
                if (!img) return;

                const imgRatio = (img.naturalWidth || img.width || 1) / (img.naturalHeight || img.height || 1);
                const boxRatio = w / h;
                let baseW, baseH;
                if (imgRatio > boxRatio) {
                    baseW = w;
                    baseH = w / imgRatio;
                } else {
                    baseH = h;
                    baseW = h * imgRatio;
                }

                const motion = motionSelect ? motionSelect.value : 'zoomIn';
                let scale = 1.0;
                let offsetX = 0;
                let offsetY = 0;

                if (motion === 'zoomIn') {
                    scale = 1.0 + 0.08 * progress;
                } else if (motion === 'zoomOut') {
                    scale = 1.08 - 0.08 * progress;
                } else if (motion === 'panRight') {
                    scale = 1.06;
                    offsetX = (progress - 0.5) * (w * 0.05);
                } else if (motion === 'panLeft') {
                    scale = 1.06;
                    offsetX = (0.5 - progress) * (w * 0.05);
                }

                const drawW = baseW * scale;
                const drawH = baseH * scale;
                const drawX = (w - drawW) / 2 + offsetX;
                const drawY = (h - drawH) / 2 + offsetY;

                ctx.drawImage(img, drawX, drawY, drawW, drawH);

                const userCaption = (captionInput?.value || '').trim();
                if (userCaption) {
                    const barH = Math.max(44, Math.round(h * 0.08));
                    ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
                    ctx.fillRect(0, h - barH, w, barH);
                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold ' + Math.max(18, Math.round(h * 0.033)) + 'px Tahoma, Arial, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(userCaption, w / 2, h - barH / 2);
                }
            }

            async function runTimeline(recordMode) {
                if (isRunning) return;
                if (!userSlides.length) {
                    setStatus('يرجى رفع صورة واحدة على الأقل أولاً. لا يتم إنشاء شرائح أو نصوص تلقائية.');
                    if (typeof showToast === 'function') {
                        showToast('ارفع صورك أولاً؛ لن يتم إضافة أي صور أو نصوص تلقائية');
                    }
                    return;
                }

                const dims = getRatioDimensions();
                canvas.width = dims.width;
                canvas.height = dims.height;
                const ctx = canvas.getContext('2d');
                if (!ctx) return;

                isRunning = true;
                stopRequested = false;
                if (stopBtn) stopBtn.disabled = false;
                if (generateBtn) generateBtn.disabled = true;
                if (previewBtn) previewBtn.disabled = true;

                const fps = Math.max(15, Math.min(60, parseInt(fpsSelect?.value, 10) || 30));
                const perSlideSec = Math.max(0.5, parseFloat(durationInput?.value) || 2.5);
                const framesPerSlide = Math.max(1, Math.round(perSlideSec * fps));
                const totalFrames = userSlides.length * framesPerSlide;

                let recorder = null;
                let chunks = [];
                let audioCtx = null;
                let audioEl = null;

                if (recordMode) {
                    if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
                        setStatus('المتصفح الحالي لا يدعم تسجيل الفيديو من الكانفاس.');
                        isRunning = false;
                        if (stopBtn) stopBtn.disabled = true;
                        if (generateBtn) generateBtn.disabled = false;
                        if (previewBtn) previewBtn.disabled = false;
                        return;
                    }

                    const stream = canvas.captureStream(fps);
                    const audioFile = audioInput?.files?.[0];
                    if (audioFile) {
                        try {
                            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
                            audioEl = new Audio(URL.createObjectURL(audioFile));
                            audioEl.loop = true;
                            const srcNode = audioCtx.createMediaElementSource(audioEl);
                            const destNode = audioCtx.createMediaStreamDestination();
                            srcNode.connect(destNode);
                            srcNode.connect(audioCtx.destination);
                            destNode.stream.getAudioTracks().forEach(t => stream.addTrack(t));
                            await audioEl.play().catch(() => {});
                        } catch (_) {}
                    }

                    const mimeTypes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
                    const chosenMime = mimeTypes.find(m => MediaRecorder.isTypeSupported(m)) || '';
                    recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
                    recorder.ondataavailable = (ev) => {
                        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
                    };
                    recorder.start(200);
                    activeRecorder = recorder;
                }

                let frameCount = 0;
                for (let s = 0; s < userSlides.length; s++) {
                    if (stopRequested) break;
                    const slide = userSlides[s];
                    for (let f = 0; f < framesPerSlide; f++) {
                        if (stopRequested) break;
                        const p = framesPerSlide === 1 ? 1 : f / (framesPerSlide - 1);
                        drawUserSlideFrame(ctx, canvas.width, canvas.height, slide, p);
                        frameCount++;
                        setProgress((frameCount / totalFrames) * 100);
                        setStatus((recordMode ? 'جاري توليد الفيديو من صورك...' : 'معاينة صورك...') + ' (' + (s + 1) + '/' + userSlides.length + ')');
                        await new Promise(r => setTimeout(r, 1000 / fps));
                    }
                }

                if (audioEl) {
                    try { audioEl.pause(); URL.revokeObjectURL(audioEl.src); } catch (_) {}
                }
                if (audioCtx) {
                    try { audioCtx.close(); } catch (_) {}
                }

                if (recordMode && recorder && recorder.state !== 'inactive') {
                    await new Promise((resolve) => {
                        recorder.onstop = resolve;
                        recorder.stop();
                    });
                    if (chunks.length && !stopRequested) {
                        const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
                        if (currentVideoUrl) {
                            try { URL.revokeObjectURL(currentVideoUrl); } catch (_) {}
                        }
                        currentVideoUrl = URL.createObjectURL(blob);
                        if (resultVideo) {
                            resultVideo.src = currentVideoUrl;
                            resultVideo.load();
                        }
                        if (downloadLink) {
                            downloadLink.href = currentVideoUrl;
                            downloadLink.download = 'my-images-video.webm';
                        }
                        if (resultBox) resultBox.style.display = 'block';
                        setProgress(100);
                        setStatus('تم توليد الفيديو بنجاح باستخدام صورك فقط.');
                    } else {
                        setStatus('تم إيقاف توليد الفيديو.');
                    }
                } else {
                    setStatus(stopRequested ? 'تم إيقاف المعاينة.' : 'انتهت معاينة صورك.');
                }

                isRunning = false;
                activeRecorder = null;
                if (stopBtn) stopBtn.disabled = true;
                if (generateBtn) generateBtn.disabled = false;
                if (previewBtn) previewBtn.disabled = false;
            }

            function stopCurrentProcess() {
                stopRequested = true;
                if (activeRecorder && activeRecorder.state !== 'inactive') {
                    try { activeRecorder.stop(); } catch (_) {}
                }
            }

            function clearAllUserSlides() {
                stopCurrentProcess();
                userSlides.forEach(s => {
                    if (s && s.url) {
                        try { URL.revokeObjectURL(s.url); } catch (_) {}
                    }
                });
                userSlides = [];
                fileInput.value = '';
                renderSlideList();
                setProgress(0);
                setStatus('تم مسح جميع الصور.');
            }

            function deleteGeneratedVideo() {
                if (resultVideo) {
                    resultVideo.pause();
                    resultVideo.removeAttribute('src');
                    resultVideo.load();
                }
                if (currentVideoUrl) {
                    try { URL.revokeObjectURL(currentVideoUrl); } catch (_) {}
                    currentVideoUrl = '';
                }
                if (resultBox) resultBox.style.display = 'none';
                setStatus('تم حذف الفيديو الناتج.');
            }

            if (dropzone) {
                dropzone.addEventListener('click', () => fileInput.click());
                dropzone.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        fileInput.click();
                    }
                });
                dropzone.addEventListener('dragover', (e) => {
                    e.preventDefault();
                    dropzone.classList.add('dragover');
                });
                dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
                dropzone.addEventListener('drop', (e) => {
                    e.preventDefault();
                    dropzone.classList.remove('dragover');
                    addFiles(e.dataTransfer?.files);
                });
            }

            fileInput.addEventListener('change', (e) => {
                addFiles(e.target?.files);
            });

            const audioFileNameEl = document.getElementById('i2vAudioFileName');
            const audioClearBtn = document.getElementById('i2vAudioClearBtn');

            function syncAudioPickerLabel() {
                const file = audioInput && audioInput.files && audioInput.files[0];
                const text = (window.Img2VidUtils && typeof window.Img2VidUtils.formatAudioSelectionLabel === 'function')
                    ? window.Img2VidUtils.formatAudioSelectionLabel(file ? file.name : '')
                    : (file ? file.name : 'لم يتم اختيار ملف صوتي');
                if (audioFileNameEl) {
                    audioFileNameEl.textContent = text;
                    audioFileNameEl.classList.toggle('has-file', Boolean(file));
                }
                if (audioClearBtn) {
                    audioClearBtn.classList.toggle('hidden', !file);
                }
            }

            if (audioInput && !audioInput.__i2vAudioUiBound) {
                audioInput.__i2vAudioUiBound = true;
                audioInput.addEventListener('change', syncAudioPickerLabel);
            }
            if (audioClearBtn && !audioClearBtn.__i2vAudioClearBound) {
                audioClearBtn.__i2vAudioClearBound = true;
                audioClearBtn.addEventListener('click', () => {
                    if (audioInput) audioInput.value = '';
                    syncAudioPickerLabel();
                });
            }
            syncAudioPickerLabel();

            if (durationInput) {
                durationInput.addEventListener('input', updateSummary);
            }
            if (clearBtn) {
                clearBtn.addEventListener('click', clearAllUserSlides);
            }
            if (previewBtn) {
                previewBtn.addEventListener('click', () => runTimeline(false));
            }
            if (generateBtn) {
                generateBtn.addEventListener('click', () => runTimeline(true));
            }
            if (stopBtn) {
                stopBtn.addEventListener('click', stopCurrentProcess);
            }
            if (clearVideoBtn) {
                clearVideoBtn.addEventListener('click', deleteGeneratedVideo);
            }
            if (deleteResultInlineBtn) {
                deleteResultInlineBtn.addEventListener('click', deleteGeneratedVideo);
            }
            if (playResultBtn && resultVideo) {
                playResultBtn.addEventListener('click', () => {
                    if (resultVideo.src) resultVideo.play().catch(() => {});
                });
            }
            if (sendToNoteBtn) {
                sendToNoteBtn.addEventListener('click', () => {
                    const editor = document.getElementById('wordRichEditor');
                    if (editor && userSlides.length) {
                        const info = document.createElement('p');
                        info.textContent = 'فيديو مولّد من ' + userSlides.length + ' صورة مرفوعة: ' + userSlides.map(s => s.name).join('، ');
                        editor.appendChild(info);
                        if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
                        if (typeof showToast === 'function') showToast('تم إرسال معلومات صورك إلى الملاحظة');
                    }
                });
            }
            if (publishProjectBtn) {
                publishProjectBtn.addEventListener('click', () => {
                    if (typeof openShareModal === 'function') {
                        openShareModal();
                        const titleEl = document.getElementById('shareProjTitle');
                        const contentEl = document.getElementById('shareProjContent');
                        if (titleEl && !titleEl.value) titleEl.value = 'عرض صور المشروع (' + userSlides.length + ' صورة)';
                        if (contentEl && !contentEl.value) contentEl.value = 'الصور المستخدمة:\n' + userSlides.map((s, i) => (i + 1) + '. ' + s.name).join('\n');
                    }
                });
            }

            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && isRunning) {
                    stopCurrentProcess();
                }
            });

            window.generateVideoFromUserImages = function () {
                return runTimeline(true);
            };
            window.previewUserImagesSlideshow = function () {
                return runTimeline(false);
            };

            function triggerGenerateVideoAction(ev) {
                if (ev) {
                    ev.preventDefault();
                }
                if (isRunning) {
                    setStatus('جاري التوليد حالياً...');
                    return;
                }
                try {
                    runTimeline(true);
                } catch (err) {
                    const msg = 'تعذر بدء التوليد: ' + (err && err.message ? err.message : String(err));
                    setStatus(msg);
                    if (typeof showToast === 'function') showToast(msg);
                }
            }

            if (generateBtn) {
                generateBtn.onclick = triggerGenerateVideoAction;
                generateBtn.addEventListener('click', triggerGenerateVideoAction, true);
            }

            document.addEventListener('click', (e) => {
                const targetBtn = e.target && e.target.closest ? e.target.closest('#i2vGenerateBtn, [data-action="generate-video"]') : null;
                if (targetBtn) {
                    triggerGenerateVideoAction(e);
                }
            }, true);

            userSlides = [];
            renderSlideList();
        })();

/* ===== Inline Script #6 ===== */
(function () {
            if ('serviceWorker' in navigator) {
                window.addEventListener('load', function () {
                    navigator.serviceWorker.register('./sw.js').catch(function () {});
                });
            }

            let deferredInstallPrompt = null;
            window.addEventListener('beforeinstallprompt', function (e) {
                e.preventDefault();
                deferredInstallPrompt = e;
            });

            const originalTrigger = window.triggerPwaInstall;
            window.triggerPwaInstall = async function () {
                if (deferredInstallPrompt) {
                    deferredInstallPrompt.prompt();
                    try {
                        await deferredInstallPrompt.userChoice;
                    } catch (_) {}
                    deferredInstallPrompt = null;
                    return;
                }
                if (typeof originalTrigger === 'function') {
                    return originalTrigger();
                }
                const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
                const msg = isIos
                    ? 'لتثبيت التطبيق على آيفون: اضغط زر المشاركة ⬆️ ثم اختر "إضافة إلى الشاشة الرئيسية" (Add to Home Screen).'
                    : 'لتثبيت التطبيق: افتح قائمة المتصفح (⋮) بالأعلى واختر "تثبيت التطبيق" (Install app).';
                if (typeof showToast === 'function') {
                    showToast(msg);
                } else {
                    alert(msg);
                }
            };
        })();

/* ===== Inline Script #7 ===== */
(function () {
            const SCIENTIFIC_ENDPOINTS = {
                openAlex: 'https://api.openalex.org/works',
                wikipediaAr: 'https://ar.wikipedia.org/w/api.php',
                wikipediaEn: 'https://en.wikipedia.org/w/api.php',
                wikidata: 'https://www.wikidata.org/w/api.php'
            };

            function normalizeScientificQuery(raw) {
                return String(raw || '')
                    .replace(/[؟?!.,،؛:()\[\]{}"']/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim();
            }

            window.evaluateScienceMath = function (expr) {
                const cleaned = String(expr || '').trim();
                if (!cleaned) return { ok: false, error: 'EMPTY' };

                if (window.math && typeof window.math.evaluate === 'function') {
                    try {
                        return { ok: true, engine: 'math.js', value: window.math.evaluate(cleaned) };
                    } catch (err) {
                        return { ok: false, engine: 'math.js', error: String(err.message || err) };
                    }
                }

                const safeMath = cleaned.replace(/\^/g, '**').replace(/[^0-9+\-*/().%\s]/g, '');
                if (!safeMath.trim() || !/[0-9]/.test(safeMath)) {
                    return { ok: false, engine: 'fallback', error: 'UNSUPPORTED' };
                }

                try {
                    const out = Function(`"use strict"; return (${safeMath});`)();
                    if (typeof out === 'number' && Number.isFinite(out)) {
                        return { ok: true, engine: 'fallback', value: out };
                    }
                    return { ok: false, engine: 'fallback', error: 'NON_FINITE' };
                } catch (err) {
                    return { ok: false, engine: 'fallback', error: String(err.message || err) };
                }
            };

            window.solveSymbolicScience = function (expressionOrEq) {
                const input = String(expressionOrEq || '').trim();
                if (!input || typeof window.nerdamer !== 'function') return null;
                try {
                    return String(window.nerdamer(input).evaluate());
                } catch (_) {
                    return null;
                }
            };

            window.searchOpenAlexPapers = async function (query, limit = 3) {
                const q = normalizeScientificQuery(query);
                if (!q) return [];
                try {
                    const res = await fetch(`${SCIENTIFIC_ENDPOINTS.openAlex}?search=${encodeURIComponent(q)}&per-page=${limit}`);
                    if (!res.ok) return [];
                    const data = await res.json();
                    return (Array.isArray(data?.results) ? data.results : []).map(w => ({
                        source: 'OpenAlex',
                        title: w.title || '',
                        year: w.publication_year || '',
                        citedBy: Number(w.cited_by_count || 0),
                        doi: w.doi || ''
                    }));
                } catch (_) {
                    return [];
                }
            };

            window.searchWikipediaScience = async function (query, lang = 'ar') {
                const q = normalizeScientificQuery(query);
                if (!q) return null;
                const endpoint = lang === 'en' ? SCIENTIFIC_ENDPOINTS.wikipediaEn : SCIENTIFIC_ENDPOINTS.wikipediaAr;
                try {
                    const searchUrl = `${endpoint}?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=1&format=json&origin=*`;
                    const sRes = await fetch(searchUrl);
                    if (!sRes.ok) return null;
                    const sJson = await sRes.json();
                    const title = sJson?.query?.search?.[0]?.title;
                    if (!title) return null;

                    const extUrl = `${endpoint}?action=query&prop=extracts&exintro=1&explaintext=1&titles=${encodeURIComponent(title)}&format=json&origin=*`;
                    const eRes = await fetch(extUrl);
                    if (!eRes.ok) return null;
                    const eJson = await eRes.json();
                    const pages = eJson?.query?.pages || {};
                    const page = Object.values(pages)[0];
                    if (!page || !page.extract) return null;

                    return {
                        source: lang === 'en' ? 'Wikipedia (EN)' : 'Wikipedia (AR)',
                        title: page.title || title,
                        extract: String(page.extract).slice(0, 700)
                    };
                } catch (_) {
                    return null;
                }
            };

            window.buildScientificAiContext = async function (promptText) {
                const q = normalizeScientificQuery(promptText);
                if (!q) return '';

                const exprMatch = q.match(/[0-9]+(?:\s*[+\-*/^().%]\s*[0-9]+)+/);
                const mathCalc = exprMatch ? window.evaluateScienceMath(exprMatch[0]) : null;
                const symbolic = window.solveSymbolicScience(q);

                const [wikiAr, papers] = await Promise.all([
                    window.searchWikipediaScience(q, 'ar'),
                    window.searchOpenAlexPapers(q, 3)
                ]);
                const wiki = wikiAr || (await window.searchWikipediaScience(q, 'en'));

                const parts = [];
                if (mathCalc && mathCalc.ok) {
                    parts.push(`نتيجة حسابية (${exprMatch[0]}): ${mathCalc.value} [${mathCalc.engine}]`);
                }
                if (symbolic) {
                    parts.push(`تحليل رمزي (nerdamer): ${symbolic}`);
                }
                if (wiki && wiki.extract) {
                    parts.push(`موسوعة (${wiki.source} - ${wiki.title}): ${wiki.extract}`);
                }
                if (papers.length) {
                    parts.push('أبحاث علمية (OpenAlex): ' + papers.map(p => `${p.title} (${p.year}, اقتباسات: ${p.citedBy})`).join(' | '));
                }
                return parts.join('\n');
            };
        })();

/* ===== Inline Script #8 ===== */
(function () {
            window.wantsSourcesInPrompt = function (text) {
                const t = String(text || "").toLowerCase();
                return /(مرجع|مراجع|مصدر|مصادر|بحث|أبحاث|دراسة|دراسات|اقتباس|اقتباسات|موسوعة|ويكيبيديا|openalex|source|sources|reference|references|citation|citations|paper|papers)/i.test(t);
            };

            window.isSimpleArithmeticPrompt = function (text) {
                const cleaned = String(text || "")
                    .replace(/^(احسب|ما هو|ما ناتج|كم يساوي|يساوي|calculate|compute|what is)\s+/i, "")
                    .replace(/[؟?=.،]+$/g, "")
                    .trim();
                return /^[0-9]+(?:\s*[+\-*/^().%×÷]\s*[0-9]+)+$/.test(cleaned);
            };

            window.formatDirectAiAnswer = function (questionText, rawReplyText) {
                const q = String(questionText || "").trim();
                const reply = String(rawReplyText || "").trim();
                const wantsRefs = window.wantsSourcesInPrompt(q);

                if (!wantsRefs && window.isSimpleArithmeticPrompt(q) && typeof window.evaluateScienceMath === "function") {
                    const exprMatch = q.match(/[0-9]+(?:\s*[+\-*/^().%×÷]\s*[0-9]+)+/);
                    if (exprMatch) {
                        const normalizedExpr = exprMatch[0].replace(/×/g, "*").replace(/÷/g, "/");
                        const calc = window.evaluateScienceMath(normalizedExpr);
                        if (calc && calc.ok && typeof calc.value !== "undefined") {
                            return "يساوي " + calc.value;
                        }
                    }
                }

                if (!wantsRefs && reply) {
                    const stripped = reply
                        .replace(/\[?المراجع العلمية المرفقة:[\s\S]*$/i, "")
                        .replace(/(?:^|\n)\s*(?:المراجع|المصادر|References|Sources)\s*:[\s\S]*$/i, "")
                        .trim();
                    return stripped || reply;
                }

                return reply;
            };

            function appendAiBubble(containerId, role, text) {
                const box = document.getElementById(containerId);
                if (!box) return;
                const row = document.createElement("div");
                row.style.cssText = role === "user"
                    ? "margin:8px 0; padding:9px 12px; border-radius:8px; background:rgba(37,99,235,0.22); border:1px solid rgba(37, 99, 235, 0.35); color:#0f172a; font-size:13px;"
                    : "margin:8px 0; padding:9px 12px; border-radius:8px; background:rgba(248, 250, 252, 0.92); border:1px solid rgba(100, 116, 139, 0.48); color:#0f172a; font-size:13px; white-space:pre-wrap;";
                const label = document.createElement("div");
                label.style.cssText = `font-size:12px; font-weight:700; margin-bottom:2px; color:${role === "user" ? "#1d4ed8" : "#059669"};`;
                label.setAttribute("dir", "auto");
                label.textContent = role === "user" ? "أنت" : "المساعد";
                const body = document.createElement("div");
                body.setAttribute("dir", "auto");
                body.textContent = text;
                row.append(label, body);
                box.appendChild(row);
                box.scrollTop = box.scrollHeight;
            }

            window.askAiDirectEngine = async function (questionText, targetChatContainerId) {
                const q = String(questionText || "").trim();
                if (!q) return "";
                const includeRefs = window.wantsSourcesInPrompt(q);

                if (window.isSimpleArithmeticPrompt(q) && typeof window.evaluateScienceMath === "function") {
                    const exprMatch = q.match(/[0-9]+(?:\s*[+\-*/^().%×÷]\s*[0-9]+)+/);
                    if (exprMatch) {
                        const normalizedExpr = exprMatch[0].replace(/×/g, "*").replace(/÷/g, "/");
                        const calc = window.evaluateScienceMath(normalizedExpr);
                        if (calc && calc.ok && typeof calc.value !== "undefined") {
                            const ans = includeRefs
                                ? `يساوي ${calc.value}
المصدر: محرك الحساب الرياضي (${calc.engine})`
                                : `يساوي ${calc.value}`;
                            if (targetChatContainerId) appendAiBubble(targetChatContainerId, "ai", ans);
                            return ans;
                        }
                    }
                }

                let sciCtx = "";
                if (includeRefs && typeof window.buildScientificAiContext === "function") {
                    try {
                        sciCtx = await window.buildScientificAiContext(q);
                    } catch (_) {}
                }

                if (typeof window.callGeminiOrAiModel === "function") {
                    try {
                        const promptToSend = includeRefs && sciCtx
                            ? `${q}
[المراجع المطلوبة:
${sciCtx}
]`
                            : `${q}
[أجب بشكل مباشر ومختصر دون ذكر مراجع أو مصادر إلا إذا طلب المستخدم ذلك صراحة.]`;
                        const modelOut = await window.callGeminiOrAiModel(promptToSend);
                        if (modelOut && String(modelOut).trim()) {
                            const finalReply = window.formatDirectAiAnswer(q, String(modelOut).trim());
                            if (targetChatContainerId) appendAiBubble(targetChatContainerId, "ai", finalReply);
                            return finalReply;
                        }
                    } catch (_) {}
                }

                let fallbackReply = "";
                if (includeRefs && sciCtx) {
                    fallbackReply = `النتيجة والمراجع لـ "${q}":
${sciCtx}`;
                } else {
                    const sym = typeof window.solveSymbolicScience === "function" ? window.solveSymbolicScience(q) : null;
                    if (sym) {
                        fallbackReply = `النتيجة: ${sym}`;
                    } else if (typeof window.searchWikipediaScience === "function") {
                        const wiki = (await window.searchWikipediaScience(q, "ar")) || (await window.searchWikipediaScience(q, "en"));
                        if (wiki && wiki.extract) {
                            const firstSent = String(wiki.extract).split(/[.،\n]/)[0].trim();
                            fallbackReply = firstSent || String(wiki.extract).slice(0, 240);
                        }
                    }
                    if (!fallbackReply) {
                        fallbackReply = `تم استلام سؤالك: "${q}". اكتب "مع المراجع" إذا أردت مصادر وأبحاثاً مرفقة.`;
                    }
                }

                const cleanOut = window.formatDirectAiAnswer(q, fallbackReply);
                if (targetChatContainerId) appendAiBubble(targetChatContainerId, "ai", cleanOut);
                return cleanOut;
            };

            // Legacy sendAiMessage stub (overridden by ai-window.js)
            window.sendAiMessage = async function sendAiMessage() {
                const input = document.getElementById("aiChatInput");
                const q = String(input?.value || "").trim();
                if (!q) return;
                input.value = "";
                appendAiBubble("aiChatMessages", "user", q);
                await window.askAiDirectEngine(q, "aiChatMessages");
            };
        })();

/* ===== Inline Script #9 ===== */
(function () {
            window.switchAdvAiTab = function (tabName, btnEl) {
                document.querySelectorAll('.adv-ai-tab').forEach(b => b.classList.remove('active'));
                if (btnEl) btnEl.classList.add('active');
                ['rag', 'agents', 'transformers', 'tools'].forEach(key => {
                    const panel = document.getElementById('advPanel-' + key);
                    if (panel) panel.classList.toggle('hidden', key !== tabName);
                });
            };

            function collectNoteChunks() {
                const chunks = [];
                const editor = document.getElementById('wordRichEditor');
                const titleInput = document.getElementById('activeNoteTitle');
                const docTitle = (titleInput && titleInput.value.trim()) ? titleInput.value.trim() : 'المستند الحالي';
                if (editor) {
                    const rawText = (editor.innerText || editor.textContent || '').trim();
                    if (rawText) {
                        const paras = rawText.split(/\n+/).map(p => p.trim()).filter(p => p.length > 3);
                        paras.forEach((p, idx) => {
                            chunks.push({
                                source: docTitle + ' (مقطع #' + (idx + 1) + ')',
                                text: p
                            });
                        });
                    }
                }
                if (Array.isArray(window.notesData)) {
                    window.notesData.forEach((n, nIdx) => {
                        const t = (n && n.title) ? String(n.title) : ('ملاحظة ' + (nIdx + 1));
                        const plain = String((n && n.content) || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                        if (plain) {
                            chunks.push({ source: t, text: plain.slice(0, 400) });
                        }
                    });
                }
                if (!chunks.length) {
                    chunks.push({
                        source: 'دليل المنصة',
                        text: 'لا توجد نصوص كافية في دفتر الملاحظات بعد. اكتب ملاحظاتك أو أضف مستنداً ثم أعد البحث.'
                    });
                }
                return chunks;
            }

            window.indexNotesForRag = function () {
                const chunks = collectNoteChunks();
                window.__ragIndexedChunks = chunks;
                const out = document.getElementById('ragOutputBox');
                if (out) {
                    out.textContent = 'تمت فهرسة ' + chunks.length + ' مقطعاً من المستندات والملاحظات بنجاح.';
                }
            };

            window.runLocalRagSearch = function () {
                const q = String(document.getElementById('ragQueryInput')?.value || '').trim();
                const out = document.getElementById('ragOutputBox');
                if (!out) return;
                const chunks = Array.isArray(window.__ragIndexedChunks) && window.__ragIndexedChunks.length
                    ? window.__ragIndexedChunks
                    : collectNoteChunks();

                if (!q) {
                    out.textContent = 'أدخل كلمة أو سؤالاً للبحث الدلالي في ' + chunks.length + ' مقطعاً مفهرساً.';
                    return;
                }
                const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
                const scored = chunks.map(ch => {
                    const lower = ch.text.toLowerCase();
                    let score = 0;
                    terms.forEach(term => {
                        if (lower.includes(term)) score += 2;
                    });
                    return { ...ch, score };
                }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);

                if (!scored.length) {
                    out.textContent = 'لم يتم العثور على تطابق مباشر لـ "' + q + '" في الملاحظات المفهرسة (' + chunks.length + ' مقطع).';
                    return;
                }
                out.textContent = scored.map((item, i) =>
                    (i + 1) + ') [المصدر: ' + item.source + ' | مطابقة: ' + item.score + ']\n' + item.text
                ).join('\n\n');
            };

            window.runMultiAgentWorkflow = function () {
                const goal = String(document.getElementById('multiAgentGoalInput')?.value || '').trim();
                const out = document.getElementById('multiAgentOutputBox');
                if (!out) return;
                if (!goal) {
                    out.textContent = 'يرجى كتابة موضوع أو إشكالية أولاً لتشغيل خط الوكلاء.';
                    return;
                }
                const state = {
                    topic: goal,
                    researcher: 'الوكيل الباحث: جمع المحاور الأساسية المرتبطة بـ "' + goal + '" وتحديد الفرضيات والقيود.',
                    analyst: 'الوكيل المحلل: قارن بين النهج العملي والنظري وحدد نقاط القوة والمخاطر المحتملة.',
                    critic: 'الوكيل المدقق: راجع الاستنتاجات، وأوصى بإضافة شواهد قابلة للقياس قبل الاعتماد النهائي.'
                };
                out.textContent = [
                    '• ' + state.researcher,
                    '• ' + state.analyst,
                    '• ' + state.critic
                ].join('\n\n');
            };

            window.runTransformersJsExperiment = async function () {
                const task = document.getElementById('tjsTaskSelect')?.value || 'sentiment-analysis';
                const text = String(document.getElementById('tjsInputText')?.value || '').trim();
                const out = document.getElementById('tjsOutputBox');
                if (!out) return;
                if (!text) {
                    out.textContent = 'أدخل نصاً لاختبار Transformers.js.';
                    return;
                }

                const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
                out.textContent = 'جاري فحص WebGPU (' + (hasWebGpu ? 'متاح' : 'غير متاح - استخدام WASM/CPU') + ') وتحميل @huggingface/transformers...';

                try {
                    const mod = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.2');
                    const { pipeline } = mod;
                    if (task === 'feature-extraction') {
                        const extractor = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
                            device: hasWebGpu ? 'webgpu' : 'wasm'
                        });
                        const tensor = await extractor(text, { pooling: 'mean', normalize: true });
                        const arr = Array.from(tensor.data || []);
                        out.textContent = 'تم استخراج متجه تضمين بطول ' + arr.length + ' عنصر (أول 6 قيم): [' + arr.slice(0, 6).map(n => Number(n).toFixed(4)).join(', ') + ']';
                    } else {
                        const classifier = await pipeline('sentiment-analysis', 'Xenova/distilbert-base-uncased-finetuned-sst-2-english', {
                            device: hasWebGpu ? 'webgpu' : 'wasm'
                        });
                        const res = await classifier(text);
                        out.textContent = 'نتيجة التصنيف عبر Transformers.js: ' + JSON.stringify(res, null, 2);
                    }
                } catch (err) {
                    out.textContent = 'تعذر تشغيل النموذج في البيئة الحالية (' + (err && err.message ? err.message : String(err)) + '). تأكد من اتصال الإنترنت ودعم المتصفح.';
                }
            };

            window.runStructuredToolCall = async function () {
                const toolName = document.getElementById('toolCallerSelect')?.value || 'math';
                const arg = String(document.getElementById('toolCallerArg')?.value || '').trim();
                const out = document.getElementById('toolCallerOutputBox');
                if (!out) return;

                let structuredResult = {
                    ok: false,
                    tool: toolName,
                    input: arg,
                    timestamp: new Date().toISOString()
                };

                if (toolName === 'math') {
                    const evalRes = typeof window.evaluateScienceMath === 'function'
                        ? window.evaluateScienceMath(arg)
                        : { ok: false, error: 'evaluateScienceMath unavailable' };
                    const symRes = typeof window.solveSymbolicScience === 'function'
                        ? window.solveSymbolicScience(arg)
                        : null;
                    structuredResult = {
                        ...structuredResult,
                        ok: Boolean(evalRes && evalRes.ok) || Boolean(symRes),
                        numericResult: evalRes,
                        symbolicResult: symRes
                    };
                } else if (toolName === 'openalex') {
                    const papers = typeof window.searchOpenAlexPapers === 'function'
                        ? await window.searchOpenAlexPapers(arg || 'machine learning', 3)
                        : [];
                    structuredResult = {
                        ...structuredResult,
                        ok: papers.length > 0,
                        resultsCount: papers.length,
                        papers
                    };
                } else if (toolName === 'workspace') {
                    const notesCount = Array.isArray(window.notesData) ? window.notesData.length : 0;
                    const tasksCount = Array.isArray(window.tasksData) ? window.tasksData.length : 0;
                    structuredResult = {
                        ...structuredResult,
                        ok: true,
                        notesCount,
                        tasksCount
                    };
                }

                out.textContent = JSON.stringify(structuredResult, null, 2);
            };
        })();

/* ===== Inline Script #10 ===== */
(function () {
            window.__lastPdfProcessorReport = 'لم يتم تنفيذ عملية على ملفات PDF بعد.';

            function setPdfStatus(msg) {
                window.__lastPdfProcessorReport = msg;
                const box = document.getElementById('pdfToolsStatusBox');
                if (box) box.textContent = msg;
            }

            window.inspectSelectedPdfs = async function () {
                if (window.PdfTools && typeof window.PdfTools.inspectSelectedPdfs === 'function') {
                    return window.PdfTools.inspectSelectedPdfs();
                }
                const input = document.getElementById('pdfMergeFilesInput');
                const files = Array.from(input && input.files ? input.files : []);
                if (!files.length) {
                    setPdfStatus('يرجى اختيار ملف PDF واحد أو أكثر أولاً.');
                    return;
                }
                const details = [];
                for (let i = 0; i < files.length; i++) {
                    const f = files[i];
                    let pageGuess = 'غير محدد';
                    try {
                        const text = await f.text();
                        const matches = text.match(/\/Type\s*\/Page/g);
                        if (matches && matches.length) {
                            pageGuess = String(matches.length) + ' صفحة تقريباً';
                        }
                    } catch (_) {}
                    const kb = (f.size / 1024).toFixed(1);
                    details.push((i + 1) + ') ' + f.name + ' (' + kb + ' KB — ' + pageGuess + ')');
                }
                setPdfStatus('تم فحص ' + files.length + ' ملف PDF:\n' + details.join('\n'));
            };

            window.preparePdfSplitRange = function () {
                if (window.PdfTools && typeof window.PdfTools.preparePdfSplitRange === 'function') {
                    return window.PdfTools.preparePdfSplitRange();
                }
                const fileInput = document.getElementById('pdfSplitFileInput');
                const rangeInput = document.getElementById('pdfPageRangeInput');
                const file = fileInput && fileInput.files && fileInput.files[0];
                const range = String(rangeInput && rangeInput.value ? rangeInput.value : '').trim();
                if (!file) {
                    setPdfStatus('اختر ملف PDF المراد تحديد صفحاته.');
                    return;
                }
                if (!range) {
                    setPdfStatus('أدخل نطاق الصفحات (مثال: 1-3 أو 2,5).');
                    return;
                }
                setPdfStatus('تم تجهيز نطاق الصفحات [' + range + '] للملف: ' + file.name + '. يمكنك استخدام نافذة الطباعة/PDF لحفظ النطاق المطلوب.');
            };

            window.buildPrintableImagesPdfView = async function () {
                if (window.PdfTools && typeof window.PdfTools.buildPrintableImagesPdfView === 'function') {
                    return window.PdfTools.buildPrintableImagesPdfView();
                }
                const input = document.getElementById('pdfImagesToSheetInput');
                const files = Array.from(input && input.files ? input.files : []).filter(f => f.type && f.type.startsWith('image/'));
                if (!files.length) {
                    setPdfStatus('اختر صورة واحدة أو أكثر لتحويلها إلى صفحة PDF.');
                    return;
                }
                const dataUrls = await Promise.all(files.map(file => new Promise((resolve) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve({ name: file.name, url: reader.result });
                    reader.onerror = () => resolve(null);
                    reader.readAsDataURL(file);
                })));
                const valid = dataUrls.filter(Boolean);
                const printWin = window.open('', '_blank');
                if (!printWin) {
                    setPdfStatus('تم تجهيز ' + valid.length + ' صورة، يرجى السماح بالنوافذ المنبثقة لفتح صفحة الحفظ كـ PDF.');
                    return;
                }
                const imgsHtml = valid.map(item =>
                    '<div style="page-break-inside:avoid;margin-bottom:18px;text-align:center;"><img src="' + item.url + '" style="max-width:100%;max-height:85vh;border:1px solid #cbd5e1;border-radius:6px;"><div style="font-size:12px;color:#475569;margin-top:6px;">' + item.name.replace(/</g, '&lt;') + '</div></div>'
                ).join('');
                printWin.document.write(
                    '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>معالجات pdf - تصدير</title></head>' +
                    '<body style="font-family:Tahoma,sans-serif;padding:20px;"><h3>صفحة صور المشروع (PDF)</h3>' +
                    imgsHtml +
                    '<script>window.onload=function(){window.print();};<\/script>' +
                    '</body></html>'
                );
                printWin.document.close();
                setPdfStatus('تم فتح صفحة ' + valid.length + ' صورة جاهزة للحفظ كـ PDF عبر الطباعة.');
            };

            window.sendPdfSummaryToNote = function () {
                if (window.PdfTools && typeof window.PdfTools.sendPdfSummaryToNote === 'function') {
                    return window.PdfTools.sendPdfSummaryToNote();
                }
                const editor = document.getElementById('wordRichEditor');
                if (!editor) return;
                const p = document.createElement('p');
                p.textContent = 'تقرير معالجات pdf: ' + window.__lastPdfProcessorReport;
                editor.appendChild(p);
                if (typeof updateCurrentNoteContent === 'function') updateCurrentNoteContent();
                if (typeof showToast === 'function') showToast('تم إرسال تقرير PDF إلى دفتر الملاحظات');
            };

            window.sendPdfSummaryToWorkshop = function () {
                if (window.PdfTools && typeof window.PdfTools.sendPdfSummaryToWorkshop === 'function') {
                    return window.PdfTools.sendPdfSummaryToWorkshop();
                }
                const taskInput = document.getElementById('taskInput');
                if (taskInput && typeof addTask === 'function') {
                    taskInput.value = 'مراجعة PDF: ' + window.__lastPdfProcessorReport.split('\n')[0].slice(0, 80);
                    addTask();
                    if (typeof showToast === 'function') showToast('تمت إضافة مهمة مراجعة PDF');
                }
            };
        })();

/* ===== Inline Script #11 ===== */
(function () {
        const PUBLIC_ONLY_FIREBASE_CONFIG = {
            apiKey: "AIzaSyCibfAnFN0BACS9-OKf5wmals4KpKc_FKY",
            authDomain: "smart-student-platform-f6eaf.firebaseapp.com",
            databaseURL: "https://smart-student-platform-f6eaf-default-rtdb.firebaseio.com",
            projectId: "smart-student-platform-f6eaf",
            storageBucket: "smart-student-platform-f6eaf.firebasestorage.app",
            messagingSenderId: "112366788977",
            appId: "1:112366788977:web:9e3e00e2c53f6d3e4a96d0",
            measurementId: "G-W99PJPCHQ8"
        };

        if (typeof firebase === "undefined" || !firebase.database) {
            return;
        }
        if (!firebase.apps.length) {
            firebase.initializeApp(PUBLIC_ONLY_FIREBASE_CONFIG);
        }
        const rtdb = firebase.database();
        const CLIENT_SESSION_ID = "cli_" + Math.random().toString(36).slice(2, 10) + "_" + Date.now().toString(36);

        function cleanKey(raw, fallback) {
            const s = String(raw || "")
                .replace(/^#/, "")
                .trim()
                .replace(/[.#$\[\]]/g, "_")
                .slice(0, 64);
            return s || fallback;
        }

        function getActor() {
            const u = (typeof currentUser !== "undefined" && currentUser) ? currentUser : null;
            let savedId = "";
            try { savedId = localStorage.getItem("ssp_ff_player_id") || ""; } catch (_) {}
            const id = cleanKey((u && u.id) || savedId || String(Math.floor(100000 + Math.random() * 900000)), "1001");
            try { localStorage.setItem("ssp_ff_player_id", id); } catch (_) {}
            const navName = document.getElementById("navUsername")?.textContent || "";
            const name = String((u && u.username) || navName || "طالب").trim().slice(0, 40) || "طالب";
            return { id, name, uid: (window.getCurrentUid ? window.getCurrentUid() : '') };
        }

        // 1) قسم غرفة المذاكرة العامة (#section-studyRoom) — قنوات متعددة + ردود
        let activeStudyChannelId = window.ACTIVE_STUDY_CHANNEL || "general-study-room";
        let attachedStudyChannelId = null;
        let lastStudyMsgsSig = "";
        let lastStudyMembersSig = "";
        let studyMembersRef = null, studyMembersCb = null;
        let studyMsgsRef = null, studyMsgsCb = null;
        let studyPomoRef = null, studyPomoCb = null;
        let studyInputWired = false;
        let studyPendingReply = null;

        function clearStudyReply() {
            studyPendingReply = null;
            const bar = document.getElementById("studyReplyBar");
            if (bar) { bar.classList.add("hidden"); bar.innerHTML = ""; }
        }

        function setStudyReply(senderName, snippet) {
            studyPendingReply = { senderName: String(senderName || "طالب"), snippet: String(snippet || "...") };
            const bar = document.getElementById("studyReplyBar");
            if (!bar) return;
            bar.classList.remove("hidden");
            bar.innerHTML = "";
            const span = document.createElement("span");
            span.textContent = `↩️ الرد على ${studyPendingReply.senderName}: ${studyPendingReply.snippet.slice(0, 50)}`;
            const closeBtn = document.createElement("button");
            closeBtn.type = "button";
            closeBtn.className = "vc-reply-cancel";
            closeBtn.textContent = "✕";
            closeBtn.onclick = clearStudyReply;
            bar.append(span, closeBtn);
            document.getElementById("studyChatInput")?.focus();
        }

        function attachStudyRoomListeners(channelId) {
            const studySection = document.getElementById("section-studyRoom");
            if (!studySection) return;
            const targetChannelId = String(channelId || "general-study-room").replace(/[^a-zA-Z0-9_-]/g, "") || "general-study-room";
            if (attachedStudyChannelId === targetChannelId && studyMsgsRef && studyMembersRef) {
                return;
            }
            activeStudyChannelId = targetChannelId;
            attachedStudyChannelId = targetChannelId;
            lastStudyMsgsSig = "";
            lastStudyMembersSig = "";
            window.ACTIVE_STUDY_CHANNEL = activeStudyChannelId;

            if (studyMembersRef && studyMembersCb) studyMembersRef.off("value", studyMembersCb);
            if (studyMsgsRef && studyMsgsCb) studyMsgsRef.off("value", studyMsgsCb);
            if (studyPomoRef && studyPomoCb) studyPomoRef.off("value", studyPomoCb);

            const me = getActor();
            const currentUid = (window.getCurrentUid ? window.getCurrentUid() : '') || '';
            if (!currentUid) return;
            const statusSelect = document.getElementById("myStudyStatus");
            const currentStatus = (statusSelect && statusSelect.value) || "أراجع المحاضرات 📚";
            const memberRef = rtdb.ref(`public/studyRoom/${activeStudyChannelId}/members/${currentUid}`);

            memberRef.set({
                id: me.id,
                name: me.name,
                status: currentStatus,
                online: true,
                updatedAt: firebase.database.ServerValue.TIMESTAMP
            }).catch(() => {});
            memberRef.onDisconnect().update({
                online: false,
                updatedAt: firebase.database.ServerValue.TIMESTAMP
            }).catch(() => {});

            studyMembersRef = rtdb.ref(`public/studyRoom/${activeStudyChannelId}/members`);
            studyMembersCb = (snap) => {
                const active = [];
                if (snap && snap.exists()) {
                    snap.forEach((child) => {
                        const v = child.val() || {};
                        if (v.online !== false) {
                            active.push({
                                uid: child.key,
                                id: cleanKey(v.id || child.key, child.key),
                                name: String(v.name || "طالب").slice(0, 40),
                                status: String(v.status || "متصل").slice(0, 80)
                            });
                        }
                    });
                }
                const countBadge = document.getElementById("studyActiveCountBadge");
                if (countBadge) {
                    const count = active.length;
                    countBadge.textContent = count <= 1 ? '🟢 متصل الآن' : (count === 2 ? '🟢 طالبان متصلان' : `🟢 ${count} طلاب متصلون`);
                }
                const membersSig = active.map((m) => `${m.uid}|${m.id}|${m.name}|${m.status}`).join("\n");
                const listEl = document.getElementById("onlineStudentsList");
                if (listEl && membersSig !== lastStudyMembersSig) {
                    lastStudyMembersSig = membersSig;
                    listEl.innerHTML = "";
                    const myUid = (window.getCurrentUid ? window.getCurrentUid() : "") || "";
                    active.forEach((m) => {
                        const row = document.createElement("div");
                        row.style.cssText = "padding:7px 8px; border-bottom:1px solid rgba(100, 116, 139, 0.22); display:flex; justify-content:space-between; align-items:center; gap:8px; font-size:12px;";
                        const left = document.createElement("span");
                        left.style.color = "#0f172a";
                        left.textContent = `🟢 ${m.name} (#${m.id})`;
                        const rightWrap = document.createElement("span");
                        rightWrap.style.cssText = "display:inline-flex; align-items:center; gap:6px;";
                        const right = document.createElement("span");
                        right.style.color = "#2563eb";
                        right.textContent = m.status;
                        rightWrap.appendChild(right);
                        if (m.uid && m.uid !== myUid && typeof window.openPrivateChatWithFriend === "function") {
                            const dmBtn = document.createElement("button");
                            dmBtn.type = "button";
                            dmBtn.className = "vc-transcribe-btn";
                            dmBtn.title = "مراسلة خاصة";
                            dmBtn.textContent = "💬";
                            dmBtn.onclick = () => window.openPrivateChatWithFriend(m.uid, m.name);
                            rightWrap.appendChild(dmBtn);
                        }
                        row.append(left, rightWrap);
                        listEl.appendChild(row);
                    });
                }
            };
            studyMembersRef.on("value", studyMembersCb);

            const chatBox = document.getElementById("studyChatMessages");
            const chatInput = document.getElementById("studyChatInput");
            const sendBtn = studySection.querySelector('button[onclick*="sendStudyMessage"]');

            const pushPublicStudyMessage = function () {
                if (!chatInput) return;
                let text = String(chatInput.value || "").trim();
                if (!text) return;
                if (studyPendingReply && window.VoiceComms && typeof window.VoiceComms.encodeReplyPrefix === "function") {
                    text = window.VoiceComms.encodeReplyPrefix(studyPendingReply.senderName, studyPendingReply.snippet) + text;
                }
                text = text.slice(0, 500);
                const actor = getActor();
                rtdb.ref(`public/studyRoom/${activeStudyChannelId}/messages`).push().set({
                    senderId: actor.id,
                    senderUid: (window.getCurrentUid ? window.getCurrentUid() : ''),
                    senderName: actor.name,
                    text,
                    createdAt: firebase.database.ServerValue.TIMESTAMP
                });
                chatInput.value = "";
                clearStudyReply();
            };

            if (!studyInputWired) {
                studyInputWired = true;
                if (statusSelect) {
                    statusSelect.addEventListener("change", () => {
                        const actor = getActor();
                        rtdb.ref(`public/studyRoom/${activeStudyChannelId}/members/${actor.uid || actor.id}`).update({
                            name: actor.name,
                            status: statusSelect.value,
                            online: true,
                            updatedAt: firebase.database.ServerValue.TIMESTAMP
                        });
                    });
                }
                if (sendBtn) {
                    sendBtn.addEventListener("click", function (e) {
                        e.preventDefault();
                        e.stopImmediatePropagation();
                        pushPublicStudyMessage();
                    }, true);
                }
                if (chatInput) {
                    chatInput.addEventListener("keydown", function (e) {
                        if (e.key === "Enter") {
                            e.preventDefault();
                            e.stopImmediatePropagation();
                            pushPublicStudyMessage();
                        }
                    }, true);
                }
            }

            if (chatBox) {
                studyMsgsRef = rtdb.ref(`public/studyRoom/${activeStudyChannelId}/messages`).limitToLast(60);
                studyMsgsCb = (snap) => {
                    const q = (document.getElementById("studyChatSearchInput")?.value || "").trim().toLowerCase();
                    if (!snap || !snap.exists()) {
                        if (lastStudyMsgsSig !== "__empty__") {
                            lastStudyMsgsSig = "__empty__";
                            chatBox.innerHTML = "";
                        }
                        return;
                    }
                    const items = [];
                    snap.forEach((child) => {
                        items.push({ key: child.key, m: child.val() || {} });
                    });
                    const sig = items.map((x) => `${x.key}|${x.m.senderId || ""}|${x.m.text || ""}|${x.m.createdAt || ""}`).join("\n");
                    if (sig === lastStudyMsgsSig) return;
                    const wasEmptyOrNewChannel = !lastStudyMsgsSig;
                    lastStudyMsgsSig = sig;

                    const existingByKey = new Map();
                    Array.from(chatBox.children).forEach((el) => {
                        const k = el.getAttribute && el.getAttribute("data-msg-key");
                        if (k) existingByKey.set(k, el);
                    });

                    const incomingKeys = new Set(items.map((x) => x.key));
                    existingByKey.forEach((el, k) => {
                        if (!incomingKeys.has(k)) el.remove();
                    });

                    let addedNew = false;
                    items.forEach(({ key, m }) => {
                        const msgSig = `${m.senderId || ""}|${m.text || ""}|${m.createdAt || ""}`;
                        const existing = existingByKey.get(key);
                        if (existing && existing.getAttribute("data-msg-sig") === msgSig) {
                            if (q) {
                                existing.classList.toggle("hidden", !(existing.innerText || existing.textContent || "").toLowerCase().includes(q));
                            } else {
                                existing.classList.remove("hidden");
                            }
                            return;
                        }

                        addedNew = true;
                        const item = document.createElement("div");
                        item.setAttribute("data-msg-key", key);
                        item.setAttribute("data-msg-sig", msgSig);
                        const mine = String(m.senderId || "") === String(getActor().id || "");
                        item.className = "chat-msg " + (mine ? "chat-msg-user" : "chat-msg-other");

                        const header = document.createElement("div");
                        header.style.cssText = "display:flex; justify-content:space-between; align-items:center; gap:6px; font-size:11px; color:#2563eb; font-weight:bold; margin-bottom:3px;";
                        let tStr = "";
                        if (typeof m.createdAt === "number") {
                            try { tStr = " · " + new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); } catch (_) {}
                        }
                        const whoSpan = document.createElement("span");
                        whoSpan.textContent = `${m.senderName || "طالب"} (#${m.senderId || "?"})${tStr}`;
                        const replyBtn = document.createElement("button");
                        replyBtn.type = "button";
                        replyBtn.className = "vc-msg-reply-btn";
                        replyBtn.textContent = "↩️";
                        replyBtn.title = "رد على هذه الرسالة";
                        replyBtn.onclick = () => setStudyReply(m.senderName || "طالب", m.text || "");
                        header.append(whoSpan, replyBtn);

                        const body = document.createElement("div");
                        if (window.VoiceComms && typeof window.VoiceComms.renderMessageBody === "function") {
                            window.VoiceComms.renderMessageBody(body, m.text || "");
                        } else {
                            body.textContent = m.text || "";
                        }
                        item.append(header, body);
                        if (q && !(item.innerText || item.textContent || "").toLowerCase().includes(q)) {
                            item.classList.add("hidden");
                        }
                        if (existing) {
                            chatBox.replaceChild(item, existing);
                        } else {
                            chatBox.appendChild(item);
                        }
                    });
                    if (wasEmptyOrNewChannel || addedNew) {
                        chatBox.scrollTop = chatBox.scrollHeight;
                    }
                };
                studyMsgsRef.on("value", studyMsgsCb);
            }

            studyPomoRef = rtdb.ref(`public/studyRoom/${activeStudyChannelId}/pomodoro`);
            studyPomoCb = (snap) => {
                if (!snap || !snap.exists()) return;
                const p = snap.val() || {};
                const timerEl = document.getElementById("studyPomodoroTimer");
                const modeBadge = document.getElementById("studyPomoModeBadge");
                if (timerEl && typeof p.seconds === "number") {
                    const mins = String(Math.floor(p.seconds / 60)).padStart(2, "0");
                    const secs = String(p.seconds % 60).padStart(2, "0");
                    timerEl.textContent = `${mins}:${secs}`;
                }
                if (modeBadge && p.modeLabel) {
                    modeBadge.textContent = p.modeLabel;
                }
            };
            studyPomoRef.on("value", studyPomoCb);
        }

        window.switchStudyChannel = function (channelId, label) {
            attachStudyRoomListeners(channelId);
            if (label && typeof showToast === "function") {
                showToast("انتقلت إلى قناة: " + label);
            }
        };

        function bindStudyRoomPublicSync() {
            if (!studyMsgsRef || attachedStudyChannelId !== activeStudyChannelId) {
                attachStudyRoomListeners(activeStudyChannelId);
            }
        }

        if (typeof window !== "undefined" && !window.__sspStudyRoomAuthBound) {
            window.__sspStudyRoomAuthBound = true;
            window.addEventListener("ssp:auth-changed", () => {
                attachedStudyChannelId = "";
                bindStudyRoomPublicSync();
            });
        }

        // 2) قسم المعارك الحية بين الأجهزة + إشعارات الدعوات + renderBattleTeams (#section-battleArena)
        let activeBattleSyncCode = "ROOM-101";
        let isApplyingRemoteBattleState = false;
        let currentBattleRoomRef = null;
        let currentBattleRoomListener = null;
        let currentBattleMovesRef = null;
        let currentBattleMovesListener = null;
        let currentInviteListenerRef = null;
        let currentInviteListenerId = "";
        let pendingBattleInviteObj = null;
        let lastAppliedBattleSeq = 0;

        window.__announcedBattleGuests = window.__announcedBattleGuests || new Set();
        window.battleRoomInfo = window.battleRoomInfo || { name: "غرفة التحدي السريع", code: "#ROOM-101" };
        window.battleTotalRounds = window.battleTotalRounds || 3;
        window.battleSize = window.battleSize || 1;
        window.customTeamB = window.customTeamB || [];

        if (typeof window.updateBattleRoomBanner !== "function") {
            window.updateBattleRoomBanner = function () {
                const nameEl = document.getElementById("battleRoomNameDisplay");
                const codeEl = document.getElementById("battleRoomCodeBadge");
                const roundsEl = document.getElementById("battleRoundsBadge");
                const roundsSel = document.getElementById("battleRoundsSelect");
                if (nameEl && window.battleRoomInfo?.name) {
                    nameEl.textContent = window.battleRoomInfo.name;
                }
                if (codeEl && window.battleRoomInfo?.code) {
                    codeEl.textContent = window.battleRoomInfo.code.startsWith("#")
                        ? window.battleRoomInfo.code
                        : "#" + window.battleRoomInfo.code;
                }
                if (roundsEl && window.battleTotalRounds) {
                    roundsEl.textContent = `${window.battleTotalRounds} جولات`;
                }
                if (roundsSel && window.battleTotalRounds) {
                    roundsSel.value = String(window.battleTotalRounds);
                }
            };
        }

        if (typeof window.setupBattleTeams !== "function") {
            window.setupBattleTeams = function () {
                const actor = getActor();
                if (!Array.isArray(window.battleTeamA) || !window.battleTeamA.length) {
                    window.battleTeamA = [{
                        name: actor.name,
                        studentId: `#${actor.id}`,
                        score: 0,
                        isUser: true,
                        isCustom: true
                    }];
                } else {
                    window.battleTeamA[0] = {
                        ...window.battleTeamA[0],
                        name: actor.name,
                        studentId: `#${actor.id}`,
                        isUser: true
                    };
                }

                if (Array.isArray(window.customTeamB) && window.customTeamB.length > 0) {
                    window.battleTeamB = window.customTeamB.slice(0, window.battleSize || 1).map((g, idx) => ({
                        name: g.name || `طالب #${idx + 1}`,
                        studentId: g.studentId || `#${2000 + idx}`,
                        score: Number(g.score) || 0,
                        isUser: false,
                        isCustom: true,
                        isLiveGuest: !!g.isLiveGuest
                    }));
                }

                if (typeof renderBattleTeams === "function") {
                    renderBattleTeams();
                }
            };
        }

        function wbToast(msg) {
            if (typeof showToast === "function") {
                showToast(msg);
            }
        }

        /* ==================== استقبال تحديثات الغرفة الحية عند قبول الضيف ==================== */
        window.applyIncomingBattleRoomState = function applyIncomingBattleRoomState(roomData) {
            if (!roomData || typeof roomData !== 'object') return;

            // 1. تحديث بيانات الغرفة وعدد الجولات والنمط إن تغيرت
            if (roomData.roomName || roomData.name || roomData.roomCode || roomData.code) {
                const rawCode = String(roomData.roomCode || roomData.code || window.battleRoomInfo.code);
                window.battleRoomInfo = {
                    name: roomData.roomName || roomData.name || window.battleRoomInfo.name,
                    code: rawCode.startsWith('#') ? rawCode : `#${rawCode.replace(/^#/, '')}`
                };
            }
            if (roomData.rounds || roomData.totalRounds) {
                window.battleTotalRounds = Number(roomData.rounds || roomData.totalRounds) || window.battleTotalRounds;
            }
            if (roomData.size) {
                const incomingSize = parseInt(roomData.size, 10);
                if (Number.isFinite(incomingSize) && incomingSize >= 1 && incomingSize <= 4 && incomingSize !== window.battleSize) {
                    window.battleSize = incomingSize;
                    document.querySelectorAll('.battle-mode-btn').forEach(b => b.classList.remove('active-mode'));
                    document.getElementById(`modeBtn${window.battleSize}v${window.battleSize}`)?.classList.add('active-mode');
                    const label = document.getElementById('battleModeLabel');
                    if (label) label.textContent = `${window.battleSize} vs ${window.battleSize}`;
                }
            }
            window.updateBattleRoomBanner();

            // 2. استخراج الضيوف المنضمين (سواء من حقل opponent أو players أو teamB)
            const currentUserId = String(
                (typeof currentUser !== 'undefined' && currentUser?.id) ||
                localStorage.getItem('ssp_ff_player_id') ||
                '1001'
            ).replace(/^#/, '');

            let rawPlayers = [];
            if (roomData.opponent && typeof roomData.opponent === 'object') {
                rawPlayers.push(roomData.opponent);
            }
            if (roomData.players && typeof roomData.players === 'object') {
                rawPlayers = rawPlayers.concat(Object.values(roomData.players));
            } else if (Array.isArray(roomData.teamB)) {
                rawPlayers = rawPlayers.concat(roomData.teamB);
            }

            const guests = rawPlayers.filter(p => {
                if (!p) return false;
                const pid = String(p.id || p.studentId || '').replace(/^#/, '');
                return pid && pid !== currentUserId;
            });

            if (guests.length > 0) {
                window.customTeamB = guests.slice(0, window.battleSize).map(g => {
                    const cleanId = String(g.id || g.studentId).replace(/^#/, '');
                    return {
                        name: g.name || g.username || `طالب #${cleanId}`,
                        studentId: `#${cleanId}`,
                        score: Number(g.score) || 0,
                        isUser: false,
                        isCustom: true,
                        isLiveGuest: true
                    };
                });

                window.setupBattleTeams();

                // إشعار المضيف مرة واحدة فقط لكل ضيف جديد ينضم
                window.customTeamB.forEach(guest => {
                    if (!window.__announcedBattleGuests.has(guest.studentId)) {
                        window.__announcedBattleGuests.add(guest.studentId);
                        wbToast(`انضم ${guest.name} (${guest.studentId}) إلى الغرفة! ⚔️`);
                    }
                });
            }
        };

        function formatDisplayId(rawId, fallback = "#1001") {
            const cleaned = cleanKey(rawId, "");
            if (!cleaned) return fallback;
            return "#" + cleaned;
        }

        function buildOpponentEntry(rawId, rawName, score = 0) {
            const normId = formatDisplayId(rawId, "#2000");
            const cleanName = String(rawName || "").trim().slice(0, 40) || `منافس ${normId}`;
            return {
                name: cleanName,
                studentId: normId,
                score: Number(score) || 0,
                isUser: false,
                isCustom: true
            };
        }

        function syncOpponentIntoBattleTeams(opponentInfo, roomHostInfo = null) {
            if (!opponentInfo || (!opponentInfo.id && !opponentInfo.studentId && !opponentInfo.name)) return;
            const oppId = cleanKey(opponentInfo.studentId || opponentInfo.id, "");
            const oppName = String(opponentInfo.name || opponentInfo.username || "").trim();
            const oppScore = Number(opponentInfo.score || 0);
            const oppEntry = buildOpponentEntry(oppId, oppName, oppScore);

            if (typeof customTeamB !== "undefined" && Array.isArray(customTeamB)) {
                const existingCustomIdx = customTeamB.findIndex(p => cleanKey(p.studentId || p.id, "") === oppId && oppId);
                if (existingCustomIdx >= 0) {
                    customTeamB[existingCustomIdx] = { ...customTeamB[existingCustomIdx], ...oppEntry };
                } else {
                    customTeamB.unshift(oppEntry);
                }
            }

            if (typeof battleTeamB !== "undefined" && Array.isArray(battleTeamB)) {
                if (!battleTeamB.length) {
                    battleTeamB.push(oppEntry);
                } else {
                    const existingIdx = battleTeamB.findIndex(p => cleanKey(p.studentId || p.id, "") === oppId && oppId);
                    if (existingIdx >= 0) {
                        battleTeamB[existingIdx] = { ...battleTeamB[existingIdx], ...oppEntry };
                    } else {
                        battleTeamB[0] = { ...oppEntry, score: Number(battleTeamB[0]?.score || oppScore || 0) };
                    }
                }
            }

            if (roomHostInfo && (roomHostInfo.id || roomHostInfo.name)) {
                const me = getActor();
                const hostId = cleanKey(roomHostInfo.id, "");
                if (hostId && hostId !== me.id && typeof battleTeamA !== "undefined" && Array.isArray(battleTeamA) && battleTeamA.length) {
                    const hostEntry = {
                        name: String(roomHostInfo.name || "مضيف الغرفة").trim().slice(0, 40),
                        studentId: formatDisplayId(hostId, "#1001"),
                        score: Number(battleTeamA[0]?.score || 0),
                        isUser: false,
                        isCustom: true
                    };
                    if (!battleTeamA[0]?.isUser) {
                        battleTeamA[0] = hostEntry;
                    }
                }
            }

            if (typeof renderBattleTeams === "function") {
                renderBattleTeams();
            }
        }

        function getCurrentRoomCodeClean() {
            const raw = document.getElementById("battleRoomCodeBadge")?.textContent || "ROOM-101";
            return cleanKey(raw, "ROOM-101");
        }

        function setCurrentRoomUi(roomCode, roomName) {
            const cleanCode = cleanKey(roomCode, "ROOM-101");
            const codeEl = document.getElementById("battleRoomCodeBadge");
            const nameEl = document.getElementById("battleRoomNameDisplay");
            if (codeEl) codeEl.textContent = "#" + cleanCode;
            if (nameEl && roomName) nameEl.textContent = String(roomName);
            window.battleRoomInfo = {
                name: roomName ? String(roomName) : (window.battleRoomInfo?.name || "غرفة التحدي السريع"),
                code: "#" + cleanCode
            };
            if (typeof battleRoomInfo !== "undefined" && battleRoomInfo) {
                battleRoomInfo.code = "#" + cleanCode;
                if (roomName) battleRoomInfo.name = String(roomName);
            }
        }

        function collectCurrentBattleSnapshot() {
            const actor = getActor();
            const code = getCurrentRoomCodeClean();
            const roomName = (document.getElementById("battleRoomNameDisplay")?.textContent || "غرفة التحدي السريع").trim();
            const rounds = (document.getElementById("battleRoundsSelect")?.value || "3");
            const domain = (document.getElementById("battleDomainSelect")?.value || "programming");
            const scoreA = (document.getElementById("teamAScoreBadge")?.textContent || "0 نقطة").trim();
            const scoreB = (document.getElementById("teamBScoreBadge")?.textContent || "0 نقطة").trim();
            const roundInfo = (document.getElementById("battleRoundInfo")?.textContent || "").trim();
            const timerText = (document.getElementById("battleTimerBadge")?.textContent || "").trim();
            const questionText = (document.getElementById("battleQuestionText")?.textContent || "").trim();
            const feedbackText = (document.getElementById("battleRoundFeedback")?.textContent || "").trim();
            const activeAreaHidden = !!document.getElementById("battleActiveArea")?.classList.contains("hidden");
            const summaryHidden = !!document.getElementById("battleSummaryArea")?.classList.contains("hidden");
            const summaryHtml = document.getElementById("battleSummaryArea")?.innerHTML || "";

            const teamASnapshot = (typeof battleTeamA !== "undefined" && Array.isArray(battleTeamA))
                ? battleTeamA.map(p => ({
                    name: String(p.name || "").slice(0, 40),
                    studentId: formatDisplayId(p.studentId || p.id, "#1001"),
                    score: Number(p.score) || 0,
                    isUser: !!p.isUser,
                    isCustom: !!p.isCustom
                }))
                : [];

            const teamBSnapshot = (typeof battleTeamB !== "undefined" && Array.isArray(battleTeamB))
                ? battleTeamB.map(p => ({
                    name: String(p.name || "").slice(0, 40),
                    studentId: formatDisplayId(p.studentId || p.id, "#5102"),
                    score: Number(p.score) || 0,
                    isUser: false,
                    isCustom: !!p.isCustom
                }))
                : [];

            const options = Array.from(document.querySelectorAll("#battleOptionsGrid button")).map((btn, idx) => ({
                index: idx,
                text: (btn.textContent || "").trim(),
                disabled: !!btn.disabled
            }));

            return {
                roomCode: code,
                roomName,
                rounds,
                size: window.battleSize || 1,
                domain,
                scoreA,
                scoreB,
                roundInfo,
                timerText,
                questionText,
                feedbackText,
                activeAreaHidden,
                summaryHidden,
                summaryHtml,
                options,
                teamA: teamASnapshot,
                teamB: teamBSnapshot,
                hostId: actor.id,
                hostName: actor.name,
                hostSessionId: window.battleHostSessionId || CLIENT_SESSION_ID,
                hostUid: (window.getCurrentUid ? window.getCurrentUid() : '') || '',
                sourceClientId: CLIENT_SESSION_ID,
                seq: Date.now(),
                updatedAt: firebase.database.ServerValue.TIMESTAMP
            };
        }

        function applyRemoteBattleSnapshot(data) {
            console.info("[battle] remote snapshot received", data && data.roomCode, "seq", data && data.seq, "from", data && data.sourceClientId);
            if (!data || data.sourceClientId === CLIENT_SESSION_ID) return;
            if (typeof data.seq === "number" && data.seq <= lastAppliedBattleSeq) return;
            if (typeof data.seq === "number") lastAppliedBattleSeq = data.seq;

            isApplyingRemoteBattleState = true;
            try {
                if (typeof window.applyIncomingBattleRoomState === "function") {
                    window.applyIncomingBattleRoomState(data);
                }

                const code = cleanKey(data.roomCode || activeBattleSyncCode, "ROOM-101");
                setCurrentRoomUi(code, data.roomName);

                const roundsEl = document.getElementById("battleRoundsSelect");
                const roundsBadge = document.getElementById("battleRoundsBadge");
                const domainEl = document.getElementById("battleDomainSelect");
                const scoreAEl = document.getElementById("teamAScoreBadge");
                const scoreBEl = document.getElementById("teamBScoreBadge");
                const roundInfoEl = document.getElementById("battleRoundInfo");
                const timerEl = document.getElementById("battleTimerBadge");
                const qTextEl = document.getElementById("battleQuestionText");
                const fbEl = document.getElementById("battleRoundFeedback");
                const optsGrid = document.getElementById("battleOptionsGrid");
                const activeArea = document.getElementById("battleActiveArea");
                const summaryArea = document.getElementById("battleSummaryArea");

                if (roundsEl && data.rounds) roundsEl.value = String(data.rounds);
                if (roundsBadge && data.rounds) roundsBadge.textContent = `${data.rounds} جولات`;
                if (domainEl && data.domain) domainEl.value = String(data.domain);
                if (scoreAEl && data.scoreA) scoreAEl.textContent = data.scoreA;
                if (scoreBEl && data.scoreB) scoreBEl.textContent = data.scoreB;

                if (Array.isArray(data.teamB) && data.teamB.length && typeof battleTeamB !== "undefined" && Array.isArray(battleTeamB)) {
                    data.teamB.forEach((remoteP, idx) => {
                        if (remoteP && (remoteP.name || remoteP.studentId)) {
                            const entry = buildOpponentEntry(remoteP.studentId, remoteP.name, remoteP.score || 0);
                            if (idx < battleTeamB.length) {
                                battleTeamB[idx] = { ...battleTeamB[idx], ...entry, isCustom: true };
                            }
                        }
                    });
                }

                if (data.opponent && (data.opponent.id || data.opponent.studentId || data.opponent.name)) {
                    syncOpponentIntoBattleTeams(data.opponent, { id: data.hostId, name: data.hostName });
                } else if (typeof renderBattleTeams === "function") {
                    renderBattleTeams();
                }

                const syncStatus = document.getElementById("battleLiveSyncStatus");
                if (syncStatus && data.opponent && (data.opponent.name || data.opponent.studentId)) {
                    const oppLabel = `${data.opponent.name || "منافس"} (${formatDisplayId(data.opponent.studentId || data.opponent.id, "#?")})`;
                    syncStatus.textContent = `✅ انضم الخصم: ${oppLabel}`;
                }

                if (activeArea && typeof data.activeAreaHidden === "boolean") {
                    activeArea.classList.toggle("hidden", data.activeAreaHidden);
                }
                if (roundInfoEl && typeof data.roundInfo === "string") {
                    roundInfoEl.textContent = data.roundInfo;
                }
                if (timerEl && data.timerText) {
                    timerEl.textContent = data.timerText;
                }
                if (qTextEl && typeof data.questionText === "string") {
                    qTextEl.textContent = data.questionText;
                }
                if (fbEl && typeof data.feedbackText === "string") {
                    fbEl.textContent = data.feedbackText;
                }

                if (optsGrid && Array.isArray(data.options) && data.options.length) {
                    const existingBtns = Array.from(optsGrid.querySelectorAll("button"));
                    if (existingBtns.length === data.options.length) {
                        const letters = ["A", "B", "C", "D"];
                        data.options.forEach((opt, i) => {
                            if (existingBtns[i]) {
                                const cleanOptText = String(opt.text || "").replace(/^[A-D1-4]\s*/, "").trim();
                                const badge = existingBtns[i].querySelector(".opt-letter");
                                if (badge) {
                                    const letterEl = document.createElement("span");
                                    letterEl.className = "opt-letter";
                                    letterEl.textContent = letters[i] || String(i + 1);
                                    const textEl = document.createElement("span");
                                    textEl.textContent = cleanOptText;
                                    existingBtns[i].replaceChildren(letterEl, textEl);
                                } else {
                                    existingBtns[i].textContent = opt.text;
                                }
                                existingBtns[i].disabled = !!window.battleAnswered;
                                existingBtns[i].onclick = () => {
                                    if (window.battleIsGuest) {
                                        Array.from(optsGrid.querySelectorAll("button")).forEach(x => { x.disabled = true; });
                                        recordBattleMoveToRoom(code, { type: "answer", optionIndex: i, optionText: cleanOptText });
                                    }
                                };
                            }
                        });
                    } else {
                        optsGrid.innerHTML = "";
                        data.options.forEach((opt) => {
                            const b = document.createElement("button");
                            b.type = "button";
                            b.className = "battle-option-btn";
                            b.textContent = opt.text;
                            b.disabled = !!window.battleAnswered;
                            b.onclick = () => {
                                if (window.battleIsGuest) {
                                    Array.from(optsGrid.querySelectorAll("button")).forEach(x => { x.disabled = true; });
                                    recordBattleMoveToRoom(code, { type: "answer", optionIndex: opt.index, optionText: opt.text });
                                    return;
                                }
                                const localIdx = mapRemoteOptionToLocal(opt.text);
                                if (localIdx >= 0 && typeof window.submitBattleChoice === "function") {
                                    window.submitBattleChoice(localIdx);
                                } else {
                                    recordBattleMoveToRoom(code, {
                                        type: "answer",
                                        optionIndex: opt.index,
                                        optionText: opt.text
                                    });
                                }
                            };
                            optsGrid.appendChild(b);
                        });
                    }
                }

                if (summaryArea && typeof data.summaryHidden === "boolean") {
                    summaryArea.classList.toggle("hidden", data.summaryHidden);
                    if (!data.summaryHidden && typeof data.summaryHtml === "string" && data.summaryHtml) {
                        if (window.Platform && window.Platform.sanitize) {
                            summaryArea.innerHTML = window.Platform.sanitize(data.summaryHtml);
                        } else {
                            summaryArea.textContent = data.summaryHtml;
                        }
                    }
                }
            } finally {
                setTimeout(() => {
                    isApplyingRemoteBattleState = false;
                }, 140);
            }
        }

        function getSafeBattleDb() {
            if (typeof rtdb !== "undefined" && rtdb && typeof rtdb.ref === "function") {
                return rtdb;
            }
            if (typeof firebase !== "undefined" && firebase.apps && firebase.apps.length && typeof firebase.database === "function") {
                return firebase.database();
            }
            return null;
        }

        // win-battle.js calls these through window.*; without these lines the calls were skipped
        // silently, so the host never listened to its room and never published its state.
        window.attachBattleRoomSyncListeners = attachBattleRoomSyncListeners;
        window.publishBattleStateNow = publishBattleStateNow;
        window.recordBattleMoveToRoom = recordBattleMoveToRoom;

        window.handleCantAnswerClick = function handleCantAnswerClick() {
            if (window.battleIsGuest) {
                document.querySelectorAll("#battleOptionsGrid button").forEach(x => { x.disabled = true; });
                const c = document.getElementById("cantAnswerBtn");
                if (c) c.disabled = true;
                recordBattleMoveToRoom(getCurrentRoomCodeClean(), { type: "cant_answer", optionIndex: -1, optionText: "عجز" });
                return;
            }
            if (typeof window.declareCantAnswer === "function") window.declareCantAnswer();
        };

        function mapRemoteOptionToLocal(text) {
            const q = window.battleQuestions && window.battleQuestions[window.battleRoundIndex];
            if (!q || !Array.isArray(q.options)) return -1;
            const clean = String(text || "").replace(/^[A-D1-4]\s*/, "").trim();
            return q.options.findIndex(o => String(o).trim() === clean);
        }

        function recordBattleMoveToRoom(roomCode, movePayload) {
            const db = getSafeBattleDb();
            if (!db) return;
            const cleanCode = cleanKey(roomCode || getCurrentRoomCodeClean(), "ROOM-101");
            const actor = getActor();
            db.ref(`public/battles/${cleanCode}/moves`).push().set({
                playerId: actor.id,
                playerName: actor.name,
                sourceClientId: CLIENT_SESSION_ID,
                ...movePayload,
                createdAt: firebase.database.ServerValue.TIMESTAMP
            }).catch(() => {});
        }

        function publishBattleStateNow() {
            if (isApplyingRemoteBattleState) return;
            if (window.battleIsGuest) return;
            const db = getSafeBattleDb();
            const myUid = (window.getCurrentUid ? window.getCurrentUid() : '') || '';
            if (!db || !myUid) return;
            const snap = collectCurrentBattleSnapshot();
            activeBattleSyncCode = snap.roomCode;
            const roomRef = db.ref(`public/battles/${snap.roomCode}`);
            roomRef.get().then((curSnap) => {
                if (!curSnap.exists()) {
                    return roomRef.set({
                        roomCode: snap.roomCode,
                        roomName: snap.roomName,
                        hostId: snap.hostId,
                        hostName: snap.hostName,
                        hostUid: myUid,
                        rounds: Number(snap.rounds) || 3,
                        domain: snap.domain || "programming",
                        status: "waiting",
                        round: 0,
                        createdAt: firebase.database.ServerValue.TIMESTAMP
                    });
                }
                const cur = curSnap.val() || {};
                if (cur.hostUid !== myUid) return null;
                return Promise.allSettled([
                    roomRef.child("rounds").set(Number(snap.rounds) || 3),
                    roomRef.child("domain").set(snap.domain || "programming")
                ]);
            }).catch(() => {});
        }

        function attachBattleRoomSyncListeners(roomCode) {
            const db = getSafeBattleDb();
            if (!db) return;
            const cleanCode = cleanKey(roomCode, "ROOM-101");
            activeBattleSyncCode = cleanCode;

            if (currentBattleRoomRef && currentBattleRoomListener) {
                currentBattleRoomRef.off("value", currentBattleRoomListener);
            }
            if (currentBattleMovesRef && currentBattleMovesListener) {
                currentBattleMovesRef.off("child_added", currentBattleMovesListener);
            }

            currentBattleRoomRef = db.ref(`public/battles/${cleanCode}`);
            currentBattleRoomListener = (snap) => {
                if (!snap || !snap.exists()) return;
                if (!window.battleIsGuest) { console.info("[battle] host ignores room snapshot"); return; }
                window.battleLiveRival = true;
                const val = snap.val() || {};
                if (val.hostSessionId) window.battleHostSessionId = val.hostSessionId;
                applyRemoteBattleSnapshot(val);
            };
            currentBattleRoomRef.on("value", currentBattleRoomListener);

            const roomJoinTime = Date.now();
            currentBattleMovesRef = db.ref(`public/battles/${cleanCode}/moves`);
            currentBattleMovesListener = (childSnap) => {
                if (!childSnap || !childSnap.exists()) return;
                const move = childSnap.val() || {};
                if (move.sourceClientId === CLIENT_SESSION_ID) return;
                const ts = Number(move.createdAt || 0);
                if (ts && ts < roomJoinTime - 2000) return;

                if (!window.battleIsGuest && typeof window.submitBattleChoice === "function") {
                    window.battleLiveRival = true;
                    if (move.type === "answer") {
                        const idx = Number.isInteger(move.optionIndex) && move.optionIndex >= 0
                            ? move.optionIndex
                            : mapRemoteOptionToLocal(move.optionText);
                        if (idx >= 0) window.submitBattleChoice(idx, true);
                    } else if (move.type === "cant_answer" && typeof window.declareCantAnswer === "function") {
                        window.declareCantAnswer(true);
                    }
                }

                const statusEl = document.getElementById("battleLiveSyncStatus");
                if (statusEl) {
                    const actionLabel = move.type === "cant_answer"
                        ? "أعلن عدم القدرة على الإجابة"
                        : `اختار الإجابة: ${move.optionText || ""}`;
                    statusEl.textContent = `⚡ ${move.playerName || "منافس"} (#${move.playerId || "?"}) ${actionLabel}`;
                }
            };
            currentBattleMovesRef.on("child_added", currentBattleMovesListener);

            // Host: when a guest joins, add them to team B and publish the room state,
            // so the guest's view and the host's teams both update.
            if (!window.battleIsGuest) {
                if (window.__battleMembersRef) {
                    try { window.__battleMembersRef.off(); } catch (_) {}
                }
                window.__battleMembersRef = db.ref(`public/battles/${cleanCode}/players`);
                window.__battleMembersRef.on("child_added", (mSnap) => {
                    if (!mSnap || !mSnap.exists()) return;
                    const myUid = (window.getCurrentUid ? window.getCurrentUid() : '') || '';
                    if (myUid && mSnap.key === myUid) return;
                    const m = mSnap.val() || {};
                    const oppId = m.studentId || mSnap.key || "";
                    if (!oppId && !m.name) return;
                    syncOpponentIntoBattleTeams({ id: oppId, studentId: oppId, name: m.name || "طالب", score: Number(m.score) || 0 });
                    publishBattleStateNow();
                });
            }
        }

        function renderInviteBannerWithActions(inviteObj) {
            const banner = document.getElementById("incomingInviteBanner");
            const textEl = document.getElementById("incomingInviteText");
            if (!banner || !textEl) return;

            pendingBattleInviteObj = inviteObj;
            const fromName = inviteObj.fromName || "منافس";
            const fromId = cleanKey(inviteObj.fromId || "", "?");
            const roomCode = cleanKey(inviteObj.roomCode || "ROOM-101", "ROOM-101");
            const roomName = inviteObj.roomName || `غرفة #${roomCode}`;

            textEl.textContent = `📩 دعوة معركة مباشرة من ${fromName} (#${fromId}) للانضمام إلى "${roomName}" (#${roomCode})`;
            banner.classList.remove("hidden");

            const actionsWrap = banner.querySelector("div:last-child");
            if (actionsWrap) {
                actionsWrap.innerHTML = "";
                const acceptBtn = document.createElement("button");
                acceptBtn.type = "button";
                acceptBtn.style.cssText = "background:#10b981; color:#fff; border:none; padding:7px 14px; border-radius:8px; cursor:pointer; font-size:12px; font-weight:bold;";
                acceptBtn.textContent = "✅ قبول ودخول المعركة";
                acceptBtn.onclick = () => {
                    window.acceptIncomingInvite();
                };

                const declineBtn = document.createElement("button");
                declineBtn.type = "button";
                declineBtn.style.cssText = "background:#ef4444; color:#fff; border:none; padding:7px 12px; border-radius:8px; cursor:pointer; font-size:12px; font-weight:bold;";
                declineBtn.textContent = "✕ رفض";
                declineBtn.onclick = () => {
                    window.declineIncomingInvite();
                };

                actionsWrap.append(acceptBtn, declineBtn);
            }
        }

        let currentResponseListenerRef = null;

        window.acceptIncomingInvite = async function () {
            const inv = pendingBattleInviteObj;
            const banner = document.getElementById("incomingInviteBanner");
            if (banner) banner.classList.add("hidden");
            if (!inv) return;

            const actor = getActor();
            const targetRoom = cleanKey(inv.roomCode || "ROOM-101", "ROOM-101");
            const roomName = inv.roomName || `غرفة #${targetRoom}`;
            const hostId = cleanKey(inv.fromUid || inv.fromId || "1001", "1001");
            const hostName = inv.fromName || "مضيف الغرفة";
            const db = getSafeBattleDb();

            if (db && typeof window.ar2AcceptInvite === "function") {
                try {
                    const roomSnap = await db.ref(`public/battles/${targetRoom}`).get();
                    const roomVal = roomSnap && roomSnap.exists() ? (roomSnap.val() || {}) : null;
                    const looksLikeArenaV2 = !!(roomVal && (
                        roomVal.players || roomVal.maxPlayers || roomVal.paceMode || roomVal.roundSec
                    ) && !Array.isArray(roomVal.teamB));
                    if (!roomVal) {
                        if (inv.inviteId && (actor.uid || actor.id)) {
                            await db.ref(`public/invites/${actor.uid || actor.id}/${inv.inviteId}`).update({ status: "expired" }).catch(() => {});
                        }
                        wbToast("انتهت هذه الغرفة أو تم إغلاقها");
                        pendingBattleInviteObj = null;
                        return;
                    }
                    if (looksLikeArenaV2) {
                        if (typeof window.openArenaV2 === "function") window.openArenaV2();
                        await window.ar2AcceptInvite(inv.inviteId, {
                            roomCode: targetRoom,
                            roomName: roomVal.roomName || roomName,
                            fromName: hostName,
                            fromUid: inv.fromUid || roomVal.hostUid || "",
                            status: "pending"
                        });
                        pendingBattleInviteObj = null;
                        return;
                    }
                } catch (_) {}
            }

            if (typeof jumpToSection === "function") {
                jumpToSection("battleArena");
            } else if (typeof showMainSection === "function") {
                showMainSection("battleArena");
            }

            setCurrentRoomUi(targetRoom, roomName);
            window.battleIsGuest = true;
            attachBattleRoomSyncListeners(targetRoom);

            if (db) {
                try {
                    const roomSnap = await db.ref(`public/battles/${targetRoom}`).get();
                    const existingRoomData = roomSnap && roomSnap.exists() ? (roomSnap.val() || {}) : {};
                    if (existingRoomData.roomName) {
                        setCurrentRoomUi(targetRoom, existingRoomData.roomName);
                    }
                    if (existingRoomData.rounds && document.getElementById("battleRoundsSelect")) {
                        document.getElementById("battleRoundsSelect").value = String(existingRoomData.rounds);
                        const roundsBadge = document.getElementById("battleRoundsBadge");
                        if (roundsBadge) roundsBadge.textContent = `${existingRoomData.rounds} جولات`;
                    }
                    if (existingRoomData.domain && document.getElementById("battleDomainSelect")) {
                        document.getElementById("battleDomainSelect").value = String(existingRoomData.domain);
                    }

                    const effectiveHostId = cleanKey(existingRoomData.hostId || hostId, hostId);
                    const effectiveHostName = String(existingRoomData.hostName || hostName).trim() || "مضيف الغرفة";

                    const joinedOpponentObj = {
                        id: actor.id,
                        studentId: formatDisplayId(actor.id, "#2000"),
                        name: actor.name,
                        joinedAt: Date.now()
                    };

                    const guestUid = window.getCurrentUid ? window.getCurrentUid() : '';
                    if (guestUid && (!existingRoomData.status || existingRoomData.status === "waiting")) {
                        await db.ref(`public/battles/${targetRoom}/players/${guestUid}`).set({
                            name: actor.name,
                            score: 0,
                            team: "B",
                            maxStreak: 0,
                            streak: 0,
                            eliminated: false,
                            joinedAt: firebase.database.ServerValue.TIMESTAMP,
                            processedRound: 0
                        }).catch(() => {});
                    }
                    if (!roomSnap.exists() && guestUid) {
                        await db.ref(`public/battles/${targetRoom}`).set({
                            roomCode: targetRoom,
                            roomName: existingRoomData.roomName || roomName,
                            hostId: effectiveHostId,
                            hostName: effectiveHostName,
                            hostUid: guestUid,
                            status: "waiting",
                            createdAt: firebase.database.ServerValue.TIMESTAMP
                        }).catch(() => {});
                    }

                    syncOpponentIntoBattleTeams(joinedOpponentObj, { id: effectiveHostId, name: effectiveHostName });

                    if (inv.inviteId && (actor.uid || actor.id)) {
                        await db.ref(`public/invites/${actor.uid || actor.id}/${inv.inviteId}`).update({
                            status: "accepted",
                            acceptedById: actor.uid || actor.id,
                            acceptedByName: actor.name,
                            acceptedAt: firebase.database.ServerValue.TIMESTAMP
                        });
                    }
                    if (hostId && hostId !== (actor.uid || actor.id)) {
                        await db.ref(`public/inviteResponses/${hostId}`).push().set({
                            type: "invite_accepted",
                            senderUid: actor.uid || "",
                            roomCode: targetRoom,
                            roomName: existingRoomData.roomName || roomName,
                            guestId: actor.id,
                            guestName: actor.name,
                            sourceClientId: CLIENT_SESSION_ID,
                            createdAt: firebase.database.ServerValue.TIMESTAMP
                        });
                    }
                } catch (_) {}
            }

            const statusEl = document.getElementById("battleLiveSyncStatus");
            if (statusEl) {
                statusEl.textContent = `✅ متصل بالغرفة #${targetRoom} مع ${hostName} (#${hostId})`;
            }
            wbToast(`تم الانضمام إلى الغرفة #${targetRoom} مع ${hostName} ⚔️`);
            pendingBattleInviteObj = null;
        };

        window.declineIncomingInvite = async function () {
            const inv = pendingBattleInviteObj;
            const banner = document.getElementById("incomingInviteBanner");
            if (banner) banner.classList.add("hidden");
            const db = getSafeBattleDb();
            const actor = getActor();
            if (db && inv && inv.inviteId && (actor.uid || actor.id)) {
                try {
                    await db.ref(`public/invites/${actor.uid || actor.id}/${inv.inviteId}`).update({
                        status: "declined",
                        declinedAt: firebase.database.ServerValue.TIMESTAMP
                    });
                    if (typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
                        window.dispatchEvent(new CustomEvent("ssp:notifications-updated"));
                    }
                } catch (_) {}
            }
            pendingBattleInviteObj = null;
        };

        function detachInviteListeners() {
            if (currentInviteListenerRef) {
                try { currentInviteListenerRef.off(); } catch (_) {}
                currentInviteListenerRef = null;
            }
            if (currentResponseListenerRef) {
                try { currentResponseListenerRef.off(); } catch (_) {}
                currentResponseListenerRef = null;
            }
            currentInviteListenerId = null;
            pendingBattleInviteObj = null;
            const banner = document.getElementById("incomingInviteBanner");
            if (banner) banner.classList.add("hidden");
        }

        function attachInviteListenersForCurrentUser() {
            const db = getSafeBattleDb();
            if (!db) return;
            const actor = getActor();
            const listenerKey = actor.uid || actor.id;
            if (!listenerKey || currentInviteListenerId === listenerKey) return;

            detachInviteListeners();
            currentInviteListenerId = listenerKey;
            const connectedSince = Date.now();

            const invitesRef = db.ref(`public/invites/${listenerKey}`);
            invitesRef.on("child_added", (snap) => {
                if (!snap || !snap.exists()) return;
                const val = snap.val() || {};
                if (val.status && val.status !== "pending") return;
                const ts = Number(val.createdAt || 0);
                if (ts && ts < connectedSince - 15000) return;

                const invObj = {
                    inviteId: snap.key,
                    fromUid: String(val.fromUid || val.senderUid || "").trim(),
                    fromId: cleanKey(val.fromId || "", ""),
                    fromName: String(val.fromName || "منافس").slice(0, 40),
                    roomCode: cleanKey(val.roomCode || "ROOM-101", "ROOM-101"),
                    roomName: String(val.roomName || "").slice(0, 60)
                };
                renderInviteBannerWithActions(invObj);
                wbToast(`📩 دعوة معركة من ${invObj.fromName}${invObj.fromId ? ` (#${invObj.fromId})` : ""}`);
            }, (err) => {
                console.warn("[invite-listener] failed:", err && (err.code || err.message || err));
            });

            const responsesRef = db.ref(`public/inviteResponses/${listenerKey}`);
            responsesRef.on("child_added", (snap) => {
                if (!snap || !snap.exists()) return;
                const val = snap.val() || {};
                if (val.sourceClientId === CLIENT_SESSION_ID) return;
                const ts = Number(val.createdAt || 0);
                if (ts && ts < connectedSince - 10000) return;

                if (val.type === "invite_accepted") {
                    const guestId = cleanKey(val.guestId || "", "");
                    const guestName = String(val.guestName || "منافس").trim() || "منافس";
                    const targetRoom = cleanKey(val.roomCode || getCurrentRoomCodeClean(), "ROOM-101");
                    attachBattleRoomSyncListeners(targetRoom);

                    if (typeof window.applyIncomingBattleRoomState === "function") {
                        window.applyIncomingBattleRoomState({
                            roomCode: targetRoom,
                            roomName: val.roomName || window.battleRoomInfo?.name,
                            opponent: { id: guestId, name: guestName }
                        });
                    } else {
                        syncOpponentIntoBattleTeams({ id: guestId, name: guestName }, { id: actor.id, name: actor.name });
                    }

                    const statusEl = document.getElementById("battleLiveSyncStatus");
                    if (statusEl) {
                        statusEl.textContent = `✅ قبل ${guestName} (#${guestId}) الدعوة وانضم للغرفة #${targetRoom}`;
                    }
                    wbToast(`✅ قبل ${guestName} (#${guestId}) الدعوة وانضم إلى المعركة!`);
                    publishBattleStateNow();
                }
            }, (err) => {
                console.warn("[invite-responses] failed:", err && (err.code || err.message || err));
            });

            currentInviteListenerRef = invitesRef;
            currentResponseListenerRef = responsesRef;
        }

        if (typeof window !== "undefined" && !window.__sspAppInviteAuthBound) {
            window.__sspAppInviteAuthBound = true;
            window.addEventListener("ssp:auth-changed", () => {
                detachInviteListeners();
                const uid = window.getCurrentUid ? window.getCurrentUid() : "";
                if (uid) attachInviteListenersForCurrentUser();
            });
        }

        function bindBattlePublicSync() {
            const battleSection = document.getElementById("section-battleArena");
            if (!battleSection) return;

            attachInviteListenersForCurrentUser();

            const classicPanel = document.getElementById("classicBattlePanel");
            if (classicPanel && !document.getElementById("battleLiveSyncBar")) {
                const syncBar = document.createElement("div");
                syncBar.id = "battleLiveSyncBar";
                syncBar.className = "battle-live-sync-box";

                const infoSpan = document.createElement("span");
                infoSpan.id = "battleLiveSyncStatus";
                infoSpan.style.cssText = "font-size:12px; color:#2563eb; font-weight:bold;";
                infoSpan.textContent = "🌐 مزامنة المعركة الحية مفعلة عبر Firebase";

                const controlsWrap = document.createElement("div");
                controlsWrap.style.cssText = "display:flex; gap:6px; flex-wrap:wrap; align-items:center;";

                const roomJoinInput = document.createElement("input");
                roomJoinInput.type = "text";
                roomJoinInput.id = "liveBattleRoomCodeInput";
                roomJoinInput.placeholder = "كود الغرفة (مثال: ROOM-101)";
                roomJoinInput.style.cssText = "padding:6px 10px; background:var(--card-bg); color:#0f172a; border:1px solid var(--border); border-radius:7px; font-size:12px; width:165px;";

                const joinBtn = document.createElement("button");
                joinBtn.type = "button";
                joinBtn.textContent = "🔗 انضمام للغرفة";
                joinBtn.style.cssText = "background:#1d4ed8; color:#fff; border:none; padding:6px 11px; border-radius:7px; cursor:pointer; font-size:12px; font-weight:bold;";
                joinBtn.onclick = async () => {
                    const code = cleanKey(roomJoinInput.value || getCurrentRoomCodeClean(), "ROOM-101");
                    setCurrentRoomUi(code);
                    window.battleIsGuest = true;
                    const joinUid = window.getCurrentUid ? window.getCurrentUid() : '';
                    if (joinUid && rtdb) {
                        try {
                            await rtdb.ref(`public/battles/${code}/players/${joinUid}`).set({
                                name: getActor().name,
                                studentId: getActor().id,
                                score: 0,
                                team: "B",
                                maxStreak: 0,
                                streak: 0,
                                eliminated: false,
                                joinedAt: firebase.database.ServerValue.TIMESTAMP,
                                processedRound: 0
                            });
                        } catch (err) {
                            console.error("[battle] join failed:", err);
                            wbToast("تعذر الانضمام إلى الغرفة (" + ((err && err.code) || "خطأ") + ")");
                            window.battleIsGuest = false;
                            return;
                        }
                    }
                    attachBattleRoomSyncListeners(code);
                    infoSpan.textContent = `🔗 متصل بالغرفة #${code}`;
                    wbToast(`تم الانضمام ومزامنة الغرفة #${code}`);
                };

                const inviteOppInput = document.createElement("input");
                inviteOppInput.type = "text";
                inviteOppInput.id = "liveBattleInviteIdInput";
                inviteOppInput.placeholder = "ID الخصم للدعوة (مثال: #2045)";
                inviteOppInput.style.cssText = "padding:6px 10px; background:var(--card-bg); color:#0f172a; border:1px solid var(--border); border-radius:7px; font-size:12px; width:165px;";

                const inviteBtn = document.createElement("button");
                inviteBtn.type = "button";
                inviteBtn.textContent = "📩 إرسال دعوة معركة";
                inviteBtn.style.cssText = "background:#8b5cf6; color:#fff; border:none; padding:6px 11px; border-radius:7px; cursor:pointer; font-size:12px; font-weight:bold;";
                inviteBtn.onclick = () => {
                    const targetId = cleanKey(inviteOppInput.value || "", "");
                    if (!targetId) {
                        wbToast("أدخل ID الخصم أولاً لإرسال الدعوة");
                        return;
                    }
                    const me = getActor();
                    const code = cleanKey(roomJoinInput.value || getCurrentRoomCodeClean(), "ROOM-101");
                    const roomName = (document.getElementById("battleRoomNameDisplay")?.textContent || `غرفة #${code}`).trim();
                    setCurrentRoomUi(code, roomName);
                    attachBattleRoomSyncListeners(code);
                    publishBattleStateNow();

                    ensureBattleRoom(code, roomName).then(() => window.resolveUidByStudentId(targetId)).then((tUid) => {
                        if (!tUid) throw new Error("unregistered");
                        return rtdb.ref(`public/invites/${tUid}`).push().set({
                            fromId: me.id,
                            fromUid: me.uid || "",
                            senderUid: me.uid || "",
                            fromName: me.name,
                            roomCode: code,
                            roomName,
                            status: "pending",
                            sourceClientId: CLIENT_SESSION_ID,
                            createdAt: firebase.database.ServerValue.TIMESTAMP
                        });
                    }).then(() => {
                        infoSpan.textContent = `📩 تم إرسال دعوة المعركة إلى #${targetId} للغرفة #${code}`;
                        wbToast(`تم إرسال دعوة إلى #${targetId} 📩`);
                    }).catch((err) => {
                        console.error("[invite] send failed:", err);
                        const reason = (err && (err.code || err.message)) || "unknown";
                        wbToast("تعذر إرسال الدعوة الآن (" + reason + ")");
                    });
                };

                controlsWrap.append(roomJoinInput, joinBtn, inviteOppInput, inviteBtn);
                syncBar.append(infoSpan, controlsWrap);
                const modeSelector = classicPanel.querySelector(".battle-mode-selector");
                if (modeSelector && modeSelector.parentElement === classicPanel) {
                    classicPanel.insertBefore(syncBar, modeSelector);
                } else {
                    classicPanel.prepend(syncBar);
                }
            }

            attachBattleRoomSyncListeners(getCurrentRoomCodeClean());

            if (!battleSection.__publicSyncBound) {
                battleSection.__publicSyncBound = true;

                battleSection.addEventListener("click", (ev) => {
                    if (isApplyingRemoteBattleState) return;
                    const btn = ev.target && ev.target.closest ? ev.target.closest("button") : null;
                    if (!btn) return;
                    const code = getCurrentRoomCodeClean();

                    if (window.battleIsGuest) return;
                    if (btn.closest("#battleOptionsGrid")) {
                        const allBtns = Array.from(document.querySelectorAll("#battleOptionsGrid button"));
                        const idx = allBtns.indexOf(btn);
                        recordBattleMoveToRoom(code, {
                            type: "answer",
                            optionIndex: idx,
                            optionText: (btn.textContent || "").trim()
                        });
                    } else if (btn.id === "cantAnswerBtn") {
                        recordBattleMoveToRoom(code, {
                            type: "cant_answer",
                            optionIndex: -1,
                            optionText: "عجز"
                        });
                    }

                    setTimeout(() => {
                        const updatedCode = getCurrentRoomCodeClean();
                        if (updatedCode !== activeBattleSyncCode) {
                            attachBattleRoomSyncListeners(updatedCode);
                        }
                        publishBattleStateNow();
                    }, 90);
                }, true);

                battleSection.addEventListener("change", () => {
                    if (isApplyingRemoteBattleState) return;
                    setTimeout(publishBattleStateNow, 80);
                }, true);

                const battleObserver = new MutationObserver(() => {
                    if (isApplyingRemoteBattleState) return;
                    clearTimeout(battleObserver.__timer);
                    battleObserver.__timer = setTimeout(publishBattleStateNow, 120);
                });
                battleObserver.observe(battleSection, {
                    childList: true,
                    subtree: true,
                    characterData: true
                });
            }
        }

        // 3) قسم مشاركة مشاريع الطلاب (#section-sharing)
        let sharingInitialized = false;
        let currentSharingUserId = "";
        let latestPublicProjects = [];
        let pendingShareImages = [];
        const openShareCommentsSet = new Set();
        const expandedShareContentSet = new Set();
        const LS_PROJ_LIKES = "ssp_project_local_likes_v1";
        function loadLocalProjectLikes() {
            try {
                const raw = localStorage.getItem(LS_PROJ_LIKES);
                return raw ? JSON.parse(raw) : {};
            } catch (_) {
                return {};
            }
        }
        function saveLocalProjectLike(projId, liked) {
            try {
                const map = loadLocalProjectLikes();
                if (liked) map[projId] = true;
                else delete map[projId];
                localStorage.setItem(LS_PROJ_LIKES, JSON.stringify(map));
            } catch (_) {}
        }
        const shareFilterState = {
            search: "",
            domain: "all",
            sort: "newest",
            hasImages: false,
            onlyMine: false
        };

        const PROJECT_DEFAULT_DOMAINS = [
            "تطوير الويب",
            "الذكاء الاصطناعي",
            "الرياضيات والعلوم",
            "أنظمة Embedded",
            "أخرى"
        ];

        function resolveProjectApiUrl(path) {
            if (window.ImageServer && typeof window.ImageServer.apiUrl === "function") {
                return window.ImageServer.apiUrl(path);
            }
            if (window.VoiceComms && typeof window.VoiceComms.apiUrl === "function") {
                return window.VoiceComms.apiUrl(path);
            }
            return path;
        }

        function sanitizeHttpsUrl(raw) {
            const val = String(raw || "").trim();
            if (!val) return "";
            try {
                const parsed = new URL(val);
                if (parsed.protocol === "https:") return parsed.toString();
            } catch (_) {}
            return "";
        }

        function resolveProjectVideoUrl(idOrPath) {
            if (window.ImageServer && typeof window.ImageServer.resolveVideoUrl === "function") {
                return window.ImageServer.resolveVideoUrl(idOrPath);
            }
            const str = String(idOrPath || "").trim();
            if (!str) return "";
            if (/^vid_[a-zA-Z0-9_-]{8,40}$/.test(str)) {
                return resolveProjectApiUrl("/api/videos/" + str);
            }
            if (/^\/api\/videos\/(vid_[a-zA-Z0-9_-]{8,40})$/.test(str)) {
                return resolveProjectApiUrl(str);
            }
            if (/^https?:\/\//i.test(str) || /^data:video\/(webm|mp4|ogg)/i.test(str)) {
                return str;
            }
            return "";
        }

        function normalizeProjectVideo(rawVideo, allowDataUrl) {
            if (!rawVideo) return null;
            if (window.ShareProjectUtils && typeof window.ShareProjectUtils.normalizeShareVideoMeta === "function") {
                return window.ShareProjectUtils.normalizeShareVideoMeta(rawVideo, {
                    allowDataUrl: Boolean(allowDataUrl),
                    resolveById: resolveProjectVideoUrl
                });
            }
            if (typeof rawVideo === "object") {
                const vid = String(rawVideo.id || rawVideo.videoId || "").trim();
                const mime = String(rawVideo.mime || rawVideo.videoMime || "video/webm").toLowerCase().split(";")[0].trim();
                if (/^vid_[a-zA-Z0-9_-]{8,40}$/.test(vid)) {
                    return { kind: "id", id: vid, src: resolveProjectVideoUrl(vid), mime: mime || "video/webm" };
                }
                const rawUrl = String(rawVideo.src || rawVideo.url || rawVideo.videoUrl || "").trim();
                if (/^blob:/i.test(rawUrl)) return null;
                if (/^\/api\/videos\/[a-zA-Z0-9_-]{8,40}$/.test(rawUrl)) {
                    return { kind: "url", id: "", src: resolveProjectVideoUrl(rawUrl), mime: mime || "video/webm" };
                }
                const safeHttps = sanitizeHttpsUrl(rawUrl);
                if (safeHttps) return { kind: "url", id: "", src: safeHttps, mime: mime || "video/webm" };
            }
            return null;
        }

        function parseSharedProjectMeta(rawContent, proj) {
            const images = [];
            const tags = [];
            let link = "";
            let inlineVideoId = "";
            let inlineVideoUrl = "";
            let inlineVideoMime = "";
            const lines = String(rawContent || "").split(/\r?\n/);
            const cleanLines = [];

            lines.forEach((line) => {
                const trimmed = line.trim();
                const imgIdMatch = trimmed.match(/^\[pimg:([a-zA-Z0-9_-]{8,40})\]$/);
                if (imgIdMatch) {
                    const id = imgIdMatch[1];
                    const isValidId = (window.ImageServer && typeof window.ImageServer.isValidImageId === "function")
                        ? window.ImageServer.isValidImageId(id)
                        : /^(im|img)_[a-zA-Z0-9_-]{8,40}$/.test(id);
                    const imgSrc = isValidId
                        ? ((window.ImageServer && typeof window.ImageServer.resolveUrl === "function")
                            ? window.ImageServer.resolveUrl(id)
                            : resolveProjectApiUrl("/api/images/" + id))
                        : "";
                    if (imgSrc) images.push({ kind: "id", id, src: imgSrc });
                    return;
                }
                const imgUrlMatch = trimmed.match(/^\[pimgurl:(https:\/\/[^\s\]]+)\]$/);
                if (imgUrlMatch) {
                    const safeUrl = sanitizeHttpsUrl(imgUrlMatch[1]);
                    if (safeUrl) images.push({ kind: "url", src: safeUrl });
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
                    const parsedTags = (window.ShareProjectUtils && typeof window.ShareProjectUtils.parseShareTags === "function")
                        ? window.ShareProjectUtils.parseShareTags(tagsMatch[1], 6)
                        : tagsMatch[1].split(/[,،]+/).map((t) => t.replace(/[\[\]]/g, "").trim().slice(0, 24)).filter(Boolean);
                    parsedTags.forEach((cleanTag) => {
                        if (cleanTag && tags.length < 6 && !tags.includes(cleanTag)) tags.push(cleanTag);
                    });
                    return;
                }
                const linkMatch = trimmed.match(/^\[plink:(https:\/\/[^\s\]]+)\]$/);
                if (linkMatch) {
                    const safeLink = sanitizeHttpsUrl(linkMatch[1]);
                    if (safeLink && !link) link = safeLink;
                    return;
                }
                cleanLines.push(line);
            });

            if (proj && Array.isArray(proj.images) && !images.length) {
                proj.images.slice(0, 4).forEach((item) => {
                    if (!item) return;
                    const rawId = String(item.id || "").trim();
                    const isValidId = (window.ImageServer && typeof window.ImageServer.isValidImageId === "function")
                        ? window.ImageServer.isValidImageId(rawId)
                        : /^(im|img)_[a-zA-Z0-9_-]{8,40}$/.test(rawId);
                    if (item.kind === "id" && isValidId) {
                        const imgSrc = (window.ImageServer && typeof window.ImageServer.resolveUrl === "function")
                            ? window.ImageServer.resolveUrl(rawId)
                            : resolveProjectApiUrl("/api/images/" + rawId);
                        if (imgSrc) images.push({ kind: "id", id: rawId, src: imgSrc });
                    } else if (item.url || item.src) {
                        const safe = sanitizeHttpsUrl(item.url || item.src);
                        if (safe) images.push({ kind: "url", src: safe });
                    }
                });
            }

            if (proj && Array.isArray(proj.tags) && !tags.length) {
                proj.tags.slice(0, 6).forEach((t) => {
                    const s = String(t || "").trim().slice(0, 24);
                    if (s && !tags.includes(s)) tags.push(s);
                });
            }

            const pObj = proj || {};
            const allowLocalData = Boolean(pObj.__localFallback);
            const video = normalizeProjectVideo(
                pObj.video || {
                    id: pObj.videoId || inlineVideoId,
                    url: pObj.videoUrl || inlineVideoUrl,
                    mime: pObj.videoMime || inlineVideoMime
                },
                allowLocalData
            );

            const fullCleanText = cleanLines.join("\n").trim();
            const techSpecs = [];
            const summaryLines = [];
            const techLineRe = /^(?:[•\-*]\s*)?(?:عدد الشرائح|المدة الإجمالية|المدة|الحركة|الانتقال|الأبعاد|اسم الملف)\s*:/;
            const webmFileRe = /\b[\w.-]+\.(?:webm|mp4|mov)\b/i;

            cleanLines.forEach((rawLine) => {
                const line = String(rawLine || "").trim();
                if (!line) {
                    if (summaryLines.length && summaryLines[summaryLines.length - 1] !== "") {
                        summaryLines.push("");
                    }
                    return;
                }
                if (techLineRe.test(line)) {
                    techSpecs.push(line.replace(/^[•\-*]\s*/, ""));
                    return;
                }
                if (webmFileRe.test(line) && line.length < 90 && !/https?:\/\//i.test(line)) {
                    techSpecs.push(line.replace(/^[•\-*]\s*/, ""));
                    return;
                }
                summaryLines.push(rawLine);
            });

            return {
                cleanText: fullCleanText,
                summaryText: summaryLines.join("\n").trim(),
                techSpecs,
                images: images.slice(0, 4),
                tags,
                link,
                video
            };
        }

        function encodeSharedProjectContent(bodyText, opts) {
            const options = opts || {};
            const metaLines = [];
            const imgs = Array.isArray(options.images) ? options.images.slice(0, 4) : [];
            imgs.forEach((item) => {
                if (!item) return;
                if (item.kind === "id" && /^[a-zA-Z0-9_-]{8,40}$/.test(String(item.id || ""))) {
                    metaLines.push(`[pimg:${item.id}]`);
                } else if (item.kind === "url") {
                    const safe = sanitizeHttpsUrl(item.url || item.src);
                    if (safe) metaLines.push(`[pimgurl:${safe}]`);
                }
            });

            const videoCandidate = options.video || {
                id: options.videoId,
                url: options.videoUrl,
                mime: options.videoMime
            };
            if (window.ShareProjectUtils && typeof window.ShareProjectUtils.buildVideoShareMetaLines === "function") {
                const vLines = window.ShareProjectUtils.buildVideoShareMetaLines(videoCandidate);
                vLines.forEach((ln) => metaLines.push(ln));
            } else {
                const normVid = normalizeProjectVideo(videoCandidate, false);
                if (normVid) {
                    if (normVid.kind === "id" && normVid.id) metaLines.push(`[pvideo:${normVid.id}]`);
                    else if (normVid.src) metaLines.push(`[pvideourl:${normVid.src}]`);
                    if (normVid.mime) metaLines.push(`[pvideomime:${normVid.mime}]`);
                }
            }

            const cleanTags = (window.ShareProjectUtils && typeof window.ShareProjectUtils.parseShareTags === "function")
                ? window.ShareProjectUtils.parseShareTags(options.tags, 6)
                : (() => {
                    const rawTags = Array.isArray(options.tags)
                        ? options.tags
                        : String(options.tags || "").split(/[,،]+/);
                    const arr = [];
                    rawTags.forEach((t) => {
                        const s = String(t || "").replace(/[\[\]\r\n]/g, "").trim().slice(0, 24);
                        if (s && arr.length < 6 && !arr.includes(s)) arr.push(s);
                    });
                    return arr;
                })();
            if (cleanTags.length) metaLines.push(`[ptags:${cleanTags.join(", ")}]`);

            const safeLink = sanitizeHttpsUrl(options.link);
            if (safeLink) metaLines.push(`[plink:${safeLink}]`);

            const suffix = metaLines.length ? ("\n" + metaLines.join("\n")) : "";
            const maxBody = Math.max(200, 4000 - suffix.length);
            const trimmedBody = String(bodyText || "").trim().slice(0, maxBody);
            return trimmedBody + suffix;
        }

        function openProjectImageLightbox(src, caption) {
            const safeSrc = (window.ImageServer && typeof window.ImageServer.resolveUrl === "function")
                ? window.ImageServer.resolveUrl(src)
                : String(src || "").trim();
            if (!safeSrc) {
                if (typeof showToast === "function") showToast("الصورة غير متوفرة حالياً", true);
                return;
            }
            if (window.VoiceComms && typeof window.VoiceComms.openImageLightbox === "function") {
                window.VoiceComms.openImageLightbox(safeSrc, caption);
                return;
            }
            let modal = document.getElementById("vcImgLightbox");
            if (!modal) {
                modal = document.createElement("div");
                modal.id = "vcImgLightbox";
                modal.className = "vc-lightbox hidden";
                const inner = document.createElement("div");
                inner.className = "vc-lightbox-inner";
                const closeBtn = document.createElement("button");
                closeBtn.type = "button";
                closeBtn.className = "vc-lightbox-close";
                closeBtn.textContent = "✕";
                closeBtn.onclick = () => modal.classList.add("hidden");
                const img = document.createElement("img");
                img.id = "vcLightboxImg";
                img.alt = "معاينة الصورة";
                const cap = document.createElement("div");
                cap.id = "vcLightboxCap";
                cap.className = "vc-lightbox-cap";
                inner.append(closeBtn, img, cap);
                modal.appendChild(inner);
                modal.addEventListener("click", (e) => {
                    if (e.target === modal) modal.classList.add("hidden");
                });
                document.body.appendChild(modal);
            }
            const imgEl = document.getElementById("vcLightboxImg");
            const capEl = document.getElementById("vcLightboxCap");
            if (imgEl) {
                if (window.ImageServer && typeof window.ImageServer.attachSafeImage === "function") {
                    window.ImageServer.attachSafeImage(imgEl, safeSrc, () => {
                        modal.classList.add("hidden");
                        if (typeof showToast === "function") showToast("تعذر تحميل الصورة — الملف غير متوفر", true);
                    });
                } else {
                    imgEl.src = safeSrc;
                }
            }
            if (capEl) {
                capEl.textContent = caption || "";
                capEl.classList.toggle("hidden", !caption);
            }
            modal.classList.remove("hidden");
        }

        function formatProjectRelativeTime(ts) {
            const num = Number(ts || 0);
            if (!num) return "الآن";
            const diffSec = Math.max(0, Math.floor((Date.now() - num) / 1000));
            if (diffSec < 60) return "الآن";
            const mins = Math.floor(diffSec / 60);
            if (mins < 60) return `منذ ${mins} د`;
            const hrs = Math.floor(mins / 60);
            if (hrs < 24) return `منذ ${hrs} س`;
            const days = Math.floor(hrs / 24);
            if (days < 7) return `منذ ${days} ي`;
            try {
                return new Date(num).toLocaleDateString("ar-DZ");
            } catch (_) {
                return "";
            }
        }

        function compressProjectImageFallback(file) {
            if (window.VoiceComms && typeof window.VoiceComms.compressImageFile === "function") {
                return window.VoiceComms.compressImageFile(file);
            }
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onerror = () => reject(new Error("تعذر قراءة الصورة"));
                reader.onload = () => {
                    const img = new Image();
                    img.onerror = () => reject(new Error("ملف الصورة غير صالح"));
                    img.onload = () => {
                        const maxDim = 1280;
                        let w = img.naturalWidth || img.width || 800;
                        let h = img.naturalHeight || img.height || 600;
                        if (w > maxDim || h > maxDim) {
                            const scale = Math.min(maxDim / w, maxDim / h);
                            w = Math.max(1, Math.round(w * scale));
                            h = Math.max(1, Math.round(h * scale));
                        }
                        const cvs = document.createElement("canvas");
                        cvs.width = w;
                        cvs.height = h;
                        cvs.getContext("2d").drawImage(img, 0, 0, w, h);
                        const dataUrl = cvs.toDataURL("image/jpeg", 0.84);
                        resolve({ mime: "image/jpeg", dataBase64: dataUrl.split(",")[1] || "" });
                    };
                    img.src = String(reader.result || "");
                };
                reader.readAsDataURL(file);
            });
        }

        function renderPendingShareImagesPreview() {
            const box = document.getElementById("shareProjImagesPreview");
            if (!box) return;
            box.innerHTML = "";
            if (!pendingShareImages.length) {
                box.classList.add("hidden");
                return;
            }
            box.classList.remove("hidden");
            pendingShareImages.forEach((item, idx) => {
                const thumb = document.createElement("div");
                thumb.className = "sp-modal-img-item";
                const img = document.createElement("img");
                img.src = item.previewSrc || item.url;
                img.alt = item.name || "صورة مرفقة";
                img.onclick = () => openProjectImageLightbox(img.src, item.name || "معاينة الصورة المرفقة");
                const rm = document.createElement("button");
                rm.type = "button";
                rm.className = "sp-modal-img-rm";
                rm.textContent = "✕";
                rm.title = "إزالة الصورة";
                rm.onclick = () => {
                    pendingShareImages.splice(idx, 1);
                    renderPendingShareImagesPreview();
                };
                thumb.append(img, rm);
                box.appendChild(thumb);
            });
        }

        async function uploadProjectImageFile(file) {
            if (!file) return;
            if (pendingShareImages.length >= 4) {
                if (typeof showToast === "function") showToast("الحد الأقصى 4 صور للمشروع الواحد", true);
                return;
            }
            const staticBlocked = window.ImageServer
                ? window.ImageServer.isStaticHostWithoutBackend()
                : (window.VoiceComms && typeof window.VoiceComms.isStaticHostWithoutBackend === "function" && window.VoiceComms.isStaticHostWithoutBackend());
            if (staticBlocked) {
                if (typeof showToast === "function") showToast("اربط رابط خادم رفع الصور من إعدادات الربط، أو استخدم رابط صورة HTTPS", true);
                return;
            }
            const pickBtn = document.getElementById("shareProjPickImgBtn");
            const orig = pickBtn ? pickBtn.textContent : "";
            if (pickBtn) {
                pickBtn.disabled = true;
                pickBtn.textContent = "⏳ جاري رفع الصورة...";
            }
            try {
                let uploaded;
                if (window.ImageServer && typeof window.ImageServer.uploadFile === "function") {
                    uploaded = await window.ImageServer.uploadFile(file, { scope: "projects", maxDim: 1280, quality: 0.85 });
                } else {
                    const payload = await compressProjectImageFallback(file);
                    const headers = (typeof window.getAuthHeaders === "function")
                        ? await window.getAuthHeaders({ "Content-Type": "application/json" })
                        : { "Content-Type": "application/json" };
                    const res = await fetch(resolveProjectApiUrl("/api/images"), {
                        method: "POST",
                        headers,
                        body: JSON.stringify({ mime: payload.mime, dataBase64: payload.dataBase64, scope: "projects" })
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok || !data.id) {
                        throw new Error(data.error || "تعذر رفع الصورة");
                    }
                    const full = resolveProjectApiUrl("/api/images/" + data.id);
                    uploaded = { id: data.id, fullUrl: full, previewSrc: `data:${payload.mime};base64,${payload.dataBase64}` };
                }
                pendingShareImages.push({
                    kind: "id",
                    id: uploaded.id,
                    url: uploaded.fullUrl || resolveProjectApiUrl("/api/images/" + uploaded.id),
                    previewSrc: uploaded.dataUrl || uploaded.fullUrl,
                    name: file.name || "صورة"
                });
                renderPendingShareImagesPreview();
                if (typeof showToast === "function") showToast("تم رفع وإرفاق الصورة للمشروع 🖼️");
            } catch (err) {
                if (typeof showToast === "function") showToast((err && err.message) || "تعذر رفع الصورة", true);
            } finally {
                if (pickBtn) {
                    pickBtn.disabled = false;
                    pickBtn.textContent = orig || "🖼️ اختيار صور من الجهاز";
                }
            }
        }

        function resetShareModalAttachments() {
            pendingShareImages = [];
            const tagsInp = document.getElementById("shareProjTags");
            const linkInp = document.getElementById("shareProjLink");
            const urlInp = document.getElementById("shareProjImgUrlInput");
            const fileInp = document.getElementById("shareProjImagesInput");
            if (tagsInp) tagsInp.value = "";
            if (linkInp) linkInp.value = "";
            if (urlInp) urlInp.value = "";
            if (fileInp) fileInp.value = "";
            renderPendingShareImagesPreview();
        }

        function setupShareModalImageHandlers() {
            const modal = document.getElementById("shareProjectModal");
            if (!modal || modal.__imgHandlersBound) return;
            modal.__imgHandlersBound = true;

            const pickBtn = document.getElementById("shareProjPickImgBtn");
            const fileInp = document.getElementById("shareProjImagesInput");
            const dropZone = document.getElementById("shareProjDropZone");
            const urlInp = document.getElementById("shareProjImgUrlInput");
            const addUrlBtn = document.getElementById("shareProjAddImgUrlBtn");

            if (pickBtn && fileInp) {
                pickBtn.addEventListener("click", () => fileInp.click());
                fileInp.addEventListener("change", async () => {
                    const files = Array.from(fileInp.files || []).slice(0, 4 - pendingShareImages.length);
                    for (const f of files) {
                        await uploadProjectImageFile(f);
                    }
                    fileInp.value = "";
                });
            }

            if (dropZone) {
                ["dragenter", "dragover"].forEach((ev) => {
                    dropZone.addEventListener(ev, (e) => {
                        e.preventDefault();
                        dropZone.classList.add("drag-over");
                    });
                });
                ["dragleave", "drop"].forEach((ev) => {
                    dropZone.addEventListener(ev, (e) => {
                        e.preventDefault();
                        dropZone.classList.remove("drag-over");
                    });
                });
                dropZone.addEventListener("drop", async (e) => {
                    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || [])
                        .filter((f) => f.type && f.type.startsWith("image/"))
                        .slice(0, 4 - pendingShareImages.length);
                    for (const f of files) {
                        await uploadProjectImageFile(f);
                    }
                });
            }

            if (addUrlBtn && urlInp) {
                const addUrl = () => {
                    if (pendingShareImages.length >= 4) {
                        if (typeof showToast === "function") showToast("الحد الأقصى 4 صور للمشروع", true);
                        return;
                    }
                    const safeUrl = sanitizeHttpsUrl(urlInp.value);
                    if (!safeUrl) {
                        if (typeof showToast === "function") showToast("أدخل رابط صورة يبدأ بـ https://", true);
                        return;
                    }
                    pendingShareImages.push({
                        kind: "url",
                        url: safeUrl,
                        previewSrc: safeUrl,
                        name: "رابط صورة"
                    });
                    urlInp.value = "";
                    renderPendingShareImagesPreview();
                };
                addUrlBtn.addEventListener("click", addUrl);
                urlInp.addEventListener("keydown", (e) => {
                    if (e.key === "Enter") {
                        e.preventDefault();
                        addUrl();
                    }
                });
            }

            modal.addEventListener("paste", async (e) => {
                const items = e.clipboardData && e.clipboardData.items;
                if (!items) return;
                for (let i = 0; i < items.length; i++) {
                    if (items[i].type && items[i].type.startsWith("image/")) {
                        const f = items[i].getAsFile();
                        if (f) {
                            e.preventDefault();
                            await uploadProjectImageFile(f);
                            break;
                        }
                    }
                }
            });
        }

        function closeAllSpCardMenus() {
            document.querySelectorAll(".sp-card-menu.is-open").forEach((m) => m.classList.remove("is-open"));
            document.querySelectorAll(".sp-more-btn[aria-expanded='true']").forEach((b) => b.setAttribute("aria-expanded", "false"));
        }

        function toggleShareFilterSheet(forceOpen) {
            const sheet = document.getElementById("shareFilterSheet");
            const backdrop = document.getElementById("shareFilterBackdrop");
            const toggleBtn = document.getElementById("shareFilterToggleBtn");
            if (!sheet) return;
            const willOpen = typeof forceOpen === "boolean" ? forceOpen : sheet.classList.contains("hidden");
            sheet.classList.toggle("hidden", !willOpen);
            if (backdrop) backdrop.classList.toggle("hidden", !willOpen);
            if (toggleBtn) toggleBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
        }

        function closeProjectDetailModal() {
            const modal = document.getElementById("spProjectDetailModal");
            if (modal) modal.classList.add("hidden");
        }

        function openProjectDetailModal(proj, meta) {
            const modal = document.getElementById("spProjectDetailModal");
            const titleEl = document.getElementById("spDetailTitle");
            const bodyEl = document.getElementById("spDetailBody");
            if (!modal || !bodyEl) return;
            closeAllSpCardMenus();

            if (titleEl) titleEl.textContent = proj.title || "تفاصيل المشروع";
            bodyEl.innerHTML = "";

            const authorLine = document.createElement("div");
            authorLine.className = "sp-detail-meta";
            const relTime = formatProjectRelativeTime(proj.createdAt);
            const parts = [proj.authorName || "طالب"];
            if (proj.domain) parts.push(proj.domain);
            if (relTime) parts.push(relTime);
            authorLine.textContent = parts.join(" · ");
            bodyEl.appendChild(authorLine);

            if (meta.images && meta.images.length) {
                const imgBox = document.createElement("div");
                imgBox.className = "sp-detail-media";
                const img = document.createElement("img");
                img.alt = proj.title || "معاينة المشروع";
                img.referrerPolicy = "no-referrer";
                const onErr = () => {
                    imgBox.innerHTML = "";
                    const fb = document.createElement("div");
                    fb.className = "sp-media-poster-fallback is-compact";
                    fb.textContent = "المعاينة غير متوفرة حالياً";
                    imgBox.appendChild(fb);
                };
                if (window.ImageServer && typeof window.ImageServer.attachSafeImage === "function") {
                    window.ImageServer.attachSafeImage(img, meta.images[0].id || meta.images[0].src, onErr);
                } else {
                    img.onerror = onErr;
                    img.src = meta.images[0].src;
                }
                imgBox.appendChild(img);
                bodyEl.appendChild(imgBox);
            }

            if (meta.summaryText || meta.cleanText) {
                const desc = document.createElement("div");
                desc.className = "sp-detail-desc";
                desc.setAttribute("dir", "auto");
                desc.textContent = meta.summaryText || meta.cleanText;
                bodyEl.appendChild(desc);
            }

            if (meta.tags && meta.tags.length) {
                const tagsEl = document.createElement("div");
                tagsEl.className = "sp-detail-tags";
                tagsEl.textContent = meta.tags.map((t) => `#${t}`).join("  ·  ");
                bodyEl.appendChild(tagsEl);
            }

            if (meta.techSpecs && meta.techSpecs.length) {
                const specWrap = document.createElement("div");
                specWrap.className = "sp-detail-specs";
                const specTitle = document.createElement("div");
                specTitle.className = "sp-detail-specs-title";
                specTitle.textContent = "معلومات تقنية";
                specWrap.appendChild(specTitle);
                meta.techSpecs.forEach((line) => {
                    const row = document.createElement("div");
                    row.className = "sp-detail-spec-row";
                    const colonIdx = line.indexOf(":");
                    if (colonIdx > 0) {
                        const k = document.createElement("span");
                        k.className = "sp-spec-key";
                        k.textContent = line.slice(0, colonIdx).trim();
                        const v = document.createElement("span");
                        v.className = "sp-spec-val";
                        v.setAttribute("dir", "auto");
                        v.textContent = line.slice(colonIdx + 1).trim();
                        row.append(k, v);
                    } else {
                        row.textContent = line;
                    }
                    specWrap.appendChild(row);
                });
                bodyEl.appendChild(specWrap);
            }

            if (meta.link) {
                const linkEl = document.createElement("a");
                linkEl.href = meta.link;
                linkEl.target = "_blank";
                linkEl.rel = "noopener noreferrer";
                linkEl.className = "sp-detail-link-btn";
                linkEl.textContent = "فتح رابط المشروع";
                bodyEl.appendChild(linkEl);
            }

            modal.classList.remove("hidden");
        }

        function renderShareDomainPills(projects) {
            const container = document.getElementById("shareFilterDomainPills");
            if (!container) return;
            const counts = new Map();
            (projects || []).forEach((p) => {
                const d = String(p.domain || "أخرى").trim() || "أخرى";
                counts.set(d, (counts.get(d) || 0) + 1);
            });

            container.innerHTML = "";
            const allBtn = document.createElement("button");
            allBtn.type = "button";
            allBtn.className = "sp-domain-pill" + (shareFilterState.domain === "all" ? " active" : "");
            allBtn.textContent = `الكل (${(projects || []).length})`;
            allBtn.onclick = () => {
                shareFilterState.domain = "all";
                renderPublicProjectsFeed(latestPublicProjects);
            };
            container.appendChild(allBtn);

            counts.forEach((count, domain) => {
                // Hide empty (0) category pills
                if (count === 0 && shareFilterState.domain !== domain) return;
                const pill = document.createElement("button");
                pill.type = "button";
                pill.className = "sp-domain-pill" + (shareFilterState.domain === domain ? " active" : "");
                pill.textContent = `${domain} (${count})`;
                pill.onclick = () => {
                    shareFilterState.domain = (shareFilterState.domain === domain) ? "all" : domain;
                    renderPublicProjectsFeed(latestPublicProjects);
                };
                container.appendChild(pill);
            });
        }

        function bindShareFilterControls() {
            const searchInp = document.getElementById("shareFilterSearch");
            const sortSel = document.getElementById("shareFilterSort");
            const imgBtn = document.getElementById("shareFilterHasImagesBtn");
            const mineBtn = document.getElementById("shareFilterMineBtn");
            const resetBtn = document.getElementById("shareFilterResetBtn");
            const toggleBtn = document.getElementById("shareFilterToggleBtn");
            const backdrop = document.getElementById("shareFilterBackdrop");
            const closeBtn = document.getElementById("shareFilterSheetClose");
            const applyBtn = document.getElementById("shareFilterApplyBtn");
            const detailModal = document.getElementById("spProjectDetailModal");
            const detailClose = document.getElementById("spDetailCloseBtn");

            if (!window.__spGlobalDismissBound) {
                window.__spGlobalDismissBound = true;
                document.addEventListener("click", (ev) => {
                    if (!ev.target || !ev.target.closest || !ev.target.closest(".sp-menu-wrap")) {
                        closeAllSpCardMenus();
                    }
                });
                document.addEventListener("keydown", (ev) => {
                    if (ev.key === "Escape") {
                        closeAllSpCardMenus();
                        toggleShareFilterSheet(false);
                        closeProjectDetailModal();
                    }
                });
            }

            if (toggleBtn && !toggleBtn.__bound) {
                toggleBtn.__bound = true;
                toggleBtn.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    toggleShareFilterSheet();
                });
            }
            if (backdrop && !backdrop.__bound) {
                backdrop.__bound = true;
                backdrop.addEventListener("click", () => toggleShareFilterSheet(false));
            }
            if (closeBtn && !closeBtn.__bound) {
                closeBtn.__bound = true;
                closeBtn.addEventListener("click", () => toggleShareFilterSheet(false));
            }
            if (applyBtn && !applyBtn.__bound) {
                applyBtn.__bound = true;
                applyBtn.addEventListener("click", () => toggleShareFilterSheet(false));
            }
            if (detailClose && !detailClose.__bound) {
                detailClose.__bound = true;
                detailClose.addEventListener("click", closeProjectDetailModal);
            }
            if (detailModal && !detailModal.__bound) {
                detailModal.__bound = true;
                detailModal.addEventListener("click", (ev) => {
                    if (ev.target === detailModal) closeProjectDetailModal();
                });
            }

            if (searchInp && !searchInp.__bound) {
                searchInp.__bound = true;
                searchInp.addEventListener("input", () => {
                    shareFilterState.search = searchInp.value;
                    renderPublicProjectsFeed(latestPublicProjects);
                });
            }
            if (sortSel && !sortSel.__bound) {
                sortSel.__bound = true;
                sortSel.addEventListener("change", () => {
                    shareFilterState.sort = sortSel.value || "newest";
                    renderPublicProjectsFeed(latestPublicProjects);
                });
            }
            if (imgBtn && !imgBtn.__bound) {
                imgBtn.__bound = true;
                imgBtn.addEventListener("click", () => {
                    shareFilterState.hasImages = !shareFilterState.hasImages;
                    imgBtn.classList.toggle("active", shareFilterState.hasImages);
                    renderPublicProjectsFeed(latestPublicProjects);
                });
            }
            if (mineBtn && !mineBtn.__bound) {
                mineBtn.__bound = true;
                mineBtn.addEventListener("click", () => {
                    shareFilterState.onlyMine = !shareFilterState.onlyMine;
                    mineBtn.classList.toggle("active", shareFilterState.onlyMine);
                    renderPublicProjectsFeed(latestPublicProjects);
                });
            }
            if (resetBtn && !resetBtn.__bound) {
                resetBtn.__bound = true;
                resetBtn.addEventListener("click", () => {
                    shareFilterState.search = "";
                    shareFilterState.domain = "all";
                    shareFilterState.sort = "newest";
                    shareFilterState.hasImages = false;
                    shareFilterState.onlyMine = false;
                    if (searchInp) searchInp.value = "";
                    if (sortSel) sortSel.value = "newest";
                    if (imgBtn) imgBtn.classList.remove("active");
                    if (mineBtn) mineBtn.classList.remove("active");
                    renderPublicProjectsFeed(latestPublicProjects);
                });
            }
        }

        function getFilteredProjects(projects, actor) {
            const myUid = actor.uid || actor.id;
            const mySid = String(actor.id || "").replace(/^#/, "");
            const q = String(shareFilterState.search || "").trim().toLowerCase();

            const enriched = (projects || []).map((proj) => {
                const meta = parseSharedProjectMeta(proj.content, proj);
                const socialUtils = window.SocialActionsUtils;
                const likeState = socialUtils && typeof socialUtils.computeProjectLikeState === "function"
                    ? socialUtils.computeProjectLikeState(proj, actor.uid, actor.uid || actor.id, loadLocalProjectLikes())
                    : { count: Object.keys(proj.reactions?.likes || {}).length, liked: false };
                const commentsCount = socialUtils && typeof socialUtils.countProjectComments === "function"
                    ? socialUtils.countProjectComments(proj)
                    : Object.keys(proj.comments || {}).length;
                return { proj, meta, likesCount: likeState.count, dislikesCount: 0, commentsCount };
            });

            const filtered = enriched.filter(({ proj, meta }) => {
                if (shareFilterState.domain !== "all") {
                    if ((proj.domain || "أخرى") !== shareFilterState.domain) return false;
                }
                if (shareFilterState.hasImages && meta.images.length === 0 && !meta.video) return false;
                if (shareFilterState.onlyMine) {
                    const pUid = String(proj.authorId || "");
                    const pSid = String(proj.authorStudentId || "").replace(/^#/, "");
                    if (pUid !== String(myUid || "") && (!mySid || pSid !== mySid)) return false;
                }
                if (q) {
                    const hay = [
                        proj.title || "",
                        meta.cleanText || "",
                        proj.domain || "",
                        proj.authorName || "",
                        String(proj.authorStudentId || proj.authorId || ""),
                        meta.tags.join(" ")
                    ].join(" ").toLowerCase();
                    if (!hay.includes(q)) return false;
                }
                return true;
            });

            filtered.sort((a, b) => {
                if (shareFilterState.sort === "likes") {
                    const diff = b.likesCount - a.likesCount;
                    if (diff !== 0) return diff;
                } else if (shareFilterState.sort === "comments") {
                    const diff = (b.commentsCount + b.likesCount) - (a.commentsCount + a.likesCount);
                    if (diff !== 0) return diff;
                }
                return Number(b.proj.createdAt || 0) - Number(a.proj.createdAt || 0);
            });

            return filtered;
        }

        // win-social-study.js renders the feed from a local copy (localStorage), which wiped
        // the cloud projects whenever the section was opened. Route every render to the cloud list.
        window.renderSharedProjects = function renderSharedProjects() {
            renderPublicProjectsFeed(latestPublicProjects);
        };

        function renderPublicProjectsFeed(projects) {
            const feed = document.getElementById("sharedProjectsFeed");
            if (!feed) return;
            bindShareFilterControls();
            renderShareDomainPills(projects);

            const actor = getActor();
            const myActorKey = actor.uid || actor.id;
            const filteredItems = getFilteredProjects(projects, actor);

            const activeSheetFilters = [
                shareFilterState.domain !== "all",
                shareFilterState.sort !== "newest",
                shareFilterState.hasImages,
                shareFilterState.onlyMine
            ].filter(Boolean).length;
            const hasActiveFilter = Boolean(String(shareFilterState.search || "").trim()) || activeSheetFilters > 0;
            const resetBtn = document.getElementById("shareFilterResetBtn");
            if (resetBtn) resetBtn.classList.toggle("hidden", !hasActiveFilter);
            const activeDot = document.getElementById("shareFilterActiveDot");
            if (activeDot) activeDot.classList.toggle("hidden", activeSheetFilters === 0);
            const filterToggleBtn = document.getElementById("shareFilterToggleBtn");
            if (filterToggleBtn) filterToggleBtn.classList.toggle("has-active", activeSheetFilters > 0);

            feed.innerHTML = "";

            if (!(projects || []).length) {
                const empty = document.createElement("div");
                empty.className = "sp-empty-state";
                empty.textContent = "لا توجد مشاريع منشورة بعد. اضغط على «+ نشر مشروع» لإضافة أول مشروع.";
                feed.appendChild(empty);
                return;
            }

            if (!filteredItems.length) {
                const noMatch = document.createElement("div");
                noMatch.className = "sp-empty-state";
                const msg = document.createElement("div");
                msg.textContent = "لا توجد مشاريع مطابقة للبحث أو الفلترة الحالية.";
                const clrBtn = document.createElement("button");
                clrBtn.type = "button";
                clrBtn.className = "copy-mini-btn";
                clrBtn.style.marginTop = "10px";
                clrBtn.textContent = "عرض كل المشاريع";
                clrBtn.onclick = () => {
                    const r = document.getElementById("shareFilterResetBtn");
                    if (r) r.click();
                };
                noMatch.append(msg, clrBtn);
                feed.appendChild(noMatch);
                return;
            }

            filteredItems.forEach(({ proj, meta, likesCount, commentsCount }) => {
                const localLikesMap = loadLocalProjectLikes();
                const socialUtils = window.SocialActionsUtils;
                const likeState = socialUtils && typeof socialUtils.computeProjectLikeState === "function"
                    ? socialUtils.computeProjectLikeState(proj, actor.uid, myActorKey, localLikesMap)
                    : {
                        count: Object.keys(proj.reactions?.likes || {}).length,
                        liked: Boolean((proj.reactions && proj.reactions[myActorKey] === true) || (proj.reactions?.likes && proj.reactions.likes[myActorKey]))
                    };
                const userLiked = likeState.liked;
                const displayLikesCount = likeState.count;
                const isMyProject = (actor.uid && proj.authorUid === actor.uid) || proj.authorId === myActorKey || (actor.id && String(proj.authorStudentId || "").replace(/^#/, "") === String(actor.id).replace(/^#/, ""));

                const card = document.createElement("article");
                card.className = "sp-card project-feed-card sp-social-card";

                // 1. Calm Top Row: Avatar, Title/Author/Date, and ••• Overflow Menu
                const topRow = document.createElement("div");
                topRow.className = "sp-card-top sp-social-top";

                const authorWrap = document.createElement("div");
                authorWrap.className = "sp-author-wrap";

                const avatar = document.createElement("div");
                avatar.className = "sp-author-avatar sp-social-avatar";
                avatar.textContent = String(proj.authorName || "ط").trim().charAt(0).toUpperCase() || "ط";

                const authorMeta = document.createElement("div");
                authorMeta.className = "sp-author-meta";

                const titleEl = document.createElement("h4");
                titleEl.className = "sp-card-title sp-social-title";
                titleEl.setAttribute("dir", "auto");
                titleEl.textContent = proj.title || "مشروع بدون عنوان";

                const authorSub = document.createElement("div");
                authorSub.className = "sp-author-sub sp-social-meta";
                const relTime = formatProjectRelativeTime(proj.createdAt);
                const metaParts = [String(proj.authorName || "طالب").trim()];
                if (relTime) metaParts.push(relTime);
                authorSub.textContent = metaParts.join(" · ");

                authorMeta.append(titleEl, authorSub);
                authorWrap.append(avatar, authorMeta);

                const menuWrap = document.createElement("div");
                menuWrap.className = "sp-menu-wrap";

                const moreBtn = document.createElement("button");
                moreBtn.type = "button";
                moreBtn.className = "sp-more-btn";
                moreBtn.setAttribute("aria-label", "خيارات المشروع");
                moreBtn.setAttribute("aria-haspopup", "menu");
                moreBtn.setAttribute("aria-expanded", "false");
                moreBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`;

                const menuPop = document.createElement("div");
                menuPop.className = "sp-card-menu";
                menuPop.setAttribute("role", "menu");
                menuPop.setAttribute("dir", "rtl");

                moreBtn.onclick = (ev) => {
                    ev.stopPropagation();
                    const willOpen = !menuPop.classList.contains("is-open");
                    closeAllSpCardMenus();
                    if (willOpen) {
                        menuPop.classList.add("is-open");
                        moreBtn.setAttribute("aria-expanded", "true");
                    }
                };

                const addMenuItem = (label, onClick, isDanger) => {
                    const btn = document.createElement("button");
                    btn.type = "button";
                    btn.className = "sp-menu-item" + (isDanger ? " is-danger" : "");
                    btn.setAttribute("role", "menuitem");
                    btn.textContent = label;
                    btn.onclick = (ev) => {
                        ev.stopPropagation();
                        onClick(btn);
                    };
                    menuPop.appendChild(btn);
                    return btn;
                };

                addMenuItem("إرسال إلى الملاحظات", () => {
                    closeAllSpCardMenus();
                    const videoNotePart = (meta.video && meta.video.src && !/^data:/i.test(meta.video.src))
                        ? ("\nرابط الفيديو: " + meta.video.src)
                        : "";
                    const summary = `مشروع: ${proj.title || "بدون عنوان"} (${proj.domain || "عام"})\nبواسطة: ${proj.authorName || "طالب"}\n\n${meta.cleanText || ""}${videoNotePart}${meta.link ? "\nالرابط: " + meta.link : ""}`;
                    if (typeof window.appendToActiveNote === "function") {
                        window.appendToActiveNote(summary, "تم حفظ المشروع في دفتر ملاحظاتك");
                    } else {
                        const ed = document.getElementById("wordRichEditor");
                        if (ed) {
                            const pre = document.createElement("pre");
                            pre.textContent = summary;
                            ed.appendChild(pre);
                            if (typeof updateCurrentNoteContent === "function") updateCurrentNoteContent();
                            if (typeof showToast === "function") showToast("تم حفظ المشروع في ملاحظتك");
                        }
                    }
                });

                addMenuItem("عرض التفاصيل", () => openProjectDetailModal(proj, meta));

                addMenuItem("نسخ الرابط", () => {
                    closeAllSpCardMenus();
                    const linkToCopy = meta.link || (window.location ? window.location.href : "") || `${proj.title || ""}`;
                    if (typeof copyTextToClipboard === "function") {
                        copyTextToClipboard(linkToCopy, "تم نسخ الرابط");
                    } else if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(linkToCopy).catch(() => {});
                        if (typeof showToast === "function") showToast("تم نسخ الرابط");
                    }
                });

                if (isMyProject) {
                    let confirmTimer = null;
                    addMenuItem("حذف", (btn) => {
                        if (btn.dataset.confirm === "1") {
                            clearTimeout(confirmTimer);
                            closeAllSpCardMenus();
                            rtdb.ref(`public/projects/${proj.id}`).remove().catch(() => {});
                            return;
                        }
                        btn.dataset.confirm = "1";
                        btn.textContent = "تأكيد الحذف؟";
                        confirmTimer = setTimeout(() => {
                            btn.dataset.confirm = "";
                            btn.textContent = "حذف";
                        }, 3000);
                    }, true);
                }

                menuWrap.append(moreBtn, menuPop);
                topRow.append(authorWrap, menuWrap);
                card.appendChild(topRow);

                // 2. Body: Short calm text, at most 1–2 subtle tags, soft rounded-xl media preview/poster
                const displayText = meta.summaryText || "";
                if (displayText) {
                    const isLong = displayText.length > 220 || displayText.split("\n").length > 4;
                    const isExpanded = expandedShareContentSet.has(proj.id);

                    const contentEl = document.createElement("p");
                    contentEl.className = "sp-social-text" + (isLong && !isExpanded ? " is-clamped" : "");
                    contentEl.setAttribute("dir", "auto");
                    contentEl.textContent = displayText;
                    card.appendChild(contentEl);

                    if (isLong) {
                        const toggleMoreBtn = document.createElement("button");
                        toggleMoreBtn.type = "button";
                        toggleMoreBtn.className = "sp-expand-link";
                        toggleMoreBtn.textContent = isExpanded ? "عرض أقل" : "عرض المزيد";
                        toggleMoreBtn.onclick = () => {
                            if (expandedShareContentSet.has(proj.id)) expandedShareContentSet.delete(proj.id);
                            else expandedShareContentSet.add(proj.id);
                            renderPublicProjectsFeed(latestPublicProjects);
                        };
                        card.appendChild(toggleMoreBtn);
                    }
                }

                const subtleTags = [];
                if (proj.domain && proj.domain !== "عام") subtleTags.push({ label: proj.domain, type: "domain" });
                (meta.tags || []).forEach((t) => {
                    if (subtleTags.length < 2) subtleTags.push({ label: `#${t}`, raw: t, type: "tag" });
                });
                if (subtleTags.length) {
                    const tagsRow = document.createElement("div");
                    tagsRow.className = "sp-social-tags";
                    subtleTags.slice(0, 2).forEach((tObj, idx) => {
                        if (idx > 0) {
                            const sep = document.createElement("span");
                            sep.className = "sp-tag-sep";
                            sep.setAttribute("aria-hidden", "true");
                            sep.textContent = "·";
                            tagsRow.appendChild(sep);
                        }
                        const tBtn = document.createElement("button");
                        tBtn.type = "button";
                        tBtn.className = "sp-subtle-tag";
                        tBtn.textContent = tObj.label;
                        tBtn.onclick = () => {
                            if (tObj.type === "domain") {
                                shareFilterState.domain = shareFilterState.domain === tObj.label ? "all" : tObj.label;
                            } else {
                                const searchInp = document.getElementById("shareFilterSearch");
                                shareFilterState.search = tObj.raw;
                                if (searchInp) searchInp.value = tObj.raw;
                            }
                            renderPublicProjectsFeed(latestPublicProjects);
                        };
                        tagsRow.appendChild(tBtn);
                    });
                    card.appendChild(tagsRow);
                }

                if (meta.video && meta.video.src) {
                    const videoWrap = document.createElement("div");
                    videoWrap.className = "sp-media-rounded sp-video-soft-wrap";
                    const videoEl = document.createElement("video");
                    videoEl.className = "sp-video-player";
                    videoEl.controls = true;
                    videoEl.playsInline = true;
                    videoEl.setAttribute("playsinline", "");
                    videoEl.preload = "metadata";
                    videoEl.setAttribute("aria-label", proj.title || "فيديو المشروع");
                    const showVideoFallback = () => {
                        videoWrap.classList.add("is-poster-fallback");
                        const poster = document.createElement("button");
                        poster.type = "button";
                        poster.className = "sp-media-poster-fallback";
                        poster.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><polygon points="10 9 15 12 10 15 10 9"/></svg><span class="sp-poster-title">معاينة الفيديو غير متوفرة حالياً</span><span class="sp-poster-sub">عرض التفاصيل</span>`;
                        poster.onclick = () => openProjectDetailModal(proj, meta);
                        videoWrap.replaceChildren(poster);
                    };
                    if (window.ImageServer && typeof window.ImageServer.attachSafeVideo === "function") {
                        window.ImageServer.attachSafeVideo(
                            videoEl,
                            meta.video.id || meta.video.src,
                            (meta.images[0] && meta.images[0].src) || "",
                            showVideoFallback
                        );
                    } else {
                        videoEl.addEventListener("error", showVideoFallback);
                        videoEl.src = meta.video.src;
                        if (meta.images[0] && meta.images[0].src) {
                            videoEl.poster = meta.images[0].src;
                        }
                    }
                    videoWrap.appendChild(videoEl);
                    card.appendChild(videoWrap);
                }

                const showGalleryImages = meta.video ? meta.images.slice(1) : meta.images;
                if (showGalleryImages.length) {
                    const gallery = document.createElement("div");
                    gallery.className = "sp-gallery " + (showGalleryImages.length === 1 ? "sp-gallery-single" : "sp-gallery-grid");
                    showGalleryImages.forEach((imgObj, idx) => {
                        const figure = document.createElement("div");
                        figure.className = "sp-media-rounded sp-gallery-soft-item";
                        const imgEl = document.createElement("img");
                        imgEl.loading = "lazy";
                        imgEl.referrerPolicy = "no-referrer";
                        imgEl.alt = `${proj.title || "صورة مشروع"} (${idx + 1})`;
                        const markBrokenImage = () => {
                            const fallbackBox = document.createElement("div");
                            fallbackBox.className = "sp-media-poster-fallback is-image-soft";
                            fallbackBox.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5L5 20"/></svg><span class="sp-poster-title">الصورة غير متوفرة حالياً</span>`;
                            figure.replaceChildren(fallbackBox);
                        };
                        imgEl.onclick = () => openProjectImageLightbox(imgObj.src, proj.title || "صورة المشروع");
                        figure.appendChild(imgEl);
                        if (window.ImageServer && typeof window.ImageServer.attachSafeImage === "function") {
                            window.ImageServer.attachSafeImage(imgEl, imgObj.id || imgObj.src, markBrokenImage);
                        } else {
                            imgEl.onerror = markBrokenImage;
                            imgEl.src = imgObj.src;
                        }
                        gallery.appendChild(figure);
                    });
                    card.appendChild(gallery);
                }

                // 3. Footer: Compact counts row + 3-button action bar (أعجبني / تعليق / مشاركة)
                if (displayLikesCount > 0 || commentsCount > 0) {
                    const countsRow = document.createElement("div");
                    countsRow.className = "sp-counts-row";
                    const bits = [];
                    if (displayLikesCount > 0) bits.push(`${displayLikesCount} إعجاب`);
                    if (commentsCount > 0) bits.push(`${commentsCount} تعليق`);
                    countsRow.textContent = bits.join(" · ");
                    card.appendChild(countsRow);
                }

                const actionsBar = document.createElement("div");
                actionsBar.className = "sp-fb-actions fb-card-actions";
                actionsBar.setAttribute("role", "group");
                actionsBar.setAttribute("aria-label", "تفاعلات المشروع");

                const likeBtn = document.createElement("button");
                likeBtn.type = "button";
                likeBtn.className = "fb-action-btn" + (userLiked ? " is-liked" : "");
                likeBtn.setAttribute("aria-pressed", userLiked ? "true" : "false");
                likeBtn.innerHTML = `<svg class="fb-action-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg><span>أعجبني</span>`;
                likeBtn.onclick = async () => {
                    const u = getActor();
                    const authUid = u.uid || (typeof firebase !== "undefined" && firebase.auth && firebase.auth().currentUser ? firebase.auth().currentUser.uid : "");
                    const nextLiked = !userLiked;
                    saveLocalProjectLike(proj.id, nextLiked);
                    if (!proj.reactions || typeof proj.reactions !== "object") proj.reactions = {};
                    const key = authUid || u.id || myActorKey;
                    if (nextLiked) {
                        proj.reactions[key] = true;
                    } else {
                        delete proj.reactions[key];
                        if (proj.reactions.likes && typeof proj.reactions.likes === "object") {
                            delete proj.reactions.likes[key];
                        }
                    }
                    renderPublicProjectsFeed(latestPublicProjects);

                    if (authUid && !proj.__localFallback && typeof rtdb !== "undefined" && rtdb) {
                        try {
                            await rtdb.ref(`public/projects/${proj.id}/reactions/${authUid}`).set(nextLiked ? true : null);
                        } catch (_) {}
                    }
                };

                const commentsOpen = openShareCommentsSet.has(proj.id);
                const commentsBtn = document.createElement("button");
                commentsBtn.type = "button";
                commentsBtn.className = "fb-action-btn" + (commentsOpen ? " is-active" : "");
                commentsBtn.setAttribute("aria-expanded", commentsOpen ? "true" : "false");
                commentsBtn.innerHTML = `<svg class="fb-action-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg><span>تعليق</span>`;
                commentsBtn.onclick = () => {
                    const willOpen = !openShareCommentsSet.has(proj.id);
                    if (willOpen) openShareCommentsSet.add(proj.id);
                    else openShareCommentsSet.delete(proj.id);
                    renderPublicProjectsFeed(latestPublicProjects);
                    if (willOpen) {
                        setTimeout(() => {
                            const inp = document.getElementById(`spCommentInput-${proj.id}`);
                            if (inp) inp.focus();
                        }, 30);
                    }
                };

                const shareBtn = document.createElement("button");
                shareBtn.type = "button";
                shareBtn.className = "fb-action-btn";
                shareBtn.innerHTML = `<svg class="fb-action-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg><span>مشاركة</span>`;
                shareBtn.onclick = async () => {
                    if (socialUtils && typeof socialUtils.buildProjectShareData === "function" && typeof socialUtils.shareCardContent === "function") {
                        const payload = socialUtils.buildProjectShareData(proj, meta);
                        await socialUtils.shareCardContent(payload);
                    } else {
                        const toCopy = `${proj.title || ""}\n\n${meta.cleanText || ""}`.trim();
                        if (typeof copyTextToClipboard === "function") {
                            copyTextToClipboard(toCopy, "تم نسخ الرابط");
                        } else if (navigator.clipboard && navigator.clipboard.writeText) {
                            await navigator.clipboard.writeText(toCopy).catch(() => {});
                            if (typeof showToast === "function") showToast("تم نسخ الرابط");
                        }
                    }
                };

                actionsBar.append(likeBtn, commentsBtn, shareBtn);
                card.appendChild(actionsBar);

                if (commentsOpen) {
                    const commentsBox = document.createElement("div");
                    commentsBox.className = "comments-drawer";

                    const commentsEntries = Object.entries(proj.comments || {})
                        .sort((a, b) => Number((a[1] && a[1].createdAt) || 0) - Number((b[1] && b[1].createdAt) || 0));

                    if (!commentsEntries.length) {
                        const noC = document.createElement("div");
                        noC.style.cssText = "font-size:12px; color:#64748b; margin-bottom:8px;";
                        noC.textContent = "لا توجد تعليقات بعد. كن أول من يعلّق!";
                        commentsBox.appendChild(noC);
                    } else {
                        commentsEntries.forEach(([cKey, c]) => {
                            if (!c) return;
                            const cRow = document.createElement("div");
                            cRow.className = "sp-comment-row";
                            const cBody = document.createElement("div");
                            cBody.className = "sp-comment-body";
                            const cAuthor = document.createElement("strong");
                            cAuthor.style.color = "var(--ds-accent, #2563eb)";
                            cAuthor.textContent = `${c.authorName || "طالب"}: `;
                            const cText = document.createElement("span");
                            cText.textContent = c.text || "";
                            cBody.append(cAuthor, cText);
                            cRow.appendChild(cBody);

                            if ((actor.uid && c.authorUid === actor.uid) || c.authorId === myActorKey) {
                                const cDel = document.createElement("button");
                                cDel.type = "button";
                                cDel.className = "sp-comment-del";
                                cDel.title = "حذف التعليق";
                                cDel.textContent = "✕";
                                cDel.onclick = () => {
                                    if (proj.comments && typeof proj.comments === "object") {
                                        delete proj.comments[cKey];
                                    }
                                    if (!proj.__localFallback && typeof rtdb !== "undefined" && rtdb) {
                                        rtdb.ref(`public/projects/${proj.id}/comments/${cKey}`).remove().catch(() => {});
                                    }
                                    renderPublicProjectsFeed(latestPublicProjects);
                                };
                                cRow.appendChild(cDel);
                            }
                            commentsBox.appendChild(cRow);
                        });
                    }

                    const commentForm = document.createElement("div");
                    commentForm.className = "sp-comment-form";

                    const cInput = document.createElement("input");
                    cInput.type = "text";
                    cInput.id = `spCommentInput-${proj.id}`;
                    cInput.className = "sp-comment-input";
                    cInput.placeholder = "اكتب تعليقاً...";
                    cInput.setAttribute("aria-label", "اكتب تعليقاً");

                    const cBtn = document.createElement("button");
                    cBtn.type = "button";
                    cBtn.className = "sp-comment-submit";
                    cBtn.textContent = "إرسال";

                    const submitComment = async () => {
                        const txt = String(cInput.value || "").trim().slice(0, 300);
                        if (!txt) return;
                        const u = getActor();
                        const authUid = u.uid || (typeof firebase !== "undefined" && firebase.auth && firebase.auth().currentUser ? firebase.auth().currentUser.uid : "");
                        if (!authUid) {
                            if (typeof showToast === "function") showToast("سجّل الدخول أولاً لإضافة تعليق 🔒", true);
                            return;
                        }
                        openShareCommentsSet.add(proj.id);
                        const commentPayload = {
                            authorUid: authUid,
                            authorId: authUid,
                            authorName: u.name,
                            text: txt,
                            createdAt: Date.now()
                        };
                        cInput.value = "";
                        if (!proj.comments || typeof proj.comments !== "object") proj.comments = {};
                        const tempKey = "c_" + Date.now();
                        proj.comments[tempKey] = commentPayload;
                        renderPublicProjectsFeed(latestPublicProjects);

                        if (!proj.__localFallback && typeof rtdb !== "undefined" && rtdb) {
                            try {
                                await rtdb.ref(`public/projects/${proj.id}/comments`).push().set({
                                    authorUid: authUid,
                                    authorId: authUid,
                                    authorName: u.name,
                                    text: txt,
                                    createdAt: firebase.database.ServerValue.TIMESTAMP
                                });
                            } catch (_) {
                                if (typeof showToast === "function") showToast("تعذر نشر التعليق، تحقق من الاتصال أو الصلاحيات", true);
                            }
                        }
                    };

                    cBtn.onclick = submitComment;
                    cInput.addEventListener("keydown", (e) => {
                        if (e.key === "Enter") {
                            e.preventDefault();
                            submitComment();
                        }
                    });

                    commentForm.append(cInput, cBtn);
                    commentsBox.appendChild(commentForm);
                    card.appendChild(commentsBox);
                }

                feed.appendChild(card);
            });
        }

        window.prependLocalFallbackProject = function prependLocalFallbackProject(localProj) {
            if (!localProj) return;
            const entry = {
                id: String(localProj.id || Date.now()),
                title: localProj.title || "مشروع",
                domain: localProj.domain || "أخرى",
                content: localProj.content || "",
                images: localProj.images || [],
                tags: localProj.tags || [],
                mediaType: localProj.mediaType || (localProj.video ? "video" : "text"),
                video: localProj.video || null,
                videoId: localProj.videoId || "",
                videoUrl: localProj.videoUrl || "",
                videoMime: localProj.videoMime || "",
                authorId: localProj.authorId || "",
                authorStudentId: localProj.authorId || "",
                authorName: localProj.author || "طالب",
                createdAt: Date.now(),
                __localFallback: true
            };
            latestPublicProjects = [entry, ...latestPublicProjects];
            renderPublicProjectsFeed(latestPublicProjects);
        };

        window.publishProjectToCloudFeed = async function publishProjectToCloudFeed(opts) {
            const o = opts || {};
            const title = String(o.title || "").trim().slice(0, 120);
            const domain = String(o.domain || "أخرى").trim().slice(0, 50);
            const normalizedVideo = normalizeProjectVideo(
                o.video || { id: o.videoId, url: o.videoUrl, mime: o.videoMime },
                false
            );
            const encodedContent = encodeSharedProjectContent(o.content || "", {
                images: o.images || [],
                tags: o.tags || "",
                link: o.link || "",
                video: normalizedVideo
            });
            if (!title || !encodedContent) {
                throw new Error("بيانات المشروع ناقصة");
            }
            const u = getActor();
            const authUid = u.uid || (typeof firebase !== "undefined" && firebase.auth && firebase.auth().currentUser ? firebase.auth().currentUser.uid : "");
            const payload = {
                title,
                domain,
                content: encodedContent,
                mediaType: normalizedVideo ? "video" : ((Array.isArray(o.images) && o.images.length) ? "image" : "text"),
                authorUid: authUid || u.id,
                authorId: authUid || u.id,
                authorStudentId: u.id,
                authorName: u.name,
                createdAt: firebase.database.ServerValue.TIMESTAMP
            };
            if (normalizedVideo) {
                payload.videoId = normalizedVideo.id || "";
                payload.videoUrl = normalizedVideo.src || "";
                payload.videoMime = normalizedVideo.mime || "video/webm";
                if (Number(o.videoDurationSec) > 0) payload.videoDurationSec = Number(o.videoDurationSec);
            }
            await rtdb.ref("public/projects").push().set(payload);
        };

        function setupSharingFeedGuards() {
            const shareSec = document.getElementById("section-sharing");
            const feed = document.getElementById("sharedProjectsFeed");
            if (!shareSec || !feed || feed.__guarded) return;
            feed.__guarded = true;
            let repairing = false;
            const repair = () => {
                if (repairing) return;
                if (feed.childElementCount === 0 && latestPublicProjects.length) {
                    repairing = true;
                    renderPublicProjectsFeed(latestPublicProjects);
                    repairing = false;
                }
            };
            new MutationObserver(repair).observe(feed, { childList: true });
            new MutationObserver(() => {
                if (!shareSec.classList.contains("hidden")) repair();
            }).observe(shareSec, { attributes: true, attributeFilter: ["class"] });
        }

        function bindSharingPublicSync() {
            const shareSection = document.getElementById("section-sharing");
            if (!shareSection) return;
            setupSharingFeedGuards();
            bindShareFilterControls();
            setupShareModalImageHandlers();

            const actor = getActor();
            if (!sharingInitialized) {
                sharingInitialized = true;
                currentSharingUserId = actor.id;
                rtdb.ref("public/projects").orderByChild("createdAt").limitToLast(80).on("value", (snap) => {
                    const list = [];
                    if (snap && snap.exists()) {
                        snap.forEach((child) => {
                            list.push({ id: child.key, ...(child.val() || {}) });
                        });
                    }
                    list.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
                    latestPublicProjects = list;
                    renderPublicProjectsFeed(latestPublicProjects);
                });
            } else if (currentSharingUserId !== actor.id) {
                currentSharingUserId = actor.id;
                renderPublicProjectsFeed(latestPublicProjects);
            }

            const shareModal = document.getElementById("shareProjectModal");
            if (shareModal && !shareModal.__publicSubmitBound) {
                shareModal.__publicSubmitBound = true;
                const publishBtn = document.getElementById("shareProjSubmitBtn") || shareModal.querySelector('button[onclick*="submitSharedProject"]');
                if (publishBtn) {
                    publishBtn.addEventListener("click", async function (e) {
                        e.preventDefault();
                        e.stopImmediatePropagation();

                        const titleInput = document.getElementById("shareProjTitle");
                        const domainInput = document.getElementById("shareProjDomain");
                        const contentInput = document.getElementById("shareProjContent");
                        const tagsInput = document.getElementById("shareProjTags");
                        const linkInput = document.getElementById("shareProjLink");

                        const title = String(titleInput?.value || "").trim().slice(0, 120);
                        const domain = String(domainInput?.value || "عام").trim().slice(0, 50);
                        const rawBody = String(contentInput?.value || "").trim();
                        const linkRaw = String(linkInput?.value || "").trim();

                        if (linkRaw && !sanitizeHttpsUrl(linkRaw)) {
                            if (typeof showToast === "function") showToast("رابط المشروع يجب أن يبدأ بـ https://", true);
                            return;
                        }

                        if (!title || (!rawBody && !pendingShareImages.length)) {
                            if (typeof showToast === "function") {
                                showToast("يرجى إدخال عنوان المشروع ومحتواه أو صورة أولاً", true);
                            }
                            return;
                        }

                        const origText = publishBtn.textContent;
                        publishBtn.disabled = true;
                        publishBtn.textContent = "⏳ جاري النشر...";
                        try {
                            await window.publishProjectToCloudFeed({
                                title,
                                domain,
                                content: rawBody || "مشروع مرفق بالصور 🖼️",
                                images: pendingShareImages,
                                tags: tagsInput?.value || "",
                                link: linkRaw
                            });
                            if (titleInput) titleInput.value = "";
                            if (contentInput) contentInput.value = "";
                            resetShareModalAttachments();
                            if (typeof closeShareModal === "function") {
                                closeShareModal();
                            } else {
                                shareModal.classList.add("hidden");
                            }
                            if (typeof showToast === "function") {
                                showToast("تم نشر المشروع ومزامنته مع الجميع ✅");
                            }
                        } catch (err) {
                            console.error("[sharing]", err);
                            if (typeof showToast === "function") {
                                showToast("تعذر نشر المشروع، تحقق من الاتصال أو الصلاحيات", true);
                            }
                        } finally {
                            publishBtn.disabled = false;
                            publishBtn.textContent = origText;
                        }
                    }, true);
                }
            }
        }

        function refreshAllPublicSync() {
            bindStudyRoomPublicSync();
            bindBattlePublicSync();
            bindSharingPublicSync();
        }

        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", refreshAllPublicSync);
        } else {
            refreshAllPublicSync();
        }

        document.addEventListener("click", (e) => {
            const btn = e.target && e.target.closest ? e.target.closest("button, [data-mnav]") : null;
            if (!btn) return;
            const idOrAttr = (btn.id || "") + " " + (btn.getAttribute("data-mnav") || "") + " " + (btn.getAttribute("onclick") || "");
            if (/studyRoom|battleArena|sharing|BattleRoom|Competitor|Friend|Accept|Invite/i.test(idOrAttr)) {
                setTimeout(refreshAllPublicSync, 80);
            }
        }, true);

        setInterval(refreshAllPublicSync, 4000);
    })();

/* ===== Inline Script #12 ===== */
(function () {
        const PLATFORM_FIREBASE_CONFIG = {
            apiKey: "AIzaSyCibfAnFN0BACS9-OKf5wmals4KpKc_FKY",
            authDomain: "smart-student-platform-f6eaf.firebaseapp.com",
            databaseURL: "https://smart-student-platform-f6eaf-default-rtdb.firebaseio.com",
            projectId: "smart-student-platform-f6eaf",
            storageBucket: "smart-student-platform-f6eaf.firebasestorage.app",
            messagingSenderId: "112366788977",
            appId: "1:112366788977:web:9e3e00e2c53f6d3e4a96d0",
            measurementId: "G-W99PJPCHQ8"
        };

        if (typeof firebase === "undefined" || !firebase.database) return;
        if (!firebase.apps.length) {
            firebase.initializeApp(PLATFORM_FIREBASE_CONFIG);
        }
        const rtdb = firebase.database();

        function normId(raw) {
            return String(raw || "")
                .replace(/^#/, "")
                .trim()
                .replace(/[^a-zA-Z0-9_-]/g, "");
        }

        function getMe() {
            const u = (typeof currentUser !== "undefined" && currentUser) ? currentUser : null;
            let savedId = "";
            try { savedId = localStorage.getItem("ssp_ff_player_id") || ""; } catch (_) {}
            const id = normId((u && u.id) || savedId || "1001") || "1001";
            try { localStorage.setItem("ssp_ff_player_id", id); } catch (_) {}
            const name = String((u && u.username) || document.getElementById("navUsername")?.textContent || "طالب").trim() || "طالب";
            return { id, name, uid: (window.getCurrentUid ? window.getCurrentUid() : '') };
        }

        function registerMeInDirectory() {
            const me = getMe();
            const myIdBadge = document.getElementById("navUserIdentityId");
            if (myIdBadge) myIdBadge.textContent = "ID: #" + me.id;
            const welcomeIdBadge = document.getElementById("welcomeUserIdBadge");
            if (welcomeIdBadge) welcomeIdBadge.textContent = "#" + me.id;

            const uidKey = me.uid || me.id;
            const payload = {
                studentId: me.id,
                username: me.name,
                name: me.name,
                online: true,
                lastSeen: firebase.database.ServerValue.TIMESTAMP
            };
            if (uidKey) {
                rtdb.ref(`users/${uidKey}`).update(payload).catch(() => {});
                rtdb.ref(`publicProfiles/${uidKey}`).update(payload).catch(() => {});
                rtdb.ref(`users/${uidKey}`).onDisconnect().update({ online: false, lastSeen: firebase.database.ServerValue.TIMESTAMP }).catch(() => {});
                rtdb.ref(`publicProfiles/${uidKey}`).onDisconnect().update({ online: false, lastSeen: firebase.database.ServerValue.TIMESTAMP }).catch(() => {});
            }
        }

        async function findRegisteredUserById(rawId) {
            const targetId = normId(rawId);
            if (!targetId || !rtdb) return null;
            try {
                const uid = await window.resolveUidByStudentId(targetId);
                if (!uid) return null;
                const snap = await rtdb.ref("publicProfiles/" + uid).get();
                if (!snap.exists()) return null;
                const val = snap.val() || {};
                const uname = String(val.username || "").trim();
                if (!uname) return null;
                return { id: targetId, uid, username: uname, online: val.online !== false };
            } catch (_) {
                return null;
            }
        }

        // Make sure the battle room exists and is owned by this host, before any invite points to it.
        // Without this, guests could accept an invite to a room with no owner, and the host could
        // never publish its state (the rules only let the owner write).
        async function ensureBattleRoom(code, roomName) {
            if (!rtdb || !code) throw new Error("no-room");
            const me = getMe();
            const roomRef = rtdb.ref(`public/battles/${code}`);
            const snap = await roomRef.get();
            if (!snap.exists()) {
                await roomRef.set({
                    roomCode: code,
                    roomName: roomName || `غرفة #${code}`,
                    hostId: me.id,
                    hostName: me.name,
                    hostUid: me.uid || "",
                    status: "waiting",
                    round: 0,
                    createdAt: firebase.database.ServerValue.TIMESTAMP
                });
            }
        }

        async function sendCloudInviteToId(rawTargetId, roomCodeOverride, roomNameOverride) {
            const targetId = normId(rawTargetId);
            const me = getMe();
            if (!targetId) {
                if (typeof showToast === "function") showToast("أدخل ID صحيحاً لإرسال الدعوة");
                return false;
            }
            if (targetId === me.id) {
                if (typeof showToast === "function") showToast("لا يمكنك إرسال دعوة إلى الـ ID الخاص بك");
                return false;
            }

            const code = normId(roomCodeOverride || document.getElementById("battleRoomCodeBadge")?.textContent || "ROOM-101") || "ROOM-101";
            const roomName = String(roomNameOverride || document.getElementById("battleRoomNameDisplay")?.textContent || `غرفة #${code}`).trim();

            const tUid = await window.resolveUidByStudentId(targetId);
            if (!tUid) {
                if (typeof showToast === "function") showToast("هذا ID غير مسجّل في المنصة");
                return false;
            }
            try {
                await ensureBattleRoom(code, roomName);
                await rtdb.ref(`public/invites/${tUid}`).push().set({
                    fromId: me.id,
                    senderUid: me.uid || "",
                    fromUid: me.uid || "",
                    fromName: me.name,
                    roomCode: code,
                    roomName,
                    status: "pending",
                    createdAt: firebase.database.ServerValue.TIMESTAMP
                });
                if (typeof showToast === "function") {
                    showToast(`تم إرسال الدعوة إلى #${targetId} 📩`);
                }
                return true;
            } catch (err) {
                console.error("[invite] send failed:", err);
                const reason = (err && (err.code || err.message)) || "unknown";
                if (typeof showToast === "function") {
                    showToast("تعذر إرسال الدعوة الآن (" + reason + ")");
                }
                return false;
            }
        }

        window.sendBattleInviteToId = function sendBattleInviteToId(rawTargetId, roomCodeOverride, roomNameOverride) {
            return sendCloudInviteToId(rawTargetId, roomCodeOverride, roomNameOverride);
        };

        function addOpponentToBattleTeamState(userObj, targetTeam = "B") {
            if (!userObj || !userObj.id) return;
            const entry = {
                name: userObj.username,
                studentId: "#" + userObj.id,
                score: 0,
                isUser: false,
                isCustom: true
            };

            if (targetTeam === "A") {
                if (typeof battleTeamA !== "undefined" && Array.isArray(battleTeamA)) {
                    const idx = battleTeamA.findIndex(p => normId(p.studentId || p.id) === userObj.id);
                    if (idx >= 0) battleTeamA[idx] = { ...battleTeamA[idx], ...entry };
                    else if (battleTeamA.length < (window.battleSize || 1)) battleTeamA.push(entry);
                    else battleTeamA[battleTeamA.length - 1] = entry;
                }
            } else {
                if (typeof customTeamB !== "undefined" && Array.isArray(customTeamB)) {
                    const cIdx = customTeamB.findIndex(p => normId(p.studentId || p.id) === userObj.id);
                    if (cIdx >= 0) customTeamB[cIdx] = { ...customTeamB[cIdx], ...entry };
                    else customTeamB.unshift(entry);
                }
                if (typeof battleTeamB !== "undefined" && Array.isArray(battleTeamB)) {
                    const bIdx = battleTeamB.findIndex(p => normId(p.studentId || p.id) === userObj.id);
                    if (bIdx >= 0) battleTeamB[bIdx] = { ...battleTeamB[bIdx], ...entry };
                    else if (battleTeamB.length > 0) battleTeamB[0] = entry;
                    else battleTeamB.push(entry);
                }
            }

            if (typeof renderBattleTeams === "function") {
                renderBattleTeams();
            }
        }

        function addFriendToStudyRoomState(userObj, topicText) {
            if (!userObj || !userObj.id) return;
            const me = getMe();
            const topic = String(topicText || "متصل في غرفة المذاكرة").trim();
            const friendItem = {
                id: "#" + userObj.id,
                name: userObj.username,
                status: topic,
                online: true
            };

            if (typeof customFriends !== "undefined" && Array.isArray(customFriends)) {
                const idx = customFriends.findIndex(f => normId(f.id) === userObj.id);
                if (idx >= 0) customFriends[idx] = friendItem;
                else customFriends.push(friendItem);
            }

            try {
                const raw = JSON.parse(localStorage.getItem("ssp_ff_friends_" + me.id) || "[]");
                const list = Array.isArray(raw) ? raw : [];
                if (!list.some(x => normId(x.id) === userObj.id)) {
                    list.push({ id: userObj.id, name: userObj.username });
                    localStorage.setItem("ssp_ff_friends_" + me.id, JSON.stringify(list));
                }
            } catch (_) {}

            if (!userObj.uid) {
                if (typeof showToast === "function") showToast("تعذر إضافة الصديق: ابحث عنه بالـ ID من جديد", true);
            } else {
                rtdb.ref(`friends/${me.uid}/${userObj.uid}`).set({
                    uid: userObj.uid,
                    id: userObj.id,
                    name: userObj.username,
                    addedAt: firebase.database.ServerValue.TIMESTAMP
                }).then(() => {
                    if (window.BellNotifications && typeof window.BellNotifications.sendFriendRequestNotification === 'function') {
                        window.BellNotifications.sendFriendRequestNotification({ recipientUid: userObj.uid }).catch(() => {});
                    }
                    if (typeof showToast === "function") showToast("تمت إضافة الصديق ✅");
                }).catch((err) => {
                    if (typeof showToast === "function") showToast("تعذر حفظ الصديق: " + ((err && err.code) || "خطأ"), true);
                });
            }

            if (typeof renderOnlineStudents === "function") {
                renderOnlineStudents();
            }
            if (typeof renderLocalFallbackFriends === "function") {
                renderLocalFallbackFriends();
            }
        }

        window.lookupRegisteredUserById = async function () {
            const input = document.getElementById("friendNameOrIdInput");
            const box = document.getElementById("lookupUserResultBox");
            const raw = String(input?.value || "").trim();
            const targetId = normId(raw);
            if (!box) return;

            if (!targetId) {
                box.style.color = "#8e6703";
                box.textContent = "أدخل ID صحيحاً للبحث (مثال: #2045).";
                return;
            }

            box.style.color = "#2563eb";
            box.textContent = `جاري البحث عن #${targetId}...`;

            const found = await findRegisteredUserById(targetId);
            if (!found) {
                box.style.color = "#e30b0b";
                box.textContent = `لم يتم العثور على مستخدم مسجل بالـ ID #${targetId}.`;
                return;
            }

            box.style.color = "#1d845f";
            box.textContent = `تم العثور على: ${found.username} (#${found.id}) ${found.online ? "• متصل" : ""}`;
            const topicInput = document.getElementById("friendTopicInput");
            if (topicInput && !topicInput.value.trim()) {
                topicInput.value = `طالب مسجل (#${found.id})`;
            }
        };

        window.sendLiveInviteFromFriendModal = async function () {
            const input = document.getElementById("friendNameOrIdInput");
            const targetId = normId(input?.value || "");
            if (!targetId) {
                if (typeof showToast === "function") showToast("أدخل ID المستخدم أولاً");
                return;
            }
            const found = await findRegisteredUserById(targetId);
            const sent = await sendCloudInviteToId(targetId);
            if (sent && found) {
                addFriendToStudyRoomState(found, document.getElementById("friendTopicInput")?.value);
            }
        };

        function bindIdIntegrationHooks() {
            registerMeInDirectory();

            const friendModal = document.getElementById("addFriendModal");
            if (friendModal && !friendModal.__idHookBound) {
                friendModal.__idHookBound = true;
                const addBtn = friendModal.querySelector('button[onclick*="submitAddFriend"]');
                if (addBtn) {
                    addBtn.addEventListener("click", async function (e) {
                        const rawVal = String(document.getElementById("friendNameOrIdInput")?.value || "").trim();
                        const targetId = normId(rawVal);
                        if (!targetId) return;

                        e.preventDefault();
                        e.stopImmediatePropagation();

                        const found = await findRegisteredUserById(targetId);
                        const userObj = found || {
                            id: targetId,
                            username: /^\d+$/.test(rawVal) ? `طالب #${targetId}` : rawVal,
                            online: true
                        };
                        addFriendToStudyRoomState(userObj, document.getElementById("friendTopicInput")?.value);
                        if (typeof closeAddFriendModal === "function") closeAddFriendModal();
                        if (typeof showToast === "function") showToast(`تمت إضافة ${userObj.username} (#${userObj.id}) ✅`);
                    }, true);
                }
            }

            const compModal = document.getElementById("addCompetitorModal");
            if (compModal && !compModal.__idHookBound) {
                compModal.__idHookBound = true;
                const compBtn = compModal.querySelector('button[onclick*="submitAddCompetitor"]');
                if (compBtn) {
                    compBtn.addEventListener("click", async function (e) {
                        const rawVal = String(document.getElementById("competitorNameOrIdInput")?.value || "").trim();
                        const targetId = normId(rawVal);
                        if (!targetId) return;

                        e.preventDefault();
                        e.stopImmediatePropagation();

                        const teamSel = document.getElementById("competitorTargetTeam")?.value || "B";
                        const found = await findRegisteredUserById(targetId);
                        const userObj = found || {
                            id: targetId,
                            username: /^\d+$/.test(rawVal) ? `منافس #${targetId}` : rawVal,
                            online: true
                        };

                        addOpponentToBattleTeamState(userObj, teamSel);
                        if (teamSel === "B" && userObj.id !== getMe().id) {
                            await sendCloudInviteToId(userObj.id);
                        }
                        if (typeof closeAddCompetitorModal === "function") closeAddCompetitorModal();
                        if (typeof showToast === "function") showToast(`تمت إضافة ${userObj.username} (#${userObj.id}) إلى المعركة ⚔️`);
                    }, true);
                }
            }

            const aiOppBtn = document.querySelector('button[onclick*="addAiOpponentById"]');
            if (aiOppBtn && !aiOppBtn.__idHookBound) {
                aiOppBtn.__idHookBound = true;
                aiOppBtn.addEventListener("click", async function (e) {
                    const input = document.getElementById("aiOpponentIdInput");
                    const targetId = normId(input?.value || "");
                    if (!targetId) return;

                    const found = await findRegisteredUserById(targetId);
                    if (found) {
                        e.preventDefault();
                        e.stopImmediatePropagation();
                        if (typeof activeAiOpponentId !== "undefined") {
                            window.activeAiOpponentId = "#" + found.id;
                        }
                        const badge = document.getElementById("aiOpponentLinkedBadge");
                        if (badge) badge.textContent = `الخصم المرتبط: #${found.id} (${found.username})`;
                        const titleEl = document.getElementById("aiOpponentDisplayTitle");
                        if (titleEl) titleEl.textContent = `${found.username} #${found.id}`;
                        const nameInp = document.getElementById("ai2NameInput");
                        if (nameInp) nameInp.value = `وكيل الخصم — ${found.username} (#${found.id})`;
                        if (typeof showToast === "function") showToast(`تم ربط وكيل الخصم: ${found.username} (#${found.id}) 🤖`);
                    }
                }, true);
            }
        }

        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", bindIdIntegrationHooks);
        } else {
            bindIdIntegrationHooks();
        }
        setInterval(registerMeInDirectory, 15000);
    })();
