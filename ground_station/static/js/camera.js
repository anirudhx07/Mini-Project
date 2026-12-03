/* COCKPIT ESP32-CAM & Webcam Feed, Snapshot Gallery & Sensor Controls */

window.CockpitCamera = {
  streaming: false,
  activeStreamUrl: "",
  lastCamState: null,

  appendCamSerialLine(line) {
    const box = document.getElementById("camSerialConsoleBox");
    if (!box || !line) return;
    if (box.children.length === 1 && box.firstElementChild?.classList.contains("text-muted")) {
      box.innerHTML = "";
    }
    const row = document.createElement("div");
    row.textContent = line;
    box.appendChild(row);
    while (box.children.length > 120) {
      box.removeChild(box.firstChild);
    }
    box.scrollTop = box.scrollHeight;
  },

  applyCamSerialStatus(camSerial) {
    if (!camSerial) return;
    const usbConn = Boolean(camSerial.connected);

    // Topbar Pill 4: CAM USB
    const topUsb = document.getElementById("topCamUsbStatus");
    const pillCamUsb = document.getElementById("pillCamUsb");
    if (topUsb) {
      topUsb.textContent = usbConn ? "CONNECTED" : "DISCONNECTED";
      topUsb.className = usbConn ? "top-pill-val mono ok" : "top-pill-val mono muted";
      pillCamUsb?.classList.toggle("is-online", usbConn);
    }

    // Overview Summary Strip Cell 3: ESP32-CAM USB
    const sumCamUsb = document.getElementById("sumCamUsb");
    if (sumCamUsb) {
      sumCamUsb.textContent = usbConn ? `USB: ${camSerial.port}` : "USB: Disconnected";
      sumCamUsb.className = usbConn ? "summary-value mono text-success" : "summary-value mono";
    }

    const badge = document.getElementById("camSerialConnBadge");
    if (badge) {
      badge.textContent = usbConn ? `CONNECTED (${camSerial.port})` : "DISCONNECTED";
      badge.className = usbConn ? "badge badge-success mono" : "badge badge-muted mono";
    }
    const lastLn = document.getElementById("camSerialLastLine");
    if (lastLn) lastLn.textContent = camSerial.last_line || camSerial.last_error || "--";
    if (camSerial.last_line) {
      this.appendCamSerialLine(camSerial.last_line);
    }
  },

  applyStatus(cam, camSerial = null) {
    if (camSerial) this.applyCamSerialStatus(camSerial);
    if (!cam) return;
    this.lastCamState = cam;

    const running = Boolean(cam.running);
    const status = cam.status || "DISCONNECTED";
    const isStreaming = status === "STREAMING" || status === "CONNECTED";
    const pillLabel = running ? status : status === "ERROR" || status === "UNAVAILABLE" ? status : "STOPPED";

    // Topbar Pill 5: CAM STREAM
    const topCam = document.getElementById("topCamStatus");
    const pillCam = document.getElementById("pillCamera");
    if (topCam) {
      topCam.textContent = pillLabel;
      topCam.className = isStreaming
        ? "top-pill-val mono ok"
        : status === "CONNECTING" || status === "RECONNECTING"
        ? "top-pill-val mono warn"
        : status === "ERROR" || status === "UNAVAILABLE"
        ? "top-pill-val mono err"
        : "top-pill-val mono muted";
      pillCam?.classList.toggle("is-online", isStreaming);
      pillCam?.classList.toggle("is-error", status === "ERROR" || status === "UNAVAILABLE");
    }

    // Overview Row 1 Summary Cell 4: Camera Stream
    const sumCamStream = document.getElementById("sumCamStream");
    if (sumCamStream) {
      const resLabel = cam.resolution && cam.resolution !== "Unknown" ? cam.resolution : "Active";
      sumCamStream.textContent = isStreaming ? `Streaming (${resLabel})` : running ? status : "Offline";
      sumCamStream.className = isStreaming
        ? "summary-value mono text-success"
        : status === "ERROR"
        ? "summary-value mono text-critical"
        : "summary-value mono";
    }

    // Overview Row 2 Live Camera Preview header + toggle button
    const ovStatus = document.getElementById("ovCamStatus");
    const ovDot = document.getElementById("ovCamLiveDot");
    const ovLiveBadge = document.getElementById("ovCamLiveBadge");
    if (ovStatus && ovDot && ovLiveBadge) {
      ovStatus.textContent = isStreaming ? "LIVE" : running ? status : "OFFLINE";
      ovDot.className = isStreaming ? "dot dot-success" : status === "ERROR" ? "dot dot-critical" : "dot dot-muted";
      ovLiveBadge.className = isStreaming ? "badge badge-success mono" : status === "ERROR" ? "badge badge-critical mono" : "badge badge-muted mono";
    }
    const ovFps = document.getElementById("ovCamFps");
    if (ovFps) ovFps.textContent = `${cam.actual_fps || 0} FPS`;

    const toggleBtn = document.getElementById("btnOvCamToggle");
    const toggleLbl = document.getElementById("ovCamToggleLabel");
    if (toggleBtn && toggleLbl) {
      if (running) {
        toggleBtn.className = "btn btn-guarded";
        toggleLbl.textContent = "Stop Stream";
      } else {
        toggleBtn.className = "btn btn-momentary btn-primary";
        toggleLbl.textContent = "Start Stream";
      }
    }

    // Overview Row 3 Device Status card for ESP32-CAM
    const ovDevCamMeta = document.getElementById("ovDevCamMeta");
    if (ovDevCamMeta) {
      const usbTag = camSerial?.connected ? camSerial.port : "--";
      const netTag = cam.source_type === "esp32cam" ? `${cam.camera_ip || "--"}:${cam.stream_port || 81}` : `Webcam #${cam.camera_index}`;
      ovDevCamMeta.textContent = `USB: ${usbTag} | Wi-Fi: ${netTag}`;
    }

    // Settings, Device Manager, Camera Feed badges
    ["setCamStreamBadge", "dmCamStreamBadge", "camStateBadge", "ovDevCamBadge"].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = pillLabel;
      el.className = isStreaming
        ? "badge badge-success mono"
        : status === "CONNECTING" || status === "RECONNECTING"
        ? "badge badge-warning mono"
        : status === "ERROR" || status === "UNAVAILABLE"
        ? "badge badge-critical mono"
        : "badge badge-muted mono";
    });

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    setText("camResBadge", cam.resolution || "Unknown");
    setText("camLatencyBadge", cam.latency_ms != null ? `${cam.latency_ms} ms` : "-- ms");
    setText("camFeedMeta", `${cam.actual_fps || 0} FPS`);
    setText("camInfoSource", cam.camera_name || cam.source_label || "ESP32-CAM OV2640");
    setText("camInfoIp", cam.source_type === "esp32cam" ? cam.camera_ip || "--" : `Webcam #${cam.camera_index}`);
    setText("camInfoUrl", cam.source_type === "esp32cam" ? cam.esp32_cam_url || "--" : `Local Index ${cam.camera_index}`);
    setText("camInfoRes", cam.resolution || "Unknown");
    setText("camInfoFps", `${cam.actual_fps || 0} FPS`);
    setText("camInfoLatency", cam.latency_ms != null ? `${cam.latency_ms} ms` : "-- ms");
    setText("camInfoLastConn", cam.last_connected_at || "--");
    setText("camInfoAutoReconn", cam.auto_reconnect ? "Enabled" : "Disabled");

    const errNotice = document.getElementById("camErrorNotice");
    if (errNotice) {
      if (cam.error) {
        errNotice.textContent = cam.error;
        errNotice.classList.remove("hidden");
      } else {
        errNotice.textContent = "";
        errNotice.classList.add("hidden");
      }
    }

    const srcSelect = document.getElementById("camSourceSelect");
    if (srcSelect && cam.source_type && document.activeElement !== srcSelect) {
      srcSelect.value = cam.source_type;
    }

    const ovImg = document.getElementById("ovCameraImg");
    const ovPh = document.getElementById("ovCameraPlaceholder");
    const liveImg = document.getElementById("camLiveImg");
    const livePh = document.getElementById("camFeedPlaceholder");

    if (running && !this.streaming) {
      this.streaming = true;
      const streamUrl = `/api/camera/stream?t=${Date.now()}`;
      this.activeStreamUrl = streamUrl;
      if (ovImg && ovPh) {
        ovImg.src = streamUrl;
        ovImg.classList.remove("hidden");
        ovPh.classList.add("hidden");
      }
      if (liveImg && livePh) {
        liveImg.src = streamUrl;
        liveImg.classList.remove("hidden");
        livePh.classList.add("hidden");
      }
    } else if (!running && this.streaming) {
      this.streaming = false;
      this.activeStreamUrl = "";
      if (ovImg && ovPh) {
        ovImg.removeAttribute("src");
        ovImg.classList.add("hidden");
        ovPh.classList.remove("hidden");
      }
      if (liveImg && livePh) {
        liveImg.removeAttribute("src");
        liveImg.classList.add("hidden");
        livePh.classList.remove("hidden");
      }
    }
  },

  async probeSensorCapabilities() {
    const app = window.CockpitApp;
    const msgEl = document.getElementById("camSensorSupportMsg");
    if (msgEl) msgEl.textContent = "Probing ESP32-CAM HTTP sensor endpoints...";
    const res = await app.api("/api/camera/sensor");
    const sensorKnobIds = ["camQuality", "camBrightness", "camContrast", "camGain"];
    const aecChk = document.getElementById("chkCamAec");
    if (!res.ok) {
      if (msgEl) msgEl.textContent = res.error || "Unable to probe camera sensor capabilities.";
      sensorKnobIds.forEach((kid) => window.CockpitControls?.setKnobDisabled(kid, true));
      if (aecChk) aecChk.disabled = true;
      return;
    }
    const supported = Boolean(res.supported);
    if (msgEl) {
      msgEl.textContent = res.reason || (supported ? "OV2640 controls active." : "Unsupported by connected firmware.");
      msgEl.className = supported ? "notice notice-info" : "notice notice-warning";
    }
    const varMap = {
      camQuality: "quality",
      camBrightness: "brightness",
      camContrast: "contrast",
      camGain: "gainceiling",
    };
    sensorKnobIds.forEach((kid) => {
      window.CockpitControls?.setKnobDisabled(kid, !supported);
      const vn = varMap[kid];
      if (supported && res.settings && res.settings[vn] !== undefined) {
        window.CockpitControls?.setKnobValue(kid, res.settings[vn], false);
      }
    });
    if (aecChk) {
      aecChk.disabled = !supported;
      if (supported && res.settings && res.settings.aec !== undefined) {
        aecChk.checked = Boolean(Number(res.settings.aec));
      }
    }
  },

  async loadGallery() {
    const app = window.CockpitApp;
    const grid = document.getElementById("camGalleryGrid");
    const countEl = document.getElementById("camGalleryCount");
    if (!grid) return;

    const res = await app.api("/api/camera/captures");
    if (!res.ok) return;
    const items = res.captures || [];
    if (countEl) countEl.textContent = `${items.length} file${items.length === 1 ? "" : "s"}`;

    if (!items.length) {
      grid.innerHTML = `<div class="text-muted" style="font-size:12px;">No captured snapshots found in storage.</div>`;
      return;
    }

    grid.innerHTML = items
      .map(
        (c) => `
        <div class="gallery-card">
          <img class="gallery-thumb" src="${app.escapeHtml(c.url)}" alt="${app.escapeHtml(c.filename)}" data-open-lightbox="${app.escapeHtml(c.url)}" data-lb-title="${app.escapeHtml(c.filename)}" />
          <div class="gallery-body">
            <div class="gallery-name mono" title="${app.escapeHtml(c.filename)}">${app.escapeHtml(c.filename)}</div>
            <div class="gallery-meta mono">${app.escapeHtml(c.created_at)} &bull; ${c.size_kb} KB</div>
            <div class="gallery-actions">
              <a class="btn btn-sm" href="${app.escapeHtml(c.download_url)}" download>Download</a>
              <button class="btn btn-sm btn-danger" data-delete-cap="${app.escapeHtml(c.filename)}">Delete</button>
            </div>
          </div>
        </div>`
      )
      .join("");

    grid.querySelectorAll("[data-open-lightbox]").forEach((img) => {
      img.addEventListener("click", () => app.openLightbox(img.dataset.openLightbox, img.dataset.lbTitle));
    });

    grid.querySelectorAll("[data-delete-cap]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fname = btn.dataset.deleteCap;
        app.confirmAction("Delete Snapshot", `Permanently delete snapshot "${fname}"?`, async () => {
          const delRes = await app.api(`/api/camera/captures/${encodeURIComponent(fname)}`, { method: "DELETE" });
          app.toast(delRes.ok ? delRes.message : delRes.error, delRes.ok ? "info" : "error");
          if (delRes.ok) this.loadGallery();
        });
      });
    });
  },

  async startCamera(overridePayload = null) {
    const app = window.CockpitApp;
    const payload = overridePayload || {
      source_type: document.getElementById("camSourceSelect")?.value || "esp32cam",
    };
    app.toast("Starting camera stream...", "info");
    const res = await app.api("/api/camera/start", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (res.camera) this.applyStatus(res.camera);
    app.toast(res.ok ? res.message : res.error || res.message, res.ok ? "success" : "error");
    if (res.ok && payload.source_type === "esp32cam") {
      this.probeSensorCapabilities();
    }
  },

  async stopCamera() {
    const app = window.CockpitApp;
    const res = await app.api("/api/camera/stop", { method: "POST" });
    if (res.camera) this.applyStatus(res.camera);
    app.toast("Camera stream stopped", "info");
  },

  async captureSnapshot() {
    const app = window.CockpitApp;
    const res = await app.api("/api/camera/capture", { method: "POST" });
    app.toast(res.ok ? `Snapshot saved: ${res.filename}` : res.error, res.ok ? "success" : "error");
    if (res.ok) this.loadGallery();
  },

  bindControls() {
    const app = window.CockpitApp;
    document.getElementById("btnCamStart")?.addEventListener("click", () => this.startCamera());
    document.getElementById("btnCamStop")?.addEventListener("click", () => this.stopCamera());
    document.getElementById("btnCamCapture")?.addEventListener("click", () => this.captureSnapshot());
    document.getElementById("btnOvCamSnap")?.addEventListener("click", () => this.captureSnapshot());
    document.getElementById("btnRefreshGallery")?.addEventListener("click", () => this.loadGallery());
    document.getElementById("btnProbeCamSensor")?.addEventListener("click", () => this.probeSensorCapabilities());

    document.getElementById("btnOvCamToggle")?.addEventListener("click", () => {
      if (this.lastCamState?.running) this.stopCamera();
      else this.startCamera();
    });

    const openOvFs = () => {
      const vp = document.getElementById("ovCamViewport");
      if (vp?.requestFullscreen) vp.requestFullscreen().catch(() => {});
    };
    document.getElementById("btnOvCamFs")?.addEventListener("click", openOvFs);
    document.getElementById("btnOvCamOverlayFs")?.addEventListener("click", openOvFs);

    document.getElementById("btnCamReconnect")?.addEventListener("click", async () => {
      await this.stopCamera();
      await this.startCamera();
    });

    document.getElementById("btnCamFullscreen")?.addEventListener("click", () => {
      const container = document.getElementById("camVideoContainer");
      if (container?.requestFullscreen) container.requestFullscreen().catch(() => {});
    });

    document.getElementById("btnClearCamConsole")?.addEventListener("click", () => {
      const box = document.getElementById("camSerialConsoleBox");
      if (box) box.innerHTML = `<div class="text-muted">Console cleared. Waiting for ESP32-CAM USB serial lines...</div>`;
    });

    const sendSensorVar = async (varName, val) => {
      const res = await app.api("/api/camera/sensor", {
        method: "POST",
        body: JSON.stringify({ var: varName, val: Number(val) }),
      });
      app.toast(res.message || res.error, res.ok ? "success" : "warning");
    };

    window.CockpitControls?.onKnobChange("camQuality", (v) => sendSensorVar("quality", v));
    window.CockpitControls?.onKnobChange("camBrightness", (v) => sendSensorVar("brightness", v));
    window.CockpitControls?.onKnobChange("camContrast", (v) => sendSensorVar("contrast", v));
    window.CockpitControls?.onKnobChange("camGain", (v) => sendSensorVar("gainceiling", v));
    document.getElementById("chkCamAec")?.addEventListener("change", (e) => {
      sendSensorVar("aec", e.currentTarget.checked ? 1 : 0);
    });
  },
};
