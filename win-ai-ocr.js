/* ==================== قسم المساعد الذكي AI وتحويل الصور إلى نص (OCR) ==================== */

let aiMemoryBank = [];
let aiCustomFacts = [];
let aiConversationHistory = [];
let selectedHandwritingImageDataUrl = "";
let aiLabBrainNet = null;
let aiLabTfModel = null;

function getAiMemoryStorageKey() {
    const email = (currentUser && currentUser.email) ? currentUser.email : "guest";
    return "studentAiMemory_" + email;
}

function getAiFactsStorageKey() {
    const email = (currentUser && currentUser.email) ? currentUser.email : "guest";
    return "studentAiCustomFacts_" + email;
}

function loadAiMemory() {
    try {
        const saved = JSON.parse(localStorage.getItem(getAiMemoryStorageKey()));
        aiMemoryBank = Array.isArray(saved) ? saved : [];
    } catch (_) {
        aiMemoryBank = [];
    }

    try {
        const facts = JSON.parse(localStorage.getItem(getAiFactsStorageKey()));
        aiCustomFacts = Array.isArray(facts) ? facts : [];
    } catch (_) {
        aiCustomFacts = [];
    }

    renderAiMemoryDrawer();
}

function saveAiMemory() {
    try {
        localStorage.setItem(getAiMemoryStorageKey(), JSON.stringify(aiMemoryBank.slice(-40)));
    } catch (_) {}
    try {
        localStorage.setItem(getAiFactsStorageKey(), JSON.stringify(aiCustomFacts.slice(-80)));
    } catch (_) {}
    renderAiMemoryDrawer();
}

function toggleAiMemoryDrawer(forceState) {
    const drawer = document.getElementById("aiMemoryDrawer");
    if (!drawer) return;
    const shouldOpen = typeof forceState === "boolean" ? forceState : drawer.classList.contains("hidden");
    drawer.classList.toggle("hidden", !shouldOpen);
    if (shouldOpen) {
        renderAiMemoryDrawer();
    }
}

function renderAiMemoryDrawer() {
    const badge = document.getElementById("aiMemoryCountBadge");
    const container = document.getElementById("aiMemoryListContainer");
    if (badge) {
        badge.textContent = String(aiCustomFacts.length);
    }
    if (!container) return;

    if (!aiCustomFacts.length) {
        container.innerHTML = '<div style="color:#64748b; padding:6px;">لم تقم بتعليمي معلومات مخصصة بعد. يمكنك إعطائي أي معلومة وسأحفظها وأستخدمها في ردودي.</div>';
        return;
    }

    container.innerHTML = aiCustomFacts.map((item, idx) => {
        const safeText = escapeHtml(item.text || "");
        return `
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:var(--card-bg); border:1px solid var(--border); border-radius:7px; padding:6px 10px; margin-bottom:6px;">
                <span style="color:#0f172a; line-height:1.4;">• ${safeText}</span>
                <button type="button" onclick="deleteCustomAiFact(${idx})" style="background:transparent; border:none; color:#e30b0b; cursor:pointer; font-size:12px;" title="حذف">✕</button>
            </div>
        `;
    }).join("");
}

function saveDirectFactToAiMemory() {
    const input = document.getElementById("aiDirectFactInput");
    if (!input) return;
    const factText = input.value.trim();
    if (!factText) {
        showToast("اكتب معلومة أولاً لأحفظها 🧠");
        return;
    }
    addCustomFactToAiMemory(factText);
    input.value = "";
    appendAiMessage("ai", `🧠 تم حفظ المعلومة في ذاكرتي الدائمة: "${escapeHtml(factText)}". سأعتمد عليها في إجاباتي القادمة!`);
    showToast("تم حفظ المعلومة في ذاكرة AI 🧠");
}

function addCustomFactToAiMemory(factText) {
    const clean = String(factText || "").trim();
    if (!clean) return;
    const exists = aiCustomFacts.some(f => f.text.toLowerCase() === clean.toLowerCase());
    if (!exists) {
        aiCustomFacts.push({
            text: clean,
            savedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        });
        saveAiMemory();
    }
}

function deleteCustomAiFact(index) {
    if (index < 0 || index >= aiCustomFacts.length) return;
    aiCustomFacts.splice(index, 1);
    saveAiMemory();
    showToast("تم حذف المعلومة من الذاكرة");
}

