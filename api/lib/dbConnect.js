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
const mongoose = require('mongoose');

// Module-level cache — survives across warm invocations of the same instance
let cached = global._mongooseCache;

if (!cached) {
  cached = global._mongooseCache = { conn: null, promise: null };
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
  const MONGODB_URI = validateMongoUri(process.env.MONGODB_URI);

  // Already connected and healthy — return immediately
  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  // Clear stale cached connection if Mongoose disconnected between warm invocations
  if (cached.conn && mongoose.connection.readyState !== 1) {
    cached.conn = null;
  }

  // Connection already in progress — wait for it
  if (!cached.promise) {
    const opts = {
      bufferCommands: false,   // Fail immediately if not connected (no silent buffering)
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 45000,
    };

    console.log('Opening new MongoDB connection...');
    cached.promise = mongoose
      .connect(MONGODB_URI, opts)
      .then((mongooseInstance) => {
        console.log('MongoDB connected successfully');
        return mongooseInstance;
      })
      .catch((err) => {
        // Reset cache on failure so the next request retries
        cached.promise = null;
        cached.conn = null;
        console.error('MongoDB connection failed:', err.message);
        throw err;
      });
  }

  cached.conn = await cached.promise;
  return cached.conn;
}

module.exports = dbConnect;
