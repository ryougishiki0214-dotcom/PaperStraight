/**
 * samples.js
 * Procedurally renders realistic perspective-skewed engineering test photos
 * using real projective homography warping + uneven lighting/shadows.
 */
(function (global) {
  'use strict';

  function createDocCanvas(w, h, drawFn) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    drawFn(ctx, w, h);
    return c;
  }

  function renderSampleReport() {
    return createDocCanvas(620, 876, (ctx, w, h) => {
      ctx.fillStyle = '#fbfaf6';
      ctx.fillRect(0, 0, w, h);

      // Subtle paper border
      ctx.strokeStyle = '#d6d3c8';
      ctx.lineWidth = 2;
      ctx.strokeRect(24, 24, w - 48, h - 48);

      // Header bar
      ctx.fillStyle = '#1e3a8a';
      ctx.fillRect(46, 48, w - 92, 6);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 28px "Microsoft YaHei", "Segoe UI", sans-serif';
      ctx.fillText('计算机视觉实验报告', 46, 98);
      ctx.fillStyle = '#475569';
      ctx.font = '15px "Microsoft YaHei", "Segoe UI", sans-serif';
      ctx.fillText('实验三：基于单应性矩阵（Homography）的文档透视矫正', 46, 128);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(46, 146);
      ctx.lineTo(w - 46, 146);
      ctx.stroke();

      // Metadata grid
      ctx.font = '14px "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#334155';
      ctx.fillText('学院：电子信息与自动化工程学院', 46, 176);
      ctx.fillText('日期：2026-12-30', 380, 176);
      ctx.fillText('算法：Sobel + Otsu + DLT + Bilinear', 46, 202);
      ctx.fillText('编号：CV-2026-03', 380, 202);

      // Section 1
      ctx.fillStyle = '#1e3a8a';
      ctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
      ctx.fillText('1. 射影变换数学模型', 46, 250);
      ctx.fillStyle = '#1e293b';
      ctx.font = '14.5px "Microsoft YaHei", sans-serif';
      const lines1 = [
        '设原图平面角点为 p = (x, y, 1)^T，目标矩形平面对应点为',
        'q = (u, v, 1)^T。两平面之间满足 3×3 单应性矩阵 H 映射：',
      ];
      lines1.forEach((l, i) => ctx.fillText(l, 46, 282 + i * 24));

      // Formula box
      ctx.fillStyle = '#eef2ff';
      ctx.fillRect(62, 336, w - 124, 58);
      ctx.strokeStyle = '#93c5fd';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(62, 336, w - 124, 58);
      ctx.fillStyle = '#1e3a8a';
      ctx.font = 'bold 20px Consolas, "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('s · [x, y, 1]ᵀ = H · [u, v, 1]ᵀ', w / 2, 372);
      ctx.textAlign = 'left';

      ctx.fillStyle = '#1e293b';
      ctx.font = '14.5px "Microsoft YaHei", sans-serif';
      const lines2 = [
        '在固定 h33 = 1 后，H 包含 8 个自由度。每组匹配点可提供',
        '2 个线性方程，因此只需 4 组不共线角点即可通过直接线性',
        '变换（DLT）构建 8×8 线性方程组求解唯一解。',
      ];
      lines2.forEach((l, i) => ctx.fillText(l, 46, 428 + i * 25));

      // Diagram illustrating warp
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(46, 514, w - 92, 168);
      ctx.strokeStyle = '#cbd5e1';
      ctx.strokeRect(46, 514, w - 92, 168);

      // Left skewed quad
      ctx.strokeStyle = '#1d4ed8';
      ctx.fillStyle = 'rgba(29, 78, 216, 0.12)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(118, 548);
      ctx.lineTo(234, 534);
      ctx.lineTo(256, 652);
      ctx.lineTo(94, 636);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Arrow
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(286, 594);
      ctx.lineTo(352, 594);
      ctx.lineTo(342, 586);
      ctx.moveTo(352, 594);
      ctx.lineTo(342, 602);
      ctx.stroke();
      ctx.fillStyle = '#1e3a8a';
      ctx.font = 'bold 14px Consolas, monospace';
      ctx.fillText('H⁻¹', 306, 580);

      // Right rectified rect
      ctx.strokeStyle = '#059669';
      ctx.fillStyle = 'rgba(5, 150, 105, 0.12)';
      ctx.lineWidth = 2.5;
      ctx.fillRect(388, 542, 134, 106);
      ctx.strokeRect(388, 542, 134, 106);
      ctx.fillStyle = '#334155';
      ctx.font = '13px "Microsoft YaHei", sans-serif';
      ctx.fillText('倾斜拍照输入', 132, 672);
      ctx.fillText('正视矫正输出', 416, 672);

      // Section 2
      ctx.fillStyle = '#1e3a8a';
      ctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
      ctx.fillText('2. 反向映射与双线性插值', 46, 720);
      ctx.fillStyle = '#1e293b';
      ctx.font = '14px "Microsoft YaHei", sans-serif';
      const lines3 = [
        '• 若直接采用前向映射，输出图像会产生未填充空洞。',
        '• 反向映射遍历目标像素 (u, v)，通过 H 计算原图浮点坐标。',
        '• 双线性插值加权周边 4 邻域像素，有效抑制斜边锯齿。',
      ];
      lines3.forEach((l, i) => ctx.fillText(l, 46, 752 + i * 26));

      ctx.fillStyle = '#64748b';
      ctx.font = '12px Consolas, monospace';
      ctx.fillText('Page 1 / 1  ·  Test Sample: A4 Engineering Report', 46, 836);
    });
  }

  function renderSampleBoard() {
    return createDocCanvas(960, 540, (ctx, w, h) => {
      // Chalkboard dark green slate
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#1f4536');
      grad.addColorStop(0.5, '#193b2e');
      grad.addColorStop(1, '#153126');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Subtle chalk dust smudge
      for (let i = 0; i < 6; i++) {
        const rg = ctx.createRadialGradient(
          180 + i * 130, 180 + (i % 2) * 140, 20,
          180 + i * 130, 180 + (i % 2) * 140, 180
        );
        rg.addColorStop(0, 'rgba(255,255,255,0.035)');
        rg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = rg;
        ctx.fillRect(0, 0, w, h);
      }

      // Outer wooden frame
      ctx.strokeStyle = '#9c6b43';
      ctx.lineWidth = 18;
      ctx.strokeRect(9, 9, w - 18, h - 18);

      // Chalk text
      ctx.fillStyle = '#f1f5f0';
      ctx.font = 'bold 34px "Microsoft YaHei", sans-serif';
      ctx.fillText('§3.2 针孔相机模型与投影变换', 60, 88);

      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(58, 108);
      ctx.lineTo(540, 106);
      ctx.stroke();

      ctx.fillStyle = '#fde68a';
      ctx.font = '26px Consolas, monospace';
      ctx.fillText('u = K [ R | t ] X', 70, 168);

      ctx.fillStyle = '#e2efe7';
      ctx.font = '22px "Microsoft YaHei", sans-serif';
      ctx.fillText('K : 内参矩阵 (fx, fy, cx, cy)', 70, 224);
      ctx.fillText('R, t : 相机外参（旋转 + 平移）', 70, 266);
      ctx.fillText('当场景近似平面 Z=0 时退化为 Homography H', 70, 314);

      ctx.fillStyle = '#93c5fd';
      ctx.font = 'bold 24px Consolas, monospace';
      ctx.fillText('H = s · K [ r1  r2  t ]', 70, 374);

      // Simple pinhole diagram on right
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 3;
      // Optical axis
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(585, 290);
      ctx.lineTo(890, 290);
      ctx.stroke();
      ctx.setLineDash([]);
      // Image plane
      ctx.beginPath();
      ctx.moveTo(680, 165);
      ctx.lineTo(680, 415);
      ctx.stroke();
      // Rays
      ctx.strokeStyle = '#fca5a5';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(605, 290);
      ctx.lineTo(855, 175);
      ctx.moveTo(605, 290);
      ctx.lineTo(855, 405);
      ctx.stroke();
      // Points
      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.arc(605, 290, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '20px Consolas, monospace';
      ctx.fillText('O (光心)', 568, 326);
      ctx.fillText('成像面', 648, 446);
      ctx.fillText('空间平面 π', 790, 152);

      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.font = '18px "Microsoft YaHei", sans-serif';
      ctx.fillText('作业提示：拍摄后可切换「原彩」或「去阴影增白」对比效果', 68, 474);
    });
  }

  function renderSampleCard() {
    return createDocCanvas(856, 540, (ctx, w, h) => {
      // Crisp white card with blue accent
      ctx.fillStyle = '#fdfefe';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = '#0f3b8c';
      ctx.fillRect(0, 0, w, 124);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(0, 124, w, 10);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 34px "Microsoft YaHei", sans-serif';
      ctx.fillText('实验室通行与工程卡', 46, 70);
      ctx.font = '18px Consolas, monospace';
      ctx.fillStyle = '#bfdbfe';
      ctx.fillText('COMPUTER VISION LAB · ACCESS PASS', 46, 104);

      // Avatar placeholder graphic
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(52, 186, 188, 232);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 2;
      ctx.strokeRect(52, 186, 188, 232);
      ctx.fillStyle = '#64748b';
      ctx.beginPath();
      ctx.arc(146, 268, 42, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(146, 386, 68, Math.PI, 0);
      ctx.fill();

      // Fields
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 30px "Microsoft YaHei", sans-serif';
      ctx.fillText('林工（示例姓名）', 284, 224);
      ctx.fillStyle = '#334155';
      ctx.font = '22px "Microsoft YaHei", sans-serif';
      ctx.fillText('方向：计算机视觉与机器人感知', 284, 276);
      ctx.fillText('编号：2026-EE-0418', 284, 320);
      ctx.fillText('权限：视觉算法台 / 光学暗室', 284, 364);
      ctx.fillStyle = '#0284c7';
      ctx.font = 'bold 18px Consolas, monospace';
      ctx.fillText('ASPECT RATIO: 85.6 × 54.0 mm', 284, 412);

      // Simulated barcode
      ctx.fillStyle = '#0f172a';
      let bx = 52;
      for (let i = 0; i < 42; i++) {
        const bw = (i * 7 + 3) % 5 === 0 ? 6 : (i * 3) % 2 === 0 ? 3 : 2;
        if (i % 2 === 0) ctx.fillRect(bx, 460, bw, 44);
        bx += bw + 4;
      }
      ctx.font = '16px Consolas, monospace';
      ctx.fillStyle = '#475569';
      ctx.fillText('CVLAB-2026-0418-OK', 580, 488);
    });
  }

  /**
   * Projects flat document canvas onto a realistic background canvas using exact homography.
   */
  function compositeSkewedScene(docCanvas, opts) {
    const { outW, outH, bgType, corners, shadowDir } = opts;
    const scene = document.createElement('canvas');
    scene.width = outW;
    scene.height = outH;
    const ctx = scene.getContext('2d');

    // Background surface
    if (bgType === 'wood') {
      const g = ctx.createLinearGradient(0, 0, outW, outH);
      g.addColorStop(0, '#5a4332');
      g.addColorStop(0.5, '#4b3728');
      g.addColorStop(1, '#3b2b1e');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, outW, outH);
      // Wood grain lines
      ctx.strokeStyle = 'rgba(255, 220, 180, 0.045)';
      for (let y = 0; y < outH; y += 7) {
        ctx.lineWidth = (y % 21 === 0) ? 3 : 1.2;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(outW * 0.3, y + Math.sin(y * 0.04) * 9, outW * 0.7, y - Math.cos(y * 0.03) * 8, outW, y + 3);
        ctx.stroke();
      }
    } else if (bgType === 'wall') {
      const g = ctx.createLinearGradient(0, 0, 0, outH);
      g.addColorStop(0, '#dfe3e8');
      g.addColorStop(1, '#c5ccd4');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, outW, outH);
    } else {
      const g = ctx.createLinearGradient(0, 0, outW, outH);
      g.addColorStop(0, '#334155');
      g.addColorStop(1, '#1e293b');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, outW, outH);
      // Desk mat grid lines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      for (let x = 0; x < outW; x += 36) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, outH); ctx.stroke();
      }
      for (let y = 0; y < outH; y += 36) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(outW, y); ctx.stroke();
      }
    }

    // Drop shadow behind quad
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.beginPath();
    ctx.moveTo(corners[0].x + 12, corners[0].y + 16);
    for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x + 12, corners[i].y + 16);
    ctx.closePath();
    ctx.filter = 'blur(12px)';
    ctx.fill();
    ctx.restore();

    // Exact projective warp from docCanvas onto scene
    const dw = docCanvas.width;
    const dh = docCanvas.height;
    const docData = docCanvas.getContext('2d').getImageData(0, 0, dw, dh);
    const sceneData = ctx.getImageData(0, 0, outW, outH);

    const docCorners = [
      { x: 0, y: 0 },
      { x: dw - 1, y: 0 },
      { x: dw - 1, y: dh - 1 },
      { x: 0, y: dh - 1 },
    ];
    // H maps scene (x,y) -> doc (u,v)
    const H = global.CVCore.computeHomography(corners, docCorners);
    const src = docData.data;
    const dst = sceneData.data;

    // Bounding box
    let minX = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x))) - 1);
    let maxX = Math.min(outW - 1, Math.ceil(Math.max(...corners.map((p) => p.x))) + 1);
    let minY = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y))) - 1);
    let maxY = Math.min(outH - 1, Math.ceil(Math.max(...corners.map((p) => p.y))) + 1);

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const wv = H[6] * x + H[7] * y + H[8];
        const sx = (H[0] * x + H[1] * y + H[2]) / wv;
        const sy = (H[3] * x + H[4] * y + H[5]) / wv;
        if (sx >= 0 && sx <= dw - 1 && sy >= 0 && sy <= dh - 1) {
          const x0 = sx | 0;
          const y0 = sy | 0;
          const x1 = Math.min(dw - 1, x0 + 1);
          const y1 = Math.min(dh - 1, y0 + 1);
          const fx = sx - x0;
          const fy = sy - y0;
          const w00 = (1 - fx) * (1 - fy);
          const w10 = fx * (1 - fy);
          const w01 = (1 - fx) * fy;
          const w11 = fx * fy;
          const p00 = (y0 * dw + x0) * 4;
          const p10 = (y0 * dw + x1) * 4;
          const p01 = (y1 * dw + x0) * 4;
          const p11 = (y1 * dw + x1) * 4;
          const dp = (y * outW + x) * 4;

          // Simulate realistic uneven desk lighting / shadow gradient
          let light = 1.0;
          if (shadowDir === 'diag') {
            const t = (x / outW) * 0.65 + (y / outH) * 0.35;
            light = 1.02 - 0.34 * Math.pow(Math.max(0, t - 0.25), 1.3);
          } else if (shadowDir === 'right') {
            light = 1.04 - 0.28 * (x / outW);
          } else {
            light = 1.02 - 0.22 * (1 - y / outH);
          }

          dst[dp] = Math.min(255, (src[p00] * w00 + src[p10] * w10 + src[p01] * w01 + src[p11] * w11) * light);
          dst[dp + 1] = Math.min(255, (src[p00 + 1] * w00 + src[p10 + 1] * w10 + src[p01 + 1] * w01 + src[p11 + 1] * w11) * light);
          dst[dp + 2] = Math.min(255, (src[p00 + 2] * w00 + src[p10 + 2] * w10 + src[p01 + 2] * w01 + src[p11 + 2] * w11) * light);
          dst[dp + 3] = 255;
        }
      }
    }
    ctx.putImageData(sceneData, 0, 0);
    return scene;
  }

  function generateSample(name) {
    if (name === 'board') {
      const doc = renderSampleBoard();
      return compositeSkewedScene(doc, {
        outW: 960,
        outH: 720,
        bgType: 'wall',
        shadowDir: 'right',
        corners: [
          { x: 105, y: 122 },
          { x: 878, y: 186 },
          { x: 822, y: 604 },
          { x: 138, y: 562 },
        ],
      });
    }
    if (name === 'card') {
      const doc = renderSampleCard();
      return compositeSkewedScene(doc, {
        outW: 920,
        outH: 690,
        bgType: 'mat',
        shadowDir: 'top',
        corners: [
          { x: 204, y: 168 },
          { x: 758, y: 126 },
          { x: 804, y: 504 },
          { x: 128, y: 536 },
        ],
      });
    }
    // default: report
    const doc = renderSampleReport();
    return compositeSkewedScene(doc, {
      outW: 900,
      outH: 960,
      bgType: 'wood',
      shadowDir: 'diag',
      corners: [
        { x: 212, y: 104 },
        { x: 716, y: 144 },
        { x: 778, y: 868 },
        { x: 132, y: 816 },
      ],
    });
  }

  global.CVSamples = { generateSample };
})(window);
