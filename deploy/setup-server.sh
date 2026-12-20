#!/usr/bin/env bash
# 새 Ubuntu 서버를 썸바다용으로 세팅한다. 서버에서 root 로 처음 한 번 돌린다 (다시 돌려도 된다).
#
# 실행: sudo bash deploy/setup-server.sh <도메인>
#   예: sudo bash deploy/setup-server.sh <서버주소>
#
# 하는 일 (순서대로):
#   1. 패키지 갱신, nginx·certbot·ufw·unattended-upgrades 설치
#   2. 스왑 1GiB (켜진 스왑이 없을 때만. 메모리 1GiB 서버에서 npm ci 가 죽지 않게. 켜진 스왑이 없는데 /swapfile 이 이미 있으면 그 파일을 켜거나 바꾸지 않고 '끝나지 않은 일' 로 알린다)
#   3. Node.js 설치 (공식 바이너리, sha256 대조. 설치 표시 파일이 이 버전·해시와 같고 node·npm·npx 가 그 설치 폴더 안의 실행 파일이면 다시 받지 않는다. 그 밖에 /usr/local/bin 의
#      node·npm·npx 나 Node 설치 폴더·표시 파일이 이미 있으면 바꾸지 않고 멈춘다)
#   4. 전용 사용자 'sumbada' (로그인 셸 없음)와 폴더 만들기 (그 이름의 사용자가 이미 있는데 로그인 셸이 /usr/sbin/nologin 이 아니면 멈춘다. 그룹 sumbada 에 다른 사용자가 있어도 멈춘다)
#   5. systemd 서비스 등록 (부팅 때 시작. 코드를 올리기 전이라 여기서는 켜지 않는다 → deploy/update.sh 가 켠다)
#   6. Nginx 설정 넣기 (설정 파일과 켜는 링크가 없을 때만 만든다. 이 스크립트가 만든 모양이 아닌 것이 있으면 바꾸지 않고 '끝나지 않은 일' 로 알린다)
#   7. 방화벽: 규칙을 처음부터 다시 만들어 SSH·80·443 만 허용
#   8. 자동 보안 업데이트, SSH 비밀번호 로그인 끄기 (키가 있을 때만)
#   9. 맨 마지막에 HTTPS 인증서 (certbot, 자동 갱신)
#   끝까지 갔을 때 '끝나지 않은 일' 이 하나라도 있으면 목록을 보여 주고 0 이 아닌 코드로 끝난다 (고친 뒤 다시 돌린다).
#   명령이 실패해 중간에 멈추면 목록은 나오지 않는다.
#
# 이 스크립트를 돌리면 Let's Encrypt 이용 약관에 동의한다 (certbot --agree-tos).
# 메일 주소는 받지 않는다 (certbot --register-unsafely-without-email). 그래서 인증서 만료 알림 메일은 오지 않는다.
# 이 스크립트는 비밀값을 만들거나 출력하지 않는다. 관리자 비밀번호는 deploy/make-env.sh 가 만든다.
set -euo pipefail

# ---- 바꿀 수 있는 값 ----
# Node 는 nodejs.org 의 공식 바이너리를 받는다 (https://nodejs.org/dist/v<버전>/SHASUMS256.txt 의 값).
# 버전을 올리려면 아래 세 값을 함께 바꾼다. 자동 보안 업데이트는 Node 를 올리지 않는다.
NODE_VERSION="24.24.0"
NODE_SHA256_X64="e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17"
NODE_SHA256_ARM64="1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31"
SWAP_SIZE_MB=1024
# 폴더 (update.sh·make-env.sh·sumbada.service 와 같아야 한다)
APP_USER="sumbada"
BASE_DIR="/opt/sumbada"
DATA_ROOT="/var/lib/sumbada"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PENDING=()   # 끝나지 않은 일 (끝에서 한꺼번에 보여 준다)

say() { printf '\n==> %s\n' "$*"; }
warn() { printf '주의: %s\n' "$*" >&2; }
die() { printf '오류: %s\n' "$*" >&2; exit 1; }
pending() { PENDING+=("$*"); warn "$*"; }

