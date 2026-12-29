'use strict';

/**
 * Zero-dependency REST storage adapter for Vercel Serverless Functions.
 * Supports:
 *  1) Upstash Redis REST (Recommended free on Vercel): UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
 *  2) Supabase REST API (PostgreSQL): SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
 *
 * NOTE: Never fakes persistent storage inside ephemeral serverless memory.
 * Only user metadata (name, handle, phone, partnerCode, role, verified, suspended, presence, lastSeen)
 * is persisted — chats, messages, photos & media are NEVER stored on the server.
 */

const UPSTASH_URL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '');
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const SUPA_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPA_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '';

function storageMode() {
  if (UPSTASH_URL && UPSTASH_TOKEN) return 'upstash-redis';
  if (SUPA_URL && SUPA_KEY) return 'supabase-postgres';
  return 'unconfigured';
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

async function pushSignal(room, targetKey, pkt) {
  const mode = storageMode();
  const listKey = `anachat:sig:${room}:${targetKey || 'broadcast'}`;
  if (mode === 'upstash-redis') {
    await redisCmd(['RPUSH', listKey, JSON.stringify(pkt)]);
    await redisCmd(['EXPIRE', listKey, 60]); // Auto-delete after 60 seconds (zero long-term storage!)
    return true;
  }
  throw new Error('SIGNAL_REQUIRES_UPSTASH_OR_RENDER_WS');
}

async function popSignals(room, targetKey) {
  const mode = storageMode();
  const listKey = `anachat:sig:${room}:${targetKey || 'broadcast'}`;
  if (mode === 'upstash-redis') {
    const items = await redisCmd(['LRANGE', listKey, 0, 49]);
    if (Array.isArray(items) && items.length) {
      await redisCmd(['LTRIM', listKey, items.length, -1]);
      return items.map((s) => { try { return JSON.parse(s); } catch (_) { return null; } }).filter(Boolean);
    }
    return [];
  }
  throw new Error('SIGNAL_REQUIRES_UPSTASH_OR_RENDER_WS');
}

module.exports = {
  storageMode,
  handleCors,
  checkAdminAuth,
  listUsers,
  upsertUser,
  deleteUser,
  pushSignal,
  popSignals
};
