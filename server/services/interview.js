// AI 인터뷰 — 13개 질문으로 프로필을 채우고 자기소개 초안을 만듭니다
import { HttpError, str } from '../lib/http.js';
import { j, pj, tx } from '../db.js';
import { KEYWORDS, FEATURE_KEYS, FEATURE_LABELS } from '../../public/shared/labels.js';
import { initModelFromInterview, saveModel } from './learning.js';
import { hydrateUser, ageOf } from './features.js';

const choice = (key, question, map) => ({ key, question, kind: 'choice', options: Object.keys(map), map });

export const INTERVIEW_STEPS = [
  choice('ei', '먼저 성격부터요! 처음 만난 자리에서 나는 어느 쪽에 가까워요?', { 외향: 'E', 내향: 'I' }),
  choice('jp', '주말 계획은 어떻게 세우는 편이에요?', { 계획형: 'J', 즉흥형: 'P' }),
  choice('ft', '고민을 들어줄 때 나는…', { 감성: 'F', 이성: 'T' }),
  choice('hs', '쉬는 날엔 주로…', { '집순·집돌': 'H', 활동파: 'S' }),
  { key: 'keywords', question: '좋아하는 것을 골라 주세요. (1~5개)', kind: 'multi', options: KEYWORDS, min: 1, max: 5 },
  { key: 'weekend', question: '보통 주말은 어떻게 보내요? 편하게 한두 문장으로 알려 주세요.', kind: 'text', max: 100 },
  choice('contact', '연락은 어느 정도가 편해요?', { '자주 연락': 'often', '적당히 연락': 'sometimes', '필요할 때 연락': 'rarely' }),
  choice('date', '어떤 데이트를 좋아해요?', { '활동적인 데이트': 'active', '조용한 데이트': 'calm', '둘 다 좋아요': 'mixed' }),
  choice('drink', '술은 어느 정도 마셔요?', { '안 마셔요': 'no', 가끔: 'sometimes', 자주: 'often' }),
  choice('smoke', '흡연은요?', { 비흡연: 'no', 흡연: 'yes' }),
  choice('ageRange', '상대 나이는 나와 몇 살 차이까지 괜찮아요?', { '±2살': 2, '±3살': 3, '±5살': 5 }),
  {
    key: 'important', question: '추천할 때 특히 중요하게 볼 것을 골라 주세요. (최대 3개, 없으면 그냥 보내기)', kind: 'multi',
    options: FEATURE_KEYS.map((k) => FEATURE_LABELS[k]), min: 0, max: 3,
  },
  { key: 'ideal', question: '마지막이에요! 어떤 사람을 만나고 싶어요? 자유롭게 적어 주세요.', kind: 'text', max: 200 },
];

const publicStep = (s) => (s ? { key: s.key, question: s.question, kind: s.kind, options: s.options || null, max: s.max ?? null } : null);

function messages(db, userId) {
  return db.prepare('select id, role, step_key, content, created_at from interview_messages where user_id=? order by id').all(userId);
}

function addMessage(db, userId, role, stepKey, content, now = Date.now()) {
  db.prepare('insert into interview_messages(user_id, role, step_key, content, created_at) values (?,?,?,?,?)').run(userId, role, stepKey, content, now);
}

function answeredKeys(db, userId) {
  return db.prepare("select step_key, content from interview_messages where user_id=? and role='user' order by id").all(userId);
}

/** 답을 검사해 화면에 보일 글자(display)로 바꿉니다. */
function normalizeAnswer(step, answer) {
  if (step.kind === 'choice') {
    if (!step.options.includes(answer)) throw new HttpError(400, 'invalid_answer', '보기 중에서 골라 주세요.');
    return answer;
  }
  if (step.kind === 'multi') {
    const list = (Array.isArray(answer) ? answer : String(answer ?? '').split(',')).map((s) => String(s).trim()).filter(Boolean);
    const uniq = [...new Set(list)];
    if (uniq.length < step.min || uniq.length > step.max || !uniq.every((x) => step.options.includes(x))) {
      throw new HttpError(400, 'invalid_answer', `보기 중에서 ${step.min}~${step.max}개를 골라 주세요.`);
    }
    return uniq.length ? uniq.join(', ') : '(선택 없음)';
  }
  return str(answer, { min: 1, max: step.max, field: 'answer' });
}

