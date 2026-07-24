const db = require('../db');
const config = require('../config');
const { createBookingEvent } = require('../services/googleCalendarClient');

async function processOne(row) {
  const bookingRes = await db.query(
    `SELECT b.*, r.name AS room_name, r.capacity AS room_capacity, r.location AS room_location
     FROM bookings b JOIN rooms r ON r.id = b.room_id
     WHERE b.id = $1`,
    [row.booking_id]
  );
  const booking = bookingRes.rows[0];

  if (!booking || booking.status !== 'confirmed') {
    await db.query(
      `UPDATE calendar_outbox SET status = 'done', updated_at = now() WHERE id = $1`,
      [row.id]
    );
    return;
  }

  let customer = null;
  try {
    customer = await require('../services/crmCache').getContactById(booking.customer_id);
  } catch (_) {
  }

  try {
    const eventId = await createBookingEvent({
      room: { name: booking.room_name, capacity: booking.room_capacity, location: booking.room_location },
      customer,
      booking,
    });

    await db.withTransaction(async (client) => {
      await client.query(
        `UPDATE bookings SET calendar_event_id = $1, calendar_status = 'synced' WHERE id = $2`,
        [eventId, booking.id]
      );
      await client.query(
        `UPDATE calendar_outbox SET status = 'done', updated_at = now() WHERE id = $1`,
        [row.id]
      );
    });

    console.log(`[calendarOutbox] synced booking ${booking.id} -> event ${eventId}`);
  } catch (err) {
    const attempts = row.attempts + 1;
    const backoffMs = Math.min(30 * 60 * 1000, 5000 * 2 ** attempts); 
    const nextAttemptAt = new Date(Date.now() + backoffMs);
    const failed = attempts >= config.calendarWorker.maxAttempts;

    await db.query(
      `UPDATE calendar_outbox
       SET attempts = $1, next_attempt_at = $2, last_error = $3,
           status = $4, updated_at = now()
       WHERE id = $5`,
      [attempts, nextAttemptAt, String(err.message || err), failed ? 'failed' : 'pending', row.id]
    );

    if (failed) {
      await db.query(`UPDATE bookings SET calendar_status = 'failed' WHERE id = $1`, [booking.id]);
      console.error(`[calendarOutbox] booking ${booking.id} exceeded max attempts, giving up:`, err.message);
    } else {
      console.warn(`[calendarOutbox] attempt ${attempts} failed for booking ${booking.id}, retrying at ${nextAttemptAt.toISOString()}:`, err.message);
    }
  }
}

async function tick() {
  const res = await db.query(
    `SELECT * FROM calendar_outbox
     WHERE status = 'pending' AND next_attempt_at <= now()
     ORDER BY created_at ASC
     LIMIT 20`
  );

  for (const row of res.rows) {
    // eslint-disable-next-line no-await-in-loop
    await processOne(row);
  }
}

function start() {
  console.log(`[calendarOutbox] worker started, polling every ${config.calendarWorker.intervalMs}ms`);
  const interval = setInterval(() => {
    tick().catch((err) => console.error('[calendarOutbox] tick error:', err));
  }, config.calendarWorker.intervalMs);

  tick().catch((err) => console.error('[calendarOutbox] initial tick error:', err));
  return interval;
}

module.exports = { start, tick };
