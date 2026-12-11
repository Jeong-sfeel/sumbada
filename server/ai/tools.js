// AI 주선자 '바다'의 도구 — 기본 모드와 Claude 모드가 같은 서버 함수를 씁니다
import { HttpError } from '../lib/http.js';
import { dayKey } from '../lib/time.js';
import { rankCandidates } from '../services/recommend.js';
import { compareSchedules } from '../services/schedule.js';
import { searchPlaces } from '../services/places.js';
import { getMatchFor, partnerOf } from '../services/matching.js';
import { hydrateUser, featureVector, ageOf } from '../services/features.js';
import { getModel, score } from '../services/learning.js';
import { explain } from '../services/explain.js';

export const TOOL_DEFS = [
  {
    name: 'search_candidates',
    description: '현재 회원에게 추천할 수 있는 후보를 AI 점수 순으로 찾습니다. 차단·정지·이미 결정한 상대는 빠집니다.',
    input_schema: {
      type: 'object',
      properties: { query: { type: 'string', description: '닉네임·관심사·자기소개 검색어 (비워도 됨)' }, district: { type: 'string', description: '부산 구·군 이름' } },
      additionalProperties: false,
    },
  },
  {
    name: 'explain_recommendation',
    description: '특정 후보를 추천하는 이유(기여도가 높은 항목)를 계산합니다.',
    input_schema: { type: 'object', properties: { candidate_id: { type: 'integer' } }, required: ['candidate_id'], additionalProperties: false },
  },
  {
    name: 'compare_schedules',
    description: '매칭된 두 사람의 주간 가능 시간을 앞으로 7일로 펼쳐 겹치는 시간대(YYYY-MM-DD|lunch/afternoon/evening)를 시간순으로 돌려줍니다.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'search_places',
    description: '두 사람의 활동 구 중간 지점에서 가까운 공개 장소를 찾습니다.',
    input_schema: {
      type: 'object',
      properties: { kind: { type: 'string', enum: ['카페', '식당', '산책'], description: '장소 종류 (비우면 전체)' } },
      additionalProperties: false,
    },
  },
];

function matchPair(db, ctx) {
  const m = getMatchFor(db, ctx.matchId, ctx.userId);
  if (!m) throw new HttpError(403, 'not_participant', '이 대화방의 참여자가 아니에요.');
  const me = hydrateUser(db.prepare('select * from users where id=?').get(ctx.userId));
  const partner = hydrateUser(db.prepare('select * from users where id=?').get(partnerOf(m, ctx.userId)));
  return { me, partner };
}

/** 도구 실행. ctx = { userId, matchId?, now } */
export function runTool(db, name, input = {}, ctx = {}) {
  const now = ctx.now ?? Date.now();
  switch (name) {
    case 'search_candidates': {
      const list = rankCandidates(db, ctx.userId, { q: input.query || '', district: input.district || '' }, now).slice(0, 10);
      return {
        candidates: list.map((x) => ({
          id: x.candidate.id, nickname: x.candidate.nickname, age: ageOf(x.candidate.birth_year), district: x.candidate.district,
          score: Math.round(x.score * 100), reason: x.reason.sentence,
        })),
      };
    }
    case 'explain_recommendation': {
      const u = hydrateUser(db.prepare('select * from users where id=?').get(ctx.userId));
      const c = hydrateUser(db.prepare('select * from users where id=?').get(Number(input.candidate_id)));
      if (!c) throw new HttpError(404, 'not_found', '후보를 찾을 수 없어요.');
      const model = getModel(db, ctx.userId);
      const phi = featureVector(u, c);
      return { score: Math.round(score(model, phi) * 100), ...explain(model, phi, u, c) };
    }
    case 'compare_schedules': {
      const { me, partner } = matchPair(db, ctx);
      return { slots: compareSchedules(me.availability, partner.availability, dayKey(now)) };
    }
    case 'search_places': {
      const { me, partner } = matchPair(db, ctx);
      return { places: searchPlaces(db, me.district, partner.district, input.kind || null, 3) };
    }
    default:
      throw new HttpError(400, 'unknown_tool', `알 수 없는 도구: ${name}`);
  }
}
