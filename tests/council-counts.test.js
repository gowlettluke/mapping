import test from 'node:test';
import assert from 'node:assert/strict';
import {councilKey,providerCouncils} from '../js/council-counts.js';
import {buildReport} from '../js/report.js';

const stamp='2026-11-03T09:15:00Z',now=Date.parse(stamp);
const entry=(rows=[])=>({status:'ok',scope:'all_councils',outage_type:'unplanned',fetched_utc:stamp,source_updated_utc:stamp,total_customers:rows.reduce((sum,row)=>sum+row.affected_customers,0),rows});
const manifest=()=>({generated_utc:stamp,provider_council_counts:{schema_version:1,snapshot_utc:stamp,energex:entry([{lga_name:'Ipswich City',affected_customers:37},{lga_name:'Scenic Rim Regional',affected_customers:26}]),ergon:entry([])}});
test('provider council names match government suffixes and council renaming',()=>{
  for(const [a,b] of [['Noosa','Noosa Shire'],['Sunshine Coast','Sunshine Coast Regional'],['Moreton Bay Regional','Moreton Bay City'],['Mckinlay Shire Council','McKinlay Shire']])assert.equal(councilKey(a),councilKey(b));
  assert.notEqual(councilKey('Torres Shire'),councilKey('Torres Strait Island Regional'));
});
test('only fresh complete reconciled unplanned provider counts enter reports',()=>{
  const result=providerCouncils(manifest(),now);assert.deepEqual(result.energex.rows,[{label:'Ipswich City',count:37},{label:'Scenic Rim Regional',count:26}]);assert.deepEqual(result.ergon.rows,[]);
});
test('missing counts from an older feed and mismatched snapshots cannot become zero outages',()=>{
  for(const change of [m=>delete m.provider_council_counts,m=>m.provider_council_counts.schema_version=2,m=>m.provider_council_counts.snapshot_utc='2026-11-03T09:00:00Z',m=>m.generated_utc='2026-11-03T08:00:00Z']){
    const m=manifest();change(m);assert.deepEqual(providerCouncils(m,now),{energex:null,ergon:null});
  }
});
test('source failures and invalid or stale publisher data isolate only the affected provider',()=>{
  for(const change of [e=>e.status='error',e=>e.scope='selected_councils',e=>e.outage_type='planned',e=>e.source_updated_utc='2026-11-03T08:00:00Z',e=>e.source_updated_utc='2026-11-03T09:21:00Z',e=>e.fetched_utc='2026-11-03T08:00:00Z',e=>delete e.source_updated_utc,e=>e.total_customers=64,e=>e.rows=null,e=>e.rows.push(e.rows[0]),e=>e.rows[0].lga_name='']){
    const m=manifest();change(m.provider_council_counts.energex);const result=providerCouncils(m,now);assert.equal(result.energex,null);assert.deepEqual(result.ergon,{rows:[]});
  }
  for(const invalid of [null,false,'37',-1,1.5,NaN,Number.MAX_SAFE_INTEGER+1]){const m=manifest();m.provider_council_counts.energex.rows[0].affected_customers=invalid;assert.equal(providerCouncils(m,now).energex,null);}
});
test('provider name aliases cannot create duplicated LGA totals',()=>{
  const m=manifest();m.provider_council_counts.energex=entry([{lga_name:'Moreton Bay Regional',affected_customers:5},{lga_name:'Moreton Bay City',affected_customers:5}]);assert.equal(providerCouncils(m,now).energex,null);
});
test('Ergon provider split produces one row per warning LGA and the selected total',()=>{
  const names=['North Burnett Regional','South Burnett Regional','Western Downs Regional'],lgas=names.map(lga=>({type:'Feature',properties:{lga},geometry:null}));
  const m=manifest();m.provider_council_counts.energex=entry([]);m.provider_council_counts.ergon=entry(names.map((lga_name,i)=>({lga_name,affected_customers:[1,1007,1][i]})));
  const common={allLgas:{features:lgas},powerCounts:providerCouncils(m,now),trafficAvailable:true,asAt:'Test snapshot',scope:'Warning LGAs'};
  const selected=buildReport({...common,lgas:lgas.slice(0,2)});assert.match(selected.text,/Total: 1,008 customers/);assert.match(selected.text,/South Burnett Regional: 1,007 customers/);assert.match(selected.text,/North Burnett Regional: 1 customer/);assert.doesNotMatch(selected.text,/Western Downs|combined|\*/);
  assert.match(buildReport({...common,lgas}).text,/Total: 1,009 customers/);
});
test('one unknown council retains matched warning-LGA totals and carries the exclusion into copied text',()=>{
  const lgas=['Central Highlands Regional','Western Downs Regional'].map(lga=>({type:'Feature',properties:{lga},geometry:null}));
  const common={lgas:[lgas[0]],allLgas:{features:lgas},powerCounts:{energex:{rows:[]},ergon:{rows:[{label:'Central Highlands Regional',count:2267},{label:'Western Downs Regional',count:46},{label:'Unknown',count:2}]}},trafficAvailable:true,asAt:'Test snapshot',scope:'Warning LGAs',areaLabel:'the LGAs affected by this warning'};
  const result=buildReport(common),section=result.sections.find(s=>s.heading==='Unplanned power outages - Ergon');
  assert.equal(section.summary,'Total: 2,267 customers.');assert.deepEqual(section.rows,[{label:'Central Highlands Regional',detail:'2,267 customers'}]);assert.match(result.text,/2 customers reported without an identified Queensland LGA; excluded from the warning-area total/);assert.doesNotMatch(result.text,/Western Downs Regional|2,269|omitted/);assert.match(result.notes.join(' '),/Unknown/);
  const noMatched=buildReport({...common,lgas:[lgas[1]],powerCounts:{energex:{rows:[]},ergon:{rows:[{label:'Central Highlands Regional',count:2267},{label:'Unknown',count:2}]}}});
  const unknownSection=noMatched.sections.find(s=>s.heading==='Unplanned power outages - Ergon');assert.match(unknownSection.summary,/counts .* incomplete/);assert.doesNotMatch(unknownSection.summary,/No current unplanned outages/);assert.match(unknownSection.caveat,/2 customers/);
});
test('statewide reports reconcile the provider total while displaying unassigned customers separately',()=>{
  const lga={type:'Feature',properties:{lga:'Central Highlands Regional'},geometry:null};
  const result=buildReport({lgas:[lga],allLgas:{features:[lga]},powerCounts:{energex:{rows:[]},ergon:{rows:[{label:'Central Highlands Regional',count:2267},{label:'Unknown',count:2},{label:'Unassigned',count:1},{label:'New council name',count:4}]}},trafficAvailable:true,asAt:'Test snapshot',scope:'Queensland',areaLabel:'Queensland',statewide:true});
  const section=result.sections.find(s=>s.heading==='Unplanned power outages - Ergon');assert.equal(section.summary,'Total: 2,274 customers.');assert.deepEqual(section.rows,[{label:'Central Highlands Regional',detail:'2,267 customers'},{label:'LGA not specified',detail:'3 customers'},{label:'Unmatched LGA (New council name)',detail:'4 customers'}]);assert.equal(section.caveat,'');assert.match(result.notes.join(' '),/Included in the statewide total/);
});
test('a zero-customer unknown council does not suppress a verified empty section',()=>{
  const lga={type:'Feature',properties:{lga:'Central Highlands Regional'},geometry:null};
  const result=buildReport({lgas:[lga],allLgas:{features:[lga]},powerCounts:{energex:{rows:[]},ergon:{rows:[{label:'Unknown',count:0}]}},trafficAvailable:true,asAt:'Test snapshot',scope:'Warning LGAs'});
  const section=result.sections.find(s=>s.heading==='Unplanned power outages - Ergon');assert.match(section.summary,/No current unplanned outages reported/);assert.equal(section.caveat,'');assert.deepEqual(result.notes,[]);
});

