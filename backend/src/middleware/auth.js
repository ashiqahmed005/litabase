const users = require('../repositories/userRepository');
const jwt = require('jsonwebtoken');

function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid authorization header' });
  }

  const token = header.split(' ')[1];
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    return users.findById(payload.id).then(user => {
      if (!user || user.suspended || (payload.version ?? 0) !== (user.session_version ?? 0) || !['admin', 'editor', 'viewer'].includes(user.role)) {
        return res.status(401).json({ error: 'Account unavailable' });
      }
      req.user = user;
      return next();
    }).catch(next);
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}

module.exports = { authenticate, requireRole };
