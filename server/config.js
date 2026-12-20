// 환경변수·경로·상수
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { ADMIN_PASSWORD_ENV } from './auth/admin-password-policy.js';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// 'NAME=' 뒤에 공백·탭만 있는 줄. Node 의 parseEnv 는 이런 줄 다음 줄 전체를 그 값으로 삼키므로 공백을 지운다.
const BLANK_VALUE_LINE = /^([ \t]*(?:export[ \t]+)?[A-Za-z_][A-Za-z0-9_.-]*[ \t]*=)[ \t]+$/gm;

// .env 를 읽어 아직 정해지지 않은 환경변수만 채우고, 채운 이름들을 돌려준다.
// 윈도우에서 저장한 파일(UTF-8 BOM, CRLF)도 읽는다 — process.loadEnvFile 은 BOM 을 첫 변수 이름에 붙여 버린다.
export function applyEnvFile(file, env = process.env) {
  let text = readFileSync(file, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n?/g, '\n').replace(BLANK_VALUE_LINE, '$1');
  const parsed = parseEnv(text);
  // parseEnv 는 따옴표 없는 값을 # 에서 자른다. 관리자 비밀번호는 조용히 잘리지 않게 전체를 남겨 정책 검사가 거부하게 한다.
  for (const name of Object.values(ADMIN_PASSWORD_ENV)) {
    const lines = [...text.matchAll(new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=(.*)$`, 'gm'))];
    if (!lines.length) continue;
    const raw = lines[lines.length - 1][1].trim();
    if (raw && !/^["'`]/.test(raw) && raw.includes('#')) parsed[name] = raw;
  }
  const set = [];
  for (const [key, value] of Object.entries(parsed)) {
    if (env[key] === undefined) { env[key] = value; set.push(key); }
  }
  return set;
}

const envFile = join(ROOT, '.env');
if (existsSync(envFile)) {
  try { applyEnvFile(envFile); } catch (err) { console.warn('[설정] .env 를 읽지 못했습니다:', err.message); }
}

export function loadConfig(env = process.env) {
  const dataDir = resolve(ROOT, env.DATA_DIR || './data');
  return {
    port: Number(env.PORT || 3000),
    // 듣는 주소. 정하지 않으면 지금처럼 모든 주소에서 듣는다 (Docker·프록시 뒤에서는 그대로 둔다).
    host: env.HOST || undefined,
    dataDir,
    dbPath: join(dataDir, 'sumbada.db'),
    uploadsDir: resolve(ROOT, env.UPLOADS_DIR || './uploads'),
    backupsDir: resolve(ROOT, env.BACKUPS_DIR || './backups'),
    anthropicApiKey: env.ANTHROPIC_API_KEY || '',
    anthropicModel: env.ANTHROPIC_MODEL || '',
    demoResponseDelayMs: env.DEMO_RESPONSE_DELAY_MS !== undefined ? Number(env.DEMO_RESPONSE_DELAY_MS) : 3000,
    // 공개 시연판: 데모 인증일 때 010-0000 으로 시작하는 11자리 번호만 인증번호를 받고 가입된다 (값이 정확히 1 일 때만 켜짐)
    demoPhoneOnly: env.DEMO_PHONE_ONLY === '1',
    // 비밀번호는 환경변수(.env)에서만 읽는다. 코드에는 고정 값이 없다.
    adminPasswords: Object.fromEntries(Object.entries(ADMIN_PASSWORD_ENV).map(([username, name]) => [username, env[name] ?? ''])),
  };
}
