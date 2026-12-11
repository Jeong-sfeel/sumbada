// 대화 필터 — 연락처·링크·욕설을 가립니다

const MASK = '●●●';

const RULES = [
  { reason: 'contact', re: /01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}/g },
  { reason: 'contact', re: /[\w.+-]+@[\w-]+(\.[\w-]+)+/g }, // 이메일
  { reason: 'contact', re: /(카톡|카카오톡|오픈채팅|인스타|라인)\s*(아이디|id)?\s*[:：]?\s*[\w.@-]{3,}/gi },
  { reason: 'contact', re: /\b(kakao(talk)?|instagram|insta|line)\s*(id|아이디)\s*[:：]?\s*[\w.@-]{3,}/gi }, // 영어는 'id' 가 붙을 때만
  { reason: 'contact', re: /(^|\s)@[A-Za-z0-9_.]{3,}/g }, // @아이디
  { reason: 'link', re: /(https?:\/\/|www\.)\S+/gi },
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
