// 기본 모드(키 없음)의 '바다' — 규칙과 문장 틀로 동작합니다.
import { SLOT_LABELS, WEEKDAY_LABELS, weekdayOf } from '../lib/time.js';

const pickBy = (list, seed) => list[Math.abs(seed) % list.length];

const EI_TEXT = { E: '처음 만나도 금방 편해지는 편이에요.', I: '조용히 오래 이야기 나누는 걸 좋아해요.' };
const JP_TEXT = { J: '약속은 미리 정해 두는 계획형이고요.', P: '그날 기분 따라 움직이는 즉흥파예요.' };
const DATE_TEXT = { active: '새로운 곳을 같이 다니는 데이트', calm: '조용히 이야기 나누는 데이트', mixed: '어떤 데이트든' };
const CONTACT_TEXT = { often: '연락을 자주 주고받는', sometimes: '적당한 거리감을 지키는', rarely: '각자의 시간을 존중하는' };

/** 인터뷰 답으로 자기소개·이상형 초안 만들기 */
export function draftProfile(a) {
  const job = a.jobType === 'student' ? '대학생' : '직장인';
  const kw = (a.keywords || []).slice(0, 3);
  const parts = [`안녕하세요! ${a.district}에서 지내는 ${a.age}살 ${job} ${a.nickname}이에요.`];
  if (a.traits?.ei) parts.push(EI_TEXT[a.traits.ei]);
  if (a.traits?.jp) parts.push(JP_TEXT[a.traits.jp]);
  if (a.weekend) parts.push(`주말엔 보통 ${String(a.weekend).replace(/[.!]+$/, '')}.`);
  if (kw.length) parts.push(`${kw.join('·')} 이야기라면 언제든 환영이에요.`);
  if (a.values?.date) parts.push(`${DATE_TEXT[a.values.date]}${a.values.date === 'mixed' ? ' 좋아요.' : '를 좋아해요.'}`);
  const ideal = [];
  if (a.values?.contact) ideal.push(`${CONTACT_TEXT[a.values.contact]} 사람`);
  if (kw[0]) ideal.push(`${kw[0]}를 같이 즐길 수 있는 사람`);
  const idealType = `${ideal.length ? `${ideal.join(', ')}이면 좋겠어요.` : '편하게 대화가 잘 통하는 사람이면 좋겠어요.'}${a.ideal ? ` ${a.ideal}` : ''}`.trim();
  return { intro: parts.join(' '), idealType };
}

/** 데모 상대의 답장 */
export function demoReply(persona, lastMessage = '') {
  const kw = persona.keywords?.length ? persona.keywords : ['카페', '산책'];
  const msg = String(lastMessage);
  if (/안녕|반가|처음|하이|hello/i.test(msg)) {
    return `안녕하세요! 저도 반가워요 😊 저는 ${persona.district}에서 지내요. 바다가 우리 둘이 잘 맞을 거라고 하더라고요.`;
  }
  if (/언제|시간|약속|만나|만날|주말에|평일/.test(msg)) {
    return '좋아요! 대화방의 약속 패널에서 바다에게 시간이랑 장소를 부탁해 볼까요? 저도 가능한 시간은 적어 뒀어요.';
  }
  if (/취미|좋아|주말|관심|뭐 하|뭐해/.test(msg)) {
    return `저는 ${kw[0]}랑 ${kw[1] || kw[0]}를 좋아해요! 혹시 ${kw[0]} 좋아하세요?`;
  }
  if (/\?|？/.test(msg)) {
    return pickBy(['음… 좋은 질문이에요! 만나서 더 자세히 이야기해 드릴게요 ㅎㅎ', '저도 그게 궁금했어요! 그쪽은 어때요?'], msg.length);
  }
  return pickBy(['오 그렇군요! 더 듣고 싶어요.', '맞아요 ㅎㅎ 저도 그런 편이에요.', '재밌네요! 다음엔 만나서 이야기해요 :)'], msg.length);
}

export function slotLabel(slotKey) {
  const [day, slot] = slotKey.split('|');
  const [, m, d] = day.split('-');
  return `${Number(m)}월 ${Number(d)}일(${WEEKDAY_LABELS[weekdayOf(day)]}) ${SLOT_LABELS[slot]}`;
}

/** 약속 조율 결과를 바다의 말로 */
export function coordinateMessage({ slots = [], places = [], chosen = null }) {
  if (!chosen) {
    if (!slots.length) return '두 분의 가능한 시간이 아직 겹치지 않아요. 가능한 시간을 조금 더 넓혀 주시면 다시 찾아볼게요!';
    return '겹치는 시간은 찾았는데, 근처에 추천할 공개 장소가 아직 없어요. 운영자가 장소를 추가하면 다시 찾아볼게요.';
  }
  const place = places.find((p) => p.id === chosen.venueId) || places[0];
  const more = slots.length > 1 ? ` 이 밖에도 ${slots.length - 1}개의 시간이 더 겹쳐요.` : '';
  return `${slotLabel(chosen.slotKey)}에 ${place.name}(${place.district}) 어때요? 두 분 활동 지역의 중간쯤이고 사람이 많은 공개 장소예요.${more}`;
}
