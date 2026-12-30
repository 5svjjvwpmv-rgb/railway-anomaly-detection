"""
轨道交通振动 CSV → STFT + 静态站点 + 检测记录 API（SQLite）

启动：
  cd rail-detection\\ 2
  bash serve.sh
"""

from __future__ import annotations

import base64
import io
from pathlib import Path
from typing import Any, Optional

import numpy as np
import pandas as pd
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from scipy import stats
from scipy.signal import stft

from database import init_db, insert_record, list_records, list_recent_records, list_today_records
from signal_vl_plot import render_stft_vl_png

ROOT_DIR = Path(__file__).resolve().parent

app = FastAPI(title="Rail Detection Signal API", version="1.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

FS = 42000
NPERSEG = 4096
FMAX_HZ = 5000


class RecordIn(BaseModel):
    id: Optional[str] = None
    recorded_at: Optional[str] = None
    device_code: Optional[str] = None
    device_label: Optional[str] = None
    line: Optional[str] = None
    station: Optional[str] = None
    fault_type: Optional[str] = None
    model_conclusion: Optional[str] = None
    confidence: Optional[float] = None
    risk_level: Optional[str] = None
    details: Optional[str] = None
    suggestion: Optional[str] = None
    scores: Optional[dict[str, Any]] = None
    channel: Optional[str] = None


@app.on_event("startup")
def on_startup() -> None:
    init_db()


def _find_column(df: pd.DataFrame, *candidates: str) -> Optional[str]:
    lower_map = {c.lower().strip(): c for c in df.columns}
    for name in candidates:
        key = name.lower().strip()
        if key in lower_map:
            return lower_map[key]
    return None


def _to_numeric_series(df: pd.DataFrame, col: str) -> np.ndarray:
    s = pd.to_numeric(df[col], errors="coerce").dropna()
    if s.empty:
        raise ValueError(f"列「{col}」无有效数值")
    return s.to_numpy(dtype=np.float64)


def _compute_features(acc: np.ndarray, temp_col: Optional[str], df: pd.DataFrame) -> dict:
    rms = float(np.sqrt(np.mean(acc**2)))
    peak = float(np.max(np.abs(acc)))
    kurtosis = float(stats.kurtosis(acc, fisher=False))
    if temp_col:
        temp_s = pd.to_numeric(df[temp_col], errors="coerce").dropna()
        temp = float(temp_s.mean()) if not temp_s.empty else 0.0
    else:
        temp = 0.0
    return {"rms": rms, "peak": peak, "kurtosis": kurtosis, "temp": temp}


def _stft_to_base64(acc: np.ndarray) -> str:
    f, t, zxx = stft(acc, fs=FS, nperseg=NPERSEG)
    magnitude = np.abs(zxx)
    png_bytes = render_stft_vl_png(
        t,
        f,
        magnitude,
        fmax_hz=FMAX_HZ,
        title="STFT Spectrogram (Ottawa 42kHz)",
    )
    return base64.b64encode(png_bytes).decode("ascii")


@app.get("/api")
def api_info():
    return {
        "service": "rail-detection-signal",
        "endpoints": [
            "POST /process_csv",
            "POST /records",
            "GET /records",
            "GET /records/today",
            "GET /records/recent",
        ],
    }


@app.get("/")
def root_redirect():
    return RedirectResponse(url="/index.html")


@app.post("/records")
def create_record(body: RecordIn):
    try:
        return insert_record(body.model_dump(exclude_none=True))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/records")
def get_records(
    device_code: Optional[str] = Query(None, alias="device_code"),
    fault_type: Optional[str] = Query(None, alias="fault_type"),
):
    return list_records(device_code=device_code, fault_type=fault_type)


@app.get("/records/today")
def get_records_today():
    return list_today_records()


@app.get("/records/recent")
def get_records_recent(n: int = Query(50, ge=1, le=500)):
    return list_recent_records(n)


@app.post("/process_csv")
async def process_csv(file: UploadFile = File(...)):
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="请上传 CSV 文件")

    try:
        raw = await file.read()
        df = pd.read_csv(io.BytesIO(raw))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"CSV 解析失败: {e}") from e

    if df.empty:
        raise HTTPException(status_code=400, detail="CSV 为空")

    acc_col = _find_column(df, "Accelerometer", "accelerometer", "accel")
    if not acc_col:
        raise HTTPException(status_code=400, detail="未找到 Accelerometer 列")

    temp_col = _find_column(
        df,
        "Temperature Difference",
        "temperature difference",
        "temp_diff",
        "TemperatureDifference",
    )

    try:
        acc = _to_numeric_series(df, acc_col)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    if len(acc) < NPERSEG:
        raise HTTPException(
            status_code=400,
            detail=f"Accelerometer 有效点数过少（需至少 {NPERSEG} 点）",
        )

    try:
        features = _compute_features(acc, temp_col, df)
        image_b64 = _stft_to_base64(acc)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"信号处理失败: {e}") from e

    return {
        "image_base64": image_b64,
        "rms": features["rms"],
        "peak": features["peak"],
        "kurtosis": features["kurtosis"],
        "temp": features["temp"],
    }


EXAMPLES_DIR = ROOT_DIR / "examples"
if EXAMPLES_DIR.is_dir():
    app.mount("/examples", StaticFiles(directory=str(EXAMPLES_DIR)), name="examples")

app.mount("/", StaticFiles(directory=str(ROOT_DIR), html=True), name="site")
