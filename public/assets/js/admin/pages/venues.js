// 만남 장소 — 지역 단위 공개 장소 목록 (승인 없이 바로 반영)
import { api } from '../../common/api.js';
import { $, esc, toast, h, openDialog, confirmDialog } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { DISTRICT_LIST } from '../../auth/districts.js';

export async function render(ctx) {
  const { main } = ctx;
  main.innerHTML = `<div class="page-head"><div><h1>만남 장소</h1><p>바다가 약속 장소로 추천하는 목록이에요. 실제 가게 대신 사람이 많은 지역·거리 단위로 적는 걸 권해요. 고치면 바로 반영돼요.</p></div>
    <div class="page-actions"><button class="btn btn-primary btn-sm" type="button" data-new>${ICONS.plus} 장소 추가</button></div></div><div data-table></div>`;

  async function load() {
    const { items } = await api('/api/admin/venues');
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
    dlg.querySelector('[data-f]').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      const body = { name: f.name.value.trim(), district: f.district.value, kind: f.kind.value, lat: Number(f.lat.value), lng: Number(f.lng.value), description: f.description.value.trim(), isPublic: f.isPublic.checked, visible: f.visible.checked };
      try {
        await api(isNew ? '/api/admin/venues' : `/api/admin/venues/${v.id}`, { method: isNew ? 'POST' : 'PUT', body });
        toast('저장했어요.', 'ok');
        dlg.close();
        load();
      } catch (err) { toast(err.message, 'danger'); }
    });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.appendChild(dlg);
    openDialog(dlg);
  }

  main.addEventListener('click', async (ev) => {
    if (ev.target.closest('[data-new]')) edit(null);
    const e = ev.target.closest('[data-edit]');
    if (e) edit(JSON.parse(e.dataset.edit));
    const d = ev.target.closest('[data-del]');
    if (d && (await confirmDialog({ title: '이 장소를 지울까요?', message: '이미 약속에 쓰인 장소는 지우지 않고 숨김으로 바뀌어요.', okLabel: '지우기', danger: true }))) {
      try { const r = await api(`/api/admin/venues/${d.dataset.del}`, { method: 'DELETE' }); toast(r.message || '지웠어요.', 'ok'); load(); } catch (err) { toast(err.message, 'danger'); }
    }
  });
  await load();
}
