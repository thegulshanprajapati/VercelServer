'use strict';
const { handleCors, pushSignal, storageMode } = require('../../lib/store');

module.exports = async (req, res) => {
  if (handleCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Use POST' });
  if (storageMode() !== 'upstash-redis') {
    return res.status(503).json({ ok: false, error: 'Signal queue requires UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN' });
  }
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const room = String(body.room || 'anachat-prod').trim();
    const target = String(body.toPartnerCode || 'broadcast').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'broadcast';
    if (!body.type) return res.status(400).json({ ok: false, error: 'packet type required' });
    await pushSignal(room, target, { ...body, ts: Date.now() });
    return res.status(200).json({ ok: true, ttlSec: 60 });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
