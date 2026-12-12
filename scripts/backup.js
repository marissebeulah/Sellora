// npm run backup            -> make an encrypted backup now (needs BACKUP_DIR and BACKUP_KEY)
import { runBackup } from './backup-lib.js';

try {
  const file = await runBackup();
  console.log('Backup written:', file);
} catch (e) {
  console.error('Backup failed:', e.message);
  process.exit(1);
}
