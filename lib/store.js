'use strict';

/**
 * Zero-dependency REST storage adapter for Vercel Serverless Functions.
 * Supports:
 *  1) MongoDB Atlas: MONGODB_URI (optional MONGODB_DB, default 'anachat')
 *  2) Upstash Redis REST: UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
 *  3) Supabase REST API (PostgreSQL): SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
 *
 * NOTE: Never fakes persistent storage inside ephemeral serverless memory.
 * Only user metadata (name, handle, phone, partnerCode, role, verified, suspended, presence, lastSeen)
 * is persisted — chats, messages, photos & media are NEVER stored on the server.
 */

const MONGO_URI = (process.env.MONGODB_URI || '').trim();
const MONGO_DB = (process.env.MONGODB_DB || 'anachat').trim() || 'anachat';
const UPSTASH_URL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '');
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const SUPA_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPA_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '';

function storageMode() {
  if (MONGO_URI) return 'mongodb-atlas';
  if (UPSTASH_URL && UPSTASH_TOKEN) return 'upstash-redis';
  if (SUPA_URL && SUPA_KEY) return 'supabase-postgres';
  return 'unconfigured';
}

async function getMongoDb() {
  const g = globalThis;
  if (!g.__anachatMongoPromise) {
    // Lazy-require so Upstash/Supabase deployments never fail if mongodb isn't installed
    const { MongoClient } = require('mongodb');
    const client = new MongoClient(MONGO_URI, {
      maxPoolSize: 5,
      serverSelectionTimeoutMS: 8000
    });
    g.__anachatMongoPromise = client.connect().then(async (c) => {
      const db = c.db(MONGO_DB);
      try {
        await db.collection('users').createIndex({ handle: 1 }, { unique: true });
        await db.collection('signals').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      } catch (_) {}
      return db;
    }).catch((err) => {
      g.__anachatMongoPromise = null;
      throw err;
    });
  }
  return g.__anachatMongoPromise;
}

function handleCors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Admin-Key');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true;
  }
  return false;
}

