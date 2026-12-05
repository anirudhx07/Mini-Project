"""System Status, Settings, Diagnostics, and Mission Logs API Routes."""

import json
import os
import platform
from flask import Blueprint, Response, current_app, jsonify, request
from backend.telemetry.serial_receiver import get_reserved_ports, list_serial_ports


system_bp = Blueprint("system_api", __name__)


@system_bp.get("/api/status")
def overall_status():
    tm = current_app.extensions["telemetry_manager"]
    cm = current_app.extensions["camera_manager"]
    det = current_app.extensions["detection_engine"]
    trk = current_app.extensions["tracking_engine"]
    camo = current_app.extensions["camouflage_analyzer"]
    udp = current_app.extensions["udp_receiver"]
    sr = current_app.extensions["serial_receiver"]
    csm = current_app.extensions["cam_serial_monitor"]
    mon = current_app.extensions["system_monitor"]
    comm_mode = current_app.extensions.get("comm_mode", "USB_SERIAL")

    tel_state = tm.get_state()
    tel_state["comm_mode"] = comm_mode

    return jsonify({
        "ok": True,
        "app": "COCKPIT",
        "backend": "ONLINE",
        "comm_mode": comm_mode,
        "history_size": tm.history_size,
        "active_mission_id": current_app.extensions["event_logger"].get_active_mission_id(),
        "serial": sr.get_status(),
        "cam_serial": csm.get_status(),
        "udp_listening": udp.is_running(),
        "udp_port": udp.port,
        "telemetry": tel_state,
        "camera": cm.get_status(),
        "detection": det.get_status(),
        "tracking": trk.get_status(),
        "servo": current_app.extensions["servo_controller"].get_status(),
        "camouflage": camo.get_status(),
        "system": mon.get_info(),
    })


@system_bp.get("/api/system/info")
def system_info():
    mon = current_app.extensions["system_monitor"]
    udp = current_app.extensions["udp_receiver"]
    sr = current_app.extensions["serial_receiver"]
    tm = current_app.extensions["telemetry_manager"]
    cm = current_app.extensions["camera_manager"]
    det = current_app.extensions["detection_engine"]
    comm_mode = current_app.extensions.get("comm_mode", "USB_SERIAL")

    return jsonify({
        "ok": True,
        "comm_mode": comm_mode,
        "serial": sr.get_status(),
        "cam_serial": current_app.extensions["cam_serial_monitor"].get_status(),
        "system": mon.get_info(),
        "network": {
            "udp_host": udp.host,
            "udp_port": udp.port,
            "udp_running": udp.is_running(),
            "esp32_timeout_sec": tm.timeout_sec,
            "history_size": tm.history_size,
        },
        "camera": cm.get_status(),
        "servo": current_app.extensions["servo_controller"].get_status(),
        "storage": {
            "captures_dir": str(cm.captures_dir),
            "database_path": str(current_app.extensions["event_logger"].db_path),
        },
        "ai": {
            "model_path": det.model_path,
            "confidence": det.confidence,
            "device_pref": det.device_pref,
            "active_device": det.get_status()["device"],
            "frame_skip": det.frame_skip,
        },
    })


@system_bp.get("/api/logs")
def get_logs():
    logger = current_app.extensions["event_logger"]
    search = request.args.get("search", "")
    category = request.args.get("category", "")
    level = request.args.get("level", "")
    mission_id = request.args.get("mission_id", "")
    date_from = request.args.get("date_from", "")
    date_to = request.args.get("date_to", "")
    try:
        limit = int(request.args.get("limit", 200))
    except ValueError:
        return jsonify({"ok": False, "error": "Invalid limit parameter"}), 400

    rows = logger.query(
        search=search,
        category=category,
        level=level,
        mission_id=mission_id,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
    )
    return jsonify({"ok": True, "logs": rows, "count": len(rows), "active_mission_id": logger.get_active_mission_id()})


@system_bp.get("/api/logs/export")
def export_logs_csv():
    logger = current_app.extensions["event_logger"]
    csv_data = logger.export_csv(
        search=request.args.get("search", ""),
        category=request.args.get("category", ""),
        level=request.args.get("level", ""),
        date_from=request.args.get("date_from", ""),
        date_to=request.args.get("date_to", ""),
    )
    return Response(
        csv_data,
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=cockpit_mission_logs.csv"},
    )


