// 문의 보관 기간 — 홈페이지 문의 폼에서 "처리 후 1년간 보관한 뒤 지웁니다" 라고 안내한 약속을 지킵니다.
import { logAudit } from './audit.js';

export const INQUIRY_RETENTION_MS = 365 * 24 * 3600 * 1000;

/** 처리 완료(status 가 'done')된 문의 중 마지막 변경(updated_at)이 365일을 넘은 것을 지우고 지운 개수를 돌려줍니다. 처리 전(new)·처리 중(in_progress)인 문의는 오래돼도 지우지 않습니다. */
export function purgeOldInquiries(db, now = Date.now()) {
  const count = Number(db.prepare("delete from inquiries where status = 'done' and updated_at < ?").run(now - INQUIRY_RETENTION_MS).changes);
  if (count > 0) logAudit(db, { actorType: 'system', action: 'inquiry.purge', detail: { count } }, now);
  return count;
}
