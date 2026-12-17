// 홈페이지 요금 안내 문장 (순수 함수). 서버(첫 화면)와 브라우저가 함께 쓴다.
// 숫자는 모두 설정값(GET /api/site 의 pricing)에서 온다. 요금이 꺼져 있으면 pricing 은 null 이고 문장이 없다.

/** 정수에 천 단위 쉼표를 붙인 글자 (4900 → '4,900'). */
export function commaNumber(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * pricing = { amount, freeCount, waitDays, demoMode } 또는 null.
 * 차례: 무료 문장(무료 횟수가 있을 때) → 금액 문장 → 회원끼리 누르기 문장 → 기다리는 기간 문장 → 모의 결제 문장
 * → 가상 프로필 문장(데모 모드일 때. 무료 횟수가 있으면 체험 연결도 무료 횟수에 든다는 문장을 이어 붙인다).
 * 금액·기간은 지금 설정값이라 '지금'·'새 매칭' 으로 말한다: 이미 누른 회원의 견적과 이미 정해진 마감은 설정을 바꿔도 그대로다.
 */
export function pricingLines(pricing) {
  if (!pricing) return [];
  const { amount, freeCount, waitDays, demoMode } = pricing;
  const out = [];
  if (freeCount > 0) out.push(`회원마다 연결 ${freeCount}회는 무료예요.`);
  out.push(`${freeCount > 0 ? '무료가 아닌 연결은' : '연결은'} 지금 1건에 ${commaNumber(amount)}원이에요. [연결하기]를 누를 때 확인창에 나온 금액으로, 연결됐을 때만 결제돼요.`);
  out.push('회원끼리는 두 분 모두 [연결하기]를 눌러야 연결돼요.');
  out.push(`새 매칭은 ${waitDays}일 안에 연결되지 않으면 닫혀요. 닫힌 매칭에는 요금이 없어요.`);
  out.push('지금은 시연판이라 모의 결제예요. 실제 돈은 나가지 않아요.');
  if (demoMode) out.push(`가상 프로필과는 내가 누르면 바로 연결돼요.${freeCount > 0 ? ' 이 체험 연결도 무료 횟수에 들어가요.' : ''}`);
  return out;
}
