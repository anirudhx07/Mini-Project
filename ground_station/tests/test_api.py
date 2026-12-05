"""Tests for Flask REST APIs, AI/Tracking unavailability handling, Camouflage fallback, and WebSockets."""

import sys
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import create_app, socketio
from config import Config


class TestConfig(Config):
    TESTING = True
    YOLO_MODEL_PATH = str(Path(__file__).resolve().parent / "nonexistent_yolo.pt")
    DATABASE_PATH = Path(__file__).resolve().parent / "tmp_test_logs.db"
    CAPTURES_DIR = Path(__file__).resolve().parent / "tmp_captures"


def _make_client():
    app = create_app(start_background=False, config_cls=TestConfig)
    return app, app.test_client()


def test_telemetry_and_status_api():
    app, client = _make_client()
    resp = client.get("/api/status")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["ok"] is True
    assert data["app"] == "COCKPIT"
    assert data["comm_mode"] == "USB_SERIAL"
    assert "cam_serial" in data
    assert data["cam_serial"]["connected"] is False
    assert data["telemetry"]["demo_mode"] is False

    resp_tel = client.get("/api/telemetry")
    assert resp_tel.status_code == 200
    assert resp_tel.get_json()["telemetry"]["status"] == "WAITING_FOR_DATA"


def test_serial_api_endpoints():
    app, client = _make_client()
    r_ports = client.get("/api/serial/ports")
    assert r_ports.status_code == 200
    assert "ports" in r_ports.get_json()

    r_stat = client.get("/api/serial/status")
    assert r_stat.status_code == 200
    assert r_stat.get_json()["serial"]["connected"] is False

    # Missing port should return 400
    r_bad = client.post("/api/serial/connect", json={"port": "", "baudrate": 115200})
    assert r_bad.status_code == 400

    # Unavailable port should return 409
    r_unavail = client.post("/api/serial/connect", json={"port": "COM250", "baudrate": 115200})
    assert r_unavail.status_code == 409

    r_disc = client.post("/api/serial/disconnect")
    assert r_disc.status_code == 200


def test_camera_config_and_test_endpoints():
    app, client = _make_client()
    r_bad = client.post("/api/camera/config", json={"esp32_cam_url": "invalid-url"})
    assert r_bad.status_code == 400

    r_ok = client.post("/api/camera/config", json={
        "source_type": "esp32cam",
        "camera_ip": "10.159.217.26",
        "stream_port": 81,
        "connect_timeout": 1.0,
    })
    assert r_ok.status_code == 200
    assert r_ok.get_json()["camera"]["esp32_cam_url"] == "http://10.159.217.26:81/stream"

    # Unreachable test endpoint returns 503 cleanly without crashing Flask
    r_probe = client.post("/api/camera/test", json={
        "source_type": "esp32cam",
        "esp32_cam_url": "http://127.0.0.1:59999/stream",
        "connect_timeout": 1.0,
    })
    assert r_probe.status_code == 503
    assert r_probe.get_json()["ok"] is False


def test_cam_serial_and_udp_control_endpoints():
    app, client = _make_client()
    r_cs = client.get("/api/camera/serial/status")
    assert r_cs.status_code == 200
    assert r_cs.get_json()["cam_serial"]["connected"] is False

    r_bad_cs = client.post("/api/camera/serial/connect", json={"port": ""})
    assert r_bad_cs.status_code == 400

    r_unavail_cs = client.post("/api/camera/serial/connect", json={"port": "COM250", "baudrate": 115200})
    assert r_unavail_cs.status_code == 409

    r_disc_cs = client.post("/api/camera/serial/disconnect")
    assert r_disc_cs.status_code == 200

    r_udp_start = client.post("/api/telemetry/udp/start", json={"port": 4210})
    assert r_udp_start.status_code == 200
    r_udp_stop = client.post("/api/telemetry/udp/stop", json={})
    assert r_udp_stop.status_code == 200


