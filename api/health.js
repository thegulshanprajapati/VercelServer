'use strict';
const { storageMode, handleCors } = require('../lib/store');

module.exports = (req, res) => {
  if (handleCors(req, res)) return;
  const mode = storageMode();
  res.status(200).json({
    ok: true,
    service: 'AnaChat Vercel Serverless API',
    runtime: 'vercel-serverless',
    storage: mode,
    websockets: false,
    note: 'Use Upstash Redis or Supabase Postgres for persistent registered users. Pair with Render WS for 50ms realtime calls.'
  });
};
