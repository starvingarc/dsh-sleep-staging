// Deep sleep stager (round-2 frozen ensemble D+E+R: spectral and waveform convolutions, bidirectional GRU).
// Gain-free: inputs are centred per night in the log domain, so the result does not depend on the device's
// amplitude scale. Weights are in model/deep.f32.gz (little-endian float32), layout in model/deep.json.
// The numeric part below is the frozen portable implementation, checked against NumPy (see test/engine.mjs).
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { createHash } from "node:crypto"

const checksum = "d97039d810a4e1a8076d38b349dfd6151857ba44893cf97722f20477a2b886d5"
const F=Float32Array, D=Float64Array
const sat=x=>Math.min(3.5,Math.max(-3.5,x))
function quantile(v,p) {
  v.sort()
  const i=(v.length-1)*p,l=Math.floor(i),u=Math.ceil(i)
  return v[l]+(i-l)*(v[u]-v[l])
}
const win=D.from({length:200},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/199))
const cs=D.from({length:128},(_,i)=>Math.cos(2*Math.PI*i/256))
const sn=D.from({length:128},(_,i)=>-Math.sin(2*Math.PI*i/256))
const rev=Uint8Array.from({length:256},(_,i)=>{
  let n=0
  for(let b=0;b<8;b++){n=n*2+(i&1);i>>=1}
  return n
})
function logFrame(x,start,r,im,P,edges,out,t) {
  let mu=0
  for(let j=0;j<200;j++)mu+=x[start+j]
  mu/=200
  im.fill(0)
  for(let j=0;j<200;j++)r[rev[j]]=(x[start+j]-mu)*win[j]
  for(let j=200;j<256;j++)r[rev[j]]=0
  for(let w=1;w<256;w*=2){
    const d=128/w
    for(let i=0;i<256;i+=2*w){
      for(let k=0;k<w;k++){
        const a=i+k,b=a+w,c=cs[k*d],s=sn[k*d]
        const re=c*r[b]-s*im[b],ii=s*r[b]+c*im[b]
        r[b]=r[a]-re; im[b]=im[a]-ii; r[a]+=re; im[a]+=ii
      }
    }
  }
  for(let j=1;j<edges[edges.length-1];j++)P[j]=r[j]*r[j]+im[j]*im[j]
  for(let j=0;j<out.length;j++){
    let q=0
    for(let b=edges[j];b<edges[j+1];b++)q+=P[b]
    out[j][t]=.5*Math.log(Math.max(1e-50,q/(edges[j+1]-edges[j])))
  }
}
function channel(input,idx,edges,res,epochs){
  if(!input)return
  if(input.length!==epochs*3000)throw Error("Channel length mismatch")
  const x=D.from(input,a=>Number.isFinite(a)?a:0)
  if(idx && !x.some(a=>a!==x[0]))return
  const T=epochs*29,K=edges.length-1,offset=[0,40,56][idx]
  const z=Array.from({length:K},()=>new D(T))
  const r=new D(256),im=new D(256),p=new D(128),level=new D(T)
  for(let t=0;t<T;t++){
    logFrame(x,Math.floor(t/29)*3000+(t%29)*100,r,im,p,edges,z,t)
    for(let j=0;j<6;j++)level[t]+=z[j][t]
    level[t]/=6
    if(idx)res[t*64+61+idx]=1
  }
  const thr=quantile(level.slice(),.85)-4.5
  const med=new D(K),tmp=new D(T)
  for(let j=0;j<K;j++){
    let n=0
    for(let t=0;t<T;t++)if(level[t]>thr)tmp[n++]=z[j][t]
    med[j]=quantile(tmp.subarray(0,n),.5)
  }
  if(idx===2){
    let equal=0
    for(let i=0;i<x.length;i++)if(i%3000 && x[i]===x[i-1])equal++
    if(med[K-1]-med[0]<-7 || equal>.95*epochs*2999){
      for(let t=0;t<T;t++){
        let s=0,i=Math.floor(t/29)*3000+(t%29)*100
        for(let j=0;j<200;j++)s+=x[i+j]
        tmp[t]=s/200
      }
      const m=quantile(tmp.slice(),.5),scale=Math.max(1e-25,2*quantile(tmp.map(a=>Math.abs(a-m)),.5))
      for(let t=0;t<T;t++)res.fill(sat((tmp[t]-m)/scale),t*64+56,t*64+62)
      return
    }
  }
  const mid=quantile(med.slice(),.5)
  for(let j=0;j<K;j++){
    const bias=.15*Math.max(-3,Math.min(3,med[j]-mid))-med[j]
    for(let t=0;t<T;t++)res[t*64+offset+j]=sat(z[j][t]+bias)
  }
}
function features(eeg,eog,emg,arch){
  if(!eeg || !eeg.length || eeg.length%3000)throw Error('Expected whole 30s epochs')
  const N=eeg.length/3000, res=new F(N*29*64)
  for(const [i,ch] of [eeg,eog,emg].entries())channel(ch,i,arch.preprocess.band_edges_exclusive_end[i],res,N)
  return res
}
function mul(x,i,W,b,m,n,y,o,relu){
  for(let j=0,w=0;j<n;j++){
    let sum=b[j]
    for(let k=i;k<i+m;k++)sum+=x[k]*W[w++]
    y[o+j]=relu?Math.max(sum,0):sum
  }
}
function waveform(eeg,N){
  const y=new D(N*1500),tmp=new D(1601),rms=new D(N*15)
  const x=D.from(eeg,a=>Number.isFinite(a)?a:0)
  for(let t=0;t<N;t++){
    const a=t*3000,o=t*1500
    for(let i=0;i<1500;i++){
      const j=a+2*i
      y[o+i]=(x[Math.max(a,j-2)]+4*x[Math.max(a,j-1)]+6*x[j]+4*x[j+1]+x[Math.min(a+2999,j+2)])/16
    }
    for(let i=0;i<1600;i++)tmp[i+1]=tmp[i]+y[o+Math.min(1499,Math.max(0,i-50))]
    for(let i=0;i<1500;i++){
      y[o+i]-=(tmp[i+101]-tmp[i])/101
      rms[Math.floor((o+i)/100)]+=y[o+i]*y[o+i]
    }
  }
  for(let i=0;i<rms.length;i++)rms[i]=Math.sqrt(rms[i]/100)
  const thr=quantile(rms,.85)*.01,good=rms.filter(v=>v>thr)
  const scale=Math.max(1e-25,good.length?quantile(good,.5):1)
  return F.from(y,v=>Math.min(7,Math.max(-7,v/scale)))
}
function embeddings(x,N,w,raw){
  const e=new F(N*128),pool=new F(raw?320:192)
  // [input channels, output channels, kernel, stride, pad, length]
  const layers=[[1,16,25,5,10,300],[16,32,7,3,2,100],[32,48,5,2,2,50],[48,64,5,2,2,25],[64,64,3,2,1,13]]
  const frames=[new F(1520),new F(304*16),new F(104*32),new F(54*48),new F(27*64),new F(13*64)]
  const buf=[new F(31*64),new F(31*64),new F(17*64),new F(10*96)]
  for(let t=0;t<N;t++){
    buf[0].set(x.subarray(t*1856,(t+1)*1856),64)
    for(let l=0;l<3;l++){
      const L=[29,15,8][l],c=l===2?96:64,stride=l===0?1:2
      const W=w['conv'+l+'.weight'],b=w['conv'+l+'.bias']
      for(let i=0;i<L;i++)mul(buf[l],i*stride*64,W,b,192,c,buf[l+1],(i+1)*c,true)
    }
    pool.fill(0)
    for(let i=1;i<=8;i++)for(let j=0;j<96;j++){
      const q=buf[3][i*96+j]
      pool[j]+=q*.125;pool[j+96]=Math.max(pool[j+96],q)
    }
    if(raw){
      frames[0].set(raw.subarray(t*1500,t*1500+1500),10)
      for(let l=0;l<5;l++){
        const [inc,c,k,stride,pad,len]=layers[l]
        const W=w['raw'+l+'.weight'],b=w['raw'+l+'.bias']
        const next=l===4?0:layers[l+1][4]
        for(let j=0;j<len;j++)mul(frames[l],j*stride*inc,W,b,inc*k,c,frames[l+1],(j+next)*c,true)
      }
      for(let i=0;i<13;i++)for(let j=0;j<64;j++){
        const q=frames[5][i*64+j]
        pool[192+j]+=q/13
        pool[256+j]=Math.max(pool[256+j],q)
      }
    }
    mul(pool,0,w['fc.weight'],w['fc.bias'],pool.length,128,e,t*128,true)
  }
  return e
}
function gru(x,N,l,w){
  const o=new F(N*160),m=l===0?128:160
  for(let d=0;d<2;d++){
    const suffix='_l'+l+(d?'_reverse':'')
    const Wi=w['rnn.weight_ih'+suffix],Wh=w['rnn.weight_hh'+suffix]
    const bi=w['rnn.bias_ih'+suffix],bh=w['rnn.bias_hh'+suffix]
    const a=new F(240),b=new F(240),h=new F(80)
    for(let i=0;i<N;i++){
      const t=d?N-1-i:i
      mul(x,t*m,Wi,bi,m,240,a,0,false)
      mul(h,0,Wh,bh,80,240,b,0,false)
      for(let j=0;j<80;j++){
        const r=1/(1+Math.exp(-a[j]-b[j])),z=1/(1+Math.exp(-a[j+80]-b[j+80]))
        const n=Math.tanh(a[j+160]+r*b[j+160])
        o[t*160+d*80+j]=h[j]=n+z*(h[j]-n)
      }
    }
  }
  return o
}
function normalize(x,stride,K,temporal){
  const N=x.length/stride,out=x.slice()
  for(let j=0;j<K;j++){
    let mu=0,v=0
    for(let i=j;i<x.length;i+=stride)mu+=x[i]
    mu/=N
    for(let i=j;i<x.length;i+=stride)v+=(x[i]-mu)**2
    const factor=temporal?1/Math.sqrt(v/N+.05):.8/Math.max(.35,Math.sqrt(v/N))
    for(let i=j;i<x.length;i+=stride)out[i]=temporal?(x[i]-mu)*factor:sat((x[i]-mu)*factor)
  }
  return out
}
// The result is a flat Float32Array [epoch*5+stage] in W, N1, N2, N3, R order.
function predictFlat(arch,weights,eeg,eog=null,emg=null){
  if(arch.mode==='single'){eog=null;emg=null}
  if(weights instanceof Map)weights=Object.fromEntries(weights)
  const x=features(eeg,eog,emg,arch),N=eeg.length/3000,result=new F(N*5)
  const cache=new Map(),raw=arch.options.some(o=>o.wave)?waveform(eeg,N):null
  for(const [index,prefix] of arch.prefixes.entries()){
    const w={}
    for(const k of Object.keys(weights))if(k.startsWith(prefix))w[k.slice(prefix.length)]=weights[k]
    const opts=arch.options[index]
    if(!cache.has(prefix)){
      let a=embeddings(opts.standard?normalize(x,64,62,false):x,N,w,opts.wave?raw:null)
      if(opts.temporal)a=normalize(a,128,128,true)
      for(let i=0;i<2;i++)a=gru(a,N,i,w)
      const base=new F(N*5)
      for(let i=0;i<N;i++)mul(a,i*160,w['head.weight'],w['head.bias'],160,5,base,i*5,false)
      cache.set(prefix,base)
    }
    const z=new F(5),logits=cache.get(prefix).slice()
    if(opts.adjust)for(let step=0;step<4;step++){
      const avg=new D(5)
      for(let i=0;i<N;i++){
        z.set(logits.subarray(i*5,i*5+5))
        const M=Math.max(...z)
        let total=0
        for(let j=0;j<5;j++){z[j]=Math.exp(z[j]-M);total+=z[j]}
        for(let j=0;j<5;j++)avg[j]+=z[j]/total/N
      }
      mul(avg,0,w.correction,new F(5),5,5,z,0,false)
      for(let i=0;i<N*5;i++)logits[i]+=z[i%5]
    }
    for(let i=0;i<N;i++){
      z.set(logits.subarray(i*5,i*5+5))
      const M=Math.max(...z)
      let s=0
      for(let j=0;j<5;j++){z[j]=Math.exp(z[j]-M);s+=z[j]}
      for(let j=0;j<5;j++)result[i*5+j]+=z[j]/(s*arch.prefixes.length)
    }
  }
  return result
}

