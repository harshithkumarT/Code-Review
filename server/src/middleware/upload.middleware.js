import multer from 'multer';
import path from 'node:path';
import { ApiError } from '../utils/apiError.js';

export const CODE_EXTENSIONS = Object.freeze({
  '.js': 'JavaScript',
  '.jsx': 'JavaScript',
  '.mjs': 'JavaScript',
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.py': 'Python',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.cpp': 'C++',
  '.cc': 'C++',
  '.c': 'C',
  '.h': 'C',
  '.cs': 'C#',
  '.go': 'Go',
  '.rs': 'Rust',
  '.rb': 'Ruby',
  '.php': 'PHP',
  '.swift': 'Swift',
  '.sql': 'SQL',
});

export const languageForFilename = (filename) =>
  CODE_EXTENSIONS[path.extname(filename).toLowerCase()] ?? null;

/**
 * Code uploads are held in memory: they are small (capped at 512 KB), read once,
 * and never touch the container filesystem, which the non-root user in the
 * production image cannot write to.
 */
export const codeUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 512 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (languageForFilename(file.originalname)) return cb(null, true);
    cb(new ApiError(400, `Unsupported file type. Supported: ${Object.keys(CODE_EXTENSIONS).join(', ')}`));
  },
});

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (IMAGE_TYPES.has(file.mimetype)) return cb(null, true);
    cb(new ApiError(400, 'Avatar must be a PNG, JPEG, WebP or GIF image.'));
  },
});
