import {drawLgaBoundaries,drawLgaNames,strokeLgaBoundary} from './lga-map.js';
import {CONFIG} from '../config.js';
import {projectedBounds,transform,path,bounds,scaleBar,WORLD} from './geometry.js';
import {canvas,request,imageFromBlob,pooled,canvasBlob,checkAbort,aest} from './utils.js';
import {outlineCanvas,maskContains} from './raster.js';
import {markerPositions} from './cameras.js';
import {customers} from './report.js';
import {layoutOutageLabels} from './map-labels.js';
import {OUTAGE_BANDS,UNKNOWN_OUTAGE,outageAppearance,normaliseLabelMinimum} from './outage-style.js';
import {floodLegendLayout,drawFloodLegend,drawWarningFocus,warningFocusLegend,mapReservations} from './flood-display.js';
import {MAP_TOP,ROAD_STYLES,drawMapBase,drawWarningAreas,drawContextImage,drawRivers,drawPlaces,drawMapHeading,mapFooter,drawRoads} from './map-presentation.js';
const CREDIT_FALLBACK='Esri, HERE, Garmin, Intermap, USGS, OpenStreetMap contributors and the GIS User Community';
export function wrap(ctx,text,width){const result=[];let line='';for(const word of String(text).split(/\s+/)){const candidate=line?line+' '+word:word;if(line&&ctx.measureText(candidate).width>width){result.push(line);line=word;}else line=candidate;}if(line)result.push(line);return result;}
export async function basemap(extent,width,height,signal){
  const c=canvas(width,height),ctx=c.getContext('2d');ctx.fillStyle='#edf2f3';ctx.fillRect(0,0,width,height);
  const mpp=(extent[2]-extent[0])/width,z=Math.max(0,Math.min(17,Math.floor(Math.log2(WORLD/(256*mpp))))),n=2**z,span=WORLD/n;
  const col0=Math.floor((extent[0]+WORLD/2)/span),col1=Math.floor((extent[2]+WORLD/2)/span),row0=Math.max(0,Math.floor((WORLD/2-extent[3])/span)),row1=Math.min(n-1,Math.floor((WORLD/2-extent[1])/span));
  const tiles=[];for(let row=row0;row<=row1;row++)for(let col=col0;col<=col1;col++)tiles.push({row,col});
  let failed=0;await pooled(tiles,6,async({row,col})=>{checkAbort(signal);try{
    const url=CONFIG.publicSources.tiles.replace('{z}',z).replace('{y}',row).replace('{x}',((col%n)+n)%n);
    const image=await imageFromBlob(await(await request(url,{signal,cache:'force-cache',timeout:15000})).blob());
    const x=(col*span-WORLD/2-extent[0])/(extent[2]-extent[0])*width,y=(extent[3]-(WORLD/2-row*span))/(extent[3]-extent[1])*height;
    ctx.drawImage(image,x,y,span/(extent[2]-extent[0])*width+.6,span/(extent[3]-extent[1])*height+.6);image.close?.();
  }catch(e){if(signal?.aborted)throw e;failed++;}});
  return {canvas:c,failed,total:tiles.length};
}
function features(ctx,collection,project,{stroke='#666',fill=null,width=1}={}){ctx.strokeStyle=stroke;ctx.fillStyle=fill||'transparent';ctx.lineWidth=width;for(const f of collection?.features||[]){ctx.beginPath();path(ctx,f.geometry,project);if(fill)ctx.fill('evenodd');if(stroke)ctx.stroke();}}
export function annotations(ctx,extent,width,height,locator){
  const bar=scaleBar(extent,width);ctx.save();ctx.fillStyle='rgba(255,255,255,.94)';ctx.fillRect(12,height-57,Math.max(150,bar.pixels+28),45);ctx.strokeStyle='#273842';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(24,height-27);ctx.lineTo(24+bar.pixels,height-27);ctx.moveTo(24,height-32);ctx.lineTo(24,height-22);ctx.moveTo(24+bar.pixels,height-32);ctx.lineTo(24+bar.pixels,height-22);ctx.stroke();ctx.font='12px Arial';ctx.fillStyle='#273842';ctx.fillText('0',24,height-37);ctx.fillText(bar.km+' km',24+bar.pixels-30,height-37);
  if(locator?.features?.length){const x=width-153,y=12,w=141,h=182,box=projectedBounds(CONFIG.rendering.qld),p=transform(box,w-16,h-33);ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();ctx.fillStyle='rgba(255,255,255,.96)';ctx.fillRect(x,y,w,h);ctx.fillStyle='#263842';ctx.fillText('Queensland',x+8,y+17);ctx.translate(x+8,y+25);features(ctx,locator,p,{fill:'#dce5e8',stroke:null});
    const lx=(extent[0]-box[0])/(box[2]-box[0])*(w-16),ly=(box[3]-extent[3])/(box[3]-box[1])*(h-33),lw=Math.max(5,(extent[2]-extent[0])/(box[2]-box[0])*(w-16)),lh=Math.max(5,(extent[3]-extent[1])/(box[3]-box[1])*(h-33));
    ctx.fillStyle='rgba(190,25,35,.15)';ctx.fillRect(lx,ly,lw,lh);ctx.strokeStyle='#b81e2b';ctx.lineWidth=1.4;ctx.strokeRect(lx,ly,lw,lh);ctx.restore();
  }ctx.restore();
}
const RADAR=[['<2','#f5f5ff'],['2-3','#b4b4ff'],['3-5','#7878ff'],['5-7','#1414ff'],['7-10','#00d8c3'],['10-15','#009690'],['15-25','#006666'],['25-35','#ffff00'],['35-55','#ffc800'],['55-80','#ff9600'],['80-120','#ff6400'],['120-180','#ff0000'],['180-270','#c80000'],['270-400','#780000'],['400+','#280000']];
function outageLabels(ctx,entries,extent,width,height,locator,floodBoxes=[]){
  ctx.save();ctx.font='bold 16px Arial';ctx.textAlign='center';ctx.textBaseline='middle';
  const labels=entries.map(entry=>({...entry,width:Math.ceil(ctx.measureText(entry.text).width)+12,height:26}));
  const bar=scaleBar(extent,width),reserved=[{x:12,y:height-57,width:Math.max(150,bar.pixels+28),height:45},...floodBoxes];
  if(locator?.features?.length)reserved.push({x:width-153,y:12,width:141,height:182});
  const positions=layoutOutageLabels(labels,width,height,{reserved});
  // Draw all leader lines before the white labels so lines cannot obscure numbers.
  labels.forEach((label,i)=>{const box=positions[i];if(!box)return;const [x,y]=label.anchor,tx=Math.max(box.x,Math.min(box.x+box.width,x)),ty=Math.max(box.y,Math.min(box.y+box.height,y));
    ctx.strokeStyle='rgba(75,42,105,.75)';ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(tx,ty);ctx.stroke();ctx.fillStyle='#50306b';ctx.beginPath();ctx.arc(x,y,2.5,0,Math.PI*2);ctx.fill();
  });
  labels.forEach((label,i)=>{const [x,y]=label.anchor;
    // On a completely full map retain the count at its anchor rather than dropping it.
    const box=positions[i]||{x:Math.max(8,Math.min(width-label.width-8,x+12)),y:Math.max(8,Math.min(height-label.height-8,y-label.height/2)),width:label.width,height:label.height};
    positions[i]=box;
    ctx.fillStyle='#fff';ctx.fillRect(box.x,box.y,box.width,box.height);ctx.strokeStyle='#50306b';ctx.lineWidth=1;ctx.strokeRect(box.x+.5,box.y+.5,box.width-1,box.height-1);ctx.fillStyle='#432052';ctx.fillText(label.text,box.x+box.width/2,box.y+box.height/2);
  });ctx.restore();return positions;
}
function legend(ctx,width,y,radar,labelMinimum,floodKind){ctx.fillStyle='#333';ctx.font='12px Arial';if(floodKind)ctx.fillText(floodKind,16,y+24);else{ctx.fillText('Warning extent',46,y+24);ctx.fillStyle='#ffe26a';ctx.fillRect(16,y+13,24,14);ctx.strokeStyle='#935b14';ctx.strokeRect(16,y+13,24,14);}ctx.strokeStyle='#50595f';ctx.beginPath();ctx.moveTo(260,y+20);ctx.lineTo(295,y+20);ctx.stroke();ctx.fillStyle='#333';ctx.fillText('Coast / state border',304,y+24);ctx.beginPath();ctx.moveTo(520,y+20);ctx.lineTo(555,y+20);strokeLgaBoundary(ctx);ctx.fillText('LGA boundary',564,y+24);
  if(radar){ctx.font='bold 11px Arial';ctx.fillText('Radar rain rate (mm/h)',16,y+54);const start=190,cell=(width-start-16)/RADAR.length;for(let i=0;i<RADAR.length;i++){ctx.fillStyle=RADAR[i][1];ctx.fillRect(start+i*cell,y+39,cell+1,15);ctx.fillStyle='#555';ctx.font='9px Arial';ctx.textAlign='center';ctx.fillText(RADAR[i][0],start+(i+.5)*cell,y+68);}ctx.textAlign='left';}
  else {ctx.font='12px Arial';ctx.fillText('Unplanned outages (customers)',16,y+54);const start=16+ctx.measureText('Unplanned outages (customers)').width+18,positions=Array.from({length:5},(_,i)=>start+i*125);
    [...OUTAGE_BANDS,UNKNOWN_OUTAGE].forEach((band,i)=>{const x=positions[i];ctx.fillStyle=band.fill;ctx.fillRect(x,y+41,22,15);ctx.strokeStyle=band.stroke;ctx.lineWidth=1;ctx.strokeRect(x,y+41,22,15);ctx.fillStyle='#333';ctx.fillText(band.label,x+29,y+54);});
    ctx.strokeStyle=ROAD_STYLES.closed.colour;ctx.lineWidth=ROAD_STYLES.closed.width;ctx.beginPath();ctx.moveTo(16,y+83);ctx.lineTo(51,y+83);ctx.stroke();ctx.fillStyle='#333';ctx.fillText('Road closed',60,y+87);ctx.strokeStyle=ROAD_STYLES.restricted.colour;ctx.lineWidth=ROAD_STYLES.restricted.width;ctx.setLineDash(ROAD_STYLES.restricted.dash);ctx.beginPath();ctx.moveTo(240,y+83);ctx.lineTo(275,y+83);ctx.stroke();ctx.setLineDash([]);ctx.fillText('Road restricted / conditional access',284,y+87);ctx.fillStyle='#58636c';ctx.fillText(labelMinimum?'Number labels: '+labelMinimum.toLocaleString('en-AU')+'+ customers per outage':'Number labels: all reported counts',650,y+87);
  }
}
// The same pixels that mark the selected notice also exclude LGA text.
export function drawFocusOverlay(ctx,snapshot,width,height){
  if(!snapshot.active||!snapshot.floodNotice?.scopeGeometries?.length)return null;
  const layer=canvas(width,height);
  if(!drawWarningFocus(layer.getContext('2d'),snapshot,width,height))return null;
  ctx.drawImage(layer,0,0);
  return layer;
}
export function composeProducts(snapshot,{only}={}){
  const {extent,background,warning,radar,tracking=null,mask,context,outages,roads,profile,active,generated,scopeLabel='',demo=false,outageLabelMinimum,floodDisplay=null,floodNotice=null}=snapshot;
  const width=warning.width,height=warning.height,p=transform(extent,width,height),flood=profile==='flooding',outline=flood?canvas(width,height):outlineCanvas(mask),probe=canvas(width,1).getContext('2d'),labelMinimum=normaliseLabelMinimum(outageLabelMinimum);probe.font='11px Arial';
  const floodKind=flood?(floodDisplay?.kind||'Flood Warning'):null,floodLegend=active&&flood?floodLegendLayout(floodDisplay?.legend,width,floodKind):{height:0};
  const footerFor=withRadar=>flood?mapFooter(probe,snapshot,width,{radar:withRadar}):['Generated '+aest(generated),demo?'Sources: synthetic test fixtures - not operational observations.':'Sources: Bureau of Meteorology warning/radar via authenticated ArcGIS; Queensland Government boundaries; Queensland power outage feed; QLDTraffic.',demo?'Background: synthetic demo geometry.':context.basemapUnavailable?'Background: Queensland boundary context.':'Basemap: '+(context.credits?.copyrightText||CREDIT_FALLBACK)];
  const top=flood?MAP_TOP:70;
  const make=(withRadar)=>{
    const footerLines=[...footerFor(withRadar),...(snapshot.scopeGenerated?['Warning area as at '+aest(snapshot.scopeGenerated)]:[]),...(!withRadar?(snapshot.outageNotices||[]):[])].flatMap(t=>wrap(probe,t,width-32)),footerH=20+footerLines.length*16;
    const legendH=(withRadar?89:112)+floodLegend.height,c=canvas(width,top+height+legendH+footerH),ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
    if(flood)drawMapHeading(ctx,snapshot,withRadar?'Warning areas and radar':'Road conditions and power outages',width);
    else{ctx.font='bold 25px Arial';ctx.fillStyle='#17222c';ctx.fillText((active?'Queensland '+CONFIG.profiles[profile].label+' Warning':'Queensland Statewide')+' + '+(withRadar?'Radar':'Infrastructure Impacts'),16,29);ctx.font='13px Arial';ctx.fillStyle='#58636c';ctx.fillText(scopeLabel||(active?'Current warning extent with regional context':'No active warning detected in Queensland'),16,53);}
    ctx.save();ctx.translate(0,top);ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();
    if(flood){drawMapBase(ctx,snapshot,width,height);drawWarningAreas(ctx,snapshot,width,height);drawRivers(ctx,snapshot,width,height);}
    else{ctx.drawImage(background,0,0,width,height);features(ctx,context.coastline,p,{stroke:'#4a555c',width:1.2});features(ctx,context.border,p,{stroke:'#34424b',width:1.8});ctx.drawImage(warning,0,0);}
    if(withRadar&&radar){ctx.imageSmoothingEnabled=false;ctx.drawImage(radar,0,0,width,height);ctx.imageSmoothingEnabled=true;}
    drawLgaBoundaries(ctx,snapshot,width,height);
    if(withRadar&&tracking)ctx.drawImage(tracking,0,0,width,height);
    if(withRadar&&!flood)ctx.drawImage(outline,0,0);
    const counts=[],obstacles=withRadar?[tracking]:[];
    if(!withRadar){
      // Reuse the transparent impact layer to keep names off roads and outages.
      const infrastructure=(flood||snapshot.lgas?.features?.length)?canvas(width,height):null;
      const ic=infrastructure?infrastructure.getContext('2d'):ctx;
      for(const f of outages?.features||[]){const prop=f.properties||{};if(String(prop.outage_type).toLowerCase()!=='unplanned'||!f.geometry)continue;const count=customers(prop),appearance=outageAppearance(count),polygon=['Polygon','MultiPolygon'].includes(f.geometry.type);ic.beginPath();path(ic,f.geometry,p);ic.fillStyle=appearance.fill;ic.strokeStyle=appearance.stroke;ic.lineWidth=appearance.lineWidth;if(polygon){ic.fill('evenodd');ic.stroke();}
        const b=bounds(f.geometry);if(!b)continue;const point=[(b[0]+b[2])/2,(b[1]+b[3])/2],pos=p(point);if(!polygon){ic.fillStyle=appearance.pointFill;ic.beginPath();ic.arc(...pos,appearance.radius,0,Math.PI*2);ic.fill();ic.stroke();}
        if(count!==null&&count>=labelMinimum&&pos[0]>=0&&pos[0]<=width&&pos[1]>=0&&pos[1]<=height&&(!flood||!active||maskContains(mask,point)))counts.push({anchor:pos,text:count.toLocaleString('en-AU')});
      }
      drawRoads(ic,roads,p);
      if(infrastructure){
        obstacles.push(infrastructure);
        drawContextImage(ctx,snapshot,infrastructure,width,height);
      }
      if(!flood)ctx.drawImage(outline,0,0);
    }
    if(flood)obstacles.push(drawFocusOverlay(ctx,snapshot,width,height));
    if(flood&&floodDisplay?.labels)drawContextImage(ctx,snapshot,floodDisplay.labels,width,height,.6);
    const townBoxes=flood?drawPlaces(ctx,snapshot,width,height,{reserved:[...mapReservations(width,height,context.locator),...(floodDisplay?.labelBoxes||[])]}):[];
    const reserved=[...(floodDisplay?.labelBoxes||[]),...townBoxes];
    if(!withRadar){
      reserved.push(...outageLabels(ctx,counts,extent,width,height,context.locator,reserved));
    }
    if(!flood)obstacles.push(outline);
    if(demo)reserved.push({x:width/2-210,y:12,width:420,height:44});
    drawLgaNames(ctx,snapshot,width,height,[...mapReservations(width,height,context.locator),...reserved],obstacles);
    annotations(ctx,extent,width,height,context.locator);if(demo){ctx.font='bold 30px Arial';ctx.fillStyle='rgba(145,25,35,.8)';ctx.textAlign='center';ctx.fillText('DEMO - SYNTHETIC DATA',width/2,48);ctx.textAlign='left';}ctx.strokeStyle='#9aa9b3';ctx.lineWidth=1;ctx.strokeRect(.5,.5,width-1,height-1);ctx.restore();
    if(floodLegend.height)drawFloodLegend(ctx,floodDisplay?.legend,width,top+height,floodKind);
    const legendY=top+height+floodLegend.height;legend(ctx,width,legendY,withRadar,labelMinimum,floodKind);
    if(active&&floodNotice?.scopeGeometries?.length){ctx.fillStyle='#fff';ctx.fillRect(12,legendY+8,235,27);warningFocusLegend(ctx,16,legendY+20,floodKind);}
    ctx.font='11px Arial';ctx.fillStyle='#4d5962';footerLines.forEach((line,i)=>ctx.fillText(line,16,top+height+legendH+17+i*16));return c;
  };
  return {radar:only==='infrastructure'?null:make(true),infrastructure:only==='radar'?null:make(false),outline};
}
export async function exportProducts(products){return {radar:await canvasBlob(products.radar),infrastructure:await canvasBlob(products.infrastructure)};}
export function cameraMap(snapshot,cameras,width=1450,height=Math.round(width*(snapshot.extent[3]-snapshot.extent[1])/(snapshot.extent[2]-snapshot.extent[0]))){const c=canvas(width,height),ctx=c.getContext('2d'),flood=snapshot.profile==='flooding';ctx.save();ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();
  if(flood){drawMapBase(ctx,snapshot,width,height);drawWarningAreas(ctx,snapshot,width,height);drawRivers(ctx,snapshot,width,height);}else{ctx.drawImage(snapshot.background,0,0,width,height);ctx.globalAlpha=.8;ctx.drawImage(snapshot.warning,0,0,width,height);ctx.globalAlpha=1;}
  drawLgaBoundaries(ctx,snapshot,width,height);
  if(snapshot.floodDisplay?.labels)drawContextImage(ctx,snapshot,snapshot.floodDisplay.labels,width,height,.6);
  const focus=drawFocusOverlay(ctx,snapshot,width,height);
  if(focus){ctx.fillStyle='rgba(255,255,255,.95)';ctx.fillRect(12,12,220,32);warningFocusLegend(ctx,23,28,snapshot.floodDisplay?.kind);}
  const p=transform(snapshot.extent,width,height),positions=markerPositions(cameras.map(c=>p(c.point)),width,height);
  const sx=width/snapshot.warning.width,sy=height/snapshot.warning.height;
  const reserved=[
    ...mapReservations(width,height,snapshot.context?.locator),
    ...(snapshot.floodDisplay?.labelBoxes||[]).map(b=>({x:b.x*sx,y:b.y*sy,width:b.width*sx,height:b.height*sy})),
    ...positions.map(([x,y])=>({x:x-16,y:y-16,width:32,height:32}))
  ];
  if(flood){
    reserved.push({x:12,y:12,width:220,height:32});
    reserved.push(...drawPlaces(ctx,snapshot,width,height,{reserved}));
  }
  drawLgaNames(ctx,snapshot,width,height,reserved,[focus]);
  ctx.font='bold 16px Arial';ctx.textAlign='center';
  cameras.forEach((camera,i)=>{const [ax,ay]=p(camera.point),[x,y]=positions[i];ctx.strokeStyle='#6a7b86';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(x,y);ctx.stroke();ctx.beginPath();ctx.arc(x,y,13,0,Math.PI*2);ctx.fillStyle='#1c4c72';ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();ctx.fillStyle='#fff';ctx.fillText(String(i+1),x,y+5);camera.marker={x,y};});
  ctx.textAlign='left';annotations(ctx,snapshot.extent,width,height,snapshot.context.locator);ctx.restore();return c;
}
