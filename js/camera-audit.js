import {discoverCameraCatalogue,retrievePhotos} from './cameras.js';
import {checkAbort} from './utils.js';

// JPEGs are already compressed; a ZIP with stored entries avoids a new
// third-party script dependency. No image URLs, credentials or raw layer metadata.
const encoder=new TextEncoder();
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;
  return n>>>0;
});
export function crc32(bytes){
  let c=0xffffffff;
  for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);
  return (c^0xffffffff)>>>0;
}
function record(size,fill){const b=new Uint8Array(size);fill(new DataView(b.buffer));return b;}
export function zipFiles(files){
  const local=[],central=[];let offset=0,centralSize=0;
  if(files.length>65535)throw new Error('Too many ZIP entries.');
  for(const {name,bytes} of files){
    const path=encoder.encode(name),length=bytes.length,crc=crc32(bytes);
    if(offset+length+path.length+30>0xffffffff||path.length>65535)throw new Error('ZIP exceeds supported size.');
    const h=record(30,v=>{v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(12,33,true);v.setUint32(14,crc,true);v.setUint32(18,length,true);v.setUint32(22,length,true);v.setUint16(26,path.length,true);});
    const d=record(46,v=>{v.setUint32(0,0x02014b50,true);v.setUint16(4,20,true);v.setUint16(6,20,true);v.setUint16(8,0x800,true);v.setUint16(14,33,true);v.setUint32(16,crc,true);v.setUint32(20,length,true);v.setUint32(24,length,true);v.setUint16(28,path.length,true);v.setUint32(42,offset,true);});
    local.push(h,path,bytes);central.push(d,path);offset+=30+path.length+length;centralSize+=46+path.length;
  }
  if(offset+centralSize+22>0xffffffff)throw new Error('ZIP exceeds supported size.');
  const end=record(22,v=>{v.setUint32(0,0x06054b50,true);v.setUint16(8,files.length,true);v.setUint16(10,files.length,true);v.setUint32(12,centralSize,true);v.setUint32(16,offset,true);});
  return new Blob([...local,...central,end],{type:'application/zip'});
}
function decodePhoto(data){
  const m=/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(data||'');
  if(!m)return null;
  try{return Uint8Array.from(atob(m[1]),c=>c.charCodeAt(0));}catch{return null;}
}
function label(value){return String(value??'').replace(/[\r\n\t]/g,' ').slice(0,500);}
export function buildCameraAudit(entries,sources,generatedAt=new Date()){
  const records=[],images=[];
  entries.forEach((entry,i)=>{
    const camera=entry.camera||{},photo=entry.photo,bytes=decodePhoto(photo?.data);
    const file=bytes?'images/'+String(i+1).padStart(5,'0')+'.jpg':null;
    const row={index:i+1,id:label(camera.id),source:label(camera.source),name:label(camera.name),sourceLabel:label(camera.sourceLabel),
      point:Array.isArray(camera.point)?camera.point.slice(0,2).map(Number):null,
      capturedAt:photo?.capturedAt?.toISOString?.()||null,retrievedAt:photo?.retrievedAt?.toISOString?.()||null,
      file,width:bytes?photo.width:null,height:bytes?photo.height:null,
      status:bytes?'retrieved':'unavailable',failure:bytes?null:label(entry.failure||entry.excluded||'invalid')};
    records.push(row);
    if(bytes)images.push({name:file,bytes});
  });
  const manifest={version:1,generatedAt:generatedAt.toISOString(),scope:'all feeds; no warning, age or duplicate filtering',
    counts:{total:records.length,retrieved:images.length,unavailable:records.length-images.length},
    sources:sources.map(({source,status,count})=>({source:label(source),status:label(status),count:Number(count)})),records};
  const manifestFile={name:'manifest.json',bytes:encoder.encode(JSON.stringify(manifest,null,2))};
  const files=[manifestFile,...images],archive=zipFiles(files);
  // Keep GitHub uploads comfortably below individual browser/repository limits.
  // Each part has the complete manifest; image filenames are globally unique.
  const maxPart=12*1024*1024,groups=[];let group=[],size=manifestFile.bytes.length+256;
  for(const image of images){
    if(group.length&&size+image.bytes.length+128>maxPart){groups.push(group);group=[];size=manifestFile.bytes.length+256;}
    group.push(image);size+=image.bytes.length+128;
  }
  if(group.length||!groups.length)groups.push(group);
  const parts=groups.length===1?[archive]:groups.map(g=>zipFiles([manifestFile,...g]));
  const id=generatedAt.toISOString().replace(/[^0-9]/g,'');
  return {id,manifest,archive,parts,uploaded:new Set()};
}
export async function collectCameraAudit(connection,{signal,onProgress=()=>{}}={}){
  onProgress({phase:'catalogue'});
  const {cameras,sources}=await discoverCameraCatalogue(connection,signal);
  checkAbort(signal);
  if(!cameras.length)throw new Error('No camera entries were returned from any feed.');
  onProgress({phase:'photos',done:0,total:cameras.length});
  const {entries}=await retrievePhotos(cameras,{connection,signal,audit:true,onProgress:(done,total)=>onProgress({phase:'photos',done,total})});
  checkAbort(signal);
  onProgress({phase:'packaging'});
  return buildCameraAudit(entries,sources);
}
export const AUDIT_BRANCH='camera-audit-uploads';
export const AUDIT_REPO='gowlettluke/mapping';
export const AUDIT_FOLDER_URL='https://github.com/'+AUDIT_REPO+'/tree/'+AUDIT_BRANCH+'/camera-audits';
async function base64(blob){
  const bytes=new Uint8Array(await blob.arrayBuffer()),chunks=[];
  // Divisible by 3 so intermediate base64 chunks never contain padding.
  for(let i=0;i<bytes.length;i+=24576)chunks.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))));
  return chunks.join('');
}
export async function uploadCameraAudit(audit,token,{signal,onProgress=()=>{},request=fetch}={}){
  if(!/^github_pat_[A-Za-z0-9_]+$/.test(token))throw new Error('Enter a fine-grained GitHub personal access token for this repository.');
  if(!audit?.parts?.length||!/^\d{17}$/.test(audit.id))throw new Error('Generate an audit ZIP first.');
  for(let i=0;i<audit.parts.length;i++){
    checkAbort(signal);
    if(audit.uploaded.has(i))continue;
    const name='part-'+String(i+1).padStart(3,'0')+'.zip';
    const path='camera-audits/'+audit.id+'/'+name;
    const content=await base64(audit.parts[i]);checkAbort(signal);
    const res=await request('https://api.github.com/repos/'+AUDIT_REPO+'/contents/'+path,{
      method:'PUT',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},
      credentials:'omit',redirect:'error',cache:'no-store',signal,
      body:JSON.stringify({message:'Camera visual audit '+audit.id+' '+name+' [skip ci]',content,branch:AUDIT_BRANCH})
    });
    if(res.status!==201)throw new Error('GitHub upload failed (HTTP '+res.status+'). Check repository access, token permissions and branch. Uploaded parts are retained; retry remaining parts or download the ZIP.');
    const result=await res.json();
    if(result?.content?.path!==path||!result?.commit?.sha)throw new Error('GitHub did not confirm the uploaded file.');
    audit.uploaded.add(i);
    onProgress(audit.uploaded.size,audit.parts.length);
  }
  return AUDIT_FOLDER_URL+'/'+audit.id;
}