function clearAiMemoryBank() {
    aiMemoryBank = [];
    aiCustomFacts = [];
    saveAiMemory();
    appendAiMessage("ai", "🧹 تم مسح ذاكرة المحادثات والمعلومات المحفوظة بنجاح.");
    showToast("تم مسح ذاكرة AI");
}

function extractAndLearnFactFromUserText(text) {
    const raw = String(text || "").trim();
    if (!raw) return null;

    const patterns = [
        /^(?:تذكر(?:\s+أن|\s+أني)?|احفظ(?:\s+أن|\s+أني)?|علّمك(?:\s+أن|\s+أني)?|اعلم(?:\s+أن|\s+أني)?|معلومة(?:\s+لك)?\s*:?)\s*(.+)$/i,
        /^(?:انا|أنا)\s+(?:طالب|طالبة|ادرس|أدرس|تخصصي|اسمي|هدفي|مشروعي)\s+(.+)$/i
    ];

    for (const pattern of patterns) {
        const match = raw.match(pattern);
        if (match && match[1]) {
            const learned = /تذكر|احفظ|علّمك|اعلم|معلومة/i.test(raw) ? match[1].trim() : raw;
            if (learned.length >= 3 && learned.length <= 240) {
                addCustomFactToAiMemory(learned);
                return learned;
            }
        }
    }
    return null;
}

function renderAiWelcomeMessage() {
    const box = document.getElementById("aiChatMessages");
    if (!box) return;
    const name = (currentUser && currentUser.username) ? currentUser.username : "أيها الطالب";
    const factsPreview = aiCustomFacts.length
        ? `<br><span style="color:#7552fa; font-size:12px;">🧠 أتذكر ${aiCustomFacts.length} معلومة أضفتها سابقاً.</span>`
        : "";
    box.innerHTML = `
        <div class="chat-msg ai">
            <strong>🤖 المساعد الذكي AI:</strong> أهلاً بك يا <strong>${escapeHtml(name)}</strong>! يمكنني تلخيص ملاحظاتك، تحليل مهامك ومعدلك، الإجابة عن أسئلتك العلمية والبرمجية المدعومة بالحساب الرمزي والمراجع والموسوعات، وحفظ المعلومات التي تعلّمني إياها.${factsPreview}
        </div>
    `;
}

function appendAiMessage(sender, htmlContent, options = {}) {
    const box = document.getElementById("aiChatMessages");
    if (!box) return null;
    const div = document.createElement("div");
    div.className = "chat-msg " + (sender === "user" ? "user" : "ai");
    if (sender === "user") {
        div.innerHTML = `<div class="ai-msg-author is-user" dir="auto">أنت</div><div class="ai-msg-body" dir="auto">${escapeHtml(htmlContent)}</div>`;
    } else {
        div.innerHTML = `<div class="ai-msg-author is-ai" dir="auto">المساعد</div><div class="ai-msg-body" dir="auto">${htmlContent}</div>`;
        if (options.plainTextForNote) {
            const btnWrap = document.createElement("div");
            btnWrap.style.marginTop = "8px";
            const sendBtn = document.createElement("button");
            sendBtn.type = "button";
            sendBtn.className = "send-to-note-btn";
            sendBtn.textContent = "📝 إرسال الرد إلى دفتر الملاحظات";
            sendBtn.onclick = () => sendTextToActiveNote(options.plainTextForNote, options.noteTitle || "ملخص المساعد الذكي AI");
            btnWrap.appendChild(sendBtn);
            div.appendChild(btnWrap);
        }
    }
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    return div;
}

function getActiveNotePlainText() {
    if (typeof notesList !== "undefined" && Array.isArray(notesList) && notesList.length > 0) {
        const active = notesList.find(n => n.id === activeNoteId) || notesList[0];
        if (active) {
            const temp = document.createElement("div");
            temp.innerHTML = active.content || "";
            return {
                title: active.title || "ملاحظة بدون عنوان",
                text: (temp.innerText || temp.textContent || "").trim()
            };
        }
    }
    const editor = document.getElementById("wordRichEditor");
    const titleInput = document.getElementById("activeNoteTitle");
    return {
        title: (titleInput && titleInput.value.trim()) ? titleInput.value.trim() : "ملاحظة بدون عنوان",
        text: editor ? (editor.innerText || editor.textContent || "").trim() : ""
    };
}

