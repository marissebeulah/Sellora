// USB phone dialing: an Android phone plugged into the computer that runs Sellora, with
// USB debugging on. Sellora drives it with Google's adb tool: place the call, hang up,
// watch the call state, and read the phone's call log for the real talk time.
// The call audio stays on the phone (its speaker, earphones, or a headset paired to it).
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { fail } from './http.js';

const ADB_EXE = process.platform === 'win32' ? 'adb.exe' : 'adb';

function adbPath() {
  if (process.env.ADB_PATH) return process.env.ADB_PATH;
  const bundled = path.join(config.root, 'tools', 'platform-tools', ADB_EXE);
  return fs.existsSync(bundled) ? bundled : 'adb';
}

function adb(args, { serial, timeout = 8000 } = {}) {
  const full = serial ? ['-s', serial, ...args] : args;
  return new Promise((resolve, reject) => {
    execFile(adbPath(), full, { timeout, windowsHide: true, maxBuffer: 4e6 }, (err, stdout, stderr) => {
      if (err) {
        err.missing = err.code === 'ENOENT';
        err.detail = String(stderr || stdout || err.message).trim();
        return reject(err);
      }
      resolve(String(stdout));
    });
  });
}

// Only digits and a leading + ever reach the phone's shell.
function safeNumber(n) {
  if (!/^\+?\d{7,15}$/.test(String(n || ''))) fail(400, 'This number cannot be dialed.');
  return String(n);
}

export async function status() {
  if (!config.usbPhone) return { enabled: false };
  let out;
  try {
    out = await adb(['devices', '-l'], { timeout: 15000 });
  } catch (e) {
    return { enabled: true, adb: false, devices: [], ready: null, message: e.missing ? 'The adb tool is not installed on this computer.' : 'Could not talk to the adb tool: ' + e.detail };
  }
  const devices = out.split(/\r?\n/).slice(1).map((line) => line.trim()).filter(Boolean).map((line) => {
    const [serial, state] = line.split(/\s+/);
    const model = (/model:(\S+)/.exec(line)?.[1] || '').replace(/_/g, ' ');
    return { serial, state, model };
  });
  const want = process.env.USB_PHONE_SERIAL;
  const ready = devices.find((d) => d.state === 'device' && (!want || d.serial === want)) || null;
  let message = '';
  if (!ready) {
    if (devices.some((d) => d.state === 'unauthorized')) message = 'Your phone is plugged in but has not allowed this computer yet. Unlock the phone and tap Allow on the "Allow USB debugging?" prompt.';
    else if (devices.some((d) => d.state === 'offline')) message = 'Your phone is connected but offline. Unplug it and plug it back in.';
    else message = 'No phone found. Plug in your Android phone with a USB cable and turn on USB debugging.';
  }
  return { enabled: true, adb: true, devices, ready: ready ? { serial: ready.serial, model: ready.model } : null, message };
}

export async function readySerial() {
  const s = await status();
  if (!s.enabled) fail(400, 'USB phone dialing is turned off on this server.');
  if (!s.ready) fail(409, s.message);
  return s.ready.serial;
}

export async function dial(serial, number) {
  const n = safeNumber(number);
  await adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], { serial }).catch(() => {});
  let out;
  try {
    out = await adb(['shell', 'am', 'start', '-a', 'android.intent.action.CALL', '-d', 'tel:' + n], { serial });
  } catch (e) {
    fail(502, 'Your phone did not start the call: ' + e.detail);
  }
  if (/Error|Exception/i.test(out)) fail(502, 'Your phone did not start the call: ' + out.trim());
}

export async function hangup() {
  const serial = await readySerial();
  await adb(['shell', 'input', 'keyevent', 'KEYCODE_ENDCALL'], { serial });
  return { ok: true };
}

// idle | ringing (incoming) | offhook (dialing or talking). Dual-SIM phones list one state per SIM.
export async function callState() {
  const serial = await readySerial();
  const out = await adb(['shell', 'dumpsys', 'telephony.registry'], { serial });
  const states = [...out.matchAll(/mCallState=(\d)/g)].map((m) => Number(m[1]));
  const top = states.length ? Math.max(...states) : 0;
  return { state: ['idle', 'ringing', 'offhook'][top] || 'idle' };
}

// Talk time of the latest outgoing call to this number, from the phone's own call log.
// 0 means it was not answered. null means the phone would not share its call log.
export async function talkTime(number, startedAt) {
  const serial = await readySerial();
  const n = safeNumber(number);
  const since = Date.parse(startedAt) - 5 * 60e3; // allow for the phone's clock being a little off
  let out;
  try {
    out = await adb(['shell', 'content', 'query', '--uri', 'content://call_log/calls', '--projection', 'number:duration:type:date', '--where', `"date>${since}"`], { serial });
  } catch {
    return { duration_sec: null };
  }
  const tail = n.replace(/\D/g, '').slice(-10);
  const rows = out.split(/\r?\n/).filter((l) => l.startsWith('Row:')).map((l) => ({
    number: /number=([^,]*)/.exec(l)?.[1] || '',
    duration: Number(/duration=(\d+)/.exec(l)?.[1]),
    type: Number(/type=(\d+)/.exec(l)?.[1]),
    date: Number(/date=(\d+)/.exec(l)?.[1]),
  })).filter((r) => r.type === 2 && r.number.replace(/\D/g, '').slice(-10) === tail && Number.isFinite(r.duration));
  if (!rows.length) return { duration_sec: null };
  rows.sort((a, b) => b.date - a.date);
  return { duration_sec: rows[0].duration };
}

