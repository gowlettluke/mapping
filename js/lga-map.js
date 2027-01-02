import {bounds,geographicBounds,lgaName,overlap,path,transform} from './geometry.js';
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

function formats(ctx,name){
  const words=name.split(/\s+/),choices=[[name]];
  for(let i=1;i<words.length;i++)choices.push([words.slice(0,i).join(' '),words.slice(i).join(' ')]);
  return choices.map(lines=>({lines,width:Math.ceil(Math.max(...lines.map(t=>ctx.measureText(t).width)))+16,height:lines.length*19+12}));
}

export function drawLgaNames(ctx,snapshot,width,height,reserved=[],obstacles=[]){
  const features=visibleLgas(snapshot);
  if(!features.length)return;
  const step=4,w=Math.ceil(width/step),h=Math.ceil(height/step),project=transform(snapshot.extent,w,h);
  const mask=canvas(w,h).getContext('2d',{willReadFrequently:true});
  clipLand(mask,snapshot,project);
  // Downsample the existing overlays once per map, not once per council.
  const blocked=canvas(w,h),ink=blocked.getContext('2d');
  for(const image of obstacles)if(image)ink.drawImage(image,0,0,w,h);
  for(const box of reserved)ink.fillRect((box.x-4)*w/width,(box.y-4)*h/height,(box.width+8)*w/width,(box.height+8)*h/height);
  const affected=new Set(snapshot.active?snapshot.affected?.map(lgaName):[]);
  const placed=new Map();
  ctx.save();
  ctx.textBaseline='middle';ctx.textAlign='center';ctx.lineJoin='round';
  ctx.strokeStyle='rgba(255,255,255,.96)';ctx.lineWidth=4;
  for(const f of features){
    const full=lgaName(f),name=full.replace(/\s+(?:regional|shire|city)(?: council)?$/i,'').toUpperCase();
    if(!name)continue;
    const primary=affected.has(full),font='bold '+(primary?17:14)+'px Arial';
    ctx.font=font;
    const [west,south,east,north]=bounds(f.geometry),[x1,y1]=project([west,north]),[x2,y2]=project([east,south]);
    const x=Math.max(2,Math.floor(x1)),y=Math.max(2,Math.floor(y1));
    const bw=Math.min(w-2,Math.ceil(x2))-x,bh=Math.min(h-2,Math.ceil(y2))-y;
    const choices=formats(ctx,name).filter(b=>b.width<=bw*step&&b.height<=bh*step);
    if(!choices.length)continue;
    mask.clearRect(0,0,w,h);
    mask.beginPath();path(mask,f.geometry,project);mask.fill('evenodd');
    mask.globalCompositeOperation='destination-out';
    mask.drawImage(blocked,0,0);
    mask.globalCompositeOperation='source-over';
    const pixels=mask.getImageData(x,y,bw,bh).data;
    for(const choice of choices){
      const spot=labelSpace(pixels,bw,bh,Math.ceil(choice.width*w/width),Math.ceil(choice.height*h/height));
      if(!spot)continue;
      const score=spot.score-(choice.lines.length-1)*16;
      if(!placed.has(full)||score>placed.get(full).score){
        placed.set(full,{...choice,score,font,primary,cx:(x+spot.x)*width/w,cy:(y+spot.y)*height/h});
      }
    }
  }
  for(const {lines,cx,cy,primary,font} of placed.values()){
    ctx.font=font;ctx.fillStyle=primary?'#243f50':'#536670';
    lines.forEach((line,i)=>{
      const y=cy+(i-(lines.length-1)/2)*19;
      ctx.strokeText(line,cx,y);ctx.fillText(line,cx,y);
    });
  }
  ctx.restore();
}
