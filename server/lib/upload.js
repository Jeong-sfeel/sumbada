// 이미지 업로드 (multer). 확장자와 MIME 을 함께 검사하고, 무작위 파일명으로 저장합니다. SVG 는 받지 않습니다.
import multer from 'multer';
import { mkdirSync } from 'node:fs';
import { extname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { HttpError } from './http.js';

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
    fileFilter: (req, file, cb) => {
      try { checkUpload({ mimetype: file.mimetype, originalname: file.originalname }, allowed); cb(null, true); } catch (e) { cb(e); }
    },
  });
}
