// AI 인터뷰 — 13개 질문으로 프로필을 채우고 자기소개 초안을 만듭니다
import { HttpError, str } from '../lib/http.js';
import { j, pj, tx, dbEpoch, assertDbEpoch } from '../db.js';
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

/** 보낸 답이 저장된 마지막 질문의 답과 같은지 (여러 개 고르는 질문은 순서를 가리지 않는다). 형식이 틀린 답은 같은 답이 아니다. */
function sameAsStoredLastAnswer(db, userId, answer) {
  const lastStep = INTERVIEW_STEPS.at(-1);
  const stored = answeredKeys(db, userId).filter((r) => r.step_key === lastStep.key).at(-1);
  if (!stored) return false;
  let display;
  try { display = normalizeAnswer(lastStep, answer); } catch { return false; }
  if (lastStep.kind === 'multi') return [...display.split(', ')].sort().join('|') === [...String(stored.content).split(', ')].sort().join('|');
  return display === stored.content;
}

/**
 * step: 화면이 답하는 질문의 열쇠 (선택). 있으면 서버의 지금 질문과 같을 때만 받는다 — 다른 창에서 이미 답한 질문에 옛 창이 답을 보내면, 그 답이 다음 질문의 답으로 들어가지 않게 409 interview_step_changed.
 * 없으면 (화면이 아닌 호출) 서버의 지금 질문의 답으로 받는다. 마지막 답을 다시 보내는 길(지금 질문이 없고 초안이 없을 때)은 마지막 질문의 열쇠를 지금 질문으로 본다. 그 길에서 step 이 있으면 저장된 마지막 답과 같은 답일 때만 이어 가고, 다른 답이면 409 interview_step_changed 다.
 * 읽기·확인·쓰기 사이에 await 가 없다 (동기 구간).
 */
export async function answerInterview(db, userId, answer, { agent, now = Date.now(), step: seenStep, guard } = {}) {
  const state = interviewState(db, userId);
  if (seenStep !== undefined && seenStep !== (state.step?.key ?? INTERVIEW_STEPS.at(-1).key)) {
    throw new HttpError(409, 'interview_step_changed', '이미 답한 질문이에요. 화면을 새로 고쳐 주세요.');
  }
  const step = INTERVIEW_STEPS[state.index];
  if (!step) {
    // 마지막 답은 이미 저장됐다. 초안이 있거나 이미 저장(accept)까지 마쳤으면 끝난 인터뷰다.
    // 초안이 아직 없으면 (초안 만들기가 실패했거나, 만드는 사이 백업 되돌리기가 끼어들었다) 같은 마지막 답을 다시 보낸 것으로 보고 초안을 다시 만들어 준다.
    // 새 답으로 저장하지 않는다.
    if (state.draft || state.done) throw new HttpError(409, 'interview_finished', '인터뷰가 이미 끝났어요.');
    // 화면이 마지막 질문의 열쇠(step)를 달고 보냈으면, 저장된 마지막 답과 같은 답일 때만 '다시 보낸 것'으로 본다. 다른 답이면 다른 창에서 이미 답한 질문이다 (쓰지 않는다).
    if (seenStep !== undefined && !sameAsStoredLastAnswer(db, userId, answer)) {
      throw new HttpError(409, 'interview_step_changed', '이미 답한 질문이에요. 화면을 새로 고쳐 주세요.');
    }
    return finishInterview(db, userId, { agent, now, before: messages(db, userId).length, guard });
  }
  const display = normalizeAnswer(step, answer);
  const before = messages(db, userId).length;
  const next = INTERVIEW_STEPS[state.index + 1];
  if (next) {
    addMessage(db, userId, 'user', step.key, display, now);
    addMessage(db, userId, 'bada', next.key, next.question, now);
    return { messages: messages(db, userId).slice(before), step: publicStep(next), done: false };
  }
  // 마지막 답: 답 저장과 프로필·학습 시작값 저장은 한 묶음이다 (답만 남고 프로필이 안 채워지는 일이 없다). 프로필·학습값은 이때 한 번만 저장한다.
  tx(db, () => {
    addMessage(db, userId, 'user', step.key, display, now);
    saveInterviewResult(db, userId, now);
  });
  return finishInterview(db, userId, { agent, now, before, guard });
}

/**
 * 인터뷰 화면을 (다시) 열 때: 마지막 답까지 저장됐는데 초안이 없으면 초안을 만들어 둔다.
 * 이미 초안이 있거나 답이 덜 찼거나 저장까지 마쳤으면 아무것도 하지 않는다.
 */
export async function resumeInterview(db, userId, { agent, now = Date.now(), guard } = {}) {
  const state = interviewState(db, userId);
  if (state.step || state.draft || state.done) return null;
  return finishInterview(db, userId, { agent, now, before: messages(db, userId).length, guard });
}

