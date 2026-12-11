// 미디어 — 끌어다 놓기 업로드, 대체 텍스트, 주소 복사, 사용 위치, 삭제(사용 중이면 경고 후 강제)
import { api } from '../../common/api.js';
import { $, esc, toast, confirmDialog } from '../../common/dom.js';

export async function render(ctx) {
  const { main } = ctx;
  main.innerHTML = `<div class="page-head"><div><h1>미디어</h1><p>홈페이지·게시글에 쓸 이미지를 올려 두세요. jpg·png·webp·gif, 5MB 이하 (SVG는 보안상 받지 않아요).</p></div></div>
    <div class="dropzone" data-drop><p><b>이미지를 여기에 끌어다 놓거나</b></p><p class="mt-2"><label class="btn btn-dark btn-sm cursor-pointer" for="mfile">파일 고르기</label><input id="mfile" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden></p></div>
    <div class="media-grid" data-grid></div>`;
  const grid = $('[data-grid]', main);

  async function load() {
    const { items } = await api('/api/admin/media');
    grid.innerHTML = items.length ? items.map((m) => `<div class="media-card"><img src="${esc(m.url)}" alt="${esc(m.alt)}" loading="lazy">
      <div class="body"><input class="input input-xs" type="text" value="${esc(m.alt)}" data-alt="${m.id}" placeholder="대체 텍스트 (무엇이 있는 그림인지)" aria-label="대체 텍스트">
        <span class="muted">${esc(m.originalName)} · ${Math.round(m.size / 1024)}KB</span>
        <span class="${m.usage.length ? '' : 'muted'}">${m.usage.length ? `사용 중: ${esc(m.usage.join(', '))}` : '사용하지 않음'}</span>
        <div class="row"><button class="btn btn-ghost btn-xs" type="button" data-copy="${esc(m.url)}">주소 복사</button><button class="btn btn-danger btn-xs" type="button" data-del="${m.id}">삭제</button></div></div></div>`).join('')
      : '<p class="muted col-full">아직 올린 이미지가 없어요.</p>';
  }
  async function upload(files) {
    for (const file of files) {
      if (file.size > 5 * 1024 * 1024) { toast(`${file.name}: 5MB가 넘어요.`, 'danger'); continue; }
      const form = new FormData();
      form.append('file', file);
      form.append('alt', file.name.replace(/\.[^.]+$/, ''));
      try { await api('/api/admin/media', { method: 'POST', form }); toast(`${file.name} 올렸어요.`, 'ok'); } catch (err) { toast(`${file.name}: ${err.message}`, 'danger'); }
    }
    load();
  }
  const drop = $('[data-drop]', main);
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('is-over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('is-over'); upload([...ev.dataTransfer.files]); });
  $('#mfile', main).addEventListener('change', (ev) => upload([...ev.target.files]));
  main.addEventListener('change', async (ev) => {
    const a = ev.target.closest('[data-alt]');
    if (a) { try { await api(`/api/admin/media/${a.dataset.alt}`, { method: 'PUT', body: { alt: a.value } }); toast('대체 텍스트를 저장했어요.', 'ok'); } catch (err) { toast(err.message, 'danger'); } }
  });
  main.addEventListener('click', async (ev) => {
    const c = ev.target.closest('[data-copy]');
    if (c) { try { await navigator.clipboard.writeText(c.dataset.copy); toast('주소를 복사했어요.', 'ok'); } catch { toast(c.dataset.copy, 'info', 6000); } }
    const d = ev.target.closest('[data-del]');
    if (d) {
      try {
        await api(`/api/admin/media/${d.dataset.del}`, { method: 'DELETE' });
        toast('지웠어요.', 'ok');
        load();
      } catch (err) {
        if (err.code !== 'in_use') { toast(err.message, 'danger'); return; }
        if (await confirmDialog({ title: '사용 중인 이미지예요', message: `${err.body?.usage?.join(', ')}\n\n지우면 그 자리에 이미지가 보이지 않게 돼요. 그래도 지울까요?`, okLabel: '그래도 지우기', danger: true })) {
          try { await api(`/api/admin/media/${d.dataset.del}?force=1`, { method: 'DELETE' }); toast('지웠어요.', 'ok'); load(); } catch (e) { toast(e.message, 'danger'); }
        }
      }
    }
  });
  await load();
}
