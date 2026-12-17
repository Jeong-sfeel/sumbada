// 폼 빌더 — 섹션 정의(public/shared/sections.js)로 비개발자용 입력 폼을 자동으로 만듭니다.
// buildForm(container, fields, data, onChange): data 를 직접 고치고 onChange() 를 부릅니다.
import { esc, h, openDialog, toast } from '../common/dom.js';
import { api } from '../common/api.js';
import { ICONS } from '../common/icons.js';
import { createLatestRead, createInFlight, isAccountChanged } from '../../../shared/edit-guard.js';

let uid = 0;
const nextId = () => `fb${++uid}`;

/** 미디어 보관함에서 이미지 고르기 (업로드도 가능) → Promise<url|null> */
export function pickMedia() {
  return new Promise((resolve) => {
    const dlg = h(`<dialog class="modal" style="width:min(94vw,860px)"><div class="modal-inner">
      <button class="modal-close" type="button" data-x aria-label="닫기">×</button>
      <h2 class="modal-title">이미지 고르기</h2>
      <div class="dropzone" data-drop><p>이미지를 끌어다 놓거나 <label class="link-btn text-accent" for="mp-file">파일 고르기</label> (jpg·png·webp·gif, 5MB 이하)</p><input id="mp-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden></div>
      <div class="media-grid" data-grid><div class="app-loading col-full"><span class="spinner"></span></div></div>
      <div class="modal-actions"><button class="btn btn-ghost btn-sm" type="button" data-x>닫기</button></div>
    </div></dialog>`);
    let result = null;
    const grid = dlg.querySelector('[data-grid]');
    // 읽기는 가장 나중에 보낸 요청의 응답만 그린다: 창을 열 때의 느린 목록이 방금 올린 이미지가 든 새 목록을 덮지 못한다. 창을 닫은 뒤의 응답도 그리지 않는다.
    const readLatest = createLatestRead();
    const gate = createInFlight(); // 올리기는 한 번에 하나
    const load = async () => {
      const got = await readLatest(() => api('/api/admin/media'));
      if (got.stale || !dlg.isConnected) return;
      const { items } = got.value;
      grid.innerHTML = items.length ? items.map((m) => `<div class="media-card"><button class="pick" type="button" data-url="${esc(m.url)}" aria-label="${esc(m.alt || m.originalName)} 고르기"><img src="${esc(m.url)}" alt=""></button><div class="body"><span>${esc(m.alt || m.originalName)}</span></div></div>`).join('')
        : '<p class="muted col-full">아직 올린 이미지가 없어요. 위에서 올려 주세요.</p>';
    };
    const upload = async (file) => {
      if (!file) return;
      if (!gate.tryStart()) { toast('이미지를 올리는 중이에요. 잠시 기다려 주세요.', 'info'); return; }
      const form = new FormData();
      form.append('file', file);
      form.append('alt', file.name.replace(/\.[^.]+$/, ''));
      try {
        await api('/api/admin/media', { method: 'POST', form });
        toast('이미지를 올렸어요.', 'ok');
        try { await load(); } catch (err) { toast(`이미지는 올렸지만 목록을 다시 읽지 못했어요. ${err.message}`, 'danger'); } // 올린 뒤 목록을 다시 읽는다
      } catch (err) { toast(err.message, 'danger'); } finally { gate.end(); }
    };
    dlg.addEventListener('click', (ev) => {
      const p = ev.target.closest('[data-url]');
      if (p) { result = p.dataset.url; dlg.close(); } else if (ev.target.closest('[data-x]')) dlg.close();
    });
    dlg.querySelector('#mp-file').addEventListener('change', (ev) => upload(ev.target.files[0]));
    const drop = dlg.querySelector('[data-drop]');
    drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('is-over'); upload(ev.dataTransfer.files[0]); });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    document.body.appendChild(dlg);
    openDialog(dlg);
    load().catch((err) => { if (isAccountChanged(err)) return; grid.innerHTML = `<p class="error-text">${esc(err.message)}</p>`; });
  });
}

function counter(el, max) {
  if (!max) return '';
  return `<span class="counter" data-counter-for="${el}">0 / ${max}</span>`;
}

