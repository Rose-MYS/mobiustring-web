'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const C=require('../src/chord'),P=require('../src/pins'),R=require('../src/render-core');
const O=require('../src/optimize'),M=require('../src/metrics'),T=require('../src/targets');
const target=T.makeTarget('tent');
const short={target,B:64,method:'mobius',seed:0,iters:20};
function test(name,fn) { fn(); console.log(name+' ✓'); }
function near(a,b,tol=1e-9) {assert.ok(Math.abs(a-b)<=tol,`${a} vs ${b} (tol ${tol})`);}
function relative(a,b,tol=1e-3) {near(a,b,tol*Math.max(1e-8,Math.abs(a),Math.abs(b)));}
function run(config,ms=8) {
  const job=O.createJob(config), history=[],phases=new Set();
  let iter=-1;
  do {
    const p=job.step(ms);
    phases.add(p.phase);
    if(p.iter!==iter && p.loss!==null) {history.push(p.loss);iter=p.iter;}
    if(p.done) return {result:job.result(),history,phases};
  } while(true);
}
function small(img,step=4) {
  const w=img.w/step,h=img.h/step,data=new Float32Array(3*w*h);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) for(let c=0;c<3;c++)
    data[3*(y*w+x)+c]=img.data[3*((y*step)*img.w+x*step)+c];
  return {w,h,data};
}
// Load classic scripts exactly as file:// would. Lexical private helpers are
// addressable in this VM for differentiation tests without extending public APIs.
const env=vm.createContext({performance,Float32Array});
for(const file of ['chord','pins','render-core','metrics','targets','optimize'])
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src',file+'.js'),'utf8'),env);
const impl=vm.runInContext('StringArtImplementation',env);
test('01 normPair 取模、交换和退化弦',()=>{
  assert.deepEqual(C.normPair(-1,18,10),[8,9]); assert.deepEqual(C.normPair(11,4,10),[1,4]);
  assert.equal(C.normPair(-1,19,10),null);
});
test('02 莫比乌斯接缝连续，关闭后跳变；与 18 个抬升的穷举一致',()=>{
  const g={k:1,b:6,u:7,v:13}, distances=seam=>Array.from({length:7},(_,x)=>
    C.chordDistance(x+7,x+13,g,16,{seam}));
  assert.ok(distances(true).every(d=>d===0));
  assert.ok(distances(false).some((d,i,a)=>i && Math.abs(d-a[i-1])>5));
  for(const k of [-1,1]) for(let t=0;t<70;t++) {
    const n=13,i=t%6,j=6+t%7,g={k,b:t*0.36-13,u:t/7-4,v:t/7+0.7};
    let best=Infinity;
    for(const [a,b] of [[i,j],[j,i]]) for(const p of [-1,0,1]) for(const q of [-1,0,1]) {
      const x=a+p*n,y=b+q*n, pos=Math.min(g.v,Math.max(g.u,(x+k*(y-g.b))/2));
      best=Math.min(best,Math.hypot(x-pos,y-(k*pos+g.b)));
    }
    near(C.chordDistance(i,j,g,n,{seam:true}),best);
  }
});
const n=37,radius=19,pins=P.circlePins(n,0,0,radius);
test('03 附录 A.5 正斜率弦与同心圆相切',()=>{
  const g={k:1,b:7,u:-10.5,v:60.3}, chords=C.generatrixChords(g,n);
  assert.equal(chords.length,n);
  for(const [i,j] of chords) {
    const a=pins[i],b=pins[j];
    near(Math.abs(a.x*b.y-b.x*a.y)/Math.hypot(a.x-b.x,a.y-b.y),radius*Math.cos(Math.PI*g.b/n));
  }
});
test('04 附录 A.5 负斜率的弦两两平行',()=>{
  const dirs=C.generatrixChords({k:-1,b:11,u:-4,v:42},n).map(([i,j])=>
    [pins[j].x-pins[i].x,pins[j].y-pins[i].y]);
  assert.ok(dirs.length>10);
  for(const a of dirs) for(const b of dirs) near(a[0]*b[1]-a[1]*b[0],0);
});
test('05 Hough 法向与圆上端点一致',()=>{
  for(let i=0;i<n;i+=2) for(let j=i+1;j<n;j+=3) {
    const {phi,rho}=C.houghOnCircle(i,j,n);
    for(const p of [pins[i],pins[j]]) near(p.x*Math.cos(phi)+p.y*Math.sin(phi),radius*rho);
  }
});
test('06 最大四连通块、填洞、圆边界闭合、等弧长放针',()=>{
  const w=90,h=90,data=new Float32Array(w*h*3).fill(1);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const r=Math.hypot(x-45,y-45);
    if((r<34 && r>6) || (x===1 && y===1)) data.fill(0,3*(y*w+x),3*(y*w+x)+3);
  }
  const mask=P.maskFromImage({w,h,data},{threshold:0.1});
  assert.equal(mask[45*w+45],1);assert.equal(mask[w+1],0);
  const boundary=P.traceBoundary(mask,w,h);
  assert.deepEqual(boundary[0],boundary.at(-1)); assert.ok(boundary.length>120 && boundary.length<300);
  const list=P.placePins(boundary,5), ds=list.map((a,i)=>{
    const b=list[(i+1)%list.length];return Math.hypot(a.x-b.x,a.y-b.y);
  });
  const mean=ds.reduce((a,b)=>a+b)/ds.length;
  assert.ok(Math.sqrt(ds.reduce((s,d)=>s+(d-mean)**2,0)/ds.length)/mean<0.10);
});
test('07 L 形掩码排除穿出凹口的弦',()=>{
  const mask=Uint8Array.from({length:400},(_,p)=>p%20<6 || (p/20|0)>13);
  assert.deepEqual(Array.from(P.candidateChords([{x:2,y:1},{x:17,y:17},{x:2,y:17}],mask,20,20)),[0,2,1,2]);
});
const opts={sigma:0.85,density:0.9};
function makeLayer(color,coords,weights) {
  return {color,segs:Float32Array.from(coords),weights:Float32Array.from(weights)};
}
test('08 空画布、权重单调、由内到外合成',()=>{
  assert.ok(R.renderLayers(7,7,[],opts).data.every(v=>v===1));
  const red=makeLayer([1,0,0],[0,3,6,3],[0.5]), blue=makeLayer([0,0,1],[3,0,3,6],[1]);
  const p=3*(3*7+3), before=R.renderLayers(7,7,[red],opts).data[p+1];
  red.weights[0]=1;assert.ok(R.renderLayers(7,7,[red],opts).data[p+1]<before);
  assert.ok(R.renderLayers(7,7,[red,blue],opts).data[p+2]>R.renderLayers(7,7,[blue,red],opts).data[p+2]);
  const reuse=[red,blue], original=R.renderLayers(7,7,reuse,opts);
  original.data.fill(0);
  red.color[0]=0.6;red.weights[0]=0.2;blue.segs[0]=1;
  const cached=R.renderLayers(7,7,reuse,opts);
  const fresh=R.renderLayers(7,7,reuse.map(l=>makeLayer(l.color,l.segs,l.weights)),opts);
  assert.deepEqual(cached.data,fresh.data);
});
test('09 两层渲染的全部权重、RGB 梯度有限差分 < 1e-3',()=>{
  let seed=19;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const layers=[[0.70,0.44,0.28],[0.22,0.26,0.16]].map(c=>
    makeLayer(c,Array.from({length:12},()=>8*rand()),Array.from({length:3},()=>0.25+0.5*rand())));
  const adj=Float32Array.from({length:9*9*3},()=>0.35+rand()), eps=0.003;
  const value=()=>R.renderLayers(9,9,layers,opts).data.reduce((s,v,i)=>s+v*adj[i],0);
  const {dWeights,dColors}=R.backwardLayers(9,9,layers,opts,adj);
  layers.forEach((layer,l)=>{for(const [a,grad] of [[layer.weights,dWeights[l]],[layer.color,dColors[l]]]) {
    for(let i=0;i<a.length;i++) {
      const old=a[i];a[i]=old+eps;const hi=value();a[i]=old-eps;const lo=value();a[i]=old;
      relative(grad[i],(hi-lo)/(2*eps));
    }
  }});
});
test('10 母线截距、中心、半长梯度（内部、两端、接缝）',()=>{
  for(const seam of [false,true]) for(const k of [-1,1]) for(const [i,j] of [[2,8],[4,6],[6,13],[0,7]]) {
    const n=14, initial=[7.37,4.12,1.71], g=([b,c,h])=>({k,b,u:c-h,v:c+h});
    const value=p=>C.chordDistance(i,j,g(p),n,{seam}), d=value(initial);
    const adj=impl.distanceGradient(i,j,g(initial),n,seam,d);
    initial.forEach((_,k)=>{const p=initial.slice(),eps=1e-5;p[k]+=eps;const hi=value(p);p[k]-=2*eps;
      near(adj[k],(hi-value(p))/(2*eps),1e-7);});
  }
});
let baseline;
test('11 同种子、不同分段时间重复运行，K 与 loss 严格相等',()=>{
  baseline=run(short);const again=run(short,13);
  assert.equal(baseline.result.K,again.result.K);assert.equal(baseline.result.loss,again.result.loss);
});
test('12 B=64、20 步，损失下降，硬计数在预算 ±30% 内',()=>{
  const {result,history}=baseline;
  assert.ok(result.loss<history[0]);assert.ok(Math.abs(result.K-64)<=0.3*64);
  console.log('   tent B=64  K='+result.K+'  loss '+history[0].toFixed(6)+' → '+result.loss.toFixed(6));
});
test('13 经典贪心恰好 B 根，每步损失单调不增',()=>{
  const {result,history}=run({target:small(target),B:24,method:'greedy'},1);
  assert.equal(result.K,24);assert.ok(history.length>=23);
  for(let i=1;i<history.length;i++) assert.ok(history[i]<=history[i-1]+1e-10);
});
test('14 四项消融可运行，移除计数损失显著改变 K',()=>{
  for(const key of ['generatrix','seam','research']) {
    const {result}=run({target:small(target),B:32,iters:6,ablation:{[key]:false}});
    assert.ok(Number.isFinite(result.loss));
    if(key==='generatrix') assert.equal(result.generatrices.length,0);
  }
  assert.ok(baseline.phases.has('research'));
  const {result}=run({...short,ablation:{count:false}});
  console.log('   tent B=64  count=true K='+baseline.result.K+'  count=false K='+result.K);
  assert.ok(Math.abs(result.K-64)>64*0.30);
});
test('15 指标恒等性、模糊敏感性、SSIM/RGB 反向梯度',()=>{
  const img=small(target,8), b={...img,data:img.data.slice()};
  for(let y=1;y<img.h-1;y++) for(let x=1;x<img.w-1;x++) for(let c=0;c<3;c++) {
    let sum=0;
    for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++) sum+=img.data[3*((y+j)*img.w+x+i)+c];
    b.data[3*(y*img.w+x)+c]=sum/9;
  }
  assert.equal(M.ssim(img,img),1);assert.equal(M.ssim(img,{...img,data:img.data.slice()}),1);
  assert.equal(M.rgbError(img,img),0);
  assert.ok(M.ssim(img,b)<1);assert.ok(M.rgbError(img,b)>0);
  const finish=it=>{let v;do {v=it.next();}while(!v.done);return v.value;};
  const s={target:img,mask:P.maskFromImage(img),levels:finish(impl.prepareLoss(img))};
  const v=finish(impl.objective(b,s,true));
  near(v.ssim,M.ssim(img,b));near(v.rgbErr,M.rgbError(img,b));
  const dir=b.data.map((_,i)=>Math.sin(i*0.37)),eps=0.0002;
  const at=t=>finish(impl.objective({...b,data:b.data.map((v,i)=>v+t*dir[i])},s,false)).loss;
  const analytic=v.dImage.reduce((sum,g,i)=>sum+g*dir[i],0);
  near(analytic,(at(eps)-at(-eps))/(2*eps),0.00002);
});
test('16 架构第 4 节脚本、接口与结果字段，最终弦重渲染一致',()=>{
  for(const [name,keys] of Object.entries({ChordSpace:'normPair generatrixChords chordDistance houghOnCircle',
    Pins:'maskFromImage traceBoundary spacingForBudget placePins circlePins candidateChords',
    StringRender:'renderLayers backwardLayers',StringMetrics:'ssim rgbError',StringArt:'createJob',StringTargets:'NAMES makeTarget'})) {
    assert.deepEqual(Object.keys(env[name]).sort(),keys.split(' ').sort());
    assert.deepEqual(Object.keys(globalThis[name]).sort(),keys.split(' ').sort());
  }
  const job=O.createJob(short);
  assert.deepEqual(Object.keys(job).sort(),['result','step']);
  assert.deepEqual(Object.keys(job.step(0)).sort(),['done','iter','iters','loss','phase']);
  const r=baseline.result;
  assert.deepEqual(Object.keys(r).sort(),'image K B loss metrics layers generatrices pins mask seconds'.split(' ').sort());
  assert.deepEqual(Object.keys(r.metrics).sort(),['rgbErr','ssim']);
  const layers=r.layers.map(l=>makeLayer(l.color,l.chords.flatMap(([i,j])=>
    [r.pins[i].x,r.pins[i].y,r.pins[j].x,r.pins[j].y]),l.chords.map(()=>1)));
  assert.equal(r.K,r.layers.reduce((a,l)=>a+l.chords.length,0));
  const again=R.renderLayers(target.w,target.h,layers,impl.PAPER.render);
  assert.ok(again.data.every((v,i)=>Math.abs(v-r.image.data[i])<0.00002));
  assert.deepEqual(T.NAMES,['butterfly','tent','heart']);
  const butterfly=T.makeTarget('butterfly');
  for(let y=0;y<256;y++) for(let x=0;x<128;x++) for(let c=0;c<3;c++)
    assert.equal(butterfly.data[(y*256+x)*3+c],butterfly.data[(y*256+255-x)*3+c]);
});

