/* COCKPIT Mission Logs, AI & Compute Monitor, and System Diagnostics */

window.CockpitMissionsDiag = {
  lastDiagnostics: null,

  formatDuration(sec) {
    if (sec == null) return "--";
    const s = Math.max(0, Number(sec));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (hrs > 0) return `${hrs}h ${mins}m ${rem}s`;
    if (mins > 0) return `${mins}m ${rem}s`;
    return `${rem}s`;
  },

  async loadMissionsAndLogs() {
    await this.loadMissions();
    await this.loadMissionLogs();
  },

  async loadMissions() {
    const app = window.CockpitApp;
    const res = await app.api("/api/missions");
    if (!res.ok) return;

    const activeId = res.active_mission_id || "--";
    const activeBadge = document.getElementById("activeMissionBadge");
    if (activeBadge) activeBadge.textContent = activeId;

    const filterSel = document.getElementById("logMissionFilter");
    const missions = res.missions || [];
    if (filterSel) {
      const prev = filterSel.value;
      filterSel.innerHTML =
        `<option value="ALL">All Missions</option>` +
        missions
          .map((m) => `<option value="${app.escapeHtml(m.mission_id)}">${app.escapeHtml(m.mission_id)} (${app.escapeHtml(m.status)})</option>`)
          .join("");
      if (prev && (prev === "ALL" || missions.some((m) => m.mission_id === prev))) {
        filterSel.value = prev;
      }
    }

    const tbody = document.getElementById("missionsTableBody");
    if (!tbody) return;
    if (!missions.length) {
      tbody.innerHTML = `<tr><td colspan="9" class="text-muted">No recorded mission sessions yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = missions
      .map(
        (m) => `
      <tr>
        <td class="mono"><strong>${app.escapeHtml(m.mission_id)}</strong></td>
        <td class="mono">${app.escapeHtml(m.start_time || "--")}</td>
        <td class="mono">${app.escapeHtml(m.end_time || "ACTIVE")}</td>
        <td class="mono">${this.formatDuration(m.duration_sec)}</td>
        <td><span class="badge ${m.status === "ACTIVE" ? "badge-success" : "badge-muted"} mono">${app.escapeHtml(m.status)}</span></td>
        <td class="mono">${m.total_events || 0}</td>
        <td class="mono">${m.captures_count || 0}</td>
        <td>${app.escapeHtml(m.notes || "")}</td>
        <td>
          <div class="toolbar-group" style="gap:4px;">
            <button class="btn btn-sm" data-msn-view="${app.escapeHtml(m.mission_id)}">Details</button>
            <button class="btn btn-sm" data-msn-filter="${app.escapeHtml(m.mission_id)}">Logs</button>
            <button class="btn btn-sm btn-danger" data-msn-del="${app.escapeHtml(m.mission_id)}">Delete</button>
          </div>
        </td>
      </tr>`
      )
      .join("");

    tbody.querySelectorAll("[data-msn-view]").forEach((btn) => {
      btn.addEventListener("click", () => this.openMissionModal(btn.dataset.msnView));
    });
    tbody.querySelectorAll("[data-msn-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (filterSel) filterSel.value = btn.dataset.msnFilter;
        this.loadMissionLogs();
      });
    });
    tbody.querySelectorAll("[data-msn-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mid = btn.dataset.msnDel;
        app.confirmAction("Delete Mission Session", `Delete mission "${mid}" and all its associated event logs?`, async () => {
          const del = await app.api(`/api/missions/${encodeURIComponent(mid)}`, { method: "DELETE" });
          app.toast(del.ok ? `Mission ${mid} deleted` : del.error, del.ok ? "info" : "error");
          if (del.ok) this.loadMissionsAndLogs();
        });
      });
    });
  },

  async openMissionModal(missionId) {
    const app = window.CockpitApp;
    const res = await app.api(`/api/missions/${encodeURIComponent(missionId)}`);
    if (!res.ok) {
      app.toast(res.error || "Failed to load mission details", "error");
      return;
    }
    const m = res.mission;
    const eventsHtml = (m.events || [])
      .slice(0, 60)
      .map(
        (ev) => `<div class="event-row"><span class="mono text-muted">${app.escapeHtml(ev.timestamp)}</span> <span class="badge badge-info mono">${app.escapeHtml(ev.category)}</span> <span>${app.escapeHtml(ev.message)}</span></div>`
      )
      .join("");

    app.openDetailModal(
      `Mission Session: ${m.mission_id}`,
      `
      <div class="status-grid">
        <div class="kv-row"><span>Mission ID</span><strong class="mono">${app.escapeHtml(m.mission_id)}</strong></div>
        <div class="kv-row"><span>Status</span><strong class="mono">${app.escapeHtml(m.status)}</strong></div>
        <div class="kv-row"><span>Start Time</span><strong class="mono">${app.escapeHtml(m.start_time)}</strong></div>
        <div class="kv-row"><span>End Time</span><strong class="mono">${app.escapeHtml(m.end_time || "In Progress")}</strong></div>
        <div class="kv-row"><span>Duration</span><strong class="mono">${this.formatDuration(m.duration_sec)}</strong></div>
        <div class="kv-row"><span>Notes</span><strong>${app.escapeHtml(m.notes || "--")}</strong></div>
      </div>
      <div class="sub-label" style="margin-top:8px;">Recent Events in Mission (${(m.events || []).length})</div>
      <div class="event-feed" style="max-height:260px;">${eventsHtml || '<div class="text-muted">No events recorded in this mission.</div>'}</div>
      `
    );
  },

  buildLogQueryParams() {
    return new URLSearchParams({
      search: document.getElementById("logSearchInput")?.value || "",
      category: document.getElementById("logCategoryFilter")?.value || "ALL",
      level: document.getElementById("logLevelFilter")?.value || "ALL",
      mission_id: document.getElementById("logMissionFilter")?.value || "ALL",
      date_from: document.getElementById("logDateFrom")?.value || "",
      date_to: document.getElementById("logDateTo")?.value || "",
    });
  },

  async loadMissionLogs() {
    const app = window.CockpitApp;
    const params = this.buildLogQueryParams();
    params.set("limit", "250");
    const res = await app.api(`/api/logs?${params.toString()}`);
    if (!res.ok) return;

    const logs = res.logs || [];
    const cnt = document.getElementById("logsCountLabel");
    if (cnt) cnt.textContent = `${logs.length} record${logs.length === 1 ? "" : "s"}`;

    const tbody = document.getElementById("logsTableBody");
    if (!tbody) return;
    if (!logs.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-muted">No log entries matching filters.</td></tr>`;
      return;
    }

    tbody.innerHTML = logs
      .map((l) => {
        const lvlCls = l.level === "ERROR" ? "badge-critical" : l.level === "WARNING" ? "badge-warning" : "badge-info";
        const imgCell = l.image_ref
          ? `<button class="btn btn-sm" data-open-log-img="/api/captures/${encodeURIComponent(l.image_ref)}" data-lb-title="${app.escapeHtml(l.image_ref)}">${app.escapeHtml(l.image_ref)}</button>`
          : `<span class="text-muted">--</span>`;
        return `<tr>
          <td class="mono">${app.escapeHtml(l.timestamp)}</td>
          <td class="mono text-muted">${app.escapeHtml(l.mission_id || "--")}</td>
          <td><span class="badge badge-muted mono">${app.escapeHtml(l.category)}</span></td>
          <td><span class="badge ${lvlCls} mono">${app.escapeHtml(l.level)}</span></td>
          <td>${app.escapeHtml(l.message)}</td>
          <td>${imgCell}</td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("[data-open-log-img]").forEach((btn) => {
      btn.addEventListener("click", () => app.openLightbox(btn.dataset.openLogImg, btn.dataset.lbTitle));
    });
  },

  async loadDiagnostics() {
    const app = window.CockpitApp;
    const res = await app.api("/api/diagnostics");
    if (!res.ok) return;
    this.lastDiagnostics = res;

    const hw = res.hardware || {};
    const sw = res.software || {};
    const sys = res.system || {};
    const gpu = sys.gpu || {};
    const storage = sys.storage || {};
    const det = sw.detection || {};
    const trk = sw.tracking || {};

    const setT = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = v;
    };

    // AI & Compute Page fields
    const aiRunning = Boolean(det.running || trk.running);
    const aiCompBadge = document.getElementById("aiCompActiveBadge");
    if (aiCompBadge) {
      aiCompBadge.textContent = aiRunning ? "PROCESSING" : det.model_loaded ? "READY" : "IDLE / NO MODEL";
      aiCompBadge.className = aiRunning ? "badge badge-success mono" : det.model_loaded ? "badge badge-info mono" : "badge badge-warning mono";
    }

    const aiWarn = document.getElementById("aiCompModelWarning");
    if (aiWarn) {
      if (!det.model_loaded) {
        aiWarn.textContent = `YOLO weights file not loaded (${det.model_status || "UNAVAILABLE"} at ${det.model_path || "--"}). Detection and tracking require valid .pt weights.`;
        aiWarn.classList.remove("hidden");
      } else {
        aiWarn.classList.add("hidden");
      }
    }

    setT("aiCompModelPath", det.model_path || "--");
    setT("aiCompModelExists", sw.yolo_model_exists || det.model_loaded ? "YES" : "NO");
    setT("aiCompModelLoaded", det.model_loaded ? "LOADED" : "NOT LOADED");
    setT("aiCompConf", String(det.confidence_threshold ?? "--"));
    setT("aiCompSkip", `Every ${det.frame_skip ?? 1} frame(s)`);
    setT("aiCompDevice", det.device || "--");

    setT("aiCompCpuName", sys.cpu_name || "--");
    setT("aiCompCpuPct", `${sys.cpu_percent ?? 0} %`);
    setT("aiCompRam", `${sys.memory_used_gb ?? 0} / ${sys.memory_total_gb ?? 0} GB (${sys.memory_percent ?? 0}%)`);
    setT("aiCompTorch", gpu.torch_version || "Not installed");
    setT("aiCompCuda", gpu.cuda_available ? "YES (CUDA Ready)" : "NO (CPU Active)");
    setT("aiCompGpuName", gpu.gpu_device_name || "None detected");
    const gpuStr =
      gpu.gpu_util_percent != null
        ? `${gpu.gpu_util_percent}% | ${gpu.gpu_mem_used_mb ?? 0}/${gpu.gpu_mem_total_mb ?? 0} MB`
        : gpu.cuda_available
        ? "CUDA Active (nvidia-smi unavailable)"
        : "N/A";
    setT("aiCompGpuUtil", gpuStr);

    setT("aiWorkDet", det.running ? "RUNNING" : "IDLE");
    setT("aiWorkDetMetrics", `${det.fps ?? 0} FPS / ${det.inference_ms ?? 0} ms`);
    setT("aiWorkTrk", trk.running ? `RUNNING (${trk.tracker_mode || "ACTIVE"})` : "IDLE");
    setT("aiWorkTrkMetrics", `${trk.fps ?? 0} FPS / ${trk.active_count ?? 0} tracks`);

    const modelInp = document.getElementById("aiCompModelInput");
    if (modelInp && det.model_path && document.activeElement !== modelInp) modelInp.value = det.model_path;

    // Diagnostics Page fields
    const issues = res.issues || [];
    const hasErr = issues.some((i) => i.severity === "ERROR");
    const diagBadge = document.getElementById("diagOverallBadge");
    if (diagBadge) {
      diagBadge.textContent = hasErr ? "ATTENTION REQUIRED" : "NOMINAL";
      diagBadge.className = hasErr ? "badge badge-critical mono" : "badge badge-success mono";
    }

    const sr = hw.main_esp32_serial || {};
    const tel = hw.telemetry || {};
    const csm = hw.esp32_cam_serial || {};
    const cam = hw.camera || {};
    const reserved = hw.reserved_ports || {};

    setT("diagEsp32", sr.connected ? `CONNECTED (${sr.port} @ ${sr.baudrate})` : "DISCONNECTED");
    setT("diagMpu", `${tel.mpu6050_status || "WAITING"} (${tel.rate_hz || 0} Hz)`);
    setT("diagUdp", hw.udp?.running ? `LISTENING :${hw.udp.port}` : "STOPPED");
    setT("diagCamUsb", csm.connected ? `CONNECTED (${csm.port})` : "DISCONNECTED");
    setT("diagCamWifi", `${cam.status || "DISCONNECTED"} (${cam.actual_fps || 0} FPS)`);
    setT("diagCamIp", cam.camera_ip || "--");
    setT(
      "diagCamReach",
      cam.http_reachable === true ? "REACHABLE" : cam.http_reachable === false ? "UNREACHABLE" : "NOT TESTED"
    );
    setT("diagCamLastConn", cam.last_connected_at || "--");
    setT("diagCamLastFail", cam.last_failure || "None");
    setT("diagCamStats", `${cam.reconnect_attempts ?? 0} / ${cam.startup_ms != null ? `${cam.startup_ms} ms` : "-- ms"}`);
    const lockEntries = Object.entries(reserved).map(([p, owner]) => `${p}→${owner}`);
    setT("diagComLocks", lockEntries.length ? lockEntries.join(", ") : "None");

    setT("diagPython", `${sw.python_version || "--"}`);
    setT("diagDb", storage.db_ready ? `READY (${storage.db_size_kb ?? 0} KB)` : "UNAVAILABLE");
    setT("diagMission", sw.active_mission_id || "None");
    setT("diagDet", det.running ? `RUNNING (${det.device})` : det.model_loaded ? "READY" : "MODEL MISSING");
    setT("diagTrk", trk.running ? `RUNNING (${trk.tracker_mode})` : "IDLE");

    setT("diagCpuPct", `${sys.cpu_percent ?? 0} %`);
    setT("diagRamPct", `${sys.memory_percent ?? 0}% (${sys.memory_used_gb ?? 0}/${sys.memory_total_gb ?? 0} GB)`);
    setT("diagDiskPct", `${storage.disk_percent ?? 0}% (${storage.disk_free_gb ?? 0} GB free)`);
    setT("diagCaptures", `${storage.captures_count ?? 0} files (${storage.captures_size_mb ?? 0} MB)`);

    const setBar = (id, pct) => {
      const el = document.getElementById(id);
      if (el) el.style.width = `${Math.max(0, Math.min(100, Number(pct || 0)))}%`;
    };
    setBar("diagCpuBar", sys.cpu_percent);
    setBar("diagRamBar", sys.memory_percent);
    setBar("diagDiskBar", storage.disk_percent);

    const ibody = document.getElementById("diagIssuesBody");
    if (ibody) {
      if (!issues.length) {
        ibody.innerHTML = `<tr><td colspan="3" class="text-success">All active subsystems reporting healthy status.</td></tr>`;
      } else {
        ibody.innerHTML = issues
          .map((it) => {
            const cls = it.severity === "ERROR" ? "badge-critical" : it.severity === "WARNING" ? "badge-warning" : "badge-info";
            return `<tr>
              <td class="mono"><strong>${app.escapeHtml(it.subsystem)}</strong></td>
              <td><span class="badge ${cls} mono">${app.escapeHtml(it.severity)}</span></td>
              <td>${app.escapeHtml(it.detail)}</td>
            </tr>`;
          })
          .join("");
      }
    }

    const pbody = document.getElementById("dmPortsTableBody");
    if (pbody) {
      const ports = hw.com_ports || [];
      if (!ports.length) {
        pbody.innerHTML = `<tr><td colspan="4" class="text-muted">No serial COM ports detected by host OS.</td></tr>`;
      } else {
        pbody.innerHTML = ports
          .map((p) => {
            const owner = reserved[p.device] || "Available";
            const ownerCls = owner === "Available" ? "badge-muted" : "badge-success";
            return `<tr>
              <td class="mono"><strong>${app.escapeHtml(p.device)}</strong></td>
              <td>${app.escapeHtml(p.description || "--")}</td>
              <td class="mono">${p.is_cp210x ? "Silicon Labs CP210x" : p.recommended ? "USB-UART" : "Standard"}</td>
              <td><span class="badge ${ownerCls} mono">${app.escapeHtml(owner)}</span></td>
            </tr>`;
          })
          .join("");
      }
    }
  },

  bindControls() {
    const app = window.CockpitApp;

    document.getElementById("btnStartMission")?.addEventListener("click", async () => {
      const notes = document.getElementById("newMissionNotes")?.value?.trim() || "";
      const res = await app.api("/api/missions/start", {
        method: "POST",
        body: JSON.stringify({ notes }),
      });
      if (res.ok) {
        app.toast(`Started mission ${res.active_mission_id}`, "success");
        this.loadMissionsAndLogs();
      } else {
        app.toast(res.error || "Failed to start mission", "error");
      }
    });

    document.getElementById("btnEndMission")?.addEventListener("click", async () => {
      const res = await app.api("/api/missions/end", { method: "POST", body: JSON.stringify({}) });
      app.toast(res.ok ? "Active mission closed" : "Failed to close mission", res.ok ? "info" : "error");
      this.loadMissionsAndLogs();
    });

    document.getElementById("btnRefreshMissions")?.addEventListener("click", () => this.loadMissionsAndLogs());
    document.getElementById("btnFilterLogs")?.addEventListener("click", () => this.loadMissionLogs());
    document.getElementById("logCategoryFilter")?.addEventListener("change", () => this.loadMissionLogs());
    document.getElementById("logLevelFilter")?.addEventListener("change", () => this.loadMissionLogs());
    document.getElementById("logMissionFilter")?.addEventListener("change", () => this.loadMissionLogs());

    document.getElementById("btnExportLogsCsv")?.addEventListener("click", () => {
      const p = this.buildLogQueryParams();
      window.location.href = `/api/logs/export?${p.toString()}`;
    });

    document.getElementById("btnExportLogsJson")?.addEventListener("click", () => {
      const p = this.buildLogQueryParams();
      window.location.href = `/api/logs/export/json?${p.toString()}`;
    });

    const confirmClear = () => {
      app.confirmAction("Clear Event Database", "Permanently delete ALL mission log records from SQLite?", async () => {
        const res = await app.api("/api/logs/clear", { method: "POST" });
        app.toast(res.ok ? `Cleared ${res.deleted} log records` : res.error, res.ok ? "warning" : "error");
        this.loadMissionsAndLogs();
      });
    };

    document.getElementById("btnClearLogs")?.addEventListener("click", confirmClear);
    document.getElementById("btnSetClearLogs")?.addEventListener("click", confirmClear);

    document.getElementById("btnRefreshGpu")?.addEventListener("click", async () => {
      const res = await app.api("/api/system/refresh_gpu", { method: "POST" });
      app.toast(res.ok ? "Compute hardware status refreshed" : "Failed to refresh GPU status", res.ok ? "info" : "error");
      this.loadDiagnostics();
    });

    document.getElementById("btnAiApplyConfig")?.addEventListener("click", async () => {
      const res = await app.api("/api/settings", {
        method: "POST",
        body: JSON.stringify({
          model_path: document.getElementById("aiCompModelInput")?.value?.trim(),
          ai_device: document.getElementById("aiCompDevSelect")?.value,
        }),
      });
      app.toast(res.ok ? "AI configuration saved & applied" : res.error, res.ok ? "success" : "error");
      this.loadDiagnostics();
      app.fetchStatus();
    });

    document.getElementById("btnRefreshDiag")?.addEventListener("click", () => this.loadDiagnostics());
    document.getElementById("btnDiagTestCam")?.addEventListener("click", async () => {
      app.toast("Testing ESP32-CAM HTTP reachability...", "info");
      const res = await app.api("/api/camera/test", { method: "POST", body: JSON.stringify({}) });
      app.toast(res.message || res.error, res.ok ? "success" : "error");
      this.loadDiagnostics();
      app.fetchStatus();
    });
    document.getElementById("btnDmRefreshLocks")?.addEventListener("click", () => {
      app.refreshSerialPorts();
      this.loadDiagnostics();
    });

    document.getElementById("btnInspectDiagJson")?.addEventListener("click", () => {
      const jsonStr = JSON.stringify(this.lastDiagnostics || {}, null, 2);
      app.openDetailModal(
        "Raw System Diagnostics Snapshot",
        `<pre class="serial-console" style="height:380px;">${app.escapeHtml(jsonStr)}</pre>`
      );
    });
  },
};
