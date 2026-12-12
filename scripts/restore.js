// npm run restore -- <backup.db.enc> --test          -> monthly restore test (does not touch live data)
// npm run restore -- <backup.db.enc> --to <file.db>   -> decrypt a backup into a new database file
import fs from 'node:fs';
import { decryptFile, testRestore } from './backup-lib.js';
import { config } from '../server/config.js';

const [file, ...rest] = process.argv.slice(2);
if (!file || !fs.existsSync(file)) {
  console.error('Usage: npm run restore -- <backup.db.enc> (--test | --to <new-file.db>)');
  process.exit(1);
}
try {
  if (rest.includes('--test')) {
    const r = testRestore(file);
    console.log('Integrity:', r.integrity);
    console.table(r.counts);
    if (r.integrity !== 'ok') process.exit(2);
  } else {
    const i = rest.indexOf('--to');
    const dest = i >= 0 ? rest[i + 1] : null;
    if (!dest) throw new Error('Give --to <new-file.db>. Stop the server and point DB_FILE at it to switch over.');
    if (fs.existsSync(dest)) throw new Error(`${dest} already exists. Choose a new file name.`);
    if (dest === config.dbFile) throw new Error('Refusing to overwrite the live database.');
    decryptFile(file, dest, config.backupKey);
    console.log('Restored to', dest);
  }
} catch (e) {
  console.error('Restore failed:', e.message);
  process.exit(1);
}
