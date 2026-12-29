import {canvas,clean} from './utils.js';
import {bounds,overlap,projectedBounds,path,transform} from './geometry.js';
import {selectionPixels,boundarySegments} from './map-presentation.js';

const intersects=(a,b)=>a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;
export function drawWarningFocus(ctx,snapshot,width,height,{pixels=selectionPixels}={}){
  const inside=pixels(snapshot,width,height);if(!inside)return false;
  const edges=boundarySegments(inside,width,height);ctx.save();ctx.lineJoin='round';ctx.lineCap='round';ctx.setLineDash([]);
  for(const [colour,lineWidth]of [['rgba(255,255,255,.96)',6],['#173f63',2.5]]){
    ctx.strokeStyle=colour;ctx.lineWidth=lineWidth;ctx.beginPath();for(const [x,y,x1,y1]of edges){ctx.moveTo(x,y);ctx.lineTo(x1,y1);}ctx.stroke();
  }ctx.restore();return true;
}
export function warningFocusLegend(ctx,x,y,kind='Flood Warning'){
  ctx.save();ctx.lineWidth=7;ctx.strokeStyle='#fff';ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+28,y);ctx.stroke();
  ctx.strokeStyle='#173f63';ctx.lineWidth=2.5;ctx.setLineDash([]);ctx.stroke();ctx.fillStyle='#333';ctx.font='12px Arial';ctx.textAlign='left';ctx.fillText(kind==='Flood Watch'?'Selected watch':'Selected warning',x+37,y+4);ctx.restore();
}
export function mapReservations(width,height,locator){const boxes=[{x:12,y:height-57,width:220,height:45}];if(locator?.features?.length)boxes.push({x:width-153,y:12,width:141,height:182});return boxes;}

// Native labels are separate from warning detection. Group small pixel tiles
// into text footprints so outage counts can keep clear of the existing names.
export function floodLabelBoxes(pixels,width,height){
  const step=16,cols=Math.ceil(width/step),rows=Math.ceil(height/step),tiles=new Uint8Array(cols*rows);let ink=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(pixels[(y*width+x)*4+3]>20){ink++;tiles[Math.floor(y/step)*cols+Math.floor(x/step)]=1;}
  if(!ink||ink>width*height*.25)return null; // Reject blank/opaque map substitutes.
  const boxes=[],seen=new Uint8Array(tiles.length);
  for(let root=0;root<tiles.length;root++)if(tiles[root]&&!seen[root]){const queue=[root];seen[root]=1;let minX=cols,minY=rows,maxX=0,maxY=0;
    for(let cursor=0;cursor<queue.length;cursor++){const i=queue[cursor],x=i%cols,y=Math.floor(i/cols);minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const nx=x+dx,ny=y+dy,j=ny*cols+nx;if(nx>=0&&nx<cols&&ny>=0&&ny<rows&&tiles[j]&&!seen[j]){seen[j]=1;queue.push(j);}}
    }boxes.push({x:Math.max(0,minX*step-4),y:Math.max(0,minY*step-4),width:Math.min(width,(maxX+1)*step+4)-Math.max(0,minX*step-4),height:Math.min(height,(maxY+1)*step+4)-Math.max(0,minY*step-4)});
  }
  return boxes;
}
export function nativeFloodLabels(image){
  const {width,height}=image,c=canvas(width,height),ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);
  const boxes=floodLabelBoxes(ctx.getImageData(0,0,width,height).data,width,height);if(!boxes)return null;
  const halo=canvas(width,height),h=halo.getContext('2d');h.drawImage(c,0,0);h.globalCompositeOperation='source-in';h.fillStyle='rgba(255,255,255,.95)';h.fillRect(0,0,width,height);
  ctx.clearRect(0,0,width,height);for(const [dx,dy] of [[-2,0],[2,0],[0,-2],[0,2],[-1,-1],[1,-1],[-1,1],[1,1]])ctx.drawImage(halo,dx,dy);ctx.drawImage(image,0,0);
  return {image:c,boxes,mode:'native'};
}

