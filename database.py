"""检测记录 SQLite 存储（inspection.db）"""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import date, datetime
from pathlib import Path
from typing import Any, Optional

DB_PATH = Path(__file__).resolve().parent / "inspection.db"

CREATE_SQL = """
CREATE TABLE IF NOT EXISTS inspection_records (
    id TEXT PRIMARY KEY,
    recorded_at TEXT NOT NULL,
    device_code TEXT,
    device_label TEXT,
    line TEXT,
    station TEXT,
    fault_type TEXT,
    model_conclusion TEXT,
    confidence REAL,
    risk_level TEXT,
    details TEXT,
    suggestion TEXT,
    scores TEXT,
    channel TEXT
);
CREATE INDEX IF NOT EXISTS idx_records_recorded_at ON inspection_records(recorded_at);
CREATE INDEX IF NOT EXISTS idx_records_device_code ON inspection_records(device_code);
CREATE INDEX IF NOT EXISTS idx_records_fault_type ON inspection_records(fault_type);
"""


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with _connect() as conn:
        conn.executescript(CREATE_SQL)
        conn.commit()


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    d = dict(row)
    scores_raw = d.get("scores")
    if scores_raw:
        try:
            d["scores"] = json.loads(scores_raw)
        except json.JSONDecodeError:
            d["scores"] = {}
    else:
        d["scores"] = {}
    return d


def insert_record(payload: dict[str, Any]) -> dict[str, Any]:
    init_db()
    record_id = str(payload.get("id") or uuid.uuid4().hex)
    recorded_at = str(payload.get("recorded_at") or datetime.now().isoformat())
    scores = payload.get("scores")
    scores_text = json.dumps(scores, ensure_ascii=False) if scores is not None else None

    row = {
        "id": record_id,
        "recorded_at": recorded_at,
        "device_code": payload.get("device_code"),
        "device_label": payload.get("device_label"),
        "line": payload.get("line"),
        "station": payload.get("station"),
        "fault_type": payload.get("fault_type"),
        "model_conclusion": payload.get("model_conclusion"),
        "confidence": payload.get("confidence"),
        "risk_level": payload.get("risk_level"),
        "details": payload.get("details"),
        "suggestion": payload.get("suggestion"),
        "scores": scores_text,
        "channel": payload.get("channel"),
    }

    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO inspection_records (
                id, recorded_at, device_code, device_label, line, station,
                fault_type, model_conclusion, confidence, risk_level,
                details, suggestion, scores, channel
            ) VALUES (
                :id, :recorded_at, :device_code, :device_label, :line, :station,
                :fault_type, :model_conclusion, :confidence, :risk_level,
                :details, :suggestion, :scores, :channel
            )
            """,
            row,
        )
        conn.commit()

    out = dict(row)
    out["scores"] = scores if isinstance(scores, dict) else {}
    return out


def list_records(
    device_code: Optional[str] = None,
    fault_type: Optional[str] = None,
) -> list[dict[str, Any]]:
    init_db()
    sql = "SELECT * FROM inspection_records WHERE 1=1"
    params: list[Any] = []
    if device_code:
        sql += " AND device_code = ?"
        params.append(device_code)
    if fault_type:
        sql += " AND fault_type = ?"
        params.append(fault_type)
    sql += " ORDER BY recorded_at DESC"

    with _connect() as conn:
        rows = conn.execute(sql, params).fetchall()
    return [_row_to_dict(r) for r in rows]


def list_today_records() -> list[dict[str, Any]]:
    init_db()
    today = date.today().isoformat()
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT * FROM inspection_records
            WHERE recorded_at LIKE ?
            ORDER BY recorded_at DESC
            """,
            (f"{today}%",),
        ).fetchall()
    return [_row_to_dict(r) for r in rows]


def list_recent_records(n: int = 50) -> list[dict[str, Any]]:
    init_db()
    limit = max(1, min(int(n), 500))
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT * FROM inspection_records
            ORDER BY recorded_at DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [_row_to_dict(r) for r in rows]
