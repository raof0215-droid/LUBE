// 기기(localStorage) 저장과 백업 파일 처리. 네트워크로는 아무것도 보내지 않는다.
import { todayStr } from './model.js';

export const KEY = 'pilates.v1';
const CORRUPT_KEY = `${KEY}.corrupt`;
const BAD_BACKUP = '올바른 백업 파일이 아니에요';

const defaultStorage = () => globalThis.localStorage;

function isMember(m) {
  return !!m && typeof m === 'object'
    && typeof m.id === 'string' && typeof m.name === 'string'
    && !!m.current && Number.isInteger(m.current.total) && Array.isArray(m.current.attendance)
    && (m.history === undefined || Array.isArray(m.history));
}

const normalize = (m) => ({ phone: '', memo: '', status: 'active', history: [], perPass: m.current.total, ...m });

export function load(storage = defaultStorage()) {
  const raw = storage.getItem(KEY);
  if (raw === null) return { members: [], recovered: false };
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data?.members) || !data.members.every(isMember)) throw new Error('shape');
    return { members: data.members.map(normalize), recovered: false };
  } catch {
    storage.setItem(CORRUPT_KEY, raw);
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
