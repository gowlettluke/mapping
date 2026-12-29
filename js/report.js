import {bounds,overlap,intersects,lgaName} from './geometry.js';
import {clean,verifiedTime} from './utils.js';
import {councilKey,verifiedCurrentOutages} from './council-counts.js';
export const LINKS={energex:'https://www.energex.com.au/outages/outage-finder/outage-finder-map',ergon:'https://www.ergon.com.au/network/outages/outage-finder',roads:'https://qldtraffic.qld.gov.au/'};
const sort=(a,b)=>a.localeCompare(b,'en-AU'),num=n=>n.toLocaleString('en-AU');
export function provider(p){const s=clean(p.provider_code||p.provider_name).toLowerCase();return /(^|[.\s])energex($|\s)/.test(s)?'energex':/(^|[.\s])ergon($|\s)/.test(s)?'ergon':null;}
export function customers(p){const v=p.affected_customers;if(p.affected_customers_known===false||String(p.affected_customers_known).toLowerCase()==='false'||!['number','string'].includes(typeof v)||clean(v)==='')return null;const n=Number(v);return Number.isSafeInteger(n)&&n>=0?n:null;}
export function powerHealth(feed,manifest,now=Date.now()) {
  if(manifest?.provider_current_status){const current=verifiedCurrentOutages(feed,manifest,now);return {energex:Boolean(current.energex),ergon:Boolean(current.ergon)};}
  const bad={energex:false,ergon:false},date=verifiedTime(manifest?.generated_utc),errors=manifest?.provider_fetch_errors;
  if(feed?.type!=='FeatureCollection'||!Array.isArray(feed.features)||!date||now-date>45*60000||date-now>5*60000||manifest.current_outage_records!==feed.features.length||!errors||typeof errors!=='object'||Array.isArray(errors)||feed.features.some(f=>Date.parse(f.properties?.snapshot_utc)!==+date))return bad;
  const keys=Object.keys(errors).map(k=>k.toLowerCase());return Object.fromEntries(['energex','ergon'].map(p=>[p,!keys.some(k=>k.includes(p)||!/energex|ergon|essential/.test(k))]));
}
export function roadKey(value){return clean(value).toLowerCase().replace(/\([^)]*\)/g,'').replace(/\bhwy\b/g,'highway').replace(/\bmwy\b/g,'motorway').replace(/\brd\b/g,'road').replace(/[^a-z0-9]+/g,' ').trim();}
export function currentRoad(p,now=Date.now()) {
  if(p.status&&clean(p.status).toLowerCase()!=='published')return false;
  // QLDTraffic timezone-free local dates are Queensland/AEST, never the browser's local timezone.
  const time=s=>{if(!s)return NaN;return Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(s)?s:s+'+10:00');};
  const start=time(p.duration?.start),end=time(p.duration?.end);return (!Number.isFinite(start)||start<=now)&&(!Number.isFinite(end)||end>=now);
}
export function roadCondition(p){const t=clean(p.impact?.impact_type).toLowerCase(),s=clean(p.impact?.impact_subtype).toLowerCase(),all=[t,s,clean(p.description).toLowerCase()].join(' ');
  if(/\b(lanes?|shoulder|partial|4wd|four[ -]wheel|high[ -]clearance|conditional|local traffic)\b/.test(s))return 'restricted';
  if(/road closed|closed to all traffic|closed to all vehicles/.test(s))return 'closed';
  if(t==='closures')return /lanes?|shoulder|partial/.test(all)?'restricted':'closed';
  if(/road restricted|lanes affected/.test(t))return 'restricted';
  if(/road closed to all traffic|closed to all vehicles/.test(all))return 'closed';return null;
}
export function normaliseRoads(feed,now=Date.now()){const rows=[];for(const f of feed?.features||[]){const p=f.properties||{},condition=roadCondition(p);if(!condition||!currentRoad(p,now)||!f.geometry)continue;
    const area=p.area_alert===true||/^(true|1|yes)$/i.test(String(p.area_alert));if(area&&!['LineString','MultiLineString'].includes(f.geometry.type))continue;
    const r=p.road_summary||{};rows.push({id:p.id??f.id,geometry:f.geometry,name:clean(r.road_name||p.road_name),locality:clean(r.locality||p.locality),location:[r.road_location,r.location,p.road_location].find(x=>typeof x==='string'&&x.trim())||'',description:clean(p.description),condition});
  }return rows;
}
export function closureLocation(r){const explicit=clean(r.location),match=r.description?.match(/\b(between|from|near|at)\s+[^.;]+/i);let p=explicit||(match?match[0].replace(/\s+(due to|because of|owing to|following)\b.*$/i,'').replace(/,\s*(traffic|access|lanes|vehicles|motorists|drivers)\b.*$/i,'').trim():'');
  if(!explicit&&(/^between\b/i.test(p)&&!(/\b(and|to)\b|&/i.test(p))||/^at this time\b/i.test(p)||/^from\b/i.test(p)&&/\d\d:\d\d/.test(p)))p='';p=p||r.locality||'';
  return !p?'':/^(between|from|near|at)\b/i.test(p)?p[0].toLowerCase()+p.slice(1):'at '+p;
}
const countText=count=>`${num(count)} customer${count===1?'':'s'}`;
export function buildReport({lgas,allLgas,powerCounts,roads=[],trafficAvailable,majorNames=[],majorAvailable=true,asAt,scope,areaLabel='the selected LGAs',statewide=false}){
  const started=Date.now();let steps=0;const budget=()=>{if((++steps&1023)===0&&Date.now()-started>10000)throw new Error('Report processing exceeded ten seconds');};
  const selected=new Set(lgas.map(lgaName)),all=(allLgas.features||allLgas).map(f=>({name:lgaName(f),geometry:f.geometry,b:bounds(f.geometry)}));
  const membership=g=>all.filter(f=>selected.has(f.name)&&overlap(bounds(g),f.b)&&intersects(g,f.geometry,budget)).map(f=>f.name);
  const sections=[],notes=[],missingPower=[],councils=new Map(all.map(f=>[councilKey(f.name),f.name]));
  for(const code of ['energex','ergon']){const name=code==='energex'?'Energex':'Ergon',data=powerCounts?.[code];
    if(!data){const message=name+' current outage data could not be verified; its section is omitted (not zero outages).';notes.push(message);missingPower.push(message);continue;}
    const matched=[],unmatched=[];for(const row of data.rows){const label=councils.get(councilKey(row.label));if(row.count>0)(label?matched:unmatched).push({...row,label:label||row.label});}
    const rows=matched.filter(row=>selected.has(row.label)).sort((a,b)=>sort(a.label,b.label)),unassigned=unmatched.reduce((sum,row)=>sum+row.count,0);
    let caveat='';if(unassigned){
      notes.push(name+': '+countText(unassigned)+' could not be matched to a Queensland LGA ('+unmatched.map(row=>row.label).join(', ')+'). '+(statewide?'Included in the statewide total.':'Excluded from warning-area totals.'));
      if(statewide){const groups=new Map();for(const row of unmatched){const label=/^(unknown|unmatched|unassigned|not specified|not available|n\/?a)$/i.test(clean(row.label))?'LGA not specified':'Unmatched LGA ('+row.label+')';const group=groups.get(label)||{label,count:0,estimatedCount:0};group.count+=row.count;group.estimatedCount+=row.estimatedCount||0;groups.set(label,group);}rows.push(...[...groups.values()].sort((a,b)=>sort(a.label,b.label)));}
      else caveat=countText(unassigned)+' reported without an identified Queensland LGA; excluded from the warning-area total.';
    }
    const combined=[],partial=[],unknownCross=[];
    for(const group of data.crossBoundary||[]){
      if(!group.count)continue;
      const names=group.lgas.map(lga=>councils.get(councilKey(lga))||lga).sort(sort);
      const known=group.lgas.every(lga=>councils.has(councilKey(lga))),inside=names.filter(lga=>selected.has(lga)).length;
      const row={label:names.join(' / '),detail:countText(group.count)+' (combined)',count:group.count};
      if(statewide||known&&inside===names.length)combined.push(row);
      else if(inside)partial.push({...row,detail:row.detail+' — extends beyond warning LGAs; individual counts unavailable'});
      else if(!known)unknownCross.push(row);
    }
    const total=rows.reduce((sum,row)=>sum+row.count,0)+combined.reduce((sum,row)=>sum+row.count,0);
    const uncertain=Boolean(data.estimatedCustomers)&&!statewide,excluded=partial.length||unknownCross.length;
    const summary=rows.length||combined.length?`${uncertain?'Estimated total':'Total'}${excluded?' excluding cross-boundary outages':''}: ${countText(total)}.`:unassigned||uncertain||excluded?`Outage counts for ${areaLabel} are incomplete.`:`No current unplanned outages reported in ${areaLabel}.`;
    const qualifications=[];
    if(combined.length||partial.length)qualifications.push('Individual LGA customer counts for combined cross-boundary outages are unavailable.');
    if(partial.length)qualifications.push('Cross-boundary outages extending outside the warning LGAs are excluded from the warning-area total.');
    if(unknownCross.length)qualifications.push(countText(unknownCross.reduce((sum,row)=>sum+row.count,0))+' in cross-boundary outages with unmatched LGA names; warning-area counts may be incomplete.');
    if(data.estimatedCustomers)qualifications.push(`${countText(data.estimatedCustomers)} across the provider network have location-based council estimates; current outage customer counts are verified, but allocations may cross council boundaries.`);
    if(data.delayed)qualifications.push('Verified council allocations retained from '+data.councilAsOf+'.');
    if(data.locationsUnavailable)qualifications.push('Map locations unavailable; current counts are from the verified provider text feed.');
    if(data.currentAsOf&&(data.estimatedCustomers||data.delayed||data.locationsUnavailable||combined.length||partial.length||unknownCross.length))qualifications.push('Current outage source updated '+data.currentAsOf+'.');
    caveat=[caveat,...qualifications].filter(Boolean).join(' ');
    if(qualifications.length)notes.push(name+': '+qualifications.join(' '));
    sections.push({heading:'Power outages - '+name,summary,rows:[...rows.map(row=>({label:row.label,detail:countText(row.count)+(row.estimatedCount?(row.estimatedCount===row.count?' (estimated council allocation)':' (includes '+countText(row.estimatedCount)+' with estimated council allocation)'):'')+(row.spatialCount?(row.spatialCount===row.count?' (polygon-based allocation)':' (includes '+countText(row.spatialCount)+' allocated by polygon)'):'')})),...combined.map(({label,detail})=>({label,detail})),...partial.map(({label,detail})=>({label,detail}))],caveat,link:LINKS[code],linkLabel:name+' Outage Finder'});
  }
  const major=new Set(majorNames.map(roadKey)),roadGroups=new Map(),roadEvents=new Map();
  for(const r of trafficAvailable&&majorAvailable?roads:[]){if(r.condition!=='closed'||!major.has(roadKey(r.name)))continue;const id=r.id??JSON.stringify([r.geometry,r.name,r.location,r.locality]);if(roadEvents.has(id))roadEvents.get(id).geometries.push(r.geometry);else roadEvents.set(id,{...r,geometries:[r.geometry]});}
  for(const r of roadEvents.values()){const names=[...new Set(r.geometries.flatMap(g=>membership(g)))];const location=closureLocation(r),detail=r.name+' - closed'+(location?' '+location:'');for(const name of names){if(!roadGroups.has(name))roadGroups.set(name,new Set());roadGroups.get(name).add(detail);}}
  if(!trafficAvailable)notes.push('QLDTraffic was unavailable; the roads section is omitted.');else if(!majorAvailable)notes.push('Major-road classification was unavailable; the roads section is omitted.');else sections.push({heading:'Major road closures',summary:roadGroups.size?'':`No current major road closures reported in ${areaLabel}.`,rows:[...roadGroups].sort(([a],[b])=>sort(a,b)).map(([label,items])=>({label,detail:[...items].sort(sort).join('; ')})),link:LINKS.roads,linkLabel:'QLDTraffic'});
  const text=['As at '+asAt+'.',scope];
  for(const s of sections)text.push('',s.heading,...(s.summary?[s.summary]:[]),...s.rows.map(r=>'- '+r.label+': '+r.detail),...(s.caveat?[s.caveat]:[]),'Source: '+s.linkLabel+' - '+s.link);
  if(sections.length&&missingPower.length)text.push('','Power outage coverage: '+missingPower.join(' '));
  return {text:sections.length?text.join('\n'):'',sections,notes};
}
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
export function reportHtml(text,{newTab=false}={}){return String(text).split(/\r?\n/).map(line=>{if(!line)return '<p><br></p>';const attrs=newTab?' target="_blank" rel="noopener noreferrer"':'';
  const prefix=['Source: ','Further information: '].find(p=>line.startsWith(p));
  for(const url of Object.values(LINKS)){const suffix=' - '+url;if(prefix&&line.endsWith(suffix))return `<p>${prefix}<a href="${url}"${attrs}>${esc(line.slice(prefix.length,-suffix.length))}</a></p>`;}
  if(/^(Power outages - (Energex|Ergon)|Major road closures)$/.test(line))return '<p><strong>'+esc(line)+'</strong></p>';
  let value=esc(line);for(const url of Object.values(LINKS))value=value.split(url).join(`<a href="${url}"${attrs}>${url}</a>`);return '<p>'+value+'</p>';
}).join('');}
export const clipboardHtml=text=>'<html><head><meta charset="utf-8"></head><body>'+reportHtml(text)+'</body></html>';
