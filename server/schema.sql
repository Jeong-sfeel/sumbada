-- 썸바다 DB 스키마 v2 (node:sqlite)
-- 모든 문장이 IF NOT EXISTS 라서, 버전이 낮은 DB 에서 다시 실행하면 없는 표·색인만 더해진다 (v2: 연결 요금 표 둘).
-- 시각 값은 모두 epoch milliseconds(INTEGER), JSON 값은 TEXT 로 저장합니다.

-- ===== 회원 =====
CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  phone           TEXT UNIQUE,              -- 숫자만. 데모 프로필은 NULL
  password_hash   TEXT,
  real_name       TEXT,                     -- 비공개
  nickname        TEXT NOT NULL UNIQUE,
  gender          TEXT NOT NULL CHECK (gender IN ('M','F')),
  seeking         TEXT NOT NULL DEFAULT 'ANY', -- 'M' | 'F' | 'ANY'
  birth_year      INTEGER NOT NULL,
  district        TEXT NOT NULL,            -- 부산 16개 구·군
  job_type        TEXT NOT NULL CHECK (job_type IN ('student','worker')),
  org             TEXT,                     -- 학교·회사 이메일 (비공개)
  badge_type      TEXT,                     -- 'school' | 'company' | NULL
  badge_verified  INTEGER NOT NULL DEFAULT 0,
  intro           TEXT NOT NULL DEFAULT '',
  ideal_type      TEXT NOT NULL DEFAULT '',
  keywords        TEXT NOT NULL DEFAULT '[]',
  traits          TEXT NOT NULL DEFAULT '{}', -- {ei,jp,ft,hs}
  vals            TEXT NOT NULL DEFAULT '{}', -- 연애관 {contact,date}
  lifestyle       TEXT NOT NULL DEFAULT '{}', -- {drink,smoke}
  pref            TEXT NOT NULL DEFAULT '{}', -- {ageMin,ageMax}
  availability    TEXT NOT NULL DEFAULT '{}', -- 주간 패턴 {mon:['evening'],...}
  photo_path      TEXT,
  is_demo         INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  suspend_reason  TEXT,
  interview_done  INTEGER NOT NULL DEFAULT 0,
  demo_day_offset INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  last_active_at  INTEGER
);

CREATE TABLE IF NOT EXISTS verifications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  target      TEXT NOT NULL,
  purpose     TEXT NOT NULL CHECK (purpose IN ('phone','email')),
  code_hash   TEXT NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  INTEGER NOT NULL,
  verified_at INTEGER,
  token       TEXT UNIQUE,
  token_expires_at INTEGER,
  used_at     INTEGER,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);

-- ===== AI · 학습 =====
CREATE TABLE IF NOT EXISTS interview_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('bada','user')),
  step_key   TEXT,
  content    TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pref_weights (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  weights    TEXT NOT NULL,   -- {interest:1,...}
  bias       REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS learning_events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  candidate_id   INTEGER,
  signal         TEXT NOT NULL CHECK (signal IN ('accept','pass','interest','feedback')),
  reward         REAL NOT NULL,
  pass_reason    TEXT,
  predicted      REAL NOT NULL,
  weights_before TEXT NOT NULL,
  weights_after  TEXT NOT NULL,
  bias_after     REAL NOT NULL,
  created_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_picks (
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_key      TEXT NOT NULL,
  candidate_id INTEGER NOT NULL,
  score        REAL NOT NULL,
  reason       TEXT NOT NULL,   -- explain() 결과 JSON
  source       TEXT NOT NULL DEFAULT 'top', -- 'top' | 'explore' | 'incoming' | 'intro' (intro: 상대가 나를 고르면서 함께 써 준 줄, 또는 나를 먼저 소개받은 사람)
  action       TEXT,            -- NULL | 'accept' | 'pass'
  acted_at     INTEGER,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (user_id, day_key)
);

CREATE TABLE IF NOT EXISTS decisions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('accept','pass','interest')),
  reason     TEXT,
  day_key    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (from_id, to_id, kind)
);

-- ===== 매칭 =====
CREATE TABLE IF NOT EXISTS matches (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_a     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  UNIQUE (user_a, user_b),
  CHECK (user_a < user_b)
);

CREATE TABLE IF NOT EXISTS messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id   INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  sender_id  INTEGER NOT NULL,
  body       TEXT NOT NULL,
  filtered   INTEGER NOT NULL DEFAULT 0,
  reasons    TEXT NOT NULL DEFAULT '[]',
  read_at    INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS appointments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id    INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  slot_key    TEXT NOT NULL,      -- 'YYYY-MM-DD|evening'
  starts_at   INTEGER NOT NULL,
  venue_id    INTEGER REFERENCES venues(id),
  reason      TEXT,
  status      TEXT NOT NULL CHECK (status IN ('proposed','confirmed','done','cancelled')),
  proposed_by INTEGER NOT NULL,
  confirmed_a INTEGER NOT NULL DEFAULT 0,
  confirmed_b INTEGER NOT NULL DEFAULT 0,
  met_by      INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  from_id        INTEGER NOT NULL,
  to_id          INTEGER NOT NULL,
  rating         INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  again          INTEGER NOT NULL DEFAULT 0,
  tags           TEXT NOT NULL DEFAULT '[]',
  comment        TEXT NOT NULL DEFAULT '',
  created_at     INTEGER NOT NULL,
  UNIQUE (appointment_id, from_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL,
  target_id   INTEGER NOT NULL,
  match_id    INTEGER,
  reason      TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','in_progress','done')),
  action      TEXT,             -- 'warn' | 'suspend' | 'dismiss'
  admin_note  TEXT,
  handled_by  INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS blocks (
  user_id    INTEGER NOT NULL,
  target_id  INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, target_id)
);

