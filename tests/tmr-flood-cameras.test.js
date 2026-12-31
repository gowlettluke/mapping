import test from 'node:test';
import assert from 'node:assert/strict';
import {CONFIG} from '../config.js';
import {discoverCameras,filterCameraPhotos} from '../js/cameras.js';
import {cameraPrintMap,publicCameraImageType} from '../js/camera-export.js';
import {FEEDS,readyForMaps} from '../js/connections.js';
import {projectedBounds} from '../js/geometry.js';

const src=CONFIG.publicSources;
const mask={extent:projectedBounds([152,-28.5,154,-26]),width:1,height:1,visible:[1]};
const host='https://d1synbbfyqh5q5.cloudfront.net';
const image=host+'/Flood_Cameras/South_Coast/bridge-east.jpg';
const other=image.replace('east','west');
const feature=(id,url,point=[153,-27.7])=>({
  type:'Feature',geometry:{type:'Point',coordinates:point},
  properties:{id,description:'Bridge '+id,url:'https://api.qldtraffic.qld.gov.au/v1/floodcams/'+id,image_url:url}
});
const list=(...features)=>({type:'FeatureCollection',features});
const connection={cameraCollections:async()=>[{key:'flood',label:'Queensland flood cameras',collection:list(feature(10,image.replace(host,'https://cameras.qldtraffic.qld.gov.au')+'?timestamp=1'))}]};
function feeds(t,reply){
  const calls=[];
  t.mock.method(globalThis,'fetch',async value=>{
    calls.push(value);
    if(value===src.trafficCameras)return Response.json(list(feature(7,'https://cameras.qldtraffic.qld.gov.au/Metropolitan/traffic.jpg')));
    if(value===src.floodCameras)return reply();
    throw new Error('Unexpected external request');
  });
  return calls;
}
test('optional flood feed adds only new in-scope views and never fetches a photograph during discovery',async t=>{
  assert.equal(new URL(src.floodCameras).pathname,'/v1/floodcams');
  assert.equal(new URL(src.floodCameras).search,new URL(src.trafficCameras).search);
  assert.ok(FEEDS.some(f=>f.id==='floodCameras'&&!f.required));
  assert.ok(readyForMaps(new Map(['warning','radar','lgas'].map(key=>[key,{status:'ok'}]))));
  const calls=feeds(t,()=>Response.json(list(feature(1,image),feature(2,other),feature(3,other+'?_=2'),
    feature(4,host+'/Flood_Cameras/North/test.jpg',[146,-19]),feature(5,null),feature(6,other,[0,0]),null)));
  const result=await discoverCameras(connection,[mask]);
  assert.equal(calls.length,2);
  assert.deepEqual(result.cameras.map(c=>c.source).sort(),['flood','tmr','tmr-flood']);
  const extra=result.cameras.find(c=>c.source==='tmr-flood');
  assert.equal(extra.url,other);
  assert.equal(extra.capturedAt,null);
  assert.match(result.notices.join(' '),/1 additional/);
  assert.equal(filterCameraPhotos(result.cameras,{filter:'all'}).cameras.length,3);
  assert.equal(filterCameraPhotos(result.cameras,{filter:'verified'}).cameras.length,0);
});
test('unavailable or unusable flood feed leaves the original sources intact',async t=>{
  const replies=[new Response('',{status:503}),Response.json(list(feature(1,''))),Response.json({}),Response.json(list())];
  feeds(t,()=>replies.shift());
  while(replies.length){
    const result=await discoverCameras(connection,[mask]);
    assert.deepEqual(result.cameras.map(c=>c.source).sort(),['flood','tmr']);
    assert.match(result.notices.join(' '),/TMR flood cameras.*unavailable/i);
  }
});
test('camera refresh reads the new list each time and respects cancellation',async t=>{
  let n=0;
  feeds(t,()=>Response.json(list(feature(22,n++?other:image))));
  assert.equal((await discoverCameras(connection,[mask])).cameras.length,2);
  assert.equal((await discoverCameras(connection,[mask])).cameras.length,3);
  await assert.rejects(discoverCameras(connection,[mask],AbortSignal.abort()),{name:'AbortError'});
});
test('TMR flood still export accepts only the documented public CloudFront distribution and flood image path',()=>{
  assert.equal(publicCameraImageType(image),'image/jpeg');
  assert.equal(cameraPrintMap(image,640,480).webMap.operationalLayers[0].featureCollection.layers[0].layerDefinition.drawingInfo.renderer.symbol.url,image);
  for(const bad of [image.replace('https:','http:'),image.replace('d1synbbfyqh5q5','other'),image.replace('Flood_Cameras','private'),image+'?key=x',image+'#token',image.replace('east','%2f'),image.replace('.jpg','.html')])assert.equal(publicCameraImageType(bad),null);
});
