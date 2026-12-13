#!/usr/bin/env bash
# 开发联调：构建 Go sidecar 并起在 17890 端口，再起 Vite（1420）。
# 前端用 VITE_SIDECAR_URL 连 sidecar，不经过 Tauri。
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v go >/dev/null 2>&1; then
  echo "没找到 go：先装 Go 1.25+（Windows 上从 https://go.dev/dl/ 下安装包）" >&2
  exit 1
fi

echo "==> 构建 sidecar…"
(cd sidecar && go build -o sidecar .)
echo "==> 启动 sidecar（127.0.0.1:17890）…"
./sidecar/sidecar --port 17890 --data-dir "$PWD/.dev-data" &
SIDECAR_PID=$!
trap 'kill $SIDECAR_PID 2>/dev/null || true' EXIT

echo "==> 启动 Vite（http://localhost:1420）…"
VITE_SIDECAR_URL=http://127.0.0.1:17890 npx vite --port 1420 --strictPort
