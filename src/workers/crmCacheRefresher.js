const config = require('../config');
const crmCache = require('../services/crmCache');

function start() {
  const intervalMs = Math.max(60_000, Math.floor(config.zoho.cacheTtlMs / 2));
  console.log(`[crmCacheRefresher] warming cache now, then every ${intervalMs}ms`);

  crmCache.getContacts().catch((err) => console.error('[crmCacheRefresher] initial warm failed:', err.message));

  return setInterval(() => {
    crmCache.refresh().catch((err) => console.error('[crmCacheRefresher] refresh failed:', err.message));
  }, intervalMs);
}

module.exports = { start };
