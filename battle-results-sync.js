/* Battle round-result synchronization only.
 * Keeps answer closure, trusted score commit, persisted-score verification,
 * and result publication isolated from timer and round progression logic.
 */
(function (window) {
    'use strict';

    async function commitRoundResults(options) {
        const cfg = options || {};
        const db = cfg.db;
        const roomCode = cfg.roomCode;
        const round = Number(cfg.round) || 0;
        const room = cfg.room || {};
        if (!db || !roomCode || !round || typeof cfg.processScores !== 'function') return false;

        const roomRef = db.ref(`public/battles/${roomCode}`);
        try {
            if (!room.answersClosed) {
                await roomRef.update({ answersClosed: true });
                room.answersClosed = true;
            }

            const activePlayers = Object.keys(room.players || {}).filter((uid) =>
                room.players[uid] && !room.players[uid].eliminated
            );
            let answerCount = 0;
            const answersSnap = await db.ref(`battleAnswers/${roomCode}/${round}`).get();
            answerCount = answersSnap.exists() ? answersSnap.numChildren() : 0;
            if (answerCount < activePlayers.length) {
                await new Promise((resolve) => setTimeout(resolve, 1000));
            }

            const scorePayload = await cfg.processScores();
            if (!scorePayload || Number(scorePayload.pending || 0) > 0) {
                cfg.setStatus && cfg.setStatus('جارٍ اعتماد نقاط الجولة على الخادم قبل عرض النتيجة...');
                return false;
            }

            const roomSnap = await roomRef.get();
            const freshRoom = roomSnap.val() || room;
            const players = freshRoom.players || {};
            const incomplete = Object.values(players).some((player) =>
                player && !player.eliminated && Number(player.processedRound || 0) < round
            );
            if (incomplete) {
                cfg.setStatus && cfg.setStatus('الخادم لم يكمل تحديث لوحة النقاط بعد، ستتم إعادة المحاولة تلقائياً...');
                return false;
            }

            const secretSnap = await db.ref(`battleSecrets/${roomCode}/${round}`).get();
            const secret = secretSnap.val() || {};
            if (!Number.isInteger(secret.answer)) {
                cfg.setStatus && cfg.setStatus('مفتاح إجابة الجولة غير متوفر، لن يتم نشر نتيجة غير مكتملة.', true);
                return false;
            }

            const resultsSnap = await db.ref(`battleSecrets/${roomCode}/${round}/results`).get();
            const question = freshRoom.question || {};
            await db.ref(`public/battles/${roomCode}/roundResults/${round}`).set({
                answer: secret.answer,
                explanation: secret.explanation || '',
                q: question.q || secret.q || '',
                options: question.options || secret.options || [],
                results: resultsSnap.val() || {}
            });
            await db.ref(`public/battles/${roomCode}/question`).update({
                answer: secret.answer,
                explanation: secret.explanation || '',
                revealed: true
            });
            return true;
        } catch (err) {
            cfg.setStatus && cfg.setStatus('تعذر مزامنة نتيجة الجولة: ' + (cfg.errorText ? cfg.errorText(err) : (err.message || 'خطأ')), true);
            return false;
        }
    }

    window.BattleResultsSync = { commitRoundResults };
    if (typeof module !== 'undefined' && module.exports) module.exports = window.BattleResultsSync;
})(typeof window !== 'undefined' ? window : {});
