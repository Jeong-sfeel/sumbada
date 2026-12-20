# 썸바다 배포 안내

썸바다는 **Node 서버 하나 + SQLite 파일 하나** 로 동작합니다. 그래서 "파일을 계속 보관할 수 있는 서버"라면 어디든 올릴 수 있어요.
가장 중요한 원칙: **`data/`, `uploads/`, `backups/` 세 폴더는 서버를 다시 시작해도 지워지지 않는 영구 디스크에 두세요.**

## 1. 로컬(내 PC)에서 실행

```bash
npm install
cp .env.example .env   # 윈도우 PowerShell 은 Copy-Item .env.example .env
# .env 를 열어 관리자 비밀번호 4개(ADMIN_OWNER_PASSWORD 등)를 직접 정해 적고 UTF-8 로 저장
npm start            # http://localhost:3000
```
- 처음 실행할 때(빈 DB)는 관리자 비밀번호 4개가 비어 있거나 10자보다 짧거나 공개된 옛 값이면 서버가 켜지지 않아요.
- Node 22.13 이상이 필요해요 (개발·검증 버전 24.18).
- 포트를 바꾸려면 `.env` 에 `PORT=8080`.

## 2. 환경변수 (`.env`)

`.env.example` 을 `.env` 로 복사해서 고칩니다. `.env` 는 압축·백업에 들어가지 않아요.

| 이름 | 기본값 | 설명 |
|---|---|---|
| `PORT` | 3000 | 서버 포트 |
| `HOST` | (비워 둠) | 서버가 듣는 주소. 비워 두면 모든 주소에서 들어요 (기본). Docker·프록시(Nginx 등) 뒤에서는 그대로 두세요. 이 PC 에서만 쓰려면 `127.0.0.1` (아래 VPS 의 `deploy/make-env.sh` 는 같은 서버의 Nginx 뒤라서 `127.0.0.1` 로 적어요) |
| `DATA_DIR` | `./data` | DB 폴더 (`sumbada.db`) |
| `UPLOADS_DIR` | `./uploads` | 업로드 이미지 (`media/`, `profile/`) |
| `BACKUPS_DIR` | `./backups` | 자동 백업 폴더 |
| `ANTHROPIC_API_KEY` | (비움) | 넣으면 AI 바다가 Claude 모드로 동작 |
| `ANTHROPIC_MODEL` | (비움 → `claude-opus-5-5`) | Claude 모델 바꾸기 |
| `ADMIN_OWNER_PASSWORD` 등 4개 | (없음, 반드시 정함) | `.env` 에 직접 정한 값. **처음 실행할 때만** 쓰이는 관리자 초기 비밀번호. 영문·숫자·`-`·`_` 로 10자 이상 (`#`·공백·따옴표는 읽는 도구마다 다르게 읽어요). 처음 실행할 때(빈 DB) 비어 있으면 서버가 켜지지 않음 |
| `DEMO_RESPONSE_DELAY_MS` | 3000 | 데모 상대 응답 지연 |
| `COOKIE_SECURE` | 0 | HTTPS 로 서비스하면 **1** (로그인 쿠키를 HTTPS 에서만 보냄) |
| `TRUST_PROXY` | 0 | Nginx·Render 같은 프록시 뒤라면 **1** (감사 로그에 실제 IP. 인증번호 요청의 IP 별 횟수 제한도 이 값에 기대요. 프록시가 `X-Forwarded-For`·`X-Forwarded-Proto` 와 원래 `Host` 를 서버로 넘겨야 실제 IP 와 공유 미리보기 이미지의 `https` 주소가 맞게 나와요) |
| `DEMO_PHONE_ONLY` | 0 | 공개 시연판이면 **1**. 데모 인증일 때 `010-0000` 으로 시작하는 번호만 인증번호를 받고 가입돼요. 인증 방식이 데모가 아니면 아무것도 바꾸지 않아요 |

