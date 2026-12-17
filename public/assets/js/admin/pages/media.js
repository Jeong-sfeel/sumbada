// 미디어 — 끌어다 놓기 업로드, 대체 텍스트, 주소 복사, 사용 위치, 삭제(사용 중이면 경고 후 강제)
import { api } from '../../common/api.js';
import { $, $$, esc, toast, confirmDialog } from '../../common/dom.js';
import { createInFlight, createLatestRead, isConflictError, changedFields, ALT_STOP_MESSAGE, usageDialogText, createAltConflicts, storedAlt, altRunVerdict } from '../../../../shared/edit-guard.js';

export async function render(ctx) {
  const { main } = ctx;
  main.innerHTML = `<div class="page-head"><div><h1>미디어</h1><p>홈페이지·게시글에 쓸 이미지를 올려 두세요. jpg·png·webp·gif, 5MB 이하 (SVG는 보안상 받지 않아요).</p></div></div>
    <div class="dropzone" data-drop><p><b>이미지를 여기에 끌어다 놓거나</b></p><p class="mt-2"><label class="btn btn-dark btn-sm cursor-pointer" for="mfile">파일 고르기</label><input id="mfile" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden></p></div>
    <p class="muted" data-usage-note hidden></p>
    <div class="media-grid" data-grid></div>`;
  const grid = $('[data-grid]', main);
  const usageNoteBox = $('[data-usage-note]', main);

  // 올리기·삭제는 한 번에 하나만 한다. 하는 동안 대체 텍스트 칸과 버튼이 잠기고, 시작하기 전에 입력 중인(칸을 떠나지 않은) 대체 텍스트를 먼저 저장한다.
  // 그래서 올리기·삭제 뒤에 격자를 통째로 다시 그려도 입력 중인 글자가 사라지지 않는다.
  const gate = createInFlight();
  const saved = new Map(); // 서버에 저장된 대체 텍스트 (칸의 번호 → 글자). 입력한 값과 비교하는 기준
  // 저장하려는데 이미지가 그 사이 삭제돼 있던 (404) 대체 텍스트: 적은 글을 지우지 않고 읽기 전용 카드로 남긴다 (번호 → 글자). 사용자가 [닫기] 를 누를 때까지 목록을 다시 그려도 남는다.
  const gone = new Map();
  const goneCardHtml = (id, text) => `<div class="media-card" data-gone-card="${esc(id)}"><div class="body"><input class="input input-xs" type="text" value="${esc(text)}" data-alt-gone="${esc(id)}" readonly aria-label="삭제된 이미지에 적은 대체 텍스트">
    <div class="lock-banner lock-banner-accent" role="alert">그 사이 삭제됐어요. 적은 내용은 복사해 둘 수 있어요. 필요 없으면 [닫기]를 눌러 주세요.</div>
    <div class="row"><button class="btn btn-ghost btn-xs" type="button" data-dismiss-gone="${esc(id)}">닫기</button></div></div></div>`;
  function markGone(id, text) {
    gone.set(String(id), text);
    saved.delete(String(id));
    const card = $$('[data-alt]', main).find((el) => el.dataset.alt === String(id))?.closest('.media-card');
    if (card) card.outerHTML = goneCardHtml(id, text);
    toast('이 이미지는 그 사이 삭제됐어요. 적은 내용은 카드에 남겨 뒀어요.', 'danger', 5000);
  }
  // 저장하려는데 그 사이 다른 관리자가 같은 이미지의 대체 텍스트를 바꿨던 (409 media_changed) 칸: 적은 글은 그대로 두고 그 카드만 읽기 전용으로 잠근 채 안내한다 (번호 → 적은 글).
  // 목록을 다시 그려도 남고, 이 칸은 다시 보내지 않는다. [다시 읽기] 는 이 칸의 글을 보내지 않고 서버의 글을 읽어 보여 준 뒤에 풀고, 내가 적었던 글은 칸 아래에 남긴다 (createAltConflicts).
  const held = createAltConflicts();
  const conflictNoteHtml = (id) => `<div class="lock-banner lock-banner-accent" role="alert" data-conflict-note>그 사이 다른 관리자가 이 이미지의 대체 텍스트를 바꿨어요. 적은 글은 저장하지 않았고 이 칸에 그대로 남겨 뒀어요 (복사해 둘 수 있어요). [다시 읽기]를 누르면 서버의 글이 보이고, 적은 글은 칸 아래에 남아요.</div>
    <div class="row"><button class="btn btn-ghost btn-xs" type="button" data-reread-alt="${esc(id)}">다시 읽기</button></div>`;
  function freezeCard(id) {
    const input = $$('[data-alt]', main).find((el) => el.dataset.alt === String(id));
    if (!input) return false;
    input.value = held.typed(id);
    input.readOnly = true;
    if (!input.parentElement.querySelector('[data-conflict-note]')) input.insertAdjacentHTML('afterend', conflictNoteHtml(id));
    return true;
  }
  // 잠긴 카드의 이미지가 그 사이 지워졌다 (목록에 없다): 카드와 적은 글을 버리지 않고 '그 사이 삭제됐어요' 카드 (gone) 로 바꿔 글을 남긴다.
  function retireToGone(id, r) {
    gone.set(String(id), r.mine);
    saved.delete(String(id));
    grid.insertAdjacentHTML('beforeend', goneCardHtml(id, r.mine));
    toast('이 이미지는 그 사이 삭제됐어요. 적은 내용은 카드에 남겨 뒀어요.', 'danger', 5000);
  }
  function markConflict(id, text) {
    held.mark(id, text);
    freezeCard(id);
    toast('그 사이 다른 관리자가 이 이미지의 대체 텍스트를 바꿔서 저장하지 않았어요. 적은 글은 카드에 남겨 뒀어요.', 'danger', 6000);
  }
  function applyLock() {
    const on = gate.busy;
    $$('[data-alt]', main).forEach((el) => { el.readOnly = on || held.locked(el.dataset.alt); });
    $$('[data-del]', main).forEach((el) => { el.disabled = on; });
    $('#mfile', main).disabled = on;
  }

  // 목록 읽기는 가장 나중에 보낸 요청의 응답만 그린다. 늦게 온 옛 응답이 격자를 통째로 다시 그려 입력 중인 대체 텍스트를 지우지 못하게 (늦은 옛 요청의 오류도 알리지 않는다).
  const readLatest = createLatestRead();
  async function load(releasing = []) {
    const got = await readLatest(() => api('/api/admin/media'));
    if (got.stale) return false;
    const { items, usageNote } = got.value;
    // 서버가 규칙에 맞지 않는 옛 주소가 있어 '사용 중' 표시가 부정확할 수 있다고 알려 주면 목록 위에 그대로 보여 준다 (없으면 숨긴다)
    usageNoteBox.textContent = usageNote || '';
    usageNoteBox.hidden = !usageNote;
    saved.clear();
    for (const m of items) saved.set(String(m.id), m.alt);
    grid.innerHTML = items.length ? items.map((m) => `<div class="media-card"><img src="${esc(m.url)}" alt="${esc(m.alt)}" loading="lazy">
      <div class="body"><input class="input input-xs" type="text" value="${esc(m.alt)}" data-alt="${m.id}" maxlength="120" placeholder="대체 텍스트 (무엇이 있는 그림인지)" aria-label="대체 텍스트">
        <span class="muted">${esc(m.originalName)} · ${Math.round(m.size / 1024)}KB</span>
        <span class="${m.usage.length ? '' : 'muted'}">${m.usage.length ? `사용 중: ${esc(m.usage.join(', '))}` : (m.usageMaybe?.length ? '사용 여부를 확인할 수 없어요' : '사용하지 않음')}</span>
        <div class="row"><button class="btn btn-ghost btn-xs" type="button" data-copy="${esc(m.url)}">주소 복사</button><button class="btn btn-danger btn-xs" type="button" data-del="${m.id}">삭제</button></div></div></div>`).join('')
      : '<p class="muted col-full">아직 올린 이미지가 없어요.</p>';
    grid.insertAdjacentHTML('beforeend', [...gone].map(([id, text]) => goneCardHtml(id, text)).join(''));
    // [다시 읽기] 로 풀 카드: 칸은 방금 읽은 서버 글이다 (위에서 그렸다). 내가 적었던 글이 다르면 칸 아래에 읽고 복사할 수 있게 남긴다 (다음에 목록을 다시 그리면 사라진다).
    for (const id of releasing) {
      const r = held.release(id, saved.get(String(id)));
      if (r.gone) { retireToGone(id, r); continue; } // 서버 목록에 그 이미지가 없다: 적은 글은 '삭제됐어요' 카드에 남긴다
      const input = $$('[data-alt]', main).find((el) => el.dataset.alt === String(id));
      if (r && r.mine && input) input.insertAdjacentHTML('afterend', `<div class="lock-banner lock-banner-accent" role="status" data-mine-note>내가 적었던 글: <span data-mine-text>${esc(r.mine)}</span></div>`);
    }
    for (const id of held.ids()) if (!freezeCard(id)) retireToGone(id, held.release(id, undefined)); // 다시 그려도 잠근 카드와 적은 글은 남는다 (그 사이 이미지가 지워졌으면 '삭제됐어요' 카드로 바뀌고 글은 남는다)
    applyLock(); // 새로 그린 칸·버튼도 요청 중이면 잠긴 채로 둔다
    return true;
  }

  // 입력한 값이 저장된 값과 다른 칸을 모두 저장한다. 하나라도 실패하면 거기서 멈추고 { ok: false, error } (그 칸의 글자는 그대로 남는다).
  // 보낼 칸은 요청을 보내기 전에 모두 잠근다 (held.startSaving): 요청이 가 있는 동안 더 적은 글이, 응답이 409·404 일 때 '요청 당시의 글' 로 칸이나 카드가 바뀌면서 사라지지 않게. 응답이 오면 그 칸만 푼다 (409 로 잠긴 칸은 그대로 잠긴 채다).
  async function saveAlts() {
    let count = 0;
    let conflict = false;
    const fields = held.sendable($$('[data-alt]', main).map((el) => ({ id: el.dataset.alt, value: el.value, saved: saved.get(el.dataset.alt) })));
    const todo = changedFields(fields);
    held.startSaving(todo);
    applyLock();
    try {
      for (const f of todo) {
        try {
          try {
            // baseAlt: 카드를 그릴 때 (또는 마지막으로 저장했을 때) 서버에 있던 글
            const res = await api(`/api/admin/media/${f.id}`, { method: 'PUT', body: { alt: f.value, baseAlt: f.saved } });
            // 서버가 저장한 글 (응답의 alt, 앞뒤 빈칸을 뗀 값) 이 기준이다. 응답에 없으면 같은 규칙으로 화면이 뗀다: 기준값과 칸도 저장된 글로 맞춘다 (칸은 잠겨 있었으니 보낸 글 그대로다)
            const stored = typeof res?.alt === 'string' ? res.alt : storedAlt(f.value);
            saved.set(f.id, stored);
            count += 1;
            const el = $$('[data-alt]', main).find((x) => x.dataset.alt === f.id);
            if (el && el.value === f.value) el.value = stored;
          } catch (error) {
            if (error.code === 'media_changed') { markConflict(f.id, f.value); conflict = true; continue; } // 그 사이 다른 관리자가 바꿨다: 적은 글은 지우지 않고 그 카드만 잠그고, 다른 칸의 저장과 하던 일은 이어 간다
            if (error.status === 404) { markGone(f.id, f.value); continue; } // 이미지가 그 사이 지워졌다: 글은 카드에 남기고, 다른 칸의 저장과 하던 일은 이어 간다
            return { ok: false, count, error };
          }
        } finally { held.finishSaving(f.id); applyLock(); }
      }
    } finally { for (const f of todo) held.finishSaving(f.id); applyLock(); } // 중간에 멈춰도 남은 칸이 잠긴 채 남지 않게
    return conflict ? { ok: false, conflict, count } : { ok: true, count };
  }
  // 저장은 줄을 세워 하나씩 한다: 칸을 떠날 때의 저장이 아직 가는 중에 [삭제]·올리기가 시작돼도, 그 저장이 끝난 뒤 바뀐 칸만 보므로 같은 값을 두 번 보내지 않는다.
  // saveAlts 는 던지지 않으므로 줄이 끊기지 않는다.
  let alts = Promise.resolve();
  const queueSave = () => { alts = alts.then(saveAlts); return alts; };

  // [다시 읽기]: 그 카드의 글은 보내지 않고 (잠긴 카드는 저장 줄에서 빠져 있다. 다른 카드의 바뀐 글은 run 이 먼저 저장한다) 서버의 목록을 읽어 그 카드를 서버 글로 바꾼 뒤에 푼다. 읽기에 실패하면 load 가 던지고 잠금은 그대로다.
  async function rereadAlt(id) {
    if (!(await load([id]))) return;
    if (gone.has(String(id))) return; // 이미지가 지워져 있었다: 위에서 '삭제됐어요' 로 알렸다
    toast('서버의 지금 글을 보여 드려요.', 'ok'); // 더 나중의 읽기가 대신 그렸으면 (stale) 그 읽기가 이 카드를 다시 잠가 둔다
  }

  // 판단은 저장 줄을 기다린 뒤에, 잠긴 카드의 상태로 한다 (altRunVerdict): 칸을 떠날 때의 저장이 먼저 돌아 카드를 잠갔고 이번 저장은 보낼 칸이 없어 ok 여도, 잠긴 카드가 있는 동안에는 [삭제]·올리기를 하지 않는다.
  // [다시 읽기] 만 잠긴 카드가 있어도 간다 (읽기라서 안전하다). 충돌이 아닌 저장 실패는 [다시 읽기] 도 멈춘다.
  async function run(task, { reread = false } = {}) {
    if (!gate.tryStart()) return;
    applyLock();
    try {
      const first = await queueSave();
      const verdict = altRunVerdict({ saveResult: first, heldCount: held.ids().length, isReread: reread });
      if (verdict === 'held') { toast('다른 관리자가 바꾼 대체 텍스트 카드가 잠겨 있어서 하려던 일은 하지 않았어요. 그 카드의 [다시 읽기]를 누른 뒤 다시 해 주세요.', 'danger', 6000); return; } // 404 (이미지가 그 사이 지워짐) 는 이어 간다
      if (verdict === 'failed') { toast(`${ALT_STOP_MESSAGE} ${first.error.message}`, 'danger', 5000); return; }
      await task();
    } catch (err) { toast(err.message, 'danger'); } finally { gate.end(); applyLock(); }
  }

  function upload(files) {
    return run(async () => {
      for (const file of files) {
        if (file.size > 5 * 1024 * 1024) { toast(`${file.name}: 5MB가 넘어요.`, 'danger'); continue; }
        const form = new FormData();
        form.append('file', file);
        form.append('alt', file.name.replace(/\.[^.]+$/, ''));
        try { await api('/api/admin/media', { method: 'POST', form }); toast(`${file.name} 올렸어요.`, 'ok'); } catch (err) { toast(`${file.name}: ${err.message}`, 'danger'); }
      }
      await load();
    });
  }
  const drop = $('[data-drop]', main);
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('is-over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('is-over'); upload([...ev.dataTransfer.files]); });
  $('#mfile', main).addEventListener('change', (ev) => upload([...ev.target.files]));
  main.addEventListener('change', async (ev) => {
    if (!ev.target.closest('[data-alt]')) return;
    const r = await queueSave();
    if (r.conflict) return; // 카드를 잠그고 이미 알렸다
    if (!r.ok) toast(r.error.message, 'danger');
    else if (r.count) toast('대체 텍스트를 저장했어요.', 'ok');
  });
  main.addEventListener('click', async (ev) => {
    const reread = ev.target.closest('[data-reread-alt]');
    if (reread) { await run(() => rereadAlt(reread.dataset.rereadAlt), { reread: true }); return; }
    const dismiss = ev.target.closest('[data-dismiss-gone]');
    if (dismiss) { gone.delete(dismiss.dataset.dismissGone); dismiss.closest('.media-card')?.remove(); return; }
    const c = ev.target.closest('[data-copy]');
    if (c) { try { await navigator.clipboard.writeText(c.dataset.copy); toast('주소를 복사했어요.', 'ok'); } catch { toast(c.dataset.copy, 'info', 6000); } }
    const d = ev.target.closest('[data-del]');
    if (d) {
      const mediaId = d.dataset.del; // 단추를 누른 순간의 이미지 번호 (확인창이 열려 있는 동안 목록이 다시 그려져도 이 이미지를 지운다)
      await run(async () => {
        try {
          await api(`/api/admin/media/${mediaId}`, { method: 'DELETE' });
          toast('지웠어요.', 'ok');
        } catch (err) {
          if (err.code !== 'in_use') {
            toast(err.message, 'danger');
            if (isConflictError(err) || err.code === 'publisher_required' || err.code === 'media_not_found') await load(); // 서버가 지금 상태와 맞지 않는다고 거절했다 → 화면의 사용 위치·목록을 서버에 맞춘다
            return;
          }
          await load(); // 화면에는 '사용하지 않음' 이었어도 지금은 쓰이는 중이다: 확인창을 띄우기 전에 사용 위치를 서버에 맞춰, 취소해도 옛 표시가 남지 않게 한다
          // 확인창에 보이는 내용(서버 문장·쓰이는 곳)과 그때의 usageToken 은 창을 띄우는 순간 변수에 잡는다. 강제 삭제는 이 값을 서버에 보내 '내가 본 사용 위치 그대로면 지운다' 로 한다.
          let info = err.body;
          let lead = ''; // 두 번째부터는 '그 사이 바뀌었어요' 를 앞에 붙인다
          for (;;) {
            const usageToken = info?.usageToken;
            const text = usageDialogText(info, lead);
            if (!(await confirmDialog({ title: text.title, message: text.message, okLabel: '그래도 지우기', danger: true }))) return;
            try { await api(`/api/admin/media/${mediaId}?force=1&usageToken=${encodeURIComponent(usageToken ?? '')}`, { method: 'DELETE' }); break; } catch (forceErr) {
              if (forceErr.code === 'usage_changed') { // 그 사이 쓰이는 곳이 바뀌었다: 지우지 않고, 새 내용과 새 usageToken 으로 다시 묻는다
                info = forceErr.body;
                lead = forceErr.message;
                await load();
                continue;
              }
              if (isConflictError(forceErr) || forceErr.code === 'publisher_required' || forceErr.code === 'media_not_found') await load();
              throw forceErr;
            }
          }
          toast('지웠어요.', 'ok');
        }
        await load();
      });
    }
  });
  // 첫 읽기도 요청이다 (게시판의 firstLoad 와 같은 길): 읽는 동안 올리기·삭제·대체 텍스트 입력이 잠긴다. 그래서 그동안 올린 이미지의 목록이 먼저 그려지고 늦게 온 첫 목록이 입력 중인 칸을 지우는 일이 없다.
  // 목록을 읽지 못하면 화면 오류로 끝난다 (그대로).
  async function firstLoad() {
    gate.tryStart(); // 화면을 처음 그리는 때라 다른 요청은 없다
    applyLock();
    try { await load(); } finally { gate.end(); applyLock(); }
  }
  await firstLoad();
}
