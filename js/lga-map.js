import {bounds,geographicBounds,lgaName,lines,overlap,path,transform} from './geometry.js';
import {canvas} from './utils.js';

function visibleLgas(snapshot){
  const view=geographicBounds(snapshot.extent);
  return (snapshot.lgas?.features||[]).filter(f=>overlap(view,bounds(f.geometry)));
}

function clipLand(ctx,snapshot,project){
  const {locator,islands}=snapshot.context||{};
  if(!locator?.features?.length)return;
  ctx.beginPath();
  for(const f of [...locator.features,...(islands?.features||[])])path(ctx,f.geometry,project);
  ctx.clip();
}

export function strokeLgaBoundary(ctx){
  ctx.save();
  ctx.lineJoin='round';
  ctx.lineWidth=3.6;
  ctx.strokeStyle='rgba(255,255,255,.72)';
  ctx.stroke();
  ctx.lineWidth=1.7;
  ctx.strokeStyle='rgba(48,68,80,.86)';
  ctx.stroke();
  ctx.restore();
}

export function drawLgaBoundaries(ctx,snapshot,width,height){
  const features=visibleLgas(snapshot);
  if(!features.length)return;
  const project=transform(snapshot.extent,width,height);
  ctx.save();
  clipLand(ctx,snapshot,project);
  // Stroke the whole network together so shared edges never get darker.
  ctx.beginPath();
  for(const f of features)path(ctx,f.geometry,project);
  strokeLgaBoundary(ctx);
  ctx.restore();
}

// Each column records the consecutive clear cells above this row. A monotone
// stack finds the widest clear rectangle at each height in one pass. This
// keeps the entire label on visible land, even for holes and multipart LGAs.
export function labelSpace(pixels,width,height,minWidth,minHeight){
  const heights=new Uint16Array(width+1),stack=[];
  let best=null;
  for(let y=0;y<height;y++){
    stack.length=0;
    for(let x=0;x<=width;x++){
      if(x<width)heights[x]=pixels[(y*width+x)*4+3]>=250?heights[x]+1:0;
      while(stack.length&&heights[stack.at(-1)]>heights[x]){
        const h=heights[stack.pop()],left=stack.length?stack.at(-1)+1:0,w=x-left;
        if(w<minWidth||h<minHeight)continue;
        // Prefer generous clearance around the text over long thin strips.
        const score=Math.min(w-minWidth,h-minHeight)+Math.sqrt(w*h)*.2;
        if(!best||score>best.score)best={x:left+w/2,y:y+1-h/2,score};
      }
      stack.push(x);
    }
  }
  return best;
}

function formats(ctx,name,size){
  const font='bold '+size+'px Arial',words=name.split(/\s+/),choices=[[name]];
  ctx.font=font;
  for(let i=1;i<words.length;i++)choices.push([words.slice(0,i).join(' '),words.slice(i).join(' ')]);
  return choices.map(lines=>({
    lines,font,spacing:size+2,
    width:Math.ceil(Math.max(...lines.map(t=>ctx.measureText(t).width)))+10,
    height:lines.length*(size+2)+6
  }));
}

// The visible polygon supplies the anchor even when every pixel is occupied.
// A narrow strip or a small island may have only partially covered cells.
export function labelAnchor(pixels,w,h){
  const spot=labelSpace(pixels,w,h,1,1);
  if(spot)return spot;
  let peak=0,anchor=null;
  for(let i=0;i<w*h;i++){
    const alpha=pixels[i*4+3];
    if(alpha>peak){peak=alpha;anchor={x:i%w+.5,y:Math.floor(i/w)+.5,score:alpha/255};}
  }
  return anchor;
}

// Very small polygons can vanish entirely when rasterised at statewide scale.
// A vertex in the view gives us a real location even for a subpixel island.
export function vertexAnchor(geometry,project,w,h){
  for(const ring of lines(geometry))for(const point of ring){
    const [x,y]=project(point);
    if(x>=0&&x<w&&y>=0&&y<h)return {x,y,score:0};
  }
  return null;
}

