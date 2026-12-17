# 썸바다 디자인 시스템

화면을 고치거나 새로 만들 때 이 문서를 먼저 봅니다. 값은 모두 `public/assets/css/tokens.css` 에 있고, `test/design-system.test.js` 가 여기 적힌 규칙 가운데 일부를 자동으로 확인합니다 (8절). 나머지는 사람이 지킵니다.

- 처음 정리: v1.1.0 (2026-12-04, 묶음 파일 `sumbada_v4.zip`). 디자인 시스템 점검(58/100점, 문제 14건)에서 나온 우선순위 1~5를 반영했습니다.
- v1.2.0 (2026-12-17): 기본 색을 레드에서 하늘 파랑으로 바꾸고 (아래 2.1·2.4·3절), 히어로 띠 토큰 `--accent-sky` 와 공개 홈페이지의 비교표 `.compare` (5.9절) 를 더했습니다.
- 버전별 기록은 `docs/REFERENCE.md` 에 있습니다.

---

## 1. 파일 구조와 적용 순서

| 순서 | 파일 | 내용 |
|---|---|---|
| 1 | `tokens.css` | 토큰(색·글자 크기·간격·모서리·그림자). 색 값은 이 파일에만 씁니다 |
| 2 | `base.css` | 공통 요소, 공통 컴포넌트(버튼·칩·배지·입력칸·안내 상자·토스트·표·탭·모달), 유틸리티 |
| 3 | `site.css` / `app.css` / `admin.css` | 공개 홈페이지 / 회원 앱 / 관리자 화면 전용 |
| 4 | `<style id="theme">` | 서버가 넣는 관리자 테마. `html:root{…}` 로 `tokens.css` 의 기본값을 덮어씁니다 |

브라우저 구분점(`@media`): max-width 1280 · 1180 · 1080 · 960 · 760 · 640px, min-width 1181px (넓은 화면 메뉴. 1180px 이하는 햄버거 메뉴), 그리고 `prefers-reduced-motion: reduce`.

## 2. 토큰

### 2.1 관리자가 바꾸는 색 (5개)

관리자 [디자인] 화면에서 바꾸며, 바꾼 값은 승인 뒤 `<style id="theme">` 로 들어갑니다. 기본값은 `tokens.css`, `public/shared/theme.js` 의 `DEFAULT_THEME`, 시드 문서(`server/seed/site-content.js`)에서 모두 같아야 합니다 (다섯 색이 세 곳에서 같은지 테스트가 비교합니다).

| 토큰 | 기본값 | 쓰는 곳 |
|---|---|---|
| `--accent` | #0369A1 | 강조 버튼·선택 표시·링크 강조. 흰 글자, 흰 바탕, `--tint`, `--accent-wash` 위에서 4.5:1 이상 |
| `--accent-soft` | #E0F2FE | 옅은 강조 바탕(배지·칩·안내 상자). 이 위의 글자는 `--accent-strong` |
| `--ink` | #0B1220 | 본문 글자, 먹색 버튼, 토스트 바탕 |
| `--tint` | #F3F9FD | 옅은 회색 구역·표 머리·입력칸 비활성 바탕 |
| `--dark` | #06131F | 어두운 구역(소개·바닥글) 바탕 |

### 2.2 강조색에서 파생되는 색

`color-mix()` 로 계산하므로 관리자가 강조색을 바꾸면 함께 바뀝니다. `theme.js` 의 `derivedColors()` 가 같은 계산을 해서 관리자 화면 대비 검사에 씁니다.

| 토큰 | 계산 | 기본값으로 계산한 색 | 쓰는 곳 |
|---|---|---|---|
| `--accent-strong` | 강조색 86% + 검정 | #035A8A | 옅은 강조 바탕 위 글자, 강조 버튼 hover |
| `--accent-line` | 강조색 28% + 흰색 | — | 강조 칩·결과 카드 테두리 |
| `--accent-glow` | 강조색 24% + 투명 | — | 초점 고리, 강조 그림자 |
| `--accent-wash` | 강조색 7% + 흰색 | #EDF4F8 | 아주 옅은 강조 바탕 (표 hover, 결과 카드) |
| `--accent-on-dark` | 강조색 80% + 흰색 | #3587B4 | 어두운 바탕 위 강조 글자 |
| `--accent-sky` | 강조색 14% + 옅은 강조색 | #C1DFF1 | 공개 홈페이지 첫 화면 배경의 밝은 하늘색 띠 (`.hero`). 그 위의 글자는 `--ink-2`, 큰 강조 글자는 `--accent` |

### 2.3 글자·면·선 (중립색)

