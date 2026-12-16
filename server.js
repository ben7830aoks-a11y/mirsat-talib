const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const express = require('express');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');
const { GoogleGenAI } = require('@google/genai');
const { initializeApp, getApp, getApps, applicationDefault, cert } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getDatabase } = require('firebase-admin/database');

const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'smart-student-platform-f6eaf';
const FIREBASE_DATABASE_URL = (process.env.FIREBASE_DATABASE_URL || 'https://smart-student-platform-f6eaf-default-rtdb.firebaseio.com').replace(/\/+$/, '');

let firebaseAdminApp = null;
let hasAdminDatabase = false;
function initFirebaseAdmin() {
  const existingApps = getApps();
  if (existingApps.length > 0) {
    firebaseAdminApp = getApp();
    return firebaseAdminApp;
  }
  const rawCred = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (rawCred && rawCred.trim()) {
    try {
      const parsed = rawCred.trim().startsWith('{')
        ? JSON.parse(rawCred)
        : JSON.parse(fs.readFileSync(rawCred.trim(), 'utf8'));
      firebaseAdminApp = initializeApp({
        credential: cert(parsed),
        projectId: parsed.project_id || FIREBASE_PROJECT_ID,
        databaseURL: FIREBASE_DATABASE_URL
      });
      hasAdminDatabase = true;
      return firebaseAdminApp;
    } catch (err) {
      console.error('[firebase-admin] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON:', err && err.message ? err.message : err);
    }
  }
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS && fs.existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS)) {
    try {
      firebaseAdminApp = initializeApp({
        credential: applicationDefault(),
        projectId: FIREBASE_PROJECT_ID,
        databaseURL: FIREBASE_DATABASE_URL
      });
      hasAdminDatabase = true;
      return firebaseAdminApp;
    } catch (err) {
      console.error('[firebase-admin] Failed applicationDefault init:', err && err.message ? err.message : err);
    }
  }
  firebaseAdminApp = initializeApp({
    projectId: FIREBASE_PROJECT_ID,
    databaseURL: FIREBASE_DATABASE_URL
  });
  return firebaseAdminApp;
}
initFirebaseAdmin();

let customTokenVerifier = null;
let customRtdbFetcher = null;

async function verifyFirebaseIdToken(rawToken) {
  const token = String(rawToken || '').trim();
  if (!token || token.length < 20 || token.length > 8192) {
    const err = new Error('Missing or malformed Firebase ID token');
    err.status = 401;
    err.code = 'UNAUTHENTICATED';
    throw err;
  }
  try {
    let decoded;
    if (process.env.NODE_ENV === 'test' && typeof customTokenVerifier === 'function') {
      decoded = await customTokenVerifier(token);
    } else {
      decoded = await getAuth(firebaseAdminApp || initFirebaseAdmin()).verifyIdToken(token);
    }
    if (!decoded || !decoded.uid) {
      throw new Error('Token missing uid');
    }
    return {
      uid: String(decoded.uid),
      email: String(decoded.email || ''),
      name: String(decoded.name || ''),
      isAnonymous: Boolean(decoded.firebase && decoded.firebase.sign_in_provider === 'anonymous'),
      rawToken: token
    };
  } catch (err) {
    const out = new Error('Invalid or expired Firebase ID token');
    out.status = 401;
    out.code = 'INVALID_AUTH_TOKEN';
    out.cause = err;
    throw out;
  }
}

function extractBearerToken(req) {
  const authHeader = req && req.headers && req.headers.authorization;
  if (typeof authHeader !== 'string') return '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

async function fetchRtdbJson(rtdbPath, idToken) {
  const cleanPath = String(rtdbPath || '').replace(/^\/+|\/+$/g, '');
  if (!cleanPath || cleanPath.includes('..')) return null;

  if (process.env.NODE_ENV === 'test' && typeof customRtdbFetcher === 'function') {
    return customRtdbFetcher(cleanPath, idToken);
  }

  if (hasAdminDatabase) {
    try {
      const snap = await getDatabase(firebaseAdminApp || initFirebaseAdmin()).ref(cleanPath).get();
      return snap.exists() ? snap.val() : null;
    } catch (_) {
      return null;
    }
  }

  if (!idToken) return null;
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), 4500);
  try {
    const url = `${FIREBASE_DATABASE_URL}/${cleanPath.split('/').map(encodeURIComponent).join('/')}.json?auth=${encodeURIComponent(idToken)}`;
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch (_) {
    return null;
  } finally {
    clearTimeout(tid);
  }
}

async function fetchAuthoritativeUserProfile(authUser) {
  const uid = authUser && authUser.uid ? String(authUser.uid) : '';
  const fallbackName = (authUser && authUser.name ? authUser.name : 'طالب').slice(0, 40) || 'طالب';
  if (!uid) return { uid: '', name: fallbackName, studentId: '' };

  const userDoc = await fetchRtdbJson(`users/${uid}`, authUser.rawToken);
  if (userDoc && typeof userDoc === 'object') {
    return {
      uid,
      name: String(userDoc.username || userDoc.name || fallbackName).slice(0, 40) || fallbackName,
      studentId: String(userDoc.studentId || '').slice(0, 20)
    };
  }
  const pubDoc = await fetchRtdbJson(`publicProfiles/${uid}`, authUser.rawToken);
  if (pubDoc && typeof pubDoc === 'object') {
    return {
      uid,
      name: String(pubDoc.username || pubDoc.name || fallbackName).slice(0, 40) || fallbackName,
      studentId: String(pubDoc.studentId || '').slice(0, 20)
    };
  }
  return { uid, name: fallbackName, studentId: '' };
}

async function verifyWsRoomAccess(authUser, roomId) {
  if (!authUser || !authUser.uid) {
    return { ok: false, code: 'UNAUTHENTICATED', error: 'يجب توثيق الهوية أولاً قبل الانضمام للغرفة.' };
  }
  const cleanRoom = sanitizeRoomId(roomId);
  if (!cleanRoom) {
    return { ok: false, code: 'INVALID_ROOM', error: 'معرّف الغرفة غير صالح.' };
  }

  // Public study channels remain open to authenticated users.
  if (cleanRoom.startsWith('study:')) {
    return { ok: true, roomId: cleanRoom };
  }

  // Battle arenas are private to players listed in the authoritative RTDB room.
  if (cleanRoom.startsWith('arena:')) {
    const roomCode = cleanRoom.slice('arena:'.length);
    if (!/^[A-Z0-9_-]{3,32}$/.test(roomCode)) {
      return { ok: false, code: 'INVALID_ROOM', error: 'رمز غرفة المعركة غير صالح.' };
    }
    const battle = await fetchRtdbJson(`public/battles/${roomCode}`, authUser.rawToken);
    const isPlayer = Boolean(battle && battle.players && battle.players[authUser.uid]);
    return isPlayer
      ? { ok: true, roomId: cleanRoom }
      : { ok: false, code: 'ROOM_ACCESS_DENIED', error: 'هذه غرفة معركة غير موجودة أو لست من لاعبيها.' };
  }

  // 1-on-1 DM rooms: dm_<uidA>_<uidB>
  if (cleanRoom.startsWith('dm_')) {
    const conv = await fetchRtdbJson(`conversations/${cleanRoom}`, authUser.rawToken);
    if (conv && typeof conv === 'object') {
      const isMember = Boolean((conv.members && conv.members[authUser.uid] === true) || conv.createdBy === authUser.uid);
      return isMember
        ? { ok: true, roomId: cleanRoom }
        : { ok: false, code: 'ROOM_ACCESS_DENIED', error: 'ليست لديك صلاحية الوصول إلى هذه المحادثة الخاصة.' };
    }
    return { ok: false, code: 'ROOM_ACCESS_DENIED', error: 'المحادثة الخاصة غير موجودة أو ليست لديك صلاحية الانضمام إليها.' };
  }

  // Group rooms: verify authoritative membership in RTDB conversations/<roomId>
  const conv = await fetchRtdbJson(`conversations/${cleanRoom}`, authUser.rawToken);
  if (conv && typeof conv === 'object') {
    const isMember = Boolean((conv.members && conv.members[authUser.uid] === true) || conv.createdBy === authUser.uid);
    if (isMember) {
      return { ok: true, roomId: cleanRoom };
    }
  }
  return { ok: false, code: 'ROOM_ACCESS_DENIED', error: 'ليست لديك صلاحية الانضمام إلى هذه الغرفة أو المجموعة.' };
}

function createRateLimiter({ windowMs = 60000, max = 30, code = 'RATE_LIMITED', message = 'تم تجاوز الحد المسموح من الطلبات. حاول بعد قليل.' } = {}) {
  const buckets = new Map();
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, rec] of buckets.entries()) {
      if (now >= rec.resetAt) buckets.delete(key);
    }
  }, Math.max(10000, windowMs));
  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

  return function rateLimitMiddleware(req, res, next) {
    const identity = (req.authUser && req.authUser.uid) || req.ip || 'anon';
    const now = Date.now();
    // Bound memory usage if many distinct IPs/identities hit this process.
    if (buckets.size > 10000) {
      for (const [key, entry] of buckets.entries()) {
        if (now >= entry.resetAt) buckets.delete(key);
      }
      // Keep the limiter bounded even during a burst of unique identities.
      while (buckets.size > 20000) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey === undefined) break;
        buckets.delete(oldestKey);
      }
    }
    let rec = buckets.get(identity);
    if (!rec || now >= rec.resetAt) {
      rec = { count: 0, resetAt: now + windowMs };
      buckets.set(identity, rec);
    }
    rec.count += 1;
    if (rec.count > max) {
      const retrySec = Math.max(1, Math.ceil((rec.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({ ok: false, code, error: message });
    }
    return next();
  };
}

async function requireFirebaseAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({
      ok: false,
      code: 'UNAUTHENTICATED',
      error: 'يرجى تسجيل الدخول لإتمام هذا الطلب.'
    });
  }
  try {
    req.authUser = await verifyFirebaseIdToken(token);
    return next();
  } catch (err) {
    // Log the Firebase verifier's reason on the server only; never expose
    // token contents or internal credential details to the browser.
    console.warn('[auth] Firebase ID token verification failed:', {
      code: String((err && err.code) || 'UNKNOWN'),
      message: String((err && err.cause && err.cause.message) || (err && err.message) || 'unknown').slice(0, 240)
    });
    const reason = String((err && err.cause && err.cause.code) || '');
    const code = reason === 'auth/id-token-expired' ? 'TOKEN_EXPIRED'
      : reason === 'auth/argument-error' ? 'TOKEN_MALFORMED'
      : (err && err.code) || 'INVALID_AUTH_TOKEN';
    return res.status(401).json({
      ok: false,
      code,
      error: code === 'TOKEN_EXPIRED'
        ? 'انتهت جلسة الدخول. حدّث تسجيل الدخول ثم أعد المحاولة.'
        : 'تعذر التحقق من جلسة الدخول. أعد تسجيل الدخول، وإذا تكرر الخطأ فراجع سجل الخادم.'
    });
  }
}

let customBattleDatabase = null;
function getBattleDatabase() {
  if (process.env.NODE_ENV === 'test' && customBattleDatabase) return customBattleDatabase;
  return hasAdminDatabase ? getDatabase(firebaseAdminApp || initFirebaseAdmin()) : null;
}

function getBattleStreakMultiplier(streak) {
  if (!streak || streak <= 1) return 1;
  return Math.min(2, Number((1 + (streak - 1) * 0.2).toFixed(1)));
}

const battleProcessLimiter = createRateLimiter({
  windowMs: 60000,
  max: 120,
  message: 'طلبات اعتماد نتائج المعركة كثيرة جداً. حاول بعد قليل.'
});

const aiRateLimiter = createRateLimiter({ windowMs: 60000, max: 30, message: 'تم تجاوز حد استخدام الذكاء الاصطناعي المؤقت. حاول بعد قليل.' });
const mediaWriteLimiter = createRateLimiter({ windowMs: 60000, max: 40, message: 'تم تجاوز حد رفع الوسائط المؤقت. حاول بعد قليل.' });
const mediaReadLimiter = createRateLimiter({ windowMs: 60000, max: 240, message: 'تم تجاوز حد طلبات الوسائط المؤقت. حاول بعد قليل.' });

const app = express();
const server = http.createServer(app);
const PORT = (process.env.PORT && process.env.PORT !== process.env.NGINX_PORT)
  ? Number(process.env.PORT)
  : (Number(process.env.DEFAULT_APP_PORT) || 3000);
const HOST = '0.0.0.0';

app.set('trust proxy', 1);
app.use(express.json({ limit: '20mb' }));
app.use('/api', (req, res, next) => applyImageCors(req, res, next));

/* ---------- AI Engines: NVIDIA Nemotron 3 Ultra (Primary) + Gemini SDK (Secondary) ---------- */
const AI_HTTP_OPTIONS = {
  headers: { 'User-Agent': 'aistudio-build' }
};

const NVIDIA_ENDPOINT = process.env.NVIDIA_API_ENDPOINT || 'https://integrate.api.nvidia.com/v1/chat/completions';
const NVIDIA_MODEL_ID = process.env.NVIDIA_MODEL || 'nvidia/nemotron-3-ultra-550b-a55b';
const NVIDIA_FALLBACK_MODELS = [
  NVIDIA_MODEL_ID,
  'nvidia/llama-3.1-nemotron-ultra-253b-v1',
  'nvidia/nemotron-3-super-120b-a12b'
].filter((v, i, a) => v && a.indexOf(v) === i);

const NVIDIA_VISION_MODELS = [
  process.env.NVIDIA_VISION_MODEL,
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'nvidia/nemotron-nano-12b-v2-vl',
  'meta/llama-3.2-90b-vision-instruct',
  'meta/llama-3.2-11b-vision-instruct'
].filter((v, i, a) => v && a.indexOf(v) === i);

function getNvidiaApiKey() {
  return (
    process.env.NVIDIA_API_KEY ||
    process.env.VITE_NVIDIA_API_KEY ||
    ''
  ).trim();
}

function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey, httpOptions: AI_HTTP_OPTIONS });
}

function getTtsClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey, apiVersion: 'v1beta', httpOptions: AI_HTTP_OPTIONS });
}

