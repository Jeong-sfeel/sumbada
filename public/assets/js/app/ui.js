// 회원 화면 공용 조각
import { esc } from '../common/dom.js';
import { JOB_LABELS, BADGE_LABELS, TRAIT_AXES, VALUE_OPTIONS } from '../../../shared/labels.js';

export const avatarOf = (u) => esc(u?.photoUrl || u?.avatarUrl || '/assets/brand/logo-128.png');

export function personMeta(u) {
  return `${u.age}세 · ${esc(u.district)} · ${esc(JOB_LABELS[u.jobType] || '')}`;
}

export function badges(u) {
  return [
    u.isDemo ? '<span class="badge badge-bada">데모 프로필</span>' : '',
    u.badge ? `<span class="badge badge-ok">✓ ${esc(BADGE_LABELS[u.badge])}</span>` : '',
  ].join('');
}

export function keywordChips(list = [], max = 6) {
  return `<ul class="chips">${list.slice(0, max).map((k) => `<li class="chip chip-plain">${esc(k)}</li>`).join('')}</ul>`;
}

export function traitChips(u) {
  const out = [];
  for (const [axis, def] of Object.entries(TRAIT_AXES)) if (u.traits?.[axis]) out.push(def.options[u.traits[axis]]);
  if (u.values?.date) out.push(VALUE_OPTIONS.date[u.values.date]);
  if (u.values?.contact) out.push(VALUE_OPTIONS.contact[u.values.contact]);
  return out.length ? `<ul class="chips">${out.map((t) => `<li class="chip chip-gray">${esc(t)}</li>`).join('')}</ul>` : '';
}

const WD = ['일', '월', '화', '수', '목', '금', '토'];
const SLOT = { lunch: '점심 12시', afternoon: '오후 3시', evening: '저녁 7시' };
export function slotLabel(slotKey) {
  const [day, slot] = String(slotKey).split('|');
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${WD[d.getUTCDay()]}) ${SLOT[slot] || ''}`;
}

export const APPT_STATUS = {
  proposed: '<span class="badge badge-warn">약속 제안</span>',
  confirmed: '<span class="badge badge-ok">약속 확정</span>',
  done: '<span class="badge badge-dark">만남 완료</span>',
  cancelled: '<span class="badge">취소</span>',
};

export const SIGNAL_LABEL = { accept: '수락', pass: '패스', interest: '관심', feedback: '피드백' };