| 토큰 | 값 | 쓰는 곳 |
|---|---|---|
| `--ink-2` | #3A3A3F | 보조 본문 |
| `--muted` | #6B6B73 | 설명·메타 글자 중 가장 연한 색. 흰 바탕·`--tint`·`--tint-2` 위 4.5:1 이상 |
| `--muted-2` | #8A8A92 | **장식 전용** (칩 점, 끌기 손잡이). 글자에 쓰지 않습니다 (흰 바탕 3.43:1) |
| `--text-inverse` | #FFFFFF | 강조색·먹색·어두운 바탕 위 글자 |
| `--ink-strong` | #000000 | 먹색 버튼 hover |
| `--line` | #E7E7EA | 기본 테두리·구분선 |
| `--line-2` | #DCDCE0 | 조금 진한 테두리 (스위치 꺼짐, 빈 상태 점선) |
| `--bg` | #FFFFFF | 페이지 바탕 |
| `--surface` | #FFFFFF | 카드·입력칸·버튼 같은 면 |
| `--tint-2` | #F1F1F3 | `--tint` 보다 한 단계 진한 회색 면 (회색 칩, 스켈레톤) |
| `--glass` | rgba(255,255,255,.92) | 고정 헤더의 반투명 면 |
| `--overlay` | rgba(17,17,17,.45) | 모달 뒤 가림막 |
| `--scrim` | rgba(17,17,17,.78) | 사진 위 글자 받침 (추천 점수) |

### 2.4 어두운 구역

