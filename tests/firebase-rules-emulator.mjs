import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { ref, set, update, get } from 'firebase/database';

const projectId = 'demo-mirsat';
const rules = fs.readFileSync(new URL('../database.rules.json', import.meta.url), 'utf8');
const now = Date.now();

const env = await initializeTestEnvironment({
  projectId,
  database: {
    host: '127.0.0.1',
    port: 9000,
    rules
  }
});

const player = env.authenticatedContext('player-1').database();
const host = env.authenticatedContext('host-1').database();
const outsider = env.authenticatedContext('outsider').database();
const anonymous = env.unauthenticatedContext().database();

try {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.database();
    await set(ref(db), {
      publicProfiles: {
        'player-1': { username: 'player', studentId: '123456' }
      },
      battleSecrets: {
        ROOM01: { 1: { answer: 1, explanation: 'Private explanation', results: {} } }
      },
      battleLifelines: {
        ROOM01: { 1: { 'player-1': { hiddenIndices: [0, 2] }, 'host-1': { hiddenIndices: [0, 3] } } }
      },
      battleSecrets: {
        ROOM01: { 1: { answer: 2, q: 'Sample question', options: ['A', 'B', 'C', 'D'], explanation: 'Correct explanation' } }
      },
      public: {
        studyRoom: {
          'general-study-room': {
            members: { 'player-1': { uid: 'player-1' } },
            pomodoro: { running: false }
          }
        },
        battles: {
          ROOM01: {
            hostUid: 'host-1',
            status: 'playing',
            maxPlayers: 4,
            round: 1,
            roundSec: 20,
            roundEndsAt: now + 20000,
            answersClosed: false,
            question: { q: 'Sample question', options: ['A', 'B', 'C', 'D'], revealed: false },
            players: {
              'host-1': { name: 'Host', score: 0, team: 'A', streak: 0, maxStreak: 0, processedRound: 0, eliminated: false },
              'player-1': { name: 'Player', score: 0, team: 'B', streak: 0, maxStreak: 0, processedRound: 0, eliminated: false },
              'bot_ai': { name: 'AI Bot', score: 0, team: 'B', streak: 0, maxStreak: 0, processedRound: 0, eliminated: false, isBot: true }
            },
          },
          ROOMFINISHED: {
            hostUid: 'host-1', status: 'finished', round: 1,
            players: { 'player-1': { name: 'Player', score: 15, team: 'B', streak: 1, maxStreak: 1, processedRound: 1, eliminated: false } }
          },
          ROOMCLOSED: {
            hostUid: 'host-1', status: 'playing', round: 1, roundEndsAt: now + 20000, answersClosed: true,
            players: { 'player-1': { name: 'Player', score: 0, team: 'B', processedRound: 0, eliminated: false } }
          },
          ROOMEXPIRED: {
            hostUid: 'host-1', status: 'playing', round: 1, roundEndsAt: now - 10000,
            players: { 'player-1': { name: 'Player', score: 0, team: 'B', processedRound: 0, eliminated: false } },
          }
        }
      },
      conversations: {
        group1: {
          createdBy: 'host-1',
          members: { 'host-1': true, 'player-1': true }
        },
        'dm_player-1_host-1': {
          createdBy: 'player-1',
          members: { 'player-1': true, 'host-1': true }
        }
      },
      messages: {
        'dm_player-1_host-1': {
          message1: { senderId: 'player-1', text: 'Hello', createdAt: now }
        }
      },
      friends: {
        'player-1': { 'host-1': { uid: 'host-1' } }
      }
    });
  });

  await assertFails(get(ref(anonymous, 'publicProfiles/player-1')), 'anonymous users must not read public profile records');
  await assertSucceeds(get(ref(player, 'publicProfiles/player-1')), 'authenticated profile lookup must remain available');
  await assertSucceeds(set(ref(player, 'public/battles/ROOM01/extraTimeRequests/1/player-1'), 1), 'a player may request one extra-time extension');
  await assertFails(set(ref(player, 'public/battles/ROOM01/extraTimeRequests/1/player-1'), 1), 'extra-time requests cannot be repeated');
  await assertFails(set(ref(outsider, 'public/battles/ROOM01/extraTimeRequests/1/outsider'), 1), 'non-members cannot request extra time');
  await assertSucceeds(get(ref(host, 'battleSecrets/ROOM01/1')), 'only the room host must be able to read private answer keys');
  await assertFails(get(ref(player, 'battleSecrets/ROOM01/1')), 'players must not read private answer keys');
  const publicQuestion = await get(ref(player, 'public/battles/ROOM01/question'));
  assert.equal(publicQuestion.val().answer, undefined, 'public room question must not expose its answer before reveal');
  await assertSucceeds(get(ref(player, 'battleLifelines/ROOM01/1/player-1')), 'players may read their own private 50/50 hint');
  await assertFails(get(ref(player, 'battleLifelines/ROOM01/1/host-1')), 'players must not read another player’s 50/50 hint');
  await assertSucceeds(set(ref(host, 'battleLifelines/ROOM01/1/outsider'), { hiddenIndices: [0, 2] }), 'host may provision private 50/50 hints');
  await assertFails(set(ref(host, 'battleLifelines/ROOM01/1/outsider'), { hiddenIndices: [1, 3] }), 'host cannot overwrite a private 50/50 hint after provisioning');
  await assertFails(set(ref(host, 'battleAnswers/ROOM01'), null), 'host client cannot clear private answers during a match');
  await assertFails(set(ref(host, 'battleLifelines/ROOM01'), null), 'host client cannot clear all private lifeline hints');
  await assertFails(set(ref(player, 'battleAnswers/ROOM01'), null), 'players cannot clear the private answer collection');
  await assertSucceeds(update(ref(host), { 'public/battles/ROOM01/roundEndsAt': now + 25000, 'battleSecrets/ROOM01/1/extraTimeApplied/player-1': true }), 'host may atomically apply a requested extra-time extension');
  await assertFails(set(ref(player, 'battleSecrets/ROOM01/1'), { answer: 3 }), 'players must not overwrite private answer keys');
  await assertFails(set(ref(host, 'battleSecrets/ROOM01/1'), { answer: 3, q: 'Changed', options: ['A', 'B', 'C', 'D'] }), 'host must not replace an existing answer key');
  await assertFails(set(ref(host, 'battleSecrets/ROOM01/1/results/player-1'), { correct: true, earned: 999 }), 'host client must not forge trusted round results');
  await assertSucceeds(set(ref(host, 'battleSecrets/ROOM01/1/extraTimeApplied/bot_ai'), true), 'host may mark a one-time extra-time application');
  await assertFails(set(ref(host, 'battleSecrets/ROOM01'), null), 'host client cannot erase private round keys; backend reset handles cleanup');
  await assertFails(set(ref(outsider, 'public/battles/ROOM01/players/outsider'), { name: 'Late joiner', score: 0, team: 'A', processedRound: 0 }), 'new players must not join after a match starts');

  await assertFails(set(ref(outsider, 'public/studyRoom/general-study-room/pomodoro'), { running: true }), 'non-members must not control room pomodoro');
  await assertSucceeds(set(ref(player, 'public/studyRoom/general-study-room/pomodoro'), { running: true }), 'room members must retain shared pomodoro access');

  await assertFails(update(ref(player, 'public/battles/ROOM01/players/player-1'), { score: 999 }), 'players must not change their own score');
  await assertFails(update(ref(player, 'public/battles/ROOM01/players/player-1'), { processedRound: 1 }), 'players must not forge processed-round state');
  await assertFails(update(ref(player, 'public/battles/ROOM01/players/player-1'), { team: 'A' }), 'players must not switch teams after a match starts');
  await assertFails(update(ref(player, 'public/battles/ROOM01/players/player-1'), { name: 'Changed during game' }), 'players cannot mutate their room profile while a match is active');
  await assertFails(update(ref(host, 'public/battles/ROOM01/players/player-1'), {
    score: 12,
    streak: 1,
    maxStreak: 1,
    processedRound: 1
  }), 'even the room host must not write trusted scores from a client');
  await assertFails(update(ref(host, 'public/battles/ROOM01/players/player-1'), {
    score: 0, streak: 0, maxStreak: 0, processedRound: 0, eliminated: false
  }), 'the host cannot reset scores during an active match');
  await assertFails(update(ref(host, 'public/battles/ROOMFINISHED/players/player-1'), {
    score: 0, streak: 0, maxStreak: 0, processedRound: 0, eliminated: false
  }), 'even after a match, the host must use the trusted reset endpoint');
  await assertFails(update(ref(host, 'public/battles/ROOM01'), { players: { 'player-1': { name: 'Player', score: 999, team: 'B', processedRound: 99 } } }), 'host cannot bypass score protection through a parent room update');

  await assertSucceeds(get(ref(host, 'battleAnswers/ROOM01/1')), 'the host may read all private answers for the active round');
  await assertFails(get(ref(player, 'battleAnswers/ROOM01/1')), 'players must not read the whole private answer collection');
  await assertSucceeds(get(ref(player, 'battleAnswers/ROOM01/1/player-1')), 'a player may read only their own answer');
  await assertFails(get(ref(player, 'battleAnswers/ROOM01/1/host-1')), 'players must not read another player’s answer');
  await assertFails(get(ref(outsider, 'battleAnswers/ROOM01/1/player-1')), 'outsiders must not read private answers');
  await assertSucceeds(set(ref(player, 'battleAnswers/ROOM01/1/player-1'), { idx: 1, at: Date.now() }), 'a room member may submit one private answer');
  await assertFails(set(ref(player, 'battleAnswers/ROOM01/1/player-1'), { idx: 0, at: Date.now() }), 'a private answer must not be overwritten');
  await assertSucceeds(set(ref(host, 'battleAnswers/ROOM01/1/bot_ai'), { idx: 2, at: Date.now() }), 'the host may submit the AI bot answer');
  await assertFails(set(ref(outsider, 'battleAnswers/ROOM01/1/outsider'), { idx: 1, at: Date.now() }), 'non-members must not submit private answers');
  await assertFails(set(ref(player, 'battleAnswers/ROOMEXPIRED/1/player-1'), { idx: 1, at: Date.now() }), 'private answers must be rejected after the round deadline');
  await assertFails(set(ref(player, 'battleAnswers/ROOM01/1/player-1'), { idx: 1, at: Date.now(), correct: true, earned: 1000 }), 'clients must not submit trusted correctness or score fields');
  await assertFails(set(ref(player, 'battleAnswers/ROOMCLOSED/1/player-1'), { idx: 1, at: Date.now() }), 'players must not submit answers after the host closes the round');
  await assertFails(set(ref(player, 'battleAnswers/ROOM01/2/player-1'), { idx: 1, at: Date.now() }), 'players may only answer the currently active round');
  await assertFails(set(ref(player, 'battleAnswers/ROOM01/1/player-1'), { idx: 1.5, at: Date.now() }), 'answer index must be an integer');
  const publicAnswers = await get(ref(player, 'public/battles/ROOM01/answers'));
  assert.equal(publicAnswers.val(), null, 'public battle room must not store player answers');


  await assertFails(set(ref(outsider, 'messages/group1/msg1'), {
    senderId: 'outsider',
    senderUid: 'outsider',
    text: 'unauthorized',
    createdAt: Date.now()
  }), 'non-members must not write conversation messages');
  await assertSucceeds(set(ref(player, 'messages/group1/msg2'), {
    senderId: 'player-1',
    senderUid: 'player-1',
    text: 'authorized',
    createdAt: Date.now()
  }), 'conversation members must retain message access');

  const dmNotification = {
    type: 'message',
    senderId: 'player-1',
    senderName: 'Player',
    preview: 'Hello',
    chatId: 'dm_player-1_host-1',
    conversationId: 'dm_player-1_host-1',
    messageId: 'message1',
    read: false,
    status: '',
    timestamp: now
  };
  await assertSucceeds(set(ref(player, 'public/notifications/host-1/msg1'), dmNotification),
    'a DM member may create a notification for the other member when it references their committed message');
  await assertSucceeds(set(ref(player, 'notifications/host-1/msg1'), dmNotification),
    'the legacy notification mirror must accept the same verified DM notification');
  await assertSucceeds(update(ref(host, 'public/notifications/host-1/msg1'), { read: true }),
    'the recipient must retain control of read status');
  await assertFails(set(ref(outsider, 'public/notifications/host-1/forged'), {
    ...dmNotification,
    senderId: 'outsider'
  }), 'an outsider cannot forge a message notification');
  await assertFails(set(ref(player, 'public/notifications/outsider/not-member'), {
    ...dmNotification
  }), 'a sender cannot notify a UID outside the direct conversation');
  await assertSucceeds(set(ref(player, 'public/notifications/host-1/friend-request'), {
    type: 'friend_request',
    senderId: 'player-1',
    senderName: 'Player',
    preview: 'أرسل لك طلب صداقة',
    chatId: '',
    conversationId: '',
    messageId: '',
    read: false,
    status: 'pending',
    timestamp: now
  }), 'a sender with an existing friend link may create a friend-request notification');

  console.log('Firebase Realtime Database emulator rules: all authorization checks passed.');
} finally {
  await env.cleanup();
}