function parseAnswers(rows) {
  const out = {};
  for (const { step_key: key, content } of rows) {
    const step = INTERVIEW_STEPS.find((s) => s.key === key);
    if (!step) continue;
    if (step.kind === 'choice') out[key] = step.map[content];
    else if (step.kind === 'multi') out[key] = content === '(선택 없음)' ? [] : content.split(', ');
    else out[key] = content;
  }
  return out;
}

export function interviewState(db, userId) {
  const user = db.prepare('select nickname, interview_done from users where id=?').get(userId);
  if (!user) throw new HttpError(404, 'not_found', '회원을 찾을 수 없어요.');
  let list = messages(db, userId);
  if (!list.length) {
    addMessage(db, userId, 'bada', 'greeting', `안녕하세요, ${user.nickname}님! 저는 썸바다의 AI 주선자 바다예요 🌊 잘 맞는 분을 소개해 드리려면 몇 가지만 여쭤볼게요. 13개 질문, 2분이면 끝나요.`);
    addMessage(db, userId, 'bada', INTERVIEW_STEPS[0].key, INTERVIEW_STEPS[0].question);
    list = messages(db, userId);
  }
  const answered = answeredKeys(db, userId).length;
  const draftRow = list.filter((m) => m.step_key === 'draft').at(-1);
  return {
    messages: list.filter((m) => m.step_key !== 'draft'),
    step: publicStep(INTERVIEW_STEPS[answered]),
    index: answered,
    total: INTERVIEW_STEPS.length,
    done: Boolean(user.interview_done),
    draft: draftRow ? pj(draftRow.content, null) : null,
  };
}

export async function answerInterview(db, userId, answer, { agent, now = Date.now() } = {}) {
  const state = interviewState(db, userId);
  const step = INTERVIEW_STEPS[state.index];
  if (!step) throw new HttpError(409, 'interview_finished', '인터뷰가 이미 끝났어요.');
  const display = normalizeAnswer(step, answer);
  const before = messages(db, userId).length;
  addMessage(db, userId, 'user', step.key, display, now);
  const next = INTERVIEW_STEPS[state.index + 1];
  if (next) {
    addMessage(db, userId, 'bada', next.key, next.question, now);
    return { messages: messages(db, userId).slice(before), step: publicStep(next), done: false };
  }

  // 마지막 답: 프로필 저장 → 학습 초기 가중치 → 자기소개 초안
  const a = parseAnswers(answeredKeys(db, userId));
  const row = hydrateUser(db.prepare('select * from users where id=?').get(userId));
  const age = ageOf(row.birth_year, new Date(now).getFullYear());
  const traits = { ei: a.ei, jp: a.jp, ft: a.ft, hs: a.hs };
  const vals = { contact: a.contact, date: a.date };
  const lifestyle = { drink: a.drink, smoke: a.smoke };
  const pref = { ageMin: age - a.ageRange, ageMax: age + a.ageRange };
  const important = (a.important || []).map((label) => FEATURE_KEYS.find((k) => FEATURE_LABELS[k] === label)).filter(Boolean);
  tx(db, () => {
    db.prepare('update users set traits=?, vals=?, lifestyle=?, pref=?, keywords=? where id=?')
      .run(j(traits), j(vals), j(lifestyle), j(pref), j(a.keywords), userId);
    saveModel(db, userId, initModelFromInterview(important), now);
  });
  const draft = await agent.draftProfile({
    nickname: row.nickname, district: row.district, age, jobType: row.job_type, traits, keywords: a.keywords,
    weekend: a.weekend, values: vals, lifestyle, ideal: a.ideal,
  });
  addMessage(db, userId, 'bada', 'finish', '고마워요! 들려준 이야기로 자기소개와 이상형 초안을 만들었어요. 마음에 들게 고친 뒤 저장해 주세요.', now);
  addMessage(db, userId, 'bada', 'draft', j(draft), now);
  return { messages: messages(db, userId).slice(before).filter((m) => m.step_key !== 'draft'), step: null, done: true, draft };
}

export function acceptDraft(db, userId, { intro, idealType }) {
  const i = str(intro, { min: 1, max: 500, field: 'intro' });
  const t = str(idealType, { min: 1, max: 500, field: 'idealType' });
  if (answeredKeys(db, userId).length < INTERVIEW_STEPS.length) throw new HttpError(409, 'interview_incomplete', '인터뷰를 먼저 끝내 주세요.');
  db.prepare('update users set intro=?, ideal_type=?, interview_done=1 where id=?').run(i, t, userId);
}