/** 인터뷰 답을 읽어 프로필 값으로 바꾼다 (프로필 저장과 초안 만들기가 같은 계산을 쓴다). */
function interviewFacts(db, userId, now) {
  const a = parseAnswers(answeredKeys(db, userId));
  const row = hydrateUser(db.prepare('select * from users where id=?').get(userId));
  const age = ageOf(row.birth_year, new Date(now).getFullYear());
  const traits = { ei: a.ei, jp: a.jp, ft: a.ft, hs: a.hs };
  const vals = { contact: a.contact, date: a.date };
  const lifestyle = { drink: a.drink, smoke: a.smoke };
  const pref = { ageMin: age - a.ageRange, ageMax: age + a.ageRange };
  const important = (a.important || []).map((label) => FEATURE_KEYS.find((k) => FEATURE_LABELS[k] === label)).filter(Boolean);
  return { a, row, age, traits, vals, lifestyle, pref, important };
}

/** 프로필(성향·가치관·생활·선호 나이·관심사)과 학습 초기 가중치를 저장한다. 마지막 답을 처음 받을 때만 부른다 (답 저장과 한 묶음, 트랜잭션 안). */
function saveInterviewResult(db, userId, now) {
  const { a, traits, vals, lifestyle, pref, important } = interviewFacts(db, userId, now);
  db.prepare('update users set traits=?, vals=?, lifestyle=?, pref=?, keywords=? where id=?')
    .run(j(traits), j(vals), j(lifestyle), j(pref), j(a.keywords), userId);
  saveModel(db, userId, initModelFromInterview(important), now);
}

/** 마지막 답 뒤: 자기소개 초안만 만든다. 프로필·학습값은 건드리지 않는다 (같은 답으로 여러 번 불러도 안전하다). */
async function finishInterview(db, userId, { agent, now, before, guard }) {
  const { a, row, age, traits, vals, lifestyle } = interviewFacts(db, userId, now);
  const epoch = dbEpoch(db); // 기다리는 사이 백업 되돌리기가 확정되면 아래 쓰기는 옛 번호로 엉뚱한 곳에 들어간다
  const draft = await agent.draftProfile({
    nickname: row.nickname, district: row.district, age, jobType: row.job_type, traits, keywords: a.keywords,
    weekend: a.weekend, values: vals, lifestyle, ideal: a.ideal,
  });
  assertDbEpoch(db, epoch); // 달라졌으면 쓰지 않고 409 (같은 답을 다시 보내거나 화면을 다시 열면 초안을 다시 만든다)
  if (guard) guard(); // 기다리는 사이 로그아웃·정지됐으면 (라우트가 넘긴 로그인 재확인) 초안을 쓰지 않고 그 오류로 끝낸다. 이 뒤 쓰기까지 기다림 없음
  // 기다리는 사이 같은 요청이 먼저 초안을 넣었으면 또 넣지 않는다 (finish·draft 줄이 두 번 들어가지 않게).
  const existing = messages(db, userId).filter((m) => m.step_key === 'draft').at(-1);
  if (existing) return { messages: messages(db, userId).slice(before).filter((m) => m.step_key !== 'draft'), step: null, done: true, draft: pj(existing.content, null) };
  addMessage(db, userId, 'bada', 'finish', '고마워요! 들려준 이야기로 자기소개와 이상형 초안을 만들었어요. 마음에 들게 고친 뒤 저장해 주세요.', now);
  addMessage(db, userId, 'bada', 'draft', j(draft), now);
  return { messages: messages(db, userId).slice(before).filter((m) => m.step_key !== 'draft'), step: null, done: true, draft };
}

export function acceptDraft(db, userId, { intro, idealType }) {
  const i = str(intro, { min: 1, max: 500, field: 'intro' });
  const t = str(idealType, { min: 1, max: 500, field: 'idealType' });
  // 읽기·확인·쓰기는 한 트랜잭션이다. 이미 인터뷰를 마친 회원이 다시 보내면 지금 소개를 덮지 않는다 (마이페이지에서 고친 소개가 인터뷰 초안으로 되돌아가지 않게).
  tx(db, () => {
    if (db.prepare('select interview_done from users where id=?').get(userId)?.interview_done) {
      throw new HttpError(409, 'interview_already_done', '이미 인터뷰를 마쳤어요. 자기소개는 마이페이지에서 고칠 수 있어요.');
    }
    if (answeredKeys(db, userId).length < INTERVIEW_STEPS.length) throw new HttpError(409, 'interview_incomplete', '인터뷰를 먼저 끝내 주세요.');
    db.prepare('update users set intro=?, ideal_type=?, interview_done=1 where id=?').run(i, t, userId);
  });
}
