import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO } from './demo.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env.SELLORA_ENV || 'dev'; // dev | test | live — each has its own database

export const config = {
  env,
  root,
  port: Number(process.env.PORT || 3000),
  dataDir: process.env.DATA_DIR || path.join(root, 'data'),
  get dbFile() {
    return process.env.DB_FILE || path.join(this.dataDir, `sellora-${env}.db`);
  },
  get uploadDir() {
    return path.join(this.dataDir, `uploads-${env}`);
  },
  backupDir: process.env.BACKUP_DIR || '',
  backupKey: process.env.BACKUP_KEY || '',
  // Two-factor login for Owner and Admin is enforced on live; offered (not forced) elsewhere.
  require2fa: process.env.REQUIRE_2FA ? process.env.REQUIRE_2FA === '1' : env === 'live',
  rebphilApiUrl: process.env.REBPHIL_API_URL || '',
  rebphilApiKey: process.env.REBPHIL_API_KEY || '',
  // The online demo never sends anything out, dials, or runs background jobs.
  jobs: !DEMO && process.env.SELLORA_JOBS !== '0',
  // Dial through an Android phone plugged into this computer (adb). Off on live unless USB_PHONE=1,
  // because every signed-in agent on this server would share that one phone.
  usbPhone: !DEMO && (process.env.USB_PHONE ? process.env.USB_PHONE === '1' : env !== 'live'),
};
