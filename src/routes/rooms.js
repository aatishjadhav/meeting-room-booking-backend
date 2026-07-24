const express = require('express');
const db = require('../db');
const config = require('../config');
const asyncHandler = require('../utils/asyncHandler');

const router = express.Router();

router.get('/', asyncHandler(async (req, res) => {
  const result = await db.query('SELECT * FROM rooms ORDER BY name');
  res.json({ data: result.rows });
}));

router.get('/:id/availability', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { date } = req.query;

  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'Query param "date" is required in YYYY-MM-DD format' });
  }

  const roomRes = await db.query('SELECT * FROM rooms WHERE id = $1', [id]);
  if (roomRes.rowCount === 0) {
    return res.status(404).json({ error: 'Room not found' });
  }

  const dayStart = new Date(`${date}T00:00:00.000Z`);
  const dayEnd = new Date(`${date}T23:59:59.999Z`);

  const bookingsRes = await db.query(
    `SELECT start_time, end_time FROM bookings
     WHERE room_id = $1 AND status = 'confirmed'
       AND start_time < $3 AND end_time > $2
     ORDER BY start_time ASC`,
    [id, dayStart, dayEnd]
  );

  const busy = bookingsRes.rows.map((b) => ({
    start: b.start_time.toISOString(),
    end: b.end_time.toISOString(),
  }));

  const bhStart = new Date(`${date}T00:00:00.000Z`);
  bhStart.setUTCHours(config.businessHours.start, 0, 0, 0);
  const bhEnd = new Date(`${date}T00:00:00.000Z`);
  bhEnd.setUTCHours(config.businessHours.end, 0, 0, 0);

  const free = [];
  let cursor = bhStart;
  for (const slot of busy) {
    const slotStart = new Date(Math.max(new Date(slot.start), bhStart));
    const slotEnd = new Date(Math.min(new Date(slot.end), bhEnd));
    if (slotStart > cursor) {
      free.push({ start: cursor.toISOString(), end: slotStart.toISOString() });
    }
    if (slotEnd > cursor) cursor = slotEnd;
  }
  if (cursor < bhEnd) {
    free.push({ start: cursor.toISOString(), end: bhEnd.toISOString() });
  }

  res.json({
    room: roomRes.rows[0],
    date,
    businessHours: { start: config.businessHours.start, end: config.businessHours.end },
    busy,
    free,
  });
}));

module.exports = router;
