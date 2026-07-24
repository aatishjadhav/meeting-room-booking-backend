const db = require('../db');
const config = require('../config');
const zoho = require('./zohoClient');

let refreshInFlight = null;

async function readCache() {
  const res = await db.query('SELECT data, fetched_at FROM crm_cache WHERE id = 1');
  if (res.rowCount === 0) return null;
  return { data: res.rows[0].data, fetchedAt: res.rows[0].fetched_at };
}

async function writeCache(contacts) {
  await db.query(
    `INSERT INTO crm_cache (id, data, fetched_at)
     VALUES (1, $1, now())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, fetched_at = EXCLUDED.fetched_at`,
    [JSON.stringify(contacts)]
  );
}

function isFresh(fetchedAt) {
  if (!fetchedAt) return false;
  return Date.now() - new Date(fetchedAt).getTime() < config.zoho.cacheTtlMs;
}

async function refresh() {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const contacts = await zoho.fetchAllContacts();
      await writeCache(contacts);
      return contacts;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

async function getContacts({ forceRefresh = false } = {}) {
  const cached = await readCache();

  if (!forceRefresh && cached && isFresh(cached.fetchedAt)) {
    return cached.data;
  }

  try {
    return await refresh();
  } catch (err) {
    console.error('[crmCache] refresh failed, serving cache:', err.message);
    if (cached) return cached.data;
    return [];
  }
}

async function searchContacts(searchTerm) {
  const contacts = await getContacts();
  if (!searchTerm) return contacts;
  const term = searchTerm.toLowerCase();
  return contacts.filter(
    (c) => c.name?.toLowerCase().includes(term) || c.email?.toLowerCase().includes(term)
  );
}

async function getContactById(id) {
  const contacts = await getContacts();
  const found = contacts.find((c) => c.id === String(id));
  if (found) return found;

  try {
    return await zoho.fetchContactById(id);
  } catch (err) {
    console.error('[crmCache] direct contact lookup failed:', err.message);
    return null;
  }
}

module.exports = { getContacts, searchContacts, getContactById, refresh };
