require('dotenv').config({ quiet: true });
const mysql = require('mysql2/promise');

const host = process.env.DB_HOST || '127.0.0.1';
const local = ['127.0.0.1', 'localhost', '::1'].includes(host);
const config = {
  host,
  // MySQL 8 sends its public key at sign-in. That is safe without TLS only on the same machine.
  allowPublicKeyRetrieval: local,
  ...(process.env.DB_SSL === '1' && { ssl: {} }),
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME || 'cu_iis',
  charset: 'utf8mb4',
  decimalNumbers: true,
  dateStrings: true,
};
const pool = mysql.createPool({ ...config, connectionLimit: 10 });

// Every helper takes an optional connection so it can run inside a transaction.
const q = async (sql, params = [], conn = pool) => (await conn.query(sql, params))[0];
const one = async (sql, params, conn) => (await q(sql, params, conn))[0];

async function tx(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

const notify = (userId, message, link, conn) =>
  q('INSERT INTO notifications (user_id, message, link) VALUES (?,?,?)', [userId, message.slice(0, 300), link], conn);

// Tells everyone who handles this kind of work: the examination office, or the office of one hall.
async function notifyOffice(office, hallId, message, link, conn) {
  const people = await q(
    'SELECT u.id FROM officers o JOIN users u ON u.id = o.user_id WHERE u.active AND o.office = ? AND o.hall_id <=> ?', [office, hallId], conn);
  for (const p of people) await notify(p.id, message, link, conn);
}

const audit = (userId, action, conn) =>
  q('INSERT INTO audit_log (user_id, action) VALUES (?,?)', [userId, action.slice(0, 300)], conn);

module.exports = { config, pool, q, one, tx, notify, notifyOffice, audit };
