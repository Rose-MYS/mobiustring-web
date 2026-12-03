(() => {
  'use strict';
  const cache = new WeakMap();
  // Store immutable footprints, never weights/colors. Compare coordinates on reuse:
  // callers may edit a Float32Array between render and backward.
  function footprints(w,h,segs,sigma) {
    let old=cache.get(segs);
    if (old && old.w===w && old.h===h && old.sigma===sigma &&
        sameCoordinates(old.coords,segs)) return old;
    const offsets=new Uint32Array(segs.length/4+1);
    let pixels=new Uint32Array(1024), values=new Float32Array(1024), length=0;
    const margin=4*sigma, inv=-0.5/(sigma*sigma);
    for (let e=0;e<segs.length/4;e++) {
      const p=4*e,x0=segs[p],y0=segs[p+1],x1=segs[p+2],y1=segs[p+3];
      const dx=x1-x0,dy=y1-y0,den=dx*dx+dy*dy;
      const xmin=Math.max(0,Math.ceil(Math.min(x0,x1)-margin));
      const xmax=Math.min(w-1,Math.floor(Math.max(x0,x1)+margin));
      const ymin=Math.max(0,Math.ceil(Math.min(y0,y1)-margin));
      const ymax=Math.min(h-1,Math.floor(Math.max(y0,y1)+margin));
      for (let y=ymin;y<=ymax;y++) {
        let left=xmin,right=xmax;
        if (dy) {
          // Truncate the Gaussian strip at 4 sigma (exp(-8) < 4e-4): beyond that a
          // string is invisible, and the wider band only cost time. Forward and
          // backward share these footprints, so gradients stay exact for the
          // truncated kernel.
          const center=x0+(y-y0)*dx/dy, reach=4*sigma*Math.sqrt(den)/Math.abs(dy);
          left=Math.max(left,Math.ceil(center-reach)); right=Math.min(right,Math.floor(center+reach));
        }
        for (let x=left;x<=right;x++) {
          const t=den ? Math.max(0,Math.min(1,((x-x0)*dx+(y-y0)*dy)/den)) : 0;
          const d2=(x-x0-t*dx)**2+(y-y0-t*dy)**2;
          if (d2>16*sigma*sigma) continue;
          const f=Math.fround(Math.exp(inv*d2));
          if (length===pixels.length) {
            const a=new Uint32Array(length*2), b=new Float32Array(length*2);
            a.set(pixels); b.set(values); pixels=a; values=b;
          }
          pixels[length]=y*w+x; values[length++]=f;
        }
      }
      offsets[e+1]=length;
    }
    old={w,h,sigma,coords:segs.slice(),offsets,pixels,values};
    cache.set(segs,old);
    return old;
  }

  const frames = new WeakMap();

  function sameCoordinates(a,b) {
    for (let i=0;i<a.length;i++) if (a[i]!==b[i]) return false;
    return true;
  }

  // The optimizer repeatedly renders the same tile. Reuse transmissions and
  // prefix composites, including for the immediately following reverse pass.
  function forward(w,h,layers,opts) {
    let frame=frames.get(layers);
    if (!frame || frame.w!==w || frame.h!==h || frame.density!==opts.density) {
      frame={w,h,density:opts.density,white:new Float32Array(w*h*3).fill(1),stack:[]};
      frames.set(layers,frame);
    }
    const geometry=new Map();
    let lowerChanged=false, previous=frame.white;
    for (let l=0;l<layers.length;l++) {
      const layer=layers[l], weights=layer.weights;
      let f=geometry.get(layer.segs);
      if (!f) {
        f=footprints(w,h,layer.segs,opts.sigma);
        geometry.set(layer.segs,f);
      }
      let record=frame.stack[l];
      const fresh=!record || record.f!==f || record.weights.length!==weights.length;
      if (fresh) {
        record={f,weights:new Float32Array(weights.length),color:[],exposure:new Float64Array(w*h),
          trans:new Float64Array(w*h).fill(1),after:new Float32Array(w*h*3)};
        frame.stack[l]=record;
      }
      const changes=[];
      for (let e=0;e<weights.length;e++) if (weights[e]!==record.weights[e]) changes.push(e);
      const rebuild=fresh || changes.length>weights.length/10;
      const exposure=record.exposure;
      if (rebuild) {
        exposure.fill(0);
        for (let e=0;e<weights.length;e++) {
          const weight=weights[e];
          if (!weight) continue;
          for (let j=f.offsets[e];j<f.offsets[e+1];j++) exposure[f.pixels[j]]+=weight*f.values[j];
        }
      } else for (const e of changes) {
        const delta=weights[e]-record.weights[e];
        for (let j=f.offsets[e];j<f.offsets[e+1];j++) exposure[f.pixels[j]]+=delta*f.values[j];
      }
      if (fresh || changes.length) {
        for (let p=0;p<w*h;p++) record.trans[p]=Math.exp(-opts.density*exposure[p]);
        record.weights.set(weights);
      }
      lowerChanged=lowerChanged || fresh || changes.length>0 ||
        record.color.some((v,i)=>v!==layer.color[i]);
      if (lowerChanged) {
        const [r,g,b]=layer.color, after=record.after, trans=record.trans;
        for (let p=0;p<trans.length;p++) {
          const t=trans[p], a=1-t, i=3*p;
          after[i]=t*previous[i]+a*r;
          after[i+1]=t*previous[i+1]+a*g;
          after[i+2]=t*previous[i+2]+a*b;
        }
        record.color=layer.color.slice();
      }
      previous=record.after;
    }
    frame.stack.length=layers.length;
    return frame;
  }

  function renderLayers(w,h,layers,opts) {
    const frame=forward(w,h,layers,opts);
    const pixels=layers.length?frame.stack[layers.length-1].after:frame.white;
    return {w,h,data:pixels.slice()};
  }

  function backwardLayers(w,h,layers,opts,dImage) {
    const frame=forward(w,h,layers,opts), dWeights=[], dColors=[], fields=[];
    const adj=Float64Array.from(dImage.data instanceof Float32Array ? dImage.data : dImage);
    for (let l=layers.length-1;l>=0;l--) {
      const {trans}=frame.stack[l], before=l?frame.stack[l-1].after:frame.white;
      const layer=layers[l], color=[0,0,0], field=new Float64Array(w*h);
      for (let p=0;p<field.length;p++) {
        let dot=0;
        for (let c=0;c<3;c++) {
          const i=3*p+c, a=adj[i];
          color[c]+=a*(1-trans[p]);
          dot+=a*(layer.color[c]-before[i]);
          adj[i]=a*trans[p];
        }
        field[p]=dot*opts.density*trans[p];
      }
      dColors[l]=color;
      fields[l]=field;
      dWeights[l]=new Float32Array(layer.weights.length);
    }
    // All optimizer layers share footprints. Process up to four RGB/black layers
    // together so the large sparse kernel is read from memory just once.
    let l=0;
    while (l<layers.length) {
      const f=frame.stack[l].f;
      let count=1;
      while (count<4 && l+count<layers.length && frame.stack[l+count].f===f) count++;
      const a=fields[l], b=fields[l+1], c=fields[l+2], d=fields[l+3];
      for (let e=0;e<dWeights[l].length;e++) {
        let sa=0,sb=0,sc=0,sd=0;
        for (let j=f.offsets[e];j<f.offsets[e+1];j++) {
          const p=f.pixels[j],v=f.values[j];
          sa+=a[p]*v;
          if (count>=2) sb+=b[p]*v;
          if (count>=3) sc+=c[p]*v;
          if (count===4) sd+=d[p]*v;
        }
        dWeights[l][e]=sa;
        if (count>=2) dWeights[l+1][e]=sb;
        if (count>=3) dWeights[l+2][e]=sc;
        if (count===4) dWeights[l+3][e]=sd;
      }
      l+=count;
    }
    return {dWeights,dColors};
  }
  const api={renderLayers,backwardLayers};
  globalThis.StringRender=api;
  if (typeof module !== 'undefined') module.exports=api;
})();

