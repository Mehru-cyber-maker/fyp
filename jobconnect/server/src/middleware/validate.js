import { AppError } from '../errors.js';

export const validate = (schema, where = 'body') => (req, _res, next) => {
  const r = schema.safeParse(req[where] ?? {});
  if (!r.success) {
    const details = {};
    for (const i of r.error.issues) {
      const key = i.path.join('.') || '_';
      if (!details[key]) details[key] = i.message;
    }
    throw new AppError(400, 'VALIDATION_ERROR', 'Please correct the highlighted fields', details);
  }
  // Express 5 makes req.query a getter, so keep parsed values in a separate property.
  req.valid = { ...(req.valid || {}), [where]: r.data };
  next();
};
