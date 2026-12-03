"""Telemetry REST API Routes."""

import csv
import io
from flask import Blueprint, Response, current_app, jsonify, request
from backend.telemetry.serial_receiver import list_serial_ports


telemetry_bp = Blueprint("telemetry_api", __name__)


@telemetry_bp.get("/api/telemetry")
def get_telemetry():
    tm = current_app.extensions["telemetry_manager"]
    sr = current_app.extensions["serial_receiver"]
    udp = current_app.extensions["udp_receiver"]
    state = tm.get_state()
    state["comm_mode"] = current_app.extensions.get("comm_mode", "USB_SERIAL")
    state["serial"] = sr.get_status()
    state["udp_listening"] = udp.is_running()
    return jsonify({"ok": True, "telemetry": state})


@telemetry_bp.get("/api/serial/ports")
def get_serial_ports():
    ports = list_serial_ports()
    return jsonify({"ok": True, "ports": ports, "count": len(ports)})


@telemetry_bp.get("/api/serial/status")
def get_serial_status():
    sr = current_app.extensions["serial_receiver"]
    return jsonify({
        "ok": True,
        "comm_mode": current_app.extensions.get("comm_mode", "USB_SERIAL"),
        "serial": sr.get_status(),
    })


@telemetry_bp.post("/api/serial/connect")
def connect_serial():
    sr = current_app.extensions["serial_receiver"]
    tm = current_app.extensions["telemetry_manager"]
    udp = current_app.extensions["udp_receiver"]
    body = request.get_json(silent=True) or {}

    port = str(body.get("port", "")).strip()
    if not port:
        return jsonify({"ok": False, "error": "COM port selection is required"}), 400

    try:
        baudrate = int(body.get("baudrate", 115200))
    except (TypeError, ValueError):
        return jsonify({"ok": False, "error": "Invalid baud rate"}), 400

    # Ensure UDP and Serial never run simultaneously against the same telemetry stream
    if udp.is_running():
        udp.stop()
    current_app.extensions["comm_mode"] = "USB_SERIAL"

    ok, msg = sr.connect(port=port, baudrate=baudrate)
    tm.broadcast_state()
    code = 200 if ok else 409
    return jsonify({
        "ok": ok,
        "message": msg,
        "comm_mode": "USB_SERIAL",
        "serial": sr.get_status(),
    }), code


@telemetry_bp.post("/api/serial/disconnect")
def disconnect_serial():
    sr = current_app.extensions["serial_receiver"]
    tm = current_app.extensions["telemetry_manager"]
    sr.disconnect()
    tm.broadcast_state()
    return jsonify({
        "ok": True,
        "message": "USB Serial disconnected",
        "comm_mode": current_app.extensions.get("comm_mode", "UDP_WIFI"),
        "serial": sr.get_status(),
    })


@telemetry_bp.post("/api/telemetry/udp/start")
def start_udp_telemetry():
    udp = current_app.extensions["udp_receiver"]
    sr = current_app.extensions["serial_receiver"]
    tm = current_app.extensions["telemetry_manager"]
    body = request.get_json(silent=True) or {}
    if "port" in body:
        try:
            new_port = int(body["port"])
            if not (1024 <= new_port <= 65535):
                return jsonify({"ok": False, "error": "UDP port must be between 1024 and 65535"}), 400
            udp.port = new_port
        except (TypeError, ValueError):
            return jsonify({"ok": False, "error": "Invalid UDP port"}), 400
    sr.disconnect()
    current_app.extensions["comm_mode"] = "UDP_WIFI"
    udp.start()
    tm.broadcast_state()
    return jsonify({"ok": True, "message": f"UDP telemetry listener active on port {udp.port}", "udp_port": udp.port})


@telemetry_bp.post("/api/telemetry/udp/stop")
def stop_udp_telemetry():
    udp = current_app.extensions["udp_receiver"]
    tm = current_app.extensions["telemetry_manager"]
    udp.stop()
    tm.mark_disconnected("UDP telemetry listener stopped by operator")
    return jsonify({"ok": True, "message": "UDP telemetry listener stopped"})


@telemetry_bp.get("/api/telemetry/history")
def get_telemetry_history():
    tm = current_app.extensions["telemetry_manager"]
    try:
        limit = int(request.args.get("limit", 120))
    except ValueError:
        return jsonify({"ok": False, "error": "Invalid limit parameter"}), 400
    return jsonify({"ok": True, "history": tm.get_history(limit=limit), "demo_mode": tm.is_demo_mode()})


@telemetry_bp.post("/api/telemetry/calibrate")
def calibrate_telemetry():
    tm = current_app.extensions["telemetry_manager"]
    body = request.get_json(silent=True) or {}
    action = str(body.get("action", "zero")).lower()

    if action == "reset":
        tm.calibration.reset()
        return jsonify({"ok": True, "calibration": tm.calibration.get_offsets(), "message": "Calibration offsets reset"})

    state = tm.get_state()
    data = state.get("data")
    if not data:
        return jsonify({"ok": False, "error": "Cannot zero-calibrate without active telemetry data"}), 400

    tm.calibration.set_zero(data["raw_pitch"], data["raw_roll"])
    return jsonify({"ok": True, "calibration": tm.calibration.get_offsets(), "message": "Zero level calibrated"})


@telemetry_bp.post("/api/telemetry/demo")
def toggle_demo_mode():
    tm = current_app.extensions["telemetry_manager"]
    sim = current_app.extensions["telemetry_simulator"]
    body = request.get_json(silent=True) or {}
    if "enabled" not in body or not isinstance(body["enabled"], bool):
        return jsonify({"ok": False, "error": "Boolean 'enabled' field is required"}), 400

    enabled = body["enabled"]
    tm.set_demo_mode(enabled)
    if enabled:
        sim.start()
    else:
        sim.stop()
    return jsonify({"ok": True, "demo_mode": tm.is_demo_mode()})


@telemetry_bp.get("/api/telemetry/export")
def export_telemetry_csv():
    tm = current_app.extensions["telemetry_manager"]
    try:
        limit = int(request.args.get("limit", 300))
    except ValueError:
        return jsonify({"ok": False, "error": "Invalid limit parameter"}), 400
    rows = tm.get_history(limit=limit)
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["timestamp", "ax", "ay", "az", "gx", "gy", "gz", "pitch", "roll", "raw_pitch", "raw_roll", "is_demo"])
    for r in rows:
        writer.writerow([
            r.get("timestamp", ""),
            r.get("ax", ""),
            r.get("ay", ""),
            r.get("az", ""),
            r.get("gx", ""),
            r.get("gy", ""),
            r.get("gz", ""),
            r.get("pitch", ""),
            r.get("roll", ""),
            r.get("raw_pitch", ""),
            r.get("raw_roll", ""),
            r.get("is_demo", False),
        ])
    return Response(
        out.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=cockpit_telemetry_history.csv"},
    )
