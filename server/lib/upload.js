// 이미지 업로드 (multer). 확장자와 MIME 을 함께 검사하고, 무작위 파일명으로 저장합니다. SVG 는 받지 않습니다.
import multer from 'multer';
import { mkdirSync } from 'node:fs';
import { extname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { HttpError } from './http.js';

/**
 * 쓰지 않게 된 파일(거절된 올리기, 내려받기 뒤의 임시 파일)을 지운다. 이미 없으면 (ENOENT) 조용히 넘기고, 그 밖의 실패는 삼키지 않고 서버 로그에 남긴다
 * (미디어 삭제가 파일을 못 지울 때 남기는 것과 같은 모양). 호출한 쪽의 응답은 바뀌지 않는다.
 * 남은 파일이 어디로 나가는지는 호출한 곳마다 다르다: 거절된 올리기 파일(uploads/media·uploads/profile)은 표에 줄이 없어 공개 주소로 열리지도 백업에 담기지도 않는다 (server/index.js 의 /uploads 길, services/backup.js 의 referencedImages).
 * 그래서 로그 문장은 그 말을 하지 않는다.
 */
export function discardFile(path, what) {
  try {
    unlinkSync(path);
  } catch (err) {
    if (err?.code !== 'ENOENT') console.error(`[${what}] 파일을 지우지 못했어요: ${path} (${err?.code || err?.message})`);
  }
}

export const MAX_UPLOAD = 5 * 1024 * 1024;
export const ALLOWED_IMAGES = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'image/gif': ['.gif'],
};

/** 파일 정보 검사 (업로드 전 필터와 서비스 테스트에서 함께 사용) */
export function checkUpload({ mimetype, originalname, size }, allowed = ALLOWED_IMAGES) {
  const exts = allowed[mimetype];
  const ext = extname(String(originalname || '')).toLowerCase();
  if (!exts || !exts.includes(ext)) throw new HttpError(400, 'invalid_file', 'jpg·png·webp·gif 이미지만 올릴 수 있어요.');
  if (size !== undefined && size > MAX_UPLOAD) throw new HttpError(400, 'invalid_file', '5MB 이하 이미지만 올릴 수 있어요.');
  return ext === '.jpeg' ? '.jpg' : ext;
}

export function imageUploader(dir, allowed = ALLOWED_IMAGES) {
  mkdirSync(dir, { recursive: true });
  return multer({
    storage: multer.diskStorage({
      destination: dir,
      filename: (req, file, cb) => {
        try { cb(null, randomBytes(16).toString('hex') + checkUpload({ mimetype: file.mimetype, originalname: file.originalname }, allowed)); } catch (e) { cb(e); }
      },
    }),
    limits: { fileSize: MAX_UPLOAD, files: 1 },
    // 브라우저는 파일 이름을 UTF-8 로 보낸다. multer(busboy)는 설정이 없으면 latin1 로 읽어 한글·이모지 이름이 깨진다 (multer 2.5 / busboy 1.6 의 defParamCharset).
    defParamCharset: 'utf8',
    fileFilter: (req, file, cb) => {
      try { checkUpload({ mimetype: file.mimetype, originalname: file.originalname }, allowed); cb(null, true); } catch (e) { cb(e); }
    },
  });
}