어두운 구역(`--dark` #06131F)에 맞춘 남색 계열이고, 관리자 색과 상관없는 고정값입니다.

| 토큰 | 값 | 쓰는 곳 |
|---|---|---|
| `--dark-card` | #0F2233 | 어두운 구역 안의 카드 |
| `--dark-line` | #1B3247 | 어두운 구역 구분선 |
| `--dark-line-strong` | #2E4A63 | 어두운 카드 hover 테두리 |
| `--dark-text` | #A9BCCD | 어두운 카드 안 보조 글자, 바닥글 안내문 |
| `--dark-ink` | #C9D6E2 | 어두운 구역 본문·바닥글 |

### 2.5 AI '바다' 표시

| 토큰 | 값 | 쓰는 곳 |
|---|---|---|
| `--bada` | #FFD66B | 바다 점·미리보기 띠. 아주 조금만 씁니다 |
| `--bada-soft` | #FFF6DC | 바다 배지·데모 띠 바탕 |
| `--bada-line` | #F3E2AE | 바다 상자 테두리 |
| `--bada-ink` | #6B4A00 | 바다 노랑 위 글자 |

### 2.6 상태색 (의미색: ok · warn · danger)

이름은 `ok`(성공) · `warn`(주의) · `danger`(오류·위험) 세 가지만 씁니다. `err`, `bad`, `error` 같은 다른 이름은 쓰지 않습니다.

| 토큰 | 값 | 쓰는 곳 |
|---|---|---|
| `--ok` | #13774F | 성공 글자·배지 |
| `--ok-soft` | #E6F6EE | 성공 바탕 |
| `--ok-ink` | #0F5E3E | 성공 안내 상자 본문 |
| `--ok-on-dark` | #4ADE80 | 어두운 토스트의 성공 점 |
| `--warn` | #8F6100 | 주의 글자·배지 |
| `--warn-soft` | #FFF3D6 | 주의 바탕 |
| `--warn-ink` | #6B4A00 | 주의 안내 상자·잠금 띠 본문 |
| `--danger` | #D93025 | 오류 글자, 위험 버튼, 잘못된 입력 테두리 |
| `--danger-line` | 위험색 35% + 흰색 | 위험 버튼 테두리 |
| `--danger-wash` | 위험색 6% + 흰색 | 위험 버튼 hover 바탕 |
| `--danger-on-dark` | #FF6B61 | 어두운 토스트의 오류 점 |

### 2.7 차트

고정 순서입니다. `public/assets/js/app/charts.js` 가 실행할 때 이 토큰을 읽습니다 (`seriesColor(i)`).

| 토큰 | 값 | 쓰는 곳 |
|---|---|---|
| `--series-1` | #2A78D6 | 첫 번째 계열 (파랑) |
| `--series-2` | #EB6834 | 두 번째 계열 (주황). 마이페이지 '바다가 배운 내 취향'에서 기준보다 덜 중요한 막대와 범례 점 (더 중요한 막대는 강조색이라 파랑끼리 겹치지 않게) |
| `--series-3` | #1BAF7A | 세 번째 계열 (청록) |
| `--chart-grid` | #EEEEF0 | 격자선 |
| `--chart-ref` | #B9B9C0 | 기준선 (기준 1.0) |

### 2.8 글자 크기 단계

모두 `rem` 입니다. `html` 의 글자 크기가 `calc(var(--base-scale, 1) * 100%)` 라서, 관리자 [기본 글자 크기]와 사용자의 브라우저 기본 글자 크기를 함께 따릅니다.

| 토큰 | 값 | 16px 기준 | 쓰는 곳 |
|---|---|---|---|
| `--base-scale` | 1 | — | 관리자 기본 글자 크기 15·16·17px → 0.9375·1·1.0625 (`themeVars()` 가 만듦) |
| `--fs-2xs` | .75rem | 12 | 탭바 글자, 아주 작은 표시 |
| `--fs-xs` | .8125rem | 13 | 배지, 메타, 도움말, 표 머리 |
| `--fs-sm` | .875rem | 14 | 보조 글자, 칩, 라벨 |
| `--fs-md` | .9375rem | 15 | 작은 본문, 작은 버튼, 메뉴, 안내 상자 |
| `--fs-base` | 1rem | 16 | 본문, 버튼, 입력칸 |
| `--fs-lg` | 1.125rem | 18 | 카드 제목, 큰 본문 |
| `--fs-xl` | 1.25rem | 20 | 소제목, 로고 글자 |
| `--fs-2xl` | 1.5rem | 24 | 모달 제목, 큰 숫자 |
| `--fs-3xl` | 1.75rem | 28 | 페이지 제목, 모바일 구역 제목 |
| `--fs-4xl` | 2.125rem | 34 | 글 제목, 모바일 히어로 |
| `--fs-5xl` | 2.5rem | 40 | 구역 제목 |
| `--fs-6xl` | 3.125rem | 50 | 히어로 제목 |
| `--fs-display-sm` | 4.25rem | 68 | 강조 배너 숫자 (모바일) |
| `--fs-display` | 5.75rem | 92 | 강조 배너 숫자 |

- CSS 의 `font-size` 는 모두 이 토큰을 씁니다. px 를 직접 쓰지 않습니다 (예외: 루트 `html` 규칙).
- 입력칸은 `max(16px, var(--fs-base))` 입니다. 16px 보다 작으면 iOS 가 입력할 때 화면을 확대하기 때문입니다.
- 차트 글자도 같은 비율을 씁니다 (`charts.js` 의 `rem()`).

### 2.9 간격

4px 단위입니다. 유틸리티 클래스(`.mt-3` 등)와 새로 쓰는 코드가 이 토큰을 씁니다.

| 토큰 | 값 | | 토큰 | 값 |
|---|---|---|---|---|
| `--sp-1` | 4px | | `--sp-8` | 32px |
| `--sp-2` | 8px | | `--sp-10` | 40px |
| `--sp-3` | 12px | | `--sp-12` | 48px |
| `--sp-4` | 16px | | `--sp-16` | 64px |
| `--sp-5` | 20px | | `--sp-20` | 80px |
| `--sp-6` | 24px | | | |

v1.1.0 에서는 기존 컴포넌트 CSS 의 padding·gap 숫자를 토큰으로 바꾸지 않았습니다 (화면이 크게 달라질 수 있어서). 새 코드는 토큰을 쓰고, 기존 규칙은 고칠 일이 있을 때 함께 바꿉니다.

### 2.10 모서리

| 토큰 | 값 | 쓰는 곳 |
|---|---|---|
| `--radius-xs` | 8px | 작은 도구 버튼(`.tool-btn`), 코드 조각, 썸네일, 시간 선택 버튼 |
| `--radius-sm` | 12px | 안내 띠, 작은 상자, 페이지 버튼, 스켈레톤 |
| `--radius-md` | 14px | 입력칸, 안내 상자, 토스트, 메뉴 항목 |
| `--radius` | 18px | 작은 카드, 타일, 표 상자, 대화 말풍선 |
| `--radius-lg` | 22px | 카드, 폼 |
| `--radius-xl` | 24px | 큰 패널, 모달, 로그인 카드 |
| `--radius-pill` | 999px | 알약 버튼, 칩, 배지, 탭, 진행 막대 |

토큰 말고 쓸 수 있는 값은 `50%`(원), `0`, 6px 이하의 장식 값(말풍선 꼬리 6px, 막대 끝 4px 등)뿐입니다.

### 2.11 그림자

| 토큰 | 쓰는 곳 |
|---|---|
| `--shadow` | 카드·폼 기본 그림자 (2단) |
| `--shadow-lg` | 모달, 로그인 카드, 토스트 |
| `--shadow-menu` | 모바일 펼침 메뉴 |
| `--shadow-knob` | 스위치 손잡이 |
| `--shadow-accent` | 강조 버튼 |
| `--shadow-accent-lg` | 떠 있는 버튼 |

### 2.12 그 밖의 토큰

| 토큰 | 값 | 쓰는 곳 |
|---|---|---|
| `--font` | Pretendard 우선 글꼴 목록 | 모든 글자. 관리자가 글꼴을 고르면 테마가 덮어씀 |
| `--container` | 1160px | 가운데 정렬 너비 |
| `--header-h` | 68px | 고정 헤더 높이 (스크롤 위치 보정) |
| `--ease` | cubic-bezier(.2,.7,.2,1) | 공통 움직임 곡선 |

## 3. 색 대비 규칙 (WCAG AA)

본문 글자는 4.5:1, 장식·그래픽은 3:1 이상이어야 합니다. 아래 조합은 테스트가 목록(`PAIRS`)에 적어 둔 것만 계산합니다. 화면에 새 조합을 쓰면 목록과 이 표에도 더해야 합니다. 숫자는 기본 테마 기준입니다.

| 글자 / 바탕 | 대비 | | 글자 / 바탕 | 대비 |
|---|---|---|---|---|
| 흰 글자 / `--accent` | 5.93 | | `--ok` / `--ok-soft` | 4.97 |
| `--accent` / 흰 바탕 | 5.93 | | `--warn` / `--warn-soft` | 4.91 |
| `--accent` / `--tint` | 5.59 | | `--danger` / 흰 바탕 | 4.77 |
| `--accent` / `--accent-wash` | 5.34 | | `--ok-ink` / `--ok-soft` | 6.98 |
| `--accent-strong` / `--accent-soft` | 6.46 | | `--warn-ink` / `--warn-soft` | 7.31 |
| 흰 글자 / `--accent-strong` | 7.41 | | `--bada-ink` / `--bada-soft` | 7.47 |
| `--ink-2` / 흰 바탕 | 11.31 | | `--bada-ink` / `--bada` | 5.79 |
| `--muted` / 흰 바탕 | 5.28 | | 흰 글자 / `--ink` | 18.72 |
| `--muted` / `--tint` | 4.97 | | `--dark-ink` / `--dark` | 12.67 |
| `--muted` / `--tint-2` | 4.68 | | `--dark-text` / `--dark-card` | 8.30 |
| `--muted` / `--accent-wash` | 4.75 | | `--accent-on-dark` / `--dark` | 4.71 |
| `--muted-2` / 흰 바탕 (장식, 3:1) | 3.43 | | `--accent-on-dark` / `--ink` (띠 배너 링크) | 4.70 |
| `--ink-2` / `--accent-sky` (히어로 본문·숫자 칸 설명) | 8.13 | | `--accent` / `--accent-sky` (히어로 제목 강조, 큰 글자 3:1) | 4.26 |
| `--ink` / `--accent-wash` (비교표 강조 칸) | 16.85 | | `--ink-2` / `--tint` (비교표 머리 칸) | 10.65 |
| `--accent-on-dark` / `--dark-card` (어두운 카드의 큰 번호, 큰 글자 3:1) | 4.07 | | 흰 글자 / `--dark-card` (어두운 카드 제목) | 16.19 |

지켜야 할 것:

- `--accent-soft` 바탕 위 글자는 `--accent` 가 아니라 `--accent-strong` 을 씁니다 (`.btn-soft`, `.badge-soft`, `.notice-box-accent`, `.lock-banner-accent`, 선택된 `.opt`).
- `--muted-2` 는 글자에 쓰지 않습니다. 끌기 손잡이 그림만 예외입니다.
- 예전 기본 강조색 #E8453C 는 흰 글자와 3.93:1 이라 기준에 못 미쳐서, v1.1.0 에서 #CF352C 로 바꿨습니다.
- v1.2.0 에서 기본 색을 레드 #CF352C 에서 하늘 파랑 #0369A1 로 바꿨습니다 (흰 글자 5.93:1). 오류색 `--danger` 와 로고는 빨강 그대로입니다.

## 4. 관리자 테마가 동작하는 방식

- 관리자 [디자인] 화면은 5가지 색마다 `theme.js` 의 `THEME_RULES` 에 적어 둔 대표 조합의 대비 중 가장 낮은 값을 계산해 "대비 5.0:1 좋아요 / 낮아요"로 보여 줍니다. 기준은 4.5:1 (`THEME_MIN_CONTRAST`) 입니다.
- 이 검사는 **경고만** 합니다. 저장을 막지 않습니다. 저장 검증(`validateDoc`)에 넣으면 기준 이전에 만든 백업·버전을 복원할 수 없게 되기 때문입니다.
- 기본 글자 크기(15·16·17px)는 `--base-scale` 로 바뀌어 화면의 모든 글자에 적용됩니다 (v1.0.0 에서는 본문만 바뀌었습니다).
- `#RRGGBB` 형식이 아니면 대비 대신 "#RRGGBB 형식"이라고 표시하고, 저장할 때 오류로 알려 줍니다.

## 5. 컴포넌트와 변형

변형은 **접두어 방식**으로 씁니다: 기본 클래스 + `기본-변형` (예: `class="btn btn-primary"`, `class="notice-box notice-box-warn"`). `.notice-box.warn` 처럼 짧은 단어를 덧붙이는 방식은 쓰지 않습니다.

### 5.1 버튼 `.btn`

| 클래스 | 모양 | 쓸 때 |
|---|---|---|
| `.btn-primary` | 강조색 바탕 + 흰 글자 + 강조 그림자 | 화면의 핵심 동작 하나 |
| `.btn-dark` | 먹색 바탕 | 로그인·저장 같은 확정 동작 |
| `.btn-ghost` | 흰 바탕 + 테두리 | 보조 동작, 취소 |
| `.btn-soft` | 옅은 강조 바탕 + `--accent-strong` 글자 | 강조는 하되 핵심보다 약하게 |
| `.btn-danger` | 흰 바탕 + 위험색 글자·테두리 | 삭제·정지 |
| `.btn-sm` / `.btn-xs` | 높이 42 / 34px | 카드 안, 표 안 |
| `.btn-block` | 너비 100% | 폼 맨 아래 |
| `.btn-icon` | 너비 42px, 여백 없음 (`.btn-sm` 과 함께 쓰면 42px 정사각형) | 아이콘만 있는 버튼 (`aria-label` 필수) |

상태: hover(1px 위로), `:focus-visible`(초점 고리), `:disabled`·`[aria-disabled="true"]`(반투명 .5, 커서 금지).
`.link-btn` 은 글자만 있는 버튼입니다 (`--muted`, hover 때 강조색).

### 5.2 칩 `.chip` (관심사·태그)

| 클래스 | 모양 |
|---|---|
| (기본) | 흰 바탕 + 테두리 + 회색 점 |
| `.chip-accent` | 옅은 강조 바탕 + 강조색 점 |
| `.chip-gray` | 회색 바탕 |
| `.chip-plain` | 점 없음 |
| `.chip.is-on` | 선택됨: 강조색 바탕 + 흰 글자 |

### 5.3 배지 `.badge` (작은 상태 표시)

| 클래스 | 모양 / 쓸 때 |
|---|---|
| `.badge-accent` | 강조색 바탕 + 흰 글자. 가장 눈에 띄어야 하는 표시 |
| `.badge-soft` | 옅은 강조 바탕 + `--accent-strong`. 반려·정지·잠김처럼 막힌 상태 |
| `.badge-dark` | 먹색 바탕 |
| `.badge-ok` | 정상·게시 중·이용 중 |
| `.badge-warn` | 승인 대기·접수·비밀번호 변경 필요 |
| `.badge-bada` | 데모·AI 바다 관련 |
| `.badge-line` | 흰 바탕 + 테두리. 초안·"나" 같은 중립 정보 |

게시판 분류는 `.cat-badge`(강조색), `.cat-badge-dark`(먹색)를 씁니다.

### 5.4 입력칸 `.input` · 폼 `.form`

- `.input` 또는 `.form` 안의 입력칸: 높이 50px, 모서리 `--radius-md`, 글자 `max(16px, var(--fs-base))`.
- 상태: `:focus`(강조색 테두리 + 고리), `[aria-invalid="true"]`(위험색 테두리), `:disabled`(바탕 `--tint`, 글자 `--muted`, 커서 금지).
- 크기 조합: `.input-sm`(40px), `.input-xs`(36px, 작은 글자), `.input-inline`(38px, 너비 auto — 표 안 선택 상자), `.input-narrow`(최대 160px).
- `.hint`(도움말, `--muted`), `.error-text`(오류, `--danger`), `.field-label`(라벨).
- 선택지: `.opt`(알약 모양 라디오/체크, 선택 시 옅은 강조), `.check`(체크박스 + 글), `.switch`(켜기/끄기). 셋 다 비활성일 때 반투명 .5 입니다.
- 카드 안에 넣는 폼은 `.form.card-bare`(테두리·그림자·여백 없음).

### 5.5 안내 상자 `.notice-box`

| 클래스 | 바탕 / 글자 | 쓸 때 |
|---|---|---|
| (기본) | `--tint` / `--ink-2` | 일반 안내 |
| `.notice-box-ok` | `--ok-soft` / `--ok-ink` | 완료됨 |
| `.notice-box-warn` | `--warn-soft` / `--warn-ink` | 주의할 것 |
| `.notice-box-accent` | `--accent-soft` / `--accent-strong` | 다음 할 일 권유 |

관리자 화면의 `.lock-banner`(잠금, 주의색)와 `.lock-banner-accent`(반려 사유, 그리고 '그 사이 다른 곳에서 바뀌었어요·삭제됐어요' 같은 충돌 안내)도 같은 색 규칙을 따릅니다. 다른 계정으로 로그인됐을 때 화면 맨 위에 고정되는 계정 잠금 띠 `.account-lock`(`base.css`, 회원 앱·관리자 화면 공통)은 `--warn-soft` 바탕에 `--warn-ink` 글자를 씁니다.

### 5.6 토스트 `.toast`

`toast(message, kind, ms)` (`public/assets/js/common/dom.js`) 로 띄웁니다. `kind` 는 `'ok'`, `'danger'`, `'info'` 중 하나이고, 다른 값이면 `'info'` 로 처리합니다.

| 클래스 | 표시 |
|---|---|
| `.toast-wrap` | 화면 아래 가운데 묶음 (`role="status"`, `aria-live="polite"`). 모달 창이 열려 있으면 가장 나중에 연 창 안에 두어 창 위에 보이고, 창이 닫히면 남은 창 또는 body 로 옮긴다. 알림은 눌림을 받지 않아 아래의 단추가 그대로 눌린다 |
| `.toast-ok` | 초록 점 (`--ok-on-dark`) |
| `.toast-danger` | 빨간 점 (`--danger-on-dark`) |
| `.toast-info` | 노란 점 (`--bada`) |

### 5.7 그 밖의 공통 컴포넌트

| 클래스 | 설명 |
|---|---|
| `.card`, `.card-flat`, `.card-title`, `.card-title-lg` | 카드, 그림자 없는 카드, 카드 제목(18px), 큰 카드 제목(24px) |
| `.tabs` / `.tab` | 탭. `role="tablist"` 안의 버튼에 `role="tab"` 을 주고, 선택은 `aria-selected="true"` 로만 표시합니다 (v1.1.0 에서 `.tab.is-on` 을 없애고 통일) |
| `.pager` | 페이지 번호. 현재 페이지는 `aria-current="page"` |
| `.table-wrap` / `.table` | 가로 스크롤 표. 누를 수 있는 줄은 `tr.is-click` |
| `dialog.modal`, `.modal-inner`, `.modal-title`, `.modal-actions`, `.modal-close` | 모달 |
| `.empty`, `.empty-title`, `.empty-desc` | 빈 상태 |
| `.skeleton`, `.spinner` | 불러오는 중 (움직임 줄이기 설정이면 멈춤) |
| `.tool-btn` (관리자) | 30px 정사각형 도구 버튼 (위로·아래로·삭제·메뉴). v1.0.0 의 `.icon-btn` 을 v1.1.0 에서 이름만 바꿨습니다. 공통 `.btn-icon`(42px 알약 버튼)과 헷갈리지 않게 하려고요 |

### 5.8 회원 앱의 연결 요금 화면 (`app.css`)

연결 요금(모의 결제)을 넣으면서 회원 앱에 더한 클래스입니다. 색·글자 크기·모서리·그림자는 모두 토큰을 씁니다.

| 클래스 | 설명 |
|---|---|
| `.connect-card` | 연결 전 대화방의 연결 안내 카드 (최대 너비 640px, `--surface` 바탕, `--radius-lg`, `--shadow`). 안에 대화방과 같은 `.chat-head`(상대 프로필, 신고·차단)를 둡니다 |
| `.connect-body` | 연결 안내의 본문 (세로로 쌓기, 간격 14px). 요금·연결 기간은 `.info-list`, 단추는 왼쪽 정렬. 760px 아래에서는 여백을 줄입니다 |
| `.conn-state` | 연결 상태 배지를 감싸는 자리 (매칭 목록의 연결 전 줄, 연결된 대화방 머리의 '연결됨 · …'). 안의 `.badge` 가 좁은 폭에서 잘리지 않고 줄을 바꾸게 합니다 (`white-space: normal`, `height: auto`) |
| `.pay-row` | 마이페이지 '연결 내역' 한 줄 (날짜·상대 / 구분). 좁은 폭에서는 둘째 칸이 다음 줄로 내려갑니다 |

### 5.9 공개 홈페이지의 비교표 `.compare` (`site.css`)

섹션 종류 '비교표'(`compare`)가 그립니다. 진짜 `<table>` 이고, 색·글자 크기·모서리는 모두 토큰을 씁니다 (새 토큰은 만들지 않았습니다).

| 클래스 | 설명 |
|---|---|
| `.compare-wrap` | 표 상자 (`--surface` 바탕, `--line` 테두리, `--radius-lg`). 표가 모자라면 이 상자 안에서만 가로로 넘깁니다 (`overflow-x: auto`) |
| `.compare` | 표. 머리 칸은 `--tint` 바탕 + `--ink-2` 글자, 줄 머리(`th[scope=row]`)는 `--ink` 굵은 글자 |
| `.compare-ours` | 우리 칸. 머리는 `--accent` 바탕 + 흰 글자, 몸통은 `--accent-wash` 바탕 + `--ink` 굵은 글자 |
| `.compare-note` | 표 아래 안내 (`--muted`, `--fs-sm`) |

넓은 화면(641px 이상)은 표로, 640px 이하는 CSS 만으로 항목별 카드로 바뀝니다. `thead` 는 눈에서만 숨기고, 줄 하나가 카드 하나, `th[scope=row]` 가 카드 제목이 되고, 각 `td` 는 `::before { content: attr(data-label) }` 로 칸 이름을 앞에 붙여 보여 줍니다. 우리 칸은 강조 바탕 상자로 맨 위에 옵니다. 표를 `display: block` 으로 바꿔도 화면 읽기 프로그램이 표로 읽도록 HTML 에 `table·rowgroup·row·columnheader·rowheader·cell` 역할을 적어 둡니다.

## 6. 이름 규칙

1. **상태는 `is-` 로 시작합니다.** JS 가 붙였다 뗐다 하는 클래스는 이 규칙을 따릅니다.
   - 지금 쓰는 상태: `is-on`(선택), `is-open`(펼침 — 모바일 메뉴, 트랙 타일), `is-active`(현재 위치), `is-in`(나타남 애니메이션), `is-over`(파일을 끌어다 올림), `is-dragging`(끄는 중), `is-drop-before`(놓을 위치), `is-nav-open`(관리자 모바일 메뉴), `is-hidden`(숨긴 구역), `is-click`(누를 수 있는 표 줄), `is-done`(끝난 단계).
   - HTML 속성으로 표현할 수 있는 상태는 속성을 먼저 씁니다: `:disabled`, `[aria-selected]`(탭), `[aria-pressed]`, `[aria-current]`(페이지 번호), `[aria-invalid]`, `[aria-expanded]`, `[hidden]`. 칩·별점처럼 속성과 함께 `is-on` 을 붙이는 곳은 화면 모양만 `is-on` 으로 그립니다.
2. **의미색은 `ok` · `warn` · `danger` 만 씁니다.** 토큰(`--danger`), 클래스(`.toast-danger`, `.contrast-danger`), JS 값(`toast(…, 'danger')`) 모두 같습니다.
3. **변형은 접두어 방식입니다**: `.btn-primary`, `.badge-ok`, `.notice-box-warn`, `.toast-ok`.
4. **역할이 다르면 이름도 다르게 짓습니다**: `.btn-icon`(공통 알약 아이콘 버튼)과 `.tool-btn`(관리자 작은 사각 도구 버튼).

## 7. 유틸리티 클래스

인라인 `style="…"` 대신 씁니다. 모두 `base.css` 의 "유틸리티" 구역에 있습니다.

| 종류 | 클래스 |
|---|---|
| 여백 | `.m-0`, `.mt-1`~`.mt-6`, `.mb-1`~`.mb-5`, `.mr-2`, `.ml-auto` (숫자는 `--sp-*` 단계) |
| 배치 | `.row`(가로·줄바꿈·8px 간격), `.stack`(세로 grid·8px), `.stack-3`(12px), `.stack-5`(20px), `.col-full`, `.flex-1`, `.min-w-0`, `.items-center`, `.self-start`, `.self-center` |
| 글자 | `.text-xs`, `.text-md`, `.text-base`, `.text-lg`, `.text-ink-2`, `.text-accent`, `.text-center`, `.pre-line` |
| 그 밖 | `.border-0`, `.no-underline`, `.v-middle`, `.cursor-pointer`, `.list-reset` |
| 자주 쓰는 조합 | `.card-bare`, `.card-title-lg`, `.page-state`(404·불러오기 실패 화면), `.page-gap`, `.subhead`, `.input-sm`, `.input-xs`, `.input-inline`, `.input-narrow`, `.switch-sm`, `.code-digits` |

규칙:

- 유틸리티에는 `!important` 가 붙어 있습니다. 인라인 style 처럼 다른 규칙(예: `select.input` 높이, 모바일 `.form` 여백)보다 항상 이기게 하려는 것입니다. Bootstrap 유틸리티와 같은 방식입니다.
- 단, `display` 에는 붙이지 않습니다. `[hidden] { display: none !important }` 가 이겨야 `.row`·`.stack` 요소도 `hidden` 으로 숨길 수 있기 때문입니다.
- `.m-0` 은 `.mt-*`·`.mb-*` 보다 앞에 정의되어 있어야 합니다 (`class="m-0 mt-4"` 는 위 여백만 16px).
- `.row` 는 줄바꿈(`flex-wrap: wrap`)을 합니다. 버튼(`.btn` 은 글자가 줄바꿈되지 않음)처럼 줄어들지 않는 요소는 공간이 모자랄 때만 다음 줄로 내려가고, 공간이 넉넉하면 줄바꿈 없는 flex 와 똑같이 보입니다. v1.0.0 에서 줄바꿈 없이 쓰던 세 곳(가입 단계의 [이전]/[다음] 줄, 미디어 카드의 버튼 줄, 후보 상세의 배지 줄)도 이제 좁은 화면에서 넘치지 않고 다음 줄로 내려갑니다.
- 인라인 style 은 한 번만 쓰는 배치(특정 grid 칸 너비, 모달 너비 등)에만 남깁니다. 인라인 style 에 글자 크기나 색 값을 직접 적지 않습니다. 차트 범례 견본처럼 색이 꼭 필요하면 `var(--series-2)` 같은 토큰을 씁니다.
- 한 태그에 `class` 속성을 두 번 쓰지 않습니다 (뒤의 것이 무시됨).

## 8. 자동 검사 (`test/design-system.test.js`)

`npm test` 에 든 이 파일의 시험 22개가 위 규칙 가운데 일부를 확인합니다. 화면을 띄우지 않는 검사라서, 시험이 통과해도 규칙을 모두 지켰다는 뜻은 아닙니다. 무엇을 어디까지 보는지는 시험 파일이 기준입니다.

다루는 주제: 글자·바탕 대비 (시험 안의 목록에 적어 둔 조합), 강조색에서 만드는 토큰, 기본 색 값과 세 곳의 일치, 옛 색 값, 차트 색, 관리자 색 검사, 글자 크기 토큰, CSS 에 직접 쓴 색, 모서리 값, JS 의 인라인 style, class 속성 중복, 옛 클래스 이름, 비활성 모양의 선택자, 이 문서에 토큰·변형 이름이 나오는지.

## 9. 확인한 것과 확인하지 못한 것

확인한 것 (v1.1.0, 2026-12-04):

- 헤드리스 Edge 로 28개 화면(홈페이지·회원 앱·관리자 로그인 12개, 관리자 화면 16개)을 1440 · 820 · 390px 너비로 열어, 요소마다 계산된 스타일을 단계별로 비교했습니다. 바뀐 것은 의도한 값뿐이었습니다: 4px 단위로 맞춘 여백(예: 18→20px), 글자 크기 단계 통합(예: 14.5→15px, 22→24px), 모서리 토큰(10→8px, 16→18px), 색 토큰.
- 관리자 기본 글자 크기 17px 을 흉내 내면 표본 요소 1,273개의 글자가 모두 1.0625배가 되었고, 가로 넘침이나 콘솔 오류는 없었습니다.
- 대비 숫자는 `theme.js` 의 `contrastRatio()` 로 계산한 값입니다.

확인하지 못한 것:

- 실제 휴대폰(iOS Safari, Android Chrome)과 Safari·Firefox 에서는 보지 못했습니다. 위 확인은 Edge(Chromium)에서만 했습니다.
- 화면 읽기 프로그램(VoiceOver, NVDA)으로 들어 보지는 않았습니다.
- 윈도우 고대비 모드(forced-colors)와 인쇄 화면은 따로 다루지 않았습니다.
- 브라우저 기본 글자 크기를 사용자가 바꾼 경우는 `--base-scale` 흉내로만 확인했습니다.
- 화면에 잘 안 나오는 상태(반려 띠, 일부 모달, 404 화면 등)는 스냅숏에 없어서, 유틸리티 `!important` 규칙과 정적 검사로만 같은 결과를 확인했습니다.
