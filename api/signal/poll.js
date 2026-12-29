'use strict';
const { handleCors, popSignals, storageMode } = require('../../lib/store');

module.exports = async (req, res) => {
  if (handleCors(req, res)) return;
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Use GET' });
  if (!['upstash-redis', 'mongodb-atlas'].includes(storageMode())) {
    return res.status(503).json({ ok: false, error: 'Signal polling requires MONGODB_URI or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN' });
  }
  try {
    const q = req.query || {};
    const room = String(q.room || 'anachat-prod').trim();
    const target = String(q.partnerCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const since = Number(q.since) || 0;
    const senderId = String(q.senderId || '');
    const { events, nextSince } = await popSignals(room, target, { since, senderId });
    return res.status(200).json({ ok: true, events, nextSince: nextSince || Date.now(), serverTs: Date.now() });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
