/**
 * dbConnect.js — Serverless-safe Mongoose connection with caching
 *
 * In Vercel serverless, each function instance is potentially reused
 * across many requests ("warm" invocations). We cache the connection
 * promise so we only call mongoose.connect() once per instance lifetime
 * instead of reconnecting on every request.
 *
 * On a "cold start" the cache is empty, so we open a new connection
 * and await it fully before any query runs — eliminating the
 * "buffering timed out" error.
 */
const path = require('path');

// Resolve mongoose from server/ first so dbConnect and server/models/* always
// share the exact same Mongoose singleton (even when server/node_modules exists),
// falling back to the root node_modules if server/node_modules is absent.
const mongoosePath = require.resolve('mongoose', {
  paths: [path.join(__dirname, '../../server'), __dirname],
});
const mongoose = require(mongoosePath);

// Module-level cache — survives across warm invocations of the same instance
function getCache() {
  if (!global._mongooseCache) {
    global._mongooseCache = { conn: null, promise: null };
  }
  return global._mongooseCache;
}

function sanitizeErrorMessage(message) {
  if (!message || typeof message !== 'string') {
    return 'Unknown database connection error';
  }
  return message.replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb://<redacted>');
}

function validateMongoUri(uri) {
  if (!uri || typeof uri !== 'string' || !uri.trim()) {
    throw new Error(
      'MONGODB_URI environment variable is missing. Please configure MONGODB_URI in your Vercel project settings.'
    );
  }

  const trimmed = uri.trim();

  // Detect unreplaced template placeholders like <cluster-url>, <db_username>, <db_password>
  if (/<[^>]+>/.test(trimmed)) {
    throw new Error(
      'MONGODB_URI contains unreplaced placeholder text (such as <cluster-url> or <db_password>). Replace it with your real MongoDB Atlas connection string in Vercel Project Settings.'
    );
  }

  const isLocalUri = /^mongodb(\+srv)?:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(trimmed);
  if (isLocalUri && (process.env.NODE_ENV === 'production' || process.env.VERCEL)) {
    throw new Error(
      'MONGODB_URI points to localhost in production. Configure a cloud MongoDB Atlas URI in Vercel Project Settings.'
    );
  }

  return trimmed;
}

async function dbConnect() {
  const cached = getCache();
  const MONGODB_URI = validateMongoUri(process.env.MONGODB_URI);
  const stateBefore = mongoose.connection.readyState;
  console.log(`[dbConnect] Connection check (before readyState=${stateBefore})`);

  // Already connected and healthy — return immediately
  if (stateBefore === 1) {
    cached.conn = cached.conn || mongoose;
    console.log(`[dbConnect] Reusing healthy connection (after readyState=${mongoose.connection.readyState})`);
    return cached.conn;
  }

  // If neither connected (1) nor actively connecting (2), any cached conn/promise is stale
  if (stateBefore !== 1 && stateBefore !== 2 && (cached.conn || cached.promise)) {
    console.warn(
      `[dbConnect] Stale cache detected (readyState=${stateBefore}); resetting cached connection and promise...`
    );
    cached.conn = null;
    cached.promise = null;
  }

  // Connection already in progress — wait for it
  if (!cached.promise) {
    const opts = {
      bufferCommands: false,   // Fail immediately if not connected (no silent buffering)
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 45000,
    };

    console.log(`[dbConnect] Opening new MongoDB connection (before readyState=${mongoose.connection.readyState})...`);
    cached.promise = mongoose
      .connect(MONGODB_URI, opts)
      .then((mongooseInstance) => {
        console.log(`[dbConnect] MongoDB connected successfully (after readyState=${mongooseInstance.connection.readyState})`);
        return mongooseInstance;
      })
      .catch((err) => {
        // Reset cache on failure so the next request retries
        cached.promise = null;
        cached.conn = null;
        const safeMessage = sanitizeErrorMessage(err && err.message);
        console.error(
          `[dbConnect] MongoDB connection failed (readyState=${mongoose.connection.readyState}, name=${err && err.name}, code=${err && err.code}):`,
          safeMessage
        );
        throw new Error(safeMessage);
      });
  }

  try {
    cached.conn = await cached.promise;
  } catch (err) {
    cached.promise = null;
    cached.conn = null;
    throw err;
  }

  const stateAfter = mongoose.connection.readyState;
  console.log(`[dbConnect] Post-await connection check (after readyState=${stateAfter})`);

  if (stateAfter !== 1) {
    cached.promise = null;
    cached.conn = null;
    throw new Error(`MongoDB connection is not ready after connect (readyState=${stateAfter})`);
  }

  return cached.conn;
}

dbConnect.mongoose = mongoose;
dbConnect.getReadyState = () => mongoose.connection.readyState;

module.exports = dbConnect;
