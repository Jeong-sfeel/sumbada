# 썸바다 DB 구성 (SQLite · `server/schema.sql` v2)

- 엔진: Node 내장 `node:sqlite` (파일 하나: `data/sumbada.db`, WAL 모드)
- 시각 값은 모두 epoch **밀리초**(INTEGER), 날짜 키는 한국 시간 `YYYY-MM-DD`
- JSON 값은 TEXT 컬럼에 문자열로 저장 (`j()` / `pj()` 도우미)
- 스키마 버전은 `PRAGMA user_version` 으로 관리 (서버 시작 시 `migrate()`). v2 는 연결 요금 표 둘(`connections`·`connection_payments`)을 더했어요. v1 DB 로 서버를 켜면 두 표가 더해지고, 있던 줄은 그대로예요

## 관계 한눈에 보기

```
users ─┬─< user_sessions
       ├─< interview_messages
       ├── pref_weights (1:1, 학습 가중치)
       ├─< learning_events (학습 기록)
       ├─< daily_picks (하루 1명)
       ├─< decisions (from_id → to_id: accept / pass / interest)
       ├─< matches (user_a < user_b) ─┬─< messages
       │                              ├─< appointments ─< feedback
       │                              ├── connections (0~1줄, 연결 요금)
       │                              └─< connection_payments (user_id → users, 모의 결제 장부)
       ├─< reports (reporter_id, target_id)
       └─< blocks (user_id, target_id)
venues ─< appointments.venue_id
admins ─< admin_sessions ;  audit_log (actor_id → admins)
content_draft (1행) ;  content_versions (버전 스냅샷) ;  site_state('published_version')
posts ─< post_revisions ;  media ;  inquiries ;  app_settings ;  demo_queue
```

## 회원

| 표 | 주요 컬럼 | 설명 |
|---|---|---|
| `users` | `phone`(UNIQUE, 숫자만), `password_hash`(scrypt), `real_name`(비공개), `nickname`(UNIQUE), `gender`, `seeking`(M/F/ANY), `birth_year`, `district`, `job_type`, `org`(인증 이메일, 비공개), `badge_type`, `badge_verified`, `intro`, `ideal_type`, `keywords`·`traits`·`vals`·`lifestyle`·`pref`·`availability`(JSON), `photo_path`, `is_demo`, `status`(active/suspended), `suspend_reason`, `interview_done`, `demo_day_offset`, `created_at`, `last_active_at` | 회원·데모 프로필. `vals` 는 연애관(SQL 예약어 `values` 를 피한 이름) |
| `verifications` | `target`, `purpose`(phone/email), `code_hash`(sha256), `attempts`, `expires_at`, `verified_at`, `token`(1회용), `token_expires_at`, `used_at` | 인증번호(5분·5회)와 가입용 토큰(30분) |
| `user_sessions` | `token_hash`(PK), `user_id`, `expires_at` | 쿠키 `sb_user` 의 sha256, 7일 |

## AI · 학습

| 표 | 주요 컬럼 | 설명 |
|---|---|---|
| `interview_messages` | `user_id`, `role`(bada/user), `step_key`, `content` | 인터뷰 대화. `step_key='draft'` 행에 초안 JSON |
| `pref_weights` | `user_id`(PK), `weights`(JSON 8항목), `bias` | 현재 학습 모델 |
| `learning_events` | `user_id`, `candidate_id`, `signal`(accept/pass/interest/feedback), `reward`, `pass_reason`, `predicted`, `weights_before`, `weights_after`, `bias_after` | 학습 이력 (마이페이지 차트·표) |
| `daily_picks` | (`user_id`,`day_key`) PK, `candidate_id`, `score`, `reason`(JSON), `source`(top/explore/incoming/intro), `action`, `acted_at` | 하루 1명 고정. `intro` = 나를 먼저 소개받은 회원이거나, 상대가 나를 고르면서 함께 써 준 줄 |
| `decisions` | `from_id`, `to_id`, `kind`, `reason`, `day_key`, UNIQUE(from,to,kind) | 수락·패스·관심 표시 |

## 매칭 · 만남

| 표 | 주요 컬럼 | 설명 |
|---|---|---|
| `matches` | `user_a` < `user_b`, UNIQUE | 서로 긍정이면 생성 |
| `messages` | `match_id`, `sender_id`, `body`(필터 후), `filtered`, `reasons`(JSON), `read_at` | 대화 |
| `appointments` | `match_id`, `slot_key`('YYYY-MM-DD|evening'), `starts_at`, `venue_id`, `reason`, `status`(proposed/confirmed/done/cancelled), `proposed_by`, `confirmed_a`, `confirmed_b`, `met_by` | 약속 |
| `feedback` | `appointment_id`, `from_id`, `to_id`, `rating`(1~5), `again`, `tags`(JSON), `comment`, UNIQUE(appointment, from) | 만남 후 피드백 (학습률 ×2) |
| `reports` | `reporter_id`, `target_id`, `match_id`, `reason`, `detail`, `status`, `action`(warn/suspend/dismiss), `admin_note`, `handled_by` | 신고 |
| `blocks` | (`user_id`,`target_id`) PK | 차단 (양방향으로 추천·대화 차단) |

