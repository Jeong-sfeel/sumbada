// 감사 로그 '동작' 필터에 보여 줄 동작 이름 — 서버가 감사 로그에 남기는 이름 전부 (test/screens-8b.test.js 가 서버 코드와 맞는지 본다)
export const AUDIT_ACTIONS = [
  'content.save', 'content.request', 'content.approve', 'content.reject', 'content.cancel', 'content.restore', 'content.load_version',
  'post.create', 'post.update', 'post.request', 'post.approve', 'post.reject', 'post.delete', 'post.restore_revision',
  'media.upload', 'media.update', 'media.delete',
  'venue.create', 'venue.update', 'venue.hide', 'venue.delete',
  'member.suspend', 'member.unsuspend', 'report.update', 'inquiry.update', 'inquiry.purge', 'settings.update',
  'admin.create', 'admin.update', 'admin.reset_password', 'admin.unlock',
  'backup.download', 'backup.download_db', 'backup.restore', 'backup.auto',
  'auth.login', 'auth.login_failed', 'auth.password_change', 'seed',
];
