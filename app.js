import {CONFIG} from './config.js';
import {ArcGISConnection} from './js/arcgis.js';
import {generateSnapshot,scanFloods,snapshotReport,warningLgas,refreshMapProduct,refreshReport} from './js/pipeline.js';
import {reportHtml,clipboardHtml} from './js/report.js';
import {discoverCameras,retrievePhotos,CAMERA_PHOTO_FILTERS,normalisePhotoFilter,photoEligibility,filterCameraPhotos} from './js/cameras.js';
import {cameraMap} from './js/renderer.js';
import {collectCameraAudit,uploadCameraAudit} from './js/camera-audit.js';
import {cameraPdf} from './js/pdf.js';
import {discoverGauges,retrieveGaugeGraphs,gaugeReading,gaugeTime,gaugeTiming,GAUGE_COLOURS} from './js/gauges.js';
import {gaugeMap} from './js/gauge-map.js';
import {gaugeReportPdf} from './js/flood-pdf.js';
import {gaugeFlowLabel,gaugeFlowSummary} from './js/gauge-flow.js';
import {gaugeDiagramLayout,drawGaugeDiagram} from './js/gauge-diagram.js';
import {aest,stamp,errorText,download,checkAbort,canvasBlob} from './js/utils.js';
import {lgaCheck,recordCheck} from './js/lga-history.js';
import {lgaName} from './js/geometry.js';
import {FEEDS,readyForMaps,withDeadline,checkLayerConnections} from './js/connections.js';
import {normaliseLabelMinimum} from './js/outage-style.js';
const $=id=>document.getElementById(id),demo=document.body.dataset.mode==='demo';
const connection=new ArcGISConnection(),state={profile:'thunderstorm',ready:demo,connected:demo,authVersion:0,checkVersion:0,checkController:null,feedStates:new Map(),version:0,gen:null,extra:null,pdf:null,pdfKind:null,audit:null,auditArchive:null,snapshot:null,cameras:[],cameraPhase:'idle',cameraNotices:[],gauges:[],gaugeMap:null,flowDiagrams:[],gaugeStatus:'idle',floods:[],floodScanned:false,floodAttempted:false,urls:[],products:new Map(),refreshes:new Map(),originalReport:''};
function save(key,value){try{localStorage.setItem('qldMapping.'+key,value);}catch{}}
function stored(key,fallback=''){try{return localStorage.getItem('qldMapping.'+key)||fallback;}catch{return fallback;}}
function status(text){$('generationStatus').textContent=text;}
function showAffectedLgas(snapshot) {
  const names = snapshot.active ? [...new Set(snapshot.affected.map(lgaName).filter(Boolean))] : [];
  const summary = $('affectedLgas');
  summary.textContent = snapshot.active ? names.join(' · ') : 'No active warning detected in Queensland; statewide context is shown.';
  summary.append(document.createElement('br'), 'Total LGAs: ' + names.length);
  showWarningAreas(snapshot.warningAreas);
}
function showWarningAreas(areas) {
  const panel = $('warningAreas'), list = $('warningAreaList');
  list.replaceChildren();
  panel.hidden = !areas?.length;
  if (panel.hidden) return;
  for (const names of areas) {
    const item = document.createElement('li');
    item.textContent = names.join(' · ');
    list.append(item);
  }
}
async function showLgaChanges(snapshot, run) {
  const check = lgaCheck(snapshot);
  if (!check) return;
  const element = $('lgaChanges');
  let result;
  try {
    const source = demo ? ['demo'] : ['live', connection.portal.url, connection.layers.warning.config.itemId];
    result = await recordCheck([...source, snapshot.profile], check);
  } catch {
    result = {message: 'Comparison unavailable. This browser could not save the check.'};
  }
  if (run !== state.version) return;
  element.replaceChildren();
  function line(text) {
    const row = document.createElement('p');
    row.textContent = text;
    element.append(row);
  }
  line(result.message);
  if (result.added) {
    if (result.added.length) line('Added (' + result.added.length + ') · ' + result.added.join(' · '));
    if (result.removed.length) line('Dropped off (' + result.removed.length + ') · ' + result.removed.join(' · '));
    if (!result.added.length && !result.removed.length) line('No change to affected LGAs.');
  }
  element.hidden = false;
}
function readyStatus(){if(!state.ready)return 'Checking the required warning, radar and LGA layers...';if(state.profile!=='flooding'||demo)return 'Core map layers are ready. Generate current warning maps.';if(!state.floodScanned)return 'Load current BoM warnings before generating maps.';if(!state.floods.length)return 'No current BoM flood warnings or watches in Queensland. Generate a statewide map.';return $('floodChoice').value?'BoM warning selected. Generate maps for all its catchments.':'Select a BoM flood warning or watch, then generate maps.';}
function showFloodNotice(){const notice=state.floods.find(area=>area.id===$('floodChoice').value);$('floodSource').hidden=!notice;if(!notice&&state.floods.length){$('floodStatus').textContent=state.floods.length+' current BoM flood warnings / watches found. Choose one to include all its catchments.';}if(notice){$('floodSource').href=notice.sourceUrl;$('floodStatus').textContent=notice.catchmentNames.length+' catchment'+(notice.catchmentNames.length===1?'':'s')+' included: '+notice.catchmentNames.join(' · ')+'. River diagrams stay grouped by river system.';}}
function resetFloodChoice(text){$('floodSource').hidden=true;const option=document.createElement('option');option.value='';option.textContent=text;$('floodChoice').replaceChildren(option);$('floodStatus').textContent=text;}
function updateButtons(){const busy=Boolean(state.gen),flood=state.profile==='flooding';
  const canRefresh=Boolean(state.snapshot)&&state.ready&&!busy;
  for(const [id,kind] of [['refreshAreas','areas'],['refreshReport','report'],['refreshCameras','cameras'],['refreshGauges','gauges'],['refreshRadar','radar'],['refreshInfrastructure','infrastructure']]){const button=$(id);button.disabled=!canRefresh||state.refreshes.has(kind)||(['cameras','gauges'].includes(kind)&&(!state.snapshot?.active||Boolean(state.pdf)))||(kind==='gauges'&&!flood);}

  $('generate').disabled=busy||!state.ready||(flood&&!demo&&(!state.floodScanned||(state.floods.length&&!$('floodChoice').value)));$('cancelGenerate').hidden=!busy;$('scanFloods').disabled=busy||!state.ready;$('floodChoice').disabled=!demo&&(busy||!state.ready||!state.floodScanned||!state.floods.length);
  $('cameraAuditPanel').hidden=demo;
  $('collectCameraAudit').disabled=demo||!state.connected||busy||Boolean(state.pdf)||Boolean(state.audit)||Boolean(state.checkController);
  $('cancelCameraAudit').hidden=!state.audit;
  $('downloadCameraAudit').disabled=!state.auditArchive||Boolean(state.audit);
  $('uploadCameraAudit').disabled=!state.auditArchive||Boolean(state.audit)||!state.connected||state.auditArchive.uploaded.size===state.auditArchive.parts.length;
  $('cameraAuditToken').disabled=Boolean(state.audit)||!state.auditArchive;
  $('cameraPdf').disabled=Boolean(state.pdf)||!state.snapshot?.active||state.cameraPhase!=='ready'||!cameraPhotoSelection().cameras.length;$('cameraFilter').disabled=state.pdfKind==='cameras';
  $('gaugePdf').disabled=Boolean(state.pdf)||!state.snapshot?.active||!flood||state.gaugeStatus!=='ready'||!state.gauges.length;$('gaugePanel').hidden=!flood;
  $('cancelPdf').hidden=state.pdfKind!=='cameras';$('cancelGaugePdf').hidden=state.pdfKind!=='gauges';$('trackingControl').hidden=state.profile!=='thunderstorm';$('floodPanel').hidden=!flood;$('tracking').disabled=busy;$('outageLabelMinimum').disabled=busy;
}
function restoreCameraFilter(){$('cameraFilter').value=normalisePhotoFilter(stored('cameraFilter.'+state.profile),state.profile);}
function cameraPhotoSelection(now=Date.now()){return filterCameraPhotos(state.cameras,{filter:$('cameraFilter').value,profile:state.snapshot?.profile||state.profile,now});}
function cameraOmissions(result){const labels={network:'browser/network blocked',source:'source request failed',timeout:'timed out',invalid:'invalid or unreadable image',fallback:'image export fallback failed'},details=Object.entries(result.failures||{}).filter(([,count])=>count).map(([reason,count])=>count+' '+labels[reason]).join('; ');return [result.duplicates?result.duplicates+(result.duplicates===1?' duplicate photo':' duplicate photos'):'',result.stale?result.stale+' older than the selected age limit':'',result.unverified?result.unverified+' with unverified capture times':'',result.unavailable?result.unavailable+' inaccessible'+(details?' ('+details+')':''):''].filter(Boolean).join(', ');}
function refreshCameras(){
  const now=Date.now(),selected=cameraPhotoSelection(now),omitted=cameraOmissions(selected);
  const extra=selected.cameras.filter(c=>c.source==='seq').length;
  $('cameraList').replaceChildren();$('cameraStatus').textContent=selected.cameras.length+' of '+state.cameras.length+' cameras shown. '+(extra?extra+' from the SEQ Weather catalogue. ':'')+(omitted?omitted+' excluded. ':'')+state.cameraNotices.join(' ');
  for(const camera of selected.cameras){const card=document.createElement('article');card.className='camera-item';const title=document.createElement('strong');title.textContent=camera.name;const source=document.createElement('small');source.textContent=camera.sourceLabel;const time=document.createElement('small'),captured=photoEligibility(camera,now,'all').capturedAt;time.textContent=captured?'Captured: '+aest(captured):'Capture time unverified';const a=document.createElement('a');a.href=camera.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Open source image';card.append(title,source,time,a);$('cameraList').append(card);}
}
function reportClear(text='Generate maps to prepare report text.'){state.originalReport='';$('reportEditor').value='';$('reportEditor').disabled=true;$('reportPreview').innerHTML='';$('reportPreview').hidden=true;$('copyReport').disabled=true;$('resetReport').disabled=true;$('reportNotices').textContent='';$('reportNotices').hidden=true;$('reportStatus').textContent=text;}
function preview(){const text=$('reportEditor').value;$('reportPreview').innerHTML=reportHtml(text,{newTab:true});$('reportPreview').hidden=!text.trim();$('copyReport').disabled=!text.trim();$('resetReport').disabled=text===state.originalReport;}
function showReport(result){state.originalReport=result.text;$('reportEditor').value=result.text;$('reportEditor').disabled=!result.text;$('reportNotices').textContent=result.notes.join(' ');$('reportNotices').hidden=!result.notes.length;$('reportStatus').textContent=result.text?'Ready to copy or edit.':'No copyable report is available for this snapshot.';preview();}
function invalidate(message='Generate maps for the selected warning type.') {state.version++;$('warningAreas').hidden=true;$('lgaChanges').hidden=true;for(const key of ['gen','extra','pdf','audit']){state[key]?.abort();state[key]=null;}state.auditArchive=null;$('cameraAuditToken').value='';$('cameraAuditStatus').textContent='Collect all camera views for comparison, including duplicates.';$('cameraAuditProgress').hidden=true;$('cameraAuditLink').hidden=true;for(const url of state.urls)URL.revokeObjectURL(url);state.urls=[];for(const controller of state.refreshes.values())controller.abort();state.refreshes.clear();state.products.clear();state.pdfKind=null;state.snapshot=null;state.cameras=[];state.cameraPhase='idle';state.cameraNotices=[];state.gauges=[];state.gaugeMap=null;state.gaugeSnapshot=null;state.flowDiagrams=[];state.gaugeStatus='idle';$('gaugeList').replaceChildren();$('gaugeStatus').textContent='Generate a selected flood area to find its river gauges.';$('radarRefreshStatus').textContent='';$('infrastructureRefreshStatus').textContent='';$('mapCount').textContent='Two JPEG exports';$('maps').replaceChildren();$('mapEmpty').hidden=false;$('mapEmpty').textContent=message;$('affectedLgas').textContent='Generate maps to analyse.';$('affectedDistricts').textContent='Generate maps to analyse.';$('scopeBadge').textContent='Not generated';$('cameraList').replaceChildren();$('cameraStatus').textContent='Generate a warning map to find cameras inside its footprint.';$('pdfProgress').hidden=true;$('gaugePdfProgress').hidden=true;$('dataNotices').hidden=true;reportClear();updateButtons();}
function addProduct(blob,title,filename,key=filename){const previous=state.products.get(key);if(previous){URL.revokeObjectURL(previous.url);state.urls=state.urls.filter(url=>url!==previous.url);}const url=URL.createObjectURL(blob);state.urls.push(url);const card=document.createElement('article');card.className='map-card';const im=document.createElement('img');im.src=url;im.alt=title;const caption=document.createElement('div');caption.className='map-caption';const name=document.createElement('span');name.textContent=title;const a=document.createElement('a');a.href=url;a.download=filename;a.textContent='Download JPEG';caption.append(name,a);card.append(im,caption);state.products.set(key,{url,card});$('maps').replaceChildren(...[...state.products.values()].map(product=>product.card));}
async function generate(){if(!state.ready)return;invalidate();const run=state.version,controller=new AbortController();state.gen=controller;updateButtons();reportClear('Generating report text with the new maps...');status('Preparing warning detection...');
  try{const selection=state.floods.find(f=>f.id===$('floodChoice').value)||null;
    const outageLabelMinimum=normaliseLabelMinimum($('outageLabelMinimum').value);
    const result=demo?await(await import('./js/demo.js')).demoProducts(state.profile,{noWarning:$('noWarning').checked,tracking:$('tracking').checked,outageLabelMinimum}):await generateSnapshot({connection,profile:state.profile,selection,tracking:$('tracking').checked,outageLabelMinimum,signal:controller.signal,onProgress:text=>{if(run===state.version)status(text);}});
    checkAbort(controller.signal);if(run!==state.version)return;const {snapshot,blobs,notices}=result;state.snapshot=snapshot;
    const base=(demo?'DEMO-':'')+state.profile+'-'+stamp(snapshot.generated);addProduct(blobs.radar,'Warning + Radar',base+'-radar.jpg','radar');addProduct(blobs.infrastructure,'Warning + Infrastructure Impacts',base+'-infrastructure.jpg','infrastructure');$('mapEmpty').hidden=true;$('radarRefreshStatus').textContent='Updated '+aest(snapshot.generated);$('infrastructureRefreshStatus').textContent='Updated '+aest(snapshot.generated);
    $('scopeBadge').textContent=snapshot.active?'Warning LGAs':'Statewide';
    showAffectedLgas(snapshot);
    void showLgaChanges(snapshot, run);
    $('dataNotices').textContent=notices.join(' ');$('dataNotices').hidden=!notices.length;status((demo?'DEMO: ':'')+(snapshot.active?'Current warning maps generated':'Statewide maps generated')+' · '+aest(snapshot.generated));
    // The map links are usable before optional report/camera work begins.
    const extra=new AbortController();state.extra=extra;
    setTimeout(()=>{if(run!==state.version)return;void runSection('report',async signal=>{try{const report=await snapshotReport(snapshot,signal);if(run===state.version&&!signal.aborted)showReport(report);}catch(error){if(run===state.version&&!signal.aborted)reportClear('Report text could not complete: '+errorText(error));}},extra.signal);void runSection('areas',signal=>loadDistricts(snapshot,run,signal),extra.signal);void runSection('cameras',signal=>loadCameras(snapshot,run,signal),extra.signal);if(snapshot.profile==='flooding')void runSection('gauges',signal=>loadGauges(snapshot,run,signal),extra.signal);},0);
  }catch(error){if(run!==state.version)return;reportClear('Generate maps again to prepare report text.');status(error.name==='AbortError'?'Generation cancelled.':errorText(error));$('mapEmpty').hidden=false;$('mapEmpty').textContent='No new maps were generated. '+(error.name==='AbortError'?'':errorText(error));}
  finally{if(run===state.version){state.gen=null;updateButtons();}}
}
async function runSection(kind,task,parentSignal){
  if(state.refreshes.has(kind)||parentSignal?.aborted)return;
  const controller=new AbortController(),run=state.version,abort=()=>controller.abort();
  parentSignal?.addEventListener('abort',abort,{once:true});state.refreshes.set(kind,controller);updateButtons();
  try{await task(controller.signal);}
  finally{parentSignal?.removeEventListener('abort',abort);if(run===state.version&&state.refreshes.get(kind)===controller){state.refreshes.delete(kind);updateButtons();}}
}
async function loadDistricts(snapshot,run,signal){
  if(!snapshot.active){$('affectedDistricts').textContent='No active warning.';return;}
  $('affectedDistricts').textContent='Checking disaster districts against the warning footprint...';
  const result=await (demo?Promise.resolve('Example District (synthetic)'):connection.districts(signal).then(collection=>[...new Set(warningLgas(collection,snapshot.scopeMasks).map(f=>f.properties?.[CONFIG.arcgis.districts.nameField]||f.properties?.name).filter(Boolean))].join(' · ')||'No intersecting districts detected.').catch(error=>'District source unavailable: '+errorText(error)));
  if(run===state.version&&!signal.aborted)$('affectedDistricts').textContent=result;
}
async function loadCameras(snapshot,run,signal){
  if(!snapshot.active){state.cameraPhase='ready';$('cameraStatus').textContent='No active warning: camera reports are disabled.';return;}
  state.cameraPhase='loading';updateButtons();$('cameraStatus').textContent='Checking cameras against the warning footprint...';
  try{
    const cameras=demo?{cameras:(await import('./js/demo.js')).demoCameras(snapshot),notices:[]}:await discoverCameras(connection,snapshot.scopeMasks,signal);
    checkAbort(signal);if(run!==state.version)return;
    state.cameraPhase='ready';state.cameraNotices=cameras.notices;state.cameras=cameras.cameras;refreshCameras();
  }catch(error){if(run!==state.version||signal.aborted)return;state.cameraPhase='error';$('cameraStatus').textContent='Camera analysis unavailable: '+errorText(error);}
  finally{if(run===state.version)updateButtons();}
}
async function extras(snapshot,run,signal){await Promise.all([loadDistricts(snapshot,run,signal),loadCameras(snapshot,run,signal)]);}
async function refreshSection(kind){
  const snapshot=state.snapshot,run=state.version;
  if(!snapshot||!state.ready||state.gen||state.refreshes.has(kind)||(['cameras','gauges'].includes(kind)&&(!snapshot.active||state.pdf))||(kind==='gauges'&&snapshot.profile!=='flooding'))return;
  await runSection(kind,async signal=>{
    try{
      if(kind==='areas'){
        // The LGAs and history belong to the saved warning footprint.
        showAffectedLgas(snapshot);
        await loadDistricts(snapshot,run,signal);
      }else if(kind==='report'){
        $('reportStatus').textContent='Refreshing current outages and road closures...';
        const report=await refreshReport(snapshot,signal);checkAbort(signal);if(run===state.version)showReport(report);
      }else if(kind==='cameras')await loadCameras(snapshot,run,signal);
      else if(kind==='gauges')await loadGauges({...snapshot,generated:new Date(),scopeGenerated:snapshot.generated},run,signal);
      else if(kind==='radar'||kind==='infrastructure'){
        const message=$(kind==='radar'?'radarRefreshStatus':'infrastructureRefreshStatus');message.textContent='Refreshing...';
        const result=await refreshMapProduct(snapshot,kind,connection,signal,{tracking:$('tracking').checked,outageLabelMinimum:normaliseLabelMinimum($('outageLabelMinimum').value)});
        checkAbort(signal);if(run!==state.version)return;
        addProduct(result.blob,kind==='radar'?'Warning + Radar':'Warning + Infrastructure Impacts',(demo?'DEMO-':'')+snapshot.profile+'-'+stamp(result.generated)+'-'+kind+'.jpg',kind);
        message.textContent='Updated '+aest(result.generated)+(result.notices.length?' · '+result.notices.join(' '):'');
      }
    }catch(error){
      if(run!==state.version||signal.aborted)return;
      const id={areas:'affectedDistricts',report:'reportStatus',cameras:'cameraStatus',gauges:'gaugeStatus',radar:'radarRefreshStatus',infrastructure:'infrastructureRefreshStatus'}[kind];
      $(id).textContent='Refresh failed: '+errorText(error)+' · Previous output not refreshed.';
    }
  });
}
async function loadGauges(snapshot,run,signal){
  if(!snapshot.active){state.gaugeStatus='ready';$('gaugeStatus').textContent='No active flood area: gauge reports are disabled.';updateButtons();return;}
  state.gaugeStatus='loading';$('gaugeStatus').textContent='Checking river gauges inside the selected flood area...';updateButtons();
  try{const gauges=demo?(await import('./js/demo.js')).demoGauges(snapshot):await discoverGauges(connection,snapshot.scopeMasks,signal,{includeFlow:CONFIG.gauges.flowEnabled});checkAbort(signal);if(run!==state.version)return;
    const map=gaugeMap(snapshot,gauges),blob=await canvasBlob(map),diagrams=[],diagramProducts=[];let flowNotice='';
    if(CONFIG.gauges.flowEnabled)try{const layout=gaugeDiagramLayout(gauges);flowNotice=layout.unconnected.length?layout.unconnected.length+' gauges have no verified selected connection; their readings remain in the index.':'';
      for(const page of layout.pages){checkAbort(signal);const image=drawGaugeDiagram(snapshot,page,{signal}),flowBlob=await canvasBlob(image);checkAbort(signal);if(run!==state.version)return;
        diagrams.push({...page,data:image.toDataURL('image/jpeg',.94),width:image.width,height:image.height});diagramProducts.push(flowBlob);
      }
    }catch(error){checkAbort(signal);diagrams.length=0;diagramProducts.length=0;flowNotice='The river diagram could not be laid out. Gauge readings remain available in the index.';}
    checkAbort(signal);if(run!==state.version)return;state.gauges=gauges;state.gaugeMap=map;state.gaugeSnapshot=snapshot;state.flowDiagrams=diagrams;state.gaugeStatus='ready';
    const base=(demo?'DEMO-':'')+'flooding-'+stamp(snapshot.generated);addProduct(blob,'Flood Warning / Watch + River Gauges',base+'-gauges.jpg','gauges');
    if(CONFIG.gauges.flowEnabled)diagramProducts.forEach((product,index)=>addProduct(product,'River gauge flow — '+(index+1)+' of '+diagrams.length,base+'-river-flow-'+(index+1)+'.jpg','flow-'+index));$('mapCount').textContent=(3+diagrams.length)+' JPEG exports';
    $('gaugeList').replaceChildren();
    $('gaugeStatus').textContent=gauges.length+' river gauges inside the selected flood area. Updated '+aest(snapshot.generated)+'. '+(CONFIG.gauges.flowEnabled?gaugeFlowSummary(gauges)+' '+flowNotice+' ':'')+'Graphs load on request.';
    for(const gauge of gauges){const card=document.createElement('article');card.className='camera-item gauge-item';card.style.borderLeftColor=GAUGE_COLOURS[gauge.category];const title=document.createElement('strong');title.textContent=gauge.label+' · '+gauge.name+(gauge.stationId?' ['+gauge.stationId+']':'');const reading=document.createElement('p');reading.textContent=gaugeReading(gauge);const observed=document.createElement('small');observed.textContent='Observed: '+gaugeTime(gauge.observedAt);const updated=document.createElement('small');updated.textContent='Feed updated: '+gaugeTime(gauge.updatedAt);card.append(title,reading,observed,updated);
      if(CONFIG.gauges.flowEnabled){const flow=document.createElement('small');flow.textContent=gaugeFlowLabel(gauge);card.append(flow);}
      const timing=gaugeTiming(gauge,snapshot.generated.getTime());if(timing.length){const warning=document.createElement('small');warning.className='gauge-age';warning.textContent=timing.join(' · ');card.append(warning);}
      if(gauge.graphUrl){const link=document.createElement('a');link.href=gauge.graphUrl;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Open source graph';card.append(link);}else{const note=document.createElement('small');note.textContent='Graph link unavailable.';card.append(note);}$('gaugeList').append(card);
    }
  }catch(error){if(run!==state.version||signal.aborted)return;state.gaugeStatus='error';$('gaugeStatus').textContent='River gauges unavailable: '+errorText(error);}
  finally{if(run===state.version)updateButtons();}
}
async function makePdf(kind){const gaugeDocument=kind==='gauges',snapshot=gaugeDocument?(state.gaugeSnapshot||state.snapshot):state.snapshot,items=gaugeDocument?[...state.gauges]:[...state.cameras];
  if(state.pdf||!snapshot?.active||!items.length||(gaugeDocument?(snapshot.profile!=='flooding'||state.gaugeStatus!=='ready'):state.cameraPhase!=='ready'))return;
  const run=state.version,controller=new AbortController(),message=$(gaugeDocument?'gaugeStatus':'cameraStatus'),progressBar=$(gaugeDocument?'gaugePdfProgress':'pdfProgress'),exportNow=Date.now(),photoFilter=normalisePhotoFilter($('cameraFilter').value,snapshot.profile);state.pdf=controller;state.pdfKind=kind;updateButtons();progressBar.hidden=false;progressBar.value=0;progressBar.max=items.length;
  const progress=n=>{if(run===state.version){progressBar.value=n;message.textContent='Loading '+(gaugeDocument?'gauge graphs ':'camera photographs ')+n+' / '+items.length+'...';}};
  try{const fixtures=demo?await import('./js/demo.js'):null;let doc,summary;
    if(gaugeDocument){const graphs=fixtures?{entries:fixtures.demoGaugeGraphs(items),unavailable:0}:await retrieveGaugeGraphs(items,{connection,signal:controller.signal,onProgress:progress});checkAbort(controller.signal);if(run!==state.version)return;
      const map=state.gaugeMap,notes=graphs.unavailable?[graphs.unavailable+' graphs unavailable; their station readings remain in the report.']:[];
      message.textContent='Composing the river gauge report...';doc=gaugeReportPdf({jsPDF:globalThis.jspdf?.jsPDF,snapshot,gauges:items,graphs:graphs.entries,gaugeOverview:map?{data:map.toDataURL('image/jpeg',.94),width:map.width,height:map.height}:null,flowDiagrams:CONFIG.gauges.flowEnabled?state.flowDiagrams:[],includeFlow:CONFIG.gauges.flowEnabled,notes,signal:controller.signal});summary=items.length+' gauges. '+notes.join(' ');
    }else{const selection=filterCameraPhotos(items,{filter:photoFilter,profile:snapshot.profile,now:exportNow}),photos=fixtures?{included:fixtures.demoPhotos(selection.cameras),stale:selection.stale,unverified:selection.unverified,unavailable:0}:await retrievePhotos(items,{connection,signal:controller.signal,onProgress:progress,profile:snapshot.profile,filter:photoFilter,now:exportNow});checkAbort(controller.signal);if(run!==state.version)return;
      const omitted=cameraOmissions(photos),filterLabel=CAMERA_PHOTO_FILTERS[photoFilter].label;
      if(!photos.included.length)throw new Error('No eligible photographs were retrieved. '+(omitted?omitted+'. ':'')+'No camera PDF generated.');
      message.textContent='Composing the camera report...';const map=cameraMap(snapshot,photos.included.map(entry=>entry.camera)),overview={data:map.toDataURL('image/jpeg',.88),width:map.width,height:map.height};
      doc=cameraPdf({jsPDF:globalThis.jspdf?.jsPDF,snapshot,photos:photos.included,overview,signal:controller.signal,photoFilterLabel:filterLabel});summary=photos.included.length+' photographs. '+(photos.recovered?photos.recovered+' recovered via organisation image export. ':'')+'Filter: '+filterLabel+'. '+(omitted?omitted+' omitted. ':'')+(state.cameraNotices.length?'Some camera sources were unavailable.':'');
    }
    checkAbort(controller.signal);if(run!==state.version)return;download(doc.output('blob'),(demo?'DEMO-':'')+(gaugeDocument?'river-gauge-report-':'camera-situation-report-')+stamp(snapshot.generated)+'.pdf');message.textContent='PDF generated: '+summary;
  }catch(error){if(run===state.version)message.textContent=error.name==='AbortError'?'PDF generation cancelled.':errorText(error);}
  finally{if(run===state.version){state.pdf=null;state.pdfKind=null;progressBar.hidden=true;updateButtons();}}
}

async function makeCameraAudit(){
  if(demo||!state.connected||state.gen||state.pdf||state.audit||state.checkController)return;
  const controller=new AbortController(),run=state.version,message=$('cameraAuditStatus'),progress=$('cameraAuditProgress');
  state.audit=controller;state.auditArchive=null;$('cameraAuditLink').hidden=true;$('cameraAuditToken').value='';updateButtons();
  progress.hidden=true;message.textContent='Loading all camera catalogues...';
  try{
    const audit=await collectCameraAudit(connection,{signal:controller.signal,onProgress:p=>{
      if(run!==state.version||controller.signal.aborted)return;
      if(p.phase==='photos'){progress.hidden=false;progress.max=Math.max(1,p.total);progress.value=p.done;message.textContent='Retrieving photographs: '+p.done+' / '+p.total+'...';}
      else if(p.phase==='packaging')message.textContent='Preparing camera audit ZIP...';
    }});
    checkAbort(controller.signal);if(run!==state.version)return;
    state.auditArchive=audit;
    const c=audit.manifest.counts,missing=audit.manifest.sources.filter(s=>s.status==='unavailable'||s.status==='empty');
    message.textContent=c.retrieved+' / '+c.total+' photographs retrieved; '+c.unavailable+' inaccessible. '+(missing.length?'Incomplete feeds: '+missing.map(s=>s.source).join(', ')+'. ':'')+'ZIP ready for download or GitHub upload.';
    download(audit.archive,'camera-audit-'+audit.id+'.zip');
  }catch(error){if(run===state.version)message.textContent=controller.signal.aborted?'Camera audit cancelled.':errorText(error);}
  finally{if(run===state.version){state.audit=null;progress.hidden=true;updateButtons();}}
}
async function sendCameraAudit(){
  const audit=state.auditArchive;
  if(demo||!state.connected||!audit||state.audit||audit.uploaded.size===audit.parts.length)return;
  let token=$('cameraAuditToken').value.trim();$('cameraAuditToken').value='';
  if(!/^github_pat_[A-Za-z0-9_]+$/.test(token)){$('cameraAuditStatus').textContent='Enter a fine-grained GitHub token with Contents: Read and write for mapping.';return;}
  if(!window.confirm('Publish these public camera snapshots and their comparison metadata to the public gowlettluke/mapping repository, camera-audit-uploads branch? No ArcGIS credentials or image URLs are included.')){token='';return;}
  const controller=new AbortController(),run=state.version,message=$('cameraAuditStatus'),progress=$('cameraAuditProgress');
  state.audit=controller;updateButtons();progress.hidden=false;progress.max=audit.parts.length;progress.value=audit.uploaded.size;
  message.textContent='Uploading camera audit to GitHub...';
  try{
    const url=await uploadCameraAudit(audit,token,{signal:controller.signal,onProgress:(done,total)=>{
      if(run===state.version){progress.value=done;message.textContent='Uploaded '+done+' / '+total+' ZIP parts...';}
    }});
    if(run!==state.version)return;
    const link=$('cameraAuditLink');link.href=url;link.hidden=false;message.textContent='GitHub confirmed all '+audit.parts.length+' ZIP parts. Share the audit folder link for comparison.';
  }catch(error){if(run===state.version)message.textContent=(controller.signal.aborted?'Upload cancelled.':errorText(error))+' '+audit.uploaded.size+' / '+audit.parts.length+' parts confirmed.';}
  finally{token='';if(run===state.version){state.audit=null;progress.hidden=true;updateButtons();}}
}

const feedCards=new Map();
function cameraSourceControl(result,card){
  const spec=result.id==='gauges'?CONFIG.arcgis.gauges:CONFIG.arcgis.cameras.find(spec=>'camera-'+spec.key===result.id);card.source?.remove();card.source=null;
  if(!spec||result.status!=='error'||!(spec.key in connection.featureChoices))return;
  const candidates=connection.featureChoices[spec.key]||[],group=document.createElement('div');group.className='feed-source';
  const label=document.createElement('label');label.textContent=candidates.length>1?'Choose the ArcGIS layer source':'ArcGIS layer item link or ID';
  const input=document.createElement(candidates.length>1?'select':'input');input.setAttribute('aria-label',spec.label+' ArcGIS source');
  if(candidates.length>1){const blank=document.createElement('option');blank.value='';blank.textContent='Choose the correct source';input.append(blank);for(const item of candidates){const option=document.createElement('option');option.value=item.id;option.textContent=item.title+' ('+(item.owner||'owner unavailable')+')';input.append(option);}}
  else{input.type='text';input.placeholder='Paste the item-page link from ArcGIS';}
  input.value=connection.featureSelections.get(spec.key)||'';const button=document.createElement('button');button.textContent='Use item and recheck';button.type='button';
  button.addEventListener('click',()=>{try{connection.setFeatureSelection(spec,input.value);void verify();}catch(error){card.detail.textContent=errorText(error);}});
  label.append(input);group.append(label,button);card.element.append(group);card.source=group;
}
function showSession(connected){$('connectionPanel').hidden=connected;$('appView').hidden=!connected;$('signOut').hidden=!connected||demo;}
function updateFeed(result){const previous=state.feedStates.get(result.id)||{};state.feedStates.set(result.id,{...previous,...result});const card=feedCards.get(result.id);if(!card)return;
  card.element.dataset.status=result.status;card.badge.textContent=({ok:'Connected',warning:'Available with caveats',error:'Unavailable',checking:'Checking',pending:'Waiting'})[result.status]||'Waiting';card.detail.textContent=result.detail||'';cameraSourceControl(result,card);
  state.ready=state.connected&&readyForMaps(state.feedStates);const values=[...state.feedStates.values()],finished=values.filter(v=>['ok','warning','error'].includes(v.status)).length,errors=values.filter(v=>v.status==='error').length,warnings=values.filter(v=>v.status==='warning').length;
  $('connectionStatus').textContent=finished===FEEDS.length?`${finished-errors} connections available${warnings?`; ${warnings} with caveats`:''}${errors?`; ${errors} unavailable`:''}. ${state.ready?'Core map layers are ready.':'Required map layers must connect before generation.'}`:`Checking layer connections: ${finished} / ${FEEDS.length} complete.`;
  if(!state.gen&&!state.snapshot)status(readyStatus());updateButtons();
}
function resetFeedCards(){state.feedStates.clear();feedCards.clear();$('feedChecks').replaceChildren();for(const feed of FEEDS){const element=document.createElement('article');element.className='feed-card';const title=document.createElement('strong');title.textContent=feed.label+(feed.required?' · required':'');const badge=document.createElement('span');badge.className='badge';const detail=document.createElement('p');element.append(title,badge,detail);$('feedChecks').append(element);feedCards.set(feed.id,{element,badge,detail});updateFeed({id:feed.id,status:'pending',detail:'Waiting to check...'});}}
function weatherChoices(){let needsChoice=false;for(const role of ['warning','radar']){const items=connection.choices[role]||[],select=$(role+'Item'),selected=select.value;select.replaceChildren();if(items.length!==1){needsChoice=true;const option=document.createElement('option');option.value='';option.textContent=items.length?'Choose the correct portal item':'No accessible item found';select.append(option);}for(const item of items){const option=document.createElement('option');option.value=item.id;option.textContent=item.title+' ('+item.owner+')';select.append(option);}if(items.some(item=>item.id===selected))select.value=selected;}$('layerChoices').hidden=!needsChoice;}
async function verify(){if(!state.connected||demo)return;state.checkController?.abort();connection.featureItems.clear();const controller=new AbortController(),run=++state.checkVersion;state.checkController=controller;state.ready=false;state.floods=[];state.floodScanned=false;state.floodAttempted=false;resetFloodChoice('Waiting for map connections...');invalidate();$('verifyFeeds').disabled=true;resetFeedCards();
  const current=()=>run===state.checkVersion&&state.connected&&!controller.signal.aborted;
  try{
    try{await withDeadline(signal=>connection.discoverWeather(signal),controller.signal);}
    catch(error){if(!current())return;connection.choices={warning:[],radar:[]};$('connectionStatus').textContent='Weather item discovery failed: '+errorText(error);}
    if(!current())return;weatherChoices();
    await checkLayerConnections(connection,{warningId:$('warningItem').value,radarId:$('radarItem').value,signal:controller.signal,onUpdate:result=>{if(current())updateFeed(result);}});
    if(current()&&!state.ready)status('Required map layers are unavailable. Review their connection status and recheck layers.');
  }catch(error){if(current())$('connectionStatus').textContent='Layer checks could not finish: '+errorText(error);}
  finally{if(current()){state.checkController=null;$('verifyFeeds').disabled=false;updateButtons();if(state.profile==='flooding'&&state.ready&&!state.floodAttempted&&!state.gen)void scanFlood();}}
}
async function connect(resume=false){const run=++state.authVersion;state.checkVersion++;state.checkController?.abort();state.connected=false;state.ready=false;showSession(false);invalidate();$('signIn').disabled=true;$('orgPrefix').disabled=true;$('loginStatus').textContent=resume?'Checking your ArcGIS session...':'Opening ArcGIS sign-in...';const prefix=$('orgPrefix').value;save('orgPrefix',prefix);
  try{const result=await connection.connect(prefix,CONFIG.arcgis.clientId,{resume});if(run!==state.authVersion)return;state.connected=true;state.floods=[];state.floodScanned=false;$('account').textContent=result.user;showSession(true);void verify();}
  catch(error){if(run!==state.authVersion)return;$('loginStatus').textContent=resume?'Sign in to your ArcGIS organisation to continue.':errorText(error);state.ready=false;showSession(false);updateButtons();}
  finally{if(run===state.authVersion){$('signIn').disabled=false;$('orgPrefix').disabled=false;}}
}
async function scanFlood(){
  if(!state.ready||state.gen||state.profile!=='flooding')return;
  invalidate('Loading current BoM flood warnings and watches...');const run=state.version,controller=new AbortController();
  state.floods=[];state.floodScanned=false;state.floodAttempted=true;state.gen=controller;resetFloodChoice('Loading current BoM warnings...');
  $('floodStatus').textContent='Loading current BoM flood warnings and watches...';status('Loading current BoM flood warnings and watches...');updateButtons();
  try{
    const areas=demo?[]:await scanFloods(connection,controller.signal,text=>{if(run===state.version){$('floodStatus').textContent=text;status(text);}});
    checkAbort(controller.signal);if(run!==state.version)return;
    state.floods=areas;state.floodScanned=true;resetFloodChoice(areas.length?'Select a BoM flood warning or watch':'No current BoM flood warnings or watches');
    for(const area of areas){const option=document.createElement('option');option.value=area.id;option.textContent=area.title;$('floodChoice').append(option);}
    if(areas.length===1)$('floodChoice').value=areas[0].id;
    $('floodStatus').textContent=areas.length?areas.length+' current BoM flood warnings / watches found. Choose one to include all its catchments.':'No current BoM flood warnings or watches in Queensland. A statewide map is available.';$('mapEmpty').textContent=areas.length?'Select a BoM warning, then generate maps.':'No current BoM flood warnings or watches. Generate a statewide map.';showFloodNotice();status(readyStatus());
  }catch(error){if(run===state.version){state.floodScanned=false;resetFloodChoice('Refresh BoM warnings to retry');const text=error.name==='AbortError'?'BoM warning loading cancelled. Refresh BoM warnings to retry.':errorText(error);$('floodStatus').textContent=text;$('mapEmpty').textContent='Refresh BoM warnings before generating maps.';status(text);}}
  finally{if(run===state.version){state.gen=null;updateButtons();}}
}
let eventCopiedHtml=false;
function richCopyEvent(event){if(!event.clipboardData)return;const editor=$('reportEditor'),text=editor.value.slice(editor.selectionStart,editor.selectionEnd);if(!text)return;try{event.clipboardData.setData('text/plain',text);event.clipboardData.setData('text/html',clipboardHtml(text));event.preventDefault();eventCopiedHtml=true;}catch{}}
async function copyReport(){const text=$('reportEditor').value;if(!text.trim())return;try{if(navigator.clipboard?.write&&globalThis.ClipboardItem){await navigator.clipboard.write([new ClipboardItem({'text/plain':new Blob([text],{type:'text/plain'}),'text/html':new Blob([clipboardHtml(text)],{type:'text/html'})})]);$('reportStatus').textContent='Copied with source hyperlinks.';return;}}catch{}
  const edit=$('reportEdit'),was=edit.open;edit.open=true;$('reportEditor').focus();$('reportEditor').select();eventCopiedHtml=false;try{if(document.execCommand('copy')){edit.open=was;$('reportStatus').textContent=eventCopiedHtml?'Copied with source hyperlinks.':'Copied as plain text with source URLs.';return;}}catch{}
  try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);edit.open=was;$('reportStatus').textContent='Copied as plain text with source URLs.';return;}}catch{}$('reportStatus').textContent='Copy was blocked. The text is selected; use your device’s Copy command.';
}
$('orgPrefix').value=stored('orgPrefix');
$('tracking').checked=stored('tracking')==='true';$('tracking').addEventListener('change',()=>save('tracking',String($('tracking').checked)));
$('outageLabelMinimum').value=String(normaliseLabelMinimum(stored('outageLabelMinimum')));$('outageLabelMinimum').addEventListener('change',()=>{save('outageLabelMinimum',$('outageLabelMinimum').value);if(state.snapshot)status('Outage labels changed. Generate maps to update the map.');});
restoreCameraFilter();$('cameraFilter').addEventListener('change',()=>{if(state.pdfKind==='cameras')return;const selected=normalisePhotoFilter($('cameraFilter').value,state.profile);$('cameraFilter').value=selected;save('cameraFilter.'+state.profile,selected);if(state.snapshot?.active&&state.cameraPhase==='ready')refreshCameras();updateButtons();});
function applyTheme(theme){const dark=theme==='dark';document.documentElement.dataset.theme=dark?'dark':'light';document.body.classList.toggle('dark',dark);$('theme').textContent=dark?'Light mode':'Dark mode';$('theme').setAttribute('aria-pressed',String(dark));}
applyTheme(stored('theme','light'));$('theme').addEventListener('click',()=>{const theme=document.documentElement.dataset.theme==='dark'?'light':'dark';applyTheme(theme);save('theme',theme);});
document.querySelectorAll('[data-profile]').forEach(button=>button.addEventListener('click',()=>{state.profile=button.dataset.profile;restoreCameraFilter();if(state.profile==='flooding'&&!demo){state.floods=[];state.floodScanned=false;state.floodAttempted=false;resetFloodChoice('Waiting for current flood areas...');}invalidate();document.querySelectorAll('[data-profile]').forEach(b=>{const active=b===button;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});status(readyStatus());if(state.profile==='flooding'&&state.ready&&!demo)void scanFlood();}));
$('loginForm').addEventListener('submit',event=>{event.preventDefault();void connect();});$('verifyFeeds').addEventListener('click',verify);$('signOut').addEventListener('click',()=>{state.authVersion++;state.checkVersion++;state.checkController?.abort();state.checkController=null;state.connected=false;state.ready=false;state.floods=[];state.floodScanned=false;invalidate();connection.disconnect();$('account').textContent='Not connected';$('layerChoices').hidden=true;$('loginStatus').textContent='Signed out. Choose your organisation to sign in again.';showSession(false);$('orgPrefix').focus();updateButtons();});
for(const role of ['warning','radar'])$(role+'Item').addEventListener('change',()=>{state.checkVersion++;state.checkController?.abort();state.checkController=null;state.ready=false;state.feedStates.set(role,{id:role,status:'pending'});invalidate();$('verifyFeeds').disabled=false;$('connectionStatus').textContent='Weather item selection changed. Recheck layers to verify access.';});
for(const [id,kind] of [['refreshAreas','areas'],['refreshReport','report'],['refreshCameras','cameras'],['refreshGauges','gauges'],['refreshRadar','radar'],['refreshInfrastructure','infrastructure']])$(id).addEventListener('click',()=>void refreshSection(kind));
$('generate').addEventListener('click',generate);$('cancelGenerate').addEventListener('click',()=>state.gen?.abort());$('cameraPdf').addEventListener('click',()=>makePdf('cameras'));$('gaugePdf').addEventListener('click',()=>makePdf('gauges'));for(const id of ['cancelPdf','cancelGaugePdf'])$(id).addEventListener('click',()=>state.pdf?.abort());$('scanFloods').addEventListener('click',scanFlood);$('floodChoice').addEventListener('change',()=>{invalidate();showFloodNotice();status(readyStatus());});
$('reportEditor').addEventListener('input',()=>{preview();$('reportStatus').textContent='Edited report text. Copy includes your changes.';});$('reportEditor').addEventListener('copy',richCopyEvent);$('copyReport').addEventListener('click',copyReport);$('resetReport').addEventListener('click',()=>{$('reportEditor').value=state.originalReport;preview();$('reportStatus').textContent='Generated text restored.';});
$('collectCameraAudit').addEventListener('click',makeCameraAudit);$('cancelCameraAudit').addEventListener('click',()=>state.audit?.abort());$('downloadCameraAudit').addEventListener('click',()=>{const a=state.auditArchive;if(a)download(a.archive,'camera-audit-'+a.id+'.zip');});$('uploadCameraAudit').addEventListener('click',sendCameraAudit);
showSession(demo);
if(demo){$('feedPanel').hidden=true;$('demoBanner').hidden=false;$('demoNoWarning').hidden=false;$('account').textContent='Offline demonstration';status('DEMO: Generate maps to test synthetic outputs.');$('floodStatus').textContent='Demo uses one synthetic warning area.';}else if($('orgPrefix').value)void connect(true);
updateButtons();