const mapUrl='https://services.arcgis.com/bfVzktoY0OhzQCDj/ArcGIS/rest/services/VwEnergexOutages/FeatureServer/0';
const ergonMap='https://services.arcgis.com/33eHbTVqo7gtiCE8/arcgis/rest/services/VwErgonOutages/FeatureServer/0';
const councilUrl='https://www.energex.com.au/api/outages-text/v1.0.ex/';
function liveFixture(){
  const m=manifest(),current={status:'ok',basis:'map',source_url:mapUrl,source_updated_utc:stamp,fetched_utc:stamp,event_count:2,total_customers:63};
  m.provider_current_status={Energex:current,Ergon:{...current,source_url:ergonMap,event_count:0,total_customers:0}};
  m.provider_map_status={Energex:{...current,feature_count:2},Ergon:{...m.provider_current_status.Ergon,feature_count:0}};
  m.current_outage_records=2;m.provider_fetch_errors={'Essential Energy':'403'};
  m.provider_fetch_warnings={Energex:'Council incomplete'};
  m.provider_council_counts.energex={...entry([{lga_name:'Ipswich City',affected_customers:37}]),status:'partial',scope:'matched_current_events',source_url:councilUrl,current_total_customers:63,unallocated_customers:26,current_event_count:2,matched_event_count:1,retained:true};
  m.provider_council_counts.ergon.source_url='https://www.ergon.com.au/network/outages/outage-finder/outage-finder-text-view';
  const feature=(id,count,lga,extra={})=>({type:'Feature',geometry:{type:'Point',coordinates:[151,-27]},properties:{snapshot_utc:stamp,provider_code:'au.qld.energex',outage_type:'unplanned',outage_id:id,affected_customers:count,affected_customers_known:true,source_url:mapUrl,provider_data_as_of_utc:stamp,lga_name:lga,lga_assignment_source:'geometry_fallback',...extra}});
  const feed={type:'FeatureCollection',features:[feature('A',37,'Ipswich City',{lga_assignment_source:'provider_cache',council_source_url:councilUrl,council_data_as_of_utc:stamp,lga_allocations:[{lga_name:'Ipswich City',affected_customers:37}]}),feature('B',26,'Scenic Rim Regional')]};
  return {m,feed};
}
test('orange partial council source retains verified allocations and labels only location estimates',()=>{
  const {m,feed}=liveFixture(),result=providerCouncils(m,now,feed);
  assert.deepEqual(result.energex.rows,[{label:'Ipswich City',count:37,estimatedCount:0},{label:'Scenic Rim Regional',count:26,estimatedCount:26}]);
  assert.equal(result.energex.delayed,true);
  const lgas=['Ipswich City','Scenic Rim Regional'].map(lga=>({type:'Feature',properties:{lga},geometry:null}));
  const report=buildReport({lgas,allLgas:{features:lgas},powerCounts:result,trafficAvailable:true,asAt:'Test',scope:'Warning LGAs'});
  assert.match(report.text,/Estimated total: 63 customers/);
  assert.match(report.text,/Ipswich City: 37 customers\n/);
  assert.match(report.text,/Scenic Rim Regional: 26 customers \(estimated council allocation\)/);
  assert.doesNotMatch(report.text,/retained from/);
  assert.match(report.text,/current outage customer counts are verified/);
});
test('unavailable council feed does not hide valid current map and counts each event once',()=>{
  const {m,feed}=liveFixture();m.provider_council_counts.energex={status:'error'};
  const result=providerCouncils(m,now,feed).energex;
  assert.equal(result.estimatedCustomers,63);assert.equal(result.verifiedCustomers,0);
  assert.equal(result.rows.reduce((s,r)=>s+r.count,0),63);
  const lgas=['Ipswich City','Scenic Rim Regional'].map(lga=>({type:'Feature',properties:{lga},geometry:null}));
  const report=buildReport({lgas,allLgas:{features:lgas},powerCounts:{energex:result},trafficAvailable:true,asAt:'Test',scope:'Queensland',statewide:true});
  assert.match(report.text,/Total: 63 customers/);assert.match(report.text,/Ergon current outage data could not be verified/);
});
test('invalid or stale current data never turns into estimated or zero outages',()=>{
  for(const change of [
    ({m})=>m.provider_fetch_errors.Energex='403',
    ({m})=>m.provider_current_status.Energex.source_updated_utc='2026-11-03T08:00:00Z',
    ({m})=>m.provider_current_status.Energex.total_customers=64,
    ({m})=>m.provider_map_status.Energex.feature_count=3,
    ({feed})=>feed.features[1].properties.outage_id='A',
    ({feed})=>feed.features[1].properties.snapshot_utc='2026-11-03T09:14:00Z',
    ({feed})=>feed.features[1].properties.affected_customers=27
  ]){const f=liveFixture();change(f);assert.equal(providerCouncils(f.m,now,f.feed).energex,null);}
  const {m}=liveFixture();assert.deepEqual(providerCouncils(m,now,null),{energex:null,ergon:null});
});
test('inconsistent or expired council detail falls back to explicitly estimated geography',()=>{
  for(const change of [({m})=>m.provider_council_counts.energex.rows[0].lga_name='Wrong Shire',
    ({m})=>m.provider_council_counts.energex.fetched_utc='2026-11-03T08:40:00Z',
    ({feed})=>feed.features[0].properties.lga_allocations[0].affected_customers=36]){
    const f=liveFixture();change(f);assert.equal(providerCouncils(f.m,now,f.feed).energex.estimatedCustomers,63);
  }
});
test('uncertain council locations do not create a false clear warning-area report',()=>{
  const {m,feed}=liveFixture(),powerCounts=providerCouncils(m,now,feed);
  const lga={type:'Feature',properties:{lga:'Another Shire'},geometry:null};
  const r=buildReport({lgas:[lga],allLgas:{features:[lga,{type:'Feature',properties:{lga:'Ipswich City'},geometry:null},{type:'Feature',properties:{lga:'Scenic Rim Regional'},geometry:null}]},powerCounts,trafficAvailable:true,asAt:'Test',scope:'Warning LGAs'});
  assert.match(r.sections[0].summary,/incomplete/);assert.doesNotMatch(r.sections[0].summary,/No current/);
});

