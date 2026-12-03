/* COCKPIT Flight Telemetry, Bounded Real-Time Charting, and Avionics Instruments */

window.CockpitTelemetry = {
  maxPoints: 60,
  paused: false,
  charts: {},
  lastSerialStatus: null,
  lastState: null,
  stats: {
    pitch: { min: null, max: null },
    roll: { min: null, max: null },
    acc: { min: null, max: null },
    gz: { min: null, max: null },
  },

  makeChart(canvasId, datasets, fixedRange = false) {
    const ctx = document.getElementById(canvasId);
    if (!ctx || !window.Chart) return null;
    const yScale = {
      grid: { color: "rgba(101, 112, 120, 0.3)" },
      ticks: { color: "#EAECEF", font: { family: "Share Tech Mono", size: 10 } },
    };
    if (fixedRange) {
      yScale.suggestedMin = -30;
      yScale.suggestedMax = 30;
    }
    return new Chart(ctx, {
      type: "line",
      data: {
        labels: [],
        datasets: datasets.map((ds) => ({
          label: ds.label,
          data: [],
          borderColor: ds.color,
          backgroundColor: ds.bg || "transparent",
          borderWidth: 1.9,
          pointRadius: 0,
          tension: 0.2,
        })),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        scales: {
          x: {
            ticks: { color: "#AEB7BB", maxTicksLimit: 6, font: { family: "Share Tech Mono", size: 9.5 } },
            grid: { color: "rgba(101, 112, 120, 0.22)" },
          },
          y: yScale,
        },
        plugins: {
          legend: {
            labels: { color: "#F1F3F2", boxWidth: 11, font: { size: 11 } },
          },
        },
      },
    });
  },

  initCharts() {
    this.charts.ovAttitude = this.makeChart(
      "ovChartAttitude",
      [
        { label: "Pitch (°)", color: "#00E59B" },
        { label: "Roll (°)", color: "#FFB547" },
      ],
      true
    );
    this.charts.accel = this.makeChart("chartAccel", [
      { label: "AX", color: "#00E59B" },
      { label: "AY", color: "#FFB547" },
      { label: "AZ", color: "#00BFFF" },
    ]);
    this.charts.gyro = this.makeChart("chartGyro", [
      { label: "GX", color: "#00E59B" },
      { label: "GY", color: "#FFB547" },
      { label: "GZ", color: "#FF5265" },
    ]);
    this.charts.orient = this.makeChart("chartOrientation", [
      { label: "Pitch (°)", color: "#00E59B" },
      { label: "Roll (°)", color: "#FFB547" },
    ]);
  },

  pushPoint(chart, label, values) {
    if (!chart || this.paused) return;
    chart.data.labels.push(label);
    values.forEach((v, idx) => chart.data.datasets[idx].data.push(v));
    if (chart.data.labels.length > this.maxPoints) {
      chart.data.labels.shift();
      chart.data.datasets.forEach((ds) => ds.data.shift());
    }
    chart.update("none");
  },

  clearCharts() {
    Object.values(this.charts).forEach((c) => {
      if (!c) return;
      c.data.labels = [];
      c.data.datasets.forEach((ds) => (ds.data = []));
      c.update("none");
    });
    Object.keys(this.stats).forEach((k) => {
      this.stats[k] = { min: null, max: null };
    });
    [
      "statPitchCur", "statPitchMin", "statPitchMax",
      "statRollCur", "statRollMin", "statRollMax",
      "statAccCur", "statAccMin", "statAccMax",
      "statGzCur", "statGzMin", "statGzMax",
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = "--";
    });
  },

  updateStat(key, val, curId, minId, maxId) {
    const num = Number(val);
    if (!Number.isFinite(num)) return;
    const s = this.stats[key];
    s.min = s.min === null ? num : Math.min(s.min, num);
    s.max = s.max === null ? num : Math.max(s.max, num);
    const setT = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = v.toFixed(2);
    };
    setT(curId, num);
    setT(minId, s.min);
    setT(maxId, s.max);
  },

  badgeClassForMpu(status) {
    if (status === "ONLINE") return "badge badge-success mono";
    if (status === "DEMO_MODE") return "badge badge-warning mono";
    if (status === "BAD_PACKET" || status === "SENSOR_ERROR" || status === "TIMEOUT" || status === "DISCONNECTED") {
      return "badge badge-critical mono";
    }
    return "badge badge-muted mono";
  },

  applyState(state, serialStatus = null, commMode = null) {
    if (!state) return;
    this.lastState = state;

    const status = state.status || "WAITING_FOR_DATA";
    const isDemo = Boolean(state.demo_mode);
    const mpuStatus = isDemo ? "DEMO_MODE" : state.mpu6050_status || "WAITING";
    const mode = commMode || state.comm_mode || "USB_SERIAL";
    const activeSerial = serialStatus || state.serial || this.lastSerialStatus;
    if (serialStatus || state.serial) {
      this.lastSerialStatus = serialStatus || state.serial;
    }

    // Demo banners, toggle switches & sidebar footer
    document.getElementById("demoBanner")?.classList.toggle("hidden", !isDemo);
    const modeLabel = document.getElementById("sidebarModeLabel");
    const modeDot = document.getElementById("sidebarModeDot");
    const chkTel = document.getElementById("chkTelDemoToggle");
    const chkSet = document.getElementById("chkSetDemoToggle");
    if (modeLabel) modeLabel.textContent = isDemo ? "DEMO MODE (SIMULATED)" : "REAL HARDWARE MODE";
    if (modeDot) modeDot.className = isDemo ? "dot dot-warn" : "dot dot-success";
    if (chkTel) chkTel.checked = isDemo;
    if (chkSet) chkSet.checked = isDemo;

    const usbConnected = Boolean(activeSerial?.connected);
    const rateHz = Number(state.rate_hz || 0);
    const pktCount = Number(state.packet_count || 0);
    const badCount = Number(state.invalid_count || 0);
    const lastTs = state.last_packet_ts || "--";
    const lastShortTime = lastTs.includes("T") ? lastTs.split("T")[1]?.slice(0, 12) : lastTs;
    const sourceLabel = state.source_ip || (mode === "USB_SERIAL" ? `USB:${activeSerial?.port || "--"}` : "UDP");
    const errMsg = state.last_error || "";

    // Topbar Pill 2: ESP32 (USB)
    const topEsp = document.getElementById("topEsp32Status");
    const pillEsp = document.getElementById("pillEsp32");
    if (topEsp) {
      if (isDemo) {
        topEsp.textContent = "DEMO";
        topEsp.className = "top-pill-val mono warn";
      } else if (mode === "USB_SERIAL") {
        topEsp.textContent = usbConnected ? "CONNECTED" : "DISCONNECTED";
        topEsp.className = usbConnected ? "top-pill-val mono ok" : "top-pill-val mono err";
        pillEsp?.classList.toggle("is-online", usbConnected);
        pillEsp?.classList.toggle("is-error", !usbConnected);
      } else {
        const udpOk = status === "CONNECTED";
        topEsp.textContent = udpOk ? "UDP ONLINE" : status;
        topEsp.className = udpOk ? "top-pill-val mono ok" : "top-pill-val mono warn";
        pillEsp?.classList.toggle("is-online", udpOk);
      }
    }

    // Topbar Pill 3: MPU6050
    const topMpu = document.getElementById("topMpuStatus");
    const pillMpu = document.getElementById("pillMpu");
    if (topMpu) {
      topMpu.textContent = mpuStatus;
      const isOk = mpuStatus === "ONLINE";
      const isErr = mpuStatus === "BAD_PACKET" || mpuStatus === "SENSOR_ERROR" || mpuStatus === "TIMEOUT";
      topMpu.className = isOk
        ? "top-pill-val mono ok"
        : isErr
        ? "top-pill-val mono err"
        : "top-pill-val mono warn";
      pillMpu?.classList.toggle("is-online", isOk);
      pillMpu?.classList.toggle("is-error", isErr);
    }

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    // Overview Row 1 Summary Cells: Flight Controller, MPU6050, Telemetry Rate
    const sumFc = document.getElementById("sumFcStatus");
    if (sumFc) {
      if (isDemo) {
        sumFc.textContent = "Demo Mode";
        sumFc.className = "summary-value mono text-warning";
      } else if (mode === "USB_SERIAL") {
        sumFc.textContent = usbConnected ? `Connected (${activeSerial.port})` : "Disconnected";
        sumFc.className = usbConnected ? "summary-value mono text-success" : "summary-value mono text-critical";
      } else {
        sumFc.textContent = status === "CONNECTED" ? "Connected (UDP)" : "UDP Waiting";
        sumFc.className = status === "CONNECTED" ? "summary-value mono text-success" : "summary-value mono text-warning";
      }
    }

    const sumMpu = document.getElementById("sumMpuStatus");
    if (sumMpu) {
      sumMpu.textContent = `${mpuStatus} | ${rateHz.toFixed(1)} Hz`;
      sumMpu.className =
        mpuStatus === "ONLINE"
          ? "summary-value mono text-success"
          : mpuStatus === "BAD_PACKET" || mpuStatus === "SENSOR_ERROR"
          ? "summary-value mono text-critical"
          : "summary-value mono text-warning";
    }
    setText("sumTelRate", `${rateHz.toFixed(1)} packets/s`);

    // Overview Row 3 Telemetry Info & Device Status
    setText("ovLastPacket", lastShortTime);
    setText("ovPktCountVal", pktCount.toLocaleString());
    setText("ovFreqVal", `${rateHz.toFixed(1)} Hz`);
    setText(
      "ovDevEspMeta",
      mode === "USB_SERIAL"
        ? `USB Serial | ${activeSerial?.port || "PORT --"} | ${activeSerial?.baudrate || 115200} bps`
        : `Wi-Fi UDP | Port 4210`
    );

    const ovEspState = document.getElementById("ovEspLinkState");
    if (ovEspState) {
      ovEspState.textContent = isDemo ? "DEMO" : mode === "USB_SERIAL" ? (usbConnected ? "CONNECTED" : "DISCONNECTED") : status;
      ovEspState.className = usbConnected || status === "CONNECTED" ? "badge badge-success mono" : "badge badge-critical mono";
    }

    // Telemetry & PFD badges + Device Manager Device 01
    ["telMpuBadge", "pfdStatusBadge"].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = mpuStatus;
      el.className = this.badgeClassForMpu(mpuStatus);
    });
    setText("telSourceBadge", `SOURCE: ${sourceLabel}`);
    setText("telRateVal", rateHz.toFixed(1));
    setText("telCountVal", String(pktCount));
    setText("telBadCountVal", String(badCount));
    setText("telLastTimeVal", lastShortTime);
    setText("instRateHz", `${rateHz.toFixed(1)} Hz`);

    const dmBadge = document.getElementById("dmEspConnBadge");
    if (dmBadge) {
      const connLabel = mode === "USB_SERIAL" ? (usbConnected ? `CONNECTED (${activeSerial?.port})` : "DISCONNECTED") : status;
      dmBadge.textContent = connLabel;
      dmBadge.className = usbConnected || status === "CONNECTED" ? "badge badge-success mono" : "badge badge-critical mono";
    }
    setText("dmEspPort", activeSerial?.port || "--");
    setText("dmMpuStatus", mpuStatus);
    setText("dmEspRate", `${rateHz.toFixed(1)} Hz (${pktCount} pkts)`);
    setText("dmEspLastPkt", lastShortTime);
    setText("dmEspLastErr", errMsg || activeSerial?.last_error || "None");

    const telErr = document.getElementById("telErrorNotice");
    if (telErr) {
      if (errMsg) {
        telErr.textContent = errMsg;
        telErr.classList.remove("hidden");
      } else {
        telErr.textContent = "";
        telErr.classList.add("hidden");
      }
    }

    const cal = state.calibration || {};
    setText(
      "pfdCalOffsets",
      `Offsets: P ${Number(cal.pitch_offset || 0).toFixed(2)}° / R ${Number(cal.roll_offset || 0).toFixed(2)}°`
    );

    const d = state.data;
    if (!d) {
      ["ovPitch", "ovRoll", "instPitch", "instRoll"].forEach((id) => setText(id, "--°"));
      ["instYawRate", "instGx", "instGy"].forEach((id) => setText(id, "-- °/s"));
      ["ovAx", "ovAy", "ovAz", "ovGx", "ovGy", "ovGzCol", "telAx", "telAy", "telAz", "telGx", "telGy", "telGz"].forEach((id) =>
        setText(id, "--")
      );
      setText("telGLoad", "-- g");
      setText("instGLoad", "-- g");
      setText("telPitchRoll", "-- / --");
      setText("pfdPitchPill", "PITCH --°");
      setText("pfdRollPill", "ROLL --°");
      setText("pfdBankBadge", "BANK --°");
      return;
    }

    const fmtSigned = (v, unit = "") => {
      if (v == null) return "--";
      const n = Number(v);
      return `${n >= 0 ? "+" : ""}${n.toFixed(2)}${unit}`;
    };
    const gMag = Math.sqrt(d.ax * d.ax + d.ay * d.ay + d.az * d.az);
    const gLoad = gMag / 9.81;

    setText("ovPitch", fmtSigned(d.pitch, "°"));
    setText("ovRoll", fmtSigned(d.roll, "°"));
    setText("ovAx", fmtSigned(d.ax));
    setText("ovAy", fmtSigned(d.ay));
    setText("ovAz", fmtSigned(d.az));
    setText("ovGx", fmtSigned(d.gx));
    setText("ovGy", fmtSigned(d.gy));
    setText("ovGzCol", fmtSigned(d.gz));

    setText("telAx", fmtSigned(d.ax));
    setText("telAy", fmtSigned(d.ay));
    setText("telAz", fmtSigned(d.az));
    setText("telGx", fmtSigned(d.gx));
    setText("telGy", fmtSigned(d.gy));
    setText("telGz", fmtSigned(d.gz));
    setText("telGLoad", `${gLoad.toFixed(2)} g`);
    setText("telPitchRoll", `${Number(d.pitch).toFixed(1)}° / ${Number(d.roll).toFixed(1)}°`);

    // Full Flight Instruments PFD
    setText("instPitch", fmtSigned(d.pitch, "°"));
    setText("instRoll", fmtSigned(d.roll, "°"));
    setText("instYawRate", fmtSigned(d.gz, " °/s"));
    setText("instGx", fmtSigned(d.gx, " °/s"));
    setText("instGy", fmtSigned(d.gy, " °/s"));
    setText("instGLoad", `${gLoad.toFixed(2)} g`);
    setText("pfdPitchPill", `PITCH ${Number(d.pitch).toFixed(1)}°`);
    setText("pfdRollPill", `ROLL ${Number(d.roll).toFixed(1)}°`);
    setText("pfdBankBadge", `BANK ${Number(d.roll).toFixed(1)}°`);

    // Animate both Overview circular horizon & Flight Instruments bezel
    const pitchClamped = Math.max(-45, Math.min(45, Number(d.pitch)));
    const rollDeg = Number(d.roll);
    const ovDisc = document.getElementById("ovHorizonDisc");
    if (ovDisc) {
      ovDisc.style.transform = `rotate(${-rollDeg}deg) translateY(${pitchClamped * 1.4}px)`;
    }
    const pfdWorld = document.getElementById("pfdWorld");
    if (pfdWorld) {
      pfdWorld.style.transform = `rotate(${-rollDeg}deg) translateY(${pitchClamped * 3.0}px)`;
    }

    this.updateStat("pitch", d.pitch, "statPitchCur", "statPitchMin", "statPitchMax");
    this.updateStat("roll", d.roll, "statRollCur", "statRollMin", "statRollMax");
    this.updateStat("acc", gMag, "statAccCur", "statAccMin", "statAccMax");
    this.updateStat("gz", d.gz, "statGzCur", "statGzMin", "statGzMax");

    const tsLabel = lastShortTime ? lastShortTime.slice(0, 8) : new Date().toLocaleTimeString([], { hour12: false });
    this.pushPoint(this.charts.ovAttitude, tsLabel, [d.pitch, d.roll]);
    this.pushPoint(this.charts.accel, tsLabel, [d.ax, d.ay, d.az]);
    this.pushPoint(this.charts.gyro, tsLabel, [d.gx, d.gy, d.gz]);
    this.pushPoint(this.charts.orient, tsLabel, [d.pitch, d.roll]);
  },

  bindControls() {
    const app = window.CockpitApp;
    document.getElementById("btnTelPause")?.addEventListener("click", (e) => {
      this.paused = !this.paused;
      e.currentTarget.textContent = this.paused ? "Resume Graphs" : "Pause Graphs";
      app.toast(this.paused ? "Live graph plotting paused" : "Live graph plotting resumed", "info");
    });

    document.getElementById("btnTelClear")?.addEventListener("click", () => {
      this.clearCharts();
      app.toast("Telemetry charts & channel statistics cleared", "info");
    });

    document.getElementById("btnTelExport")?.addEventListener("click", () => {
      window.location.href = "/api/telemetry/export?limit=300";
    });

    const doZero = async () => {
      const res = await app.api("/api/telemetry/calibrate", {
        method: "POST",
        body: JSON.stringify({ action: "zero" }),
      });
      app.toast(res.ok ? res.message : res.error, res.ok ? "success" : "error");
    };
    const doReset = async () => {
      const res = await app.api("/api/telemetry/calibrate", {
        method: "POST",
        body: JSON.stringify({ action: "reset" }),
      });
      app.toast(res.ok ? res.message : res.error, res.ok ? "info" : "error");
    };

    document.getElementById("btnOvCalibrateZero")?.addEventListener("click", doZero);
    document.getElementById("btnCalibrateZero")?.addEventListener("click", doZero);
    document.getElementById("btnPfdZeroCal")?.addEventListener("click", doZero);
    document.getElementById("btnCalibrateReset")?.addEventListener("click", doReset);
    document.getElementById("btnPfdResetCal")?.addEventListener("click", doReset);

    window.CockpitControls?.onKnobChange("telScale", (val) => {
      this.maxPoints = Math.max(30, Number(val) || 60);
    });

    const toggleDemo = async (explicitState = null) => {
      const currentDemo = Boolean(this.lastState?.demo_mode);
      const enable = explicitState === null ? !currentDemo : Boolean(explicitState);
      const res = await app.api("/api/telemetry/demo", {
        method: "POST",
        body: JSON.stringify({ enabled: enable }),
      });
      if (res.ok) {
        app.toast(enable ? "Simulated telemetry demo enabled" : "Returned to real ESP32 hardware telemetry", "warning");
        app.fetchStatus();
      } else {
        app.toast(res.error || "Failed to toggle demo mode", "error");
      }
    };

    document.getElementById("chkTelDemoToggle")?.addEventListener("change", (e) => toggleDemo(e.currentTarget.checked));
    document.getElementById("chkSetDemoToggle")?.addEventListener("change", (e) => toggleDemo(e.currentTarget.checked));
    document.getElementById("btnDisableDemoBanner")?.addEventListener("click", () => toggleDemo(false));
  },
};