function lines(ctx,name,maxWidth){const result=[];let line='';for(const word of name.split(/\s+/)){const next=line?line+' '+word:word;if(line&&ctx.measureText(next).width>maxWidth){result.push(line);line=word;}else line=next;}if(line)result.push(line);return result;}
export function catchmentFloodLabels(mask,collection,{reserved=[]}={}){
  const {width,height,extent}=mask,c=canvas(width,height),ctx=c.getContext('2d');ctx.font='bold 17px Arial';ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';
  const step=4,w=Math.ceil(width/step),h=Math.ceil(height/step),project=transform(extent,w,h),candidates=new Map(),visible=new Int32Array(w*h).fill(-1);
  // Use any coloured pixel in each cell, avoiding aliasing away thin hatching.
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=y*width+x,j=Math.floor(y/step)*w+Math.floor(x/step);if(mask.visible[i]&&visible[j]<0)visible[j]=i;}
  for(const f of collection?.features||[]){const name=clean(f.properties?.dist_name||f.properties?.DIST_NAME),b=bounds(f.geometry);if(!name||!b||!overlap(projectedBounds(b),extent))continue;
    const probe=canvas(w,h),pctx=probe.getContext('2d',{willReadFrequently:true});pctx.fillStyle='#fff';pctx.beginPath();path(pctx,f.geometry,project);pctx.fill('evenodd');const pixels=pctx.getImageData(0,0,w,h).data,points=[];let sx=0,sy=0;
    for(let i=0;i<visible.length;i++)if(pixels[i*4+3]>=128&&visible[i]>=0){const px=visible[i]%width,py=Math.floor(visible[i]/width);points.push([px,py]);sx+=px;sy+=py;}
    if(points.length<6)continue;const old=candidates.get(name);if(old&&old.points.length>=points.length)continue;
    candidates.set(name,{name,points,cx:sx/points.length,cy:sy/points.length});
  }
  const boxes=[...reserved],placed=[];
  for(const entry of [...candidates.values()].sort((a,b)=>b.points.length-a.points.length)){
    const text=lines(ctx,entry.name,Math.min(240,width-32)),bw=Math.ceil(Math.max(...text.map(s=>ctx.measureText(s).width)))+12,bh=text.length*20+8;
    entry.points.sort((a,b)=>(a[0]-entry.cx)**2+(a[1]-entry.cy)**2-((b[0]-entry.cx)**2+(b[1]-entry.cy)**2));
    let chosen;for(const [x,y] of entry.points){const box={x:x-bw/2,y:y-bh/2,width:bw,height:bh};if(box.x<8||box.y<8||box.x+bw>width-8||box.y+bh>height-8||boxes.some(b=>intersects(box,b)))continue;chosen={...box,name:entry.name,lines:text};break;}
    if(!chosen)continue;boxes.push(chosen);placed.push(chosen);const x=chosen.x+bw/2,y=chosen.y+bh/2-(text.length-1)*10;
    ctx.lineWidth=4;ctx.strokeStyle='rgba(255,255,255,.96)';ctx.fillStyle='#153f5b';text.forEach((line,i)=>{ctx.strokeText(line,x,y+i*20);ctx.fillText(line,x,y+i*20);});
  }
  return {image:c,boxes:placed,mode:'catchments'};
}

// When GetLegendGraphic fails, use a real patch of the selected watch's
// WMS image, not a guessed colour or flood-warning severity classification.
// Keep the entire sample inside the selected geometry so a neighbouring
// watch, boundary or background cannot be mistaken for its symbology.
export function watchLegendSample(mask,inside){
  const {width:w,height:h,visible}=mask||{};
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||visible?.length!==w*h||inside?.length!==w*h)return null;
  const stride=w+1,area=new Uint32Array(stride*(h+1)),ink=new Uint32Array(area.length);
  for(let y=0;y<h;y++){let a=0,b=0;for(let x=0;x<w;x++){
    const i=y*w+x,j=(y+1)*stride+x+1;a+=inside[i]?1:0;b+=inside[i]&&visible[i]?1:0;
    area[j]=area[j-stride]+a;ink[j]=ink[j-stride]+b;
  }}
  const sum=(grid,x,y,width,height)=>grid[(y+height)*stride+x+width]-grid[y*stride+x+width]-grid[(y+height)*stride+x]+grid[y*stride+x];
  for(const [width,height] of [[40,24],[24,16],[12,8]]){
    if(width>w||height>h)continue;
    let best=null,score=0;
    for(let y=0;y<=h-height;y+=2)for(let x=0;x<=w-width;x+=2){
      if(sum(area,x,y,width,height)!==width*height)continue;
      const hits=sum(ink,x,y,width,height);if(hits<Math.max(6,Math.ceil(width*height*.05)))continue;
      if(hits>score){score=hits;best={x,y,width,height};}
    }
    if(best)return best;
  }
  return null;
}
export function watchLegendFromMap(image,mask,inside){
  if(!image||image.width!==mask?.width||image.height!==mask?.height)return null;
  const sample=watchLegendSample(mask,inside);if(!sample)return null;
  const c=canvas(310,34),ctx=c.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
  ctx.fillStyle='#f4f2ee';ctx.fillRect(0,5,40,24);
  ctx.drawImage(image,sample.x,sample.y,sample.width,sample.height,0,5,40,24);
  ctx.strokeStyle='#8a949b';ctx.strokeRect(.5,5.5,39,23);
  ctx.fillStyle='#334552';ctx.font='12px Arial';ctx.fillText('Flood watch area (sample from map)',49,21);
  return c;
}