test('verified council-only fallback remains reportable without map locations',()=>{
  const {m,feed}=liveFixture();
  m.provider_current_status.Energex={...m.provider_current_status.Energex,basis:'council',source_url:councilUrl};
  m.provider_council_counts.energex={...entry([{lga_name:'Ipswich City',affected_customers:37},{lga_name:'Scenic Rim Regional',affected_customers:26}]),source_url:councilUrl,retained:false};
  for(const f of feed.features){f.geometry=null;const p=f.properties;p.source_url=councilUrl;p.lga_assignment_source='provider';p.council_source_url=councilUrl;p.council_data_as_of_utc=stamp;p.lga_allocations=[{lga_name:p.lga_name,affected_customers:p.affected_customers}];}
  const powerCounts=providerCouncils(m,now,feed);
  assert.equal(powerCounts.energex.verifiedCustomers,63);
  assert.equal(powerCounts.energex.estimatedCustomers,0);
  const lgas=['Ipswich City','Scenic Rim Regional'].map(lga=>({type:'Feature',properties:{lga},geometry:null}));
  const r=buildReport({lgas,allLgas:{features:lgas},powerCounts,trafficAvailable:true,asAt:'Test',scope:'Warning LGAs'});
  assert.match(r.text,/Total: 63 customers/);assert.match(r.text,/Map locations unavailable/);
  assert.doesNotMatch(r.text,/estimated council allocation/);
});

