import {clean,verifiedTime,aest} from './utils.js';

// The provider sites omit some suffixes and still use Moreton Bay's former
// Regional name. Match these to the government's current LGA names.
export function councilKey(name){return clean(name).normalize('NFKC').toLowerCase().replace(/\s+council$/,'').replace(/\s+(regional|city|shire)$/,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
function legacyProviderCouncils(manifest,now=Date.now()){
  const unavailable={energex:null,ergon:null},data=manifest?.provider_council_counts;
  const fresh=value=>{const date=verifiedTime(value);return date&&now-date<=45*60000&&date-now<=5*60000?date:null;};
  const stamp=fresh(manifest?.generated_utc);
  if(!stamp||data?.schema_version!==1||+verifiedTime(data.snapshot_utc)!==+stamp)return unavailable;
  const validCount=n=>Number.isSafeInteger(n)&&n>=0;
  return Object.fromEntries(['energex','ergon'].map(code=>{
    const entry=data[code],fetched=fresh(entry?.fetched_utc),updated=fresh(entry?.source_updated_utc);
    if(entry?.status!=='ok'||entry.scope!=='all_councils'||entry.outage_type!=='unplanned'||!fetched||!updated||updated-fetched>5*60000||!Array.isArray(entry.rows)||!validCount(entry.total_customers))return [code,null];
    const keys=new Set(),rows=[];let total=0;
    for(const row of entry.rows){const name=typeof row?.lga_name==='string'?clean(row.lga_name):'',key=councilKey(name),count=row?.affected_customers;
      if(!key||keys.has(key)||!validCount(count))return [code,null];
      keys.add(key);total+=count;rows.push({label:name,count});
    }
    return [code,Number.isSafeInteger(total)&&total===entry.total_customers?{rows}:null];
  }));
}

const codes=['energex','ergon'];
const titles={energex:'Energex',ergon:'Ergon'};
const mapSources={
  energex:['https://services.arcgis.com/bfVzktoY0OhzQCDj/ArcGIS/rest/services/VwEnergexOutages/FeatureServer/0','https://www.energex.com.au/static/PRD/ex_map_current_unplanned.geojson'],
  ergon:['https://services.arcgis.com/33eHbTVqo7gtiCE8/arcgis/rest/services/VwErgonOutages/FeatureServer/0','https://www.ergon.com.au/static/PRD/ee_map_current_unplanned.geojson']
};
const textSources={energex:'https://www.energex.com.au/api/outages-text/v1.0.ex/',ergon:'https://www.ergon.com.au/network/outages/outage-finder/outage-finder-text-view'};
const validCount=n=>Number.isSafeInteger(n)&&n>=0;
const fresh=(value,now,limit=45)=>{const d=verifiedTime(value);return d&&now-d<=limit*60000&&d-now<=5*60000?d:null;};
const sourceKey=url=>typeof url==='string'?url.replace(/\/$/,''):'';
const recordCode=f=>f?.properties?.provider_code;
function aggregate(rows){
  const totals=new Map();
  for(const row of rows){
    const label=typeof row.label==='string'?clean(row.label):'',key=councilKey(label);
    if(!key||!validCount(row.count)||!validCount(row.estimatedCount??0)||(row.estimatedCount??0)>row.count||!validCount(row.spatialCount??0)||(row.estimatedCount??0)+(row.spatialCount??0)>row.count)return null;
    const saved=totals.get(key)||{label,count:0,estimatedCount:0};
    saved.count+=row.count;saved.estimatedCount+=row.estimatedCount??0;
    if(row.spatialCount)saved.spatialCount=(saved.spatialCount||0)+row.spatialCount;
    if(!validCount(saved.count))return null;
    totals.set(key,saved);
  }
  return [...totals.values()];
}
const signature=rows=>JSON.stringify(rows.map(r=>[councilKey(r.label),r.count]).sort((a,b)=>a[0].localeCompare(b[0])));
export function verifiedCurrentOutages(feed,manifest,now=Date.now()){
  const result={energex:null,ergon:null},stamp=fresh(manifest?.generated_utc,now),errors=manifest?.provider_fetch_errors;
  if(!stamp||feed?.type!=='FeatureCollection'||!Array.isArray(feed.features)||
    manifest.current_outage_records!==feed.features.length||!errors||typeof errors!=='object'||Array.isArray(errors)||
    feed.features.some(f=>f?.type!=='Feature'||+verifiedTime(f.properties?.snapshot_utc)!==+stamp))return result;
  const keys=Object.keys(errors).map(k=>k.toLowerCase());
  for(const code of codes){
    const current=manifest.provider_current_status?.[titles[code]],updated=fresh(current?.source_updated_utc,now),fetched=fresh(current?.fetched_utc,now,30);
    if(keys.some(k=>k.includes(code)||!/energex|ergon|essential/.test(k))||current?.status!=='ok'||!updated||!fetched||updated-fetched>5*60000||
      !validCount(current.event_count)||!validCount(current.total_customers))continue;
    const allowed=current.basis==='map'?mapSources[code]:current.basis==='council'?[textSources[code]]:[];
    if(!allowed.some(s=>sourceKey(s)===sourceKey(current.source_url)))continue;
    if(current.basis==='map'){
      const m=manifest.provider_map_status?.[titles[code]];
      if(m?.status!=='ok'||m.feature_count!==current.event_count||sourceKey(m.source_url)!==sourceKey(current.source_url)||+verifiedTime(m.source_updated_utc)!==+updated)continue;
    }
    const events=feed.features.filter(f=>recordCode(f)==='au.qld.'+code&&f.properties.outage_type==='unplanned');
    const ids=new Set();let total=0,valid=true;
    for(const f of events){
      const p=f.properties;
      if(typeof p.outage_id!=='string'||!p.outage_id.trim()||ids.has(p.outage_id)||!validCount(p.affected_customers)||p.affected_customers_known!==true||
        sourceKey(p.source_url)!==sourceKey(current.source_url)||+verifiedTime(p.provider_data_as_of_utc)!==+updated||
        (current.basis==='map'&&!f.geometry)){valid=false;break;}
      ids.add(p.outage_id);total+=p.affected_customers;
    }
    if(valid&&events.length===current.event_count&&total===current.total_customers)result[code]={events,current};
  }
  return result;
}
export function providerCouncils(manifest,now=Date.now(),feed){
  // The synthetic demo and older unit fixtures intentionally use the old schema.
  // The production pipeline always supplies the actual GeoJSON (or null).
  if(arguments.length<3)return legacyProviderCouncils(manifest,now);
  const verified=verifiedCurrentOutages(feed,manifest,now),data=manifest?.provider_council_counts;
  const stamp=verifiedTime(manifest?.generated_utc);
  const currentManifest=data?.schema_version===1&&+verifiedTime(data.snapshot_utc)===+stamp;
  return Object.fromEntries(codes.map(code=>{
    const snapshot=verified[code];
    if(!snapshot)return [code,null];
    const {events,current}=snapshot,entry=currentManifest?data[code]:null;
    const partial=entry?.status==='partial'&&entry.scope==='matched_current_events';
    const complete=entry?.status==='ok'&&entry.scope==='all_councils';
    const updated=fresh(entry?.source_updated_utc,now),fetched=fresh(entry?.fetched_utc,now,entry?.retained?30:45);
    let published=null;
    if((partial||complete)&&entry.outage_type==='unplanned'&&sourceKey(entry.source_url)===sourceKey(textSources[code])&&updated&&fetched&&updated-fetched<=5*60000&&Array.isArray(entry.rows)&&validCount(entry.total_customers)){
      const raw=entry.rows.map(r=>({label:typeof r?.lga_name==='string'?r.lga_name:'',count:r?.affected_customers}));
      const rows=aggregate(raw);
      if(rows&&rows.length===raw.length&&rows.reduce((n,r)=>n+r.count,0)===entry.total_customers&&
        (complete?entry.total_customers===current.total_customers:
          entry.current_total_customers===current.total_customers&&validCount(entry.unallocated_customers)&&entry.total_customers+entry.unallocated_customers===current.total_customers&&entry.current_event_count===events.length&&validCount(entry.matched_event_count)&&entry.matched_event_count<=events.length))published=rows;
    }
    let confirmed=[],unresolved=[],matched=0;
    for(const f of events){
      const p=f.properties,n=p.affected_customers;
      const alloc=Array.isArray(p.lga_allocations)?p.lga_allocations.map(r=>({label:typeof r?.lga_name==='string'?r.lga_name:'',count:r?.affected_customers})):null;
      const rows=alloc&&aggregate(alloc);
      if(published&&['provider','provider_cache'].includes(p.lga_assignment_source)&&
        sourceKey(p.council_source_url)===sourceKey(textSources[code])&&+verifiedTime(p.council_data_as_of_utc)===+updated&&
        rows&&rows.length===alloc.length&&rows.length&&rows.reduce((sum,r)=>sum+r.count,0)===n){
        confirmed.push(...rows);matched++;
      }else unresolved.push(f);
    }
    const official=aggregate(confirmed);
    // Cross-check the event allocations against the separately published
    // council totals. Never mix unverified allocations with official rows.
    if(!published||!official||signature(official)!==signature(published)||(complete&&matched!==events.length)||(partial&&matched!==entry.matched_event_count)){
      confirmed=[];
      unresolved=events;
      published=null;
    }
    const spatial=[],estimated=[],cross=new Map();
    for(const f of unresolved){
      const p=f.properties,n=p.affected_customers,info=p.lga_spatial;
      const names=info?.method==='polygon_intersection'&&Array.isArray(info.lgas)&&info.lgas.every(name=>typeof name==='string'&&councilKey(name))?info.lgas.map(name=>clean(name)):[];
      const keys=names.map(councilKey);
      if(code==='energex'&&f.geometry&&names.length&&new Set(keys).size===keys.length){
        if(names.length===1)spatial.push({label:names[0],count:n,spatialCount:n});
        else{const sorted=names.sort((a,b)=>councilKey(a).localeCompare(councilKey(b))),key=JSON.stringify(sorted.map(councilKey)),group=cross.get(key)||{lgas:sorted,count:0};group.count+=n;cross.set(key,group);}
      }else estimated.push({label:f.geometry&&clean(p.lga_name)?clean(p.lga_name):'Unknown',count:n,estimatedCount:n});
    }
    const crossBoundary=[...cross.values()],rows=aggregate([...confirmed,...spatial,...estimated]),crossCustomers=crossBoundary.reduce((sum,row)=>sum+row.count,0);
    if(!rows||rows.reduce((sum,r)=>sum+r.count,0)+crossCustomers!==current.total_customers)return [code,null];
    const estimatedCustomers=rows.reduce((sum,r)=>sum+r.estimatedCount,0),spatialCustomers=rows.reduce((sum,r)=>sum+(r.spatialCount||0),0);
    return [code,{rows,crossBoundary,estimatedCustomers,spatialCustomers,verifiedCustomers:current.total_customers-estimatedCustomers-spatialCustomers-crossCustomers,
      delayed:Boolean(published&&entry.retained),councilAsOf:published?aest(updated):null,currentAsOf:aest(current.source_updated_utc),locationsUnavailable:current.basis==='council'}];
  }));
}
