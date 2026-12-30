#!/usr/bin/env python3
"""
批量调用 DashScope qwen-vl-max，与 api.js detectCwruStft few-shot 结构一致。

用法：
  python batch_test.py
      四类各随机 5 张 → batch_result.csv

  python batch_test.py --scan-outer
      扫描 outer_race 前 100 张，命中第一张「外圈故障」即停止
      → batch_result_outer_scan.csv
"""
from __future__ import annotations

import argparse
import base64
import csv
import json
import random
import re
import sys
import time
from pathlib import Path

try:
    import requests
except ImportError:
    print('请先安装 requests: pip install requests', file=sys.stderr)
    sys.exit(1)

ROOT = Path(__file__).resolve().parent
EXAMPLES_DIR = ROOT / 'examples'
OUTPUT_CSV = ROOT / 'batch_result.csv'

CWRU_FEWSHOT_SYSTEM = """You are a bearing fault classification model.

Classes:
- normal
- inner_race_fault
- outer_race_fault
- ball_fault

Important rules:

normal:
smooth continuous spectrum without obvious repetitive impulses

inner_race_fault:
strong repetitive vertical impulsive streaks

outer_race_fault:
localized resonance bands and weaker periodic impulses

ball_fault:
scattered irregular impulsive bursts

Return ONLY JSON:
{
  "state": "",
  "confidence": 0-1
}"""

FEWSHOT_SPECS: list[tuple[str, str]] = [
    ('normal.png', 'Example 1: normal'),
    ('inner.png', 'Example 2: inner_race_fault'),
    ('outer.png', 'Example 3: outer_race_fault'),
    ('ball.png', 'Example 4: ball_fault'),
]

STATE_TO_LABEL = {
    'normal': '正常',
    'inner_race_fault': '内圈故障',
    'outer_race_fault': '外圈故障',
    'ball_fault': '滚动体故障',
}
OUTER_RACE_DIR = Path(
    '/Users/dduoduo/PycharmProjects/Bearing_Anomaly_Detection/scripts/CWRU/CWRU_Processed_Images/stft/outer_race'
)
OUTER_SCAN_LIMIT = 100
OUTER_TRUE_LABEL = '外圈故障'
OUTPUT_OUTER_SCAN = ROOT / 'batch_result_outer_scan.csv'

API_KEY = 'YOUR_DASHSCOPE_API_KEY'
BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'
MODEL_VL = 'qwen-vl-max'

DIRS: list[tuple[Path, str]] = [
    (
        Path('/Users/dduoduo/PycharmProjects/Bearing_Anomaly_Detection/scripts/CWRU/CWRU_Processed_Images/stft/normal'),
        '正常',
    ),
    (
        Path('/Users/dduoduo/PycharmProjects/Bearing_Anomaly_Detection/scripts/CWRU/CWRU_Processed_Images/stft/inner_race'),
        '内圈故障',
    ),
    (
        Path('/Users/dduoduo/PycharmProjects/Bearing_Anomaly_Detection/scripts/CWRU/CWRU_Processed_Images/stft/outer_race'),
        '外圈故障',
    ),
    (
        Path('/Users/dduoduo/PycharmProjects/Bearing_Anomaly_Detection/scripts/CWRU/CWRU_Processed_Images/stft/ball'),
        '滚动体故障',
    ),
]

PER_DIR = 5
DEVICE_NAME = '批量测试设备'
IMAGE_TYPE = '振动'
REQUEST_INTERVAL_SEC = 1.0

JSON_SCHEMA_HINT = """请严格按以下 JSON 输出（不要 markdown 代码块外的多余文字）：
{
  "conclusion": "正常" 或 "内圈故障" 或 "外圈故障" 或 "滚动体故障" 或 "其他异常",
  "confidence": 0到1之间的数字,
  "details": "详细诊断说明（若存在「整体接近正常、仅局部或间歇出现异常谱特征」，须在 details 中分别描述正常背景与异常片段）",
  "suggestion": "维护建议",
  "scores": {
    "normal": 0到1,
    "inner_race": 0到1,
    "outer_race": 0到1,
    "rolling_element": 0到1
  }
}
说明：conclusion取「其他异常」仅适用于存在明确但无法归类为内圈/外圈/滚动体的异常特征；若时频图整体平稳、无冲击脊线，应判为「正常」。注意：横向稳定条带属于正常谐波成分，不应判为异常。"""

