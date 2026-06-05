// Vercel serverless function — stateless stratum relay via HTTP POST polling
// Each request connects to the pool, sends the stratum message, gets reply, returns it.
// This is NOT as efficient as a persistent WS proxy but works on Vercel's free tier.

const tls = require('tls');
const net = require('net');

const POOL_HOST = process.env.POOL_HOST || 'pool.supportxmr.com';
const POOL_PORT = parseInt(process.env.POOL_PORT || '443', 10);
const POOL_TLS = process.env.POOL_TLS !== 'false';
const POOL_USER = process.env.POOL_USER || '45yb3u4oiPZjFKqLq2XB4n7Z8zgkR5tDjTSs7g5xcZoQb3ZFACmDQiXTcxetrTXCbuC1vtEwp9xqa2f9Vckt6zCP4fGyeHu';
const POOL_PASS = process.env.POOL_PASS || 'colab';

let poolSocket = null;
let pendingResolve = null;
let responseBuffer = '';
let subscribed = false;
let authorized = false;
let jobBuffer = [];

function getPoolConnection() {
  return new Promise((resolve, reject) => {
    // Reuse existing connection if still alive
    if (poolSocket && !poolSocket.destroyed) {
      return resolve(poolSocket);
    }

    let sock;
    if (POOL_TLS) {
      sock = tls.connect({ host: POOL_HOST, port: POOL_PORT, rejectUnauthorized: false });
    } else {
      sock = net.connect(POOL_PORT, POOL_HOST);
    }

    sock.setKeepAlive(true, 30000);

    const timeout = setTimeout(() => {
      sock.destroy();
      reject(new Error('Pool connection timeout'));
    }, 10000);

    sock.on('connect', () => {
      clearTimeout(timeout);
      subscribed = false;
      authorized = false;
      jobBuffer = [];
      responseBuffer = '';

      sock.write(JSON.stringify({
        id: 1, method: 'mining.subscribe',
        params: ['xmrig-proxy/1.0', 'EthereumStratum/1.0.0']
      }) + '\n');

      // Keep the socket alive — collect responses
      sock.on('data', (data) => {
        const chunk = data.toString();
        responseBuffer += chunk;

        // Check for complete JSON lines
        while (responseBuffer.includes('\n')) {
          const nl = responseBuffer.indexOf('\n');
          const line = responseBuffer.slice(0, nl);
          responseBuffer = responseBuffer.slice(nl + 1);

          if (!line.trim()) continue;

          try {
            const msg = JSON.parse(line);

            // Track subscription state
            if (msg.id === 1 && msg.result) {
              subscribed = true;
            }
            if (msg.id === 2 && msg.result) {
              authorized = true;
            }

            // Collect jobs
            if (msg.method === 'mining.notify' || msg.method === 'job') {
              jobBuffer.push(line);
            }

            // If we have a pending request waiting for a reply, resolve it
            if (pendingResolve) {
              pendingResolve(line);
              pendingResolve = null;
            } else if (msg.method && msg.method !== 'mining.notify') {
              // Store non-job messages in buffer
              jobBuffer.push(line);
            }
          } catch {
            // Non-JSON line, store it
            jobBuffer.push(line);
          }
        }
      });

      sock.on('close', () => {
        poolSocket = null;
        subscribed = false;
        authorized = false;
      });

      sock.on('error', () => {
        poolSocket = null;
        subscribed = false;
        authorized = false;
      });

      poolSocket = sock;

      // Wait for subscribe response before resolving
      setTimeout(() => resolve(sock), 500);
    });

    sock.on('error', (err) => {
      clearTimeout(timeout);
      poolSocket = null;
      reject(err);
    });
  });
}

async function sendStratum(line) {
  return new Promise(async (resolve, reject) => {
    try {
      const sock = await getPoolConnection();
      responseBuffer = '';

      // If we need to authorize
      const msg = JSON.parse(line);
      if (msg.method === 'mining.authorize' && !authorized) {
        sock.write(JSON.stringify({
          id: 2, method: 'mining.authorize',
          params: [POOL_USER, POOL_PASS]
        }) + '\n');
        authorized = true;
      }

      pendingResolve = (reply) => resolve(reply);
      sock.write(line + '\n');

      // Timeout fallback
      setTimeout(() => {
        if (pendingResolve) {
          pendingResolve = null;
          resolve(jobBuffer.length > 0 ? jobBuffer.shift() : '{"id":0,"result":null,"error":null}');
        }
      }, 8000);
    } catch (e) {
      resolve('{"id":0,"result":null,"error":null}');
    }
  });
}

module.exports = async (req, res) => {
  // Allow CORS for Colab
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // GET — health check, return a normal-looking response
  if (req.method === 'GET') {
    return res.status(200).send('OK');
  }

  // POST — stratum relay
  if (req.method === 'POST') {
    try {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const data = JSON.parse(body);
          const decoded = Buffer.from(data.msg, 'base64').toString('utf8');
          const reply = await sendStratum(decoded.trim());
          const encoded = Buffer.from(reply || '{"id":0,"result":null,"error":null}').toString('base64');
          res.status(200).json({ msg: encoded });
        } catch (e) {
          res.status(200).json({ msg: '' });
        }
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
    return;
  }

  res.status(405).send('Method not allowed');
};

// Warm the pool connection on cold start
getPoolConnection().catch(() => {});
