const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PrivateChatHelpers = require('../private-chat.js');
const ArenaV2Helpers = require('../battle-v2.js');

function createMockDb(initialData = {}, options = {}) {
    const store = JSON.parse(JSON.stringify(initialData));

    function getAt(rtdbPath) {
        const parts = String(rtdbPath || '').split('/').filter(Boolean);
        let cur = store;
        for (const p of parts) {
            if (!cur || typeof cur !== 'object' || !(p in cur)) return undefined;
            cur = cur[p];
        }
        return cur === undefined ? undefined : JSON.parse(JSON.stringify(cur));
    }

    function setAt(rtdbPath, val) {
        const parts = String(rtdbPath || '').split('/').filter(Boolean);
        if (!parts.length) return;
        let cur = store;
        for (let i = 0; i < parts.length - 1; i++) {
            const p = parts[i];
            if (!cur[p] || typeof cur[p] !== 'object') cur[p] = {};
            cur = cur[p];
        }
        if (val === null || val === undefined) delete cur[parts[parts.length - 1]];
        else cur[parts[parts.length - 1]] = JSON.parse(JSON.stringify(val));
    }

    function makeRef(rtdbPath) {
        return {
            child(sub) {
                return makeRef(rtdbPath + '/' + sub);
            },
            async once() {
                return this.get();
            },
            async get() {
                if (typeof options.onRead === 'function') {
                    options.onRead(rtdbPath, store);
                }
                const val = getAt(rtdbPath);
                return {
                    exists: () => val !== undefined && val !== null,
                    val: () => (val === undefined ? null : val)
                };
            },
            async set(val) {
                if (typeof options.onSet === 'function') {
                    options.onSet(rtdbPath, val, store, setAt);
                }
                setAt(rtdbPath, val);
            }
        };
    }

    return {
        store,
        ref(rtdbPath) {
            return makeRef(rtdbPath);
        }
    };
}

test('PrivateChatHelpers.ensureDirectConversation creates absent DM safely even when initial probe returns PERMISSION_DENIED', async () => {
    const d = createMockDb({}, {
        onRead(rtdbPath, store) {
            if (rtdbPath === 'conversations/dm_alice_bob' && !store.conversations?.dm_alice_bob) {
                const err = new Error('Permission denied');
                err.code = 'PERMISSION_DENIED';
                throw err;
            }
        }
    });

    const res = await PrivateChatHelpers.ensureDirectConversation({
        d,
        myUid: 'alice',
        peerUid: 'bob',
        serverTimestamp: 1234567
    });

    assert.equal(res.convId, 'dm_alice_bob');
    assert.equal(res.created, true);
    assert.deepEqual(d.store.conversations.dm_alice_bob, {
        type: 'direct',
        createdBy: 'alice',
        createdAt: 1234567,
        members: { alice: true, bob: true }
    });
});

test('PrivateChatHelpers.ensureDirectConversation recovers from simultaneous creation race without overwriting peer creator', async () => {
    let probeCount = 0;
    const d = createMockDb({}, {
        onRead(rtdbPath) {
            if (rtdbPath === 'conversations/dm_alice_bob') {
                probeCount++;
                if (probeCount === 1) {
                    const err = new Error('permission_denied');
                    err.code = 'PERMISSION_DENIED';
                    throw err;
                }
            }
        },
        onSet(rtdbPath, _val, _store, setAt) {
            if (rtdbPath === 'conversations/dm_alice_bob') {
                // Simulate peer bob winning the simultaneous write race right before alice's set lands
                setAt('conversations/dm_alice_bob', {
                    type: 'direct',
                    createdBy: 'bob',
                    createdAt: 999,
                    members: { alice: true, bob: true }
                });
                const err = new Error('PERMISSION_DENIED');
                err.code = 'PERMISSION_DENIED';
                throw err;
            }
        }
    });

    const res = await PrivateChatHelpers.ensureDirectConversation({
        d,
        myUid: 'alice',
        peerUid: 'bob',
        serverTimestamp: 1234567
    });

    assert.equal(res.convId, 'dm_alice_bob');
    assert.equal(res.created, false);
    assert.equal(d.store.conversations.dm_alice_bob.createdBy, 'bob');
    assert.equal(d.store.conversations.dm_alice_bob.createdAt, 999);
});

