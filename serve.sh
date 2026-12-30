#!/bin/bash
# 统一用 8000：网页 + examples + CSV API + 检测记录 SQLite
cd "$(dirname "$0")"
PORT="${PORT:-8000}"
LOCAL_HOST="${LOCAL_HOST:-127.0.0.1}"

echo "本机访问（任选其一，端口 ${PORT}）："
echo "  http://localhost:${PORT}/login.html"
echo "  http://127.0.0.1:${PORT}/login.html"
if [ "$LOCAL_HOST" != "127.0.0.1" ] && [ "$LOCAL_HOST" != "localhost" ]; then
  echo "  http://${LOCAL_HOST}:${PORT}/login.html"
fi
echo "检测页：/pages/detect.html"

_run_uvicorn() {
  exec "$@" backend:app --reload --host 127.0.0.1 --port "$PORT"
}

# 项目移动目录后，旧 .venv 里脚本的 python 路径会失效，需先检测能否 import
if [ -x ".venv/bin/python" ]; then
  if .venv/bin/python -c "import uvicorn, fastapi" 2>/dev/null; then
    _run_uvicorn .venv/bin/python -m uvicorn
  fi
  echo "提示：检测到 .venv 已损坏（常见于项目文件夹改名或移动）。"
  echo "      请执行：bash setup-venv.sh"
  echo ""
fi

if command -v python3 >/dev/null 2>&1; then
  if python3 -c "import uvicorn, fastapi" 2>/dev/null; then
    _run_uvicorn python3 -m uvicorn
  fi
fi

echo "未找到可用的 Python 环境。请先安装依赖："
echo "  bash setup-venv.sh"
echo "或（已激活 conda 时）："
echo "  pip install -r requirements-backend.txt"
echo "  python3 -m uvicorn backend:app --reload --host 127.0.0.1 --port ${PORT}"
exit 1
