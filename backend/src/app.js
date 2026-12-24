require('dotenv').config({ override: false, quiet: true });
const express = require('express');
const cors    = require('cors');
const helmet  = require('helmet');
const path    = require('path');
const { AppError } = require('./errors/AppError');
const health = require('./controllers/healthController');

const app = express();

// The production backend is reached through one proxy (the bundled Nginx).
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc:  ["'self'"],
      styleSrc:   ["'self'", "'unsafe-inline'"], // CodeMirror/Chart.js inject inline styles
      imgSrc:     ["'self'", 'data:'],
      fontSrc:    ["'self'"],
      connectSrc: ["'self'"],
      objectSrc:  ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));

// CORS allowlist. FRONTEND_URL may list several origins comma-separated.
// In non-production, localhost dev origins are allowed out of the box.
const allowedOrigins = (process.env.FRONTEND_URL || '')
  .split(',')
  .map(origin => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);
if (process.env.NODE_ENV !== 'production') {
  allowedOrigins.push(
    'http://localhost:5173', // vite dev
    'http://localhost:4173', // vite preview
    'http://localhost:3000',
  );
}

app.use(cors({
  origin: (origin, callback) => {
    // No Origin header = same-origin request, curl, or server-to-server: allow.
    if (!origin || allowedOrigins.includes(origin.replace(/\/$/, ''))) {
      callback(null, true);
    } else {
      callback(null, false); // no CORS headers — browser will refuse
    }
  },
  credentials: true,
}));

app.use(express.json({ limit: '10mb' }));

app.use('/api/setup', require('./routes/setup'));
app.use('/api/sample', require('./routes/sample'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/auth',        require('./routes/auth'));
app.use('/api/connections', require('./routes/connections'));
app.use('/api/projects',    require('./routes/projects'));
app.use('/api/queries',     require('./routes/queries'));
app.use('/api/models',      require('./routes/models'));
app.use('/api/dashboards',  require('./routes/dashboards'));
app.use('/api/embed', require('./routes/embed'));
app.use('/api/schedules',   require('./routes/schedules'));
app.use('/api/alerts',      require('./routes/alerts'));
app.use('/api/agents',      require('./routes/agents'));
app.use('/api/mcp',         require('./routes/mcp'));

app.get('/api/health', (_req, res) =>
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
);
app.get('/api/health/live', health.live);
app.get('/api/health/ready', health.ready);

// Keep unknown API endpoints as API 404s instead of serving the SPA shell.
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, '../../frontend')));
  app.get('/{*splat}', (_req, res) =>
    res.sendFile(path.join(__dirname, '../../frontend/index.html'))
  );
}

// Global error handler — must have exactly 4 parameters for Express to treat it as an error handler.
// Operational errors (AppError subclasses) get their own status code; everything else is a 500.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ error: err.message });
  }
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
