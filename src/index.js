const express = require('express');
const path = require('path');
const config = require('./config');

const customersRouter = require('./routes/customers');
const roomsRouter = require('./routes/rooms');
const bookingsRouter = require('./routes/bookings');

const calendarOutboxWorker = require('./workers/calendarOutboxWorker');
const crmCacheRefresher = require('./workers/crmCacheRefresher');

const app = express();
app.use(express.json());

app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/health', (req, res) => res.json({ ok: true }));

app.use('/customers', customersRouter);
app.use('/rooms', roomsRouter);
app.use('/bookings', bookingsRouter);

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(config.port, () => {
  console.log(`Meeting Room Booking Service listening on :${config.port}`);
  calendarOutboxWorker.start();
  crmCacheRefresher.start();
});
