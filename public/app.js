const state = {
  selectedCustomer: null,
  selectedRoomId: null,
};

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || res.statusText), { status: res.status, body });
  return body;
}

document.getElementById('searchBtn').addEventListener('click', async () => {
  const term = document.getElementById('customerSearch').value;
  const { data } = await api(`/customers?search=${encodeURIComponent(term)}`);
  const list = document.getElementById('customerResults');
  list.innerHTML = '';
  data.forEach((c) => {
    const li = document.createElement('li');
    li.textContent = `${c.name} <${c.email}> — ${c.company || 'n/a'}`;
    li.style.cursor = 'pointer';
    li.addEventListener('click', () => {
      state.selectedCustomer = c;
      document.getElementById('selectedCustomer').textContent = `${c.name} (${c.id})`;
    });
    list.appendChild(li);
  });
});

async function loadRooms() {
  const { data } = await api('/rooms');
  const select = document.getElementById('roomSelect');
  select.innerHTML = '';
  data.forEach((r) => {
    const opt = document.createElement('option');
    opt.value = r.id;
    opt.textContent = `${r.name} (cap ${r.capacity}, ${r.location})`;
    select.appendChild(opt);
  });
  if (data.length) state.selectedRoomId = data[0].id;
  select.addEventListener('change', (e) => { state.selectedRoomId = e.target.value; });
}
loadRooms();

document.getElementById('checkAvailabilityBtn').addEventListener('click', async () => {
  const date = document.getElementById('dateInput').value;
  const roomId = document.getElementById('roomSelect').value;
  if (!date || !roomId) return alert('Pick a room and date first');

  const result = await api(`/rooms/${roomId}/availability?date=${date}`);
  const el = document.getElementById('availability');
  el.innerHTML = `
    <p><strong>Busy:</strong> ${result.busy.map((b) => `${b.start} → ${b.end}`).join(', ') || 'none'}</p>
    <p><strong>Free:</strong> ${result.free.map((f) => `${f.start} → ${f.end}`).join(', ') || 'none'}</p>
  `;
});

document.getElementById('bookBtn').addEventListener('click', async () => {
  const date = document.getElementById('dateInput').value;
  const startTime = document.getElementById('startTime').value;
  const endTime = document.getElementById('endTime').value;
  const purpose = document.getElementById('purpose').value;
  const roomId = document.getElementById('roomSelect').value;
  const resultEl = document.getElementById('bookResult');

  if (!state.selectedCustomer) return (resultEl.textContent = 'Select a customer first.');
  if (!date || !startTime || !endTime) return (resultEl.textContent = 'Fill in date, start, end.');

  const start = new Date(`${date}T${startTime}:00Z`).toISOString();
  const end = new Date(`${date}T${endTime}:00Z`).toISOString();

  if (!window.__idemKey) window.__idemKey = crypto.randomUUID();

  try {
    const { data } = await api('/bookings', {
      method: 'POST',
      headers: { 'Idempotency-Key': window.__idemKey },
      body: JSON.stringify({ customerId: state.selectedCustomer.id, roomId, start, end, purpose }),
    });
    resultEl.textContent = `Booked! id=${data.id}, calendar_status=${data.calendar_status}`;
    window.__idemKey = null; // reset for the next distinct booking attempt
    loadBookings();
  } catch (err) {
    resultEl.textContent = `Error: ${err.message}`;
  }
});

async function loadBookings() {
  const { data } = await api('/bookings');
  const list = document.getElementById('bookingsList');
  list.innerHTML = '';
  data.forEach((b) => {
    const li = document.createElement('li');
    li.textContent = `${b.room.name}: ${b.startTime} → ${b.endTime} — ${b.customer.name} (${b.purpose || ''}) [calendar: ${b.calendarStatus}]`;
    list.appendChild(li);
  });
}
document.getElementById('refreshBookingsBtn').addEventListener('click', loadBookings);
loadBookings();
