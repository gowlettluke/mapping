import {loadSeqViews,removeSeqMirrors} from './seq-weather.js';
import {CONFIG} from '../config.js';
import {json,request,imageFromBlob,canvas,clean,verifiedTime,checkAbort,pooled,errorText} from './utils.js';
import {queryArcgis} from './sources.js';
import {maskContains} from './raster.js';
import {safeImageUrl,cameraImageLinks} from './camera-images.js';
import {publicCameraImageType} from './camera-export.js';
import {signatureFromCanvas,sameNearbyPhoto} from './camera-similarity.js';
const captureKeys=new Set(['imagecapturedat','imagecapturetime','photocapturedat','photocapturetime','phototakenat','imageexifdatetimeoriginal']);
export function captureTime(props){for(const [key,value] of Object.entries(props||{}))if(captureKeys.has(key.toLowerCase().replace(/[^a-z0-9]/g,'')))return verifiedTime(value);return null;}
export const safeUrl=safeImageUrl;
export function externalPhotoLink(raw){const url=safeUrl(raw);if(!url)return '';const u=new URL(url);return [...u.searchParams.keys()].some(k=>/token|api.?key|signature|^sig$|^key$|x-amz|credential/i.test(k))?'':url;}
export function normaliseCameras(payload,source,label){const rows=Array.isArray(payload)?payload:payload.features||payload.webcams||payload.data||[];if(!Array.isArray(rows))throw new Error(label+' returned an unknown camera format');
  return rows.flatMap((f,index)=>{const p=f.properties||f,aliases=Object.fromEntries(Object.entries(p).map(([k,v])=>[k.toLowerCase().replace(/[^a-z0-9]/g,''),v])),point=f.geometry?.type==='Point'?f.geometry.coordinates:
    [Number(p.longitude??p.lon??p.lng??p.location?.longitude),Number(p.latitude??p.lat??p.location?.latitude)];
    const links=cameraImageLinks(p),baseId=f.id??p.camera_id??p.id??p.objectid??index,baseName=clean(p.Location_Name||p.location_name||p.description||p.name||p.title||aliases.cameraname||aliases.sitename||aliases.locationname||'Camera '+(index+1));
    return links.map((image,i)=>({id:source+':'+baseId+(links.length>1?':'+image.field:''),source,sourceLabel:label,
      name:baseName+(p._camera_view?' · '+clean(p._camera_view):links.length>1?' · view '+(i+1):''),point,url:image.url,capturedAt:captureTime(p)}));
  }).filter(c=>c.url&&c.point.length>=2&&c.point.every(Number.isFinite)&&Math.abs(c.point[0])<=180&&Math.abs(c.point[1])<=90);
}
// Compare links without changing the URL used to request or credit the image.
// Keep camera/view identifiers and reserved characters such as encoded slashes.
function cameraLinkKey(address){
  const url=new URL(address);
  url.hash='';
  for(const key of [...url.searchParams.keys()]){
    if(/^(?:_|timestamp|cachebust)$/i.test(key))url.searchParams.delete(key);
  }
  url.searchParams.sort();
  url.pathname=url.pathname.replace(/%[0-9a-f]{2}/gi,escape=>{
    const char=String.fromCharCode(parseInt(escape.slice(1),16));
    return /[a-z0-9._~-]/i.test(char)?char:escape.toUpperCase();
  });
  return url.href;
}
export function selectCameras(cameras,masks){
  const seen=new Set();
  return cameras.filter(c=>{
    if(!masks.some(mask=>maskContains(mask,c.point)))return false;
    const key=cameraLinkKey(c.url);
    if(seen.has(key))return false;
    seen.add(key);
    return true;
  }).sort((a,b)=>a.sourceLabel.localeCompare(b.sourceLabel)||a.name.localeCompare(b.name));
}
export async function discoverCameraCatalogue(connection,signal){
  checkAbort(signal);
  const notices=[],sources=[];
  const [collections,seq]=await Promise.all([
    connection.cameraCollections(signal),
    loadSeqViews(signal).catch(()=>{checkAbort(signal);notices.push('Local SEQ Weather catalogue unavailable.');return [];})
  ]);
  checkAbort(signal);
  let publicRows=[],trafficStatus='ok';
  try{publicRows=normaliseCameras(await json(CONFIG.publicSources.trafficCameras,{signal,timeout:12000}),'tmr','TMR traffic cameras');}
  catch{checkAbort(signal);try{publicRows=normaliseCameras(await queryArcgis(CONFIG.publicSources.cameraFallback,{signal}),'tmr','TMR traffic cameras');trafficStatus='fallback';}catch(e){checkAbort(signal);trafficStatus='unavailable';notices.push('TMR traffic cameras: '+errorText(e));}}
  sources.push({source:'tmr',status:trafficStatus,count:publicRows.length});
  const rows=[...publicRows];
  for(const c of collections){
    if(c.error){notices.push(c.label+': '+errorText(c.error));sources.push({source:c.key,status:'unavailable',count:0});continue;}
    try{const views=normaliseCameras(c.collection,c.key,c.label);rows.push(...views);sources.push({source:c.key,status:views.length?'ok':'empty',count:views.length});}
    catch(e){notices.push(errorText(e));sources.push({source:c.key,status:'unavailable',count:0});}
  }
  sources.push({source:'seq',status:seq.length?'ok':'unavailable',count:seq.length});
  checkAbort(signal);
  return {cameras:rows.concat(seq),notices,sources};
}
export async function discoverCameras(connection,masks,signal){
  const {cameras,notices}=await discoverCameraCatalogue(connection,signal);
  // Existing feeds win exact URL matches. Compare mirrors only inside the footprint.
  return {cameras:removeSeqMirrors(selectCameras(cameras,masks)),notices};
}
export const CAMERA_PHOTO_FILTERS={
  all:{label:'Include all cameras',maxHours:null,verifiedOnly:false},
  '1h':{label:'Exclude photos older than 1 hour',maxHours:1,verifiedOnly:false},
  '24h':{label:'Exclude photos older than 24 hours',maxHours:24,verifiedOnly:false},
  verified:{label:'Exclude unverified capture times',maxHours:null,verifiedOnly:true},
  'verified-1h':{label:'Only verified photos within 1 hour',maxHours:1,verifiedOnly:true},
  'verified-24h':{label:'Only verified photos within 24 hours',maxHours:24,verifiedOnly:true}
};
export function normalisePhotoFilter(value,profile='thunderstorm'){return Object.hasOwn(CAMERA_PHOTO_FILTERS,value)?value:profile==='flooding'?'all':'1h';}
export function photoEligibility(camera,now=Date.now(),filter='1h'){const parsed=camera.capturedAt instanceof Date?camera.capturedAt:verifiedTime(camera.capturedAt),verified=parsed&&Number.isFinite(+parsed)&&+parsed<=now+5*60000?parsed:null,rule=CAMERA_PHOTO_FILTERS[normalisePhotoFilter(filter)];
  if(rule.verifiedOnly&&!verified)return {included:false,reason:'unverified'};
  if(verified&&rule.maxHours!==null&&+verified<now-rule.maxHours*3600000)return {included:false,reason:'stale'};
  return {included:true,capturedAt:verified,reason:verified?'verified':'unknown'};
}
export function filterCameraPhotos(cameras,{filter,profile='thunderstorm',now=Date.now()}={}){
  const selected=normalisePhotoFilter(filter,profile);let stale=0,unverified=0;const included=cameras.filter(camera=>{const result=photoEligibility(camera,now,selected);if(!result.included){if(result.reason==='stale')stale++;else unverified++;}return result.included;});
  return {cameras:included,stale,unverified,filter:selected};
}
// Compare exact JPEGs and high-confidence nearby visual matches. Do this after filters and
// retrieval so a failed mirror never removes a working view. Keep display order.
function uniquePhotos(results){
  const best=new Map();
  const rank=r=>(r.photo.capturedAt?2:0)+(r.camera.source==='seq'?0:1);
  let duplicates=0;
  for(const entry of results){
    if(!entry.photo)continue;
    const key=entry.photo.data,previous=best.get(key);
    if(previous)duplicates++;
    if(!previous||rank(entry)>rank(previous))best.set(key,entry);
  }
  // Compare only surviving exact matches, in preference order. Never merge
  // transitively through a discarded image, or remove an ambiguous angle.
  const preferred=[...best.values()].sort((a,b)=>rank(b)-rank(a));
  const kept=[];
  for(const entry of preferred){
    if(kept.some(other=>sameNearbyPhoto(other,entry)))duplicates++;
    else kept.push(entry);
  }
  const survivors=new Set(kept);
  const included=results.filter(r=>survivors.has(r)).map(({signature,...entry})=>entry);
  return {included,duplicates,recovered:included.filter(r=>r.route==='print').length};
}
export async function retrievePhotos(cameras,{connection=null,signal,onProgress=()=>{},now=Date.now(),profile='thunderstorm',filter,audit=false}={}){
  checkAbort(signal);const selected=audit?'all':normalisePhotoFilter(filter,profile);
  async function loadPhoto(camera,eligibility){
    let image,route='direct',failure='invalid';
    try{
      let blob;
      try{
        const url=new URL(camera.url);if(connection?.sdk&&/(^|\.)arcgis\.com$/i.test(url.hostname))blob=(await connection.sdk.esriRequest(camera.url,{responseType:'blob',authMode:'no-prompt',timeout:20000,signal})).data;
        else blob=await(await request(camera.url,{signal,timeout:20000})).blob();
      }catch(error){
        checkAbort(signal);
        failure=error.name==='AbortError'||error.name==='TimeoutError'?'timeout':['TypeError','SecurityError','NetworkError'].includes(error.name)?'network':'source';
        // Do not retry an explicit HTTP refusal, timeout or arbitrary/private URL through a print service.
        if(failure!=='network'||!connection?.cameraImage||!publicCameraImageType(camera.url))throw error;
        failure='fallback';image=await connection.cameraImage(camera.url,signal);route='print';
      }
      checkAbort(signal);failure='invalid';
      if(route==='direct'){if(!blob?.size)throw new Error('Empty photograph');image=await imageFromBlob(blob);}
      if(!(image?.width>0&&image?.height>0))throw new Error('Photograph could not be decoded');
      const scale=Math.min(1,(audit?640:1000)/image.width,(audit?480:680)/image.height),c=canvas(Math.max(1,Math.round(image.width*scale)),Math.max(1,Math.round(image.height*scale))),ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(image,0,0,c.width,c.height);
      const data=c.toDataURL('image/jpeg',.80);checkAbort(signal);
      return {camera,route,signature:audit?null:signatureFromCanvas(c),photo:{data,width:c.width,height:c.height,capturedAt:eligibility.capturedAt,retrievedAt:new Date()}};
    }catch(error){checkAbort(signal);return {camera,excluded:'unavailable',failure};}
    finally{image?.close?.();}
  }
  let completed=0;
  const results=await pooled(cameras,4,async camera=>{
    checkAbort(signal);
    try{
      const eligible=photoEligibility(camera,now,selected);
      if(!eligible.included)return {camera,excluded:eligible.reason};
      const first=await loadPhoto(camera,eligible);
      if(audit||first.photo)return first;
      for(let mirror=camera.seqMirror;mirror;mirror=mirror.seqMirror){
        checkAbort(signal);
        const backup=photoEligibility(mirror,now,selected);
        if(!backup.included)continue;
        const alternate=await loadPhoto(mirror,backup);
        if(alternate.photo)return alternate;
      }
      return first;
    }finally{onProgress(++completed,cameras.length);}
  });
  if(audit)return {entries:results.map(({signature,...entry})=>entry)};
  return {...uniquePhotos(results),stale:results.filter(r=>r.excluded==='stale').length,unverified:results.filter(r=>r.excluded==='unverified').length,unavailable:results.filter(r=>r.excluded==='unavailable').length,failures:Object.fromEntries(['network','source','timeout','invalid','fallback'].map(reason=>[reason,results.filter(r=>r.failure===reason).length])),filter:selected};
}
export function markerPositions(points,width,height,spacing=28){const placed=[];for(const [ax,ay] of points){let picked=null;
  for(let attempt=0;attempt<4000;attempt++){const angle=attempt*2.39996323,r=attempt?spacing*.6*Math.sqrt(attempt):0,x=Math.max(16,Math.min(width-16,ax+Math.cos(angle)*r)),y=Math.max(16,Math.min(height-16,ay+Math.sin(angle)*r));if(!placed.some(p=>Math.hypot(p[0]-x,p[1]-y)<spacing)){picked=[x,y];break;}}
  if(!picked)throw new Error('Too many cameras to place distinct overview markers');placed.push(picked);
}return placed;}
