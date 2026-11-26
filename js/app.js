import {
  todayStr, createMember, remaining, status, undoCheckIn, renew,
  setTotal, updateInfo, withdraw, restore, needsAttention, sortByName,
  DAY_ORDER, checkSchedule, setSchedule, slotOn, firstStart, dayStatus,
  markPresent, markAbsent, clearMark,
} from './model.js';
import { load, save, exportBackup, parseBackup, exportCorrupt } from './store.js';
import { createCooldown } from './cooldown.js';

// 출석/결석 버튼을 실수로 두 번 눌러 체크가 바로 풀리는 것을 막는다.
const tapReady = createCooldown(350);

// ---------- state ----------
const SETTINGS_KEY = 'pilates.settings';
const loaded = load();
const state = {
  members: loaded.members,
  settings: readSettings(),
  query: '',
  attDate: todayStr(),
  membersHash: '#/members',
};

function readSettings() {
  try {
    return { defaultTotal: 8, lastBackup: null, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { defaultTotal: 8, lastBackup: null };
  }
}
function saveSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
}

const find = (id) => state.members.find((m) => m.id === id);
function commit(members) {
  state.members = members;
  save(members);
  render();
}
const replace = (member) => commit(state.members.map((m) => (m.id === member.id ? member : m)));

// ---------- dom helpers ----------
const $ = (sel) => document.querySelector(sel);

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
function fmtDate(s, { short = false } = {}) {
  const [y, m, d] = s.split('-').map(Number);
  const wd = WEEK[new Date(y, m - 1, d).getDay()];
  if (short) return `${m}/${d}`;
  const year = y === new Date().getFullYear() ? '' : `${y}년 `;
  return `${year}${m}월 ${d}일 (${wd})`;
}

const fmtDays = (days) => days.map((d) => WEEK[d]).join('·');
const fmtSlot = (s) => `${s.start}–${s.end}`;
const fmtSchedule = (schedule) => schedule.map((s) => `${fmtDays(s.days)} ${fmtSlot(s)}`).join(', ');

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

// ---------- dialogs ----------
function openDialog(build) {
  const dlg = $('#dialog');
  return new Promise((resolve) => {
    let done = false;
    const close = (value) => {
      if (done) return;
      done = true;
      dlg.close();
      resolve(value);
    };
    dlg.replaceChildren(...[].concat(build(close)).filter(Boolean));
    dlg.oncancel = (e) => { e.preventDefault(); close(undefined); };
    dlg.showModal();
  });
}

function ask({ title, message, ok = '확인', cancel = '취소', danger = false }) {
  return openDialog((close) => [
    h('h2', null, title),
    message && h('p', null, message),
    h('div', { class: 'form-actions' },
      cancel && h('button', { class: 'btn', type: 'button', onclick: () => close(false) }, cancel),
      h('button', { class: `btn ${danger ? 'danger solid' : 'primary'}`, type: 'button', onclick: () => close(true) }, ok)),
  ]).then(Boolean);
}

function stepper(name, value) {
  const input = h('input', { name, type: 'number', inputmode: 'numeric', min: '1', step: '1', value: String(value), required: true });
  const bump = (d) => { input.value = String(Math.max(1, (parseInt(input.value, 10) || 0) + d)); input.dispatchEvent(new Event('input', { bubbles: true })); };
  return h('div', { class: 'stepper' },
    h('button', { class: 'btn', type: 'button', 'aria-label': '1 줄이기', onclick: () => bump(-1) }, '−'),
    input,
    h('button', { class: 'btn', type: 'button', 'aria-label': '1 늘리기', onclick: () => bump(1) }, '+'));
}

const field = (label, control, hint) => h('label', { class: 'field' }, h('span', null, label), control, hint && h('small', null, hint));

// Form dialog: onSubmit(values) may throw Error to show a message and keep the dialog open.
function formDialog({ title, message, body, submit, onSubmit }) {
  return openDialog((close) => {
    const error = h('p', { class: 'error' });
    const form = h('form', { class: 'form', novalidate: true },
      body,
      error,
      h('div', { class: 'form-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => close(false) }, '취소'),
        h('button', { class: 'btn primary', type: 'submit' }, submit)));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        onSubmit(Object.fromEntries(new FormData(form)));
        close(true);
      } catch (err) {
        error.textContent = err.message;
      }
    });
    return [h('h2', null, title), message && h('p', null, message), form];
  });
}

const toInt = (v) => (/^\s*\d+\s*$/.test(String(v)) ? parseInt(v, 10) : NaN);

