#!/bin/bash
# colab_setup.sh — run this on Google Colab to set up the bridge + xmrig
# Usage on Colab: !bash colab_setup.sh

set -e

PROXY_URL="${PROXY_URL:-ws://YOUR_SERVER_IP:8443}"
LOCAL_PORT="${LOCAL_PORT:-3333}"
XMRIG_THREADS="${XMRIG_THREADS:-2}"

echo "=== Colab Mining Setup ==="
echo "Proxy: $PROXY_URL"
echo "Local port: $LOCAL_PORT"
echo "Threads: $XMRIG_THREADS"

# Install xmrig if not present
if [ ! -f /content/xmrig/build/xmrig ]; then
    echo "[*] Installing xmrig..."
    apt-get update -qq && apt-get install -y -qq git build-essential cmake libuv1-dev libssl-dev libhwloc-dev > /dev/null 2>&1
    cd /content
    git clone -q https://github.com/xmrig/xmrig.git
    cd xmrig
    mkdir -p build && cd build
    cmake .. -DCMAKE_BUILD_TYPE=Release > /dev/null 2>&1
    make -j$(nproc) > /dev/null 2>&1
    echo "[✓] xmrig built"
fi

# Start the bridge in background
echo "[*] Starting bridge..."
python3 /content/bridge.py --proxy "$PROXY_URL" --local-port "$LOCAL_PORT" &
BRIDGE_PID=$!
sleep 2

# Start xmrig pointing to local bridge
echo "[*] Starting xmrig..."
/content/xmrig/build/xmrig \
    -o "127.0.0.1:$LOCAL_PORT" \
    -t "$XMRIG_THREADS" \
    --tls=false \
    --keepalive &
XMRIG_PID=$!

echo ""
echo "=== Running ==="
echo "Bridge PID: $BRIDGE_PID"
echo "Xmrig PID: $XMRIG_PID"
echo ""
echo "To stop: kill $BRIDGE_PID $XMRIG_PID"

wait