def test_ai_model_unavailable_handling():
    app, client = _make_client()
    resp = client.post("/api/detection/start", json={})
    assert resp.status_code == 409
    data = resp.get_json()
    assert data["ok"] is False
    assert data["detection"]["model_loaded"] is False


def test_tracking_unavailable_handling():
    app, client = _make_client()
    resp = client.post("/api/tracking/start", json={})
    assert resp.status_code == 409
    data = resp.get_json()
    assert data["ok"] is False
    assert data["tracking"]["running"] is False


def test_camouflage_analysis_baseline_and_no_frame():
    app, client = _make_client()
    # Without active camera, returns 409 cleanly
    resp = client.post("/api/camouflage/analyze", json={"sensitivity": 0.6})
    assert resp.status_code == 409

    # Direct baseline analyzer test on synthetic numpy frame
    camo = app.extensions["camouflage_analyzer"]
    sample = np.zeros((120, 160, 3), dtype=np.uint8)
    sample[40:80, 50:100] = (40, 180, 90)
    res = camo.analyze_frame(sample, sensitivity=0.6, save_result=False)
    assert res["analysis_type"] == "BASELINE_VISUAL_ANALYSIS"
    assert res["trained_model_status"] == "MODEL_NOT_CONFIGURED"
    assert "analyzed_b64" in res


def test_websocket_connection():
    app, _ = _make_client()
    ws_client = socketio.test_client(app)
    assert ws_client.is_connected()
    received = ws_client.get_received()
    tel_pkts = [pkt for pkt in received if pkt["name"] == "telemetry_update"]
    assert len(tel_pkts) >= 1
    payload = tel_pkts[0]["args"][0]
    assert "serial" in payload
    assert payload["serial"]["connected"] is False
    assert payload["serial"]["connection_status"] == "DISCONNECTED"
    ws_client.disconnect()


def test_12_page_dashboard_shell_renders():
    _, client = _make_client()
    resp = client.get("/")
    assert resp.status_code == 200
    html = resp.get_data(as_text=True)
    for page_id in (
        "view-overview",
        "view-telemetry",
        "view-instruments",
        "view-logs",
        "view-camera",
        "view-detection",
        "view-tracking",
        "view-camouflage",
        "view-devices",
        "view-ai_compute",
        "view-diagnostics",
        "view-settings",
    ):
        assert f'id="{page_id}"' in html
    assert "Flight Operations" in html
    assert "System Management" in html
    assert 'id="themeToggleBtn"' in html
    assert "av-toggle" in html
    assert "av-knob-wrap" in html
    assert "controls.js" in html


def test_com_port_mutual_exclusion_registry():
    from backend.telemetry.serial_receiver import (
        get_reserved_ports,
        release_com_port,
        reserve_com_port,
    )

    ok1, _ = reserve_com_port("COM98", "Main ESP32")
    assert ok1 is True
    ok2, msg2 = reserve_com_port("COM98", "ESP32-CAM")
    assert ok2 is False
    assert "Main ESP32" in msg2
    assert get_reserved_ports().get("COM98") == "Main ESP32"

    release_com_port("COM98", "Main ESP32")
    ok3, _ = reserve_com_port("COM98", "ESP32-CAM")
    assert ok3 is True
    release_com_port("COM98", "ESP32-CAM")