@system_bp.get("/api/logs/export/json")
def export_logs_json():
    logger = current_app.extensions["event_logger"]
    rows = logger.export_json(
        search=request.args.get("search", ""),
        category=request.args.get("category", ""),
        level=request.args.get("level", ""),
        mission_id=request.args.get("mission_id", ""),
        date_from=request.args.get("date_from", ""),
        date_to=request.args.get("date_to", ""),
    )
    return Response(
        json.dumps({"missions": logger.list_missions(), "logs": rows}, indent=2),
        mimetype="application/json",
        headers={"Content-Disposition": "attachment; filename=cockpit_mission_logs.json"},
    )


@system_bp.post("/api/logs/clear")
def clear_logs():
    logger = current_app.extensions["event_logger"]
    deleted = logger.clear()
    logger.log("SYSTEM", f"Mission logs cleared ({deleted} records removed)", level="WARNING")
    return jsonify({"ok": True, "deleted": deleted})


@system_bp.post("/api/settings")
def update_settings():
    body = request.get_json(silent=True) or {}
    tm = current_app.extensions["telemetry_manager"]
    udp = current_app.extensions["udp_receiver"]
    sr = current_app.extensions["serial_receiver"]
    cm = current_app.extensions["camera_manager"]
    det = current_app.extensions["detection_engine"]
    trk = current_app.extensions["tracking_engine"]
    logger = current_app.extensions["event_logger"]

    try:
        if "esp32_devkit_ip" in body:
            current_app.extensions["servo_controller"].configure(esp32_ip=str(body.get("esp32_devkit_ip") or ""))
        if "comm_mode" in body:
            new_mode = str(body["comm_mode"]).upper()
            if new_mode not in ("USB_SERIAL", "UDP_WIFI"):
                return jsonify({"ok": False, "error": "comm_mode must be USB_SERIAL or UDP_WIFI"}), 400
            current_app.extensions["comm_mode"] = new_mode
            if new_mode == "USB_SERIAL":
                if udp.is_running():
                    udp.stop()
            else:
                sr.disconnect()
                if not udp.is_running():
                    udp.start()
        if "udp_port" in body and int(body["udp_port"]) != udp.port:
            new_port = int(body["udp_port"])
            if not (1024 <= new_port <= 65535):
                return jsonify({"ok": False, "error": "UDP port must be between 1024 and 65535"}), 400
            if current_app.extensions.get("comm_mode") == "UDP_WIFI":
                udp.restart(new_port)
            else:
                udp.port = new_port
        if "esp32_timeout_sec" in body:
            tm.set_timeout(float(body["esp32_timeout_sec"]))
        if "history_size" in body:
            tm.set_history_size(int(body["history_size"]))
        if any(k in body for k in (
            "camera_source", "camera_index", "camera_width", "camera_height",
            "camera_fps", "esp32_cam_url", "camera_ip", "stream_port",
            "auto_reconnect", "connect_timeout",
        )):
            cm.configure(
                source_type=body.get("camera_source"),
                camera_index=body.get("camera_index"),
                width=body.get("camera_width"),
                height=body.get("camera_height"),
                target_fps=body.get("camera_fps"),
                esp32_cam_url=body.get("esp32_cam_url"),
                camera_ip=body.get("camera_ip"),
                stream_port=body.get("stream_port"),
                auto_reconnect=body.get("auto_reconnect"),
                connect_timeout=body.get("connect_timeout"),
            )
        if any(k in body for k in ("model_path", "confidence", "ai_device", "frame_skip")):
            det.configure(
                model_path=body.get("model_path"),
                confidence=body.get("confidence"),
                device_pref=body.get("ai_device"),
                frame_skip=body.get("frame_skip"),
            )
            trk.configure(
                model_path=body.get("model_path"),
                confidence=body.get("confidence"),
                device_pref=body.get("ai_device"),
            )
    except (TypeError, ValueError):
        return jsonify({"ok": False, "error": "Invalid settings value provided"}), 400

    logger.log("SYSTEM", "System settings updated via dashboard", level="INFO")
    return jsonify({"ok": True, "message": "Settings applied"})


@system_bp.get("/api/missions")
def list_missions():
    logger = current_app.extensions["event_logger"]
    missions = logger.list_missions()
    return jsonify({
        "ok": True,
        "active_mission_id": logger.get_active_mission_id(),
        "missions": missions,
    })


@system_bp.post("/api/missions/start")
def start_mission():
    logger = current_app.extensions["event_logger"]
    body = request.get_json(silent=True) or {}
    notes = str(body.get("notes", "")).strip() or "Operator Mission Session"
    mission = logger.start_mission(notes=notes)
    return jsonify({"ok": True, "mission": mission, "active_mission_id": mission["mission_id"]})


