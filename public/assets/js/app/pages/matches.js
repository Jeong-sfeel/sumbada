// 매칭 목록
import { api } from '../../common/api.js';
import { esc, relTime } from '../../common/dom.js';
import { avatarOf, personMeta, APPT_STATUS, badges } from '../ui.js';

export async function render(ctx) {
  const { main } = ctx;
  const { items } = await api('/api/app/matches');
  main.innerHTML = `<div class="page-head"><div><h1>매칭·대화</h1><p>서로 마음이 통한 분들이에요. 대화하고 바다에게 약속을 부탁해 보세요.</p></div></div>
    ${items.length ? `<div class="match-list">${items.map((m) => `<a class="match-row" href="/app/matches/${m.id}">
        <img src="${avatarOf(m.partner)}" alt="">
        <div class="min-w-0"><b>${esc(m.partner.nickname)}</b> <span class="small muted">${personMeta(m.partner)}</span> ${badges(m.partner)}
          <p>${m.lastMessage ? esc(m.lastMessage.body) : '아직 대화가 없어요. 먼저 인사해 보세요!'}</p></div>
        <div class="match-side">${m.appointment ? APPT_STATUS[m.appointment.status] : ''}${m.unread ? `<span class="badge badge-accent">${m.unread}</span>` : ''}<span class="small muted">${relTime(m.lastMessage?.created_at || m.createdAt)}</span></div>
      </a>`).join('')}</div>`
    : '<div class="empty"><p class="empty-title">아직 매칭된 분이 없어요</p><p class="empty-desc">오늘의 추천에서 수락하거나 후보에게 관심을 보내 보세요.</p><a class="btn btn-primary btn-sm" href="/app/today">오늘의 추천 보기</a></div>'}`;
}
