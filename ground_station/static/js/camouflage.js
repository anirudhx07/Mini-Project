/* COCKPIT Baseline Camouflage & Saliency Analysis Controller */

window.CockpitCamouflage = {
  bindControls() {
    const app = window.CockpitApp;
    const slider = document.getElementById("camoSensSlider");
    const valEl = document.getElementById("camoSensVal");
    slider?.addEventListener("input", () => {
      if (valEl) valEl.textContent = Number(slider.value).toFixed(2);
    });

    document.getElementById("btnCamoAnalyze")?.addEventListener("click", async () => {
      const sensitivity = Number(slider?.value || 0.6);
      const saveResult = Boolean(document.getElementById("camoSaveChk")?.checked);
      app.toast("Running baseline camouflage analysis...", "info");

      const res = await app.api("/api/camouflage/analyze", {
        method: "POST",
        body: JSON.stringify({ sensitivity, save_result: saveResult }),
      });

      if (!res.ok) {
        app.toast(res.error || "Camouflage analysis failed", "error");
        return;
      }

      const a = res.analysis;
      document.getElementById("camoTypeBadge") && (document.getElementById("camoTypeBadge").textContent = a.analysis_type || "BASELINE_VISUAL_ANALYSIS");
      document.getElementById("camoModelBadge") && (document.getElementById("camoModelBadge").textContent = a.trained_model_status || "MODEL_NOT_CONFIGURED");
      document.getElementById("camoMethodNote") && (document.getElementById("camoMethodNote").textContent = a.disclaimer || "");

      const maxArea = (a.regions || []).reduce((acc, r) => Math.max(acc, Number(r.area_px || 0)), 0);
      document.getElementById("camoRegions") && (document.getElementById("camoRegions").textContent = String(a.region_count || 0));
      document.getElementById("camoLargestArea") && (document.getElementById("camoLargestArea").textContent = `${maxArea} px²`);
      document.getElementById("camoProcMs") && (document.getElementById("camoProcMs").textContent = `${a.processing_ms || 0} ms`);
      document.getElementById("camoSavedFile") && (document.getElementById("camoSavedFile").textContent = a.analyzed_file || "Not saved");

      const origImg = document.getElementById("camoOrigImg");
      const origPh = document.getElementById("camoOrigPlaceholder");
      const outImg = document.getElementById("camoOutImg");
      const outPh = document.getElementById("camoOutPlaceholder");

      if (origImg && origPh && a.original_b64) {
        origImg.src = `data:image/jpeg;base64,${a.original_b64}`;
        origImg.classList.remove("hidden");
        origPh.classList.add("hidden");
      }
      if (outImg && outPh && a.analyzed_b64) {
        outImg.src = `data:image/jpeg;base64,${a.analyzed_b64}`;
        outImg.classList.remove("hidden");
        outPh.classList.add("hidden");
      }

      app.toast(`Analysis complete (${a.region_count} region${a.region_count === 1 ? "" : "s"} flagged)`, "success");
    });
  },
};
