import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  todayStr, createMember, remaining, status, checkIn, undoCheckIn,
  renew, setTotal, withdraw, restore, needsAttention, sortByName,
} from '../js/model.js';

const mk = (name, total = 8, id = name) => createMember({ name, total, start: '2026-11-01' }, id);
const attend = (m, n, date = '2026-11-02') => {
  for (let i = 0; i < n; i++) m = checkIn(m, date).member;
  return m;
};

test('todayStr uses local date, not UTC', () => {
  assert.equal(todayStr(new Date(2026, 10, 26, 1, 30)), '2026-11-26');
  assert.equal(todayStr(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});

test('createMember defaults to 8 sessions and trims name', () => {
  const m = createMember({ name: '  김지은 ', start: '2026-11-15' }, 'a');
  assert.equal(m.id, 'a');
  assert.equal(m.name, '김지은');
  assert.equal(m.current.total, 8);
  assert.equal(m.current.start, '2026-11-15');
  assert.deepEqual(m.current.attendance, []);
  assert.deepEqual(m.history, []);
  assert.equal(remaining(m), 8);
  assert.equal(m.status, 'active');
});

test('createMember generates an id when none given', () => {
  const a = createMember({ name: 'a' });
  const b = createMember({ name: 'b' });
  assert.ok(a.id && b.id && a.id !== b.id);
});

test('createMember rejects empty name and total below 1', () => {
  assert.throws(() => createMember({ name: '   ' }), /이름을 입력해 주세요/);
  assert.throws(() => createMember({ name: 'a', total: 0 }), /회차는 1 이상이어야 해요/);
  assert.throws(() => createMember({ name: 'a', total: 2.5 }), /회차는 1 이상이어야 해요/);
});

test('checkIn deducts one session and flags sameDay / justFinished', () => {
  const first = checkIn(mk('a', 2), '2026-11-26');
  assert.equal(remaining(first.member), 1);
  assert.equal(first.sameDay, false);
  assert.equal(first.justFinished, false);
  const second = checkIn(first.member, '2026-11-26');
  assert.equal(second.sameDay, true);
  assert.equal(second.justFinished, true);
  assert.equal(remaining(second.member), 0);
});

test('checkIn throws when no sessions remain', () => {
  const m = attend(mk('a', 1), 1);
  assert.throws(() => checkIn(m, '2026-11-27'), /남은 횟수가 없어요/);
});

test('undoCheckIn removes the record and restores a session', () => {
  let m = checkIn(mk('a'), '2026-11-02').member;
  m = checkIn(m, '2026-11-05').member;
  m = undoCheckIn(m, 0);
  assert.deepEqual(m.current.attendance, ['2026-11-05']);
  assert.equal(remaining(m), 7);
});

test('renew moves current pass to history and carries leftover', () => {
  const m = renew(attend(mk('a'), 6), { total: 8, start: '2026-12-01' });
  assert.equal(m.current.total, 10);
  assert.equal(m.current.start, '2026-12-01');
  assert.deepEqual(m.current.attendance, []);
  assert.equal(m.history.length, 1);
  assert.equal(m.history[0].attendance.length, 6);
});

test('renew of an exhausted pass starts fresh with the given total', () => {
  const m = renew(attend(mk('a', 2), 2), { total: 10, start: '2026-12-01' });
  assert.equal(m.current.total, 10);
});

test('setTotal below sessions used clamps remaining to 0', () => {
  const m = setTotal(attend(mk('a'), 5), 3);
  assert.equal(m.current.total, 3);
  assert.equal(remaining(m), 0);
  assert.equal(status(m), 'done');
  assert.throws(() => setTotal(m, 0), /회차는 1 이상이어야 해요/);
});

test('status thresholds: 2+ ok, 1 low, 0 done', () => {
  assert.equal(status(attend(mk('a', 3), 1)), 'ok');
  assert.equal(status(attend(mk('a', 3), 2)), 'low');
  assert.equal(status(attend(mk('a', 3), 3)), 'done');
});

test('withdraw and restore toggle status', () => {
  const w = withdraw(mk('a'));
  assert.equal(w.status, 'withdrawn');
  assert.equal(restore(w).status, 'active');
});

test('needsAttention: active only, done before low, then by name', () => {
  const list = [
    attend(mk('하늘', 2), 1),          // low
    attend(mk('가람', 2), 1),          // low
    attend(mk('나리', 2), 2),          // done
    mk('다솜', 8),                      // ok
    withdraw(attend(mk('마루', 1), 1)), // done but withdrawn
  ];
  assert.deepEqual(needsAttention(list).map((m) => m.name), ['나리', '가람', '하늘']);
});

test('sortByName sorts in Korean order without mutating', () => {
  const list = [mk('하늘'), mk('가람'), mk('나리')];
  assert.deepEqual(sortByName(list).map((m) => m.name), ['가람', '나리', '하늘']);
  assert.equal(list[0].name, '하늘');
});

test('functions do not mutate their input', () => {
  const m = mk('a');
  checkIn(m, '2026-11-02');
  renew(m, { total: 8, start: '2026-12-01' });
  setTotal(m, 3);
  withdraw(m);
  assert.equal(m.current.attendance.length, 0);
  assert.equal(m.current.total, 8);
  assert.equal(m.history.length, 0);
  assert.equal(m.status, 'active');
});

test('updateInfo changes name/phone/memo and validates name', async () => {
  const { updateInfo } = await import('../js/model.js');
  assert.equal(typeof updateInfo, 'function');
  const m = updateInfo(mk('a'), { name: ' 이민아 ', phone: '010', memo: '허리 주의' });
  assert.equal(m.name, '이민아');
  assert.equal(m.phone, '010');
  assert.equal(m.memo, '허리 주의');
  assert.equal(m.current.total, 8);
  assert.throws(() => updateInfo(m, { name: '' }), /이름을 입력해 주세요/);
});

test('perPass remembers the purchased pass size, separate from carried total', () => {
  const m = createMember({ name: 'a', total: 10 }, 'a');
  assert.equal(m.perPass, 10);
  const r = renew(attend(m, 8), { total: 12, start: '2026-12-01' });
  assert.equal(r.current.total, 14);
  assert.equal(r.perPass, 12);
});

test('setTotal shifts perPass by the same amount so renewals follow corrections', () => {
  const fixed = setTotal(mk('a', 8), 10);          // typo fix, no carry-over
  assert.equal(fixed.perPass, 10);
  const carried = renew(attend(mk('b', 8), 6), { total: 8, start: '2026-12-01' }); // total 10, perPass 8
  assert.equal(setTotal(carried, 12).perPass, 10);
  assert.equal(setTotal(mk('c', 8), 1).perPass, 1);
});
