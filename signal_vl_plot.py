"""
Qwen2.5-VL 友好的 STFT 时频图渲染（dB + turbo + 固定动态范围 + 坐标轴/色条）
供 backend.py 与 CWRU 生成脚本共用。
"""

from __future__ import annotations

import io
import os
from typing import Optional, Union

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

FMAX_HZ = 5000
VMIN_DB = -80
VMAX_DB = 0


def save_plot(t: np.ndarray, f: np.ndarray, magnitude: np.ndarray, save_path: str) -> None:
    """保存适合 Qwen2.5-VL 的 STFT 时频图到文件。"""
    png_bytes = render_stft_vl_png(t, f, magnitude)
    os.makedirs(os.path.dirname(os.path.abspath(save_path)), exist_ok=True)
    with open(save_path, "wb") as fp:
        fp.write(png_bytes)


def render_stft_vl_png(
    t: np.ndarray,
    f: np.ndarray,
    magnitude: np.ndarray,
    *,
    fmax_hz: float = FMAX_HZ,
    title: str = "STFT Spectrogram",
) -> bytes:
    """渲染 STFT 图为 PNG 字节（用于 base64 或写盘）。"""
    magnitude_db = 20 * np.log10(np.asarray(magnitude, dtype=np.float64) + 1e-8)

    band = f <= fmax_hz
    f_plot = f[band]
    z_plot = magnitude_db[band, :]

    fig, ax = plt.subplots(figsize=(8, 4), dpi=180)
    pcm = ax.pcolormesh(
        t,
        f_plot,
        z_plot,
        shading="gouraud",
        cmap="turbo",
        vmin=VMIN_DB,
        vmax=VMAX_DB,
    )
    ax.set_xlabel("Time (s)", fontsize=10)
    ax.set_ylabel("Frequency (Hz)", fontsize=10)
    ax.set_title(title, fontsize=11)
    cbar = fig.colorbar(pcm, ax=ax)
    cbar.set_label("Amplitude (dB)")
    fig.tight_layout()

    buf = io.BytesIO()
    fig.savefig(buf, format="png", bbox_inches="tight", pad_inches=0.1)
    plt.close(fig)
    buf.seek(0)
    return buf.read()


def save_plot_from_stft(
    f: np.ndarray,
    t: np.ndarray,
    zxx: np.ndarray,
    save_path: str,
    *,
    title: str = "STFT Spectrogram",
) -> None:
    """兼容旧接口：f, t, STFT 复数/幅度矩阵 → PNG。"""
    magnitude = np.abs(zxx)
    png_bytes = render_stft_vl_png(t, f, magnitude, title=title)
    os.makedirs(os.path.dirname(os.path.abspath(save_path)), exist_ok=True)
    with open(save_path, "wb") as fp:
        fp.write(png_bytes)
