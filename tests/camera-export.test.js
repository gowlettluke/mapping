import test from 'node:test';
import assert from 'node:assert/strict';
import {publicCameraImageType,cameraPrintMap,renderCameraPrintImage} from '../js/camera-export.js';
import {retrievePhotos} from '../js/cameras.js';
import {setCanvasFactory} from '../js/utils.js';
const url='https://cameras.qldtraffic.qld.gov.au/Gold_Coast/springbrook_pacific-north.jpg',task='https://print.example/GPServer/Export%20Web%20Map%20Task';
const camera=(id,address=url)=>({id,name:id,url:address,capturedAt:null});
const metadata={executionType:'esriExecutionTypeSynchronous',parameters:[{name:'Web_Map_as_JSON'},{name:'Format',choiceList:['PNG32']}]};
function factory(width,height){const c={width,height,data:new Uint8ClampedArray(width*height*4).fill(255),toDataURL:()=> 'data:image/jpeg;base64,c3ludGhldGlj'};c.getContext=()=>({fillRect(){},drawImage(source){if(source.data)c.data.set(source.data);},getImageData:()=>({data:c.data})});return c;}
setCanvasFactory(factory);
function service(blank=false){const calls=[],source=factory(320,240);if(!blank)for(let i=0;i<source.data.length;i+=4){source.data[i]=10;source.data[i+1]=i%251;source.data[i+2]=20;}source.close=()=>{};return {calls,request:async(address,options)=>{calls.push({address,options});assert.equal(options.authMode,'no-prompt');if(address===task)return {data:metadata};if(address===task+'/execute')return {data:{results:[{dataType:'GPDataFile',value:{url:'https://print.example/photo.png'}}]}};assert.equal(address,'https://print.example/photo.png');return {data:source};}};}
test('QLDTraffic print fallback remains limited to public HTTPS still images',()=>{
  assert.equal(publicCameraImageType(url),'image/jpeg');assert.equal(publicCameraImageType(url.replace('.jpg','.png')),'image/png');
  for(const bad of [url+'?token=secret',url+'#x',url.replace('https:','http:'),url.replace('qld.gov.au','qld.gov.au.evil.example'),url.replace('https://','https://user:pass@'),url.replace('.jpg','.html'),'https://private.example/camera.jpg'])assert.equal(publicCameraImageType(bad),null);
  const {width,height,webMap}=cameraPrintMap(url,320,240),symbol=webMap.operationalLayers[0].featureCollection.layers[0].layerDefinition.drawingInfo.renderer.symbol;
  assert.deepEqual([width,height],[320,240]);assert.equal(symbol.url,url);assert.equal(symbol.contentType,'image/jpeg');assert.equal(symbol.width*600/72,320);
  assert.throws(()=>cameraPrintMap(url,0,240),/dimensions/);
});
test('camera print exports real JPEG symbol at its original aspect ratio, rejects blank output',async()=>{
  const s=service(),image=await renderCameraPrintImage({url,printTask:task,request:s.request,dimensions:async()=>[320,240]});assert.deepEqual([image.width,image.height],[320,240]);assert.equal(s.calls.length,3);const query=s.calls[1].options.query;assert.equal(query.Layout_Template,'MAP_ONLY');assert.equal(query.Format,'PNG32');assert.equal(JSON.parse(query.Web_Map_as_JSON).operationalLayers[0].featureCollection.layers[0].layerDefinition.drawingInfo.renderer.symbol.url,url);
  const blank=service(true);await assert.rejects(renderCameraPrintImage({url,printTask:task,request:blank.request,dimensions:async()=>[320,240]}),/readable camera photograph/);
});
test('CORS-style failure recovers a public camera, preserves unknown time, and retains partial results',async t=>{
  const old=globalThis.fetch,progress=[];t.after(()=>{globalThis.fetch=old;});
  globalThis.fetch=async()=>{throw new TypeError('Failed to fetch');};const s=service();let count=0;
  const connection={cameraImage:async(value,signal)=>{count++;return renderCameraPrintImage({url:value,signal,printTask:task,request:s.request,dimensions:async()=>[320,240]});}};
  const result=await retrievePhotos([camera('public'),camera('private','https://private.example/image.jpg')],{connection,filter:'all',onProgress:n=>progress.push(n)});
  assert.equal(count,1);assert.equal(result.recovered,1);assert.equal(result.unavailable,1);assert.equal(result.failures.network,1);assert.equal(result.included[0].camera.id,'public');assert.equal(result.included[0].photo.capturedAt,null);assert.equal(result.included[0].photo.width,320);assert.equal(progress.at(-1),2);
});
test('explicit refusal, capture-time exclusion and cancellation cannot trigger fallback',async t=>{
  const old=globalThis.fetch;t.after(()=>{globalThis.fetch=old;});let count=0;const connection={cameraImage:async()=>{count++;throw new Error('must not call');}};
  globalThis.fetch=async()=>new Response('Forbidden',{status:403});
  const refused=await retrievePhotos([camera('refused')],{connection,filter:'all'});assert.equal(refused.failures.source,1);
  const excluded=await retrievePhotos([camera('unknown')],{connection,filter:'verified'});assert.equal(excluded.unverified,1);
  const controller=new AbortController();globalThis.fetch=async()=>{controller.abort();throw new TypeError('Failed to fetch');};await assert.rejects(retrievePhotos([camera('cancelled')],{connection,filter:'all',signal:controller.signal}),{name:'AbortError'});assert.equal(count,0);
});
test('print failure remains an omission and direct retrieval does not call fallback',async t=>{
  const old={fetch:globalThis.fetch,createImageBitmap:globalThis.createImageBitmap};t.after(()=>Object.assign(globalThis,old));let count=0;const connection={cameraImage:async()=>{count++;throw new Error('print failed');}};
  globalThis.fetch=async()=>{throw new TypeError('Failed to fetch');};const failed=await retrievePhotos([camera('failed')],{connection,filter:'all'});assert.equal(failed.failures.fallback,1);assert.equal(failed.included.length,0);
  globalThis.fetch=async()=>new Response('image');globalThis.createImageBitmap=async()=>factory(320,240);const direct=await retrievePhotos([camera('direct')],{connection,filter:'all'});assert.equal(direct.included.length,1);assert.equal(direct.recovered,0);assert.equal(count,1);
});

