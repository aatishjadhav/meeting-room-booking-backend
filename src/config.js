require('dotenv').config();

function required(name, fallback) {
  const v = process.env[name] ?? fallback;
  return v;
}

module.exports = {
  port: Number(process.env.PORT || 3000),

  databaseUrl: required('DATABASE_URL'),

  zoho: {
    clientId: process.env.ZOHO_CLIENT_ID,
    clientSecret: process.env.ZOHO_CLIENT_SECRET,
    refreshToken: process.env.ZOHO_REFRESH_TOKEN,
    accountsBase: process.env.ZOHO_ACCOUNTS_BASE || 'https://accounts.zoho.com',
    apiBase: process.env.ZOHO_API_BASE || 'https://www.zohoapis.com',
    cacheTtlMs: Number(process.env.CRM_CACHE_TTL_MS || 5 * 60 * 1000),
  },

  google: {
    serviceAccountJson: process.env.GOOGLE_SERVICE_ACCOUNT_JSON,
    calendarId: process.env.GOOGLE_CALENDAR_ID,
  },

  businessHours: {
    start: Number(process.env.BUSINESS_HOUR_START || 9),
    end: Number(process.env.BUSINESS_HOUR_END || 18),
  },

  calendarWorker: {
    intervalMs: Number(process.env.CALENDAR_WORKER_INTERVAL_MS || 15000),
    maxAttempts: Number(process.env.CALENDAR_MAX_ATTEMPTS || 10),
  },
};
