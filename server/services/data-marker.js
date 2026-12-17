// 데이터 표시 — 백업을 되돌릴 때마다 바뀌는 짧은 무작위 글자 (고침 10차).
// 백업을 되돌리면 같은 번호가 다른 회원·다른 이미지를 가리킬 수 있다. 화면은 계정 표시(u<번호>.<데이터 표시>, a<번호>.<데이터 표시>)를 me 응답으로 받은 뒤
// api() 로 보내는 요청에 싣고 (첫 me 요청과 홈페이지 미리보기에는 없다), 서버는 지금 값과 비교한다 (server/auth/middleware.js 의 assertActor).
// 저장 자리: site_state 표의 key='data_marker' (스키마를 바꾸지 않는다). 없으면 처음 읽을 때 만든다 — 그래서 처음부터 만든 DB 와 `npm run reset` 뒤에도
// 저절로 새 값이 생긴다. 백업 파일에도 이 줄이 들어가지만 되돌리기가 같은 거래 안에서 새 값으로 덮으므로 백업에 든 옛 값이 되살아나지 않는다.
import { randomBytes } from 'node:crypto';

const KEY = 'data_marker';
const make = () => randomBytes(6).toString('hex');

/** 지금의 데이터 표시 (12자 hex). 없으면 만든다. */
export function getDataMarker(db) {
  const row = db.prepare('select value from site_state where key=?').get(KEY);
  if (row?.value && /^[0-9a-f]{12}$/.test(row.value)) return row.value;
  return renewDataMarker(db);
}

/** 지금 저장된 표시를 만들지 않고 읽는다 (없으면 null). */
export const readDataMarker = (db) => db.prepare('select value from site_state where key=?').get(KEY)?.value ?? null;

/**
 * 새 값으로 바꾼다. 지금 저장된 값과도, avoid 에 준 값(되돌리기를 시작할 때의 표시: 열려 있는 화면이 쥔 값)과도 다르게 뽑는다 (겹치면 다시 뽑는다).
 * 되돌리기가 확정되기 전, 같은 거래 안에서 부른다. 이때 저장된 값은 이미 백업 파일에 든 값이므로 avoid 가 꼭 필요하다.
 * pick: 뽑는 함수 (시험에서 바꿔 끼운다).
 */
export function renewDataMarker(db, { avoid = [], pick = make } = {}) {
  const stored = readDataMarker(db);
  const banned = new Set([stored, ...avoid].filter(Boolean));
  let next = pick();
  while (banned.has(next)) next = pick();
  db.prepare('insert into site_state(key, value) values (?, ?) on conflict(key) do update set value=excluded.value').run(KEY, next);
  return next;
}

/** 계정 표시: <u|a><번호>.<데이터 표시>. kind 는 'u'(회원) 또는 'a'(관리자). */
export const actorTag = (db, kind, id) => `${kind}${id}.${getDataMarker(db)}`;
