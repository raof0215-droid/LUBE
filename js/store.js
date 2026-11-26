// 기기(localStorage) 저장과 백업 파일 처리. 네트워크로는 아무것도 보내지 않는다.
import { todayStr } from './model.js';

export const KEY = 'pilates.v1';
const CORRUPT_KEY = `${KEY}.corrupt`;
const BAD_BACKUP = '올바른 백업 파일이 아니에요';

const defaultStorage = () => globalThis.localStorage;

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isPass = (p) => !!p && typeof p === 'object'
  && isDate(p.start) && Number.isInteger(p.total) && p.total >= 1
  && Array.isArray(p.attendance) && p.attendance.every(isDate);

const isTime = (t) => typeof t === 'string' && /^\d{2}:\d{2}$/.test(t);
const isSlot = (s) => !!s && typeof s === 'object'
  && Array.isArray(s.days) && s.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
  && isTime(s.start) && isTime(s.end);

function isMember(m) {
  return !!m && typeof m === 'object'
    && typeof m.id === 'string' && typeof m.name === 'string'
    && isPass(m.current)
    && (m.status === undefined || m.status === 'active' || m.status === 'withdrawn')
    && (m.history === undefined || (Array.isArray(m.history) && m.history.every(isPass)))
    && (m.schedule === undefined || (Array.isArray(m.schedule) && m.schedule.every(isSlot)))
    && (m.absences === undefined || (Array.isArray(m.absences) && m.absences.every(isDate)))
    && (m.scheduleFrom === undefined || isDate(m.scheduleFrom))
    && (m.oldSchedules === undefined || (Array.isArray(m.oldSchedules)
      && m.oldSchedules.every((o) => !!o && isDate(o.from) && Array.isArray(o.schedule) && o.schedule.every(isSlot))));
}

function keepCorrupt(storage, raw) {
  let kept = [];
  try {
    const prev = JSON.parse(storage.getItem(CORRUPT_KEY) || '[]');
    if (Array.isArray(prev)) kept = prev;
  } catch {
    kept = [{ at: null, raw: storage.getItem(CORRUPT_KEY) }];
  }
  kept.push({ at: new Date().toISOString(), raw });
  storage.setItem(CORRUPT_KEY, JSON.stringify(kept));
}

export function exportCorrupt(storage = defaultStorage(), now = new Date()) {
  const kept = storage.getItem(CORRUPT_KEY);
  if (kept === null) return null;
  return { filename: `pilates-corrupt-${todayStr(now)}.json`, text: kept };
}

const normalize = (m) => ({ phone: '', memo: '', status: 'active', history: [], schedule: [], oldSchedules: [], absences: [], perPass: m.current.total, ...m });

export function load(storage = defaultStorage()) {
  const raw = storage.getItem(KEY);
  if (raw === null) return { members: [], recovered: false };
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data?.members) || !data.members.every(isMember)) throw new Error('shape');
    return { members: data.members.map(normalize), recovered: false };
  } catch {
    keepCorrupt(storage, raw);
    return { members: [], recovered: true };
  }
}

export function save(members, storage = defaultStorage()) {
  storage.setItem(KEY, JSON.stringify({ version: 1, members }));
}

export function exportBackup(members, now = new Date()) {
  return {
    filename: `pilates-backup-${todayStr(now)}.json`,
    text: JSON.stringify({ app: 'pilates', version: 1, exportedAt: now.toISOString(), members }, null, 2),
  };
}

export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(BAD_BACKUP);
  }
  if (data?.app !== 'pilates' || !Array.isArray(data.members) || !data.members.every(isMember)) {
    throw new Error(BAD_BACKUP);
  }
  return data.members.map(normalize);
}
