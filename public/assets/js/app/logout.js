// 회원 앱 [로그아웃] — 옆 메뉴의 단추와 [마이페이지]의 단추가 함께 쓰는 한 함수 (좁은 폭에서는 옆 메뉴가 숨겨진다).
import { api } from '../common/api.js';
import { $$, toast } from '../common/dom.js';
import { createInFlight } from '../../../shared/edit-guard.js';
import { logoutOutcome, LOGOUT_FAILED_MESSAGE } from '../../../shared/member-guard.js';

const gate = createInFlight();
const buttons = () => $$('[data-logout], [data-logout-page]');

export async function logout() {
  if (!gate.tryStart()) return; // 두 번 눌러도 한 번만 보낸다
  buttons().forEach((b) => { b.disabled = true; });
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch (err) {
    // 로그아웃된 것이 확실할 때(성공, 401)만 앞 화면으로 간다.
    // 화면 잠금 (다른 계정으로 로그인됨·데이터가 되돌려짐): 새 계정이 로그인된 채다. 이동하지 않고 api() 가 띄운 잠금 안내만 남긴다.
    // 그 밖의 실패 (네트워크·5xx …): 로그아웃됐는지 알 수 없다. 이동하지 않고 알린 뒤 단추를 다시 푼다.
    const outcome = logoutOutcome(err);
    if (outcome === 'locked') {
      gate.end();
      buttons().forEach((b) => { b.disabled = false; });
      return;
    }
    if (outcome === 'stay') {
      toast(LOGOUT_FAILED_MESSAGE, 'danger');
      gate.end();
      buttons().forEach((b) => { b.disabled = false; });
      return;
    }
  }
  location.href = '/';
}