test('PrivateChatHelpers.ensureDirectConversation preserves non-owner existing conversation and repairs missing members only when owned', async () => {
    const dNotOwned = createMockDb({
        conversations: {
            dm_alice_bob: {
                type: 'direct',
                createdBy: 'bob',
                createdAt: 555,
                members: { alice: true, bob: true }
            }
        }
    });
    const res1 = await PrivateChatHelpers.ensureDirectConversation({
        d: dNotOwned,
        myUid: 'alice',
        peerUid: 'bob'
    });
    assert.equal(res1.created, false);
    assert.equal(res1.repaired, false);
    assert.equal(dNotOwned.store.conversations.dm_alice_bob.createdBy, 'bob');

    const dLegacyOwned = createMockDb({
        conversations: {
            dm_alice_bob: {
                type: 'direct',
                createdBy: 'alice',
                createdAt: 555,
                members: { alice: true }
            }
        }
    });
    const res2 = await PrivateChatHelpers.ensureDirectConversation({
        d: dLegacyOwned,
        myUid: 'alice',
        peerUid: 'bob'
    });
    assert.equal(res2.repaired, true);
    assert.deepEqual(dLegacyOwned.store.conversations.dm_alice_bob.members, { alice: true, bob: true });
    assert.equal(dLegacyOwned.store.conversations.dm_alice_bob.createdBy, 'alice');
});

test('PrivateChatHelpers message timestamp normalization, sorting, and bounded pagination handle legacy messages', () => {
    const unsorted = [
        { id: 'm3', message: { text: 'newest', createdAt: '2026-04-02T12:00:00Z' } },
        { id: 'm1', message: { text: 'legacy-ts', ts: '1000' } },
        { id: 'm0', message: { text: 'no-ts' } },
        { id: 'm2', message: { text: 'mid', timestamp: 2000 } }
    ];
    const sorted = PrivateChatHelpers.sortNormalizedMessages(unsorted);
    assert.deepEqual(sorted.map((x) => x.id), ['m0', 'm1', 'm2', 'm3']);

    const page = PrivateChatHelpers.paginateMessages(sorted, 2);
    assert.equal(page.hiddenCount, 2);
    assert.equal(page.total, 4);
    assert.deepEqual(page.items.map((x) => x.id), ['m2', 'm3']);
});

test('ArenaV2Helpers resolves backend base URL, detects clean vs dirty rooms, and retries 401 with forced token refresh', async () => {
    assert.equal(
        ArenaV2Helpers.getBattleApiBase({
            locationObj: { hostname: 'ben7830aoks-a11y.github.io' },
            windowObj: {},
            storage: { getItem: () => '' }
        }),
        'https://amine-student-platform.onrender.com'
    );
    assert.equal(
        ArenaV2Helpers.getBattleApiBase({
            locationObj: { hostname: 'localhost' },
            windowObj: {},
            storage: { getItem: () => '' }
        }),
        ''
    );

    assert.equal(ArenaV2Helpers.doesRoomNeedServerReset({
        status: 'waiting',
        round: 0,
        players: {
            u1: { score: 0, processedRound: 0, streak: 0, eliminated: false },
            bot_ai: { score: 0, processedRound: 0, streak: 0, eliminated: false }
        }
    }), false);

    assert.equal(ArenaV2Helpers.doesRoomNeedServerReset({
        status: 'finished',
        round: 5,
        players: { u1: { score: 24, processedRound: 5 } }
    }), true);

    const calls = [];
    const { response, payload } = await ArenaV2Helpers.fetchBattleApi(
        '/api/battle/process-round',
        { roomCode: 'R1234', round: 1 },
        {
            apiBase: 'https://example.test',
            getToken: async (forceRefresh) => (forceRefresh ? 'fresh-token' : 'stale-token'),
            fetchImpl: async (url, init) => {
                calls.push({ url, auth: init.headers.Authorization });
                if (init.headers.Authorization === 'Bearer stale-token') {
                    return { status: 401, ok: false, json: async () => ({ code: 'AUTH_REQUIRED' }) };
                }
                return { status: 200, ok: true, json: async () => ({ ok: true, processed: 2 }) };
            }
        }
    );

    assert.equal(response.status, 200);
    assert.equal(payload.processed, 2);
    assert.deepEqual(calls, [
        { url: 'https://example.test/api/battle/process-round', auth: 'Bearer stale-token' },
        { url: 'https://example.test/api/battle/process-round', auth: 'Bearer fresh-token' }
    ]);
});

test('RTDB rules allow absent DM probe for deterministic participants and allow exam notifications safely', () => {
    const rules = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../database.rules.json'), 'utf8')).rules;
    const convRead = rules.conversations['$gid']['.read'];
    assert.match(convRead, /!data\.exists\(\)/);
    assert.match(convRead, /\$gid\.beginsWith\('dm_'\)/);
    assert.match(convRead, /\$gid\.contains\(auth\.uid\)/);

    for (const notifRule of [
        rules.public.notifications['$uid']['$notificationId']['.write'],
        rules.notifications['$uid']['$notificationId']['.write']
    ]) {
        assert.match(notifRule, /exam_submission/);
        assert.match(notifRule, /exam_graded/);
        assert.match(notifRule, /submissionId/);
    }
});
