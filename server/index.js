import { openDb, get, all, run, handle } from './db.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { startJobs, stopJobs } from './jobs.js';
import { closeAll } from './events.js';
import { DEMO, takeSnapshot } from './demo.js';
import { getSettings, saveSettings } from './settings.js';

openDb(config.dbFile);
if (!get('SELECT 1 FROM tenants LIMIT 1')) {
  console.log('\nNo company set up yet. Run:  npm run seed   (or  npm run seed:demo  for sample data)\n');
}
if (DEMO) {
  // Visitors come from every time zone, so the dialer stays open; and sample numbers move
  // to the never-assigned 0917-000 block so they cannot belong to a real person.
  for (const { id } of all('SELECT id FROM tenants')) {
    saveSettings(id, { ...getSettings(id), calling_hours: { start: '00:00', end: '23:59', days: [0, 1, 2, 3, 4, 5, 6] } });
  }
  for (const [table, column] of [['leads', 'mobile'], ['contacts', 'mobile'], ['calls', 'number']]) {
    run(`UPDATE ${table} SET ${column}='+63917000' || printf('%04d', (CAST(substr(${column}, 7) AS INTEGER) / 1373) % 9000 + 1000) WHERE ${column} LIKE '+639%'`);
  }
  takeSnapshot(handle());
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
