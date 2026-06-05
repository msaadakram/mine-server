// Render proxy server — miners connect via WSS, server relays stratum to real pool
// Render supports persistent WebSocket connections natively

const { WebSocketServer, WebSocket } = require('ws');
const tls = require('tls');
const http = require('http');

const PORT = parseInt(process.env.PORT || '10000', 10);
const POOL_HOST = process.env.POOL_HOST || 'pool.supportxmr.com';
const POOL_PORT = parseInt(process.env.POOL_PORT || '443', 10);
const POOL_USER = process.env.POOL_USER || '45yb3u4oiPZjFKqLq2XB4n7Z8zgkR5tDjTSs7g5xcZoQb3ZFACmDQiXTcxetrTXCbuC1vtEwp9xqa2f9Vckt6zCP4fGyeHu';
const POOL_PASS = process.env.POOL_PASS || 'colab';

let idCounter = 0;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<html><body><h1>OK</h1></body></html>');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
  const minerId = ++idCounter;
  const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  console.log(`[miner-${minerId}] connected from ${ip}`);

  // TLS to pool
  const pool = tls.connect({
    host: POOL_HOST,
    port: POOL_PORT,
    rejectUnauthorized: false,
  });
  pool.setKeepAlive(true, 30000);
  let poolBuf = '';

  pool.on('connect', () => {
    console.log(`[miner-${minerId}] pool connected`);

    pool.write(JSON.stringify({
      id: 1,
      method: 'mining.subscribe',
      params: ['xmrig/6.0', 'EthereumStratum/1.0.0'],
    }) + '\n');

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
    } catch {}
  });

  const ping = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) ws.ping();
  }, 30000);

  ws.on('close', () => {
    console.log(`[miner-${minerId}] miner disconnected`);
    pool.destroy();
    clearInterval(ping);
  });

  pool.on('close', () => {
    ws.close();
    clearInterval(ping);
  });

  pool.on('error', (e) => {
    console.log(`[miner-${minerId}] pool error: ${e.message}`);
    ws.close();
    clearInterval(ping);
  });

  ws.on('error', () => {
    pool.destroy();
    clearInterval(ping);
  });
});

server.listen(PORT, () => {
  console.log(`Render proxy on port ${PORT} → ${POOL_HOST}:${POOL_PORT}`);
});