// Sum costs over any candidate rectangle in constant time. Keep other names
// and reference symbols clear first, then minimise road crossings and distance.
export function placeCallouts(items,occupied,w,h,sx,sy){
  if(!items.length)return [];
  const stride=w+1,sums=new Float64Array(stride*(h+1));
  function occupy(x,y,width,height,cost){
    for(let j=Math.max(0,Math.floor(y));j<Math.min(h,y+height);j++){
      for(let i=Math.max(0,Math.floor(x));i<Math.min(w,x+width);i++){
        occupied[j*w+i]=Math.max(cost,occupied[j*w+i]);
      }
    }
  }
  for(const {ax,ay} of items)occupy(ax/sx-1,ay/sy-1,2,2,1e4);
  // Prefer short leaders that do not run through existing names or symbols.
  function trace(ax,ay,tx,ty,mark=false){
    const n=Math.ceil(Math.max(Math.abs(tx-ax)/sx,Math.abs(ty-ay)/sy));
    let penalty=0;
    for(let i=2;i<n;i++){
      const x=Math.floor((ax+(tx-ax)*i/n)/sx),y=Math.floor((ay+(ty-ay)*i/n)/sy);
      const k=y*w+x;
      if(mark)occupied[k]=Math.max(occupied[k],4);
      else if(occupied[k])penalty+=occupied[k]>=1e6?20000:occupied[k]>=1e4?2200:occupied[k]>=4?2000:200;
    }
    return penalty;
  }
  const result=[];
  for(const item of items){
    for(let y=0;y<h;y++){
      let row=0;
      for(let x=0;x<w;x++){
        row+=occupied[y*w+x];
        sums[(y+1)*stride+x+1]=sums[y*stride+x+1]+row;
      }
    }
    let best=null;
    for(const format of item.formats){
      const bw=Math.min(w-4,Math.ceil(format.width/sx)),bh=Math.ceil(format.height/sy);
      // Search from the anchor outwards. A nearby clear slot bounds the search.
      const first=Math.max(2,Math.min(h-bh-2,Math.round(item.ay/sy-bh/2)));
      for(let row=0;row<=2*h;row++){
        const y=first+(row%2?-(row+1)/2:row/2);
        if(y<2||y+bh>h-2)continue;
        if(best&&(Math.max(0,Math.abs((y+bh/2)*sy-item.ay)-format.height/2))**2>best.score)continue;
        const top=y*stride,bottom=(y+bh)*stride,cy=(y+bh/2)*sy;
        for(let x=2;x+bw<=w-2;x++){
          const cx=(x+bw/2)*sx,dx=cx-item.ax,dy=cy-item.ay;
          const gapX=Math.max(0,Math.abs(dx)-format.width/2);
          const gapY=Math.max(0,Math.abs(dy)-format.height/2);
          const distance=gapX*gapX+gapY*gapY+.08*(dx*dx+dy*dy)+(format.lines.length-1)*320;
          if(best&&distance>=best.score)continue;
          const ink=sums[bottom+x+bw]-sums[bottom+x]-sums[top+x+bw]+sums[top+x];
          const base=distance+ink*1800+(gapX+gapY<10?900:0);
          if(best&&base>=best.score)continue;
          const tx=gapX?cx-Math.sign(dx)*format.width/2:Math.max(cx-format.width/2+6,Math.min(item.ax,cx+format.width/2-6));
          const ty=gapX?cy:cy-Math.sign(dy)*format.height/2;
          const score=base+trace(item.ax,item.ay,tx,ty);
          if(!best||score<best.score)best={...format,cx,cy,tx,ty,score,x,y,bw,bh};
        }
      }
    }
    if(!best)continue; // No printable row on a zero-height canvas.
    trace(item.ax,item.ay,best.tx,best.ty,true);
    occupy(best.x-1,best.y-1,best.bw+2,best.bh+2,1e6);
    result.push({...item,...best});
  }
  return result;
}

function leader(ctx,{ax,ay,tx,ty}){
  ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(tx,ty);
  ctx.strokeStyle='rgba(255,255,255,.72)';ctx.lineWidth=2.6;ctx.stroke();
  ctx.strokeStyle='rgba(55,77,89,.7)';ctx.lineWidth=1;ctx.stroke();
  ctx.beginPath();ctx.arc(ax,ay,1.8,0,Math.PI*2);ctx.fillStyle=ctx.strokeStyle;ctx.fill();
}