def test_missions_diagnostics_and_exports_api():
    app, client = _make_client()
    # Start mission
    r_start = client.post("/api/missions/start", json={"notes": "Unit test sortie"})
    assert r_start.status_code == 200
    mid = r_start.get_json()["active_mission_id"]
    assert mid.startswith("MSN-")

    # List & inspect mission
    r_list = client.get("/api/missions")
    assert r_list.status_code == 200
    assert any(m["mission_id"] == mid for m in r_list.get_json()["missions"])

    r_det = client.get(f"/api/missions/{mid}")
    assert r_det.status_code == 200
    assert r_det.get_json()["mission"]["notes"] == "Unit test sortie"

    # Diagnostics & GPU refresh
    r_diag = client.get("/api/diagnostics")
    assert r_diag.status_code == 200
    diag = r_diag.get_json()
    assert "hardware" in diag and "software" in diag and "system" in diag

    r_gpu = client.post("/api/system/refresh_gpu")
    assert r_gpu.status_code == 200
    assert "system" in r_gpu.get_json()

    # Exports
    r_json = client.get("/api/logs/export/json")
    assert r_json.status_code == 200
    assert r_json.mimetype == "application/json"

    r_tel_csv = client.get("/api/telemetry/export?limit=50")
    assert r_tel_csv.status_code == 200
    assert r_tel_csv.mimetype == "text/csv"

    # End & delete mission
    r_end = client.post("/api/missions/end", json={"mission_id": mid})
    assert r_end.status_code == 200
    r_del = client.delete(f"/api/missions/{mid}")
    assert r_del.status_code == 200


def test_camera_gallery_and_sensor_probe_api():
    app, client = _make_client()
    cm = app.extensions["camera_manager"]
    sample = np.zeros((60, 80, 3), dtype=np.uint8)
    ok, fname = cm.capture_snapshot(prefix="pytest_gal", custom_frame=sample)
    assert ok is True

    r_gal = client.get("/api/camera/captures")
    assert r_gal.status_code == 200
    assert any(c["filename"] == fname for c in r_gal.get_json()["captures"])

    r_dl = client.get(f"/api/camera/captures/{fname}/download")
    assert r_dl.status_code == 200
    r_dl.close()

    r_del = client.delete(f"/api/camera/captures/{fname}")
    assert r_del.status_code == 200

    # Unreachable ESP32-CAM sensor probe returns ok=True with supported=False honestly
    cm.configure(source_type="esp32cam", esp32_cam_url="http://127.0.0.1:59998/stream", connect_timeout=1.0)
    r_sensor = client.get("/api/camera/sensor")
    assert r_sensor.status_code == 200
    assert r_sensor.get_json()["supported"] is False

    r_bad_var = client.post("/api/camera/sensor", json={"var": "invalid_var", "val": 1})
    assert r_bad_var.status_code == 400
    assert r_bad_var.get_json()["ok"] is False


def test_servo_controller_api_clamping_deadband_and_safety():
    app, client = _make_client()
    r_st = client.get("/api/servo/status")
    assert r_st.status_code == 200
    assert r_st.get_json()["servo"]["status"] == "UNCONFIGURED"

    # Unconfigured ESP32 DevKit IP returns 400 cleanly without crashing
    r_unconf = client.post("/api/servo/move", json={"pan": 120, "tilt": 60})
    assert r_unconf.status_code == 400

    # Configure mock ESP32 DevKit IP and verify angle clamping & deadband
    r_cfg = client.post("/api/servo/config", json={
        "esp32_ip": "127.0.0.1:59997",
        "auto_track": True,
        "deadband_px": 30,
        "min_interval_sec": 0.2,
    })
    assert r_cfg.status_code == 200
    sc = app.extensions["servo_controller"]
    assert sc.clamp_angle(-25) == 0
    assert sc.clamp_angle(220) == 180

    # Target inside deadband should not move pan/tilt
    sc.set_angles(90, 90, source="manual")
    sc.track_target((310, 230, 330, 250), 640, 480)
    assert sc.get_status()["pan"] == 90
    assert sc.get_status()["tilt"] == 90

    # Target outside deadband updates angles cleanly
    sc.track_target((500, 400, 560, 460), 640, 480)
    assert sc.get_status()["pan"] != 90 or sc.get_status()["tilt"] != 90

    # Camera diagnostics fields present in /api/diagnostics
    diag = client.get("/api/diagnostics").get_json()
    cam_diag = diag["hardware"]["camera"]
    assert "reconnect_attempts" in cam_diag
    assert "http_reachable" in cam_diag
