import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCameraAudit,zipFiles,crc32,uploadCameraAudit,collectCameraAudit,AUDIT_BRANCH} from '../js/camera-audit.js';
import {CONFIG} from '../config.js';
import {setCanvasFactory} from '../js/utils.js';

const now=new Date('2027-01-01T02:30:00.000Z'),bytes=Uint8Array.from([255,216,255,217]),data='data:image/jpeg;base64,'+Buffer.from(bytes).toString('base64');
const camera={id:'flood:1',source:'flood',name:'Bridge',sourceLabel:'Flood cameras',point:[152,-27],url:'https://private.example/image?token=SECRET'};
const photo={data,width:2,height:2,capturedAt:null,retrievedAt:now};
async function unzipStored(blob){
  const b=new Uint8Array(await blob.arrayBuffer()),v=new DataView(b.buffer),files=new Map();let o=0;
  while(v.getUint32(o,true)===0x04034b50){
    assert.equal(v.getUint16(o+8,true),0);const size=v.getUint32(o+18,true),n=v.getUint16(o+26,true),extra=v.getUint16(o+28,true),start=o+30+n+extra;
    const name=new TextDecoder().decode(b.subarray(o+30,o+30+n)),content=b.slice(start,start+size);
    assert.equal(v.getUint32(o+14,true),crc32(content));files.set(name,content);o=start+size;
  }
  assert.equal(v.getUint32(b.length-22,true),0x06054b50);assert.equal(v.getUint16(b.length-12,true),files.size);
  return files;
}
test('ZIP preserves duplicate JPEGs and unavailable entries without URLs or credentials',async()=>{
  const audit=buildCameraAudit([{camera,photo},{camera:{...camera,id:'seq:1',source:'seq'},photo},{camera:{...camera,id:'bcc:1'},excluded:'unavailable',failure:'source'}],[{source:'flood',status:'ok',count:3,url:'SECRET'}],now);
  const files=await unzipStored(audit.archive),manifest=JSON.parse(new TextDecoder().decode(files.get('manifest.json')));
  assert.equal(files.size,3);assert.deepEqual(files.get('images/00001.jpg'),files.get('images/00002.jpg'));
  assert.deepEqual(manifest.counts,{total:3,retrieved:2,unavailable:1});assert.equal(manifest.records[2].file,null);
  assert.doesNotMatch(JSON.stringify(manifest),/SECRET|private\.example/);assert.equal(audit.parts.length,1);
  assert.equal(crc32(new TextEncoder().encode('123456789')),0xcbf43926);
});
test('all-catalogue collection bypasses warning scope, age and duplicate filtering',async t=>{
  const seq={version:1,generatedAt:now.toISOString(),views:[{id:'fetch_1',label:'Mirror',point:[152,-27],credit:'Council',type:'flood',url:'https://data.seqweather.com/api/v1/image.php?camera=fetch_1&type=still'}]};
  const f=(id,point,url)=>({geometry:{type:'Point',coordinates:point},properties:{id,name:'Bridge',image_url:url,imageCapturedAt:'2020-01-01T00:00:00Z'}});
  const url='https://example.org/shared.jpg';
  const connection={cameraCollections:async()=>[{key:'flood',label:'Flood',collection:{features:[f('1',[152,-27],url),f('2',[145,-17],url)]}},{key:'bcc',label:'BCC',error:new Error('restricted URL token=SECRET')}]};
  t.mock.method(globalThis,'fetch',async input=>{
    if(input===CONFIG.publicSources.trafficCameras)return Response.json({features:[f('3',[153,-27],url)]});
    if(input.endsWith('/data/seq-weather-cameras.json'))return Response.json(seq);
    return new Response('jpeg');
  });
  const old=globalThis.createImageBitmap;globalThis.createImageBitmap=async()=>({width:640,height:480});t.after(()=>{globalThis.createImageBitmap=old;});
  setCanvasFactory((w,h)=>({width:w,height:h,getContext:()=>({drawImage(){},fillRect(){}}),toDataURL:()=>data}));
  const audit=await collectCameraAudit(connection);
  assert.deepEqual(audit.manifest.counts,{total:4,retrieved:4,unavailable:0});
  assert.equal(audit.manifest.sources.find(s=>s.source==='bcc').status,'unavailable');
  assert.equal(audit.manifest.records.filter(r=>r.source==='flood').length,2);
  assert.equal(audit.manifest.records[0].capturedAt,'2020-01-01T00:00:00.000Z');
  assert.doesNotMatch(JSON.stringify(audit.manifest),/SECRET|example\.org/);
});
test('GitHub upload is explicit, fixed to audit branch, never embeds the token in the archive',async()=>{
  const audit=buildCameraAudit([{camera,photo}],[],now),calls=[];
  const request=async(url,options)=>{
    calls.push({url,options});const body=JSON.parse(options.body);
    assert.equal(body.branch,AUDIT_BRANCH);assert.equal(options.headers.Authorization,'Bearer github_pat_fake');
    assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    assert.doesNotMatch(options.body,/github_pat_fake|SECRET/);
    assert.deepEqual(Buffer.from(body.content,'base64'),Buffer.from(await audit.archive.arrayBuffer()));
    return Response.json({content:{path:'camera-audits/'+audit.id+'/part-001.zip'},commit:{sha:'test'}},{status:201});
  };
  await assert.rejects(uploadCameraAudit(audit,'invalid',{request}),/fine-grained/);assert.equal(calls.length,0);
  const url=await uploadCameraAudit(audit,'github_pat_fake',{request});
  assert.match(url,/camera-audit-uploads\/camera-audits\//);assert.equal(audit.uploaded.size,1);
  await uploadCameraAudit(audit,'github_pat_fake',{request});assert.equal(calls.length,1);
});
test('failed upload does not mark an unconfirmed part as published',async()=>{
  const audit=buildCameraAudit([{camera,photo}],[],now);
  await assert.rejects(uploadCameraAudit(audit,'github_pat_fake',{request:async()=>new Response('',{status:403})}),/HTTP 403/);
  assert.equal(audit.uploaded.size,0);
});
