const jwt = require('jsonwebtoken');

/**
 * JWT auth middleware.
 * Verifies the Bearer token signed with JWT_SECRET.
 * Attaches req.user = { id, email } on success.
 */
function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: true, message: 'Missing or invalid Authorization header.', code: 401 });
    }

    const token = authHeader.split(' ')[1];
    const payload = jwt.verify(token, process.env.JWT_SECRET);

    req.user = {
      id: payload.userId,
      email: payload.email,
    };

    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: true, message: 'Session expired. Please log in again.', code: 401 });
    }
    return res.status(401).json({ error: true, message: 'Invalid token.', code: 401 });
  }
}

module.exports = { requireAuth };
