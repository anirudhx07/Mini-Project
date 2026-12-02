/* COCKPIT Physical Avionics Rotary Knobs & Dual Theme Manager */

window.CockpitControls = {
  knobs: {},

  applyTheme(theme, persist = true) {
    const clean = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", clean);
    if (persist) {
      try {
        localStorage.setItem("cockpit_theme", clean);
      } catch (e) {}
    }

    const iconWrap = document.getElementById("themeIconWrap");
    const label = document.getElementById("themeModeLabel");
    if (iconWrap) {
      iconWrap.innerHTML = clean === "dark" ? '<i data-lucide="sun"></i>' : '<i data-lucide="moon"></i>';
      if (window.lucide?.createIcons) window.lucide.createIcons();
    }
    if (label) {
      label.textContent = clean === "dark" ? "NIGHT" : "DAY ALUM";
    }

    // Recolor oscilloscope chart axes gently without losing buffered history
    if (window.CockpitTelemetry?.charts) {
      const gridColor = clean === "dark" ? "rgba(101, 112, 120, 0.3)" : "rgba(101, 112, 120, 0.35)";
      Object.values(window.CockpitTelemetry.charts).forEach((ch) => {
        if (!ch) return;
        if (ch.options?.scales?.x?.grid) ch.options.scales.x.grid.color = gridColor;
        if (ch.options?.scales?.y?.grid) ch.options.scales.y.grid.color = gridColor;
        ch.update("none");
      });
    }
  },

  initThemeToggle() {
    let saved = "dark";
    try {
      const val = localStorage.getItem("cockpit_theme");
      if (val === "light" || val === "dark") saved = val;
    } catch (e) {}
    this.applyTheme(saved, false);

    document.getElementById("themeToggleBtn")?.addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") || "dark";
      this.applyTheme(current === "dark" ? "light" : "dark", true);
    });
  },

  setKnobValue(id, rawVal, emitChange = false) {
    const k = this.knobs[id];
    if (!k) return;
    const min = k.min;
    const max = k.max;
    const step = k.step;
    const snapped = Math.round((Math.max(min, Math.min(max, Number(rawVal))) - min) / step) * step + min;
    const decimals = String(step).includes(".") ? String(step).split(".")[1].length : 0;
    const val = Number(snapped.toFixed(decimals));
    k.value = val;

    const ratio = max > min ? (val - min) / (max - min) : 0;
    const deg = -135 + ratio * 270;
    k.cap.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    k.dial.setAttribute("aria-valuenow", String(val));
    k.valEl.textContent = decimals > 0 ? val.toFixed(decimals) : String(val);

    if (k.hiddenInput) {
      k.hiddenInput.value = String(val);
    }
    if (emitChange && typeof k.onChange === "function") {
      k.onChange(val);
    }
  },

  setKnobDisabled(id, disabled) {
    const k = this.knobs[id];
    if (!k) return;
    k.disabled = Boolean(disabled);
    k.dial.classList.toggle("is-disabled", k.disabled);
    k.dial.tabIndex = k.disabled ? -1 : 0;
  },

  initKnobs() {
    document.querySelectorAll(".av-knob-wrap[data-knob-id]").forEach((wrap) => {
      const id = wrap.dataset.knobId;
      const min = Number(wrap.dataset.min ?? 0);
      const max = Number(wrap.dataset.max ?? 100);
      const step = Number(wrap.dataset.step ?? 1);
      const initial = Number(wrap.dataset.value ?? min);
      const disabled = wrap.dataset.disabled === "true";

      const dial = wrap.querySelector(".av-knob-dial");
      const cap = wrap.querySelector(".av-knob-cap");
      const valEl = wrap.querySelector(".av-knob-val");
      const hiddenInput = wrap.querySelector("input[type='hidden']");

      if (!dial || !cap || !valEl) return;

      this.knobs[id] = {
        id,
        min,
        max,
        step,
        value: initial,
        disabled,
        dial,
        cap,
        valEl,
        hiddenInput,
        onChange: null,
      };

      this.setKnobValue(id, initial, false);
      this.setKnobDisabled(id, disabled);

      let dragging = false;
      let startY = 0;
      let startVal = initial;

      dial.addEventListener("pointerdown", (e) => {
        if (this.knobs[id].disabled) return;
        dragging = true;
        startY = e.clientY;
        startVal = this.knobs[id].value;
        dial.setPointerCapture(e.pointerId);
        e.preventDefault();
      });

      dial.addEventListener("pointermove", (e) => {
        if (!dragging || this.knobs[id].disabled) return;
        const deltaSteps = Math.round((startY - e.clientY) / 6);
        const next = startVal + deltaSteps * step;
        this.setKnobValue(id, next, false);
      });

      const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        const k = this.knobs[id];
        if (typeof k.onChange === "function") k.onChange(k.value);
      };
      dial.addEventListener("pointerup", endDrag);
      dial.addEventListener("pointercancel", endDrag);

      dial.addEventListener(
        "wheel",
        (e) => {
          if (this.knobs[id].disabled) return;
          e.preventDefault();
          const dir = e.deltaY < 0 ? 1 : -1;
          this.setKnobValue(id, this.knobs[id].value + dir * step, true);
        },
        { passive: false }
      );

      dial.addEventListener("keydown", (e) => {
        if (this.knobs[id].disabled) return;
        if (e.key === "ArrowUp" || e.key === "ArrowRight") {
          e.preventDefault();
          this.setKnobValue(id, this.knobs[id].value + step, true);
        } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
          e.preventDefault();
          this.setKnobValue(id, this.knobs[id].value - step, true);
        }
      });
    });
  },

  onKnobChange(id, fn) {
    if (this.knobs[id]) {
      this.knobs[id].onChange = fn;
    }
  },
};
