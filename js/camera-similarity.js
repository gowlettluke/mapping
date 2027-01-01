import {canvas} from './utils.js';

// Fixed-size RGB thumbnail: independent of source resolution and JPEG encoding.
export function photoSignature(rgba,width,height){
  if(!rgba||rgba.length!==48*36*4||width<=0||height<=0)return null;
  const rgb=new Uint8Array(48*36*3),luma=new Float32Array(48*36);
  let sum=0,squares=0,edges=0;
  for(let i=0;i<luma.length;i++){
    const j=i*4,k=i*3;
    if(rgba[j+3]<250)return null;
    rgb[k]=rgba[j];rgb[k+1]=rgba[j+1];rgb[k+2]=rgba[j+2];
    const y=(rgba[j]*.299+rgba[j+1]*.587+rgba[j+2]*.114);
    luma[i]=y;sum+=y;squares+=y*y;
    if(i%48&&Math.abs(y-luma[i-1])>=12)edges++;
    if(i>=48&&Math.abs(y-luma[i-48])>=12)edges++;
  }
  const mean=sum/luma.length,sd=Math.sqrt(Math.max(0,squares/luma.length-mean*mean));
  // Dark, washed-out and low-detail frames are ambiguous: do not merge them.
  return mean>=25&&mean<=235&&sd>=18&&edges>=100?{rgb,aspect:width/height}:null;
}

export function sameNearbyPhoto(a,b){
  const s=a.signature,t=b.signature;
  if(!s||!t||Math.abs(Math.log(s.aspect/t.aspect))>.035)return false;
  const p=a.camera.point,q=b.camera.point;
  if(!p||!q||!p.every(Number.isFinite)||!q.every(Number.isFinite))return false;
  if(Math.hypot((p[0]-q[0])*Math.cos((p[1]+q[1])*Math.PI/360),p[1]-q[1])*111320>200)return false;
  let total=0,changed=0;
  for(let i=0;i<s.rgb.length;i+=3){
    const dr=Math.abs(s.rgb[i]-t.rgb[i]),dg=Math.abs(s.rgb[i+1]-t.rgb[i+1]),db=Math.abs(s.rgb[i+2]-t.rgb[i+2]);
    total+=dr+dg+db;
    if(Math.max(dr,dg,db)>20)changed++;
  }
  return total/s.rgb.length<=7&&changed/(s.rgb.length/3)<=.08;
}

export function signatureFromCanvas(source){
  try{
    const thumb=canvas(48,36),ctx=thumb.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(source,0,0,48,36);
    return photoSignature(ctx.getImageData(0,0,48,36).data,source.width,source.height);
  }catch{return null;} // Keep the valid photograph if pixel inspection is unavailable.
}
