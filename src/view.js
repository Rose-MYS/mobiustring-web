// V 画面：只负责把结果画到 <canvas> 上，不做任何优化计算。
// 接口见架构说明第 4 节：drawImage / drawStringArt / drawIndexPlane / drawCircleChords / drawBars。
(() => {
  'use strict';

  const INK = '#1f2933', MUTED = '#7b8794', GRID = '#e4e7eb', SEAM = '#2f9e44';
  const css = c => `rgb(${Math.round(255 * c[0])},${Math.round(255 * c[1])},${Math.round(255 * c[2])})`;

  function clear(ctx, fill = '#fff') {
    const {width, height} = ctx.canvas;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = fill; ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // 图像 {w, h, data: Float32Array RGB [0,1]} → 铺满画布（像素放大不平滑）。
  function drawImage(ctx, img) {
    const tmp = document.createElement('canvas');
    tmp.width = img.w; tmp.height = img.h;
    const t = tmp.getContext('2d'), out = t.createImageData(img.w, img.h);
    for (let p = 0; p < img.w * img.h; p++) {
      for (let c = 0; c < 3; c++) out.data[4 * p + c] = Math.round(255 * Math.min(1, Math.max(0, img.data[3 * p + c])));
      out.data[4 * p + 3] = 255;
    }
    t.putImageData(out, 0, 0);
    clear(ctx);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, ctx.canvas.width, ctx.canvas.height);
  }

  // 最终弦线画：白底，按层（第 0 层最里）用细线画出选中的弦，钉子画成小点。
  function drawStringArt(ctx, result, opts = {}) {
    const {width} = ctx.canvas, scale = width / (result.image ? result.image.w : 256);
    clear(ctx);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(0.6, 0.75 * scale);
    ctx.globalAlpha = opts.alpha == null ? 0.72 : opts.alpha;
    for (const layer of result.layers) {
      ctx.strokeStyle = css(layer.color);
      ctx.beginPath();
      for (const [i, j] of layer.chords) {
        const a = result.pins[i], b = result.pins[j];
        ctx.moveTo(a.x * scale, a.y * scale); ctx.lineTo(b.x * scale, b.y * scale);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (opts.pins !== false) {
      ctx.fillStyle = '#495057';
      const r = Math.max(0.8, 0.9 * scale);
      for (const p of result.pins) { ctx.beginPath(); ctx.arc(p.x * scale, p.y * scale, r, 0, 2 * Math.PI); ctx.fill(); }
    }
    ctx.restore();
  }

  // 三角形针号图：0 ≤ i < j < n，横轴 i，纵轴 j（向上）。上边 (i, n) 与左边 (0, i) 是同一批弦（接缝）。
  // generatrices: [{k, b, u, v, color?}]；opts.chords: [{pair:[lo,hi], color, wrapped}] 已算好的弦点。
  function planeGeometry(ctx) {
    const {width, height} = ctx.canvas, pad = 42;
    const size = Math.min(width, height) - 2 * pad;
    return {x0: pad, y0: height - pad, size};
  }
  function drawIndexPlane(ctx, n, generatrices, opts = {}) {
    const {x0, y0, size} = planeGeometry(ctx);
    const P = (i, j) => [x0 + i / n * size, y0 - j / n * size];
    clear(ctx);
    ctx.save();
    // 三角形区域
    ctx.beginPath();
    let p = P(0, 0); ctx.moveTo(...p); p = P(0, n); ctx.lineTo(...p); p = P(n, n); ctx.lineTo(...p); ctx.closePath();
    ctx.fillStyle = '#f8f9fa'; ctx.fill();
    // 网格
    ctx.strokeStyle = GRID; ctx.lineWidth = 1;
    const step = n <= 40 ? 4 : 8;
    for (let t = step; t < n; t += step) {
      ctx.beginPath(); ctx.moveTo(...P(0, t)); ctx.lineTo(...P(t, t)); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(...P(t, t)); ctx.lineTo(...P(t, n)); ctx.stroke();
    }
    // 对角线（零长度弦）
    ctx.setLineDash([4, 4]); ctx.strokeStyle = '#adb5bd';
    ctx.beginPath(); ctx.moveTo(...P(0, 0)); ctx.lineTo(...P(n, n)); ctx.stroke();
    ctx.setLineDash([]);
    // 接缝：上边和左边，同色加箭头表示粘在一起
    ctx.strokeStyle = SEAM; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(...P(0, n)); ctx.lineTo(...P(n, n)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(...P(0, 0)); ctx.lineTo(...P(0, n)); ctx.stroke();
    arrow(ctx, P(n * 0.45, n), P(n * 0.55, n), SEAM);
    arrow(ctx, P(0, n * 0.45), P(0, n * 0.55), SEAM);
    // 坐标轴文字
    ctx.fillStyle = MUTED; ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.fillText('i', x0 + size / 2, y0 + 26);
    ctx.fillText('j', x0 - 24, y0 - size / 2);
    ctx.fillText('0', x0 - 10, y0 + 14); ctx.fillText(String(n), x0 + size, y0 + 14);
    ctx.textAlign = 'right'; ctx.fillText(String(n), x0 - 6, y0 - size + 4);
    // 母线本身（抬升坐标里的线段，画出落在 [0,n]² 内的部分）
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, y0 - size, size, size); ctx.clip();
    for (const g of generatrices) {
      ctx.strokeStyle = g.color || INK; ctx.lineWidth = 2; ctx.globalAlpha = 0.35;
      ctx.beginPath(); ctx.moveTo(...P(g.u, g.k * g.u + g.b)); ctx.lineTo(...P(g.v, g.k * g.v + g.b)); ctx.stroke();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    // 弦点（规范化后落在三角形里）；跨过接缝接回来的点画成空心圈
    for (const c of opts.chords || []) {
      const [x, y] = P(c.pair[0], c.pair[1]);
      ctx.beginPath(); ctx.arc(x, y, c.wrapped ? 4 : 3.2, 0, 2 * Math.PI);
      if (c.wrapped) { ctx.strokeStyle = c.color; ctx.lineWidth = 2; ctx.stroke(); }
      else { ctx.fillStyle = c.color; ctx.fill(); }
    }
    ctx.restore();
  }
  // 画布坐标 → 针号坐标（给交互用，不属于接口，挂在同一对象上便于 ui.js 复用几何）
  function planeToIndex(ctx, n, x, y) {
    const {x0, y0, size} = planeGeometry(ctx);
    return {i: (x - x0) / size * n, j: (y0 - y) / size * n};
  }

  function arrow(ctx, a, b, color) {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    ctx.save(); ctx.fillStyle = color; ctx.translate(b[0], b[1]); ctx.rotate(ang);
    ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-5, -5); ctx.lineTo(-5, 5); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // 圆上 n 根均匀针和若干组弦。chordsByColor: [{color, chords: [[i, j], …]}]
  // opts.circles: [{r（相对半径）, color}] 画虚线同心圆（斜率 +1 母线的切圆）。
  function drawCircleChords(ctx, n, chordsByColor, opts = {}) {
    const {width, height} = ctx.canvas, cx = width / 2, cy = height / 2, R = Math.min(width, height) / 2 - 24;
    const pin = k => { const a = 2 * Math.PI * k / n - Math.PI / 2; return [cx + R * Math.cos(a), cy + R * Math.sin(a)]; };
    clear(ctx);
    ctx.save();
    ctx.strokeStyle = GRID; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 2 * Math.PI); ctx.stroke();
    for (const c of opts.circles || []) {
      ctx.setLineDash([4, 5]); ctx.strokeStyle = c.color; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(cx, cy, Math.abs(c.r) * R, 0, 2 * Math.PI); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const group of chordsByColor) {
      ctx.strokeStyle = group.color; ctx.lineWidth = 1.4; ctx.globalAlpha = 0.85;
      ctx.beginPath();
      for (const [i, j] of group.chords) { ctx.moveTo(...pin(i)); ctx.lineTo(...pin(j)); }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#343a40'; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'center';
    for (let k = 0; k < n; k++) {
      const [x, y] = pin(k);
      ctx.beginPath(); ctx.arc(x, y, 2.6, 0, 2 * Math.PI); ctx.fill();
      if (k % (n <= 40 ? 4 : 8) === 0) {
        const a = 2 * Math.PI * k / n - Math.PI / 2;
        ctx.fillStyle = MUTED; ctx.fillText(String(k), cx + (R + 13) * Math.cos(a), cy + (R + 13) * Math.sin(a) + 3);
        ctx.fillStyle = '#343a40';
      }
    }
    ctx.restore();
  }

  // 横向柱状图。items: [{label, value, max?, color?, text?}]，value 在 [0, max]。
  function drawBars(ctx, items, opts = {}) {
    const {width, height} = ctx.canvas, left = opts.left || 150, right = 56, top = 10;
    const rowH = Math.min(30, (height - top - 10) / Math.max(1, items.length));
    const max = opts.max || Math.max(...items.map(d => d.value), 1e-9);
    clear(ctx);
    ctx.save();
    ctx.font = '12px system-ui, sans-serif'; ctx.textBaseline = 'middle';
    items.forEach((d, k) => {
      const y = top + k * rowH, w = (width - left - right) * Math.max(0, d.value) / max;
      ctx.fillStyle = INK; ctx.textAlign = 'right'; ctx.fillText(d.label, left - 8, y + rowH / 2);
      ctx.fillStyle = d.color || '#1971c2'; ctx.fillRect(left, y + 5, w, rowH - 10);
      ctx.fillStyle = INK; ctx.textAlign = 'left';
      ctx.fillText(d.text != null ? d.text : d.value.toFixed(3), left + w + 6, y + rowH / 2);
    });
    ctx.restore();
  }

  const api = {drawImage, drawStringArt, drawIndexPlane, drawCircleChords, drawBars, planeToIndex};
  globalThis.StringView = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
