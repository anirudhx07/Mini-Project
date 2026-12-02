/* COCKPIT Flight Telemetry, Bounded Real-Time Charting, and PFD Instruments */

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

  makeChart(canvasId, datasets) {
    const ctx = document.getElementById(canvasId);
    if (!ctx || !window.Chart) return null;
    return new Chart(ctx, {
      type: "line",
      data: {
        labels: [],
        datasets: datasets.map((ds) => ({
          label: ds.label,
          data: [],
          borderColor: ds.color,
          borderWidth: 1.8,
          pointRadius: 0,
          tension: 0.2,
        })),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        scales: {
          x: { display: false },
          y: {
            grid: { color: "rgba(38, 55, 75, 0.55)" },
            ticks: { color: "#91A4BC", font: { family: "JetBrains Mono", size: 10 } },
          },
        },
        plugins: {
          legend: {
            labels: { color: "#EAF2FC", boxWidth: 11, font: { size: 11 } },
          },
        },
      },
    });
  },

  initCharts() {
    this.charts.ovAttitude = this.makeChart("ovChartAttitude", [
      { label: "Pitch", color: "#19A8FF" },
      { label: "Roll", color: "#16C784" },
    ]);
    this.charts.accel = this.makeChart("chartAccel", [
      { label: "AX", color: "#19A8FF" },
      { label: "AY", color: "#16C784" },
      { label: "AZ", color: "#FFB547" },
    ]);
    this.charts.gyro = this.makeChart("chartGyro", [
      { label: "GX", color: "#19A8FF" },
      { label: "GY", color: "#A78BFA" },
      { label: "GZ", color: "#FF5265" },
    ]);
    this.charts.orient = this.makeChart("chartOrientation", [
      { label: "Pitch (°)", color: "#19A8FF" },
      { label: "Roll (°)", color: "#16C784" },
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
    ["statPitchCur", "statPitchMin", "statPitchMax", "statRollCur", "statRollMin", "statRollMax",
     "statAccCur", "statAccMin", "statAccMax", "statGzCur", "statGzMin", "statGzMax"].forEach((id) => {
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

    // Demo banners & sidebar footer
    document.getElementById("demoBanner")?.classList.toggle("hidden", !isDemo);
    const modeLabel = document.getElementById("sidebarModeLabel");
    const modeDot = document.getElementById("sidebarModeDot");
    const demoBtnLabel = document.getElementById("btnDemoLabel");
    if (modeLabel) modeLabel.textContent = isDemo ? "DEMO MODE (SIMULATED)" : "REAL HARDWARE MODE";
    if (modeDot) modeDot.className = isDemo ? "dot dot-warn" : "dot dot-success";
    if (demoBtnLabel) demoBtnLabel.textContent = isDemo ? "Disable Demo Mode" : "Enable Demo Mode";

    // Topbar Main ESP32 + MPU6050 pills
    const topEsp = document.getElementById("topEsp32Status");
    const dotEsp = document.getElementById("dotEsp32");
    const topMpu = document.getElementById("topMpuStatus");
    const dotMpu = document.getElementById("dotMpu");
    const usbConnected = Boolean(activeSerial?.connected);

    if (topEsp && dotEsp) {
      if (isDemo) {
        topEsp.textContent = "DEMO";
        dotEsp.className = "dot dot-warn";
      } else if (mode === "USB_SERIAL") {
        topEsp.textContent = usbConnected ? `CONNECTED (${activeSerial.port})` : "DISCONNECTED";
        dotEsp.className = usbConnected ? "dot dot-success" : "dot dot-critical";
      } else {
        topEsp.textContent = status === "CONNECTED" ? "UDP CONNECTED" : status;
        dotEsp.className = status === "CONNECTED" ? "dot dot-success" : "dot dot-warn";
      }
    }

    if (topMpu && dotMpu) {
      topMpu.textContent = mpuStatus;
      dotMpu.className =
        mpuStatus === "ONLINE"
          ? "dot dot-success"
          : mpuStatus === "BAD_PACKET" || mpuStatus === "SENSOR_ERROR" || mpuStatus === "TIMEOUT" || mpuStatus === "DISCONNECTED"
          ? "dot dot-critical"
          : mpuStatus === "DEMO_MODE"
          ? "dot dot-warn"
          : "dot dot-muted";
    }

    // Overview KPIs
    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    const rateHz = Number(state.rate_hz || 0);
    const pktCount = Number(state.packet_count || 0);
    const badCount = Number(state.invalid_count || 0);
    const lastTs = state.last_packet_ts || "--";
    const sourceLabel = state.source_ip || (mode === "USB_SERIAL" ? `USB:${activeSerial?.port || "--"}` : "UDP");
    const errMsg = state.last_error || "";

    const ovEspState = document.getElementById("ovEspLinkState");
    if (ovEspState) {
      ovEspState.textContent = isDemo ? "DEMO" : mode === "USB_SERIAL" ? (usbConnected ? "CONNECTED" : "DISCONNECTED") : status;
      ovEspState.className = usbConnected || status === "CONNECTED" ? "badge badge-success mono" : "badge badge-critical mono";
    }
    setText("ovEspPortLabel", mode === "USB_SERIAL" ? `PORT ${activeSerial?.port || "--"}` : "UDP :4210");
    setText("ovEspModeLabel", `${mode} @ ${activeSerial?.baudrate || 115200}`);

    const ovMpuBadge = document.getElementById("ovMpuBadge");
    if (ovMpuBadge) {
      ovMpuBadge.textContent = mpuStatus;
      ovMpuBadge.className = this.badgeClassForMpu(mpuStatus);
    }
    setText("ovRateHz", `${rateHz.toFixed(1)} Hz`);
    setText("ovPacketCounter", `Packets: ${pktCount} | Bad: ${badCount}`);
    setText("ovLastPacket", lastTs);

    // Telemetry toolbar & Device Manager telemetry card
    const telBadge = document.getElementById("telMpuBadge");
    if (telBadge) {
      telBadge.textContent = mpuStatus;
      telBadge.className = this.badgeClassForMpu(mpuStatus);
    }
    const pfdBadge = document.getElementById("pfdStatusBadge");
    if (pfdBadge) {
      pfdBadge.textContent = mpuStatus;
      pfdBadge.className = this.badgeClassForMpu(mpuStatus);
    }
    setText("telSourceBadge", `SOURCE: ${sourceLabel}`);
    setText("telRateVal", rateHz.toFixed(1));
    setText("telCountVal", String(pktCount));
    setText("telBadCountVal", String(badCount));
    setText("telLastTimeVal", lastTs);
    setText("instRateHz", `${rateHz.toFixed(1)} Hz`);

    // Device Manager Device 01 box
    const dmBadge = document.getElementById("dmEspConnBadge");
    if (dmBadge) {
      const connLabel = mode === "USB_SERIAL" ? (usbConnected ? `CONNECTED (${activeSerial?.port})` : "DISCONNECTED") : status;
      dmBadge.textContent = connLabel;
      dmBadge.className = usbConnected || status === "CONNECTED" ? "badge badge-success mono" : "badge badge-critical mono";
    }
    setText("dmEspPort", activeSerial?.port || "--");
    setText("dmMpuStatus", mpuStatus);
    setText("dmEspRate", `${rateHz.toFixed(1)} Hz (${pktCount} pkts)`);
    setText("dmEspLastPkt", lastTs);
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

    // Calibration offsets on PFD
    const cal = state.calibration || {};
    setText(
      "pfdCalOffsets",
      `Offsets: P ${Number(cal.pitch_offset || 0).toFixed(2)}° / R ${Number(cal.roll_offset || 0).toFixed(2)}°`
    );

    const d = state.data;
    if (!d) {
      ["ovPitch", "ovRoll", "instPitch", "instRoll"].forEach((id) => setText(id, "--°"));
      ["ovGz", "ovGzCol", "instYawRate", "instGx", "instGy"].forEach((id) => setText(id, "-- °/s"));
      ["ovAx", "ovAy", "ovAz", "telAx", "telAy", "telAz", "telGx", "telGy", "telGz"].forEach((id) => setText(id, "--"));
      setText("telGLoad", "-- g");
      setText("instGLoad", "-- g");
      setText("telPitchRoll", "-- / --");
      setText("pfdPitchPill", "PITCH --°");
      setText("pfdRollPill", "ROLL --°");
      setText("pfdBankBadge", "BANK --°");
      return;
    }

    const fmt = (v, u = "") => (v == null ? "--" : `${Number(v).toFixed(2)}${u}`);
    const gMag = Math.sqrt(d.ax * d.ax + d.ay * d.ay + d.az * d.az);
    const gLoad = gMag / 9.81;

    setText("ovPitch", fmt(d.pitch, "°"));
    setText("ovRoll", fmt(d.roll, "°"));
    setText("ovGz", fmt(d.gz, " °/s"));
    setText("ovAx", fmt(d.ax));
    setText("ovAy", fmt(d.ay));
    setText("ovAz", fmt(d.az));
    setText("ovGx", fmt(d.gx));
    setText("ovGy", fmt(d.gy));
    setText("ovGzCol", fmt(d.gz));

    setText("telAx", fmt(d.ax));
    setText("telAy", fmt(d.ay));
    setText("telAz", fmt(d.az));
    setText("telGx", fmt(d.gx));
    setText("telGy", fmt(d.gy));
    setText("telGz", fmt(d.gz));
    setText("telGLoad", `${gLoad.toFixed(2)} g`);
    setText("telPitchRoll", `${Number(d.pitch).toFixed(1)}° / ${Number(d.roll).toFixed(1)}°`);

    // Flight Instruments PFD
    setText("instPitch", fmt(d.pitch, "°"));
    setText("instRoll", fmt(d.roll, "°"));
    setText("instYawRate", fmt(d.gz, " °/s"));
    setText("instGx", fmt(d.gx, " °/s"));
    setText("instGy", fmt(d.gy, " °/s"));
    setText("instGLoad", `${gLoad.toFixed(2)} g`);
    setText("pfdPitchPill", `PITCH ${Number(d.pitch).toFixed(1)}°`);
    setText("pfdRollPill", `ROLL ${Number(d.roll).toFixed(1)}°`);
    setText("pfdBankBadge", `BANK ${Number(d.roll).toFixed(1)}°`);

    // Update Horizons cleanly
    const pitchClamped = Math.max(-45, Math.min(45, Number(d.pitch)));
    const rollDeg = Number(d.roll);
    const ovDisc = document.getElementById("ovHorizonDisc");
    if (ovDisc) {
      ovDisc.style.transform = `rotate(${-rollDeg}deg) translateY(${pitchClamped * 1.15}px)`;
    }
    const pfdWorld = document.getElementById("pfdWorld");
    if (pfdWorld) {
      pfdWorld.style.transform = `rotate(${-rollDeg}deg) translateY(${pitchClamped * 3.0}px)`;
    }

    // Channel stats
    this.updateStat("pitch", d.pitch, "statPitchCur", "statPitchMin", "statPitchMax");
    this.updateStat("roll", d.roll, "statRollCur", "statRollMin", "statRollMax");
    this.updateStat("acc", gMag, "statAccCur", "statAccMin", "statAccMax");
    this.updateStat("gz", d.gz, "statGzCur", "statGzMin", "statGzMax");

    // Push chart points
    const tsLabel = state.last_packet_ts ? state.last_packet_ts.split("T")[1]?.slice(0, 8) || state.last_packet_ts : "";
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

    const toggleDemo = async (forceOff = false) => {
      const currentDemo = Boolean(this.lastState?.demo_mode);
      const enable = forceOff ? false : !currentDemo;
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

    document.getElementById("btnDemoToggle")?.addEventListener("click", () => toggleDemo(false));
    document.getElementById("btnSetToggleDemo")?.addEventListener("click", () => toggleDemo(false));
    document.getElementById("btnDisableDemoBanner")?.addEventListener("click", () => toggleDemo(true));
  },
};
