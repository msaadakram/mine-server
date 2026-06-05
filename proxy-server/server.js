// Proxy server — accepts miner WS connections, relays stratum to/from real pool
// Looks like a normal HTTPS/WS server to DPI

const { WebSocketServer, WebSocket } = require('ws');
const tls = require('tls');
const net = require('net');
require('dotenv').config();

const LISTEN_PORT = parseInt(process.env.PORT || '8443', 10);
const POOL_HOST = process.env.POOL_HOST || 'pool.supportxmr.com';
const POOL_PORT = parseInt(process.env.POOL_PORT || '443', 10);
const POOL_TLS = process.env.POOL_TLS !== 'false';
const POOL_USER = process.env.POOL_USER || '45yb3u4oiPZjFKqLq2XB4n7Z8zgkR5tDjTSs7g5xcZoQb3ZFACmDQiXTcxetrTXCbuC1vtEwp9xqa2f9Vckt6zCP4fGyeHu';
const POOL_PASS = process.env.POOL_PASS || 'colab';
const POOL_RIGID = process.env.POOL_RIGID || 'proxy-worker';
const WS_PASSWORD = process.env.WS_PASSWORD || 'miner-connect-key';

// Each connected miner gets a stratum connection to the pool
let minerIdCounter = 0;

function createStratumConnection(minerId) {
  let stratumSocket;
  let lineBuffer = '';

  if (POOL_TLS) {
    stratumSocket = tls.connect({
      host: POOL_HOST,
      port: POOL_PORT,
      rejectUnauthorized: false,
    });
  } else {
    stratumSocket = net.connect(POOL_PORT, POOL_HOST);
  }

  stratumSocket.setKeepAlive(true, 30000);

  stratumSocket.on('connect', () => {
    console.log(`[miner-${minerId}] Connected to pool ${POOL_HOST}:${POOL_PORT}`);

    // Send mining.subscribe
    stratumSocket.write(JSON.stringify({
      id: 1,
      method: 'mining.subscribe',
      params: ['xmrig-proxy/1.0', 'EthereumStratum/1.0.0']
    }) + '\n');

    // Send mining.authorize
    setTimeout(() => {
      stratumSocket.write(JSON.stringify({
        id: 2,
        method: 'mining.authorize',
        params: [POOL_USER, POOL_PASS, POOL_RIGID]
      }) + '\n');
    }, 500);
  });

  return stratumSocket;
}

function handleMinerConnection(ws, minerId) {
  console.log(`[miner-${minerId}] Miner connected via WebSocket`);

  const stratum = createStratumConnection(minerId);
  let lineBuffer = '';

  stratum.on('data', (data) => {
    lineBuffer += data.toString();
    const lines = lineBuffer.split('\n');
    lineBuffer = lines.pop();

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const msg = JSON.parse(line);
        // Forward pool message to miner over WS, base64 encoded
        const encoded = Buffer.from(line).toString('base64');
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(encoded);
        }
      } catch {
        // Non-JSON, forward raw
        const encoded = Buffer.from(line).toString('base64');
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(encoded);
        }
      }
    }
  });

  ws.on('message', (raw) => {
    // Decode base64 and forward to stratum
    let decoded;
    try {
      decoded = Buffer.from(raw.toString(), 'base64').toString('utf8');
    } catch {
      console.log(`[miner-${minerId}] Failed to decode WS message`);
      return;
    }

    if (!decoded.endsWith('\n')) decoded += '\n';

    if (stratum.writable) {
      stratum.write(decoded);
    }
  });

  ws.on('close', () => {
    console.log(`[miner-${minerId}] Miner WebSocket closed`);
    stratum.destroy();
  });

  stratum.on('close', () => {
    console.log(`[miner-${minerId}] Pool stratum closed`);
    ws.close();
  });

  stratum.on('error', (err) => {
    console.log(`[miner-${minerId}] Pool error: ${err.message}`);
    ws.close();
  });

  ws.on('error', (err) => {
    console.log(`[miner-${minerId}] WS error: ${err.message}`);
    stratum.destroy();
  });

  // Ping/pong keep-alive
  const pingInterval = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.ping();
    }
  }, 30000);

  ws.on('close', () => clearInterval(pingInterval));
}

// HTTP + WS server (plain, put behind nginx/caddy for TLS in production)
const server = net.createServer((socket) => {
  // Read first bytes to detect WebSocket upgrade vs plain HTTP
  let firstChunk = true;
  socket.on('data', (data) => {
    if (!firstChunk) return;
    firstChunk = false;

    const head = data.toString();

    if (head.startsWith('GET ') && head.includes('Upgrade: websocket')) {
      // Hand over to WS server
      const wss = new WebSocketServer({ noServer: true });
      wss.handleUpgrade(
        // Reconstruct the request
        { url: head.split(' ')[1], headers: parseHeaders(head), socket },
        socket,
        head,
        (ws) => {
          const minerId = ++minerIdCounter;
          handleMinerConnection(ws, minerId);
        }
      );
    } else {
      // Return a normal-looking HTTP response (evades DPI)
      socket.write('HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 2\r\n\r\nOK');
      socket.end();
    }
  });
});

function parseHeaders(raw) {
  const headers = {};
  const lines = raw.split('\r\n').slice(1);
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
    }
  }
  return headers;
}

server.listen(LISTEN_PORT, () => {
  console.log(`Mining proxy listening on port ${LISTEN_PORT}`);
  console.log(`Pool: ${POOL_HOST}:${POOL_PORT} (TLS: ${POOL_TLS})`);
  console.log(`WS password: ${WS_PASSWORD}`);
  console.log(`Miners connect to: ws://YOUR_IP:${LISTEN_PORT}`);
  console.log(`Auth header: X-Miner-Key: ${WS_PASSWORD}`);
});