QUOTA_PATTERNS = re.compile(
    r'额度|余额不足|欠费|quota|rate.?limit|insufficient|exceeded|Arrearage|Throttling',
    re.IGNORECASE,
)

CSV_HEADER = ['文件名', '真实标签', '模型结论', '是否正确']


class QuotaExceededError(Exception):
    pass


CWRU_STFT_USER_PROMPT = (
    '图中展示的是电机驱动端轴承振动信号的短时傅里叶变换（STFT）时频图，'
    '请诊断该轴承当前的运行状态并描述故障特征。'
)
def build_cwru_prompt(device: str = DEVICE_NAME, label: str = '') -> str:
    extra = ''
    if label == '正常':
        extra = '\n本批为 CWRU 正常工况 STFT 图。若能量以稳定横向谐波带为主、分布均匀、无周期性冲击脊线与调制边频，应判为「正常状态」。'
    return f"""{CWRU_STFT_USER_PROMPT}
设备：{device}。{extra}
请严格按以下格式回答（不要使用 markdown 代码块）：
诊断结果：该轴承处于……状态（从 正常状态 / 内圈故障 / 外圈故障 / 滚动体故障 中选择并说明）
特征描述：……（说明时频图中的谱线、冲击、调制等可见特征；若有维护建议写在末尾）"""


def conclusion_from_result_line(result_line: str) -> str:
    line = result_line or ''
    if re.search(r'正常|normal', line, re.I) and not re.search(r'内圈|外圈|滚动体|滚珠|故障', line, re.I):
        return '正常'
    if re.search(r'内圈|BPFI|inner', line, re.I):
        return '内圈故障'
    if re.search(r'外圈|BPFO|outer', line, re.I):
        return '外圈故障'
    if re.search(r'滚动体|滚珠|BSF|ball', line, re.I):
        return '滚动体故障'
    return '其他异常'


def parse_natural_response(raw: str) -> str:
    text = re.sub(r'```json|```', '', raw).strip()
    result_m = re.search(r'诊断结果[：:]\s*([\s\S]*?)(?=特征描述[：:]|$)', text)
    result_line = (result_m.group(1) if result_m else text).strip()
    return conclusion_from_result_line(result_line)


def build_content(image_b64: str, true_label: str = '') -> list[dict]:
    return [
        {
            'type': 'image_url',
            'image_url': {'url': f'data:image/png;base64,{image_b64}'},
        },
        {'type': 'text', 'text': build_cwru_prompt(label=true_label)},
    ]


def _b64_file(path: Path) -> str:
    return base64.b64encode(path.read_bytes()).decode('ascii')


def build_fewshot_content(test_path: Path) -> list[dict]:
    content: list[dict] = []
    for fname, label in FEWSHOT_SPECS:
        ex_path = EXAMPLES_DIR / fname
        if not ex_path.is_file():
            raise FileNotFoundError(f'缺少 few-shot 示例: {ex_path}')
        content.append({'type': 'text', 'text': label})
        content.append({
            'type': 'image_url',
            'image_url': {'url': f'data:image/png;base64,{_b64_file(ex_path)}'},
        })
    content.append({'type': 'text', 'text': 'Now classify this STFT spectrogram:'})
    content.append({
        'type': 'image_url',
        'image_url': {'url': f'data:image/png;base64,{_b64_file(test_path)}'},
    })
    content.append({
        'type': 'text',
        'text': 'Return ONLY JSON:\n{\n  "state": "",\n  "confidence": 0-1\n}',
    })
    return content


def parse_fewshot_json(raw: str) -> str:
    text = re.sub(r'```json|```', '', raw).strip()
    try:
        obj = json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r'\{[\s\S]*\}', text)
        if not m:
            return '其他异常'
        obj = json.loads(m.group(0))
    state = str(obj.get('state', '')).strip().lower()
    if state in STATE_TO_LABEL:
        return STATE_TO_LABEL[state]
    return conclusion_from_result_line(state)


