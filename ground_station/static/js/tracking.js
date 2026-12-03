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
  },
};
