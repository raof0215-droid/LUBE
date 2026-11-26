import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, save, exportBackup, parseBackup, KEY } from '../js/store.js';
import { createMember, checkIn } from '../js/model.js';

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    data,
  };
}

const sample = () => [
  checkIn(createMember({ name: '김지은', start: '2026-11-01' }, 'a'), '2026-11-02').member,
  createMember({ name: '박수진', total: 10, start: '2026-11-03' }, 'b'),
];

test('storage key is pilates.v1', () => {
  assert.equal(KEY, 'pilates.v1');
});

test('load returns empty list when nothing saved', () => {
  assert.deepEqual(load(fakeStorage()), { members: [], recovered: false });
});

test('save then load round-trips members', () => {
  const s = fakeStorage();
  const members = sample();
  save(members, s);
  assert.deepEqual(load(s), { members, recovered: false });
  assert.equal(JSON.parse(s.data[KEY]).version, 1);
});

test('load keeps corrupt data aside and starts empty', () => {
  const s = fakeStorage({ 'pilates.v1': '{not json' });
  assert.deepEqual(load(s), { members: [], recovered: true });
  assert.equal(s.getItem('pilates.v1.corrupt'), '{not json');
});

test('load treats wrong shape as corrupt', () => {
  const s = fakeStorage({ 'pilates.v1': '{"version":1,"members":"oops"}' });
  assert.equal(load(s).recovered, true);
  assert.equal(s.getItem('pilates.v1.corrupt'), '{"version":1,"members":"oops"}');
});

test('exportBackup → parseBackup round-trips with dated filename', () => {
  const members = sample();
  const { filename, text } = exportBackup(members, new Date(2026, 10, 26, 1, 0));
  assert.equal(filename, 'pilates-backup-2026-11-26.json');
  assert.equal(JSON.parse(text).app, 'pilates');
  assert.deepEqual(parseBackup(text), members);
});

test('parseBackup rejects foreign JSON, plain text and bad members', () => {
  for (const bad of ['{"a":1}', 'hello', '{"app":"pilates","members":[{"id":"x"}]}', '{"app":"pilates","members":{}}']) {
    assert.throws(() => parseBackup(bad), /올바른 백업 파일이 아니에요/, bad);
  }
});

test('parseBackup fills perPass from current.total when missing', () => {
  const text = JSON.stringify({ app: 'pilates', members: [{ id: 'x', name: 'a', current: { start: '2026-11-01', total: 6, attendance: [] } }] });
  assert.equal(parseBackup(text)[0].perPass, 6);
});
