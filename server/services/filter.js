// 대화 필터 — 연락처·링크·욕설을 가립니다

const MASK = '●●●';

// 가리는 것은 자주 쓰는 형식뿐이다 (숫자를 글자로 풀어 쓰거나 띄엄띄엄 쓰는 표현, 목록에 없는 도메인은 못 잡는다).
const RULES = [
  // 국제번호 형식의 한국 휴대폰: +82 10-1234-5678, 82-10-…, +8210…, +82 (0)10-…. 앞에 다른 숫자가 붙어 있으면 (예: 1982 10 …) 번호로 보지 않는다.
  { reason: 'contact', re: /(?<!\d)\+?82[-.\s]*(?:\(0\))?0?10[-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g },
  { reason: 'contact', re: /01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}/g },
  // 유선·인터넷전화: 02, 031~065, 070 (예: 02-123-4567, 051-1234-5678)
  { reason: 'contact', re: /(?<!\d)0(?:2|[3-6][1-5]|70)[-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g },
  // 대표번호: 15xx·16xx·18xx-1234 (구분 기호가 있을 때만 — 8자리 숫자를 모두 번호로 보면 가격을 가린다)
  { reason: 'contact', re: /(?<!\d)1[568]\d{2}[-.]\d{4}(?!\d)/g },
  { reason: 'contact', re: /[\w.+-]+@[\w-]+(\.[\w-]+)+/g }, // 이메일
  { reason: 'contact', re: /(카톡|카카오톡|오픈채팅|인스타|라인)\s*(아이디|id)?\s*[:：]?\s*[\w.@-]{3,}/gi },
  { reason: 'contact', re: /\b(kakao(talk)?|instagram|insta|line)\s*(id|아이디)\s*[:：]?\s*[\w.@-]{3,}/gi }, // 영어는 'id' 가 붙을 때만
  { reason: 'contact', re: /(^|\s)@[A-Za-z0-9_.]{3,}/g }, // @아이디
  { reason: 'link', re: /(https?:\/\/|www\.)\S+/gi },
  // 앞머리 없는 주소: 자주 쓰는 최상위 도메인이 붙은 것 (open.kakao.com/o/abc, instagram.com/x, example.co.kr/page).
  // me·ly·to 는 일반 글자와 겹치기 쉬워서 뒤에 / 가 올 때만 (naver.me/abc). 3.5점·v1.2 처럼 숫자만 있는 것은 가리지 않는다.
  { reason: 'link', re: /(?<![\w@.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:(?:com|net|org|kr|io|link|app|gg|tv|xyz|info|biz|dev|site|online|store|shop|page|blog|cc)(?![a-z0-9-])|(?:me|ly|to)(?=\/))(?:[/?#]\S*)?/gi },
  { reason: 'profanity', re: /(씨발|시발|씨바|ㅅㅂ|ㅆㅂ|병신|ㅂㅅ|좆|존나|ㅈㄴ|개새끼|개새|미친놈|미친년|꺼져)/g },
];

export function filterMessage(text) {
  let out = String(text ?? '');
  const reasons = [];
  for (const { reason, re } of RULES) {
    re.lastIndex = 0;
    if (re.test(out)) {
      re.lastIndex = 0;
      out = out.replace(re, MASK);
      if (!reasons.includes(reason)) reasons.push(reason);
    }
  }
  return { text: out, flagged: reasons.length > 0, reasons };
}
