/**
 * Languages accepted by the review API (server/src/validation/review.schemas.js).
 * Keep this list in sync with the backend enum: anything else is rejected with 400.
 */
export const LANGUAGES = [
  'JavaScript',
  'TypeScript',
  'Python',
  'Java',
  'Kotlin',
  'C',
  'C++',
  'C#',
  'Go',
  'Rust',
  'Ruby',
  'PHP',
  'Swift',
  'SQL',
];

export const DEFAULT_LANGUAGE = 'JavaScript';

/** File extension (lower-case, no dot) to review language; mirrors the upload middleware. */
export const EXTENSION_LANGUAGES = {
  js: 'JavaScript',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  ts: 'TypeScript',
  tsx: 'TypeScript',
  py: 'Python',
  java: 'Java',
  kt: 'Kotlin',
  cpp: 'C++',
  cc: 'C++',
  c: 'C',
  h: 'C',
  cs: 'C#',
  go: 'Go',
  rs: 'Rust',
  rb: 'Ruby',
  php: 'PHP',
  swift: 'Swift',
  sql: 'SQL',
};

export const UPLOAD_ACCEPT = Object.keys(EXTENSION_LANGUAGES)
  .map((ext) => `.${ext}`)
  .join(',');

/** Server-side limits (multer codeUpload and REVIEW_MAX_CODE_CHARS default). */
export const MAX_UPLOAD_BYTES = 512 * 1024;
export const MAX_CODE_CHARS = 60_000;

export const isSupportedLanguage = (value) => LANGUAGES.includes(value);

/** The user's default language from Settings, if it is still a supported one. */
export const preferredLanguage = () => {
  try {
    const saved = localStorage.getItem('pref_language');
    return isSupportedLanguage(saved) ? saved : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
};
