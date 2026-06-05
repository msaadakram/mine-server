#!/bin/bash
# start.sh — launch the mining proxy server
# Run on your server: ./start.sh

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR/proxy-server"

echo "=== Starting Mining Proxy Server ==="
echo "Listening on port: ${PORT:-8443}"
echo "Relaying to: ${POOL_HOST:-pool.supportxmr.com}:${POOL_PORT:-443}"
echo ""

node server.js
