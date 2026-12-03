(() => {
  'use strict';

  function normPair(i, j, n) {
    i = ((i % n) + n) % n;
    j = ((j % n) + n) % n;
    return i === j ? null : i < j ? [i, j] : [j, i];
  }

  function generatrixChords(g, n) {
    const pairs = new Map();
    for (let i = Math.ceil(g.u); i <= Math.floor(g.v); i++) {
      const pair = normPair(i, g.k * i + Math.round(g.b), n);
      if (pair) pairs.set(pair[0] * n + pair[1], pair);
      if (i >= Math.ceil(g.u) + n - 1) break;
    }
    return [...pairs.values()];
  }

  function chordDistance(i, j, g, n, {seam = true} = {}) {
    const pair = normPair(i, j, n);
    if (!pair) return Infinity;
    // 附录 A.1 接缝：(i, n) 接 (0, i)，即下标取模 n + 两端交换。
    // 正交坐标 t=(x+k(y-b))/2, s=y-kx-b；距离平方=2*端点超长²+s²/2。
    const {k, b, u, v} = g;
    let best = Infinity;
    for (let order = 0; order < (seam ? 2 : 1); order++) {
      const x = pair[order], y = pair[1 - order];
      const t = (x + k * (y - b)) / 2, s = y - k * x - b;
      // 18 个抬升按 m=q-k*p 分组。同组法向距离一样，只需最近的切向抬升。
      const limit = seam ? 1 : 0;
      for (let m = -2 * limit; m <= 2 * limit; m++) {
        const perpendicular = (s + m * n) ** 2 / 2;
        if (perpendicular >= best) continue;
        const base = t + k * m * n / 2;
        const shift = Math.max(-limit, -limit - k*m,
          Math.min(limit, limit - k*m, Math.round(((u + v) / 2 - base) / n)));
        const along = Math.max(0, u - (base + shift*n), (base + shift*n) - v);
        best = Math.min(best, perpendicular + 2 * along * along);
      }
    }
    return Math.sqrt(best);
  }

  function houghOnCircle(i, j, n) {
    return {phi: Math.PI * (i + j) / n, rho: Math.cos(Math.PI * (j - i) / n)};
  }

  const api = {normPair, generatrixChords, chordDistance, houghOnCircle};
  globalThis.ChordSpace = api;
  if (typeof module !== 'undefined') module.exports = api;
})();

