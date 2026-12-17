// 줄의 마지막 변경 시각(updated_at)을 매기는 방법. 쓰기는 늘 앞선 값보다 큰 시각을 매긴다 (server/services/cms.js 의 nextStamp 와 같은 방식).
// 같은 밀리초에 두 번 저장해도 값이 달라지므로, 화면이 들고 있는 '기준값'과 지금 값을 비교해 옛 화면의 저장을 알아낼 수 있다.
export const nextStamp = (row, now) => Math.max(now, Number(row.updated_at) + 1);
