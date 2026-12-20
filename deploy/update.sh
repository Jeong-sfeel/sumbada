#!/usr/bin/env bash
# 서버의 썸바다 코드를 확인받은 커밋 묶음으로 갈아 끼운다. 서버에서 root 로 돌린다.
#
# 실행: sudo bash deploy/update.sh <묶음 파일(.tar.gz)> <기대 sha256> <커밋 해시(40자)>
#
# 묶음은 이 PC 에서 `git archive --format=tar.gz <커밋 해시>` 로 만들어 서버로 올린 파일이다.
# 이 스크립트는 `git pull` 처럼 최신을 받아 오지 않는다. 인자로 받은 묶음만 쓴다.
#
# 순서:
#   1. 묶음을 root 만 쓸 수 있는 폴더(/opt/sumbada/incoming)에 복사한다. 이 사본의 sha256 과 사본 안의 커밋 해시를 인자와 대조하고
#      (다르면 아무것도 바꾸지 않고 끝낸다), 끝까지 이 사본만 쓴다.
#   2. 새 폴더에 풀고 `npm ci --omit=dev` (여기까지 서비스를 건드리지 않는다. 지난 실행이 끊긴 흔적을 되돌린 경우만 그 전에 멈춘다)
#   3. 서비스를 멈추고 멈춘 것을 확인한다 (상태가 inactive·failed 이고 주 프로세스가 없을 때만 '멈춤'. 확인하지 못하면 폴더를 옮기지 않는다.
#      지난 실행이 갈아 끼우다 끊긴 흔적을 되돌릴 때도 같다)
#   4. (이미 설치된 서버만) 데이터베이스 파일 사본, 데이터 백업(JSON), 업로드 폴더 묶음(tar)을 앱 사용자 권한으로 한 폴더에 만든다
#      (셋 다 만들어졌을 때만 남는다). JSON 백업은 `npm run backup` 과 같은 것이라 자동 백업 폴더에도 한 개 늘고, 자동 백업의 순환(자동 백업 가운데 최근 14개)을 따른다.
#      이 사본은 이 스크립트가 지우지 않는다 (디스크가 모자라면 오래된 폴더를 사람이 지운다).
#      실패하면 서비스를 다시 켜고 끝낸다
#   5. 코드 폴더를 갈아 끼운다 (이전 코드는 app.prev 로 한 벌 남긴다)
#   6. (첫 설치만) 빈 데이터베이스 파일을 만든다. 서비스를 켜고, 그 주 프로세스가 3000번 포트를 듣고 http://127.0.0.1:3000/ 이 200 을 주면
#      그 커밋 해시를 /opt/sumbada/verified-commit 에 적는다. 여기까지가 성공이다 → 하나라도 실패하면 새 코드를 멈추고, 멈춘 것을 확인한 뒤 이전 코드로 되돌리고
#      0 이 아닌 코드로 끝낸다. 멈춘 것을 확인하지 못하면 되돌리지 않고 (코드 폴더에 새 코드가 남는다) 0 이 아닌 코드로 끝낸다
#
# 되돌려도 데이터베이스는 되돌아가지 않는다 (코드만 되돌린다). 데이터를 되돌리려면 4번에서 남긴 사본을 사람이 쓴다
# (데이터베이스 파일 사본은 모든 표가 든 그대로이고, JSON 백업에는 관리자 계정·감사 기록·로그인 상태가 들어 있지 않다).
# 데이터베이스 파일 사본을 제자리에 넣을 때는 서비스를 멈춘 뒤, 데이터 폴더의 sumbada.db·sumbada.db-wal·sumbada.db-shm 을 모두 다른 폴더로 옮기고
# 사본 폴더의 그 이름 파일을 있는 대로 모두, 앱 사용자 권한으로 (예: sudo -u sumbada cp) 넣는다 (본파일만 바꾸면 남아 있던 -wal 의 내용이 섞인다).
# 다음 실행은 코드 폴더의 코드가 /opt/sumbada/verified-commit 의 해시와 같을 때만 진행한다 (확인이 끝나지 않은 코드로 백업을 만들거나, 확인된 이전 코드를 지우지 않게).
# '첫 설치' 는 코드 폴더(app)도 이전 코드(app.prev)도 없을 때만이다. 코드 폴더가 있는데 데이터베이스 파일이 없거나 비어 있으면 멈춘다.
# 서비스는 데이터베이스 파일이 없거나 비어 있으면 켜지지 않는다 (유닛 파일의 ExecStartPre). 첫 설치의 데이터베이스 파일은 이 스크립트가 서비스를 켜기 전에 만든다.
# 코드 폴더가 없는데 데이터베이스 파일(본파일·-wal·-shm 중 하나라도)이 있어도 멈춘다 (백업을 만들 코드가 없다).
# 첫 설치는 /opt/sumbada/.env 에 DEMO_PHONE_ONLY=1 줄이 있어야 한다 (새 데이터베이스는 데모 인증으로 시작한다).
# /opt/sumbada/.env 는 단순한 모양만 받는다: 빈 줄, '#' 로 시작하는 줄, '이름=값' (줄 앞 공백·따옴표·공백 없음, 같은 이름은 한 번만).
# 다른 모양의 줄이 하나라도 있으면 아무것도 바꾸지 않고 멈춘다 (이 스크립트·systemd·앱이 같은 줄을 서로 다르게 읽는 일이 없게).
# 데이터 폴더 세 곳은 이 서버 배치(/var/lib/sumbada/{data,uploads,backups})다. 서비스는 유닛 파일(sumbada.service)의 ExecStart 에 적힌
# 그 고정 값으로 켜진다 (.env 의 같은 이름은 서비스에 쓰이지 않는다). 설치된 유닛 파일의 ExecStartPre·ExecStart 줄이 이 배치와 다르거나, /opt/sumbada/.env 의
# 값(손으로 돌리는 도구가 읽는다)이 다르거나, 지금 돌고 있는 서비스가 다른 경로로 켜져 있으면 아무것도 바꾸지 않고 멈춘다.
# 앱 사용자가 쓸 수 있는 폴더 안의 파일을 읽거나 쓰는 일은 모두 앱 사용자 권한(runuser)으로 한다 (root 가 그 안의 경로를 따라가지 않는다).
set -euo pipefail
set +x   # 실행 추적(bash -x)이 켜져 있어도 /opt/sumbada/.env 에서 읽은 것이 추적 출력에 나오지 않게, 맨 앞에서 끈다