## 3. 배포 전 체크리스트

- [ ] `.env` 에 직접 정한 관리자 초기 비밀번호 4개를 넣은 뒤 처음 실행 (첫 로그인 때 모두 바꾸게 돼요)
- [ ] HTTPS 적용 + `COOKIE_SECURE=1`, 프록시 뒤라면 `TRUST_PROXY=1`
- [ ] 관리자 [설정]에서 **데모 모드 끄기**·인증 방식 결정 (실제 서비스는 SMS 연동 필요 — `REFERENCE.md` 9절)
  - 데모 인증을 켠 채 공개하면 누구나 아무 번호로 가입할 수 있고, 그 번호가 이미 가입됐는지도 알 수 있어요. 시연용으로만 쓰세요. 공개 시연판에는 `.env` 에 `DEMO_PHONE_ONLY=1` 을 넣어 `010-0000` 으로 시작하는 번호만 가입되게 하세요.
- [ ] 데모 모드를 끌 때 홈페이지 FAQ·안전 타일·공지에 남은 데모 문구("기본 설정에서는 인증번호가 화면에 표시되고" 같은 문구. 시드는 `server/seed/site-content.js`·`posts.js`)를 관리자 [홈페이지 편집]·[게시판]에서 고치기. 공유 미리보기 그림(`public/assets/brand/og-1200x630.png`)에도 '데모' 글자가 박혀 있으니 새 그림으로 갈기
- [ ] 시연판에서 연결 요금(모의 결제)을 보여 주려면 관리자 [설정]에서 **연결 요금 켜기** (기본값은 끔. 실제 돈은 나가지 않아요)
- [ ] `data/ uploads/ backups/` 가 영구 디스크인지 확인
- [ ] `npm test`, `npm run e2e` 통과 확인

## 4. Docker

```bash
docker build -t sumbada .
docker run -d --name sumbada -p 3000:3000 \
  -v sumbada-data:/app/data -v sumbada-uploads:/app/uploads -v sumbada-backups:/app/backups \
  --env-file .env sumbada
```

## 5. 클라우드 예시

### Render
1. New → Web Service → 저장소 연결 (또는 Docker 이미지)
2. Build `npm ci`, Start `node server/index.js`
3. **Disks**: 디스크를 `/var/data` 에 붙이고 `DATA_DIR=/var/data/db`, `UPLOADS_DIR=/var/data/uploads`, `BACKUPS_DIR=/var/data/backups` 로 지정
4. Environment 에 `COOKIE_SECURE=1`, `TRUST_PROXY=1` 와 직접 정한 관리자 비밀번호 4개(`ADMIN_*_PASSWORD`) 추가

### Railway
Dockerfile 로 배포하고 **Volume** 을 `/app/data` 에 붙인 뒤 `UPLOADS_DIR=/app/data/uploads`, `BACKUPS_DIR=/app/data/backups` 로 한 볼륨에 모으면 편해요.

### Fly.io
`fly launch` (Dockerfile 사용) → `fly volumes create sumbada_data` → `fly.toml` 의 `[mounts]` 에 `destination = "/app/data"` → 위와 같이 경로 환경변수 지정. 인스턴스는 **1대**로 유지하세요 (SQLite 파일 하나를 여러 대가 같이 쓰면 안 됨).

