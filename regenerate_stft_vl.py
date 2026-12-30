#!/usr/bin/env python3
"""
仅重新生成 CWRU 四类 STFT 图（VL 友好：dB + turbo + 固定动态范围 + 坐标轴）。
不调用云端 API。运行前请确认已安装：pip install numpy scipy matplotlib scipy.io (scipy.io via scipy).

用法（在项目根目录）：
  .venv/bin/python regenerate_stft_vl.py

或指定输出目录：
  CWRU_SAVE_ROOT=/path/to/CWRU_Processed_Images .venv/bin/python regenerate_stft_vl.py
"""
from __future__ import annotations

import os
import re
import sys

import numpy as np
import scipy.io as sio
from scipy.signal import stft

_ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _ROOT)
from signal_vl_plot import save_plot_from_stft  # noqa: E402

RAW_DATA_ROOT = os.environ.get(
    "CWRU_RAW_ROOT",
    "/Users/dduoduo/Desktop/毕业设计/归档/数据/CWRU-dataset-main",
)
SAVE_ROOT = os.environ.get(
    "CWRU_SAVE_ROOT",
    "/Users/dduoduo/PycharmProjects/Bearing_Anomaly_Detection/scripts/CWRU/CWRU_Processed_Images",
)

FS = 12000
WIN_LEN = 1024
NPERSEG = 256

TASKS = {
    "normal": "Normal",
    "inner_race": "12k_Drive_End_Bearing_Fault_Data/IR",
    "outer_race": "12k_Drive_End_Bearing_Fault_Data/OR",
    "ball": "12k_Drive_End_Bearing_Fault_Data/B",
}


def get_de_signal(mat_dict):
    for key in mat_dict.keys():
        if "DE_time" in key:
            return mat_dict[key].flatten()
    return None


def safe_image_name(mat_file, segment_idx, rel_subdir=""):
    stem = mat_file[:-4] if mat_file.lower().endswith(".mat") else mat_file
    parts = [p for p in [rel_subdir.replace(os.sep, "__"), stem] if p]
    raw = "__".join(parts) + f"_{segment_idx}"
    return re.sub(r"[^\w.\-]+", "_", raw) + ".png"


def main():
    if not os.path.isdir(RAW_DATA_ROOT):
        print(f"❌ 原始数据不存在: {RAW_DATA_ROOT}")
        sys.exit(1)

    print(f"RAW: {RAW_DATA_ROOT}")
    print(f"OUT: {SAVE_ROOT}/stft/{{normal,inner_race,outer_race,ball}}")
    print("绘图: signal_vl_plot.py (dB, turbo, vmin=-80, vmax=0, dpi=180)\n")

    total = 0
    for label, rel_path in TASKS.items():
        abs_path = os.path.join(RAW_DATA_ROOT, rel_path)
        out_dir = os.path.join(SAVE_ROOT, "stft", label)
        os.makedirs(out_dir, exist_ok=True)
        n = 0

        for root, _dirs, files in os.walk(abs_path):
            for file in files:
                if not file.endswith(".mat"):
                    continue
                mat = sio.loadmat(os.path.join(root, file))
                sig = get_de_signal(mat)
                if sig is None:
                    continue

                rel_sub = os.path.relpath(root, abs_path)
                if rel_sub == ".":
                    rel_sub = ""

                for i in range(0, min(len(sig) - WIN_LEN, WIN_LEN * 20), WIN_LEN):
                    segment = sig[i : i + WIN_LEN]
                    seg_idx = i // WIN_LEN
                    base_name = safe_image_name(file, seg_idx, rel_sub)
                    f, t, zxx = stft(segment, fs=FS, nperseg=NPERSEG)
                    save_plot_from_stft(
                        f,
                        t,
                        zxx,
                        os.path.join(out_dir, base_name),
                        title="STFT Spectrogram (CWRU 12kHz DE)",
                    )
                    n += 1
                    total += 1

        print(f"  ✅ {label}: {n} 张 → {out_dir}")

    print(f"\n完成，共 {total} 张 STFT（含 normal / inner_race / outer_race / ball）")


if __name__ == "__main__":
    main()
