// AI 주선자 '바다' — 기본 모드(규칙)와 Claude 모드를 감싸는 한 곳.
// 모든 메서드는 Claude 가 실패·지연·검증 실패하면 기본 모드 결과를 돌려줍니다.
import { createClaudeClient, claudeText, claudeJSON, claudeToolLoop, betaTool, DEFAULT_MODEL } from './claude.js';
import * as fb from './fallback.js';
import { runTool } from './tools.js';
import { SLOT_KIND } from '../services/places.js';
import { getMatchFor, partnerOf } from '../services/matching.js';
import { hydrateUser, ageOf } from '../services/features.js';
import { dayKey } from '../lib/time.js';

const TIMEOUT_MS = 15000;

function withTimeout(promise, ms = TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const warn = (what, err) => console.warn(`[바다] Claude ${what} 실패 → 기본 모드로 응답:`, err?.message || err);
const clip = (s, n) => [...String(s ?? '')].slice(0, n).join('').trim();

function basicCoordinate(db, matchId, userId, now) {
  const ctx = { userId, matchId, now };
  const { slots } = runTool(db, 'compare_schedules', {}, ctx);
  let places = [];
  let chosen = null;
  if (slots.length) {
    places = runTool(db, 'search_places', { kind: SLOT_KIND[slots[0].split('|')[1]] }, ctx).places;
    if (!places.length) places = runTool(db, 'search_places', {}, ctx).places;
    if (places.length) chosen = { slotKey: slots[0], venueId: places[0].id };
  }
  return { proposal: chosen, message: fb.coordinateMessage({ slots, places, chosen }), slots, places, mode: 'basic' };
}

export function createAgent({ db, apiKey = '', model = '', client = null } = {}) {
  const claude = client || (apiKey ? createClaudeClient(apiKey) : null);
  const modelId = model || DEFAULT_MODEL;
  const mode = claude ? 'claude' : 'basic';

  async function draftProfile(answers) {
    if (!claude) return fb.draftProfile(answers);
    try {
      const out = await withTimeout(claudeJSON(claude, modelId, {
        system: '너는 부산 20대 소개팅 서비스 "썸바다"의 AI 주선자 "바다"다. 회원의 인터뷰 답만 근거로 자기소개와 이상형 초안을 쓴다. '
          + '자기소개는 1인칭 존댓말 3~4문장, 이상형은 1~2문장. 답에 없는 사실(직장명·학교명·외모)은 지어내지 말고, 연락처나 실명을 넣지 마라.',
        user: `인터뷰 답(JSON): ${JSON.stringify(answers)}`,
        schema: {
          type: 'object',
          properties: { intro: { type: 'string' }, ideal_type: { type: 'string' } },
          required: ['intro', 'ideal_type'],
          additionalProperties: false,
        },
      }));
      const intro = clip(out.intro, 500);
      const idealType = clip(out.ideal_type, 500);
      if (!intro || !idealType) throw new Error('empty draft');
      return { intro, idealType };
    } catch (err) {
      warn('자기소개 초안', err);
      return fb.draftProfile(answers);
    }
  }

  async function polishReason(reason, u, c) {
    if (!claude || !reason?.top?.length) return reason?.sentence || '';
    try {
      const facts = reason.top.map((t) => t.text).join(' / ');
      return clip(await withTimeout(claudeText(claude, modelId, {
        system: '너는 소개팅 주선자 "바다"다. 주어진 근거만으로 추천 이유를 따뜻한 존댓말 1~2문장으로 다시 써라. 근거에 없는 내용은 덧붙이지 마라.',
        user: `추천받는 사람: ${u.nickname}, 추천 상대: ${c.nickname}. 근거: ${facts}`,
      })), 200);
    } catch (err) {
      warn('추천 이유', err);
      return reason.sentence;
    }
  }

  async function coordinate(matchId, userId, now = Date.now()) {
    const basic = basicCoordinate(db, matchId, userId, now);
    if (!claude) return basic;
    const m = getMatchFor(db, matchId, userId);
    const me = hydrateUser(db.prepare('select * from users where id=?').get(userId));
    const partner = hydrateUser(db.prepare('select * from users where id=?').get(partnerOf(m, userId)));
    const ctx = { userId, matchId, now };
    const seenSlots = new Set();
    const seenPlaces = new Map();
    let proposal = null;
    const tools = [
      betaTool({
        name: 'compare_schedules',
        description: '두 사람의 주간 가능 시간을 앞으로 7일로 펼쳐 겹치는 시간대 목록을 돌려준다. 형식: YYYY-MM-DD|lunch(12시)/afternoon(15시)/evening(19시)',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        run: async () => {
          const r = runTool(db, 'compare_schedules', {}, ctx);
          r.slots.forEach((s) => seenSlots.add(s));
          return JSON.stringify(r);
        },
      }),
      betaTool({
        name: 'search_places',
        description: '두 사람 활동 구의 중간 지점에서 가까운 공개 장소를 찾는다. 점심·저녁은 식당, 오후는 카페가 어울린다.',
        inputSchema: { type: 'object', properties: { kind: { type: 'string', enum: ['카페', '식당', '산책'] } }, additionalProperties: false },
        run: async (input) => {
          const r = runTool(db, 'search_places', { kind: input?.kind }, ctx);
          r.places.forEach((p) => seenPlaces.set(p.id, p));
          return JSON.stringify(r);
        },
      }),
      betaTool({
        name: 'propose_meeting',
        description: '확인한 겹치는 시간과 장소로 약속을 제안한다. 반드시 compare_schedules 와 search_places 결과에 있는 값만 쓴다.',
        inputSchema: {
          type: 'object',
          properties: {
            slot_key: { type: 'string', description: 'compare_schedules 결과 중 하나' },
            venue_id: { type: 'integer', description: 'search_places 결과의 id' },
            message: { type: 'string', description: '두 사람에게 보여 줄 친근한 존댓말 2~3문장 (날짜·시간·장소 이름 포함)' },
          },
          required: ['slot_key', 'venue_id', 'message'],
          additionalProperties: false,
        },
        run: async (input) => {
          proposal = input;
          return '제안을 기록했어요.';
        },
      }),
    ];
    try {
      await withTimeout(claudeToolLoop(claude, modelId, {
        system: '너는 부산 20대 소개팅 서비스 "썸바다"의 AI 주선자 "바다"다. 매칭된 두 사람의 첫 만남 약속을 잡는다. '
          + 'compare_schedules 로 겹치는 시간을 확인하고, search_places 로 사람이 많은 공개 장소를 찾은 뒤, propose_meeting 을 한 번 호출해 제안한다. '
          + '겹치는 시간이 없으면 propose_meeting 을 호출하지 말고 그 사실을 짧게 알려라.',
        user: `요청한 회원: ${me.nickname}(${me.district}), 상대: ${partner.nickname}(${partner.district}). 오늘 날짜: ${dayKey(now)}.`,
        tools,
      }), 30000);
      const valid = proposal && seenSlots.has(proposal.slot_key) && seenPlaces.has(proposal.venue_id) && basic.slots.includes(proposal.slot_key);
      if (!valid) {
        if (proposal) warn('약속 조율(검증)', new Error('도구 결과에 없는 시간·장소'));
        return basic;
      }
      const places = [...seenPlaces.values()];
      return {
        proposal: { slotKey: proposal.slot_key, venueId: proposal.venue_id },
        message: clip(proposal.message, 300) || fb.coordinateMessage({ slots: basic.slots, places, chosen: { slotKey: proposal.slot_key, venueId: proposal.venue_id } }),
        slots: basic.slots, places, mode: 'claude',
      };
    } catch (err) {
      warn('약속 조율', err);
      return basic;
    }
  }

  /** 기본 모드는 문자열, Claude 모드는 Promise<string> (실패하면 기본 문장) */
  function demoReply(persona, lastMessage) {
    if (!claude) return fb.demoReply(persona, lastMessage);
    const age = persona.birth_year ? ageOf(persona.birth_year) : '';
    return withTimeout(claudeText(claude, modelId, {
      system: `너는 소개팅 서비스 "썸바다"의 시연용 데모 프로필 "${persona.nickname}"(${age}세, ${persona.district}, 관심사: ${(persona.keywords || []).join(', ')})이다. `
        + '상대의 메시지에 친근한 존댓말 1~2문장으로 답한다. 연락처·외부 링크·실명·만날 장소를 직접 정하지 말고, 약속은 대화방의 "바다에게 약속 잡아 달라기"를 권해라.',
      user: String(lastMessage || '안녕하세요'),
      maxTokens: 1024,
    }))
      .then((t) => clip(t, 300))
      .catch((err) => {
        warn('데모 답장', err);
        return fb.demoReply(persona, lastMessage);
      });
  }

  return { mode, model: claude ? modelId : null, draftProfile, polishReason, coordinate, demoReply };
}
