import { AppError } from '../errors.js';
import { config } from '../config.js';

export function notFoundHandler(_req, _res, next) {
  next(new AppError(404, 'RESOURCE_NOT_FOUND', 'Route not found'));
}

export function errorHandler(err, _req, res, _next) {
  let e = err;
  if (err.name === 'MulterError') {
    e = err.code === 'LIMIT_FILE_SIZE'
      ? new AppError(413, 'FILE_TOO_LARGE', 'File is larger than the allowed size')
      : new AppError(400, 'VALIDATION_ERROR', 'Invalid upload', { file: err.message });
  } else if (err.type === 'entity.too.large') {
    e = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
  } else if (err.type === 'entity.parse.failed') {
    e = new AppError(400, 'VALIDATION_ERROR', 'Request body is not valid JSON');
  } else if (err.code === '22P02') { // invalid uuid text
    e = new AppError(404, 'RESOURCE_NOT_FOUND', 'Resource not found');
  }
  if (!(e instanceof AppError)) {
    console.error(err);
    e = new AppError(500, 'INTERNAL_ERROR', 'Something went wrong');
  }
  const body = { success: false, message: e.message, error: { code: e.code } };
  if (e.details) body.error.details = e.details;
  if (e.status === 500 && !config.isProd) body.error.hint = String(err.message);
  res.status(e.status).json(body);
}
