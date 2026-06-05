#!/bin/bash
# colab_setup.sh — run this on Google Colab to set up the bridge + xmrig
#
# On Colab, run this single cell:
#
# !wget -q https://raw.githubusercontent.com/msaadakram/mine-server/main/colab-bridge/colab_setup.sh -O colab_setup.sh && bash colab_setup.sh

set -e

# === CONFIG ===
VERCEL_URL="${VERCEL_URL:-https://mine-server-three.vercel.app/api/server}"
LOCAL_PORT="${LOCAL_PORT:-3333}"
XMRIG_THREADS="${XMRIG_THREADS:-2}"
POOL_USER="${POOL_USER:-45yb3u4oiPZjFKqLq2XB4n7Z8zgkR5tDjTSs7g5xcZoQb3ZFACmDQiXTcxetrTXCbuC1vtEwp9xqa2f9Vckt6zCP4fGyeHu}"

echo "========================================"
echo "  Colab Mining Setup"
echo "========================================"
echo "Vercel proxy: $VERCEL_URL"
echo "Local port:   $LOCAL_PORT"
echo "Threads:      $XMRIG_THREADS"
echo ""

# ========================================
# 1. Download bridge script
# ========================================
if [ ! -f /content/bridge.py ]; then
    echo "[*] Downloading bridge.py..."
    wget -q https://raw.githubusercontent.com/msaadakram/mine-server/main/colab-bridge/bridge.py -O /content/bridge.py
    echo "[✓] Bridge downloaded"
fi

# ========================================
# 2. Install xmrig if not present
# ========================================
if [ ! -f /content/xmrig/build/xmrig ]; then
    echo "[*] Installing dependencies..."
    apt-get update -qq && apt-get install -y -qq git build-essential cmake libuv1-dev libssl-dev libhwloc-dev > /dev/null 2>&1

    echo "[*] Cloning xmrig..."
    cd /content
    git clone -q https://github.com/xmrig/xmrig.git
    cd xmrig
    mkdir -p build && cd build

    echo "[*] Building xmrig (this takes ~2 min)..."
    cmake .. -DCMAKE_BUILD_TYPE=Release > /dev/null 2>&1
    make -j$(nproc) > /dev/null 2>&1
    echo "[✓] xmrig built at /content/xmrig/build/xmrig"
fi

# ========================================
# 3. Start bridge in background
# ========================================
echo "[*] Starting bridge..."
export PROXY_URL="$VERCEL_URL"
export LOCAL_PORT="$LOCAL_PORT"
export POOL_USER="$POOL_USER"

python3 /content/bridge.py &
BRIDGE_PID=$!
sleep 3

# ========================================
# 4. Start xmrig (connects to local bridge)
# ========================================
echo "[*] Starting xmrig..."
/content/xmrig/build/xmrig \
    -o "127.0.0.1:$LOCAL_PORT" \
    -t "$XMRIG_THREADS" \
    --tls=false \
    --keepalive \
    --donate-level=0 &
XMRIG_PID=$!

echo ""
echo "========================================"
echo "  RUNNING"
echo "========================================"
echo "Bridge PID:  $BRIDGE_PID"
echo "Xmrig PID:   $XMRIG_PID"
echo ""
echo "To stop: kill $BRIDGE_PID $XMRIG_PID"
echo "========================================"

# Keep the cell alive showing output
wait