function sendTextToActiveNote(plainText, suggestedTitle) {
    const clean = String(plainText || "").trim();
    if (!clean) {
        showToast("لا يوجد نص لإرساله إلى الملاحظة");
        return;
    }

    if (typeof showMainSection === "function") {
        const projBtn = document.getElementById("navProjects");
        showMainSection("projects", projBtn || null);
    }
    if (typeof showSubTab === "function") {
        const notesBtn = document.getElementById("subBtnNotes");
        showSubTab("notes", notesBtn || null);
    }

    const editor = document.getElementById("wordRichEditor");
    if (editor) {
        const safeParagraphs = clean.split(/\n+/).map(line => `<p>${escapeHtml(line)}</p>`).join("");
        const block = `<div style="margin:10px 0; padding:10px; border-right:3px solid #2563eb; background:#f8fafc; color:#0f172a;"><strong>${escapeHtml(suggestedTitle || "إضافة من المساعد الذكي")}:</strong>${safeParagraphs}</div>`;
        editor.innerHTML = (editor.innerHTML || "") + block;
        if (typeof updateCurrentNoteContent === "function") {
            updateCurrentNoteContent();
        }
    }
    showToast("تم إرسال النص إلى دفتر الملاحظات 📝");
}

async function runQuickAiNoteTask(promptText, noteTitle, fallbackFn) {
    const thinking = appendAiMessage("ai", '<span style="color:#64748b;">⏳ جاري التحليل بالذكاء الاصطناعي...</span>');
    try {
        if (window.Platform && window.Platform.askAi) {
            const reply = await window.Platform.askAi(promptText, {
                systemInstruction: "أنت المساعد الذكي الرسمي لمنصة «مرساة طالب». أجب بالعربية الواضحة والهادئة والمنظمة."
            });
            if (thinking) thinking.remove();
            const clean = String(reply || "").trim();
            if (clean) {
                const html = window.Platform.markdownToSafeHtml ? window.Platform.markdownToSafeHtml(clean) : escapeHtml(clean);
                appendAiMessage("ai", html, { plainTextForNote: clean, noteTitle });
                return;
            }
        }
    } catch (_) {}
    if (thinking) thinking.remove();
    fallbackFn();
}

function aiSummarizeActiveNote() {
    const note = getActiveNotePlainText();
    if (!note.text) {
        appendAiMessage("ai", "ملاحظتك الحالية فارغة. اكتب بعض المحتوى في دفتر الملاحظات أولاً ثم اطلب تلخيصه.");
        return;
    }
    runQuickAiNoteTask(
        `لخّص الملاحظة التالية بعنوان "${note.title}" في نقاط واضحة ومرتبة:\n\n${note.text.slice(0, 6000)}`,
        "ملخص: " + note.title,
        () => {
            const sentences = note.text.split(/[.!؟\n]+/).map(s => s.trim()).filter(Boolean);
            const summaryText = sentences.slice(0, 4).join(" — ") || note.text.slice(0, 240);
            appendAiMessage("ai", `<strong>ملخص الملاحظة (${escapeHtml(note.title)}):</strong><br>${escapeHtml(summaryText)}`, { plainTextForNote: summaryText, noteTitle: "ملخص: " + note.title });
        }
    );
}

function aiExtractKeyPoints() {
    const note = getActiveNotePlainText();
    if (!note.text) {
        appendAiMessage("ai", "لا توجد نصوص كافية في ملاحظتك الحالية لاستخراج النقاط الرئيسية.");
        return;
    }
    runQuickAiNoteTask(
        `استخرج أهم النقاط والمفاهيم الأساسية من الملاحظة التالية "${note.title}" على شكل قائمة مرقمة:\n\n${note.text.slice(0, 6000)}`,
        "نقاط رئيسية: " + note.title,
        () => {
            const parts = note.text.split(/[.!؟،\n]+/).map(s => s.trim()).filter(s => s.length > 3);
            const points = parts.slice(0, 6);
            const htmlList = points.map(p => `<li>${escapeHtml(p)}</li>`).join("");
            const plainList = points.map((p, i) => `${i + 1}. ${p}`).join("\n");
            appendAiMessage("ai", `<strong>النقاط الرئيسية من (${escapeHtml(note.title)}):</strong><ul style="margin:6px 18px 0 0; line-height:1.7;">${htmlList}</ul>`, { plainTextForNote: plainList, noteTitle: "نقاط رئيسية: " + note.title });
        }
    );
}

