/* ==========================================================================
   Cloudflare Worker: AI proxy (Authenticated + Rate-Limited)
   Keeps the AI API key on the server. Verifies Firebase ID Token on every call.

   Setup:
   1. npx wrangler init ai-proxy  (choose "Hello World" worker) and paste this file.
   2. Secrets:   npx wrangler secret put GEMINI_API_KEY
   3. Vars in wrangler.toml:
        [vars]
        ALLOWED_ORIGIN = "https://ben7830aoks-a11y.github.io"
        FIREBASE_PROJECT_ID = "smart-student-platform-f6eaf"
        AI_MODEL = "gemini-1.5-flash"
   4. npx wrangler deploy
   ========================================================================== */

const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const DEFAULT_PROJECT_ID = 'smart-student-platform-f6eaf';
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 30;

let jwksCache = { keys: new Map(), expiresAt: 0 };
const rateLimitMap = new Map();

function base64UrlToUint8Array(b64u) {
    const b64 = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}

function decodeBase64UrlJson(b64u) {
    const bytes = base64UrlToUint8Array(b64u);
    return JSON.parse(new TextDecoder().decode(bytes));
}

async function getFirebasePublicKeys() {
    const now = Date.now();
    if (jwksCache.keys.size > 0 && now < jwksCache.expiresAt) {
        return jwksCache.keys;
    }
    const res = await fetch(FIREBASE_JWKS_URL);
    if (!res.ok) throw new Error('Unable to fetch Firebase JWKS');
    const body = await res.json();
    const nextMap = new Map();
    for (const jwk of (body && Array.isArray(body.keys) ? body.keys : [])) {
        if (!jwk || !jwk.kid) continue;
        const key = await crypto.subtle.importKey(
            'jwk',
            jwk,
            { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
            false,
            ['verify']
        );
        nextMap.set(jwk.kid, key);
    }
    const cc = res.headers.get('Cache-Control') || '';
    const maxAgeMatch = cc.match(/max-age=(\d+)/i);
    const ttlMs = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) * 1000 : 300_000;
    jwksCache = { keys: nextMap, expiresAt: now + ttlMs };
    return nextMap;
}

export async function verifyFirebaseIdToken(token, projectId = DEFAULT_PROJECT_ID) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.trim().split('.');
    if (parts.length !== 3) return null;

    let header;
    let payload;
    try {
        header = decodeBase64UrlJson(parts[0]);
        payload = decodeBase64UrlJson(parts[1]);
    } catch (_) {
        return null;
    }

    if (!header || header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload || typeof payload !== 'object') return null;
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
    if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) return null;

    const keys = await getFirebasePublicKeys();
    const cryptoKey = keys.get(header.kid);
    if (!cryptoKey) return null;

    const signedData = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const signature = base64UrlToUint8Array(parts[2]);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, signature, signedData);
    if (!valid) return null;

    return {
        uid: payload.user_id || payload.sub,
        email: payload.email || '',
        name: payload.name || ''
    };
}

function checkRateLimit(uid) {
    const now = Date.now();
    // Expire old identities instead of clearing the whole map: clearing it would
    // reset every active user's quota when an attacker creates many identities.
    if (rateLimitMap.size >= 5000) {
        for (const [key, entry] of rateLimitMap) {
            if (now - entry.windowStart >= RATE_WINDOW_MS) rateLimitMap.delete(key);
        }
    }

    const entry = rateLimitMap.get(uid);
    if (!entry || now - entry.windowStart >= RATE_WINDOW_MS) {
        // Bound memory under high-cardinality traffic. Fail closed for new UIDs
        // until an expired slot is available rather than evicting active quotas.
        if (!entry && rateLimitMap.size >= 10000) return false;
        rateLimitMap.set(uid, { windowStart: now, count: 1 });
        return true;
    }
    if (entry.count >= RATE_MAX_REQUESTS) return false;
    entry.count++;
    return true;
}