# ---- 폴더 (setup-server.sh·make-env.sh·sumbada.service 와 같아야 한다) ----
APP_USER="sumbada"
SERVICE="sumbada"
BASE_DIR="/opt/sumbada"
APP_DIR="$BASE_DIR/app"
NEW_DIR="$BASE_DIR/app.new"
PREV_DIR="$BASE_DIR/app.prev"
FAILED_DIR="$BASE_DIR/app.failed"
INCOMING="$BASE_DIR/incoming"            # root 만 쓰는 폴더 (700): 묶음 사본과 백업 경고 로그
ENV_FILE="$BASE_DIR/.env"
VERIFIED_FILE="$BASE_DIR/verified-commit"   # 켜서 응답을 확인한 코드의 커밋 해시 (한 줄)
LOCK_FILE="$BASE_DIR/update.lock"           # root 만 쓰는 폴더 안의 잠금 파일
DATA_ROOT="/var/lib/sumbada"
PRE_UPDATE_DIR="$DATA_ROOT/pre-update"   # 업데이트 직전 사본. 한 벌이 폴더 하나(<시각>/sumbada.db + backup.json + uploads.tar.gz). 이 스크립트는 다 만든 사본을 지우지 않는다
NODE_BIN="/usr/local/bin/node"
HEALTH_PORT=3000
HEALTH_URL="http://127.0.0.1:$HEALTH_PORT/"
HEALTH_TRIES=30   # 1초 간격

# 실패로 끝날 때 cleanup 이 하는 일을 정하는 표시
RESUME_ON_EXIT=0   # 1: 이 스크립트가 멈춘 서비스를 (이전 코드로) 다시 켠다
HALF_SWAPPED=0     # 1: app 을 app.prev 로 옮겼지만 새 코드를 아직 못 놓았다 → app.prev 를 되돌려 놓는다
COPY=""            # 이 실행이 만든 묶음 사본 (mktemp 로 만든 새 이름의 파일). cleanup 이 지운다
NEW_MADE=0         # 1: 이 실행이 새 코드 폴더(app.new)를 만들기 시작했다. 실패하면 cleanup 이 지운다
set_tmp=""    # 만들고 있는 업데이트 직전 사본 폴더 (.tmp-<시각>). 실패하면 cleanup 이 지운다
set_dir=""    # 다 만든 업데이트 직전 사본 폴더 (<시각>)

die() { printf '오류: %s\n' "$*" >&2; exit 1; }
say() { printf '\n==> %s\n' "$*"; }
as_app() { runuser -u "$APP_USER" -- "$@"; }

cleanup() {
  local status=$?
  # 이 실행이 만든 묶음 사본만 지운다
  [ -z "$COPY" ] || rm -f "$COPY" 2>/dev/null || true
  if [ "$status" -ne 0 ]; then
    [ "$NEW_MADE" != 1 ] || rm -rf "${NEW_DIR:?}" 2>/dev/null || true
    # 만들다 만 업데이트 직전 사본은 남기지 않는다 (앱 사용자 권한으로 지운다)
    [ -z "$set_tmp" ] || as_app rm -rf -- "$set_tmp" 2>/dev/null || true
    if [ "$HALF_SWAPPED" = 1 ] && [ ! -e "$APP_DIR" ] && [ -d "$PREV_DIR" ]; then
      mv "$PREV_DIR" "$APP_DIR" && echo "갈아 끼우다 멈춰서 이전 코드를 제자리에 돌려놓았어요." >&2
    fi
    if [ "$RESUME_ON_EXIT" = 1 ]; then
      echo "서비스를 이전 코드로 다시 켜요." >&2
      systemctl start "$SERVICE" || echo "서비스를 다시 켜지 못했어요. 바로 확인해 주세요 (journalctl -u $SERVICE -n 50)." >&2
    fi
  fi
}

