const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

test('authoritative battle scoring: correct, wrong, timeout, multiplayer and idempotency', async (t) => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';

    const srvMod = require('../server.js');

    const TOKENS = {
        'token-host-alice-1234567890': { uid: 'uid_alice', email: 'alice@univ.dz', name: 'Alice' },
        'token-guest-bob-1234567890': { uid: 'uid_bob', email: 'bob@univ.dz', name: 'Bob' }
    };

    const battleState = {};

    const battleDatabase = {
        ref(rtdbPath) {
            return {
                async get() {
                    const value = battleState[rtdbPath];
                    return {
                        exists: () => value !== undefined,
                        val: () => (value === undefined ? null : structuredClone(value))
                    };
                },
                async set(val) {
                    battleState[rtdbPath] = structuredClone(val);
                },
                async update(updates) {
                    for (const [k, v] of Object.entries(updates)) {
                        const targetPath = k.startsWith('/') ? k.slice(1) : (rtdbPath ? `${rtdbPath}/${k}` : k);
                        battleState[targetPath] = structuredClone(v);
                    }
                },
                async remove() {
                    delete battleState[rtdbPath];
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

    srvMod.setTestHooks({
        verifyIdToken: async (tok) => {
            if (!TOKENS[tok]) throw new Error('Invalid test token');
            return TOKENS[tok];
        },
        battleDatabase
    });

    await new Promise((resolve) => srvMod.server.listen(0, '127.0.0.1', resolve));
    const addr = srvMod.server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    t.after(async () => {
        srvMod.setTestHooks({});
        process.env.NODE_ENV = prevEnv;
        for (const client of srvMod.wss.clients) {
            try { client.terminate(); } catch (_) {}
        }
        await new Promise((resolve) => srvMod.server.close(() => resolve()));
    });

    // 1. Correct answer with speed bonus and streak multiplier
    const now = Date.now();
    const deadline = now + 15000;
    battleState['public/battles/ROOMCORRECT'] = {
        hostUid: 'uid_alice',
        status: 'playing',
        round: 1,
        roundSec: 20,
        roundEndsAt: deadline,
        answersClosed: false,
        question: { options: ['خيار 1', 'خيار 2', 'خيار 3', 'خيار 4'] },
        players: {
            uid_alice: { name: 'Alice', score: 0, team: 'A', streak: 0, maxStreak: 0, processedRound: 0, eliminated: false }
        }
    };
    battleState['public/battles/ROOMCORRECT/players/uid_alice'] = {
        name: 'Alice', score: 0, team: 'A', streak: 0, maxStreak: 0, processedRound: 0, eliminated: false
    };
    battleState['battleSecrets/ROOMCORRECT/1'] = { answer: 1 };
    // Alice answered 10 seconds before deadline (50% remaining time)
    battleState['battleAnswers/ROOMCORRECT/1'] = {
        uid_alice: { idx: 1, at: deadline - 10000 }
    };

    const res1 = await fetch(`${baseUrl}/api/battle/process-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer token-host-alice-1234567890' },
        body: JSON.stringify({ roomCode: 'ROOMCORRECT', round: 1 })
    });
    assert.equal(res1.status, 200);
    const data1 = await res1.json();
    assert.equal(data1.ok, true);
    assert.equal(data1.processed, 1);

    const alice1 = battleState['public/battles/ROOMCORRECT/players/uid_alice'];
    assert.equal(alice1.processedRound, 1);
    assert.ok(alice1.score >= 10, 'score must be at least base 10 points');
    assert.equal(alice1.streak, 1);
    const result1 = battleState['battleSecrets/ROOMCORRECT/1/results/uid_alice'];
    assert.equal(result1.correct, true);
    assert.equal(result1.timedOut, false);
    assert.ok(result1.earned > 0);

    // 2. Idempotency test: reprocessing round 1 must NOT award duplicate points
    const scoreBeforeRetry = alice1.score;
    const resRepeat = await fetch(`${baseUrl}/api/battle/process-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer token-host-alice-1234567890' },
        body: JSON.stringify({ roomCode: 'ROOMCORRECT', round: 1 })
    });
    assert.equal(resRepeat.status, 200);
    assert.equal(battleState['public/battles/ROOMCORRECT/players/uid_alice'].score, scoreBeforeRetry);

    // 3. Multiplayer match: Alice (correct) vs Bob (wrong), answersClosed = true
    battleState['public/battles/ROOMMULTI'] = {
        hostUid: 'uid_alice',
        status: 'playing',
        round: 1,
        roundSec: 20,
        roundEndsAt: now + 5000,
        answersClosed: true,
        question: { options: ['أ', 'ب', 'ج', 'د'] },
        players: {
            uid_alice: { name: 'Alice', score: 0, team: 'A', streak: 0, maxStreak: 0, processedRound: 0, eliminated: false },
            uid_bob: { name: 'Bob', score: 0, team: 'B', streak: 0, maxStreak: 0, processedRound: 0, eliminated: false }
        }
    };
    battleState['public/battles/ROOMMULTI/players/uid_alice'] = {
        name: 'Alice', score: 0, team: 'A', streak: 0, maxStreak: 0, processedRound: 0, eliminated: false
    };
    battleState['public/battles/ROOMMULTI/players/uid_bob'] = {
        name: 'Bob', score: 0, team: 'B', streak: 0, maxStreak: 0, processedRound: 0, eliminated: false
    };
    battleState['battleSecrets/ROOMMULTI/1'] = { answer: 2 };
    battleState['battleAnswers/ROOMMULTI/1'] = {
        uid_alice: { idx: 2, at: now }, // correct
        uid_bob: { idx: 0, at: now }     // wrong
    };

    const resMulti = await fetch(`${baseUrl}/api/battle/process-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer token-host-alice-1234567890' },
        body: JSON.stringify({ roomCode: 'ROOMMULTI', round: 1 })
    });
    assert.equal(resMulti.status, 200);
    const dataMulti = await resMulti.json();
    assert.equal(dataMulti.processed, 2);
    assert.equal(dataMulti.pending, 0);

    const aliceMulti = battleState['public/battles/ROOMMULTI/players/uid_alice'];
    const bobMulti = battleState['public/battles/ROOMMULTI/players/uid_bob'];
    assert.ok(aliceMulti.score > 0, 'Alice must receive positive points for correct answer');
    assert.equal(bobMulti.score, 0, 'Bob must receive 0 points for incorrect answer');
    assert.equal(aliceMulti.processedRound, 1);
    assert.equal(bobMulti.processedRound, 1);

    // Calculate team totals from players
    const playersMulti = [aliceMulti, bobMulti];
    const teamSums = { A: 0, B: 0 };
    for (const p of playersMulti) {
        const t = String(p.team || 'A').toUpperCase() === 'B' ? 'B' : 'A';
        teamSums[t] += Number(p.score) || 0;
    }
    assert.ok(teamSums.A > 0, 'Team A score must be positive');
    assert.equal(teamSums.B, 0, 'Team B score must be 0');

    // 4. Timeout handling when round is expired/closed and player submitted no answer
    battleState['public/battles/ROOMTIMEOUT2'] = {
        hostUid: 'uid_alice',
        status: 'playing',
        round: 1,
        roundSec: 20,
        roundEndsAt: now - 2000,
        answersClosed: true,
        paceMode: 'sudden_death',
        question: { options: ['1', '2'] },
        players: {
            uid_alice: { name: 'Alice', score: 0, team: 'A', streak: 2, maxStreak: 2, processedRound: 0, eliminated: false }
        }
    };
    battleState['public/battles/ROOMTIMEOUT2/players/uid_alice'] = {
        name: 'Alice', score: 0, team: 'A', streak: 2, maxStreak: 2, processedRound: 0, eliminated: false
    };
    battleState['battleSecrets/ROOMTIMEOUT2/1'] = { answer: 0 };
    // Alice has NO entry in battleAnswers

    const resTimeout = await fetch(`${baseUrl}/api/battle/process-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer token-host-alice-1234567890' },
        body: JSON.stringify({ roomCode: 'ROOMTIMEOUT2', round: 1 })
    });
    assert.equal(resTimeout.status, 200);
    const aliceTimeout = battleState['public/battles/ROOMTIMEOUT2/players/uid_alice'];
    assert.equal(aliceTimeout.score, 0);
    assert.equal(aliceTimeout.streak, 0);
    assert.equal(aliceTimeout.eliminated, true, 'sudden death must eliminate player on timeout');
    assert.equal(aliceTimeout.processedRound, 1);
});