-- ===== 운영 =====
CREATE TABLE IF NOT EXISTS venues (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  district    TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('카페','식당','산책')),
  lat         REAL NOT NULL,
  lng         REAL NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_public   INTEGER NOT NULL DEFAULT 1,
  visible     INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS inquiries (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  contact    TEXT NOT NULL,
  message    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','done')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ===== 관리자 =====
CREATE TABLE IF NOT EXISTS admins (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  username       TEXT NOT NULL UNIQUE,
  display_name   TEXT NOT NULL,
  password_hash  TEXT NOT NULL,
  role           TEXT NOT NULL CHECK (role IN ('owner','publisher','editor','moderator')),
  must_change_pw INTEGER NOT NULL DEFAULT 1,
  failed_count   INTEGER NOT NULL DEFAULT 0,
  locked_until   INTEGER,
  created_at     INTEGER NOT NULL,
  last_login_at  INTEGER
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id   INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  csrf       TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_type  TEXT NOT NULL CHECK (actor_type IN ('admin','system')),
  actor_id    INTEGER,
  actor_name  TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  detail      TEXT NOT NULL DEFAULT '{}',
  ip          TEXT,
  created_at  INTEGER NOT NULL
);

-- ===== CMS =====
CREATE TABLE IF NOT EXISTS content_draft (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  doc             TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'editing' CHECK (status IN ('editing','pending','rejected')),
  updated_by      INTEGER,
  updated_at      INTEGER NOT NULL,
  requested_by    INTEGER,
  request_memo    TEXT,
  requested_at    INTEGER,
  request_snapshot TEXT,
  request_hash    TEXT,
  review_comment  TEXT
);

CREATE TABLE IF NOT EXISTS content_versions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  version_no    INTEGER NOT NULL UNIQUE,
  doc           TEXT NOT NULL,
  memo          TEXT NOT NULL DEFAULT '',
  requested_by  INTEGER,
  approved_by   INTEGER,
  published_by  INTEGER,
  restored_from INTEGER,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS site_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  category       TEXT NOT NULL CHECK (category IN ('notice','event','tip')),
  title          TEXT NOT NULL,
  body           TEXT NOT NULL,
  cover_image    TEXT,
  pinned         INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','published','rejected')),
  review_comment TEXT,
  author_id      INTEGER,
  requested_by   INTEGER,
  approved_by    INTEGER,
  views          INTEGER NOT NULL DEFAULT 0,
  published_at   INTEGER,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS post_revisions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  snapshot   TEXT NOT NULL,
  created_by INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS media (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  filename      TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime          TEXT NOT NULL,
  size          INTEGER NOT NULL,
  alt           TEXT NOT NULL DEFAULT '',
  uploaded_by   INTEGER,
  created_at    INTEGER NOT NULL
);

-- ===== 데모 상대 응답 대기열 (구현용) =====
CREATE TABLE IF NOT EXISTS demo_queue (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  kind      TEXT NOT NULL CHECK (kind IN ('respond','reply','confirm')),
  demo_id   INTEGER NOT NULL,
  target_id INTEGER NOT NULL,
  ref_id    INTEGER,
  due_at    INTEGER NOT NULL,
  done      INTEGER NOT NULL DEFAULT 0
);

-- ===== 연결 요금 (모의 결제) =====
-- 매칭마다 한 줄. 요금 설정이 켜져 있을 때 매칭이 생기면 만든다 (줄이 없는 매칭은 열린 대화방).
-- a_* 는 matches.user_a 쪽, b_* 는 matches.user_b 쪽의 이번 회차 누름과 그때 기록한 견적이다.
-- a_press_seq·b_press_seq 는 그쪽 누름을 기록할 때마다 1 씩 오르는 수다 (취소의 기준값). 취소·마감·다시 열기·연결·요금 끄기는 이 값을 낮추거나 지우지 않는다. 백업을 되돌리면 백업에 든 값이 된다.
CREATE TABLE IF NOT EXISTS connections (
  match_id        INTEGER PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  status          TEXT NOT NULL CHECK (status IN ('waiting','connected','expired')),
  round           INTEGER NOT NULL DEFAULT 1,
  deadline_at     INTEGER NOT NULL,
  a_pressed_at    INTEGER,
  a_quote_kind    TEXT CHECK (a_quote_kind IN ('free','paid')),
  a_quote_amount  INTEGER,
  b_pressed_at    INTEGER,
  b_quote_kind    TEXT CHECK (b_quote_kind IN ('free','paid')),
  b_quote_amount  INTEGER,
  a_press_seq     INTEGER NOT NULL DEFAULT 0,
  b_press_seq     INTEGER NOT NULL DEFAULT 0,
  connected_at    INTEGER,
  created_at      INTEGER NOT NULL
);

-- 연결될 때 사람마다 한 줄 (모의 결제 장부). 상대가 가상 프로필이면 trial=1, 가상 프로필 쪽 줄은 쓰지 않는다.
CREATE TABLE IF NOT EXISTS connection_payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id    INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('free','paid')),
  amount      INTEGER NOT NULL,
  trial       INTEGER NOT NULL DEFAULT 0,
  mock        INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL,
  UNIQUE (match_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_decisions_to ON decisions(to_id, kind);
CREATE INDEX IF NOT EXISTS idx_messages_match ON messages(match_id, id);
CREATE INDEX IF NOT EXISTS idx_learning_user ON learning_events(user_id, id);
CREATE INDEX IF NOT EXISTS idx_queue_due ON demo_queue(done, due_at);
CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_log(created_at);
