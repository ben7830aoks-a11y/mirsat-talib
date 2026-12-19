const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { WebSocket } = require('ws');

function loadRules() {
    const rulesPath = path.resolve(__dirname, '../database.rules.json');
    assert.equal(fs.existsSync(rulesPath), true);
    return JSON.parse(fs.readFileSync(rulesPath, 'utf8')).rules;
}

test('Security Audit: Firebase RTDB rules remove parent wildcards and protect studentIndex', () => {
    const rules = loadRules();

    // Parent-level .read/.write must NOT exist on sensitive multi-user containers
    for (const container of ['conversations', 'messages', 'submissions', 'examSubmissions', 'exerciseComments']) {
        assert.ok(rules[container], `Missing ${container} rules`);
        assert.equal(rules[container]['.read'], undefined, `${container} must not allow parent .read`);
        assert.equal(rules[container]['.write'], undefined, `${container} must not allow parent .write`);
    }

    // studentIndex must forbid overwriting an existing studentId or hijacking another UID
    assert.equal(rules.studentIndex['.read'], undefined, 'studentIndex must not expose the whole directory');
    assert.equal(rules.studentIndex['$studentId']['.read'], 'auth != null', 'authenticated users may check a single ID');
    assert.equal(
        rules.studentIndex['$studentId']['.write'],
        'auth != null && (!data.exists() && newData.val() == auth.uid)'
    );
    assert.equal(
        rules.studentIndex['$studentId']['.validate'],
        'newData.isString() && newData.val() == auth.uid'
    );

    // Invite records use fromUid in battle/group flows; allow sender creation
    // and sender-owned updates while retaining recipient inbox control.
    for (const path of ['invites', 'groupInvites']) {
        assert.equal(rules.public[path]['$uid']['.write'], undefined, `${path}: no broad inbox-level write permission`);
        const inviteRule = rules.public[path]['$uid']['$inviteId'];
        const writeRule = inviteRule['.write'];
        assert.match(writeRule, /!data\.exists\(\)/, `${path}: sender creation only`);
        assert.match(writeRule, /newData\.child\('fromUid'\)\.val\(\) == auth\.uid/, `${path}: sender must match authenticated UID on create`);
        assert.match(writeRule, /data\.child\('fromUid'\)\.val\(\) == auth\.uid/, `${path}: existing sender owns updates`);
        assert.match(writeRule, /auth\.uid == \$uid/, `${path}: recipient manages own inbox`);
        assert.match(inviteRule['.validate'], /newData\.child\('fromUid'\)\.val\(\) == data\.child\('fromUid'\)\.val\(\)/, `${path}: fromUid cannot be changed after creation`);
        assert.match(inviteRule['.validate'], /newData\.child\('senderUid'\)\.val\(\) == data\.child\('senderUid'\)\.val\(\)/, `${path}: senderUid cannot be changed after creation`);
    }

    // Group messages must bind the sender to auth.uid, keep sender identity immutable,
    // and validate bounded text plus a numeric timestamp.
    const messageRule = rules.messages['$gid']['$msgId'];
    assert.match(messageRule['.validate'], /newData\.child\('senderId'\)\.val\(\) == auth\.uid/);
    assert.match(messageRule['.validate'], /!data\.exists\(\) \|\| newData\.child\('senderId'\)\.val\(\) == data\.child\('senderId'\)\.val\(\)/);
    assert.match(messageRule['.validate'], /newData\.child\('text'\)\.isString\(\)/);
    assert.match(messageRule['.validate'], /newData\.child\('text'\)\.val\(\)\.length <= 500/);
    assert.match(messageRule['.validate'], /newData\.child\('createdAt'\)\.isNumber\(\)/);

    // Students may create/update their own practice history but cannot overwrite teacher-graded results.
    assert.equal(rules.userExamResults['$studentUid']['.write'], undefined);
    const examResultWrite = rules.userExamResults['$studentUid']['$exerciseId']['.write'];
    assert.match(examResultWrite, /auth\.uid == \$studentUid/);
    assert.match(examResultWrite, /data\.child\('gradedByTeacher'\)\.val\(\) != true/);
    assert.match(examResultWrite, /root\.child\('teachers'\)\.child\(auth\.uid\)\.exists\(\)/);
    assert.match(rules.userExamResults['$studentUid']['$exerciseId']['.validate'], /gradedByTeacher.*root\.child\('teachers'\)/, 'students cannot mark their own results as teacher-graded');

    // Private per-user paths
    assert.equal(rules.userNotes['$uid']['.read'], 'auth != null && auth.uid == $uid');
    assert.equal(rules.userNotes['$uid']['.write'], 'auth != null && auth.uid == $uid');
    assert.equal(rules.users['$uid']['.read'], 'auth != null && auth.uid == $uid');
    assert.equal(rules.users['$uid']['.write'], 'auth != null && auth.uid == $uid');
    assert.equal(rules.notifications['$uid']['.read'], 'auth != null && auth.uid == $uid');

    const battleRule = rules.public.battles['$roomCode'];
    const battleAnswerRule = rules.battleAnswers['$roomCode']['$round']['$uid'];
    assert.match(battleRule['.write'], /!data\.exists\(\).*newData\.child\('hostUid'\)/, 'battle room root write is create-only; updates must use scoped child rules');
    assert.doesNotMatch(battleRule['.write'], /^auth != null$/, 'battle room root must not allow any authenticated user to write');
    assert.match(battleRule.players['$playerUid']['.write'], /auth\.uid == \$playerUid/, 'players may write only their own player node');
    assert.match(battleRule.players['$playerUid']['.validate'], /newData\.child\('score'\)\.val\(\) == data\.child\('score'\)\.val\(\)/, 'clients cannot change score while a match is active');
    assert.doesNotMatch(battleRule['.write'], /^auth != null && \(data/, 'battle root must not grant host a cascading write permission');
    assert.match(battleRule.players['$playerUid']['.validate'], /newData\.child\('processedRound'\)\.val\(\) == data\.child\('processedRound'\)\.val\(\)/, 'players cannot mark their own answers as processed');
    assert.match(battleRule.players['$playerUid']['.validate'], /newData\.child\('streak'\)\.val\(\) == data\.child\('streak'\)\.val\(\)/, 'players cannot forge streak statistics');
    assert.match(battleRule.players['$playerUid']['.write'], /status.*!= 'playing'/, 'host may only update player profile/stats outside an active match');
    assert.match(battleRule.players['$playerUid']['.write'], /status.*waiting/, 'new players may join only while the room is waiting');
    assert.match(battleAnswerRule['.write'], /auth\.uid == \$uid/, 'players may write only their own private answer node');
    assert.match(battleAnswerRule['.write'], /!data\.exists\(\)/, 'a player cannot overwrite an answer already submitted for the round');
    assert.match(battleAnswerRule['.write'], /players.*exists\(\)/, 'only room members may submit answers');
    assert.match(battleAnswerRule['.write'], /eliminated.*!= true/, 'eliminated players cannot submit new answers');
    assert.match(battleAnswerRule['.write'], /answersClosed.*!= true/, 'players cannot answer after the host closes a round');
    assert.match(battleAnswerRule['.write'], /round.*==.*round/, 'answers must target the active round only');
    assert.match(battleAnswerRule['.write'], /roundEndsAt/, 'answer submissions must respect the round deadline');
    assert.match(battleRule.extraTimeRequests['$round']['$uid']['.write'], /!data\.exists\(\)/, 'extra-time request is one-time per player per round');
    assert.ok(battleRule.extraTimeRequests, 'players must use the controlled extra-time request path');
    assert.match(battleAnswerRule['.validate'], /!newData\.hasChild\('correct'\)/, 'players cannot submit their own correctness result');
    assert.match(battleAnswerRule['.validate'], /!newData\.hasChild\('earned'\)/, 'players cannot submit their own score');
    assert.match(battleAnswerRule['.validate'], /newData\.child\('at'\)\.val\(\) >= now - 5000/, 'answer timestamps must be server-time bounded');
    assert.match(battleAnswerRule['.validate'], /% 1 == 0/, 'answer index must be an integer');
    assert.ok(rules.battleSecrets && rules.battleLifelines, 'private battle answer and lifeline paths must be protected');
    assert.match(rules.battleSecrets['$roomCode']['$round']['.write'], /!data\.exists\(\)/, 'answer keys may be created once but not replaced by the host');
    assert.equal(rules.battleSecrets['$roomCode']['$round'].results['.write'], 'false', 'round results are server-owned and cannot be forged by host clients');
    assert.ok(rules.battleAnswers, 'battle answers must be stored outside the publicly readable room');
    assert.equal(battleRule.answers, undefined, 'public room rules must not expose the answer collection');
    const battleClient = fs.readFileSync(path.resolve(__dirname, '../battle-v2.js'), 'utf8');
    assert.match(battleClient, /battleAnswers\/\$\{roomCode\}/, 'client must use the private battle answer path');
    assert.match(battleClient, /extraTimeRequests\/\$\{r\}\/\$\{me\(\)\}/, 'client extra-time request must be scoped to the active round');
    assert.match(battleClient, /delete publicQuestion\.answer/, 'multiplayer question payload must omit the answer key');
    assert.match(battleClient, /\/api\/battle\/process-round/, 'multiplayer scoring must be requested from the backend');
    assert.doesNotMatch(battleClient, /current\.score = \(Number\(current\.score\)/, 'browser code must not calculate or write trusted scores');
    assert.match(battleClient, /\/api\/battle\/reset-match/, 'browser rematch reset must use the trusted backend');
    const serverSource = fs.readFileSync(path.resolve(__dirname, '../server.js'), 'utf8');
    assert.match(serverSource, /app\.post\('\/api\/battle\/process-round', requireFirebaseAuth/, 'battle scoring endpoint must require Firebase authentication');
    assert.match(serverSource, /app\.post\('\/api\/battle\/reset-match', requireFirebaseAuth/, 'battle rematch reset endpoint must require Firebase authentication');
    assert.match(serverSource, /room\.hostUid !== req\.authUser\.uid/, 'only the authenticated room host may request scoring');
    assert.match(serverSource, /resultRef\.transaction/, 'round results must be persisted idempotently on the server');
    assert.match(serverSource, /playerRef\.transaction/, 'player score updates must use server-side transactions');
    assert.match(serverSource, /roundEndsAt: Date\.now\(\) \+ roundSec \* 1000/, 'server must set the authoritative round deadline using its own clock');
    assert.match(battleClient, /host-device time is not authoritative/, 'client must not assign the multiplayer round deadline from the host clock');
    assert.match(serverSource, /getBattleStreakMultiplier/, 'server must apply the existing streak multiplier');
    assert.match(battleClient, /x\.options\.length === 4/, 'AI-generated questions must have exactly four options');
    assert.match(battleClient, /Number\.isInteger\(x\.answer\).*x\.answer < 4/, 'AI-generated answer index must be a valid option index');
    assert.equal(rules.studentSubmissions['$studentUid']['.write'], undefined, 'studentSubmissions must not have broad parent writes');
    const studentSubRule = rules.studentSubmissions['$studentUid']['$subId']['.write'];
    assert.match(studentSubRule, /!data\.exists\(\)/, 'student may only create a new submission, not overwrite a graded one');
    assert.match(studentSubRule, /auth\.uid == \$studentUid/, 'student write must be scoped to their own UID');
    assert.match(studentSubRule, /newData\.child\('studentUid'\)\.val\(\) == auth\.uid/, 'submission must bind to authenticated student');
    assert.match(studentSubRule, /!newData\.hasChild\('score'\)/, 'student cannot submit their own score');
    assert.match(studentSubRule, /!newData\.hasChild\('grade'\)/, 'student cannot submit their own grade');

    for (const path of ['submissions', 'examSubmissions']) {
        const rule = rules[path]['$subId']['.write'];
        assert.match(rule, /!data\.hasChild\('score'\)/, `${path}: student cannot modify a graded record`);
        assert.match(rule, /newData\.child\('studentUid'\)\.val\(\) == auth\.uid/, `${path}: student identity must remain owner`);
    }

});

test('Security Audit: AiService never reads or sends client API keys', () => {
    const AiService = require('../ai-service.js');
    assert.equal(AiService.resolveClientApiKey(), '');
});

test('Security Audit: Server HTTP & WebSocket authentication, ownership, caching, and room authorization', async (t) => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';

    const srvMod = require('../server.js');
    const TOKENS = {
        'valid-token-alice-1234567890': { uid: 'uid_alice', email: 'alice@example.com', name: 'Alice' },
        'valid-token-bob-123456789012': { uid: 'uid_bob', email: 'bob@example.com', name: 'Bob' },
        'valid-token-charlie-123456': { uid: 'uid_charlie', email: 'charlie@example.com', name: 'Charlie' }
    };
    const battleState = {
        'public/battles/ROOMSECURE': {
            hostUid: 'uid_alice', status: 'playing', round: 1, roundSec: 20,
            roundEndsAt: Date.now() + 15000, paceMode: 'standard',
            question: { options: ['A', 'B', 'C', 'D'] },
            players: {
                uid_alice: { name: 'Alice', score: 0, streak: 0, maxStreak: 0, processedRound: 0, eliminated: false },
                uid_bob: { name: 'Bob', score: 0, streak: 0, maxStreak: 0, processedRound: 0, eliminated: false }
            }
        },
        'battleSecrets/ROOMSECURE/1': { answer: 2 },
        'battleAnswers/ROOMSECURE/1': { uid_alice: { idx: 2, at: Date.now() - 1000 } },
        'public/battles/ROOMSECURE/players/uid_alice': { name: 'Alice', score: 0, streak: 0, maxStreak: 0, processedRound: 0, eliminated: false },
        'public/battles/ROOMSECURE/players/uid_bob': { name: 'Bob', score: 0, streak: 0, maxStreak: 0, processedRound: 0, eliminated: false }
    };
    const battleDatabase = {
        ref(rtdbPath) {
            return {
                async get() {
                    const value = battleState[rtdbPath];
                    return { exists: () => value !== undefined, val: () => value === undefined ? null : structuredClone(value) };
                },
                async remove() { delete battleState[rtdbPath]; },
                async update(updates) {
                    if (!battleState[rtdbPath] || typeof battleState[rtdbPath] !== 'object') {
                        battleState[rtdbPath] = {};
                    }
                    Object.assign(battleState[rtdbPath], updates);
                },
                async transaction(updater) {
                    const current = battleState[rtdbPath] === undefined ? null : structuredClone(battleState[rtdbPath]);
                    const next = updater(current);
                    if (next === undefined) {
                        return { committed: false, snapshot: { exists: () => current !== null, val: () => current } };
                    }
                    battleState[rtdbPath] = structuredClone(next);
                    return { committed: true, snapshot: { exists: () => true, val: () => structuredClone(next) } };
                }
            };
        }
    };
    const MOCK_RTDB = {
        'users/uid_alice': { username: 'أليس الحقيقية', studentId: '654321' },
        'users/uid_bob': { username: 'بوب الحقيقي', studentId: '123456' },
        'conversations/grp_allowed': { createdBy: 'uid_alice', members: { uid_alice: true, uid_bob: true } },
        'conversations/grp_secret': { createdBy: 'uid_charlie', members: { uid_charlie: true } },
        'conversations/dm_uid_alice_uid_bob': { type: 'direct', createdBy: 'uid_alice', members: { uid_alice: true, uid_bob: true } },
        'public/battles/ROOMALICE': { players: { uid_alice: { name: 'Alice' } } },
        'public/battles/ROOMBOB': { players: { uid_bob: { name: 'Bob' } } }
    };

    srvMod.setTestHooks({
        verifyIdToken: async (tok) => {
            if (!TOKENS[tok]) throw new Error('Invalid test token');
            return TOKENS[tok];
        },
        fetchRtdbJson: async (rtdbPath) => MOCK_RTDB[rtdbPath] || null,
        battleDatabase
    });

    await new Promise((resolve) => srvMod.server.listen(0, '127.0.0.1', resolve));
    const addr = srvMod.server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const wsBaseUrl = `ws://127.0.0.1:${addr.port}/ws`;

    t.after(async () => {
        srvMod.setTestHooks({});
        process.env.NODE_ENV = prevEnv;
        for (const client of srvMod.wss.clients) {
            try { client.terminate(); } catch (_) {}
        }
        await new Promise((resolve) => srvMod.server.close(() => resolve()));
    });

    // CORS must allow the actual Pages origin but must not trust arbitrary hosted tenants.
    const trustedPreflight = await fetch(`${baseUrl}/api/images`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://ben7830aoks-a11y.github.io', 'Access-Control-Request-Method': 'POST' }
    });
    assert.equal(trustedPreflight.status, 204);
    assert.equal(trustedPreflight.headers.get('access-control-allow-origin'), 'https://ben7830aoks-a11y.github.io');

    for (const origin of ['https://attacker.github.io', 'https://untrusted.run.app']) {
        const untrustedPreflight = await fetch(`${baseUrl}/api/images`, {
            method: 'OPTIONS',
            headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' }
        });
        assert.equal(untrustedPreflight.status, 204);
        assert.equal(untrustedPreflight.headers.get('access-control-allow-origin'), null,
            `CORS must not trust arbitrary hosted origin: ${origin}`);
    }

    // 1. All AI routes must return 401 when unauthenticated or given an invalid token
    for (const ep of ['/api/ai-proxy', '/api/ai-grade-paper', '/api/ai-video-assist', '/api/ai-transcribe', '/api/ai-tts']) {
        const res = await fetch(`${baseUrl}${ep}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-nvidia-api-key': 'nvapi-spoofed-client-key' },
            body: JSON.stringify({ prompt: 'مرحبا', text: 'مرحبا' })
        });
        assert.equal(res.status, 401, `${ep} must reject unauthenticated requests with 401`);
    }

    // Voice notes are bound to an authoritative conversation membership.
    const voiceUpload = await fetch(`${baseUrl}/api/voice-notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-alice-1234567890' },
        body: JSON.stringify({
            mime: 'audio/webm',
            dataBase64: Buffer.from('voice-note-test').toString('base64'),
            durationSec: 3,
            roomId: 'grp_allowed'
        })
    });
    assert.equal(voiceUpload.status, 200);
    const voicePayload = await voiceUpload.json();
    assert.ok(voicePayload.id);

    const voiceWithoutContext = await fetch(`${baseUrl}/api/voice-notes/${voicePayload.id}`, {
        headers: { 'Authorization': 'Bearer valid-token-alice-1234567890' }
    });
    assert.equal(voiceWithoutContext.status, 403);

    const voiceWrongRoom = await fetch(`${baseUrl}/api/voice-notes/${voicePayload.id}?roomId=grp_secret`, {
        headers: { 'Authorization': 'Bearer valid-token-bob-123456789012' }
    });
    assert.equal(voiceWrongRoom.status, 403);

    const voiceOwnerRead = await fetch(`${baseUrl}/api/voice-notes/${voicePayload.id}?roomId=grp_allowed`, {
        headers: { 'Authorization': 'Bearer valid-token-alice-1234567890' }
    });
    assert.equal(voiceOwnerRead.status, 200);
    assert.equal(await voiceOwnerRead.text(), 'voice-note-test');

    const voiceRecipientRead = await fetch(`${baseUrl}/api/voice-notes/${voicePayload.id}?roomId=grp_allowed`, {
        headers: { 'Authorization': 'Bearer valid-token-bob-123456789012' }
    });
    assert.equal(voiceRecipientRead.status, 200, 'authorized group members must still hear one another voice notes');

    const voiceUnauthorizedUpload = await fetch(`${baseUrl}/api/voice-notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-alice-1234567890' },
        body: JSON.stringify({
            mime: 'audio/webm',
            dataBase64: Buffer.from('not-authorized').toString('base64'),
            durationSec: 2,
            roomId: 'grp_secret'
        })
    });
    assert.equal(voiceUnauthorizedUpload.status, 403);

    const secretVoiceUpload = await fetch(`${baseUrl}/api/voice-notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-charlie-123456' },
        body: JSON.stringify({
            mime: 'audio/webm',
            dataBase64: Buffer.from('secret-room-voice').toString('base64'),
            durationSec: 2,
            roomId: 'grp_secret'
        })
    });
    assert.equal(secretVoiceUpload.status, 200);
    const secretVoice = await secretVoiceUpload.json();

    const voiceUnauthorizedRead = await fetch(`${baseUrl}/api/voice-notes/${secretVoice.id}?roomId=grp_secret`, {
        headers: { 'Authorization': 'Bearer valid-token-bob-123456789012' }
    });
    assert.equal(voiceUnauthorizedRead.status, 403, 'a logged-in non-member cannot read another group voice note');

    const voiceUnauthorizedTranscribe = await fetch(`${baseUrl}/api/ai-transcribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-bob-123456789012' },
        body: JSON.stringify({ voiceNoteId: secretVoice.id, roomId: 'grp_secret' })
    });
    assert.equal(voiceUnauthorizedTranscribe.status, 403);

    const dmVoiceUpload = await fetch(`${baseUrl}/api/voice-notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-alice-1234567890' },
        body: JSON.stringify({
            mime: 'audio/webm',
            dataBase64: Buffer.from('direct-message-voice').toString('base64'),
            durationSec: 2,
            roomId: 'dm_uid_alice_uid_bob'
        })
    });
    assert.equal(dmVoiceUpload.status, 200);
    const dmVoice = await dmVoiceUpload.json();
    const dmVoiceRecipientRead = await fetch(`${baseUrl}/api/voice-notes/${dmVoice.id}?roomId=dm_uid_alice_uid_bob`, {
        headers: { 'Authorization': 'Bearer valid-token-bob-123456789012' }
    });
    assert.equal(dmVoiceRecipientRead.status, 200, 'direct-message recipients must still hear voice notes');

    const studyVoiceUpload = await fetch(`${baseUrl}/api/voice-notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-bob-123456789012' },
        body: JSON.stringify({
            mime: 'audio/webm',
            dataBase64: Buffer.from('study-room-voice').toString('base64'),
            durationSec: 2,
            roomId: 'study:general-study-room'
        })
    });
    assert.equal(studyVoiceUpload.status, 200);
    const studyVoice = await studyVoiceUpload.json();
    const studyVoiceRead = await fetch(`${baseUrl}/api/voice-notes/${studyVoice.id}?roomId=study:general-study-room`, {
        headers: { 'Authorization': 'Bearer valid-token-alice-1234567890' }
    });
    assert.equal(studyVoiceRead.status, 200, 'authenticated study-room users must retain access to public study-channel voice notes');

    const badAuthAi = await fetch(`${baseUrl}/api/ai-proxy`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer invalid-token-value-123456'
        },
        body: JSON.stringify({ prompt: 'مرحبا' })
    });
    assert.equal(badAuthAi.status, 401);

    // Server-side battle scoring: authenticated host only, idempotent transactions.
    const unauthBattleScore = await fetch(`${baseUrl}/api/battle/process-round`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomCode: 'ROOMSECURE', round: 1 })
    });
    assert.equal(unauthBattleScore.status, 401);

    const nonHostBattleScore = await fetch(`${baseUrl}/api/battle/process-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-bob-123456789012' },
        body: JSON.stringify({ roomCode: 'ROOMSECURE', round: 1 })
    });
    assert.equal(nonHostBattleScore.status, 403);

    const hostBattleScore = await fetch(`${baseUrl}/api/battle/process-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-alice-1234567890' },
        body: JSON.stringify({ roomCode: 'ROOMSECURE', round: 1 })
    });
    assert.equal(hostBattleScore.status, 200);
    const scorePayload = await hostBattleScore.json();
    assert.equal(scorePayload.processed, 1);
    assert.equal(scorePayload.pending, 1);
    assert.equal(battleState['public/battles/ROOMSECURE/players/uid_alice'].processedRound, 1);
    assert.ok(battleState['public/battles/ROOMSECURE/players/uid_alice'].score > 0);
    assert.equal(battleState['public/battles/ROOMSECURE/players/uid_bob'].score, 0);
    const scoreAfterFirstRun = battleState['public/battles/ROOMSECURE/players/uid_alice'].score;
    const repeatBattleScore = await fetch(`${baseUrl}/api/battle/process-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-alice-1234567890' },
        body: JSON.stringify({ roomCode: 'ROOMSECURE', round: 1 })
    });
    assert.equal(repeatBattleScore.status, 200);
    assert.equal(battleState['public/battles/ROOMSECURE/players/uid_alice'].score, scoreAfterFirstRun, 'reprocessing the same round must not award duplicate points');
    const activeReset = await fetch(`${baseUrl}/api/battle/reset-match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-alice-1234567890' },
        body: JSON.stringify({ roomCode: 'ROOMSECURE' })
    });
    assert.equal(activeReset.status, 409, 'active matches must not be reset');
    battleState['public/battles/ROOMSECURE'].status = 'finished';
    const nonHostReset = await fetch(`${baseUrl}/api/battle/reset-match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-bob-123456789012' },
        body: JSON.stringify({ roomCode: 'ROOMSECURE' })
    });
    assert.equal(nonHostReset.status, 403);
    const hostReset = await fetch(`${baseUrl}/api/battle/reset-match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-alice-1234567890' },
        body: JSON.stringify({ roomCode: 'ROOMSECURE' })
    });
    assert.equal(hostReset.status, 200);
    assert.equal(battleState['public/battles/ROOMSECURE/players/uid_alice'].score, 0);
    assert.equal(battleState['public/battles/ROOMSECURE/players/uid_alice'].processedRound, 0);

    // Streak multiplier and speed bonus must preserve the existing battle formula.
    const streakDeadline = Date.now() + 10000;
    battleState['public/battles/ROOMSTREAK'] = {
        hostUid: 'uid_alice', status: 'playing', round: 2, roundSec: 20,
        roundEndsAt: streakDeadline, paceMode: 'standard',
        question: { options: ['A', 'B', 'C', 'D'] },
        players: {
            uid_alice: { name: 'Alice', score: 10, streak: 2, maxStreak: 2, processedRound: 1, eliminated: false }
        }
    };
    battleState['battleSecrets/ROOMSTREAK/2'] = { answer: 1 };
    battleState['battleAnswers/ROOMSTREAK/2'] = { uid_alice: { idx: 1, at: streakDeadline - 10000 } };
    battleState['public/battles/ROOMSTREAK/players/uid_alice'] = {
        name: 'Alice', score: 10, streak: 2, maxStreak: 2, processedRound: 1, eliminated: false
    };
    const streakScore = await fetch(`${baseUrl}/api/battle/process-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-alice-1234567890' },
        body: JSON.stringify({ roomCode: 'ROOMSTREAK', round: 2 })
    });
    assert.equal(streakScore.status, 200);
    const streakPlayer = battleState['public/battles/ROOMSTREAK/players/uid_alice'];
    assert.equal(streakPlayer.streak, 3);
    assert.equal(streakPlayer.score, 28, '10 base + 3 speed bonus, multiplied by 1.4, adds 18 points');
    assert.equal(battleState['battleSecrets/ROOMSTREAK/2/results/uid_alice'].speedBonus, 3);
    assert.equal(battleState['battleSecrets/ROOMSTREAK/2/results/uid_alice'].earned, 18);

    // Sudden-death incorrect answers must eliminate the player and reset their streak.
    const suddenDeadline = Date.now() + 10000;
    battleState['public/battles/ROOMSUDDEN'] = {
        hostUid: 'uid_alice', status: 'playing', round: 1, roundSec: 20,
        roundEndsAt: suddenDeadline, paceMode: 'sudden_death',
        question: { options: ['A', 'B', 'C', 'D'] },
        players: {
            uid_alice: { name: 'Alice', score: 0, streak: 2, maxStreak: 2, processedRound: 0, eliminated: false }
        }
    };
    battleState['battleSecrets/ROOMSUDDEN/1'] = { answer: 2 };
    battleState['battleAnswers/ROOMSUDDEN/1'] = { uid_alice: { idx: 0, at: Date.now() } };
    battleState['public/battles/ROOMSUDDEN/players/uid_alice'] = {
        name: 'Alice', score: 0, streak: 2, maxStreak: 2, processedRound: 0, eliminated: false
    };
    const suddenScore = await fetch(`${baseUrl}/api/battle/process-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-alice-1234567890' },
        body: JSON.stringify({ roomCode: 'ROOMSUDDEN', round: 1 })
    });
    assert.equal(suddenScore.status, 200);
    const suddenPlayer = battleState['public/battles/ROOMSUDDEN/players/uid_alice'];
    assert.equal(suddenPlayer.eliminated, true);
    assert.equal(suddenPlayer.streak, 0);
    assert.equal(suddenPlayer.score, 0);

    // An unanswered round is converted to a timeout only after its server deadline.
    const expiredDeadline = Date.now() - 1000;
    battleState['public/battles/ROOMTIMEOUT'] = {
        hostUid: 'uid_alice', status: 'playing', round: 1, roundSec: 20,
        roundEndsAt: expiredDeadline, paceMode: 'standard',
        question: { options: ['A', 'B', 'C', 'D'] },
        players: {
            uid_alice: { name: 'Alice', score: 0, streak: 1, maxStreak: 1, processedRound: 0, eliminated: false }
        }
    };
    battleState['battleSecrets/ROOMTIMEOUT/1'] = { answer: 0 };
    battleState['public/battles/ROOMTIMEOUT/players/uid_alice'] = {
        name: 'Alice', score: 0, streak: 1, maxStreak: 1, processedRound: 0, eliminated: false
    };
    const timeoutScore = await fetch(`${baseUrl}/api/battle/process-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-alice-1234567890' },
        body: JSON.stringify({ roomCode: 'ROOMTIMEOUT', round: 1 })
    });
    assert.equal(timeoutScore.status, 200);
    const timeoutPayload = await timeoutScore.json();
    assert.equal(timeoutPayload.roundExpired, true);
    assert.equal(battleState['public/battles/ROOMTIMEOUT/players/uid_alice'].processedRound, 1);
    assert.equal(battleState['public/battles/ROOMTIMEOUT/players/uid_alice'].streak, 0);
    assert.equal(battleState['battleSecrets/ROOMTIMEOUT/1/results/uid_alice'].timedOut, true);

    const mediaHealth = await fetch(`${baseUrl}/api/images/health`);
    assert.equal(mediaHealth.status, 200);
    assert.equal((await mediaHealth.json()).capabilities.battleScoring, true, 'Admin RTDB availability must be visible to health checks in test mode');

    // 2. All media endpoints must reject unauthenticated requests with 401
    const png1x1 = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
        0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
        0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
        0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
        0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
        0x42, 0x60, 0x82
    ]).toString('base64');

    const unauthImgPost = await fetch(`${baseUrl}/api/images`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mime: 'image/png', dataBase64: png1x1, scope: 'notes' })
    });
    assert.equal(unauthImgPost.status, 401);

    const unauthVoicePost = await fetch(`${baseUrl}/api/voice-notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mime: 'audio/webm', dataBase64: Buffer.from('audio-bytes').toString('base64'), durationSec: 2 })
    });
    assert.equal(unauthVoicePost.status, 401);

    // 3. Authenticated upload, private scope isolation, Cache-Control: private, no-store, and DELETE ownership
    const aliceToken = 'valid-token-alice-1234567890';
    const bobToken = 'valid-token-bob-123456789012';

    const aliceUpload = await fetch(`${baseUrl}/api/images`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-alice-1234567890' },
        body: JSON.stringify({ mime: 'image/png', dataBase64: png1x1, scope: 'notes' })
    });
    assert.equal(aliceUpload.status, 200);
    const uploadedImg = await aliceUpload.json();
    assert.ok(uploadedImg.id);
    assert.equal(uploadedImg.ownerUid, 'uid_alice');

    const unauthGetImg = await fetch(`${baseUrl}/api/images/${uploadedImg.id}`);
    assert.equal(unauthGetImg.status, 401);

    const bobGetPrivateImg = await fetch(`${baseUrl}/api/images/${uploadedImg.id}`, {
        headers: { 'Authorization': 'Bearer valid-token-bob-123456789012' }
    });
    assert.equal(bobGetPrivateImg.status, 403);

    const aliceGetImg = await fetch(`${baseUrl}/api/images/${uploadedImg.id}`, {
        headers: { 'Authorization': 'Bearer valid-token-alice-1234567890' }
    });
    assert.equal(aliceGetImg.status, 200);
    assert.equal(aliceGetImg.headers.get('cache-control'), 'private, no-store');

    const bobDelImg = await fetch(`${baseUrl}/api/images/${uploadedImg.id}`, {
        method: 'DELETE',
        headers: { 'Authorization': 'Bearer valid-token-bob-123456789012' }
    });
    assert.equal(bobDelImg.status, 403);

    const aliceDelImg = await fetch(`${baseUrl}/api/images/${uploadedImg.id}`, {
        method: 'DELETE',
        headers: { 'Authorization': 'Bearer valid-token-alice-1234567890' }
    });
    assert.equal(aliceDelImg.status, 200);

    const aliceGetAfterDel = await fetch(`${baseUrl}/api/images/${uploadedImg.id}`, {
        headers: { 'Authorization': 'Bearer valid-token-alice-1234567890' }
    });
    assert.equal(aliceGetAfterDel.status, 404);

    // Voice note auth + Cache-Control check
    const voiceUp = await fetch(`${baseUrl}/api/voice-notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer valid-token-alice-1234567890' },
        body: JSON.stringify({
            mime: 'audio/webm',
            dataBase64: Buffer.from('mock-voice-data').toString('base64'),
            durationSec: 3,
            roomId: 'grp_allowed'
        })
    });
    assert.equal(voiceUp.status, 200);
    const voiceJson = await voiceUp.json();
    assert.equal(voiceJson.ownerUid, 'uid_alice');

    const unauthVoiceGet = await fetch(`${baseUrl}/api/voice-notes/${voiceJson.id}`);
    assert.equal(unauthVoiceGet.status, 401);

    const authVoiceGet = await fetch(`${baseUrl}/api/voice-notes/${voiceJson.id}?roomId=grp_allowed`, {
        headers: { 'Authorization': 'Bearer valid-token-alice-1234567890' }
    });
    assert.equal(authVoiceGet.status, 200);
    assert.equal(authVoiceGet.headers.get('cache-control'), 'private, no-store');

    // 4. WebSocket security checks
    async function connectWsClient() {
        const ws = new WebSocket(wsBaseUrl);
        const queue = [];
        const waiters = [];
        ws.on('message', (data) => {
            const parsed = JSON.parse(String(data));
            if (waiters.length > 0) {
                waiters.shift()(parsed);
            } else {
                queue.push(parsed);
            }
        });
        const nextMsg = () => queue.length > 0
            ? Promise.resolve(queue.shift())
            : new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('WS timeout')), 3000);
                waiters.push((m) => { clearTimeout(timer); resolve(m); });
            });
        const welcome = await nextMsg();
        assert.equal(welcome.type, 'ws:welcome');
        return { ws, nextMsg };
    }

    // 4a. Reject room:join before authentication
    const anonWs = await connectWsClient();
    anonWs.ws.send(JSON.stringify({ type: 'room:join', room: 'study:general', uid: 'spoofed_uid', name: 'Hacker' }));
    const anonErr = await anonWs.nextMsg();
    assert.equal(anonErr.type, 'ws:auth-error');
    assert.equal(anonErr.code, 'UNAUTHENTICATED');
    anonWs.ws.close();

    // 4b. Reject invalid token in ws:auth
    const badWs = await connectWsClient();
    badWs.ws.send(JSON.stringify({ type: 'ws:auth', token: 'forged-token-12345678901234' }));
    const badErr = await badWs.nextMsg();
    assert.equal(badErr.type, 'ws:auth-error');
    badWs.ws.close();

    // 4c. Server ignores spoofed uid/name, uses authoritative identity, and enforces room membership
    const aliceWs = await connectWsClient();
    aliceWs.ws.send(JSON.stringify({
        type: 'ws:auth',
        token: aliceToken,
        uid: 'uid_spoofed_admin',
        name: 'Fake Admin',
        studentId: '999999'
    }));
    const authedMsg = await aliceWs.nextMsg();
    assert.equal(authedMsg.type, 'ws:authed');
    assert.equal(authedMsg.uid, 'uid_alice');
    assert.equal(authedMsg.name, 'أليس الحقيقية');
    assert.equal(authedMsg.studentId, '654321');

    // A socket must not switch identities after authentication.
    aliceWs.ws.send(JSON.stringify({ type: 'ws:auth', token: bobToken }));
    const reauthErr = await aliceWs.nextMsg();
    assert.equal(reauthErr.type, 'ws:auth-error');
    assert.equal(reauthErr.code, 'ALREADY_AUTHENTICATED');

    // Same-UID token renewal succeeds while cross-UID renewal is rejected.
    aliceWs.ws.send(JSON.stringify({ type: 'ws:refresh-token', token: bobToken }));
    const crossRefreshErr = await aliceWs.nextMsg();
    assert.equal(crossRefreshErr.type, 'ws:auth-error');
    assert.equal(crossRefreshErr.code, 'ALREADY_AUTHENTICATED');

    aliceWs.ws.send(JSON.stringify({ type: 'ws:refresh-token', token: aliceToken }));
    const refreshedMsg = await aliceWs.nextMsg();
    assert.equal(refreshedMsg.type, 'ws:token-refreshed');
    assert.equal(refreshedMsg.uid, 'uid_alice');

    // Authorized group
    aliceWs.ws.send(JSON.stringify({ type: 'room:join', room: 'grp_allowed' }));
    const peersMsg = await aliceWs.nextMsg();
    assert.equal(peersMsg.type, 'room:peers');
    assert.equal(peersMsg.peers[0].uid, 'uid_alice');
    const wbMsg = await aliceWs.nextMsg();
    assert.equal(wbMsg.type, 'wb:state');

    // Unauthorized group
    aliceWs.ws.send(JSON.stringify({ type: 'room:join', room: 'grp_secret' }));
    const deniedGrp = await aliceWs.nextMsg();
    assert.equal(deniedGrp.type, 'room:error');
    assert.equal(deniedGrp.code, 'ROOM_ACCESS_DENIED');

    // Arena access must be backed by an existing RTDB battle and player membership.
    const arenaWs = await connectWsClient();
    arenaWs.ws.send(JSON.stringify({ type: 'ws:auth', token: aliceToken }));
    assert.equal((await arenaWs.nextMsg()).type, 'ws:authed');
    arenaWs.ws.send(JSON.stringify({ type: 'room:join', room: 'arena:ROOMALICE' }));
    assert.equal((await arenaWs.nextMsg()).type, 'room:peers');
    assert.equal((await arenaWs.nextMsg()).type, 'wb:state');
    arenaWs.ws.send(JSON.stringify({ type: 'room:join', room: 'arena:ROOMBOB' }));
    const deniedArena = await arenaWs.nextMsg();
    assert.equal(deniedArena.type, 'room:error');
    assert.equal(deniedArena.code, 'ROOM_ACCESS_DENIED');
    arenaWs.ws.close();

    // Unauthorized DM
    aliceWs.ws.send(JSON.stringify({ type: 'room:join', room: 'dm_uid_bob_uid_charlie' }));
    const deniedDm = await aliceWs.nextMsg();
    assert.equal(deniedDm.type, 'room:error');
    assert.equal(deniedDm.code, 'ROOM_ACCESS_DENIED');

    // DM call signaling must be authorized against the same direct conversation.
    const bobWs = await connectWsClient();
    bobWs.ws.send(JSON.stringify({ type: 'ws:auth', token: bobToken }));
    assert.equal((await bobWs.nextMsg()).type, 'ws:authed');

    aliceWs.ws.send(JSON.stringify({
        type: 'dm-call:ring', targetUid: 'uid_charlie', callId: 'call-forbidden-01'
    }));
    const forbiddenCall = await aliceWs.nextMsg();
    assert.equal(forbiddenCall.type, 'dm-call:error');
    assert.equal(forbiddenCall.code, 'DM_CALL_FORBIDDEN');

    aliceWs.ws.send(JSON.stringify({
        type: 'dm-call:ring', targetUid: 'uid_bob', callId: 'call-allowed-01'
    }));
    const allowedCall = await bobWs.nextMsg();
    assert.equal(allowedCall.type, 'dm-call:ring');
    assert.equal(allowedCall.fromUid, 'uid_alice');
    assert.equal(allowedCall.callId, 'call-allowed-01');

    // A peer ID cannot redirect a valid call to a different authenticated UID.
    aliceWs.ws.send(JSON.stringify({
        type: 'dm-call:ring', targetUid: 'uid_bob', targetPeerId: 'not-bobs-peer', callId: 'call-peer-mismatch'
    }));
    const peerMismatch = await aliceWs.nextMsg();
    assert.equal(peerMismatch.type, 'dm-call:error');
    assert.equal(peerMismatch.code, 'DM_CALL_TARGET_MISMATCH');

    // Busy recipients must include the original caller UID when auto-rejecting;
    // the server requires both target UID and authenticated peer ID.
    const dmCallClient = fs.readFileSync(path.resolve(__dirname, '../study-collab.js'), 'utf8');
    assert.match(
        dmCallClient,
        /type: 'dm-call:reject',[\s\S]{0,180}callId: msg\.callId,[\s\S]{0,180}targetUid: msg\.fromUid,[\s\S]{0,180}targetPeerId: msg\.fromPeerId/,
        'busy-call auto-reject must include the caller UID and peer ID'
    );

    bobWs.ws.close();
    aliceWs.ws.close();
});

