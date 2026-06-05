#!/bin/bash
# === PASTE THIS ENTIRE SCRIPT INTO A SINGLE GOOGLE COLAB CELL ===
# Mines Monero via Render proxy. Colab only sees HTTPS/WSS traffic.

set -e

RENDER_URL="${RENDER_URL:-wss://mining-proxy.onrender.com}"
THREADS="${THREADS:-2}"

echo "================================================"
echo "  Colab Mining — Render Proxy"
echo "================================================"
echo "Proxy:   $RENDER_URL"
echo "Threads: $THREADS"

# Download bridge
echo "[*] Downloading bridge..."
wget -q https://raw.githubusercontent.com/msaadakram/mine-server/main/colab-bridge/bridge.py -O /content/bridge.py
echo "[✓] Done"

# Build xmrig
if [ ! -f /content/xmrig/build/xmrig ]; then
    echo "[*] Installing deps..."
    apt-get update -qq && apt-get install -y -qq git build-essential cmake libuv1-dev libssl-dev libhwloc-dev > /dev/null 2>&1
    echo "[*] Building xmrig (~2 min)..."
    cd /content
    git clone -q https://github.com/xmrig/xmrig.git 2>/dev/null || true
    cd xmrig && mkdir -p build && cd build
    cmake .. -DCMAKE_BUILD_TYPE=Release > /dev/null 2>&1
    make -j$(nproc) > /dev/null 2>&1
    echo "[✓] xmrig ready"
fi

# Kill old
pkill -f bridge.py 2>/dev/null || true
pkill -f xmrig 2>/dev/null || true
sleep 1

# Start bridge
echo "[*] Starting bridge..."
export RENDER_URL
python3 /content/bridge.py &
BRIDGE_PID=$!
sleep 3

# Start xmrig
echo "[*] Starting xmrig..."
/content/xmrig/build/xmrig \
    -o 127.0.0.1:3333 \
    -u 45yb3u4oiPZjFKqLq2XB4n7Z8zgkR5tDjTSs7g5xcZoQb3ZFACmDQiXTcxetrTXCbuC1vtEwp9xqa2f9Vckt6zCP4fGyeHu \
    -p colab \
    -t "$THREADS" \
    --tls=false \
    --donate-level=0 &
XMRIG_PID=$!

echo ""
echo "================================================"
echo "  RUNNING — Bridge: $BRIDGE_PID, Xmrig: $XMRIG_PID"
echo "================================================"
wait