function fieldHtml(f, value, id) {
  const label = `<label for="${id}">${esc(f.label)}</label>`;
  const help = f.help ? `<p class="fb-help">${esc(f.help)}</p>` : '';
  switch (f.kind) {
    case 'text':
      return `<div class="fb-field">${label}<input class="input" id="${id}" type="text" maxlength="${f.max || 2000}" value="${esc(value ?? '')}">${help}${counter(id, f.max)}</div>`;
    case 'textarea':
      return `<div class="fb-field">${label}<textarea class="input" id="${id}" maxlength="${f.max || 2000}" rows="${f.lines ? 5 : 3}">${esc(value ?? '')}</textarea>${help}${f.lines ? '<p class="fb-help">한 줄에 하나씩 써 주세요.</p>' : ''}${counter(id, f.max)}</div>`;
    case 'link':
      return `<div class="fb-field">${label}<input class="input" id="${id}" type="text" value="${esc(value ?? '')}" placeholder="/signup · #faq · https://…">${help}<p class="fb-help">사이트 안 주소는 /로, 같은 화면의 구역은 #으로 시작해요.</p></div>`;
    case 'image':
      return `<div class="fb-field"><span class="fb-label">${esc(f.label)}</span><div class="fb-row">${value ? `<img class="fb-thumb" src="${esc(value)}" alt="">` : '<span class="fb-thumb"></span>'}<input class="input" id="${id}" type="text" value="${esc(value ?? '')}" placeholder="이미지 주소"><button class="btn btn-ghost btn-xs" type="button" data-pick="${id}">고르기</button><button class="btn btn-ghost btn-xs" type="button" data-clear="${id}">비우기</button></div>${help}</div>`;
    case 'date':
      return `<div class="fb-field">${label}<input class="input" id="${id}" type="date" value="${esc(value ?? '')}">${help}</div>`;
    case 'select':
      return `<div class="fb-field">${label}<select class="input" id="${id}">${f.options.map((o) => `<option${String(value) === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>${help}</div>`;
    case 'toggle':
      return `<div class="fb-field"><span class="fb-label">${esc(f.label)}</span><label class="switch"><input id="${id}" type="checkbox"${value ? ' checked' : ''}><span></span></label>${help}</div>`;
    default:
      return '';
  }
}

export function buildForm(container, fields, data, onChange) {
  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'fb';
  container.appendChild(wrap);
  for (const f of fields) {
    if (f.kind === 'list') {
      wrap.appendChild(listField(f, data, onChange));
      continue;
    }
    const id = nextId();
    const el = h(fieldHtml(f, data[f.key], id));
    wrap.appendChild(el);
    const input = el.querySelector(`#${id}`);
    const sync = () => {
      data[f.key] = f.kind === 'toggle' ? input.checked : input.value;
      const c = el.querySelector(`[data-counter-for="${id}"]`);
      if (c) c.textContent = `${[...input.value].length} / ${f.max}`;
      if (f.kind === 'image') {
        const thumb = el.querySelector('.fb-thumb');
        if (thumb.tagName === 'IMG') thumb.src = input.value; else if (input.value) thumb.replaceWith(h(`<img class="fb-thumb" src="${esc(input.value)}" alt="">`));
      }
      onChange();
    };
    input.addEventListener(f.kind === 'toggle' || f.kind === 'select' ? 'change' : 'input', sync);
    const c = el.querySelector(`[data-counter-for="${id}"]`);
    if (c) c.textContent = `${[...(input.value || '')].length} / ${f.max}`;
    el.querySelector('[data-pick]')?.addEventListener('click', async () => {
      const url = await pickMedia();
      if (url) { input.value = url; sync(); }
    });
    el.querySelector('[data-clear]')?.addEventListener('click', () => { input.value = ''; sync(); });
  }
}

function emptyItem(f) {
  const o = {};
  for (const sub of f.itemFields) o[sub.key] = sub.kind === 'toggle' ? false : '';
  return o;
}

function listField(f, data, onChange) {
  if (!Array.isArray(data[f.key])) data[f.key] = [];
  const box = h(`<div class="fb-field"><span class="fb-label">${esc(f.label)}${f.maxItems ? ` <span class="fb-help">(최대 ${f.maxItems}개)</span>` : ''}</span><div class="fb-list"></div><button class="btn btn-ghost btn-xs self-start" type="button" data-add>${ICONS.plus} 항목 추가</button></div>`);
  const list = box.querySelector('.fb-list');
  const draw = () => {
    const arr = data[f.key];
    list.innerHTML = '';
    arr.forEach((item, i) => {
      const card = h(`<div class="fb-item"><div class="fb-item-head"><span>항목 ${i + 1}</span><span class="spacer"></span>
        <button class="tool-btn" type="button" data-up aria-label="위로" ${i === 0 ? 'disabled' : ''}>${ICONS.up}</button>
        <button class="tool-btn" type="button" data-down aria-label="아래로" ${i === arr.length - 1 ? 'disabled' : ''}>${ICONS.down}</button>
        <button class="tool-btn" type="button" data-del aria-label="삭제">${ICONS.trash}</button></div><div data-body></div></div>`);
      buildForm(card.querySelector('[data-body]'), f.itemFields, item, onChange);
      card.querySelector('[data-up]').addEventListener('click', () => { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; draw(); onChange(); });
      card.querySelector('[data-down]').addEventListener('click', () => { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; draw(); onChange(); });
      card.querySelector('[data-del]').addEventListener('click', () => { arr.splice(i, 1); draw(); onChange(); });
      list.appendChild(card);
    });
    box.querySelector('[data-add]').disabled = Boolean(f.maxItems && arr.length >= f.maxItems);
  };
  box.querySelector('[data-add]').addEventListener('click', () => { data[f.key].push(emptyItem(f)); draw(); onChange(); });
  draw();
  return box;
}

/** 드래그로 순서 바꾸기: list 안의 [data-idx] 요소들, 끝나면 onMove(from, to) */
export function enableDrag(list, onMove) {
  let from = null;
  list.addEventListener('dragstart', (ev) => {
    const item = ev.target.closest('[data-idx]');
    if (!item) return;
    from = Number(item.dataset.idx);
    item.classList.add('is-dragging');
    ev.dataTransfer.effectAllowed = 'move';
    ev.dataTransfer.setData('text/plain', String(from));
  });
  list.addEventListener('dragend', (ev) => { ev.target.closest('[data-idx]')?.classList.remove('is-dragging'); list.querySelectorAll('.is-drop-before').forEach((x) => x.classList.remove('is-drop-before')); });
  list.addEventListener('dragover', (ev) => {
    const item = ev.target.closest('[data-idx]');
    if (!item || from === null) return;
    ev.preventDefault();
    list.querySelectorAll('.is-drop-before').forEach((x) => x.classList.remove('is-drop-before'));
    item.classList.add('is-drop-before');
  });
  list.addEventListener('drop', (ev) => {
    const item = ev.target.closest('[data-idx]');
    if (!item || from === null) return;
    ev.preventDefault();
    const to = Number(item.dataset.idx);
    if (to !== from) onMove(from, to);
    from = null;
  });
}

export function move(arr, from, to) {
  const [x] = arr.splice(from, 1);
  arr.splice(to, 0, x);
}