const saltGully='https://public.disasterwatch-iotp.com.au/prospectpublicimages/1545/Salt%20Gully%20Crossing.jpeg';
test('DisasterWatch accepts public camera stills with encoded spaces and numeric site IDs only',()=>{
  assert.equal(publicCameraImageType(saltGully),'image/jpeg');
  assert.equal(publicCameraImageType(saltGully.replace('1545/Salt%20Gully%20Crossing.jpeg','42/Bridge_2-North.PNG')),'image/png');
  for(const bad of [
    saltGully+'?token=secret',saltGully+'#fragment',saltGully.replace('https:','http:'),
    saltGully.replace('https://','https://user:pass@'),saltGully.replace('.au/','.au:8080/'),
    saltGully.replace('.au/','.au.example/'),saltGully.replace('prospectpublicimages','private'),
    saltGully.replace('1545','other'),saltGully.replace('1545','1545/subfolder'),
    saltGully.replace('%20','%2F'),saltGully.replace('%20','%252f'),saltGully.replace('%20','%3F'),
    saltGully.replace('.jpeg','.html'),saltGully.replace('Salt','../Salt')
  ])assert.equal(publicCameraImageType(bad),null,bad);
});

const warrillCreek='https://portal.sightmaster.com.au/latest/4934';
test('Sightmaster fallback accepts only unsigned HTTPS latest-image URLs with a numeric camera ID',()=>{
  assert.equal(publicCameraImageType(warrillCreek),'image/jpeg');
  assert.equal(publicCameraImageType(warrillCreek.replace('4934','123')),'image/jpeg');
  for(const bad of [
    warrillCreek+'?token=secret',warrillCreek+'#fragment',warrillCreek.replace('https:','http:'),
    warrillCreek.replace('https://','https://user:pass@'),warrillCreek.replace('.au/','.au:8080/'),
    warrillCreek.replace('.au/','.au.example/'),warrillCreek.replace('latest','private'),
    warrillCreek.replace('4934',''),warrillCreek+'a',warrillCreek+'.jpg',warrillCreek+'/extra',
    warrillCreek+'%2Fextra',warrillCreek.replace('4934','%34%39%33%34')
  ])assert.equal(publicCameraImageType(bad),null,bad);
});

const carpentaria='https://akcl5hth66.execute-api.ap-southeast-2.amazonaws.com/dev/latest/carpentaria?placeName=';
const flinders='https://bgnve882ji.execute-api.ap-southeast-2.amazonaws.com/production/latest/Carpentaria?placeName=Flinders+River';
test('Carpentaria production URL keeps its exact host, stage, path case and single place name',()=>{
  for(const address of [flinders,flinders.replace('+','%20')]){
    const {webMap}=cameraPrintMap(address,1280,720);
    assert.equal(webMap.operationalLayers[0].featureCollection.layers[0].layerDefinition.drawingInfo.renderer.symbol.url,address);
  }
  for(const bad of [
    flinders.replace('bgnve882ji','akcl5hth66'),flinders.replace('bgnve882ji','anotherapi'),
    flinders.replace('production','dev'),flinders.replace('Carpentaria','carpentaria'),
    flinders.replace('production/latest/Carpentaria','dev/latest/carpentaria'),
    flinders+'&token=secret',flinders+'&placeName=Two',flinders+'%26key%3Dsecret',flinders+'#extra'
  ])assert.equal(publicCameraImageType(bad),null,bad);
});

