import {CONFIG} from '../config.js';
import {projectedBounds,geographicBounds,fitExtent,contains,lgaName,path,transform} from './geometry.js';
import {warningCanvas,clipWarningCanvas,analyseCanvas,labelWarningAreas,rasterIntersects} from './raster.js';
import {lgas,loadPublic,majorNames,loadInfrastructure} from './sources.js';
import {basemap,composeProducts,exportProducts} from './renderer.js';
import {normaliseRoads,buildReport} from './report.js';
import {providerCouncils,verifiedCurrentOutages} from './council-counts.js';
import {aest,checkAbort,canvasBlob} from './utils.js';
import {floodReference} from './flood-references.js';
import {nativeFloodLabels,catchmentFloodLabels,mapReservations,watchLegendFromMap} from './flood-display.js';
import {withDeadline} from './connections.js';
import {scopeFloodWeather,floodGeometryPixels} from './flood-scope.js';
import {currentFloodNotices,loadFloodNotices} from './flood-notices.js';
export function warningLgas(collection,masks){return collection.features.filter(f=>masks.some(m=>rasterIntersects(m,f.geometry)));}
// The combined list and per-area lists use exactly the same covered LGA pixels.
export function stormLgaCoverage(collection, mask, sourceMask) {
  // Clipping may round an antialiased edge pixel across the visibility threshold.
  for (let i = 0; i < mask.visible.length; i++) {
    if (mask.visible[i]) sourceMask.visible[i] = 1;
  }
  const labels = labelWarningAreas(sourceMask, mask), groups = new Map();
  const affected = collection.features.filter(feature => {
    const ids = new Set();
    const matched = rasterIntersects(mask, feature.geometry, cell => ids.add(labels[cell]));
    for (const id of ids) {
      if (!groups.has(id)) groups.set(id, new Set());
      groups.get(id).add(lgaName(feature));
    }
    return matched;
  });
  const areas = [...groups.keys()].sort((a, b) => a - b)
    .map(id => [...groups.get(id)].sort((a, b) => a.localeCompare(b, 'en-AU')));
  return {affected, areas};
}
async function scan(connection,names,titles,extent,boundary,width,height,signal,keepSourceMask=false){
  const image=await connection.render('warning',extent,width,height,names,titles,signal);
  const c=warningCanvas(image,width,height,extent);
  image.close?.();
  const sourceMask=keepSourceMask ? analyseCanvas(c,extent).mask : null;
  clipWarningCanvas(c,extent,boundary);
  return {...analyseCanvas(c,extent),canvas:c,sourceMask};
}
export async function scanFloods(connection,signal,onProgress=()=>{}){
  onProgress('Loading current BoM flood warnings and watches...');return currentFloodNotices(signal);
}
export async function generateSnapshot({connection,profile='thunderstorm',selection=null,tracking=false,outageLabelMinimum,signal,onProgress=()=>{}}){
  const spec=CONFIG.profiles[profile],{width,height,detection,minimumRegionalKm,padding}=CONFIG.rendering;let floodSelection=profile==='flooding'?selection:null,floodNotices=[];
  if(profile==='flooding'){
    onProgress('Checking the selected BoM flood warning...');
    if(floodSelection){floodNotices=await loadFloodNotices(floodSelection.key,signal);const current=floodNotices.find(notice=>notice.id===floodSelection.id);
      if(!current||current.revision!==floodSelection.revision)throw new Error('The selected BoM flood warning changed. Refresh warnings and select it again.');floodSelection=current;
    }else if((await currentFloodNotices(signal)).length)throw new Error('A BoM flood warning/watch is current. Refresh warnings and select one first.');
  }
  onProgress('Loading Queensland LGA polygons...');const boundary=await lgas(signal);let active,extent,scopeMasks;
  if(floodSelection){active=true;extent=fitExtent(floodSelection.extent,width,height,{minimumKm:minimumRegionalKm,padding});scopeMasks=[];}
  else if(profile==='flooding'){active=false;extent=fitExtent(projectedBounds(CONFIG.rendering.qld),width,height);}
  else {onProgress('Detecting the current '+spec.label.toLowerCase()+' warning...');const initial=await scan(connection,spec.warning,spec.titles,projectedBounds(CONFIG.rendering.qld),boundary,...detection,signal);active=initial.active;extent=active?fitExtent(initial.extent,width,height,{minimumKm:minimumRegionalKm,padding}):fitExtent(projectedBounds(CONFIG.rendering.qld),width,height);}
  onProgress('Loading shared infrastructure data and map background...');const [{data:context,notices},background]=await Promise.all([loadPublic(geographicBounds(extent),signal,{cartography:Boolean(floodSelection),riverScope:[floodSelection?.title,...(floodSelection?.catchmentNames||[])].join(' ')}),basemap(extent,width,height,signal)]);checkAbort(signal);
  if(background.failed){notices.push(background.failed+' of '+background.total+' background tiles were unavailable.');if(background.failed===background.total){context.basemapUnavailable=true;const ctx=background.canvas.getContext('2d'),p=transform(extent,width,height);ctx.fillStyle='#f2eee5';for(const f of boundary.features){ctx.beginPath();path(ctx,f.geometry,p);ctx.fill('evenodd');}}}
  onProgress('Rendering the same warning snapshot for both JPEG maps...');let [weather,radar]=await Promise.all([
    scan(connection,floodSelection?.names||spec.warning,floodSelection?.titles||spec.titles,extent,boundary,width,height,signal,active&&profile!=='flooding'),connection.render('radar',extent,width,height,CONFIG.radar.names,CONFIG.radar.titles,signal)
  ]);
  if(profile!=='flooding'&&weather.active!==active)throw new Error('The warning changed during generation. Generate maps again.');
  if(profile==='flooding'&&!floodSelection&&weather.active)throw new Error('The BoM notice list and flood map are updating. Refresh warnings and try again.');
  const displayMask=weather.mask;
  if(active&&profile==='flooding'){
    // The report uses only the selected notice. The displayed WMS image keeps
    // neighbouring warnings in this viewport, with their original symbology.
    weather=scopeFloodWeather(weather,floodSelection.scopeGeometries);scopeMasks=[weather.mask];
  }
  if(active&&profile!=='flooding')scopeMasks=[weather.mask];if(!active)scopeMasks=[];
  let floodDisplay=null;
  if(active&&profile==='flooding'){
    onProgress('Adding flood area names and the source legend...');const index=floodSelection.names[0]===spec.warning[1]?1:0,kind=index?'Flood Watch':'Flood Warning';
    const optional=promise=>promise.catch(()=>{checkAbort(signal);return null;});
    const names=optional(withDeadline(async s=>{const image=await connection.render('warning',extent,width,height,[spec.labels[index]],[],s);try{return nativeFloodLabels(warningCanvas(image,width,height,extent,boundary));}finally{image?.close?.();}},signal,20000));
    const sourceLegend=optional(Promise.resolve().then(()=>connection.legend('warning',spec.warning[index],signal)));
    let [labels,legend]=await Promise.all([names,sourceLegend]);checkAbort(signal);
    if(!labels){let refs;try{refs=(await floodReference(index?'floodWatches':'floodWarnings',signal)).collection;}catch{checkAbort(signal);}
      const currentReferences=floodNotices.flatMap(notice=>notice.referenceFeatures||[]);
      labels=catchmentFloodLabels(displayMask,currentReferences.length?{features:currentReferences}:refs,{reserved:mapReservations(width,height,context.locator)});
      if(!labels.boxes.length)notices.push('Flood area names could not be loaded.');
    }
    let legendMode=legend?'source':'standard';
    if(!legend&&kind==='Flood Watch'){
      // The map is already validated against the selected watch catchments.
      // A source swatch is optional; never change the warning detection.
      try{legend=watchLegendFromMap(weather.canvas,weather.mask,floodGeometryPixels(weather.mask,floodSelection.scopeGeometries));}catch{checkAbort(signal);}
      legendMode=legend?'map-sample':'unavailable';
      if(!legend)notices.push('The source flood watch legend could not be loaded and a map sample was unavailable.');
    }
    floodDisplay={kind,labels:labels.image,labelBoxes:labels.boxes,labelMode:labels.mode,legend,legendMode};
  }
  let trackingImage=null;if(tracking&&active&&spec.tracking.length){try{trackingImage=await connection.render('warning',extent,width,height,spec.tracking,[],signal);}catch{notices.push('Storm tracking was unavailable; it was omitted.');}}
  const coverage=weather.sourceMask ? stormLgaCoverage(boundary,weather.mask,weather.sourceMask) : null;
  const affected=coverage?.affected ?? (active?warningLgas(boundary,scopeMasks):boundary.features);if(active&&!affected.length)throw new Error('No Queensland LGA intersection could be verified for this warning');
  const generated=new Date(),roads=normaliseRoads(context.traffic,generated.getTime());
  const snapshot={extent,active,profile,profileLabel:spec.label,generated,mask:weather.mask,scopeMasks,lgas:boundary,affected,warningAreas:coverage?.areas,context,background:background.canvas,warning:weather.canvas,radar,tracking:trackingImage,roads,demo:false,outageLabelMinimum,floodDisplay,floodNotice:floodSelection,
    scopeLabel:active?(floodSelection?.title||affected.slice(0,3).map(lgaName).join(' / ')+(affected.length>3?' and surrounds':'')):'No active warning detected in Queensland'};
  // Keep the original paired snapshot for report validation. Only validated
  // Energex/Ergon current events can appear on the infrastructure map.
  const verified=verifiedCurrentOutages(context.outages,context.manifest,generated.getTime());
  const unavailable=['energex','ergon'].filter(code=>!verified[code]).map(code=>code==='energex'?'Energex':'Ergon');
  const outageNotices=unavailable.map(name=>name+' current outage feed could not be verified; omitted from the map (not zero outages).');
  for(const code of ['energex','ergon'])if(verified[code]?.current.basis==='council'&&verified[code].events.some(f=>!f.geometry))outageNotices.push((code==='energex'?'Energex':'Ergon')+' outage locations unavailable; verified text-feed counts remain in the report.');
  notices.push(...outageNotices);snapshot.outageNotices=outageNotices;
  const mapOutages={type:'FeatureCollection',features:[...Object.values(verified).flatMap(value=>value?.events||[]),
    ...(Array.isArray(context.outages?.features)?context.outages.features:[]).filter(f=>f?.properties?.provider_code==='au.qld.essentialenergy')]};
  const products=composeProducts({...snapshot,outages:mapOutages});const blobs=await exportProducts(products);radar.close?.();trackingImage?.close?.();
  return {snapshot,products,blobs,notices};
}
// Section refreshes use the saved warning footprint, not a silently changed
// warning. Each gets its own data timestamp; the shared snapshot stays intact.
export async function refreshInfrastructureSnapshot(snapshot,signal,{load=loadInfrastructure,now=()=>new Date()}={}){
  if(snapshot.demo)return {...snapshot,generated:now(),scopeGenerated:snapshot.scopeGenerated||snapshot.generated};
  const {data,notices}=await load(signal);checkAbort(signal);
  const generated=now(),context={...snapshot.context,outages:data.outages,manifest:data.manifest,traffic:data.traffic};
  const verified=verifiedCurrentOutages(context.outages,context.manifest,generated.getTime());
  const outageNotices=['energex','ergon'].filter(code=>!verified[code]).map(code=>(code==='energex'?'Energex':'Ergon')+' current outage feed could not be verified; omitted from the map (not zero outages).');
  for(const code of ['energex','ergon'])if(verified[code]?.current.basis==='council'&&verified[code].events.some(f=>!f.geometry))outageNotices.push((code==='energex'?'Energex':'Ergon')+' outage locations unavailable; verified text-feed counts remain in the report.');
  if(context.traffic?.type!=='FeatureCollection')outageNotices.push('Current road data unavailable; road closures omitted.');
  const outages={type:'FeatureCollection',features:[...Object.values(verified).flatMap(value=>value?.events||[]),...(Array.isArray(context.outages?.features)?context.outages.features:[]).filter(f=>f?.properties?.provider_code==='au.qld.essentialenergy')]};
  return {...snapshot,generated,scopeGenerated:snapshot.scopeGenerated||snapshot.generated,context,roads:normaliseRoads(context.traffic,generated.getTime()),outages,outageNotices,refreshNotices:notices};
}
export async function refreshMapProduct(snapshot,kind,connection,signal,{tracking=false,outageLabelMinimum}={}){
  let fresh,radar=null,trackingImage=null;
  try{
    if(kind==='infrastructure')fresh=await refreshInfrastructureSnapshot(snapshot,signal);
    else if(kind==='radar'){
      if(snapshot.demo)radar=snapshot.radar;
      else radar=await connection.render('radar',snapshot.extent,snapshot.warning.width,snapshot.warning.height,CONFIG.radar.names,CONFIG.radar.titles,signal);
      if(tracking&&snapshot.active&&CONFIG.profiles[snapshot.profile].tracking.length){
        if(snapshot.demo)trackingImage=snapshot.tracking;
        else trackingImage=await connection.render('warning',snapshot.extent,snapshot.warning.width,snapshot.warning.height,CONFIG.profiles[snapshot.profile].tracking,[],signal);
      }
      fresh={...snapshot,generated:new Date(),scopeGenerated:snapshot.scopeGenerated||snapshot.generated,radar,tracking:trackingImage};
    }else throw new Error('Unknown map product');
    checkAbort(signal);
    const product=composeProducts({...fresh,outages:fresh.outages||fresh.context.outages,outageLabelMinimum:outageLabelMinimum??snapshot.outageLabelMinimum},{only:kind})[kind];
    const blob=await canvasBlob(product);checkAbort(signal);return {blob,generated:fresh.generated,notices:fresh.refreshNotices||[]};
  }finally{if(!snapshot.demo){radar?.close?.();trackingImage?.close?.();}}
}
export async function refreshReport(snapshot,signal){
  return snapshotReport(await refreshInfrastructureSnapshot(snapshot,signal),signal);
}
export async function snapshotReport(snapshot,signal){const {context,active,affected,lgas,generated}=snapshot;
  let names=[],majorAvailable=true;
  if(snapshot.demo)names=snapshot.demoMajorNames||[];else if(snapshot.roads.some(r=>r.condition==='closed'))try{names=await majorNames(signal);}catch{majorAvailable=false;}
  checkAbort(signal);const selected=active?affected:lgas.features;
  return buildReport({lgas:selected,allLgas:lgas,powerCounts:snapshot.demo?providerCouncils(context.manifest,generated.getTime()):providerCouncils(context.manifest,generated.getTime(),context.outages??null),roads:snapshot.roads,trafficAvailable:context.traffic?.type==='FeatureCollection',majorNames:names,majorAvailable,asAt:aest(generated),areaLabel:active?'the LGAs affected by this warning':'Queensland',statewide:!active,
    scope:(active?'Unplanned outages and major road closures in warning LGAs; impacts may extend beyond the warning area.':'Queensland-wide unplanned outages and major road closures; no active warning detected.')+(snapshot.scopeGenerated?' Warning area as at '+aest(snapshot.scopeGenerated)+'.':'')});
}
