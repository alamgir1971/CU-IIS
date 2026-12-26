require('dotenv').config({ quiet: true });
const app = require('./src/app');
const { pool } = require('./src/db');

const port = Number(process.env.PORT || 3000);
const server = app.listen(port, (err) => {
  if (err) throw err;
  console.log(`CU IIS is running at http://localhost:${port}`);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => pool.end()));
}
