#!/usr/bin/env python3
"""
Colab-side bridge: xmrig talks stratum locally to this script,
which forwards everything over a WebSocket (base64-encoded) to the proxy server.

Looks like normal HTTPS/WS traffic on the wire — evades stratum DPI.

Usage on Colab:
  python3 bridge.py --proxy wss://YOUR_PROXY_IP:8443 --local-port 3333
"""

import asyncio
import base64
import json
import socket
import struct
import sys
import os

# Auto-install websockets if needed
try:
    import websockets
except ImportError:
    import subprocess
    subprocess.check_call([sys.executable, "-m", "pip", "install", "websockets", "-q"])
    import websockets


class MiningBridge:
    def __init__(self, proxy_url, local_host="127.0.0.1", local_port=3333):
        self.proxy_url = proxy_url
        self.local_host = local_host
        self.local_port = local_port
        self.ws = None
        self.xmrig_reader = None
        self.xmrig_writer = None

    async def connect_ws(self):
        """Connect to the proxy server via WebSocket with retry."""
        print(f"[bridge] Connecting to proxy: {self.proxy_url}")
        while True:
            try:
                extra_headers = {
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                    "Origin": "https://colab.research.google.com",
                }
                self.ws = await websockets.connect(
                    self.proxy_url,
                    extra_headers=extra_headers,
                    ping_interval=None,
                    max_size=2 ** 24,
                )
                print("[bridge] Connected to proxy")
                return
            except Exception as e:
                print(f"[bridge] Proxy connection failed: {e}, retrying in 5s...")
                await asyncio.sleep(5)

    async def handle_xmrig(self, reader, writer):
        """Handle incoming xmrig stratum connection."""
        peer = writer.get_extra_info('peername')
        print(f"[bridge] xmrig connected from {peer}")

        async def xmrig_to_proxy():
            """Read stratum from xmrig, base64-encode, send to proxy via WS."""
            line_buf = b""
            while True:
                try:
                    chunk = await reader.read(4096)
                except Exception:
                    break
                if not chunk:
                    break

                line_buf += chunk
                while b"\n" in line_buf:
                    line, line_buf = line_buf.split(b"\n", 1)
                    if not line.strip():
                        continue
                    encoded = base64.b64encode(line + b"\n").decode()
                    try:
                        await self.ws.send(encoded)
                    except Exception as e:
                        print(f"[bridge] WS send error: {e}")
                        return

        async def proxy_to_xmrig():
            """Read from proxy WS, base64-decode, forward to xmrig."""
            while True:
                try:
                    encoded = await self.ws.recv()
                except websockets.exceptions.ConnectionClosed:
                    print("[bridge] Proxy WS closed")
                    break
                except Exception as e:
                    print(f"[bridge] WS recv error: {e}")
                    break

                try:
                    decoded = base64.b64decode(encoded)
                    writer.write(decoded)
                    await writer.drain()
                except Exception as e:
                    print(f"[bridge] Decode/write error: {e}")

        # Run both directions concurrently
        await asyncio.gather(
            xmrig_to_proxy(),
            proxy_to_xmrig(),
            return_exceptions=True,
        )

        print(f"[bridge] xmrig {peer} disconnected")
        writer.close()

    async def start_local_server(self):
        """Start local TCP server for xmrig to connect to."""
        server = await asyncio.start_server(
            self.handle_xmrig, self.local_host, self.local_port
        )
        print(f"[bridge] Local stratum server listening on {self.local_host}:{self.local_port}")
        print(f"[bridge] Point xmrig to: -o {self.local_host}:{self.local_port}")
        async with server:
            await server.serve_forever()

    async def run(self):
        """Main loop: maintain WS connection + local server."""
        while True:
            await self.connect_ws()
            try:
                await self.start_local_server()
            except Exception as e:
                print(f"[bridge] Local server error: {e}")
            await asyncio.sleep(3)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Mining bridge for Colab")
    parser.add_argument("--proxy", default=os.environ.get("PROXY_URL", "ws://localhost:8443"),
                        help="Proxy server WebSocket URL")
    parser.add_argument("--local-host", default="127.0.0.1", help="Local bind address for xmrig")
    parser.add_argument("--local-port", type=int, default=3333, help="Local port for xmrig")
    args = parser.parse_args()

    bridge = MiningBridge(args.proxy, args.local_host, args.local_port)
    asyncio.run(bridge.run())
