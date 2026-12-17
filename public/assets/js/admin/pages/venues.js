// 만남 장소 — 지역 단위 공개 장소 목록 (승인 없이 바로 반영)
import { api } from '../../common/api.js';
import { $, $$, esc, toast, h, openDialog, confirmDialog } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { DISTRICT_LIST } from '../../auth/districts.js';
import { createLatestRead, createInFlight, createFormLock, isConflictError, isStaleRefusal, rereadAfterWrite } from '../../../../shared/edit-guard.js';
import { freezeWithNotice } from '../dialog-guard.js';
import { readNumberBox } from '../../../../shared/settings-form.js';

export async function render(ctx) {
  const { main } = ctx;
  main.innerHTML = `<div class="page-head"><div><h1>만남 장소</h1><p>바다가 약속 장소로 추천하는 목록이에요. 실제 가게 대신 사람이 많은 지역·거리 단위로 적는 걸 권해요. 고치면 바로 반영돼요.</p></div>
    <div class="page-actions"><button class="btn btn-primary btn-sm" type="button" data-new>${ICONS.plus} 장소 추가</button></div></div><div data-table></div>`;

  // 읽기는 가장 나중에 보낸 요청의 응답만 그린다 (늦게 온 옛 응답이 지금 조건의 목록을 덮지 못하게, 늦은 옛 요청의 오류도 알리지 않는다).
  const readLatest = createLatestRead();
  // 저장·삭제는 한 번에 하나만 보낸다 (두 번 눌러도 같은 요청이 두 번 나가지 않는다).
  const gate = createInFlight();
  let venues = []; // 목록에서 받은 줄 (기준값 updatedAt 포함)
  // 장소 수정·삭제는 목록에서 받은 updatedAt 을 기준값(baseUpdatedAt)으로 함께 보낸다. 서버가 그 사이 바뀌었다고(409) 하면 목록을 다시 읽어 그린다.
  // 다시 읽기마저 실패하면 옛 목록의 단추를 모두 잠그고 안내를 남긴다.
  function lockScreen(message) {
    $$('button', main).forEach((b) => { b.disabled = true; });
    if (!$('[data-stale]', main)) $('.page-head', main).insertAdjacentHTML('afterend', `<div class="lock-banner lock-banner-accent" data-stale>${esc(message)}</div>`);
  }
  const reread = () => rereadAfterWrite(load, (msg) => { toast(msg, 'danger', 6000); lockScreen(msg); });
  async function load() {
    const got = await readLatest(() => api('/api/admin/venues'));
    if (got.stale) return;
    if (!ctx.isActive()) return; // 화면을 떠난 뒤의 응답은 그리지 않는다
    const { items } = got.value;
    venues = items;
    $('[data-table]', main).innerHTML = `<div class="table-wrap"><table class="table"><thead><tr><th>이름</th><th>구·군</th><th>종류</th><th>좌표</th><th>공개 장소</th><th>보이기</th><th></th></tr></thead><tbody>
      ${items.map((v) => `<tr><td><b>${esc(v.name)}</b><div class="small muted">${esc(v.description)}</div></td><td>${esc(v.district)}</td><td>${esc(v.kind)}</td><td class="small num">${v.lat.toFixed(4)}, ${v.lng.toFixed(4)}</td>
        <td>${v.isPublic ? '<span class="badge badge-ok">공개</span>' : '<span class="badge">아님</span>'}</td><td>${v.visible ? '<span class="badge badge-ok">보임</span>' : '<span class="badge">숨김</span>'}</td>
        <td><div class="row-actions"><button class="btn btn-ghost btn-xs" type="button" data-edit='${esc(JSON.stringify(v))}'>수정</button><button class="btn btn-danger btn-xs" type="button" data-del="${v.id}">삭제</button></div></td></tr>`).join('')}
    </tbody></table></div>`;
  }

  function edit(v) {
    const isNew = !v;
    v = v || { name: '', district: '수영구', kind: '카페', lat: 35.1454, lng: 129.1132, description: '', isPublic: true, visible: true };
    const dlg = h(`<dialog class="modal"><form class="modal-inner" data-f><button class="modal-close" type="button" data-x aria-label="닫기">×</button>
      <h2 class="modal-title">${isNew ? '장소 추가' : '장소 수정'}</h2>
      <div class="fb mt-3">
        <div class="fb-field"><label for="vn">이름</label><input class="input" id="vn" type="text" name="name" maxlength="40" value="${esc(v.name)}" required></div>
        <div class="form-grid"><div class="fb-field"><label for="vd">구·군</label><select class="input" id="vd" name="district">${DISTRICT_LIST.map((d) => `<option${d === v.district ? ' selected' : ''}>${d}</option>`).join('')}</select></div>
          <div class="fb-field"><label for="vk">종류</label><select class="input" id="vk" name="kind">${['카페', '식당', '산책'].map((k) => `<option${k === v.kind ? ' selected' : ''}>${k}</option>`).join('')}</select></div></div>
        <div class="form-grid"><div class="fb-field"><label for="vla">위도</label><input class="input" id="vla" type="number" step="0.0001" name="lat" value="${v.lat}"></div><div class="fb-field"><label for="vlo">경도</label><input class="input" id="vlo" type="number" step="0.0001" name="lng" value="${v.lng}"></div></div>
        <p class="fb-help">지도 앱에서 장소를 길게 눌러 좌표를 복사할 수 있어요. 부산 안의 좌표만 받아요.</p>
        <div class="fb-field"><label for="vde">설명</label><input class="input" id="vde" type="text" name="description" maxlength="200" value="${esc(v.description)}"></div>
        <label class="check"><input type="checkbox" name="isPublic"${v.isPublic ? ' checked' : ''}><span>사람이 많은 공개 장소예요 (공개 장소만 추천돼요)</span></label>
        <label class="check"><input type="checkbox" name="visible"${v.visible ? ' checked' : ''}><span>추천에 사용하기</span></label>
      </div>
      <div class="modal-actions"><button class="btn btn-ghost btn-sm" type="button" data-x>취소</button><button class="btn btn-primary btn-sm" type="submit">저장</button></div></form></dialog>`);
    dlg.addEventListener('click', (ev) => { if (ev.target.closest('[data-x]')) dlg.close(); });
    const form = dlg.querySelector('[data-f]');
    const lock = createFormLock(form); // 저장하는 동안 이 폼의 모든 칸을 잠근다 (닫기 단추는 빼고)
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      if (lock.frozen) return;
      // 위도·경도 칸이 비었으면 0 이 아니라 '값 없음' 이다: 보내지 않고 알린다 (요청을 시작하기 전에).
      const lat = readNumberBox(f.lat.value);
      const lng = readNumberBox(f.lng.value);
      if (lat === null || lng === null) { toast(`값을 적어 주세요: ${[lat === null ? '위도' : '', lng === null ? '경도' : ''].filter(Boolean).join(', ')}`, 'danger', 5000); return; }
      if (!gate.tryStart()) return;
      const body = { name: f.name.value.trim(), district: f.district.value, kind: f.kind.value, lat, lng, description: f.description.value.trim(), isPublic: f.isPublic.checked, visible: f.visible.checked }; // 잠그기 전에 읽는다
      if (!isNew) body.baseUpdatedAt = v.updatedAt; // 이 창을 연 때 목록에서 받은 값
      lock.setBusy(true);
      try {
        await api(isNew ? '/api/admin/venues' : `/api/admin/venues/${v.id}`, { method: isNew ? 'POST' : 'PUT', body });
        toast('저장했어요.', 'ok');
        dlg.close();
        await reread();
      } catch (err) {
        toast(err.message, 'danger', 6000);
        // 약속에 쓰이는 장소 (venue_in_use) 는 목록이 서버와 같으니 입력을 살려 둔 채 창을 풀어 둔다 (isStaleRefusal 이 아니라고 본다). 그 밖의 409 (그 사이 바뀜) 나 404 는 이 창의 값이 옛 것이다:
        // 창을 닫지 않고 잠근 채 안내한다 (적은 내용은 복사할 수 있다). 목록은 창을 닫을 때 다시 읽는다 (사용자가 이미 창을 닫았으면 지금 읽는다).
        if (isStaleRefusal(err)) { freezeWithNotice(f, lock, err); if (!dlg.isConnected) await reread(); }
      } finally { gate.end(); lock.setBusy(false); }
    });
    dlg.addEventListener('close', () => { dlg.remove(); if (lock.frozen) reread(); });
    document.body.appendChild(dlg);
    openDialog(dlg);
  }

  main.addEventListener('click', async (ev) => {
    if (ev.target.closest('[data-new]')) edit(null);
    const e = ev.target.closest('[data-edit]');
    if (e) edit(JSON.parse(e.dataset.edit));
    const d = ev.target.closest('[data-del]');
    if (!d) return;
    // 번호와 기준값은 단추를 누른 순간(확인창을 띄우기 전)에 이 줄에서 잡는다: 확인창이 열려 있는 동안 목록이 다시 그려져도 사용자가 본 줄의 값이 간다.
    const delId = Number(d.dataset.del);
    const base = venues.find((x) => x.id === delId)?.updatedAt;
    if (await confirmDialog({ title: '이 장소를 지울까요?', message: '이미 약속에 쓰인 장소는 지우지 않고 숨김으로 바뀌어요.', okLabel: '지우기', danger: true })) {
      if (!gate.tryStart()) return;
      try {
        const r = await api(`/api/admin/venues/${delId}?baseUpdatedAt=${encodeURIComponent(base ?? '')}`, { method: 'DELETE' });
        toast(r.message || '지웠어요.', 'ok');
        await reread();
      } catch (err) {
        toast(err.message, 'danger', 6000);
        if (isConflictError(err) || err.status === 404) await reread();
      } finally { gate.end(); }
    }
  });
  await load();
}