## 연결 요금 (모의 결제)

| 표 | 주요 컬럼 | 설명 |
|---|---|---|
| `connections` | `match_id`(PK, → `matches`), `status`(waiting/connected/expired), `round`(회차, 1부터), `deadline_at`(마감), `a_pressed_at`·`b_pressed_at`(누른 시각, `matches.user_a`·`user_b` 쪽), `a_quote_kind`·`b_quote_kind`(free/paid)·`a_quote_amount`·`b_quote_amount`(누를 때 기록한 견적), `a_press_seq`·`b_press_seq`(누름 수, 기본 0. 그쪽 누름을 기록할 때마다 1 오르고, 취소의 기준값으로 써요), `connected_at`, `created_at` | 매칭 하나에 많아야 한 줄. 요금이 켜져 있을 때 생긴 매칭에만 있고, 줄이 없는 매칭은 열린 대화방이에요. 마감이 지나 `expired` 가 되면 두 쪽의 누름·견적 칸을 비워요. 취소·마감·다시 열기·연결·요금 끄기는 누름 수를 낮추지 않아요. 백업을 되돌리면 백업에 든 값이 돼요. 규칙은 `server/services/connections.js` |
| `connection_payments` | `match_id`(→ `matches`), `user_id`(→ `users`), `kind`(free/paid), `amount`(원), `trial`(상대가 가상 프로필이면 1), `mock`(앱이 쓰는 값은 1: 모의 결제), `created_at`, UNIQUE(match, user) | 연결될 때 실제 회원마다 한 줄 (가상 프로필 쪽 줄은 없어요). 돈이 오가지 않는 모의 결제 기록이에요. 요금을 끄면서 연 줄에는 장부 줄이 없어요 |

## 운영

| 표 | 주요 컬럼 | 설명 |
|---|---|---|
| `venues` | `name`, `district`, `kind`(카페/식당/산책), `lat`, `lng`, `description`, `is_public`, `visible` | 만남 장소 (공개·표시된 것만 추천) |
| `inquiries` | `name`, `contact`, `message`, `status`(new/in_progress/done) | 홈페이지 문의. 처리 완료 후 1년(`status='done'` 이고 `updated_at` 이 365일 넘게 지남. 같은 상태로 다시 저장하면 `updated_at` 은 바뀌지 않음)이 지나면 (new·in_progress 는 지우지 않음) 서버가 시작할 때와 24시간마다 지움 (회원 포함 백업을 되돌릴 때에도 같은 거래 안에서 한 번 지움) |
| `app_settings` | `key`, `value`(JSON) | 데모 모드·수락률·관심 한도·출생연도 범위·인증 방식·연결 요금 (`connection_fee_enabled`·`connection_fee_amount`·`connection_free_count`·`connection_wait_days`). 줄이 없는 키는 기본값 (`server/services/settings.js` 의 `DEFAULT_SETTINGS`) |
| `demo_queue` | `kind`(respond/reply/confirm), `demo_id`, `target_id`, `ref_id`, `due_at`, `done` | 데모 상대의 지연 응답 대기열 |

## 관리자 · CMS

