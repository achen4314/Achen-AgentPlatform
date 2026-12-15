#!/bin/bash
# Achen AgentPlatform · 一键启动
cd "$(dirname "$0")" || exit 1

PORT=${PORT:-3400}
OFFICE_PORT=${OFFICE_PORT:-3500}
# 默认只监听本机：闸门在 3410，应用若绑 0.0.0.0 就等于闸门不存在。
# 需要局域网直连时显式 HOST=0.0.0.0 ./start.command，并清楚自己在做什么。
HOST=${HOST:-127.0.0.1}
export PORT OFFICE_PORT HOST

clear
echo "  Achen AgentPlatform"
echo "  ─────────────────────────────"
echo "  智能体团队  http://localhost:$PORT/studio（监听 ${HOST}）"
echo "  学员工作台  http://localhost:$PORT/workbench"
echo "  健身工位  http://localhost:$PORT/gym"
echo "  办公工位  http://localhost:$OFFICE_PORT/office.html"
echo "  切换入口  http://localhost:$PORT/gym  ·  /office"
echo "  首次登录   见数据目录的 marvis/owner.env　请妥善保管。"
echo "  停止      在这个窗口按 Ctrl + C"
echo ""

# 端口被占用时先提示，避免启动后一脸茫然
for P in "$PORT" "$OFFICE_PORT"; do
  [ "$P" = 0 ] && continue
  if lsof -nP -iTCP:"$P" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "  ⚠ 端口 $P 已被占用。"
    echo "    如果是之前启动的实例，可以先执行："
    echo "    lsof -nP -iTCP:$P -sTCP:LISTEN"
    echo ""
    read -r -p "  按回车尝试继续，或 Ctrl+C 退出…" _
  fi
done

if ! command -v node >/dev/null 2>&1; then
  echo "  ✗ 没有找到 node，请先安装 Node 18 或以上：https://nodejs.org"
  read -r -p "  按回车关闭窗口…" _
  exit 1
fi

echo "  Node   $(node -v)"
echo ""
node server.js

echo ""
echo "  服务已退出。"
read -r -p "  按回车关闭窗口…" _
