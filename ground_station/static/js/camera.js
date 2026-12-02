/* COCKPIT ESP32-CAM & Webcam Feed, Snapshot Gallery & Sensor Controls */

window.CockpitCamera = {
  streaming: false,
  activeStreamUrl: "",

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
    const topUsb = document.getElementById("topCamUsbStatus");
    const dotUsb = document.getElementById("dotCamUsb");
    if (topUsb && dotUsb) {
      topUsb.textContent = usbConn ? `CONNECTED (${camSerial.port})` : "DISCONNECTED";
      dotUsb.className = usbConn ? "dot dot-success" : "dot dot-muted";
    }
    const ovUsb = document.getElementById("ovCamUsb");
    if (ovUsb) ovUsb.textContent = usbConn ? `CONNECTED (${camSerial.port})` : "DISCONNECTED";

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

    const running = Boolean(cam.running);
    const status = cam.status || "DISCONNECTED";
    const isStreaming = status === "STREAMING" || status === "CONNECTED";

    // Topbar Camera pill
    const topCam = document.getElementById("topCamStatus");
    const dotCam = document.getElementById("dotCamera");
    if (topCam && dotCam) {
      topCam.textContent = running ? status : status === "ERROR" || status === "UNAVAILABLE" ? status : "STOPPED";
      if (isStreaming) dotCam.className = "dot dot-success";
      else if (status === "CONNECTING" || status === "RECONNECTING") dotCam.className = "dot dot-warn";
      else if (status === "ERROR" || status === "UNAVAILABLE") dotCam.className = "dot dot-critical";
      else dotCam.className = "dot dot-muted";
    }

    // Overview KPI
    const ovStatus = document.getElementById("ovCamStatus");
    const ovFps = document.getElementById("ovCamFps");
    if (ovStatus) {
      ovStatus.textContent = running ? status : status === "ERROR" ? "ERROR" : "STOPPED";
      ovStatus.className = isStreaming ? "badge badge-success mono" : status === "ERROR" ? "badge badge-critical mono" : "badge badge-muted mono";
    }
    if (ovFps) ovFps.textContent = `${cam.actual_fps || 0} FPS`;

    // Settings & Device Manager badges
    ["setCamStreamBadge", "dmCamStreamBadge", "camStateBadge"].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = running ? status : status === "ERROR" ? "ERROR" : "STOPPED";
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
    const inputs = document.querySelectorAll(".cam-sensor-input");
    if (!res.ok) {
      if (msgEl) msgEl.textContent = res.error || "Unable to probe camera sensor capabilities.";
      inputs.forEach((inp) => (inp.disabled = true));
      return;
    }
    const supported = Boolean(res.supported);
    if (msgEl) {
      msgEl.textContent = res.reason || (supported ? "OV2640 controls active." : "Unsupported by connected firmware.");
      msgEl.className = supported ? "notice notice-info" : "notice notice-warning";
    }
    inputs.forEach((inp) => {
      inp.disabled = !supported;
      const varName = inp.dataset.var;
      if (supported && res.settings && res.settings[varName] !== undefined) {
        inp.value = res.settings[varName];
      }
    });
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
    document.getElementById("btnOvCamStart")?.addEventListener("click", () => this.startCamera());
    document.getElementById("btnCamStop")?.addEventListener("click", () => this.stopCamera());
    document.getElementById("btnOvCamStop")?.addEventListener("click", () => this.stopCamera());
    document.getElementById("btnCamCapture")?.addEventListener("click", () => this.captureSnapshot());
    document.getElementById("btnOvCamSnap")?.addEventListener("click", () => this.captureSnapshot());
    document.getElementById("btnRefreshGallery")?.addEventListener("click", () => this.loadGallery());
    document.getElementById("btnProbeCamSensor")?.addEventListener("click", () => this.probeSensorCapabilities());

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

    document.querySelectorAll(".cam-sensor-input").forEach((inp) => {
      inp.addEventListener("change", async () => {
        const res = await app.api("/api/camera/sensor", {
          method: "POST",
          body: JSON.stringify({ var: inp.dataset.var, val: Number(inp.value) }),
        });
        app.toast(res.message || res.error, res.ok ? "success" : "warning");
      });
    });
  },
};