### VPS (Ubuntu + Nginx)
`scripts\make-zip.ps1` (Windows PowerShell) 은 서버로 올릴 zip 을 만듭니다 (아래 `deploy/` 스크립트는 zip 이 아니라 `git archive` 묶음을 씁니다). 이 스크립트는 git 이 추적하는 파일만 담고, 그 가운데 .env·data·backups·uploads 안의 파일은 뺍니다 (아래 순서로 봐요. ① 저장소 맨 위의 data/·backups/ 아래는 모두 빼요 (그 안의 `.env.example` 도 담지 않아요). ② 경로의 마지막이 아닌 어느 칸이든 (폴더 이름이어도) 이름이 .env 이거나 .env. 으로 시작하면 대소문자를 가리지 않고 빼요 (uploads/.env.local/.gitkeep 처럼 uploads 안이어도 빠져요). ③ 저장소 맨 위의 uploads 안에서는 `.gitkeep` 만 담아요. ④ 마지막 이름이 .env 이거나 .env. 으로 시작하면 대소문자를 가리지 않고 빼요. 예외는 하나, 마지막 이름이 정확히 `.env.example` 인 파일이고 그 앞 칸에 그런 이름이 없을 때예요 (docs/data/ 처럼 더 깊은 곳의 data 폴더에는 ①·③ 이 닿지 않아요). 설정으로 이름을 바꾼 폴더는 추적하지 않는 한 담기지 않아요). 뺀 파일이 있으면 실행할 때 알려 줘요.
`deploy/` 의 스크립트로 새 Ubuntu 서버(22.04·24.04) 한 대를 세팅하고 코드를 올립니다. 서버 이름(도메인)이 그 서버를 가리켜야 하고, 서버 업체의 방화벽(예: Azure 네트워크 보안 그룹)에서도 22·80·443 을 열어 두어야 해요 (서버 안의 `ufw` 와는 따로 설정해요).

1. 이 PC 에서 올릴 커밋의 묶음을 만들고 sha256 을 확인해 서버로 올립니다. `-c core.autocrlf=false` 는 묶음 안의 줄바꿈이 윈도우 방식(CRLF)으로 바뀌지 않게 해요.
   ```bash
   git -c core.autocrlf=false archive --format=tar.gz -o sumbada.tar.gz <커밋해시>
   sha256sum sumbada.tar.gz        # 윈도우 PowerShell 은 Get-FileHash sumbada.tar.gz -Algorithm SHA256
   scp sumbada.tar.gz <사용자>@<서버주소>:~/
   ```
2. 서버에서 처음 한 번 (이 순서로. 앞 줄이 오류로 끝났으면 다음 줄로 가지 마세요). 올린 묶음을 root 만 쓰는 폴더로 옮겨 거기서 sha256 을 확인하고, 거기에 풀어, 거기의 스크립트를 실행합니다. `setup-server.sh` 를 돌리면 Let's Encrypt 이용 약관에 동의하게 돼요. 메일 주소는 받지 않아서 인증서 만료 알림 메일은 오지 않아요.
   ```bash
   sudo install -d -m 700 /root/sumbada-src
   sudo cp ~/sumbada.tar.gz /root/sumbada-src/
   sudo bash -c 'cd /root/sumbada-src && echo "<sha256>  sumbada.tar.gz" | sha256sum -c - && tar -xzf sumbada.tar.gz --no-same-owner'
   sudo bash /root/sumbada-src/deploy/setup-server.sh <서버주소>
   sudo bash /root/sumbada-src/deploy/make-env.sh
   sudo bash /root/sumbada-src/deploy/update.sh /root/sumbada-src/sumbada.tar.gz <sha256> <커밋해시>
   ```
   `update.sh` 가 서비스를 켜는 단계예요. 새 데이터베이스는 데모 모드로 시작해요 (인증번호가 화면에 나와요). `make-env.sh` 가 `DEMO_PHONE_ONLY=1` 을 넣어 두므로, 이 서버는 처음 켜질 때부터 데모 인증에서 `010-0000` 으로 시작하는 번호만 받아요 (`update.sh` 는 첫 설치 때 이 줄이 없으면 서비스를 켜지 않고 멈춰요). 시연이 아니라 실제 서비스로 열려면 위 3절 체크리스트대로 데모 모드를 끄고 인증 방식을 정한 **뒤에** 주소를 알리세요.
