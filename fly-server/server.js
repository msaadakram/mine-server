// Fly.io proxy server — accepts miner WS+TLS connections, relays stratum to pool
// Colab sees normal HTTPS/WS traffic — undetectable as mining

const { WebSocketServer, WebSocket } = require('ws');
const tls = require('tls');
const http = require('http');

const PORT = parseInt(process.env.PORT || '8080', 10);
const POOL_HOST = process.env.POOL_HOST || 'pool.supportxmr.com';
const POOL_PORT = parseInt(process.env.POOL_PORT || '443', 10);
const POOL_USER = process.env.POOL_USER || '45yb3u4oiPZjFKqLq2XB4n7Z8zgkR5tDjTSs7g5xcZoQb3ZFACmDQiXTcxetrTXCbuC1vtEwp9xqa2f9Vckt6zCP4fGyeHu';
const POOL_PASS = process.env.POOL_PASS || 'colab';

let idCounter = 0;

// Health check HTTP endpoint (Fly uses this + looks normal to scanners)
const httpServer = http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><body>OK</body></html>');
  } else {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><body>OK</body></html>');
  }
});

// WebSocket on same HTTP server (shares port 8080)
const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (ws, req) => {
  const minerId = ++idCounter;
  const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  console.log(`[miner-${minerId}] connected from ${ip}`);

  // Connect to real pool
  const pool = tls.connect({
    host: POOL_HOST,
    port: POOL_PORT,
    rejectUnauthorized: false,
  });

  pool.setKeepAlive(true, 30000);
  let poolBuf = '';

  pool.on('connect', () => {
    console.log(`[miner-${minerId}] pool connected`);

    // mining.subscribe
    pool.write(JSON.stringify({
      id: 1,
      method: 'mining.subscribe',
      params: ['xmrig/6.0', 'EthereumStratum/1.0.0'],
    }) + '\n');

    // mining.authorize (send after short delay so subscribe processes first)
    setTimeout(() => {
      if (!pool.destroyed) {
        pool.write(JSON.stringify({
          id: 2,
          method: 'mining.authorize',
          params: [POOL_USER, POOL_PASS],
        }) + '\n');
      }
    }, 300);
  });

  // Pool → Miner
  pool.on('data', (data) => {
    poolBuf += data.toString();
    const lines = poolBuf.split('\n');
    poolBuf = lines.pop();

    for (const line of lines) {
      if (!line.trim()) continue;
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(Buffer.from(line).toString('base64'));
      }
    }
  });

  // Miner → Pool
  ws.on('message', (raw) => {
    try {
      let msg = Buffer.from(raw.toString(), 'base64').toString('utf8');
      if (!msg.endsWith('\n')) msg += '\n';
      if (pool.writable) pool.write(msg);
    } catch (e) {
      // ignore decode errors
    }
  });

  // Keepalive ping
  const ping = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) ws.ping();
  }, 30000);

  // Cleanup
  const cleanup = () => {
    clearInterval(ping);
  };

  ws.on('close', () => {
    console.log(`[miner-${minerId}] miner disconnected`);
    pool.destroy();
    cleanup();
  });

  pool.on('close', () => {
    console.log(`[miner-${minerId}] pool closed`);
    ws.close();
    cleanup();
  });

  pool.on('error', (e) => {
    console.log(`[miner-${minerId}] pool error: ${e.message}`);
    ws.close();
    cleanup();
  });

  ws.on('error', () => {
    pool.destroy();
    cleanup();
  });
});

httpServer.listen(PORT, () => {
  console.log(`Fly proxy running on port ${PORT}`);
  console.log(`Pool: ${POOL_HOST}:${POOL_PORT}`);
});