# 링크가 가리키는 이름을 글자 그대로 변수 link_value 에 둔다 (-f 를 주면 끝까지 따라간 실제 경로). readlink 가 실패하면 실패한다.
# $(...) 는 출력 끝의 줄바꿈을 모두 지우므로, 이름 끝에 줄바꿈이 든 다른 이름을 같은 이름으로 보게 된다.
# 그래서 끝에 x 를 붙여 받은 뒤 readlink 가 붙인 줄바꿈 하나와 x 만 뗀다. 결과는 $(...) 로 다시 받지 않게 변수에 둔다.
read_link() {
  local out
  link_value=""
  out="$(readlink "$@" 2>/dev/null && printf x)" || return 1
  [ "${out%$'\n'x}" != "$out" ] || return 1
  link_value="${out%$'\n'x}"
}

# 앱 사용자가 쓰는 폴더. 이 폴더들의 윗폴더(DATA_ROOT)는 root 소유라 앱 사용자가 이름을 링크로 바꿔 놓을 수 없다. 그래도 링크면 멈춘다.
ensure_app_dir() {
  local d="$1"
  [ ! -L "$d" ] || die "$d 가 링크예요. 확인해 주세요."
  install -d -m 750 -o "$APP_USER" -g "$APP_USER" "$d"
}

# ---- 0. 인자·환경 확인 (아무것도 바꾸기 전에) ----
[ "$(id -u)" -eq 0 ] || die "root 로 실행해 주세요 (sudo bash deploy/setup-server.sh <도메인>)"
[ "$#" -eq 1 ] || die "사용법: sudo bash deploy/setup-server.sh <도메인>"
DOMAIN="$1"
# 도메인은 소문자 영문·숫자·-·. 만, 점이 하나 이상. (Nginx 설정 파일에 그대로 들어가므로 엄격하게 본다)
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || die "도메인 모양이 맞지 않아요 (소문자 영문·숫자·-·. 만): $DOMAIN"
if [[ "$DOMAIN" =~ ^[0-9.]+$ ]]; then die "IP 주소가 아니라 도메인 이름을 넣어 주세요 (IP 주소로는 이 스크립트가 인증서를 받지 못해요): $DOMAIN"; fi
for f in sumbada.service nginx-sumbada.conf; do
  [ -f "$SCRIPT_DIR/$f" ] || die "$SCRIPT_DIR/$f 가 없어요. 묶음 안의 deploy 폴더에서 실행해 주세요."
done
. /etc/os-release
[ "${ID:-}" = "ubuntu" ] || die "이 스크립트는 Ubuntu 용으로 쓴 거예요 (지금: ${ID:-모름})"
case "$(uname -m)" in
  x86_64) NODE_ARCH="x64"; NODE_SHA256="$NODE_SHA256_X64" ;;
  aarch64) NODE_ARCH="arm64"; NODE_SHA256="$NODE_SHA256_ARM64" ;;
  *) die "지원하지 않는 CPU 예요: $(uname -m)" ;;
esac

export DEBIAN_FRONTEND=noninteractive
export NEEDRESTART_MODE=a   # 22.04 의 needrestart 가 질문하며 멈추지 않게
APT_OPTS=(-y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)

# ---- 1. 패키지 ----
say "패키지 갱신과 설치"
apt-get update
apt-get upgrade "${APT_OPTS[@]}"
apt-get install "${APT_OPTS[@]}" ca-certificates curl xz-utils openssl iproute2 nginx certbot python3-certbot-nginx ufw unattended-upgrades

# ---- 2. 스왑 ----
say "스왑 확인"
swap_on="$(swapon --show --noheadings)" || die "켜진 스왑이 있는지 읽지 못했어요 (swapon --show). 스왑은 건드리지 않았어요."
if [ -n "$swap_on" ]; then
  echo "이미 켜진 스왑이 있어서 건너뛰어요."
elif [ -e /swapfile ] || [ -L /swapfile ]; then
  # 이 실행이 만들지 않은 /swapfile 은 켜거나 바꾸지 않는다 (지난 실행이 만들다 끊긴 것일 수도 있다)
  pending "스왑: /swapfile 이 이미 있는데 켜진 스왑이 없어요. 그 파일을 켜거나 바꾸지 않았어요. 필요 없는 파일이면 지운 뒤 다시 돌려 주세요."
