import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectCameras,retrievePhotos} from '../js/cameras.js';
import {projectedBounds} from '../js/geometry.js';
import {setCanvasFactory} from '../js/utils.js';

const mask={extent:projectedBounds([152,-28,154,-26]),visible:[1],width:1,height:1};
const point=[153,-27.5];
const camera=(id,url,source='flood')=>({id,name:id,url,source,sourceLabel:source,point});
const still='https://data.seqweather.com/api/v1/image.php?camera=fetch_116&type=still';
const original=camera('original','https://example.org/bridge.jpg');
const mirror=camera('mirror',still,'seq');
const west=camera('west',still.replace('116','117'),'seq');

test('same links count once despite labels, fragments, parameter order or cache busting',()=>{
  const copy=camera('copy',still);
  const variant=camera('variant',still.replace('camera=fetch_116&type=still','type=still&camera=fetch_116&cacheBust=42#image'));
  const elsewhere={...original,point:[151,-27.5]};
  const selected=selectCameras([elsewhere,original,copy,mirror,variant,west],[mask,mask]);
  assert.deepEqual(selected.map(c=>c.id).sort(),['copy','original','west']);
  assert.equal(copy.url,still);
  assert.equal(selectCameras([camera('a','https://example.org/Br%69dge.jpg'),camera('b','https://example.org/Bridge.jpg')],[mask]).length,1);
});
test('URL matching preserves query camera IDs, view IDs, distinct filenames and paths',()=>{
  const urls=[still,west.url,'https://example.org/bridge.jpg?view=1','https://example.org/bridge.jpg?view=2',
    'https://example.org/bridge.jpg','https://example.org/Bridge.jpg','https://example.org/a/b.jpg','https://example.org/a%2Fb.jpg'];
  assert.equal(selectCameras(urls.map((url,i)=>camera(String(i),url)),[mask]).length,urls.length);
});

function mockPhotos(t){
  t.mock.method(globalThis,'fetch',async url=>{
    if(url===still)throw new TypeError('Blocked');
    if(url.endsWith('unavailable'))return new Response('',{status:403});
    return new Response(url===west.url?'west':'east');
  });
  const old=globalThis.createImageBitmap;
  globalThis.createImageBitmap=async blob=>({width:640,height:360,view:await blob.text()});
  t.after(()=>{globalThis.createImageBitmap=old;});
  setCanvasFactory((width,height)=>{
    let view;
    return {width,height,getContext:()=>({drawImage(image){view=image.view;},fillRect(){}}),
      toDataURL:()=> 'data:image/jpeg;base64,'+Buffer.from(view).toString('base64')};
  });
  return {cameraImage:async()=>({width:640,height:360,view:'east'})};
}
test('different links producing the same photo count once before map and PDF numbering',async t=>{
  const connection=mockPhotos(t),progress=[];
  const result=await retrievePhotos([mirror,west,original,camera('missing','https://example.org/unavailable')],
    {connection,filter:'all',onProgress:n=>progress.push(n)});
  assert.deepEqual(result.included.map(r=>r.camera.id),['west','original']);
  assert.equal(result.duplicates,1);
  assert.equal(result.recovered,0);
  assert.equal(result.unavailable,1);
  assert.equal(progress.at(-1),4);
});
test('filters run first and a verified copy of the same photo is preferred',async t=>{
  const connection=mockPhotos(t);
  const verified={...mirror,capturedAt:new Date(Date.now()-5000)};
  const all=await retrievePhotos([original,verified],{connection,filter:'all'});
  assert.deepEqual(all.included.map(r=>r.camera.id),['mirror']);
  assert.equal(all.duplicates,1);
  assert.equal(all.recovered,1);
  const filtered=await retrievePhotos([original,verified],{connection,filter:'verified'});
  assert.equal(filtered.unverified,1);
  assert.equal(filtered.duplicates,0);
  assert.equal(filtered.included.length,1);
});
