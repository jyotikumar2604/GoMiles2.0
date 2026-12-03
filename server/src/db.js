// MongoDB connection. The connection string comes from MONGODB_URI and is NEVER printed.
// mongoose is required lazily (and can be injected) so the safety logic can be tested without a database.
const redact = require('./utils/redact');
const STATES = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };

async function connectDB(uri, mongooseImpl) {
  if (!uri) { const e = new Error('MONGODB_URI is not set. Copy server/.env.example to server/.env and paste your MongoDB Atlas connection string.'); e.safe = true; throw e; }
  const mongoose = mongooseImpl || require('mongoose');
  mongoose.connection.on('disconnected', () => console.warn('MongoDB disconnected'));
  mongoose.connection.on('error', (e) => console.error('MongoDB error:', redact(e && e.message)));
  try { await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 }); }
  catch (e) { const err = new Error(`Could not connect to MongoDB (${e && e.name ? e.name : 'error'}): ${redact(e && e.message)}`); err.safe = true; throw err; }
}
const dbState = (mongooseImpl) => STATES[(mongooseImpl || require('mongoose')).connection.readyState] || 'unknown';
const closeDB = async (mongooseImpl) => (mongooseImpl || require('mongoose')).connection.close();
module.exports = { connectDB, dbState, closeDB, STATES };
