import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {seqViews,removeSeqMirrors} from '../js/seq-weather.js';
import {discoverCameras,filterCameraPhotos,retrievePhotos,selectCameras} from '../js/cameras.js';
import {publicCameraImageType,cameraPrintMap} from '../js/camera-export.js';
import {projectedBounds} from '../js/geometry.js';
import {CONFIG} from '../config.js';
import {setCanvasFactory} from '../js/utils.js';

const catalogue=JSON.parse(await readFile(new URL('../data/seq-weather-cameras.json',import.meta.url),'utf8'));
const views=seqViews(catalogue);
const mask=box=>({extent:projectedBounds(box),width:1,height:1,visible:[1]});
const state=mask([137,-30,155,-9]);
const burpengary=mask([152.98,-27.18,152.99,-27.17]);
const camera=views.find(c=>c.id==='seq:fetch_116');
const connection={cameraCollections:async()=>[]};
const feed=(t,local,traffic=[])=>{
  const requests=[];
  t.mock.method(globalThis,'fetch',async url=>{
    requests.push(url);
    if(url===CONFIG.publicSources.trafficCameras)return Response.json({features:traffic});
    if(url.endsWith('/data/seq-weather-cameras.json'))return Response.json(local);
    throw new Error('Unexpected photo request');
  });
  return requests;
};

test('catalogue has only camera metadata, valid public stills and credits, never a stored capture time',()=>{
  assert.ok(views.length>0);
  assert.equal(new Set(views.map(c=>c.url)).size,views.length);
  assert.equal(selectCameras(views,[state]).length,views.length);
  assert.ok(views.some(c=>c.name==='Knobby - North West'));
  assert.ok(views.every(c=>c.sourceLabel.includes('©')&&c.capturedAt===null&&publicCameraImageType(c.url)==='image/jpeg'));
  assert.ok(!('river_stations' in catalogue));
  assert.equal(filterCameraPhotos(views,{filter:'verified'}).cameras.length,0);
  assert.equal(filterCameraPhotos(views,{profile:'flooding'}).cameras.length,views.length);
});
test('discovery reads local data and keeps only in-scope stills without downloading photos',async t=>{
  const requests=feed(t,catalogue);
  const result=await discoverCameras(connection,[burpengary]);
  assert.equal(requests.length,2);
  assert.deepEqual(result.notices,[]);
  assert.deepEqual(result.cameras,[camera]);
  assert.match(camera.sourceLabel,/Moreton Bay City Council/);
  const hole=await discoverCameras(connection,[{...burpengary,visible:[0]}]);
  assert.equal(hole.cameras.length,0);
});
test('URL and name matches prefer original feeds only inside the warning',async t=>{
  const traffic={geometry:{type:'Point',coordinates:camera.point},properties:{description:'Other label',image_url:camera.url}};
  feed(t,catalogue,[traffic]);
  const result=await discoverCameras(connection,[burpengary]);
  assert.deepEqual(result.cameras.map(c=>c.source),['tmr']);
  const first={...camera,name:'Hill Rd · view 1',source:'flood'};
  const same={...camera,name:'Hill Road',point:[camera.point[0]+0.0003,camera.point[1]]};
  const angle={...same,name:'Hill Road #2'},different={...same,name:'Other Road'},far={...same,point:[153,-27.2]};
  assert.deepEqual(removeSeqMirrors([first,same,angle,different,far]),[first,angle,different,far]);
  assert.deepEqual(removeSeqMirrors([{...first,name:'Hill Rd · view 2'},same,angle]).map(c=>c.name),['Hill Rd · view 2','Hill Road']);
});
test('missing or invalid catalogue never disables other feeds',async t=>{
  feed(t,{...catalogue,views:[{...catalogue.views[0],url:'https://invalid.example/image.jpg'}]},[
    {geometry:{type:'Point',coordinates:camera.point},properties:{description:'Existing',image_url:'https://example.org/a.jpg'}}
  ]);
  const result=await discoverCameras(connection,[burpengary]);
  assert.equal(result.cameras[0].name,'Existing');
  assert.match(result.notices.join(' '),/catalogue unavailable/);
  await assert.rejects(discoverCameras(connection,[burpengary],AbortSignal.abort()),{name:'AbortError'});
});
test('SEQ print fallback permits only immediate stills with the correct host, ID and parameters',async t=>{
  const {url}=camera;
  for(const bad of [url+'#x',url+'&token=x',url.replace('still','gif'),url.replace('fetch_116','fetch_x'),
    url.replace('https:','http:'),url.replace('data.','user@data.'),url.replace('image.php','image_frames.php'),
    url.replace('.com/','.com.example/'),url.replace('image.php','camera_image.php')])
    assert.equal(publicCameraImageType(bad),null,bad);
  assert.equal(cameraPrintMap(url,640,360).webMap.operationalLayers[0].featureCollection.layers[0].layerDefinition.drawingInfo.renderer.symbol.url,url);
  let prints=0;
  const options={filter:'all',connection:{cameraImage:async u=>{assert.equal(u,url);prints++;return {width:640,height:360};}}};
  setCanvasFactory(()=>({getContext:()=>({drawImage(){},fillRect(){}}),toDataURL:()=> 'data:image/jpeg;base64,dGVzdA=='}));
  const fetch=t.mock.method(globalThis,'fetch',async()=>{throw new TypeError('Network');});
  assert.equal((await retrievePhotos([camera],options)).recovered,1);
  fetch.mock.mockImplementation(async()=>new Response('Forbidden',{status:403}));
  assert.equal((await retrievePhotos([camera],options)).failures.source,1);
  assert.equal(prints,1);
});
