// Standalone WebSocket proxy server — run this on a VPS/always-on machine
// Vercel is serverless and doesn't support persistent WS connections.
// This is the actual proxy that stays running and handles WebSocket connections.
// Vercel hosts the HTTP fallback endpoint (api/server.js) as a backup.

const { WebSocketServer, WebSocket } = require('ws');
const tls = require('tls');
const net = require('net');
require('dotenv').config();

const LISTEN_PORT = parseInt(process.env.PORT || '8080', 10);
const POOL_HOST = process.env.POOL_HOST || 'pool.supportxmr.com';
const POOL_PORT = parseInt(process.env.POOL_PORT || '443', 10);
const POOL_TLS = process.env.POOL_TLS !== 'false';
const POOL_USER = process.env.POOL_USER || '45yb3u4oiPZjFKqLq2XB4n7Z8zgkR5tDjTSs7g5xcZoQb3ZFACmDQiXTcxetrTXCbuC1vtEwp9xqa2f9Vckt6zCP4fGyeHu';
const POOL_PASS = process.env.POOL_PASS || 'colab';
const POOL_RIGID = process.env.POOL_RIGID || 'proxy-worker';

let minerIdCounter = 0;

function createStratumConnection(minerId) {
  let sock;

  if (POOL_TLS) {
    sock = tls.connect({ host: POOL_HOST, port: POOL_PORT, rejectUnauthorized: false });
  } else {
    sock = net.connect(POOL_PORT, POOL_HOST);
  }

  sock.setKeepAlive(true, 30000);

  sock.on('connect', () => {
    console.log(`[miner-${minerId}] Connected to pool ${POOL_HOST}:${POOL_PORT}`);
    sock.write(JSON.stringify({
      id: 1, method: 'mining.subscribe',
      params: ['xmrig-proxy/1.0', 'EthereumStratum/1.0.0']
    }) + '\n');

    setTimeout(() => {
      sock.write(JSON.stringify({
        id: 2, method: 'mining.authorize',
        params: [POOL_USER, POOL_PASS, POOL_RIGID]
      }) + '\n');
    }, 500);
  });

  return sock;
}

function handleMiner(ws, minerId) {
  console.log(`[miner-${minerId}] Miner connected`);

  const pool = createStratumConnection(minerId);
  let buf = '';

  pool.on('data', data => {
    buf += data.toString();
    const lines = buf.split('\n');
    buf = lines.pop();

    for (const line of lines) {
      if (!line.trim()) continue;
      const encoded = Buffer.from(line).toString('base64');
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(encoded);
      }
    }
  });

  ws.on('message', raw => {
    try {
      let msg = Buffer.from(raw.toString(), 'base64').toString('utf8');
      if (!msg.endsWith('\n')) msg += '\n';
      if (pool.writable) pool.write(msg);
    } catch {}
  });

  ws.on('close', () => {
    console.log(`[miner-${minerId}] Miner disconnected`);
    pool.destroy();
  });

  pool.on('close', () => ws.close());
  pool.on('error', e => { console.log(`[miner-${minerId}] Pool error: ${e.message}`); ws.close(); });
  ws.on('error', e => { console.log(`[miner-${minerId}] WS error: ${e.message}`); pool.destroy(); });
}

const wss = new WebSocketServer({ port: LISTEN_PORT });
wss.on('connection', ws => handleMiner(ws, ++minerIdCounter));
console.log(`Proxy running on ws://0.0.0.0:${LISTEN_PORT} → ${POOL_HOST}:${POOL_PORT}`);
