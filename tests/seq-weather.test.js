import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {seqViews,removeSeqMirrors} from '../js/seq-weather.js';
import {discoverCameras,filterCameraPhotos,retrievePhotos,selectCameras} from '../js/cameras.js';
import {publicCameraImageType,cameraPrintMap} from '../js/camera-export.js';
import {projectedBounds} from '../js/geometry.js';
import {cameraPdf} from '../js/pdf.js';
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
test('PDF retains council credits and direct links without naming or linking the mirror',()=>{
  const text=[],links=[],now=new Date();
  class Pdf {
    constructor(){
      return new Proxy({
        text:value=>text.push(value),splitTextToSize:value=>[value],
        link:(x,y,w,h,target)=>links.push(target)
      },{get:(obj,key)=>obj[key]??(()=>{})});
    }
  }
  const direct={source:'flood',sourceLabel:'Queensland flood cameras',name:'Salt Gulley Crossing',url:'https://example.org/camera.jpg'};
  const photo={width:320,height:180,retrievedAt:now};
  const photos=[...views,direct].map(camera=>({camera,photo}));
  cameraPdf({jsPDF:Pdf,snapshot:{generated:now,scopeLabel:'Test area'},photos,overview:photo});
  const report=text.flat().join('\n');
  assert.doesNotMatch(report,/seq\s*weather/i);
  assert.match(report,/\(c\) Logan City Council/);
  assert.match(report,/Weather camera - Thanks to Clearstream Broadband/);
  assert.ok(report.includes(direct.sourceLabel));
  assert.deepEqual(links.filter(l=>l.url).map(l=>l.url),[direct.url]);
  assert.ok(links.some(l=>l.pageNumber===2));
  assert.ok(views.every(c=>c.sourceLabel.includes('SEQ Weather')&&c.url.includes('data.seqweather.com')));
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
  assert.deepEqual(removeSeqMirrors([first,same,angle,different,far]),[{...first,seqMirror:same},angle,different,far]);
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

test('Logan report keeps one camera per numbered bridge and retains different crossings',async t=>{
  const examples=[
    ['fetch_213','1.23 Kilmoylar Road Bridge - Riverbend'],
    ['fetch_214','1.24 Undullah Road at Cochranes Bridge - Cedar Grove']
  ];
  const local={...catalogue,views:catalogue.views.filter(v=>['fetch_213','fetch_214','fetch_239'].includes(v.id))};
  const features=examples.map(([id,name],i)=>{
    const [lon,lat]=views.find(c=>c.id==='seq:'+id).point;
    return {geometry:{type:'Point',coordinates:[lon+.0002,lat]},properties:{id,Location_Name:name,image_url:'https://example.org/bridge'+i+'.jpg'}};
  });
  const requests=feed(t,local);
  const arcgis={cameraCollections:async()=>[{key:'flood',label:'Queensland flood cameras',collection:{features}}]};
  const result=await discoverCameras(arcgis,[state]);
  assert.deepEqual(result.cameras.map(c=>c.name),['Kilmoylar Road Bridge - Riverbend','Undullah Road at Cochranes Bridge - Cedar Grove','Coulson Crossing Bridge - Coulson']);
  assert.equal(requests.length,2);
  const outside=await discoverCameras(arcgis,[mask([152.93490,-27.841,152.93505,-27.840])]);
  assert.deepEqual(outside.cameras.map(c=>c.id),['seq:fetch_213']);
});

test('numbered names preserve different views, actual road numbers and distant cameras',()=>{
  const site=views.find(c=>c.id==='seq:fetch_213');
  const arc={...site,source:'flood',id:'arcgis:1',name:'1.23 '+site.name};
  for(const other of [site.name+' #2',site.name+' - West','23 '+site.name,'1.23 km '+site.name]){
    assert.equal(removeSeqMirrors([arc,{...site,name:other}]).length,2);
  }
  assert.equal(removeSeqMirrors([arc,{...site,point:[153,-27.8]}]).length,2);
  const third=views.filter(c=>c.name.startsWith('Third Avenue at Scrubby Creek'));
  assert.equal(third.length,2);
  const first={...third[0],source:'flood',name:'1.02 '+third[0].name};
  assert.deepEqual(removeSeqMirrors([first,...third]).map(c=>c.name),[third[0].name,third[1].name]);
});

test('one numbered camera downloads the mirror only when needed and allowed by the active filter',async t=>{
  const seq=views.find(c=>c.id==='seq:fetch_214');
  const arc={...seq,id:'flood:1',source:'flood',sourceLabel:'Queensland flood cameras',url:'https://example.org/bridge.jpg',
    name:'1.24 '+seq.name,capturedAt:new Date()};
  const merged=removeSeqMirrors([seq,arc]);
  assert.equal(merged.length,1);
  let available=true;
  const calls=[];
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url);
    if(url===arc.url&&!available)return new Response('',{status:503});
    return new Response('photo');
  });
  const old=globalThis.createImageBitmap;
  globalThis.createImageBitmap=async()=>({width:320,height:180});
  t.after(()=>{globalThis.createImageBitmap=old;});
  setCanvasFactory(()=>({getContext:()=>({drawImage(){},fillRect(){}}),toDataURL:()=> 'data:image/jpeg;base64,dGVzdA=='}));
  const direct=await retrievePhotos(merged,{filter:'all'});
  assert.equal(direct.included[0].camera.url,arc.url);
  assert.deepEqual(calls,[arc.url]);
  available=false;
  calls.length=0;
  const progress=[];
  const backup=await retrievePhotos(merged,{filter:'all',onProgress:(n,total)=>progress.push([n,total])});
  assert.deepEqual(calls,[arc.url,seq.url]);
  assert.deepEqual(progress,[[1,1]]);
  assert.equal(backup.included.length,1);
  assert.equal(backup.included[0].camera,seq);
  assert.equal(backup.included[0].photo.capturedAt,null);
  calls.length=0;
  const verified=await retrievePhotos(merged,{filter:'verified'});
  assert.deepEqual(calls,[arc.url]);
  assert.equal(verified.included.length,0);
  assert.equal(verified.unavailable,1);
});

