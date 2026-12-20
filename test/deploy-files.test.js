// 서버 세팅 파일(deploy/): 파일에 적힌 내용만 본다. 실제 서버에서 돌려 보는 것은 아니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// 윈도우에서 받은 사본(줄 끝이 CRLF)에서도 같은 판정이 나오게 줄바꿈을 맞춰 읽는다
const read = (name) => readFileSync(join(fileURLToPath(new URL('../deploy/', import.meta.url)), name), 'utf8').replace(/\r\n/g, '\n');
const SCRIPTS = ['setup-server.sh', 'make-env.sh', 'update.sh'];
// 줄 전체가 주석인 줄을 뺀다 (설명 글이 순서·내용 검사에 걸리지 않게)
const code = (name) => read(name).replace(/^[ \t]*#.*$/gm, '');

test('every shell script starts with a bash shebang and set -euo pipefail', () => {
  for (const f of SCRIPTS) {
    const text = read(f);
    assert.ok(text.startsWith('#!/usr/bin/env bash\n') || text.startsWith('#!/usr/bin/env bash\r\n'), `${f}: shebang`);
    assert.match(text, /^set -euo pipefail\r?$/m, `${f}: set -euo pipefail`);
    assert.ok(!/^\s*set -[a-z]*x/m.test(text), `${f}: set -x 는 값을 로그에 남길 수 있어요`);
  }
});

test('update.sh works on a root-only copy, stops the service before the backup, and never pulls', () => {
  const text = code('update.sh');
  const at = (needle) => { const i = text.indexOf(needle); assert.ok(i >= 0, `못 찾음: ${needle}`); return i; };
  assert.ok(!/git (pull|fetch|checkout|clone)/.test(text.replace(/#.*$/gm, '')), 'git 으로 최신을 받지 않아요');
  // 묶음은 root 만 쓰는 폴더로 복사한 사본으로 대조하고 풀고, 인자 경로로 다시 읽지 않는다
  assert.ok(at('install -d -m 700 -o root -g root "$INCOMING"') < at('COPY="$(mktemp "$INCOMING/bundle.XXXXXXXX")"') && at('COPY="$(mktemp "$INCOMING/bundle.XXXXXXXX")"') < at('cp -- "$bundle" "$COPY"'));
  assert.ok(at('cp -- "$bundle"') < at('sha256sum "$copy"'), '사본의 sha256 을 본다');
  assert.equal(text.split('"$bundle"').length - 1, 2, '인자 경로($bundle)는 파일 확인과 사본 만들 때만 써요');
  assert.ok(at('sha256sum "$copy"') < at('tar -xzf "$copy"'), '대조한 사본을 푼다');
  // 순서: 대조 → 풀기·npm ci → 서비스 멈춤(멈춘 것 확인) → 백업 → 갈아 끼우기 → 확인
  // 3단계의 멈춤 (그 앞에 '끊긴 흔적 되돌리기' 의 멈춤이 한 번 더 있다)
  const step3 = at('say "서비스 멈추기"');
  const mainStop = text.indexOf('systemctl stop "$SERVICE" ||', step3);
  const mainStopped = text.indexOf('wait_stopped ||', step3);
  assert.ok(mainStop > step3 && mainStopped > mainStop);
  const order = [at('sha256sum "$copy"'), at('npm ci --omit=dev'), mainStop, mainStopped, at('scripts/backup.mjs'), at('mv "$NEW_DIR" "$APP_DIR"'), at('wait_healthy && write_verified "$commit"; then')];
  assert.deepEqual([...order].sort((x, y) => x - y), order, '대조 → npm ci → 멈춤 → 멈춤 확인 → 백업 → 갈아 끼우기 → 확인');
  assert.ok(at('tar -czf') > mainStopped && at('tar -czf') < at('mv "$NEW_DIR" "$APP_DIR"'), '업로드 묶음도 멈춘 뒤에 만든다');
  assert.ok(text.lastIndexOf('RESUME_ON_EXIT=1', mainStop) > step3, '멈추기 바로 전에 다시 켜기 표시');
  // 지난 실행이 끊긴 흔적을 되돌릴 때도, 서비스가 멈춘 것을 확인한 뒤에야 이전 코드를 옮긴다
  const recover = at('if [ ! -d "$APP_DIR" ] && [ -d "$PREV_DIR" ]');
  const recoverMove = text.indexOf('mv "$PREV_DIR" "$APP_DIR"', recover);
  const recoverStopped = text.indexOf('wait_stopped ||', recover);
  assert.ok(recoverStopped > recover && recoverStopped < recoverMove && recoverMove < step3, '끊긴 흔적 되돌리기도 멈춤 확인 뒤');
  assert.ok(!text.includes('systemctl stop "$SERVICE" 2>/dev/null'), 'stop 의 오류 글을 버리지 않아요');
  // 멈춤은 상태(inactive·failed)와 주 프로세스 없음으로 판단하고, 되돌릴 때도 멈춘 것을 확인한 뒤에 폴더를 옮긴다
  assert.ok(text.includes('ActiveState') && text.includes('MainPID') && !text.includes('is-active --quiet "$SERVICE" || return 0'));
  assert.ok(!/systemctl stop [^\n]*\|\| true/.test(text), 'stop 의 오류를 조용히 넘기지 않아요');
  assert.ok(text.lastIndexOf('wait_stopped ||') > at('wait_healthy && write_verified "$commit"; then') && text.lastIndexOf('wait_stopped ||') < at('mv "$APP_DIR" "$FAILED_DIR"'), '되돌리기도 멈춤 확인 뒤');
  assert.ok(text.lastIndexOf('RESUME_ON_EXIT=0') > at('mv "$NEW_DIR" "$APP_DIR"'), '갈아 끼운 뒤에야 다시 켜기 표시를 내린다');
  assert.ok(at('cp -- "$bundle"') < at('cd /   #'), '사본을 만든 뒤에는 / 에서 돈다');
  assert.ok(!text.includes('! -d "$FAILED_DIR"'), '코드 폴더 없이 데이터베이스만 있으면 예외 없이 멈춘다');
  // 경로 세 개: .env 의 줄이 이 서버 배치와 같아야 하고 (source 하지 않는다), 돌고 있는 서비스의 값도 같아야 한다
  for (const name of ['DATA_DIR', 'UPLOADS_DIR', 'BACKUPS_DIR']) assert.ok(text.includes(`require_env_path ${name} `) && text.includes(`require_running_path "$run_pid" ${name} `), name);
  // .env 는 단순한 모양만 받는다 (줄 앞 공백·따옴표·같은 이름 두 번·CR·역슬래시가 있으면 멈춤). 그 검사가 경로 확인과 잠금보다 먼저다
  const fmtCall = text.indexOf('\n  require_env_format "아무것도 바꾸지 않았어요."\n');
  assert.ok(fmtCall > 0 && fmtCall < at('require_env_path DATA_DIR') && fmtCall < at('flock -n 9'), '모양 검사가 먼저');
  assert.ok(text.includes("tr -d '\\000\\r\\\\' < \"$ENV_FILE\" | cmp -s - \"$ENV_FILE\"") && text.includes('uniq -d'), 'CR·역슬래시·NUL 과 같은 이름 두 번을 본다');
  // .env 의 값은 변수에 담지 않는다 (sed 로 줄 번호와 이름만 뽑는다). sed 가 읽다 실패하면 통과시키지 않는다. 실행 추적은 맨 앞에서 끈다.
  assert.ok(text.includes(`bad="$(LC_ALL=C sed -n -E '\\,^(#.*|[A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_./:=-]*)?$,!=' "$ENV_FILE")" || die "$ENV_FILE 의 줄 모양을 확인하지 못했어요`));
  assert.ok(text.includes(`dup="$(LC_ALL=C sed -n -E 's/^([A-Za-z_][A-Za-z0-9_]*)=.*$/\\1/p' "$ENV_FILE" | LC_ALL=C sort | uniq -d)" || die "$ENV_FILE 에 같은 이름이 두 번 있는지 확인하지 못했어요`));
  assert.ok(!/grep[^\n]*"\$ENV_FILE"\)" \|\| rc=/.test(text) && !text.includes('names='), '.env 의 줄을 통째로 변수에 담지 않아요');
  const fmtBody = text.slice(text.indexOf('require_env_format() {'), text.indexOf('\n}\n', text.indexOf('require_env_format() {')));
  assert.ok(!fmtBody.includes('|| true'), '모양 검사에서 오류를 || true 로 지우지 않아요');
  assert.ok(/^set -euo pipefail\nset \+x /m.test(text) && text.indexOf('\nset +x ') < text.indexOf('ENV_FILE='), '.env 를 읽기 전에, 맨 앞에서 실행 추적을 꺼요');
  assert.ok(text.includes("'\\,^(#.*|[A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_./:=-]*)?$,!='"), '받는 줄 모양');
  assert.ok(at('require_running_path "$run_pid" DATA_DIR') < at('cp -- "$bundle"'), '경로 확인은 아무것도 바꾸기 전에');
  assert.ok(!/^\s*(source|\.)\s+["$]/m.test(text), '.env 를 source 하지 않아요');
  assert.ok(text.includes('DATA_DIR="$data_dir"') && text.includes('BACKUPS_DIR="$backups_dir"'), '백업에는 읽은 값을 직접 넘겨요');
  // 첫 설치는 코드 폴더도 이전 코드도 없을 때만, 코드 폴더가 있는데 DB 가 없으면 멈춘다. 끊긴 갈아 끼우기 복구가 첫 설치 판정보다 먼저.
  assert.ok(text.includes('코드 폴더는 있는데 데이터베이스 파일'), 'app 은 있는데 DB 가 없으면 멈춤');
  assert.ok(at('if [ ! -d "$APP_DIR" ] && [ -d "$PREV_DIR" ]') < at('first_install=1'));
  // 앱 사용자 폴더 안의 경로는 앱 사용자 권한으로만 읽고 쓴다
  for (const needle of ['as_app test -s "$file"', 'as_app cp -- "$file" "$set_tmp/backup.json"', 'as_app tar -czf "$set_tmp/uploads.tar.gz"', 'as_app install -d -m 750 "$PRE_UPDATE_DIR"']) at(needle);
  // 사본 한 벌은 폴더 하나: 임시 이름에 둘 다 만든 뒤에야 최종 이름으로 바꾼다. 다 만든 사본을 지우는 코드는 없다 (지우는 것은 만들다 만 .tmp-* 뿐)
  assert.ok(at('as_app tar -czf "$set_tmp/uploads.tar.gz"') < at('as_app mv -T -- "$set_tmp" "$final_dir"'));
  assert.ok(!text.includes('KEEP_PRE_UPDATE') && !text.includes('tail -n +'), '사본을 순환해 지우지 않아요');
  for (const line of text.split('\n').filter((l) => /\brm\b/.test(l) && /PRE_UPDATE_DIR|set_tmp|set_dir|final_dir/.test(l))) assert.ok(line.includes('.tmp-') || line.includes('"$set_tmp"'), line.trim().slice(0, 80));
  assert.ok(text.includes('자동으로 지워지지 않아요'));
  const rootOnly = text.replace(/as_app [^\n]*/g, '');
  assert.ok(!/^\s*(cp|install|find|rm|tar|ls|chmod|chown)\b[^\n]*(PRE_UPDATE_DIR|backups_dir|uploads_dir|data_dir|\$file|set_tmp|final_dir|set_dir)/m.test(rootOnly), 'root 가 앱 사용자 폴더 안의 경로를 직접 다루지 않아요');
  // 백업 표준 오류는 root 만 읽는 파일로
  assert.ok(text.includes('2>>"$log"') && text.includes('backup-warnings-'), '백업 경고는 파일로');
  // 설정 링크는 chown·chmod 뒤에 만든다 (링크 대상의 소유자·권한이 바뀌지 않게)
  assert.ok(at('chmod -R a+rX') < at('ln -s "$ENV_FILE" "$NEW_DIR/.env"'), '.env 링크는 chmod 뒤');
  assert.ok(text.includes('HEALTH_PORT=3000') && text.includes('HEALTH_URL="http://127.0.0.1:$HEALTH_PORT/"'));
  // 건강 확인: 서비스의 주 프로세스가 그 포트를 듣고 있을 때만 200 을 새 코드의 응답으로 본다 (응답 뒤에도 같은 주 프로세스)
  const healthy = text.slice(at('wait_healthy() {'), at('wait_healthy() {') + 900);
  assert.ok(healthy.includes('port_owner_is "$pid"') && healthy.includes('MainPID') && healthy.indexOf('port_owner_is "$pid"') < healthy.indexOf('curl -q -s'), '포트 주인 확인 뒤에 응답을 본다');
  // 응답 확인은 설정 파일과 프록시를 쓰지 않고 그 주소에 직접 붙는다
  assert.ok(healthy.includes(`curl -q -s --noproxy '*' -o /dev/null`));
  // 그 포트를 듣는 줄에 보이는 프로세스 번호가 모두 주 프로세스여야 한다 (한 줄에 다른 번호가 섞여 있어도 거짓)
  assert.ok(text.includes('ss -H -ltnp') && text.includes('while (match(rest, /pid=[0-9]+/))') && text.includes('if (!found) bad = 1') && at('command -v ss') < at('flock -n 9'));
  // 데모 모드 안내와 이미지 빠짐 안내
  assert.ok(text.includes('데모 모드로 시작했어요') && text.includes('filesSkipped'));
  // 첫 설치는 DEMO_PHONE_ONLY=1 줄이 있어야 하고, 그 확인은 새 코드를 풀기 전에 한 번, 갈아 끼우기 바로 전에 한 번 더 한다
  const demoLine = "grep -a -qx 'DEMO_PHONE_ONLY=1' \"$ENV_FILE\" || die";
  assert.ok(at(demoLine) < at('tar -xzf "$copy"') && text.lastIndexOf(demoLine) > mainStopped && text.lastIndexOf(demoLine) < at('mv "$NEW_DIR" "$APP_DIR"'));
  // 서비스는 유닛 파일의 고정 경로로 켜지고, 데이터베이스 파일이 없으면 켜지지 않는다: 설치된 유닛 파일의 ExecStart* 줄이 이 두 줄뿐인지 아무것도 바꾸기 전에 본다.
  // 스크립트가 기대하는 두 줄에 이 서버 배치의 값을 넣으면, 묶음에 든 유닛 파일의 ExecStart* 줄과 글자 그대로 같다.
  const wantPre = '"ExecStartPre=/usr/bin/test -s $data_dir/sumbada.db"';
  const wantStart = '"ExecStart=/usr/bin/env HOST=127.0.0.1 PORT=3000 DATA_DIR=$data_dir UPLOADS_DIR=$uploads_dir BACKUPS_DIR=$backups_dir $NODE_BIN server/index.js"';
  assert.ok(at(wantPre) < at(wantStart) && at(wantStart) < at(`grep -E '^[[:space:]]*ExecStart' "/etc/systemd/system/$SERVICE.service"`) && at('[ "$unit_have" = "$unit_want" ]') < at('flock -n 9'));
  const fill = (t) => t.slice(1, -1).replaceAll('$data_dir', '/var/lib/sumbada/data').replaceAll('$uploads_dir', '/var/lib/sumbada/uploads').replaceAll('$backups_dir', '/var/lib/sumbada/backups').replaceAll('$NODE_BIN', '/usr/local/bin/node');
  const unitLines = readFileSync(new URL('../deploy/sumbada.service', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => /^\s*ExecStart/.test(l));
  assert.deepEqual(unitLines, [fill(wantPre), fill(wantStart)]);
  // 첫 설치에서만, 서비스를 켜기 전에 새 코드로 빈 데이터베이스 파일을 만든다 (이미 있으면 만들지 않는다). 못 만들면 서비스를 켜지 않는다
  const firstDb = text.slice(at('create_first_db() {'), at('create_first_db() {') + 400);
  const firstDbGuard = firstDb.indexOf('! db_files_exist "$db" || return 1');
  assert.ok(firstDbGuard > 0 && firstDbGuard < firstDb.indexOf('openDb(process.argv[1]).close();') && firstDb.includes('as_app test -s "$db"'));
  // 데이터베이스는 본파일·-wal·-shm 이 한 벌이다: 첫 설치는 셋 중 하나라도 있으면 멈추고, 안내도 함께 옮기라고 한다
  const dbSet = text.slice(at('db_files_exist() {'), at('db_files_exist() {') + 260);
  assert.ok(dbSet.includes('for ext in "" "-wal" "-shm"; do') && dbSet.includes('as_app test -e "$db$ext" || as_app test -L "$db$ext"'));
  assert.ok(at('if db_files_exist "$db"; then') < at('tar -xzf "$copy"') && !text.includes('if as_app test -e "$db"; then'));
  assert.equal(text.split('있는 것을 모두 함께 (하나만 옮기지 말고) 다른 폴더로 옮긴 뒤').length - 1, 2);
  assert.ok(at('create_first_db "$db" || { ready=0;') > at('mv "$NEW_DIR" "$APP_DIR"') && at('create_first_db "$db" || { ready=0;') < at('[ "$ready" -eq 0 ] || systemctl start "$SERVICE"'));
  assert.ok(at('if [ "$ready" -eq 1 ] && wait_healthy && write_verified "$commit"; then') > at('[ "$ready" -eq 0 ] || systemctl start "$SERVICE"'));
  // 기존 설치의 데이터베이스 파일이 비어 있어도 멈춘다: 처음 상태를 볼 때 한 번, 멈춘 뒤 백업 도구가 열기 전에 한 번
  assert.ok(at('if ! as_app test -f "$db" || ! as_app test -s "$db"; then') < at('tar -xzf "$copy"'));
  assert.ok(at('as_app test -f "$db" && as_app test -s "$db" || die') > mainStopped && at('as_app test -f "$db" && as_app test -s "$db" || die') < at('scripts/backup.mjs'));
  // 데이터베이스 파일 사본은 백업 도구가 데이터베이스를 열기 전에 만든다
  assert.ok(at('as_app cp -- "$db$ext" "$set_tmp/sumbada.db$ext"') < at('scripts/backup.mjs'));
  // 잠금 파일은 root 만 쓰는 폴더 안에 둔다 (누구나 쓸 수 있는 /run/lock 을 쓰지 않는다)
  // 묶음 사본은 새 이름으로 만들고 (있던 파일을 덮어쓰지 않는다), 이 실행이 만든 것만 지운다. 새 코드 폴더도 이 실행이 만들기 시작한 뒤에만 지운다
  assert.ok(text.includes('[ -z "$COPY" ] || rm -f "$COPY"') && !text.includes('bundle.tar.gz'));
  // 사본은 성공했을 때도 지운다 (실패했을 때만 도는 가지보다 앞에 있다)
  assert.ok(at('[ -z "$COPY" ] || rm -f "$COPY"') < at('if [ "$status" -ne 0 ]; then'));
  assert.ok(text.includes('[ "$NEW_MADE" != 1 ] || rm -rf "${NEW_DIR:?}"') && at('NEW_MADE=1') > 0 && at('NEW_MADE=1') < at('mkdir "$NEW_DIR"'));
  assert.ok(text.includes('LOCK_FILE="$BASE_DIR/update.lock"') && text.includes('exec 9>"$LOCK_FILE"') && !text.includes('/run/lock'));
  // 업데이트 직전 사본에는 데이터베이스 파일도 그대로 들어간다 (멈춘 뒤, 최종 이름으로 바꾸기 전)
  assert.ok(at('as_app cp -- "$db$ext" "$set_tmp/sumbada.db$ext"') > mainStopped && at('as_app test -s "$set_tmp/sumbada.db"') < at('as_app mv -T -- "$set_tmp" "$final_dir"'));
  // 켜서 응답을 확인한 코드의 해시를 적고, 다음 실행은 코드 폴더의 코드가 그 해시와 같을 때만 진행한다 (백업을 만들기 전에 본다)
  assert.ok(at('[ "$cur_rev" != "$ok_rev" ]') < at('tar -xzf "$copy"') && text.includes('mv -f "$VERIFIED_FILE.new" "$VERIFIED_FILE"'));
  // 갈아 끼우기 전의 오류 글은 '새 코드는 넣지 않았어요' 라고 말한다 (끊긴 흔적을 되돌린 뒤에도 참인 문장)
  assert.ok(!text.includes('코드 폴더는 바꾸지 않았어요'));
});

test('make-env.sh writes the production settings, no API key, and never overwrites or prints the passwords', () => {
  const text = read('make-env.sh');
  for (const line of ['HOST=127.0.0.1', 'PORT=3000', 'COOKIE_SECURE=1', 'TRUST_PROXY=1', 'DEMO_PHONE_ONLY=1', 'DATA_DIR=', 'UPLOADS_DIR=', 'BACKUPS_DIR=']) assert.ok(text.includes(line), line);
  for (const name of ['ADMIN_OWNER_PASSWORD', 'ADMIN_PUBLISHER_PASSWORD', 'ADMIN_EDITOR_PASSWORD', 'ADMIN_MODERATOR_PASSWORD']) assert.ok(text.includes(`${name}=$(new_password)`), name);
  assert.ok(!text.includes('ANTHROPIC_API_KEY'), 'API 키는 넣지 않아요');
  assert.ok(text.includes('chown "root:$APP_USER" "$tmp"') && text.includes('chmod 640 "$tmp"'), '소유자 root, 그룹 앱 사용자, 권한 640 (앱 사용자는 읽기만)');
  assert.ok(/ln "\$tmp" "\$ENV_FILE"/.test(text), '이미 있으면 실패하는 방식으로 놓는다');
  assert.ok(text.indexOf('set +x') >= 0 && text.indexOf('set +x') < text.indexOf('$(new_password)'), '비밀번호를 만들기 전에 set +x');
  // 비밀번호를 화면에 내는 줄이 없다 (echo 는 파일로 보내는 블록 안에서만 쓴다)
  const outside = text.replace(/\{\n[\s\S]*?\n\} > "\$tmp"/, '');
  assert.ok(!/(echo|printf)[^\n]*(new_password|PASSWORD)/.test(outside), '비밀번호를 출력하는 줄이 있어요');
});

test('setup-server.sh covers the server list: ufw 22/80/443, certbot, auto security updates, key-only ssh, swap, Node checksum', () => {
  const text = read('setup-server.sh');
  const body = code('setup-server.sh');
  // 이미 있는 Nginx 설정이 '우리 파일을 certbot 이 고친 것' 인지는 ssl_certificate 가 든 줄 전체로 판단한다:
  // 그 줄이 모두 '지시문 하나 + 이 도메인의 인증서 파일 경로 하나' 여야 하고 (같은 줄의 둘째 지시문·주석 줄·다른 도메인은 other), 켜는 링크가 이미 그 파일을 가리켜야 한다
  assert.ok(body.includes('ssl_line_re="^[[:space:]]*ssl_certificate(_key)?[[:space:]]+/etc/letsencrypt/live/${DOMAIN//./\\\\.}/(fullchain|privkey)\\\\.pem;[[:space:]]*(#.*)?\\$"'), '줄 전체를 견주는 식');
  // 파일은 사본으로 한 번 읽고, 읽기 오류·NUL 바이트·grep 오류는 other 로 둔다 (오류를 || true 로 지우지 않는다)
  assert.ok(body.includes('if cp -- "$SITE" "$site_seen" 2>/dev/null && LC_ALL=C tr -d \'\\000\' < "$site_seen" | cmp -s - "$site_seen"; then'));
  assert.ok(!/wc -c/.test(body), '바이트 수 출력끼리 견주는 줄은 없어요 (종료 코드로 봐요)');
  assert.ok(body.includes('n="$(LC_ALL=C grep -a -c -E -- "$1" "$2")" || rc=$?') && body.includes('[ "$rc" -le 1 ] || return 1'));
  assert.ok(body.includes(`ssl_total="$(count_lines 'ssl_certificate' "$site_seen")" || ssl_total=""`) && body.includes('ssl_good="$(count_lines "$ssl_line_re" "$site_seen")" || ssl_good=""'));
  assert.ok(body.includes('if [ -n "$ssl_total" ] && [ -n "$ssl_good" ] && [ "$ssl_total" -ge 1 ] && [ "$ssl_total" = "$ssl_good" ]; then site_state="certbot"; fi'));
  assert.ok(!/grep -a 'ssl_certificate' "\$SITE" \|\| true/.test(body));
  // 판단하는 줄들은 사본을 읽은 블록 안에 있다 (cp 확인 뒤, 사본을 지우기 전)
  const seenStart = body.indexOf('if cp -- "$SITE" "$site_seen"');
  const seenEnd = body.indexOf('rm -f "$site_seen"');
  assert.ok(seenStart > 0 && seenStart < body.indexOf('ssl_total="$(count_lines') && body.indexOf('site_state="certbot"; fi') < seenEnd);
  // sshd 의 Match 블록 확인: 읽지 못한 것을 '없음' 으로 보지 않는다
  assert.ok(body.includes(`LC_ALL=C grep -RqiE '^[[:space:]]*Match[[:space:]]' "\${ssh_cfg[@]}" 2>/dev/null || match_rc=$?`) && body.includes('elif [ "$match_rc" -ne 1 ]; then'));
  assert.ok(!body.includes("awk '$1 == \"ssl_certificate\""), '줄의 첫 지시문만 보는 식은 없어요');
  const certbotNeedsLink = body.indexOf('if [ "$site_state" = "certbot" ] && [ "$enabled_state" != "ours" ]; then site_state="other"; fi');
  assert.ok(certbotNeedsLink > 0 && certbotNeedsLink < body.indexOf('if [ "$site_state" = "other" ] || [ "$enabled_state" = "other" ]; then'), '내용이 다른 파일을 새로 켜지 않아요');
  // 건너뛸 때는 node·npm·npx 가 실행할 수 있는 파일로 이어지는지도 본다
  assert.ok(body.includes('read_link "/usr/local/bin/$bin" && [ "$link_value" = "$NODE_DIR/bin/$bin" ] || return 1') && body.includes('read_link -f "$NODE_DIR/bin/$bin" || return 1') && body.includes('case "$link_value" in "$NODE_DIR"/*) ;; *) return 1 ;; esac') && body.includes('[ -f "$link_value" ] && [ -x "$link_value" ] || return 1'), '링크를 끝까지 따라간 곳이 설치 폴더 안');
  // 링크 이름은 $(...) 가 끝의 줄바꿈을 지우지 않게 read_link 로만 읽는다. 표시 파일은 바이트 그대로 견준다.
  assert.ok(body.includes('out="$(readlink "$@" 2>/dev/null && printf x)" || return 1') && body.includes(`[ "\${out%$'\\n'x}" != "$out" ] || return 1`) && body.includes(`link_value="\${out%$'\\n'x}"`));
  assert.equal((body.match(/readlink /g) || []).length, 1, 'readlink 를 부르는 곳은 read_link 하나뿐');
  assert.ok(body.includes(`printf 'v%s %s %s\\n' "$NODE_VERSION" "$NODE_ARCH" "$NODE_SHA256" | cmp -s - "$NODE_MARK" || return 1`) && !body.includes('$(cat "$NODE_MARK")'));
  // 그룹 sumbada 에 다른 사용자가 있으면 멈춘다 (.env 를 그 그룹이 읽는다): setup-server.sh 와, .env 를 만들기 전의 make-env.sh 둘 다
  for (const name of ['setup-server.sh', 'make-env.sh']) {
    const src = code(name);
    const check = src.indexOf(`group_primary="$(getent passwd | awk -F: -v g="$app_gid" -v u="$APP_USER" '$4 == g && $1 != u { printf "%s ", $1 }')"`);
    assert.ok(check > 0 && src.includes('[ -n "$app_gid" ] && [ "$(id -g "$APP_USER")" = "$app_gid" ] || die') && src.includes('if [ -n "$group_members" ] || [ -n "$group_primary" ]; then'), `${name}: 그룹 확인`);
    assert.ok(src.includes(`group_members="$(getent group | awk -F: -v g="$app_gid" -v u="$APP_USER" '$3 == g { n = split($4, m, ","); for (i = 1; i <= n; i++) if (m[i] != u) printf "%s ", m[i] }')"`), `${name}: 그룹 번호로 구성원을 본다`);
    // 확인은 비밀번호를 만들기 전 (make-env.sh), 데이터 폴더를 만들기 전 (setup-server.sh) 에 있다
    const before = name === 'make-env.sh' ? '} > "$tmp"' : 'install -d -m 755 -o root -g root "$BASE_DIR"';
    assert.ok(src.indexOf(before) > 0 && check < src.indexOf(before), `${name}: 확인이 먼저`);
  }

  // 이미 있는 Nginx 설정 파일은 이 스크립트가 쓰는 내용과 글자 그대로 같을 때만 '우리가 쓴 그대로' 다. 다른 파일은 덮어쓰지 않는다 (없을 때만 새로 쓴다)
  assert.ok(body.includes('if [ ! -e "$SITE" ] && [ ! -L "$SITE" ]; then') && body.includes('if cmp -s "$site_new" "$SITE"; then'));
  assert.ok(!/>\s*"\$SITE"/.test(body), '설정 파일에 바로 덮어쓰는 줄이 없어요');
  // Nginx 는 이 스크립트가 만든 파일만 다룬다: 두 경로를 먼저 판단하고, 하나라도 다른 모양이면 아무것도 바꾸지 않는다.
  // 켜는 링크는 없을 때만 만들고 (-f 로 바꿔치지 않는다), 기본 사이트는 지우지 않는다.
  const judged = body.indexOf('if [ "$site_state" = "other" ] || [ "$enabled_state" = "other" ]; then');
  const firstChange = Math.min(...['install -m 644 "$site_new" "$SITE"', 'ln -s "$SITE" "$ENABLED"', 'systemctl reload nginx'].map((x) => body.indexOf(x)));
  const oursAt = body.indexOf('enabled_state="ours"');
  assert.ok(judged > 0 && oursAt > 0 && oursAt < judged && judged < firstChange);
  assert.ok(body.includes('[ "$site_state" != "new" ] || install -m 644 "$site_new" "$SITE"'), '설정 파일은 없을 때만 만들어요');
  // 스크립트가 만들지 않은 스왑 파일·계정은 켜거나 쓰지 않는다
  assert.ok(body.includes('swap_on="$(swapon --show --noheadings)" || die'), '스왑 상태를 읽지 못하면 멈춰요');
  const swapStart = body.indexOf('if [ -n "$swap_on" ]; then');
  const swapElif = body.indexOf('elif [ -e /swapfile ] || [ -L /swapfile ]; then');
  const swapElse = body.indexOf('else', swapElif);
  assert.ok(swapStart > 0 && swapStart < swapElif && swapElif < swapElse);
  assert.ok(!/swapon \/swapfile|mkswap|fallocate|fstab/.test(body.slice(swapStart, swapElse)), '켜진 스왑이 있거나 /swapfile 이 이미 있는 가지에서는 스왑 파일을 만들거나 켜지 않아요');
  assert.ok(body.indexOf('swapon /swapfile') > swapElse && body.slice(swapElif, swapElse).includes('pending "스왑:'));
  assert.ok(body.includes('[ "$app_shell" = "/usr/sbin/nologin" ] || die') && body.includes('if getent group "$APP_USER" >/dev/null 2>&1; then die'));
  assert.ok(body.includes('systemctl enable nginx >/dev/null 2>&1 || pending') && body.includes('if [[ "$DOMAIN" =~ ^[0-9.]+$ ]]; then die'));
  assert.ok(body.includes('[ "$enabled_state" != "new" ] || ln -s "$SITE" "$ENABLED"') && body.includes('elif [ -L "$ENABLED" ] && read_link "$ENABLED" && [ "$link_value" = "$SITE" ]; then'));
  assert.ok(!body.includes('ln -sfn "$SITE"') && !body.includes('sites-enabled/default'), '켜는 링크를 바꿔치거나 기본 사이트를 지우는 줄이 없어요');
  // 인증서를 방금 받았든 전부터 있었든, 이 서버의 443 에 그 도메인 이름으로 HTTPS 연결이 되는지 같은 방법으로 확인한다
  assert.ok(body.includes(`curl -q -sS --noproxy '*' -o /dev/null -m 10 --resolve "\${DOMAIN}:443:127.0.0.1" "https://\${DOMAIN}/"`) && body.indexOf('--resolve "${DOMAIN}:443:127.0.0.1"') > body.indexOf('certbot --nginx'));
  assert.ok(!body.includes('HTTPS 설정이 이미 있어서'));
  // /usr/local/bin 에 이 스크립트가 만들지 않은 node·npm·npx 가 있으면 바꾸지 않고 멈춘다 (받기 전에 본다)
  const nodeGuard = body.indexOf('for node_path in /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx "$NODE_DIR" "$NODE_MARK"; do');
  assert.ok(nodeGuard > body.indexOf('if node_installed_by_us; then') && nodeGuard < body.indexOf('curl -fsSL --retry 3'));
  // Node 절에는 이미 있는 것을 지우거나 바꿔치는 줄이 없다 (임시 폴더만 지운다)
  assert.ok(!body.includes('rm -rf "$NODE_DIR"') && !body.includes('ln -sfn') && body.includes('ln -s "$NODE_DIR/bin/$bin" "/usr/local/bin/$bin"'));
  // 자동 보안 업데이트 설정은 배포판의 파일이 아니라 이 스크립트의 파일에 적는다
  assert.ok(body.includes('cat > /etc/apt/apt.conf.d/99sumbada-auto-upgrades') && !body.includes('cat > /etc/apt/apt.conf.d/20auto-upgrades'));
  // sshd -T 가 정상으로 끝났을 때만 그 출력으로 방화벽을 다시 만든다
  assert.ok(body.includes('if sshd_effective="$(sshd -T 2>/dev/null)"; then') && body.includes('$1=="listenaddress"{n=split($2, a, ":"); print a[n]}') && !body.includes(`sshd -T 2>/dev/null | awk '$1=="port"`));
  // SSH 포트를 읽지 못하면 22 로 짐작하지 않고 방화벽 규칙을 건드리지 않는다
  assert.ok(!body.includes('ssh_ports="22"') && body.indexOf("grep -qvxE '[0-9]{1,5}' <<<\"$ssh_ports\"") < body.indexOf('ufw --force reset'));
  for (const needle of ['ufw allow 80/tcp', 'ufw allow 443/tcp', 'ufw allow "${p}/tcp"', 'certbot --nginx --non-interactive', 'certbot.timer', 'unattended-upgrades', 'PasswordAuthentication no', 'sshd -t', 'swapon', 'sha256sum -c', 'nginx -t']) {
    assert.ok(text.includes(needle), needle);
  }
  assert.ok(text.indexOf('ufw --force reset') < text.indexOf('ufw allow "${p}/tcp"') && text.indexOf('ufw allow "${p}/tcp"') < text.indexOf('ufw --force enable'), '규칙을 처음부터 만들고, SSH 를 먼저 허용한 뒤 방화벽을 켠다');
  assert.ok(text.includes('00-sumbada.conf'), 'SSH 설정 파일 이름은 00 으로 시작');
  // certbot 이 실패해도 보안 설정(자동 업데이트·SSH)이 먼저 끝나 있게 certbot 은 맨 뒤
  assert.ok(text.indexOf('certbot --nginx') > text.indexOf('00-sumbada.conf') && text.indexOf('certbot --nginx') > text.indexOf('99sumbada-auto-upgrades'), 'certbot 이 맨 뒤');
  assert.ok(!/ssh-rsa|ssh-ed25519|BEGIN [A-Z ]*PRIVATE KEY/.test(text), '키 내용이 없어요');
  // 인자는 도메인 하나. 메일을 받지 않고 certbot 에도 넘기지 않는다
  assert.ok(body.includes('[ "$#" -eq 1 ]') && !/EMAIL/.test(body) && !/certbot[^\n]* -m /.test(body), '메일 인자·-m 이 없어요');
  assert.ok(body.includes('--register-unsafely-without-email') && body.includes('--agree-tos'));
  // 끝나지 않은 일은 한꺼번에 보여 주고 0 이 아닌 코드로 끝낸다
  assert.ok(body.includes('PENDING') && /끝나지 않은 일 %d건/.test(body) && body.lastIndexOf('die "위 일을') > body.indexOf('끝나지 않은 일'));
  for (const kind of ['방화벽', 'SSH', '자동 보안 업데이트', '인증서 갱신 예행연습', '인증서:']) assert.ok(body.includes(kind), kind);
  // 이미 있는 node 는 실행하지 않고, 설치 표시 파일과 링크로만 판단한다
  assert.ok(!/node -v/.test(body), '있는 node 를 실행하지 않아요');
  assert.ok(body.includes('.sumbada-installed') && body.includes('read_link'));
  // 앱 사용자 폴더가 링크면 멈춘다
  assert.ok(body.includes('ensure_app_dir') && body.includes('[ ! -L "$d" ]'));
  assert.ok(body.includes('install -d -m 750 -o root -g "$APP_USER" "$DATA_ROOT"'), '데이터 윗폴더는 root 소유');
  // 방화벽이 켜졌는지는 줄 전체로 견준다 ('inactive' 를 'active' 로 읽지 않게)
  assert.ok(body.includes("grep -qx 'Status: active'") && !/grep -q 'active'/.test(body));
  assert.ok(!body.includes('Ubuntu 에서만 돌려 봤어요'));
});

test('sumbada.service: dedicated user, restart on exit, env file, start at boot, basic lockdown', () => {
  const text = read('sumbada.service');
  for (const line of ['User=sumbada', 'Restart=always', 'RestartSec=', 'EnvironmentFile=/opt/sumbada/.env', 'WorkingDirectory=/opt/sumbada/app', 'Environment=NODE_ENV=production',
    'ExecStart=/usr/bin/env HOST=127.0.0.1 PORT=3000 DATA_DIR=/var/lib/sumbada/data UPLOADS_DIR=/var/lib/sumbada/uploads BACKUPS_DIR=/var/lib/sumbada/backups /usr/local/bin/node server/index.js', 'NoNewPrivileges=true', 'PrivateTmp=true', 'ProtectSystem=full', 'WantedBy=multi-user.target']) assert.ok(text.includes(line), line);
  // 데이터베이스 파일이 없거나 비어 있으면 켜지 않는다 (앱이 빈 데이터베이스를 새로 만들지 않게). 조건 없이, ExecStart 보다 앞에 있다
  assert.deepEqual(text.split(/\r?\n/).filter((l) => l.startsWith('ExecStartPre=')), ['ExecStartPre=/usr/bin/test -s /var/lib/sumbada/data/sumbada.db']);
  assert.ok(text.indexOf('ExecStartPre=') < text.indexOf('ExecStart=/usr/bin/env'));
});

test('nginx-sumbada.conf: proxies to 127.0.0.1:3000 with the forwarded headers, 10m uploads and a larger limit only for the backup restore address', () => {
  const text = code('nginx-sumbada.conf');
  for (const line of ['proxy_pass http://127.0.0.1:3000;', 'proxy_set_header Host $host;', 'proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
    'proxy_set_header X-Forwarded-Proto $scheme;', 'client_max_body_size 10m;', 'server_name __SERVER_NAME__;']) assert.ok(text.includes(line), line);
  assert.match(text, /location = \/api\/admin\/backup\/restore \{[^}]*client_max_body_size 210m;[^}]*proxy_pass http:\/\/127\.0\.0\.1:3000;/);
  // location 안의 proxy_set_header 는 위 단계 값을 덮어쓰므로 location 안에는 두지 않는다
  for (const block of text.match(/location [^{]*\{[^}]*\}/g)) assert.ok(!block.includes('proxy_set_header'), block);
});

test('deploy/ files hold no real address, mail, key or password value', () => {
  for (const f of [...SCRIPTS, 'sumbada.service', 'nginx-sumbada.conf', 'check-live.mjs', 'restore-check.mjs']) {
    const text = read(f);
    assert.ok(!/[A-Za-z]:[\\/]Users/.test(text), `${f}: PC 경로`);
    assert.ok(!/[\w.+-]+@[\w-]+\.[\w.]+/.test(text), `${f}: 메일 주소 모양`);
    assert.ok(!/cloudapp\.azure\.com/.test(text), `${f}: 실제 서버 주소`);
    assert.ok(!/PASSWORD=[A-Za-z0-9]{10,}/.test(text), `${f}: 비밀번호 값`);
  }
});

test('.gitattributes keeps deploy/ files on LF line endings (git archive on a CRLF-converting PC would otherwise break the shell scripts)', () => {
  const text = readFileSync(join(fileURLToPath(new URL('../', import.meta.url)), '.gitattributes'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(text.split('\n').includes('deploy/* text eol=lf'), 'deploy/* text eol=lf 줄이 없어요');
});

test('setup-server.sh header: running it agrees to the Let\'s Encrypt terms, and it takes no mail address', () => {
  const head = read('setup-server.sh').split('\n').slice(0, 30).join('\n');
  assert.ok(head.includes('이용 약관에 동의한다'), '머리 주석에 약관 동의 안내');
  assert.ok(head.includes('메일 주소는 받지 않는다'), '머리 주석에 메일을 받지 않는다는 안내');
  assert.ok(!head.includes('메일 주소가 Let'), '메일이 Let\'s Encrypt 로 전달된다는 옛 문장이 없어요');
});