| 표 | 주요 컬럼 | 설명 |
|---|---|---|
| `admins` | `username`(UNIQUE), `display_name`, `password_hash`, `role`(owner/publisher/editor/moderator), `must_change_pw`, `failed_count`, `locked_until`, `last_login_at` | 관리자 계정 (5회 실패 시 10분 잠금) |
| `admin_sessions` | `token_hash`(PK), `admin_id`, `csrf`, `expires_at` | 쿠키 `sb_admin`, 12시간, CSRF 토큰 |
| `audit_log` | `actor_type`, `actor_id`, `actor_name`, `action`, `target_type`, `target_id`, `detail`(JSON), `ip`, `created_at` | 모든 관리자 쓰기 작업 기록 |
| `content_draft` | `id=1`, `doc`(JSON), `status`(editing/pending/rejected), `updated_by`, `requested_by`, `request_memo`, `request_snapshot`, `request_hash`, `review_comment` | 홈페이지 초안 (승인 대기 중 잠금·스냅샷 해시) |
| `content_versions` | `version_no`(UNIQUE), `doc`, `memo`, `requested_by`, `approved_by`, `published_by`, `restored_from` | 게시할 때마다 쌓이는 버전 |
| `site_state` | `key='published_version'` | 지금 게시 중인 버전 번호 |
| `site_state` | `key='data_marker'` | 데이터 표지: 12자리 무작위 글자. 처음 읽을 때 만들고, 백업을 되돌리는 거래 안에서 새 값으로 바꿔요 (백업 파일에 이 줄이 들어 있어도 되돌릴 때는 새 값으로 덮어써요). 화면을 연 계정 표시(`u<번호>.<표지>`·`a<번호>.<표지>`)에 쓰여, 되돌리기 전에 열어 둔 화면을 알아봐요. 표를 바꾸지 않고 `site_state` 의 한 줄이라 `SCHEMA_VERSION` 은 그대로예요 |
| `posts` | `category`(notice/event/tip), `title`, `body`, `cover_image`, `pinned`, `status`(draft/pending/published/rejected), `review_comment`, `views`, `published_at` | 게시판 |
| `post_revisions` | `post_id`, `snapshot`(JSON), `created_by` | 게시글 수정본 |
| `media` | `filename`(무작위), `original_name`, `mime`, `size`, `alt`, `uploaded_by` | 업로드 이미지 (`uploads/media/`) |

## 홈페이지 문서(JSON) 모양

```json
{
  "settings": { "siteName", "tagline", "description", "logo", "favicon",
                "theme": { "accent", "accentSoft", "ink", "tint", "dark" },
                "font": { "family", "baseSize" } },
  "menus":    [ { "id", "label", "href", "newTab", "visible" } ],
  "header":   { "ctaPrimary": { "label", "href" }, "ctaSecondary": { "label", "href" } },
  "sections": [ { "id", "type", "visible", "data": { … 섹션 정의(public/shared/sections.js)의 항목 … } } ],
  "footer":   { "about", "links": [ { "label", "href" } ], "copyright", "credit" },
  "floatCta": { "label", "href", "visible" }
}
```
배열 순서가 곧 화면 순서입니다. 저장할 때 `validateDoc()` 이 색(#RRGGBB)·글꼴·길이·링크·섹션 종류를 검사합니다.

## 백업(JSON)에 들어가는 표

- 기본: `content_draft, content_versions, site_state, venues, app_settings, media, posts, post_revisions` + `media` 표가 가리키는 `uploads/media` 파일 (표에 줄이 없는 파일은 담지 않고, 줄은 있는데 파일이 없으면 그 파일만 빼고 `missingImages` 에 이름을 적어요. 이미지 합계가 50MB 를 넘으면 이미지는 모두 빠지고 `filesSkipped: true` 만 남아요. 그때 이미지는 `uploads/` 폴더를 따로 복사해 보관하세요. 이렇게 이미지를 모두 뺀 백업은 서버 로그에 한 줄이 남고, 감사 기록(`backup.download`·`backup.auto`, 되돌리기 직전 백업이면 `backup.restore` 의 `preRestoreFilesSkipped`)에 `filesSkipped: true` 가 붙어요)
- 회원 포함(최고관리자; 서버 자동 백업·`npm run backup`·되돌리기 직전·초기화 직전 백업은 늘 회원 포함): 위 + `users, pref_weights, interview_messages, learning_events, decisions, daily_picks, matches, messages, appointments, feedback, reports, blocks, inquiries, demo_queue` + `users.photo_path` 가 가리키는 `uploads/profile` 파일 (이미지 합계 50MB 초과 시 위와 같이 이미지 전부 제외)
- 회원 포함 백업에는 `connections, connection_payments` 도 `matches` 뒤에 들어가요. 되돌릴 때 이 두 표는 회원 표의 '모두 있거나 하나도 없거나' 검사에 넣지 않아서, 두 표가 없는 옛 회원 백업도 되돌려요 (그러면 되돌린 뒤 두 표는 비어 있어요). 둘 가운데 하나만 있거나 회원 표 없이 있는 백업, 값이 목록이 아닌 백업, 연결 기록이 어긋난 백업 (`docs/REFERENCE.md` 10절) 은 되돌리지 않아요. 연결 줄에 누름 수 열이 없으면 0 으로 넣어요
- JSON 백업에는 넣지 않음: `admins, admin_sessions, user_sessions, verifications, audit_log`
- 단, 회원 포함 JSON 에는 `users` 표의 비밀번호 해시도 들어갑니다. 관리자 [DB 파일(.db) 받기]는 DB 전체 복사라 위 표를 포함한 모든 표(관리자 비밀번호 해시·세션·회원 개인정보)가 들어갑니다. 단 .db 에는 이미지 파일이 들어가지 않아요 (이미지는 `uploads/` 폴더에 있어요).