@system_bp.post("/api/missions/end")
def end_mission():
    logger = current_app.extensions["event_logger"]
    body = request.get_json(silent=True) or {}
    mid = body.get("mission_id")
    ended = logger.end_mission(mission_id=mid)
    return jsonify({"ok": True, "mission": ended, "active_mission_id": logger.get_active_mission_id()})


@system_bp.get("/api/missions/<mission_id>")
def get_mission_details(mission_id: str):
    logger = current_app.extensions["event_logger"]
    details = logger.get_mission_details(mission_id)
    if not details:
        return jsonify({"ok": False, "error": f"Mission '{mission_id}' not found"}), 404
    return jsonify({"ok": True, "mission": details})


@system_bp.delete("/api/missions/<mission_id>")
def delete_mission(mission_id: str):
    logger = current_app.extensions["event_logger"]
    ok = logger.delete_mission(mission_id)
    if not ok:
        return jsonify({"ok": False, "error": f"Mission '{mission_id}' not found"}), 404
    return jsonify({"ok": True, "deleted_mission_id": mission_id})


@system_bp.post("/api/system/refresh_gpu")
def refresh_gpu_status():
    mon = current_app.extensions["system_monitor"]
    det = current_app.extensions["detection_engine"]
    info = mon.get_info(include_live_gpu=True)
    return jsonify({
        "ok": True,
        "system": info,
        "detection": det.get_status(),
    })


@system_bp.get("/api/diagnostics")
def system_diagnostics():
    tm = current_app.extensions["telemetry_manager"]
    sr = current_app.extensions["serial_receiver"]
    udp = current_app.extensions["udp_receiver"]
    cm = current_app.extensions["camera_manager"]
    csm = current_app.extensions["cam_serial_monitor"]
    det = current_app.extensions["detection_engine"]
    trk = current_app.extensions["tracking_engine"]
    camo = current_app.extensions["camouflage_analyzer"]
    mon = current_app.extensions["system_monitor"]
    logger = current_app.extensions["event_logger"]

    t_state = tm.get_state()
    sr_state = sr.get_status()
    cam_state = cm.get_status()
    csm_state = csm.get_status()
    det_state = det.get_status()
    trk_state = trk.get_status()
    sys_info = mon.get_info()
    reserved = get_reserved_ports()
    ports = list_serial_ports()

    issues = []
    if not sr_state.get("connected") and not t_state.get("status") == "CONNECTED":
        issues.append({"subsystem": "MAIN ESP32", "severity": "INFO", "detail": "USB Serial disconnected"})
    if t_state.get("mpu6050_status") == "BAD_PACKET":
        issues.append({"subsystem": "MPU6050", "severity": "ERROR", "detail": t_state.get("last_error") or "Malformed telemetry packet"})
    if cam_state.get("status") == "ERROR":
        issues.append({"subsystem": "CAMERA", "severity": "ERROR", "detail": cam_state.get("error") or "Stream error"})
    if det_state.get("error"):
        issues.append({"subsystem": "AI ENGINE", "severity": "ERROR", "detail": det_state.get("error")})

    return jsonify({
        "ok": True,
        "issues": issues,
        "hardware": {
            "main_esp32_serial": sr_state,
            "telemetry": {
                "status": t_state.get("status"),
                "mpu6050_status": t_state.get("mpu6050_status"),
                "rate_hz": t_state.get("rate_hz"),
                "packet_count": t_state.get("packet_count"),
                "invalid_count": t_state.get("invalid_count"),
                "last_packet_ts": t_state.get("last_packet_ts"),
                "last_error": t_state.get("last_error"),
            },
            "udp": {"running": udp.is_running(), "host": udp.host, "port": udp.port},
            "esp32_cam_serial": csm_state,
            "camera": cam_state,
            "servo": current_app.extensions["servo_controller"].get_status(),
            "com_ports": ports,
            "reserved_ports": reserved,
        },
        "software": {
            "python_version": platform.python_version(),
            "platform": platform.platform(),
            "comm_mode": current_app.extensions.get("comm_mode", "USB_SERIAL"),
            "detection": det_state,
            "tracking": trk_state,
            "camouflage": camo.get_status(),
            "yolo_model_exists": os.path.exists(det.model_path),
            "active_mission_id": logger.get_active_mission_id(),
            "websocket_active": True,
        },
        "system": sys_info,
    })
