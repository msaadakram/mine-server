#!/bin/bash
# === PASTE THIS ENTIRE SCRIPT INTO A SINGLE COLAB CELL ===
#
# It downloads the bridge, builds xmrig if needed, starts everything.
# Your wallet: 45yb3u4oiPZjFKqLq2XB4n7Z8zgkR5tDjTSs7g5xcZoQb3ZFACmDQiXTcxetrTXCbuC1vtEwp9xqa2f9Vckt6zCP4fGyeHu

set -e

echo "========================================"
echo "  Colab Mining Setup"
echo "========================================"

# === Download bridge ===
echo "[*] Downloading bridge..."
wget -q https://raw.githubusercontent.com/msaadakram/mine-server/main/colab-bridge/bridge.py -O /content/bridge.py
echo "[✓] Done"

# === Build xmrig if needed ===
if [ ! -f /content/xmrig/build/xmrig ]; then
    echo "[*] Installing build deps..."
    apt-get update -qq && apt-get install -y -qq git build-essential cmake libuv1-dev libssl-dev libhwloc-dev > /dev/null 2>&1

    echo "[*] Cloning xmrig..."
    cd /content
    git clone -q https://github.com/xmrig/xmrig.git 2>/dev/null || true
    cd xmrig && mkdir -p build && cd build

    echo "[*] Building xmrig (~2 min)..."
    cmake .. -DCMAKE_BUILD_TYPE=Release > /dev/null 2>&1
    make -j$(nproc) > /dev/null 2>&1
    echo "[✓] xmrig ready"
fi

# === Kill any old instances ===
pkill -f bridge.py 2>/dev/null || true
pkill -f xmrig 2>/dev/null || true
sleep 1

# === Start bridge (connects to real pool via TLS) ===
echo "[*] Starting TLS bridge to supportxmr.com..."
python3 /content/bridge.py &
BRIDGE_PID=$!
sleep 2

# === Start xmrig → local bridge ===
echo "[*] Starting xmrig..."
/content/xmrig/build/xmrig \
    -o 127.0.0.1:3333 \
    -u 45yb3u4oiPZjFKqLq2XB4n7Z8zgkR5tDjTSs7g5xcZoQb3ZFACmDQiXTcxetrTXCbuC1vtEwp9xqa2f9Vckt6zCP4fGyeHu \
    -p colab \
    -t 2 \
    --tls=false \
    --donate-level=0 &
XMRIG_PID=$!

echo ""
echo "========================================"
echo "  RUNNING — Bridge PID: $BRIDGE_PID, Xmrig PID: $XMRIG_PID"
echo "========================================"

wait
