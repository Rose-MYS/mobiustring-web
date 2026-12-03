'use strict';
const fs=require('node:fs');
const path=require('node:path');
const zlib=require('node:zlib');
const os=require('node:os');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const T=require('../src/targets');
const O=require('../src/optimize');
const M=require('../src/metrics');
const root=path.resolve(__dirname,'..'), dataDir=path.join(root,'data');
const notice='由 tools/run-benchmark.js 生成，勿手改';
const seed=0;
function chunk(tag,body) {
  const type=Buffer.from(tag), out=Buffer.alloc(body.length+12);
  out.writeUInt32BE(body.length); type.copy(out,4); body.copy(out,8);
  let crc=0xffffffff;
  for(const value of out.subarray(4,-4)) {
    crc^=value;
    for(let bit=0;bit<8;bit++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  out.writeUInt32BE((~crc)>>>0,out.length-4);
  return out;
}
function png(file,{w,h,data}) {
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);
  header[8]=8;header[9]=2;
  const rows=Buffer.alloc((3*w+1)*h);
  for(let y=0;y<h;y++) for(let i=0;i<3*w;i++)
    rows[y*(3*w+1)+1+i]=Math.round(255*Math.max(0,Math.min(1,data[y*3*w+i])));
  fs.writeFileSync(path.join(root,file),Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),
    chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]));
}
function runCase({target,B,method,off,date}) {
  const ablation=off?{[off]:false}:{}, name=[target,B,method,off].filter(Boolean).join('_');
  const img=T.makeTarget(target);
  if(B===128 && method==='mobius') png('data/img/'+target+'_target.png',img);
  const job=O.createJob({target:img,B,method,ablation,seed});
  let next=Date.now()+20000;
  for(;;) {
    const p=job.step(150);
    if(p.done) break;
    if(Date.now()>=next) {
      fs.writeSync(1,name+' '+p.phase+' '+p.iter+'/'+p.iters+'\n'); next=Date.now()+20000;
    }
  }
  const r=job.result(),image='data/img/'+name+'.png';
  const ssim=M.ssim(img,r.image),rgbErr=M.rgbError(img,r.image);
  if(Math.abs(ssim-r.metrics.ssim)>1e-8 || Math.abs(rgbErr-r.metrics.rgbErr)>1e-8)
    throw Error('Objective/measurement mismatch in '+name);
  png(image,r.image);
  return {_generated:notice,seed,date,target,B,method,ablation,K:r.K,ssim,rgbErr,seconds:r.seconds,image};
}
function row(r) {
  return [r.target,r.B,r.method,Object.keys(r.ablation)[0]||'full',r.K,r.ssim.toFixed(6),
    r.rgbErr.toFixed(6),r.seconds.toFixed(2)].join('\t');
}
async function main() {
  fs.mkdirSync(path.join(dataDir,'img'),{recursive:true});
  const date=new Date().toISOString(), cases=[];
  for(const target of T.NAMES) {
    for(const B of [128,256,512]) for(const method of ['mobius','greedy']) cases.push({target,B,method,date});
    for(const off of ['generatrix','seam','research','count']) cases.push({target,B:512,method:'mobius',off,date});
  }
  const results=new Array(cases.length),start=Date.now();
  // 续跑：BENCH_RESUME=1 时读已有的 data/results.json，同一组（图、预算、方法、消融）已跑过就沿用，
  // 只补没跑完的（整机内存吃紧时进程可能被系统停掉，已完成的每一行都已写盘）。
  if(process.env.BENCH_RESUME==='1' && fs.existsSync(path.join(dataDir,'results.json'))) {
    const old=JSON.parse(fs.readFileSync(path.join(dataDir,'results.json'),'utf8'));
    cases.forEach((c,id)=>{
      const hit=old.find(r=>r.target===c.target && r.B===c.B && r.method===c.method &&
        (Object.keys(r.ablation||{})[0]||null)===(c.off||null));
      if(hit) results[id]=hit;
    });
    console.log('RESUME',results.filter(Boolean).length+'/'+cases.length,'已完成，沿用');
  }
  let cursor=0;
  async function workerLoop() {
    while(cursor<cases.length) {
      const id=cursor++, spec=cases[id];
      if(results[id]) continue;
      console.log('START',id+1+'/'+cases.length,spec.target,spec.B,spec.method,spec.off||'full');
      results[id]=await new Promise((resolve,reject)=>{
        const worker=new Worker(__filename,{workerData:spec});
        worker.once('message',resolve);worker.once('error',reject);
        worker.once('exit',code=>{if(code) reject(Error('Benchmark worker exited '+code));});
      });
      console.log(row(results[id]));
      // Publish completed rows as a valid array even if a later worker fails.
      save(results.filter(Boolean));
    }
  }
  function save(completed) {
    const json=JSON.stringify(completed,null,2);
    fs.writeFileSync(path.join(dataDir,'results.json'),json+'\n');
    fs.writeFileSync(path.join(dataDir,'results.js'),'// '+notice+'\nglobalThis.STRINGART_OFFLINE_RESULTS = '+json+';\n');
  }
  // 并行数默认 2（4 个并行时整机内存吃紧被系统停掉过），可用环境变量 BENCH_WORKERS 改。
  const workers=Math.max(1,Math.min(Number(process.env.BENCH_WORKERS)||2,os.availableParallelism()));
  await Promise.all(Array.from({length:workers},workerLoop));
  console.log('target\tB\tmethod\tablation\tK\tssim\trgbErr\tseconds');
  results.forEach(r=>console.log(row(r)));
  console.log('wall seconds',((Date.now()-start)/1000).toFixed(2));
}
if(isMainThread) main().catch(err=>{console.error(err);process.exitCode=1;});
else parentPort.postMessage(runCase(workerData));

