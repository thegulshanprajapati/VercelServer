'use strict';
const { handleCors, upsertUser, storageMode } = require('../../lib/store');

module.exports = async (req, res) => {
  if (handleCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Use POST' });
  if (storageMode() === 'unconfigured') {
    return res.status(503).json({
      ok: false,
      error: 'Database not configured on Vercel yet.'
    });
  }
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const u = body.user || body;
    if (!u || !u.handle) return res.status(400).json({ ok: false, error: 'user.handle required' });
    // Prevent clients from self-assigning admin moderation flags via public registration
    const safeUser = {
      id: u.id,
      name: u.name,
      handle: u.handle,
      phone: u.phone,
      bio: u.bio,
      avatarClass: u.avatarClass,
      partnerCode: u.partnerCode,
      presence: u.presence,
      joinedTs: u.joinedTs
    };
    const saved = await upsertUser(safeUser);
    return res.status(200).json({ ok: true, user: saved });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
