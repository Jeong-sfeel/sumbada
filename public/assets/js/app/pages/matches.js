// 매칭 목록 — 연결 전인 줄은 마지막 메시지 자리에 연결 상태만 보여 준다 (연결 요금)
import { api } from '../../common/api.js';
import { esc, relTime } from '../../common/dom.js';
import { avatarOf, personMeta, APPT_STATUS, badges } from '../ui.js';
import { isLocked, listLabel } from '../../../../shared/connection-view.js';

export async function render(ctx) {
  const { main } = ctx;
  const { items } = await api('/api/app/matches');
  const now = Date.now(); // 남은 시간은 그리는 순간의 시각으로 센다
  main.innerHTML = `<div class="page-head"><div><h1>매칭·대화</h1><p>서로 마음이 통한 분들이에요. 대화와 약속 조율은 대화방에서 해요.</p></div></div>
    ${items.length ? `<div class="match-list">${items.map((m) => `<a class="match-row" href="/app/matches/${m.id}">
        <img src="${avatarOf(m.partner)}" alt="">
        <div class="min-w-0"><b>${esc(m.partner.nickname)}</b> <span class="small muted">${personMeta(m.partner)}</span> ${badges(m.partner)}
          ${isLocked(m.connection)
            ? `<p class="conn-state"><span class="badge ${m.connection.status === 'expired' ? 'badge-line' : 'badge-soft'}">${esc(listLabel(m.connection, now))}</span></p>`
            : `<p>${m.lastMessage ? esc(m.lastMessage.body) : '아직 대화가 없어요. 먼저 인사해 보세요!'}</p>`}</div>
        <div class="match-side">${m.appointment ? APPT_STATUS[m.appointment.status] : ''}${m.unread ? `<span class="badge badge-accent">${m.unread}</span>` : ''}<span class="small muted">${relTime(m.lastMessage?.created_at || m.createdAt)}</span></div>
      </a>`).join('')}</div>`
    : '<div class="empty"><p class="empty-title">아직 매칭된 분이 없어요</p><p class="empty-desc">오늘의 추천에서 수락하거나 후보에게 관심을 보내 보세요.</p><a class="btn btn-primary btn-sm" href="/app/today">오늘의 추천 보기</a></div>'}`;
}
