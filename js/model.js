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
const clone = (m) => ({ ...m, current: clonePass(m.current), history: m.history.map(clonePass) });

export function createMember({ name, phone = '', memo = '', total = 8, start = todayStr() }, id = newId()) {
  return {
    id,
    name: checkName(name),
    phone: String(phone).trim(),
    memo: String(memo).trim(),
    status: 'active',
    perPass: checkTotal(total),
    current: { start, total, attendance: [] },
    history: [],
    createdAt: new Date().toISOString(),
  };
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