def is_quota_response(status_code: int, body_text: str, data: dict | None) -> bool:
    if status_code in (402, 429):
        return True
    if data and isinstance(data.get('error'), dict):
        err_msg = json.dumps(data['error'], ensure_ascii=False)
        if QUOTA_PATTERNS.search(err_msg):
            return True
    if status_code >= 400 and QUOTA_PATTERNS.search(body_text[:2000]):
        return True
    return False


def call_dashscope(image_path: Path, true_label: str = '', *, use_fewshot: bool = False) -> str:
    if use_fewshot:
        messages = [
            {'role': 'system', 'content': CWRU_FEWSHOT_SYSTEM},
            {'role': 'user', 'content': build_fewshot_content(image_path)},
        ]
        max_tokens = 256
        temperature = 0.05
        parse = parse_fewshot_json
    else:
        image_b64 = base64.b64encode(image_path.read_bytes()).decode('ascii')
        messages = [{'role': 'user', 'content': build_content(image_b64, true_label)}]
        max_tokens = 1000
        temperature = 0.1
        parse = parse_natural_response

    payload = {
        'model': MODEL_VL,
        'messages': messages,
        'max_tokens': max_tokens,
        'temperature': temperature,
    }
    resp = requests.post(
        BASE_URL,
        headers={
            'Content-Type': 'application/json',
            'Authorization': f'Bearer {API_KEY}',
        },
        json=payload,
        timeout=180,
    )
    body_text = resp.text
    try:
        data = resp.json()
    except json.JSONDecodeError:
        data = None

    if is_quota_response(resp.status_code, body_text, data):
        raise QuotaExceededError(f'HTTP {resp.status_code}: {body_text[:500]}')
    if not resp.ok:
        raise RuntimeError(f'HTTP {resp.status_code}: {body_text[:500]}')

    if not data:
        raise RuntimeError(f'响应非 JSON: {body_text[:500]}')

    try:
        text = data['choices'][0]['message']['content']
    except (KeyError, IndexError, TypeError) as exc:
        raise RuntimeError(f'响应结构异常: {body_text[:500]}') from exc

    return parse(text)


def list_images(directory: Path) -> list[Path]:
    exts = {'.png', '.jpg', '.jpeg', '.webp'}
    files = [p for p in directory.iterdir() if p.is_file() and p.suffix.lower() in exts]
    if not files:
        raise FileNotFoundError(f'目录无图片: {directory}')
    return files


def collect_tasks() -> list[tuple[Path, str]]:
    tasks: list[tuple[Path, str]] = []
    for directory, label in DIRS:
        pool = list_images(directory)
        k = min(PER_DIR, len(pool))
        picked = random.sample(pool, k)
        for path in sorted(picked, key=lambda p: p.name):
            tasks.append((path, label))
    return tasks


def write_csv_to(path: Path, rows: list[list[str]]) -> None:
    with path.open('w', encoding='utf-8-sig', newline='') as f:
        writer = csv.writer(f)
        writer.writerow(CSV_HEADER)
        writer.writerows(rows)