3. 관리자 초기 비밀번호는 서버에 접속한 사용자가 자기 터미널에서 `/opt/sumbada/.env` 의 `ADMIN_*_PASSWORD` 줄을 읽어 쓰고, 첫 로그인도 직접 해서 바꿉니다. 값을 채팅·기록·저장소에 붙이지 마세요.
4. 이 PC 에서 점검합니다 (읽기만 해요. 로그인·가입은 시도하지 않아요).
   ```bash
   node deploy/check-live.mjs https://<서버주소>
   ```
5. 백업을 실제로 복원해 봅니다 (서버에서). 운영 데이터를 바꾸지 않고 임시 폴더에 복원해 표별 줄 수를 견줘요. 이미지를 모두 뺀 백업(`filesSkipped`)이거나 담지 못한 이미지(`missingImages`)가 하나라도 있는 백업이면 실패로 끝나요. 되돌린 표가 가리키는 이미지가 되돌린 폴더에 하나라도 없어도 실패로 끝나요.
   ```bash
   cd /opt/sumbada/app && sudo -u sumbada /usr/local/bin/node deploy/restore-check.mjs
   ```
6. 다음 업데이트는 1번을 새 커밋으로 다시 하고, 서버에서 `sudo bash /opt/sumbada/app/deploy/update.sh ~/sumbada.tar.gz <sha256> <커밋해시>` 를 돌립니다.

이 스크립트들은 **새로 만든 Ubuntu 서버 한 대**를 위한 것이에요. 이미 설정된 서버를 맞춰 주는 일은 하지 않아요. 서버에 이미 있던 것도 바꿔요: 설치된 패키지를 올리고, 방화벽 규칙은 처음부터 다시 만들고, 서비스 설정 파일(`/etc/systemd/system/sumbada.service`)은 덮어쓰고, 스왑 파일을 만들 때는 `/etc/fstab` 에 그 줄이 없으면 한 줄을 덧붙이고, 이 스크립트만 쓰는 이름의 설정 파일(`/etc/apt/apt.conf.d/99sumbada-auto-upgrades`, `/etc/ssh/sshd_config.d/00-sumbada.conf`)은 다시 쓰거나 지우고, `/opt/sumbada` 의 코드 폴더(`app`, `app.new`, `app.prev`, `app.failed`)는 지우거나 옮기고, 업데이트 직전 사본 폴더(`/var/lib/sumbada/pre-update`)에 남은 만들다 만 것(`.tmp-` 로 시작하는 이름)은 지우고, 이 서비스의 폴더는 소유자와 권한을 다시 맞추고, 인증서를 받을 때는 certbot 이 그 도메인 이름의 Nginx 설정을 고쳐요. Node 자리, Nginx 의 이 사이트 설정, `/swapfile`, `sumbada` 사용자가 이미 있을 때 하는 일은 아래에 적었어요.