test('Energex full-polygon fallback counts single and cross-boundary events once and scopes uncertainty',()=>{
  const {m,feed}=liveFixture();m.provider_council_counts.energex={status:'error'};
  feed.features[0].geometry={type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]};
  feed.features[1].geometry={type:'Polygon',coordinates:[[[0,0],[2,0],[2,1],[0,0]]]};
  feed.features[0].properties.lga_spatial={method:'polygon_intersection',lgas:['Ipswich City']};
  feed.features[1].properties.lga_spatial={method:'polygon_intersection',lgas:['Scenic Rim Regional','Logan City']};
  const powerCounts=providerCouncils(m,now,feed),data=powerCounts.energex;
  assert.equal(data.estimatedCustomers,0);assert.equal(data.spatialCustomers,37);assert.equal(data.verifiedCustomers,0);
  assert.deepEqual(data.crossBoundary,[{lgas:['Logan City','Scenic Rim Regional'],count:26}]);
  const lgas=['Ipswich City','Scenic Rim Regional','Logan City','Brisbane City'].map(lga=>({type:'Feature',properties:{lga},geometry:null}));
  const common={allLgas:{features:lgas},powerCounts,trafficAvailable:true,asAt:'Test',scope:'Warning LGAs'};
  const all=buildReport({...common,lgas,statewide:true});assert.match(all.text,/Total: 63 customers/);assert.match(all.text,/Ipswich City: 37 customers\n/);assert.match(all.text,/Logan City \/ Scenic Rim Regional: 26 customers\n/);assert.doesNotMatch(all.text,/across the provider network|polygon-based allocation|\(combined\)|Individual LGA customer counts/);assert.deepEqual(all.notes,[]);
  const both=buildReport({...common,lgas:lgas.slice(1,3)});assert.match(both.text,/Total: 26 customers/);
  const part=buildReport({...common,lgas:lgas.slice(0,2)});assert.match(part.text,/Total excluding cross-boundary outages: 37 customers/);assert.match(part.text,/26 customers — extends beyond warning LGAs/);assert.doesNotMatch(part.text,/Total: 63 customers/);
  const one=buildReport({...common,lgas:[lgas[1]]});assert.match(one.text,/Outage counts .* incomplete/);assert.match(one.text,/26 customers — extends beyond warning LGAs/);
  const unrelated=buildReport({...common,lgas:[lgas[3]]});assert.match(unrelated.text,/No current unplanned outages reported/);assert.doesNotMatch(unrelated.text,/cross-boundary|combined|polygon-based/);
});
test('official allocations take precedence and invalid spatial metadata retains the existing estimate warning',()=>{
  const {m,feed}=liveFixture();feed.features[0].properties.lga_spatial={method:'polygon_intersection',lgas:['Logan City','Brisbane City']};
  feed.features[1].properties.lga_spatial={method:'polygon_intersection',lgas:['Scenic Rim Regional','Scenic Rim Regional Council']};
  const data=providerCouncils(m,now,feed).energex;
  assert.equal(data.verifiedCustomers,37);assert.equal(data.estimatedCustomers,26);assert.deepEqual(data.crossBoundary,[]);assert.equal(data.rows[0].label,'Ipswich City');
});

