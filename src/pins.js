(() => {
  'use strict';

  function maskFromImage({w, h, data}, {threshold = 0.12} = {}) {
    const size = w*h, work = new Uint8Array(size), queue = new Int32Array(size);
    for (let i = 0; i < size; i++) {
      const p = 3*i;
      work[i] = (1-data[p])**2 + (1-data[p+1])**2 + (1-data[p+2])**2 > threshold**2;
    }
    function flood(start, from, to) {
      let head = 0, tail = 1;
      queue[0] = start;
      work[start] = to;
      function visit(i) {
        if (work[i] === from) { work[i] = to; queue[tail++] = i; }
      }
      while (head < tail) {
        const i = queue[head++], x = i % w;
        if (x) visit(i-1);
        if (x+1 < w) visit(i+1);
        if (i >= w) visit(i-w);
        if (i+w < size) visit(i+w);
      }
      return tail;
    }
    let largest = 0, seed = -1;
    for (let i = 0; i < size; i++) {
      if (work[i] !== 1) continue;
      const length = flood(i, 1, 2);
      if (length > largest) { largest = length; seed = i; }
    }
    if (seed < 0) return work;
    flood(seed, 2, 3);
    for (let i = 0; i < size; i++) work[i] = Number(work[i] === 3);
    for (let i = 0; i < size; i++) {
      if (!work[i] && (i < w || i >= size-w || i%w === 0 || i%w === w-1))
        flood(i, 0, 2);
    }
    for (let i = 0; i < size; i++) work[i] = Number(work[i] !== 2);
    return work;
  }

  function traceBoundary(mask, w, h) {
    const start = mask.indexOf(1);
    if (start < 0) return [];
    const dx = [1,1,0,-1,-1,-1,0,1], dy = [0,1,1,1,0,-1,-1,-1];
    const points = [];
    let x = start % w, y = Math.floor(start / w), back = 4, second = -1;
    for (let step = 0; step <= 8*w*h; step++) {
      let dir = back, found = false;
      for (let scan = 0; scan < 8; scan++) {
        dir = (dir+1) % 8;
        const nx = x+dx[dir], ny = y+dy[dir];
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && mask[ny*w+nx]) {
          found = true; break;
        }
      }
      const nx = x+dx[dir], ny = y+dy[dir], next = ny*w+nx;
      if (step && x === start%w && y === Math.floor(start/w) && next === second) break;
      points.push({x,y});
      if (!found) break;
      if (!step) second = next;
      const prev = (dir+7)%8;
      back = dx.findIndex((d,i) => d === dx[prev]-dx[dir] && dy[i] === dy[prev]-dy[dir]);
      x = nx; y = ny;
    }
    // 论文采用分段三次贝塞尔。这里用循环五点二项滤波平滑像素中心折线。
    const length = points.length;
    const smooth = points.map((point, i) => {
      let sx = 0, sy = 0;
      [1,4,6,4,1].forEach((weight,j) => {
        const p = points[(i+j-2+2*length)%length];
        sx += weight*p.x; sy += weight*p.y;
      });
      return {x:sx/16, y:sy/16};
    });
    return [...smooth, {...smooth[0]}];
  }

  function spacingForBudget(B, w, h) {
    // 附录 B 的反平方根律。B=512 实测（针数/候选数）：
    // butterfly 112/3449，tent 94/3546，heart 93/3043。
    return 0.47 * Math.hypot(w,h) / Math.sqrt(B);
  }

  function placePins(boundary, spacing) {
    if (!boundary.length) return [];
    const lengths = [0];
    for (let i = 1; i < boundary.length; i++) {
      const a = boundary[i-1], b = boundary[i];
      lengths.push(lengths[i-1] + Math.hypot(a.x-b.x,a.y-b.y));
    }
    const total = lengths[lengths.length-1];
    if (!total) return [boundary[0]];
    const count = Math.max(3,Math.round(total/spacing)), pins = [];
    let j = 1;
    for (let i = 0; i < count; i++) {
      const s = total*i/count;
      while (j+1 < lengths.length && (lengths[j] <= s)) j++;
      const t = (s-lengths[j-1])/(lengths[j]-lengths[j-1]);
      const a = boundary[j-1], b = boundary[j];
      pins.push({x:a.x+t*(b.x-a.x), y:a.y+t*(b.y-a.y)});
    }
    return pins;
  }

  function circlePins(n, cx, cy, R) {
    return Array.from({length:n}, (_,i) => ({
      x:cx+R*Math.cos(2*Math.PI*i/n), y:cy+R*Math.sin(2*Math.PI*i/n)
    }));
  }

  function candidateChords(pins, mask, w, h) {
    const pairs = [];
    for (let i = 0; i < pins.length; i++) {
      for (let j = i+1; j < pins.length; j++) {
        const a = pins[i], b = pins[j], dx = b.x-a.x, dy = b.y-a.y;
        const steps = Math.ceil(Math.hypot(dx,dy));
        // 两端各容忍一像素边缘量化误差，其余样本间距不超过一像素。
        let inside = true;
        for (let s = 1; s < steps; s++) {
          const x = Math.round(a.x+dx*s/steps), y = Math.round(a.y+dy*s/steps);
          if (x < 0 || y < 0 || x >= w || y >= h || !mask[y*w+x]) { inside = false; break; }
        }
        if (inside) pairs.push(i,j);
      }
    }
    return Int32Array.from(pairs);
  }

  const api = {maskFromImage, traceBoundary, spacingForBudget, placePins, circlePins, candidateChords};
  globalThis.Pins = api;
  if (typeof module !== 'undefined') module.exports = api;
})();

