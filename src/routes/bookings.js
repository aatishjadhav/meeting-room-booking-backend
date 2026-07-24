const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const crmCache = require('../services/crmCache');
const { tick } = require('../workers/calendarOutboxWorker');
const asyncHandler = require('../utils/asyncHandler');

const router = express.Router();

const EXCLUSION_VIOLATION = '23P01'; 
const UNIQUE_VIOLATION = '23505';    

function hashBody(body) {
  return crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

router.post('/', asyncHandler(async (req, res) => {
  const { customerId, roomId, start, end, purpose } = req.body || {};

  if (!customerId || !roomId || !start || !end) {
    return res.status(400).json({ error: 'customerId, roomId, start, and end are required' });
  }
  const startTime = new Date(start);
  const endTime = new Date(end);
  if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime()) || endTime <= startTime) {
    return res.status(400).json({ error: 'start/end must be valid ISO timestamps with end after start' });
  }

  const idempotencyKey = req.get('Idempotency-Key') || `auto:${hashBody({ customerId, roomId, start, end, purpose })}`;
  const requestHash = hashBody({ customerId, roomId, start, end, purpose });

  const existingKey = await db.query('SELECT * FROM idempotency_keys WHERE key = $1', [idempotencyKey]);
  if (existingKey.rowCount > 0) {
    const row = existingKey.rows[0];
    if (row.request_hash !== requestHash) {
      return res.status(422).json({
        error: 'Idempotency-Key was already used with a different request body',
      });
    }
    return res.status(row.status_code).json(row.response_body);
  }

  const roomRes = await db.query('SELECT * FROM rooms WHERE id = $1', [roomId]);
  if (roomRes.rowCount === 0) {
    return res.status(404).json({ error: 'Room not found' });
  }

  const customer = await crmCache.getContactById(customerId);
  if (!customer) {
    return res.status(404).json({ error: 'Customer not found in CRM' });
  }

  let booking;
  try {
    booking = await db.withTransaction(async (client) => {
      const insertRes = await client.query(
        `INSERT INTO bookings (room_id, customer_id, start_time, end_time, purpose, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [roomId, customerId, startTime, endTime, purpose || null, idempotencyKey]
      );
      const newBooking = insertRes.rows[0];

      await client.query(
        `INSERT INTO calendar_outbox (booking_id) VALUES ($1)`,
        [newBooking.id]
      );

      return newBooking;
    });
  } catch (err) {
    if (err.code === EXCLUSION_VIOLATION) {
      const conflictBody = { error: 'Room is already booked for an overlapping time slot' };
      await db.query(
        `INSERT INTO idempotency_keys (key, request_hash, status_code, response_body)
         VALUES ($1, $2, $3, $4) ON CONFLICT (key) DO NOTHING`,
        [idempotencyKey, requestHash, 409, conflictBody]
      );
      return res.status(409).json(conflictBody);
    }
    if (err.code === UNIQUE_VIOLATION) {
      const winner = await db.query('SELECT * FROM bookings WHERE idempotency_key = $1', [idempotencyKey]);
      if (winner.rowCount > 0) {
        booking = winner.rows[0];
      } else {
        throw err;
      }
    } else {
      console.error('POST /bookings failed:', err);
      return res.status(500).json({ error: 'Failed to create booking' });
    }
  }

  try {
    await Promise.race([
      tick(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('sync timeout')), 4000)),
    ]);
  } catch (_) {
  
  }

  const freshBooking = await db.query('SELECT * FROM bookings WHERE id = $1', [booking.id]);
  const responseBody = {
    data: {
      ...freshBooking.rows[0],
      customer,
      room: roomRes.rows[0],
    },
  };

  await db.query(
    `INSERT INTO idempotency_keys (key, request_hash, status_code, response_body)
     VALUES ($1, $2, $3, $4) ON CONFLICT (key) DO NOTHING`,
    [idempotencyKey, requestHash, 201, responseBody]
  );

  res.status(201).json(responseBody);
}));

router.get('/', asyncHandler(async (req, res) => {
  const { from, to, roomId, customerId } = req.query;

  const clauses = [];
  const params = [];

  if (from) {
    params.push(from);
    clauses.push(`b.end_time >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    clauses.push(`b.start_time <= $${params.length}`);
  }
  if (roomId) {
    params.push(roomId);
    clauses.push(`b.room_id = $${params.length}`);
  }
  if (customerId) {
    params.push(customerId);
    clauses.push(`b.customer_id = $${params.length}`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const result = await db.query(
    `SELECT b.*, r.name AS room_name, r.location AS room_location, r.capacity AS room_capacity
     FROM bookings b
     JOIN rooms r ON r.id = b.room_id
     ${where}
     ORDER BY b.start_time DESC`,
    params
  );

  const contacts = await crmCache.getContacts();
  const contactsById = new Map(contacts.map((c) => [c.id, c]));

  const data = result.rows.map((row) => ({
    id: row.id,
    startTime: row.start_time,
    endTime: row.end_time,
    purpose: row.purpose,
    status: row.status,
    calendarStatus: row.calendar_status,
    calendarEventId: row.calendar_event_id,
    room: { id: row.room_id, name: row.room_name, location: row.room_location, capacity: row.room_capacity },
    customer: contactsById.get(row.customer_id) || { id: row.customer_id, name: '(unknown — check CRM)' },
  }));

  res.json({ data, count: data.length });
}));

module.exports = router;
