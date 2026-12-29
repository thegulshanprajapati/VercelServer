'use strict';
const { storageMode, handleCors, getHealthSummary } = require('../lib/store');

module.exports = async (req, res) => {
  if (handleCors(req, res)) return;
  const mode = storageMode();
  const summary = await getHealthSummary();
  res.status(200).json({
    ok: true,
    service: 'AnaChat Vercel API',
    runtime: 'vercel-serverless',
    storage: mode,
    transport: 'http-polling-60s-ttl',
    usersCount: summary.usersCount,
    activeApks: summary.activeApks,
    ts: Date.now()
  });
};
