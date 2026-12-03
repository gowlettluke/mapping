import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {addGaugeGraphLinks,validateGaugeGraphLinks} from '../js/gauge-graph-links.js';
import {gaugeGraphLink,discoverGauges} from '../js/gauges.js';
import {ArcGISConnection} from '../js/arcgis.js';
import {projectedBounds} from '../js/geometry.js';

const graph='https://www.bom.gov.au/fwo/IDQ65398/IDQ65398.036169.png',page=graph.replace('.png','.plt.shtml');
const reference=()=>({schemaVersion:1,retrievedUtc:'2026-12-03T02:00:00Z',stationCount:1,stations:[{id:'036169',graphUrl:graph,sourceUrl:page}]});
const reading={stationId:'036169',name:'Station',height:3.14,category:'minor',observedAt:new Date('2026-12-03T02:00:00Z'),updatedAt:new Date('2026-12-03T02:05:00Z'),graphUrl:'',sourceUrl:''};

test('the committed public reference validates and recovers known published station links',async()=>{
  const data=validateGaugeGraphLinks(JSON.parse(await readFile(new URL('../data/gauge-graph-links.json',import.meta.url),'utf8')));
  assert.equal(data.bulletins.length,12);
  assert.deepEqual(data.ambiguousStationIds,[]);
  assert.equal(addGaugeGraphLinks([reading],data)[0].graphUrl,graph);
  assert.equal(addGaugeGraphLinks([{...reading,stationId:'540384'}],data)[0].graphUrl,'https://www.bom.gov.au/fwo/IDQ65388/IDQ65388.540384.png');
});

test('missing layer URLs resolve by exact BoM station ID without changing observations',()=>{
  for(const stationId of ['036169',36169,'00036169']){
    const original={...reading,stationId},[resolved]=addGaugeGraphLinks([original],reference());
    assert.equal(resolved.graphUrl,graph);assert.equal(resolved.sourceUrl,page);
    assert.equal(resolved.height,original.height);assert.equal(resolved.category,'minor');
    assert.equal(resolved.observedAt,original.observedAt);assert.equal(resolved.updatedAt,original.updatedAt);
    assert.equal(original.graphUrl,'');
  }
});
test('existing layer links win and names or similar IDs cannot substitute for a station match',()=>{
  const supplied={...reading,graphUrl:'https://graphs.example/source.png',sourceUrl:'https://graphs.example/station'};
  assert.equal(addGaugeGraphLinks([supplied],reference())[0],supplied);
  for(const stationId of ['036168','','not-an-id']){
    const original={...reading,stationId};assert.equal(addGaugeGraphLinks([original],reference())[0],original);
  }
});
test('the reference rejects conflicting IDs and mismatched or unsafe graph/source links',()=>{
  for(const value of [
    {...reference(),stationCount:2},
    {...reference(),stations:[{...reference().stations[0],id:'036168'}]},
    {...reference(),stations:[{...reference().stations[0],graphUrl:'https://private.example/graph.png'}]},
    {...reference(),stations:[{...reference().stations[0],sourceUrl:page+'?token=secret'}]},
    {...reference(),stationCount:2,stations:[reference().stations[0],reference().stations[0]]},
  ])assert.throws(()=>validateGaugeGraphLinks(value));
});
test('an invalid first graph field cannot mask another valid field or an explicit HTML link',()=>{
  assert.equal(gaugeGraphLink({URLChart:'Not supplied',Graph_URL:graph}),graph);
  assert.equal(gaugeGraphLink({URLChart:`<a href="${graph}">Graph</a>`}),graph);
  assert.equal(gaugeGraphLink({URLChart:graph.replace('https:','')}),graph);
  assert.equal(gaugeGraphLink({URLChart:graph.replace('https://www.bom.gov.au','')}),graph);
  assert.equal(gaugeGraphLink({URLChart:'<a href="javascript:alert(1)">Graph</a>'}),'');
  assert.equal(gaugeGraphLink({}, {content:`<img src="${graph}">`}),graph);
  assert.equal(gaugeGraphLink({}, {popupElements:[],content:[{type:'media',mediaInfos:[{type:'image',value:{sourceURL:graph}}]}]}),graph);
});
test('an empty saved popup cannot hide the service graph template',async()=>{
  const connection=new ArcGISConnection();connection.featureItem=async()=>({url:'https://services.example/FeatureServer',fetchData:async()=>({layers:[{id:0,popupInfo:{fieldInfos:[]}}]})});
  connection.featureCollection=async()=>({type:'FeatureCollection',features:[]});
  connection.sdk={esriRequest:async()=>({data:{geometryType:'esriGeometryPoint',fields:[],popupInfo:{mediaInfos:[{type:'image',value:{sourceURL:graph}}]}}})};
  const source=await connection.gaugeCollection();assert.equal(gaugeGraphLink({},source.popupInfo,source.fields),graph);
});
const collection=()=>({type:'FeatureCollection',features:[{type:'Feature',geometry:{type:'Point',coordinates:[153,-27]},properties:{StationNum:'036169',Name:'Station',Height:3.14,Class:'Minor','Observation Time':Date.parse('2026-12-03T02:00:00Z')}}]});
const masks=[{extent:projectedBounds([151,-29,154,-25]),width:2,height:2,visible:new Uint8Array(4).fill(1)}];
test('the full discovery and ordering path recovers an absent graph and keeps the gauge on reference failure',async()=>{
  const connection={gaugeCollection:async()=>({collection:collection()})};
  const rows=await discoverGauges(connection,masks,undefined,{flowReference:async()=>null,graphReference:async()=>reference()});
  assert.equal(rows.length,1);assert.equal(rows[0].graphUrl,graph);assert.equal(rows[0].height,3.14);assert.equal(rows[0].label,'G1');
  const failed=await discoverGauges(connection,masks,undefined,{flowReference:async()=>null,graphReference:async()=>{throw new Error('Unavailable');}});
  assert.equal(failed.length,1);assert.equal(failed[0].graphUrl,'');assert.equal(failed[0].height,3.14);
});
test('cancellation cannot turn a pending graph lookup into a ready gauge list',async()=>{
  const controller=new AbortController();
  await assert.rejects(discoverGauges({gaugeCollection:async()=>({collection:collection()})},masks,controller.signal,{flowReference:async()=>null,graphReference:async()=>{controller.abort();return reference();}}),{name:'AbortError'});
});
