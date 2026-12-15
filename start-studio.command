#!/bin/bash
# 同一台 Mac 的专用工作台。与默认的 data/ 保持隔离，源码更新不影响登录或钥匙串归属。
set -eu
umask 077
cd "$(dirname "$0")"
export DATA_DIR="$HOME/Library/Application Support/Achen AgentPlatform/Studio/data"
export HOST=127.0.0.1 PORT=3640 OFFICE_PORT=3650
URL="http://127.0.0.1:$PORT/studio"
mkdir -p "$DATA_DIR"
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null; then
  PID="$(lsof -nP -t -iTCP:"$PORT" -sTCP:LISTEN)"
  if [ -f "$DATA_DIR/.lock" ] && [ "$(cat "$DATA_DIR/.lock")" = "$PID" ]; then
    open "$URL"
    exit
  fi
  echo '3640 端口正在被其他服务使用，请先检查占用程序。'
  exit 1
fi
NODE="$(command -v node || true)"
if [ -z "$NODE" ] && [ -x /Applications/ChatGPT.app/Contents/Resources/node ]; then
  NODE=/Applications/ChatGPT.app/Contents/Resources/node
fi
if [ -z "$NODE" ]; then echo '请安装 Node.js 24 后重新启动。'; exit 1; fi
echo "工作台 $URL"
echo "首次登录信息位于 $DATA_DIR/marvis/owner.env"
echo "使用期间请保持这个窗口打开。按 Ctrl+C 停止服务。"
if [ "$#" -eq 0 ]; then
  (for i in {1..60}; do
    if curl --max-time 1 --silent --fail "$URL" >/dev/null; then open "$URL"; break; fi
    sleep .25
  done) &
fi
exec "$NODE" server.js
