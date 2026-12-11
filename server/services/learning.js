// 추천 학습 엔진 — 중심화 로지스틱 회귀의 온라인 갱신
import { FEATURE_KEYS } from '../../public/shared/labels.js';
import { j, pj } from '../db.js';

const ETA = 0.5;          // 가중치 학습률
const BIAS_ETA = 0.1;     // 편향 학습률
const REASON_BOOST = 0.3; // 패스 이유 보정
const W_MIN = -3;
const W_MAX = 3;
const REASON_FEATURE = { distance: 'distance', interest: 'interest', age: 'age', lifestyle: 'lifestyle' };

export const SIGNALS = {
  accept: { r: 1, lr: 1 },
  pass: { r: 0, lr: 1 },
  interest: { r: 0.8, lr: 0.5 },
};
export const FEEDBACK_LR = 2;

export const sigmoid = (z) => 1 / (1 + Math.exp(-z));
const clip = (v) => Math.min(W_MAX, Math.max(W_MIN, v));

export function defaultModel() {
  return { w: Object.fromEntries(FEATURE_KEYS.map((k) => [k, 1])), b: 0 };
}

export function score({ w, b }, phi) {
  let z = b;
  for (const k of FEATURE_KEYS) z += (w[k] ?? 1) * ((phi[k] ?? 0.5) - 0.5);
  return sigmoid(z);
}

export function feedbackReward(rating, again) {
  return Math.min(1, (rating - 1) / 4 + (again ? 0.25 : 0));
}

/** 순수 함수: 신호 하나로 모델을 갱신한 결과를 돌려줍니다. */
export function applyUpdate(model, phi, r, lrMul = 1, passReason = null) {
  const s = score(model, phi);
  const err = r - s;
  const w = {};
  for (const k of FEATURE_KEYS) {
    w[k] = (model.w[k] ?? 1) + ETA * lrMul * err * ((phi[k] ?? 0.5) - 0.5);
  }
  const target = REASON_FEATURE[passReason];
  if (target) w[target] += REASON_BOOST;
  for (const k of FEATURE_KEYS) w[k] = clip(w[k]);
  return { w, b: model.b + BIAS_ETA * err, predicted: s };
}

export function getModel(db, userId) {
  const row = db.prepare('select weights, bias from pref_weights where user_id=?').get(userId);
  if (!row) return defaultModel();
  const base = defaultModel();
  return { w: { ...base.w, ...pj(row.weights, {}) }, b: row.bias };
}

export function saveModel(db, userId, model, now = Date.now()) {
  db.prepare(`insert into pref_weights(user_id, weights, bias, updated_at) values (?,?,?,?)
    on conflict(user_id) do update set weights=excluded.weights, bias=excluded.bias, updated_at=excluded.updated_at`)
    .run(userId, j(model.w), model.b, now);
}

/**
 * 신호를 기록하고 모델을 갱신합니다. phi 를 넘기지 않으면 호출자가 계산해 넘겨야 합니다.
 * @returns {{before, after, predicted}}
 */
export function recordSignal(db, { userId, candidateId = null, signal, r, lrMul = 1, passReason = null, phi, now = Date.now() }) {
  const before = getModel(db, userId);
  const next = applyUpdate(before, phi, r, lrMul, passReason);
  const after = { w: next.w, b: next.b };
  saveModel(db, userId, after, now);
  db.prepare(`insert into learning_events(user_id, candidate_id, signal, reward, pass_reason, predicted, weights_before, weights_after, bias_after, created_at)
    values (?,?,?,?,?,?,?,?,?,?)`)
    .run(userId, candidateId, signal, r, passReason, next.predicted, j(before.w), j(after.w), after.b, now);
  return { before, after, predicted: next.predicted };
}

export function initModelFromInterview(important = []) {
  const m = defaultModel();
  for (const k of important) if (k in m.w) m.w[k] = 1.5;
  return m;
}
