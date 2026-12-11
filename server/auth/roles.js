// 관리자 역할과 권한 (권한 표)

export const ROLES = ['owner', 'publisher', 'editor', 'moderator'];

export const ROLE_LABELS = {
  owner: '최고관리자',
  publisher: '승인자',
  editor: '편집자',
  moderator: '운영자',
};

const ALL = ['owner', 'publisher', 'editor', 'moderator'];
const OPE = ['owner', 'publisher', 'editor'];
const OP = ['owner', 'publisher'];
const OPM = ['owner', 'publisher', 'moderator'];
const OM = ['owner', 'moderator'];
const O = ['owner'];

export const PERMS = {
  'content.edit': OPE,
  'content.request': OPE,
  'posts.edit': OPE,
  'media.manage': OPE,
  'venues.edit': OPE,
  'content.publish': OP,
  'posts.publish': OP,
  'audit.view': OP,
  'members.view': OPM,
  'reports.view': OPM,
  'inquiries.view': OPM,
  'members.manage': OM,
  'reports.manage': OM,
  'inquiries.manage': OM,
  'codes.view': OM,
  'backup.download': OP,
  'backup.full': O,
  'backup.restore': O,
  'settings.manage': O,
  'admins.manage': O,
  'stats.view': ALL,
};

export function can(role, perm) {
  return Boolean(PERMS[perm]?.includes(role));
}

export function permsOf(role) {
  return Object.keys(PERMS).filter((p) => PERMS[p].includes(role));
}