test('only Carpentaria retries a temporary 502 once, without sending HTTP errors to print',async t=>{
  const old={fetch:globalThis.fetch,createImageBitmap:globalThis.createImageBitmap};
  t.after(()=>Object.assign(globalThis,old));
  const calls=[];
  let exports=0;
  const connection={cameraImage:async()=>{exports++;throw new Error('unexpected export');}};
  const run=address=>retrievePhotos([camera('test',address)],{connection,filter:'all'});
  const badGateway=()=>new Response('Temporary failure',{status:502});
  globalThis.createImageBitmap=async()=>factory(320,240);
  globalThis.fetch=async address=>{calls.push(address);return calls.length===2?new Response('image'):badGateway();};
  assert.equal((await run(flinders)).included.length,1);
  assert.deepEqual(calls,[flinders,flinders]);
  assert.equal((await run(flinders)).failures.source,1);
  assert.equal((await run(url)).failures.source,1);
  assert.deepEqual(calls,[flinders,flinders,flinders,flinders,url]);
  assert.equal(exports,0);
});

test('Carpentaria allows one place name on the exact public still endpoint and keeps its original encoding',()=>{
  for(const place of ['Jenny+Lind','Jenny%20Lind','Caudaroy','Little+Bynoe','Flinders+River','Walkers+Creek+1','Walkers+Creek+2']){
    const address=carpentaria+place;
    const {width,height,webMap}=cameraPrintMap(address,1280,720);
    assert.deepEqual([width,height],[1000,563]);
    const symbol=webMap.operationalLayers[0].featureCollection.layers[0].layerDefinition.drawingInfo.renderer.symbol;
    assert.equal(symbol.url,address);
    assert.equal(symbol.contentType,'image/jpeg');
  }
  const good=carpentaria+'Jenny+Lind';
  for(const bad of [
    carpentaria,carpentaria+'%20',good+'&token=bad',good+'&placeName=Two',good+'#fragment',
    good.replace('https:','http:'),good.replace('https://','https://user:pass@'),
    good.replace('akcl5hth66','anotherapi'),good.replace('.com/','.com.example/'),
    good.replace('.com/','.com:8080/'),good.replace('latest','history'),good.replace('carpentaria','other'),
    good.replace('placeName','url'),good+'%26token%3Dx',good+'%2Fextra',good+'%252Fextra',
    carpentaria+'https://example.org',carpentaria+'../other',good+'?extra',good+'&'
  ])assert.equal(publicCameraImageType(bad),null,bad);
});

for(const [name,address] of [['Salt Gully Crossing',saltGully],['Warrill Creek',warrillCreek],
  ['Flinders River',flinders],['Jenny Lind Creek',carpentaria+'Jenny+Lind'],['Corduroy Creek',carpentaria+'Caudaroy']]){
  test(name+' survives a browser fetch failure but an explicit refusal stays excluded',async t=>{
    const old=globalThis.fetch;t.after(()=>{globalThis.fetch=old;});
    const s=service(),connection={cameraImage:(url,signal)=>renderCameraPrintImage({
      url,signal,printTask:task,request:s.request,dimensions:async()=>[320,240]
    })};
    const cameras=[camera(name,address)];
    globalThis.fetch=async()=>{throw new TypeError('Failed to fetch');};
    const result=await retrievePhotos(cameras,{connection,profile:'flooding',filter:'all'});
    assert.equal(result.recovered,1);
    assert.equal(result.unavailable,0);
    assert.equal(result.included[0].camera.url,address);
    assert.equal(result.included[0].photo.capturedAt,null);
    const map=JSON.parse(s.calls[1].options.query.Web_Map_as_JSON);
    const symbol=map.operationalLayers[0].featureCollection.layers[0].layerDefinition.drawingInfo.renderer.symbol;
    assert.equal(symbol.url,address);
    assert.equal(symbol.contentType,'image/jpeg');
    const before=s.calls.length;
    globalThis.fetch=async()=>new Response('Forbidden',{status:403});
    const refused=await retrievePhotos(cameras,{connection,profile:'flooding',filter:'all'});
    assert.equal(refused.failures.source,1);
    assert.equal(s.calls.length,before);
  });
}
