const express = require('express');
const cors = require('cors');
const path = require('path');
const dbConnect = require('./lib/dbConnect');

// Load .env only in local dev (Vercel injects env vars directly in production)
if (process.env.NODE_ENV !== 'production') {
  require('dotenv').config({ path: path.join(__dirname, '../server/.env') });
  require('dotenv').config();
}

const app = express();

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());

// ── Health check ──────────────────────────────────────────────────────────────
app.get('/api', (req, res) => {
  res.json({
    message: 'ModuleHub API is running',
    timestamp: new Date().toISOString()
  });
});

/**
 * DB-connection middleware — runs before every data request.
 *
 * Awaits dbConnect() which either:
 *   • Returns the cached connection instantly (warm invocation)
 *   • Opens and awaits a new connection (cold start)
 *
 * This guarantees Mongoose is fully connected before any query runs,
 * eliminating the "buffering timed out" error in serverless environments.
 */
app.use(async (req, res, next) => {
  try {
    await dbConnect();
    next();
  } catch (err) {
    const readyState = typeof dbConnect.getReadyState === 'function' ? dbConnect.getReadyState() : 'unknown';
    console.error(`DB connection middleware error (readyState=${readyState}):`, err.message);
    res.status(503).json({
      msg: 'Database unavailable. Please configure MONGODB_URI in Vercel project settings.',
      error: err.message
    });
  }
});

// ── Mock Socket.IO ────────────────────────────────────────────────────────────
// Socket.IO doesn't work in serverless. This mock prevents crashes in
// controllers that call req.app.get('io').to(...).emit(...)
const mockIO = {
  to: function () { return mockIO; },
  emit: function () {},
  on:   function () {},
  join: function () {}
};
app.set('io', mockIO);

// ── Routes ────────────────────────────────────────────────────────────────────
// Vercel forwards the full /api/... path to this function, so mount with prefix
app.use('/api/auth',          require('../server/routes/auth.routes'));
app.use('/api/packages',      require('../server/routes/package.routes'));
app.use('/api/notifications', require('../server/routes/notification.routes'));

// ── Error Handling Middleware ─────────────────────────────────────────────────
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ msg: 'Invalid JSON request body' });
  }
  console.error('Unhandled API error:', err && err.message ? err.message : err);
  res.status(500).json({ msg: 'Internal server error' });
});

// ── Export for Vercel serverless ──────────────────────────────────────────────
module.exports = app;
