// Server-sent events: live notifications and "dial on my phone" requests.
const clients = new Map(); // userId -> Set<res>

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
  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId).add(res);
  const ping = setInterval(() => {
    if (!isAlive()) { clearInterval(ping); clients.get(userId)?.delete(res); return res.end(); }
    res.write(': ping\n\n');
  }, 25000);
  req.on('close', () => {
    clearInterval(ping);
    clients.get(userId)?.delete(res);
  });
}

export function emit(userId, type, data) {
  for (const res of clients.get(userId) || []) {
    res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}

export function closeAll() {
  for (const set of clients.values()) for (const res of set) res.end();
  clients.clear();
}