const plusHour = (t) => {
  const [hh, mm] = t.split(':').map(Number);
  return `${String(Math.min(hh + 1, 23)).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
};

// 수업 시간 입력: 요일 버튼 + 시작/끝 시간. 요일을 하나도 고르지 않은 줄은 무시한다.
function scheduleEditor(initial) {
  const entries = [];
  const list = h('div', { class: 'sched-list' });
  function addRow(slot = { days: [], start: '', end: '' }) {
    const days = new Set(slot.days);
    const start = h('input', { type: 'time', value: slot.start || '10:00', 'aria-label': '시작 시간' });
    const end = h('input', { type: 'time', value: slot.end || plusHour(slot.start || '10:00'), 'aria-label': '끝 시간' });
    start.addEventListener('change', () => { if (start.value) end.value = plusHour(start.value); });
    const chips = DAY_ORDER.map((d) => {
      const b = h('button', { class: `chip ${days.has(d) ? 'on' : ''}`, type: 'button', 'aria-pressed': String(days.has(d)) }, WEEK[d]);
      b.addEventListener('click', () => {
        if (days.has(d)) days.delete(d); else days.add(d);
        b.classList.toggle('on', days.has(d));
        b.setAttribute('aria-pressed', String(days.has(d)));
      });
      return b;
    });
    const entry = { read: () => ({ days: [...days], start: start.value, end: end.value }) };
    const row = h('div', { class: 'sched-row' },
      h('div', { class: 'chips' }, chips),
      h('div', { class: 'times' }, start, h('span', null, '~'), end,
        h('button', {
          class: 'btn ghost danger',
          type: 'button',
          onclick: () => { row.remove(); entries.splice(entries.indexOf(entry), 1); },
        }, '삭제')));
    entries.push(entry);
    list.append(row);
  }
  initial.forEach((s) => addRow(s));
  const el = h('div', { class: 'sched' }, list,
    h('button', { class: 'btn', type: 'button', onclick: () => addRow() }, '+ 수업 시간 추가'));
  return { el, read: () => checkSchedule(entries.map((e) => e.read()).filter((s) => s.days.length)) };
}

// ---------- actions ----------
// 출석체크 탭: 같은 버튼을 다시 누르면 체크가 지워진다.
async function doMark(id, date, kind) {
  const m = find(id);
  if (!m || !tapReady()) return;
  try {
    const cur = dayStatus(m, date);
    if (cur === kind) {
      replace(clearMark(m, date));
      toast(`${m.name}님 체크를 지웠어요`);
      return;
    }
    if (kind === 'absent') {
      replace(markAbsent(m, date));
      toast(`${m.name}님 결석${cur === 'present' ? ' · 1회 되돌림' : ''}`);
      return;
    }
    if (date > todayStr()) {
      toast('아직 오지 않은 날은 출석 체크할 수 없어요');
      return;
    }
    if (remaining(m) === 0) {
      const go = await ask({
        title: '남은 횟수가 없어요',
        message: `${m.name}님은 ${m.current.total}회를 모두 사용했어요.\n재등록하고 출석 체크할까요?`,
        ok: '재등록하기',
      });
      if (!go || !(await openRenew(id))) return;
    }
    const r = markPresent(find(id), date);
    replace(r.member);
    if (r.justFinished) {
      const go = await ask({
        title: '횟수를 모두 사용했어요',
        message: `${m.name}님 ${r.member.current.total}회를 모두 사용했어요.\n재등록이 필요해요.`,
        ok: '지금 재등록',
        cancel: '나중에',
      });
      if (go) openRenew(id);
    } else {
      toast(`${m.name}님 출석 · 남은 ${remaining(r.member)}회`);
    }
  } catch (err) {
    toast(err.message);
  }
}

async function markAllPresent(date, ids) {
  const ok = await ask({
    title: `${ids.length}명 모두 출석할까요?`,
    message: '아직 체크하지 않은 회원을 모두 출석으로 바꾸고 1회씩 차감해요.',
    ok: '모두 출석',
  });
  if (!ok) return;
  const skipped = [];
  const members = state.members.map((m) => {
    if (!ids.includes(m.id)) return m;
    if (remaining(m) === 0) { skipped.push(m.name); return m; }
    return markPresent(m, date).member;
  });
  commit(members);
  toast(skipped.length ? `남은 횟수가 없는 ${skipped.join(', ')}님은 빼고 체크했어요` : `${ids.length}명 출석`);
}

function pickExtra(date, excludeIds) {
  const others = sortByName(state.members.filter((m) => m.status === 'active' && !excludeIds.includes(m.id)));
  openDialog((close) => [
    h('h2', null, '다른 회원 출석'),
    h('p', null, `${fmtDate(date)} · 보강이나 추가 수업일 때 써요.`),
    others.length
      ? h('div', { class: 'card pick-list' }, others.map((m) => h('div', {
        class: 'row',
        role: 'button',
        tabindex: '0',
        onclick: () => { close(); doMark(m.id, date, 'present'); },
      },
      h('div', { class: 'who' },
        h('div', { class: 'name' }, m.name),
        h('div', { class: 'sub' }, m.schedule.length ? fmtSchedule(m.schedule) : '수업 시간 미정')),
      pill(m))))
      : h('div', { class: 'card empty' }, '추가할 회원이 없어요'),
    h('div', { class: 'form-actions', style: 'margin-top:16px' },
      h('button', { class: 'btn', type: 'button', onclick: () => close() }, '닫기')),
  ]);
}

function openRenew(id) {
  const m = find(id);
  const left = remaining(m);
  const totalInput = stepper('total', m.perPass || state.settings.defaultTotal);
  const preview = h('small');
  const updatePreview = () => {
    const n = toInt(totalInput.querySelector('input').value);
    preview.textContent = left > 0 && n > 0 ? `남은 ${left}회를 더해서 새 회차권은 총 ${n + left}회가 돼요.` : '';
  };
  totalInput.addEventListener('input', updatePreview);
  updatePreview();
  return formDialog({
    title: `${m.name}님 재등록`,
    body: [
      field('회차', totalInput, null),
      preview,
      field('시작일', h('input', { name: 'start', type: 'date', value: todayStr(), required: true })),
    ],
    submit: '재등록',
    onSubmit: ({ total, start }) => {
      const updated = renew(find(id), { total: toInt(total), start: start || todayStr() });
      replace(updated);
      toast(`${m.name}님 재등록 · 총 ${updated.current.total}회`);
    },
  });
}

function openSetTotal(id) {
  const m = find(id);
  formDialog({
    title: '회차 수정',
    message: `현재 회차권의 전체 횟수를 바꿔요. 지금까지 ${m.current.attendance.length}회 출석했어요.`,
    body: field('전체 회차', stepper('total', m.current.total)),
    submit: '저장',
    onSubmit: ({ total }) => {
      replace(setTotal(find(id), toInt(total)));
      toast('회차를 바꿨어요');
    },
  });
}

function openEditInfo(id) {
  const m = find(id);
  formDialog({
    title: '정보 수정',
    body: [
      field('이름', h('input', { name: 'name', value: m.name, autocomplete: 'off' })),
      field('연락처', h('input', { name: 'phone', type: 'tel', value: m.phone })),
      field('메모', h('textarea', { name: 'memo' }, m.memo)),
    ],
    submit: '저장',
    onSubmit: (v) => {
      replace(updateInfo(find(id), v));
      toast('정보를 저장했어요');
    },
  });
}

function openEditSchedule(id) {
  const m = find(id);
  const editor = scheduleEditor(m.schedule.length ? m.schedule : [{ days: [], start: '', end: '' }]);
  formDialog({
    title: `${m.name}님 수업 시간`,
    message: '바꾼 시간은 오늘부터 달력에 적용돼요. 지난 날짜는 예전 시간 그대로 남아요.',
    body: editor.el,
    submit: '저장',
    onSubmit: () => {
      replace(setSchedule(find(id), editor.read()));
      toast('수업 시간을 저장했어요');
    },
  });
}

async function doUndo(id, index) {
  const m = find(id);
  const date = m.current.attendance[index];
  const ok = await ask({
    title: '출석을 취소할까요?',
    message: `${fmtDate(date)} 출석 기록을 지우고 횟수를 1회 되돌려요.`,
    ok: '출석 취소',
    cancel: '닫기',
    danger: true,
  });
  if (!ok) return;
  replace(undoCheckIn(find(id), index));
  toast('출석을 취소했어요');
}

async function doRemove(id) {
  const m = find(id);
  const withdrawn = m.status === 'withdrawn';
  const choice = await openDialog((close) => [
    h('h2', null, `${m.name}님 삭제`),
    h('p', null, withdrawn
      ? '완전 삭제하면 회원 정보와 모든 출석 기록이 지워지고 되돌릴 수 없어요.'
      : '탈퇴: 목록에서 숨기고 기록은 남겨요. 설정에서 다시 복구할 수 있어요.\n완전 삭제: 회원 정보와 모든 기록을 지워요. 되돌릴 수 없어요.'),
    h('div', { class: 'form-actions stack' },
      !withdrawn && h('button', { class: 'btn primary', type: 'button', onclick: () => close('withdraw') }, '탈퇴 (기록 보관)'),
      h('button', { class: 'btn danger solid', type: 'button', onclick: () => close('delete') }, '완전 삭제'),
      h('button', { class: 'btn', type: 'button', onclick: () => close() }, '취소')),
  ]);
  if (choice === 'withdraw') {
    location.hash = '#/members';
    replace(withdraw(find(id)));
    toast(`${m.name}님을 탈퇴 처리했어요`);
  } else if (choice === 'delete') {
    const sure = await ask({
      title: '정말 완전히 삭제할까요?',
      message: `${m.name}님의 정보와 출석 기록이 모두 사라져요.`,
      ok: '완전 삭제',
      danger: true,
    });
    if (!sure) return;
    location.hash = '#/members';
    commit(state.members.filter((x) => x.id !== id));
    toast(`${m.name}님을 삭제했어요`);
  }
}

function doRestore(id) {
  const m = find(id);
  replace(restore(m));
  toast(`${m.name}님을 복구했어요`);
}

// 파일을 공유 시트(→ "파일에 저장")로 넘기고, 안 되면 다운로드한다. 취소하면 false.
async function shareFile({ filename, text }) {
  const file = new File([text], filename, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return true;
}

async function exportData() {
  if (!(await shareFile(exportBackup(state.members)))) return;
  saveSettings({ lastBackup: todayStr() });
  render();
}

async function importData(fileInput) {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  let members;
  try {
    members = parseBackup(await file.text());
  } catch (e) {
    await ask({ title: '불러올 수 없어요', message: e.message, cancel: null });
    return;
  }
  const ok = await ask({
    title: '백업 파일로 바꿀까요?',
    message: `지금 데이터(회원 ${state.members.length}명)가 백업 파일(회원 ${members.length}명)로 바뀌어요.`,
    ok: '바꾸기',
    danger: true,
  });
  if (!ok) return;
  commit(members);
  toast('백업 파일을 불러왔어요');
}

// ---------- routing ----------
// #/att/2026-11-26 : 출석체크 탭 · #/members, #/member/id, #/new, #/settings : 회원 관리 탭
function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  if (parts[0] === 'member' && parts[1]) return { tab: 'members', name: 'member', id: decodeURIComponent(parts[1]) };
  if (parts[0] === 'new') return { tab: 'members', name: 'new' };
  if (parts[0] === 'settings') return { tab: 'members', name: 'settings' };
  if (parts[0] === 'members') return { tab: 'members', name: 'home' };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(parts[1] || '') ? parts[1] : null;
  return { tab: 'att', name: 'att', date };
}

const goMember = (id) => { location.hash = `#/member/${encodeURIComponent(id)}`; };

// ---------- list pane ----------
function pill(m) {
  const s = status(m);
  return h('span', { class: `pill ${s === 'ok' ? '' : s}` }, `${remaining(m)}/${m.current.total}`);
}

function subText(m) {
  const s = status(m);
  const sched = m.schedule.length ? fmtSchedule(m.schedule) : '수업 시간 미정';
  if (s === 'done') return `재등록 필요 · ${sched}`;
  if (s === 'low') return `1회 남음 · ${sched}`;
  return sched;
}

function memberRow(m, selectedId) {
  const go = () => goMember(m.id);
  return h('div', { class: `row ${m.id === selectedId ? 'selected' : ''}`, onclick: go, role: 'button', tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter') go(); } },
    h('div', { class: 'who' }, h('div', { class: 'name' }, m.name), h('div', { class: 'sub' }, subText(m))),
    pill(m));
}

function buildListPane() {
  const pane = $('#list-pane');
  const search = h('input', {
    class: 'search',
    type: 'search',
    placeholder: '이름 검색',
    autocomplete: 'off',
    oninput: (e) => { state.query = e.target.value.trim(); renderListBody(); },
  });
  pane.replaceChildren(
    h('div', { class: 'pane-head' },
      h('h1', null, '회원', h('small', { id: 'member-count' })),
      h('button', { class: 'icon-btn', type: 'button', onclick: () => { location.hash = '#/settings'; } }, '설정'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { location.hash = '#/new'; } }, '+ 추가')),
    search,
    h('div', { id: 'list-body' }));
}

function renderListBody() {
  const active = state.members.filter((m) => m.status === 'active');
  const selectedId = route().id;
  $('#member-count').textContent = String(active.length);
  const body = $('#list-body');

  if (active.length === 0) {
    body.replaceChildren(h('div', { class: 'empty' },
      h('strong', null, '첫 회원을 추가해 보세요'),
      '오른쪽 위 + 추가 버튼을 눌러요'));
    return;
  }

  const q = state.query;
  const parts = [];
  if (!q) {
    const attention = needsAttention(state.members);
    if (attention.length) {
      parts.push(h('div', { class: 'section-title' }, `확인 필요 ${attention.length}`));
      parts.push(h('div', { class: 'card attention' }, attention.map((m) => memberRow(m, selectedId))));
    }
  }
  const list = sortByName(active).filter((m) => !q || m.name.includes(q));
  parts.push(h('div', { class: 'section-title' }, q ? `검색 결과 ${list.length}` : `전체 ${list.length}`));
  parts.push(list.length
    ? h('div', { class: 'card' }, list.map((m) => memberRow(m, selectedId)))
    : h('div', { class: 'empty' }, '찾는 회원이 없어요'));
  body.replaceChildren(...parts);
}

// ---------- detail pane ----------
const backBtn = () => h('button', { class: 'icon-btn back-btn', type: 'button', onclick: () => { location.hash = '#/members'; } }, '‹ 회원');

// 회원 관리 첫 화면: 요일별 고정 수업 시간표
function renderHome() {
  const active = sortByName(state.members.filter((m) => m.status === 'active'));
  const chip = (m) => h('button', { class: 'name-chip', type: 'button', onclick: () => goMember(m.id) }, m.name);
  const days = DAY_ORDER.map((d) => {
    const slots = new Map();
    for (const m of active) {
      for (const s of m.schedule) {
        if (!s.days.includes(d)) continue;
        const key = fmtSlot(s);
        if (!slots.has(key)) slots.set(key, []);
        slots.get(key).push(m);
      }
    }
    return { d, slots: [...slots].sort(([a], [b]) => a.localeCompare(b)) };
  }).filter((x) => x.slots.length);
  const unset = active.filter((m) => !m.schedule.length);

  return h('div', { class: 'detail-inner' },
    h('div', { class: 'pane-head' }, h('h1', null, '주간 시간표')),
    !active.length && h('div', { class: 'empty' }, h('strong', null, '첫 회원을 추가해 보세요'), '+ 추가 버튼을 눌러 회원과 수업 시간을 등록해요'),
    active.length > 0 && !days.length && h('div', { class: 'empty' }, h('strong', null, '등록된 수업 시간이 없어요'), '회원을 눌러 수업 시간을 설정해 보세요'),
    days.map(({ d, slots }) => [
      h('div', { class: 'section-title' }, `${WEEK[d]}요일`),
      h('div', { class: 'card' }, h('ul', { class: 'list-plain tt' }, slots.map(([time, ms]) => h('li', null,
        h('span', { class: 'time' }, time),
        h('span', { class: 'names' }, ms.map(chip)))))),
    ]),
    unset.length > 0 && [
      h('div', { class: 'section-title' }, `수업 시간 미정 ${unset.length}`),
      h('div', { class: 'card', style: 'padding:12px' }, h('span', { class: 'names' }, unset.map(chip)))]);
}

function renderMember(m) {
  const s = status(m);
  const left = remaining(m);
  const used = m.current.attendance.length;
  const label = { ok: '이용 중', low: '1회 남음', done: '재등록 필요' }[s];
  const withdrawn = m.status === 'withdrawn';

  const meta = [
    m.phone,
    `${m.history.length + 1}번째 회차권`,
    `${fmtDate(m.current.start)} 등록`,
    m.absences.length > 0 && `결석 ${m.absences.length}회`,
  ].filter(Boolean).join(' · ');

  const attendance = m.current.attendance
    .map((date, index) => ({ date, index }))
    .reverse()
    .map(({ date, index }) => h('li', null,
      h('span', { class: 'n' }, `${index + 1}회`),
      h('span', { class: 'd' }, fmtDate(date)),
      h('button', { class: 'btn ghost danger', type: 'button', onclick: () => doUndo(m.id, index) }, '취소')));

  const past = [...m.history].reverse().map((p) => h('li', null,
    h('span', { class: 'd' }, `${fmtDate(p.start)} 시작`),
    h('span', { class: 'hint' }, `${p.total}회 중 ${p.attendance.length}회 출석`)));

  return h('div', { class: 'detail-inner' },
    h('div', { class: 'pane-head' }, backBtn()),
    withdrawn && h('div', { class: 'notice' }, '탈퇴한 회원이에요. ',
      h('button', { class: 'btn', type: 'button', onclick: () => doRestore(m.id) }, '복구')),
    h('div', { class: 'member-head' },
      h('h1', null, m.name),
      h('div', { class: 'meta' }, meta),
      m.memo && h('div', { class: 'memo' }, m.memo)),
    h('div', { class: 'card count-card' },
      h('div', { class: `count ${s}` },
        h('span', { class: 'num' }, String(left)),
        h('span', { class: 'of' }, `/ ${m.current.total}회 남음`),
        h('span', { class: 'label' }, label)),
      m.current.total <= 40 && h('div', { class: 'dots', 'aria-hidden': 'true' },
        Array.from({ length: m.current.total }, (_, i) => h('span', { class: `dot ${i < used ? 'used' : ''}` }))),
      h('div', { class: 'actions one' },
        h('button', { class: 'btn primary big', type: 'button', disabled: withdrawn, onclick: () => openRenew(m.id) }, '재등록'))),
    h('div', { class: 'section-title' }, '수업 시간'),
    h('div', { class: 'card' },
      m.schedule.length
        ? h('ul', { class: 'list-plain' }, m.schedule.map((slot) => h('li', null,
          h('span', { class: 'd' }, `${fmtDays(slot.days)}요일`),
          h('span', { class: 'time' }, fmtSlot(slot)))))
        : h('div', { class: 'hint', style: 'padding:16px 16px 4px' }, '고정 수업 시간이 없어요'),
      h('div', { style: 'padding:4px 12px 12px' },
        h('button', { class: 'btn', type: 'button', onclick: () => openEditSchedule(m.id) }, m.schedule.length ? '수업 시간 변경' : '수업 시간 설정'))),
    h('div', { class: 'section-title' }, `출석 기록 ${used}`),
    used
      ? h('div', { class: 'card' }, h('ul', { class: 'list-plain' }, attendance))
      : h('div', { class: 'card empty' }, '아직 출석 기록이 없어요'),
    past.length > 0 && [
      h('div', { class: 'section-title' }, '지난 회차권'),
      h('div', { class: 'card' }, h('ul', { class: 'list-plain' }, past))],
    h('div', { class: 'more-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => openEditInfo(m.id) }, '정보 수정'),
      h('button', { class: 'btn', type: 'button', onclick: () => openSetTotal(m.id) }, '회차 수정'),
      h('button', { class: 'btn danger', type: 'button', onclick: () => doRemove(m.id) }, withdrawn ? '완전 삭제' : '삭제')));
}

function renderNew() {
  const error = h('p', { class: 'error' });
  const editor = scheduleEditor([{ days: [], start: '', end: '' }]);
  const form = h('form', { class: 'form', novalidate: true },
    field('이름', h('input', { name: 'name', autocomplete: 'off', required: true })),
    field('연락처', h('input', { name: 'phone', type: 'tel' }), '선택'),
    field('메모', h('textarea', { name: 'memo' }), '선택 · 예: 허리 디스크 주의'),
    h('div', { class: 'field' },
      h('span', null, '수업 시간'),
      editor.el,
      h('small', null, '요일을 누르고 시간을 골라요. 요일마다 시간이 다르면 "+ 수업 시간 추가"를 눌러요.')),
    field('회차', stepper('total', state.settings.defaultTotal), '횟수를 다 쓰면 알림이 떠요'),
    field('등록일', h('input', { name: 'start', type: 'date', value: todayStr() })),
    error,
    h('div', { class: 'form-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => { location.hash = '#/members'; } }, '취소'),
      h('button', { class: 'btn primary', type: 'submit' }, '등록')));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    try {
      const m = createMember({ ...v, total: toInt(v.total), start: v.start || todayStr(), schedule: editor.read() });
      state.members = [...state.members, m];
      save(state.members);
      goMember(m.id);
      toast(`${m.name}님을 등록했어요`);
    } catch (err) {
      error.textContent = err.message;
    }
  });
  queueMicrotask(() => form.querySelector('input[name=name]').focus());
  return h('div', { class: 'detail-inner' },
    h('div', { class: 'pane-head' }, backBtn()),
    h('div', { class: 'member-head' }, h('h1', null, '새 회원')),
    h('div', { style: 'height:20px' }),
    form);
}

function renderSettings() {
  const withdrawn = sortByName(state.members.filter((m) => m.status === 'withdrawn'));
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none', onchange: (e) => importData(e.target) });
  const defaultStepper = stepper('defaultTotal', state.settings.defaultTotal);
  defaultStepper.addEventListener('input', (e) => {
    const n = toInt(e.target.value);
    if (n >= 1) saveSettings({ defaultTotal: n });
  });

  return h('div', { class: 'detail-inner' },
    h('div', { class: 'pane-head' }, backBtn()),
    h('div', { class: 'member-head' }, h('h1', null, '설정')),

    h('div', { class: 'section-title' }, '기본 회차'),
    h('div', { class: 'card', style: 'padding:16px' },
      field('새 회원 등록 시 기본 회차', defaultStepper)),

    h('div', { class: 'section-title' }, '백업'),
    h('div', { class: 'card', style: 'padding:16px; display:grid; gap:12px' },
      h('div', { class: 'hint' },
        '회원 데이터는 이 iPad 안에만 저장돼요. 가끔 백업 파일을 만들어 "파일" 앱이나 iCloud Drive에 저장해 두세요.'),
      h('div', { class: 'hint' }, state.settings.lastBackup ? `마지막 백업: ${fmtDate(state.settings.lastBackup)}` : '아직 백업한 적이 없어요'),
      h('div', { style: 'display:flex; gap:10px; flex-wrap:wrap' },
        h('button', { class: 'btn primary', type: 'button', onclick: exportData }, '백업 파일 만들기'),
        h('button', { class: 'btn', type: 'button', onclick: () => fileInput.click() }, '백업 파일 불러오기'),
        fileInput)),

    exportCorrupt() && [
      h('div', { class: 'section-title' }, '손상된 데이터'),
      h('div', { class: 'card', style: 'padding:16px; display:grid; gap:12px' },
        h('div', { class: 'hint' }, '예전에 읽지 못한 데이터 원본이 보관되어 있어요. 백업이 없다면 이 파일을 저장해 두세요. 복구에 쓸 수 있어요.'),
        h('div', null, h('button', { class: 'btn', type: 'button', onclick: () => shareFile(exportCorrupt()) }, '손상된 원본 저장하기')))],

    h('div', { class: 'section-title' }, `탈퇴 회원 ${withdrawn.length}`),
    withdrawn.length
      ? h('div', { class: 'card' }, withdrawn.map((m) => h('div', { class: 'row', onclick: () => goMember(m.id) },
        h('div', { class: 'who' }, h('div', { class: 'name' }, m.name), h('div', { class: 'sub' }, `남은 ${remaining(m)}회`)),
        h('button', { class: 'btn', type: 'button', onclick: (e) => { e.stopPropagation(); doRestore(m.id); } }, '복구'))))
      : h('div', { class: 'card empty' }, '탈퇴한 회원이 없어요'));
}

function renderDetail() {
  const r = route();
  const pane = $('#detail-pane');
  // 입력 중인 새 회원 폼은 다른 곳에서 데이터가 바뀌어도 지우지 않는다.
  if (r.name === 'new' && pane.dataset.view === 'new') return;
  pane.dataset.view = r.name;
  let content;
  if (r.name === 'member') {
    const m = find(r.id);
    content = m ? renderMember(m) : renderHome();
  } else if (r.name === 'new') {
    content = renderNew();
  } else if (r.name === 'settings') {
    content = renderSettings();
  } else {
    content = renderHome();
  }
  pane.replaceChildren(content);
}

// ---------- attendance tab ----------
const dateStr = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// 그 날 수업이 잡힌 회원 + 그 날 출석/결석 기록이 있는 회원
function rosterOn(date) {
  const list = [];
  for (const m of state.members) {
    const slot = m.status === 'active' && firstStart(m) <= date ? slotOn(m, date) : null;
    const mark = dayStatus(m, date);
    if (slot || mark) list.push({ m, slot, mark });
  }
  return list.sort((a, b) => (a.slot?.start ?? '99').localeCompare(b.slot?.start ?? '99') || a.m.name.localeCompare(b.m.name, 'ko'));
}

function renderCalendar(selected) {
  const [y, mo] = selected.split('-').map(Number);
  const today = todayStr();
  const lead = new Date(y, mo - 1, 1).getDay();
  const count = new Date(y, mo, 0).getDate();
  const goMonth = (delta) => {
    const d = new Date(y, mo - 1 + delta, 1);
    const target = dateStr(d.getFullYear(), d.getMonth() + 1, 1);
    location.hash = `#/att/${target.slice(0, 7) === today.slice(0, 7) ? today : target}`;
  };

  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(h('div', { class: 'day blank' }));
  for (let d = 1; d <= count; d++) {
    const date = dateStr(y, mo, d);
    const roster = rosterOn(date);
    const marked = roster.filter((r) => r.mark).length;
    const wd = (lead + d - 1) % 7;
    let cnt = null;
    if (roster.length) {
      const kind = marked === roster.length ? 'complete' : date <= today ? 'todo' : '';
      cnt = h('span', { class: `cnt ${kind}` }, date <= today || marked ? `${marked}/${roster.length}` : `${roster.length}명`);
    }
    const cls = ['day', wd === 0 && 'sun', wd === 6 && 'sat', date === today && 'today', date === selected && 'sel'].filter(Boolean).join(' ');
    cells.push(h('button', {
      class: cls,
      type: 'button',
      'aria-label': `${fmtDate(date)} 수업 ${roster.length}명`,
      onclick: () => { location.hash = `#/att/${date}`; },
    }, h('span', { class: 'num' }, String(d)), cnt));
  }

  return [
    h('div', { class: 'pane-head' },
      h('h1', null, `${y}년 ${mo}월`),
      h('button', { class: 'icon-btn nav', type: 'button', 'aria-label': '이전 달', onclick: () => goMonth(-1) }, '‹'),
      h('button', { class: 'btn', type: 'button', onclick: () => { location.hash = `#/att/${today}`; } }, '오늘'),
      h('button', { class: 'icon-btn nav', type: 'button', 'aria-label': '다음 달', onclick: () => goMonth(1) }, '›')),
    h('div', { class: 'cal' },
      WEEK.map((w, i) => h('div', { class: `wd ${i === 0 ? 'sun' : ''} ${i === 6 ? 'sat' : ''}` }, w)),
      cells),
    h('div', { class: 'legend' },
      h('span', null, h('i', { class: 'cnt complete' }, '3/3'), ' 체크 완료'),
      h('span', null, h('i', { class: 'cnt todo' }, '1/3'), ' 아직 체크 안 한 회원 있음')),
  ];
}

function attRow({ m, mark }, date) {
  return h('div', { class: `att-row ${mark || ''}` },
    h('div', { class: 'who', onclick: () => goMember(m.id) },
      h('div', { class: 'name' }, m.name, m.status === 'withdrawn' ? ' (탈퇴)' : ''),
      h('div', { class: 'sub' }, `남은 ${remaining(m)}/${m.current.total}회`)),
    h('div', { class: 'seg' },
      h('button', { class: `btn present ${mark === 'present' ? 'on' : ''}`, type: 'button', 'aria-pressed': String(mark === 'present'), onclick: () => doMark(m.id, date, 'present') }, '출석'),
      h('button', { class: `btn absent ${mark === 'absent' ? 'on' : ''}`, type: 'button', 'aria-pressed': String(mark === 'absent'), onclick: () => doMark(m.id, date, 'absent') }, '결석')));
}

function renderDay(date) {
  const roster = rosterOn(date);
  const n = (k) => roster.filter((r) => r.mark === k).length;
  const unmarked = roster.filter((r) => !r.mark && r.m.status === 'active');
  const groups = new Map();
  for (const r of roster) {
    const key = r.slot ? fmtSlot(r.slot) : '시간표 외 (보강·추가 수업)';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }

  return h('div', { class: 'detail-inner' },
    h('div', { class: 'pane-head' },
      h('h1', null, fmtDate(date)),
      h('button', { class: 'btn', type: 'button', onclick: () => pickExtra(date, roster.map((r) => r.m.id)) }, '+ 다른 회원')),
    roster.length > 0 && h('div', { class: 'day-sum' },
      `수업 ${roster.length}명 · 출석 ${n('present')} · 결석 ${n('absent')} · 미체크 ${roster.length - n('present') - n('absent')}`),
    roster.length
      ? [...groups].map(([key, rows]) => [
        h('div', { class: 'section-title' }, key),
        h('div', { class: 'card' }, rows.map((r) => attRow(r, date)))])
      : h('div', { class: 'empty' }, h('strong', null, '이 날은 수업이 없어요'), '회원 관리 탭에서 회원별 수업 시간을 등록하면 여기에 나와요'),
    unmarked.length > 1 && date <= todayStr() && h('div', { class: 'more-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => markAllPresent(date, unmarked.map((r) => r.m.id)) }, `미체크 ${unmarked.length}명 모두 출석`)),
    h('p', { class: 'hint', style: 'margin-top:24px' }, '출석하면 1회 차감돼요. 결석은 차감 없이 기록만 남아요. 같은 버튼을 한 번 더 누르면 체크가 지워져요.'));
}

let lastAttDate = '';
function renderAtt(r) {
  const date = r.date || state.attDate;
  state.attDate = date;
  $('#cal-pane').replaceChildren(...renderCalendar(date));
  $('#day-pane').replaceChildren(renderDay(date));
  if (date !== lastAttDate) {
    $('#day-pane').scrollTop = 0;
    if (lastAttDate && matchMedia('(max-width: 767px)').matches) $('#day-pane').scrollIntoView({ behavior: 'smooth' });
    lastAttDate = date;
  }
}

let lastRouteKey = '';
function render() {
  const r = route();
  document.body.dataset.tab = r.tab;
  for (const b of document.querySelectorAll('.tabbar button')) b.classList.toggle('on', b.dataset.tab === r.tab);
  if (r.tab === 'att') {
    renderAtt(r);
    return;
  }
  state.membersHash = location.hash || '#/members';
  document.body.dataset.view = r.name === 'home' ? 'list' : 'detail';
  renderListBody();
  renderDetail();
  const key = `${r.name}:${r.id || ''}`;
  if (key !== lastRouteKey) {
    $('#detail-pane').scrollTop = 0;
    lastRouteKey = key;
  }
}

// ---------- start ----------
buildListPane();
for (const b of document.querySelectorAll('.tabbar button')) {
  b.addEventListener('click', () => {
    location.hash = b.dataset.tab === 'att' ? `#/att/${state.attDate}` : state.membersHash;
  });
}
window.addEventListener('hashchange', render);
render();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

if (loaded.recovered) {
  ask({
    title: '저장된 데이터를 읽지 못했어요',
    message: '설정 > 백업 파일 불러오기로 최근 백업을 복원해 주세요.',
    cancel: null,
  });
}
