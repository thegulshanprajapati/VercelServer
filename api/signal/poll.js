'use strict';
const { handleCors, popSignals, storageMode } = require('../../lib/store');

module.exports = async (req, res) => {
  if (handleCors(req, res)) return;
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Use GET' });
  if (storageMode() !== 'upstash-redis') {
    return res.status(503).json({ ok: false, error: 'Signal polling requires UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN' });
  }
  try {
    const room = String(req.query.room || 'anachat-prod').trim();
    const target = String(req.query.partnerCode || 'broadcast').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'broadcast';
    const events = await popSignals(room, target);
    return res.status(200).json({ ok: true, events });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
