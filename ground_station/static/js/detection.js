/* COCKPIT YOLOv8 Object Detection Controller */

window.CockpitDetection = {
  streaming: false,

  applyStatus(det) {
    if (!det) return;
    const running = Boolean(det.running);
    const badge = document.getElementById("detStatusBadge");
    if (badge) {
      badge.textContent = running ? "RUNNING" : det.model_loaded ? "IDLE" : det.model_status || "UNAVAILABLE";
      badge.className = running ? "badge badge-success mono" : det.model_loaded ? "badge badge-muted mono" : "badge badge-warning mono";
    }

    const ovBadge = document.getElementById("ovAiBadge");
    const ovModel = document.getElementById("ovAiModelPath");
    const ovDev = document.getElementById("ovAiDevice");
    const ovInf = document.getElementById("ovAiInfFps");
    const trkActive = Boolean(window.CockpitTracking?.lastRunning);
    if (ovBadge && !trkActive) {
      ovBadge.textContent = running ? "PROCESSING" : det.error ? "ERROR" : "IDLE";
      ovBadge.className = running ? "badge badge-success mono" : det.error ? "badge badge-critical mono" : "badge badge-muted mono";
    }
    if (ovModel) ovModel.textContent = det.model_path || "--";
    if (ovDev) {
      const devStr = det.device === "CPU" ? "CPU (Fallback)" : det.device || "--";
      ovDev.textContent = devStr;
    }
    if (ovInf) {
      ovInf.textContent = running ? `${det.fps || 0} FPS (${det.inference_ms || 0} ms)` : "--";
    }

    document.getElementById("detDeviceBadge") && (document.getElementById("detDeviceBadge").textContent = `DEVICE: ${det.device || "--"}`);
    document.getElementById("detInfBadge") && (document.getElementById("detInfBadge").textContent = `${det.inference_ms || 0} ms`);
    document.getElementById("detCountBadge") && (document.getElementById("detCountBadge").textContent = String(det.detection_count || 0));

    const warn = document.getElementById("detUnavailableMsg");
    if (warn) {
      if (det.error) {
        warn.textContent = det.error;
        warn.classList.remove("hidden");
      } else if (!det.model_loaded && det.model_status === "MODEL_MISSING") {
        warn.textContent = `YOLO model not found at "${det.model_path}". Place YOLOv8 weights at that path or update AI Engine Settings.`;
        warn.classList.remove("hidden");
      } else {
        warn.textContent = "";
        warn.classList.add("hidden");
      }
    }

    const chkDet = document.getElementById("chkDetEnable");
    if (chkDet && document.activeElement !== chkDet) {
      chkDet.checked = running;
    }

    const img = document.getElementById("detFeedImg");
    const ph = document.getElementById("detFeedPlaceholder");
    if (running && !this.streaming) {
      this.streaming = true;
      if (img && ph) {
        img.src = `/api/detection/stream?t=${Date.now()}`;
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

    this.renderDetections(det.detections || []);
    window.CockpitApp?.updateTopAiPill(det, null);
  },

  renderDetections(items) {
    const app = window.CockpitApp;
    const summaryEl = document.getElementById("detClassSummary");
    const tbody = document.getElementById("detObjectsBody");

    if (summaryEl) {
      if (!items.length) {
        summaryEl.innerHTML = `<span class="text-muted" style="font-size:12px;">No active detections.</span>`;
      } else {
        const counts = {};
        items.forEach((d) => {
          counts[d.class_name] = (counts[d.class_name] || 0) + 1;
        });
        summaryEl.innerHTML = Object.entries(counts)
          .map(([cls, cnt]) => `<span class="badge badge-info mono">${app.escapeHtml(cls)}: ${cnt}</span>`)
          .join("");
      }
    }

    if (tbody) {
      if (!items.length) {
        tbody.innerHTML = `<tr><td colspan="4" class="text-muted">No objects detected in current frame.</td></tr>`;
      } else {
        tbody.innerHTML = items
          .map((d) => {
            const [x1, y1, x2, y2] = d.bbox || [0, 0, 0, 0];
            const cx = Math.round((x1 + x2) / 2);
            const cy = Math.round((y1 + y2) / 2);
            return `<tr>
              <td><strong>${app.escapeHtml(d.class_name)}</strong></td>
              <td class="mono">${d.confidence}%</td>
              <td class="mono">[${x1}, ${y1}, ${x2}, ${y2}]</td>
              <td class="mono">(${cx}, ${cy})</td>
            </tr>`;
          })
          .join("");
      }
    }
  },

  bindControls() {
    const app = window.CockpitApp;
    window.CockpitControls?.onKnobChange("detConf", async (val) => {
      await app.api("/api/detection/config", {
        method: "POST",
        body: JSON.stringify({ confidence: Number(val) }),
      });
    });

    window.CockpitControls?.onKnobChange("detSkip", async (val) => {
      await app.api("/api/detection/config", {
        method: "POST",
        body: JSON.stringify({ frame_skip: Number(val) }),
      });
    });

    const startDet = async () => {
      const res = await app.api("/api/detection/start", {
        method: "POST",
        body: JSON.stringify({
          confidence: Number(document.getElementById("detConfSlider")?.value || 0.45),
          frame_skip: Number(document.getElementById("detFrameSkip")?.value || 2),
        }),
      });
      if (res.detection) this.applyStatus(res.detection);
      app.toast(res.ok ? res.message : res.error || res.message, res.ok ? "success" : "warning");
    };

    const stopDet = async () => {
      const res = await app.api("/api/detection/stop", { method: "POST" });
      if (res.detection) this.applyStatus(res.detection);
      app.toast("Object detection stopped", "info");
    };

    document.getElementById("chkDetEnable")?.addEventListener("change", (e) => {
      if (e.currentTarget.checked) startDet();
      else stopDet();
    });
    document.getElementById("btnDetStart")?.addEventListener("click", startDet);
    document.getElementById("btnDetStop")?.addEventListener("click", stopDet);

    document.getElementById("btnDetCapture")?.addEventListener("click", async () => {
      const res = await app.api("/api/detection/capture", { method: "POST" });
      app.toast(res.ok ? `Annotated frame saved: ${res.filename}` : res.error, res.ok ? "success" : "error");
    });
  },
};