스크립트가 하는 일:
- `setup-server.sh <서버주소>`: 패키지 갱신, Node.js(공식 바이너리, sha256 대조. 설치 표시 파일이 이 버전·해시와 같고, `node`·`npm`·`npx` 링크가 그 설치 폴더를 가리키며, 링크를 끝까지 따라간 곳이 그 폴더 안의 실행할 수 있는 파일이면 다시 받지 않아요), Nginx·certbot·ufw·자동 보안 업데이트 설치, 스왑 1GiB(켜진 스왑이 없을 때. 켜진 스왑이 없는데 `/swapfile` 이 이미 있으면 그 파일을 켜거나 바꾸지 않고 끝나지 않은 일로 알려요), 서비스 사용자 `sumbada`(로그인 셸 없음. 그 이름의 사용자가 이미 있는데 로그인 셸이 `/usr/sbin/nologin` 이 아니면 멈춰요. 그룹 `sumbada` 에 `sumbada` 말고 다른 사용자가 있어도 멈춰요 — 그 그룹이 관리자 초기 비밀번호가 든 `.env` 를 읽으므로), systemd 서비스(부팅 때 시작, 꺼지면 다시 켬. 데이터베이스 파일이 없거나 비어 있으면 켜지지 않아요 — 빈 데이터베이스가 새로 만들어지지 않게. 첫 설치의 데이터베이스 파일은 `update.sh` 가 만들어요), Nginx 설정, 방화벽(규칙을 처음부터 다시 만들어 SSH·80·443 만 허용. `sshd -T` 로 SSH 포트를 읽지 못하면 방화벽 규칙을 건드리지 않고 끝나지 않은 일로 알려요), 자동 보안 업데이트 설정, SSH 비밀번호·키보드 대화식 로그인 끄기(로그인한 계정에 공개 키가 있을 때만), 마지막으로 HTTPS 인증서와 갱신 타이머. 끝나지 않은 일이 하나라도 있으면 목록을 보여 주고 오류로 끝나요. 다시 돌려도 이미 있는 사용자·스왑·인증서와 폴더의 내용은 그대로 둬요 (폴더의 소유자와 권한은 다시 맞춰요). Nginx 에서 이 스크립트가 직접 만드는 것은 둘이에요: 설정 파일(`/etc/nginx/sites-available/sumbada`)과 그것을 켜는 링크(`/etc/nginx/sites-enabled/sumbada`)는 없을 때만 새로 만들어요. 이미 있는 설정 파일이 이 스크립트가 쓰는 내용과 같으면 그대로 두고 이어 가요. 내용이 다르면, 켜는 링크가 이미 그 파일을 가리키고 그 파일에서 `ssl_certificate` 가 든 줄이 모두 이 도메인의 인증서 파일(`fullchain.pem`·`privkey.pem`) 경로 하나만 적은 줄일 때만 그대로 두고 이어 가요 (certbot 이 고친 모양이에요. 파일을 끝까지 읽지 못하면 그 밖의 모양으로 봐요. `include` 로 불러오는 다른 파일은 보지 않아요). 그 밖의 모양이거나 링크 자리에 다른 것이 있으면 Nginx 의 파일을 하나도 바꾸지 않고 끝나지 않은 일로 알려요 (직접 확인하고 치운 뒤 다시 돌려요). Nginx 의 기본 사이트(`sites-enabled/default`)는 이 스크립트가 건드리지 않아요. 인증서를 받을 때는 certbot 이 그 도메인 이름의 Nginx 설정에 HTTPS 설정을 넣어요. 그 조건이 아닌데 `/usr/local/bin` 에 `node`·`npm`·`npx` 나 Node 설치 폴더·표시 파일이 이미 있으면, Node 를 받지 않고 그 자리에서 멈춰요 (지우거나 바꾸지 않아요. 지난 실행이 Node 설치 중에 끊긴 경우도 같아요). 인증서 단계 뒤에는 이 서버의 443번 포트에 그 도메인 이름으로 HTTPS 연결이 되는지 확인하고, 안 되면 끝나지 않은 일로 알려요.
- `make-env.sh`: `/opt/sumbada/.env` 를 만듭니다 (`HOST=127.0.0.1`, `COOKIE_SECURE=1`, `TRUST_PROXY=1`, `DEMO_PHONE_ONLY=1`, 데이터 폴더 세 곳, 이 서버에서 무작위로 만든 관리자 초기 비밀번호 4개). 값은 화면에 나오지 않고, Claude API 키는 넣지 않아요. 파일은 소유자 root, 그룹 `sumbada`, 권한 640 이에요 (앱은 읽기만 해요). 파일이 이미 있거나 그룹 `sumbada` 에 `sumbada` 말고 다른 사용자가 있으면 아무것도 바꾸지 않고 멈춰요.
- `update.sh <묶음> <sha256> <커밋해시>`: 묶음을 root 만 쓰는 `/opt/sumbada/incoming` 에 복사해 그 사본의 sha256 과 사본 안의 커밋 해시가 인자와 같을 때만 진행하고, 끝까지 그 사본만 써요. `/opt/sumbada/.env` 는 단순한 모양만 받아요 (빈 줄, `#` 로 시작하는 줄, `이름=값`. 값에는 영문·숫자와 `_ . / : = -` 만 쓸 수 있고, 줄 앞 공백·따옴표·역슬래시·윈도우 줄 끝이 있거나 같은 이름이 두 번 있으면 아무것도 바꾸지 않고 멈춰요). 서비스는 주소·포트와 데이터 폴더 세 곳을 서비스 파일(`sumbada.service`)에 적힌 고정 값으로 켜져요 (`.env` 의 같은 이름은 `npm run backup` 처럼 손으로 돌리는 도구가 읽어요). 설치된 서비스 파일의 `ExecStartPre`·`ExecStart` 줄이나 `.env` 의 데이터 폴더 세 곳이 아래 배치와 다르거나, 돌고 있는 서비스가 다른 경로로 켜져 있어도 아무것도 바꾸지 않고 멈춰요. 코드 폴더의 코드가 지난번에 켜서 응답을 확인한 코드(`/opt/sumbada/verified-commit` 에 적힌 커밋 해시)와 다르면 새 코드를 넣지 않고 멈춰요 (지난 실행이 확인 전에 끊긴 경우예요). 이미 설치된 서버인데 데이터베이스 파일이 없거나 비어 있어도 멈춰요. 새 폴더에 풀어 `npm ci --omit=dev` 까지 한 뒤 서비스를 멈추고 (멈춘 것을 확인하지 못하면 폴더를 옮기지 않아요), 이미 설치된 서버라면 데이터베이스 파일 사본(백업 도구가 데이터베이스를 열기 전에 만들어요), `npm run backup` 과 같은 백업(JSON), 업로드 폴더 묶음(tar)을 앱 사용자 권한으로 `/var/lib/sumbada/pre-update/<시각>/` 폴더 하나에 남겨요 (셋 다 만들어졌을 때만 남아요. 데이터베이스 파일 사본은 `sumbada.db` 와, 있으면 `sumbada.db-wal`·`sumbada.db-shm` 이에요. 이 사본을 제자리에 넣을 때는 서비스를 멈춘 뒤 데이터 폴더의 그 세 이름을 모두 다른 폴더로 옮기고, 사본의 파일을 있는 대로 모두 앱 사용자 권한으로 (예: `sudo -u sumbada cp`) 넣으세요. 하나만 바꾸면 내용이 섞여요. 이 사본은 자동으로 지워지지 않으니, 디스크가 모자라면 오래된 폴더를 직접 지우세요. JSON 백업은 자동 백업 폴더에도 자동 백업으로 한 개 늘어요. 자동 백업은 최근 14개만 두므로, 자동 백업이 이미 14개 있으면 그 가운데 가장 오래된 것이 하나 지워져요. 서비스가 켜질 때마다 자동 백업을 한 번 시도하므로, 업데이트 한 번에 오래된 자동 백업이 여러 개 지워질 수 있어요). 그다음 코드 폴더를 갈아 끼우고 (첫 설치라면 빈 데이터베이스 파일을 만든 뒤) 서비스를 켜요. 서비스의 주 프로세스가 3000번 포트를 듣고 `http://127.0.0.1:3000/` 이 200 을 주고, 그 커밋 해시를 `/opt/sumbada/verified-commit` 에 적었을 때만 성공으로 봐요. 하나라도 안 되면 새 코드를 멈추고, 멈춘 것을 확인한 뒤 이전 코드로 되돌리고 오류로 끝나요 (멈춘 것을 확인하지 못하면 되돌리지 않고 새 코드가 코드 폴더에 남은 채 오류로 끝나요. 첫 설치라 이전 코드가 없으면 서비스를 멈추고 새 코드를 `/opt/sumbada/app.failed` 로 옮긴 뒤 오류로 끝나요. 그때 만든 데이터베이스 파일(`sumbada.db` 와, 있으면 `sumbada.db-wal`·`sumbada.db-shm`)이 남아 있으면 모두 함께 다른 폴더로 옮긴 뒤에 다시 돌릴 수 있어요 (하나만 옮기면 안 돼요). 데이터베이스는 되돌아가지 않아요). 이전 코드는 `/opt/sumbada/app.prev` 에 한 벌 남고, 지금 코드의 커밋 해시는 `/opt/sumbada/app/REVISION` 에 적혀요. 백업 경고는 화면에 내지 않고 `/opt/sumbada/incoming` 의 파일에 적어요.
코드는 `/opt/sumbada/app`, 설정은 `/opt/sumbada/.env`, 데이터는 `/var/lib/sumbada/{data,uploads,backups}` 에 있어요 (코드 폴더를 갈아 끼워도 데이터는 그대로예요).
위 스크립트 없이 직접 설정한다면 (스크립트는 `deploy/nginx-sumbada.conf` 를 써요) Nginx 는 `proxy_pass http://127.0.0.1:3000;` 와 `client_max_body_size 10m;`(이미지 업로드), HTTPS 는 certbot 으로 적용하세요. 같은 `server` 안에 `proxy_set_header Host $host;`, `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`, `proxy_set_header X-Forwarded-Proto $scheme;` 도 넣으세요 (`TRUST_PROXY=1` 일 때 서버가 이 값으로 접속 IP 와 공유 미리보기 이미지 주소를 정해요).
백업 되돌리기(`POST /api/admin/backup/restore`, 파일 최대 200MB)를 쓰려면 그 주소에만 `client_max_body_size` 를 더 크게 잡으세요 (예: `location = /api/admin/backup/restore { client_max_body_size 210m; proxy_pass http://127.0.0.1:3000; }`. 앱의 한도는 파일 하나에 200MiB 이고 Nginx 의 값은 요청 전체에 걸리므로 여유를 둬요). `proxy_set_header` 는 `location` 안에 하나라도 있으면 위 단계의 것을 물려받지 않으니 `server` 안에 한 번만 두세요.

