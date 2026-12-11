// 처음 실행할 때만 초기 데이터를 넣습니다 (이미 데이터가 있으면 아무것도 하지 않음).
import { tx, j } from '../db.js';
import { hashPassword } from '../auth/password.js';
import { resolveAdminPasswords } from '../auth/admin-password-policy.js';
import { FEATURE_KEYS } from '../../public/shared/labels.js';
import { DEFAULT_SITE_DOC } from './site-content.js';
import { buildDemoProfiles } from './profiles.js';
import { buildVenues } from './venues.js';
import { DEFAULT_POSTS } from './posts.js';

const ADMINS = [
  ['owner', '최고관리자', 'owner'],
  ['publisher', '승인자', 'publisher'],
  ['editor', '편집자', 'editor'],
  ['moderator', '운영자', 'moderator'],
];

export async function seedIfEmpty(db, env = {}, now = Date.now()) {
  const hasUsers = db.prepare('select count(*) c from users').get().c > 0;
  const hasContent = db.prepare('select count(*) c from content_versions').get().c > 0;
  if (hasUsers || hasContent) return { seeded: false };

  const passwords = resolveAdminPasswords(env.adminPasswords, ADMINS.map(([username]) => username), env.rejectedPasswordHashes);
  const hashes = {};
  for (const [username] of ADMINS) hashes[username] = await hashPassword(passwords[username]);

  tx(db, () => {
    const docJson = j(DEFAULT_SITE_DOC);
    db.prepare("insert into content_versions(version_no, doc, memo, created_at) values (1, ?, '초기 버전', ?)").run(docJson, now);
    db.prepare("insert into site_state(key, value) values ('published_version', '1')").run();
    db.prepare("insert into content_draft(id, doc, status, updated_at) values (1, ?, 'editing', ?)").run(docJson, now);

    const insUser = db.prepare(`insert into users(nickname, gender, seeking, birth_year, district, job_type, badge_type, badge_verified,
      intro, ideal_type, keywords, traits, vals, lifestyle, pref, availability, is_demo, interview_done, created_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,1,?)`);
    const insW = db.prepare('insert into pref_weights(user_id, weights, bias, updated_at) values (?,?,0,?)');
    const flatWeights = j(Object.fromEntries(FEATURE_KEYS.map((k) => [k, 1])));
    buildDemoProfiles().forEach((p, i) => {
      const r = insUser.run(p.nickname, p.gender, p.seeking, p.birth_year, p.district, p.job_type, p.badge_type, p.badge_verified,
        p.intro, p.ideal_type, j(p.keywords), j(p.traits), j(p.vals), j(p.lifestyle), j(p.pref), j(p.availability), now - (40 - i) * 3600000);
      insW.run(r.lastInsertRowid, flatWeights, now);
    });

    const insV = db.prepare('insert into venues(name, district, kind, lat, lng, description, created_at, updated_at) values (?,?,?,?,?,?,?,?)');
    for (const v of buildVenues()) insV.run(v.name, v.district, v.kind, v.lat, v.lng, v.description, now, now);

    const insP = db.prepare(`insert into posts(category, title, body, pinned, status, published_at, created_at, updated_at)
      values (?,?,?,?,'published',?,?,?)`);
    DEFAULT_POSTS.forEach((p, i) => insP.run(p.category, p.title, p.body, p.pinned, now - i * 60000, now - i * 60000, now - i * 60000));

    const insA = db.prepare('insert into admins(username, display_name, password_hash, role, must_change_pw, created_at) values (?,?,?,?,1,?)');
    for (const [username, name, role] of ADMINS) insA.run(username, name, hashes[username], role, now);

    db.prepare("insert into audit_log(actor_type, action, detail, created_at) values ('system', 'seed', ?, ?)").run(j({ note: '초기 데이터 생성' }), now);
  });
  return { seeded: true };
}