// --- Phone screen on this PC (scrcpy). Screen only: Android does not let apps capture call audio.
function scrcpyPath() {
  if (process.env.SCRCPY_PATH) return process.env.SCRCPY_PATH;
  const tools = path.join(config.root, 'tools');
  const exe = process.platform === 'win32' ? 'scrcpy.exe' : 'scrcpy';
  const dirs = fs.existsSync(tools) ? fs.readdirSync(tools).filter((d) => d.startsWith('scrcpy')).sort().reverse() : [];
  for (const d of dirs) if (fs.existsSync(path.join(tools, d, exe))) return path.join(tools, d, exe);
  return exe;
}

let screen = null;

export async function showScreen() {
  const serial = await readySerial();
  if (screen && screen.exitCode === null) return { ok: true, already: true };
  const proc = spawn(scrcpyPath(), ['-s', serial, '--window-title', 'My phone', '--stay-awake', '--no-audio'], {
    env: { ...process.env, ADB: adbPath() }, stdio: 'ignore', windowsHide: false,
  });
  screen = proc;
  const early = await new Promise((resolve) => {
    proc.once('error', (e) => resolve(e.code === 'ENOENT' ? 'The scrcpy tool is not installed on this computer. See the README, "Calling with a USB phone".' : e.message));
    proc.once('exit', (code) => resolve(code ? `The phone screen closed right away (code ${code}). Unplug the phone, plug it back in, and try again.` : null));
    setTimeout(() => resolve(null), 1500);
  });
  if (early) { screen = null; fail(502, early); }
  return { ok: true };
}

// --- Call recordings made by the phone's own dialer.
// Xiaomi (MIUI/HyperOS) saves them as "Name(09171234567)_20261216103000.mp3", the time being the
// phone's local time when the call started. Other phones: set USB_PHONE_REC_DIR to their folder.
const REC_DIRS = () => [process.env.USB_PHONE_REC_DIR, '/sdcard/MIUI/sound_recorder/call_rec'].filter(Boolean);
const REC_EXT = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', amr: 'audio/amr', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg' };
const PH_OFFSET = 8 * 3600e3; // Philippine time, no daylight saving

async function listRecordings(serial) {
  const files = [];
  for (const dir of REC_DIRS()) {
    if (!/^[\w/.\- ]+$/.test(dir)) continue; // the folder goes to the phone's shell: plain characters only
    let out;
    try { out = await adb(['shell', `ls -l '${dir}'`], { serial }); } catch { continue; }
    for (const line of out.split(/\r?\n/)) {
      const m = /^-\S*\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\d{4}-\d\d-\d\d\s+\d\d:\d\d\s+(.+)$/.exec(line.trim());
      if (m) files.push({ dir, name: m[2], size: Number(m[1]) });
    }
  }
  return files;
}

export function recordingFor(files, number, startedAt) {
  const tail = String(number).replace(/\D/g, '').slice(-10);
  const start = Date.parse(startedAt);
  const hits = files.map((f) => {
    const m = /^(.*)_(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\.(\w+)$/.exec(f.name);
    if (!m || !REC_EXT[m[8].toLowerCase()]) return null;
    if (!(m[1].match(/\d{10,}/g) || []).some((d) => d.slice(-10) === tail)) return null;
    const at = Date.UTC(+m[2], m[3] - 1, +m[4], +m[5], +m[6], +m[7]) - PH_OFFSET;
    if (at < start - 2 * 60e3 || at > Date.now() + 2 * 60e3) return null;
    return { ...f, ext: m[8].toLowerCase(), gap: Math.abs(at - start) };
  }).filter(Boolean);
  hits.sort((a, b) => a.gap - b.gap);
  return hits[0] || null;
}

// Copies this call's recording from the phone to destBase + extension. Returns the saved path, or null if
// the phone has no recording for it (yet: the dialer finishes writing the file a moment after hang-up).
export async function pullRecording(number, startedAt, destBase) {
  const serial = await readySerial();
  const first = recordingFor(await listRecordings(serial), number, startedAt);
  if (!first) return null;
  await new Promise((r) => setTimeout(r, 1000));
  const again = recordingFor(await listRecordings(serial), number, startedAt);
  if (!again || again.name !== first.name || again.size !== first.size || !again.size) return null; // still being written
  const dest = `${destBase}.${again.ext}`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    await adb(['pull', `${again.dir}/${again.name}`, dest], { serial, timeout: 60000 });
  } catch (e) {
    fail(502, 'Could not copy the recording from your phone: ' + e.detail);
  }
  return dest;
}

export const recordingMime = (file) => REC_EXT[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream';