## 6. Vercel 은?

Vercel 같은 서버리스는 요청이 끝나면 파일이 사라져서 **SQLite 파일과 업로드 이미지를 보관할 수 없어요.** 그대로는 맞지 않습니다.
Vercel 로 가려면 DB 를 Supabase(Postgres)로, 이미지를 Supabase Storage 로 옮겨야 해요 → `REFERENCE.md` 9절 "버전업 경로".

## 7. 백업과 복구

- 서버는 시작할 때와 24시간마다 `backups/auto-YYYYMMDD-HHmmss.json` 을 만들고 **최근 14개**를 남겨요 (회원 포함). 같은 초에 또 만들면 이름 끝에 -2, -3 이 붙어요.
- 관리자 [백업]에서 내려받기·복원. 복원 직전 상태는 `backups/pre-restore-*.json` 으로 자동 저장돼요.
- 서버 밖 보관: 주기적으로 `backups/` 폴더 또는 [DB 파일 받기]로 받은 `.db` 를 다른 저장소에 복사하세요. 그 `.db` 에는 관리자 비밀번호 해시·회원 개인정보가 들어 있으니 비공개이거나 암호화된 곳에만 두세요. `backups/` 의 자동 JSON(회원 포함)에도 회원 개인정보와 회원 비밀번호 해시가 들어 있으니 이것도 비공개 저장소에만 두세요.
- 이미지는 `uploads/` 폴더에 있어요. JSON 백업에는 표(미디어 보관함 목록, 회원 포함이면 회원 사진)가 가리키는 이미지 파일만 담기고 (서버에 파일이 없거나 이름이 이미지 이름 규칙(영문·숫자·`.`·`_`·`-` 로 되고 점으로 시작하지 않는 jpg·jpeg·png·webp·gif)에 맞지 않는 이미지는 빼고 `missingImages` 로 알려요), 이미지 합계가 50MB 를 넘으면 이미지를 모두 빼고, `.db` 에는 이미지가 들어가지 않으니 `uploads/` 폴더도 따로 복사해 보관하세요. 이미지를 지웠는데 파일을 지우지 못한 경우(`uploads/media`)와 회원이 사진을 바꾼 뒤 옛 사진 파일을 지우지 못한 경우(`uploads/profile`)에는 그 파일이 서버에 남고 자동으로 치워지지 않아요. JSON 백업에는 담기지 않지만 `uploads/` 폴더를 통째로 복사하는 백업에는 함께 들어가요. 지우다 실패하면 서버 로그에 파일 경로나 이름이 남으니 직접 지워 주세요. 옛 사진 경로가 앱이 쓰는 `/uploads/profile/<이름>` 모양이 아니거나 다른 회원이 같은 경로를 쓰고 있으면 파일을 일부러 지우지 않고 로그도 남지 않아요. 대소문자만 다른 경로는 같은 경로로 봐요 (윈도우·맥의 폴더에서는 같은 파일이라서요). 미디어 보관함에서도 이름이 대소문자만 다른 다른 줄이 남아 있으면 줄만 지우고 파일은 지우지 않으며, 서버 로그에 한 줄이 남아요. DB 에 이미지 이름·사진 경로 규칙에 맞지 않거나 중복된 값이 있으면 (대소문자만 다른 이름도 중복이에요. 앱이 직접 만들지 않는 값이라 옛 버전의 백업을 되돌렸거나 DB 를 직접 고친 데이터에서만 생겨요) 그 상태로 만든 백업은 — 자동 백업과 되돌리기 직전·초기화 직전 백업도 — 화면의 [백업으로 되돌리기] 가 거절해요. 서버 로그에 한 줄이 남고 백업 파일 안의 `missingImages` 에 그 값이 적혀요.
- 완전 초기화: `npm run reset`. 서버를 먼저 꺼 주세요. 실행할 때와 지우기 직전에 서버가 응답하는지 확인하지만, 모든 경우를 잡지는 못해요. (관리자 계정·감사 로그도 지워지고, 지우기 전 `pre-reset-*.json` 백업에는 관리자 계정·감사 로그가 들어가지 않아요).

