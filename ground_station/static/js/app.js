/* COCKPIT Core Application Shell, 12-Page Navigation, Overview Live Sync & Settings */

window.CockpitApp = {
  socket: null,
  activeView: "overview",
  unreadNotifs: 0,
  autoDiagEnabled: true,
  validViews: new Set([
    "overview", "telemetry", "instruments", "logs",
    "camera", "detection", "tracking", "camouflage",
    "devices", "ai_compute", "diagnostics", "settings",
  ]),

  escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text == null ? "" : String(text);
    return div.innerHTML;
  },

  formatUptime(sec) {
    if (sec == null) return "00:00:00";
    const s = Math.max(0, Number(sec));
    const h = String(Math.floor(s / 3600)).padStart(2, "0");
    const m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
    const r = String(s % 60).padStart(2, "0");
    return `${h}:${m}:${r}`;
  },

  toast(msg, kind = "info") {
    const container = document.getElementById("toastContainer");
    if (!container) return;
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  },

  async api(url, options = {}) {
    try {
      const resp = await fetch(url, {
        headers: { "Content-Type": "application/json" },
        ...options,
      });
      const data = await resp.json().catch(() => ({ ok: false, error: "Invalid JSON response" }));
      return { status: resp.status, ...data };
    } catch (err) {
      return { ok: false, error: "Backend server unreachable" };
    }
  },

  switchView(viewName) {
    if (!this.validViews.has(viewName)) viewName = "overview";
    this.activeView = viewName;

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });
    document.querySelectorAll(".view-section").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `view-${viewName}`);
    });

    document.getElementById("sidebar")?.classList.remove("mobile-open");

    if (viewName === "logs") window.CockpitMissionsDiag?.loadMissionsAndLogs();
    if (viewName === "camera") {
      window.CockpitCamera?.loadGallery();
      window.CockpitCamera?.probeSensorCapabilities();
    }
    if (viewName === "devices") {
      this.refreshSerialPorts();
      this.loadSystemInfo();
      window.CockpitMissionsDiag?.loadDiagnostics();
    }
    if (viewName === "ai_compute" || viewName === "diagnostics") {
      window.CockpitMissionsDiag?.loadDiagnostics();
    }
    if (viewName === "settings") {
      this.loadSystemInfo();
    }
  },

  updateTopAiPill(detState = null, trkState = null) {
    const topAi = document.getElementById("topAiStatus");
    const pillAi = document.getElementById("pillAi");
    const sumAi = document.getElementById("sumAiEngine");

    const detRunning = detState ? Boolean(detState.running) : Boolean(window.CockpitDetection?.streaming);
    const trkRunning = trkState ? Boolean(trkState.running) : Boolean(window.CockpitTracking?.lastRunning);
    const detErr = detState?.error || "";

    let stateText = "IDLE";
    if (detErr) stateText = "ERROR";
    else if (detRunning || trkRunning) stateText = "PROCESSING";

    if (topAi) {
      topAi.textContent = stateText;
      topAi.className = stateText === "PROCESSING"
        ? "top-pill-val mono ok"
        : stateText === "ERROR"
        ? "top-pill-val mono err"
        : "top-pill-val mono warn";
      pillAi?.classList.toggle("is-online", stateText === "PROCESSING");
      pillAi?.classList.toggle("is-error", stateText === "ERROR");
    }
    if (sumAi) {
      sumAi.textContent = stateText === "PROCESSING" ? "Processing" : stateText === "ERROR" ? "Error" : "Idle";
      sumAi.className =
        stateText === "PROCESSING"
          ? "summary-value mono text-success"
          : stateText === "ERROR"
          ? "summary-value mono text-critical"
          : "summary-value mono";
    }
  },

  applySystemResources(sys, historySize = null) {
    if (!sys) return;
    const gpu = sys.gpu || {};

    const setT = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = v;
    };
    const setBar = (id, pct) => {
      const el = document.getElementById(id);
      if (el) el.style.width = `${Math.max(0, Math.min(100, Number(pct || 0)))}%`;
    };

    const cpuPct = Number(sys.cpu_percent || 0);
    setT("ovCpuPct", `${cpuPct.toFixed(1)}%`);
    setBar("ovCpuBar", cpuPct);

    const ramPct = Number(sys.memory_percent || 0);
    setT("ovRamText", `${ramPct.toFixed(1)}% (${sys.memory_used_gb ?? 0}/${sys.memory_total_gb ?? 0} GB)`);
    setBar("ovRamBar", ramPct);

    const gpuName = gpu.gpu_device_name && gpu.gpu_device_name !== "None" ? gpu.gpu_device_name : "";
    setT("ovGpuLabel", gpuName ? `GPU (${gpuName})` : "GPU Usage");
    if (gpu.gpu_util_percent != null) {
      setT("ovGpuText", `${Number(gpu.gpu_util_percent).toFixed(1)}%`);
      setBar("ovGpuBar", gpu.gpu_util_percent);
    } else if (gpu.cuda_available) {
      setT("ovGpuText", "CUDA Active");
      setBar("ovGpuBar", 15);
    } else {
      setT("ovGpuText", "N/A");
      setBar("ovGpuBar", 0);
    }

    if (sys.uptime_sec != null) setT("ovUptimeVal", this.formatUptime(sys.uptime_sec));
    if (historySize != null) setT("ovBufferVal", String(historySize));
  },

  appendOverviewEvent(ev) {
    const list = document.getElementById("ovEventList");
    if (list) {
      const row = document.createElement("div");
      row.className = "event-row";
      const dotCls = ev.level === "ERROR" ? "dot-critical" : ev.level === "WARNING" ? "dot-warn" : "dot-success";
      const catCls = ev.level === "ERROR" ? "text-critical" : ev.level === "WARNING" ? "text-warning" : "text-accent";
      const timeStr = (ev.timestamp || "").split(" ")[1] || ev.timestamp || "";
      row.innerHTML = `<span class="dot ${dotCls}" style="margin-top:4px;"></span><span class="mono text-muted">${this.escapeHtml(timeStr)}</span> <span class="${catCls} mono">[${this.escapeHtml(ev.category)}]</span> <span>${this.escapeHtml(ev.message)}</span>`;
      list.prepend(row);
      while (list.children.length > 60) list.removeChild(list.lastChild);
    }

    if (ev.level === "WARNING" || ev.level === "ERROR") {
      const nList = document.getElementById("notifList");
      if (nList) {
        if (nList.children.length === 1 && nList.firstElementChild?.classList.contains("text-muted")) {
          nList.innerHTML = "";
        }
        const item = document.createElement("div");
        item.className = "event-row";
        const cls = ev.level === "ERROR" ? "text-critical" : "text-warning";
        item.innerHTML = `<div><div class="${cls} mono" style="font-size:10.5px;">[${this.escapeHtml(ev.level)} | ${this.escapeHtml(ev.category)}] ${this.escapeHtml(ev.timestamp || "")}</div><div>${this.escapeHtml(ev.message)}</div></div>`;
        nList.prepend(item);
        while (nList.children.length > 25) nList.removeChild(nList.lastChild);
      }
      this.unreadNotifs += 1;
      const badge = document.getElementById("notifCountBadge");
      if (badge) {
        badge.textContent = String(this.unreadNotifs);
        badge.classList.remove("hidden");
      }
    }
  },

  confirmAction(title, message, onConfirm) {
    const modal = document.getElementById("cockpitConfirmModal");
    if (!modal) return;
    document.getElementById("confirmModalTitle").textContent = title;
    document.getElementById("confirmModalMessage").textContent = message;
    modal.classList.remove("hidden");

    const close = () => modal.classList.add("hidden");
    const okBtn = document.getElementById("confirmModalOk");
    okBtn.onclick = async () => {
      modal.classList.add("hidden");
      await onConfirm();
    };
    document.getElementById("confirmModalCancel").onclick = close;
    document.getElementById("confirmModalClose").onclick = close;
  },

  openDetailModal(title, htmlContent) {
    const modal = document.getElementById("cockpitDetailModal");
    if (!modal) return;
    document.getElementById("detailModalTitle").textContent = title;
    document.getElementById("detailModalBody").innerHTML = htmlContent;
    modal.classList.remove("hidden");
  },

  openLightbox(url, title = "Snapshot") {
    const modal = document.getElementById("cockpitLightbox");
    if (!modal) return;
    document.getElementById("lightboxTitle").textContent = title;
    document.getElementById("lightboxImg").src = url;
    document.getElementById("lightboxDownload").href = url;
    modal.classList.remove("hidden");
  },

  async refreshSerialPorts() {
    const res = await this.api("/api/serial/ports");
    if (!res.ok) return;
    const ports = res.ports || [];

    const populateSelect = (elId, preferCp210x) => {
      const sel = document.getElementById(elId);
      if (!sel) return;
      const prev = sel.value;
      if (!ports.length) {
        sel.innerHTML = `<option value="">No COM ports detected</option>`;
        return;
      }
      sel.innerHTML = ports
        .map((p) => {
          const tag = p.is_cp210x ? " [CP210x Recommended]" : "";
          return `<option value="${this.escapeHtml(p.device)}">${this.escapeHtml(p.device)} — ${this.escapeHtml(p.description)}${tag}</option>`;
        })
        .join("");
      if (prev && ports.some((p) => p.device === prev)) {
        sel.value = prev;
      } else if (preferCp210x) {
        const rec = ports.find((p) => p.recommended);
        if (rec) sel.value = rec.device;
      }
    };

    populateSelect("serialPortSelect", true);
    populateSelect("camSerialPortSelect", false);
  },

  async loadSystemInfo() {
    const res = await this.api("/api/system/info");
    if (!res.ok) return;

    const net = res.network || {};
    const cam = res.camera || {};
    const ai = res.ai || {};
    const sys = res.system || {};
    const gpu = sys.gpu || {};
    const sto = res.storage || {};

    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el && v != null) el.value = v;
    };
    const setText = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = v;
    };

    setVal("dmCommMode", res.comm_mode || "USB_SERIAL");
    setVal("dmUdpPort", net.udp_port || 4210);
    setVal("dmCamIp", cam.camera_ip || "10.236.169.26");
    setVal("dmCamPort", cam.stream_port || 81);
    setVal("dmCamUrl", cam.esp32_cam_url || "http://10.236.169.26:81/stream");

    setVal("setCommMode", res.comm_mode || "USB_SERIAL");
    setVal("setUdpPort", net.udp_port || 4210);
    setVal("setTimeoutSec", net.esp32_timeout_sec || 3.0);
    setVal("setEsp32DevkitIp", res.servo?.esp32_ip || "");
    setVal("setHistorySize", net.history_size || 300);

    setVal("setCamSource", cam.source_type || "esp32cam");
    setVal("setCamIndex", cam.camera_index ?? 0);
    setVal("setCamIp", cam.camera_ip || "10.236.169.26");
    setVal("setCamPort", cam.stream_port || 81);
    setVal("setEsp32CamUrl", cam.esp32_cam_url || "http://10.236.169.26:81/stream");
    setVal("setCamTimeout", cam.connect_timeout || 4.0);
    const setAutoRec = document.getElementById("setCamAutoReconnect");
    if (setAutoRec) setAutoRec.checked = cam.auto_reconnect !== false;

    setVal("setModelPath", ai.model_path || "models/yolov8n.pt");
    setVal("setConfidence", ai.confidence ?? 0.45);
    window.CockpitControls?.setKnobValue("setConf", ai.confidence ?? 0.45, false);
    setVal("setAiDevice", ai.device_pref || "auto");
    setVal("setFrameSkip", ai.frame_skip ?? 2);
    window.CockpitControls?.setKnobValue("setSkip", ai.frame_skip ?? 2, false);
    setText("setGpuName", gpu.cuda_available ? `${gpu.gpu_device_name} (CUDA)` : `CPU (${sys.cpu_name || "Host"})`);
    setText("setCapturesDir", sto.captures_dir || "--");
    setText("setDbPath", sto.database_path || "--");
  },

  async fetchStatus() {
    const res = await this.api("/api/status");
    const topSys = document.getElementById("topSysStatus");
    const dotSys = document.getElementById("dotSys");
    const pillSys = document.getElementById("pillSys");

    if (!res.ok) {
      if (topSys && dotSys) {
        topSys.textContent = "OFFLINE";
        topSys.className = "top-pill-val mono err";
        dotSys.className = "dot dot-critical";
        pillSys?.classList.remove("is-online");
        pillSys?.classList.add("is-error");
      }
      return;
    }

    if (topSys && dotSys) {
      topSys.textContent = "ONLINE";
      topSys.className = "top-pill-val mono ok";
      dotSys.className = "dot dot-success";
      pillSys?.classList.add("is-online");
      pillSys?.classList.remove("is-error");
    }

    window.CockpitTelemetry?.applyState(res.telemetry, res.serial, res.comm_mode);
    window.CockpitCamera?.applyStatus(res.camera, res.cam_serial);
    window.CockpitDetection?.applyStatus(res.detection);
    window.CockpitTracking?.applyStatus(res.tracking);
    window.CockpitTracking?.applyServoStatus(res.servo);
    this.updateTopAiPill(res.detection, res.tracking);
    this.applySystemResources(res.system, res.history_size);
  },

  initSocket() {
    if (!window.io) return;
    this.socket = io();

    this.socket.on("connect", () => {
      const topSys = document.getElementById("topSysStatus");
      const dotSys = document.getElementById("dotSys");
      const pillSys = document.getElementById("pillSys");
      if (topSys && dotSys) {
        topSys.textContent = "ONLINE";
        topSys.className = "top-pill-val mono ok";
        dotSys.className = "dot dot-success";
        pillSys?.classList.add("is-online");
        pillSys?.classList.remove("is-error");
      }
    });

    this.socket.on("disconnect", () => {
      const topSys = document.getElementById("topSysStatus");
      const dotSys = document.getElementById("dotSys");
      const pillSys = document.getElementById("pillSys");
      if (topSys && dotSys) {
        topSys.textContent = "OFFLINE";
        topSys.className = "top-pill-val mono err";
        dotSys.className = "dot dot-critical";
        pillSys?.classList.remove("is-online");
        pillSys?.classList.add("is-error");
      }
    });

    this.socket.on("telemetry_update", (state) => {
      window.CockpitTelemetry?.applyState(state, state.serial, state.comm_mode);
    });
    this.socket.on("camera_status_update", (cam) => {
      window.CockpitCamera?.applyStatus(cam, null);
    });
    this.socket.on("cam_serial_update", (camSerial) => {
      window.CockpitCamera?.applyCamSerialStatus(camSerial);
    });
    this.socket.on("detection_update", (det) => {
      window.CockpitDetection?.applyStatus(det);
    });
    this.socket.on("tracking_update", (trk) => {
      window.CockpitTracking?.applyStatus(trk);
    });
    this.socket.on("servo_update", (servo) => {
      window.CockpitTracking?.applyServoStatus(servo);
    });
    this.socket.on("event_log", (ev) => {
      this.appendOverviewEvent(ev);
    });
  },

  bindDeviceAndSettingsControls() {
    document.getElementById("btnRefreshPorts")?.addEventListener("click", async () => {
      await this.refreshSerialPorts();
      window.CockpitMissionsDiag?.loadDiagnostics();
      this.toast("COM ports refreshed", "info");
    });

    document.getElementById("btnSerialConnect")?.addEventListener("click", async () => {
      const port = document.getElementById("serialPortSelect")?.value;
      const baudrate = Number(document.getElementById("serialBaudSelect")?.value || 115200);
      if (!port) {
        this.toast("Select a valid COM port for Main ESP32", "warning");
        return;
      }
      const res = await this.api("/api/serial/connect", {
        method: "POST",
        body: JSON.stringify({ port, baudrate }),
      });
      this.toast(res.ok ? res.message : res.error, res.ok ? "success" : "error");
      this.fetchStatus();
      window.CockpitMissionsDiag?.loadDiagnostics();
    });

    document.getElementById("btnSerialDisconnect")?.addEventListener("click", async () => {
      const res = await this.api("/api/serial/disconnect", { method: "POST" });
      this.toast(res.ok ? res.message : res.error, res.ok ? "info" : "error");
      this.fetchStatus();
      window.CockpitMissionsDiag?.loadDiagnostics();
    });

    document.getElementById("dmCommMode")?.addEventListener("change", async (e) => {
      const mode = e.target.value;
      const res = await this.api("/api/settings", {
        method: "POST",
        body: JSON.stringify({ comm_mode: mode }),
      });
      this.toast(res.ok ? `Communication mode switched to ${mode}` : res.error, res.ok ? "success" : "error");
      this.fetchStatus();
    });

    document.getElementById("btnDmUdpStart")?.addEventListener("click", async () => {
      const port = Number(document.getElementById("dmUdpPort")?.value || 4210);
      const res = await this.api("/api/telemetry/udp/start", {
        method: "POST",
        body: JSON.stringify({ port }),
      });
      this.toast(res.ok ? res.message : res.error, res.ok ? "success" : "error");
      this.fetchStatus();
      this.loadSystemInfo();
    });

    document.getElementById("btnDmUdpStop")?.addEventListener("click", async () => {
      const res = await this.api("/api/telemetry/udp/stop", { method: "POST" });
      this.toast(res.ok ? res.message : res.error, res.ok ? "info" : "error");
      this.fetchStatus();
    });

    document.getElementById("btnCamSerialConnect")?.addEventListener("click", async () => {
      const port = document.getElementById("camSerialPortSelect")?.value;
      const baudrate = Number(document.getElementById("camSerialBaudSelect")?.value || 115200);
      if (!port) {
        this.toast("Select an ESP32-CAM COM port", "warning");
        return;
      }
      const res = await this.api("/api/camera/serial/connect", {
        method: "POST",
        body: JSON.stringify({ port, baudrate }),
      });
      if (res.cam_serial) window.CockpitCamera?.applyCamSerialStatus(res.cam_serial);
      this.toast(res.ok ? res.message : res.error, res.ok ? "success" : "error");
      window.CockpitMissionsDiag?.loadDiagnostics();
    });

    document.getElementById("btnCamSerialDisconnect")?.addEventListener("click", async () => {
      const res = await this.api("/api/camera/serial/disconnect", { method: "POST" });
      if (res.cam_serial) window.CockpitCamera?.applyCamSerialStatus(res.cam_serial);
      this.toast("ESP32-CAM USB serial disconnected", "info");
      window.CockpitMissionsDiag?.loadDiagnostics();
    });

    const syncDmUrlFromIpPort = () => {
      const ip = document.getElementById("dmCamIp")?.value?.trim();
      const port = document.getElementById("dmCamPort")?.value?.trim();
      const urlEl = document.getElementById("dmCamUrl");
      if (ip && port && urlEl) urlEl.value = `http://${ip}:${port}/stream`;
    };
    document.getElementById("dmCamIp")?.addEventListener("input", syncDmUrlFromIpPort);
    document.getElementById("dmCamPort")?.addEventListener("input", syncDmUrlFromIpPort);

    document.getElementById("btnDmCamTest")?.addEventListener("click", async () => {
      const probeEl = document.getElementById("dmCamProbeResult");
      if (probeEl) probeEl.textContent = "Probing ESP32-CAM...";
      const res = await this.api("/api/camera/test", {
        method: "POST",
        body: JSON.stringify({
          source_type: "esp32cam",
          camera_ip: document.getElementById("dmCamIp")?.value?.trim(),
          stream_port: Number(document.getElementById("dmCamPort")?.value || 81),
          esp32_cam_url: document.getElementById("dmCamUrl")?.value?.trim(),
        }),
      });
      if (probeEl) {
        probeEl.textContent = res.ok ? `REACHABLE (${res.latency_ms} ms)` : res.message || res.error || "UNREACHABLE";
      }
      this.toast(res.message || res.error, res.ok ? "success" : "error");
    });

    document.getElementById("btnDmCamSave")?.addEventListener("click", async () => {
      const res = await this.api("/api/camera/config", {
        method: "POST",
        body: JSON.stringify({
          source_type: "esp32cam",
          camera_ip: document.getElementById("dmCamIp")?.value?.trim(),
          stream_port: Number(document.getElementById("dmCamPort")?.value || 81),
          esp32_cam_url: document.getElementById("dmCamUrl")?.value?.trim(),
        }),
      });
      this.toast(res.ok ? "ESP32-CAM configuration saved" : res.error, res.ok ? "success" : "error");
      this.fetchStatus();
    });

    document.getElementById("btnDmCamStart")?.addEventListener("click", () => {
      window.CockpitCamera?.startCamera({
        source_type: "esp32cam",
        camera_ip: document.getElementById("dmCamIp")?.value?.trim(),
        stream_port: Number(document.getElementById("dmCamPort")?.value || 81),
        esp32_cam_url: document.getElementById("dmCamUrl")?.value?.trim(),
      });
    });

    document.getElementById("btnDmCamStop")?.addEventListener("click", () => {
      window.CockpitCamera?.stopCamera();
    });

    document.getElementById("btnSaveSettings")?.addEventListener("click", async () => {
      const payload = {
        comm_mode: document.getElementById("setCommMode")?.value,
        udp_port: Number(document.getElementById("setUdpPort")?.value || 4210),
        esp32_timeout_sec: Number(document.getElementById("setTimeoutSec")?.value || 3.0),
        esp32_devkit_ip: document.getElementById("setEsp32DevkitIp")?.value?.trim() || "",
        history_size: Number(document.getElementById("setHistorySize")?.value || 300),
        camera_source: document.getElementById("setCamSource")?.value,
        camera_index: Number(document.getElementById("setCamIndex")?.value || 0),
        camera_ip: document.getElementById("setCamIp")?.value?.trim(),
        stream_port: Number(document.getElementById("setCamPort")?.value || 81),
        esp32_cam_url: document.getElementById("setEsp32CamUrl")?.value?.trim(),
        connect_timeout: Number(document.getElementById("setCamTimeout")?.value || 4.0),
        auto_reconnect: Boolean(document.getElementById("setCamAutoReconnect")?.checked),
        model_path: document.getElementById("setModelPath")?.value?.trim(),
        confidence: Number(document.getElementById("setConfidence")?.value || 0.45),
        ai_device: document.getElementById("setAiDevice")?.value,
        frame_skip: Number(document.getElementById("setFrameSkip")?.value || 2),
      };
      const res = await this.api("/api/settings", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      this.toast(res.ok ? "All settings applied and saved" : res.error, res.ok ? "success" : "error");
      this.fetchStatus();
      this.loadSystemInfo();
    });

    const prefCol = document.getElementById("setPrefSidebarCollapsed");
    if (prefCol) {
      prefCol.checked = localStorage.getItem("cockpit_sidebar_collapsed") === "true";
      prefCol.addEventListener("change", () => {
        localStorage.setItem("cockpit_sidebar_collapsed", String(prefCol.checked));
        document.body.classList.toggle("sidebar-collapsed", prefCol.checked);
      });
    }
    const prefAutoDiag = document.getElementById("setPrefAutoDiag");
    if (prefAutoDiag) {
      prefAutoDiag.addEventListener("change", () => {
        this.autoDiagEnabled = prefAutoDiag.checked;
      });
    }
  },

  initShellControls() {
    if (window.lucide?.createIcons) {
      window.lucide.createIcons();
    }

    if (localStorage.getItem("cockpit_sidebar_collapsed") === "true") {
      document.body.classList.add("sidebar-collapsed");
    }

    document.getElementById("sidebarToggleBtn")?.addEventListener("click", () => {
      if (window.innerWidth <= 960) {
        document.getElementById("sidebar")?.classList.toggle("mobile-open");
      } else {
        const collapsed = document.body.classList.toggle("sidebar-collapsed");
        localStorage.setItem("cockpit_sidebar_collapsed", String(collapsed));
      }
    });

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => this.switchView(btn.dataset.view));
    });
    document.querySelectorAll("[data-nav]").forEach((el) => {
      el.addEventListener("click", () => this.switchView(el.dataset.nav));
    });

    const bell = document.getElementById("notifBellBtn");
    const pop = document.getElementById("notifPopover");
    bell?.addEventListener("click", (e) => {
      e.stopPropagation();
      pop?.classList.toggle("hidden");
      this.unreadNotifs = 0;
      const badge = document.getElementById("notifCountBadge");
      if (badge) badge.classList.add("hidden");
    });
    document.getElementById("btnNotifClear")?.addEventListener("click", () => {
      const list = document.getElementById("notifList");
      if (list) list.innerHTML = `<div class="text-muted" style="font-size:11px;padding:8px;">No recent alerts.</div>`;
    });
    document.addEventListener("click", (e) => {
      if (pop && !pop.contains(e.target) && e.target !== bell) {
        pop.classList.add("hidden");
      }
    });

    document.getElementById("detailModalClose")?.addEventListener("click", () => document.getElementById("cockpitDetailModal")?.classList.add("hidden"));
    document.getElementById("detailModalDone")?.addEventListener("click", () => document.getElementById("cockpitDetailModal")?.classList.add("hidden"));
    document.getElementById("lightboxClose")?.addEventListener("click", () => document.getElementById("cockpitLightbox")?.classList.add("hidden"));
    document.getElementById("lightboxDone")?.addEventListener("click", () => document.getElementById("cockpitLightbox")?.classList.add("hidden"));

    // Live stacked clock & date in topbar
    const updateClock = () => {
      const now = new Date();
      const clockEl = document.getElementById("topClock");
      const dateEl = document.getElementById("topDate");
      if (clockEl) {
        clockEl.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true });
      }
      if (dateEl) {
        dateEl.textContent = now.toLocaleDateString([], { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
      }
    };
    updateClock();
    setInterval(updateClock, 1000);
  },

  async init() {
    window.CockpitControls?.initThemeToggle();
    window.CockpitControls?.initKnobs();
    this.initShellControls();
    window.CockpitTelemetry?.initCharts();
    window.CockpitTelemetry?.bindControls();
    window.CockpitCamera?.bindControls();
    window.CockpitDetection?.bindControls();
    window.CockpitTracking?.bindControls();
    window.CockpitCamouflage?.bindControls();
    window.CockpitMissionsDiag?.bindControls();
    this.bindDeviceAndSettingsControls();

    this.initSocket();
    await this.refreshSerialPorts();
    await this.fetchStatus();
    await this.loadSystemInfo();
    await window.CockpitMissionsDiag?.loadMissions();

    const logsRes = await this.api("/api/logs?limit=25");
    if (logsRes.ok && logsRes.logs?.length) {
      const ovList = document.getElementById("ovEventList");
      if (ovList) ovList.innerHTML = "";
      [...logsRes.logs].reverse().forEach((ev) => this.appendOverviewEvent(ev));
    }

    setInterval(() => {
      if (this.autoDiagEnabled) {
        this.fetchStatus();
        if (this.activeView === "diagnostics" || this.activeView === "ai_compute") {
          window.CockpitMissionsDiag?.loadDiagnostics();
        }
      }
    }, 3000);
  },
};

document.addEventListener("DOMContentLoaded", () => {
  window.CockpitApp.init();
});
