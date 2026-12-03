"""
==============================================================================
Team SkyForge-87: AI-Assisted ESP32 Tiny Drone with Camouflage Image Processing
Module: dashboard.py
Description: Presentation-ready Web Dashboard & Inference Server.
             Supports:
               1. Image Upload & Preset Evaluation (with live GT IoU/Prec/Recall)
               2. Live Camera (Webcam) & ESP32-CAM / IP Stream (FrameSource)
               3. Video Upload & Built-in Video Playback (test.mp4)
               4. Live Accuracy Parameters, Telemetry Charts & Snapshot Saving
==============================================================================
"""

import os
import sys
import csv
import json
import time
import base64
import threading
import argparse
from datetime import datetime
from urllib.parse import urlparse
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

import cv2
import torch
import numpy as np

# Ensure project root is working directory
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
os.chdir(BASE_DIR)
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

# Avoid Ultralytics writing settings to AppData when restricted
os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE_DIR, ".ultralytics"))

import config
import predict as unet_mod
import predict_person as yolo_mod
from preprocess import preprocess
from heatmap import get_prob, overlay_heatmap
from stream import FrameSource

UPLOAD_DIR = os.path.join(BASE_DIR, "results", "uploads")
RESULTS_DIR = os.path.join(BASE_DIR, "results")
os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(RESULTS_DIR, exist_ok=True)

MODEL_LOCK = threading.Lock()
_YOLO_LOADED = False


def ensure_models(load_yolo: bool = False):
    """Thread-safe model initialization."""
    global _YOLO_LOADED
    with MODEL_LOCK:
        if unet_mod._model is None:
            unet_mod.load_model(os.path.join(BASE_DIR, "best_model.pth"))
        if load_yolo and not _YOLO_LOADED:
            yolo_mod.load_model()
            _YOLO_LOADED = True


def get_hardware_summary() -> dict:
    """Return active PyTorch compute device details."""
    cuda_ok = torch.cuda.is_available()
    return {
        "device": "CUDA GPU" if cuda_ok else "CPU",
        "device_detail": torch.cuda.get_device_name(0) if cuda_ok else "PyTorch CPU Engine",
        "cuda": cuda_ok,
    }