# .env 는 세 곳이 따로 읽는다: 이 스크립트(grep), systemd(EnvironmentFile), 앱과 손으로 돌리는 도구(Node 의 parseEnv).
# 세 곳이 같은 값으로 읽는 단순한 모양만 받는다: 빈 줄, '#' 로 시작하는 줄, '이름=값' (줄 맨 앞에서 이름이 시작하고, 값은 영문·숫자와 _ . / : = - 만).
# 같은 이름은 한 번만. CR·역슬래시·NUL 이 하나라도 있으면 받지 않는다. 틀린 곳은 줄 번호나 이름만 낸다 (값은 출력하지 않는다).
require_env_format() {
  local tail="$1" bad dup   # tail: 오류 글 끝에 붙일, 그 시점에 참인 문장
  # 바이트 그대로 견준다 (CR·역슬래시·NUL 을 지운 것과 원본이 같아야 한다)
  if ! LC_ALL=C tr -d '\000\r\\' < "$ENV_FILE" | cmp -s - "$ENV_FILE"; then
    die "$ENV_FILE 을 읽지 못했거나, 그 안에 CR(윈도우 줄 끝)·역슬래시·NUL 문자가 있어요. 이 스크립트는 그런 설정 파일을 받지 않아요. $tail"
  fi
  # 값은 변수에 담지 않는다: sed 로 줄 번호만, 이름만 뽑는다. sed·sort·uniq 가운데 하나라도 0 이 아닌 코드로 끝나면 통과시키지 않고 멈춘다 (pipefail).
  bad="$(LC_ALL=C sed -n -E '\,^(#.*|[A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_./:=-]*)?$,!=' "$ENV_FILE")" || die "$ENV_FILE 의 줄 모양을 확인하지 못했어요 (읽는 명령이 실패했어요). $tail"
  bad="${bad//$'\n'/ }"
  [ -z "$bad" ] || die "$ENV_FILE 에 이 스크립트가 받지 않는 모양의 줄이 있어요 (줄 번호: $bad). 받는 모양: 빈 줄, # 로 시작하는 줄, 이름=값 (줄 앞 공백·따옴표·공백 없이). $tail"
  dup="$(LC_ALL=C sed -n -E 's/^([A-Za-z_][A-Za-z0-9_]*)=.*$/\1/p' "$ENV_FILE" | LC_ALL=C sort | uniq -d)" || die "$ENV_FILE 에 같은 이름이 두 번 있는지 확인하지 못했어요 (읽는 명령이 실패했어요). $tail"
  dup="${dup//$'\n'/ }"
  [ -z "$dup" ] || die "$ENV_FILE 에 같은 이름이 두 번 이상 있어요 ($dup). 한 번만 남겨 주세요. $tail"
}

# .env 의 이름 하나가 이 서버 배치의 경로와 같은지 본다. 파일을 source 하지 않고 그 이름의 줄만 읽는다 (require_env_format 뒤라 그 이름의 줄은 많아야 하나다). 다르거나 없으면 멈춘다.
require_env_path() {
  local name="$1" expected="$2" line
  line="$(LC_ALL=C grep -a -E "^${name}=" "$ENV_FILE" | tail -n 1 || true)"
  [ -n "$line" ] || die "$ENV_FILE 에 $name 줄이 없어요. 아무것도 바꾸지 않았어요."
  [ "${line#*=}" = "$expected" ] || die "$ENV_FILE 의 $name 이 이 서버 배치($expected)와 달라요. 아무것도 바꾸지 않았어요."
}

# 지금 돌고 있는 서비스가 실제로 쓰는 경로(프로세스가 켜질 때 받은 값)도 같은지 본다. 서비스가 켜진 뒤 .env 가 바뀌었을 수 있다. 값은 출력하지 않는다.
require_running_path() {
  local pid="$1" name="$2" expected="$3" actual
  actual="$(tr '\0' '\n' < "/proc/$pid/environ" | LC_ALL=C grep -a -E "^${name}=" | tail -n 1 || true)"
  [ "${actual#*=}" = "$expected" ] && [ -n "$actual" ] || die "지금 돌고 있는 서비스의 $name 이 이 서버 배치($expected)와 달라요 (서비스가 켜진 뒤 설정이 바뀌었을 수 있어요). 아무것도 바꾸지 않았어요."
}

# 확인 기록을 쓴다: 임시 이름에 쓴 뒤 이름을 바꿔서, 쓰다 만 파일이 남지 않게 한다. 실패하면 거짓
write_verified() {
  printf '%s\n' "$1" > "$VERIFIED_FILE.new" 2>/dev/null && mv -f "$VERIFIED_FILE.new" "$VERIFIED_FILE" 2>/dev/null && [ "$(head -n 1 "$VERIFIED_FILE" 2>/dev/null)" = "$1" ]
}

# 서비스가 멈췄는지: 상태가 inactive 또는 failed 이고 주 프로세스가 없을 때만 '멈춤' 이다. 상태를 읽지 못하면 멈춘 것으로 보지 않는다.
service_stopped() {
  local state pid
  state="$(systemctl show -p ActiveState --value "$SERVICE" 2>/dev/null)" || return 1
  pid="$(systemctl show -p MainPID --value "$SERVICE" 2>/dev/null)" || return 1
  { [ "$state" = "inactive" ] || [ "$state" = "failed" ]; } && [ "$pid" = "0" ]
}

# 서비스가 멈출 때까지 최대 20초 기다린다
wait_stopped() {
  local i
  for ((i = 1; i <= 20; i++)); do
    if service_stopped; then return 0; fi
    sleep 1
  done
  return 1
}

# HEALTH_PORT 를 듣는 줄이 하나 이상 있고, 그 줄들에 보이는 프로세스 번호가 모두 이 pid 인지 본다 (듣는 것이 없거나, 번호가 안 보이는 줄이 있거나,
# 다른 번호가 하나라도 있거나, ss 가 실패하면 거짓). 다른 프로그램이 그 포트에서 200 을 주는 것을 새 코드의 응답으로 보지 않으려는 것이다.
port_owner_is() {
  local pid="$1"
  LC_ALL=C ss -H -ltnp 2>/dev/null | awk -v port=":$HEALTH_PORT" -v want="$pid" '
    { n = length($4) - length(port); if (n < 0 || substr($4, n + 1) != port) next
      seen = 1; rest = $0; found = 0
      while (match(rest, /pid=[0-9]+/)) {
        if (substr(rest, RSTART + 4, RLENGTH - 4) != want "") bad = 1
        found = 1; rest = substr(rest, RSTART + RLENGTH)
      }
      if (!found) bad = 1 }
    END { exit (seen && !bad) ? 0 : 1 }'
}

# 데이터베이스는 파일 셋이 한 벌이다 (본파일, -wal, -shm. WAL 방식이라 저장이 확정된 변경이 -wal 에만 있을 수 있다). 셋 중 하나라도 있으면 참
db_files_exist() {
  local db="$1" ext
  for ext in "" "-wal" "-shm"; do
    if as_app test -e "$db$ext" || as_app test -L "$db$ext"; then return 0; fi
  done
  return 1
}

