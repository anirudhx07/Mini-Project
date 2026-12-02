"""SQLite-backed Mission & Event Logger for COCKPIT (preserves existing mission_logs data)."""

import csv
import io
import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional


class EventLogger:
    """Thread-safe SQLite logger for missions, system, ESP32, camera, and AI events."""

    def __init__(self, db_path: Path, socketio=None):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._socketio = socketio
        self._active_mission_id: Optional[str] = None
        self._init_db()

    def set_socketio(self, socketio):
        self._socketio = socketio

    def _get_conn(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self):
        with self._lock:
            with self._get_conn() as conn:
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS mission_logs (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        timestamp TEXT NOT NULL,
                        category TEXT NOT NULL,
                        level TEXT NOT NULL,
                        message TEXT NOT NULL,
                        image_ref TEXT DEFAULT ''
                    )
                    """
                )
                # Safe non-destructive migration to add mission_id if absent
                cols = [r["name"] for r in conn.execute("PRAGMA table_info(mission_logs)").fetchall()]
                if "mission_id" not in cols:
                    conn.execute("ALTER TABLE mission_logs ADD COLUMN mission_id TEXT DEFAULT ''")

                conn.execute("CREATE INDEX IF NOT EXISTS idx_logs_ts ON mission_logs(timestamp)")
                conn.execute("CREATE INDEX IF NOT EXISTS idx_logs_cat ON mission_logs(category)")

                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS missions (
                        mission_id TEXT PRIMARY KEY,
                        start_time TEXT NOT NULL,
                        end_time TEXT DEFAULT '',
                        status TEXT NOT NULL,
                        notes TEXT DEFAULT ''
                    )
                    """
                )
                conn.commit()

    def get_active_mission_id(self) -> Optional[str]:
        with self._lock:
            return self._active_mission_id

    def start_mission(self, notes: str = "") -> Dict[str, Any]:
        """Create and activate a new mission session record."""
        now_str = datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S")
        mission_id = f"MSN-{datetime.now().strftime('%Y%m%d-%H%M%S')}"
        with self._lock:
            # Close previous active mission if any
            if self._active_mission_id:
                with self._get_conn() as conn:
                    conn.execute(
                        "UPDATE missions SET end_time = ?, status = 'COMPLETED' WHERE mission_id = ? AND end_time = ''",
                        (now_str, self._active_mission_id),
                    )
                    conn.commit()
            self._active_mission_id = mission_id
            with self._get_conn() as conn:
                conn.execute(
                    "INSERT OR REPLACE INTO missions (mission_id, start_time, end_time, status, notes) VALUES (?, ?, '', 'ACTIVE', ?)",
                    (mission_id, now_str, notes or "Ground Station Session"),
                )
                conn.commit()
        self.log("SYSTEM", f"Mission {mission_id} started", level="INFO")
        return {"mission_id": mission_id, "start_time": now_str, "status": "ACTIVE", "notes": notes}

    def end_mission(self, mission_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
        """Close the active or specified mission session."""
        now_str = datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S")
        with self._lock:
            target = mission_id or self._active_mission_id
            if not target:
                return None
            with self._get_conn() as conn:
                conn.execute(
                    "UPDATE missions SET end_time = ?, status = 'COMPLETED' WHERE mission_id = ?",
                    (now_str, target),
                )
                row = conn.execute("SELECT * FROM missions WHERE mission_id = ?", (target,)).fetchone()
                conn.commit()
            if target == self._active_mission_id:
                self._active_mission_id = None
            return dict(row) if row else None

    def list_missions(self, limit: int = 50) -> List[Dict[str, Any]]:
        """List missions with computed event counts, captured images, and duration."""
        with self._lock:
            with self._get_conn() as conn:
                rows = conn.execute(
                    "SELECT mission_id, start_time, end_time, status, notes FROM missions ORDER BY start_time DESC LIMIT ?",
                    (max(1, min(int(limit), 200)),),
                ).fetchall()
                result: List[Dict[str, Any]] = []
                for r in rows:
                    m = dict(r)
                    mid = m["mission_id"]
                    counts = conn.execute(
                        """
                        SELECT
                            COUNT(*) as total_events,
                            SUM(CASE WHEN category = 'ESP32' THEN 1 ELSE 0 END) as esp32_events,
                            SUM(CASE WHEN category IN ('CAMERA', 'CAM_USB') THEN 1 ELSE 0 END) as camera_events,
                            SUM(CASE WHEN category = 'AI' THEN 1 ELSE 0 END) as ai_events,
                            SUM(CASE WHEN image_ref != '' THEN 1 ELSE 0 END) as captures_count
                        FROM mission_logs WHERE mission_id = ?
                        """,
                        (mid,),
                    ).fetchone()
                    m["total_events"] = counts["total_events"] or 0
                    m["esp32_events"] = counts["esp32_events"] or 0
                    m["camera_events"] = counts["camera_events"] or 0
                    m["ai_events"] = counts["ai_events"] or 0
                    m["captures_count"] = counts["captures_count"] or 0
                    m["duration_sec"] = self._calc_duration_sec(m["start_time"], m["end_time"])
                    result.append(m)
                return result

    @staticmethod
    def _calc_duration_sec(start_str: str, end_str: str) -> Optional[int]:
        try:
            t0 = datetime.strptime(start_str, "%Y-%m-%d %H:%M:%S")
            t1 = datetime.strptime(end_str, "%Y-%m-%d %H:%M:%S") if end_str else datetime.now()
            return max(0, int((t1 - t0).total_seconds()))
        except Exception:
            return None

    def get_mission_details(self, mission_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            with self._get_conn() as conn:
                row = conn.execute("SELECT * FROM missions WHERE mission_id = ?", (mission_id,)).fetchone()
                if not row:
                    return None
                logs = conn.execute(
                    "SELECT id, timestamp, category, level, message, image_ref, mission_id FROM mission_logs WHERE mission_id = ? ORDER BY id DESC LIMIT 500",
                    (mission_id,),
                ).fetchall()
                data = dict(row)
                data["duration_sec"] = self._calc_duration_sec(data["start_time"], data["end_time"])
                data["events"] = [dict(l) for l in logs]
                return data

    def delete_mission(self, mission_id: str) -> bool:
        with self._lock:
            with self._get_conn() as conn:
                conn.execute("DELETE FROM mission_logs WHERE mission_id = ?", (mission_id,))
                cur = conn.execute("DELETE FROM missions WHERE mission_id = ?", (mission_id,))
                conn.commit()
                if self._active_mission_id == mission_id:
                    self._active_mission_id = None
                return cur.rowcount > 0

    def log(
        self,
        category: str,
        message: str,
        level: str = "INFO",
        image_ref: str = "",
        broadcast: bool = True,
    ) -> Dict[str, Any]:
        """Persist an event and optionally broadcast it via WebSocket."""
        ts = datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S")
        with self._lock:
            mid = self._active_mission_id or ""
            entry = {
                "timestamp": ts,
                "category": category.upper(),
                "level": level.upper(),
                "message": message,
                "image_ref": image_ref or "",
                "mission_id": mid,
            }
            with self._get_conn() as conn:
                cur = conn.execute(
                    """
                    INSERT INTO mission_logs (timestamp, category, level, message, image_ref, mission_id)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (entry["timestamp"], entry["category"], entry["level"], entry["message"], entry["image_ref"], mid),
                )
                entry["id"] = cur.lastrowid
                conn.commit()

        if broadcast and self._socketio is not None:
            try:
                self._socketio.emit("event_log", entry)
            except Exception:
                pass
        return entry

    def query(
        self,
        search: str = "",
        category: str = "",
        level: str = "",
        mission_id: str = "",
        date_from: str = "",
        date_to: str = "",
        limit: int = 200,
    ) -> List[Dict[str, Any]]:
        """Query mission logs with optional filters."""
        clauses = []
        params: List[Any] = []

        if search:
            clauses.append("(message LIKE ? OR image_ref LIKE ?)")
            like_q = f"%{search}%"
            params.extend([like_q, like_q])
        if category and category.upper() != "ALL":
            clauses.append("category = ?")
            params.append(category.upper())
        if level and level.upper() != "ALL":
            clauses.append("level = ?")
            params.append(level.upper())
        if mission_id and mission_id.upper() != "ALL":
            clauses.append("mission_id = ?")
            params.append(mission_id)
        if date_from:
            clauses.append("timestamp >= ?")
            params.append(date_from)
        if date_to:
            clauses.append("timestamp <= ?")
            params.append(f"{date_to} 23:59:59")

        where_sql = ("WHERE " + " AND ".join(clauses)) if clauses else ""
        sql = f"SELECT id, timestamp, category, level, message, image_ref, mission_id FROM mission_logs {where_sql} ORDER BY id DESC LIMIT ?"
        params.append(max(1, min(int(limit), 2000)))

        with self._lock:
            with self._get_conn() as conn:
                rows = conn.execute(sql, params).fetchall()
                return [dict(r) for r in rows]

    def clear(self) -> int:
        """Delete all mission log records and return deleted count."""
        with self._lock:
            with self._get_conn() as conn:
                cur = conn.execute("DELETE FROM mission_logs")
                deleted = cur.rowcount
                conn.commit()
                return deleted

    def export_csv(self, **filters) -> str:
        rows = self.query(limit=2000, **filters)
        output = io.StringIO()
        writer = csv.DictWriter(
            output,
            fieldnames=["id", "timestamp", "mission_id", "category", "level", "message", "image_ref"],
        )
        writer.writeheader()
        for row in rows:
            writer.writerow(row)
        return output.getvalue()

    def export_json(self, **filters) -> str:
        rows = self.query(limit=2000, **filters)
        return json.dumps({"exported_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "logs": rows}, indent=2)