test('routine fresh retained council data and fully covered cross-boundary outages need no advisory',()=>{
  const lgas=['Ipswich City','Logan City','Scenic Rim Regional'].map(lga=>({type:'Feature',properties:{lga},geometry:null}));
  const powerCounts={energex:{rows:[{label:'Ipswich City',count:37,spatialCount:37,estimatedCount:0}],crossBoundary:[{lgas:['Logan City','Scenic Rim Regional'],count:26}],estimatedCustomers:0,currentAsOf:'Test'},ergon:{rows:[{label:'Ipswich City',count:2}],delayed:true,councilAsOf:'Earlier',currentAsOf:'Test'}};
  const all=buildReport({lgas,allLgas:{features:lgas},powerCounts,trafficAvailable:true,asAt:'Test',scope:'Queensland',statewide:true});
  assert.deepEqual(all.notes,[]);assert.match(all.text,/Total: 63 customers/);assert.match(all.text,/Total: 2 customers/);assert.doesNotMatch(all.text,/polygon-based|retained from|source updated|\(combined\)/);
  const partial=buildReport({lgas:lgas.slice(0,2),allLgas:{features:lgas},powerCounts,trafficAvailable:true,asAt:'Test',scope:'Warning LGAs'});
  assert.match(partial.text,/Total excluding cross-boundary outages: 37 customers/);assert.match(partial.text,/extends beyond warning LGAs/);assert.match(partial.notes.join(' '),/excluded from the warning-area total/);
});

test('Ergon uses polygon evidence for missing or expired official allocations without double counting',()=>{
  const {m,feed}=liveFixture(),url='https://www.ergon.com.au/network/outages/outage-finder/outage-finder-text-view';
  const current={...m.provider_current_status.Energex,source_url:ergonMap};
  m.provider_current_status={Ergon:current,Energex:{...current,source_url:mapUrl,event_count:0,total_customers:0}};
  m.provider_map_status={Ergon:{...current,feature_count:2},Energex:{...m.provider_current_status.Energex,feature_count:0}};
  m.provider_council_counts.ergon={...m.provider_council_counts.energex,source_url:url};
  m.provider_council_counts.energex={status:'error'};
  for(const f of feed.features){f.geometry={type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]};f.properties.provider_code='au.qld.ergon';f.properties.source_url=ergonMap;if(f.properties.council_source_url)f.properties.council_source_url=url;}
  feed.features[0].properties.lga_spatial={method:'polygon_intersection',lgas:['Ipswich City','Logan City']};
  feed.features[1].properties.lga_spatial={method:'polygon_intersection',lgas:['Scenic Rim Regional']};
  let d=providerCouncils(m,now,feed).ergon;
  assert.equal(d.verifiedCustomers,37);assert.equal(d.spatialCustomers,26);assert.equal(d.estimatedCustomers,0);assert.deepEqual(d.crossBoundary,[]);
  m.provider_council_counts.ergon={status:'error'};
  d=providerCouncils(m,now,feed).ergon;
  assert.equal(d.verifiedCustomers,0);assert.equal(d.spatialCustomers,26);assert.equal(d.estimatedCustomers,0);
  assert.deepEqual(d.crossBoundary,[{lgas:['Ipswich City','Logan City'],count:37}]);
  const lgas=['Ipswich City','Scenic Rim Regional','Logan City'].map(lga=>({type:'Feature',properties:{lga},geometry:null}));
  const report=buildReport({lgas,allLgas:{features:lgas},powerCounts:{energex:{rows:[]},ergon:d},trafficAvailable:true,asAt:'Test',scope:'Queensland',statewide:true});
  assert.match(report.text,/Total: 63 customers/);assert.match(report.text,/Ipswich City \/ Logan City: 37 customers/);assert.deepEqual(report.notes,[]);
});
