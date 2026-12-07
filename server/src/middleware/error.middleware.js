import multer from 'multer';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { ApiError } from '../utils/apiError.js';

/** Map well-known library errors onto client-facing ApiErrors. */
const normalise = (err) => {
  if (err instanceof ApiError) return err;

  if (err instanceof ZodError) {
    const errors = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    return new ApiError(400, errors[0]?.message || 'Invalid request.', errors, '', 'VALIDATION_FAILED');
  }

  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large.' : err.message;
    return new ApiError(400, message, [], '', 'UPLOAD_REJECTED');
  }

  // Body parser errors.
  if (err.type === 'entity.too.large') return new ApiError(413, 'Request body is too large.');
  if (err.type === 'entity.parse.failed') return new ApiError(400, 'Malformed JSON body.');

  // PostgreSQL constraint violations reaching here are client errors, not crashes.
  if (err.code === '23505') return new ApiError(409, 'Resource already exists.', [], '', 'CONFLICT');
  if (err.code === '23503') return new ApiError(409, 'Referenced resource does not exist.', [], '', 'CONFLICT');
  if (err.code === '22P02') return new ApiError(400, 'Invalid identifier.');

  return null;
};

export const errorHandler = (err, req, res, _next) => {
  const known = normalise(err);
  const status = known?.statusCode ?? 500;

  if (status >= 500) {
    req.log?.error({ err }, 'Unhandled error');
  } else {
    req.log?.info({ status, code: known?.code, msg: known?.message }, 'Request rejected');
  }

  res.status(status).json({
    success: false,
    statusCode: status,
    code: known?.code,
    // Never leak internals of unexpected errors to clients in production.
    message: known?.message ?? (env.isProd ? 'Internal server error.' : err.message),
    errors: known?.errors?.length ? known.errors : undefined,
    requestId: req.id,
    stack: env.isProd || !(err instanceof Error) ? undefined : err.stack,
  });
};

export const notFoundHandler = (req, _res, next) =>
  next(new ApiError(404, `Route ${req.method} ${req.path} not found.`));
