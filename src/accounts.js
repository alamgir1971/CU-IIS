const { q } = require('./db');
const { hashPassword, temporaryPassword } = require('./auth');

const LOGIN_ID = /^[A-Za-z0-9-]{3,20}$/;

async function createUser(conn, loginId, role) {
  const password = temporaryPassword();
  const r = await q('INSERT INTO users (login_id, password_hash, role) VALUES (?,?,?)', [loginId, await hashPassword(password), role], conn);
  return { id: r.insertId, password };
}

module.exports = { LOGIN_ID, createUser };
