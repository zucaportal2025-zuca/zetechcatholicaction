const axios = require('axios');
const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'zuca_super_secret_key';
const PORT = process.env.PORT || 5000;
const BASE = `http://localhost:${PORT}`;

async function callApi(method, path, body, identity) {
  const u = identity?.user;
  if (!u?.id) return { ok: false, status: 0, data: { error: 'no_user' } };

  // authenticate() trusts the token → it MUST carry role + specialRole
  const token = jwt.sign(
    { userId: u.id, role: u.role || null, specialRole: u.specialRole || null },
    JWT_SECRET,
    { expiresIn: '5m' }
  );

  try {
    const res = await axios({
      method,
      url: BASE + path,
      data: body,
      headers: { Authorization: `Bearer ${token}` },
      timeout: 20000,
      validateStatus: () => true, // don't throw on 4xx/5xx; we read them
    });
    return { ok: res.status >= 200 && res.status < 300, status: res.status, data: res.data };
  } catch (err) {
    return { ok: false, status: 0, data: { error: err.message } };
  }
}

module.exports = { callApi };