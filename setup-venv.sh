#!/bin/bash
# 在当前项目目录重建 .venv（解决文件夹移动后 uvicorn 找不到 python）
set -e
cd "$(dirname "$0")"

if ! command -v python3 >/dev/null 2>&1; then
  echo "未找到 python3，请先安装 Python 3.9+"
  exit 1
fi

echo "正在重建虚拟环境 .venv …"
rm -rf .venv
python3 -m venv .venv
.venv/bin/pip install -U pip
.venv/bin/pip install -r requirements-backend.txt

echo ""
echo "完成。启动服务："
echo "  bash serve.sh"