test('titles omit council catalogue codes while retaining street numbers, distances and angles',()=>{
  const names=['1.23 Bridge Road · view 2','1.24 River Road #2','23 Bridge Road','1.23 km North','1.24 m East','Bruce Highway 1'];
  const rows=names.map(name=>({...camera,name,source:'flood'}));
  const titles=removeSeqMirrors(rows).map(c=>c.name);
  assert.deepEqual(titles,['Bridge Road · view 2','River Road #2',...names.slice(2)]);
  assert.equal(rows[0].name,names[0]);
});

test('Boonah lists Salt Gulley once, keeping the SEQ Weather image as a backup',async t=>{
  const salt=views.find(c=>c.id==='seq:fetch_15');
  const council='https://public.disasterwatch-iotp.com.au/prospectpublicimages/1545/Salt%20Gully%20Crossing.jpeg';
  const feature={geometry:{type:'Point',coordinates:[152.6888,-27.9968]},properties:{Location_Name:'Salt Gulley Crossing',image_url:council}};
  const arcgis={cameraCollections:async()=>[{key:'flood',label:'Queensland flood cameras',collection:{features:[feature]}}]};
  feed(t,catalogue);
  const {cameras}=await discoverCameras(arcgis,[mask([152.687,-27.998,152.690,-27.995])]);
  assert.equal(cameras.length,1);
  assert.equal(cameras[0].name,'Salt Gulley Crossing');
  assert.equal(cameras[0].url,council);
  assert.deepEqual(cameras[0].seqMirror,salt);
  const original={...cameras[0],seqMirror:undefined};
  const moved={...original,point:[152.690,-27.9968]};
  assert.equal(removeSeqMirrors([moved,salt]).length,1);
  assert.equal(removeSeqMirrors([{...moved,url:'https://example.org/other.jpg'},salt]).length,2);
  assert.equal(removeSeqMirrors([{...original,name:'Salt Gulley Crossing - West',url:'https://example.org/west.jpg'},salt]).length,2);
  assert.equal(removeSeqMirrors([{...original,name:'Salt Gully Crossing',url:'https://example.org/replacement.jpg'},salt]).length,1);
  assert.deepEqual(removeSeqMirrors([salt]),[salt]);
});

