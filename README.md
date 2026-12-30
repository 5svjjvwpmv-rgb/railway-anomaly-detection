# 轨道交通设备多模态异常检测系统

Rail Transit Equipment Anomaly Detection System

基于视觉语言模型（VLM）的轨道交通轴承 / 设备异常检测原型：支持振动 STFT 时频图、设备异常照片、传感器数值等多通道输入，输出故障类别、置信度、诊断说明与维护建议，并提供设备管理、检测记录、历史查询与地铁线路可视化等模块。

## 在线演示

本仓库通过 GitHub Pages 发布纯前端演示版本：

- 入口：`index.html`（开屏动画后自动进入登录页），也可直接访问 `login.html`
- 演示账号：`admin` / `admin123`（也可使用 `staff1` / `staff123`）
- 登录态与账号数据保存在浏览器 `localStorage`，仅用于原型演示

> **演示版说明**：在线版本未连接后端与云端密钥，AI 检测返回的是内置示例结论，用于展示完整交互流程；
> 「上传振动 CSV 生成 STFT 时频图」与「检测记录入库 / 历史查询」依赖本地 FastAPI + SQLite 服务，需按下方方式在本地运行。

## 功能模块

- **多模态检测**：振动 STFT 时频图（支持 CWRU few-shot 分类）、设备异常照片、传感器数值特征、音频通道（演示）
- **信号处理**：上传原始振动 CSV，本地完成列识别、数值清洗、RMS / 峰值 / 峭度 / 温度特征提取与 STFT 时频图渲染
- **结果结构化**：输出结论（正常 / 内圈故障 / 外圈故障 / 滚动体故障 / 其他异常）、置信度、四类得分、诊断细节与维护建议
- **检测记录**：SQLite 持久化，支持按设备、故障类型筛选，今日 / 最近记录与风险等级展示
- **设备与账号管理**：设备台账、检修人员账号、角色权限（管理员 / 检测人员）
- **可视化首页**：北京地铁线路图与站点告警锚点叠加展示

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | 原生 HTML / CSS / JavaScript（多页面、响应式布局、Canvas / SVG 可视化） |
| 视觉 / 文本模型 | Qwen-VL 系列 `qwen-vl-max`（图像）、`qwen-plus`（数值文本），经阿里云 DashScope OpenAI 兼容接口调用 |
| 信号处理 | Python、NumPy、Pandas、SciPy（STFT、统计特征）、Matplotlib |
| 后端 | FastAPI、Uvicorn、Pydantic |
| 数据库 | SQLite（标准库 `sqlite3`，启动自动建表） |
| 数据标注 | JSONL 全流程标注与版本管理（数据集构建脚本另存） |

## 本地完整运行

```bash
# 1. 进入项目目录
cd rail-detection-pages

# 2. 安装后端依赖（建议使用虚拟环境）
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements-backend.txt

# 3. 配置模型密钥
#    打开 js/api.js，将 API_KEY 的占位符替换为自己的 DashScope API Key
#    （未配置 Key 时系统自动使用内置演示结论，界面仍可完整操作）

# 4. 启动服务（同时托管前端页面、CSV 处理接口与记录 API）
bash serve.sh
# 或：python3 -m uvicorn backend:app --reload --host 127.0.0.1 --port 8000
```

启动后访问：<http://127.0.0.1:8000/login.html>

- 检测页：`/pages/detect.html`
- 接口文档：`/docs`（FastAPI 自动生成）

## 目录结构

```text
├── index.html              # 开屏引导页（跳转登录）
├── login.html              # 登录 / 注册
├── pages/                  # 首页、检测、设备、记录、历史、账号等页面
├── css/                    # 全局样式与侧边栏样式
├── js/                     # 前端逻辑（API 封装、鉴权、设备库、记录、地图）
├── assets/                 # 地铁线路图等静态图片
├── examples/               # CWRU 正常 / 内圈 / 外圈 / 滚动体 few-shot 示例图
├── data/                   # 地铁站点锚点坐标 JSON
├── backend.py              # FastAPI：CSV→STFT、特征提取、记录 API、静态托管
├── database.py             # SQLite 初始化与增删查
├── signal_vl_plot.py       # STFT 时频图渲染
├── *_generate_images.py    # 数据集时频图批量生成脚本
├── inject_samples.py       # 演示记录灌入脚本（配合 samples.json）
├── samples.json            # 演示记录样本
├── requirements-backend.txt
└── serve.sh / setup-venv.sh
```

## 数据说明

- 振动信号处理参考 CWRU / 渥太华大学轴承数据集格式（42 kHz 采样，`Accelerometer` 列）。
- `examples/` 内为故障类别示意时频图，仅用于 few-shot 提示与界面演示。
- 本仓库不包含原始大容量振动数据集与本地虚拟环境。
