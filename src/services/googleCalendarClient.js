const { google } = require('googleapis');
const path = require('path');
const config = require('../config');

let calendarClient = null;

function getClient() {
  if (calendarClient) return calendarClient;

  const keyFile = path.resolve(process.cwd(), config.google.serviceAccountJson);
  const auth = new google.auth.GoogleAuth({
    keyFile,
    scopes: ['https://www.googleapis.com/auth/calendar'],
  });

  calendarClient = google.calendar({ version: 'v3', auth });
  return calendarClient;
}

async function createBookingEvent({ room, customer, booking }) {
  const calendar = getClient();

  const event = {
    summary: `${room.name} — ${customer?.name || 'Customer'}`,
    location: room.location,
    description: [
      `Room: ${room.name} (capacity ${room.capacity})`,
      `Customer: ${customer?.name || 'Unknown'} <${customer?.email || 'n/a'}>`,
      `Company: ${customer?.company || 'n/a'}`,
      booking.purpose ? `Purpose: ${booking.purpose}` : null,
      `Booking ID: ${booking.id}`,
    ].filter(Boolean).join('\n'),
    start: { dateTime: new Date(booking.start_time).toISOString() },
    end: { dateTime: new Date(booking.end_time).toISOString() },
  };

  const res = await calendar.events.insert({
    calendarId: config.google.calendarId,
    requestBody: event,
  });

  return res.data.id;
}

module.exports = { createBookingEvent };