function aiGenerateQuizFromNotes() {
    const note = getActiveNotePlainText();
    if (!note.text) {
        appendAiMessage("ai", "أضف محتوى دراسياً في ملاحظتك أولاً حتى أتمكن من توليد أسئلة اختبار منه.");
        return;
    }
    runQuickAiNoteTask(
        `أنشئ اختباراً قصيراً من 4 أسئلة متنوعة (مع تلميحات بدون كشف الحل مباشرة) انطلاقاً من هذه الملاحظة "${note.title}":\n\n${note.text.slice(0, 6000)}`,
        "اختبار: " + note.title,
        () => {
            const keywords = note.text.split(/\s+/).map(w => w.replace(/[^\p{L}\p{N}_-]/gu, "")).filter(w => w.length >= 4);
            const sampleTerm = keywords[0] || note.title;
            const secondTerm = keywords[Math.min(3, keywords.length - 1)] || "الفكرة الأساسية";
            const quizHtml = `<strong>اختبار سريع من (${escapeHtml(note.title)}):</strong><ol style="margin:6px 18px 0 0; line-height:1.8;"><li>اشرح بأسلوبك المقصود بـ <strong>${escapeHtml(sampleTerm)}</strong> وكيف يرتبط بموضوع الملاحظة؟</li><li>ما العلاقة بين <strong>${escapeHtml(sampleTerm)}</strong> و <strong>${escapeHtml(secondTerm)}</strong> في سياق الدرس؟</li><li>اذكر مثالاً تطبيقياً أو عملياً يوضح هذه الفكرة.</li></ol>`;
            const quizPlain = `1. اشرح المقصود بـ ${sampleTerm}.\n2. ما العلاقة بين ${sampleTerm} و ${secondTerm}؟\n3. اذكر مثالاً تطبيقياً.`;
            appendAiMessage("ai", quizHtml, { plainTextForNote: quizPlain, noteTitle: "اختبار: " + note.title });
        }
    );
}

function aiReviewTasksAndGpa() {
    const taskArr = (typeof tasksList !== "undefined" && Array.isArray(tasksList)) ? tasksList : [];
    const totalTasks = taskArr.length;
    const doneTasks = taskArr.filter(t => t.done || t.completed).length;
    const pendingTasks = totalTasks - doneTasks;

    let gpaText = "لم يتم إدخال مواد بعد";
    if (typeof gpaItems !== "undefined" && Array.isArray(gpaItems) && gpaItems.length > 0) {
        let sumWeighted = 0;
        let sumCoeff = 0;
        gpaItems.forEach(item => {
            const g = parseFloat(item.grade) || 0;
            const c = parseFloat(item.coeff) || 1;
            sumWeighted += g * c;
            sumCoeff += c;
        });
        if (sumCoeff > 0) {
            gpaText = `${(sumWeighted / sumCoeff).toFixed(2)} / 20 (${gpaItems.length} مواد)`;
        }
    }

    const pendingTitles = taskArr.filter(t => !(t.done || t.completed)).slice(0, 8).map(t => t.text || t.title || "").filter(Boolean);
    const reportPlain = `تقرير الأداء:\n- المهام المنجزة: ${doneTasks} من ${totalTasks} (متبقي: ${pendingTasks})\n- المعدل التراكمي: ${gpaText}`;

    runQuickAiNoteTask(
        `حلّل وضع الطالب الدراسي التالي وقدّم نصائح عملية قصيرة لترتيب الأولويات:\n- المهام المنجزة: ${doneTasks} من ${totalTasks} (متبقي: ${pendingTasks})\n- أبرز المهام المتبقية: ${pendingTitles.join("، ") || "لا يوجد"}\n- المعدل التراكمي: ${gpaText}`,
        "تحليل المهام والمعدل",
        () => {
            appendAiMessage(
                "ai",
                `<strong>تحليل المهام والمعدل:</strong><br>• المهام المنجزة: <strong>${doneTasks}</strong> من <strong>${totalTasks}</strong> (المتبقي: <strong>${pendingTasks}</strong>)<br>• المعدل التراكمي: <strong>${escapeHtml(gpaText)}</strong>`,
                { plainTextForNote: reportPlain, noteTitle: "تحليل المهام والمعدل" }
            );
        }
    );
}

