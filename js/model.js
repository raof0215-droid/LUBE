// 회원·회차권 로직. 모든 함수는 입력을 바꾸지 않고 새 객체를 돌려준다.

const pad = (n) => String(n).padStart(2, '0');

export function todayStr(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function checkTotal(total) {
  if (!Number.isInteger(total) || total < 1) throw new Error('회차는 1 이상이어야 해요');
  return total;
}

function checkName(name) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) throw new Error('이름을 입력해 주세요');
  return trimmed;
}

function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const clonePass = (p) => ({ ...p, attendance: [...p.attendance] });
const cloneSlot = (s) => ({ ...s, days: [...s.days] });
const clone = (m) => ({
  ...m,
  current: clonePass(m.current),
  history: m.history.map(clonePass),
  schedule: (m.schedule ?? []).map(cloneSlot),
  oldSchedules: (m.oldSchedules ?? []).map((o) => ({ from: o.from, schedule: o.schedule.map(cloneSlot) })),
  absences: [...(m.absences ?? [])],
});

export function createMember({ name, phone = '', memo = '', total = 8, start = todayStr(), schedule = [] }, id = newId()) {
  return {
    id,
    name: checkName(name),
    phone: String(phone).trim(),
    memo: String(memo).trim(),
    status: 'active',
    perPass: checkTotal(total),
    current: { start, total, attendance: [] },
    history: [],
    schedule: checkSchedule(schedule),
    scheduleFrom: start,
    oldSchedules: [],
    absences: [],
    createdAt: new Date().toISOString(),
  };
}

// ---------- 고정 수업 시간 ----------
// schedule: [{ days: [1, 3], start: '17:00', end: '18:00' }]  (days: 0=일 … 6=토)
export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const isTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

export function checkSchedule(schedule) {
  if (!Array.isArray(schedule)) throw new Error('수업 시간이 올바르지 않아요');
  return schedule.map((s) => {
    const days = [...new Set(s?.days ?? [])].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
    if (!days.length) throw new Error('수업 요일을 골라 주세요');
    if (!isTime(s.start) || !isTime(s.end)) throw new Error('수업 시간을 입력해 주세요');
    if (s.end <= s.start) throw new Error('끝나는 시간이 시작 시간보다 늦어야 해요');
    days.sort((a, b) => DAY_ORDER.indexOf(a) - DAY_ORDER.indexOf(b));
    return { days, start: s.start, end: s.end };
  });
}

export const firstStart = (m) => m.history[0]?.start ?? m.current.start;

// 수업 시간을 바꾸면 바꾼 날부터 적용하고, 그 전 날짜는 예전 시간표를 그대로 쓴다.
// scheduleFrom: 지금 시간표가 적용되기 시작한 날 · oldSchedules: [{ from, schedule }] (오래된 순)
export function setSchedule(m, schedule, today = todayStr()) {
  const member = clone(m);
  const next = checkSchedule(schedule);
  const from = m.scheduleFrom ?? firstStart(m);
  if (from < today) {
    if (member.schedule.length) {
      member.oldSchedules = [...member.oldSchedules.filter((o) => o.from < from), { from, schedule: member.schedule }];
    }
    member.scheduleFrom = today;
  } else {
    member.scheduleFrom = from;
  }
  member.schedule = next;
  return member;
}

export function scheduleOn(m, date) {
  const from = m.scheduleFrom ?? firstStart(m);
  if (date >= from) return m.schedule ?? [];
  return (m.oldSchedules ?? []).filter((o) => o.from <= date).at(-1)?.schedule ?? [];
}

const weekday = (date) => {
  const [y, mo, d] = date.split('-').map(Number);
  return new Date(y, mo - 1, d).getDay();
};

// 그 날짜에 잡혀 있던 수업 시간(없으면 null)
export function slotOn(m, date) {
  const wd = weekday(date);
  const slots = scheduleOn(m, date).filter((s) => s.days.includes(wd));
  slots.sort((a, b) => a.start.localeCompare(b.start));
  return slots[0] ?? null;
}

