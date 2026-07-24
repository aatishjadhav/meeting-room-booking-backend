require('dotenv').config();
const { getAccessToken } = require('../src/services/zohoClient');
const axios = require('axios');

const CONTACTS = [
  { First_Name: 'Aditi',  Last_Name: 'Rao',      Email: 'aditi.rao@example.com',     Account_Name: 'Nimbus Retail' },
  { First_Name: 'Rohan',  Last_Name: 'Mehta',     Email: 'rohan.mehta@example.com',    Account_Name: 'Vertex Labs' },
  { First_Name: 'Sara',   Last_Name: 'Khan',      Email: 'sara.khan@example.com',      Account_Name: 'BlueOrbit Inc' },
  { First_Name: 'Daniel', Last_Name: 'Fernandes', Email: 'daniel.fernandes@example.com', Account_Name: 'Fernwood Co' },
  { First_Name: 'Priya',  Last_Name: 'Nair',      Email: 'priya.nair@example.com',     Account_Name: 'Nair & Partners' },
];

async function main() {
  const token = await getAccessToken();
  const res = await axios.post(
    `${process.env.ZOHO_API_BASE}/crm/v3/Contacts`,
    { data: CONTACTS },
    { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
  );
  console.log(JSON.stringify(res.data, null, 2));
}

main().catch((err) => {
  console.error('Failed to create contacts:', err.response?.data || err.message);
  process.exit(1);
});
