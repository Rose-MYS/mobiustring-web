(() => {
  'use strict';
  // Half-sample symmetric extension (including for one-pixel images).
  function reflect(i,n) {
    i=((i%(2*n))+2*n)%(2*n);
    return i<n ? i : 2*n-1-i;
  }
  function blur(input,w,h,sigma,radius) {
    const kernel=Float64Array.from({length:2*radius+1},(_,i)=>Math.exp(-0.5*((i-radius)/sigma)**2));
    const sum=kernel.reduce((a,b)=>a+b);
    for (let i=0;i<kernel.length;i++) kernel[i]/=sum;
    const tmp=new Float64Array(w*h), out=new Float64Array(w*h);
    for (let tap=0;tap<kernel.length;tap++) {
      const d=tap-radius,k=kernel[tap];
      for (let x=0;x<w;x++) {
        const sx=reflect(x+d,w);
        for (let y=0;y<h;y++) tmp[y*w+x]+=k*input[y*w+sx];
      }
      // Vertical pass is accumulated after all horizontal taps below.
    }
    for (let tap=0;tap<kernel.length;tap++) {
      for (let y=0;y<h;y++) {
        const row=w*reflect(y+tap-radius,h), dst=y*w, k=kernel[tap];
        for (let x=0;x<w;x++) out[dst+x]+=k*tmp[row+x];
      }
    }
    return out;
  }
  function gray(img) {
    return Float64Array.from({length:img.w*img.h},(_,p)=>
      0.299*img.data[3*p]+0.587*img.data[3*p+1]+0.114*img.data[3*p+2]);
  }
  function half(a,w,h) {
    const nw=Math.ceil(w/2), nh=Math.ceil(h/2), b=new Float64Array(nw*nh);
    for (let y=0;y<h;y++) for (let x=0;x<w;x++)
      b[(y>>1)*nw+(x>>1)]+=a[y*w+x]/(Math.min(2,w-(x&~1))*Math.min(2,h-(y&~1)));
    return b;
  }
  function ssim(a,b) {
    if (a.w===b.w && a.h===b.h &&
        (a.data===b.data || a.data.every((v,i)=>v===b.data[i]))) return 1;
    let x=gray(a),y=gray(b),{w,h}=a, score=0;
    for (let level=0;level<3;level++) {
      const window=f=>blur(f,w,h,1.5,5);
      const mx=window(x), my=window(y), xx=window(x.map(v=>v*v)), yy=window(y.map(v=>v*v));
      const xy=window(x.map((v,i)=>v*y[i]));
      let total=0;
      for (let i=0;i<x.length;i++) {
        const m=mx[i],n=my[i];
        total+=((2*m*n+0.0001)*(2*(xy[i]-m*n)+0.0009))/
          ((m*m+n*n+0.0001)*(xx[i]+yy[i]-m*m-n*n+0.0009));
      }
      score+=total/(3*x.length);
      if (level<2) { x=half(x,w,h); y=half(y,w,h); w=Math.ceil(w/2); h=Math.ceil(h/2); }
    }
    return score;
  }
  function rgbError(a,b) {
    const {w,h}=a;
    let sum=0;
    for (let c=0;c<3;c++) {
      const delta=new Float64Array(w*h);
      for (let p=0;p<delta.length;p++) delta[p]=a.data[3*p+c]-b.data[3*p+c];
      const smooth=blur(delta,w,h,2,6);
      for (const v of smooth) sum+=v*v;
    }
    return Math.sqrt(sum/(w*h*3));
  }
  const api={ssim,rgbError};
  globalThis.StringMetrics=api;
  if (typeof module !== 'undefined') module.exports=api;
})();

