// 홈페이지 섹션 타입별 입력 항목 정의
// 관리자 화면의 입력 폼은 이 정의로 자동 생성되고, 서버도 이 정의로 저장 값을 검사합니다.
// kind: text | textarea | image | link | list | toggle | select | date
// textarea 의 'lines' 항목은 "한 줄에 하나"씩 입력하는 목록입니다.

const KICKER = { key: 'kicker', label: '작은 영문 제목', kind: 'text', max: 40, help: '제목 위에 작게 나오는 영문 글자예요. 예: ABOUT' };
const TITLE = { key: 'title', label: '제목', kind: 'textarea', max: 120, help: '*별표*로 감싼 말은 강조색으로 보여요. 줄을 바꾸면 화면에서도 줄이 바뀌어요.' };

export const SECTION_TYPES = {
  topbar: {
    label: '띠 배너',
    desc: '화면 맨 위의 한 줄 공지',
    fields: [
      { key: 'text', label: '공지 문구', kind: 'text', max: 80 },
      { key: 'linkLabel', label: '링크 글자', kind: 'text', max: 20 },
      { key: 'linkHref', label: '링크 주소', kind: 'link' },
      { key: 'until', label: '표시 마감일(비우면 계속)', kind: 'date' },
    ],
  },
  hero: {
    label: '첫 화면',
    desc: '방문자가 가장 먼저 보는 큰 제목 영역',
    fields: [
      { key: 'eyebrow', label: '제목 위 알약 라벨', kind: 'text', max: 40 },
      TITLE,
      { key: 'lead', label: '소개 문장', kind: 'textarea', max: 200 },
      { key: 'primaryLabel', label: '주 버튼 글자', kind: 'text', max: 20 },
      { key: 'primaryHref', label: '주 버튼 링크', kind: 'link' },
      { key: 'secondaryLabel', label: '보조 버튼 글자', kind: 'text', max: 20 },
      { key: 'secondaryHref', label: '보조 버튼 링크', kind: 'link' },
      { key: 'image', label: '오른쪽 이미지(비우면 칩 패널)', kind: 'image' },
      {
        key: 'facts', label: '숫자 강조 (최대 3개)', kind: 'list', maxItems: 3,
        itemFields: [
          { key: 'value', label: '굵은 글자', kind: 'text', max: 16 },
          { key: 'label', label: '설명', kind: 'text', max: 30 },
        ],
      },
      {
        key: 'panelGroups', label: '오른쪽 칩 묶음', kind: 'list', maxItems: 3,
        itemFields: [
          { key: 'title', label: '묶음 이름', kind: 'text', max: 20 },
          { key: 'chips', label: '칩 (한 줄에 하나)', kind: 'textarea', lines: true, max: 400 },
        ],
      },
    ],
  },
  compare: {
    label: '비교표',
    desc: "썸바다와 다른 방식을 항목별로 견주는 표. 다른 회사 이름 대신 범주로 적고, '최초'·'유일'과 성과 수치는 쓰지 않아요.",
    fields: [
      KICKER, TITLE,
      { key: 'desc', label: '설명', kind: 'textarea', max: 300 },
      { key: 'colOurs', label: '우리 칸 이름 (강조돼요)', kind: 'text', max: 20, help: '비우면 사이트 이름이 나와요.' },
      { key: 'colB', label: '비교 칸 1 이름', kind: 'text', max: 20 },
      { key: 'colC', label: '비교 칸 2 이름 (비우면 칸 숨김)', kind: 'text', max: 20 },
      { key: 'colD', label: '비교 칸 3 이름 (비우면 칸 숨김)', kind: 'text', max: 20 },
      {
        key: 'rows', label: '비교 항목', kind: 'list', maxItems: 10,
        itemFields: [
          { key: 'label', label: '항목 이름', kind: 'text', max: 20 },
          { key: 'ours', label: '우리 칸 내용', kind: 'text', max: 40 },
          { key: 'b', label: '비교 칸 1 내용', kind: 'text', max: 40 },
          { key: 'c', label: '비교 칸 2 내용', kind: 'text', max: 40 },
          { key: 'd', label: '비교 칸 3 내용', kind: 'text', max: 40 },
        ],
      },
      { key: 'note', label: '표 아래 안내 (기준일·출처)', kind: 'textarea', max: 300 },
    ],
  },
  about: {
    label: '바다 소개 (어두운 영역)',
    desc: '번호가 붙은 카드 4장',
    fields: [
      KICKER, TITLE,
      { key: 'lead', label: '소개 문장', kind: 'textarea', max: 300 },
      {
        key: 'cards', label: '카드', kind: 'list', maxItems: 6,
        itemFields: [
          { key: 'title', label: '카드 제목', kind: 'text', max: 30 },
          { key: 'items', label: '세부 항목 (한 줄에 하나)', kind: 'textarea', lines: true, max: 300 },
        ],
      },
    ],
  },
  steps: {
    label: '이용 방법',
    desc: '단계별 카드',
    fields: [
      KICKER, TITLE,
      {
        key: 'items', label: '단계', kind: 'list', maxItems: 8,
        itemFields: [
          { key: 'title', label: '단계 이름', kind: 'text', max: 20 },
          { key: 'desc', label: '설명', kind: 'textarea', max: 120 },
        ],
      },
    ],
  },
  tracks: {
    label: '기능 · 안전',
    desc: '두 개의 카드 묶음. 타일을 누르면 자세한 설명 창이 열려요.',
    fields: [
      KICKER, TITLE,
      { key: 'desc', label: '설명', kind: 'textarea', max: 300 },
      { key: 'aName', label: '왼쪽 묶음 이름', kind: 'text', max: 20 },
      { key: 'aDesc', label: '왼쪽 묶음 설명', kind: 'text', max: 80 },
      {
        key: 'aTiles', label: '왼쪽 타일', kind: 'list', maxItems: 8,
        itemFields: [
          { key: 'title', label: '타일 제목', kind: 'text', max: 24 },
          { key: 'sub', label: '한 줄 설명', kind: 'text', max: 40 },
          { key: 'detail', label: '자세한 설명(창)', kind: 'textarea', max: 600 },
        ],
      },
      { key: 'bName', label: '오른쪽 묶음 이름', kind: 'text', max: 20 },
      { key: 'bDesc', label: '오른쪽 묶음 설명', kind: 'text', max: 80 },
      {
        key: 'bTiles', label: '오른쪽 타일', kind: 'list', maxItems: 8,
        itemFields: [
          { key: 'title', label: '타일 제목', kind: 'text', max: 24 },
          { key: 'sub', label: '한 줄 설명', kind: 'text', max: 40 },
          { key: 'detail', label: '자세한 설명(창)', kind: 'textarea', max: 600 },
        ],
      },
    ],
  },
  highlight: {
    label: '강조 배너',
    desc: '큰 숫자와 3단계 흐름',
    fields: [
      KICKER,
      { key: 'number', label: '큰 숫자', kind: 'text', max: 6 },
      { key: 'unit', label: '숫자 단위', kind: 'text', max: 6 },
      TITLE,
      { key: 'desc', label: '설명', kind: 'textarea', max: 400 },
      {
        key: 'steps', label: '흐름 단계', kind: 'list', maxItems: 4,
        itemFields: [{ key: 'text', label: '단계', kind: 'text', max: 24 }],
      },
    ],
  },
  marquee: {
    label: '흐르는 지역 이름',
    desc: '부산 만남 지역 이름이 옆으로 흘러요',
    fields: [
      KICKER, TITLE,
      { key: 'desc', label: '설명', kind: 'text', max: 100 },
      { key: 'items', label: '지역 이름 (한 줄에 하나)', kind: 'textarea', lines: true, max: 800 },
    ],
  },
  voices: {
    label: '후기',
    desc: '후기 카드. 예시 후기라면 반드시 안내 문구를 남겨 주세요.',
    fields: [
      KICKER, TITLE,
      { key: 'note', label: '안내 문구', kind: 'text', max: 100 },
      {
        key: 'items', label: '후기', kind: 'list', maxItems: 8,
        itemFields: [
          { key: 'quote', label: '후기 내용', kind: 'textarea', max: 300 },
          { key: 'name', label: '작성자 표시', kind: 'text', max: 30 },
          { key: 'meta', label: '부가 정보', kind: 'text', max: 30 },
        ],
      },
    ],
  },
  notice: {
    label: '공지 미리보기',
    desc: '게시판의 최신 글을 자동으로 보여 줘요',
    fields: [
      KICKER, TITLE,
      { key: 'count', label: '보여 줄 글 수', kind: 'select', options: ['3', '4', '6'] },
      { key: 'moreLabel', label: '전체 보기 버튼 글자', kind: 'text', max: 20 },
    ],
  },
  faq: {
    label: '자주 묻는 질문',
    desc: '검색창이 함께 나와요',
    fields: [
      KICKER, TITLE,
      { key: 'searchPlaceholder', label: '검색창 안내 문구', kind: 'text', max: 60 },
      {
        key: 'items', label: '질문과 답변', kind: 'list', maxItems: 30,
        itemFields: [
          { key: 'q', label: '질문', kind: 'text', max: 100 },
          { key: 'a', label: '답변', kind: 'textarea', max: 800 },
        ],
      },
    ],
  },
  contact: {
    label: '문의하기',
    desc: '문의 폼. 보낸 문의는 관리자 화면 [문의]에 쌓여요.',
    fields: [
      KICKER, TITLE,
      { key: 'desc', label: '설명', kind: 'textarea', max: 300 },
      {
        key: 'points', label: '왼쪽 안내 항목', kind: 'list', maxItems: 5,
        itemFields: [{ key: 'text', label: '항목', kind: 'text', max: 40 }],
      },
      { key: 'submitLabel', label: '보내기 버튼 글자', kind: 'text', max: 20 },
      { key: 'privacyNote', label: '개인정보 안내', kind: 'textarea', max: 300 },
    ],
  },
};