const TASK_PROFILES = {
  teacher_assistant: {
    temperature: 0.5,
    top_p: 0.95,
    max_tokens: 3500,
    deepReasoning: false,
    roleDescription: 'مساعد أكاديمي ومرافق دراسي ذكي للطلاب في الحصص والمذاكرة اليومية، يقدم إجابات تربوية وشروحات سريعة ومبسطة.'
  },
  chat: {
    temperature: 0.5,
    top_p: 0.95,
    max_tokens: 3500,
    deepReasoning: false,
    roleDescription: 'مساعد ذكي للحوار الدراسي المباشر مع الطلاب.'
  },
  grading: {
    temperature: 0.2,
    top_p: 0.90,
    max_tokens: 4096,
    deepReasoning: true,
    roleDescription: 'أستاذ أكاديمي خبير ومصحح دقيق لأوراق الامتحانات والتمارين، يركز على التحليل الرياضي والمنطقي العميق والتصحيح المنصف خطوة بخطوة من 20 درجة.'
  },
  math_science: {
    temperature: 0.2,
    top_p: 0.90,
    max_tokens: 4096,
    deepReasoning: true,
    roleDescription: 'خبير في الاستدلال الرياضي والعلمي والهندسي، يحلل المعادلات والمسائل المعقدة بدقة متناهية.'
  },
  quiz: {
    temperature: 0.2,
    top_p: 0.90,
    max_tokens: 3000,
    deepReasoning: true,
    roleDescription: 'مختص في تصميم اختبارات ومسابقات تعليمية وبطاقات مراجعة بصيغة JSON مهيكلة ومنضبطة.'
  },
  notes: {
    temperature: 0.3,
    top_p: 0.92,
    max_tokens: 3500,
    deepReasoning: false,
    roleDescription: 'مساعد في تلخيص وتنظيم وتوسيع الملاحظات الدراسية وصياغتها بلغة أكاديمية رصينة.'
  }
};

const ARABIC_FIRST_BASE_SYSTEM = `أنت المساعد الذكي الرسمي لمنصة «مرساة طالب» الأكاديمية، وتقدّم دعماً دراسياً واضحاً وهادئاً ومناسباً للطلاب.
التزم دائماً بالقواعد الصارمة التالية:
1. الصياغة باللغة العربية الفصحى المبسطة: يجب أن تكون الإجابات بالعربية الفصحى الواضحة والمنظمة، المناسبة للطلاب، دون خلط لغوي عشوائي.
2. سلامة المعادلات والرموز العلمية: اكتب الرموز والمعادلات الرياضية بصيغ واضحة (مثل LaTeX أو صيغ رياضية منضبطة مثل $f(x)$) مع المحافظة على اتجاه الرموز والمعادلات دون تشويه.
3. المنهجية التربوية خطوة بخطوة: اشرح بأسلوب تفصيلي وسلس يعتمد الترتيب المنطقي والنقاط الواضحة.
4. الأمانة والدقة: لا تختلق إجابات غير مؤكدة، والتزم بالمعطيات بدقة.`;

function buildSystemPrompt(taskProfileKey, customInstruction) {
  const profile = TASK_PROFILES[taskProfileKey] || TASK_PROFILES.teacher_assistant;
  const parts = [
    ARABIC_FIRST_BASE_SYSTEM,
    `طبيعة المهمة الحالية: ${profile.roleDescription}`
  ];
  if (customInstruction && typeof customInstruction === 'string' && customInstruction.trim()) {
    parts.push(`تعليمات إضافية خاصة بالمهمة:\n${customInstruction.trim()}`);
  }
  return parts.join('\n\n');
}

