// 관리자 비밀번호 규칙 — 코드에는 고정 비밀번호가 없고, 환경변수 값만 쓴다.
// 공개됐던 옛 값은 글자 그대로가 아니라 SHA-256 해시로만 들고 있다 (처음 실행할 때 그 값이면 서버가 켜지지 않고, 비밀번호를 바꿀 때도 그 값은 거부).
import { createHash } from 'node:crypto';

export const ADMIN_PASSWORD_ENV = {
  owner: 'ADMIN_OWNER_PASSWORD',
  publisher: 'ADMIN_PUBLISHER_PASSWORD',
  editor: 'ADMIN_EDITOR_PASSWORD',
  moderator: 'ADMIN_MODERATOR_PASSWORD',
};

// 관리자가 비밀번호를 바꿀 때의 최소 길이(server/routes/admin/auth.js)와 같다.
export const MIN_ADMIN_PASSWORD_LENGTH = 10;

// 공개됐던 옛 값 4개의 SHA-256 (소문자 16진수).
export const REJECTED_ADMIN_PASSWORD_HASHES = Object.freeze([
  '0ff0f2b26d95cd7cdde89e6313b99aac322946f049b7436936fa3d6f217f71d0',
  '18651ec135995f7a059bf93101f79936ee45fd45fd0e8fc92bae604d05a012d8',
  '92df5472ff9da9aa125099ab6492b25def513a3fb9296c50694836920302426d',
  '85dcc3f345dea9be8e0a565fca2438801e7cc04e6c9777c9c44af191ac1d0ec5',
]);

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

export function isRejectedAdminPassword(plain, hashes = REJECTED_ADMIN_PASSWORD_HASHES) {
  return hashes.includes(sha256(String(plain)));
}

// 문제 없으면 null, 있으면 'missing' | 'bad_chars' | 'too_short' | 'rejected'
export function adminPasswordProblem(plain, hashes = REJECTED_ADMIN_PASSWORD_HASHES) {
  if (typeof plain !== 'string' || plain.trim() === '') return 'missing';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\uFEFF#]/.test(plain)) return 'bad_chars';
  if (plain.length < MIN_ADMIN_PASSWORD_LENGTH) return 'too_short';
  if (isRejectedAdminPassword(plain, hashes)) return 'rejected';
  return null;
}

const REASON_TEXT = {
  missing: '비어 있어요',
  too_short: `${MIN_ADMIN_PASSWORD_LENGTH}자보다 짧아요`,
  bad_chars: '읽을 수 없는 글자(줄바꿈·# 등)가 들어 있어요',
  rejected: '공개된 값이라 쓸 수 없어요',
};

export class AdminPasswordError extends Error {
  constructor(problems) {
    const lines = problems.map((p) => `- ${p.env}: ${REASON_TEXT[p.reason] ?? p.reason}`);
    super([
      '관리자 비밀번호를 확인해 주세요. 서버를 시작하지 않았어요.',
      ...lines,
      '.env 에 이름=값 을 한 줄씩 적고 UTF-8 로 저장하세요. 비밀번호는 영문·숫자·-·_ 로 만들어 주세요 (# 공백 따옴표는 읽는 도구마다 다르게 읽혀요. .env.example 참고).',
    ].join('\n'));
    this.name = 'AdminPasswordError';
    this.problems = problems;
  }
}

export function resolveAdminPasswords(provided, usernames, hashes = REJECTED_ADMIN_PASSWORD_HASHES) {
  const out = {};
  const problems = [];
  for (const username of usernames) {
    const value = provided?.[username];
    const reason = adminPasswordProblem(value, hashes);
    if (reason) problems.push({ username, env: ADMIN_PASSWORD_ENV[username] ?? username, reason });
    else out[username] = value;
  }
  if (problems.length) throw new AdminPasswordError(problems);
  return out;
}