# 첫 설치에서만 쓴다: 코드 폴더의 코드로 빈 데이터베이스 파일을 앱 사용자 권한으로 만든다 (표만 있고 줄은 없다. 관리자 계정 같은 첫 데이터는
# 서비스가 켜지면서 넣는다). 서비스는 데이터베이스 파일이 없으면 켜지지 않으므로 (유닛 파일의 ExecStartPre) 켜기 전에 만든다. 이미 있으면 거짓
create_first_db() {
  local db="$1"
  ! db_files_exist "$db" || return 1
  ( cd "$APP_DIR" && as_app "$NODE_BIN" --input-type=module -e 'import { openDb } from "./server/db.js"; openDb(process.argv[1]).close();' "$db" ) || return 1
  as_app test -s "$db"
}

# 서비스가 켜져 있고, 그 주 프로세스가 HEALTH_PORT 를 듣고 있고, HEALTH_URL 이 200 을 줄 때까지 1초 간격으로 기다린다.
# 응답을 받은 뒤에도 주 프로세스가 같은 것일 때만 성공이다. curl 은 설정 파일(-q)과 프록시(--noproxy)를 쓰지 않고 그 주소에 직접 붙는다.
wait_healthy() {
  local i pid
  for ((i = 1; i <= HEALTH_TRIES; i++)); do
    pid="$(systemctl show -p MainPID --value "$SERVICE" 2>/dev/null || true)"
    if [[ "$pid" =~ ^[1-9][0-9]*$ ]] && systemctl is-active --quiet "$SERVICE" && port_owner_is "$pid" \
      && [ "$(curl -q -s --noproxy '*' -o /dev/null -m 3 -w '%{http_code}' "$HEALTH_URL" || true)" = "200" ] \
      && [ "$(systemctl show -p MainPID --value "$SERVICE" 2>/dev/null || true)" = "$pid" ] && port_owner_is "$pid"; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# 이 파일이 갈아 끼우는 폴더 안에 있어도 끝까지 읽을 수 있게, 모든 일을 함수 하나에 넣고 마지막에 한 번 부른다.
main() {
  export PATH="/usr/local/bin:$PATH"

  # ---- 인자·준비 상태 확인 (아무것도 바꾸기 전에) ----
  [ "$(id -u)" -eq 0 ] || die "root 로 실행해 주세요 (sudo bash deploy/update.sh <묶음> <sha256> <커밋해시>)"
  [ "$#" -eq 3 ] || die "사용법: sudo bash deploy/update.sh <묶음 파일> <기대 sha256> <커밋 해시(40자)>"
  local bundle="$1" expected commit
  expected="$(printf '%s' "$2" | tr 'A-F' 'a-f')"
  commit="$(printf '%s' "$3" | tr 'A-F' 'a-f')"
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || die "sha256 은 16진수 64자예요"
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || die "커밋 해시는 16진수 40자예요 (git rev-parse <커밋> 의 값)"
  [ -f "$bundle" ] || die "묶음 파일이 없어요: $bundle"
  id -u "$APP_USER" >/dev/null 2>&1 || die "'$APP_USER' 사용자가 없어요. 먼저 deploy/setup-server.sh 를 돌려 주세요."
  [ -x "$NODE_BIN" ] || die "$NODE_BIN 이 없어요. 먼저 deploy/setup-server.sh 를 돌려 주세요."
  command -v ss >/dev/null || die "ss 명령이 없어요 (iproute2 패키지). deploy/setup-server.sh 를 다시 돌려 주세요. 아무것도 바꾸지 않았어요."
  [ -f "/etc/systemd/system/$SERVICE.service" ] || die "$SERVICE 서비스가 등록되지 않았어요. 먼저 deploy/setup-server.sh 를 돌려 주세요."
  [ -f "$ENV_FILE" ] || die "$ENV_FILE 가 없어요. 먼저 deploy/make-env.sh 를 돌려 주세요 (없으면 서버가 켜지지 않아요)."

  # 데이터 폴더 세 곳은 이 서버 배치의 고정 경로다. 서비스는 유닛 파일의 ExecStart 에 적힌 이 값으로 켜진다 (.env 를 읽어 정하지 않는다).
  local data_dir="$DATA_ROOT/data" uploads_dir="$DATA_ROOT/uploads" backups_dir="$DATA_ROOT/backups"
  # 설치된 유닛 파일에서 ExecStart 로 시작하는 줄(ExecStartPre 포함)은 아래 두 줄뿐이어야 한다 (주석으로 막은 줄·덧붙인 줄·빠진 줄이 있으면 다르다).
  # 첫 줄은 데이터베이스 파일이 없거나 비어 있으면 서비스를 켜지 않는 시작 전 검사다.
  local unit_want unit_have
  unit_want="$(printf '%s\n%s' "ExecStartPre=/usr/bin/test -s $data_dir/sumbada.db" \
    "ExecStart=/usr/bin/env HOST=127.0.0.1 PORT=3000 DATA_DIR=$data_dir UPLOADS_DIR=$uploads_dir BACKUPS_DIR=$backups_dir $NODE_BIN server/index.js")"
  unit_have="$(LC_ALL=C grep -E '^[[:space:]]*ExecStart' "/etc/systemd/system/$SERVICE.service" || true)"
  [ "$unit_have" = "$unit_want" ] \
    || die "설치된 $SERVICE 서비스 파일의 ExecStartPre·ExecStart 줄이 이 서버 배치와 달라요. deploy/setup-server.sh 를 다시 돌려 주세요. 아무것도 바꾸지 않았어요."
  # .env 의 같은 이름 세 줄은 손으로 돌리는 도구(npm run backup, restore-check)가 읽는다. 그 값도 이 배치와 같아야 한다.
  require_env_format "아무것도 바꾸지 않았어요."
  require_env_path DATA_DIR "$data_dir"
  require_env_path UPLOADS_DIR "$uploads_dir"
  require_env_path BACKUPS_DIR "$backups_dir"
  local db="$data_dir/sumbada.db"

  # 두 번 동시에 돌지 않게 한다
  exec 9>"$LOCK_FILE"
  flock -n 9 || die "다른 update.sh 가 돌고 있어요."
  trap cleanup EXIT

  # 서비스가 돌고 있으면, 그 프로세스가 쓰는 경로도 같은지 본다
  local run_pid
  run_pid="$(systemctl show -p MainPID --value "$SERVICE" 2>/dev/null)" || die "서비스 상태를 읽지 못했어요. 아무것도 바꾸지 않았어요."
  [[ "$run_pid" =~ ^[0-9]+$ ]] || die "서비스 상태를 읽지 못했어요. 아무것도 바꾸지 않았어요."
  if [ "$run_pid" != "0" ]; then
    require_running_path "$run_pid" DATA_DIR "$data_dir"
    require_running_path "$run_pid" UPLOADS_DIR "$uploads_dir"
    require_running_path "$run_pid" BACKUPS_DIR "$backups_dir"
  fi

  # ---- 1. 묶음 사본 (root 만 쓰는 폴더) 과 대조 ----
  say "묶음 사본 확인"
  install -d -m 700 -o root -g root "$INCOMING"
  COPY="$(mktemp "$INCOMING/bundle.XXXXXXXX")"   # 새 이름의 빈 파일 (root 만 읽고 씀). 그 폴더에 있던 파일을 덮어쓰지 않는다
  cp -- "$bundle" "$COPY"
  cd /   # 이 뒤로는 절대 경로만 쓴다 (앱 사용자로 돌리는 명령이 root 의 지금 폴더에 들어가지 못해 실패하지 않게)
  local copy="$COPY" actual embedded
  actual="$(sha256sum "$copy" | cut -d' ' -f1)"
  [ "$actual" = "$expected" ] || die "묶음의 sha256 이 기대값과 달라요. 아무것도 바꾸지 않았어요."
  # git archive 는 tar 맨 앞에 커밋 해시를 적어 둔다. 인자로 받은 커밋 해시와 같은지 본다 (해시를 잘못 적어 기록이 틀어지는 것을 막는다).
  embedded="$(gzip -dc "$copy" 2>/dev/null | head -c 2048 | grep -a -o 'comment=[0-9a-f]\{40\}' | head -n 1 | cut -d= -f2 || true)"
  [ -n "$embedded" ] || die "묶음에서 커밋 해시를 찾지 못했어요. git archive --format=tar.gz <커밋 해시> 로 만든 묶음이 맞나요? 아무것도 바꾸지 않았어요."
  [ "$embedded" = "$commit" ] || die "묶음 안의 커밋 해시와 인자가 달라요. 아무것도 바꾸지 않았어요."

  # ---- 지금 상태 판단 ----
  local first_install=0 recovered=0
  if [ ! -d "$APP_DIR" ] && [ -d "$PREV_DIR" ]; then
    # 지난번 갈아 끼우다 두 번의 mv 사이에서 끊긴 흔적: 서비스가 멈춘 것을 확인한 뒤에 이전 코드를 제자리에 돌려놓고 이어 간다
    [ -f "$PREV_DIR/server/index.js" ] || die "$PREV_DIR 에 이전 코드가 없어요. 직접 확인해 주세요."
    systemctl stop "$SERVICE" || echo "주의: systemctl stop 이 오류를 냈어요. 멈췄는지는 상태로 확인해요." >&2
    wait_stopped || die "지난번 갈아 끼우기가 끊긴 흔적이 있는데 서비스가 멈춘 것을 확인하지 못했어요. 폴더는 옮기지 않았어요. 바로 확인해 주세요 (systemctl status $SERVICE)."
    mv "$PREV_DIR" "$APP_DIR"
    recovered=1
    echo "지난번 갈아 끼우기가 중간에 끊긴 흔적이 있어서, 서비스가 멈춘 것을 확인하고 이전 코드를 제자리에 돌려놓았어요."
  fi
  if [ -d "$APP_DIR" ]; then
    if ! as_app test -f "$db" || ! as_app test -s "$db"; then
      # 데이터베이스 없이 서비스를 켜면 빈 데이터베이스가 새로 만들어지므로, 위에서 멈춘 서비스를 다시 켜지 않는다
      [ "$recovered" -eq 0 ] || echo "서비스는 멈춰 둔 채예요." >&2
      die "코드 폴더는 있는데 데이터베이스 파일($db)이 없거나 비어 있어요. 데이터 디스크를 확인해 주세요 (첫 설치가 중간에 끊긴 것이면 $APP_DIR 을 다른 이름으로 옮긴 뒤 다시 돌려 주세요). 새 코드는 넣지 않았어요."
    fi
    # 끊긴 흔적을 되돌린 경우 서비스가 꺼져 있을 수 있다. 이 뒤로 실패하면 cleanup 이 이전 코드로 서비스를 켠다.
    [ "$recovered" -eq 0 ] || RESUME_ON_EXIT=1
    # 코드 폴더의 코드가 '켜서 응답을 확인한' 코드인지 본다. 지난 실행이 갈아 끼운 뒤 확인 전에 끊겼으면 다르다.
    # 그런 코드로 백업을 만들거나 (그 코드가 데이터베이스를 먼저 바꿀 수 있다) 확인된 이전 코드(app.prev)를 지우지 않으려고 멈춘다.
    local cur_rev="" ok_rev=""
    [ ! -f "$APP_DIR/REVISION" ] || cur_rev="$(head -n 1 "$APP_DIR/REVISION")"
    [ ! -f "$VERIFIED_FILE" ] || ok_rev="$(head -n 1 "$VERIFIED_FILE")"
    if ! [[ "$cur_rev" =~ ^[0-9a-f]{40}$ ]] || [ "$cur_rev" != "$ok_rev" ]; then
      die "코드 폴더의 코드가 '켜서 응답을 확인한 코드'($VERIFIED_FILE)와 달라요. 지난 실행이 확인 전에 끊겼을 수 있어요. 새 코드는 넣지 않았고 백업도 만들지 않았어요. 서비스 상태를 직접 확인한 뒤 (systemctl status $SERVICE), 지금 코드가 정상이면 $APP_DIR/REVISION 의 한 줄을 $VERIFIED_FILE 에 적고 다시 돌려 주세요. 아니면 서비스를 멈추고, $PREV_DIR 에 이전 코드가 있으면 그것을 $APP_DIR 로 돌려놓은 뒤 다시 돌려 주세요 (이전 코드가 없는 첫 설치였으면 $APP_DIR 을 다른 이름으로 옮긴 뒤 다시 돌려 주세요)."
    fi
  else
    first_install=1
    # 새 데이터베이스는 데모 인증(인증번호가 화면에 나옴)으로 시작한다. 첫 설치는 이 줄(010-0000 으로 시작하는 번호만 가입)이 있어야 한다.
    # require_env_format 을 통과한 파일이라 이 이름의 줄은 이것 하나뿐이다.
    LC_ALL=C grep -a -qx 'DEMO_PHONE_ONLY=1' "$ENV_FILE" || die "$ENV_FILE 에 DEMO_PHONE_ONLY=1 줄이 없어요. 첫 설치는 데모 인증으로 시작하므로 이 줄이 있어야 해요 (deploy/make-env.sh 가 넣는 줄). 아직 서비스를 켜지 않았어요."
    # 앱 사용자가 데이터 폴더를 읽고 쓸 수 있어야 아래의 파일 확인이 뜻이 있다
    as_app test -d "$data_dir" && as_app test -w "$data_dir" && as_app test -x "$data_dir" || die "앱 사용자($APP_USER)가 데이터 폴더($data_dir)를 쓸 수 없어요. deploy/setup-server.sh 를 다시 돌려 주세요. 아직 서비스를 켜지 않았어요."
    if db_files_exist "$db"; then
      die "코드 폴더는 없는데 데이터베이스 파일($db, 또는 같은 이름에 -wal·-shm 이 붙은 파일)이 이미 있어요. 백업을 만들 코드가 없어서 멈췄어요. 서비스와 코드는 그대로예요. 실패한 첫 설치가 남긴 파일이면, 있는 것을 모두 함께 (하나만 옮기지 말고) 다른 폴더로 옮긴 뒤 다시 돌려 주세요."
    fi
  fi

  # ---- 2. 새 폴더에 풀고 의존 패키지 설치 (서비스를 건드리지 않는다) ----
  say "새 코드 풀기와 npm ci"
  NEW_MADE=1   # 지난 실행이 남긴 app.new 가 있으면 여기서 지우고 새로 만든다 (이 스크립트만 쓰는 이름)
  rm -rf "${NEW_DIR:?}"
  mkdir "$NEW_DIR"
  tar -xzf "$copy" -C "$NEW_DIR" --no-same-owner --no-same-permissions
  [ -f "$NEW_DIR/package.json" ] && [ -f "$NEW_DIR/package-lock.json" ] && [ -f "$NEW_DIR/server/index.js" ] || die "묶음에 package.json·package-lock.json·server/index.js 가 없어요. 새 코드는 넣지 않았어요."
  (cd "$NEW_DIR" && npm ci --omit=dev --no-audit --no-fund) || die "npm ci 가 실패했어요. 새 코드는 넣지 않았어요."
  printf '%s\n' "$commit" > "$NEW_DIR/REVISION"   # 지금 무엇이 돌고 있는지 알리는 파일 (인자로 받은 커밋 해시)
  chown -R root:root "$NEW_DIR"
  chmod -R go-w "$NEW_DIR"
  chmod -R a+rX "$NEW_DIR"
  # 위의 chown·chmod 가 설정 파일에 닿지 않게, 링크는 맨 마지막에 만든다.
  # `npm run backup`·`npm run reset` 을 이 폴더에서 돌릴 때 같은 설정을 읽게 한다 (앱은 코드 폴더의 .env 만 읽는다).
  ln -s "$ENV_FILE" "$NEW_DIR/.env"

  # ---- 3. 서비스 멈춤 ----
  say "서비스 멈추기"
  [ "$first_install" -eq 1 ] || RESUME_ON_EXIT=1   # 이 줄 뒤로 실패하면 (이전 코드로) 서비스를 다시 켠다
  systemctl stop "$SERVICE" || echo "주의: systemctl stop 이 오류를 냈어요. 멈췄는지는 아래에서 상태로 확인해요." >&2
  wait_stopped || die "서비스가 멈춘 것을 확인하지 못했어요. 폴더는 옮기지 않았어요."
  echo "서비스가 멈춘 것을 확인했어요."

  # ---- 4. 백업 (서비스가 멈춘 상태에서) ----
  local ts out file log warn_lines flags skipped missing
  ts="$(date -u +%Y%m%d-%H%M%S)"
  if [ "$first_install" -eq 0 ]; then
    say "데이터 백업과 업로드 폴더 묶음"
    as_app test -d "$uploads_dir" || die "업로드 폴더($uploads_dir)가 없어요. 새 코드는 넣지 않았어요."
    log="$INCOMING/backup-warnings-$ts.log"
    ( umask 077; : > "$log" )
    # 어떤 도구도 데이터베이스를 열기 전에: 파일이 있고 비어 있지 않아야 한다
    as_app test -f "$db" && as_app test -s "$db" || die "데이터베이스 파일($db)이 없거나 비어 있어요. 백업을 만들지 않았고 새 코드도 넣지 않았어요."
    # 업데이트 직전 사본 한 벌 = 폴더 하나. 임시 이름(.tmp-<시각>)에 데이터베이스 파일 사본·JSON 사본·업로드 묶음을 모두 만든 뒤에야 최종 이름(<시각>)으로 바꾼다.
    as_app install -d -m 750 "$PRE_UPDATE_DIR"
    as_app sh -c 'rm -rf -- "$1"/.tmp-*' _ "$PRE_UPDATE_DIR"   # 지난번에 만들다 만 것
    set_tmp="$PRE_UPDATE_DIR/.tmp-$ts"
    local final_dir="$PRE_UPDATE_DIR/$ts"
    as_app test ! -e "$final_dir" || die "같은 시각의 사본 폴더가 이미 있어요. 잠시 뒤 다시 돌려 주세요. 새 코드는 넣지 않았어요."
    as_app mkdir -m 700 "$set_tmp"
    # 먼저 데이터베이스 파일을 그대로 한 벌 둔다 (서비스가 멈춘 상태이고, 아직 어떤 도구도 열지 않았다).
    # JSON 백업에 없는 표(관리자 계정·감사 기록·로그인 상태)까지 든 사본이다. WAL 방식이라 -wal·-shm 파일이 남아 있으면 함께 둔다.
    local ext
    for ext in "" "-wal" "-shm"; do
      if as_app test -e "$db$ext"; then
        as_app cp -- "$db$ext" "$set_tmp/sumbada.db$ext" || die "데이터베이스 파일 사본을 만들지 못했어요. 새 코드는 넣지 않았어요."
      fi
    done
    as_app test -s "$set_tmp/sumbada.db" || die "데이터베이스 파일 사본이 비어 있거나 없어요. 새 코드는 넣지 않았어요."
    # 그다음 지금 코드 폴더의 코드로 `npm run backup` 과 같은 스크립트를 앱 사용자로 돌린다. 경로 세 개는 이 서버 배치의 값을 직접 넘긴다.
    # 표준 오류(이미지 이름·경로가 나올 수 있음)는 화면에 내지 않고 root 만 읽는 파일로 보낸다.
    out="$(cd "$APP_DIR" && as_app env DATA_DIR="$data_dir" UPLOADS_DIR="$uploads_dir" BACKUPS_DIR="$backups_dir" \
      "$NODE_BIN" scripts/backup.mjs 2>>"$log" | tail -n 1)" || die "백업이 실패해서 멈췄어요. 새 코드는 넣지 않았어요."
    file="${out##*: }"
    [[ "$file" =~ ^/[A-Za-z0-9._/-]+\.json$ ]] && [[ "$file" == "$backups_dir"/* ]] && [[ "$file" != *..* ]] || die "백업 파일 경로를 읽지 못했어요. 새 코드는 넣지 않았어요."
    as_app test -s "$file" || die "백업 파일이 비어 있거나 없어요. 새 코드는 넣지 않았어요."
    as_app cp -- "$file" "$set_tmp/backup.json"
    # JSON 백업은 이미지 합계가 50MB 를 넘으면 이미지를 모두 빼고도 '성공' 으로 끝난다. 그래서 업로드 폴더를 따로 묶어 늘 함께 남긴다.
    as_app tar -czf "$set_tmp/uploads.tar.gz" -C "$uploads_dir" . 2>>"$log" || die "업로드 폴더 묶음을 만들지 못했어요. 새 코드는 넣지 않았어요."
    as_app test -s "$set_tmp/backup.json" || die "백업 사본이 비어 있어요. 새 코드는 넣지 않았어요."
    as_app test -s "$set_tmp/uploads.tar.gz" || die "업로드 폴더 묶음이 비어 있어요. 새 코드는 넣지 않았어요."
    # 백업 JSON 이 이미지를 뺐는지 (개수만 본다)
    flags="$(as_app "$NODE_BIN" -e 'const b=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log((b.filesSkipped?1:0)+" "+(Array.isArray(b.missingImages)?b.missingImages.length:0))' "$set_tmp/backup.json" 2>>"$log")" || die "백업 사본을 읽지 못했어요. 새 코드는 넣지 않았어요."
    [[ "$flags" =~ ^[01]\ [0-9]+$ ]] || die "백업 사본의 이미지 표시를 읽지 못했어요. 새 코드는 넣지 않았어요."
    skipped="${flags%% *}"
    missing="${flags##* }"
    as_app mv -T -- "$set_tmp" "$final_dir"
    set_dir="$final_dir"
    set_tmp=""
    # 다 만든 사본은 이 스크립트가 지우지 않는다 (몇 벌인지만 알린다)
    local sets
    sets="$(as_app find "$PRE_UPDATE_DIR" -mindepth 1 -maxdepth 1 -type d ! -name '.tmp-*' | wc -l | tr -d ' ')" || sets="?"
    echo "백업: $file"
    echo "업데이트 직전 사본: $set_dir (sumbada.db, backup.json, uploads.tar.gz)"
    echo "업데이트 직전 사본은 자동으로 지워지지 않아요 (지금 ${sets}벌). 디스크가 모자라면 $PRE_UPDATE_DIR 의 오래된 폴더를 직접 지워 주세요."
    [ "$skipped" = 0 ] || echo "주의: 이 JSON 백업에는 이미지가 빠져 있어요 (이미지 합계가 50MB 를 넘음). 이미지는 위의 업로드 묶음에 있어요."
    [ "$missing" = 0 ] || echo "주의: 이 JSON 백업에 담지 못한 이미지가 ${missing}개 있어요."
    warn_lines="$(wc -l < "$log" | tr -d ' ')"
    if [ "$warn_lines" -gt 0 ]; then echo "백업 경고 ${warn_lines}줄 — $log"; else rm -f "$log"; fi
  else
    echo "첫 설치라서 백업을 건너뛰어요."
  fi

  # ---- 5. 갈아 끼우기 ----
  say "코드 갈아 끼우기"
  if [ "$first_install" -eq 1 ]; then
    # 처음 검사한 뒤 여기까지 (npm ci 동안) 설정 파일이 바뀌었을 수 있으니, 서비스를 켜기 바로 전에 한 번 더 본다
    require_env_format "새 코드는 넣지 않았고 서비스도 켜지 않았어요."
    LC_ALL=C grep -a -qx 'DEMO_PHONE_ONLY=1' "$ENV_FILE" || die "$ENV_FILE 에 DEMO_PHONE_ONLY=1 줄이 없어요 (처음 검사한 뒤에 바뀌었어요). 새 코드는 넣지 않았고 서비스도 켜지 않았어요."
  fi
  local prev_rev="(없음)"
  [ -f "$APP_DIR/REVISION" ] && prev_rev="$(head -n 1 "$APP_DIR/REVISION")"
  # 여기서 실패하면 cleanup 이 이전 코드를 제자리에 돌려놓고 서비스를 다시 켠다 (RESUME_ON_EXIT 는 갈아 끼운 뒤에 내린다)
  rm -rf "${PREV_DIR:?}"
  if [ -d "$APP_DIR" ]; then
    mv "$APP_DIR" "$PREV_DIR"
    HALF_SWAPPED=1
  fi
  mv "$NEW_DIR" "$APP_DIR"
  HALF_SWAPPED=0
  RESUME_ON_EXIT=0   # 갈아 끼웠다. 이 뒤의 실패는 아래의 되돌리기가 맡는다

  # ---- 6. 켜고 확인 ----
  say "서비스 켜기와 확인"
  local ready=1
  if [ "$first_install" -eq 1 ]; then
    echo "첫 설치라서 새 데이터베이스 파일을 만들어요."
    create_first_db "$db" || { ready=0; echo "오류: 새 데이터베이스 파일($db)을 만들지 못했어요. 서비스는 켜지 않았어요." >&2; }
  fi
  [ "$ready" -eq 0 ] || systemctl start "$SERVICE" || true
  # 응답을 확인하고 그 커밋 해시를 확인 기록에 적은 것까지가 성공이다. 기록을 쓰지 못하면 실패로 보고 아래에서 되돌린다
  # (그 기록이 없으면 다음 업데이트가 이 코드를 확인된 것으로 보지 않는다).
  if [ "$ready" -eq 1 ] && wait_healthy && write_verified "$commit"; then
    printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$commit" "$actual" >> "$BASE_DIR/deploy-history.log" || echo "주의: 배포 기록($BASE_DIR/deploy-history.log)을 쓰지 못했어요." >&2
    echo "끝났어요. 이전: $prev_rev → 지금: $commit"
    [ ! -d "$PREV_DIR" ] || echo "이전 코드는 $PREV_DIR 에 한 벌 남아 있어요 (다음 업데이트 때 지워져요)."
    if [ "$first_install" -eq 1 ]; then
      echo
      echo "주의: 새 데이터베이스는 데모 모드로 시작했어요 (인증번호가 화면에 나와요). DEMO_PHONE_ONLY=1 이라 010-0000 으로 시작하는 번호만 가입돼요."
      echo "실제 서비스로 열려면 docs/DEPLOY.md 3절 체크리스트대로 데모 모드를 끄고 인증 방식을 정한 뒤에 주소를 알려 주세요."
    fi
    return 0
  fi

  # ---- 실패: 이전 코드로 되돌리기 ----
  printf '오류: 새 코드의 응답을 확인하지 못했거나 확인 기록(%s)을 쓰지 못했어요. 새 코드를 멈추고 되돌려요. (로그: journalctl -u %s -n 50)\n' "$VERIFIED_FILE" "$SERVICE" >&2
  systemctl stop "$SERVICE" || echo "주의: systemctl stop 이 오류를 냈어요. 멈췄는지는 상태로 확인해요." >&2
  # 새 코드의 프로세스가 멈춘 것을 확인한 뒤에만 폴더를 옮긴다 (살아 있으면 뒤의 확인을 그 프로세스가 통과시킬 수 있다)
  wait_stopped || die "새 코드를 멈춘 것을 확인하지 못해서 되돌리지 않았어요. 코드 폴더에는 새 코드가 있어요. 바로 확인해 주세요 (systemctl status $SERVICE). 방금 만든 사본: ${set_dir:-없음}"
  rm -rf "${FAILED_DIR:?}"
  mv "$APP_DIR" "$FAILED_DIR"
  if [ -d "$PREV_DIR" ]; then
    mv "$PREV_DIR" "$APP_DIR"
    systemctl start "$SERVICE" || true
    if wait_healthy; then
      die "이전 코드($prev_rev)로 되돌렸어요. 실패한 새 코드는 $FAILED_DIR 에 있어요. 데이터베이스는 되돌아가지 않았어요."
    fi
    die "이전 코드로 되돌렸지만 서비스가 응답하지 않아요. 바로 확인해 주세요 (journalctl -u $SERVICE -n 50). 방금 만든 사본: ${set_dir:-없음}"
  fi
  die "첫 설치인데 새 코드의 응답을 확인하지 못했거나 확인 기록을 쓰지 못했어요 (되돌릴 이전 코드 없음). 서비스를 멈췄어요. 실패한 코드는 $FAILED_DIR 에 있어요 (journalctl -u $SERVICE -n 50). 데이터 폴더에 데이터베이스 파일($db, 같은 이름에 -wal·-shm 이 붙은 파일)이 있으면, 있는 것을 모두 함께 (하나만 옮기지 말고) 다른 폴더로 옮긴 뒤에 다시 돌릴 수 있어요."
}

main "$@"
exit $?
