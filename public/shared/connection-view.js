// 연결 요금 — 회원 화면의 판단과 문장을 모은 순수 함수 (브라우저 API 를 쓰지 않아 node:test 로 시험한다).
// conn 은 서버가 매칭마다 싣는 '나에게 보이는 연결 상태' { status, deadlineAt, pressed, pressSeq, quote, payment, trial } 이고, 연결 줄이 없으면 null (열린 대화방) 이다.
// 금액·기간은 응답의 값을 그린다 (여기에 숫자를 박지 않는다).

const HOUR = 3600000;
const DAY = 24 * HOUR;

/** 연결 전이라 대화방이 잠겨 있는지: 연결 줄이 있고 아직 connected 가 아니다 (null 은 열린 대화방). */
export function isLocked(conn) {
  return Boolean(conn) && conn.status !== 'connected';
}

/** [연결하기]·[다시 연결하기] 에 실어 보내는 기준값: 화면이 읽어 온 값을 복사한다 (확인창이 떠 있는 동안 화면의 값이 바뀌어도 잡아 둔 값은 그대로). */
export function connectBase(conn) {
  const q = conn.quote;
  return { status: conn.status, pressed: conn.pressed, quote: q ? { kind: q.kind, amount: q.amount } : null };
}

/** [연결 취소] 에 실어 보내는 기준값. pressSeq (기다림·내가 누름일 때 내 쪽의 누름 횟수) 까지 실어, 그 사이 다른 탭에서 취소하고 다시 신청한 누름을 지우지 않게 한다. 응답에 없으면 null. */
export function cancelBase(conn) {
  return { status: conn.status, pressed: conn.pressed, pressSeq: conn.pressSeq ?? null };
}

/** 원 단위 정수에 천 단위 쉼표를 넣는다 (브라우저·서버의 언어 설정과 상관없이 같은 글자). */
const won = (amount) => `${String(Math.trunc(Number(amount) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}원`;

/** 견적 글자: free 는 '무료' (무료 횟수가 1 이 아닐 수 있어 '첫 연결' 이라고 하지 않는다), paid 는 금액 + 원 (0 이면 '0원'). */
export function quoteText(quote) {
  return quote?.kind === 'free' ? '무료' : won(quote?.amount);
}

/** 마감까지 남은 시간 (내림). 하루 이상이면 'N일 N시간 남음', 한 시간 이상이면 'N시간 남음', 그 아래(0 이하 포함)면 '1시간 안에 닫혀요'. */
export function remainingText(deadlineAt, now) {
  const left = Number(deadlineAt) - Number(now);
  if (left >= DAY) return `${Math.floor(left / DAY)}일 ${Math.floor((left % DAY) / HOUR)}시간 남음`;
  if (left >= HOUR) return `${Math.floor(left / HOUR)}시간 남음`;
  return '1시간 안에 닫혀요';
}

/** [매칭·대화] 목록 줄의 상태 표시. 열린 대화방(null)과 연결된 줄은 null (지금 그대로 그린다). */
export function listLabel(conn, now) {
  if (!isLocked(conn)) return null;
  if (conn.status === 'expired') return '닫힘';
  return `${conn.pressed ? '상대를 기다리는 중' : '연결 전'} · ${remainingText(conn.deadlineAt, now)}`;
}

/** 장부 한 줄의 글자: 무료면 '무료', 아니면 '모의 결제 N원'. 가상 상대면 앞에 '체험 · ' 을 붙인다 (체험 줄에도 종류와 금액이 있다). 장부 줄이 없으면 (요금을 끄면서 열린 줄) '요금 없이 열림'. */
export function paymentText(p) {
  if (!p) return '요금 없이 열림';
  const text = p.kind === 'free' ? '무료' : `모의 결제 ${won(p.amount)}`;
  return p.trial ? `체험 · ${text}` : text;
}

/** 연결된 대화방 머리의 표시. 가상 상대인지(trial)는 연결 상태에 있고 payment 에는 없으므로 합쳐서 그린다. 열린 대화방(null)·연결 전이면 null. */
export function connectedLabel(conn) {
  if (!conn || conn.status !== 'connected') return null;
  return `연결됨 · ${paymentText(conn.payment ? { ...conn.payment, trial: conn.trial } : null)}`;
}

/**
 * [연결하기]·[다시 연결하기] 확인창의 본문. quote = 누른 순간의 견적, trial = 상대가 가상 프로필인지 (누른 순간의 값).
 * 실제 상대는 상대도 눌러야 연결·결제된다 (화면은 상대가 먼저 눌렀는지 모르므로 그 경우도 함께 말한다). 가상 프로필은 서버가 같은 거래에서 상대의 누름도 기록해, 내가 누르는 순간 연결되고 장부 줄이 남는다.
 * 유료(0원 포함)·무료는 견적 종류로 고른다.
 */
