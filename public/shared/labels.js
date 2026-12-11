// 서버와 브라우저가 함께 쓰는 이름표

export const FEATURE_KEYS = ['interest', 'personality', 'values', 'age', 'distance', 'lifestyle', 'job', 'verified'];

export const FEATURE_LABELS = {
  interest: '관심사',
  personality: '성격',
  values: '연애관',
  age: '나이',
  distance: '거리',
  lifestyle: '생활 방식',
  job: '신분',
  verified: '인증',
};

export const KEYWORDS = [
  '러닝', '전시', '카페', '맛집', '영화', '독서', '등산', '요가', '게임', '음악',
  '여행', '사진', '요리', '야구', '서핑', '드라이브', '반려동물', '클라이밍', '보드게임', '와인',
];

export const PASS_REASONS = {
  distance: '거리가 멀어요',
  interest: '관심사가 달라요',
  age: '나이 차이',
  lifestyle: '생활 방식',
  none: '그냥요',
};

export const FEEDBACK_TAGS = ['대화가 잘 통해요', '시간 약속을 잘 지켜요', '매너가 좋아요', '프로필과 달라요', '불편했어요'];

export const TRAIT_AXES = {
  ei: { label: '에너지', options: { E: '외향', I: '내향' } },
  jp: { label: '주말 스타일', options: { J: '계획형', P: '즉흥형' } },
  ft: { label: '판단', options: { F: '감성', T: '이성' } },
  hs: { label: '휴일', options: { H: '집순·집돌', S: '활동파' } },
};

export const VALUE_OPTIONS = {
  contact: { often: '자주 연락', sometimes: '적당히 연락', rarely: '필요할 때 연락' },
  date: { active: '활동적인 데이트', calm: '조용한 데이트', mixed: '둘 다 좋아요' },
};

export const LIFESTYLE_OPTIONS = {
  drink: { no: '안 마셔요', sometimes: '가끔', often: '자주' },
  smoke: { no: '비흡연', yes: '흡연' },
};

export const JOB_LABELS = { student: '대학생', worker: '직장인' };
export const GENDER_LABELS = { M: '남성', F: '여성' };
export const SEEKING_LABELS = { M: '남성', F: '여성', ANY: '모두' };
export const BADGE_LABELS = { school: '학교 인증', company: '직장 인증' };
export const POST_CATEGORIES = { notice: '공지', event: '이벤트', tip: '연애 팁' };
export const REPORT_REASONS = { abuse: '욕설·비하', fake: '허위 프로필', spam: '광고·스팸', harass: '불쾌한 연락', etc: '기타' };
