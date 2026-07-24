const axios = require('axios');
const config = require('../config');
const { retryWithBackoff } = require('../utils/retry');

let cachedToken = null; 

async function getAccessToken() {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.accessToken;
  }

  const res = await axios.post(
    `${config.zoho.accountsBase}/oauth/v2/token`,
    null,
    {
      params: {
        refresh_token: config.zoho.refreshToken,
        client_id: config.zoho.clientId,
        client_secret: config.zoho.clientSecret,
        grant_type: 'refresh_token',
      },
    }
  );

  const { access_token, expires_in } = res.data;
  cachedToken = {
    accessToken: access_token,
    expiresAt: Date.now() + (expires_in || 3600) * 1000,
  };
  return cachedToken.accessToken;
}

function isRetryableZohoError(err) {
  const status = err?.response?.status;
  return status === 429 || (status >= 500 && status < 600) || !err.response;
}

async function fetchContactsPage(page, perPage, token) {
  return axios.get(`${config.zoho.apiBase}/crm/v3/Contacts`, {
    headers: { Authorization: `Zoho-oauthtoken ${token}` },
    params: {
      page,
      per_page: perPage,
      fields: 'Full_Name,First_Name,Last_Name,Email,Account_Name',
    },
  });
}

async function fetchAllContacts() {
  const perPage = 200; 
  let page = 1;
  let more = true;
  const contacts = [];

  while (more) {
    const token = await getAccessToken();

    const res = await retryWithBackoff(
      () => fetchContactsPage(page, perPage, token),
      { retries: 5, baseDelayMs: 1000, maxDelayMs: 20000, shouldRetry: isRetryableZohoError }
    );

    const records = res.data?.data || [];
    for (const r of records) {
      contacts.push({
        id: String(r.id),
        name: r.Full_Name || `${r.First_Name || ''} ${r.Last_Name || ''}`.trim(),
        email: r.Email || null,
        company: r.Account_Name?.name || r.Account_Name || null,
      });
    }

    more = Boolean(res.data?.info?.more_records);
    page += 1;
  }

  return contacts;
}

async function fetchContactById(id) {
  const token = await getAccessToken();
  try {
    const res = await retryWithBackoff(
      () => axios.get(`${config.zoho.apiBase}/crm/v3/Contacts/${id}`, {
        headers: { Authorization: `Zoho-oauthtoken ${token}` },
      }),
      { retries: 3, baseDelayMs: 1000, shouldRetry: isRetryableZohoError }
    );
    const r = res.data?.data?.[0];
    if (!r) return null;
    return {
      id: String(r.id),
      name: r.Full_Name || `${r.First_Name || ''} ${r.Last_Name || ''}`.trim(),
      email: r.Email || null,
      company: r.Account_Name?.name || r.Account_Name || null,
    };
  } catch (err) {
    if (err?.response?.status === 404) return null;
    throw err;
  }
}

module.exports = { getAccessToken, fetchAllContacts, fetchContactById };
