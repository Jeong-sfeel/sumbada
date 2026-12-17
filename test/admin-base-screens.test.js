// [8b-S2·S7·S8·S9] (소스 글자 확인 시험 — 단추를 눌러 보는 시험이 아니다. 실제 동작은 감독의 화면 검수가 본다.)
// 장소·신고·문의 화면이 기준값을 보내고, 409 뒤 다시 읽고, 요청 중 단추를 잠그고, 쓰기 뒤 다시 읽기 실패를 알리는지 소스에서 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = (name) => readFileSync(new URL(`../public/assets/js/admin/pages/${name}.js`, import.meta.url), 'utf8');
const slice = (s, from, to) => { const a = s.indexOf(from); assert.ok(a >= 0, `못 찾음: ${from}`); const b = s.indexOf(to, a); return s.slice(a, b < 0 ? undefined : b); };

test('[8b-S2·S9] (source check) venues: PUT and DELETE carry the updatedAt read from the list, saving and deleting take one gate (no double add), a 409/404 freezes the dialog (9차: it is not closed) and re-reads when it is closed, venue_in_use keeps the dialog open', () => {
  const src = page('venues');
  assert.ok(src.includes('body.baseUpdatedAt = v.updatedAt'), '수정 요청이 기준값을 보내요');
  assert.ok(/baseUpdatedAt=\$\{encodeURIComponent\(base \?\? ''\)\}/.test(src) && src.includes('venues.find('), '삭제 요청이 목록의 값을 주소에 실어요');
  const submit = slice(src, "addEventListener('submit'", '\n    });');
  assert.ok(submit.indexOf('gate.tryStart()') > 0 && submit.indexOf('gate.tryStart()') < submit.indexOf('await api('), '저장 전에 한 번에 하나만 (장소 추가도 같은 길)');
  assert.ok(submit.includes('lock.setBusy(true)') && submit.includes('gate.end()'), '요청 중 폼 전체 잠금 (9차: 제출 단추만이 아니다)');
  assert.ok(submit.includes('isStaleRefusal(err)') && submit.includes('freezeWithNotice(') && !submit.slice(submit.indexOf('catch (err)')).includes('dlg.close()'), '그 사이 바뀜은 창을 닫지 않고 잠그고 안내해요');
  assert.ok(src.includes("dlg.addEventListener('close', () => { dlg.remove(); if (lock.frozen) reread(); });"), '잠긴 창을 닫으면 목록을 다시 읽어요');
  const del = slice(src, "const d = ev.target.closest('[data-del]')", '\n  });');
  assert.ok(del.includes('gate.tryStart()') && del.includes('await reread()'));
  assert.ok(src.includes('rereadAfterWrite(load,') && src.includes('lockScreen(msg)') && src.includes('data-stale'), '다시 읽기가 실패하면 단추를 잠그고 안내를 남겨요');
  assert.ok(src.includes('if (!ctx.isActive()) return;'), '떠난 화면의 응답은 그리지 않아요');
});

test('[8b-S1·S2·S8] (source check) reports: the save carries updated_at as baseUpdatedAt, 409/404 freezes the dialog (9차: not closed) and the list is re-read when it is closed, a failed tab load says so, and the header sentence tells when a member is suspended', () => {
  const src = page('reports');
  assert.ok(src.includes('baseUpdatedAt: r.updated_at'));
  const submit = slice(src, "addEventListener('submit'", '\n    });');
  assert.ok(submit.includes('gate.tryStart()') && submit.includes('isStaleRefusal(err)') && submit.includes('freezeWithNotice(') && !submit.slice(submit.indexOf('catch (err)')).includes('dlg.close()'));
  assert.ok(src.includes("dlg.addEventListener('close', () => { dlg.remove(); if (lock.frozen) reread(); });"));
  assert.ok(src.includes('async function loadTab()') && src.includes('불러오지 못했어요') && src.includes('loadTab(); }'), '탭 읽기 실패는 알림과 표 자리 안내');
  assert.ok(src.includes('조치를 \'이용 정지\'로 바꿔 저장하면 해당 회원이 바로 정지돼요'), '서버가 하는 일과 같은 문장');
  assert.ok(src.includes('경고·무혐의는 기록만 남고 회원에게 알림이 가지 않아요.'));
});

test('[8b-S2·S7·S8] (source check) inquiries: the status change carries the row\'s base value, uses the value captured before waiting, locks every select while it runs, takes the new base from the answer, and re-reads after a 409', () => {
  const src = page('inquiries');
  assert.ok(src.includes('data-base="${esc(q.updated_at)}"'));
  const change = slice(src, "main.addEventListener('change'", '\n  });');
  const before = change.slice(0, change.indexOf('await api('));
  assert.ok(before.includes('const sent = s.value') && before.includes('gate.tryStart()') && before.includes('setBusy(true)'), '보낼 값은 기다리기 전에 잡고, 요청 중에는 잠가요');
  assert.ok(change.includes('status: sent') && change.includes('baseUpdatedAt: Number(s.dataset.base)'));
  assert.ok(change.includes('s.dataset.prev = sent') && change.includes('s.dataset.base = String(res.updatedAt)'));
  assert.ok(change.includes('s.value = s.dataset.prev') && change.includes('isConflictError(err)') && change.includes('rereadAfterWrite(load,'));
  assert.ok(!/status: s\.value/.test(change), '기다린 뒤의 칸 값을 보내지 않아요');
});
