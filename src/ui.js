// U 交互：页签、讲解页的母线拖动、生成页的运行 / 停止 / 上传、离线结果展示。
// 只调用 C（ChordSpace）、T（StringTargets）、O（StringArt）、V（StringView），不做计算。
(() => {
  'use strict';
  const C = globalThis.ChordSpace, T = globalThis.StringTargets, O = globalThis.StringArt, V = globalThis.StringView;
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);

  // ---------- 页签 ----------
  function showTab(name) {
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.page').forEach(p => p.classList.toggle('active', p.id === name));
  }
  document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));

  // ---------- 讲解页 ----------
  const ORANGE = '#d9480f', BLUE = '#1971c2';
  const ex = {n: 36, k: 1, b: 12, c: 11, len: 18};
  const plane = $('plane').getContext('2d'), circle = $('circle').getContext('2d');

  function generatrix() {
    const half = (ex.len - 1) / 2;
    return {k: ex.k, b: ex.b, u: ex.c - half, v: ex.c + half};
  }
  function syncSliders() {
    $('n').value = ex.n; $('nVal').textContent = ex.n;
    const bMax = ex.k === 1 ? ex.n - 1 : 2 * ex.n - 1;
    $('b').max = bMax; ex.b = Math.min(Math.max(1, Math.round(ex.b)), bMax);
    $('b').value = ex.b; $('bVal').textContent = ex.b;
    $('c').max = ex.n; ex.c = Math.min(Math.max(0, ex.c), ex.n);
    $('c').value = ex.c; $('cVal').textContent = ex.c;
    $('h').max = ex.n; ex.len = Math.min(Math.max(1, ex.len), ex.n);
    $('h').value = ex.len; $('hVal').textContent = ex.len;
    document.querySelectorAll('#slope button').forEach(b => b.classList.toggle('on', +b.dataset.k === ex.k));
  }
  function drawExplain() {
    syncSliders();
    const g = generatrix(), color = ex.k === 1 ? ORANGE : BLUE, n = ex.n;
    const chords = [], seen = new Set();
    let wrapped = 0;
    for (let i = Math.ceil(g.u); i <= Math.floor(g.v); i++) {
      const j = g.k * i + g.b, pair = C.normPair(i, j, n);
      if (!pair) continue;
      const key = pair[0] * n + pair[1];
      if (seen.has(key)) continue;
      seen.add(key);
      // 下标超出 0…n−1、要取模才回到三角形里的弦 = 跨过了莫比乌斯接缝
      const w = i < 0 || i >= n || j < 0 || j >= n;
      if (w) wrapped++;
      chords.push({pair, color, wrapped: w});
    }
    V.drawIndexPlane(plane, n, [{...g, color}], {chords});
    const circles = ex.k === 1 ? [{r: Math.cos(Math.PI * g.b / n), color}] : [];
    V.drawCircleChords(circle, n, [{color, chords: chords.map(c => c.pair)}], {circles});
    const lines = [`这条母线对应 <b>${chords.length}</b> 根弦`];
    if (wrapped) lines.push(`其中 <b>${wrapped}</b> 根跨过了接缝（空心圈）：它们在圆上和其他弦连成一片，没有断开`);
    if (ex.k === 1) {
      const r = Math.abs(Math.cos(Math.PI * g.b / n));
      lines.push(`斜率 +1：每根弦两端都隔 ${g.b} 根钉子，所以都和半径 R·|cos(π·${g.b}/${n})| = ${r.toFixed(3)}R 的同心圆相切（虚线圆，论文附录 A.5）`);
    } else {
      lines.push(`斜率 −1：每根弦的 i + j 都等于 ${g.b}（模 ${n}），方向相同，所以这一族弦互相平行（论文附录 A.5）`);
    }
    $('explainNote').innerHTML = lines.join('。<br>') + '。';
  }
  const PRESETS = {
    tangent: n => ({k: 1, b: Math.round(n / 3), c: Math.round(n / 4), len: Math.round(n / 2)}),
    parallel: n => ({k: -1, b: Math.round(n * 0.9), c: Math.round(n * 0.3), len: Math.round(n * 0.4)}),
    seam: n => ({k: 1, b: Math.round(n / 4), c: Math.round(n * 0.8), len: Math.round(n * 0.6)}),
  };
  function preset(name) { Object.assign(ex, PRESETS[name](ex.n)); drawExplain(); }
  document.querySelectorAll('#slope button').forEach(b => b.addEventListener('click', () => {
    ex.k = +b.dataset.k;
    if (ex.k === -1 && ex.b < ex.n / 2) ex.b += ex.n;
    drawExplain();
  }));
  $('n').addEventListener('input', e => {
    const old = ex.n; ex.n = +e.target.value;
    const s = ex.n / old; ex.b = Math.round(ex.b * s); ex.c = Math.round(ex.c * s * 2) / 2; ex.len = Math.max(1, Math.round(ex.len * s));
    drawExplain();
  });
  $('b').addEventListener('input', e => { ex.b = +e.target.value; drawExplain(); });
  $('c').addEventListener('input', e => { ex.c = +e.target.value; drawExplain(); });
  $('h').addEventListener('input', e => { ex.len = +e.target.value; drawExplain(); });
  document.querySelectorAll('.presets button').forEach(b => b.addEventListener('click', () => preset(b.dataset.preset)));
  // 在针号图上按住拖动：母线中心跟着走，并穿过鼠标所在的点
  function dragTo(ev) {
    const rect = $('plane').getBoundingClientRect();
    const x = (ev.clientX - rect.left) * $('plane').width / rect.width;
    const y = (ev.clientY - rect.top) * $('plane').height / rect.height;
    const {i, j} = V.planeToIndex(plane, ex.n, x, y);
    if (i < -1 || j < -1 || i > ex.n + 1 || j > ex.n + 1) return;
    ex.c = Math.round(Math.min(Math.max(0, i), ex.n) * 2) / 2;
    let b = Math.round(j - ex.k * i);
    if (ex.k === 1) b = Math.min(Math.max(1, b), ex.n - 1);
    else b = Math.min(Math.max(1, b), 2 * ex.n - 1);
    ex.b = b;
    drawExplain();
  }
  let dragging = false;
  $('plane').addEventListener('pointerdown', e => { dragging = true; $('plane').setPointerCapture(e.pointerId); dragTo(e); });
  $('plane').addEventListener('pointermove', e => { if (dragging) dragTo(e); });
  $('plane').addEventListener('pointerup', () => { dragging = false; });

  // ---------- 生成页 ----------
  const NAMES_ZH = {butterfly: '蝴蝶', tent: '帐篷', heart: '爱心'};
  const PHASE_ZH = {init: '放钉子、找候选弦', optimize: '优化', research: '母线重搜', finalize: '收尾', done: '完成'};
  let target = T.makeTarget('butterfly'), targetName = 'butterfly';
  let running = null;
  const results = {};

  function showTarget() { V.drawImage($('targetCanvas').getContext('2d'), target); }
  function blank(id, text) {
    const ctx = $(id).getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.fillStyle = '#adb5bd'; ctx.font = '20px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(text, ctx.canvas.width / 2, ctx.canvas.height / 2);
  }
  function resetResults() {
    delete results.mobius; delete results.greedy;
    blank('artA', '点「生成（我们的方法）」'); blank('artB', '点「生成（贪心法）」');
    $('capA').textContent = '我们的方法'; $('capB').textContent = '贪心法';
    $('metrics').innerHTML = '';
  }
  $('target').addEventListener('change', e => {
    if (e.target.value === 'upload') { $('file').click(); return; }
    targetName = e.target.value; target = T.makeTarget(targetName); showTarget(); resetResults();
  });
  $('file').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) { $('target').value = targetName in NAMES_ZH ? targetName : 'butterfly'; return; }
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas'); cv.width = 256; cv.height = 256;
      const g = cv.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
      const s = Math.min(240 / img.width, 240 / img.height), w = img.width * s, h = img.height * s;
      g.drawImage(img, (256 - w) / 2, (256 - h) / 2, w, h);
      const px = g.getImageData(0, 0, 256, 256).data, data = new Float32Array(256 * 256 * 3);
      for (let p = 0; p < 256 * 256; p++) for (let c = 0; c < 3; c++) data[3 * p + c] = px[4 * p + c] / 255;
      target = {w: 256, h: 256, data}; targetName = 'upload:' + file.name;
      showTarget(); resetResults(); URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(file);
  });

  function ablation() {
    const a = {};
    if ($('offGeneratrix').checked) a.generatrix = false;
    if ($('offSeam').checked) a.seam = false;
    if ($('offResearch').checked) a.research = false;
    if ($('offCount').checked) a.count = false;
    return a;
  }
  function ablationText(a) {
    const zh = {generatrix: '无母线', seam: '无接缝', research: '无重搜', count: '无数量损失'};
    const off = Object.keys(a).map(k => zh[k]);
    return off.length ? '（' + off.join('、') + '）' : '';
  }
  function setRunning(on) {
    $('runMobius').disabled = on; $('runGreedy').disabled = on; $('stop').disabled = !on;
    $('target').disabled = on; $('budget').disabled = on; $('iters').disabled = on;
  }
  function run(method, then) {
    if (running) return;
    const B = +$('budget').value, iters = +$('iters').value, abl = method === 'mobius' ? ablation() : {};
    let job;
    try { job = O.createJob({target, B, method, ablation: abl, seed: 0, iters}); }
    catch (err) { $('status').textContent = '出错：' + err.message; return; }
    const start = performance.now(), label = method === 'mobius' ? '我们的方法' + ablationText(abl) : '贪心法';
    const canvasId = method === 'mobius' ? 'artA' : 'artB';
    blank(canvasId, '计算中…');
    running = {stop: false};
    setRunning(true);
    const tick = () => {
      if (running.stop) { running = null; setRunning(false); $('status').textContent = label + '：已停止'; return; }
      let p;
      try { p = job.step(40); }
      catch (err) { running = null; setRunning(false); $('status').textContent = label + '：出错 ' + err.message; console.error(err); return; }
      const sec = (performance.now() - start) / 1000;
      const frac = p.done ? 1 : p.phase === 'init' ? 0.02 : Math.min(0.99, p.iter / Math.max(1, p.iters));
      $('bar').style.width = (100 * frac).toFixed(1) + '%';
      $('status').textContent = `${label}：${PHASE_ZH[p.phase] || p.phase} ${p.iter}/${p.iters} · ${sec.toFixed(1)} 秒`;
      if (!p.done) { setTimeout(tick, 0); return; }
      const r = job.result();
      results[method] = {r, seconds: sec, label, B};
      V.drawStringArt($(canvasId).getContext('2d'), r);
      $(method === 'mobius' ? 'capA' : 'capB').textContent = `${label} · K = ${r.K} 根 · ${sec.toFixed(1)} 秒`;
      running = null; setRunning(false);
      $('status').textContent = `${label}：完成，用了 ${r.K} 根线（预算 ${B}），${sec.toFixed(1)} 秒`;
      showMetrics();
      if (then) then();
    };
    // setTimeout 而不是 requestAnimationFrame：切到后台标签页时也继续算。
    setTimeout(tick, 0);
  }
  function showMetrics() {
    const rows = ['mobius', 'greedy'].filter(m => results[m]).map(m => results[m]);
    if (!rows.length) { $('metrics').innerHTML = ''; return; }
    $('metrics').innerHTML = '<table><tr><th></th><th>实际根数 K</th><th>SSIM（越高越好）</th><th>颜色误差（越低越好）</th><th>用时</th></tr>' +
      rows.map(x => `<tr><td>${x.label}</td><td>${x.r.K} / ${x.B}</td><td>${x.r.metrics.ssim.toFixed(3)}</td><td>${x.r.metrics.rgbErr.toFixed(3)}</td><td>${x.seconds.toFixed(1)} 秒</td></tr>`).join('') +
      '</table>';
  }
  $('runMobius').addEventListener('click', () => run('mobius'));
  $('runGreedy').addEventListener('click', () => run('greedy'));
  $('stop').addEventListener('click', () => { if (running) running.stop = true; });

  // ---------- 离线结果 ----------
  function offline() {
    const all = globalThis.STRINGART_OFFLINE_RESULTS || [];
    if (!all.length) { $('offline').innerHTML = '<p class="note">还没有离线结果（运行 <code>node tools/run-benchmark.js</code> 生成）。</p>'; return; }
    const abName = a => Object.keys(a || {})[0];
    const zh = {generatrix: '无母线', seam: '无接缝', research: '无重搜', count: '无数量损失'};
    const cell = (x, title) => x ? `<figure class="thumb"><img src="${x.image}" alt="${title}" loading="lazy"><figcaption>${title}<br>K ${x.K} · SSIM ${x.ssim.toFixed(3)} · 误差 ${x.rgbErr.toFixed(3)}</figcaption></figure>` : '<figure class="thumb empty"></figure>';
    let html = '';
    for (const name of T.NAMES) {
      const mine = all.filter(x => x.target === name);
      if (!mine.length) continue;
      html += `<h3>${NAMES_ZH[name]}</h3><div class="thumbs"><figure class="thumb"><img src="data/img/${name}_target.png" alt="目标"><figcaption>目标图</figcaption></figure></div>`;
      html += '<div class="thumbs">';
      for (const B of [128, 256, 512]) {
        const m = mine.find(x => x.B === B && x.method === 'mobius' && !abName(x.ablation));
        const g = mine.find(x => x.B === B && x.method === 'greedy');
        html += `<div class="pair"><div class="pairhead">B = ${B}</div>${cell(m, '我们的方法')}${cell(g, '贪心法')}</div>`;
      }
      html += '</div>';
      const abl = mine.filter(x => abName(x.ablation));
      if (abl.length) {
        html += '<div class="thumbs"><div class="pairhead wide">B = 512 消融</div>' +
          abl.map(x => cell(x, zh[abName(x.ablation)])).join('') + '</div>';
      }
    }
    // 汇总表：每个预算 3 张图的平均
    const avg = (rows, key) => rows.reduce((s, x) => s + x[key], 0) / rows.length;
    let table = '<table><tr><th>预算 B</th><th>方法</th><th>平均 K</th><th>平均 SSIM</th><th>平均颜色误差</th><th>平均用时</th></tr>';
    for (const B of [128, 256, 512]) for (const method of ['mobius', 'greedy']) {
      const rows = all.filter(x => x.B === B && x.method === method && !abName(x.ablation));
      if (!rows.length) continue;
      table += `<tr><td>${B}</td><td>${method === 'mobius' ? '我们的方法' : '贪心法'}</td><td>${avg(rows, 'K').toFixed(0)}</td><td>${avg(rows, 'ssim').toFixed(3)}</td><td>${avg(rows, 'rgbErr').toFixed(3)}</td><td>${avg(rows, 'seconds').toFixed(0)} 秒</td></tr>`;
    }
    table += '</table>';
    $('offline').innerHTML = table + html;
  }

  // ---------- 启动 ----------
  drawExplain();
  showTarget();
  resetResults();
  offline();
  const demo = params.get('demo');
  if (demo === 'explain') preset('seam');
  if (demo === 'generate') {
    showTab('generate');
    $('budget').value = '128'; $('iters').value = '60';
    run('mobius', () => run('greedy'));
  }
})();
