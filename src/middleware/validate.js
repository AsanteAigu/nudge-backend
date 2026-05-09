const { validationResult } = require('express-validator');

/**
 * Middleware that reads express-validator results and returns 400
 * with the first validation error if any exist.
 */
function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const first = errors.array()[0];
    return res.status(400).json({
      error: true,
      message: first.msg,
      field: first.path,
      code: 400,
    });
  }
  next();
}

module.exports = validate;
