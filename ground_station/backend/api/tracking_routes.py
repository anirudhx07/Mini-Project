"""Multi-Object Tracking API Routes."""

from flask import Blueprint, Response, current_app, jsonify, request


tracking_bp = Blueprint("tracking_api", __name__)


@tracking_bp.get("/api/tracking/status")
def tracking_status():
    trk = current_app.extensions["tracking_engine"]
    return jsonify({"ok": True, "tracking": trk.get_status()})


@tracking_bp.get("/api/tracking/stream")
def tracking_stream():
    trk = current_app.extensions["tracking_engine"]
    if not trk.get_status().get("running"):
        return jsonify({"ok": False, "error": "Object tracking is not running"}), 409
    return Response(
        trk.mjpeg_generator(),
        mimetype="multipart/x-mixed-replace; boundary=frame",
    )


@tracking_bp.post("/api/tracking/start")
def tracking_start():
    trk = current_app.extensions["tracking_engine"]
    body = request.get_json(silent=True) or {}
    try:
        trk.configure(
            model_path=body.get("model_path"),
            confidence=body.get("confidence"),
            device_pref=body.get("device"),
        )
    except (TypeError, ValueError):
        return jsonify({"ok": False, "error": "Invalid tracking parameters"}), 400

    ok, msg = trk.start()
    code = 200 if ok else 409
    return jsonify({"ok": ok, "message": msg, "tracking": trk.get_status()}), code


@tracking_bp.post("/api/tracking/stop")
def tracking_stop():
    trk = current_app.extensions["tracking_engine"]
    trk.stop()
    return jsonify({"ok": True, "message": "Object tracking stopped", "tracking": trk.get_status()})


@tracking_bp.post("/api/tracking/select")
def tracking_select():
    trk = current_app.extensions["tracking_engine"]
    body = request.get_json(silent=True) or {}
    tid = body.get("track_id")
    try:
        trk.set_selected_track(int(tid) if tid is not None and tid != "" else None)
    except (TypeError, ValueError):
        return jsonify({"ok": False, "error": "Invalid track_id"}), 400
    return jsonify({"ok": True, "selected_track_id": trk.get_status()["selected_track_id"]})


@tracking_bp.post("/api/tracking/capture")
def tracking_capture():
    trk = current_app.extensions["tracking_engine"]
    ok, result = trk.capture_snapshot()
    if not ok:
        return jsonify({"ok": False, "error": result}), 409
    return jsonify({"ok": True, "filename": result, "url": f"/api/captures/{result}"})


@tracking_bp.get("/api/servo/status")
def servo_status():
    sc = current_app.extensions["servo_controller"]
    return jsonify({"ok": True, "servo": sc.get_status()})


@tracking_bp.post("/api/servo/move")
def servo_move():
    sc = current_app.extensions["servo_controller"]
    body = request.get_json(silent=True) or {}
    cur = sc.get_status()
    try:
        pan = body.get("pan", cur["pan"])
        tilt = body.get("tilt", cur["tilt"])
        ok, msg = sc.set_angles(pan, tilt, source="manual")
    except (TypeError, ValueError):
        return jsonify({"ok": False, "error": "Invalid pan or tilt angle"}), 400
    return jsonify({"ok": ok, "message": msg, "servo": sc.get_status()}), (200 if ok else 400)


@tracking_bp.post("/api/servo/center")
def servo_center():
    sc = current_app.extensions["servo_controller"]
    ok, msg = sc.center()
    return jsonify({"ok": ok, "message": msg, "servo": sc.get_status()}), (200 if ok else 400)


@tracking_bp.post("/api/servo/config")
def servo_config():
    sc = current_app.extensions["servo_controller"]
    body = request.get_json(silent=True) or {}
    try:
        sc.configure(
            esp32_ip=body.get("esp32_ip"),
            auto_track=body.get("auto_track"),
            deadband_px=body.get("deadband_px"),
            min_interval_sec=body.get("min_interval_sec"),
            gain_pan=body.get("gain_pan"),
            gain_tilt=body.get("gain_tilt"),
            invert_pan=body.get("invert_pan"),
            invert_tilt=body.get("invert_tilt"),
        )
    except (TypeError, ValueError):
        return jsonify({"ok": False, "error": "Invalid servo configuration parameter"}), 400
    return jsonify({"ok": True, "servo": sc.get_status()})
