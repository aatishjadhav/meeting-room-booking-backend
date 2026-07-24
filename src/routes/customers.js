const express = require('express');
const crmCache = require('../services/crmCache');

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const { search } = req.query;
    const contacts = await crmCache.searchContacts(search);
    res.json({ data: contacts, count: contacts.length });
  } catch (err) {
    console.error('GET /customers failed:', err);
    res.status(502).json({ error: 'Failed to load customers from CRM' });
  }
});

module.exports = router;