function checkAdminAuth(req) {
  const required = process.env.ADMIN_API_KEY || '';
  if (!required) return true; // Optional key — strongly recommended in production
  const hdr = req.headers['x-admin-key'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return hdr === required;
}

async function redisCmd(args) {
  const r = await fetch(UPSTASH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${UPSTASH_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(args)
  });
  if (!r.ok) throw new Error(`Upstash HTTP ${r.status}`);
  const data = await r.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

async function supaFetch(path, opts = {}) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SUPA_KEY,
      Authorization: `Bearer ${SUPA_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(opts.headers || {})
    }
  });
  if (!r.ok) {
    const txt = await r.text().catch(() => '');
    throw new Error(`Supabase HTTP ${r.status}: ${txt.slice(0, 140)}`);
  }
  return r.status === 204 ? null : r.json();
}

function sanitizeUser(u) {
  const handle = String(u.handle || '').trim();
  return {
    id: String(u.id || `u_${Date.now().toString(36)}`),
    name: String(u.name || 'AnaChat User').slice(0, 48),
    handle: handle.startsWith('@') ? handle : '@' + handle,
    phone: String(u.phone || '').slice(0, 24),
    role: String(u.role || 'User').slice(0, 20),
    bio: String(u.bio || '').slice(0, 140),
    avatarClass: String(u.avatarClass || 'av-rose').slice(0, 20),
    partnerCode: String(u.partnerCode || '').toUpperCase().slice(0, 10),
    verified: !!u.verified,
    suspended: !!u.suspended,
    presence: String(u.presence || 'online'),
    joinedTs: Number(u.joinedTs) || Date.now(),
    lastSeen: Date.now()
  };
}

function normalizeSupaRow(r) {
  if (!r || typeof r !== 'object') return null;
  return {
    id: String(r.id || `u_${Date.now().toString(36)}`),
    name: String(r.name || 'AnaChat User'),
    handle: String(r.handle || '').startsWith('@') ? String(r.handle) : '@' + String(r.handle || ''),
    phone: String(r.phone || ''),
    role: String(r.role || 'User'),
    bio: String(r.bio || ''),
    avatarClass: String(r.avatar_class || r.avatarClass || 'av-rose'),
    partnerCode: String(r.partner_code || r.partnerCode || '').toUpperCase(),
    verified: !!r.verified,
    suspended: !!r.suspended,
    presence: String(r.presence || 'offline'),
    joinedTs: Number(r.joined_ts || r.joinedTs || r.last_seen || r.lastSeen || 0),
    lastSeen: Number(r.last_seen || r.lastSeen || 0)
  };
}

async function listUsers() {
  const mode = storageMode();
  if (mode === 'mongodb-atlas') {
    const db = await getMongoDb();
    const docs = await db.collection('users').find({}, { projection: { _id: 0 } }).sort({ lastSeen: -1 }).toArray();
    return docs.map(normalizeSupaRow).filter(Boolean);
  }
  if (mode === 'upstash-redis') {
    const map = await redisCmd(['HGETALL', 'anachat:users']);
    const out = [];
    if (Array.isArray(map)) {
      for (let i = 0; i < map.length; i += 2) {
        try { out.push(JSON.parse(map[i + 1])); } catch (_) {}
      }
    }
    return out.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
  }
  if (mode === 'supabase-postgres') {
    const rows = (await supaFetch('anachat_users?select=*&order=last_seen.desc')) || [];
    return rows.map(normalizeSupaRow).filter(Boolean);
  }
  throw new Error('NO_DATABASE_CONFIGURED');
}

function mergeWithPrev(u, raw, prev) {
  if (!prev) return u;
  u.id = raw.id ? u.id : (prev.id || u.id);
  u.name = raw.name !== undefined && String(raw.name).trim() ? u.name : (prev.name || u.name);
  u.phone = raw.phone !== undefined ? u.phone : (prev.phone || '');
  u.bio = raw.bio !== undefined ? u.bio : (prev.bio || '');
  u.avatarClass = raw.avatarClass !== undefined && String(raw.avatarClass).trim() ? u.avatarClass : (prev.avatarClass || 'av-rose');
  u.partnerCode = raw.partnerCode !== undefined && String(raw.partnerCode).trim() ? u.partnerCode : (prev.partnerCode || '');
  u.presence = raw.presence !== undefined ? u.presence : (prev.presence || 'offline');
  u.joinedTs = prev.joinedTs || u.joinedTs;
  u.verified = typeof raw.verified === 'boolean' ? raw.verified : !!prev.verified;
  u.suspended = typeof raw.suspended === 'boolean' ? raw.suspended : !!prev.suspended;
  u.role = raw.role || prev.role || 'User';
  return u;
}

async function upsertUser(raw) {
  const u = sanitizeUser(raw);
  const mode = storageMode();
  if (mode === 'mongodb-atlas') {
    const key = u.handle.toLowerCase();
    const db = await getMongoDb();
    const col = db.collection('users');
    const prev = await col.findOne({ handle: key });
    if (prev) mergeWithPrev(u, raw, prev);
    const doc = Object.assign({}, u, { handle: key });
    await col.updateOne({ handle: key }, { $set: doc }, { upsert: true });
    return doc;
  }
  if (mode === 'upstash-redis') {
    const key = u.handle.toLowerCase();
    const prevRaw = await redisCmd(['HGET', 'anachat:users', key]);
    if (prevRaw) {
      try { mergeWithPrev(u, raw, JSON.parse(prevRaw)); } catch (_) {}
    }
    await redisCmd(['HSET', 'anachat:users', key, JSON.stringify(u)]);
    return u;
  }
  if (mode === 'supabase-postgres') {
    const key = u.handle.toLowerCase();
    const existingRows = await supaFetch(`anachat_users?handle=eq.${encodeURIComponent(key)}&select=*&limit=1`);
    const prev = Array.isArray(existingRows) && existingRows[0] ? normalizeSupaRow(existingRows[0]) : null;
    if (prev) mergeWithPrev(u, raw, prev);
    const row = {
      id: u.id,
      name: u.name,
      handle: key,
      phone: u.phone,
      role: u.role,
      bio: u.bio,
      avatar_class: u.avatarClass,
      partner_code: u.partnerCode,
      verified: u.verified,
      suspended: u.suspended,
      presence: u.presence,
      last_seen: u.lastSeen
    };
    await supaFetch('anachat_users?on_conflict=handle', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify(row)
    });
    return u;
  }
  throw new Error('NO_DATABASE_CONFIGURED');
}

async function deleteUser(handleRaw) {
  const clean = String(handleRaw || '').trim().toLowerCase();
  if (!clean) throw new Error('handle required');
  const key = clean.startsWith('@') ? clean : '@' + clean;
  const mode = storageMode();
  if (mode === 'mongodb-atlas') {
    const db = await getMongoDb();
    const res = await db.collection('users').deleteOne({ handle: key });
    return Number(res.deletedCount) > 0;
  }
  if (mode === 'upstash-redis') {
    const removed = await redisCmd(['HDEL', 'anachat:users', key]);
    return Number(removed) > 0;
  }
  if (mode === 'supabase-postgres') {
    await supaFetch(`anachat_users?handle=eq.${encodeURIComponent(key)}`, {
      method: 'DELETE'
    });
    return true;
  }
  throw new Error('NO_DATABASE_CONFIGURED');
}

async function getHealthSummary() {
  const mode = storageMode();
  if (mode === 'unconfigured') return { usersCount: null, activeApks: null };
  const cutoff = Date.now() - 60000;
  try {
    if (mode === 'mongodb-atlas') {
      const db = await getMongoDb();
      const users = db.collection('users');
      const [usersCount, activeApks] = await Promise.all([
        users.countDocuments({}),
        users.countDocuments({ lastSeen: { $gte: cutoff } })
      ]);
      return { usersCount, activeApks };
    }
    const list = await listUsers();
    return {
      usersCount: list.length,
      activeApks: list.filter((u) => Number(u.lastSeen || 0) >= cutoff).length
    };
  } catch (_) {
    return { usersCount: null, activeApks: null };
  }
}

async function pushSignal(room, targetKey, pkt) {
  const mode = storageMode();
  const safeTarget = String(targetKey || 'broadcast').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'broadcast';
  const keyName = safeTarget === 'BROADCAST' ? 'broadcast' : safeTarget;
  const listKey = `anachat:sig:${room}:${keyName}`;
  const ts = Date.now();
  const senderId = String((pkt && pkt.senderId) || '');
  const envelope = Object.assign({}, pkt, { ts });
  if (mode === 'mongodb-atlas') {
    const db = await getMongoDb();
    await db.collection('signals').insertOne({
      key: listKey,
      senderId,
      pkt: envelope,
      ts,
      expiresAt: new Date(ts + 60 * 1000) // Auto-delete after 60 seconds
    });
    return { ok: true, ts };
  }
  if (mode === 'upstash-redis') {
    await redisCmd(['RPUSH', listKey, JSON.stringify(envelope)]);
    await redisCmd(['EXPIRE', listKey, 60]); // Auto-delete after 60 seconds (zero long-term storage!)
    return { ok: true, ts };
  }
  throw new Error('SIGNAL_REQUIRES_MONGODB_OR_UPSTASH');
}

async function popSignals(room, targetKey, opts = {}) {
  const mode = storageMode();
  const since = Number(opts.since) || 0;
  const senderId = String(opts.senderId || '');
  const safeTarget = String(targetKey || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const broadcastKey = `anachat:sig:${room}:broadcast`;
  const keys = [broadcastKey];
  if (safeTarget && safeTarget !== 'BROADCAST') keys.push(`anachat:sig:${room}:${safeTarget}`);

  if (mode === 'mongodb-atlas') {
    const db = await getMongoDb();
    const col = db.collection('signals');
    const query = {
      key: { $in: keys },
      ts: { $gt: since > 0 ? since : Date.now() - 60000 }
    };
    if (senderId) query.senderId = { $ne: senderId };
    const docs = await col.find(query, { projection: { _id: 0, pkt: 1, ts: 1 } }).sort({ ts: 1 }).limit(100).toArray();
    let nextSince = since;
    const events = [];
    for (const d of docs) {
      if (d && d.pkt) events.push(d.pkt);
      if (d && Number(d.ts) > nextSince) nextSince = Number(d.ts);
    }
    return { events, nextSince };
  }
  if (mode === 'upstash-redis') {
    const all = [];
    for (const k of keys) {
      const items = await redisCmd(['LRANGE', k, 0, 99]);
      if (Array.isArray(items)) {
        for (const s of items) {
          try {
            const p = JSON.parse(s);
            if (!p) continue;
            const pts = Number(p.ts) || 0;
            if (since > 0 && pts <= since) continue;
            if (senderId && p.senderId === senderId) continue;
            all.push(p);
          } catch (_) {}
        }
      }
    }
    all.sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0));
    const nextSince = all.reduce((m, p) => Math.max(m, Number(p.ts) || 0), since);
    return { events: all.slice(0, 100), nextSince };
  }
  throw new Error('SIGNAL_REQUIRES_MONGODB_OR_UPSTASH');
}

module.exports = {
  storageMode,
  handleCors,
  checkAdminAuth,
  getHealthSummary,
  listUsers,
  upsertUser,
  deleteUser,
  pushSignal,
  popSignals
};
