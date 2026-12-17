// [8b-S5] 프로필 사진은 다른 관리자 API 와 같은 확인을 거친 관리자에게만 열린다: 첫 비밀번호를 바꾼 뒤이고, 회원 보기 권한(members.view)이 있을 때.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, signupViaHttp, adminLogin, TEST_ADMIN_PASSWORDS } from './helpers.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const photoForm = () => { const f = new FormData(); f.append('photo', new Blob([PNG], { type: 'image/png' }), 'me.png'); return f; };

async function memberWithPhoto() {
  const made = await startApp();
  const me = made.client();
  await signupViaHttp(me, { finishInterview: false });
  const photoUrl = (await (await me.raw('POST', '/api/app/me/photo', { form: photoForm() })).json()).photoUrl;
  return { ...made, photoUrl };
}

for (const [role, status] of [['owner', 200], ['publisher', 200], ['moderator', 200], ['editor', 404]]) {
  test(`[8b-S5] profile photo for an admin with role ${role} (members.view ${status === 200 ? 'yes' : 'no'}): ${status}`, async () => {
    const { client, close, photoUrl } = await memberWithPhoto();
    try {
      const adm = await adminLogin(client(), role);
      assert.equal((await adm.raw('GET', photoUrl)).status, status);
    } finally { await close(); }
  });
}

test('[8b-S5] profile photo: an admin who has not changed the first password yet gets 404, like a file that does not exist (same rule as the admin API)', async () => {
  const { client, close, photoUrl } = await memberWithPhoto();
  try {
    const c = client();
    const login = await c.json('POST', '/api/admin/auth/login', { username: 'owner', password: TEST_ADMIN_PASSWORDS.owner });
    assert.equal(login.status, 200);
    assert.equal(login.body.mustChangePassword, true);
    assert.equal((await c.json('GET', '/api/admin/users')).body.error, 'must_change_password', 'the admin API itself refuses this session');
    assert.equal((await c.raw('GET', photoUrl)).status, 404);
    const same = (await c.raw('GET', '/uploads/profile/does-not-exist.png')).status;
    assert.equal(same, 404, 'same answer as a file that does not exist');
  } finally { await close(); }
});
