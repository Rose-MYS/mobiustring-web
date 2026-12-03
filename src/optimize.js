'use strict';
const StringArtImplementation = (() => {
  const PAPER = {
    sigma: 0.75, width: 0.75, // 附录 C.8，针号图高斯宽度和软门半径。
    parameterRate: 0.005, colorRate: 0.002, // §4.4 两组 Adam 学习率。
    iters: 120, clip: 5, seed: 0, // §4.4 迭代数、梯度范数上限和随机种子。
    ssim: 4, rgb: 2.5, background: 0.02, count: 2, binary: 0.02, drift: 0.03,
    // §4.4 权重量级；按架构 §8.2 改用 SSIM、模糊 RMS、背景、计数和正则。
    render: {sigma: 0.72, density: 1.1}, // 像素空间：单根弦半高全宽约 1.7 px。
    tauStart: 0.5, tauEnd: 0.05, // 附录 C.8 软门退火的本实现端点。
    researchSteps: 5 // §4.3 每个重搜提议的短程微调步数（论文未给数值，本实现取 5）。
  };
  const dep = (globalName,file) => globalThis[globalName] || require('./'+file);
  const C=dep('ChordSpace','chord'), P=dep('Pins','pins'), R=dep('StringRender','render-core');
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const sigmoid=x=>1/(1+Math.exp(-x));
  const gray=[0.299,0.587,0.114];
  const now=()=>performance.now();
  function random(seed) {
    return () => { seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; };
  }


  // Compute the Jacobian on the winning smooth branch of the segment distance.
  // The scalar C interface hides the lift. For an endpoint, trilaterate its integer
  // coordinates from two nearby point distances, then differentiate the Euclidean norm.
  function distanceGradient(i,j,g,n,seam,d) {
    if (d<1e-10) return [0,0,0];
    const opts={seam}, probe={...g}, eps=0.0001;
    for (const side of [-1,1]) {
      const x=side<0?g.u:g.v, y=g.k*x+g.b;
      probe.u=probe.v=x;
      if (Math.abs(C.chordDistance(i,j,probe,n,opts)-d)>1e-9) continue;
      probe.u=probe.v=x+eps; probe.b=g.b-g.k*eps;
      const right=C.chordDistance(i,j,probe,n,opts);
      probe.u=probe.v=x; probe.b=g.b+eps;
      const down=C.chordDistance(i,j,probe,n,opts);
      const rx=x-Math.round(x-(right**2-d*d-eps*eps)/(2*eps));
      const ry=y-Math.round(y-(down**2-d*d-eps*eps)/(2*eps));
      if (Math.abs(Math.hypot(rx,ry)-d)<1e-7) {
        const along=(rx+g.k*ry)/d;
        return [ry/d,along,side*along]; // b, center, half-length
      }
      // Several lifts tie at this endpoint: use a symmetric subgradient.
      return [[1,0,0],[0,1,1],[0,-1,1]].map(([db,du,dv])=>{
        const at=t=>C.chordDistance(i,j,{...g,b:g.b+t*db,u:g.u+t*du,v:g.v+t*dv},n,opts);
        return (at(eps)-at(-eps))/(2*eps);
      });
    }
    // Interior: normal residual / sqrt(2). Probe only to identify its sign.
    probe.u=g.u; probe.v=g.v; probe.b=g.b+Math.min(eps,d/4);
    return [C.chordDistance(i,j,probe,n,opts)>d?Math.SQRT1_2:-Math.SQRT1_2,0,0];
  }

  // Separable, self-adjoint Gaussian under half-sample reflection. The reverse
  // pass therefore uses the very same convolution. A yield bounds each row batch.
  function stencil(s,r) {
    const k=[];
    for (let j=-r;j<=r;j++) {
      k.push(Math.exp(-j*j/(2*s*s)));
    }
    const sum=k.reduce((a,b)=>a+b);
    return {k:k.map(v=>v/sum),r};
  }
  function* smooth(a,level,rgb=false,slot) {
    const {w,h}=level, [sx,sy]=rgb?level.rgbWindow:level.window;
    const r=sx.r,k=sx.k,row=sx.row || (sx.row=new Float64Array(w+2*r));
    const tmp=sy.padded || (sy.padded=new Float64Array((h+2*r)*w));
    const out=slot ? buffer(level,slot,w*h) : new Float64Array(w*h);
    const k0=k[r],k1=k[r+1],k2=k[r+2],k3=k[r+3],k4=k[r+4],k5=k[r+5],k6=k[r+6]||0;
    const reflect=(i,n)=>{const z=((i%(2*n))+2*n)%(2*n); return z<n?z:2*n-1-z;};
    for(let y=0;y<h;y++) {
      const src=y*w, dst=(y+r)*w;
      row.set(a.subarray(src,src+w),r);
      for(let j=0;j<r;j++) {
        row[j]=a[src+reflect(j-r,w)];
        row[r+w+j]=a[src+reflect(w+j,w)];
      }
      for(let x=0;x<w;x++) {
        const p=r+x;
        tmp[dst+x]=k0*row[p]+k1*(row[p-1]+row[p+1])+k2*(row[p-2]+row[p+2])+
          k3*(row[p-3]+row[p+3])+k4*(row[p-4]+row[p+4])+k5*(row[p-5]+row[p+5])+
          (rgb?k6*(row[p-6]+row[p+6]):0);
      }
      if((y&15)===15) yield;
    }
    for(let j=0;j<r;j++) {
      const first=(reflect(j-r,h)+r)*w, last=(reflect(h+j,h)+r)*w;
      tmp.set(tmp.subarray(first,first+w),j*w);
      tmp.set(tmp.subarray(last,last+w),(h+r+j)*w);
    }
    for(let y=0;y<h;y++) {
      const src=(y+r)*w, dst=y*w;
      for(let x=0;x<w;x++) {
        const p=src+x;
        out[dst+x]=k0*tmp[p]+k1*(tmp[p-w]+tmp[p+w])+k2*(tmp[p-2*w]+tmp[p+2*w])+
          k3*(tmp[p-3*w]+tmp[p+3*w])+k4*(tmp[p-4*w]+tmp[p+4*w])+k5*(tmp[p-5*w]+tmp[p+5*w])+
          (rgb?k6*(tmp[p-6*w]+tmp[p+6*w]):0);
      }
      if((y&15)===15) yield;
    }
    return out;
  }
  function buffer(level,key,size) {
    level.buffers ||= Object.create(null);
    return level.buffers[key] || (level.buffers[key]=new Float64Array(size));
  }
  function down(a,w,h) {
    const nw=Math.ceil(w/2), out=new Float64Array(nw*Math.ceil(h/2));
    for (let y=0;y<h;y++) for (let x=0;x<w;x++)
      out[(y>>1)*nw+(x>>1)]+=a[y*w+x]/(Math.min(2,w-(x&~1))*Math.min(2,h-(y&~1)));
    return out;
  }
  function luminance({w,h,data}) {
    const out=new Float64Array(w*h);
    for (let p=0;p<out.length;p++) out[p]=gray[0]*data[3*p]+gray[1]*data[3*p+1]+gray[2]*data[3*p+2];
    return out;
  }
  function* prepareLoss(target) {
    let {w,h}=target, y=luminance(target);
    const levels=[];
    for (let s=0;s<3;s++) {
      const level={w,h,y,window:[stencil(1.5,5),stencil(1.5,5)]};
      if (!s) level.rgbWindow=[stencil(2,6),stencil(2,6)];
      level.my=yield* smooth(y,level);
      level.yy=yield* smooth(y.map(v=>v*v),level);
      levels.push(level);
      if (s<2) { y=down(y,w,h); w=Math.ceil(w/2); h=Math.ceil(h/2); }
    }
    return levels;
  }

  function* objective(image,state,gradient) {
    const {target,mask,levels}=state, total=image.w*image.h;
    const dImage=gradient ? new Float32Array(3*total) : null, dy=[];
    let x=luminance(image), ssim=0, square=0, background=0;
    for (const level of levels) {
      const {w,h,y,my,yy}=level;
      const mx=yield* smooth(x,level), xx=yield* smooth(x.map(v=>v*v),level);
      const xy=yield* smooth(x.map((v,p)=>v*y[p]),level);
      const partial=gradient?Array.from({length:3},()=>new Float64Array(x.length)):null;
      let sum=0;
      for (let p=0;p<x.length;p++) {
        const m=mx[p],n=my[p], a=2*m*n+0.0001, b=2*(xy[p]-m*n)+0.0009;
        const c=m*m+n*n+0.0001, d=xx[p]+yy[p]-m*m-n*n+0.0009;
        const score=a*b/(c*d);
        sum+=score;
        if (gradient) {
          const factor=-PAPER.ssim/(3*w*h);
          partial[0][p]=factor*((2*n*b-2*n*a)/(c*d)-score*(2*m/c-2*m/d));
          partial[1][p]=factor*(-score/d);
          partial[2][p]=factor*(2*a/(c*d));
        }
      }
      ssim+=sum/(3*w*h);
      if (gradient) {
        const m=yield* smooth(partial[0],level), v=yield* smooth(partial[1],level);
        const cross=yield* smooth(partial[2],level);
        for (let p=0;p<x.length;p++) m[p]+=2*x[p]*v[p]+y[p]*cross[p];
        dy.push(m);
      }
      if (level!==levels[2]) x=down(x,w,h);
    }
    if (gradient) for (let s=1;s>=0;s--) {
      const {w,h}=levels[s], nw=levels[s+1].w;
      for (let y=0;y<h;y++) for (let x=0;x<w;x++)
        dy[s][y*w+x]+=dy[s+1][(y>>1)*nw+(x>>1)]/(Math.min(2,w-(x&~1))*Math.min(2,h-(y&~1)));
    }
    const fields=[];
    for (let c=0;c<3;c++) {
      const diff=new Float64Array(total);
      for (let p=0;p<total;p++) {
        diff[p]=image.data[3*p+c]-target.data[3*p+c];
        if (!mask[p]) background+=(1-image.data[3*p+c])/(3*total);
      }
      fields[c]=yield* smooth(diff,levels[0],true);
      for (let p=0;p<total;p++) square+=fields[c][p]**2;
    }
    const rgbErr=Math.sqrt(square/(3*total));
    if (gradient) for (let c=0;c<3;c++) {
      const adj=yield* smooth(fields[c],levels[0],true);
      const scale=rgbErr?PAPER.rgb/(3*total*rgbErr):0;
      for (let p=0;p<total;p++) dImage[3*p+c]=dy[0][p]*gray[c]+scale*adj[p]-
        (mask[p]?0:PAPER.background/(3*total));
    }
    return {loss:PAPER.ssim*(1-ssim)+PAPER.rgb*rgbErr+PAPER.background*background,
      ssim,rgbErr,dImage};
  }
function lab(rgb) {
    const [r,g,b]=rgb.map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
    const f=v=>v>216/24389?Math.cbrt(v):((24389/27)*v+16)/116;
    const x=f((0.4124564*r+0.3575761*g+0.1804375*b)/0.95047);
    const y=f(0.2126729*r+0.7151522*g+0.072175*b);
    const z=f((0.0193339*r+0.119192*g+0.9503041*b)/1.08883);
    return [116*y-16,500*(x-y),200*(y-z)];
  }
  function distance2(a,b) { return (a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2; }
  function* palette(state) {
    const {target,mask}=state, hist=new Map(), labels=new Int32Array(mask.length);
    const samples=[];
    for (let p=0;p<mask.length;p++) {
      if (!mask[p]) continue;
      const rgb=[0,1,2].map(c=>target.data[3*p+c]);
      // Collapsing identical Float32 colors preserves the pixel-wise k-means objective.
      const key=rgb.join(',');
      let id=hist.get(key);
      if (id===undefined) {
        id=samples.length; hist.set(key,id); samples.push({rgb,lab:lab(rgb),count:0});
      }
      samples[id].count++; labels[p]=id;
      if ((p&1023)===0) yield;
    }
    // Reserve near-black for the fixed thread. Use 2–3 weighted Lab clusters:
    // admit another center only when its population and separation are meaningful.
    const colored=samples.filter(s=>s.lab[0]>22), centers=[];
    const frequency=colored.reduce((sum,s)=>sum+s.count,0);
    for (let k=0;k<3 && colored.length;k++) {
      const candidates=colored.map(s=>s.count*(k?Math.min(...centers.map(c=>distance2(s.lab,c))):1));
      let best=0;
      candidates.forEach((v,i)=>{if(v>candidates[best]) best=i;});
      if (k && candidates[best]<frequency*5) break;
      centers.push([...colored[best].lab]);
    }
    let colors=[];
    for (let step=0;step<10 && centers.length;step++) {
      const sums=centers.map(()=>[0,0,0]), rgbSums=centers.map(()=>[0,0,0]), counts=centers.map(()=>0);
      for (const s of colored) {
        let best=0;
        for (let l=1;l<centers.length;l++) if(distance2(s.lab,centers[l])<distance2(s.lab,centers[best])) best=l;
        counts[best]+=s.count;
        for(let c=0;c<3;c++) {sums[best][c]+=s.lab[c]*s.count; rgbSums[best][c]+=s.rgb[c]*s.count;}
      }
      colors=[];
      counts.forEach((v,l)=>{if(v) {
        centers[l]=sums[l].map(x=>x/v); colors.push(rgbSums[l].map(x=>x/v));
      }});
      yield;
    }
    colors.sort((a,b)=>lab(b)[0]-lab(a)[0]); colors.push([0,0,0]);
    const labs=colors.map(lab), areas=colors.map(()=>0);
    for (const s of samples) {
      let best=0;
      for (let l=1;l<labs.length;l++) if(distance2(s.lab,labs[l])<distance2(s.lab,labs[best])) best=l;
      s.layer=best;
    }
    const pixelLayer=new Int8Array(mask.length).fill(-1);
    for(let p=0;p<mask.length;p++) if(mask[p]) {pixelLayer[p]=samples[labels[p]].layer; areas[pixelLayer[p]]++;}
    return {colors,areas,pixelLayer};
  }
  function* geometry(s) {
    const {w,h}=s.target;
    s.mask=P.maskFromImage(s.target); yield;
    s.pins=P.placePins(P.traceBoundary(s.mask,w,h),P.spacingForBudget(s.B,w,h)); yield;
    const pairs=[],chunk=10;
    // Use the public containment predicate in small blocks, preserving global pin IDs.
    for(let a=0;a<s.pins.length;a+=chunk) for(let b=a;b<s.pins.length;b+=chunk) {
      const ids=[];
      for(let i=a;i<Math.min(a+chunk,s.pins.length);i++) ids.push(i);
      const split=ids.length;
      if(b>a) for(let i=b;i<Math.min(b+chunk,s.pins.length);i++) ids.push(i);
      const block=P.candidateChords(ids.map(i=>s.pins[i]),s.mask,w,h);
      for(let j=0;j<block.length;j+=2) if(a===b || (block[j]<split && block[j+1]>=split))
        pairs.push([ids[block[j]],ids[block[j+1]]]);
      yield;
    }
    pairs.sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
    s.pairs=pairs; s.n=s.pins.length; s.E=pairs.length;
    s.index=new Map(pairs.map(([i,j],e)=>[i*s.n+j,e]));
    Object.assign(s,yield* palette(s));
    s.initialColors=s.colors.map(c=>c.slice());
    s.weights=s.colors.map(()=>new Float32Array(s.E));
    s.scores=s.colors.map(()=>new Float32Array(s.E));
    s.blocks=new Map();
    const size=16, nx=Math.ceil(w/size);
    s.tiles=Array.from({length:nx*Math.ceil(h/size)},(_,id)=>{
      const x=(id%nx)*size,y=Math.floor(id/nx)*size;
      return {x,y,w:Math.min(size,w-x),h:Math.min(size,h-y),ids:[],coords:[]};
    });
    for(let e=0;e<s.E;e++) {
      const [i,j]=pairs[e],a=s.pins[i],b=s.pins[j],dx=b.x-a.x,dy=b.y-a.y;
      const len=Math.hypot(dx,dy),steps=Math.max(1,Math.ceil(len/2));
      for(let k=0;k<=steps;k++) {
        const p=clamp(Math.round(a.y+dy*k/steps),0,h-1)*w+clamp(Math.round(a.x+dx*k/steps),0,w-1);
        const l=s.pixelLayer[p];
        if(l>=0) s.scores[l][e]+=1/(steps+1);
      }
      const key=(i>>2)*s.n+(j>>2);
      if(!s.blocks.has(key)) s.blocks.set(key,[]);
      s.blocks.get(key).push(e);
      const pad=4*PAPER.render.sigma; // 与 render-core.js 的 4σ 截断一致
      const loX=clamp(Math.floor((Math.min(a.x,b.x)-pad)/size),0,nx-1);
      const hiX=clamp(Math.floor((Math.max(a.x,b.x)+pad)/size),0,nx-1);
      const loY=Math.max(0,Math.floor((Math.min(a.y,b.y)-pad)/size));
      const hiY=Math.min(Math.ceil(h/size)-1,Math.floor((Math.max(a.y,b.y)+pad)/size));
      for(let ty=loY;ty<=hiY;ty++) for(let tx=loX;tx<=hiX;tx++) {
        const tile=s.tiles[ty*nx+tx],cx=tile.x+(tile.w-1)/2,cy=tile.y+(tile.h-1)/2;
        if(Math.abs(dx*(cy-a.y)-dy*(cx-a.x))>4*PAPER.render.sigma*len+
           (Math.abs(dx)*(tile.h-1)+Math.abs(dy)*(tile.w-1))/2) continue;
        tile.ids.push(e);
        tile.coords.push(a.x-tile.x,a.y-tile.y,b.x-tile.x,b.y-tile.y);
      }
      if(!(e%32)) yield;
    }
    for(const t of s.tiles) {
      t.segs=Float32Array.from(t.coords); t.coords=null;
      t.ids=Int32Array.from(t.ids);
      t.layers=s.colors.map(color=>({color,segs:t.segs,weights:new Float32Array(t.ids.length)}));
      yield;
    }
    s.levels=yield* prepareLoss(s.target);
  }
  function setTile(tile,s) {
    for(let l=0;l<s.colors.length;l++) {
      const layer=tile.layers[l], src=s.weights[l];
      layer.color=s.colors[l];
      for(let j=0;j<tile.ids.length;j++) layer.weights[j]=src[tile.ids[j]];
    }
  }
  function* render(s) {
    const {w,h}=s.target,data=new Float32Array(3*w*h);
    for(const t of s.tiles) {
      setTile(t,s);
      const local=R.renderLayers(t.w,t.h,t.layers,PAPER.render).data;
      for(let y=0;y<t.h;y++) data.set(local.subarray(y*t.w*3,(y+1)*t.w*3),((y+t.y)*w+t.x)*3);
      yield;
    }
    return {w,h,data};
  }
  function* backward(s,dImage) {
    const {w}=s.target;
    const dw=s.colors.map(()=>new Float64Array(s.E)),dc=s.colors.map(()=>[0,0,0]);
    for(const t of s.tiles) {
      setTile(t,s);
      const local=new Float32Array(t.w*t.h*3);
      for(let y=0;y<t.h;y++) {
        const off=((t.y+y)*w+t.x)*3;
        local.set(dImage.subarray(off,off+t.w*3),y*t.w*3);
      }
      const adj=R.backwardLayers(t.w,t.h,t.layers,PAPER.render,local);
      for(let l=0;l<s.colors.length;l++) {
        for(let j=0;j<t.ids.length;j++) dw[l][t.ids[j]]+=adj.dWeights[l][j];
        for(let c=0;c<3;c++) dc[l][c]+=adj.dColors[l][c];
      }
      yield;
    }
    return {dw,dc};
  }
function line(k,b,center,half,scale) {
    return {k,p:[b/scale,center/scale,half/scale],m:[0,0,0],v:[0,0,0]};
  }
  function segment(g,scale) {
    // Smooth absolute half-length keeps u <= v for every unconstrained Adam step.
    const [b,c,z]=g.p,h=Math.hypot(z,0.00001);
    return {k:g.k,b:b*scale,u:(c-h)*scale,v:(c+h)*scale};
  }
  function* seeds(s) {
    const length=Math.max(3,Math.round(s.n/12)), props=[];
    for(const k of [1,-1]) for(let b=0;b<s.n;b++) {
      let run=[];
      function admit() {
        if(run.length<2) return;
        for(let start=0;start<run.length-1;start+=Math.max(1,length>>1)) {
          const slice=run.slice(start,start+length);
          const ids=slice.map(item=>item.e);
          const u=slice[0].i,v=slice[slice.length-1].i;
          const score=s.scores.map(arr=>ids.reduce((a,e)=>a+arr[e],0)/ids.length);
          props.push({k,b,u,v,ids,score,tie:s.rng()*1e-6});
        }
      }
      for(let i=0;i<s.n;i++) {
        const pair=C.normPair(i,k*i+b,s.n);
        const e=pair?s.index.get(pair[0]*s.n+pair[1]):undefined;
        if(e===undefined) {admit();run=[];} else run.push({i,e});
      }
      admit(); yield;
    }
    s.proposals=props;
    const area=s.areas.reduce((a,b)=>a+b,0);
    s.lines=s.colors.map(()=>[]);
    for(let l=0;l<s.colors.length;l++) {
      const wanted=Math.round(s.B*s.areas[l]/Math.max(1,area));
      if(!wanted || !props.length) continue;
      const ranked=props.slice().sort((a,b)=>(b.score[l]+b.tie)-(a.score[l]+a.tie));
      const used=new Set();
      for(const p of ranked) {
        if(p.ids.some(e=>used.has(e))) continue;
        const nearby=[];
        for(const intercept of [p.b,p.b+1]) {
          for(const [i,j] of C.generatrixChords({...p,b:intercept},s.n)) {
            const e=s.index.get(i*s.n+j);
            if(e!==undefined && !used.has(e)) nearby.push(e);
          }
        }
        s.lines[l].push(line(p.k,p.b+0.3,(p.u+p.v)/2,(p.v-p.u)/2,s.scale));
        nearby.forEach(e=>used.add(e));
        if(used.size>=wanted) break;
      }
      yield;
    }
  }
  function* gates(s,tau) {
    let K=0,binary=0;
    s.winners=[];s.dist=[];
    for(let l=0;l<s.colors.length;l++) {
      const q=s.weights[l], gs=s.lines[l].map(g=>segment(g,s.scale));
      const winners=new Int32Array(s.E).fill(-1),dist=new Float64Array(s.E).fill(Infinity);
      if(s.free) {
        for(let e=0;e<s.E;e++) q[e]=sigmoid(s.free[l].p[e]/tau);
      } else for(const block of s.blocks.values()) {
        // Quotient distance is 1-Lipschitz in either query coordinate. A triangle
        // bound around this block's first point prunes only impossible winners.
        const [ci,cj]=s.pairs[block[0]], opts={seam:s.ablation.seam};
        const near=gs.map((g,id)=>({id,d:C.chordDistance(ci,cj,g,s.n,opts)})).sort((a,b)=>a.d-b.d);
        for(const e of block) {
          const [i,j]=s.pairs[e], radius=Math.hypot(i-ci,j-cj);
          let best=Infinity;
          for(const entry of near) {
            if(entry.d-radius>best) break;
            const d=e===block[0]?entry.d:C.chordDistance(i,j,gs[entry.id],s.n,opts);
            if(d<best) {best=d; winners[e]=entry.id;}
          }
          dist[e]=best;
          // The paper's Gaussian affinity and the gate have the same maximizer.
          // Convert affinity to gate opacity; near unity or in the underflow
          // tail retain the original distance to avoid losing precision.
          const affinity=Math.exp(-0.5*(best/PAPER.sigma)**2);
          const gateDistance=affinity>1e-12 && affinity<1-1e-8 ?
            PAPER.sigma*Math.sqrt(-2*Math.log(affinity)):best;
          // Render q itself so opacity and the budget have the same binary limit.
          q[e]=sigmoid((PAPER.width-gateDistance)/tau);
        }
        yield;
      }
      s.winners[l]=winners; s.dist[l]=dist;
      for(const v of q) {K+=v;binary+=v*(1-v);}
    }
    return {K,binary};
  }
  function regular(s,K,binary) {
    const L=s.colors.length, den=Math.max(1,s.E*L);
    let drift=0;
    for(let l=0;l<L;l++) drift+=distance2(s.colors[l],s.initialColors[l]);
    // Unlike the paper's fixed outline, the black layer is made of learned chords.
    // It contributes to K on the same footing as every chromatic layer.
    return (s.ablation.count?PAPER.count*((K-s.B)/s.B)**2:0)+PAPER.binary*binary/den+
      PAPER.drift*drift/(3*Math.max(1,L-1));
  }
  function* evaluate(s,tau,derivative) {
    const {K,binary}=yield* gates(s,tau);
    const image=yield* render(s), visual=yield* objective(image,s,derivative);
    const loss=visual.loss+regular(s,K,binary);
    if(!derivative) return {loss};
    const {dw,dc}=yield* backward(s,visual.dImage);
    const L=s.colors.length, denominator=Math.max(1,s.E*L);
    const count=s.ablation.count?2*PAPER.count*(K-s.B)/(s.B*s.B):0;
    const parameter=[], contributions=[];
    for(let l=0;l<L;l++) {
      const gs=s.lines[l].map(g=>segment(g,s.scale));
      parameter[l]=s.free?new Float64Array(s.E):gs.map(()=>[0,0,0]);
      contributions[l]=gs.map(()=>0);
      for(let e=0;e<s.E;e++) {
        const q=s.weights[l][e],id=s.winners[l][e];
        const dq=dw[l][e]+count+PAPER.binary*(1-2*q)/denominator;
        dw[l][e]=dq;
        const gate=dq*q*(1-q)/tau;
        if(s.free) parameter[l][e]=gate;
        else if(id>=0) {
          contributions[l][id]-=dq*q;
          if(Math.abs(gate)>1e-15) {
            const [i,j]=s.pairs[e];
            const [db,center,half]=distanceGradient(i,j,gs[id],s.n,s.ablation.seam,s.dist[l][e]);
            const grad=parameter[l][id],z=s.lines[l][id].p[2],factor=-gate*s.scale;
            grad[0]+=factor*db;grad[1]+=factor*center;grad[2]+=factor*half*z/Math.hypot(z,0.00001);
          }
        }
        if((e&127)===127) yield;
      }
      for(let c=0;c<3;c++) dc[l][c]+=2*PAPER.drift*(s.colors[l][c]-s.initialColors[l][c])/(3*Math.max(1,L-1));
    }
    return {loss,dw,dc,parameter,contributions};
  }
  function update(s,adj) {
    let norm2=0;
    for(let l=0;l<s.colors.length;l++) {
      if(s.free) for(const x of adj.parameter[l]) norm2+=x*x;
      else for(const row of adj.parameter[l]) for(const x of row) norm2+=x*x;
      if(l+1<s.colors.length) for(const x of adj.dc[l]) norm2+=x*x;
    }
    const clip=Math.min(1,PAPER.clip/(Math.sqrt(norm2)||1));
    const t=++s.adamTime, mBias=1-0.9**t, vBias=1-0.999**t;
    function apply(slot,grad,rate,color=false) {
      for(let i=0;i<grad.length;i++) {
        const g=grad[i]*clip;
        slot.m[i]=0.9*slot.m[i]+0.1*g;slot.v[i]=0.999*slot.v[i]+0.001*g*g;
        slot.p[i]-=rate*(slot.m[i]/mBias)/(Math.sqrt(slot.v[i]/vBias)+1e-8);
        if(color) slot.p[i]=clamp(slot.p[i],0,1);
      }
    }
    for(let l=0;l<s.colors.length;l++) {
      if(s.free) apply(s.free[l],adj.parameter[l],PAPER.parameterRate);
      else s.lines[l].forEach((g,i)=>apply(g,adj.parameter[l][i],PAPER.parameterRate));
      if(l+1<s.colors.length) apply(s.colorAdam[l],adj.dc[l],PAPER.colorRate,true);
    }
  }
  function colorSlots(s) {
    return s.colors.map(p=>({p,m:[0,0,0],v:[0,0,0]}));
  }
  function* research(s,tau,kind) {
    const base=yield* evaluate(s,tau,true);
    let weakest=null;
    for(let l=0;l<s.lines.length;l++) for(let g=0;g<s.lines[l].length;g++) {
      const value=base.contributions[l][g];
      if(!weakest || value<weakest.value) weakest={l,g,value};
    }
    if(!weakest) return;
    // Fair acceptance test (§4.3 "short-range iterative optimization"): fine-tune
    // both the unchanged state and the proposal for the same number of steps and
    // keep whichever ends lower. Comparing a barely-tuned proposal against an
    // already-settled state rejected every proposal in practice.
    const snapshot=()=>{
      const lines=s.lines.map(row=>row.map(g=>({k:g.k,p:g.p.slice(),m:g.m.slice(),v:g.v.slice()})));
      const colors=s.colors.map(c=>c.slice());
      return {lines,colors,adam:s.colorAdam.map((a,l)=>({p:colors[l],m:a.m.slice(),v:a.v.slice()})),time:s.adamTime};
    };
    const restore=st=>{s.lines=st.lines;s.colors=st.colors;s.colorAdam=st.adam;s.adamTime=st.time;};
    const start=snapshot();
    for(let j=0;j<PAPER.researchSteps;j++) update(s,yield* evaluate(s,tau,true));
    const kept=snapshot(), keptLoss=(yield* evaluate(s,tau,false)).loss;
    // Back to the starting state (a fresh copy, so `start` stays intact), and
    // recompute gates so weights/winners match the base gradients below.
    restore(start); restore(snapshot()); yield* gates(s,tau);
    let best=-Infinity, proposal, layer=weakest.l;
    for(let l=0;l<s.lines.length;l++) {
      if(kind===1 && l!==weakest.l) continue;
      if(kind===2 && l===weakest.l && s.lines.length>1) continue;
      if(kind===2) {
        let gain=0;
        for(let e=0;e<s.E;e++) if(s.winners[weakest.l][e]===weakest.g)
          gain-=s.weights[weakest.l][e]*(1-s.weights[l][e])*base.dw[l][e];
        if(gain>best) {best=gain;layer=l;}
        yield;
        continue;
      }
      for(const p of s.proposals) {
        if(kind===1 && p.k!==s.lines[weakest.l][weakest.g].k) continue;
        let gain=0;
        for(const e of p.ids) gain-=(1-s.weights[l][e])*base.dw[l][e];
        gain/=Math.sqrt(p.ids.length);
        if(gain>best) {best=gain;proposal=p;layer=l;}
      }
      yield;
    }
    if(kind===2) {
      const [moved]=s.lines[weakest.l].splice(weakest.g,1);
      s.lines[layer].push(moved);
    } else if(proposal) {
      const [removed]=s.lines[weakest.l].splice(weakest.g,1);
      const p=proposal, half=kind===1?(segment(removed,s.scale).v-segment(removed,s.scale).u)/2:(p.v-p.u)/2;
      s.lines[layer].push(line(p.k,p.b+0.3,(p.u+p.v)/2,half,s.scale));
    }
    for(let j=0;j<PAPER.researchSteps;j++) update(s,yield* evaluate(s,tau,true));
    const loss=(yield* evaluate(s,tau,false)).loss;
    s.researchLog.push({kind:['regenerate','relocate','recolor'][kind],accepted:loss<keptLoss,before:keptLoss,after:loss});
    if(loss>=keptLoss) restore(kept);
  }
function* greedy(s,progress) {
    let image=yield* render(s);
    // A unit addition is large compared with the infinitesimal screen. Learn
    // the finite-step remainder from exact trials. Nearby parallel chords have
    // similar length and image support, so share this correction locally.
    const correction=s.colors.map(()=>new Float64Array(s.E));
    const seen=s.colors.map(()=>new Uint8Array(s.E));
    const lengths=s.pairs.map(([i,j])=>Math.max(1,Math.hypot(s.pins[i].x-s.pins[j].x,s.pins[i].y-s.pins[j].y)));
    for(let iter=0;iter<s.B;iter++) {
      const base=yield* objective(image,s,true), ranked=[];
      const {dw}=yield* backward(s,base.dImage);
      for(let l=0;l<s.colors.length;l++) for(let e=0;e<s.E;e++) {
        if(s.weights[l][e]) continue;
        // Exact directional derivative through the current upper-layer occlusion.
        ranked.push({l,e,slope:dw[l][e]+correction[l][e]});
        if((e&255)===255) yield;
      }
      ranked.sort((a,b)=>a.slope-b.slope);
      let best=null;
      // Compare the first two proposals exactly, then widen if neither improves.
      for(let j=0;j<ranked.length;j++) {
        const {l,e}=ranked[j];
        s.weights[l][e]=1;
        const trial=yield* render(s), score=(yield* objective(trial,s,false)).loss;
        s.weights[l][e]=0;
        const remainder=score-base.loss-dw[l][e], [i,k]=s.pairs[e];
        for(let a=-3;a<=3;a++) for(let b=-3;b<=3;b++) {
          const pair=C.normPair(i+a,k+b,s.n);
          if(!pair) continue;
          const near=s.index.get(pair[0]*s.n+pair[1]);
          if(near===undefined || seen[l][near]) continue;
          const blend=1/(1+0.3*(a*a+b*b));
          correction[l][near]+=blend*(remainder*lengths[near]/lengths[e]-correction[l][near]);
        }
        correction[l][e]=remainder;
        seen[l][e]=1;
        if(!best || score<best.score) best={l,e,score,image:trial};
        if(j>=1 && best.score<=base.loss) break;
      }
      if(!best) break;
      // Classical forward selection, independently implemented from [2, 7, 19].
      s.weights[best.l][best.e]=1; image=best.image;
      progress.loss=best.score; progress.iter=iter+1;
      yield;
    }
  }
  function createJob({target,B,method='mobius',ablation={},seed=PAPER.seed,iters=PAPER.iters}) {
    if(!target || !(target.data instanceof Float32Array) || !Number.isInteger(target.w) ||
       !Number.isInteger(target.h) || target.w<1 || target.h<1 || target.data.length!==target.w*target.h*3)
      throw new TypeError('Expected an RGB Float32Array image');
    if(!Number.isInteger(B) || B<1 || !Number.isInteger(iters) || iters<1) throw new RangeError('Invalid budget or iterations');
    if(!['mobius','greedy'].includes(method)) throw new RangeError('Unknown method');
    const s={target,B,researchLog:[],rng:random(seed),ablation:{seam:true,generatrix:true,research:true,count:true,...ablation}};
    const progress={done:false,phase:'init',iter:0,iters:method==='greedy'?B:iters,loss:null};
    let result=null, elapsed=0, quantum=0;
    function* run() {
      yield* geometry(s);
      s.scale=Math.max(1,s.n/3);s.adamTime=0;s.colorAdam=colorSlots(s);
      s.lines=s.colors.map(()=>[]);
      if(method==='mobius' && s.E) {
        yield* seeds(s);
        if(!s.ablation.generatrix) {
          yield* gates(s,PAPER.tauStart);
          // Train an independent logit for every candidate and layer. Start from
          // the same seed geometry, then discard all geometric constraints.
          s.free=s.weights.map(q=>({p:Float64Array.from(q,x=>PAPER.tauStart*Math.log(clamp(x,0.015,0.985)/(1-clamp(x,0.015,0.985)))),
            m:new Float64Array(s.E),v:new Float64Array(s.E)}));
          s.lines=s.colors.map(()=>[]);
        }
        const period=Math.max(5,Math.round(iters/5));
        let round=0;
        for(let t=0;t<iters;t++) {
          progress.phase='optimize';
          const tau=PAPER.tauStart*(PAPER.tauEnd/PAPER.tauStart)**(t/Math.max(1,iters-1));
          const adj=yield* evaluate(s,tau,true);
          progress.loss=adj.loss;update(s,adj);progress.iter=t+1;yield;
          if(s.ablation.research && !s.free && (t+1)%period===0 && t+1>=0.2*iters && t+1<=0.8*iters) {
            progress.phase='research';yield;
            yield* research(s,tau,(round++)%3);
          }
        }
        yield* gates(s,PAPER.tauEnd);
      } else if(method==='greedy' && s.E) {
        progress.phase='optimize';yield* greedy(s,progress);
      }
      progress.phase='finalize';yield;
      let K=0;
      const layers=s.colors.map((color,l)=>{
        const chords=[];
        for(let e=0;e<s.E;e++) {
          s.weights[l][e]=Number(s.weights[l][e]>0.5);
          if(s.weights[l][e]) chords.push(s.pairs[e]);
        }
        K+=chords.length;return {color:[...color],chords};
      });
      const image=yield* render(s), visual=yield* objective(image,s,false);
      const loss=visual.loss+(method==='mobius'?regular(s,K,0):0);
      result={image,K,B,loss,metrics:{ssim:visual.ssim,rgbErr:visual.rgbErr},layers,
        generatrices:s.lines.flatMap((row,layer)=>row.map(g=>({layer,...segment(g,s.scale)}))),
        pins:s.pins,mask:s.mask,seconds:0};
      progress.loss=loss; progress.phase='done';progress.done=true;
    }
    const work=run();
    return {
      step(maxMs) {
        if(progress.done) return {...progress};
        const start=now(), deadline=start+Math.max(0,maxMs);
        let attempted=false;
        while(!progress.done && now()+(attempted?quantum:0)<deadline) {
          const before=now();
          work.next();
          quantum=Math.max(quantum*0.8,now()-before);
          attempted=true;
        }
        elapsed+=now()-start;
        if(result) result.seconds=elapsed/1000;
        return {...progress};
      },
      result() {return result;}
    };
  }
  return {createJob,distanceGradient,objective,prepareLoss,PAPER};
})();
globalThis.StringArt={createJob:StringArtImplementation.createJob};
if(typeof module!=='undefined') module.exports=globalThis.StringArt;