let loaded = null
export function deepModel() {
  if (loaded) return loaded
  const meta = JSON.parse(readFileSync(new URL("../model/deep.json", import.meta.url), "utf8"))
  const bytes = readFileSync(new URL("../model/deep.f32.gz", import.meta.url))
  if (createHash("sha256").update(bytes).digest("hex") !== checksum || meta.weights_sha256 !== checksum)
    throw Error("Invalid packaged model")
  const raw = gunzipSync(bytes, { maxOutputLength: 4 * meta.float32 })
  if (raw.length !== 4 * meta.float32) throw Error("Invalid packaged model")
  const all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length))
  const weights = {}
  let at = 0
  for (const [key, shape] of meta.shapes) {
    const n = shape.reduce((a, b) => a * b, 1)
    weights[key] = all.subarray(at, at + n)
    at += n
  }
  if (at !== meta.float32) throw Error("Invalid packaged model")
  loaded = { meta, weights }
  return loaded
}

// eeg, eog, emg: Float32Array at 100 Hz covering the same whole 30 s epochs; eog/emg may be null.
// Returns one row of five probabilities (W, N1, N2, N3, R) per epoch. Needs the whole run: offline only.
export function deepStage(eeg, eog = null, emg = null) {
  const { meta, weights } = deepModel()
  const arch = {
    mode: eog || emg ? "psg" : "single",
    prefixes: meta.prefixes,
    options: meta.options,
    preprocess: { band_edges_exclusive_end: meta.band_edges },
  }
  const flat = predictFlat(arch, weights, eeg, eog, emg)
  return Array.from({ length: flat.length / 5 }, (_, i) => Array.from(flat.subarray(5 * i, 5 * i + 5)))
}
