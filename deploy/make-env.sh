#!/usr/bin/env bash
# 운영용 설정 파일(/opt/sumbada/.env)을 서버에서 한 번 만든다. setup-server.sh 다음에 root 로 돌린다.
#
# 실행: sudo bash deploy/make-env.sh
#
# - 관리자 초기 비밀번호 4개는 이 서버에서 무작위로 만들어 파일에만 적는다. 화면·로그에 출력하지 않는다.
# - Claude API 키는 넣지 않는다 (넣으면 AI 바다가 Claude 모드로 동작하므로, 쓰기로 정했을 때 직접 적는다).
# - 이미 파일이 있으면 아무것도 바꾸지 않고 멈춘다 (비밀번호가 바뀌면 안 되므로).
# - 파일은 소유자 root, 그룹 sumbada, 권한 640 이다 (앱 사용자는 읽기만 한다. 서비스와 `npm run backup` 이 읽는다).
# - 그룹 sumbada 에 sumbada 말고 다른 사용자가 있으면 만들지 않고 멈춘다 (그 사용자가 이 파일을 읽을 수 있게 되므로).
set -euo pipefail

APP_USER="sumbada"
ENV_FILE="/opt/sumbada/.env"
DATA_ROOT="/var/lib/sumbada"   # setup-server.sh·update.sh 와 같아야 한다

die() { printf '오류: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "root 로 실행해 주세요 (sudo bash deploy/make-env.sh)"
[ "$#" -eq 0 ] || die "인자가 필요 없어요. 사용법: sudo bash deploy/make-env.sh"
id -u "$APP_USER" >/dev/null 2>&1 || die "'$APP_USER' 사용자가 없어요. 먼저 deploy/setup-server.sh 를 돌려 주세요."
[ -d "$(dirname "$ENV_FILE")" ] || die "$(dirname "$ENV_FILE") 폴더가 없어요. 먼저 deploy/setup-server.sh 를 돌려 주세요."
if [ -e "$ENV_FILE" ] || [ -L "$ENV_FILE" ]; then
  die "$ENV_FILE 가 이미 있어요. 덮어쓰지 않고 멈췄어요 (관리자 비밀번호가 바뀌지 않게)."
fi
# 그룹 sumbada 는 .env (관리자 초기 비밀번호) 를 읽는다. 그 그룹에 sumbada 말고 다른 사용자가 있으면 멈춘다.
app_gid="$(getent group "$APP_USER" | cut -d: -f3 || true)"
[ -n "$app_gid" ] && [ "$(id -g "$APP_USER")" = "$app_gid" ] || die "그룹 $APP_USER 가 없거나 사용자 $APP_USER 의 기본 그룹이 아니에요. 바꾸지 않았어요. 직접 확인해 주세요."
# 그 그룹 번호(gid)를 쓰는 그룹의 구성원과, 그 번호를 기본 그룹으로 쓰는 계정을 모두 본다 (이름이 다른 그룹이 같은 번호를 쓰는 경우 포함)
group_members="$(getent group | awk -F: -v g="$app_gid" -v u="$APP_USER" '$3 == g { n = split($4, m, ","); for (i = 1; i <= n; i++) if (m[i] != u) printf "%s ", m[i] }')"
group_primary="$(getent passwd | awk -F: -v g="$app_gid" -v u="$APP_USER" '$4 == g && $1 != u { printf "%s ", $1 }')"
if [ -n "$group_members" ] || [ -n "$group_primary" ]; then
  die "그룹 $APP_USER 에 $APP_USER 말고 다른 사용자가 있어요 (구성원: ${group_members:-없음} / 기본 그룹으로 쓰는 계정: ${group_primary:-없음}). 그 사용자가 관리자 초기 비밀번호가 든 설정 파일을 읽을 수 있게 돼요. 바꾸지 않았어요. 직접 확인해 주세요."
fi
command -v openssl >/dev/null || die "openssl 이 없어요"

umask 077
set +x   # 비밀번호를 만들기 전에: 실행 추적이 켜져 있어도 값이 화면에 나오지 않게 한다

# 영문·숫자 32자. 잘라 내는 파이프 대신 openssl 이 필요한 만큼만 만들게 한다. 영문과 숫자가 모두 있고 20자 이상인지 확인한다.
new_password() {
  local value
  while :; do
    value="$(openssl rand -hex 16)" || return 1   # openssl 이 실패하면 빈 값으로 끝낸다 (아래의 모양 검사가 걸러 낸다)
    if [[ "$value" =~ ^[0-9a-f]{32}$ && "$value" =~ [0-9] && "$value" =~ [a-f] ]]; then
      printf '%s' "$value"
      return 0
    fi
  done
}

tmp="$(mktemp "$(dirname "$ENV_FILE")/.env.XXXXXX")"
trap 'rm -f "$tmp"' EXIT

{
  echo "# 썸바다 운영 설정. deploy/make-env.sh 가 만들었어요. 이 파일은 서버에만 두세요 (저장소·채팅·로그에 넣지 않기)."
  echo "# 관리자 비밀번호는 처음 서버를 켤 때(빈 데이터)만 쓰이고, 첫 로그인 때 바꾸게 돼요."
  echo "HOST=127.0.0.1"
  echo "PORT=3000"
  echo "DATA_DIR=$DATA_ROOT/data"
  echo "UPLOADS_DIR=$DATA_ROOT/uploads"
  echo "BACKUPS_DIR=$DATA_ROOT/backups"
  echo "COOKIE_SECURE=1"
  echo "TRUST_PROXY=1"
  echo "# 공개 시연판: 데모 인증일 때 010-0000 으로 시작하는 번호만 인증번호를 받고 가입돼요. 실제 서비스로 바꿀 때 지워요."
  echo "DEMO_PHONE_ONLY=1"
  echo "ADMIN_OWNER_PASSWORD=$(new_password)"
  echo "ADMIN_PUBLISHER_PASSWORD=$(new_password)"
  echo "ADMIN_EDITOR_PASSWORD=$(new_password)"
  echo "ADMIN_MODERATOR_PASSWORD=$(new_password)"
} > "$tmp"

# 만든 파일을 값은 보지 않고 모양만 검사한다 (비밀번호 4줄, 각 20자 이상 영문·숫자)
good="$(grep -cE '^ADMIN_(OWNER|PUBLISHER|EDITOR|MODERATOR)_PASSWORD=[A-Za-z0-9]{20,}$' "$tmp" || true)"
[ "$good" -eq 4 ] || die "비밀번호 4줄이 제대로 만들어지지 않았어요. 아무것도 남기지 않았어요."

chown "root:$APP_USER" "$tmp"
chmod 640 "$tmp"
# 이미 있으면 실패하는 ln 으로 제자리에 놓는다 (그 사이에 누가 만들었어도 덮어쓰지 않는다)
ln "$tmp" "$ENV_FILE" || die "$ENV_FILE 가 그 사이에 생겼어요. 덮어쓰지 않았어요."
rm -f "$tmp"; trap - EXIT

echo "만들었어요: $ENV_FILE (소유자 root, 그룹 $APP_USER, 권한 640). 값은 출력하지 않았어요."