test('Security Audit: Cloudflare Worker ai-proxy.js rejects missing/invalid Firebase token with 401', async () => {
    const workerUrl = pathToFileURL(path.resolve(__dirname, '../ai-proxy.js')).href;
    const mod = await import(workerUrl);
    const worker = mod.default;

    const env = {
        ALLOWED_ORIGIN: 'https://ben7830aoks-a11y.github.io',
        FIREBASE_PROJECT_ID: 'smart-student-platform-f6eaf',
        GEMINI_API_KEY: 'dummy-server-key'
    };

    const optRes = await worker.fetch(new Request('https://ai-proxy.example.workers.dev', {
        method: 'OPTIONS',
        headers: { Origin: 'https://ben7830aoks-a11y.github.io' }
    }), env);
    assert.equal(optRes.status, 204);
    assert.match(optRes.headers.get('Access-Control-Allow-Headers') || '', /Authorization/);

    const noTokenRes = await worker.fetch(new Request('https://ai-proxy.example.workers.dev', {
        method: 'POST',
        headers: { Origin: 'https://ben7830aoks-a11y.github.io', 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'test' })
    }), env);
    assert.equal(noTokenRes.status, 401);

    const badOriginRes = await worker.fetch(new Request('https://ai-proxy.example.workers.dev', {
        method: 'POST',
        headers: {
            Origin: 'https://evil.example.com',
            Authorization: 'Bearer not-a-jwt-token',
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ prompt: 'test' })
    }), env);
    assert.equal(badOriginRes.status, 403);

    const badJwtRes = await worker.fetch(new Request('https://ai-proxy.example.workers.dev', {
        method: 'POST',
        headers: {
            Origin: 'https://ben7830aoks-a11y.github.io',
            Authorization: 'Bearer a.b.c',
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ prompt: 'test' })
    }), env);
    assert.equal(badJwtRes.status, 401);
});