## 8. 업데이트

1. 관리자 [백업]에서 회원 포함 백업(JSON)과 DB 파일(.db)을 받아 두고, 서버의 `uploads/` 폴더도 따로 복사해 둡니다.
2. 새 버전 파일로 바꾸고 `npm ci --omit=dev` → 재시작 (위 VPS 서버라면 `deploy/update.sh`).
3. DB 구조가 바뀌는 버전이면 `server/db.js` 의 `SCHEMA_VERSION` 을 올려요. 서버를 켤 때 DB 의 `PRAGMA user_version` 이 그보다 낮으면 `migrate()` 가 `server/schema.sql` 을 실행하고 `user_version` 을 맞춰요. 다만 `migrate()` 는 `server/schema.sql` 을 다시 실행할 뿐이라, 이미 있는 표에 열을 더하는 변경은 따로 마이그레이션 코드가 필요해요.
4. **주의:** 관리자 비밀번호를 `.env` 에서 받도록 바뀌기 전에 만든 DB 를 이어 쓰면 관리자 계정이 예전 초기 비밀번호로 만들어졌을 수 있어요. 업데이트한 뒤 관리자 4명의 비밀번호를 바로 바꾸거나, `npm run reset` 으로 새로 시작하세요. 라이브 서버는 빈 데이터 폴더로 시작하고, 내 PC 의 `data/` 를 서버로 복사하지 마세요.