export function confirmText(quote, trial) {
  const paid = quote?.kind === 'paid';
  if (trial === true) return paid ? `${quoteText(quote)} 모의 결제로 연결할까요? 가상 프로필이라 누르면 바로 연결되고 그때 결제돼요.` : '무료로 연결할까요? 가상 프로필이라 누르면 바로 대화방이 열려요.';
  return paid ? `${quoteText(quote)} 모의 결제로 연결을 신청할까요? 상대도 누르면 그때 결제돼요 (상대가 이미 눌렀다면 바로 연결되고 결제돼요).` : '무료로 연결을 신청할까요? 상대도 누르면 대화방이 열려요 (상대가 이미 눌렀다면 바로 열려요).';
}

/** [연결하기]·[다시 연결하기] 확인창의 확인 단추 이름. 가상 프로필은 본문이 '연결할까요?' 라 '연결하기', 실제 상대는 '신청하기'. */
export function confirmOkLabel(trial) {
  return trial === true ? '연결하기' : '신청하기';
}

/**
 * 연결 안내의 첫 문장. 실제 상대는 두 사람이 모두 눌러야 열리고, 가상 프로필은 서버가 상대의 누름을 대신 기록하므로 회원만 누르면 된다.
 * 닫힘(expired) 이면 화면의 단추가 [다시 연결하기] 라 그 이름을 쓴다 (닫힌 뒤 상대가 먼저 다시 눌러도 나에게는 닫힘으로 보인다).
 * 기다림이고 내가 눌렀으면 상대의 차례라 단추 이름을 쓰지 않는다 (상대의 단추는 [연결하기] 이거나, 다시 연 회차면 [다시 연결하기]).
 */
export function guideIntro(conn) {
  if (conn?.status === 'waiting' && conn.pressed) return '상대도 연결을 신청하면 대화방이 열려요.';
  const button = conn?.status === 'expired' ? '[다시 연결하기]' : '[연결하기]';
  return conn?.trial === true ? `대화방을 열려면 ${button}를 눌러야 해요.` : `대화방을 열려면 두 분 모두 ${button}를 눌러야 해요.`;
}

/**
 * 연결 안내의 결제 문장. 가상 프로필이고 내가 아직 누르지 않았으면 (기다림·닫힘) 누르면 바로 연결된다고 말한다.
 * 그 밖 (실제 상대, 또는 가상 프로필인데 누른 뒤에도 연결되지 않고 기다리는 응답) 에는 '상대가 누르기 전에는 결제되지 않아요.'
 */
export function guideNote(conn) {
  return conn?.trial === true && !conn.pressed ? '가상 프로필이라 누르면 바로 연결돼요.' : '상대가 누르기 전에는 결제되지 않아요.';
}

/** 받침에 따라 '으로'/'로' (받침이 없거나 ㄹ 이면 '로'). 한글이 아니면 '로'. */
function withRo(word) {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code < 0 || code > 11171) return `${word}로`;
  const jong = code % 28;
  return jong === 0 || jong === 8 ? `${word}로` : `${word}으로`;
}

const CHANGED_GENERIC = '그 사이 상태가 바뀌었어요. 다시 확인해 주세요.';

/**
 * 누르기·취소가 409 connection_changed 로 거절된 뒤 무엇이 바뀌었는지 (before = 누를 때 잡은 상태, after = 409 본문의 지금 상태).
 * after 가 null (연결 줄이 없는 열린 대화방) 이면 일반 문장. 연결됐으면 '연결됐어요', 기다리다 닫혔으면 '닫혔어요'
 * (마감이 지났거나, 다시 연 회차에서 다른 탭이 신청을 취소했을 수 있어 까닭은 말하지 않는다),
 * 상태와 누름은 같고 견적만 다르면 새 요금 (취소의 기준값처럼 before 에 견적이 없으면 견적을 견주지 않는다), 그 밖에는 일반 문장.
 */
export function changeNotice(before, after) {
  if (!after) return CHANGED_GENERIC;
  if (after.status === 'connected') return '그 사이 연결됐어요.';
  if (after.status === 'expired' && before?.status !== 'expired') return '그 사이 닫혔어요.';
  const sameState = before?.status === after.status && before?.pressed === after.pressed;
  const quoteChanged = Boolean(before?.quote && after.quote) && (before.quote.kind !== after.quote.kind || before.quote.amount !== after.quote.amount);
  if (sameState && quoteChanged) return `연결 요금이 ${withRo(quoteText(after.quote))} 바뀌었어요. 확인하고 다시 눌러 주세요.`;
  return CHANGED_GENERIC;
}
