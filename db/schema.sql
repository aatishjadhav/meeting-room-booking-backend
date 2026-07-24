

CREATE EXTENSION IF NOT EXISTS pgcrypto;   
CREATE EXTENSION IF NOT EXISTS btree_gist; 

CREATE TABLE IF NOT EXISTS rooms (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  capacity    integer NOT NULL,
  location    text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);


CREATE TABLE IF NOT EXISTS bookings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id            uuid NOT NULL REFERENCES rooms(id),
  customer_id        text NOT NULL,
  start_time         timestamptz NOT NULL,
  end_time           timestamptz NOT NULL,
  purpose            text,
  status             text NOT NULL DEFAULT 'confirmed'
                       CHECK (status IN ('confirmed', 'cancelled')),
  idempotency_key    text UNIQUE,
  calendar_event_id  text,
  calendar_status    text NOT NULL DEFAULT 'pending'
                       CHECK (calendar_status IN ('pending', 'synced', 'failed')),
  created_at         timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT valid_range CHECK (end_time > start_time),

  CONSTRAINT no_overlap EXCLUDE USING gist (
    room_id WITH =,
    tstzrange(start_time, end_time, '[)') WITH &&
  ) WHERE (status = 'confirmed')
);

CREATE INDEX IF NOT EXISTS idx_bookings_room_time ON bookings (room_id, start_time, end_time);
CREATE INDEX IF NOT EXISTS idx_bookings_customer   ON bookings (customer_id);
CREATE INDEX IF NOT EXISTS idx_bookings_daterange  ON bookings (start_time, end_time);

CREATE TABLE IF NOT EXISTS calendar_outbox (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id       uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  status           text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'done', 'failed')),
  attempts         integer NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz NOT NULL DEFAULT now(),
  last_error       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_outbox_ready ON calendar_outbox (status, next_attempt_at);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key           text PRIMARY KEY,
  request_hash  text NOT NULL,
  status_code   integer,
  response_body jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_cache (
  id          integer PRIMARY KEY DEFAULT 1,
  data        jsonb NOT NULL,
  fetched_at  timestamptz NOT NULL,
  CONSTRAINT single_row CHECK (id = 1)
);
