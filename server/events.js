// Server-sent events: live notifications and "dial on my phone" requests.
import { demoId } from './demo.js';

const clients = new Map(); // key(userId) -> Set<res>
const key = (userId) => `${demoId()}|${userId}`; // demo visitors share user ids, so add their copy

// isAlive() is checked on every ping, so a stream stops once its session is signed out,
// times out, or the account is disabled.
export function subscribe(userId, req, res, isAlive = () => true) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 5000\n\n');
  const k = key(userId);
  if (!clients.has(k)) clients.set(k, new Set());
  clients.get(k).add(res);
  const drop = () => {
    clients.get(k)?.delete(res);
    if (!clients.get(k)?.size) clients.delete(k);
  };
  const ping = setInterval(() => {
    if (!isAlive()) { clearInterval(ping); drop(); return res.end(); }
    res.write(': ping\n\n');
  }, 25000);
  req.on('close', () => {
    clearInterval(ping);
    drop();
  });
}

export function emit(userId, type, data) {
  for (const res of clients.get(key(userId)) || []) {
    res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}

export function closeAll() {
  for (const set of clients.values()) for (const res of set) res.end();
  clients.clear();
}
