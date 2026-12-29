'use strict';
const { handleCors, listUsers, upsertUser, deleteUser, checkAdminAuth, storageMode } = require('../../lib/store');

module.exports = async (req, res) => {
  if (handleCors(req, res)) return;
  if (storageMode() === 'unconfigured') {
    return res.status(503).json({
      ok: false,
      error: 'Database not configured. Add MONGODB_URI (MongoDB Atlas), UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN, or SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in Vercel Environment Variables.'
    });
  }
  if (!checkAdminAuth(req)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  try {
    if (req.method === 'GET') {
      const users = await listUsers();
      return res.status(200).json({ ok: true, count: users.length, users });
    }
    if (req.method === 'PATCH' || req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      if (!body.handle) return res.status(400).json({ ok: false, error: 'handle required' });
      const user = await upsertUser(body);
      return res.status(200).json({ ok: true, user });
    }
    if (req.method === 'DELETE') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const handle = (req.query && req.query.handle) || body.handle || '';
      if (!handle) return res.status(400).json({ ok: false, error: 'handle required' });
      const deleted = await deleteUser(handle);
      return res.status(200).json({ ok: true, deleted, handle });
    }
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
