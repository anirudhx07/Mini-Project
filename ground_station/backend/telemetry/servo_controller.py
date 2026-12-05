"""Rate-limited, non-blocking ESP32 DevKit Pan/Tilt Servo Controller (GPIO25 MG90S + GPIO26 SG90)."""

import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from typing import Any, Dict, Optional, Tuple


class ServoController:
    """Dispatches clamped, deadband-filtered, rate-limited GET /api/servo?pan=..&tilt=.. commands."""

    def __init__(
        self,
        esp32_ip: str = "",
        timeout_sec: float = 1.2,
        min_interval_sec: float = 0.15,
        deadband_px: int = 24,
        event_logger=None,
        socketio=None,
    ):
        self._lock = threading.Lock()
        self.esp32_ip = (esp32_ip or "").strip()
        self.timeout_sec = max(0.3, min(float(timeout_sec), 5.0))
        self.min_interval_sec = max(0.05, min(float(min_interval_sec), 2.0))
        self.deadband_px = max(4, min(int(deadband_px), 150))
        self.gain_pan = 0.045
        self.gain_tilt = 0.045
        self.invert_pan = False
        self.invert_tilt = False

        self.pan = 90
        self.tilt = 90
        self.auto_track = False

        self._event_logger = event_logger
        self._socketio = socketio

        self._last_sent_mono = 0.0
        self._last_sent_pan: Optional[int] = None
        self._last_sent_tilt: Optional[int] = None
        self._connected = False
        self._last_status = "UNCONFIGURED" if not self.esp32_ip else "IDLE"
        self._last_error = ""
        self._last_command_ts = ""
        self._command_count = 0

        self._pending: Optional[Tuple[int, int, str]] = None
        self._wake = threading.Event()
        self._running = True
        self._worker = threading.Thread(target=self._dispatch_loop, name="ServoDispatchWorker", daemon=True)
        self._worker.start()

    def set_socketio(self, socketio) -> None:
        self._socketio = socketio

    def stop(self) -> None:
        self._running = False
        self._wake.set()
        if self._worker.is_alive():
            self._worker.join(timeout=1.5)

    def configure(
        self,
        esp32_ip: Optional[str] = None,
        auto_track: Optional[bool] = None,
        deadband_px: Optional[int] = None,
        min_interval_sec: Optional[float] = None,
        gain_pan: Optional[float] = None,
        gain_tilt: Optional[float] = None,
        invert_pan: Optional[bool] = None,
        invert_tilt: Optional[bool] = None,
    ) -> None:
        with self._lock:
            if esp32_ip is not None:
                self.esp32_ip = esp32_ip.strip()
                if not self.esp32_ip:
                    self._connected = False
                    self._last_status = "UNCONFIGURED"
                    self._last_error = ""
                elif self._last_status == "UNCONFIGURED":
                    self._last_status = "IDLE"
            if auto_track is not None:
                self.auto_track = bool(auto_track)
            if deadband_px is not None:
                self.deadband_px = max(4, min(int(deadband_px), 150))
            if min_interval_sec is not None:
                self.min_interval_sec = max(0.05, min(float(min_interval_sec), 2.0))
            if gain_pan is not None:
                self.gain_pan = max(0.005, min(float(gain_pan), 0.25))
            if gain_tilt is not None:
                self.gain_tilt = max(0.005, min(float(gain_tilt), 0.25))
            if invert_pan is not None:
                self.invert_pan = bool(invert_pan)
            if invert_tilt is not None:
                self.invert_tilt = bool(invert_tilt)
        self._emit_status()

    @staticmethod
    def clamp_angle(val: Any) -> int:
        return max(0, min(180, int(round(float(val)))))

    def set_angles(self, pan: Any, tilt: Any, source: str = "manual") -> Tuple[bool, str]:
        p = self.clamp_angle(pan)
        t = self.clamp_angle(tilt)
        with self._lock:
            self.pan = p
            self.tilt = t
            ip = self.esp32_ip
            if not ip:
                self._connected = False
                self._last_status = "UNCONFIGURED"
                self._last_error = "ESP32 DevKit IP is not configured in System Settings"
                msg = self._last_error
                self._emit_status()
                return False, msg

            now = time.monotonic()
            if source != "manual" and (now - self._last_sent_mono) < self.min_interval_sec:
                return True, "Rate-limited"
            if source != "manual" and p == self._last_sent_pan and t == self._last_sent_tilt:
                return True, "Within deadband"

            self._pending = (p, t, source)
        self._wake.set()
        return True, f"Servo queued: pan={p}, tilt={t}"

    def center(self) -> Tuple[bool, str]:
        return self.set_angles(90, 90, source="manual")

    def track_target(self, bbox: Tuple[int, int, int, int], frame_w: int, frame_h: int) -> None:
        if frame_w <= 0 or frame_h <= 0:
            return
        with self._lock:
            if not self.auto_track or not self.esp32_ip:
                return
            cx = (bbox[0] + bbox[2]) / 2.0
            cy = (bbox[1] + bbox[3]) / 2.0
            dx = cx - (frame_w / 2.0)
            dy = cy - (frame_h / 2.0)

            next_pan = self.pan
            next_tilt = self.tilt
            moved = False

            if abs(dx) > self.deadband_px:
                sign_p = 1.0 if self.invert_pan else -1.0
                next_pan = self.clamp_angle(self.pan + sign_p * dx * self.gain_pan)
                if next_pan != self.pan:
                    moved = True

            if abs(dy) > self.deadband_px:
                sign_t = 1.0 if self.invert_tilt else -1.0
                next_tilt = self.clamp_angle(self.tilt + sign_t * dy * self.gain_tilt)
                if next_tilt != self.tilt:
                    moved = True

        if moved:
            self.set_angles(next_pan, next_tilt, source="auto_track")

    def _dispatch_loop(self) -> None:
        while self._running:
            self._wake.wait(timeout=0.5)
            self._wake.clear()
            if not self._running:
                break

            with self._lock:
                cmd = self._pending
                self._pending = None
                ip = self.esp32_ip
                timeout = self.timeout_sec
            if cmd is None or not ip:
                continue

            pan, tilt, source = cmd
            url = f"http://{ip}/api/servo?pan={pan}&tilt={tilt}"
            now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            try:
                req = urllib.request.Request(url, method="GET")
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    ok = 200 <= getattr(resp, "status", 200) < 400
                with self._lock:
                    self._last_sent_mono = time.monotonic()
                    self._last_sent_pan = pan
                    self._last_sent_tilt = tilt
                    self._connected = ok
                    self._last_status = "ONLINE" if ok else "ERROR"
                    self._last_error = "" if ok else f"HTTP {getattr(resp, 'status', 500)}"
                    self._last_command_ts = now_str
                    self._command_count += 1
            except Exception as exc:
                err_txt = f"ESP32 DevKit servo unreachable ({ip}): {exc}"
                should_log = False
                with self._lock:
                    self._last_sent_mono = time.monotonic()
                    if self._last_status != "UNREACHABLE":
                        should_log = True
                    self._connected = False
                    self._last_status = "UNREACHABLE"
                    self._last_error = err_txt
                if should_log and self._event_logger:
                    self._event_logger.log("SERVO", err_txt, level="WARNING")
            self._emit_status()

    def _emit_status(self) -> None:
        sio = self._socketio
        if sio is None:
            return
        try:
            sio.emit("servo_update", self.get_status())
        except Exception:
            pass

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "esp32_ip": self.esp32_ip,
                "connected": self._connected,
                "status": self._last_status,
                "pan": self.pan,
                "tilt": self.tilt,
                "auto_track": self.auto_track,
                "deadband_px": self.deadband_px,
                "min_interval_sec": self.min_interval_sec,
                "gain_pan": self.gain_pan,
                "gain_tilt": self.gain_tilt,
                "invert_pan": self.invert_pan,
                "invert_tilt": self.invert_tilt,
                "command_count": self._command_count,
                "last_command_ts": self._last_command_ts or None,
                "last_error": self._last_error or None,
            }
