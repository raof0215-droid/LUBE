import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createMember, remaining, renew, checkIn, setSchedule, slotOn, dayStatus,
  markPresent, markAbsent, clearMark,
} from '../js/model.js';
import { save, load, parseBackup, exportBackup } from '../js/store.js';

const mk = (schedule = []) => createMember({ name: 'a', total: 2, start: '2026-11-01', schedule }, 'a');
const monWed = { days: [3, 1], start: '17:00', end: '18:00' };

test('schedule is validated and days sorted Mon-first', () => {
  const m = mk([{ days: [0, 2], start: '11:00', end: '12:00' }]);
  assert.deepEqual(m.schedule, [{ days: [2, 0], start: '11:00', end: '12:00' }]);
  assert.throws(() => mk([{ days: [], start: '10:00', end: '11:00' }]), /요일을 골라/);
  assert.throws(() => mk([{ days: [1], start: '', end: '11:00' }]), /시간을 입력/);
  assert.throws(() => mk([{ days: [1], start: '11:00', end: '10:00' }]), /늦어야/);
});

test('slotOn finds the class for that weekday', () => {
  const m = setSchedule(mk(), [monWed, { days: [2], start: '20:00', end: '21:00' }], '2026-11-01');
  assert.equal(slotOn(m, '2026-11-23').start, '17:00'); // 월
  assert.equal(slotOn(m, '2026-11-24').start, '20:00'); // 화
  assert.equal(slotOn(m, '2026-11-26'), null);          // 목
});

test('markPresent deducts once per day and keeps dates in order', () => {
  let m = markPresent(mk(), '2026-11-25').member;
  m = markPresent(m, '2026-11-25').member;
  assert.equal(remaining(m), 1);
  const r = markPresent(m, '2026-11-23');
  assert.deepEqual(r.member.current.attendance, ['2026-11-23', '2026-11-25']);
  assert.equal(r.justFinished, true);
  assert.throws(() => markPresent(r.member, '2026-11-27'), /남은 횟수가 없어요/);
});

test('markAbsent records without deducting and refunds a prior check-in', () => {
  let m = markPresent(mk(), '2026-11-23').member;
  m = markAbsent(m, '2026-11-23');
  assert.equal(dayStatus(m, '2026-11-23'), 'absent');
  assert.equal(remaining(m), 2);
  m = markPresent(m, '2026-11-23').member;
  assert.equal(dayStatus(m, '2026-11-23'), 'present');
  assert.deepEqual(m.absences, []);
  m = clearMark(markAbsent(m, '2026-11-23'), '2026-11-23');
  assert.equal(dayStatus(m, '2026-11-23'), null);
  assert.equal(remaining(m), 2);
});

test('check-ins on an old pass cannot be changed from the calendar', () => {
  const m = renew(checkIn(mk(), '2026-11-02').member, { total: 8, start: '2026-11-10' });
  assert.equal(dayStatus(m, '2026-11-02'), 'present');
  assert.throws(() => clearMark(m, '2026-11-02'), /지난 회차권/);
  assert.throws(() => markAbsent(m, '2026-11-02'), /지난 회차권/);
});

test('old saved data without schedule still loads, new data round-trips', () => {
  const old = { ...mk() };
  delete old.schedule;
  delete old.absences;
  const data = {};
  const s = { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
  save([old], s);
  const loaded = load(s).members[0];
  assert.deepEqual(loaded.schedule, []);
  assert.deepEqual(loaded.absences, []);
  const withSched = markAbsent(setSchedule(setSchedule(mk([monWed]), [], '2026-11-10'), [monWed], '2026-11-20'), '2026-11-23');
  assert.deepEqual(parseBackup(exportBackup([withSched]).text), [withSched]);
});

test('changing the schedule keeps old times for earlier dates', () => {
  let m = mk([monWed]);                                              // 11/1부터 월수 17시
  m = setSchedule(m, [{ days: [2, 4], start: '20:00', end: '21:00' }], '2026-11-20'); // 11/20부터 화목 20시
  assert.equal(slotOn(m, '2026-11-16').start, '17:00');  // 월, 예전 시간표
  assert.equal(slotOn(m, '2026-11-17'), null);           // 화, 예전엔 수업 없음
  assert.equal(slotOn(m, '2026-11-23'), null);           // 월, 바뀐 뒤 수업 없음
  assert.equal(slotOn(m, '2026-11-24').start, '20:00');  // 화
  assert.equal(slotOn(m, '2026-10-26'), null);           // 등록 전
  const again = setSchedule(m, [monWed], '2026-11-20');  // 같은 날 다시 바꾸면 덮어쓰기
  assert.equal(again.oldSchedules.length, 1);
  assert.equal(slotOn(again, '2026-11-23').start, '17:00');
});

test('a legacy member without schedule gets times from the day they are set', () => {
  const legacy = { ...mk() };
  delete legacy.scheduleFrom;
  const m = setSchedule(legacy, [monWed], '2026-11-26');
  assert.equal(m.scheduleFrom, '2026-11-26');
  assert.equal(slotOn(m, '2026-11-23'), null);
  assert.equal(slotOn(m, '2026-11-30').start, '17:00');
});
