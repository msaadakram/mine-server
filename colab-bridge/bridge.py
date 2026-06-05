#!/usr/bin/env python3
"""
Colab bridge — xmrig talks stratum locally, bridge forwards via Vercel HTTP.
Vercel is serverless, so instead of WebSocket we poll via HTTP POST.
Each stratum message is base64-encoded and sent to the Vercel endpoint.

Usage on Colab:
  !python3 bridge.py --proxy https://mine-server-three.vercel.app/api/server
"""

import asyncio
import base64
import json
import sys
import os
import time

# Ensure httpx is available
try:
    import httpx
except ImportError:
    import subprocess
    subprocess.check_call([sys.executable, "-m", "pip", "install", "httpx", "-q"])
    import httpx


VERCEL_URL = os.environ.get("PROXY_URL", "https://mine-server-three.vercel.app/api/server")
LOCAL_HOST = os.environ.get("LOCAL_HOST", "127.0.0.1")
LOCAL_PORT = int(os.environ.get("LOCAL_PORT", "3333"))
POLL_INTERVAL = float(os.environ.get("POLL_INTERVAL", "0.5"))

client = httpx.AsyncClient(timeout=30.0)


async def forward_to_vercel(stratum_line):
    """Send a stratum line to Vercel, get response, return the pool reply."""
    encoded = base64.b64encode((stratum_line + "\n").encode()).decode()
    try:
        resp = await client.post(VERCEL_URL, json={"msg": encoded})
        if resp.status_code == 200:
            data = resp.json()
            return base64.b64decode(data["msg"]).decode()
    except Exception as e:
        print(f"[bridge] Vercel error: {e}")
    return None


async def subscribe_and_auth():
    """Send mining.subscribe and mining.authorize through Vercel."""
    # Subscribe
    sub_msg = json.dumps({
        "id": 1,
        "method": "mining.subscribe",
        "params": ["xmrig-proxy/1.0", "EthereumStratum/1.0.0"]
    })
    sub_resp = await forward_to_vercel(sub_msg)
    if sub_resp:
        print(f"[bridge] Subscribe response: {sub_resp[:200]}")

    await asyncio.sleep(0.3)

    user = os.environ.get("POOL_USER", "45yb3u4oiPZjFKqLq2XB4n7Z8zgkR5tDjTSs7g5xcZoQb3ZFACmDQiXTcxetrTXCbuC1vtEwp9xqa2f9Vckt6zCP4fGyeHu")
    pw = os.environ.get("POOL_PASS", "colab")

    auth_msg = json.dumps({
        "id": 2,
        "method": "mining.authorize",
        "params": [user, pw]
    })
    auth_resp = await forward_to_vercel(auth_msg)
    if auth_resp:
        print(f"[bridge] Auth response: {auth_resp[:200]}")


async def handle_xmrig(reader, writer):
    """Bidirectional relay between xmrig (local TCP) and Vercel (HTTP polling)."""
    peer = writer.get_extra_info('peername')
    print(f"[bridge] xmrig connected from {peer}")

    # First, subscribe + auth with the pool through Vercel
    await subscribe_and_auth()

    # Start polling for jobs in the background
    job_queue = asyncio.Queue()

    async def poll_jobs():
        """Continuously poll Vercel for new mining jobs."""
        while True:
            try:
                resp = await client.post(VERCEL_URL, json={"msg": base64.b64encode(b'{"id":0,"method":"mining.poll"}\n').decode()})
                if resp.status_code == 200:
                    data = resp.json()
                    decoded = base64.b64decode(data["msg"]).decode()
                    if decoded.strip():
                        for line in decoded.strip().split("\n"):
                            await job_queue.put(line + "\n")
            except Exception:
                pass
            await asyncio.sleep(POLL_INTERVAL)

    poll_task = asyncio.create_task(poll_jobs())

    async def xmrig_to_vercel():
        """Read from xmrig, forward to Vercel."""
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
                line_str = line.decode().strip()
                if not line_str:
                    continue

                resp = await forward_to_vercel(line_str)
                if resp and resp.strip():
                    for l in resp.strip().split("\n"):
                        if l.strip():
                            writer.write(l.encode() + b"\n")
                            await writer.drain()

    async def jobs_to_xmrig():
        """Forward pooled job responses to xmrig."""
        while True:
            job = await job_queue.get()
            try:
                writer.write(job.encode())
                await writer.drain()
            except Exception:
                break

    await asyncio.gather(
        xmrig_to_vercel(),
        jobs_to_xmrig(),
        return_exceptions=True,
    )

    poll_task.cancel()
    print(f"[bridge] xmrig {peer} disconnected")
    try:
        writer.close()
    except Exception:
        pass


async def main():
    print(f"[bridge] Vercel endpoint: {VERCEL_URL}")
    print(f"[bridge] Local stratum: {LOCAL_HOST}:{LOCAL_PORT}")
    print(f"[bridge] Point xmrig to: -o {LOCAL_HOST}:{LOCAL_PORT}")
    print(f"[bridge] Poll interval: {POLL_INTERVAL}s")

    server = await asyncio.start_server(handle_xmrig, LOCAL_HOST, LOCAL_PORT)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