test('Security Audit: whiteboard stroke IDs cannot overwrite another peer\'s stroke', () => {
    const server = fs.readFileSync(path.resolve(__dirname, '../server.js'), 'utf8');
    assert.match(server, /if \(list\[existingIdx\]\.ownerPeerId !== peerId\) return;/);
    assert.match(server, /Never let a participant undo another user's stroke/);
});


test('Security Audit: study room writes are scoped to own member record and authenticated chat sender', () => {
    const rules = loadRules();
    const channel = rules.public.studyRoom['$channelId'];
    assert.equal(channel['.write'], undefined, 'no broad write at channel root');
    assert.equal(channel.members['$uid']['.write'], 'auth != null && auth.uid == $uid');
    assert.match(channel.messages['$msgId']['.write'], /newData.child\('senderUid'\).val\(\) == auth.uid/);
    assert.match(channel.messages['$msgId']['.validate'], /newData.child\('senderUid'\).val\(\) == auth.uid/);
    assert.match(channel.messages['$msgId']['.validate'], /newData.child\('text'\).val\(\).length <= 500/);
    assert.match(channel.pomodoro['.write'], /auth != null/);
    assert.match(channel.pomodoro['.write'], /child\('members'\)\.child\(auth\.uid\)\.exists\(\)/, 'only authenticated members of the study channel may control its shared Pomodoro');
    const app = fs.readFileSync(path.resolve(__dirname, '../app.js'), 'utf8');
    assert.match(app, /senderUid: \(window.getCurrentUid \? window.getCurrentUid\(\) : ''\)/);
});


test('Security Audit: realtime calls and arena chat wait for authenticated room readiness; message notifications are membership-bound', () => {
    const voice = fs.readFileSync(path.resolve(__dirname, '../voice-comms.js'), 'utf8');
    const calls = fs.readFileSync(path.resolve(__dirname, '../study-collab.js'), 'utf8');
    const arena = fs.readFileSync(path.resolve(__dirname, '../battle-v2.js'), 'utf8');
    assert.match(voice, /function waitForWsAuth/);
    assert.match(voice, /function waitForRoomJoin/);
    assert.match(voice, /async function sendWsWhenReady/);
    assert.match(calls, /sendWsWhenReady\([\s\S]{0,180}type: 'dm-call:ring'/);
    assert.match(arena, /sendWsWhenReady\([\s\S]{0,180}type: 'arena:chat'/);

    const rules = loadRules();
    for (const path of [rules.public.notifications['$uid']['$notificationId'], rules.notifications['$uid']['$notificationId']]) {
        assert.match(path['.write'], /!data\.exists\(\)/, 'sender-created notification records must be create-only');
        assert.match(path['.write'], /newData\.child\('senderId'\)\.val\(\) == auth\.uid/);
        assert.match(path['.write'], /root\.child\('conversations'\)/, 'message notifications require shared conversation membership');
        assert.match(path['.write'], /root\.child\('messages'\)/, 'message notifications must reference a committed message');
    }
    const privateChat = fs.readFileSync(path.resolve(__dirname, '../private-chat.js'), 'utf8');
    const inbox = fs.readFileSync(path.resolve(__dirname, '../invite-inbox.js'), 'utf8');
    assert.match(privateChat, /messageId: messageRef\.key/);
    assert.match(inbox, /messageId: String\(\(payload && payload\.messageId\)/);
});

test('Security Audit: public profiles validate supported app fields and keep writes owner-only', () => {
    const rules = loadRules();
    const profile = rules.publicProfiles['$uid'];
    assert.equal(rules.publicProfiles['.read'], 'auth != null', 'only authenticated users may look up public profiles');
    assert.equal(profile['.write'], 'auth != null && auth.uid == $uid', 'only the owner may write profile data');
    for (const field of ['studentId', 'name', 'online', 'lastSeen', 'avatar', 'gender', 'createdAt']) {
        assert.ok(profile[field] && profile[field]['.validate'], 'public profile field must be validated: ' + field);
    }

    const app = fs.readFileSync(path.resolve(__dirname, '../app.js'), 'utf8');
    const auth = fs.readFileSync(path.resolve(__dirname, '../firebase-auth.js'), 'utf8');
    const profileJs = fs.readFileSync(path.resolve(__dirname, '../profile.js'), 'utf8');
    for (const field of ['studentId', 'username', 'name', 'online', 'lastSeen']) {
        assert.ok(app.includes(field), 'legacy public profile synchronization still supports ' + field);
    }
    assert.ok(auth.includes("publicProfiles/' + uid).set({ username, studentId, online: true })"));
    assert.ok(profileJs.includes("publicProfiles/' + uid() + '/avatar').set(chosenAvatar)"));
});


test('Security Audit: public profiles expose only the intended public username and users cannot self-promote', () => {
    const rules = loadRules();

    assert.equal(rules.publicProfiles['.read'], 'auth != null', 'only authenticated users may look up public profiles');
    assert.equal(rules.publicProfiles['$uid']['.write'], 'auth != null && auth.uid == $uid');
    assert.equal(rules.publicProfiles['$uid']['.validate'], "newData.hasChildren(['username'])");
    // Validate actual public profile fields the app syncs, without rejecting
    // legitimate registration, presence, or avatar updates.
    for (const field of ['studentId', 'name', 'online', 'lastSeen', 'avatar', 'gender', 'createdAt']) {
        assert.ok(rules.publicProfiles['$uid'][field]['.validate'], `public profile field ${field} must have validation`);
    }
    assert.match(rules.publicProfiles['$uid'].studentId['.validate'], /matches\(\/\^\\d\{6\}\$\//, 'student ID must be six digits');

    const userRule = rules.users['$uid']['.validate'];
    assert.ok(userRule.includes("newData.child('role').val() != 'teacher'"), 'users cannot assign themselves teacher role');
    assert.ok(userRule.includes("newData.child('role').val() != 'admin'"), 'users cannot assign themselves admin role');
    assert.ok(userRule.includes("data.child('role').val() == newData.child('role').val()"), 'existing role cannot be escalated by changing profile');
});

test('Deployment metadata points to the current GitHub Pages project URL', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    const currentUrl = 'https://ben7830aoks-a11y.github.io/mirsat-talib/';
    assert.match(html, new RegExp('<link rel="canonical" href="' + currentUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '">'));
    assert.ok(html.includes('property="og:url" content="' + currentUrl + '"'), 'Open Graph URL must match live Pages URL');
    assert.ok(html.includes('"url": "' + currentUrl + '"'), 'JSON-LD URL must match live Pages URL');
    assert.ok(!html.includes('/amine-student-platform/'), 'old project URL must not remain in SEO metadata');
});
