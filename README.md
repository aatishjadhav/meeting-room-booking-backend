# Meeting Room Booking Service

Backend service for booking meeting rooms for customers managed in Zoho CRM,
with every confirmed booking mirrored to a shared Google Calendar.

Stack: **Node.js / Express / PostgreSQL**. No auth (per spec — endpoints are open).

---

## 1. Quick start

```bash
npm install
cp .env.example .env        # then fill in the values (see sections 2 & 3 below)
npm run migrate             # creates tables + the concurrency-safe constraint
npm run seed                # creates 5 rooms
npm start                   # http://localhost:3000
```

Requires a local/reachable PostgreSQL 13+ (needs the `btree_gist` extension,
which `npm run migrate` enables automatically — the DB role just needs
`CREATE EXTENSION` privilege, true by default for the `postgres` superuser).

Create 5 CRM contacts either by hand in the Zoho CRM UI, or run:
```bash
node db/seed_zoho_contacts.js
```

---

## 2. Zoho CRM setup

1. Go to the [Zoho API Console](https://api-console.zoho.com/) → **Add Client** → **Self Client**.
2. Under **Generate Code**, request scope `ZohoCRM.modules.contacts.READ,ZohoCRM.modules.contacts.CREATE`
   (CREATE only needed if you use `seed_zoho_contacts.js`), set duration, generate the code.
3. Exchange that grant code once for a **refresh token** (self clients don't do a
   browser redirect — this curl does the one-time exchange):
   ```bash
   curl -X POST https://accounts.zoho.com/oauth/v2/token \
     -d "grant_type=authorization_code" \
     -d "client_id=YOUR_CLIENT_ID" \
     -d "client_secret=YOUR_CLIENT_SECRET" \
     -d "code=THE_GRANT_CODE"
   ```
   The response's `refresh_token` is long-lived — put it in `.env` as `ZOHO_REFRESH_TOKEN`.
   The app exchanges it for short-lived access tokens itself at runtime
   (`src/services/zohoClient.js`), so you never touch this again.
4. If your Zoho account is on a non-`.com` data center (India/EU/Australia/Japan),
   update `ZOHO_ACCOUNTS_BASE` / `ZOHO_API_BASE` accordingly (e.g. `.in` → `https://accounts.zoho.in`, `https://www.zohoapis.in`).
5. **Confirm one authenticated call before coding** (the assessment asks for this):
   ```bash
   node -e "require('dotenv').config(); require('./src/services/zohoClient').fetchAllContacts().then(c=>console.log(c.length, 'contacts')).catch(e=>console.error(e.response?.data||e.message))"
   ```

## 3. Google Calendar setup

1. In [Google Cloud Console](https://console.cloud.google.com/), create/select a project, enable the **Google Calendar API**.
2. Create a **Service Account** (IAM & Admin → Service Accounts), then a JSON key for it — download it and save as `google-service-account.json` in the project root (path is configurable via `GOOGLE_SERVICE_ACCOUNT_JSON`).
3. In Google Calendar (as the human account that owns the shared calendar), go to
   **Settings → [your calendar] → Share with specific people**, add the service
   account's `client_email` (from the JSON), grant **"Make changes to events"**.
4. Copy that calendar's **Calendar ID** (Settings → Integrate calendar) into `.env` as `GOOGLE_CALENDAR_ID`.
5. Confirm one authenticated call:
   ```bash
   node -e "require('dotenv').config(); require('./src/services/googleCalendarClient').createBookingEvent({room:{name:'Test',location:'x'},customer:{name:'Test'},booking:{id:'x',start_time:new Date(),end_time:new Date(Date.now()+3600000)}}).then(id=>console.log('created',id))"
   ```

---

## 4. API

| Method | Path | Notes |
|---|---|---|
| GET | `/customers?search=` | From Zoho CRM cache, search by name/email |
| GET | `/rooms` | All rooms |
| GET | `/rooms/:id/availability?date=YYYY-MM-DD` | `{ busy: [...], free: [...] }` within business hours |
| POST | `/bookings` | `{ customerId, roomId, start, end, purpose }`. Send an `Idempotency-Key` header to make retries safe (auto-derived from body if omitted). |
| GET | `/bookings?from=&to=&roomId=&customerId=` | Enriched with CRM customer details |

---

## 5. The failure-handling design (this was the core of the assessment)

### 5.1 Overlap safety under real concurrency

**Decision: a Postgres `EXCLUDE USING gist` constraint, not an application-level lock.**

```sql
CONSTRAINT no_overlap EXCLUDE USING gist (
  room_id WITH =,
  tstzrange(start_time, end_time, '[)') WITH &&
) WHERE (status = 'confirmed')
```

I considered three approaches:

- **App-level mutex / in-memory lock per room** — only protects a single Node
  process. The moment you run two instances behind a load balancer (which is
  the realistic production shape), it stops working.
- **`SELECT ... FOR UPDATE` then check-then-insert** — has a fundamental gap:
  a row lock only exists for rows that already exist. A brand-new range that
  doesn't overlap any *existing* row can't be locked against another
  brand-new, equally non-overlapping-yet-conflicting-with-each-other insert
  arriving in the same instant. You'd need to lock the whole table or a
  synthetic "room calendar" row, which serializes all bookings for a room
  even when they don't conflict.
- **DB exclusion constraint (chosen)** — Postgres enforces this using a GiST
  index at `INSERT`/`UPDATE` time, inside the same transaction, atomically.
  Two transactions racing to insert overlapping ranges for the same room
  will have exactly one succeed; the other gets a `23P01
  exclusion_violation` error, which the API translates to `409 Conflict`.
  This holds regardless of how many app instances are running, because the
  guarantee lives in the database, not in application memory.

I verified this empirically (not just in theory) by firing two real
concurrent transactions at the same room/slot from two separate DB
connections — one succeeds, one fails with `23P01`, every time.

### 5.2 Google Calendar unreachable at booking time

**Decision: transactional outbox pattern.**

`POST /bookings` does two things in one DB transaction: insert the booking
row, and insert a row into `calendar_outbox` (`status='pending'`). The HTTP
response is `201` as soon as that transaction commits — the booking's
success is never conditional on Google being reachable.

Immediately after, the API makes **one best-effort attempt** to sync to
Calendar synchronously (bounded to a few seconds) so the common case feels
instant. If that fails or times out, nothing is lost: the booking stands,
`calendar_status` is `pending`, and a background worker
(`src/workers/calendarOutboxWorker.js`) polls `calendar_outbox` every
`CALENDAR_WORKER_INTERVAL_MS` (default 15s) and retries with exponential
backoff (capped, up to `CALENDAR_MAX_ATTEMPTS`). On success it stamps the
booking with the real `calendar_event_id` and flips `calendar_status` to
`synced`; if it's still failing after the attempt cap, it's marked `failed`
so it's visible (and could be alerted on / manually retried) rather than
silently stuck.

I tested this by pointing the calendar client at deliberately broken
credentials — bookings still succeeded (`201`), and the log/DB showed the
worker retrying every ~15–40s with growing backoff, never dropping the
booking.

### 5.3 Duplicate submission (double-click / retry)

**Decision: idempotency key stored server-side, checked before any work.**

The client should send an `Idempotency-Key` header (e.g. a UUID generated
once when the user clicks "Book", reused if the request is retried). If it's
absent, the API derives one by hashing the request body, so an accidental
literal double-submit (same customer/room/time/purpose fired twice) is still
deduplicated without any frontend change.

Flow:
1. Look up the key in `idempotency_keys`. A hit replays the **exact stored
   response** (same status code, same body) instead of redoing any work —
   this is what makes a retry return the *same* booking rather than erroring
   or creating a second one.
2. If it's a miss, process normally, then persist the response under that
   key.
3. The key is also a `UNIQUE` column on `bookings` itself as defense in
   depth: if two requests with the same key somehow both reach the `INSERT`
   (a narrow race the idempotency-table read doesn't fully close), the
   loser hits a `23505 unique_violation` and simply re-reads the winner's
   row instead of erroring.

Because the booking and its outbox row are inserted together and the
calendar sync is driven off that single outbox row, "one booking" also
implies "one calendar event" — there's no separate path that could double-fire
the Calendar API for the same booking.

I verified this with a real duplicate `POST` (identical `Idempotency-Key`
and body): both requests returned `201` with the same booking `id`, and only
one row existed in the database afterward.

### 5.4 CRM rate-limited (429)

**Decision: DB-backed cache, serve-stale-on-error, backoff that respects `Retry-After`.**

- `crm_cache` is a single-row table (not just an in-process variable), so it
  survives restarts and is shared if you scale to multiple instances —
  they're not each independently rate-limited by Zoho.
- Fetching from Zoho paginates properly via `info.more_records` (not a
  hardcoded page count) and wraps each page request in `retryWithBackoff`
  (`src/utils/retry.js`), which reads the `Retry-After` header on a 429 and
  waits exactly that long (falling back to exponential backoff + jitter if
  the header's absent).
- Critically, if a refresh ultimately fails (retries exhausted), the error
  is swallowed at the `crmCache.getContacts()` level and the **existing
  cached data is returned instead** — `GET /customers` degrades to "slightly
  stale" rather than "down." A background timer
  (`src/workers/crmCacheRefresher.js`) also keeps proactively refreshing the
  cache before its TTL expires, so this path is rarely even hit by a live
  request.
- Concurrent callers that all see an expired cache at once are coalesced
  into a single in-flight Zoho fetch (`refreshInFlight` in `crmCache.js`)
  rather than each firing their own request and making the rate limit
  worse.

I verified the degrade-gracefully behavior directly: pointed the app at
invalid Zoho credentials (every call fails) and confirmed the server stays
up, `/customers` returns `200` with cached/empty data rather than erroring,
and nothing crashes.

---

## 6. Notes / things I'd do differently with more time

- Customer validation on `POST /bookings` checks the cache first, then falls
  back to a live Zoho lookup by ID on a cache miss (handles a contact
  created seconds ago, before the next cache refresh) — but that live
  lookup is itself a single call with retries, not wrapped in the same
  "always succeed" guarantee as the read path. Worth hardening further.
  behavior).
- Availability assumes a single fixed business-hours window
  (`BUSINESS_HOUR_START/END` in `.env`) applied uniformly; a real product
  would want per-room or per-day hours.
- No auth, per the assessment's instructions — obviously not
  production-appropriate as-is.
- The optional frontend in `public/` is intentionally unstyled, per the
  assessment's "no styling expected."

---

## 7. Project layout

```
db/
  schema.sql              -- tables, EXCLUDE constraint, indexes
  migrate.js               -- applies schema.sql
  seed.js                  -- 5 rooms
  seed_zoho_contacts.js    -- optional: creates 5 Zoho contacts via API
src/
  config.js
  db.js                    -- pg pool + withTransaction helper
  index.js                 -- express app, mounts routes + starts workers
  routes/
    customers.js
    rooms.js
    bookings.js
  services/
    zohoClient.js          -- OAuth token refresh, paginated contact fetch
    crmCache.js             -- DB-backed cache, stale-on-error, dedup refresh
    googleCalendarClient.js -- service-account auth, event creation
  workers/
    calendarOutboxWorker.js -- drains calendar_outbox with backoff
    crmCacheRefresher.js    -- proactive cache warming
  utils/
    retry.js                -- exponential backoff, Retry-After aware
    asyncHandler.js
public/
  index.html, app.js        -- optional bonus frontend
```
