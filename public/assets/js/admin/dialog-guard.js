// 거절된 창을 잠그고 안내를 남기는 도우미 (관리자 화면의 대화창 공통).
import { esc } from '../common/dom.js';
import { frozenNotice } from '../../../shared/edit-guard.js';

/**
 * 요청이 '그 사이 바뀌었다·없어졌다'며 거절됐을 때: 창을 닫지 않고 모든 칸을 잠근 뒤 (글은 읽고 복사할 수 있다) 안내를 한 번만 남긴다.
 * 닫기는 사용자가 누른다. 닫을 때 목록을 다시 읽는 일은 부른 쪽이 close 처리기에서 lock.frozen 을 보고 한다.
 * container: 안내를 넣을 곳 (form 또는 .modal-inner).
 */
export function freezeWithNotice(container, lock, err) {
  lock.freeze();
  if (container.querySelector('[data-frozen-notice]')) return;
  const html = `<div class="lock-banner lock-banner-accent mt-3" data-frozen-notice role="alert">${esc(frozenNotice(err))}</div>`;
  const actions = container.querySelector('.modal-actions');
  if (actions?.insertAdjacentHTML) actions.insertAdjacentHTML('beforebegin', html);
  else container.insertAdjacentHTML('beforeend', html);
}
