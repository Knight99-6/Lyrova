#!/usr/bin/env bash
# 构建 Go sidecar（Linux/macOS）。Windows 上用 scripts/build-sidecar.bat。
# 除 sidecar/sidecar 外，还会把二进制放到 src-tauri/binaries/ 下
# （带 target triple 后缀），供 tauri build 通过 externalBin 打进安装包。
# 否则装出来的应用找不到 sidecar，启动就失败。
set -euo pipefail
cd "$(dirname "$0")/../sidecar"
export CGO_ENABLED=0
go build -trimpath -ldflags "-s -w" -o sidecar .
echo "sidecar 已构建：sidecar/sidecar"
mkdir -p ../src-tauri/binaries
cp sidecar ../src-tauri/binaries/sidecar-x86_64-unknown-linux-gnu
echo "已同步到 src-tauri/binaries/sidecar-x86_64-unknown-linux-gnu（供 tauri 打包用）"