test('a longer location label matches either way within 75 m and retains a usable backup',()=>{
  const short='King John Creek';
  const long='King John Creek - Caboolture Beachmere Road, Beachmere';
  const point=[153,-27.5];
  const arc={...camera,source:'flood',id:'arc:1',url:'https://example.org/road.jpg',point};
  for(const [a,b] of [[short,long],[long,short],['Bielefeld Bridge','Bielefeld Bridge, Marburg'],
    ['1.02 Kilmoylar Rd Bridge','Kilmoylar Road Bridge (Riverbend)'],['Camp Cable Rd Jimboomba','Camp Cable Road']]){
    const original={...arc,name:a};
    const seq={...camera,name:b,point:[153,point[1]+74/111320]};
    for(const rows of [[original,seq],[seq,original]]){
      const result=removeSeqMirrors(rows);
      assert.equal(result.length,1,a+' / '+b);
      assert.equal(result[0].id,arc.id);
      assert.equal(result[0].seqMirror.url,seq.url);
    }
    assert.equal(removeSeqMirrors([original,{...seq,point:[153,point[1]+76/111320]}]).length,2);
  }
});
test('extended names never swallow separate directions, numbers, angles or nearby road low points',()=>{
  const original={...camera,source:'flood',name:'Kings Bridge'};
  for(const suffix of [' #2',' - Boonah #2',' · view 2',' - Camera B',' - A',' - North West',' - E',' - NE',
    ' - southbound',' - Upstream',' - Downstream',' - Looking towards Ipswich',' - Approach',' - Road Low Point',
    ' - Alternate angle',' - Left',' - 3','water Road']){
    const seq={...camera,name:original.name+suffix};
    assert.equal(removeSeqMirrors([original,seq]).length,2,suffix);
    assert.equal(removeSeqMirrors([{...original,name:seq.name},{...seq,name:original.name}]).length,2,suffix);
  }
});
test('exact mirrors win before extensions and ambiguous nearby extensions remain separate',()=>{
  const original={...camera,source:'flood',id:'a',name:'Sandy Creek'};
  const first={...camera,id:'s1',name:'Sandy Creek - Alice Road'};
  const second={...camera,id:'s2',name:'Sandy Creek - Bob Road'};
  const exact={...camera,id:'s3',name:'Sandy Ck'};
  assert.equal(removeSeqMirrors([original,first,second]).length,3);
  assert.equal(removeSeqMirrors([{...first,source:'flood'},{...second,source:'tmr'},exact]).length,3);
  const result=removeSeqMirrors([original,first,exact]);
  assert.equal(result.length,2);
  assert.equal(result[0].seqMirror.id,'s3');
  assert.equal(result[1].id,'s1');
});

test('Bremer report keeps three views from five entries despite offset pins and reversed names',async t=>{
  const entries=[
    ['fetch_14','Churchbank Weir'],
    ['fetch_232','Cunningham Highway at bridge over Warrill Creek'],
    ['fetch_227','Old Toowoomba Road at Three Mile Bridge over Bremer River']
  ];
  const local={...catalogue,views:catalogue.views.filter(v=>['fetch_14','fetch_232'].includes(v.id))};
  const features=entries.map(([id,name],i)=>{
    const [lon,lat]=views.find(c=>c.id==='seq:'+id).point;
    // Simulate a pin beyond the ordinary 75 m radius for the two confirmed pairs.
    return {geometry:{type:'Point',coordinates:[lon+.002,lat]},properties:{Location_Name:name,image_url:'https://example.org/'+i+'.jpg'}};
  });
  const arcgis={cameraCollections:async()=>[{key:'flood',label:'Queensland flood cameras',collection:{features}}]};
  feed(t,local);
  const {cameras}=await discoverCameras(arcgis,[state]);
  assert.deepEqual(cameras.map(c=>c.name),entries.map(e=>e[1]));
  assert.deepEqual(cameras.map(c=>c.seqMirror?.id),['seq:fetch_14','seq:fetch_232',undefined]);
  for(const original of cameras.slice(0,2)){
    const {seqMirror:seq,...arc}=original;
    assert.deepEqual(removeSeqMirrors([seq]),[seq]);
    for(const other of [{...arc,name:arc.name+' - East'},{...arc,source:'tmr'}])
      assert.equal(removeSeqMirrors([other,seq]).length,2);
    assert.equal(removeSeqMirrors([arc,{...seq,id:'seq:other'}]).length,2);
    assert.equal(removeSeqMirrors([arc,{...seq,name:seq.name+' #2'}]).length,2);
    assert.equal(removeSeqMirrors([arc,{...arc,url:'https://example.org/other.jpg'},seq]).length,3);
  }
});

test('reordered bridge descriptions need one nearby match with the same road, waterway and view',()=>{
  const arc={...camera,source:'flood',id:'arc:1',name:'Main Rd at bridge over Example Ck'};
  const seq={...camera,name:'Example Creek - Main Road, Anytown'};
  for(const rows of [[arc,seq],[seq,arc]])assert.deepEqual(removeSeqMirrors(rows),[{...arc,seqMirror:seq}]);
  assert.equal(removeSeqMirrors([{...arc,name:seq.name},{...seq,name:arc.name}]).length,1);
  for(const name of ['Other Creek - Main Road','Example Creek - Other Road','Example Creek - Main Road, West',
    'Example Creek - Main Road #2','Example Creek - Main Road, Anytown - Upstream','Example Creek - Main Road, Camera A'])
    assert.equal(removeSeqMirrors([arc,{...seq,name}]).length,2,name);
  assert.equal(removeSeqMirrors([arc,{...seq,point:[arc.point[0],arc.point[1]+76/111320]}]).length,2);
  assert.equal(removeSeqMirrors([arc,seq,{...seq,id:'other',name:'Example Creek - Main Road'}]).length,3);
  const bremer=views.find(c=>c.id==='seq:fetch_227');
  const three={...arc,point:bremer.point,name:'Old Toowoomba Road at Three Mile Bridge over Bremer River'};
  assert.deepEqual(removeSeqMirrors([three,bremer]),[{...three,seqMirror:bremer}]);
  assert.equal(removeSeqMirrors([{...three,name:three.name.replace('Three','Five')},bremer]).length,2);
});