// Standard key verified against BoM's published "Flood Warning Extent and
// Severity" legend (FOI30-167 released documents set 3, PDF page 169).
// These are warning-AREA categories, never inferred gauge classifications.
export const BOM_WARNING_KEY=[
  {label:'Major',stroke:'#e60000',fill:'#ffe5e5',pattern:'diagonal'},
  {label:'Moderate',stroke:'#ffaa00',fill:'#fff0bf',pattern:'vertical'},
  {label:'Minor',stroke:'#38a800',fill:'#e4f3de',pattern:'horizontal'},
  {label:'Generalised',stroke:'#c8c3ff',fill:'#efedff',pattern:'horizontal'},
  {label:'Below minor',stroke:'#00b8df',fill:'#effcff',pattern:'wave'},
  {label:'Final warning',stroke:'#b4b44d',fill:'#f2f2e1',pattern:null}
];
export function floodLegendLayout(image,width,kind='Flood Warning'){
  if(!image){const columns=Math.max(1,Math.floor((width-32)/180));return {height:kind==='Flood Warning'?33+Math.ceil(BOM_WARNING_KEY.length/columns)*28:35,columns,standard:kind==='Flood Warning'};}
  const scale=Math.min(1.25,(width-32)/image.width,180/image.height);return {height:Math.ceil(image.height*scale)+34,width:image.width*scale,imageHeight:image.height*scale};
}
export function drawFloodLegend(ctx,image,width,y,kind='Flood Warning'){
  const layout=floodLegendLayout(image,width,kind);ctx.save();ctx.textAlign='left';ctx.font='bold 12px Arial';ctx.fillStyle='#334552';ctx.fillText('BoM '+kind.toLowerCase()+' areas'+(!image&&layout.standard?' — standard key':''),16,y+19);
  if(image)ctx.drawImage(image,16,y+27,layout.width,layout.imageHeight);
  else if(layout.standard)BOM_WARNING_KEY.forEach((entry,i)=>{
    const x=16+(i%layout.columns)*(width-32)/layout.columns,sy=y+30+Math.floor(i/layout.columns)*28,w=27,h=17;ctx.fillStyle=entry.fill;ctx.fillRect(x,sy,w,h);ctx.save();ctx.beginPath();ctx.rect(x,sy,w,h);ctx.clip();ctx.strokeStyle=entry.stroke;ctx.globalAlpha=.65;ctx.lineWidth=.8;ctx.beginPath();
    if(entry.pattern==='vertical')for(let dx=4;dx<w;dx+=5){ctx.moveTo(x+dx,sy);ctx.lineTo(x+dx,sy+h);}
    if(entry.pattern==='horizontal')for(let dy=4;dy<h;dy+=5){ctx.moveTo(x,sy+dy);ctx.lineTo(x+w,sy+dy);}
    if(entry.pattern==='diagonal')for(let dx=-h;dx<w;dx+=6){ctx.moveTo(x+dx,sy+h);ctx.lineTo(x+dx+h,sy);}
    if(entry.pattern==='wave')for(let dy=1;dy<h;dy+=6){ctx.moveTo(x,sy+dy);for(let dx=0;dx<=w;dx+=3)ctx.lineTo(x+dx,sy+dy+(Math.floor(dx/3)%2?3:0));}
    ctx.stroke();ctx.restore();ctx.strokeStyle=entry.stroke;ctx.lineWidth=1.4;ctx.strokeRect(x,sy,w,h);ctx.fillStyle='#334552';ctx.font='12px Arial';ctx.fillText(entry.label,x+35,sy+13);
  });else{ctx.font='12px Arial';ctx.fillStyle='#586875';ctx.fillText('Source key unavailable — see the BoM warning.',250,y+19);}ctx.restore();return layout.height;
}