def encode_jpg_b64(img_bgr: np.ndarray, quality: int = 90) -> str:
    """Encode BGR ndarray as data-URI base64 JPEG."""
    ok, buf = cv2.imencode(".jpg", img_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        return ""
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def decode_b64_image(b64_str: str, flags: int = cv2.IMREAD_COLOR):
    """Decode base64 data URI or raw base64 string into OpenCV image."""
    if "," in b64_str:
        b64_str = b64_str.split(",", 1)[1]
    raw = base64.b64decode(b64_str)
    arr = np.frombuffer(raw, dtype=np.uint8)
    return cv2.imdecode(arr, flags)


def compute_segmentation_metrics(pred_mask: np.ndarray, gt_gray: np.ndarray) -> dict:
    """Compute IoU, Precision, Recall, and Dice/F1 between boolean mask and GT mask."""
    h, w = pred_mask.shape[:2]
    if gt_gray.ndim == 3:
        gt_gray = cv2.cvtColor(gt_gray, cv2.COLOR_BGR2GRAY)
    if gt_gray.shape[:2] != (h, w):
        gt_gray = cv2.resize(gt_gray, (w, h), interpolation=cv2.INTER_NEAREST)
    gt_bin = gt_gray > 127
    pred_bin = pred_mask.astype(bool)

    tp = int(np.logical_and(pred_bin, gt_bin).sum())
    fp = int(np.logical_and(pred_bin, ~gt_bin).sum())
    fn = int(np.logical_and(~pred_bin, gt_bin).sum())

    union = tp + fp + fn
    iou = (tp / union) if union > 0 else 1.0
    precision = (tp / (tp + fp)) if (tp + fp) > 0 else 0.0
    recall = (tp / (tp + fn)) if (tp + fn) > 0 else 0.0
    dice = (2 * tp / (2 * tp + fp + fn)) if (2 * tp + fp + fn) > 0 else 0.0

    return {
        "iou": round(iou, 4),
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "dice": round(dice, 4),
        "gt_coverage_pct": round(float(gt_bin.mean() * 100.0), 2),
    }


def find_matching_gt_mask(filename: str):
    """Look up matching ground-truth mask in test_masks/ by filename stem."""
    if not filename:
        return None
    stem = os.path.splitext(os.path.basename(filename))[0]
    for ext in (".png", ".jpg", ".jpeg"):
        candidate = os.path.join(BASE_DIR, "test_masks", stem + ext)
        if os.path.isfile(candidate):
            return cv2.imread(candidate, cv2.IMREAD_GRAYSCALE)
    return None


def infer_frame(raw_bgr: np.ndarray,
                model_type: str = "camouflage",
                use_clahe: bool = True,
                clip_limit: float = 2.0,
                threshold: float = 0.30,
                target_size=(320, 240)) -> dict:
    """
    Run preprocessing + inference on a single BGR frame.
    Returns processed panels, mask, and detailed telemetry metrics.
    """
    prep = preprocess(raw_bgr, target_size=target_size, use_clahe=use_clahe, clip_limit=clip_limit)
    model_key = "person" if str(model_type).lower().strip() in ("person", "yolo") else "camouflage"

    ensure_models(load_yolo=(model_key == "person"))

    t0 = time.perf_counter()
    if model_key == "camouflage":
        with MODEL_LOCK:
            prob_map = get_prob(prep)
        mask = prob_map > float(threshold)
        conf = float(prob_map[mask].mean()) if mask.any() else 0.0
        max_prob = float(prob_map.max())
        mean_prob = float(prob_map.mean())
        area_pct = float(mask.mean() * 100.0)

        annotated = prep.copy()
        annotated[mask] = (0.5 * annotated[mask] + 0.5 * np.array([0, 0, 255])).astype(np.uint8)
        cnts, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        cv2.drawContours(annotated, cnts, -1, (0, 255, 0), 2)
        contour_count = len(cnts)

        heatmap = overlay_heatmap(prep, prob_map, alpha=0.5)
    else:
        with MODEL_LOCK:
            annotated, conf = yolo_mod.predict(prep)
        prob_map = None
        mask = np.zeros(prep.shape[:2], dtype=bool)
        max_prob = float(conf)
        mean_prob = float(conf)
        area_pct = 0.0
        contour_count = 0
        heatmap = annotated.copy()

    latency_ms = (time.perf_counter() - t0) * 1000.0
    fps = (1000.0 / latency_ms) if latency_ms > 0 else 0.0

    return {
        "prep": prep,
        "annotated": annotated,
        "heatmap": heatmap,
        "mask": mask,
        "model": model_key,
        "confidence": round(conf, 4),
        "max_prob": round(max_prob, 4),
        "mean_prob": round(mean_prob, 4),
        "mask_area_pct": round(area_pct, 2),
        "contours": contour_count,
        "latency_ms": round(latency_ms, 1),
        "fps": round(fps, 1),
    }


class StreamManager:
    """Thread-safe background video/camera/ESP32 stream processor for live MJPEG viewing."""

    def __init__(self):
        self.lock = threading.Lock()
        self.running = False
        self.stop_event = threading.Event()
        self.worker = None
        self.source_obj = None

        # Active config
        self.source = None
        self.source_type = "none"
        self.model = "camouflage"
        self.use_clahe = True
        self.clip_limit = 2.0
        self.threshold = 0.30
        self.show_heatmap = True

        # Live outputs
        self.latest_jpeg = None
        self.latest_combined = None
        self.frame_seq = 0
        self.error_msg = ""

        # Telemetry
        self.total_frames = 0
        self.latencies = []
        self.history = []  # last 40 points: {frame, latency_ms, confidence}
        self.telemetry = {
            "running": False,
            "source": "",
            "source_type": "none",
            "model": "camouflage",
            "use_clahe": True,
            "clip_limit": 2.0,
            "threshold": 0.30,
            "show_heatmap": True,
            "confidence": 0.0,
            "max_prob": 0.0,
            "mask_area_pct": 0.0,
            "contours": 0,
            "latency_ms": 0.0,
            "avg_latency_ms": 0.0,
            "processing_fps": 0.0,
            "capture_fps": 0.0,
            "dropped_pct": 0.0,
            "failed_reads": 0,
            "total_frames": 0,
            "error": "",
            "history": [],
        }

    def start(self, source, model="camouflage", use_clahe=True, clip_limit=2.0, threshold=0.30, show_heatmap=True):
        self.stop()
        with self.lock:
            self.source = int(source) if (isinstance(source, str) and source.strip().isdigit()) else source
            self.model = model
            self.use_clahe = bool(use_clahe)
            self.clip_limit = float(clip_limit)
            self.threshold = float(threshold)
            self.show_heatmap = bool(show_heatmap)
            self.error_msg = ""
            self.total_frames = 0
            self.latencies = []
            self.history = []
            self.latest_jpeg = None
            self.latest_combined = None
            self.frame_seq = 0
            self.stop_event.clear()
            self.running = True
            self.telemetry.update({
                "running": True,
                "source": str(self.source),
                "model": self.model,
                "use_clahe": self.use_clahe,
                "clip_limit": self.clip_limit,
                "threshold": self.threshold,
                "show_heatmap": self.show_heatmap,
                "error": "",
                "total_frames": 0,
                "history": [],
            })

        self.worker = threading.Thread(target=self._run_loop, daemon=True)
        self.worker.start()

    def update_params(self, model=None, use_clahe=None, clip_limit=None, threshold=None, show_heatmap=None):
        with self.lock:
            if model is not None:
                self.model = model
            if use_clahe is not None:
                self.use_clahe = bool(use_clahe)
            if clip_limit is not None:
                self.clip_limit = float(clip_limit)
            if threshold is not None:
                self.threshold = float(threshold)
            if show_heatmap is not None:
                self.show_heatmap = bool(show_heatmap)

    def stop(self):
        self.stop_event.set()
        if self.worker and self.worker.is_alive():
            self.worker.join(timeout=2.5)
        with self.lock:
            self.running = False
            self.telemetry["running"] = False
            if self.source_obj is not None:
                try:
                    self.source_obj.release()
                except Exception:
                    pass
                self.source_obj = None

    def save_snapshot(self) -> dict:
        with self.lock:
            img = None if self.latest_combined is None else self.latest_combined.copy()
            tel = dict(self.telemetry)
        if img is None:
            return {"ok": False, "error": "No active frame to save."}

        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        filename = f"{ts}_{tel['model']}_dashboard.jpg"
        out_path = os.path.join(RESULTS_DIR, filename)
        cv2.imwrite(out_path, img)

        # Append to results_log.csv matching pipeline.py schema
        log_path = os.path.join(BASE_DIR, "results_log.csv")
        exists = os.path.exists(log_path)
        with open(log_path, "a", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            if not exists:
                writer.writerow(["timestamp", "source", "model", "clahe", "latency_ms", "fps", "confidence", "file"])
            writer.writerow([
                ts, tel["source"], tel["model"], tel["use_clahe"],
                tel["latency_ms"], tel["processing_fps"], tel["confidence"], f"results/{filename}"
            ])
        return {"ok": True, "file": f"results/{filename}", "confidence": tel["confidence"]}

    def _run_loop(self):
        try:
            src_val = self.source
            is_live = isinstance(src_val, int) or str(src_val).lower().startswith(("http://", "https://", "rtsp://"))
            fs = FrameSource(source=src_val, buffer_size=1, loop=not is_live)
            with self.lock:
                self.source_obj = fs
                if fs.is_webcam:
                    self.source_type = "Webcam"
                elif fs.is_url:
                    self.source_type = "ESP32 / IP Stream"
                elif fs.is_video_file:
                    self.source_type = "Video File"
                elif fs.is_folder:
                    self.source_type = "Image Folder"
                else:
                    self.source_type = "Stream"
                self.telemetry["source_type"] = self.source_type

            if not fs.is_opened():
                raise RuntimeError(f"Could not open source: {src_val}")

            consecutive_fails = 0
            while not self.stop_event.is_set():
                raw = fs.read()
                if raw is None:
                    consecutive_fails += 1
                    if consecutive_fails >= 20 or not fs.is_live:
                        with self.lock:
                            self.error_msg = "Stream ended or connection lost."
                            self.telemetry["error"] = self.error_msg
                        break
                    time.sleep(0.05)
                    continue
                consecutive_fails = 0

                with self.lock:
                    m_type = self.model
                    u_clahe = self.use_clahe
                    c_lim = self.clip_limit
                    thr = self.threshold
                    s_heat = self.show_heatmap

                res = infer_frame(raw, model_type=m_type, use_clahe=u_clahe, clip_limit=c_lim, threshold=thr)
                prep = res["prep"]
                ann = res["annotated"]
                heat = res["heatmap"]

                # Label panels cleanly for display
                cv2.putText(prep, f"Input ({'CLAHE' if u_clahe else 'Plain'})", (8, 20),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.48, (255, 255, 255), 1, cv2.LINE_AA)
                cv2.putText(ann, f"{res['model'].upper()} | Conf: {res['confidence']:.2f} | {res['latency_ms']:.0f}ms",
                            (8, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.46, (0, 255, 0), 1, cv2.LINE_AA)

                if s_heat and res["model"] == "camouflage":
                    cv2.putText(heat, "JET Heatmap", (8, 20),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.48, (255, 255, 255), 1, cv2.LINE_AA)
                    combined = np.hstack([prep, ann, heat])
                else:
                    combined = np.hstack([prep, ann])

                ok, jpg = cv2.imencode(".jpg", combined, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
                if not ok:
                    continue

                with self.lock:
                    self.total_frames += 1
                    if self.total_frames > 5:  # exclude brief warm-up from avg
                        self.latencies.append(res["latency_ms"])
                        if len(self.latencies) > 120:
                            self.latencies.pop(0)
                    avg_lat = (sum(self.latencies) / len(self.latencies)) if self.latencies else res["latency_ms"]
                    proc_fps = (1000.0 / avg_lat) if avg_lat > 0 else res["fps"]

                    self.history.append({
                        "frame": self.total_frames,
                        "latency_ms": res["latency_ms"],
                        "confidence": res["confidence"],
                        "mask_area_pct": res["mask_area_pct"],
                    })
                    if len(self.history) > 40:
                        self.history.pop(0)

                    self.latest_jpeg = jpg.tobytes()
                    self.latest_combined = combined
                    self.frame_seq += 1
                    self.telemetry.update({
                        "running": True,
                        "source": str(src_val),
                        "source_type": self.source_type,
                        "model": res["model"],
                        "use_clahe": u_clahe,
                        "clip_limit": c_lim,
                        "threshold": thr,
                        "show_heatmap": s_heat,
                        "confidence": res["confidence"],
                        "max_prob": res["max_prob"],
                        "mask_area_pct": res["mask_area_pct"],
                        "contours": res["contours"],
                        "latency_ms": res["latency_ms"],
                        "avg_latency_ms": round(avg_lat, 1),
                        "processing_fps": round(proc_fps, 1),
                        "capture_fps": round(fs.capture_fps, 1) if fs.is_live else 0.0,
                        "dropped_pct": round(fs.dropped_frame_percentage, 1),
                        "failed_reads": fs.failed_reads,
                        "total_frames": self.total_frames,
                        "error": "",
                        "history": list(self.history),
                    })

                # Throttle video files slightly to ~25 FPS so playback looks natural
                if fs.is_video_file or fs.is_folder:
                    time.sleep(0.03)

        except Exception as exc:
            with self.lock:
                self.error_msg = str(exc)
                self.telemetry["error"] = self.error_msg
        finally:
            with self.lock:
                self.running = False
                self.telemetry["running"] = False
                if self.source_obj is not None:
                    try:
                        self.source_obj.release()
                    except Exception:
                        pass
                    self.source_obj = None


STREAM_MGR = StreamManager()


def load_benchmark_summary() -> dict:
    """Read eval_results.csv, run_summary.csv, and available presets."""
    eval_rows = []
    eval_averages = {}
    eval_path = os.path.join(BASE_DIR, "eval_results.csv")
    if os.path.isfile(eval_path):
        with open(eval_path, "r", encoding="utf-8") as f:
            lines = [ln.strip() for ln in f if ln.strip()]
        in_summary = False
        header = None
        for ln in lines:
            if ln.startswith("# SUMMARY AVERAGES"):
                in_summary = True
                continue
            parts = [p.strip() for p in ln.split(",")]
            if in_summary:
                if parts[0] == "Setting":
                    continue
                if len(parts) >= 4:
                    eval_averages[parts[0]] = {
                        "mean_iou": float(parts[1]),
                        "mean_precision": float(parts[2]),
                        "mean_recall": float(parts[3]),
                    }
            else:
                if header is None:
                    header = parts
                elif parts[0]:
                    eval_rows.append({
                        "image": parts[0],
                        "plain_iou": float(parts[1]),
                        "clahe_1_iou": float(parts[4]),
                        "clahe_2_iou": float(parts[7]),
                        "clahe_2_prec": float(parts[8]),
                        "clahe_2_rec": float(parts[9]),
                        "clahe_4_iou": float(parts[10]),
                    })

    run_logs = []
    run_path = os.path.join(BASE_DIR, "run_summary.csv")
    if os.path.isfile(run_path):
        with open(run_path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            run_logs = list(reader)[-8:]

    snapshot_logs = []
    snap_path = os.path.join(BASE_DIR, "results_log.csv")
    if os.path.isfile(snap_path):
        with open(snap_path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            snapshot_logs = list(reader)[-8:]

    # Collect image presets
    presets = []
    # 1. Local military / WhatsApp images in root if any
    for fname in sorted(os.listdir(BASE_DIR)):
        if fname.lower().endswith((".jpg", ".jpeg", ".png")) and "whatsapp" in fname.lower():
            presets.append({"label": f"Camo Net ({fname[:18]}...)", "path": fname, "has_gt": False})
    # 2. CAMO test images (include best examples first)
    ti_dir = os.path.join(BASE_DIR, "test_images")
    if os.path.isdir(ti_dir):
        for fname in sorted(os.listdir(ti_dir)):
            if fname.lower().endswith((".jpg", ".jpeg", ".png")):
                has_gt = find_matching_gt_mask(fname) is not None
                presets.append({"label": fname, "path": os.path.join("test_images", fname), "has_gt": has_gt})

    return {
        "hardware": get_hardware_summary(),
        "eval_averages": eval_averages,
        "eval_rows": eval_rows,
        "run_logs": run_logs,
        "snapshot_logs": snapshot_logs,
        "presets": presets,
        "has_test_video": os.path.isfile(os.path.join(BASE_DIR, "test.mp4")),
        "default_esp32_url": "http://192.168.4.1:81/stream",
        "model_specs": {
            "unet": {
                "name": "U-Net (ResNet-18 Backbone)",
                "weights": "best_model.pth",
                "dataset": "CAMO Camouflage Dataset",
                "val_iou_30ep": 0.5952,
                "full_test_iou": 0.5049,
                "plain_iou_12": 0.5984,
                "clahe_2_iou_12": 0.6325,
                "clahe_2_prec": 0.7679,
                "clahe_2_rec": 0.7617,
                "threshold_default": 0.30,
            },
            "yolo": {
                "name": "YOLOv8n (Plan B Rescue Tracker)",
                "weights": "yolov8n.pt",
                "dataset": "COCO Person Class (ID 0)",
                "imgsz": 320,
                "conf_default": 0.40,
            },
        },
    }


class DashboardHandler(BaseHTTPRequestHandler):
    """HTTP request handler serving UI, inference APIs, uploads, and MJPEG stream."""

    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        # Keep console clean except errors
        pass

    def _send_json(self, payload: dict, status: int = 200):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", 0))
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urlparse(self.path)
        route = parsed.path

        if route in ("/", "/index.html"):
            ui_path = os.path.join(BASE_DIR, "dashboard_ui.html")
            if not os.path.isfile(ui_path):
                self.send_error(404, "dashboard_ui.html not found")
                return
            with open(ui_path, "rb") as f:
                data = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return

        if route == "/api/metrics_summary":
            self._send_json(load_benchmark_summary())
            return

        if route == "/api/telemetry":
            with STREAM_MGR.lock:
                tel = dict(STREAM_MGR.telemetry)
            self._send_json(tel)
            return

        if route == "/stream_feed":
            self.send_response(200)
            self.send_header("Age", "0")
            self.send_header("Cache-Control", "no-cache, private")
            self.send_header("Pragma", "no-cache")
            self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=FRAME")
            self.end_headers()

            last_seq = -1
            try:
                while True:
                    with STREAM_MGR.lock:
                        running = STREAM_MGR.running
                        seq = STREAM_MGR.frame_seq
                        jpg = STREAM_MGR.latest_jpeg
                    if not running and jpg is None:
                        break
                    if jpg is not None and seq != last_seq:
                        last_seq = seq
                        part = (
                            b"--FRAME\r\n"
                            b"Content-Type: image/jpeg\r\n"
                            + f"Content-Length: {len(jpg)}\r\n\r\n".encode("ascii")
                            + jpg
                            + b"\r\n"
                        )
                        self.wfile.write(part)
                        self.wfile.flush()
                    if not running and seq == last_seq:
                        break
                    time.sleep(0.02)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass
            return

        self.send_error(404, "Not Found")

    def do_POST(self):
        parsed = urlparse(self.path)
        route = parsed.path

        try:
            if route == "/api/predict_image":
                data = self._read_json()
                preset_path = data.get("preset_path")
                filename = data.get("filename", "")
                if preset_path:
                    safe_rel = os.path.normpath(preset_path).lstrip("\\/")
                    full_path = os.path.abspath(os.path.join(BASE_DIR, safe_rel))
                    if not full_path.startswith(BASE_DIR) or not os.path.isfile(full_path):
                        self._send_json({"ok": False, "error": "Preset image not found."}, 404)
                        return
                    img = cv2.imread(full_path)
                    filename = os.path.basename(full_path)
                else:
                    b64 = data.get("image_b64", "")
                    if not b64:
                        self._send_json({"ok": False, "error": "No image provided."}, 400)
                        return
                    img = decode_b64_image(b64, cv2.IMREAD_COLOR)

                if img is None:
                    self._send_json({"ok": False, "error": "Failed to decode image."}, 400)
                    return

                model_type = data.get("model", "camouflage")
                use_clahe = bool(data.get("use_clahe", True))
                clip_limit = float(data.get("clip_limit", 2.0))
                threshold = float(data.get("threshold", 0.30))

                res = infer_frame(
                    img,
                    model_type=model_type,
                    use_clahe=use_clahe,
                    clip_limit=clip_limit,
                    threshold=threshold,
                )

                # Optional ground truth evaluation (uploaded mask or matching test_masks/ file)
                gt_metrics = None
                mask_b64 = data.get("mask_b64")
                gt_img = None
                if mask_b64:
                    gt_img = decode_b64_image(mask_b64, cv2.IMREAD_GRAYSCALE)
                elif filename:
                    gt_img = find_matching_gt_mask(filename)

                if gt_img is not None and res["model"] == "camouflage":
                    gt_metrics = compute_segmentation_metrics(res["mask"], gt_img)

                self._send_json({
                    "ok": True,
                    "filename": filename or "uploaded_image",
                    "native_size": f"{img.shape[1]}x{img.shape[0]}",
                    "model": res["model"],
                    "confidence": res["confidence"],
                    "max_prob": res["max_prob"],
                    "mean_prob": res["mean_prob"],
                    "mask_area_pct": res["mask_area_pct"],
                    "contours": res["contours"],
                    "latency_ms": res["latency_ms"],
                    "fps": res["fps"],
                    "gt_metrics": gt_metrics,
                    "input_b64": encode_jpg_b64(res["prep"]),
                    "annotated_b64": encode_jpg_b64(res["annotated"]),
                    "heatmap_b64": encode_jpg_b64(res["heatmap"]),
                })
                return

            if route == "/api/upload_video":
                length = int(self.headers.get("Content-Length", 0))
                if length <= 0:
                    self._send_json({"ok": False, "error": "Empty video upload."}, 400)
                    return
                orig_name = os.path.basename(self.headers.get("X-Filename", "uploaded.mp4"))
                safe_name = "".join(ch if ch.isalnum() or ch in "._-" else "_" for ch in orig_name)
                if not safe_name.lower().endswith((".mp4", ".avi", ".mov", ".mkv", ".webm")):
                    safe_name += ".mp4"
                ts = datetime.now().strftime("%Y%m%d_%H%M%S")
                dest_name = f"{ts}_{safe_name}"
                dest_path = os.path.join(UPLOAD_DIR, dest_name)
                with open(dest_path, "wb") as f:
                    remaining = length
                    while remaining > 0:
                        chunk = self.rfile.read(min(remaining, 1024 * 1024))
                        if not chunk:
                            break
                        f.write(chunk)
                        remaining -= len(chunk)
                rel_path = os.path.join("results", "uploads", dest_name)
                self._send_json({
                    "ok": True,
                    "video_path": rel_path,
                    "filename": orig_name,
                    "size_mb": round(os.path.getsize(dest_path) / (1024 * 1024), 2),
                })
                return

            if route == "/api/stream/start":
                data = self._read_json()
                src = data.get("source", "0")
                STREAM_MGR.start(
                    source=src,
                    model=data.get("model", "camouflage"),
                    use_clahe=data.get("use_clahe", True),
                    clip_limit=data.get("clip_limit", 2.0),
                    threshold=data.get("threshold", 0.30),
                    show_heatmap=data.get("show_heatmap", True),
                )
                self._send_json({"ok": True, "source": str(src)})
                return

            if route == "/api/stream/update":
                data = self._read_json()
                STREAM_MGR.update_params(
                    model=data.get("model"),
                    use_clahe=data.get("use_clahe"),
                    clip_limit=data.get("clip_limit"),
                    threshold=data.get("threshold"),
                    show_heatmap=data.get("show_heatmap"),
                )
                self._send_json({"ok": True})
                return

            if route == "/api/stream/stop":
                STREAM_MGR.stop()
                self._send_json({"ok": True})
                return

            if route == "/api/stream/snapshot":
                res = STREAM_MGR.save_snapshot()
                self._send_json(res, 200 if res.get("ok") else 400)
                return

            self.send_error(404, "Not Found")

        except Exception as exc:
            self._send_json({"ok": False, "error": str(exc)}, 500)


def main():
    parser = argparse.ArgumentParser(description="SkyForge-87 Web Presentation Dashboard")
    parser.add_argument("--host", type=str, default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8501, help="Bind port (default: 8501)")
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), DashboardHandler)
    print(f"[Dashboard] SkyForge-87 Presentation Dashboard live at: http://{args.host}:{args.port}")
    print(f"[Dashboard] Pre-loading U-Net model ({get_hardware_summary()['device']}) in background...")
    threading.Thread(target=ensure_models, kwargs={"load_yolo": False}, daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[Dashboard] Shutting down...")
    finally:
        STREAM_MGR.stop()
        server.server_close()


if __name__ == "__main__":
    main()