function evaluateDirectMathExpression(raw) {
    const cleaned = String(raw || "").trim();
    if (!cleaned) return null;
    if (window.math && typeof window.math.evaluate === "function") {
        try {
            const val = window.math.evaluate(cleaned);
            if (typeof val === "number" && Number.isFinite(val)) return val;
            if (val !== undefined && val !== null && typeof val !== "object") return val;
        } catch (_) {}
    }
    const exprMatch = cleaned.match(/^[0-9]+(?:\s*[+\-*/^().%]\s*[0-9]+)+$/);
    if (!exprMatch) return null;
    const jsExpr = exprMatch[0].replace(/\^/g, "**");
    try {
        const res = Function(`"use strict"; return (${jsExpr});`)();
        if (typeof res === "number" && Number.isFinite(res)) return res;
    } catch (_) {}
    return null;
}

function buildLocalKnowledgeReply(prompt, scientificContext = "") {
    const q = String(prompt || "").trim();
    const lower = q.toLowerCase();
    const directMath = evaluateDirectMathExpression(q);

    const matchedFacts = aiCustomFacts.filter(f => {
        const words = f.text.split(/\s+/).filter(w => w.length >= 3);
        return words.some(w => lower.includes(w.toLowerCase()));
    });

    const lines = [];
    if (directMath !== null) {
        lines.push(`ناتج العملية <strong>${escapeHtml(q)}</strong> هو: <strong style="color:#1d845f; font-size:16px;">${escapeHtml(String(directMath))}</strong>.`);
    }
    if (matchedFacts.length) {
        lines.push(`استناداً إلى ما علّمتني إياه سابقاً: <strong>${escapeHtml(matchedFacts[0].text)}</strong>.`);
    }

    if (scientificContext) {
        const sciLines = scientificContext.split("\n").filter(Boolean).map(l => `• ${escapeHtml(l)}`);
        lines.push(`<strong>المعطيات العلمية والمراجع المرتبطة:</strong><br>${sciLines.join("<br>")}`);
    }

    if (!lines.length) {
        lines.push(`بخصوص سؤالك عن "<strong>${escapeHtml(q)}</strong>": يمكنك تقسيم الموضوع إلى مفاهيم أساسية وأمثلة تطبيقية، أو استخدام أزرار التلخيص والاختبار بالأعلى، أو إعطائي معلومة لأحفظها.`);
    }

    if (aiCustomFacts.length > 0 && !matchedFacts.length) {
        lines.push(`<span style="font-size:11px; color:#64748b;">(لدي ${aiCustomFacts.length} معلومة محفوظة في ذاكرتي؛ افتح "ذاكرة AI" لعرضها أو إدارتها).</span>`);
    }

    return lines.join("<br><br>");
}

let aiChatAttachedImages = []; // Array of { mime, data, url, name }

function handleAiChatImagesSelected(event) {
    const files = event && event.target && event.target.files ? Array.from(event.target.files) : [];
    if (!files.length) return;

    files.forEach(file => {
        if (!file.type || !file.type.startsWith("image/")) return;
        const reader = new FileReader();
        reader.onload = function(e) {
            const dataUrl = e.target && e.target.result ? String(e.target.result) : "";
            const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
            if (match) {
                aiChatAttachedImages.push({
                    mime: match[1],
                    data: match[2],
                    url: dataUrl,
                    name: file.name
                });
                renderAiChatPreviews();
            }
        };
        reader.readAsDataURL(file);
    });

    if (event.target) event.target.value = "";
}

function removeAiChatImage(index) {
    if (index >= 0 && index < aiChatAttachedImages.length) {
        aiChatAttachedImages.splice(index, 1);
        renderAiChatPreviews();
    }
}

function renderAiChatPreviews() {
    const container = document.getElementById("aiChatPreviewsContainer");
    if (!container) return;
    if (!aiChatAttachedImages.length) {
        container.classList.add("hidden");
        container.innerHTML = "";
        if (typeof window.syncAiSendButtonState === "function") window.syncAiSendButtonState();
        return;
    }
    container.classList.remove("hidden");
    container.innerHTML = aiChatAttachedImages.map((img, idx) => `
        <div style="position:relative; display:inline-block; width:64px; height:64px; border-radius:6px; overflow:hidden; border:1px solid var(--border); background:#fff;">
            <img src="${img.url}" alt="${escapeHtml(img.name)}" style="width:100%; height:100%; object-fit:cover;">
            <button type="button" onclick="removeAiChatImage(${idx})" style="position:absolute; top:2px; right:2px; background:rgba(239,68,68,0.9); color:#fff; border:none; width:20px; height:20px; border-radius:50%; font-size:10px; cursor:pointer; display:flex; align-items:center; justify-content:center;" title="إزالة الصورة">✕</button>
        </div>
    `).join("");
    if (typeof window.syncAiSendButtonState === "function") window.syncAiSendButtonState();
}

