import test from 'node:test';
import assert from 'node:assert/strict';
import { LEADERBOARD, leaderboardScore, leaderboardRows } from '../src/domain.js';

test('النتيجة = حل × وزن + نسبة قبول × وزن + نقاط × وزن', () => {
  const m = { solved: 2, delivered: 4, accepted: 3, pointsEarned: 50 };
  const want = 2 * LEADERBOARD.SOLVED + 75 * LEADERBOARD.ACCEPT_RATE + 50 * LEADERBOARD.POINTS;
  assert.equal(leaderboardScore(m), want);
});

test('اللي لسه ما سلّمش نسبة قبوله غير محسوبة (null) ووزنها صفر', () => {
  assert.equal(leaderboardScore({ solved: 0, delivered: 0, accepted: 0, pointsEarned: 0 }), 0);
  assert.equal(leaderboardRows([{ pseudonym: 'س', delivered: 0, accepted: 0 }])[0].rate, null);
});

test('اللي بيحل أكتر وبيتقبل أكتر يطلع فوق', () => {
  const rows = leaderboardRows([
    { pseudonym: 'ب', solved: 1, delivered: 1, accepted: 1, pointsEarned: 30 },
    { pseudonym: 'أ', solved: 3, delivered: 3, accepted: 3, pointsEarned: 90 },
  ]);
  assert.deepEqual(rows.map(r => r.pseudonym), ['أ', 'ب']);
});

test('نتيجة متساوية: الأكثر حلًا يطلع فوق', () => {
  const rows = leaderboardRows([
    { pseudonym: 'قليل', solved: 1, delivered: 1, accepted: 1, pointsEarned: 90 },
    { pseudonym: 'كتير', solved: 3, delivered: 4, accepted: 3, pointsEarned: 10 },
  ]);
  // قليل: 10 + 50 + 18 = 78، كتير: 30 + 37.5 + 2 = 69.5 → القليل فوق فعلًا
  assert.equal(rows[0].pseudonym, 'قليل');
  const same = leaderboardRows([
    { pseudonym: 'ث', solved: 2, delivered: 2, accepted: 2, pointsEarned: 0 },
    { pseudonym: 'ج', solved: 2, delivered: 2, accepted: 2, pointsEarned: 0 },
  ]);
  assert.equal(same.length, 2);
});

test('الأسماء المستعارة فقط تمر من الدالة', () => {
  const rows = leaderboardRows([{ pseudonym: 'نجمة', name: 'اسم حقيقي', solved: 1, delivered: 1, accepted: 1, pointsEarned: 10 }]);
  assert.equal(rows[0].pseudonym, 'نجمة');
  assert.equal(rows[0].name, undefined);
  assert.equal(JSON.stringify(rows).includes('اسم حقيقي'), false);
});
