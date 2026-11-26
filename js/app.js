import {
  todayStr, createMember, remaining, status, checkIn, undoCheckIn, renew,
  setTotal, updateInfo, withdraw, restore, needsAttention, sortByName,
} from './model.js';
import { load, save, exportBackup, parseBackup, exportCorrupt } from './store.js';
import { createCooldown } from './cooldown.js';

// 출석 버튼 연타 시 목록이 밀려 다른 회원이 차감되는 것을 막는다.
const checkInReady = createCooldown(700);

// ---------- state ----------
const SETTINGS_KEY = 'pilates.settings';
const loaded = load();
const state = {
  members: loaded.members,
  settings: readSettings(),
  query: '',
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

// ---------- actions ----------
async function doCheckIn(id) {
  const m = find(id);
  if (!m || !checkInReady()) return;
  if (remaining(m) === 0) {
    const go = await ask({
      title: '남은 횟수가 없어요',
      message: `${m.name}님은 ${m.current.total}회를 모두 사용했어요.\n재등록할까요?`,
      ok: '재등록하기',
    });
    if (go) openRenew(id);
    return;
  }
  const today = todayStr();
  if (m.current.attendance.includes(today)) {
    const again = await ask({
      title: '오늘 이미 출석했어요',
      message: `${m.name}님은 오늘 출석 기록이 있어요.\n한 번 더 차감할까요?`,
      ok: '한 번 더 차감',
    });
    if (!again) return;
  }
  const r = checkIn(find(id), today);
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
  formDialog({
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

async function doWithdraw(id) {
  const m = find(id);
  const ok = await ask({
    title: `${m.name}님을 탈퇴 처리할까요?`,
    message: '목록에서 숨겨지고, 기록은 남아 있어요.\n설정 > 탈퇴 회원에서 언제든 복구할 수 있어요.',
    ok: '탈퇴 처리',
    danger: true,
  });
  if (!ok) return;
  replace(withdraw(m));
  location.hash = '#/';
  toast(`${m.name}님을 탈퇴 처리했어요`);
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
function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  if (parts[0] === 'member' && parts[1]) return { name: 'member', id: decodeURIComponent(parts[1]) };
  if (parts[0] === 'new') return { name: 'new' };
  if (parts[0] === 'settings') return { name: 'settings' };
  return { name: 'home' };
}

// ---------- list pane ----------
function pill(m) {
  const s = status(m);
  return h('span', { class: `pill ${s === 'ok' ? '' : s}` }, `${remaining(m)}/${m.current.total}`);
}

function subText(m) {
  const s = status(m);
  if (s === 'done') return '재등록 필요';
  if (s === 'low') return '1회 남음';
  const last = m.current.attendance.at(-1);
  return last ? `최근 출석 ${fmtDate(last, { short: true })}` : '출석 기록 없음';
}

function memberRow(m, selectedId) {
  const go = () => { location.hash = `#/member/${encodeURIComponent(m.id)}`; };
  return h('div', { class: `row ${m.id === selectedId ? 'selected' : ''}`, onclick: go, role: 'button', tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter') go(); } },
    h('div', { class: 'who' }, h('div', { class: 'name' }, m.name), h('div', { class: 'sub' }, subText(m))),
    pill(m),
    h('button', {
      class: 'btn',
      type: 'button',
      onclick: (e) => { e.stopPropagation(); doCheckIn(m.id); },
    }, '출석'));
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
const backBtn = () => h('button', { class: 'icon-btn back-btn', type: 'button', onclick: () => { location.hash = '#/'; } }, '‹ 회원');

function renderHome() {
  const today = todayStr();
  const came = sortByName(state.members.filter((m) => m.current.attendance.includes(today)));
  return h('div', { class: 'detail-inner' },
    h('div', { class: 'pane-head' }, h('h1', null, '오늘', h('small', null, fmtDate(today)))),
    came.length
      ? [h('div', { class: 'section-title' }, `오늘 출석 ${came.length}명`),
        h('div', { class: 'card' }, came.map((m) => memberRow(m, null)))]
      : h('div', { class: 'empty' }, h('strong', null, '오늘 출석한 회원이 아직 없어요'), '왼쪽 목록에서 출석 버튼을 누르거나 회원을 선택하세요'));
}

function renderMember(m) {
  const s = status(m);
  const left = remaining(m);
  const used = m.current.attendance.length;
  const label = { ok: '이용 중', low: '1회 남음', done: '재등록 필요' }[s];
  const withdrawn = m.status === 'withdrawn';

  const meta = [m.phone, `${m.history.length + 1}번째 회차권`, `${fmtDate(m.current.start)} 등록`].filter(Boolean).join(' · ');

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
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary big', type: 'button', disabled: withdrawn, onclick: () => doCheckIn(m.id) }, '출석 체크'),
        h('button', { class: 'btn big', type: 'button', disabled: withdrawn, onclick: () => openRenew(m.id) }, '재등록'))),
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
      !withdrawn && h('button', { class: 'btn danger', type: 'button', onclick: () => doWithdraw(m.id) }, '탈퇴')));
}

function renderNew() {
  const error = h('p', { class: 'error' });
  const form = h('form', { class: 'form', novalidate: true },
    field('이름', h('input', { name: 'name', autocomplete: 'off', required: true })),
    field('연락처', h('input', { name: 'phone', type: 'tel' }), '선택'),
    field('메모', h('textarea', { name: 'memo' }), '선택 · 예: 허리 디스크 주의'),
    field('회차', stepper('total', state.settings.defaultTotal), '횟수를 다 쓰면 알림이 떠요'),
    field('등록일', h('input', { name: 'start', type: 'date', value: todayStr() })),
    error,
    h('div', { class: 'form-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => { location.hash = '#/'; } }, '취소'),
      h('button', { class: 'btn primary', type: 'submit' }, '등록')));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    try {
      const m = createMember({ ...v, total: toInt(v.total), start: v.start || todayStr() });
      state.members = [...state.members, m];
      save(state.members);
      location.hash = `#/member/${encodeURIComponent(m.id)}`;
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
      ? h('div', { class: 'card' }, withdrawn.map((m) => h('div', { class: 'row', onclick: () => { location.hash = `#/member/${encodeURIComponent(m.id)}`; } },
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

let lastRouteKey = '';
function render() {
  const r = route();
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
