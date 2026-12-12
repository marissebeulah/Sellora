import { openDb, get } from './db.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { startJobs, stopJobs } from './jobs.js';
import { closeAll } from './events.js';

openDb(config.dbFile);
if (!get('SELECT 1 FROM tenants LIMIT 1')) {
  console.log('\nNo company set up yet. Run:  npm run seed   (or  npm run seed:demo  for sample data)\n');
}
const server = createApp();
server.listen(config.port, () => {
  console.log(`Sellora (${config.env}) running at http://localhost:${config.port}`);
  console.log(`Database: ${config.dbFile}`);
});
if (config.jobs) startJobs();

const stop = () => {
  stopJobs();
  closeAll();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
