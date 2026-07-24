
require('dotenv').config();
const { Pool } = require('pg');

const ROOMS = [
  { name: 'Falcon',   capacity: 4,  location: '1st Floor, East Wing' },
  { name: 'Orion',    capacity: 8,  location: '2nd Floor, West Wing' },
  { name: 'Atlas',    capacity: 12, location: '2nd Floor, Conference Suite' },
  { name: 'Meridian', capacity: 6,  location: '3rd Floor, North Wing' },
  { name: 'Nimbus',   capacity: 2,  location: '3rd Floor, Phone Booth Row' },
];

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  for (const room of ROOMS) {
    const existing = await pool.query('SELECT id FROM rooms WHERE name = $1', [room.name]);
    if (existing.rowCount > 0) {
      console.log(`Room "${room.name}" already exists, skipping.`);
      continue;
    }
    await pool.query(
      'INSERT INTO rooms (name, capacity, location) VALUES ($1, $2, $3)',
      [room.name, room.capacity, room.location]
    );
    console.log(`Created room "${room.name}"`);
  }

  await pool.end();
  console.log('Room seeding complete.');
}

main().catch((err) => {
  console.error('Seeding failed:', err);
  process.exit(1);
});
