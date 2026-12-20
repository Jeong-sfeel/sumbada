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
| `HOST` | (비워 둠) | 서버가 듣는 주소. 비워 두면 모든 주소에서 들어요 (기본). Docker·프록시(Nginx 등) 뒤에서는 그대로 두세요. 이 PC 에서만 쓰려면 `127.0.0.1` |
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
서버로 올릴 압축 파일은 `scripts\make-zip.ps1` (Windows PowerShell) 로 만듭니다. 이 스크립트는 git 이 추적하는 파일만 담고, 그 가운데 .env·data·backups·uploads 안의 파일은 뺍니다 (아래 순서로 봐요. ① 저장소 맨 위의 data/·backups/ 아래는 모두 빼요 (그 안의 `.env.example` 도 담지 않아요). ② 경로의 마지막이 아닌 어느 칸이든 (폴더 이름이어도) 이름이 .env 이거나 .env. 으로 시작하면 대소문자를 가리지 않고 빼요 (uploads/.env.local/.gitkeep 처럼 uploads 안이어도 빠져요). ③ 저장소 맨 위의 uploads 안에서는 `.gitkeep` 만 담아요. ④ 마지막 이름이 .env 이거나 .env. 으로 시작하면 대소문자를 가리지 않고 빼요. 예외는 하나, 마지막 이름이 정확히 `.env.example` 인 파일이고 그 앞 칸에 그런 이름이 없을 때예요 (docs/data/ 처럼 더 깊은 곳의 data 폴더에는 ①·③ 이 닿지 않아요). 설정으로 이름을 바꾼 폴더는 추적하지 않는 한 담기지 않아요). 뺀 파일이 있으면 실행할 때 알려 줘요.
```bash
# 서버에서
sudo apt install -y nodejs npm nginx   # Node 22.13+ 가 필요하면 NodeSource 사용
cd /srv && unzip sumbada_v1.zip && cd sumbada && npm ci --omit=dev
cp .env.example .env && nano .env      # 직접 정한 관리자 비밀번호 4개를 서버에서 만들어 넣기·COOKIE_SECURE=1·TRUST_PROXY=1
npx pm2 start server/index.js --name sumbada && npx pm2 save
```
Nginx 는 `proxy_pass http://127.0.0.1:3000;` 와 `client_max_body_size 10m;`(이미지 업로드), HTTPS 는 certbot 으로 적용하세요. 같은 `location` 에 `proxy_set_header Host $host;`, `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`, `proxy_set_header X-Forwarded-Proto $scheme;` 도 넣으세요 (`TRUST_PROXY=1` 일 때 서버가 이 값으로 접속 IP 와 공유 미리보기 이미지 주소를 정해요).
백업 되돌리기(`POST /api/admin/backup/restore`, 파일 최대 200MB)를 쓰려면 그 주소에만 `client_max_body_size` 를 더 크게 잡으세요 (예: `location /api/admin/backup/restore { client_max_body_size 200m; proxy_pass http://127.0.0.1:3000; }`).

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
2. 새 버전 파일로 바꾸고 `npm ci --omit=dev` → 재시작.
3. DB 구조가 바뀌는 버전이면 `server/db.js` 의 `SCHEMA_VERSION` 을 올려요. 서버를 켤 때 DB 의 `PRAGMA user_version` 이 그보다 낮으면 `migrate()` 가 `server/schema.sql` 을 실행하고 `user_version` 을 맞춰요. 다만 `migrate()` 는 `server/schema.sql` 을 다시 실행할 뿐이라, 이미 있는 표에 열을 더하는 변경은 따로 마이그레이션 코드가 필요해요.
4. **주의:** 관리자 비밀번호를 `.env` 에서 받도록 바뀌기 전에 만든 DB 를 이어 쓰면 관리자 계정이 예전 초기 비밀번호로 만들어졌을 수 있어요. 업데이트한 뒤 관리자 4명의 비밀번호를 바로 바꾸거나, `npm run reset` 으로 새로 시작하세요. 라이브 서버는 빈 데이터 폴더로 시작하고, 내 PC 의 `data/` 를 서버로 복사하지 마세요.
