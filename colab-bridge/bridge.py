#!/usr/bin/env python3
"""
Colab bridge — connects to Render proxy via WebSocket over TLS.
Looks like normal HTTPS/WS to Colab DPI. xmrig → bridge → WSS → Render → pool.

Usage:
  !python3 bridge.py
"""

import asyncio
import base64
import os
import ssl
import sys

try:
    import websockets
except ImportError:
    import subprocess
    subprocess.check_call([sys.executable, "-m", "pip", "install", "websockets", "-q"])
    import websockets

RENDER_URL = os.environ.get("RENDER_URL", "wss://mining-proxy.onrender.com")
LOCAL_HOST = os.environ.get("LOCAL_HOST", "127.0.0.1")
LOCAL_PORT = int(os.environ.get("LOCAL_PORT", "3333"))


class Bridge:
    def __init__(self):
        self.ws = None

    async def connect_render(self):
        """Connect to Render proxy via WSS with retry."""
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
            "Origin": "https://colab.research.google.com",
        }
        while True:
            try:
                ssl_ctx = ssl.create_default_context()
                self.ws = await websockets.connect(
                    RENDER_URL, extra_headers=headers, ssl=ssl_ctx,
                    ping_interval=None, max_size=2**24,
                )
                print(f"[bridge] Connected to {RENDER_URL}")
                return
            except Exception as e:
                print(f"[bridge] Connection failed: {e}, retrying in 5s...")
                await asyncio.sleep(5)

    async def handle_xmrig(self, reader, writer):
        peer = writer.get_extra_info('peername')
        print(f"[bridge] xmrig connected from {peer}")
        await self.connect_render()

        async def xmrig_to_render():
            buf = b""
            while True:
                try:
                    chunk = await reader.read(4096)
                except Exception:
                    break
                if not chunk:
                    break
                buf += chunk
                while b"\n" in buf:
                    line, buf = buf.split(b"\n", 1)
                    if not line.strip():
                        continue
                    try:
                        await self.ws.send(base64.b64encode(line + b"\n").decode())
                    except Exception:
                        return

        async def render_to_xmrig():
            while True:
                try:
                    encoded = await self.ws.recv()
                except websockets.exceptions.ConnectionClosed:
                    print("[bridge] Render connection closed")
                    break
                except Exception:
                    break
                try:
                    writer.write(base64.b64decode(encoded))
                    await writer.drain()
                except Exception:
                    pass

        await asyncio.gather(xmrig_to_render(), render_to_xmrig(), return_exceptions=True)
        print(f"[bridge] xmrig {peer} disconnected")
        try:
            writer.close()
        except Exception:
            pass

    async def run(self):
        print(f"[bridge] Render: {RENDER_URL}")
        print(f"[bridge] Local: {LOCAL_HOST}:{LOCAL_PORT}")
        print(f"[bridge] xmrig: -o {LOCAL_HOST}:{LOCAL_PORT} --tls=false")
        server = await asyncio.start_server(self.handle_xmrig, LOCAL_HOST, LOCAL_PORT)
        async with server:
            await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(Bridge().run())
