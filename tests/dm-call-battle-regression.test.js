const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const calls = fs.readFileSync(path.join(root, 'dm-call-manager.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const voice = fs.readFileSync(path.join(root, 'voice-comms.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const battle = fs.readFileSync(path.join(root, 'battle-v2.js'), 'utf8');

test('DM call manager is loaded after shared authenticated WebSocket client', () => {
  assert.match(html, /voice-comms\.js/);
  assert.match(html, /dm-call-manager\.js/);
  assert.ok(html.indexOf('voice-comms.js') < html.indexOf('dm-call-manager.js'));
  assert.match(calls, /window\.DmCallManager\s*=/);
  assert.match(voice, /onDmCallSignal/);
});

test('DM calls implement ring, accept/reject, SDP offer/answer, ICE and cleanup', () => {
  for (const signal of ['dm-call:ring', 'dm-call:accept', 'dm-call:reject', 'dm-call:end', 'dm-call:offer', 'dm-call:answer', 'dm-call:ice']) {
    assert.ok(calls.includes(signal), 'missing call signal ' + signal);
    assert.ok(server.includes(signal), 'server does not relay ' + signal);
  }
  assert.match(calls, /getUserMedia/);
  assert.match(calls, /createOffer/);
  assert.match(calls, /createAnswer/);
  assert.match(calls, /setRemoteDescription/);
  assert.match(calls, /addIceCandidate/);
  assert.match(calls, /RING_TIMEOUT_MS|TIMEOUT/);
  assert.match(calls, /finish\(/);
});

test('battle round secrets and 50/50 lifelines are prepared through authenticated server API', () => {
  assert.match(server, /\/api\/battle\/prepare-round/);
  assert.match(server, /room\.hostUid !== req\.authUser\.uid/);
  assert.match(server, /battleSecrets/);
  assert.match(server, /battleLifelines/);
  assert.match(battle, /fetchBattleApi\(\s*'\/api\/battle\/prepare-round'/);
  assert.doesNotMatch(battle, /d\.ref\([^)]*battleSecrets[^)]*\)\.(?:set|update|transaction)/);
  assert.doesNotMatch(battle, /d\.ref\([^)]*battleLifelines[^)]*\)\.(?:set|update|transaction)/);
});

test('battle start validates Firebase session and round question before publishing playing state', () => {
  assert.match(battle, /!localMode\s*&&\s*\(!roomCode\s*\|\|\s*!db\(\)\)/);
  assert.match(battle, /!localMode\s*&&\s*!realUid\(\)/);
  assert.match(battle, /function beginRound/);
  assert.match(battle, /لم يتم العثور على سؤال صالح لهذه الجولة/);
  assert.match(battle, /answersClosed:\s*false/);
});

test('battle scoring tolerates delayed Firebase answer timestamp writes near round deadline', () => {
  assert.match(server, /ANSWER_WRITE_GRACE_MS\s*=\s*5000/);
  assert.doesNotMatch(server, /answeredAt\s*>\s*deadline/);
  assert.match(battle, /if \(!timedOut && (?:Date\.now|battleNow)\(\) > getEffectiveRoundEndsAt\(\)\)/);
  assert.match(server, /current\.score\s*=\s*\(Number\(current\.score\)\s*\|\|\s*0\)\s*\+\s*\(Number\(result\.earned\)\s*\|\|\s*0\)/);
});
