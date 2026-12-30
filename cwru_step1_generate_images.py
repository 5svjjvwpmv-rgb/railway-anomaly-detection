"""
CWRU .mat → VL 友好 STFT / 包络时频图
运行：python cwru_step1_generate_images.py
（请在项目根目录执行，或 PyCharm 中运行本文件）
"""

from __future__ import annotations

import os
import re
import sys

import numpy as np
import scipy.io as sio
from scipy.signal import butter, filtfilt, hilbert, stft

# 允许从 rail-detection 2 根目录导入 signal_vl_plot
_ROOT = os.path.dirname(os.path.abspath(__file__))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from signal_vl_plot import save_plot_from_stft  # noqa: E402

RAW_DATA_ROOT = os.environ.get(
    "CWRU_RAW_ROOT",
    "/Users/dduoduo/Desktop/毕业设计/归档/数据/CWRU-dataset-main",
)
_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SAVE_ROOT = os.path.join(_SCRIPT_DIR, "CWRU_Processed_Images")
# 若在 PyCharm 工程下运行，输出到 scripts/CWRU/CWRU_Processed_Images
_PYCHARM_SAVE = "/Users/dduoduo/PycharmProjects/Bearing_Anomaly_Detection/scripts/CWRU/CWRU_Processed_Images"
if os.path.isdir(os.path.dirname(_PYCHARM_SAVE)):
    SAVE_ROOT = _PYCHARM_SAVE

FS = 12000
WIN_LEN = 1024
GENERATE_ENVELOPE = True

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


def get_envelope(sig):
    nyq = 0.5 * FS
    b, a = butter(4, [2000 / nyq, 5000 / nyq], btype="band")
    filt = filtfilt(b, a, sig)
    return np.abs(hilbert(filt))


def main():
    if not os.path.isdir(RAW_DATA_ROOT):
        raise FileNotFoundError(f"原始数据目录不存在：{RAW_DATA_ROOT}")

    saved_count = 0
    for label, rel_path in TASKS.items():
        abs_path = os.path.join(RAW_DATA_ROOT, rel_path)
        os.makedirs(os.path.join(SAVE_ROOT, "stft", label), exist_ok=True)
        if GENERATE_ENVELOPE:
            os.makedirs(os.path.join(SAVE_ROOT, "envelope", label), exist_ok=True)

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

                    f, t, zxx = stft(segment, fs=FS, nperseg=256)
                    save_plot_from_stft(
                        f,
                        t,
                        zxx,
                        os.path.join(SAVE_ROOT, "stft", label, base_name),
                        title="STFT Spectrogram (CWRU 12kHz DE)",
                    )
                    saved_count += 1

                    if GENERATE_ENVELOPE:
                        env = get_envelope(segment)
                        f_e, t_e, zxx_e = stft(env, fs=FS, nperseg=256)
                        save_plot_from_stft(
                            f_e[f_e < 500],
                            t_e,
                            zxx_e[f_e < 500, :],
                            os.path.join(SAVE_ROOT, "envelope", label, base_name),
                            title="Envelope STFT (CWRU)",
                        )
                        saved_count += 1

    print(f"✅ CWRU 图像生成完毕！共保存 {saved_count} 张 → {SAVE_ROOT}")
    if saved_count == 0:
        print("⚠️ 未生成任何图片：请确认 RAW_DATA_ROOT 下是否有 .mat 且含 DE_time。")


if __name__ == "__main__":
    main()