// ---------- 날짜별 출석 / 결석 ----------
const presentIn = (m, date) => m.current.attendance.includes(date) || m.history.some((p) => p.attendance.includes(date));

export function dayStatus(m, date) {
  if (presentIn(m, date)) return 'present';
  if ((m.absences ?? []).includes(date)) return 'absent';
  return null;
}

function dropCurrentAttendance(member, date) {
  if (!member.current.attendance.includes(date)) {
    if (member.history.some((p) => p.attendance.includes(date))) {
      throw new Error('지난 회차권의 출석 기록이라 바꿀 수 없어요');
    }
    return;
  }
  member.current.attendance = member.current.attendance.filter((d) => d !== date);
}

// 출석: 1회 차감. 이미 출석한 날이면 그대로 둔다.
export function markPresent(m, date) {
  if (presentIn(m, date)) return { member: m, justFinished: false };
  if (remaining(m) === 0) throw new Error('남은 횟수가 없어요. 재등록해 주세요');
  const member = clone(m);
  member.absences = member.absences.filter((d) => d !== date);
  const list = member.current.attendance;
  const at = list.findIndex((d) => d > date);
  list.splice(at === -1 ? list.length : at, 0, date);
  return { member, justFinished: remaining(member) === 0 };
}

// 결석: 횟수는 차감하지 않고 기록만 남긴다. 출석이었다면 1회 되돌린다.
export function markAbsent(m, date) {
  const member = clone(m);
  dropCurrentAttendance(member, date);
  if (!member.absences.includes(date)) member.absences = [...member.absences, date].sort();
  return member;
}

// 체크 해제: 출석·결석 기록을 모두 지운다.
export function clearMark(m, date) {
  const member = clone(m);
  dropCurrentAttendance(member, date);
  member.absences = member.absences.filter((d) => d !== date);
  return member;
}

export function remaining(m) {
  return Math.max(0, m.current.total - m.current.attendance.length);
}

export function status(m) {
  const left = remaining(m);
  if (left === 0) return 'done';
  if (left === 1) return 'low';
  return 'ok';
}

export function checkIn(m, date) {
  if (remaining(m) === 0) throw new Error('남은 횟수가 없어요. 재등록해 주세요');
  const sameDay = m.current.attendance.includes(date);
  const member = clone(m);
  member.current.attendance.push(date);
  return { member, sameDay, justFinished: remaining(member) === 0 };
}

export function undoCheckIn(m, index) {
  const member = clone(m);
  member.current.attendance.splice(index, 1);
  return member;
}

export function renew(m, { total, start }) {
  const member = clone(m);
  member.history.push(clonePass(m.current));
  member.perPass = checkTotal(total);
  member.current = { start, total: total + remaining(m), attendance: [] };
  return member;
}

export function setTotal(m, total) {
  const member = clone(m);
  member.current.total = checkTotal(total);
  member.perPass = Math.max(1, (m.perPass ?? m.current.total) + total - m.current.total);
  return member;
}

export function updateInfo(m, { name, phone = m.phone, memo = m.memo }) {
  return { ...clone(m), name: checkName(name), phone: String(phone).trim(), memo: String(memo).trim() };
}

export const withdraw = (m) => ({ ...clone(m), status: 'withdrawn' });
export const restore = (m) => ({ ...clone(m), status: 'active' });

const byName = (a, b) => a.name.localeCompare(b.name, 'ko');

export function sortByName(members) {
  return [...members].sort(byName);
}

export function needsAttention(members) {
  const rank = { done: 0, low: 1 };
  return members
    .filter((m) => m.status === 'active' && status(m) !== 'ok')
    .sort((a, b) => rank[status(a)] - rank[status(b)] || byName(a, b));
}
