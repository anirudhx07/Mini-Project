/* COCKPIT Multi-Object Tracking Controller */

window.CockpitTracking = {
  streaming: false,
  lastRunning: false,
  lastTracks: [],

  applyStatus(trk) {
    if (!trk) return;
    const running = Boolean(trk.running);
    this.lastRunning = running;
    this.lastTracks = trk.tracks || [];

    const badge = document.getElementById("trkStatusBadge");
    if (badge) {
      badge.textContent = running ? trk.tracker_mode || "ACTIVE" : "IDLE";
      badge.className = running ? "badge badge-success mono" : "badge badge-muted mono";
    }
    document.getElementById("trkFpsBadge") && (document.getElementById("trkFpsBadge").textContent = `${trk.fps || 0} FPS`);
    document.getElementById("trkInfBadge") && (document.getElementById("trkInfBadge").textContent = `${trk.inference_ms || 0} ms`);

    const warn = document.getElementById("trkUnavailableMsg");
    if (warn) {
      if (trk.error) {
        warn.textContent = trk.error;
        warn.classList.remove("hidden");
      } else {
        warn.textContent = "";
        warn.classList.add("hidden");
      }
    }

    const chkTrk = document.getElementById("chkTrkEnable");
    if (chkTrk && document.activeElement !== chkTrk) {
      chkTrk.checked = running;
    }

    const img = document.getElementById("trkFeedImg");
    const ph = document.getElementById("trkFeedPlaceholder");
    if (running && !this.streaming) {
      this.streaming = true;
      if (img && ph) {
        img.src = `/api/tracking/stream?t=${Date.now()}`;
        img.classList.remove("hidden");
        ph.classList.add("hidden");
      }
    } else if (!running && this.streaming) {
      this.streaming = false;
      if (img && ph) {
        img.removeAttribute("src");
        img.classList.add("hidden");
        ph.classList.remove("hidden");
      }
    }

    this.renderTracks(trk);
    window.CockpitApp?.updateTopAiPill();
  },

  renderTracks(trk) {
    const app = window.CockpitApp;
    const tracks = trk.tracks || [];
    const selId = trk.selected_track_id;
    const locked = tracks.find((t) => t.track_id === selId) || null;

    const setT = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = v;
    };

    if (locked) {
      const [x1, y1, x2, y2] = locked.bbox || [0, 0, 0, 0];
      const cx = Math.round((x1 + x2) / 2);
      const cy = Math.round((y1 + y2) / 2);
      setT("trkLockedHeader", `LOCKED ID #${locked.track_id} (${locked.class_name})`);
      setT("trkLockedId", `#${locked.track_id}`);
      setT("trkLockedClass", locked.class_name);
      setT("trkLockedConf", `${locked.confidence}%`);
      setT("trkLockedBbox", `[${x1}, ${y1}, ${x2}, ${y2}]`);
      setT("trkLockedCenter", `(${cx}, ${cy})`);
      setT("trkLockedState", "LOCKED");
    } else {
      setT("trkLockedHeader", trk.running ? `TRACKING (${tracks.length} ACTIVE)` : "NO LOCK");
      setT("trkLockedId", selId != null ? `#${selId} (SEARCHING)` : "--");
      setT("trkLockedClass", "--");
      setT("trkLockedConf", "--");
      setT("trkLockedBbox", "--");
      setT("trkLockedCenter", "--");
      setT("trkLockedState", trk.running ? "SCANNING" : "IDLE");
    }

    const list = document.getElementById("trkTargetList");
    if (!list) return;
    if (!tracks.length) {
      list.innerHTML = `<div class="text-muted" style="font-size:12px;">No active tracks.</div>`;
      return;
    }

    list.innerHTML = tracks
      .map(
        (t) => `
      <div class="target-chip ${t.track_id === selId ? "locked" : ""}" data-track-id="${t.track_id}">
        <span class="mono"><strong>#${t.track_id}</strong> ${app.escapeHtml(t.class_name)}</span>
        <span class="badge ${t.track_id === selId ? "badge-success" : "badge-info"} mono">${t.confidence}%</span>
      </div>`
      )
      .join("");

    list.querySelectorAll(".target-chip").forEach((chip) => {
      chip.addEventListener("click", async () => {
        const tid = Number(chip.dataset.trackId);
        const res = await app.api("/api/tracking/select", {
          method: "POST",
          body: JSON.stringify({ track_id: tid }),
        });
        if (res.ok) {
          this.appendTrackEvent(`Target ID #${tid} locked`);
          app.fetchStatus();
        }
      });
    });
  },

  appendTrackEvent(msg) {
    const feed = document.getElementById("trkEventList");
    if (!feed) return;
    const row = document.createElement("div");
    row.className = "event-row";
    row.textContent = `${new Date().toLocaleTimeString()} — ${msg}`;
    feed.prepend(row);
    while (feed.children.length > 30) feed.removeChild(feed.lastChild);
  },

  applyServoStatus(servo) {
    if (!servo) return;
    const badge = document.getElementById("servoStatusBadge");
    if (badge) {
      badge.textContent = servo.status || "UNCONFIGURED";
      badge.className =
        servo.status === "ONLINE"
          ? "badge badge-success mono"
          : servo.status === "UNREACHABLE"
          ? "badge badge-critical mono"
          : "badge badge-muted mono";
    }
    const setT = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = v;
    };
    setT("servoPanVal", `${servo.pan ?? 90}°`);
    setT("servoTiltVal", `${servo.tilt ?? 90}°`);
    setT("servoEspIp", servo.esp32_ip || "Not set (Settings)");

    const panS = document.getElementById("servoPanSlider");
    const tiltS = document.getElementById("servoTiltSlider");
    const chk = document.getElementById("chkServoAutoTrack");
    const db = document.getElementById("servoDeadbandInput");
    const rt = document.getElementById("servoRateInput");
    if (panS && document.activeElement !== panS) panS.value = servo.pan ?? 90;
    if (tiltS && document.activeElement !== tiltS) tiltS.value = servo.tilt ?? 90;
    if (chk && document.activeElement !== chk) chk.checked = Boolean(servo.auto_track);
    if (db && document.activeElement !== db) db.value = servo.deadband_px ?? 24;
    if (rt && document.activeElement !== rt) rt.value = Math.round((servo.min_interval_sec ?? 0.15) * 1000);
  },

  bindControls() {
    const app = window.CockpitApp;
    const startTrk = async () => {
      const res = await app.api("/api/tracking/start", { method: "POST", body: JSON.stringify({}) });
      if (res.tracking) this.applyStatus(res.tracking);
      app.toast(res.ok ? res.message : res.error || res.message, res.ok ? "success" : "warning");
      if (res.ok) this.appendTrackEvent("Tracking started");
    };
    const stopTrk = async () => {
      const res = await app.api("/api/tracking/stop", { method: "POST" });
      if (res.tracking) this.applyStatus(res.tracking);
      app.toast("Object tracking stopped", "info");
      this.appendTrackEvent("Tracking stopped");
    };

    document.getElementById("chkTrkEnable")?.addEventListener("change", (e) => {
      if (e.currentTarget.checked) startTrk();
      else stopTrk();
    });
    document.getElementById("btnTrkStart")?.addEventListener("click", startTrk);
    document.getElementById("btnTrkStop")?.addEventListener("click", stopTrk);

    document.getElementById("btnTrkReset")?.addEventListener("click", async () => {
      await app.api("/api/tracking/select", { method: "POST", body: JSON.stringify({ track_id: null }) });
      this.appendTrackEvent("Target lock released");
      app.fetchStatus();
    });

    document.getElementById("btnTrkAutoLock")?.addEventListener("click", async () => {
      if (!this.lastTracks.length) {
        app.toast("No active tracked candidates to lock", "warning");
        return;
      }
      const best = [...this.lastTracks].sort((a, b) => b.confidence - a.confidence)[0];
      await app.api("/api/tracking/select", { method: "POST", body: JSON.stringify({ track_id: best.track_id }) });
      this.appendTrackEvent(`Auto-locked top target #${best.track_id} (${best.class_name})`);
      app.fetchStatus();
    });

    document.getElementById("btnTrkCapture")?.addEventListener("click", async () => {
      const res = await app.api("/api/tracking/capture", { method: "POST" });
      app.toast(res.ok ? `Tracked snapshot saved: ${res.filename}` : res.error, res.ok ? "success" : "error");
    });

    const moveServo = async () => {
      const pan = Number(document.getElementById("servoPanSlider")?.value ?? 90);
      const tilt = Number(document.getElementById("servoTiltSlider")?.value ?? 90);
      const res = await app.api("/api/servo/move", {
        method: "POST",
        body: JSON.stringify({ pan, tilt }),
      });
      if (res.servo) this.applyServoStatus(res.servo);
      if (!res.ok) app.toast(res.error || res.message, "warning");
    };

    document.getElementById("servoPanSlider")?.addEventListener("input", (e) => {
      const el = document.getElementById("servoPanVal");
      if (el) el.textContent = `${e.currentTarget.value}°`;
    });
    document.getElementById("servoTiltSlider")?.addEventListener("input", (e) => {
      const el = document.getElementById("servoTiltVal");
      if (el) el.textContent = `${e.currentTarget.value}°`;
    });
    document.getElementById("servoPanSlider")?.addEventListener("change", moveServo);
    document.getElementById("servoTiltSlider")?.addEventListener("change", moveServo);

    document.getElementById("btnServoCenter")?.addEventListener("click", async () => {
      const res = await app.api("/api/servo/center", { method: "POST" });
      if (res.servo) this.applyServoStatus(res.servo);
      app.toast(res.ok ? "Servos centered (90° / 90°)" : res.error || res.message, res.ok ? "info" : "warning");
    });

    const saveServoCfg = async () => {
      const res = await app.api("/api/servo/config", {
        method: "POST",
        body: JSON.stringify({
          auto_track: Boolean(document.getElementById("chkServoAutoTrack")?.checked),
          deadband_px: Number(document.getElementById("servoDeadbandInput")?.value || 24),
          min_interval_sec: Number(document.getElementById("servoRateInput")?.value || 150) / 1000.0,
        }),
      });
      if (res.servo) this.applyServoStatus(res.servo);
    };

    document.getElementById("chkServoAutoTrack")?.addEventListener("change", saveServoCfg);
    document.getElementById("servoDeadbandInput")?.addEventListener("change", saveServoCfg);
    document.getElementById("servoRateInput")?.addEventListener("change", saveServoCfg);
  },
};
