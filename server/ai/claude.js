// Claude 연결 (선택 기능). .env 에 ANTHROPIC_API_KEY 가 있을 때만 쓰입니다.
// - 기본 모델: claude-opus-5-5 (ANTHROPIC_MODEL 로 바꿀 수 있음)
// - 안전 분류기가 요청을 거절하면 서버 쪽 대체 모델로 다시 시도하는 fallbacks 를 기본으로 켭니다.
// - 이 모듈의 함수는 실패하면 예외를 던지고, agent.js 가 기본 모드로 돌아갑니다.
import Anthropic from '@anthropic-ai/sdk';
import { betaTool, betaJSONSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/beta/json-schema';

export const DEFAULT_MODEL = 'claude-opus-5-5';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const COMMON = { betas: [FALLBACK_BETA], fallbacks: 'default' };

export { betaTool };

export function createClaudeClient(apiKey) {
  // 응답이 늦으면 사용자를 오래 기다리게 하지 않고 기본 모드로 돌아가도록 짧게 잡습니다.
  return new Anthropic({ apiKey, timeout: 20_000, maxRetries: 1 });
}

function assertUsable(message) {
  if (!message) throw new Error('empty response');
  if (message.stop_reason === 'refusal') throw new Error('refusal');
  if (message.stop_reason === 'max_tokens') throw new Error('max_tokens');
}

function textOf(message) {
  assertUsable(message);
  const text = message.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  if (!text) throw new Error('empty text');
  return text;
}

/** 짧은 글 한 편 (데모 상대 답장, 추천 이유 다듬기) */
export async function claudeText(client, model, { system, user, effort = 'low', maxTokens = 2048 }) {
  const message = await client.beta.messages.create({
    model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }], output_config: { effort }, ...COMMON,
  });
  return textOf(message);
}

/** JSON 스키마에 맞춘 결과 (자기소개 초안) */
export async function claudeJSON(client, model, { system, user, schema, effort = 'low', maxTokens = 4096 }) {
  const message = await client.beta.messages.parse({
    model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }],
    output_config: { effort, format: betaJSONSchemaOutputFormat(schema) }, ...COMMON,
  });
  assertUsable(message);
  if (!message.parsed_output) throw new Error('no parsed output');
  return message.parsed_output;
}

/** 도구를 쓰는 짧은 루프 (약속 조율). tools 는 betaTool(...) 로 만든 것. */
export async function claudeToolLoop(client, model, { system, user, tools, maxIterations = 5, effort = 'medium' }) {
  const final = await client.beta.messages.toolRunner({
    model, max_tokens: 16000, system, messages: [{ role: 'user', content: user }], tools,
    max_iterations: maxIterations, output_config: { effort }, ...COMMON,
  });
  assertUsable(final);
  return final;
}
