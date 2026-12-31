/**
 * app.js
 * UI controller connecting CVCore, CVSamples, interactive corner loupe,
 * split comparison slider, camera capture, matrix inspector & export.
 */
(function () {
  'use strict';

  const CORNER_LABELS = ['TL', 'TR', 'BR', 'BL'];

  const state = {
    sourceCanvas: null, // Full-res working source canvas
    sourceImageData: null,
    detectResult: null,
    corners: [], // [{x,y}, ...] in source pixel coordinates
    stage: 'source', // source | gray | edges | mask
    filter: 'magic', // original | magic | gray | bw
    aspect: 'auto',
    interpolation: 'bilinear',
    outRotation: 0, // 0, 90, 180, 270
    contrast: 1.15,
    brightness: 0,
    sharpen: 0.35,
    threshPct: 12,
    compareEnabled: false,
    compareRatio: 0.5,
    draggingIdx: -1,
    hoverIdx: -1,
    cameraStream: null,
    renderTimer: null,
    lastResultCanvas: null,
    lastWarpCanvas: null,
    metrics: { homoMs: 0, warpMs: 0, enhanceMs: 0 },
    pages: [], // [{ id, jpegDataUrl, thumbUrl, width, height, filterLabel }]
    nextPageId: 1,
    dragPageIdx: -1,
    lastPdf: null, // { blob, url, filename, pageCount }
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);
  const el = {
    brandHomeBtn: $('brandHomeBtn'),
    workspace: $('workspace'),
    queuePanel: $('queuePanel'),
    exportPngBtn: $('exportPngBtn'),
    exportMenuBtn: $('exportMenuBtn'),
    sourceStage: $('sourceStage'),
    sourceCanvas: $('sourceCanvas'),
    overlayCanvas: $('overlayCanvas'),
    dropHint: $('dropHint'),
    loupe: $('loupe'),
    loupeCanvas: $('loupeCanvas'),
    loupeLabel: $('loupeLabel'),
    resultStage: $('resultStage'),
    compareWrap: $('compareWrap'),
    resultCanvas: $('resultCanvas'),
    compareOrigCanvas: $('compareOrigCanvas'),
    compareDivider: $('compareDivider'),
    statusDot: $('statusDot'),
    statusText: $('statusText'),
    statusMetrics: $('statusMetrics'),
    matrixBox: $('matrixBox'),
    coordTableBody: $('coordTableBody'),
    timeDetect: $('timeDetect'),
    detectMethod: $('detectMethod'),
    timeHomo: $('timeHomo'),
    timeWarp: $('timeWarp'),
    timeEnhance: $('timeEnhance'),
    resSummary: $('resSummary'),
    inspectorToggle: $('inspectorToggle'),
    inspectorBody: $('inspectorBody'),
    inspectorChevron: $('inspectorChevron'),
    contrastSlider: $('contrastSlider'),
    contrastVal: $('contrastVal'),
    brightnessSlider: $('brightnessSlider'),
    brightnessVal: $('brightnessVal'),
    sharpenSlider: $('sharpenSlider'),
    sharpenVal: $('sharpenVal'),
    threshSlider: $('threshSlider'),
    threshVal: $('threshVal'),
    threshControl: $('threshControl'),
    aspectSelect: $('aspectSelect'),
    interpSelect: $('interpSelect'),
    compareToggle: $('compareToggle'),
    exportMenu: $('exportMenu'),
    exportMenuMultiPdf: $('exportMenuMultiPdf'),
    themeToggleBtn: $('themeToggleBtn'),
    queueCount: $('queueCount'),
    queueEmpty: $('queueEmpty'),
    queueList: $('queueList'),
    addPageBtn: $('addPageBtn'),
    addPageQuickBtn: $('addPageQuickBtn'),
    clearQueueBtn: $('clearQueueBtn'),
    exportMultiPdfBtn: $('exportMultiPdfBtn'),
    cameraModal: $('cameraModal'),
    cameraVideo: $('cameraVideo'),
    cameraHint: $('cameraHint'),
    pdfModal: $('pdfModal'),
    pdfModalMeta: $('pdfModalMeta'),
    pdfInAppWarn: $('pdfInAppWarn'),
    pdfShareBtn: $('pdfShareBtn'),
    pdfDownloadLink: $('pdfDownloadLink'),
    pdfPreviewLink: $('pdfPreviewLink'),
  };

  function setStatus(text, isWarn, metricsText) {
    el.statusText.textContent = text;
    el.statusDot.classList.toggle('warn', !!isWarn);
    if (typeof metricsText === 'string') {
      el.statusMetrics.textContent = metricsText;
    }
  }

  // Fit source canvas inside left stage
  function layoutSourceCanvases() {
    if (!state.sourceCanvas) return;
    const sw = state.sourceCanvas.width;
    const sh = state.sourceCanvas.height;
    const pad = 32;
    const maxW = Math.max(120, el.sourceStage.clientWidth - pad);
    const maxH = Math.max(120, el.sourceStage.clientHeight - pad);
    const scale = Math.min(maxW / sw, maxH / sh);
    const dw = Math.round(sw * scale);
    const dh = Math.round(sh * scale);

    el.sourceCanvas.width = dw;
    el.sourceCanvas.height = dh;
    el.sourceCanvas.style.width = dw + 'px';
    el.sourceCanvas.style.height = dh + 'px';

    el.overlayCanvas.width = dw;
    el.overlayCanvas.height = dh;
    el.overlayCanvas.style.width = dw + 'px';
    el.overlayCanvas.style.height = dh + 'px';

    drawSourceStage();
    drawOverlay();
  }

  function drawSourceStage() {
    if (!state.sourceCanvas) return;
    const ctx = el.sourceCanvas.getContext('2d');
    const dw = el.sourceCanvas.width;
    const dh = el.sourceCanvas.height;
    ctx.clearRect(0, 0, dw, dh);

    if (state.stage === 'source' || !state.detectResult) {
      ctx.drawImage(state.sourceCanvas, 0, 0, dw, dh);
    } else {
      const imgData = state.detectResult.stages[state.stage];
      const tmp = document.createElement('canvas');
      tmp.width = imgData.width;
      tmp.height = imgData.height;
      tmp.getContext('2d').putImageData(imgData, 0, 0);
      ctx.drawImage(tmp, 0, 0, dw, dh);
    }
  }

  function srcToDisplay(pt) {
    return {
      x: (pt.x / state.sourceCanvas.width) * el.overlayCanvas.width,
      y: (pt.y / state.sourceCanvas.height) * el.overlayCanvas.height,
    };
  }

  function displayToSrc(dx, dy) {
    return {
      x: Math.max(0, Math.min(state.sourceCanvas.width - 1, (dx / el.overlayCanvas.width) * state.sourceCanvas.width)),
      y: Math.max(0, Math.min(state.sourceCanvas.height - 1, (dy / el.overlayCanvas.height) * state.sourceCanvas.height)),
    };
  }

  function drawOverlay() {
    const ctx = el.overlayCanvas.getContext('2d');
    const w = el.overlayCanvas.width;
    const h = el.overlayCanvas.height;
    ctx.clearRect(0, 0, w, h);
    if (state.corners.length !== 4 || !state.sourceCanvas) return;

    const pts = state.corners.map(srcToDisplay);

    // Dim area outside the detected quad
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.closePath();
    ctx.fill('evenodd');
    ctx.restore();

    // Quad outline
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    ctx.stroke();

    // Subtle internal 3x3 guide grid (shows perspective projection visually!)
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.38)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    for (const t of [1 / 3, 2 / 3]) {
      const top = lerp(pts[0], pts[1], t);
      const bot = lerp(pts[3], pts[2], t);
      ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(bot.x, bot.y); ctx.stroke();
      const left = lerp(pts[0], pts[3], t);
      const right = lerp(pts[1], pts[2], t);
      ctx.beginPath(); ctx.moveTo(left.x, left.y); ctx.lineTo(right.x, right.y); ctx.stroke();
    }
    ctx.restore();

    // Corner handles
    pts.forEach((p, idx) => {
      const active = idx === state.draggingIdx || idx === state.hoverIdx;
      const r = active ? 10.5 : 8.5;
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#0284c7' : '#1d4ed8';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      // Label tag
      ctx.font = 'bold 10px Consolas, monospace';
      const label = CORNER_LABELS[idx];
      const lx = p.x + (idx === 0 || idx === 3 ? 13 : -26);
      const ly = p.y + (idx === 0 || idx === 1 ? -11 : 17);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
      ctx.fillRect(lx - 3, ly - 9, 20, 13);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(label, lx, ly + 1);
      ctx.restore();
    });
  }

  function updateLoupe(idx, displayPt) {
    if (idx < 0 || !state.sourceCanvas) {
      el.loupe.hidden = true;
      return;
    }
    const p = state.corners[idx];
    const lctx = el.loupeCanvas.getContext('2d');
    const size = el.loupeCanvas.width;
    const zoom = 2.6;
    const sampleSpan = size / zoom;

    lctx.fillStyle = '#0f172a';
    lctx.fillRect(0, 0, size, size);
    lctx.drawImage(
      state.sourceCanvas,
      p.x - sampleSpan / 2,
      p.y - sampleSpan / 2,
      sampleSpan,
      sampleSpan,
      0,
      0,
      size,
      size
    );

    // Crosshair
    lctx.strokeStyle = '#38bdf8';
    lctx.lineWidth = 1.5;
    lctx.beginPath();
    lctx.moveTo(size / 2, 0); lctx.lineTo(size / 2, size);
    lctx.moveTo(0, size / 2); lctx.lineTo(size, size / 2);
    lctx.stroke();

    el.loupeLabel.textContent = `${CORNER_LABELS[idx]} (${Math.round(p.x)}, ${Math.round(p.y)})`;
    el.loupe.hidden = false;

    // Position in opposite upper corner of stage to avoid blocking cursor
    const onLeft = displayPt.x < el.overlayCanvas.width * 0.5;
    el.loupe.style.top = '12px';
    el.loupe.style.left = onLeft ? 'auto' : '12px';
    el.loupe.style.right = onLeft ? '12px' : 'auto';
  }

  function setHasImage(show) {
    if (el.sourceCanvas) el.sourceCanvas.hidden = !show;
    if (el.overlayCanvas) el.overlayCanvas.hidden = !show;
    if (el.compareWrap) el.compareWrap.hidden = !show;
    if (el.loupe && !show) el.loupe.hidden = true;
    document.documentElement.classList.toggle('is-empty', !show);
    if (el.exportPngBtn) el.exportPngBtn.disabled = !show;
    if (el.exportMenuBtn) el.exportMenuBtn.disabled = !show && state.pages.length === 0;
    if (!show) {
      state.sourceCanvas = null;
      state.sourceImageData = null;
      state.detectResult = null;
      state.corners = [];
      state.lastResultCanvas = null;
      state.lastWarpCanvas = null;
    }
    const needImgIds = ['autoDetectBtn', 'resetQuadBtn', 'rotateSrcBtn', 'rotateOutBtn', 'addPageBtn', 'addPageQuickBtn'];
    needImgIds.forEach((id) => {
      const btn = $(id);
      if (btn) btn.disabled = !show;
    });
  }

  function loadCanvasAsSource(inputCanvas, sourceDesc) {
    // Reveal canvases before measuring layout sizes
    setHasImage(true);

    // Limit max dimension to 1800px so warp stays silky-smooth
    const maxDim = 1800;
    const scale = Math.min(1, maxDim / Math.max(inputCanvas.width, inputCanvas.height));
    const w = Math.max(64, Math.round(inputCanvas.width * scale));
    const h = Math.max(64, Math.round(inputCanvas.height * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d').drawImage(inputCanvas, 0, 0, w, h);

    state.sourceCanvas = c;
    state.sourceImageData = c.getContext('2d').getImageData(0, 0, w, h);
    state.outRotation = 0;

    runAutoDetect(sourceDesc);
  }

  function runAutoDetect(sourceDesc) {
    if (!state.sourceImageData) return;
    const res = window.CVCore.detectDocument(state.sourceImageData);
    state.detectResult = res;
    state.corners = res.corners.map((p) => ({ x: p.x, y: p.y }));

    layoutSourceCanvases();
    renderOutput();

    if (res.found) {
      setStatus(
        `${sourceDesc ? sourceDesc + ' · ' : ''}已自动识别四角点（${res.method}），拖动蓝点可精确微调。`,
        false
      );
    } else {
      setStatus(
        `${sourceDesc ? sourceDesc + ' · ' : ''}未检测到清晰闭合边框，已放置默认内缩框，请手动拖动四角点对齐文档。`,
        true
      );
    }
  }

  function rotateCanvas90(src) {
    const out = document.createElement('canvas');
    out.width = src.height;
    out.height = src.width;
    const ctx = out.getContext('2d');
    ctx.translate(out.width, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(src, 0, 0);
    return out;
  }

  function fitResultDisplay(outW, outH) {
    const pad = 32;
    const maxW = Math.max(120, el.resultStage.clientWidth - pad);
    const maxH = Math.max(120, el.resultStage.clientHeight - pad);
    const scale = Math.min(maxW / outW, maxH / outH);
    const dw = Math.round(outW * scale);
    const dh = Math.round(outH * scale);
    el.compareWrap.style.width = dw + 'px';
    el.compareWrap.style.height = dh + 'px';
    el.resultCanvas.style.width = dw + 'px';
    el.resultCanvas.style.height = dh + 'px';
  }

  function updateCompareOverlay() {
    el.compareOrigCanvas.hidden = !state.compareEnabled;
    el.compareDivider.hidden = !state.compareEnabled;
    if (!state.compareEnabled) return;
    const pct = Math.max(5, Math.min(95, state.compareRatio * 100));
    el.compareOrigCanvas.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    el.compareDivider.style.left = pct + '%';
  }

  function applyRotationToCanvas(baseCanvas, deg) {
    if (deg % 360 === 0) return baseCanvas;
    const out = document.createElement('canvas');
    const ctx = out.getContext('2d');
    if (deg === 90) {
      out.width = baseCanvas.height;
      out.height = baseCanvas.width;
      ctx.translate(out.width, 0);
      ctx.rotate(Math.PI / 2);
    } else if (deg === 180) {
      out.width = baseCanvas.width;
      out.height = baseCanvas.height;
      ctx.translate(out.width, out.height);
      ctx.rotate(Math.PI);
    } else {
      out.width = baseCanvas.height;
      out.height = baseCanvas.width;
      ctx.translate(0, out.height);
      ctx.rotate(-Math.PI / 2);
    }
    ctx.drawImage(baseCanvas, 0, 0);
    return out;
  }

  function renderOutput() {
    if (!state.sourceImageData || state.corners.length !== 4) return;

    const ordered = window.CVCore.orderQuadCorners(state.corners);
    // Use smaller resolution during active drag for 60fps smoothness
    const maxDim = state.draggingIdx >= 0 ? 780 : 1280;
    const size = window.CVCore.estimateOutputSize(ordered, state.aspect, maxDim);
    const dstW = size.width;
    const dstH = size.height;

    const dstCorners = [
      { x: 0, y: 0 },
      { x: dstW - 1, y: 0 },
      { x: dstW - 1, y: dstH - 1 },
      { x: 0, y: dstH - 1 },
    ];

    const tHomo = performance.now();
    // H maps destination (u,v) -> source (x,y) for hole-free inverse warp
    const H_dstToSrc = window.CVCore.computeHomography(dstCorners, ordered);
    const H_srcToDst = H_dstToSrc ? window.CVCore.invertMatrix3(H_dstToSrc) : null;
    const homoMs = performance.now() - tHomo;

    if (!H_dstToSrc || !H_srcToDst) {
      setStatus('当前四角点共线或退化，无法求解单应性矩阵，请调整角点位置。', true);
      return;
    }

    const tWarp = performance.now();
    const warpedData = window.CVCore.warpPerspective(
      state.sourceImageData,
      dstW,
      dstH,
      H_dstToSrc,
      state.interpolation
    );
    const warpMs = performance.now() - tWarp;

    const enh = window.CVCore.enhanceImage(warpedData, {
      filter: state.filter,
      contrast: state.contrast,
      brightness: state.brightness,
      sharpen: state.sharpen,
      threshPct: state.threshPct,
    });

    // Store raw warped & enhanced canvases (before display rotation)
    const warpCanvas = document.createElement('canvas');
    warpCanvas.width = dstW;
    warpCanvas.height = dstH;
    warpCanvas.getContext('2d').putImageData(warpedData, 0, 0);

    const enhCanvas = document.createElement('canvas');
    enhCanvas.width = dstW;
    enhCanvas.height = dstH;
    enhCanvas.getContext('2d').putImageData(enh.imageData, 0, 0);

    const finalWarp = applyRotationToCanvas(warpCanvas, state.outRotation);
    const finalEnh = applyRotationToCanvas(enhCanvas, state.outRotation);
    state.lastWarpCanvas = finalWarp;
    state.lastResultCanvas = finalEnh;

    el.resultCanvas.width = finalEnh.width;
    el.resultCanvas.height = finalEnh.height;
    el.resultCanvas.getContext('2d').drawImage(finalEnh, 0, 0);

    el.compareOrigCanvas.width = finalWarp.width;
    el.compareOrigCanvas.height = finalWarp.height;
    el.compareOrigCanvas.getContext('2d').drawImage(finalWarp, 0, 0);

    fitResultDisplay(finalEnh.width, finalEnh.height);
    updateCompareOverlay();

    state.metrics = { homoMs, warpMs, enhanceMs: enh.ms };
    updateInspector(H_dstToSrc, H_srcToDst, ordered, dstCorners, dstW, dstH);

    const totalMs = (homoMs + warpMs + enh.ms).toFixed(1);
    el.statusMetrics.textContent = `${finalEnh.width}×${finalEnh.height} px · 渲染 ${totalMs} ms · ${state.interpolation === 'bilinear' ? '双线性' : '最近邻'}`;
  }

  function scheduleRender(immediate) {
    if (state.renderTimer) clearTimeout(state.renderTimer);
    if (immediate) {
      renderOutput();
    } else {
      state.renderTimer = setTimeout(renderOutput, 24);
    }
  }

  function updateInspector(H, Hinv, srcPts, dstPts, dstW, dstH) {
    if (!el.matrixBox || !el.coordTableBody) return;
    // 3x3 matrix display
    el.matrixBox.innerHTML = H.map((v) => `<span>${v.toFixed(4)}</span>`).join('');

    // Reprojection errors (source -> destination via H^-1)
    const errs = window.CVCore.computeReprojectionErrors(Hinv, srcPts, dstPts);
    el.coordTableBody.innerHTML = srcPts
      .map(
        (p, i) => `
      <tr>
        <td><span class="corner-pill">${CORNER_LABELS[i]}</span></td>
        <td>(${p.x.toFixed(1)}, ${p.y.toFixed(1)})</td>
        <td>(${dstPts[i].x}, ${dstPts[i].y})</td>
        <td>${errs[i].toFixed(3)} px</td>
      </tr>`
      )
      .join('');

    el.timeDetect.textContent = state.detectResult ? `${state.detectResult.ms.toFixed(1)} ms` : '-';
    el.detectMethod.textContent = state.detectResult ? state.detectResult.method : '-';
    el.timeHomo.textContent = state.metrics.homoMs < 0.05 ? `${state.metrics.homoMs.toFixed(3)} ms` : `${state.metrics.homoMs.toFixed(2)} ms`;
    el.timeWarp.textContent = `${state.metrics.warpMs.toFixed(1)} ms`;
    el.timeEnhance.textContent = `${state.metrics.enhanceMs.toFixed(1)} ms`;
    const rmse = Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / 4);
    el.resSummary.textContent = `输入 ${state.sourceCanvas.width}×${state.sourceCanvas.height} → 输出 ${dstW}×${dstH} · RMSE ${rmse.toExponential(2)} px`;
  }

  // Pointer interaction on overlayCanvas
  function getOverlayPointer(evt) {
    const rect = el.overlayCanvas.getBoundingClientRect();
    return {
      x: evt.clientX - rect.left,
      y: evt.clientY - rect.top,
    };
  }

  function hitTestCorner(pt) {
    const threshold = 22;
    let best = -1;
    let bestDist = threshold;
    state.corners.forEach((c, i) => {
      const dp = srcToDisplay(c);
      const d = Math.hypot(dp.x - pt.x, dp.y - pt.y);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    return best;
  }

  el.overlayCanvas.addEventListener('pointerdown', (evt) => {
    const pt = getOverlayPointer(evt);
    const idx = hitTestCorner(pt);
    if (idx < 0) return;
    evt.preventDefault();
    el.overlayCanvas.setPointerCapture(evt.pointerId);
    state.draggingIdx = idx;
    updateLoupe(idx, pt);
    drawOverlay();
  });

  el.overlayCanvas.addEventListener('pointermove', (evt) => {
    const pt = getOverlayPointer(evt);
    if (state.draggingIdx >= 0) {
      evt.preventDefault();
      state.corners[state.draggingIdx] = displayToSrc(pt.x, pt.y);
      updateLoupe(state.draggingIdx, pt);
      drawOverlay();
      scheduleRender(false);
    } else {
      const idx = hitTestCorner(pt);
      if (idx !== state.hoverIdx) {
        state.hoverIdx = idx;
        el.overlayCanvas.style.cursor = idx >= 0 ? 'grab' : 'crosshair';
        drawOverlay();
      }
    }
  });

  function endDrag() {
    if (state.draggingIdx >= 0) {
      state.draggingIdx = -1;
      el.loupe.hidden = true;
      state.corners = window.CVCore.orderQuadCorners(state.corners);
      drawOverlay();
      scheduleRender(true); // Re-render at full high resolution
    }
  }
  el.overlayCanvas.addEventListener('pointerup', endDrag);
  el.overlayCanvas.addEventListener('pointercancel', endDrag);
  el.overlayCanvas.addEventListener('pointerleave', () => {
    if (state.draggingIdx < 0) {
      state.hoverIdx = -1;
      drawOverlay();
    }
  });

  // Comparison divider dragging
  let draggingCompare = false;
  el.compareDivider.addEventListener('pointerdown', (evt) => {
    evt.preventDefault();
    draggingCompare = true;
    el.compareDivider.setPointerCapture(evt.pointerId);
  });
  el.compareDivider.addEventListener('pointermove', (evt) => {
    if (!draggingCompare) return;
    const rect = el.compareWrap.getBoundingClientRect();
    state.compareRatio = Math.max(0.05, Math.min(0.95, (evt.clientX - rect.left) / Math.max(1, rect.width)));
    updateCompareOverlay();
  });
  el.compareDivider.addEventListener('pointerup', () => { draggingCompare = false; });

  // Return to empty canvas preview when clicking logo/title
  if (el.brandHomeBtn) {
    el.brandHomeBtn.addEventListener('click', () => {
      document.querySelectorAll('[data-sample]').forEach((b) => b.classList.remove('active'));
      setHasImage(false);
      setStatus('点击上方示例（讲义 / 黑板 / 证件），或上传图片 / 拍照开始处理。', false, '');
    });
  }

  // Sample buttons (click active chip again to clear the two preview images)
  document.querySelectorAll('[data-sample]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('active') && state.sourceCanvas) {
        btn.classList.remove('active');
        setHasImage(false);
        setStatus('点击上方示例（讲义 / 黑板 / 证件），或上传图片 / 拍照开始处理。', false, '');
        return;
      }
      document.querySelectorAll('[data-sample]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const name = btn.dataset.sample;
      const sampleCanvas = window.CVSamples.generateSample(name);
      if (name === 'card') {
        state.aspect = 'card';
        el.aspectSelect.value = 'card';
      } else if (name === 'board') {
        state.aspect = '16-9';
        el.aspectSelect.value = '16-9';
      } else {
        state.aspect = 'auto';
        el.aspectSelect.value = 'auto';
      }
      loadCanvasAsSource(sampleCanvas, `示例「${btn.textContent}」`);
    });
  });

  // Stage tabs
  document.querySelectorAll('[data-stage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-stage]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.stage = btn.dataset.stage;
      drawSourceStage();
    });
  });

  // Filter tabs
  function syncSliderAvailability() {
    const isBw = state.filter === 'bw';
    el.threshControl.classList.toggle('disabled', !isBw);
  }
  document.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-filter]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.filter = btn.dataset.filter;
      syncSliderAvailability();
      renderOutput();
    });
  });

  // Tool buttons
  $('autoDetectBtn').addEventListener('click', () => runAutoDetect('重新检测'));
  $('resetQuadBtn').addEventListener('click', () => {
    if (!state.sourceCanvas) return;
    const w = state.sourceCanvas.width;
    const h = state.sourceCanvas.height;
    state.corners = [
      { x: 0, y: 0 },
      { x: w - 1, y: 0 },
      { x: w - 1, y: h - 1 },
      { x: 0, y: h - 1 },
    ];
    drawOverlay();
    renderOutput();
    setStatus('已重置为整张图像四角点。', false);
  });
  $('rotateSrcBtn').addEventListener('click', () => {
    if (!state.sourceCanvas) return;
    const rotated = rotateCanvas90(state.sourceCanvas);
    loadCanvasAsSource(rotated, '原图已顺时针旋转 90°');
  });
  $('rotateOutBtn').addEventListener('click', () => {
    state.outRotation = (state.outRotation + 90) % 360;
    renderOutput();
  });

  // Controls
  el.aspectSelect.addEventListener('change', (e) => {
    state.aspect = e.target.value;
    renderOutput();
  });
  el.interpSelect.addEventListener('change', (e) => {
    state.interpolation = e.target.value;
    renderOutput();
  });
  el.compareToggle.addEventListener('change', (e) => {
    state.compareEnabled = e.target.checked;
    updateCompareOverlay();
  });

  // Sliders
  const bindSlider = (slider, labelEl, key, fmt) => {
    slider.addEventListener('input', () => {
      state[key] = parseFloat(slider.value);
      labelEl.textContent = fmt(state[key]);
      scheduleRender(false);
    });
  };
  bindSlider(el.contrastSlider, el.contrastVal, 'contrast', (v) => v.toFixed(2));
  bindSlider(el.brightnessSlider, el.brightnessVal, 'brightness', (v) => String(Math.round(v)));
  bindSlider(el.sharpenSlider, el.sharpenVal, 'sharpen', (v) => v.toFixed(2));
  bindSlider(el.threshSlider, el.threshVal, 'threshPct', (v) => `${Math.round(v)}%`);

  // File upload & drag-drop
  function handleImageFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      setStatus('请选择有效的图片文件（PNG / JPG / WebP 等）。', true);
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      document.querySelectorAll('[data-sample]').forEach((b) => b.classList.remove('active'));
      state.aspect = 'auto';
      el.aspectSelect.value = 'auto';
      loadCanvasAsSource(c, `已载入 ${file.name}`);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setStatus('图片解析失败，请换一张图片重试。', true);
    };
    img.src = url;
  }

  $('fileInput').addEventListener('change', (e) => {
    handleImageFile(e.target.files[0]);
    e.target.value = '';
  });

  ['dragenter', 'dragover'].forEach((ev) => {
    el.sourceStage.addEventListener(ev, (e) => {
      e.preventDefault();
      el.sourceStage.classList.add('dragover');
      el.dropHint.hidden = false;
    });
  });
  ['dragleave', 'drop'].forEach((ev) => {
    el.sourceStage.addEventListener(ev, (e) => {
      e.preventDefault();
      el.sourceStage.classList.remove('dragover');
      el.dropHint.hidden = true;
    });
  });
  el.sourceStage.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleImageFile(file);
  });

  // Camera capture
  function stopCamera() {
    if (state.cameraStream) {
      state.cameraStream.getTracks().forEach((t) => t.stop());
      state.cameraStream = null;
    }
    el.cameraModal.hidden = true;
  }

  $('cameraBtn').addEventListener('click', async () => {
    el.cameraModal.hidden = false;
    el.cameraHint.textContent = '正在请求摄像头权限…';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      state.cameraStream = stream;
      el.cameraVideo.srcObject = stream;
      el.cameraHint.textContent = '将文档完整置于取景框内，点击下方按钮捕获画面。';
    } catch (err) {
      el.cameraHint.textContent = '无法打开摄像头（可能未授权或当前环境无摄像头），请直接上传图片。';
    }
  });
  $('closeCameraBtn').addEventListener('click', stopCamera);
  $('cancelCameraBtn').addEventListener('click', stopCamera);
  $('captureBtn').addEventListener('click', () => {
    if (!state.cameraStream || !el.cameraVideo.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = el.cameraVideo.videoWidth;
    c.height = el.cameraVideo.videoHeight;
    c.getContext('2d').drawImage(el.cameraVideo, 0, 0);
    stopCamera();
    document.querySelectorAll('[data-sample]').forEach((b) => b.classList.remove('active'));
    state.aspect = 'auto';
    el.aspectSelect.value = 'auto';
    loadCanvasAsSource(c, '摄像头拍照');
  });

  // Export
  function isInAppBrowser() {
    return /MicroMessenger|QQ\/|DingTalk|AlipayClient|Weibo/i.test(navigator.userAgent || '');
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function triggerDownload(blobOrUrl, filename) {
    const a = document.createElement('a');
    if (typeof blobOrUrl === 'string') {
      a.href = blobOrUrl;
    } else {
      a.href = URL.createObjectURL(blobOrUrl);
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function canSharePdfFile(file) {
    try {
      return !!(
        navigator.share &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      );
    } catch (_) {
      return false;
    }
  }

  function openPdfReadyModal(pdfBlob, filename, pageCount) {
    if (state.lastPdf && state.lastPdf.url) {
      URL.revokeObjectURL(state.lastPdf.url);
    }
    const url = URL.createObjectURL(pdfBlob);
    state.lastPdf = { blob: pdfBlob, url, filename, pageCount };

    el.pdfModalMeta.textContent = `${filename} · ${pageCount} 页 A4 · ${formatBytes(pdfBlob.size)}`;
    el.pdfDownloadLink.href = url;
    el.pdfDownloadLink.download = filename;
    el.pdfPreviewLink.href = url;
    el.pdfInAppWarn.hidden = !isInAppBrowser();

    let shareFile = null;
    try {
      shareFile = new File([pdfBlob], filename, { type: 'application/pdf' });
    } catch (_) {
      shareFile = null;
    }
    el.pdfShareBtn.hidden = !(shareFile && canSharePdfFile(shareFile));
    el.pdfModal.hidden = false;
  }

  function closePdfModal() {
    el.pdfModal.hidden = true;
  }

  $('closePdfModalBtn').addEventListener('click', closePdfModal);
  $('donePdfModalBtn').addEventListener('click', closePdfModal);
  el.pdfModal.addEventListener('click', (e) => {
    if (e.target === el.pdfModal) closePdfModal();
  });
  el.pdfShareBtn.addEventListener('click', async () => {
    if (!state.lastPdf) return;
    try {
      const file = new File([state.lastPdf.blob], state.lastPdf.filename, { type: 'application/pdf' });
      await navigator.share({
        files: [file],
        title: state.lastPdf.filename,
      });
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        setStatus('系统分享未能启动，请点击「再次下载 PDF」或「新窗口预览 PDF」。', true);
      }
    }
  });

  function exportAs(fmt) {
    if (!state.lastResultCanvas) return;
    const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
    if (fmt === 'png') {
      triggerDownload(state.lastResultCanvas.toDataURL('image/png'), `scan_${stamp}.png`);
      setStatus('已导出无损 PNG 扫描结果。', false);
    } else if (fmt === 'jpg') {
      triggerDownload(state.lastResultCanvas.toDataURL('image/jpeg', 0.92), `scan_${stamp}.jpg`);
      setStatus('已导出高质量 JPG 扫描结果。', false);
    } else if (fmt === 'pdf') {
      const jpg = state.lastResultCanvas.toDataURL('image/jpeg', 0.92);
      const pdfBlob = window.CVCore.buildPdfFromJpeg(
        jpg,
        state.lastResultCanvas.width,
        state.lastResultCanvas.height
      );
      const filename = `scan_${stamp}.pdf`;
      triggerDownload(pdfBlob, filename);
      openPdfReadyModal(pdfBlob, filename, 1);
      setStatus('已生成并导出 A4 PDF 文档（也可在弹窗中预览或用其他应用打开）。', false);
    } else if (fmt === 'multi-pdf') {
      if (state.pages.length === 0) {
        setStatus('多页文档集为空，请先点击「+ 加入当前页」。', true);
      } else {
        const pdfBlob = window.CVCore.buildPdfFromJpegs(state.pages);
        const filename = `scan_merged_${state.pages.length}p_${stamp}.pdf`;
        triggerDownload(pdfBlob, filename);
        openPdfReadyModal(pdfBlob, filename, state.pages.length);
        setStatus(`已合并并导出 ${state.pages.length} 页 A4 PDF 文档（也可在弹窗中预览或分享）。`, false);
      }
    }
    el.exportMenu.hidden = true;
  }

  // Multi-page queue management
  const FILTER_LABELS = {
    original: '原彩',
    magic: '去阴影',
    gray: '灰度',
    bw: '黑白',
  };

  function makeThumbnailUrl(srcCanvas) {
    const maxSide = 220;
    const scale = Math.min(1, maxSide / Math.max(srcCanvas.width, srcCanvas.height));
    const tw = Math.max(1, Math.round(srcCanvas.width * scale));
    const th = Math.max(1, Math.round(srcCanvas.height * scale));
    const t = document.createElement('canvas');
    t.width = tw;
    t.height = th;
    t.getContext('2d').drawImage(srcCanvas, 0, 0, tw, th);
    return t.toDataURL('image/jpeg', 0.8);
  }

  function addCurrentPageToQueue() {
    if (!state.lastResultCanvas) return;
    const src = state.lastResultCanvas;
    const page = {
      id: state.nextPageId++,
      jpegDataUrl: src.toDataURL('image/jpeg', 0.9),
      thumbUrl: makeThumbnailUrl(src),
      width: src.width,
      height: src.height,
      filterLabel: FILTER_LABELS[state.filter] || state.filter,
    };
    state.pages.push(page);
    renderQueue();
    setStatus(`已将当前页加入文档集（第 ${state.pages.length} 页，${src.width}×${src.height} px）。`, false);
  }

  function moveQueuePage(idx, delta) {
    const target = idx + delta;
    if (target < 0 || target >= state.pages.length) return;
    const [item] = state.pages.splice(idx, 1);
    state.pages.splice(target, 0, item);
    renderQueue();
  }

  function removeQueuePage(idx) {
    if (idx < 0 || idx >= state.pages.length) return;
    state.pages.splice(idx, 1);
    renderQueue();
    setStatus(
      state.pages.length > 0
        ? `已移除该页，文档集当前共 ${state.pages.length} 页。`
        : '已清空多页文档集。',
      false
    );
  }

  function clearQueue() {
    if (state.pages.length === 0) return;
    state.pages = [];
    renderQueue();
    setStatus('已清空多页文档集。', false);
  }

  function renderQueue() {
    const count = state.pages.length;
    el.queueCount.textContent = `${count} 页`;
    el.clearQueueBtn.disabled = count === 0;
    el.exportMultiPdfBtn.disabled = count === 0;
    el.exportMultiPdfBtn.textContent = count > 0 ? `导出多页 PDF（${count} 页）` : '导出多页 PDF';
    if (el.exportMenuMultiPdf) {
      el.exportMenuMultiPdf.disabled = count === 0;
      el.exportMenuMultiPdf.textContent = `合并导出多页 PDF（${count} 页）`;
    }

    el.queueEmpty.hidden = count > 0;
    el.queueList.hidden = count === 0;
    el.queueList.innerHTML = '';

    state.pages.forEach((p, idx) => {
      const card = document.createElement('div');
      card.className = 'queue-card';
      card.draggable = true;
      card.dataset.index = String(idx);

      card.addEventListener('dragstart', (e) => {
        state.dragPageIdx = idx;
        card.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', String(idx));
        }
      });
      card.addEventListener('dragend', () => {
        state.dragPageIdx = -1;
        card.classList.remove('dragging');
        el.queueList.querySelectorAll('.drag-over').forEach((n) => n.classList.remove('drag-over'));
      });
      card.addEventListener('dragover', (e) => {
        if (state.dragPageIdx < 0 || state.dragPageIdx === idx) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        card.classList.add('drag-over');
      });
      card.addEventListener('dragleave', () => {
        card.classList.remove('drag-over');
      });
      card.addEventListener('drop', (e) => {
        e.preventDefault();
        card.classList.remove('drag-over');
        const fromIdx = state.dragPageIdx;
        if (fromIdx < 0 || fromIdx === idx) return;
        const [moved] = state.pages.splice(fromIdx, 1);
        state.pages.splice(idx, 0, moved);
        state.dragPageIdx = -1;
        renderQueue();
        setStatus(`已调整顺序：第 ${fromIdx + 1} 页 → 第 ${idx + 1} 页。`, false);
      });

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'queue-thumb-wrap';
      const img = document.createElement('img');
      img.src = p.thumbUrl;
      img.alt = `第 ${idx + 1} 页预览`;
      img.draggable = false;
      const badge = document.createElement('span');
      badge.className = 'queue-page-badge';
      badge.textContent = `P${idx + 1}`;
      thumbWrap.appendChild(img);
      thumbWrap.appendChild(badge);

      const meta = document.createElement('div');
      meta.className = 'queue-meta';
      meta.textContent = `${p.width}×${p.height} · ${p.filterLabel}`;

      const actions = document.createElement('div');
      actions.className = 'queue-card-actions';

      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'queue-mini-btn';
      prevBtn.textContent = '←';
      prevBtn.title = '向前移动';
      prevBtn.setAttribute('aria-label', `将第 ${idx + 1} 页前移`);
      prevBtn.disabled = idx === 0;
      prevBtn.addEventListener('click', () => moveQueuePage(idx, -1));

      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'queue-mini-btn';
      nextBtn.textContent = '→';
      nextBtn.title = '向后移动';
      nextBtn.setAttribute('aria-label', `将第 ${idx + 1} 页后移`);
      nextBtn.disabled = idx === count - 1;
      nextBtn.addEventListener('click', () => moveQueuePage(idx, 1));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'queue-mini-btn danger';
      delBtn.textContent = '×';
      delBtn.title = '移除该页';
      delBtn.setAttribute('aria-label', `移除第 ${idx + 1} 页`);
      delBtn.addEventListener('click', () => removeQueuePage(idx));

      actions.appendChild(prevBtn);
      actions.appendChild(nextBtn);
      actions.appendChild(delBtn);

      card.appendChild(thumbWrap);
      card.appendChild(meta);
      card.appendChild(actions);
      el.queueList.appendChild(card);
    });
  }

  el.addPageBtn.addEventListener('click', addCurrentPageToQueue);
  el.addPageQuickBtn.addEventListener('click', addCurrentPageToQueue);
  el.clearQueueBtn.addEventListener('click', clearQueue);
  el.exportMultiPdfBtn.addEventListener('click', () => exportAs('multi-pdf'));

  $('exportPngBtn').addEventListener('click', () => exportAs('png'));
  $('exportMenuBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    el.exportMenu.hidden = !el.exportMenu.hidden;
  });
  el.exportMenu.querySelectorAll('[data-export]').forEach((btn) => {
    btn.addEventListener('click', () => exportAs(btn.dataset.export));
  });
  document.addEventListener('click', () => {
    el.exportMenu.hidden = true;
  });

  // Inspector toggle
  if (el.inspectorToggle && el.inspectorBody) {
    el.inspectorToggle.addEventListener('click', () => {
      const collapsed = el.inspectorBody.hidden;
      el.inspectorBody.hidden = !collapsed;
      el.inspectorToggle.setAttribute('aria-expanded', String(collapsed));
      el.inspectorChevron.textContent = collapsed ? '收起 ▴' : '展开 ▾';
    });
  }

  // Resize listener
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      layoutSourceCanvases();
      if (state.lastResultCanvas) {
        fitResultDisplay(state.lastResultCanvas.width, state.lastResultCanvas.height);
      }
    }, 80);
  });

  // Day / Night theme switching (auto: 06:00-17:59 day C2, 18:00-05:59 night C1)
  const THEME_STORAGE_KEY = 'cv_theme_mode';
  const THEME_MODES = ['auto', 'light', 'dark'];

  function getSavedThemeMode() {
    try {
      const m = localStorage.getItem(THEME_STORAGE_KEY);
      return THEME_MODES.includes(m) ? m : 'auto';
    } catch (_) {
      return 'auto';
    }
  }

  function resolveTheme(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    const h = new Date().getHours();
    return h >= 6 && h < 18 ? 'light' : 'dark';
  }

  function applyThemeMode(mode) {
    const theme = resolveTheme(mode);
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-theme-mode', mode);
    if (el.themeToggleBtn) {
      if (mode === 'auto') {
        el.themeToggleBtn.textContent = theme === 'light' ? '自动·日' : '自动·夜';
      } else if (mode === 'light') {
        el.themeToggleBtn.textContent = '白天模式';
      } else {
        el.themeToggleBtn.textContent = '夜晚模式';
      }
      el.themeToggleBtn.title = `当前：${el.themeToggleBtn.textContent}（点击切换 自动 / 白天 C2 / 夜晚 C1）`;
    }
  }

  if (el.themeToggleBtn) {
    el.themeToggleBtn.addEventListener('click', () => {
      const cur = getSavedThemeMode();
      const next = THEME_MODES[(THEME_MODES.indexOf(cur) + 1) % THEME_MODES.length];
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch (_) {
        // ignore storage errors
      }
      applyThemeMode(next);
      const label =
        next === 'auto'
          ? `已切换为自动昼夜模式（当前为${resolveTheme('auto') === 'light' ? '白天浅紫' : '夜晚深紫'}）`
          : next === 'light'
          ? '已锁定为白天模式（浅紫柔光）。'
          : '已锁定为夜晚模式（深紫星穹）。';
      setStatus(label, false);
    });
  }

  setInterval(() => {
    if (getSavedThemeMode() === 'auto') applyThemeMode('auto');
  }, 60000);

  // Init: keep full workbench frame visible, hide the two images until a sample/upload/capture is chosen
  applyThemeMode(getSavedThemeMode());
  syncSliderAvailability();
  renderQueue();
  setHasImage(false);
  setStatus('点击上方示例（讲义 / 黑板 / 证件），或上传图片 / 拍照开始处理。', false, '');
})();
