import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { config } from '../config.js';
import { AppError } from '../errors.js';

export const uploadResume = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxResumeBytes, files: 1 } }).single('file');

// Detect the real type from magic bytes; the filename extension is never trusted.
export function sniffResume(buf) {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return { ext: '.pdf', mime: 'application/pdf' };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return { ext: '.doc', mime: 'application/msword' };
  if (buf.length >= 4 && buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    // DOCX is a zip; require the OOXML word part name to appear in the zip directory.
    if (buf.includes(Buffer.from('word/'))) return { ext: '.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  }
  return null;
}

export async function storeResume(file) {
  if (!file) throw new AppError(400, 'VALIDATION_ERROR', 'A resume file is required', { file: 'Choose a PDF, DOC or DOCX file' });
  const kind = sniffResume(file.buffer);
  if (!kind) throw new AppError(415, 'FILE_TYPE_NOT_ALLOWED', 'Only PDF, DOC and DOCX files are accepted');
  await fs.mkdir(config.uploadDir, { recursive: true });
  const key = crypto.randomBytes(24).toString('hex') + kind.ext;
  await fs.writeFile(path.join(config.uploadDir, key), file.buffer, { flag: 'wx', mode: 0o600 });
  return { key, ...kind, size: file.buffer.length };
}

export const resumePath = (key) => {
  if (!/^[a-f0-9]{48}\.(pdf|doc|docx)$/.test(key)) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'File not found');
  return path.join(config.uploadDir, key);
};