export const FONT_OPTIONS = [
  { family: 'Pretendard', label: '프리텐다드 (기본)', cssUrl: 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css', stack: '"Pretendard Variable", Pretendard' },
  { family: 'Noto Sans KR', label: '노토 산스', cssUrl: 'https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;700;800&display=swap', stack: '"Noto Sans KR"' },
  { family: 'IBM Plex Sans KR', label: 'IBM 플렉스 산스', cssUrl: 'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+KR:wght@400;500;600;700&display=swap', stack: '"IBM Plex Sans KR"' },
  { family: 'Gowun Dodum', label: '고운 돋움', cssUrl: 'https://fonts.googleapis.com/css2?family=Gowun+Dodum&display=swap', stack: '"Gowun Dodum"' },
];

export const FONT_FALLBACK = '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", system-ui, sans-serif';

export function fontOf(family) {
  return FONT_OPTIONS.find((f) => f.family === family) || FONT_OPTIONS[0];
}

/** 섹션 타입의 빈 데이터 (관리자가 새 섹션을 추가할 때) */
export function emptySectionData(type) {
  const out = {};
  for (const f of SECTION_TYPES[type].fields) {
    out[f.key] = f.kind === 'list' ? [] : f.kind === 'toggle' ? false : f.kind === 'select' ? f.options[0] : '';
  }
  return out;
}
