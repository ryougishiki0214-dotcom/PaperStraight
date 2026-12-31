/**
 * cv-core.js
 * Pure JavaScript Computer Vision core (zero external dependencies).
 * Implements:
 *  - Grayscale, 5x5 Gaussian Blur, Sobel Gradient & Otsu Threshold
 *  - Morphological Dilation / Erosion / Flood-fill
 *  - Hybrid Document Quad Detector (Region Contrast + Edge Contour)
 *  - Andrew's Monotone Chain Convex Hull + Area-Preserving Quad Simplification
 *  - Hartley-Normalized DLT Homography Solver (8x8 Gaussian-Jordan with pivoting)
 *  - Inverse Perspective Warp (Nearest Neighbor / Bilinear Interpolation)
 *  - Illumination Field Shadow Removal, Unsharp Mask & Integral-Image Adaptive Threshold
 *  - Minimal Zero-Dependency JPEG-in-PDF 1.4 Exporter
 */
(function (global) {
  'use strict';

  function clampByte(v) {
    return v < 0 ? 0 : v > 255 ? 255 : v | 0;
  }

  function toGrayscale(rgba, w, h) {
    const out = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      out[i] = (0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]) | 0;
    }
    return out;
  }

  function grayToImageData(gray, w, h) {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      const v = gray[i];
      data[p] = v;
      data[p + 1] = v;
      data[p + 2] = v;
      data[p + 3] = 255;
    }
    return new ImageData(data, w, h);
  }

  // Separable 5x5 Gaussian kernel [1, 4, 6, 4, 1] / 16
  function gaussianBlur5(gray, w, h) {
    const tmp = new Uint8Array(w * h);
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const xm2 = x > 1 ? x - 2 : 0;
        const xm1 = x > 0 ? x - 1 : 0;
        const xp1 = x + 1 < w ? x + 1 : w - 1;
        const xp2 = x + 2 < w ? x + 2 : w - 1;
        tmp[row + x] =
          (gray[row + xm2] +
            (gray[row + xm1] << 2) +
            gray[row + x] * 6 +
            (gray[row + xp1] << 2) +
            gray[row + xp2]) >> 4;
      }
    }
    for (let y = 0; y < h; y++) {
      const ym2 = (y > 1 ? y - 2 : 0) * w;
      const ym1 = (y > 0 ? y - 1 : 0) * w;
      const y0 = y * w;
      const yp1 = (y + 1 < h ? y + 1 : h - 1) * w;
      const yp2 = (y + 2 < h ? y + 2 : h - 1) * w;
      for (let x = 0; x < w; x++) {
        out[y0 + x] =
          (tmp[ym2 + x] +
            (tmp[ym1 + x] << 2) +
            tmp[y0 + x] * 6 +
            (tmp[yp1 + x] << 2) +
            tmp[yp2 + x]) >> 4;
      }
    }
    return out;
  }

  function sobelMagnitude(gray, w, h) {
    const mag = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      const ym = (y - 1) * w;
      const y0 = y * w;
      const yp = (y + 1) * w;
      for (let x = 1; x < w - 1; x++) {
        const tl = gray[ym + x - 1];
        const tc = gray[ym + x];
        const tr = gray[ym + x + 1];
        const ml = gray[y0 + x - 1];
        const mr = gray[y0 + x + 1];
        const bl = gray[yp + x - 1];
        const bc = gray[yp + x];
        const br = gray[yp + x + 1];

        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        const m = Math.sqrt(gx * gx + gy * gy) * 0.5;
        mag[y0 + x] = m > 255 ? 255 : m | 0;
      }
    }
    return mag;
  }

  function otsuThreshold(arr) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < arr.length; i++) hist[arr[i]]++;
    const total = arr.length;
    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];

    let sumB = 0;
    let wB = 0;
    let varMax = -1;
    let threshold = 64;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > varMax) {
        varMax = between;
        threshold = t;
      }
    }
    return threshold;
  }

  function dilate3x3(bin, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      const ym = (y - 1) * w;
      const y0 = y * w;
      const yp = (y + 1) * w;
      for (let x = 1; x < w - 1; x++) {
        if (
          bin[ym + x - 1] || bin[ym + x] || bin[ym + x + 1] ||
          bin[y0 + x - 1] || bin[y0 + x] || bin[y0 + x + 1] ||
          bin[yp + x - 1] || bin[yp + x] || bin[yp + x + 1]
        ) {
          out[y0 + x] = 255;
        }
      }
    }
    return out;
  }

  function erode3x3(bin, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      const ym = (y - 1) * w;
      const y0 = y * w;
      const yp = (y + 1) * w;
      for (let x = 1; x < w - 1; x++) {
        if (
          bin[ym + x - 1] && bin[ym + x] && bin[ym + x + 1] &&
          bin[y0 + x - 1] && bin[y0 + x] && bin[y0 + x + 1] &&
          bin[yp + x - 1] && bin[yp + x] && bin[yp + x + 1]
        ) {
          out[y0 + x] = 255;
        }
      }
    }
    return out;
  }

  function largestComponent(bin, w, h) {
    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let bestSize = 0;
    let bestMask = null;
    const dirs = [-1, 1, -w, w];

    for (let i = 0; i < w * h; i++) {
      if (!bin[i] || visited[i]) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      visited[i] = 1;
      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w;
        const cy = (cur / w) | 0;
        for (let d = 0; d < 4; d++) {
          const n = cur + dirs[d];
          if (d === 0 && cx === 0) continue;
          if (d === 1 && cx === w - 1) continue;
          if (d === 2 && cy === 0) continue;
          if (d === 3 && cy === h - 1) continue;
          if (bin[n] && !visited[n]) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
      }
      if (tail > bestSize) {
        bestSize = tail;
        bestMask = queue.slice(0, tail);
      }
    }
    return { indices: bestMask, area: bestSize };
  }

  function extractBoundaryPoints(indices, w, h) {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < indices.length; i++) mask[indices[i]] = 1;
    const pts = [];
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i];
      const x = idx % w;
      const y = (idx / w) | 0;
      if (
        x === 0 || x === w - 1 || y === 0 || y === h - 1 ||
        !mask[idx - 1] || !mask[idx + 1] || !mask[idx - w] || !mask[idx + w]
      ) {
        pts.push({ x, y });
      }
    }
    return { pts, mask };
  }

  function cross(o, a, b) {
    return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  }

  // Andrew's Monotone Chain convex hull (CCW)
  function convexHull(points) {
    if (points.length <= 3) return points.slice();
    const pts = points.slice().sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
    const lower = [];
    for (let i = 0; i < pts.length; i++) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pts[i]) <= 0) {
        lower.pop();
      }
      lower.push(pts[i]);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pts[i]) <= 0) {
        upper.pop();
      }
      upper.push(pts[i]);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function polygonArea(pts) {
    let a = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % n];
      a += p.x * q.y - q.x * p.y;
    }
    return Math.abs(a) * 0.5;
  }

  function simplifyHullToQuad(hull) {
    if (hull.length < 4) return null;
    const pts = hull.slice();
    // Iteratively remove the vertex whose removal loses the least triangle area
    while (pts.length > 4) {
      let minArea = Infinity;
      let minIdx = 0;
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const prev = pts[(i - 1 + n) % n];
        const curr = pts[i];
        const next = pts[(i + 1) % n];
        const triArea = Math.abs(cross(prev, curr, next)) * 0.5;
        if (triArea < minArea) {
          minArea = triArea;
          minIdx = i;
        }
      }
      pts.splice(minIdx, 1);
    }
    return pts;
  }

  // Strictly order 4 points as [TL, TR, BR, BL]
  function orderQuadCorners(pts) {
    const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) * 0.25;
    const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) * 0.25;
    const sorted = pts.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
    // Start from the point with smallest (x + y) => top-left
    let tlIdx = 0;
    let minSum = Infinity;
    for (let i = 0; i < 4; i++) {
      const s = sorted[i].x + sorted[i].y;
      if (s < minSum) {
        minSum = s;
        tlIdx = i;
      }
    }
    const ordered = [];
    for (let i = 0; i < 4; i++) ordered.push(sorted[(tlIdx + i) % 4]);
    return ordered;
  }

  function quadMinAngleDeg(quad) {
    let minDeg = 180;
    for (let i = 0; i < 4; i++) {
      const prev = quad[(i + 3) % 4];
      const curr = quad[i];
      const next = quad[(i + 1) % 4];
      const v1x = prev.x - curr.x;
      const v1y = prev.y - curr.y;
      const v2x = next.x - curr.x;
      const v2y = next.y - curr.y;
      const n1 = Math.hypot(v1x, v1y);
      const n2 = Math.hypot(v2x, v2y);
      if (n1 < 1e-5 || n2 < 1e-5) return 0;
      const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (n1 * n2)));
      const deg = (Math.acos(cos) * 180) / Math.PI;
      if (deg < minDeg) minDeg = deg;
    }
    return minDeg;
  }

  function sampleEdgeSupport(quad, mag, w, h) {
    let total = 0;
    let count = 0;
    for (let i = 0; i < 4; i++) {
      const p1 = quad[i];
      const p2 = quad[(i + 1) % 4];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const steps = Math.max(12, Math.min(120, Math.round(dist)));
      for (let s = 2; s < steps - 2; s++) {
        const t = s / steps;
        const x = Math.round(p1.x + (p2.x - p1.x) * t);
        const y = Math.round(p1.y + (p2.y - p1.y) * t);
        // Take max in a small 3px perpendicular neighborhood to tolerate 1-2px drift
        let localMax = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          const row = yy * w;
          for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            if (mag[row + xx] > localMax) localMax = mag[row + xx];
          }
        }
        total += localMax;
        count++;
      }
    }
    return count > 0 ? total / count : 0;
  }

  function candidateFromMask(maskBin, w, h, mag, label) {
    const comp = largestComponent(maskBin, w, h);
    if (!comp.indices || comp.area < w * h * 0.06) return null;
    const { pts, mask } = extractBoundaryPoints(comp.indices, w, h);
    if (pts.length < 16) return null;
    const hull = convexHull(pts);
    const quad = simplifyHullToQuad(hull);
    if (!quad) return null;
    const ordered = orderQuadCorners(quad);
    const areaFrac = polygonArea(ordered) / (w * h);
    if (areaFrac < 0.08 || areaFrac > 0.96) return null;
    const minAngle = quadMinAngleDeg(ordered);
    if (minAngle < 28) return null;
    const edgeScore = sampleEdgeSupport(ordered, mag, w, h);
    // Prefer strong edges + substantial document area + well-shaped angles
    const areaBonus = areaFrac > 0.88 ? 0.55 : areaFrac > 0.14 ? 1.0 : 0.75;
    const angleBonus = Math.min(1, minAngle / 60);
    const score = edgeScore * areaBonus * (0.7 + 0.3 * angleBonus) * (0.65 + 0.55 * Math.min(1, areaFrac / 0.55));
    return { quad: ordered, score, areaFrac, edgeScore, minAngle, mask, label };
  }

  function borderColorStats(rgba, w, h) {
    const band = Math.max(4, Math.round(Math.min(w, h) * 0.04));
    let rSum = 0, gSum = 0, bSum = 0, cnt = 0;
    const samples = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x < band || x >= w - band || y < band || y >= h - band) {
          if ((x + y) % 2 !== 0) continue;
          const p = (y * w + x) * 4;
          const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
          rSum += r; gSum += g; bSum += b; cnt++;
          samples.push([r, g, b]);
        }
      }
    }
    const mr = rSum / cnt, mg = gSum / cnt, mb = bSum / cnt;
    let varSum = 0;
    for (let i = 0; i < samples.length; i++) {
      const dr = samples[i][0] - mr;
      const dg = samples[i][1] - mg;
      const db = samples[i][2] - mb;
      varSum += dr * dr + dg * dg + db * db;
    }
    const std = Math.sqrt(varSum / Math.max(1, samples.length));
    return { mr, mg, mb, std };
  }

  /**
   * Detect document quadrilateral corners on an ImageData.
   */
  function detectDocument(srcImageData) {
    const t0 = performance.now();
    const sw = srcImageData.width;
    const sh = srcImageData.height;

    const maxDim = 420;
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const w = Math.max(64, Math.round(sw * scale));
    const h = Math.max(64, Math.round(sh * scale));

    // Downscale via offscreen canvas
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = sw;
    srcCanvas.height = sh;
    srcCanvas.getContext('2d').putImageData(srcImageData, 0, 0);

    const workCanvas = document.createElement('canvas');
    workCanvas.width = w;
    workCanvas.height = h;
    const wctx = workCanvas.getContext('2d');
    wctx.drawImage(srcCanvas, 0, 0, w, h);
    const workImg = wctx.getImageData(0, 0, w, h);
    const rgba = workImg.data;

    // 1. Color-aware Sobel (max gradient across R/G/B catches iso-luminant color edges like dark-blue on slate)
    const gray = toGrayscale(rgba, w, h);
    const blurred = gaussianBlur5(gray, w, h);
    const chR = new Uint8Array(w * h);
    const chG = new Uint8Array(w * h);
    const chB = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      chR[i] = rgba[p];
      chG[i] = rgba[p + 1];
      chB[i] = rgba[p + 2];
    }
    const magR = sobelMagnitude(gaussianBlur5(chR, w, h), w, h);
    const magG = sobelMagnitude(gaussianBlur5(chG, w, h), w, h);
    const magB = sobelMagnitude(gaussianBlur5(chB, w, h), w, h);
    const mag = new Uint8Array(w * h);
    for (let i = 0; i < mag.length; i++) {
      const m = magR[i] > magG[i] ? magR[i] : magG[i];
      mag[i] = m > magB[i] ? m : magB[i];
    }

    // 2. Otsu binary edge map + morphological close
    const edgeThr = Math.max(24, Math.min(95, Math.round(otsuThreshold(mag) * 0.72)));
    const edgeBin = new Uint8Array(w * h);
    for (let i = 0; i < mag.length; i++) edgeBin[i] = mag[i] >= edgeThr ? 255 : 0;
    const closedEdges = erode3x3(dilate3x3(dilate3x3(edgeBin, w, h), w, h), w, h);

    const candidates = [];

    // Strategy A: Border-color distance region mask (great for bright paper OR dark blackboard)
    const bg = borderColorStats(rgba, w, h);
    const distMap = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      const dr = rgba[p] - bg.mr;
      const dg = rgba[p + 1] - bg.mg;
      const db = rgba[p + 2] - bg.mb;
      const d = Math.sqrt(dr * dr + dg * dg + db * db);
      distMap[i] = d > 255 ? 255 : d | 0;
    }
    const distThr = Math.max(24, Math.round(Math.max(otsuThreshold(distMap) * 0.85, bg.std * 1.15)));
    const colorMask = new Uint8Array(w * h);
    for (let i = 0; i < distMap.length; i++) colorMask[i] = distMap[i] >= distThr ? 255 : 0;
    const cleanColorMask = dilate3x3(erode3x3(colorMask, w, h), w, h);
    const candColor = candidateFromMask(cleanColorMask, w, h, mag, '边界色差 + 凸包拟合');
    if (candColor) candidates.push(candColor);

    // Strategy A2: Tight border-deviation mask (catches dark colored headers/bands on dark desks)
    const bgLowThr = Math.max(36, Math.min(72, Math.round(bg.std * 2.15)));
    const tightFg = new Uint8Array(w * h);
    for (let i = 0; i < distMap.length; i++) tightFg[i] = distMap[i] >= bgLowThr ? 255 : 0;
    const cleanTightFg = dilate3x3(erode3x3(tightFg, w, h), w, h);
    const candTightFg = candidateFromMask(cleanTightFg, w, h, mag, '彩色 Sobel + 背景建模拟合');
    if (candTightFg) candidates.push(candTightFg);

    // Strategy B: Global Otsu luminance (bright document or dark board)
    const lumThr = otsuThreshold(blurred);
    const brightMask = new Uint8Array(w * h);
    const darkMask = new Uint8Array(w * h);
    for (let i = 0; i < blurred.length; i++) {
      if (blurred[i] >= lumThr) brightMask[i] = 255;
      else darkMask[i] = 255;
    }
    const candBright = candidateFromMask(erode3x3(brightMask, w, h), w, h, mag, 'Otsu 亮区分割 + 凸包拟合');
    if (candBright) candidates.push(candBright);
    const candDark = candidateFromMask(erode3x3(darkMask, w, h), w, h, mag, 'Otsu 暗区分割 + 凸包拟合');
    if (candDark) candidates.push(candDark);

    // Strategy C: Closed Sobel edge contour component
    const candEdge = candidateFromMask(closedEdges, w, h, mag, 'Sobel 边缘闭运算 + 凸包拟合');
    if (candEdge) candidates.push(candEdge);

    // Choose best candidate, preferring a clean enclosing outer quad over an inner sub-region
    function pointInQuadPad(pt, quad, pad) {
      let pos = 0, neg = 0;
      for (let i = 0; i < 4; i++) {
        const a = quad[i];
        const b = quad[(i + 1) % 4];
        const edgeLen = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
        const signedDist = ((b.x - a.x) * (pt.y - a.y) - (b.y - a.y) * (pt.x - a.x)) / edgeLen;
        if (signedDist >= -pad) pos++;
        if (signedDist <= pad) neg++;
      }
      return pos === 4 || neg === 4;
    }

    candidates.sort((a, b) => b.score - a.score);
    let best = candidates[0] || null;
    if (best) {
      for (let i = 1; i < candidates.length; i++) {
        const c = candidates[i];
        if (
          c.areaFrac > best.areaFrac * 1.1 &&
          c.areaFrac < 0.78 &&
          c.edgeScore >= 20 &&
          c.minAngle >= 55 &&
          best.quad.every((pt) => pointInQuadPad(pt, c.quad, 8))
        ) {
          best = c;
        }
      }
    }
    const invScaleX = sw / w;
    const invScaleY = sh / h;

    let corners;
    let found = false;
    let method = '默认内缩矩形（未检测到强边框）';
    let maskViz = closedEdges;

    if (best && best.score > 16) {
      corners = best.quad.map((pt) => ({
        x: Math.max(0, Math.min(sw - 1, pt.x * invScaleX)),
        y: Math.max(0, Math.min(sh - 1, pt.y * invScaleY)),
      }));
      found = true;
      method = best.label;
      if (best.mask) {
        const mv = new Uint8Array(w * h);
        for (let i = 0; i < mv.length; i++) mv[i] = best.mask[i] ? 255 : 0;
        maskViz = mv;
      }
    } else {
      const mx = sw * 0.08;
      const my = sh * 0.08;
      corners = [
        { x: mx, y: my },
        { x: sw - mx, y: my },
        { x: sw - mx, y: sh - my },
        { x: mx, y: sh - my },
      ];
    }

    const ms = performance.now() - t0;

    return {
      corners,
      found,
      method,
      ms,
      workSize: { w, h },
      stages: {
        gray: grayToImageData(blurred, w, h),
        edges: grayToImageData(mag, w, h),
        mask: grayToImageData(maskViz, w, h),
      },
    };
  }

  /**
   * Estimate output document aspect ratio from projected quadrilateral sides.
   */
  function estimateOutputSize(corners, mode, maxOutputDim) {
    const [tl, tr, br, bl] = corners;
    const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
    const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
    const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);
    const estW = Math.max(topW, botW);
    const estH = Math.max(leftH, rightH);
    let ratio = estW / Math.max(1, estH);

    if (mode === 'a4') ratio = 1 / Math.SQRT2;
    else if (mode === 'a4-land') ratio = Math.SQRT2;
    else if (mode === '16-9') ratio = 16 / 9;
    else if (mode === 'card') ratio = 85.6 / 54;

    const maxSide = maxOutputDim || 1400;
    const targetLong = Math.max(720, Math.min(maxSide, Math.round(Math.max(estW, estH) * 1.15)));
    let outW, outH;
    if (ratio >= 1) {
      outW = targetLong;
      outH = Math.max(240, Math.round(targetLong / ratio));
    } else {
      outH = targetLong;
      outW = Math.max(240, Math.round(targetLong * ratio));
    }
    return { width: outW, height: outH, ratio };
  }

  /**
   * Hartley normalization for 4 points.
   */
  function normalizePoints(pts) {
    let mx = 0, my = 0;
    for (let i = 0; i < pts.length; i++) {
      mx += pts[i].x;
      my += pts[i].y;
    }
    mx /= pts.length;
    my /= pts.length;

    let dist = 0;
    for (let i = 0; i < pts.length; i++) {
      dist += Math.hypot(pts[i].x - mx, pts[i].y - my);
    }
    dist /= pts.length;
    const s = dist > 1e-8 ? Math.SQRT2 / dist : 1;

    const norm = pts.map((p) => ({
      x: (p.x - mx) * s,
      y: (p.y - my) * s,
    }));
    const T = [s, 0, -s * mx, 0, s, -s * my, 0, 0, 1];
    const Tinv = [1 / s, 0, mx, 0, 1 / s, my, 0, 0, 1];
    return { norm, T, Tinv };
  }

  function matMul3(A, B) {
    const C = new Array(9).fill(0);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        C[r * 3 + c] =
          A[r * 3 + 0] * B[0 * 3 + c] +
          A[r * 3 + 1] * B[1 * 3 + c] +
          A[r * 3 + 2] * B[2 * 3 + c];
      }
    }
    return C;
  }

  function invertMatrix3(m) {
    const a = m[0], b = m[1], c = m[2];
    const d = m[3], e = m[4], f = m[5];
    const g = m[6], h = m[7], i = m[8];
    const A = e * i - f * h;
    const B = -(d * i - f * g);
    const C = d * h - e * g;
    const D = -(b * i - c * h);
    const E = a * i - c * g;
    const F = -(a * h - b * g);
    const G = b * f - c * e;
    const H = -(a * f - c * d);
    const I = a * e - b * d;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-12) return null;
    const inv = 1 / det;
    return [A * inv, D * inv, G * inv, B * inv, E * inv, H * inv, C * inv, F * inv, I * inv];
  }

  function solveLinearSystem8(A, b) {
    const n = 8;
    const M = A.map((row, i) => row.concat([b[i]]));

    for (let col = 0; col < n; col++) {
      // Partial pivoting
      let pivotRow = col;
      let maxAbs = Math.abs(M[col][col]);
      for (let r = col + 1; r < n; r++) {
        const v = Math.abs(M[r][col]);
        if (v > maxAbs) {
          maxAbs = v;
          pivotRow = r;
        }
      }
      if (maxAbs < 1e-12) return null;
      if (pivotRow !== col) {
        const tmp = M[col];
        M[col] = M[pivotRow];
        M[pivotRow] = tmp;
      }

      const piv = M[col][col];
      for (let c = col; c <= n; c++) M[col][c] /= piv;

      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const factor = M[r][col];
        if (factor === 0) continue;
        for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
      }
    }
    return M.map((row) => row[n]);
  }

  /**
   * Computes normalized DLT Homography H such that s * [x, y, 1]^T = H * [u, v, 1]^T.
   * Pass (dstPts, srcPts) to get inverse warp matrix (output -> source).
   */
  function computeHomography(fromPts, toPts) {
    const nFrom = normalizePoints(fromPts);
    const nTo = normalizePoints(toPts);
    const A = [];
    const b = [];

    for (let i = 0; i < 4; i++) {
      const u = nFrom.norm[i].x;
      const v = nFrom.norm[i].y;
      const x = nTo.norm[i].x;
      const y = nTo.norm[i].y;
      A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
      b.push(x);
      A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
      b.push(y);
    }

    const h = solveLinearSystem8(A, b);
    if (!h) return null;
    const Hnorm = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
    const H = matMul3(matMul3(nTo.Tinv, Hnorm), nFrom.T);
    const normFactor = Math.abs(H[8]) > 1e-10 ? H[8] : 1;
    return H.map((v) => v / normFactor);
  }

  function projectPoint(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    return {
      x: (H[0] * x + H[1] * y + H[2]) / w,
      y: (H[3] * x + H[4] * y + H[5]) / w,
    };
  }

  function computeReprojectionErrors(H, fromPts, toPts) {
    return fromPts.map((p, i) => {
      const proj = projectPoint(H, p.x, p.y);
      return Math.hypot(proj.x - toPts[i].x, proj.y - toPts[i].y);
    });
  }

  /**
   * Inverse perspective warp with Nearest Neighbor or Bilinear interpolation.
   */
  function warpPerspective(srcImageData, dstW, dstH, H_dstToSrc, interpolation) {
    const sw = srcImageData.width;
    const sh = srcImageData.height;
    const src = srcImageData.data;
    const out = new ImageData(dstW, dstH);
    const dst = out.data;

    const h0 = H_dstToSrc[0], h1 = H_dstToSrc[1], h2 = H_dstToSrc[2];
    const h3 = H_dstToSrc[3], h4 = H_dstToSrc[4], h5 = H_dstToSrc[5];
    const h6 = H_dstToSrc[6], h7 = H_dstToSrc[7], h8 = H_dstToSrc[8];
    const useBilinear = interpolation !== 'nearest';
    const maxX = sw - 1;
    const maxY = sh - 1;

    for (let v = 0; v < dstH; v++) {
      const rowOff = v * dstW * 4;
      let numX = h1 * v + h2;
      let numY = h4 * v + h5;
      let den = h7 * v + h8;

      for (let u = 0; u < dstW; u++) {
        const invDen = 1 / den;
        const sx = numX * invDen;
        const sy = numY * invDen;
        const dp = rowOff + u * 4;

        if (sx >= 0 && sx <= maxX && sy >= 0 && sy <= maxY) {
          if (useBilinear) {
            const x0 = sx | 0;
            const y0 = sy | 0;
            const x1 = x0 < maxX ? x0 + 1 : maxX;
            const y1 = y0 < maxY ? y0 + 1 : maxY;
            const fx = sx - x0;
            const fy = sy - y0;
            const w00 = (1 - fx) * (1 - fy);
            const w10 = fx * (1 - fy);
            const w01 = (1 - fx) * fy;
            const w11 = fx * fy;

            const p00 = (y0 * sw + x0) * 4;
            const p10 = (y0 * sw + x1) * 4;
            const p01 = (y1 * sw + x0) * 4;
            const p11 = (y1 * sw + x1) * 4;

            dst[dp] = src[p00] * w00 + src[p10] * w10 + src[p01] * w01 + src[p11] * w11;
            dst[dp + 1] = src[p00 + 1] * w00 + src[p10 + 1] * w10 + src[p01 + 1] * w01 + src[p11 + 1] * w11;
            dst[dp + 2] = src[p00 + 2] * w00 + src[p10 + 2] * w10 + src[p01 + 2] * w01 + src[p11 + 2] * w11;
            dst[dp + 3] = 255;
          } else {
            const ix = Math.round(sx);
            const iy = Math.round(sy);
            const sp = (iy * sw + ix) * 4;
            dst[dp] = src[sp];
            dst[dp + 1] = src[sp + 1];
            dst[dp + 2] = src[sp + 2];
            dst[dp + 3] = 255;
          }
        } else {
          dst[dp] = 240;
          dst[dp + 1] = 243;
          dst[dp + 2] = 247;
          dst[dp + 3] = 255;
        }

        numX += h0;
        numY += h3;
        den += h6;
      }
    }
    return out;
  }

  /**
   * Estimate smooth paper illumination background using downsampled max-filter + box blur.
   * Zero dark-text halos!
   */
  function estimateIlluminationField(gray, w, h, isDarkBg) {
    const scale = Math.min(1, 160 / Math.max(w, h));
    const sw = Math.max(24, Math.round(w * scale));
    const sh = Math.max(24, Math.round(h * scale));
    const small = new Float32Array(sw * sh);

    // Downsample by block max (light paper) or min (dark chalkboard)
    for (let y = 0; y < sh; y++) {
      const y0 = Math.floor((y / sh) * h);
      const y1 = Math.min(h, Math.max(y0 + 1, Math.floor(((y + 1) / sh) * h)));
      for (let x = 0; x < sw; x++) {
        const x0 = Math.floor((x / sw) * w);
        const x1 = Math.min(w, Math.max(x0 + 1, Math.floor(((x + 1) / sw) * w)));
        let acc = isDarkBg ? 255 : 0;
        for (let yy = y0; yy < y1; yy++) {
          const row = yy * w;
          for (let xx = x0; xx < x1; xx++) {
            const val = gray[row + xx];
            if (isDarkBg ? val < acc : val > acc) acc = val;
          }
        }
        small[y * sw + x] = acc;
      }
    }

    // Morphological dilation (or erosion for dark bg) radius=3
    const morph = new Float32Array(sw * sh);
    const r = 3;
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        let best = isDarkBg ? 255 : 0;
        for (let dy = -r; dy <= r; dy++) {
          const yy = Math.max(0, Math.min(sh - 1, y + dy));
          for (let dx = -r; dx <= r; dx++) {
            const xx = Math.max(0, Math.min(sw - 1, x + dx));
            const v = small[yy * sw + xx];
            if (isDarkBg ? v < best : v > best) best = v;
          }
        }
        morph[y * sw + x] = best;
      }
    }

    // Smooth with separable box blur (2 passes)
    const blurR = 5;
    let cur = morph;
    for (let pass = 0; pass < 2; pass++) {
      const tmp = new Float32Array(sw * sh);
      for (let y = 0; y < sh; y++) {
        const row = y * sw;
        for (let x = 0; x < sw; x++) {
          let sum = 0, cnt = 0;
          for (let k = -blurR; k <= blurR; k++) {
            const xx = x + k;
            if (xx >= 0 && xx < sw) {
              sum += cur[row + xx];
              cnt++;
            }
          }
          tmp[row + x] = sum / cnt;
        }
      }
      const next = new Float32Array(sw * sh);
      for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
          let sum = 0, cnt = 0;
          for (let k = -blurR; k <= blurR; k++) {
            const yy = y + k;
            if (yy >= 0 && yy < sh) {
              sum += tmp[yy * sw + x];
              cnt++;
            }
          }
          next[y * sw + x] = sum / cnt;
        }
      }
      cur = next;
    }

    return { field: cur, sw, sh };
  }

  function sampleFieldBilinear(field, sw, sh, u, v, w, h) {
    const fx = (u / Math.max(1, w - 1)) * (sw - 1);
    const fy = (v / Math.max(1, h - 1)) * (sh - 1);
    const x0 = Math.min(sw - 1, fx | 0);
    const y0 = Math.min(sh - 1, fy | 0);
    const x1 = Math.min(sw - 1, x0 + 1);
    const y1 = Math.min(sh - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const a = field[y0 * sw + x0] * (1 - tx) + field[y0 * sw + x1] * tx;
    const b = field[y1 * sw + x0] * (1 - tx) + field[y1 * sw + x1] * tx;
    return a * (1 - ty) + b * ty;
  }

  function medianLuminance(gray) {
    const hist = new Uint32Array(256);
    const step = Math.max(1, Math.floor(gray.length / 8000));
    let total = 0;
    for (let i = 0; i < gray.length; i += step) {
      hist[gray[i]]++;
      total++;
    }
    const half = total * 0.5;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= half) return i;
    }
    return 128;
  }

  // Bradley-Roth integral-image adaptive thresholding
  function adaptiveThreshold(gray, w, h, radius, sensitivityPct, isDarkBg) {
    const stride = w + 1;
    const integral = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      const gRow = y * w;
      const iRow = (y + 1) * stride;
      const pRow = y * stride;
      for (let x = 0; x < w; x++) {
        rowSum += gray[gRow + x];
        integral[iRow + x + 1] = integral[pRow + x + 1] + rowSum;
      }
    }

    const out = new Uint8Array(w * h);
    const t = sensitivityPct / 100;
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h - 1, y + radius);
      const r0 = y0 * stride;
      const r1 = (y1 + 1) * stride;
      const gRow = y * w;
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(w - 1, x + radius);
        const count = (x1 - x0 + 1) * (y1 - y0 + 1);
        const sum = integral[r1 + x1 + 1] - integral[r0 + x1 + 1] - integral[r1 + x0] + integral[r0 + x0];
        const mean = sum / count;
        const val = gray[gRow + x];
        if (isDarkBg) {
          out[gRow + x] = val > mean * (1 + t * 1.1) + 8 ? 255 : 0;
        } else {
          out[gRow + x] = val < mean * (1 - t) ? 0 : 255;
        }
      }
    }
    return out;
  }

  function applyUnsharpMask(rgba, w, h, amount) {
    if (amount <= 0.01) return;
    const copy = new Uint8ClampedArray(rgba);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = (y * w + x) * 4;
        const pt = ((y - 1) * w + x) * 4;
        const pb = ((y + 1) * w + x) * 4;
        const pl = (y * w + x - 1) * 4;
        const pr = (y * w + x + 1) * 4;
        for (let c = 0; c < 3; c++) {
          const avg = (copy[pt + c] + copy[pb + c] + copy[pl + c] + copy[pr + c]) * 0.25;
          const v = copy[p + c] + (copy[p + c] - avg) * amount;
          rgba[p + c] = clampByte(v);
        }
      }
    }
  }

  function enhanceImage(srcImageData, options) {
    const t0 = performance.now();
    const {
      filter = 'magic',
      contrast = 1.15,
      brightness = 0,
      sharpen = 0.35,
      threshPct = 12,
    } = options || {};

    const w = srcImageData.width;
    const h = srcImageData.height;
    const out = new ImageData(new Uint8ClampedArray(srcImageData.data), w, h);
    const data = out.data;

    if (filter === 'original') {
      if (contrast !== 1 || brightness !== 0) {
        for (let p = 0; p < data.length; p += 4) {
          data[p] = clampByte((data[p] - 128) * contrast + 128 + brightness);
          data[p + 1] = clampByte((data[p + 1] - 128) * contrast + 128 + brightness);
          data[p + 2] = clampByte((data[p + 2] - 128) * contrast + 128 + brightness);
        }
      }
      applyUnsharpMask(data, w, h, sharpen);
      return { imageData: out, ms: performance.now() - t0 };
    }

    const gray = toGrayscale(data, w, h);
    const med = medianLuminance(gray);
    const isDarkBg = med < 105;

    if (filter === 'magic') {
      const { field, sw, sh } = estimateIlluminationField(gray, w, h, isDarkBg);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = (y * w + x) * 4;
          const bg = Math.max(20, sampleFieldBilinear(field, sw, sh, x, y, w, h));
          if (isDarkBg) {
            // Preserve crisp blackboard look while removing glare/vignette
            const target = med;
            const gain = Math.max(0.65, Math.min(1.5, target / bg));
            for (let c = 0; c < 3; c++) {
              const v = data[p + c] * gain;
              data[p + c] = clampByte((v - med) * (contrast * 1.15) + med + brightness);
            }
          } else {
            // Divide by local illumination field to whiten shadowed paper cleanly
            const gain = 248 / bg;
            for (let c = 0; c < 3; c++) {
              const v = data[p + c] * gain;
              const stretched = (v - 180) * contrast + 188 + brightness;
              data[p + c] = clampByte(stretched);
            }
          }
        }
      }
      applyUnsharpMask(data, w, h, sharpen);
    } else if (filter === 'gray') {
      const { field, sw, sh } = estimateIlluminationField(gray, w, h, isDarkBg);
      for (let y = 0; y < h; y++) {
        const gRow = y * w;
        for (let x = 0; x < w; x++) {
          const bg = Math.max(20, sampleFieldBilinear(field, sw, sh, x, y, w, h));
          let v;
          if (isDarkBg) {
            v = gray[gRow + x] * Math.max(0.7, Math.min(1.4, med / bg));
            v = (v - med) * (contrast * 1.25) + med + brightness;
          } else {
            v = (gray[gRow + x] * 250) / bg;
            v = (v - 175) * (contrast * 1.15) + 186 + brightness;
          }
          const byte = clampByte(v);
          const p = (gRow + x) * 4;
          data[p] = byte;
          data[p + 1] = byte;
          data[p + 2] = byte;
        }
      }
      applyUnsharpMask(data, w, h, sharpen);
    } else if (filter === 'bw') {
      const radius = Math.max(12, Math.min(36, Math.round(Math.min(w, h) * 0.032)));
      const bw = adaptiveThreshold(gray, w, h, radius, threshPct, isDarkBg);
      for (let i = 0, p = 0; i < bw.length; i++, p += 4) {
        const v = bw[i];
        data[p] = v;
        data[p + 1] = v;
        data[p + 2] = v;
      }
    }

    return { imageData: out, ms: performance.now() - t0 };
  }

  /**
   * Minimal zero-dependency multi-page JPEG-to-A4-PDF 1.4 encoder.
   * pages: Array<{ jpegDataUrl: string, width: number, height: number }>
   */
  function buildPdfFromJpegs(pages) {
    if (!Array.isArray(pages) || pages.length === 0) {
      throw new Error('At least one page is required to build a PDF.');
    }

    const encoder = new TextEncoder();
    const parts = [];
    const offsets = [0];
    let length = 0;

    function pushStr(s) {
      const bytes = encoder.encode(s);
      parts.push(bytes);
      length += bytes.length;
    }
    function pushBytes(b) {
      parts.push(b);
      length += b.length;
    }
    function startObj(num) {
      offsets[num] = length;
      pushStr(num + ' 0 obj\n');
    }

    function decodeBase64ToBytes(dataUrl) {
      const base64 = dataUrl.split(',')[1];
      const binStr = atob(base64);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
      return bytes;
    }

    const pageObjNums = pages.map((_, i) => 3 + i * 3);

    pushStr('%PDF-1.4\n');
    // Standard 4-byte binary marker (>127) per PDF 1.4 spec (must be raw bytes, not UTF-8)
    pushBytes(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));

    startObj(1);
    pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    startObj(2);
    pushStr(
      '<< /Type /Pages /Kids [' +
        pageObjNums.map((n) => n + ' 0 R').join(' ') +
        '] /Count ' +
        pages.length +
        ' >>\nendobj\n'
    );

    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const imgW = Math.round(p.width);
      const imgH = Math.round(p.height);
      const imgBytes = decodeBase64ToBytes(p.jpegDataUrl);

      const landscape = imgW > imgH * 1.05;
      const pageW = landscape ? 841.89 : 595.28; // A4 points
      const pageH = landscape ? 595.28 : 841.89;
      const margin = 24;
      const maxW = pageW - margin * 2;
      const maxH = pageH - margin * 2;
      const scale = Math.min(maxW / imgW, maxH / imgH);
      const drawW = imgW * scale;
      const drawH = imgH * scale;
      const drawX = (pageW - drawW) / 2;
      const drawY = (pageH - drawH) / 2;

      const pageObjNum = 3 + i * 3;
      const contentObjNum = pageObjNum + 1;
      const imgObjNum = pageObjNum + 2;
      const imgName = '/Im' + i;

      startObj(pageObjNum);
      pushStr(
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
          pageW.toFixed(2) + ' ' + pageH.toFixed(2) +
          '] /Resources << /ProcSet [/PDF /ImageC] /XObject << ' + imgName + ' ' + imgObjNum +
          ' 0 R >> >> /Contents ' + contentObjNum + ' 0 R >>\nendobj\n'
      );

      const content =
        'q ' + drawW.toFixed(2) + ' 0 0 ' + drawH.toFixed(2) + ' ' +
        drawX.toFixed(2) + ' ' + drawY.toFixed(2) + ' cm ' + imgName + ' Do Q';
      startObj(contentObjNum);
      pushStr('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream\nendobj\n');

      startObj(imgObjNum);
      pushStr(
        '<< /Type /XObject /Subtype /Image /Width ' + imgW +
          ' /Height ' + imgH +
          ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
          imgBytes.length + ' >>\nstream\n'
      );
      pushBytes(imgBytes);
      pushStr('\nendstream\nendobj\n');
    }

    const totalObjs = 3 + pages.length * 3;
    const xrefOffset = length;
    pushStr('xref\n0 ' + totalObjs + '\n0000000000 65535 f \n');
    for (let i = 1; i < totalObjs; i++) {
      pushStr(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
    }
    pushStr('trailer\n<< /Size ' + totalObjs + ' /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF');

    return new Blob(parts, { type: 'application/pdf' });
  }

  /**
   * Minimal zero-dependency single-page JPEG-to-A4-PDF 1.4 encoder.
   */
  function buildPdfFromJpeg(jpegDataUrl, imgW, imgH) {
    return buildPdfFromJpegs([{ jpegDataUrl, width: imgW, height: imgH }]);
  }

  global.CVCore = {
    orderQuadCorners,
    detectDocument,
    estimateOutputSize,
    computeHomography,
    invertMatrix3,
    projectPoint,
    computeReprojectionErrors,
    warpPerspective,
    enhanceImage,
    buildPdfFromJpeg,
    buildPdfFromJpegs,
  };
})(window);