else
  fallocate -l "${SWAP_SIZE_MB}M" /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count="$SWAP_SIZE_MB" status=none
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -qE '^/swapfile[[:space:]]' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "스왑 ${SWAP_SIZE_MB}MiB 를 켰어요."
fi

# ---- 3. Node.js ----
say "Node.js ${NODE_VERSION}"
NODE_LIB="/usr/local/lib/nodejs"
NODE_DIR="$NODE_LIB/node-v${NODE_VERSION}-linux-${NODE_ARCH}"
NODE_MARK="$NODE_LIB/.sumbada-installed"   # 이 스크립트가 해시를 대조해 설치한 뒤 남기는 표시 (버전·CPU·sha256)
# 이미 있는 node 는 실행하지 않는다. 건너뛰는 조건: 설치 표시 파일이 이 버전·해시와 같고, node·npm·npx 링크가 그 설치 폴더를 가리키며, 링크를 끝까지 따라간 곳이 그 폴더 안의 실행할 수 있는 파일일 때.
node_installed_by_us() {
  # 표시 파일은 바이트 그대로 견준다 (이 스크립트가 쓰는 한 줄과 같아야 한다)
  [ -f "$NODE_MARK" ] && printf 'v%s %s %s\n' "$NODE_VERSION" "$NODE_ARCH" "$NODE_SHA256" | cmp -s - "$NODE_MARK" || return 1
  local bin
  for bin in node npm npx; do
    # /usr/local/bin 의 링크가 글자 그대로 설치 폴더의 그 이름을 가리켜야 한다
    read_link "/usr/local/bin/$bin" && [ "$link_value" = "$NODE_DIR/bin/$bin" ] || return 1
    # 설치 폴더 안의 npm·npx 는 다시 링크다. 끝까지 따라간 실제 경로가 설치 폴더 안의 실행할 수 있는 파일이어야 한다.
    read_link -f "$NODE_DIR/bin/$bin" || return 1
    case "$link_value" in "$NODE_DIR"/*) ;; *) return 1 ;; esac
    [ -f "$link_value" ] && [ -x "$link_value" ] || return 1
  done
}
if node_installed_by_us; then
  echo "Node v${NODE_VERSION} 설치 표시가 있고 node·npm·npx 가 그 설치 폴더 안의 실행 파일이라 다시 받지 않아요."
else
  # 그대로 쓰는 것은 위 조건을 모두 채울 때뿐이다. 그 밖에 /usr/local/bin 의 node·npm·npx 나 설치 폴더·표시 파일이
  # 하나라도 이미 있으면 (다른 방법으로 넣은 Node, 다른 버전, 중간에 끊긴 설치) 지우거나 바꾸지 않고, Node 를 받지 않고 여기서 멈춘다.
  for node_path in /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx "$NODE_DIR" "$NODE_MARK"; do
    if [ -e "$node_path" ] || [ -L "$node_path" ]; then
      die "$node_path 가 이미 있어요 (Node v${NODE_VERSION} 의 설치 표시·링크·실행 파일이 모두 맞는 상태가 아니에요). 바꾸지 않았어요. 직접 확인하고, 필요 없는 것이면 /usr/local/bin 의 node·npm·npx 와 $NODE_DIR, $NODE_MARK 를 치운 뒤 다시 돌려 주세요."
    fi
  done
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  tarball="node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
  curl -fsSL --retry 3 --max-time 300 -o "$tmp/$tarball" "https://nodejs.org/dist/v${NODE_VERSION}/${tarball}"
  # 받은 파일이 위에 적어 둔 sha256 과 같을 때만 푼다
  echo "${NODE_SHA256}  $tmp/$tarball" | sha256sum -c - >/dev/null || die "Node 파일의 sha256 이 달라요. 풀지 않았어요."
  mkdir -p "$NODE_LIB"
  tar -xJf "$tmp/$tarball" -C "$NODE_LIB" --no-same-owner
  for bin in node npm npx; do ln -s "$NODE_DIR/bin/$bin" "/usr/local/bin/$bin"; done
  printf 'v%s %s %s\n' "$NODE_VERSION" "$NODE_ARCH" "$NODE_SHA256" > "$NODE_MARK"
  rm -rf "$tmp"; trap - EXIT
  echo "해시를 대조해 Node v${NODE_VERSION} 를 설치했어요."
fi

# ---- 4. 사용자와 폴더 ----
say "전용 사용자와 폴더"
if id -u "$APP_USER" >/dev/null 2>&1; then
  # 이미 있는 계정은 로그인 셸이 /usr/sbin/nologin 일 때만 그대로 쓴다 (이 스크립트가 만드는 모양). 아니면 바꾸지 않고 멈춘다.
  app_shell="$(getent passwd "$APP_USER" | cut -d: -f7)"
  [ "$app_shell" = "/usr/sbin/nologin" ] || die "사용자 $APP_USER 가 이미 있는데 로그인 셸이 /usr/sbin/nologin 이 아니에요 ($app_shell). 이 스크립트가 만든 계정이 아닌 것 같아요. 바꾸지 않았어요. 직접 확인해 주세요."
else
  if getent group "$APP_USER" >/dev/null 2>&1; then die "그룹 $APP_USER 는 있는데 사용자 $APP_USER 는 없어요. 바꾸지 않았어요. 직접 확인해 주세요."; fi
  useradd --system --user-group --home-dir "$BASE_DIR" --no-create-home --shell /usr/sbin/nologin "$APP_USER"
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
install -d -m 755 -o root -g root "$BASE_DIR"
# 코드 폴더(BASE_DIR/app)는 deploy/update.sh 가 만든다. 데이터는 코드 폴더 밖에 둔다 (코드를 갈아 끼워도 남는다).
# 데이터 윗폴더는 root 소유 (앱 사용자는 들어가기만 한다). 그 안의 네 폴더만 앱 사용자 소유다.
[ ! -L "$DATA_ROOT" ] || die "$DATA_ROOT 가 링크예요. 확인해 주세요."
install -d -m 750 -o root -g "$APP_USER" "$DATA_ROOT"
for d in "$DATA_ROOT/data" "$DATA_ROOT/uploads" "$DATA_ROOT/backups" "$DATA_ROOT/pre-update"; do ensure_app_dir "$d"; done

# ---- 5. systemd ----
say "systemd 서비스 등록"
# 줄 끝의 CR(윈도우 줄바꿈)이 섞여 있으면 systemd 가 값을 잘못 읽으므로 지우고 넣는다
sed 's/\r$//' "$SCRIPT_DIR/sumbada.service" > /etc/systemd/system/sumbada.service
chmod 644 /etc/systemd/system/sumbada.service
systemctl daemon-reload
if systemctl enable sumbada.service >/dev/null 2>&1; then
  echo "부팅 때 시작되게 등록했어요 (이 스크립트는 서비스를 켜지 않아요)."
else
  pending "서비스 등록: sumbada.service 를 부팅 때 시작되게 켜지 못했어요."
fi

# ---- 6. Nginx ----
say "Nginx 설정"
SITE="/etc/nginx/sites-available/sumbada"
ENABLED="/etc/nginx/sites-enabled/sumbada"
# 이 스크립트가 만들지 않은 Nginx 파일은 바꾸지 않는다. 먼저 두 경로를 읽어 판단하고, 그 뒤에만 바꾼다.
#   설정 파일($SITE): 없음(new) / 이 스크립트가 쓰는 내용과 글자 그대로 같음(same) / 다르지만 이 파일에서 ssl_certificate 라는 글자가 든 줄이
#     하나 이상 있고, 그 줄이 모두 '지시문 하나와 이 도메인의 인증서 파일(fullchain.pem·privkey.pem) 경로 하나' 뿐인 줄이며 (같은 줄에 다른 지시문이 없다),
#     켜는 링크가 이미 이 파일을 가리킴(certbot) / 그 밖의 모든 경우(other. 파일을 끝까지 읽지 못했거나 NUL 바이트가 든 경우 포함). include 로 불러오는 다른 파일의 내용은 보지 않는다.
#   켜는 링크($ENABLED): 없음(new) / $SITE 를 가리키는 링크(ours) / 그 밖(other. 일반 파일이나 다른 곳을 가리키는 링크)
# 어느 하나라도 other 면 Nginx 의 파일을 하나도 바꾸지 않고 '끝나지 않은 일' 로 알린다. Nginx 의 기본 사이트(sites-enabled/default)는 건드리지 않는다.
site_new="$(mktemp)"
sed -e 's/\r$//' -e "s/__SERVER_NAME__/${DOMAIN}/g" "$SCRIPT_DIR/nginx-sumbada.conf" > "$site_new"
# 식에 맞는 줄 수를 낸다 (grep -c). grep 이 파일을 읽다 오류로 끝나면 (종료 코드 2 이상) 실패한다.
count_lines() {
  local n rc=0
  n="$(LC_ALL=C grep -a -c -E -- "$1" "$2")" || rc=$?
  [ "$rc" -le 1 ] || return 1
  printf '%s' "$n"
}
site_state="other"
if [ ! -e "$SITE" ] && [ ! -L "$SITE" ]; then
  site_state="new"
elif [ -f "$SITE" ] && [ ! -L "$SITE" ]; then
  if cmp -s "$site_new" "$SITE"; then
    site_state="same"
  else
    ssl_line_re="^[[:space:]]*ssl_certificate(_key)?[[:space:]]+/etc/letsencrypt/live/${DOMAIN//./\\.}/(fullchain|privkey)\\.pem;[[:space:]]*(#.*)?\$"
    # 파일을 한 번에 사본으로 읽고 그 사본으로만 판단한다. 읽다가 실패하거나, NUL 바이트가 있거나, grep 이 오류로 끝나면 other 로 둔다.
    # NUL 검사는 출력끼리 견주지 않고 명령의 종료 코드로 본다: NUL 을 지운 것과 사본이 같아야 하고, tr·cmp 가운데 하나라도 실패하면 other 다 (pipefail).
    site_seen="$(mktemp)"
    if cp -- "$SITE" "$site_seen" 2>/dev/null && LC_ALL=C tr -d '\000' < "$site_seen" | cmp -s - "$site_seen"; then
      ssl_total="$(count_lines 'ssl_certificate' "$site_seen")" || ssl_total=""
      ssl_good="$(count_lines "$ssl_line_re" "$site_seen")" || ssl_good=""
      if [ -n "$ssl_total" ] && [ -n "$ssl_good" ] && [ "$ssl_total" -ge 1 ] && [ "$ssl_total" = "$ssl_good" ]; then site_state="certbot"; fi
    fi
    rm -f "$site_seen"
  fi
fi
enabled_state="other"
if [ ! -e "$ENABLED" ] && [ ! -L "$ENABLED" ]; then
  enabled_state="new"
elif [ -L "$ENABLED" ] && read_link "$ENABLED" && [ "$link_value" = "$SITE" ]; then
  enabled_state="ours"
fi
# 내용이 다른 설정 파일은 켜는 링크가 이미 그 파일을 가리킬 때만 그대로 둔다 (그런 파일을 이 스크립트가 새로 켜지 않는다)
if [ "$site_state" = "certbot" ] && [ "$enabled_state" != "ours" ]; then site_state="other"; fi
nginx_ok=1
if [ "$site_state" = "other" ] || [ "$enabled_state" = "other" ]; then
  nginx_ok=0
  pending "Nginx: $SITE 또는 $ENABLED 가 이 스크립트가 만든 모양이 아니거나 끝까지 읽지 못해서 Nginx 의 파일을 하나도 바꾸지 않았어요 (인증서도 받지 않았어요). 두 경로를 직접 확인해 주세요 (필요 없는 것이면 치운 뒤 다시 돌려 주세요)."
else
  [ "$site_state" != "new" ] || install -m 644 "$site_new" "$SITE"
  rm -f "$site_new"
  [ "$enabled_state" != "new" ] || ln -s "$SITE" "$ENABLED"
  [ "$site_state" != "certbot" ] || echo "$SITE 는 ssl_certificate 줄이 모두 이 도메인의 인증서 경로이고 이미 켜져 있어서 그대로 둬요 (HTTPS 연결은 맨 뒤에서 확인해요)."
  nginx -t
  systemctl enable nginx >/dev/null 2>&1 || pending "Nginx: 부팅 때 시작되게 켜지 못했어요 (systemctl enable nginx 를 직접 돌려 이유를 확인해 주세요)."
  systemctl reload nginx 2>/dev/null || systemctl restart nginx
fi
rm -f "$site_new"

# ---- 7. 방화벽 ----
say "방화벽 (ufw)"
# SSH 포트는 sshd 설정에서 읽는다. 켜기 전에 먼저 허용해서 지금 접속이 끊기지 않게 한다.
# 포트를 읽지 못하면 (22 라고 짐작하지 않고) 방화벽 규칙을 건드리지 않는다. 다른 포트로 접속 중인 서버의 다음 접속이 막힐 수 있어서다.
ssh_ports=""
# sshd -T 가 정상으로 끝났을 때만 그 출력을 쓴다 (일부만 내고 오류로 끝난 출력으로 방화벽을 다시 만들지 않는다)
# 포트는 port 줄과 listenaddress 줄(주소:포트)의 끝에서 모두 모은다. 숫자로 읽히지 않는 것이 하나라도 있으면 아래에서 건드리지 않는 쪽으로 간다.
if sshd_effective="$(sshd -T 2>/dev/null)"; then
  ssh_ports="$(awk '$1=="port"{print $2} $1=="listenaddress"{n=split($2, a, ":"); print a[n]}' <<<"$sshd_effective" | sort -u)"
fi
if [ -z "$ssh_ports" ] || grep -qvxE '[0-9]{1,5}' <<<"$ssh_ports"; then
  pending "방화벽: sshd 설정에서 SSH 포트를 읽지 못해서 방화벽 규칙을 건드리지 않았어요. sshd -T 가 되는지 확인한 뒤 다시 돌려 주세요."
else
  # 전부터 있던 허용 규칙이 남지 않게 규칙을 처음부터 다시 만든다 (reset 은 방화벽을 잠깐 끈다. 아래에서 허용을 넣은 뒤 다시 켠다)
  ufw --force reset >/dev/null
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  expected_ports=""
  for p in $ssh_ports; do ufw allow "${p}/tcp" >/dev/null; expected_ports="$expected_ports ${p}/tcp"; done
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
  expected_ports="$(printf '%s\n' $expected_ports 80/tcp 443/tcp | sort -u | paste -sd' ' -)"
  # ufw 가 알려 주는 지금 상태를 한 번 읽어 그 글로 판단한다 ('inactive' 가 'active' 로 읽히지 않게 줄 전체를 견준다)
  ufw_status="$(LC_ALL=C ufw status verbose 2>/dev/null || true)"
  actual_ports="$(printf '%s\n' "$ufw_status" | awk '$2=="ALLOW" || $3=="ALLOW" {print $1}' | sort -u | paste -sd' ' -)"
  echo "방화벽 허용(ufw status): ${actual_ports:-없음}"
  if ! grep -qx 'Status: active' <<<"$ufw_status"; then
    pending "방화벽: ufw 가 켜져 있지 않아요."
  elif ! grep -q '^Default: deny (incoming)' <<<"$ufw_status"; then
    pending "방화벽: 들어오는 연결의 기본값이 deny 가 아니에요."
  elif [ "$actual_ports" != "$expected_ports" ]; then
    pending "방화벽: 허용 목록이 기대한 것과 달라요 (기대: $expected_ports / 실제: ${actual_ports:-없음})."
  fi
fi
warn "서버 업체(Azure)의 네트워크 보안 그룹은 ufw 와 별개예요. 80·443 이 거기서도 열려 있어야 인증서가 발급돼요."

# ---- 8. 자동 보안 업데이트 ----
say "자동 보안 업데이트"
# 배포판의 파일(20auto-upgrades)은 건드리지 않고, 이름 순서로 그 뒤에 읽히는 이 스크립트의 파일에 적는다
cat > /etc/apt/apt.conf.d/99sumbada-auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
systemctl enable --now unattended-upgrades >/dev/null 2>&1 || pending "자동 보안 업데이트: unattended-upgrades 서비스를 켜지 못했어요."
systemctl is-enabled apt-daily-upgrade.timer >/dev/null 2>&1 || pending "자동 보안 업데이트: apt-daily-upgrade.timer 가 켜져 있지 않아요."
echo "자동 보안 업데이트 설정을 넣었어요. 커널 업데이트는 서버를 다시 켜야 적용돼요 (자동으로 다시 켜지 않게 둬요)."

# ---- 9. SSH: 키 로그인만 ----
say "SSH 비밀번호 로그인 끄기"
login_user="${SUDO_USER:-root}"
login_home="$(getent passwd "$login_user" | cut -d: -f6 || true)"
has_key=0
if [ -n "$login_home" ] && [ -f "$login_home/.ssh/authorized_keys" ] && grep -qE '^(ssh-|ecdsa-|sk-)' "$login_home/.ssh/authorized_keys"; then
  has_key=1
fi
if [ "$has_key" -ne 1 ]; then
  warn "${login_user} 계정에 SSH 공개 키(authorized_keys)가 없어서 비밀번호 로그인을 끄지 않았어요."
else
  dropin="/etc/ssh/sshd_config.d/00-sumbada.conf"
  # 이름을 00 으로 시작하게 한다: sshd 는 먼저 읽은 값을 쓰므로, 클라우드 기본 설정(50-cloud-init.conf)보다 앞서야 한다
  mkdir -p /etc/ssh/sshd_config.d
  cat > "$dropin" <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
EOF
  if sshd -t; then
    systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || pending "SSH: 새 설정을 sshd 가 다시 읽게 하지 못했어요 (systemctl reload ssh). 지금 돌고 있는 sshd 는 예전 설정일 수 있어요."
  else
    rm -f "$dropin"
    warn "sshd 설정 검사에 실패해서 이 스크립트의 설정 파일($dropin)을 지웠어요. 지금 돌고 있는 sshd 는 바꾸지 않았어요."
  fi
fi
# sshd -T 가 설정 파일에서 읽은 값으로 판단한다 (돌고 있는 sshd 가 다시 읽지 못했으면 위에서 '끝나지 않은 일' 에 넣었다)
# 보는 것은 전체 기본값 둘이다: 비밀번호 로그인과 키보드 대화식 로그인. Match 블록 안의 값은 보지 않는다.
# 그래서 /etc/ssh/sshd_config 와 /etc/ssh/sshd_config.d 의 파일 (링크 포함) 에 Match 로 시작하는 줄이 있거나 그 파일들을 읽지 못하면 '끝나지 않은 일' 에 넣는다.
# Include 로 불러오는 다른 폴더의 파일은 보지 않는다.
ssh_pw="$(sshd -T 2>/dev/null | awk '$1=="passwordauthentication"{print $2}' || true)"
ssh_kbd="$(sshd -T 2>/dev/null | awk '$1=="kbdinteractiveauthentication"{print $2}' || true)"
echo "SSH 비밀번호 로그인(sshd -T 값): ${ssh_pw:-알 수 없음}, 키보드 대화식 로그인: ${ssh_kbd:-알 수 없음}"
ssh_cfg=(/etc/ssh/sshd_config)
[ ! -d /etc/ssh/sshd_config.d ] || ssh_cfg+=(/etc/ssh/sshd_config.d)
match_rc=0
LC_ALL=C grep -RqiE '^[[:space:]]*Match[[:space:]]' "${ssh_cfg[@]}" 2>/dev/null || match_rc=$?
if [ "$match_rc" -eq 0 ]; then
  pending "SSH: sshd 설정에 Match 블록이 있어요. 그 안의 로그인 설정은 이 스크립트가 확인하지 않아요. 직접 확인해 주세요."
elif [ "$match_rc" -ne 1 ]; then
  pending "SSH: sshd 설정 파일을 읽지 못해서 Match 블록이 있는지 확인하지 못했어요. 직접 확인해 주세요."
fi
if [ "$ssh_pw" != "no" ] || [ "$ssh_kbd" != "no" ]; then
  if [ "$has_key" -ne 1 ]; then
    pending "SSH: ${login_user} 계정에 공개 키가 없어서 비밀번호 로그인이 아직 켜져 있어요. 키를 등록한 뒤 다시 돌려 주세요."
  else
    pending "SSH: 비밀번호 또는 키보드 대화식 로그인이 아직 켜져 있어요 (sshd -T 값: ${ssh_pw:-알 수 없음} / ${ssh_kbd:-알 수 없음}). /etc/ssh 설정을 확인해 주세요."
  fi
else
  echo "새 창에서 키로 접속되는지 꼭 확인해 주세요."
fi

# ---- 10. HTTPS 인증서 (맨 마지막) ----
# 가장 흔한 실패(서버 업체 방화벽에서 80 이 닫혀 있음, 도메인이 아직 이 서버를 가리키지 않음)가 위의 보안 설정을 막지 않게 맨 뒤에 둔다.
say "HTTPS 인증서 (certbot)"
cert_ok=1
if [ "$nginx_ok" -ne 1 ]; then
  cert_ok=0   # 위에서 '끝나지 않은 일' 에 넣었다. Nginx 를 건드리지 않았으므로 인증서도 받지 않는다
elif [ "$site_state" = "certbot" ]; then
  echo "설정 파일에 이 도메인의 인증서 경로가 이미 있어서 인증서를 새로 받지 않아요."
else
  # --agree-tos: Let's Encrypt 이용 약관에 동의한다는 뜻이다. --register-unsafely-without-email: 메일 없이 등록한다.
  # --keep-until-expiring: 이미 받은 인증서가 있으면 새로 받지 않고 Nginx 에 연결만 한다.
  if ! certbot --nginx --non-interactive --agree-tos --register-unsafely-without-email --redirect --keep-until-expiring -d "$DOMAIN"; then
    cert_ok=0
    pending "인증서: 받지 못했어요. 도메인이 이 서버를 가리키는지, 80번 포트가 서버 업체 방화벽에서도 열려 있는지 확인해 주세요."
  fi
fi
if [ "$cert_ok" -eq 1 ]; then
  nginx -t
  systemctl reload nginx
  # 인증서를 방금 받았든 전부터 있었든 같은 방법으로 확인한다: 이 서버의 443 에 이 도메인 이름으로 붙어 인증서 검증까지 되는지 본다
  # (응답 코드는 보지 않는다. 앱이 아직 켜지지 않았으면 502 가 나온다). 설정 파일과 프록시는 쓰지 않는다.
  if curl -q -sS --noproxy '*' -o /dev/null -m 10 --resolve "${DOMAIN}:443:127.0.0.1" "https://${DOMAIN}/"; then
    echo "이 서버의 443 번 포트에서 ${DOMAIN} 인증서로 HTTPS 연결이 되는 것을 확인했어요."
  else
    pending "HTTPS: 이 서버의 443 번 포트에 ${DOMAIN} 이름으로 HTTPS 연결이 되지 않아요. $SITE 와 인증서를 확인해 주세요."
  fi
  # 자동 갱신: 패키지가 만든 systemd 타이머를 켠다
  systemctl enable --now certbot.timer >/dev/null 2>&1 || pending "인증서 자동 갱신: certbot.timer 를 켜지 못했어요."
  if certbot renew --dry-run >/dev/null 2>&1; then
    echo "갱신 예행연습(dry-run)이 통과했어요."
  else
    pending "인증서 갱신 예행연습(certbot renew --dry-run)이 실패했어요. 80번 포트와 인증서 설정을 확인해 주세요."
  fi
fi

# ---- 끝: 끝나지 않은 일 ----
if [ "${#PENDING[@]}" -gt 0 ]; then
  printf '\n끝나지 않은 일 %d건:\n' "${#PENDING[@]}" >&2
  for item in "${PENDING[@]}"; do printf ' - %s\n' "$item" >&2; done
  die "위 일을 마친 뒤 이 스크립트를 다시 돌려 주세요."
fi
say "끝났어요. 다음: sudo bash deploy/make-env.sh → sudo bash deploy/update.sh <묶음> <sha256> <커밋해시>"