test('visual audit: twelve SEQ copies resolve to their original TMR camera first',()=>{
  const pairs=[[141,64],[124,146],[128,167],[136,53],[127,68],[138,66],[122,54],[132,67],[144,70],[126,69],[123,113],[133,119]];
  for(const [s,t] of pairs){
    const seq=views.find(c=>c.id==='seq:fetch_'+s);
    const name=s===122?'Alexandra Headland - Alexandra Parade & Parker Street - South':seq.name;
    const traffic={...seq,id:'tmr:'+t,name,source:'tmr',url:'https://example.org/tmr-'+t+'.jpg'};
    // A matching council record must not take priority over a confirmed TMR source.
    const council={...traffic,id:'flood:'+t,source:'flood',url:'https://example.org/flood-'+t+'.jpg'};
    const result=removeSeqMirrors([council,seq,traffic]);
    assert.equal(result.length,2);
    assert.equal(result.find(c=>c.source==='tmr').seqMirror,seq);
    assert.equal(result.find(c=>c.source==='flood').seqMirror,undefined);
    assert.deepEqual(removeSeqMirrors([seq]),[seq]);
  }
});
test('visual audit: Glenore Grove bridge duplicates collapse but road approach remains',async t=>{
  const get=id=>views.find(c=>c.id==='seq:fetch_'+id);
  const bridge=get(104),copy=get(55),approach=get(103);
  for(const rows of [[copy,approach,bridge],[bridge,copy,approach]]){
    const result=removeSeqMirrors(rows);
    assert.deepEqual(result.map(c=>c.id).sort(),[approach.id,bridge.id].sort());
    assert.equal(result.find(c=>c.id===bridge.id).seqMirror,copy);
    assert.equal(result.find(c=>c.id===approach.id).seqMirror,undefined);
  }
  assert.deepEqual(removeSeqMirrors([copy]),[copy]);
  assert.deepEqual(removeSeqMirrors([bridge]),[bridge]);
  assert.equal(removeSeqMirrors([bridge,{...copy,name:copy.name+' West'}]).length,2);
  assert.equal(removeSeqMirrors([bridge,{...copy,point:[153,-27.8]}]).length,2);
  const calls=[];
  const arc={...bridge,id:'flood:bridge',source:'flood',url:'https://example.org/glenore.jpg'};
  const result=removeSeqMirrors([copy,approach,arc,bridge]);
  const primary=result.find(c=>c.source==='flood');
  assert.equal(result.length,2);
  assert.equal(primary.seqMirror.id,bridge.id);
  assert.equal(primary.seqMirror.seqMirror,copy);
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url);
    return url===copy.url?new Response('photo'):new Response('',{status:503});
  });
  const old=globalThis.createImageBitmap;
  globalThis.createImageBitmap=async()=>({width:320,height:180});
  t.after(()=>{globalThis.createImageBitmap=old;});
  setCanvasFactory((w,h)=>({width:w,height:h,getContext:()=>({drawImage(){},fillRect(){}}),toDataURL:()=> 'data:image/jpeg;base64,dGVzdA=='}));
  const photos=await retrievePhotos([primary],{filter:'all'});
  assert.deepEqual(calls,[arc.url,bridge.url,copy.url]);
  assert.equal(photos.included.length,1);
  assert.equal(photos.included[0].camera,copy);
});
test('visual audit: distinct angles and offline placeholder camera IDs are not permanently merged',()=>{
  const get=id=>views.find(c=>c.id==='seq:fetch_'+id);
  for(const ids of [[215,216],[197,198],[31,129,137,140],[179,180,181],[167,168,169],[203,204],[211,212],[188,189],[184,185],[240,241],[117,118],[152,153],[157,158,159]]){
    const rows=ids.map(get);
    assert.ok(rows.every(Boolean));
    assert.deepEqual(removeSeqMirrors(rows),rows);
  }
});