export function drawLgaNames(ctx,snapshot,width,height,reserved=[],obstacles=[]){
  const features=visibleLgas(snapshot);
  if(!features.length)return [];
  const w=Math.ceil(width/4),h=Math.ceil(height/4),sx=width/w,sy=height/h;
  const project=transform(snapshot.extent,w,h);
  const mask=canvas(w,h).getContext('2d',{willReadFrequently:true});
  const land=canvas(w,h),coast=land.getContext('2d');
  clipLand(coast,snapshot,project);
  coast.fillRect(0,0,w,h);
  const blocked=canvas(w,h),ink=blocked.getContext('2d',{willReadFrequently:true});
  for(const image of obstacles)if(image)ink.drawImage(image,0,0,w,h);
  const overlay=ink.getImageData(0,0,w,h).data;
  const costs=new Float64Array(w*h);
  for(let i=0;i<costs.length;i++)if(overlay[i*4+3]>5)costs[i]=1;
  function reserve(box,cost){
    const x=Math.floor((box.x-3)/sx),y=Math.floor((box.y-3)/sy);
    const right=Math.ceil((box.x+box.width+3)/sx),bottom=Math.ceil((box.y+box.height+3)/sy);
    ink.fillRect(x,y,right-x,bottom-y);
    for(let j=Math.max(0,y);j<Math.min(h,bottom);j++){
      for(let i=Math.max(0,x);i<Math.min(w,right);i++)costs[j*w+i]=cost;
    }
  }
  for(const box of reserved)reserve(box,1e5);
  const affected=new Set(snapshot.active?snapshot.affected?.map(lgaName):[]);
  const placed=new Map(),pending=new Map();
  ctx.save();
  ctx.textBaseline='middle';ctx.textAlign='center';ctx.lineJoin='round';
  for(const f of features){
    const full=lgaName(f),name=full.replace(/\s+(?:regional|shire|city)(?: council)?$/i,'').toUpperCase();
    if(!name)continue;
    const primary=affected.has(full);
    const [west,south,east,north]=bounds(f.geometry),[x1,y1]=project([west,north]),[x2,y2]=project([east,south]);
    const x=Math.max(0,Math.floor(x1)),y=Math.max(0,Math.floor(y1));
    const bw=Math.min(w,Math.ceil(x2))-x,bh=Math.min(h,Math.ceil(y2))-y;
    if(bw<=0||bh<=0)continue;
    mask.clearRect(0,0,w,h);
    mask.beginPath();path(mask,f.geometry,project);mask.fill('evenodd');
    mask.globalCompositeOperation='destination-in';
    mask.drawImage(land,0,0);
    mask.globalCompositeOperation='source-over';
    const visible=mask.getImageData(x,y,bw,bh).data;
    mask.globalCompositeOperation='destination-out';
    mask.drawImage(blocked,0,0);
    mask.globalCompositeOperation='source-over';
    const pixels=mask.getImageData(x,y,bw,bh).data;
    for(const size of primary?[17,15,13,12]:[14,12]){
      for(const choice of formats(ctx,name,size)){
        if(choice.width>bw*sx||choice.height>bh*sy)continue;
        const spot=labelSpace(pixels,bw,bh,Math.ceil(choice.width/sx),Math.ceil(choice.height/sy));
        if(!spot)continue;
        const score=spot.score-(choice.lines.length-1)*16;
        if(!placed.has(full)||score>placed.get(full).score){
          placed.set(full,{...choice,full,score,primary,cx:(x+spot.x)*sx,cy:(y+spot.y)*sy});
        }
      }
      if(placed.has(full))break;
    }
    if(placed.has(full))continue;
    let anchor=labelAnchor(pixels,bw,bh)||labelAnchor(visible,bw,bh);
    // The generalised mainland outline can miss island councils completely.
    // Use their actual polygon, never the centre of an empty bounding box.
    if(!anchor){
      mask.clearRect(0,0,w,h);mask.fill('evenodd');
      anchor=labelAnchor(mask.getImageData(x,y,bw,bh).data,bw,bh);
      if(!anchor){
        const point=vertexAnchor(f.geometry,project,w,h);
        if(point)anchor={x:point.x-x,y:point.y-y,score:0};
      }
    }
    if(anchor&&(!pending.has(full)||anchor.score>pending.get(full).score)){
      pending.set(full,{full,primary,ax:(x+anchor.x)*sx,ay:(y+anchor.y)*sy,score:anchor.score,formats:formats(ctx,name,primary?14:13)});
    }
  }
  for(const label of placed.values()){
    pending.delete(label.full);
    reserve({x:label.cx-label.width/2,y:label.cy-label.height/2,width:label.width,height:label.height},1e6);
  }
  const callouts=placeCallouts([...pending.values()],costs,w,h,sx,sy);
  if(callouts.length){
    // Keep the fine leaders behind existing symbols, even when a station
    // or a flood label covers the entire source area.
    ctx.save();
    for(const box of reserved){
      ctx.beginPath();ctx.rect(0,0,width,height);ctx.rect(box.x,box.y,box.width,box.height);ctx.clip('evenodd');
    }
    for(const label of callouts)leader(ctx,label);
    ctx.restore();
  }
  const labels=[...placed.values(),...callouts];
  ctx.strokeStyle='rgba(255,255,255,.82)';ctx.lineWidth=3.5;
  for(const {lines,cx,cy,primary,font,spacing} of labels){
    ctx.font=font;ctx.fillStyle=primary?'rgba(36,63,80,.78)':'rgba(72,92,103,.72)';
    lines.forEach((line,i)=>{
      const y=cy+(i-(lines.length-1)/2)*spacing;
      ctx.strokeText(line,cx,y);ctx.fillText(line,cx,y);
    });
  }
  ctx.restore();
  return labels;
}
