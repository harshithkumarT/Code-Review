/**
 * Validate and coerce request input with zod schemas.
 *
 *   router.post('/', validate({ body: createReviewSchema }), handler)
 *
 * Parsed values are placed on `req.valid`, so handlers read typed, defaulted
 * data and never the raw user input. (Express 5 makes `req.query` a getter, so
 * it cannot be reassigned in place.)
 */
export const validate = (schemas) => (req, _res, next) => {
  try {
    req.valid = {};
    for (const part of ['params', 'query', 'body']) {
      if (schemas[part]) req.valid[part] = schemas[part].parse(req[part] ?? {});
    }
    next();
  } catch (err) {
    next(err);
  }
};