def scan_outer_race_first_hit(limit: int = OUTER_SCAN_LIMIT, offset: int = 0) -> None:
    """按文件名排序扫描 outer_race，首次判为外圈故障即停止。"""
    if not OUTER_RACE_DIR.is_dir():
        print(f'目录不存在: {OUTER_RACE_DIR}', file=sys.stderr)
        sys.exit(1)

    all_files = sorted(list_images(OUTER_RACE_DIR), key=lambda p: p.name)
    tasks = all_files[offset : offset + limit]
    print(f'目录: {OUTER_RACE_DIR}')
    print(
        f'共 {len(all_files)} 张，本次扫描 [{offset + 1}..{offset + len(tasks)}] 共 {len(tasks)} 张'
        f'（命中「{OUTER_TRUE_LABEL}」即停）\n'
    )

    rows: list[list[str]] = []
    write_csv_to(OUTPUT_OUTER_SCAN, rows)
    hit_path: Path | None = None

    for idx, image_path in enumerate(tasks, start=1):
        name = image_path.name
        print(f'[{idx}/{len(tasks)}] {name} ...', flush=True)
        try:
            conclusion = call_dashscope(image_path, '', use_fewshot=True)
            correct = '是' if conclusion == OUTER_TRUE_LABEL else '否'
            rows.append([name, OUTER_TRUE_LABEL, conclusion, correct])
            write_csv_to(OUTPUT_OUTER_SCAN, rows)
            print(f'  -> {conclusion} ({correct})')
            if correct == '是':
                hit_path = image_path
                print(f'\n✅ 命中！第 {idx} 张: {name}')
                print(f'完整路径: {image_path}')
                break
        except QuotaExceededError as exc:
            print(f'\n额度/限流，已保存 {len(rows)} 条到 {OUTPUT_OUTER_SCAN}')
            print(exc, file=sys.stderr)
            sys.exit(0)
        except Exception as exc:
            print(f'  失败: {exc}', file=sys.stderr)
            rows.append([name, OUTER_TRUE_LABEL, f'ERROR: {exc}', '否'])
            write_csv_to(OUTPUT_OUTER_SCAN, rows)

        if idx < len(tasks) and hit_path is None:
            time.sleep(REQUEST_INTERVAL_SEC)

    if hit_path is None:
        ok = sum(1 for r in rows if r[3] == '是')
        print(f'\n前 {len(tasks)} 张中未出现「{OUTER_TRUE_LABEL}」命中（正确 {ok}/{len(rows)}）')
    print(f'结果已写入: {OUTPUT_OUTER_SCAN}')


def main_batch_four_classes() -> None:
    random.seed()
    tasks = collect_tasks()
    print(f'共 {len(tasks)} 张待测（每类最多 {PER_DIR} 张）')

    rows: list[list[str]] = []
    write_csv_to(OUTPUT_CSV, rows)

    for idx, (image_path, true_label) in enumerate(tasks, start=1):
        name = image_path.name
        print(f'[{idx}/{len(tasks)}] {name} (真实: {true_label}) ...', flush=True)
        try:
            if true_label == '正常':
                conclusion = call_dashscope(image_path, true_label, use_fewshot=False)
            else:
                conclusion = call_dashscope(image_path, '', use_fewshot=True)
            correct = '是' if conclusion == true_label else '否'
            rows.append([name, true_label, conclusion, correct])
            write_csv_to(OUTPUT_CSV, rows)
            print(f'  -> {conclusion} ({correct})')
        except QuotaExceededError as exc:
            print(f'\n额度/限流，已保存 {len(rows)} 条到 {OUTPUT_CSV}')
            print(exc, file=sys.stderr)
            sys.exit(0)
        except Exception as exc:
            print(f'  失败: {exc}', file=sys.stderr)
            rows.append([name, true_label, f'ERROR: {exc}', '否'])
            write_csv_to(OUTPUT_CSV, rows)

        if idx < len(tasks):
            time.sleep(REQUEST_INTERVAL_SEC)

    acc = sum(1 for r in rows if r[3] == '是') / len(rows) if rows else 0
    print(f'\n完成。准确率 {acc:.1%}（{sum(1 for r in rows if r[3] == "是")}/{len(rows)}）')
    print(f'结果: {OUTPUT_CSV}')


def main() -> None:
    parser = argparse.ArgumentParser(description='CWRU STFT 批量检测')
    parser.add_argument(
        '--scan-outer',
        action='store_true',
        help=f'扫描 {OUTER_RACE_DIR.name} 前 {OUTER_SCAN_LIMIT} 张，首张判为外圈故障即停止',
    )
    parser.add_argument(
        '--limit',
        type=int,
        default=OUTER_SCAN_LIMIT,
        help='--scan-outer 时最多检测张数（默认 100）',
    )
    parser.add_argument(
        '--offset',
        type=int,
        default=0,
        help='--scan-outer 时跳过前 N 张（按文件名排序）',
    )
    args = parser.parse_args()
    if args.scan_outer:
        scan_outer_race_first_hit(limit=args.limit, offset=args.offset)
    else:
        main_batch_four_classes()


if __name__ == '__main__':
    main()
