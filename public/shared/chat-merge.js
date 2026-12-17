// 대화방 메시지 합치기 — 브라우저 API 를 쓰지 않는 순수 함수 (node:test 로 시험한다)
//  - 읽기 응답과 화면에 이미 있는 번호를 비교해 붙일 것만 고르고, 번호 순서대로 자리를 정한다.
//  - lastId (다음 읽기의 기준) 는 읽기 응답으로만 올린다. 내가 보낸 메시지의 번호로 올리면 그 사이 들어온 상대 메시지(번호가 더 작다)를 다시 읽지 못한다.

/**
 * shownIds: 화면에 있는 메시지 번호들, incoming: 붙이려는 메시지들.
 * 돌려주는 목록은 [{ message, beforeId }] — 번호 순서로 하나씩 붙이면 되고, beforeId 가 null 이면 맨 끝에, 아니면 그 번호의 메시지 앞에 붙인다.
 * 이미 화면에 있는 번호와 같은 번호가 두 번 온 것은 한 번만 붙인다.
 */
export function planAppend(shownIds, incoming) {
  const ids = [...shownIds].sort((a, b) => a - b);
  const seen = new Set(ids);
  const plan = [];
  for (const message of [...incoming].sort((a, b) => a.id - b.id)) {
    if (seen.has(message.id)) continue;
    seen.add(message.id);
    const beforeId = ids.find((x) => x > message.id) ?? null;
    ids.push(message.id);
    ids.sort((a, b) => a - b);
    plan.push({ message, beforeId });
  }
  return plan;
}

/** 읽기 응답(items)으로 다음 읽기의 기준 번호를 정한다. 내려가지 않는다. */
export function nextLastId(lastId, items) {
  return Math.max(lastId, ...(items || []).map((m) => m.id));
}

/** 보내지 못한 글을 입력칸에 돌려놓는다. 칸이 비어 있으면 그대로 넣고, 그 사이 새로 적은 글이 있으면 그 앞에 붙인다 (어느 쪽도 잃지 않는다). */
export function restoreUnsent(body, current) {
  const now = String(current ?? '');
  if (now.trim() === '') return { value: body, merged: false };
  return { value: `${body} ${now}`, merged: true };
}