async function callNvidiaSingleModel({ modelId, messages, profile, apiKey, withThinkingKwargs, onChunk }) {
  const payload = {
    model: modelId, messages, temperature: profile.temperature,
    top_p: profile.top_p, max_tokens: profile.max_tokens,
    ...(typeof onChunk === 'function' ? { stream: true } : {})
  };
  if (withThinkingKwargs && typeof profile.deepReasoning === 'boolean') payload.chat_template_kwargs = { enable_thinking: profile.deepReasoning };
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 120000);
  try {
    const response = await fetch(NVIDIA_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}`, 'Accept': typeof onChunk === 'function' ? 'text/event-stream' : 'application/json' },
      body: JSON.stringify(payload), signal: controller.signal
    });
    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      const errObj = new Error(`NVIDIA NIM (${modelId}) returned ${response.status}: ${errBody.slice(0, 300)}`);
      errObj.status = response.status; errObj.isNvidiaError = true; throw errObj;
    }
    let text = '';
    if (typeof onChunk === 'function' && response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let buffer = '';
      const consume = (line) => {
        const lineText = line.trim();
        if (!lineText.startsWith('data:')) return;
        const data = lineText.slice(5).trim();
        if (!data || data === '[DONE]') return;
        let parsed; try { parsed = JSON.parse(data); } catch (_) { return; }
        const delta = parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].delta;
        const piece = String(delta && delta.content || '');
        if (piece) { text += piece; onChunk(piece, text); }
      };
      while (true) {
        const part = await reader.read(); if (part.done) break;
        buffer += decoder.decode(part.value, { stream: true });
        const lines = buffer.split('\n'); buffer = lines.pop() || '';
        for (const line of lines) consume(line);
      }
      buffer += decoder.decode(); if (buffer.trim()) consume(buffer);
    } else {
      const data = await response.json().catch(() => null);
      if (!data || typeof data !== 'object') { const e = new Error('NVIDIA response was not JSON'); e.status = 502; e.code = 'UPSTREAM_NON_JSON'; throw e; }
      text = String(data?.choices?.[0]?.message?.content || '').trim();
    }
    if (!text.trim()) { const e = new Error('NVIDIA returned empty completion text'); e.status = 502; e.code = 'EMPTY_COMPLETION'; throw e; }
    return { text: text.trim(), provider: 'nvidia-nemotron-3-ultra', model: modelId };
  } finally { clearTimeout(timeoutId); }
}
async function callNvidiaNemotron({ prompt, systemPrompt, taskProfile, history, images, apiKey, onChunk }) {
  const profile = TASK_PROFILES[taskProfile] || TASK_PROFILES.teacher_assistant;
  const messages = [];

  if (systemPrompt) {
    messages.push({ role: 'system', content: systemPrompt });
  }

  if (Array.isArray(history)) {
    for (const h of history) {
      if (!h || !h.text) continue;
      messages.push({
        role: h.role === 'model' || h.role === 'assistant' ? 'assistant' : 'user',
        content: String(h.text).slice(0, 3000)
      });
    }
  }

  const hasImages = Array.isArray(images) && images.length > 0;
  let userContent = prompt;
  if (hasImages) {
    userContent = [{ type: 'text', text: prompt }];
    for (const img of images) {
      if (img && img.mime && img.data) {
        userContent.push({
          type: 'image_url',
          image_url: {
            url: `data:${img.mime};base64,${img.data}`
          }
        });
      }
    }
  }

  messages.push({
    role: 'user',
    content: userContent
  });

  const modelCandidates = hasImages ? NVIDIA_VISION_MODELS : NVIDIA_FALLBACK_MODELS;
  let lastErr = null;
  for (const modelId of modelCandidates) {
    try {
      return await callNvidiaSingleModel({
        modelId,
        messages,
        profile,
        apiKey,
        withThinkingKwargs: !hasImages || modelId.startsWith('nvidia/'),
        onChunk
      });
    } catch (err) {
      lastErr = err;
      if (err.status === 401 || err.status === 403) {
        throw err;
      }
      if (err.status === 400 || err.status === 422) {
        try {
          return await callNvidiaSingleModel({
            modelId,
            messages,
            profile,
            apiKey,
            withThinkingKwargs: false,
            onChunk
          });
        } catch (retryErr) {
          lastErr = retryErr;
        }
      }
      if (lastErr && (lastErr.status === 404 || lastErr.status === 400 || lastErr.status === 422 || lastErr.code === 'EMPTY_COMPLETION')) {
        continue;
      }
      throw lastErr;
    }
  }
  throw lastErr || new Error('NVIDIA NIM models unavailable');
}

async function callGeminiFallback({ prompt, systemPrompt, history, images, stream, res }) {
  const ai = getAiClient();
  if (!ai) {
    throw new Error('Neither NVIDIA_API_KEY nor GEMINI_API_KEY is configured on the server.');
  }

  const userParts = [{ text: prompt }];
  if (Array.isArray(images)) {
    for (const img of images) {
      if (img && typeof img.mime === 'string' && typeof img.data === 'string') {
        userParts.push({
          inlineData: {
            mimeType: img.mime,
            data: img.data
          }
        });
      }
    }
  }

  const contents = [];
  if (Array.isArray(history)) {
    for (const turn of history) {
      if (!turn || typeof turn.text !== 'string' || !turn.text.trim()) continue;
      contents.push({
        role: turn.role === 'model' || turn.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: turn.text.slice(0, 3000) }]
      });
    }
  }
  contents.push({ role: 'user', parts: userParts });

  const model = process.env.AI_MODEL || 'gemini-2.5-flash-lite';
  const config = {
    systemInstruction: systemPrompt,
    maxOutputTokens: 2500,
    thinkingConfig: { includeThoughts: false }
  };

  if (stream && res) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const streamResponse = await ai.models.generateContentStream({
      model,
      contents,
      config
    });

    let fullText = '';
    for await (const chunk of streamResponse) {
      const chunkText = chunk.text || '';
      if (chunkText) {
        fullText += chunkText;
        res.write(`data: ${JSON.stringify({ text: chunkText })}\n\n`);
      }
    }
    res.write('data: [DONE]\n\n');
    res.end();
    return { text: fullText, provider: 'gemini-fallback-stream', model };
  }

  const response = await ai.models.generateContent({
    model,
    contents,
    config
  });

  const text = String(response.text || '').trim();
  if (!text) {
    throw new Error('Gemini returned empty completion text');
  }

  return {
    text,
    provider: 'gemini-fallback',
    model
  };
}

function formatAiError(err) {
  const status = Number(err && (err.status || err.statusCode)) || 502;
  const code = String((err && err.code) || '');
  const msg = String((err && err.message) || 'AI request failed');
  if (err && err.name === 'AbortError') {
    return { status: 504, code: 'AI_TIMEOUT', error: 'استغرق محرك الذكاء الاصطناعي وقتاً طويلاً للرد. حاول بسؤال أقصر أو أعد المحاولة.' };
  }
  if (code === 'INVALID_AI_JSON') {
    return { status: 502, code: 'INVALID_AI_JSON', error: 'أعاد محرك التصحيح تنسيقاً غير مكتمل للنتيجة. يرجى المحاولة مرة أخرى.' };
  }
  if (status === 413 || err && err.type === 'entity.too.large') {
    return { status: 413, code: 'PAYLOAD_TOO_LARGE', error: 'حجم صورة الورقة كبير جداً بالنسبة للخادم. يرجى تقليل دقة الصورة والمحاولة مجدداً.' };
  }
  if (/API_KEY_INVALID|invalid api key|incorrect api key/i.test(msg)) {
    return { status: 401, code: 'INVALID_API_KEY', error: 'مفتاح الذكاء الاصطناعي غير صالح أو مرفوض. تحقق من الإعدادات.' };
  }
  if (status === 400 || status === 422) {
    return { status: 400, code: 'BAD_AI_REQUEST', error: 'تعذر قبول صيغة الطلب أو الصورة لدى نموذج الذكاء الاصطناعي. تحقق من صيغة البيانات أو جرّب صورة أوضح.' };
  }
  if (status === 401 || status === 403 || /PERMISSION_DENIED/i.test(msg)) {
    return { status: 403, code: 'INVALID_API_KEY', error: 'تم رفض الصلاحية لمفتاح الذكاء الاصطناعي. تحقق من صحة المفتاح في الإعدادات.' };
  }
  if (status === 404) {
    return { status: 502, code: 'MODEL_NOT_FOUND', error: 'معرّف نموذج الذكاء الاصطناعي غير متوفر حالياً على المزود. تحقق من إعدادات النموذج.' };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
    return { status: 429, code: 'RATE_LIMITED', error: 'تم تجاوز حد الاستخدام المؤقت للذكاء الاصطناعي. حاول بعد قليل.' };
  }
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network/i.test(msg)) {
    return { status: 502, code: 'UPSTREAM_UNREACHABLE', error: 'تعذر الوصول إلى خادم الذكاء الاصطناعي الخارجي حالياً.' };
  }
  return { status: status >= 400 && status < 600 ? status : 502, code: code || 'AI_UPSTREAM_ERROR', error: 'تعذر إتمام طلب الذكاء الاصطناعي حالياً.' };
}

// Lightweight status check for AI availability (never leaks keys)
app.get('/api/ai-status', (req, res) => {
  const hasNvidia = Boolean(getNvidiaApiKey());
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  res.json({
    ok: true,
    configured: hasNvidia || hasGemini,
    hasNvidia,
    hasGemini,
    primary: 'nvidia-nemotron-3-ultra',
    model: NVIDIA_MODEL_ID
  });
});

// Unified AI generation endpoint (NVIDIA Nemotron 3 Ultra primary with Gemini fallback)
app.post('/api/ai-proxy', requireFirebaseAuth, aiRateLimiter, async (req, res) => {
  const prompt = String((req.body && req.body.prompt) || '').slice(0, 16000).trim();
  if (!prompt) {
    return res.status(400).json({ error: 'الرجاء إدخال نص السؤال أو الملاحظة' });
  }

  const taskProfile = String((req.body && req.body.taskProfile) || 'teacher_assistant').trim();
  const customInstruction = req.body && typeof req.body.systemInstruction === 'string'
    ? req.body.systemInstruction.slice(0, 3000)
    : undefined;

  const systemPrompt = buildSystemPrompt(taskProfile, customInstruction);
  const images = Array.isArray(req.body && req.body.images) ? req.body.images.slice(0, 4) : [];
  const history = Array.isArray(req.body && req.body.history) ? req.body.history.slice(-12) : [];
  const nvidiaKey = getNvidiaApiKey();
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY);
  const isStreamingRequested = String(req.headers.accept || '').includes('text/event-stream');
  let nvidiaStreamStarted = false;
  let streamHeartbeat = null;
  const startStreamKeepAlive = () => {
    if (!isStreamingRequested || streamHeartbeat) return;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    res.write(': connected\n\n');
    streamHeartbeat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) res.write(': keep-alive\n\n');
    }, 15000);
    const stopHeartbeat = () => {
      if (streamHeartbeat) { clearInterval(streamHeartbeat); streamHeartbeat = null; }
    };
    res.once('close', stopHeartbeat);
    res.once('finish', stopHeartbeat);
  };
  const sendNvidiaChunk = isStreamingRequested ? (chunkText) => {
    if (!nvidiaStreamStarted) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      nvidiaStreamStarted = true;
    }
    res.write(`data: ${JSON.stringify({ text: chunkText })}\n\n`);
  } : undefined;

  if (!nvidiaKey && !geminiConfigured) {
    console.warn('[ai-service] Neither NVIDIA_API_KEY nor GEMINI_API_KEY is configured on the server.');
    return res.status(503).json({
      code: 'MISSING_API_KEY',
      error: 'محرك الذكاء الاصطناعي غير مفعّل حالياً على الخادم. يرجى إضافة مفتاح NVIDIA_API_KEY أو GEMINI_API_KEY في متغيرات البيئة (Secrets).'
    });
  }

  if (isStreamingRequested) startStreamKeepAlive();

  // 1. Primary Engine: NVIDIA Nemotron 3 Ultra
  let nvidiaErr = null;
  if (nvidiaKey) {
    try {
      const result = await callNvidiaNemotron({
        prompt,
        systemPrompt,
        taskProfile,
        history,
        images,
        apiKey: nvidiaKey,
        onChunk: sendNvidiaChunk
      });
      if (isStreamingRequested) {
        res.write('data: [DONE]\n\n');
        return res.end();
      }
      return res.json({
        ok: true,
        text: result.text,
        provider: result.provider,
        model: result.model,
        taskProfile
      });
    } catch (err) {
      if (nvidiaStreamStarted) {
        try { res.write(`data: ${JSON.stringify({ error: 'تعذر إكمال البث من نموذج الذكاء الاصطناعي.' })}\n\n`); res.end(); } catch (_) {}
        return;
      }
      nvidiaErr = err;
      console.warn('[ai-service: nvidia-fallback]', err && err.message ? err.message : err);
      if ((err.status === 401 || err.status === 403) && !geminiConfigured) {
        return res.status(401).json({
          code: 'INVALID_API_KEY',
          error: 'مفتاح NVIDIA API غير صالح أو غير مصرح به. يرجى التحقق من المفتاح في الإعدادات.'
        });
      }
    }
  } else {
    console.info('[ai-service] NVIDIA_API_KEY not configured, falling back to secondary Gemini model.');
  }

  // 2. Secondary Engine: Gemini Fallback (only when GEMINI_API_KEY is configured)
  if (geminiConfigured) {
    try {
      const result = await callGeminiFallback({
        prompt,
        systemPrompt,
        history,
        images,
        stream: isStreamingRequested,
        res: isStreamingRequested ? res : undefined
      });
      if (isStreamingRequested) return;
      return res.json({
        ok: true,
        text: result.text,
        provider: result.provider,
        model: result.model,
        taskProfile,
        notice: !nvidiaKey ? 'يعمل بالمزود الاحتياطي (NVIDIA_API_KEY غير مضبوط)' : 'تم الانتقال تلقائياً للمزود الاحتياطي'
      });
    } catch (fallbackErr) {
      if (isStreamingRequested) {
        try { res.write(`data: ${JSON.stringify({ error: fallbackErr.message || 'Stream error' })}\n\n`); res.end(); } catch (_) {}
        return;
      }
      console.warn('[ai-service: all providers failed]', fallbackErr && fallbackErr.message ? fallbackErr.message : fallbackErr);
      const formatted = formatAiError(fallbackErr);
      return res.status(formatted.status).json({
        code: formatted.code,
        error: formatted.error || 'تعذر إتمام طلب الذكاء الاصطناعي حالياً من المزودين.'
      });
    }
  }

  if (streamHeartbeat) { clearInterval(streamHeartbeat); streamHeartbeat = null; }
  if (isStreamingRequested) {
    try { res.write(`data: ${JSON.stringify({ error: (formatAiError(nvidiaErr).error || 'تعذر إتمام طلب الذكاء الاصطناعي.') })}\n\n`); res.end(); } catch (_) {}
    return;
  }
  const formattedNvidia = formatAiError(nvidiaErr);
  return res.status(formattedNvidia.status).json({
    code: formattedNvidia.code,
    error: formattedNvidia.error
  });
});

// Dedicated AI exam & test paper grading with error breakdown and visual coordinates
app.post('/api/ai-grade-paper', requireFirebaseAuth, aiRateLimiter, async (req, res) => {
  const rawImages = Array.isArray(req.body && req.body.images)
    ? req.body.images
    : (req.body && req.body.image ? [req.body.image] : []);

  const imageParts = [];
  for (const it of rawImages) {
    if (!it) continue;
    let mime = '';
    let data = '';

    if (typeof it === 'string' && it.startsWith('data:image/')) {
      const match = it.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        mime = match[1];
        data = match[2];
      }
    } else if (typeof it === 'object' && it.mime && it.data) {
      mime = String(it.mime).toLowerCase().split(';')[0].trim();
      data = String(it.data).replace(/^data:[^;]+;base64,/, '').trim();
    } else if (typeof it === 'string' && (it.startsWith('/api/images/') || it.startsWith('/api/chat-images/'))) {
      const imgId = path.basename(it);
      const stored = readStoredImage(imgId);
      if (stored && stored.buffer) {
        if (stored.ownerUid && stored.ownerUid !== req.authUser.uid && isPrivateMediaScope(stored.scope)) {
          return res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'لا تملك صلاحية استخدام هذه الصورة.' });
        }
        mime = stored.mime;
        data = stored.buffer.toString('base64');
      }
    }

    if (mime && data && /^image\/(png|jpeg|jpg|webp)$/i.test(mime)) {
      imageParts.push({
        inlineData: {
          mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime,
          data
        }
      });
    }
  }

  if (imageParts.length === 0) {
    return res.status(400).json({ error: 'يرجى تقديم صورة ورقة الامتحان بصيغة صحيحة (JPG, PNG, WEBP)' });
  }

  const exerciseTitle = String((req.body && req.body.exerciseTitle) || 'امتحان / تمرين جامعي').slice(0, 150).trim();
  const exercisePrompt = String((req.body && req.body.exercisePrompt) || '').slice(0, 2000).trim();
  const referenceSolution = String((req.body && req.body.referenceSolution) || '').slice(0, 2000).trim();
  const studentName = String((req.body && req.body.studentName) || 'طالب').slice(0, 50).trim();
  const teacherId = String((req.body && req.body.teacherId) || '').slice(0, 30).trim();

  const promptText = `أنت أستاذ أكاديمي خبير ومصحح دقيق لأوراق الامتحانات والتمارين الجامعية في الجزائر.
مهمتك: فحص صورة ورقة إجابة الطالب المرفقة بخط اليد وتحليل كل خطوة وحساب بدقة متناهية، ثم تقييمها من 20 درجة، وتحديد الأخطاء ونقاط القوة مع إحداثيات كل موضع على الورقة.

بيانات الامتحان/التمرين:
- عنوان التمرين: ${exerciseTitle}
${exercisePrompt ? '- نص التمرين المطلوب: ' + exercisePrompt : ''}
${referenceSolution ? '- الحل المرجعي للأستاذ: ' + referenceSolution : ''}
- اسم الطالب: ${studentName}
${teacherId ? '- معرّف الأستاذ المصحح: ' + teacherId : ''}

المطلوب: أخرج كائن JSON بالصيغة التالية تماماً دون أي نص إضافي:
{
  "grade": 15.5,
  "maxGrade": 20,
  "summary": "ملاحظات وتوجيهات عامة وشاملة للطالب تبين مستواه العام أين أجاد وأين قصر.",
  "mistakes": [
    {
      "itemNumber": "1",
      "title": "عنوان موجز للخطأ (مثال: خطأ في إشارة النقل أو قانون غير مكتمل)",
      "mistake": "شرح دقيق لما كتبه الطالب في الورقة ولماذا يعتبر خاطئاً",
      "correction": "الصيغة والخطوة الرياضية أو المنطقية الصحيحة الواجب كتابتها",
      "penalty": 1.5,
      "box_2d": [ymin, xmin, ymax, xmax]
    }
  ],
  "annotations": [
    {
      "type": "wrong",
      "label": "❌ خطأ في الإشارة (-1.5)",
      "comment": "خطوة خاطئة",
      "box_2d": [ymin, xmin, ymax, xmax]
    },
    {
      "type": "check",
      "label": "✅ تبسيط صحيح",
      "comment": "صحيح",
      "box_2d": [ymin, xmin, ymax, xmax]
    }
  ]
}

قواعد مهمة جداً:
1. box_2d عبارة عن [ymin, xmin, ymax, xmax] بأعداد صحيحة مقيسة من 0 إلى 1000 تمثل موقع الخطوة أو الخطأ على ورقة الطالب.
2. قيّم بإنصاف ومنهجية أكاديمية واضحة من 20 (يمكن أن تحوي فواصل مثل 14.5، 17.25، 18.75).
3. إذا كان الحل ممتازاً وبدون أي أخطاء، امنح 20 واجعل mistakes فارغة وضع إشارات صح في annotations.
4. أجب بكائن JSON صالح ومباشر.`;

  const nvidiaKey = getNvidiaApiKey();
  const ai = getAiClient();
  if (!nvidiaKey && !ai) {
    return res.status(503).json({
      ok: false,
      code: 'MISSING_API_KEY',
      error: 'لم يتم العثور على مفتاح NVIDIA_API_KEY أو GEMINI_API_KEY على الخادم.'
    });
  }

  const { extractAiJsonObject, normalizeAiGradingResult } = require('./exams-utils.js');

  // 1. Primary Engine: NVIDIA Nemotron 3 Ultra for Exercise Grading
  if (nvidiaKey) {
    try {
      const imagesForNvidia = imageParts.map(p => ({
        mime: p.inlineData.mimeType,
        data: p.inlineData.data
      }));
      const nResult = await callNvidiaNemotron({
        prompt: promptText,
        systemPrompt: buildSystemPrompt('grading', 'أعد كائن JSON خالص وصحيح فقط وفق الحقول والمواصفات المحددة بدون أي نص خارجي.'),
        taskProfile: 'grading',
        images: imagesForNvidia,
        apiKey: nvidiaKey
      });

      let parsed = extractAiJsonObject(nResult.text);
      let usedModel = nResult.model || NVIDIA_MODEL_ID;
      if (!parsed && nResult.text) {
        // Two-stage rescue: let Nemotron 3 Ultra text reasoning structure the vision observation into grading JSON
        const structuredRetry = await callNvidiaNemotron({
          prompt: `حوّل تحليل ورقة الطالب التالي إلى كائن JSON صالح تماماً للتصحيح:\n\n${String(nResult.text).slice(0, 8000)}\n\n${promptText}`,
          systemPrompt: buildSystemPrompt('grading', 'أعد كائن JSON خالص وصحيح فقط وفق الحقول والمواصفات المحددة بدون أي نص خارجي.'),
          taskProfile: 'grading',
          images: [],
          apiKey: nvidiaKey
        });
        parsed = extractAiJsonObject(structuredRetry.text);
        usedModel = structuredRetry.model || usedModel;
      }
      if (!parsed) {
        const jsonErr = new Error('NVIDIA Nemotron returned invalid grading JSON');
        jsonErr.status = 502;
        jsonErr.code = 'INVALID_AI_JSON';
        throw jsonErr;
      }

      const result = normalizeAiGradingResult(parsed);
      return res.json({ ok: true, provider: 'nvidia-nemotron-3-ultra', model: usedModel, ...result });
    } catch (nvidiaErr) {
      console.warn('[ai-grade-paper: nvidia-fallback]', nvidiaErr && nvidiaErr.message ? nvidiaErr.message : nvidiaErr);
      if (!ai) {
        const formattedNvidia = formatAiError(nvidiaErr);
        return res.status(formattedNvidia.status).json({
          ok: false,
          code: formattedNvidia.code,
          error: formattedNvidia.error || 'تعذر تصحيح الورقة عبر NVIDIA Nemotron 3 Ultra، والمزود الاحتياطي غير متاح.'
        });
      }
    }
  }

  // 2. Secondary Engine: Gemini Fallback
  const contents = [
    {
      role: 'user',
      parts: [
        ...imageParts,
        { text: promptText }
      ]
    }
  ];

  const model = process.env.AI_MODEL || 'gemini-4-hydrogen';
  try {
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        responseMimeType: 'application/json'
      }
    });

    const parsed = extractAiJsonObject(response.text);
    if (!parsed) {
      const jsonErr = new Error('Gemini fallback returned invalid grading JSON');
      jsonErr.status = 502;
      jsonErr.code = 'INVALID_AI_JSON';
      throw jsonErr;
    }

    const result = normalizeAiGradingResult(parsed);
    return res.json({ ok: true, provider: 'gemini-fallback', ...result });
  } catch (err) {
    console.error('[ai-grade-paper]', err && err.message ? err.message : err);
    const formatted = formatAiError(err);
    return res.status(formatted.status).json({
      ok: false,
      code: formatted.code,
      error: formatted.error
    });
  }
});

// AI Video Project Enhancement endpoint powered by NVIDIA NIM (Nemotron)
app.post('/api/ai-video-assist', requireFirebaseAuth, aiRateLimiter, async (req, res) => {
  const { generateHeuristicVideoAssistance, normalizeVideoAssistResult } = require('./img2vid-utils.js');
  const { extractAiJsonObject } = require('./exams-utils.js');

  const currentTitle = String((req.body && req.body.title) || '').slice(0, 150).trim();
  const userPrompt = String((req.body && req.body.userPrompt) || '').slice(0, 500).trim();
  const rawSlides = Array.isArray(req.body && req.body.slides) ? req.body.slides.slice(0, 30) : [];
  const currentMotion = String((req.body && req.body.currentMotion) || 'zoomIn').trim();
  const currentTransition = String((req.body && req.body.currentTransition) || 'crossfade').trim();
  const currentRatio = String((req.body && req.body.currentRatio) || '16:9').trim();
  const currentDuration = parseFloat(req.body && req.body.currentDuration) || 2.5;

  const slidesMeta = rawSlides.map((s, idx) => ({
    index: idx + 1,
    name: String((s && s.name) || `شريحة ${idx + 1}`).slice(0, 80),
    currentCaption: String((s && s.caption) || '').slice(0, 100)
  }));

  const fallbackResult = generateHeuristicVideoAssistance({
    title: currentTitle,
    userPrompt,
    slides: slidesMeta,
    currentMotion,
    currentTransition,
    currentDuration
  });

  const nvidiaKey = getNvidiaApiKey();
  const ai = getAiClient();

  if (!nvidiaKey && !ai) {
    return res.json({
      ok: true,
      provider: 'heuristic-local',
      model: 'local-smart-rule',
      notice: 'يعمل بالنظام الذكي المحلي (لم يتم ضبط مفتاح خارجي)',
      ...fallbackResult
    });
  }

  const promptText = `أنت مخرج ومحرر وسائط تعليمية أكاديمية ذكي لمنصة «مرساة طالب»، وتعمل بمحرك NVIDIA NIM (Nemotron).
مهمتك تحسين إخراج وتنسيق مشروع الفيديو التقديمي القائم على الصور المعطاة:
بيانات المشروع:
- عنوان المشروع الحالي: ${currentTitle || 'مشروع غير معنون'}
${userPrompt ? `- توجيه وتفضيلات الطالب: ${userPrompt}` : ''}
- الحركة الحالية: ${currentMotion}
- نمط الانتقال: ${currentTransition}
- نسبة العرض: ${currentRatio}
- المدة الحالية للشريحة: ${currentDuration} ثانية
- عدد الشرائح: ${slidesMeta.length}
- أسماء الشرائح وتعليقاتها:
${slidesMeta.map(s => `  ${s.index}. [${s.name}]: ${s.currentCaption || 'بدون تعليق'}`).join('\n')}

المطلوب:
1. صياغة عنوان أكاديمي جذاب وموجز للمشروع (title).
2. نص شريحة افتتاحية موجز (introTitle) لا يتجاوز 50 حرفاً.
3. اقتراح تعليق دقيق وموجز (slideCaptions) لكل شريحة من الشرائح المعطاة بحيث يكون مناسباً لمحتواها وتسلسل العرض (لا يتجاوز 60 حرفاً لكل شريحة بالعربية الفصحى).
4. اقتراح أفضل حركة مناسبة (recommendedMotion) من بين: ["zoomIn", "zoomOut", "kenBurns", "panRight", "panLeft", "none"].
5. اقتراح أفضل نمط انتقال (recommendedTransition) من بين: ["crossfade", "slideLeft", "slideUp", "zoomThrough", "fadeBlack", "none"].
6. اقتراح مدة مناسبة لكل شريحة بالثواني (recommendedDuration) بين 2.0 و 4.0 ثوانٍ.
7. تقديم ملخص سريع لما تم تحسينه في جملة واحدة (summary).

أجب بكائن JSON صالح خالص فقط بالصيغة التالية دون أي نص إضافي:
{
  "title": "عنوان المشروع المحسن",
  "introTitle": "عنوان شريحة المقدمة",
  "recommendedMotion": "kenBurns",
  "recommendedTransition": "crossfade",
  "recommendedDuration": 2.5,
  "slideCaptions": [
    "تعليق الشريحة 1",
    "تعليق الشريحة 2"
  ],
  "summary": "تم تحسين العناوين وتنسيق الانتقالات والحركات لتناسب العرض الأكاديمي."
}`;

  // 1. Primary Engine: NVIDIA Nemotron
  if (nvidiaKey) {
    try {
      const nResult = await callNvidiaNemotron({
        prompt: promptText,
        systemPrompt: 'أنت مخرج وسائط أكاديمية ذكي. أجب دائماً بصيغة JSON خالصة وصحيحة فقط وفق المعطيات.',
        taskProfile: 'teacher_assistant',
        apiKey: nvidiaKey
      });
      const parsed = extractAiJsonObject(nResult.text);
      if (parsed && typeof parsed === 'object') {
        const normalized = normalizeVideoAssistResult(parsed, fallbackResult, slidesMeta.length);
        return res.json({
          ok: true,
          provider: 'nvidia-nemotron',
          model: nResult.model || NVIDIA_MODEL_ID,
          ...normalized
        });
      }
    } catch (nvidiaErr) {
      console.warn('[ai-video-assist: nvidia-fallback]', nvidiaErr && nvidiaErr.message ? nvidiaErr.message : nvidiaErr);
    }
  }

  // 2. Secondary Engine: Gemini Fallback
  if (ai) {
    try {
      const response = await ai.models.generateContent({
        model: process.env.AI_MODEL || 'gemini-4-hydrogen',
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        config: { responseMimeType: 'application/json' }
      });
      const parsed = extractAiJsonObject(response.text);
      if (parsed && typeof parsed === 'object') {
        const normalized = normalizeVideoAssistResult(parsed, fallbackResult, slidesMeta.length);
        return res.json({
          ok: true,
          provider: 'gemini-fallback',
          model: process.env.AI_MODEL || 'gemini-4-hydrogen',
          ...normalized
        });
      }
    } catch (geminiErr) {
      console.warn('[ai-video-assist: gemini-fallback]', geminiErr && geminiErr.message ? geminiErr.message : geminiErr);
    }
  }

  // 3. Fallback to smart heuristic if external providers failed
  return res.json({
    ok: true,
    provider: 'smart-heuristic-fallback',
    model: 'heuristic-engine',
    notice: 'تم تطبيق التنسيق الذكي المحلي',
    ...fallbackResult
  });
});

/* ---------- Bounded in-memory voice notes store ---------- */
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/webm;codecs=opus',
  'audio/ogg',
  'audio/ogg;codecs=opus',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav'
]);
const MAX_VOICE_NOTE_BYTES = 2 * 1024 * 1024;
const MAX_STORED_CLIPS = 150;
const voiceNotesStore = new Map(); // id -> { buffer, mime, durationSec, ownerUid, createdAt }
const VOICE_ID_RE = /^[a-zA-Z0-9_-]{8,40}$/;

function saveVoiceClip(buffer, mime, durationSec, ownerUid, roomId) {
  const id = 'vn_' + crypto.randomBytes(8).toString('hex');
  if (voiceNotesStore.size >= MAX_STORED_CLIPS) {
    const oldestKey = voiceNotesStore.keys().next().value;
    if (oldestKey) voiceNotesStore.delete(oldestKey);
  }
  voiceNotesStore.set(id, {
    buffer, mime, durationSec, ownerUid: String(ownerUid || ''),
    roomId: String(roomId || ''), createdAt: Date.now()
  });
  return id;
}

async function verifyVoiceNoteAccess(authUser, clip, requestedRoomId) {
  const roomId = String(requestedRoomId || '').trim();
  if (!roomId || !clip || !clip.roomId || roomId !== clip.roomId) {
    return { ok: false, code: 'VOICE_NOTE_CONTEXT_MISMATCH', error: 'سياق المحادثة غير مطابق للتسجيل الصوتي.' };
  }
  const access = await verifyWsRoomAccess(authUser, roomId);
  return access.ok
    ? { ok: true, roomId: access.roomId }
    : { ok: false, code: access.code || 'VOICE_NOTE_FORBIDDEN', error: access.error || 'ليست لديك صلاحية الوصول إلى هذا التسجيل.' };
}

app.post('/api/voice-notes', requireFirebaseAuth, mediaWriteLimiter, async (req, res) => {
  const rawMime = String((req.body && req.body.mime) || 'audio/webm').toLowerCase().trim();
  const baseMime = rawMime.split(';')[0].trim();
  if (!ALLOWED_AUDIO_MIMES.has(rawMime) && !ALLOWED_AUDIO_MIMES.has(baseMime)) {
    return res.status(400).json({ error: 'Unsupported audio mime type' });
  }
  const dataBase64 = String((req.body && req.body.dataBase64) || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!dataBase64) {
    return res.status(400).json({ error: 'Empty audio data' });
  }
  const buffer = Buffer.from(dataBase64, 'base64');
  if (!buffer.length || buffer.length > MAX_VOICE_NOTE_BYTES) {
    return res.status(413).json({ error: 'Audio clip too large or empty' });
  }
  const durationSec = Math.max(1, Math.min(300, Math.round(Number(req.body && req.body.durationSec) || 1)));
  const roomId = String((req.body && req.body.roomId) || '').trim();
  const roomAccess = await verifyWsRoomAccess(req.authUser, roomId);
  if (!roomAccess.ok || roomAccess.roomId !== roomId) {
    return res.status(403).json({ ok: false, code: roomAccess.code || 'ROOM_ACCESS_DENIED', error: roomAccess.error || 'يجب أن تكون عضواً في المحادثة لإرسال تسجيل صوتي.' });
  }
  const id = saveVoiceClip(buffer, baseMime, durationSec, req.authUser.uid, roomId);
  return res.json({ id, url: '/api/voice-notes/' + id, durationSec, ownerUid: req.authUser.uid });
});

app.get('/api/voice-notes/:id', requireFirebaseAuth, mediaReadLimiter, async (req, res) => {
  const id = String(req.params.id || '');
  if (!VOICE_ID_RE.test(id)) {
    return res.status(400).json({ error: 'Invalid voice note ID' });
  }
  const clip = voiceNotesStore.get(id);
  if (!clip) {
    return res.status(404).json({ error: 'Voice note not found or expired' });
  }
  const access = await verifyVoiceNoteAccess(req.authUser, clip, req.query && req.query.roomId);
  if (!access.ok) {
    return res.status(403).json({ ok: false, code: access.code, error: access.error });
  }
  res.setHeader('Content-Type', clip.mime);
  res.setHeader('Content-Length', String(clip.buffer.length));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Pragma', 'no-cache');
  return res.send(clip.buffer);
});

app.delete('/api/voice-notes/:id', requireFirebaseAuth, (req, res) => {
  const id = String(req.params.id || '');
  if (!VOICE_ID_RE.test(id)) {
    return res.status(400).json({ error: 'Invalid voice note ID' });
  }
  const clip = voiceNotesStore.get(id);
  if (!clip) {
    return res.status(404).json({ error: 'Voice note not found' });
  }
  if (!clip.ownerUid || clip.ownerUid !== req.authUser.uid) {
    return res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'لا تملك صلاحية حذف هذا التسجيل.' });
  }
  voiceNotesStore.delete(id);
  return res.json({ ok: true, id });
});

/* ---------- Persistent disk-backed instant image upload server ---------- */
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif'
};
const EXT_TO_MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif'
};
const MAX_CHAT_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_PERSISTED_IMAGES = 1000;
const MAX_HOT_CACHE_IMAGES = 250;
const IMG_ID_RE = /^(im|img)_[a-zA-Z0-9_-]{8,40}$/;

const IMAGE_STORE_DIR = path.resolve(
  process.env.IMAGE_STORE_DIR || path.join(os.tmpdir(), 'ssp-image-store')
);
try {
  fs.mkdirSync(IMAGE_STORE_DIR, { recursive: true });
} catch (err) {
  console.error('[image-server] mkdir failed:', err && err.message ? err.message : err);
}
if (process.env.NODE_ENV === 'production' && !process.env.IMAGE_STORE_DIR) {
  console.warn('[image-server] IMAGE_STORE_DIR is not configured; uploads use ephemeral OS temp storage and may be lost after restart/redeploy. Configure a persistent disk or external object storage.');
}

const PRIVATE_MEDIA_SCOPES = new Set(['notes', 'ocr', 'private', 'personal']);
function isPrivateMediaScope(scope) {
  return PRIVATE_MEDIA_SCOPES.has(String(scope || '').trim().toLowerCase());
}

const imageHotCache = new Map(); // id -> { buffer, mime, scope, ownerUid, createdAt, ext, size }
const imageIndex = new Map(); // id -> { mime, scope, ownerUid, createdAt, ext, size, fileName }

function safeImageStorePath(fileName) {
  const cleanName = path.basename(String(fileName || ''));
  const resolved = path.resolve(IMAGE_STORE_DIR, cleanName);
  if (!resolved.startsWith(IMAGE_STORE_DIR + path.sep)) {
    throw new Error('Invalid storage path');
  }
  return resolved;
}

function hydrateImageIndexFromDisk() {
  try {
    const entries = fs.readdirSync(IMAGE_STORE_DIR);
    const recovered = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue;
      const id = entry.slice(0, -5);
      if (!IMG_ID_RE.test(id)) continue;
      try {
        const metaRaw = fs.readFileSync(safeImageStorePath(entry), 'utf8');
        const meta = JSON.parse(metaRaw);
        if (!meta || !ALLOWED_IMAGE_MIMES.has(meta.mime) || !meta.fileName) continue;
        const binPath = safeImageStorePath(meta.fileName);
        if (!fs.existsSync(binPath)) continue;
        recovered.push({
          id,
          mime: meta.mime,
          scope: String(meta.scope || 'general'),
          ownerUid: String(meta.ownerUid || ''),
          createdAt: Number(meta.createdAt) || 0,
          ext: meta.ext || MIME_TO_EXT[meta.mime] || 'jpg',
          size: Number(meta.size) || 0,
          fileName: path.basename(meta.fileName)
        });
      } catch (_) {}
    }
    recovered.sort((a, b) => a.createdAt - b.createdAt);
    for (const rec of recovered.slice(-MAX_PERSISTED_IMAGES)) {
      imageIndex.set(rec.id, rec);
    }
  } catch (err) {
    console.error('[image-server] index load failed:', err && err.message ? err.message : err);
  }
}
hydrateImageIndexFromDisk();

function verifyImageMagicBytes(buf, mime) {
  if (!buf || buf.length < 12) return false;
  if (mime === 'image/png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/gif') {
    const hdr = buf.slice(0, 6).toString('ascii');
    return hdr === 'GIF87a' || hdr === 'GIF89a';
  }
  if (mime === 'image/webp') {
    return buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

function isAllowedImageOrigin(originHeader) {
  if (!originHeader) return false;
  try {
    const u = new URL(originHeader);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const origin = u.origin;
    const hostname = u.hostname.toLowerCase();

    // Keep local development available without trusting every hosted subdomain.
    if (hostname === 'localhost' || hostname === '127.0.0.1') return true;

    // Production and preview hosts must be explicitly allow-listed. In particular,
    // do not trust every *.github.io or *.run.app tenant.
    const configured = String(process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    const allowed = new Set([
      'https://ben7830aoks-a11y.github.io',
      ...configured
    ]);
    return allowed.has(origin);
  } catch (_) {
    return false;
  }
}

function applyImageCors(req, res, next) {
  const origin = req.headers.origin;
  if (origin) {
    if (isAllowedImageOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin, Access-Control-Request-Headers');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, authorization');
      res.setHeader('Access-Control-Max-Age', '86400');
    } else {
      res.setHeader('Vary', 'Origin');
    }
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  return next();
}

function persistUploadedImage(buffer, normalizedMime, scope, ownerUid) {
  const id = 'img_' + crypto.randomBytes(8).toString('hex');
  const ext = MIME_TO_EXT[normalizedMime] || 'jpg';
  const fileName = `${id}.${ext}`;
  const metaName = `${id}.json`;
  const createdAt = Date.now();
  const cleanScope = String(scope || 'general').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'general';
  const cleanOwnerUid = String(ownerUid || '').replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 128);

  while (imageIndex.size >= MAX_PERSISTED_IMAGES) {
    const oldestKey = imageIndex.keys().next().value;
    if (!oldestKey) break;
    const oldMeta = imageIndex.get(oldestKey);
    imageIndex.delete(oldestKey);
    imageHotCache.delete(oldestKey);
    try {
      if (oldMeta && oldMeta.fileName) fs.unlinkSync(safeImageStorePath(oldMeta.fileName));
      fs.unlinkSync(safeImageStorePath(`${oldestKey}.json`));
    } catch (_) {}
  }

  const record = {
    id,
    mime: normalizedMime,
    scope: cleanScope,
    ownerUid: cleanOwnerUid,
    createdAt,
    ext,
    size: buffer.length,
    fileName
  };

  fs.writeFileSync(safeImageStorePath(fileName), buffer);
  fs.writeFileSync(safeImageStorePath(metaName), JSON.stringify(record));
  imageIndex.set(id, record);

  if (imageHotCache.size >= MAX_HOT_CACHE_IMAGES) {
    const oldestHot = imageHotCache.keys().next().value;
    if (oldestHot) imageHotCache.delete(oldestHot);
  }
  imageHotCache.set(id, { ...record, buffer });

  return record;
}

function readStoredImage(id) {
  if (!IMG_ID_RE.test(id)) return null;
  const cached = imageHotCache.get(id);
  if (cached) return cached;

  let meta = imageIndex.get(id);
  if (!meta) {
    // Fallback check on disk in case file was written by another worker/restart
    try {
      const metaPath = safeImageStorePath(`${id}.json`);
      if (fs.existsSync(metaPath)) {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (meta && ALLOWED_IMAGE_MIMES.has(meta.mime)) {
          imageIndex.set(id, meta);
        }
      }
    } catch (_) {
      meta = null;
    }
  }
  if (!meta || !meta.fileName) return null;

  try {
    const binPath = safeImageStorePath(meta.fileName);
    const buffer = fs.readFileSync(binPath);
    const mime = meta.mime || EXT_TO_MIME[meta.ext] || 'image/jpeg';
    const loaded = { ...meta, mime, buffer };
    if (imageHotCache.size >= MAX_HOT_CACHE_IMAGES) {
      const oldestHot = imageHotCache.keys().next().value;
      if (oldestHot) imageHotCache.delete(oldestHot);
    }
    imageHotCache.set(id, loaded);
    return loaded;
  } catch (_) {
    return null;
  }
}

function handleImageUploadRequest(req, res) {
  let buffer = null;
  let normalizedMime = '';
  let scope = 'general';

  if (Buffer.isBuffer(req.body)) {
    const ct = String(req.headers['content-type'] || '').toLowerCase().split(';')[0].trim();
    normalizedMime = ct === 'image/jpg' ? 'image/jpeg' : ct;
    buffer = req.body;
    scope = String((req.query && req.query.scope) || 'general');
  } else {
    const rawMime = String((req.body && req.body.mime) || '').toLowerCase().split(';')[0].trim();
    normalizedMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    const dataBase64 = String((req.body && req.body.dataBase64) || '').replace(/^data:[^;]+;base64,/, '').trim();
    if (!dataBase64) {
      return res.status(400).json({ error: 'بيانات الصورة فارغة' });
    }
    buffer = Buffer.from(dataBase64, 'base64');
    scope = String((req.body && req.body.scope) || 'general');
  }

  if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
    return res.status(400).json({ error: 'نوع الصورة غير مدعوم (JPG, PNG, WEBP, GIF فقط)' });
  }
  if (!buffer || !buffer.length || buffer.length > MAX_CHAT_IMAGE_BYTES) {
    return res.status(413).json({ error: 'حجم الصورة يتجاوز الحد المسموح (4MB)' });
  }
  if (!verifyImageMagicBytes(buffer, normalizedMime)) {
    return res.status(400).json({ error: 'توقيع ملف الصورة غير صالح' });
  }

  try {
    const saved = persistUploadedImage(buffer, normalizedMime, scope, req.authUser && req.authUser.uid);
    return res.json({
      ok: true,
      id: saved.id,
      url: '/api/images/' + saved.id,
      chatUrl: '/api/chat-images/' + saved.id,
      mime: saved.mime,
      size: saved.size,
      scope: saved.scope,
      ownerUid: saved.ownerUid
    });
  } catch (err) {
    console.error('[image-server] save failed:', err && err.message ? err.message : err);
    return res.status(500).json({ error: 'تعذر حفظ الصورة على الخادم' });
  }
}

function handleImageGetRequest(req, res) {
  const id = String(req.params.id || '');
  if (!IMG_ID_RE.test(id)) {
    return res.status(400).json({ error: 'Invalid image ID' });
  }
  const item = readStoredImage(id);
  if (!item) {
    return res.status(404).json({ error: 'Image not found or expired' });
  }
  if (isPrivateMediaScope(item.scope) && item.ownerUid && item.ownerUid !== req.authUser.uid) {
    return res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'لا تملك صلاحية عرض هذه الصورة الخاصة.' });
  }
  res.setHeader('Content-Type', item.mime);
  res.setHeader('Content-Length', String(item.buffer.length));
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Pragma', 'no-cache');
  return res.send(item.buffer);
}

function handleImageDeleteRequest(req, res) {
  const id = String(req.params.id || '');
  if (!IMG_ID_RE.test(id)) {
    return res.status(400).json({ error: 'Invalid image ID' });
  }
  const item = readStoredImage(id);
  if (!item) {
    return res.status(404).json({ error: 'Image not found' });
  }
  if (!item.ownerUid || item.ownerUid !== req.authUser.uid) {
    return res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'لا تملك صلاحية حذف هذه الصورة.' });
  }
  imageIndex.delete(id);
  imageHotCache.delete(id);
  try {
    if (item.fileName) fs.unlinkSync(safeImageStorePath(item.fileName));
    fs.unlinkSync(safeImageStorePath(`${id}.json`));
  } catch (_) {}
  return res.json({ ok: true, id });
}

app.use(['/api/images', '/api/chat-images', '/api/videos', '/api/media'], applyImageCors);
app.get('/api/images/health', (req, res) => {
  res.json({
    ok: true,
    count: imageIndex.size,
    videoCount: typeof videoIndex !== 'undefined' ? videoIndex.size : 0,
    maxPersisted: MAX_PERSISTED_IMAGES,
    maxBytes: MAX_CHAT_IMAGE_BYTES,
    capabilities: {
      aiGradePaper: true,
      mediaCheck: true,
      authRequired: true,
      battleScoring: Boolean(getBattleDatabase())
    }
  });
});

function checkRequestedMediaIds(rawIds, requesterUid) {
  const list = Array.isArray(rawIds) ? rawIds.slice(0, 60) : [];
  const available = {};
  for (const entry of list) {
    const clean = String(entry || '').trim();
    if (!clean) continue;
    if (IMG_ID_RE.test(clean)) {
      const img = readStoredImage(clean);
      const denied = Boolean(img && isPrivateMediaScope(img.scope) && img.ownerUid && img.ownerUid !== requesterUid);
      available[clean] = Boolean(img && !denied);
    } else if (typeof VID_ID_RE !== 'undefined' && VID_ID_RE.test(clean)) {
      const vid = typeof resolveStoredVideoMeta === 'function' ? resolveStoredVideoMeta(clean) : null;
      const denied = Boolean(vid && isPrivateMediaScope(vid.scope) && vid.ownerUid && vid.ownerUid !== requesterUid);
      available[clean] = Boolean(vid && !denied);
    } else {
      available[clean] = false;
    }
  }
  return available;
}

app.get('/api/media/exists', requireFirebaseAuth, mediaReadLimiter, (req, res) => {
  const raw = String((req.query && req.query.ids) || '');
  const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return res.json({ ok: true, available: checkRequestedMediaIds(ids, req.authUser.uid) });
});

app.post('/api/media/exists', requireFirebaseAuth, mediaReadLimiter, (req, res) => {
  const ids = req.body && Array.isArray(req.body.ids) ? req.body.ids : [];
  return res.json({ ok: true, available: checkRequestedMediaIds(ids, req.authUser.uid) });
});

const rawImageParser = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], limit: '4mb' });
app.post('/api/images', requireFirebaseAuth, mediaWriteLimiter, rawImageParser, handleImageUploadRequest);
app.post('/api/chat-images', requireFirebaseAuth, mediaWriteLimiter, rawImageParser, handleImageUploadRequest);
app.get('/api/images/:id', requireFirebaseAuth, mediaReadLimiter, handleImageGetRequest);
app.get('/api/chat-images/:id', requireFirebaseAuth, mediaReadLimiter, handleImageGetRequest);
app.delete('/api/images/:id', requireFirebaseAuth, handleImageDeleteRequest);
app.delete('/api/chat-images/:id', requireFirebaseAuth, handleImageDeleteRequest);

/* ---------- Persistent disk-backed project video upload server ---------- */
const ALLOWED_VIDEO_MIMES = new Set(['video/webm', 'video/mp4', 'video/ogg']);
const VIDEO_MIME_TO_EXT = {
  'video/webm': 'webm',
  'video/mp4': 'mp4',
  'video/ogg': 'ogv'
};
const VIDEO_EXT_TO_MIME = {
  webm: 'video/webm',
  mp4: 'video/mp4',
  ogv: 'video/ogg'
};
const MAX_PROJECT_VIDEO_BYTES = 24 * 1024 * 1024;
const MAX_PERSISTED_VIDEOS = 120;
const VID_ID_RE = /^vid_[a-zA-Z0-9_-]{8,40}$/;

const VIDEO_STORE_DIR = path.resolve(
  process.env.VIDEO_STORE_DIR || path.join(os.tmpdir(), 'ssp-video-store')
);
try {
  fs.mkdirSync(VIDEO_STORE_DIR, { recursive: true });
} catch (err) {
  console.error('[video-server] mkdir failed:', err && err.message ? err.message : err);
}
if (process.env.NODE_ENV === 'production' && !process.env.VIDEO_STORE_DIR) {
  console.warn('[video-server] VIDEO_STORE_DIR is not configured; uploads use ephemeral OS temp storage and may be lost after restart/redeploy. Configure a persistent disk or external object storage.');
}

const videoIndex = new Map(); // id -> { id, mime, scope, ownerUid, createdAt, ext, size, fileName }

function safeVideoStorePath(fileName) {
  const cleanName = path.basename(String(fileName || ''));
  const resolved = path.resolve(VIDEO_STORE_DIR, cleanName);
  if (!resolved.startsWith(VIDEO_STORE_DIR + path.sep)) {
    throw new Error('Invalid video storage path');
  }
  return resolved;
}

function hydrateVideoIndexFromDisk() {
  try {
    const entries = fs.readdirSync(VIDEO_STORE_DIR);
    const recovered = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue;
      const id = entry.slice(0, -5);
      if (!VID_ID_RE.test(id)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(safeVideoStorePath(entry), 'utf8'));
        if (!meta || !ALLOWED_VIDEO_MIMES.has(meta.mime) || !meta.fileName) continue;
        const binPath = safeVideoStorePath(meta.fileName);
        if (!fs.existsSync(binPath)) continue;
        const stat = fs.statSync(binPath);
        recovered.push({
          id,
          mime: meta.mime,
          scope: String(meta.scope || 'projects'),
          ownerUid: String(meta.ownerUid || ''),
          createdAt: Number(meta.createdAt) || 0,
          ext: meta.ext || VIDEO_MIME_TO_EXT[meta.mime] || 'webm',
          size: Number(meta.size) || stat.size,
          fileName: path.basename(meta.fileName)
        });
      } catch (_) {}
    }
    recovered.sort((a, b) => a.createdAt - b.createdAt);
    for (const rec of recovered.slice(-MAX_PERSISTED_VIDEOS)) {
      videoIndex.set(rec.id, rec);
    }
  } catch (err) {
    console.error('[video-server] index load failed:', err && err.message ? err.message : err);
  }
}
hydrateVideoIndexFromDisk();

function verifyVideoMagicBytes(buf, mime) {
  if (!buf || buf.length < 12) return false;
  if (mime === 'video/webm') {
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  if (mime === 'video/mp4') {
    return buf.slice(4, 8).toString('ascii') === 'ftyp';
  }
  if (mime === 'video/ogg') {
    return buf.slice(0, 4).toString('ascii') === 'OggS';
  }
  return false;
}

function persistUploadedVideo(buffer, normalizedMime, scope, ownerUid) {
  const id = 'vid_' + crypto.randomBytes(8).toString('hex');
  const ext = VIDEO_MIME_TO_EXT[normalizedMime] || 'webm';
  const fileName = `${id}.${ext}`;
  const metaName = `${id}.json`;
  const createdAt = Date.now();
  const cleanScope = String(scope || 'projects').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'projects';
  const cleanOwnerUid = String(ownerUid || '').replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 128);

  while (videoIndex.size >= MAX_PERSISTED_VIDEOS) {
    const oldestKey = videoIndex.keys().next().value;
    if (!oldestKey) break;
    const oldMeta = videoIndex.get(oldestKey);
    videoIndex.delete(oldestKey);
    try {
      if (oldMeta && oldMeta.fileName) fs.unlinkSync(safeVideoStorePath(oldMeta.fileName));
      fs.unlinkSync(safeVideoStorePath(`${oldestKey}.json`));
    } catch (_) {}
  }

  const record = {
    id,
    mime: normalizedMime,
    scope: cleanScope,
    ownerUid: cleanOwnerUid,
    createdAt,
    ext,
    size: buffer.length,
    fileName
  };

  fs.writeFileSync(safeVideoStorePath(fileName), buffer);
  fs.writeFileSync(safeVideoStorePath(metaName), JSON.stringify(record));
  videoIndex.set(id, record);
  return record;
}

function resolveStoredVideoMeta(id) {
  if (!VID_ID_RE.test(id)) return null;
  let meta = videoIndex.get(id);
  if (!meta) {
    try {
      const metaPath = safeVideoStorePath(`${id}.json`);
      if (fs.existsSync(metaPath)) {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (meta && ALLOWED_VIDEO_MIMES.has(meta.mime)) {
          videoIndex.set(id, meta);
        }
      }
    } catch (_) {
      meta = null;
    }
  }
  if (!meta || !meta.fileName) return null;
  try {
    const binPath = safeVideoStorePath(meta.fileName);
    if (!fs.existsSync(binPath)) return null;
    const stat = fs.statSync(binPath);
    const mime = meta.mime || VIDEO_EXT_TO_MIME[meta.ext] || 'video/webm';
    return { ...meta, mime, size: stat.size, binPath };
  } catch (_) {
    return null;
  }
}

const rawVideoParser = express.raw({
  type: (req) => {
    const ct = String((req && req.headers && req.headers['content-type']) || '').toLowerCase().split(';')[0].trim();
    return ALLOWED_VIDEO_MIMES.has(ct);
  },
  limit: MAX_PROJECT_VIDEO_BYTES
});

app.post('/api/videos', requireFirebaseAuth, mediaWriteLimiter, rawVideoParser, (req, res) => {
  let buffer = null;
  let normalizedMime = '';
  let scope = 'projects';

  if (Buffer.isBuffer(req.body)) {
    normalizedMime = String(req.headers['content-type'] || '').toLowerCase().split(';')[0].trim();
    buffer = req.body;
    scope = String((req.query && req.query.scope) || 'projects');
  } else {
    normalizedMime = String((req.body && req.body.mime) || '').toLowerCase().split(';')[0].trim();
    const dataBase64 = String((req.body && req.body.dataBase64) || '').replace(/^data:[^;]+;base64,/, '').trim();
    if (!dataBase64) {
      return res.status(400).json({ error: 'بيانات الفيديو فارغة' });
    }
    buffer = Buffer.from(dataBase64, 'base64');
    scope = String((req.body && req.body.scope) || 'projects');
  }

  if (!ALLOWED_VIDEO_MIMES.has(normalizedMime)) {
    return res.status(400).json({ error: 'صيغة الفيديو غير مدعومة (WebM, MP4, OGG فقط)' });
  }
  if (!buffer || !buffer.length || buffer.length > MAX_PROJECT_VIDEO_BYTES) {
    return res.status(413).json({ error: 'حجم الفيديو يتجاوز الحد المسموح (24MB)' });
  }
  if (!verifyVideoMagicBytes(buffer, normalizedMime)) {
    return res.status(400).json({ error: 'توقيع ملف الفيديو غير صالح' });
  }

  try {
    const saved = persistUploadedVideo(buffer, normalizedMime, scope, req.authUser && req.authUser.uid);
    return res.json({
      ok: true,
      id: saved.id,
      url: '/api/videos/' + saved.id,
      mime: saved.mime,
      size: saved.size,
      scope: saved.scope,
      ownerUid: saved.ownerUid
    });
  } catch (err) {
    console.error('[video-server] save failed:', err && err.message ? err.message : err);
    return res.status(500).json({ error: 'تعذر حفظ الفيديو على الخادم' });
  }
});

app.get('/api/videos/:id', requireFirebaseAuth, mediaReadLimiter, (req, res) => {
  const id = String(req.params.id || '');
  if (!VID_ID_RE.test(id)) {
    return res.status(400).json({ error: 'Invalid video ID' });
  }
  const item = resolveStoredVideoMeta(id);
  if (!item) {
    return res.status(404).json({ error: 'Video not found or expired' });
  }
  if (isPrivateMediaScope(item.scope) && item.ownerUid && item.ownerUid !== req.authUser.uid) {
    return res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'لا تملك صلاحية مشاهدة هذا الفيديو الخاص.' });
  }

  const total = item.size;
  const range = req.headers.range;
  res.setHeader('Content-Type', item.mime);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Pragma', 'no-cache');

  if (range) {
    const match = String(range).match(/^bytes=(\d*)-(\d*)$/);
    if (!match) {
      res.setHeader('Content-Range', `bytes */${total}`);
      return res.status(416).end();
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : (total - 1);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
      res.setHeader('Content-Range', `bytes */${total}`);
      return res.status(416).end();
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(end - start + 1));
    return fs.createReadStream(item.binPath, { start, end }).pipe(res);
  }

  res.setHeader('Content-Length', String(total));
  return fs.createReadStream(item.binPath).pipe(res);
});

app.delete('/api/videos/:id', requireFirebaseAuth, (req, res) => {
  const id = String(req.params.id || '');
  if (!VID_ID_RE.test(id)) {
    return res.status(400).json({ error: 'Invalid video ID' });
  }
  const item = resolveStoredVideoMeta(id);
  if (!item) {
    return res.status(404).json({ error: 'Video not found' });
  }
  if (!item.ownerUid || item.ownerUid !== req.authUser.uid) {
    return res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'لا تملك صلاحية حذف هذا الفيديو.' });
  }
  videoIndex.delete(id);
  try {
    if (item.fileName) fs.unlinkSync(safeVideoStorePath(item.fileName));
    fs.unlinkSync(safeVideoStorePath(`${id}.json`));
  } catch (_) {}
  return res.json({ ok: true, id });
});

// Transcribe audio using gemini-3.5-transcribe
app.post('/api/ai-transcribe', requireFirebaseAuth, aiRateLimiter, async (req, res) => {
  let mime = 'audio/webm';
  let dataBase64 = '';

  const voiceNoteId = req.body && typeof req.body.voiceNoteId === 'string' ? req.body.voiceNoteId.trim() : '';
  if (voiceNoteId) {
    if (!VOICE_ID_RE.test(voiceNoteId)) {
      return res.status(400).json({ error: 'Invalid voiceNoteId' });
    }
    const clip = voiceNotesStore.get(voiceNoteId);
    if (!clip) {
      return res.status(404).json({ error: 'التسجيل الصوتي غير موجود أو انتهت صلاحيته' });
    }
    const access = await verifyVoiceNoteAccess(req.authUser, clip, req.body && req.body.roomId);
    if (!access.ok) {
      return res.status(403).json({ ok: false, code: access.code, error: access.error });
    }
    mime = clip.mime;
    dataBase64 = clip.buffer.toString('base64');
  } else {
    const rawMime = String((req.body && req.body.mime) || 'audio/webm').toLowerCase().split(';')[0].trim();
    if (!ALLOWED_AUDIO_MIMES.has(rawMime)) {
      return res.status(400).json({ error: 'Unsupported audio mime type' });
    }
    mime = rawMime;
    dataBase64 = String((req.body && req.body.dataBase64) || '').replace(/^data:[^;]+;base64,/, '').trim();
    if (!dataBase64 || Buffer.byteLength(dataBase64, 'base64') > MAX_VOICE_NOTE_BYTES) {
      return res.status(400).json({ error: 'Invalid or oversized audio payload' });
    }
  }

  const ai = getAiClient();
  if (!ai) {
    return res.status(503).json({ error: 'GEMINI_API_KEY غير مضبوط على الخادم' });
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          { inlineData: { mimeType: mime, data: dataBase64 } },
          { text: 'فرّغ هذا التسجيل الصوتي بدقة وبنفس اللغة المنطوقة (العربية أو الفرنسية أو الإنجليزية) دون إضافة شروحات.' }
        ]
      }
    });
    return res.json({ text: String(response.text || '').trim() });
  } catch (err) {
    console.error('[ai-transcribe]', err && err.message ? err.message : err);
    const formatted = formatAiError(err);
    return res.status(formatted.status).json({ error: formatted.error });
  }
});

// Text-to-speech using gemini-3.8-flash-lite-tts (unary WAV)
app.post('/api/ai-tts', requireFirebaseAuth, aiRateLimiter, async (req, res) => {
  const ttsAi = getTtsClient();
  if (!ttsAi) {
    return res.status(503).json({ error: 'GEMINI_API_KEY غير مضبوط على الخادم' });
  }
  const text = String((req.body && req.body.text) || '').trim().slice(0, 1800);
  if (!text) {
    return res.status(400).json({ error: 'Empty text' });
  }

  try {
    const response = await ttsAi.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [{ role: 'user', parts: [{ text }] }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Kore' }
          }
        }
      }
    });
    const part = response && response.candidates && response.candidates[0] &&
      response.candidates[0].content && response.candidates[0].content.parts &&
      response.candidates[0].content.parts.find((p) => p.inlineData && p.inlineData.data);
    if (!part) {
      return res.status(502).json({ error: 'No audio returned from TTS model' });
    }
    return res.json({
      mime: part.inlineData.mimeType || 'audio/wav',
      dataBase64: part.inlineData.data
    });
  } catch (err) {
    console.error('[ai-tts]', err && err.message ? err.message : err);
    const formatted = formatAiError(err);
    return res.status(formatted.status).json({ error: formatted.error });
  }
});

/* ---------- Real-time WebSocket signaling & communication hub (/ws) ---------- */
const WS_MAX_PAYLOAD_BYTES = 65536;
const WS_RATE_WINDOW_MS = 10000;
const WS_RATE_MAX_MSGS = 80;
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: WS_MAX_PAYLOAD_BYTES });
const rooms = new Map(); // roomId -> Map<peerId, { ws, peer }>
const peerRegistry = new Map(); // peerId -> { ws, state }
const uidRegistry = new Map(); // uid -> Set<peerId>
const whiteboards = new Map(); // roomId -> Array<stroke>
const MAX_WB_STROKES = 350;
const MAX_WB_POINTS = 180;
const ALLOWED_WB_TOOLS = new Set(['pen', 'highlighter', 'line', 'rect', 'eraser']);

function sanitizeRoomId(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 80);
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function registerPeerIdentity(clientState, uid, name, studentId) {
  const cleanUid = String(uid || '').replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 128);
  if (clientState.uid && clientState.uid !== cleanUid) {
    const prevSet = uidRegistry.get(clientState.uid);
    if (prevSet) {
      prevSet.delete(clientState.peerId);
      if (prevSet.size === 0) uidRegistry.delete(clientState.uid);
    }
  }
  clientState.uid = cleanUid;
  clientState.name = String(name || 'طالب').slice(0, 40) || 'طالب';
  clientState.studentId = String(studentId || '').slice(0, 20);
  if (cleanUid) {
    if (!uidRegistry.has(cleanUid)) uidRegistry.set(cleanUid, new Set());
    uidRegistry.get(cleanUid).add(clientState.peerId);
  }
}

function sendToUid(targetUid, payload) {
  const cleanUid = String(targetUid || '').replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 128);
  if (!cleanUid) return 0;
  const set = uidRegistry.get(cleanUid);
  if (!set || set.size === 0) return 0;
  let delivered = 0;
  for (const pid of set) {
    const rec = peerRegistry.get(pid);
    if (rec && rec.ws && rec.ws.readyState === WebSocket.OPEN) {
      sendJson(rec.ws, payload);
      delivered++;
    }
  }
  return delivered;
}

function broadcastRoom(roomId, payload, excludePeerId = null) {
  const members = rooms.get(roomId);
  if (!members) return;
  const serialized = JSON.stringify(payload);
  for (const [pid, entry] of members.entries()) {
    if (excludePeerId && pid === excludePeerId) continue;
    if (entry.ws.readyState === WebSocket.OPEN) {
      entry.ws.send(serialized);
    }
  }
}

function getRoomSnapshot(roomId) {
  const members = rooms.get(roomId);
  if (!members) return [];
  return Array.from(members.values()).map((e) => e.peer);
}

function sanitizeWbStroke(raw, ownerPeerId) {
  if (!raw || typeof raw !== 'object') return null;
  const tool = ALLOWED_WB_TOOLS.has(raw.tool) ? raw.tool : 'pen';
  const color = typeof raw.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.color.trim())
    ? raw.color.trim()
    : '#38bdf8';
  const size = Math.max(1, Math.min(32, Number(raw.size) || 3));
  const ptsRaw = Array.isArray(raw.points) ? raw.points.slice(0, MAX_WB_POINTS) : [];
  const points = [];
  for (const pt of ptsRaw) {
    if (!pt || typeof pt !== 'object') continue;
    const x = Number(pt.x);
    const y = Number(pt.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push({
      x: Math.max(0, Math.min(1, Math.round(x * 10000) / 10000)),
      y: Math.max(0, Math.min(1, Math.round(y * 10000) / 10000))
    });
  }
  if (points.length === 0) return null;
  const id = typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{4,48}$/.test(raw.id)
    ? raw.id
    : 'wb_' + crypto.randomBytes(6).toString('hex');
  return { id, ownerPeerId, tool, color, size, points };
}

function leaveCurrentRoom(clientState) {
  const { roomId, peerId } = clientState;
  if (!roomId || !peerId) return;
  const members = rooms.get(roomId);
  if (members) {
    members.delete(peerId);
    if (members.size === 0) {
      rooms.delete(roomId);
    } else {
      broadcastRoom(roomId, {
        type: 'room:peer-left',
        room: roomId,
        peerId,
        peers: getRoomSnapshot(roomId)
      });
    }
  }
  clientState.roomId = '';
}

async function authenticateWsClient(clientState, rawToken) {
  const token = String(rawToken || '').trim();
  if (!token) {
    const err = new Error('Missing Firebase ID token');
    err.code = 'UNAUTHENTICATED';
    throw err;
  }
  const authUser = await verifyFirebaseIdToken(token);
  const profile = await fetchAuthoritativeUserProfile(authUser);
  clientState.authenticated = true;
  clientState.authUser = authUser;
  registerPeerIdentity(clientState, profile.uid, profile.name, profile.studentId);
  return profile;
}

wss.on('connection', (ws) => {
  const peerId = 'p_' + crypto.randomBytes(6).toString('hex');
  const clientState = {
    peerId,
    roomId: '',
    uid: '',
    studentId: '',
    name: 'طالب',
    authenticated: false,
    authUser: null,
    inVoice: false,
    muted: false,
    speaking: false,
    isAlive: true,
    rateCount: 0,
    rateWindowStart: Date.now()
  };
  peerRegistry.set(peerId, { ws, state: clientState });

  sendJson(ws, { type: 'ws:welcome', peerId });

  ws.on('pong', () => {
    clientState.isAlive = true;
  });

  ws.on('message', async (raw) => {
    if (typeof raw === 'string' && Buffer.byteLength(raw, 'utf8') > WS_MAX_PAYLOAD_BYTES) return;
    if (Buffer.isBuffer(raw) && raw.length > WS_MAX_PAYLOAD_BYTES) return;

    const now = Date.now();
    if (now - clientState.rateWindowStart >= WS_RATE_WINDOW_MS) {
      clientState.rateWindowStart = now;
      clientState.rateCount = 0;
    }
    clientState.rateCount += 1;
    if (clientState.rateCount > WS_RATE_MAX_MSGS) {
      sendJson(ws, { type: 'ws:rate-limit', code: 'RATE_LIMITED', error: 'تم تجاوز حد الرسائل الفورية المؤقت.' });
      return;
    }

    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch (_) {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'ws:auth') {
      // A live socket identity is immutable. Re-authenticating an established
      // peer could leave stale room membership attached to a different UID.
      if (clientState.authenticated) {
        sendJson(ws, {
          type: 'ws:auth-error',
          code: 'ALREADY_AUTHENTICATED',
          error: 'تم توثيق هذا الاتصال مسبقاً؛ افتح اتصالاً جديداً لتبديل الحساب.'
        });
        return;
      }
      try {
        const profile = await authenticateWsClient(clientState, msg.token);
        sendJson(ws, {
          type: 'ws:authed',
          peerId,
          uid: profile.uid,
          name: profile.name,
          studentId: profile.studentId
        });
      } catch (err) {
        clientState.authenticated = false;
        clientState.authUser = null;
        sendJson(ws, {
          type: 'ws:auth-error',
          code: (err && err.code) || 'INVALID_AUTH_TOKEN',
          error: 'فشل التحقق من هوية الاتصال الفوري.'
        });
      }
      return;
    }

    if (msg.type === 'ws:refresh-token') {
      if (!clientState.authenticated || !clientState.uid) {
        sendJson(ws, { type: 'ws:auth-error', code: 'UNAUTHENTICATED', error: 'يجب توثيق الهوية أولاً.' });
        return;
      }
      const nextToken = String(msg.token || '').trim();
      if (!nextToken) return;
      try {
        const refreshedUser = await verifyFirebaseIdToken(nextToken);
        if (refreshedUser.uid !== clientState.uid) {
          sendJson(ws, {
            type: 'ws:auth-error',
            code: 'ALREADY_AUTHENTICATED',
            error: 'تم توثيق هذا الاتصال بحساب آخر؛ افتح اتصالاً جديداً لتبديل الحساب.'
          });
          return;
        }
        clientState.authUser = refreshedUser;
        sendJson(ws, { type: 'ws:token-refreshed', uid: clientState.uid });
      } catch (err) {
        sendJson(ws, {
          type: 'ws:auth-error',
          code: (err && err.code) || 'INVALID_AUTH_TOKEN',
          error: 'تعذر تحديث رمز التحقق لهذا الاتصال.'
        });
      }
      return;
    }

    if (!clientState.authenticated || !clientState.authUser || !clientState.uid) {
      if (msg.type === 'room:join' && msg.token) {
        try {
          await authenticateWsClient(clientState, msg.token);
        } catch (err) {
          sendJson(ws, {
            type: 'ws:auth-error',
            code: (err && err.code) || 'INVALID_AUTH_TOKEN',
            error: 'فشل التحقق من الهوية قبل الانضمام إلى الغرفة.'
          });
          return;
        }
      } else {
        sendJson(ws, {
          type: 'ws:auth-error',
          code: 'UNAUTHENTICATED',
          error: 'يجب توثيق الهوية برمز Firebase ID Token أولاً.'
        });
        return;
      }
    }

    if (msg.type === 'room:join') {
      const nextRoom = sanitizeRoomId(msg.room);
      if (!nextRoom) {
        sendJson(ws, { type: 'room:error', code: 'INVALID_ROOM', error: 'معرّف الغرفة غير صالح.' });
        return;
      }

      const access = await verifyWsRoomAccess(clientState.authUser, nextRoom);
      if (!access.ok) {
        sendJson(ws, {
          type: 'room:error',
          room: nextRoom,
          code: access.code || 'ROOM_ACCESS_DENIED',
          error: access.error || 'غير مصرح لك بدخول هذه الغرفة.'
        });
        return;
      }

      if (clientState.roomId && clientState.roomId !== nextRoom) {
        leaveCurrentRoom(clientState);
      }
      clientState.roomId = nextRoom;
      clientState.inVoice = Boolean(msg.inVoice);
      clientState.muted = Boolean(msg.muted);
      clientState.speaking = false;

      if (!rooms.has(nextRoom)) rooms.set(nextRoom, new Map());
      rooms.get(nextRoom).set(peerId, {
        ws,
        peer: {
          peerId,
          uid: clientState.uid,
          studentId: clientState.studentId,
          name: clientState.name,
          inVoice: clientState.inVoice,
          muted: clientState.muted,
          speaking: clientState.speaking
        }
      });

      const snapshot = getRoomSnapshot(nextRoom);
      sendJson(ws, { type: 'room:peers', room: nextRoom, peerId, peers: snapshot });
      const wbStrokes = whiteboards.get(nextRoom) || [];
      sendJson(ws, { type: 'wb:state', room: nextRoom, strokes: wbStrokes });
      broadcastRoom(nextRoom, { type: 'room:peer-joined', room: nextRoom, peerId, peers: snapshot }, peerId);
      return;
    }

    if (msg.type === 'room:leave') {
      leaveCurrentRoom(clientState);
      return;
    }

    // 1-on-1 DM voice call signaling across any section via uid or peerId
    if (
      msg.type === 'dm-call:ring' ||
      msg.type === 'dm-call:accept' ||
      msg.type === 'dm-call:reject' ||
      msg.type === 'dm-call:end' ||
      msg.type === 'dm-call:offer' ||
      msg.type === 'dm-call:answer' ||
      msg.type === 'dm-call:ice'
    ) {
      const targetUid = String(msg.targetUid || '').trim().slice(0, 128);
      const targetPeerId = String(msg.targetPeerId || '').slice(0, 40);
      const callId = String(msg.callId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60);
      const denyCallSignal = (code, error) => sendJson(ws, { type: 'dm-call:error', code, error, callId });
      if (!targetUid || targetUid === clientState.uid || !/^[a-zA-Z0-9:_-]{1,128}$/.test(targetUid) || !callId) {
        denyCallSignal('INVALID_CALL_TARGET', 'مستلم المكالمة أو معرّفها غير صالح.');
        return;
      }

      // Every signal must belong to the direct conversation shared by both UIDs.
      // Never trust targetPeerId as an authorization bypass.
      const dmRoomId = 'dm_' + [clientState.uid, targetUid].sort().join('_');
      const conversation = await fetchRtdbJson('conversations/' + dmRoomId, clientState.authUser && clientState.authUser.rawToken);
      const members = conversation && conversation.members;
      if (!members || members[clientState.uid] !== true || members[targetUid] !== true) {
        denyCallSignal('DM_CALL_FORBIDDEN', 'لا توجد محادثة مباشرة مشتركة تسمح بهذا الاتصال.');
        return;
      }

      const outPayload = {
        type: msg.type,
        callId,
        fromPeerId: peerId,
        fromUid: clientState.uid,
        fromName: clientState.name,
        sdp: msg.sdp,
        candidate: msg.candidate
      };
      let sent = 0;
      if (targetPeerId) {
        const targetPeer = peerRegistry.get(targetPeerId);
        if (targetPeer && targetPeer.state && targetPeer.state.authenticated && targetPeer.state.uid === targetUid) {
          sendJson(targetPeer.ws, outPayload);
          sent = 1;
        }
      } else {
        sent = sendToUid(targetUid, outPayload);
      }
      if (targetPeerId && sent === 0) {
        denyCallSignal('DM_CALL_TARGET_MISMATCH', 'اتصال المستلم غير مطابق لهوية الطرف المقصود.');
      } else if (msg.type === 'dm-call:ring' && sent === 0) {
        sendJson(ws, { type: 'dm-call:offline', callId, targetUid });
      }
      return;
    }

    const roomId = clientState.roomId;
    if (!roomId || !rooms.has(roomId)) return;
    const entry = rooms.get(roomId).get(peerId);
    if (!entry) return;

    if (msg.type === 'voice:state') {
      entry.peer.inVoice = Boolean(msg.inVoice);
      entry.peer.muted = Boolean(msg.muted);
      entry.peer.speaking = Boolean(msg.speaking) && entry.peer.inVoice && !entry.peer.muted;
      broadcastRoom(roomId, {
        type: 'voice:peers',
        room: roomId,
        peerId,
        peers: getRoomSnapshot(roomId)
      });
      return;
    }

    if (msg.type === 'voice:speaking') {
      const nextSpeaking = Boolean(msg.speaking) && entry.peer.inVoice && !entry.peer.muted;
      if (entry.peer.speaking !== nextSpeaking) {
        entry.peer.speaking = nextSpeaking;
        broadcastRoom(roomId, {
          type: 'voice:speaking',
          room: roomId,
          peerId,
          speaking: nextSpeaking
        }, peerId);
      }
      return;
    }

    if (msg.type === 'voice:offer' || msg.type === 'voice:answer' || msg.type === 'voice:ice') {
      const targetId = String(msg.targetPeerId || '');
      const target = rooms.get(roomId).get(targetId);
      if (!target) return;
      sendJson(target.ws, {
        type: msg.type,
        room: roomId,
        fromPeerId: peerId,
        fromName: entry.peer.name,
        sdp: msg.sdp,
        candidate: msg.candidate
      });
      return;
    }

    if (msg.type === 'chat:typing') {
      broadcastRoom(roomId, {
        type: 'chat:typing',
        room: roomId,
        peerId,
        uid: entry.peer.uid,
        name: entry.peer.name,
        typing: Boolean(msg.typing)
      }, peerId);
      return;
    }

    // Real-time collaborative whiteboard (server-authoritative bounded history)
    if (msg.type === 'wb:sync-req') {
      sendJson(ws, { type: 'wb:state', room: roomId, strokes: whiteboards.get(roomId) || [] });
      return;
    }

    if (msg.type === 'wb:stroke') {
      const stroke = sanitizeWbStroke(msg.stroke, peerId);
      if (!stroke) return;
      if (!whiteboards.has(roomId)) {
        if (whiteboards.size >= 150) {
          const oldestRoom = whiteboards.keys().next().value;
          if (oldestRoom !== undefined) whiteboards.delete(oldestRoom);
        }
        whiteboards.set(roomId, []);
      }
      const list = whiteboards.get(roomId);
      const existingIdx = list.findIndex((s) => s.id === stroke.id);
      if (existingIdx >= 0) {
        // Stroke IDs come from clients; prevent another participant from
        // overwriting an existing stroke by guessing/reusing its ID.
        if (list[existingIdx].ownerPeerId !== peerId) return;
        list[existingIdx] = stroke;
      } else {
        list.push(stroke);
        if (list.length > MAX_WB_STROKES) {
          list.splice(0, list.length - MAX_WB_STROKES);
        }
      }
      broadcastRoom(roomId, { type: 'wb:stroke', room: roomId, stroke }, peerId);
      return;
    }

    if (msg.type === 'wb:undo') {
      const list = whiteboards.get(roomId);
      if (!list || !list.length) return;
      let idx = -1;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].ownerPeerId === peerId) { idx = i; break; }
      }
      // Never let a participant undo another user's stroke as a fallback.
      if (idx === -1) return;
      list.splice(idx, 1);
      broadcastRoom(roomId, { type: 'wb:state', room: roomId, strokes: list });
      return;
    }

    if (msg.type === 'wb:clear') {
      whiteboards.set(roomId, []);
      broadcastRoom(roomId, { type: 'wb:clear', room: roomId, by: entry.peer.name });
      return;
    }

    if (msg.type === 'arena:chat') {
      const text = String(msg.text || '').replace(/\s+/g, ' ').trim().slice(0, 180);
      if (!text) return;
      broadcastRoom(roomId, {
        type: 'arena:chat',
        room: roomId,
        peerId,
        uid: entry.peer.uid,
        name: entry.peer.name,
        text,
        at: Date.now()
      });
      return;
    }

    if (msg.type === 'arena:react') {
      const allowedEmojis = new Set(['🔥', '👏', '⚡', '🤯', '🏆', '💡']);
      const emoji = allowedEmojis.has(msg.emoji) ? msg.emoji : '';
      if (!emoji) return;
      broadcastRoom(roomId, {
        type: 'arena:react',
        room: roomId,
        peerId,
        name: entry.peer.name,
        emoji,
        at: Date.now()
      });
    }
  });

  ws.on('close', () => {
    leaveCurrentRoom(clientState);
    peerRegistry.delete(peerId);
    if (clientState.uid) {
      const set = uidRegistry.get(clientState.uid);
      if (set) {
        set.delete(peerId);
        if (set.size === 0) uidRegistry.delete(clientState.uid);
      }
    }
  });
});

const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.readyState !== WebSocket.OPEN) continue;
    ws.ping();
  }
}, 25000);
if (typeof heartbeatInterval.unref === 'function') heartbeatInterval.unref();

wss.on('close', () => clearInterval(heartbeatInterval));

// Serve static assets from root directory
app.use(express.static(__dirname, {
  extensions: ['html']
}));

// Keep answer keys and lifelines server-side: Firebase client rules intentionally deny these paths.
app.post('/api/battle/server-time', requireFirebaseAuth, battleProcessLimiter, (req, res) => {
  return res.json({ ok: true, serverNow: Date.now() });
});

app.post('/api/battle/prepare-round', requireFirebaseAuth, battleProcessLimiter, async (req, res) => {
  const roomCode = String((req.body && req.body.roomCode) || '').trim().toUpperCase();
  const round = Number(req.body && req.body.round);
  const question = req.body && req.body.question;
  if (!/^[A-Z0-9_-]{4,16}$/.test(roomCode) || !Number.isSafeInteger(round) || round < 1 || round > 1000 ||
      !question || typeof question.q !== 'string' || question.q.trim().length < 1 || question.q.length > 1200 ||
      !Array.isArray(question.options) || question.options.length < 2 || question.options.length > 8 ||
      question.options.some((option) => typeof option !== 'string' || option.length > 300) ||
      !Number.isInteger(question.answer) || question.answer < 0 || question.answer >= question.options.length ||
      typeof (question.explanation || '') !== 'string' || String(question.explanation || '').length > 4000) {
    return res.status(400).json({ ok: false, code: 'INVALID_BATTLE_QUESTION', error: 'بيانات سؤال الجولة غير صالحة.' });
  }
  const battleDb = getBattleDatabase();
  if (!battleDb) return res.status(503).json({ ok: false, code: 'BATTLE_SCORING_UNAVAILABLE', error: 'خدمة تجهيز المعارك غير مهيأة على الخادم.' });
  try {
    const roomRef = battleDb.ref(`public/battles/${roomCode}`);
    const roomSnap = await roomRef.get();
    const room = roomSnap.exists() ? roomSnap.val() : null;
    if (!room) return res.status(404).json({ ok: false, code: 'BATTLE_NOT_FOUND', error: 'الغرفة غير موجودة.' });
    if (room.hostUid !== req.authUser.uid) return res.status(403).json({ ok: false, code: 'HOST_ONLY', error: 'تجهيز الجولة متاح لمضيف الغرفة فقط.' });
    if (!['waiting', 'finished', 'playing'].includes(room.status)) return res.status(409).json({ ok: false, code: 'ROUND_NOT_ALLOWED', error: 'حالة الغرفة لا تسمح بتجهيز الجولة.' });
    const secretRef = battleDb.ref(`battleSecrets/${roomCode}/${round}`);
    await secretRef.set({ answer: question.answer, explanation: question.explanation || '', q: question.q, options: question.options });
    // Prepare all round data before publishing the start timestamp. This prevents
    // setup/network writes from consuming players' configured answer time.
    const roundSec = Math.max(10, Math.min(60, Number(room.roundSec) || 20));
    const publicQuestion = { q: question.q, options: question.options, revealed: false };
    const wrongIndices = question.options.map((_, index) => index).filter((index) => index !== question.answer);
    const players = room.players || {};
    const lifelineUpdates = {};
    for (const uid of Object.keys(players)) {
      const shuffled = wrongIndices.slice().sort(() => Math.random() - 0.5);
      lifelineUpdates[uid] = { hiddenIndices: shuffled.slice(0, 2) };
    }
    await battleDb.ref(`battleLifelines/${roomCode}/${round}`).set(lifelineUpdates);
    const roundEndsAt = Date.now() + roundSec * 1000;
    await roomRef.update({ status: 'playing', round, question: publicQuestion, roundSec, roundEndsAt, answersClosed: false });
    return res.json({ ok: true, roomCode, round, roundEndsAt, roundSec, playersPrepared: Object.keys(players).length });
  } catch (err) {
    console.error('[battle/prepare-round]', err && err.message ? err.message : err);
    return res.status(500).json({ ok: false, code: 'BATTLE_PREPARE_FAILED', error: 'تعذر تجهيز بيانات الجولة على الخادم.' });
  }
});

// Battle scoring is performed with the Admin SDK; the browser never supplies scores.
app.post('/api/battle/reset-match', requireFirebaseAuth, battleProcessLimiter, async (req, res) => {
  const roomCode = String((req.body && req.body.roomCode) || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,16}$/.test(roomCode)) {
    return res.status(400).json({ ok: false, code: 'INVALID_BATTLE_ROOM', error: 'رمز الغرفة غير صالح.' });
  }
  const battleDb = getBattleDatabase();
  if (!battleDb) {
    return res.status(503).json({ ok: false, code: 'BATTLE_SCORING_UNAVAILABLE', error: 'خدمة المعارك غير مهيأة على الخادم.' });
  }
  try {
    const roomRef = battleDb.ref(`public/battles/${roomCode}`);
    const roomSnap = await roomRef.get();
    const room = roomSnap.exists() ? roomSnap.val() : null;
    if (!room) return res.status(404).json({ ok: false, code: 'BATTLE_NOT_FOUND', error: 'الغرفة غير موجودة.' });
    if (room.hostUid !== req.authUser.uid) {
      return res.status(403).json({ ok: false, code: 'HOST_ONLY', error: 'إعادة ضبط المعركة متاحة للمضيف فقط.' });
    }
    if (!['waiting', 'finished'].includes(room.status)) {
      return res.status(409).json({ ok: false, code: 'MATCH_STILL_ACTIVE', error: 'لا يمكن إعادة ضبط مباراة نشطة.' });
    }
    const players = room.players || {};
    for (const uid of Object.keys(players)) {
      const playerRef = battleDb.ref(`public/battles/${roomCode}/players/${uid}`);
      await playerRef.transaction((current) => {
        if (!current) return;
        current.score = 0;
        current.processedRound = 0;
        current.streak = 0;
        current.maxStreak = 0;
        current.eliminated = false;
        return current;
      });
    }
    await Promise.all([
      battleDb.ref(`battleAnswers/${roomCode}`).remove(),
      battleDb.ref(`battleLifelines/${roomCode}`).remove(),
      battleDb.ref(`battleSecrets/${roomCode}`).remove(),
      battleDb.ref(`public/battles/${roomCode}/roundResults`).remove(),
      battleDb.ref(`public/battles/${roomCode}/extraTimeRequests`).remove()
    ]);
    return res.json({ ok: true, roomCode, resetPlayers: Object.keys(players).length });
  } catch (err) {
    console.error('[battle/reset-match]', err && err.message ? err.message : err);
    return res.status(500).json({ ok: false, code: 'BATTLE_RESET_FAILED', error: 'تعذر إعادة ضبط نتائج المعركة على الخادم.' });
  }
});

app.post('/api/battle/process-round', requireFirebaseAuth, battleProcessLimiter, async (req, res) => {
  const roomCode = String((req.body && req.body.roomCode) || '').trim().toUpperCase();
  const round = Number(req.body && req.body.round);
  if (!/^[A-Z0-9_-]{4,16}$/.test(roomCode) || !Number.isSafeInteger(round) || round < 1 || round > 1000) {
    return res.status(400).json({ ok: false, code: 'INVALID_BATTLE_ROUND', error: 'بيانات الجولة غير صالحة.' });
  }

  const battleDb = getBattleDatabase();
  if (!battleDb) {
    return res.status(503).json({ ok: false, code: 'BATTLE_SCORING_UNAVAILABLE', error: 'خدمة اعتماد نتائج المعركة غير مهيأة على الخادم.' });
  }

  try {
    const roomRef = battleDb.ref(`public/battles/${roomCode}`);
    const roomSnap = await roomRef.get();
    const room = roomSnap.exists() ? roomSnap.val() : null;
    if (!room) return res.status(404).json({ ok: false, code: 'BATTLE_NOT_FOUND', error: 'الغرفة غير موجودة.' });
    if (room.hostUid !== req.authUser.uid) {
      return res.status(403).json({ ok: false, code: 'HOST_ONLY', error: 'اعتماد نتائج الجولة متاح لمضيف الغرفة فقط.' });
    }
    if (room.status !== 'playing' || Number(room.round) !== round) {
      return res.status(409).json({ ok: false, code: 'ROUND_NOT_ACTIVE', error: 'هذه الجولة لم تعد نشطة.' });
    }

    const options = room.question && Array.isArray(room.question.options) ? room.question.options : [];
    const secretSnap = await battleDb.ref(`battleSecrets/${roomCode}/${round}`).get();
    const secret = secretSnap.exists() ? secretSnap.val() : null;
    if (!secret || !Number.isInteger(secret.answer) || secret.answer < 0 || secret.answer >= options.length || options.length < 2) {
      return res.status(409).json({ ok: false, code: 'ANSWER_KEY_UNAVAILABLE', error: 'مفتاح إجابة الجولة غير صالح.' });
    }

    const answersSnap = await battleDb.ref(`battleAnswers/${roomCode}/${round}`).get();
    const answers = answersSnap.exists() ? (answersSnap.val() || {}) : {};
    const players = room.players || {};
    const deadline = Number(room.roundEndsAt) || 0;
    const now = Date.now();
    const forceExpire = req.body && req.body.forceExpire === true;
    const roundExpired = (deadline > 0 && now >= deadline) || room.answersClosed === true || forceExpire;
    const totalMs = Math.max(1000, (Number(room.roundSec) || 20) * 1000);
    let processed = 0;
    let pending = 0;

    if (roundExpired && !room.answersClosed) {
      await roomRef.update({ answersClosed: true });
    }

    for (const uid of Object.keys(players)) {
      const player = players[uid];
      if (!player || (player.eliminated && !answers[uid])) continue;
      if (Number(player.processedRound) >= round) continue;
      let answer = answers[uid] || null;
      if (!answer && roundExpired) answer = { idx: -1, at: deadline };
      if (!answer) { pending++; continue; }

      const chosenIndex = Number(answer.idx);
      const answeredAt = Number(answer.at);
      const validIndex = Number.isInteger(chosenIndex) && chosenIndex >= 0 && chosenIndex < options.length;
      const ANSWER_WRITE_GRACE_MS = 5000;
      // RTDB ServerValue.TIMESTAMP is resolved when the write reaches Firebase; a tap
      // made just before the deadline can arrive a few seconds late on mobile networks.
      // Allow a small write-delivery grace while still rejecting clearly late/future answers.
      const timedOut = !Number.isFinite(answeredAt) || answeredAt > now + 5000 || chosenIndex < 0;
      const correct = !timedOut && validIndex && chosenIndex === secret.answer;
      const leftMs = Math.max(0, Math.min(totalMs, deadline - answeredAt));
      const speedBonus = correct ? Math.round((leftMs / totalMs) * 6) : 0;
      const streak = correct ? (Number(player.streak) || 0) + 1 : 0;
      const earned = correct ? Math.round((10 + speedBonus) * getBattleStreakMultiplier(streak)) : 0;
      const resultRef = battleDb.ref(`battleSecrets/${roomCode}/${round}/results/${uid}`);
      const resultTxn = await resultRef.transaction((current) => {
        if (current && Number(current.idx) >= 0 && Number(player.processedRound) >= round) {
          return current;
        }
        return {
          idx: Number.isInteger(chosenIndex) ? chosenIndex : -1,
          correct,
          timedOut,
          earned,
          speedBonus,
          multiplier: getBattleStreakMultiplier(streak),
          streak,
          maxStreak: Math.max(Number(player.maxStreak) || 0, streak),
          eliminated: !correct && room.paceMode === 'sudden_death'
        };
      });
      const result = resultTxn.snapshot && resultTxn.snapshot.val();
      if (!result) continue;

      const playerRef = battleDb.ref(`public/battles/${roomCode}/players/${uid}`);
      const playerTxn = await playerRef.transaction((current) => {
        if (!current) current = Object.assign({}, player);
        if (Number(current.processedRound) >= round) return current;
        current.score = (Number(current.score) || 0) + (Number(result.earned) || 0);
        current.streak = Number(result.streak) || 0;
        current.maxStreak = Math.max(Number(current.maxStreak) || 0, Number(result.maxStreak) || 0);
        current.eliminated = !!result.eliminated;
        current.processedRound = round;
        return current;
      });
      if (playerTxn.committed) processed++;
    }

    return res.json({ ok: true, roomCode, round, processed, pending, roundExpired });
  } catch (err) {
    console.error('[battle/process-round]', err && err.message ? err.message : err);
    return res.status(500).json({ ok: false, code: 'BATTLE_SCORING_FAILED', error: 'تعذر اعتماد نتائج الجولة على الخادم.' });
  }
});

// Ensure unknown /api/* paths always return structured JSON (never HTML fallback)
app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, code: 'API_NOT_FOUND', error: 'مسار API غير موجود.' });
});

// Express JSON error middleware so body-parser/size/internal /api/* errors always return JSON
app.use((err, req, res, next) => {
  if (!err) return next();
  if (res.headersSent) return next(err);
  if (err.type === 'entity.too.large' || err.status === 413) {
    return res.status(413).json({
      ok: false,
      code: 'PAYLOAD_TOO_LARGE',
      error: 'حجم البيانات أو الصورة المرسلة كبير جداً (يتجاوز الحد المسموح على الخادم). يرجى تقليل حجم الصورة والمحاولة مجدداً.'
    });
  }
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      ok: false,
      code: 'BAD_JSON_BODY',
      error: 'تنسيق الطلب المرسل إلى الخادم غير صالح (JSON غير سليم).'
    });
  }
  console.error('[server error]', err && err.message ? err.message : err);
  if (req.originalUrl && req.originalUrl.startsWith('/api')) {
    return res.status(Number(err.status) || 500).json({
      ok: false,
      code: 'INTERNAL_SERVER_ERROR',
      error: 'حدث خطأ داخلي في الخادم أثناء معالجة الطلب.'
    });
  }
  return next(err);
});

// Fallback to index.html for root or unknown routes
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Student Platform server listening on http://${HOST}:${PORT}`);
  });
}

module.exports = {
  app,
  server,
  wss,
  verifyFirebaseIdToken,
  verifyWsRoomAccess,
  fetchAuthoritativeUserProfile,
  createRateLimiter,
  requireFirebaseAuth,
  setTestHooks(hooks = {}) {
    if (process.env.NODE_ENV !== 'test') return;
    customTokenVerifier = typeof hooks.verifyIdToken === 'function' ? hooks.verifyIdToken : null;
    customRtdbFetcher = typeof hooks.fetchRtdbJson === 'function' ? hooks.fetchRtdbJson : null;
    customBattleDatabase = hooks.battleDatabase || null;
  }
};