function jsonResponse(data, status, corsHeaders) {
    return new Response(JSON.stringify(data), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
}

const DEFAULT_ALLOWED_ORIGINS = [
    'https://ben7830aoks-a11y.github.io',
    'https://ben7830aoks-a11y.github.io' // GitHub Pages deployment origin (kept explicit for Worker config parity)
];
const SAFE_CORS_REQUEST_HEADERS = new Set(['content-type', 'authorization']);

function normalizeOrigin(raw) {
    return String(raw || '').trim().replace(/\/+$/, '');
}

function isLocalDevOrigin(origin) {
    if (!origin) return false;
    try {
        const u = new URL(origin);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
        const h = u.hostname.toLowerCase();
        return h === 'localhost' || h === '127.0.0.1';
    } catch (_) {
        return false;
    }
}

function buildCorsContext(request, env) {
    const origin = normalizeOrigin(request.headers.get('Origin') || '');
    const rawAllowed = (env && (env.ALLOWED_ORIGINS || env.ALLOWED_ORIGIN)) || '';
    const configuredList = String(rawAllowed)
        .split(',')
        .map(normalizeOrigin)
        .filter(Boolean);
    const allowedSet = new Set([...DEFAULT_ALLOWED_ORIGINS, ...configuredList]);
    const isOriginAllowed = Boolean(origin && (allowedSet.has(origin) || isLocalDevOrigin(origin)));

    const requestedHeaders = String(request.headers.get('Access-Control-Request-Headers') || '')
        .split(',')
        .map((h) => h.trim())
        .filter((h) => SAFE_CORS_REQUEST_HEADERS.has(h.toLowerCase()));
    const allowHeaders = Array.from(new Set([
        'Content-Type',
        'Authorization',
        'authorization',
        ...requestedHeaders
    ])).join(', ');

    const corsHeaders = {
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Credentials': 'false',
        'Access-Control-Allow-Headers': allowHeaders,
        'Access-Control-Max-Age': '86400',
        'Vary': 'Origin, Access-Control-Request-Headers'
    };
    if (isOriginAllowed && origin) {
        corsHeaders['Access-Control-Allow-Origin'] = origin;
    }
    return { origin, isOriginAllowed, corsHeaders };
}

export default {
    async fetch(request, env) {
        const { origin, isOriginAllowed, corsHeaders } = buildCorsContext(request, env || {});

        if (request.method === 'OPTIONS') {
            if (origin && !isOriginAllowed) {
                return new Response(null, { status: 403, headers: { ...corsHeaders, 'Vary': 'Origin, Access-Control-Request-Headers' } });
            }
            return new Response(null, { status: 204, headers: corsHeaders });
        }
        if (request.method !== 'POST') {
            return jsonResponse({ ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Method not allowed' }, 405, corsHeaders);
        }
        if (!isOriginAllowed) {
            return jsonResponse({ ok: false, code: 'FORBIDDEN_ORIGIN', error: 'Origin not allowed' }, 403, corsHeaders);
        }

        const authHeader = request.headers.get('Authorization') || '';
        const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
        const idToken = bearerMatch ? bearerMatch[1].trim() : '';
        if (!idToken) {
            return jsonResponse({
                ok: false,
                code: 'UNAUTHORIZED',
                error: 'مطلوب رمز مصادقة Firebase (Authorization: Bearer <token>).'
            }, 401, corsHeaders);
        }

        const projectId = String(env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID).trim();
        let authUser = null;
        try {
            authUser = await verifyFirebaseIdToken(idToken, projectId);
        } catch (_) {
            authUser = null;
        }
        if (!authUser || !authUser.uid) {
            return jsonResponse({
                ok: false,
                code: 'INVALID_AUTH_TOKEN',
                error: 'رمز المصادقة غير صالح أو منتهي الصلاحية.'
            }, 401, corsHeaders);
        }

        if (!checkRateLimit(authUser.uid)) {
            return jsonResponse({
                ok: false,
                code: 'RATE_LIMITED',
                error: 'تم تجاوز حد الطلبات المسموح به مؤقتاً. حاول بعد قليل.'
            }, 429, corsHeaders);
        }

        // Reject oversized request bodies before JSON parsing to limit memory
        // pressure from prompt/history/image payloads (including chunked requests).
        const declaredLength = Number(request.headers.get('Content-Length') || 0);
        const MAX_REQUEST_BYTES = 1_500_000;
        if (declaredLength > MAX_REQUEST_BYTES) {
            return jsonResponse({ ok: false, code: 'PAYLOAD_TOO_LARGE', error: 'Request body too large' }, 413, corsHeaders);
        }

        let body;
        try {
            const rawBody = await request.text();
            if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
                return jsonResponse({ ok: false, code: 'PAYLOAD_TOO_LARGE', error: 'Request body too large' }, 413, corsHeaders);
            }
            body = JSON.parse(rawBody);
            if (!body || typeof body !== 'object' || Array.isArray(body)) {
                return jsonResponse({ ok: false, code: 'BAD_JSON', error: 'JSON object required' }, 400, corsHeaders);
            }
        } catch (_) {
            return jsonResponse({ ok: false, code: 'BAD_JSON', error: 'Bad JSON' }, 400, corsHeaders);
        }
        const prompt = String((body && body.prompt) || '').slice(0, 12000).trim();
        if (!prompt) {
            return jsonResponse({ ok: false, code: 'EMPTY_PROMPT', error: 'Empty prompt' }, 400, corsHeaders);
        }

        if (!env.GEMINI_API_KEY) {
            return jsonResponse({ ok: false, code: 'MISSING_API_KEY', error: 'AI service not configured' }, 503, corsHeaders);
        }

        const parts = [{ text: prompt }];
        if (body && Array.isArray(body.images)) {
            for (const img of body.images.slice(0, 4)) {
                if (img && typeof img.mime === 'string' && typeof img.data === 'string' && /^image\/(png|jpeg|jpg|webp)$/i.test(img.mime)) {
                    parts.push({
                        inlineData: {
                            mimeType: img.mime === 'image/jpg' ? 'image/jpeg' : img.mime,
                            data: img.data
                        }
                    });
                }
            }
        }

        const contents = [];
        if (body && Array.isArray(body.history)) {
            for (const turn of body.history.slice(-10)) {
                if (!turn || typeof turn.text !== 'string' || !turn.text.trim()) continue;
                contents.push({
                    role: turn.role === 'model' || turn.role === 'assistant' ? 'model' : 'user',
                    parts: [{ text: turn.text.slice(0, 3000) }]
                });
            }
        }
        contents.push({ role: 'user', parts });

        const model = env.AI_MODEL || 'gemini-1.5-flash';
        const reqPayload = { contents };
        if (body && typeof body.systemInstruction === 'string' && body.systemInstruction.trim()) {
            reqPayload.systemInstruction = { parts: [{ text: body.systemInstruction.slice(0, 3000) }] };
        }

        let upstream;
        try {
            upstream = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(reqPayload),
                    signal: AbortSignal.timeout(45_000)
                }
            );
        } catch (_) {
            return jsonResponse({ ok: false, code: 'UPSTREAM_UNAVAILABLE', error: 'AI service temporarily unavailable' }, 502, corsHeaders);
        }
        if (!upstream.ok) {
            return jsonResponse({ ok: false, code: 'UPSTREAM_ERROR', error: 'Upstream AI error' }, 502, corsHeaders);
        }
        const data = await upstream.json();
        const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
        return jsonResponse({ ok: true, text }, 200, corsHeaders);
    }
};
