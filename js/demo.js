// Explicit offline/synthetic fixtures. This module is never a live-data fallback.
import {CONFIG} from '../config.js';
import {canvas,aest} from './utils.js';
import {projectedBounds,fitExtent,path,transform,pixelPoint} from './geometry.js';
import {analyseCanvas} from './raster.js';
import {normaliseRoads} from './report.js';
import {composeProducts,exportProducts} from './renderer.js';
import {warningLgas,stormLgaCoverage} from './pipeline.js';
import {catchmentFloodLabels,mapReservations} from './flood-display.js';
import {normaliseGauges,selectGauges,GAUGE_COLOURS,GAUGE_TEXT_COLOURS} from './gauges.js';
const polygon=(w,s,e,n)=>({type:'Polygon',coordinates:[[[w,s],[e,s],[e,n],[w,n],[w,s]]]});
const feature=(geometry,properties={})=>({type:'Feature',geometry,properties});
const collection=features=>({type:'FeatureCollection',features});
export function demoSnapshot(profile='thunderstorm',{noWarning=false,tracking=false,outageLabelMinimum}={}){
  const width=1500,height=1120,extent=fitExtent(projectedBounds([150.5,-28.7,153.8,-25.8]),width,height),p=transform(extent,width,height),generated=new Date();
  const lgas=collection([feature(polygon(150.5,-28.6,152,-25.9),{lga:'Example Inland LGA'}),feature(polygon(152,-28.6,153.4,-25.9),{lga:'Example Coast LGA'}),feature(polygon(153.4,-28.6,153.9,-25.9),{lga:'Outside Warning LGA'})]);
  const background=canvas(width,height),bg=background.getContext('2d');bg.fillStyle='#e7edf0';bg.fillRect(0,0,width,height);bg.strokeStyle='#cbd6d9';bg.lineWidth=1;
  for(let x=0;x<width;x+=80){bg.beginPath();bg.moveTo(x,0);bg.lineTo(x,height);bg.stroke();}for(let y=0;y<height;y+=80){bg.beginPath();bg.moveTo(0,y);bg.lineTo(width,y);bg.stroke();}
  const warning=canvas(width,height),ctx=warning.getContext('2d');if(!noWarning){ctx.beginPath();const [x,y]=p([151.8,-27.1]);ctx.ellipse(x,y,260,215,-.25,0,Math.PI*2);ctx.fillStyle='rgba(255,215,48,.65)';ctx.fill();ctx.strokeStyle='#a36b12';ctx.lineWidth=3;ctx.stroke();}
  if(profile!=='flooding'&&!noWarning){
    for(const point of [[151.3,-26.2],[152.8,-28.1]]){
      const [x,y]=p(point);ctx.beginPath();ctx.ellipse(x,y,65,45,0,0,Math.PI*2);ctx.fill();ctx.stroke();
    }
  }
  if(profile==='flooding'&&!noWarning){ctx.save();ctx.globalCompositeOperation='source-atop';ctx.fillStyle='rgba(23,137,149,.5)';ctx.fillRect(0,0,width,height);ctx.strokeStyle='#168995';ctx.lineWidth=1;for(let x=0;x<width;x+=10){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,height);ctx.stroke();}ctx.restore();}
  const mask=analyseCanvas(warning,extent).mask;
  const coverage=!noWarning&&profile!=='flooding' ? stormLgaCoverage(lgas,mask,mask) : null;
  const affected=coverage?.affected ?? (noWarning?lgas.features:warningLgas(lgas,[mask]));let floodNotice=null;
  if(profile==='flooding'&&!noWarning){const [cx,cy]=p([151.8,-27.1]),angle=-.25,ring=Array.from({length:81},(_,i)=>{const t=i/80*Math.PI*2,dx=260*Math.cos(t),dy=215*Math.sin(t);return pixelPoint(cx+dx*Math.cos(angle)-dy*Math.sin(angle),cy+dx*Math.sin(angle)+dy*Math.cos(angle),extent,width,height);});
    floodNotice={title:'Synthetic Example River warning',scopeGeometries:[{type:'Polygon',coordinates:[ring]}]};
    // Visible neighbouring warning; it is deliberately absent from mask and
    // scopeMasks, so its gauges/cameras cannot enter the selected report.
    ctx.save();ctx.beginPath();ctx.ellipse(cx+440,cy-90,150,180,.15,0,Math.PI*2);ctx.clip();ctx.fillStyle='rgba(100,190,200,.6)';ctx.fillRect(0,0,width,height);ctx.strokeStyle='#168995';ctx.lineWidth=1;for(let x=0;x<width;x+=10){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,height);ctx.stroke();}ctx.restore();
  }
  const radar=canvas(width,height),rctx=radar.getContext('2d'),radarColors=['#b4b4ff','#1414ff','#00d8c3','#009690','#ffff00','#ff9600','#ff0000'];
  for(let i=0;i<9;i++){const [x,y]=p([151.35+i*.09,-26.8-i*.065]);for(let j=0;j<radarColors.length;j++){rctx.fillStyle=radarColors[j];rctx.beginPath();rctx.ellipse(x,y,(7-j)*12,(7-j)*10,.3,0,Math.PI*2);rctx.fill();}}
  let trackingImage=null;if(tracking&&!noWarning&&profile==='thunderstorm'){trackingImage=canvas(width,height);const tctx=trackingImage.getContext('2d'),[sx,sy]=p([151.6,-27.05]),[ex,ey]=p([152.25,-27.45]),angle=Math.atan2(ey-sy,ex-sx);tctx.strokeStyle='#5b2b93';tctx.fillStyle='#5b2b93';tctx.lineWidth=4;tctx.beginPath();tctx.arc(sx,sy,32,0,Math.PI*2);tctx.stroke();tctx.beginPath();tctx.moveTo(sx,sy);tctx.lineTo(ex,ey);tctx.stroke();tctx.beginPath();tctx.moveTo(ex,ey);tctx.lineTo(ex-22*Math.cos(angle-.45),ey-22*Math.sin(angle-.45));tctx.lineTo(ex-22*Math.cos(angle+.45),ey-22*Math.sin(angle+.45));tctx.closePath();tctx.fill();}
  const snapshotTime=generated.toISOString(),outages=collection([
    feature(polygon(151.2,-27.3,151.35,-27.12),{provider_code:'au.qld.energex',outage_id:'demo-1',outage_type:'unplanned',affected_customers:120,affected_customers_known:true,snapshot_utc:snapshotTime}),
    feature(polygon(152.1,-26.9,152.25,-26.75),{provider_code:'au.qld.ergon',outage_id:'demo-2',outage_type:'unplanned',affected_customers:75,affected_customers_known:true,snapshot_utc:snapshotTime}),
    feature(polygon(153.55,-27.6,153.7,-27.4),{provider_code:'au.qld.energex',outage_id:'demo-outside',outage_type:'unplanned',affected_customers:900,affected_customers_known:true,snapshot_utc:snapshotTime})]);
  const traffic=collection([
    feature({type:'LineString',coordinates:[[151.3,-26.95],[151.9,-27.35]]},{id:'demo-road',status:'Published',road_summary:{road_name:'Example Highway',locality:'Example Town'},impact:{impact_type:'Closures',impact_subtype:'Road closed to all traffic'},description:'Between Example Road and Sample Street due to flooding.'}),
    feature({type:'LineString',coordinates:[[152.1,-27],[152.3,-27.2]]},{id:'demo-restriction',status:'Published',road_summary:{road_name:'Example Highway'},impact:{impact_type:'Road restricted',impact_subtype:'Four wheel drive access only'}})]);
  const locator=collection([feature({type:'Polygon',coordinates:[[[138,-16.5],[142,-10.7],[145,-14],[146.8,-18],[153.6,-27.7],[151,-29],[141,-29],[141,-26],[138,-26],[138,-16.5]]]})]);
  const councilEntry=rows=>({status:'ok',scope:'all_councils',outage_type:'unplanned',fetched_utc:snapshotTime,source_updated_utc:snapshotTime,total_customers:rows.reduce((sum,row)=>sum+row.affected_customers,0),rows});
  const provider_council_counts={schema_version:1,snapshot_utc:snapshotTime,energex:councilEntry([{lga_name:'Example Inland LGA',affected_customers:120},{lga_name:'Outside Warning LGA',affected_customers:900}]),ergon:councilEntry([{lga_name:'Example Coast LGA',affected_customers:75}])};
  let floodDisplay=null;if(profile==='flooding'&&!noWarning){const [cx,cy]=p([151.8,-27.1]),neighbour=Array.from({length:61},(_,i)=>{const t=i/60*Math.PI*2;return pixelPoint(cx+440+150*Math.cos(t),cy-90+180*Math.sin(t),extent,width,height);}),names=catchmentFloodLabels(analyseCanvas(warning,extent).mask,collection([feature(floodNotice.scopeGeometries[0],{dist_name:'Selected Example River'}),feature({type:'Polygon',coordinates:[neighbour]},{dist_name:'Neighbouring warning'})]),{reserved:mapReservations(width,height,locator)}),legend=canvas(300,34),lc=legend.getContext('2d');lc.fillStyle='#a9cfbd';lc.fillRect(0,7,25,18);lc.fillStyle='#243e48';lc.font='13px Arial';lc.fillText('Synthetic flood area (demonstration)',35,21);floodDisplay={kind:'Flood Warning',labels:names.image,labelBoxes:names.boxes,labelMode:names.mode,legend};}
  return {demo:true,extent,active:!noWarning,profile,profileLabel:CONFIG.profiles[profile].label,generated,mask,scopeMasks:noWarning?[]:[mask],affected,warningAreas:coverage?.areas,lgas,background,warning,radar,tracking:trackingImage,roads:normaliseRoads(traffic,generated.getTime()),context:{outages,manifest:{generated_utc:snapshotTime,current_outage_records:outages.features.length,provider_fetch_errors:{},provider_council_counts},traffic,locator,coastline:collection([]),border:collection([])},demoMajorNames:['Example Highway'],scopeLabel:'DEMO - synthetic warning and impact fixtures',outageLabelMinimum,floodDisplay,floodNotice};
}
export async function demoProducts(profile,options){const snapshot=demoSnapshot(profile,options),products=composeProducts({...snapshot,outages:snapshot.context.outages}),blobs=await exportProducts(products);return {snapshot,products,blobs,notices:['DEMO: all warning, radar, outage, road and camera data are synthetic.']};}
export function demoCameras(snapshot){return Array.from({length:6},(_,i)=>({id:'demo-camera-'+i,source:'demo',sourceLabel:'Synthetic test camera',name:'Example camera '+(i+1)+' - synthetic demonstration image',point:[151.6+i*.05,-27.0-i*.04],url:'https://example.invalid/synthetic-'+i+'.jpg',capturedAt:null}));}
export function demoPhotos(cameras){return cameras.map((camera,i)=>{const c=canvas(900,560),ctx=c.getContext('2d');ctx.fillStyle=['#c7dce6','#d2e5d4','#e7dcc8'][i%3];ctx.fillRect(0,0,900,560);ctx.fillStyle='#52616a';ctx.beginPath();ctx.moveTo(50,560);ctx.lineTo(400,180);ctx.lineTo(500,180);ctx.lineTo(850,560);ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=6;ctx.setLineDash([30,25]);ctx.beginPath();ctx.moveTo(450,560);ctx.lineTo(450,200);ctx.stroke();ctx.setLineDash([]);ctx.font='bold 32px Arial';ctx.fillStyle='#8b2433';ctx.fillText('SYNTHETIC CAMERA '+(i+1),35,60);ctx.font='22px Arial';ctx.fillText('Not a live photograph',35,95);return {camera,photo:{data:c.toDataURL('image/jpeg',.8),width:900,height:560,capturedAt:null,retrievedAt:new Date()}};});}
export function demoGauges(snapshot){const now=snapshot.generated.getTime(),features=['Minor','Moderate','Below minor','Unknown'].map((classification,i)=>feature({type:'Point',coordinates:[151.55+i*.12,-27.02-i*.04]},{station_id:'DEMO-'+(i+1),station_name:'Synthetic river gauge '+(i+1),river_height:[2.4,5.2,1.3,null][i],flood_classification:classification,trend:['Rising','Steady','Falling',''][i],observation_time:now-(i===3?3*60:15)*60000,last_updated:now-5*60000}));return selectGauges(normaliseGauges({collection:collection(features),sourceLabel:'Synthetic demonstration gauges'}),snapshot.scopeMasks).map((gauge,index)=>({...gauge,river:index===1?'Synthetic Tributary Creek':'Synthetic River',flowGroup:index===1?'Synthetic Tributary Creek':'Synthetic River',flowGroupId:index===1?'demo-tributary':'demo-main',flowOrder:'verified',flowDownstream:[['G3','G4'],['G3','G4'],['G4'],[]][index]}));}
export function demoGaugeGraphs(gauges){return gauges.map((gauge,index)=>{const c=canvas(1400,430),ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='#243e48';ctx.font='bold 24px Arial';ctx.fillText(gauge.label+' - SYNTHETIC RIVER HEIGHT GRAPH',85,32);ctx.font='16px Arial';ctx.fillText('Demonstration only - not observations or forecasts',85,58);
  const x0=85,y0=80,w=1270,h=275;ctx.strokeStyle='#d7dfe2';ctx.lineWidth=1;for(let n=0;n<=8;n++){const y=y0+h-n/8*h;ctx.beginPath();ctx.moveTo(x0,y);ctx.lineTo(x0+w,y);ctx.stroke();ctx.fillStyle='#354b58';ctx.fillText(n+' m',25,y+5);}
  const thresholds=[[2,'Minor','minor'],[4,'Moderate','moderate'],[6,'Major','major']];for(const [value,label,category]of thresholds){const y=y0+h-value/8*h;ctx.strokeStyle=GAUGE_COLOURS[category];ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x0,y);ctx.lineTo(x0+w,y);ctx.stroke();ctx.fillStyle=GAUGE_TEXT_COLOURS[category];ctx.fillText(label,x0+8,y-7);}
  ctx.strokeStyle='#177ead';ctx.lineWidth=4;ctx.beginPath();for(let n=0;n<=100;n++){const value=Math.max(0,(gauge.height??2)*(.3+.7*n/100)+Math.sin(n/10)*(1-n/100)*.3),x=x0+n/100*w,y=y0+h-value/8*h;if(n)ctx.lineTo(x,y);else ctx.moveTo(x,y);}ctx.stroke();ctx.fillStyle='#354b58';for(let n=0;n<7;n++)ctx.fillText('Day '+(n+1),x0+n/6*(w-45),390);
  return {gauge,graph:{data:c.toDataURL('image/png'),width:c.width,height:c.height,format:'PNG',retrievedAt:new Date()}};
});}
