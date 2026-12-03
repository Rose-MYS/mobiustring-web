(() => {
  'use strict';
  const NAMES = ['butterfly', 'tent', 'heart'];
  const white = [255,255,255], ink = [29,24,38];
  function polygon(points,x,y) {
    let odd = false;
    for (let i=0,j=points.length-1; i<points.length; j=i++) {
      const a=points[i], b=points[j];
      if ((a[1]>y) !== (b[1]>y) && x < a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1])) odd=!odd;
    }
    return odd;
  }
  function ellipse(x,y,cx,cy,rx,ry) {
    return ((x-cx)/rx)**2 + ((y-cy)/ry)**2 <= 1;
  }
  const wing = [[0,82],[21,72],[62,46],[100,29],[115,32],[117,53],[109,99],
    [91,128],[78,142],[88,162],[85,187],[67,212],[45,221],[25,212],[5,177],[0,165]];
  const upper = [[6,92],[64,53],[104,37],[109,44],[101,88],[86,120],[66,138],[28,134],[7,144]];
  const lower = [[7,151],[36,141],[68,145],[80,165],[75,187],[58,208],[41,213],[24,197]];
  const orange=[230,96,42], gold=[252,184,67];
  function butterfly(x,y) {
    x=Math.abs(x-128);
    if (ellipse(x,y,0,132,6,49) || ellipse(x,y,0,84,7,8)) return ink;
    if (!polygon(wing,x,y)) return white;
    if (polygon(upper,x,y)) return ellipse(x,y,87,68,10,19) ? gold : orange;
    if (polygon(lower,x,y)) return gold;
    return ink;
  }
  const tentShape = [[9,219],[82,47],[142,26],[248,212],[180,231]];
  const tentFront = [[9,219],[82,47],[180,231]];
  const doorway = [[42,218],[83,106],[133,226]];
  const seam = [[140,34],[143,34],[238,209],[234,209]];
  const blue=[36,105,175], cyan=[84,196,201], navy=[27,36,58];
  function tent(x,y) {
    if (!polygon(tentShape,x,y)) return white;
    if (polygon(doorway,x,y) || polygon(seam,x,y)) return navy;
    return polygon(tentFront,x,y) ? cyan : blue;
  }
  // 心形的参数曲线离散为闭合多边形，用同一奇偶填充规则抗锯齿。
  const heartOutline = Array.from({length:240}, (_,i) => {
    const t=i*2*Math.PI/240;
    return [128+7.1*16*Math.sin(t)**3, 116-6.8*(13*Math.cos(t)-5*Math.cos(2*t)-2*Math.cos(3*t)-Math.cos(4*t))];
  });
  const pink=[244,119,157], rose=[177,53,89];
  function heart(x,y) {
    if (!polygon(heartOutline,x,y)) return white;
    if (ellipse(x,y,55,82,15,35) && !ellipse(x,y,65,89,18,36)) return rose;
    if (y>128 && x>131 && y>304-0.85*x) return rose;
    if (ellipse(x,y,52,104,2.5,3.5)) return ink;
    return pink;
  }
  function makeTarget(name) {
    const paint = {butterfly,tent,heart}[name];
    if (!NAMES.includes(name)) throw new RangeError('Unknown target '+name);
    const w=256,h=256,data=new Float32Array(w*h*3);
    for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
      const p=3*(y*w+x);
      // 2×2 子像素覆盖抗锯齿，共用像素边坐标让蝶翼严格镜像。
      for (const dy of [0.25,0.75]) for (const dx of [0.25,0.75]) {
        const color=paint(x+dx,y+dy);
        for (let c=0;c<3;c++) data[p+c]+=color[c];
      }
      for (let c=0;c<3;c++) data[p+c]/=1020;
    }
    return {w,h,data};
  }
  const api = {NAMES,makeTarget};
  globalThis.StringTargets=api;
  if (typeof module !== 'undefined') module.exports=api;
})();