function sendConvertedTextToAiInput() {
    const outArea = document.getElementById("aiConvertedMachineText");
    const input = document.getElementById("aiChatInput");
    const text = outArea ? outArea.value.trim() : "";
    if (!text) {
        showToast("لا يوجد نص محوّل لإرساله إلى سؤال AI");
        return;
    }
    if (input) {
        input.value = text;
        input.focus();
        showToast("تم إرسال النص إلى سؤال AI ✨");
    }
}

async function sendAiMessage() {
    const input = document.getElementById("aiChatInput");
    if (!input) return;
    const text = input.value.trim();
    const hasImages = aiChatAttachedImages.length > 0;
    if (!text && !hasImages) return;

    const currentImages = aiChatAttachedImages.slice();
    input.value = "";
    aiChatAttachedImages = [];
    renderAiChatPreviews();

    let userBubbleHtml = escapeHtml(text || "اشرح هذه الصورة");
    if (currentImages.length) {
        userBubbleHtml += `<div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:6px;">` +
            currentImages.map(img => `<img src="${img.url}" style="max-height:100px; max-width:120px; border-radius:6px; border:1px solid var(--border);">`).join("") +
            `</div>`;
    }
    appendAiMessage("user", userBubbleHtml);

    const learnedFact = !hasImages ? extractAndLearnFactFromUserText(text) : null;
    if (learnedFact) {
        aiConversationHistory.push({ role: "user", content: text });
        aiConversationHistory.push({ role: "assistant", content: `تم حفظ: ${learnedFact}` });
        aiMemoryBank.push({ q: text, a: learnedFact, time: Date.now() });
        saveAiMemory();
        appendAiMessage("ai", `🧠 فهمت وحفظت المعلومة في ذاكرتي: "<strong>${escapeHtml(learnedFact)}</strong>". سأستحضرها عند حاجتك لها.`);
        return;
    }

    const thinkingEl = appendAiMessage("ai", '<span style="color:#64748b;">⏳ جاري التحليل والبحث في المصادر والمعلومات...</span>');

    let replyHtml = "";
    try {
        const payload = {
            prompt: text || "اشرح هذه الصورة",
            taskProfile: "teacher_assistant",
            images: currentImages.map(img => ({ mime: img.mime, data: img.data })),
            history: aiConversationHistory.slice(-8)
        };
        const proxyUrl = (window.Platform && window.Platform.AI_PROXY_URL) || "/api/ai-proxy";
        const headers = (typeof window.getAuthHeaders === "function")
            ? await window.getAuthHeaders({ "Content-Type": "application/json" })
            : { "Content-Type": "application/json" };
        const res = await fetch(proxyUrl, {
            method: "POST",
            headers,
            body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => null);
        if (data && data.ok && data.text) {
            const safeText = String(data.text).trim();
            replyHtml = window.Platform && window.Platform.markdownToSafeHtml 
                ? window.Platform.markdownToSafeHtml(safeText) 
                : escapeHtml(safeText).replace(/\n/g, "<br>");
        } else {
            throw new Error(data && data.error ? data.error : "تعذر استلام رد من الخادم");
        }
    } catch (err) {
        console.warn("[ai-chat-proxy]", err);
        let scientificContext = "";
        if (typeof window.buildScientificAiContext === "function") {
            try { scientificContext = await window.buildScientificAiContext(text || "سؤال"); } catch (_) {}
        }
        replyHtml = buildLocalKnowledgeReply(text || "سؤال مع مرفقات", scientificContext);
    }

    const plainForNote = replyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

    if (thinkingEl) {
        thinkingEl.remove();
    }

    appendAiMessage("ai", replyHtml, {
        plainTextForNote: plainForNote,
        noteTitle: "رد AI: " + (text || "تحليل صور").slice(0, 35)
    });

    aiConversationHistory.push({ role: "user", content: text || "[صورة مرفقة]" });
    aiConversationHistory.push({ role: "assistant", content: plainForNote });
    aiMemoryBank.push({ q: text || "[صورة مرفقة]", a: plainForNote, time: Date.now() });
    saveAiMemory();
}

/* ==================== تحويل صورة خط اليد إلى نص منسّق (OCR) ==================== */

function previewAiHandwritingImage(event) {
    const file = event && event.target && event.target.files ? event.target.files[0] : null;
    const wrap = document.getElementById("aiImagePreviewWrap");
    const img = document.getElementById("aiImagePreviewImg");
    const badge = document.getElementById("ocrStatusBadge");

    if (!file) {
        selectedHandwritingImageDataUrl = "";
        window.__lastOcrUploadedImageUrl = "";
        if (wrap) wrap.classList.add("hidden");
        return;
    }

    const reader = new FileReader();
    reader.onload = function (e) {
        selectedHandwritingImageDataUrl = e.target && e.target.result ? String(e.target.result) : "";
        if (img && selectedHandwritingImageDataUrl) {
            img.src = selectedHandwritingImageDataUrl;
        }
        if (wrap) wrap.classList.remove("hidden");
        if (badge) badge.textContent = "الصورة جاهزة للتحويل (" + file.name + ")";
    };
    reader.readAsDataURL(file);

    if (window.ImageServer && typeof window.ImageServer.uploadFile === "function") {
        window.ImageServer.uploadFile(file, { scope: "ocr", allowFallbackDataUrl: true })
            .then((up) => {
                if (up && up.fromServer && up.fullUrl) {
                    window.__lastOcrUploadedImageUrl = up.fullUrl;
                    if (badge) badge.textContent = "تم حفظ الصورة على الخادم وجاهزة للتحويل (" + file.name + ")";
                }
            })
            .catch(() => {});
    }
}

async function convertHandwritingImageToMachineText() {
    const badge = document.getElementById("ocrStatusBadge");
    const outArea = document.getElementById("aiConvertedMachineText");
    const langSelect = document.getElementById("ocrLangSelect");
    const lang = langSelect ? langSelect.value : "ara+eng";

    if (!selectedHandwritingImageDataUrl) {
        showToast("اختر صورة أولاً ليتم تحويلها 📷");
        if (badge) badge.textContent = "يرجى اختيار صورة أولاً";
        return;
    }

    if (typeof window.Tesseract === "undefined" || typeof window.Tesseract.recognize !== "function") {
        if (badge) badge.textContent = "مكتبة OCR قيد التحميل أو غير متاحة";
        showToast("تعذر تحميل محرك التعرف الضوئي Tesseract.js");
        return;
    }

    if (badge) badge.textContent = "⏳ جاري قراءة النص من الصورة...";
    try {
        const result = await window.Tesseract.recognize(selectedHandwritingImageDataUrl, lang, {
            logger: (m) => {
                if (m && m.status === "recognizing text" && typeof m.progress === "number" && badge) {
                    badge.textContent = `⏳ جاري التحويل: ${Math.round(m.progress * 100)}%`;
                }
            }
        });
        const extracted = (result && result.data && result.data.text) ? result.data.text.trim() : "";
        if (outArea) {
            outArea.value = extracted || "لم يتم العثور على نص واضح في الصورة.";
        }
        if (badge) {
            badge.textContent = extracted ? "✅ تم استخراج النص بنجاح" : "⚠️ لم يظهر نص واضح";
        }
    } catch (err) {
        console.error(err);
        if (badge) badge.textContent = "❌ حدث خطأ أثناء قراءة الصورة";
        showToast("تعذر استخراج النص من الصورة");
    }
}

function sendConvertedTextToNote() {
    const outArea = document.getElementById("aiConvertedMachineText");
    const text = outArea ? outArea.value.trim() : "";
    if (!text) {
        showToast("لا يوجد نص محوّل لإرساله");
        return;
    }
    sendTextToActiveNote(text, "نص مستخرج من صورة");
}

/* ==================== مختبر مكتبات تطوير AI (Brain.js & TensorFlow.js) ==================== */

function updateAiLabLibrariesBadge() {
    const badge = document.getElementById("aiLibsStatusBadge");
    if (!badge) return;
    const hasBrain = typeof window.brain !== "undefined" && typeof window.brain.NeuralNetwork === "function";
    const hasTf = typeof window.tf !== "undefined" && typeof window.tf.sequential === "function";

    if (hasBrain && hasTf) {
        badge.textContent = "Brain.js + TensorFlow.js جاهزان";
        badge.style.color = "#1d845f";
    } else if (hasBrain || hasTf) {
        badge.textContent = hasBrain ? "Brain.js جاهز (جاري تحميل TF)" : "TensorFlow.js جاهز (جاري تحميل Brain)";
        badge.style.color = "#2563eb";
    } else {
        badge.textContent = "بانتظار تحميل المكتبات عند التشغيل";
        badge.style.color = "#8e6703";
    }
}

async function runAiLibraryExperiment() {
    const libSelect = document.getElementById("aiLabLibSelect");
    const inputEl = document.getElementById("aiLabTestInput");
    const outputBox = document.getElementById("aiLabOutputBox");
    if (!libSelect || !outputBox) return;

    updateAiLabLibrariesBadge();
    const chosenLib = libSelect.value;
    const rawNums = (inputEl ? inputEl.value : "1, 0")
        .split(",")
        .map(v => parseFloat(v.trim()))
        .filter(n => !Number.isNaN(n));

    const a = rawNums.length > 0 ? rawNums[0] : 1;
    const b = rawNums.length > 1 ? rawNums[1] : 0;

    outputBox.textContent = "⏳ جاري تدريب النموذج وحساب التنبؤ...";

    if (chosenLib === "brain") {
        if (typeof window.brain === "undefined" || typeof window.brain.NeuralNetwork !== "function") {
            outputBox.textContent = "مكتبة Brain.js غير متاحة حالياً. تأكد من الاتصال بالإنترنت.";
            return;
        }
        try {
            if (!aiLabBrainNet) {
                aiLabBrainNet = new window.brain.NeuralNetwork({ hiddenLayers: [4] });
                aiLabBrainNet.train([
                    { input: [0, 0], output: [0] },
                    { input: [0, 1], output: [1] },
                    { input: [1, 0], output: [1] },
                    { input: [1, 1], output: [0] }
                ], { iterations: 1200 });
            }
            const pred = aiLabBrainNet.run([a, b]);
            const val = Array.isArray(pred) ? pred[0] : (pred && typeof pred[0] === "number" ? pred[0] : 0);
            outputBox.innerHTML = `<strong>🧠 Brain.js (XOR Model):</strong> المدخلات <code>[${a}, ${b}]</code> → التنبؤ: <strong>${Number(val).toFixed(4)}</strong>`;
        } catch (err) {
            outputBox.textContent = "خطأ في تشغيل Brain.js: " + String(err.message || err);
        }
        return;
    }

    if (typeof window.tf === "undefined" || typeof window.tf.sequential !== "function") {
        outputBox.textContent = "مكتبة TensorFlow.js غير متاحة حالياً. تأكد من الاتصال بالإنترنت.";
        return;
    }

    try {
        if (!aiLabTfModel) {
            const model = window.tf.sequential();
            model.add(window.tf.layers.dense({ inputShape: [2], units: 8, activation: "tanh" }));
            model.add(window.tf.layers.dense({ units: 1, activation: "sigmoid" }));
            model.compile({ optimizer: window.tf.train.adam(0.05), loss: "binaryCrossentropy" });

            const xs = window.tf.tensor2d([[0, 0], [0, 1], [1, 0], [1, 1]]);
            const ys = window.tf.tensor2d([[0], [1], [1], [0]]);
            await model.fit(xs, ys, { epochs: 120, verbose: 0 });
            xs.dispose();
            ys.dispose();
            aiLabTfModel = model;
        }

        const predTensor = aiLabTfModel.predict(window.tf.tensor2d([[a, b]]));
        const data = await predTensor.data();
        predTensor.dispose();
        const predictedVal = data && data.length ? Number(data[0]) : 0;
        outputBox.innerHTML = `<strong>⚡ TensorFlow.js (Sequential Model):</strong> المدخلات <code>[${a}, ${b}]</code> → التنبؤ: <strong>${predictedVal.toFixed(4)}</strong>`;
    } catch (err) {
        outputBox.textContent = "خطأ في تشغيل TensorFlow.js: " + String(err.message || err);
    }
}

document.addEventListener("DOMContentLoaded", () => {
    setTimeout(() => {
        updateAiLabLibrariesBadge();
    }, 600);
});
