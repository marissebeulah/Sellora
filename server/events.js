// Server-sent events: live notifications and "dial on my phone" requests.
const clients = new Map(); // userId -> Set<res>

export function subscribe(userId, req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 5000\n\n');
  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId).add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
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
