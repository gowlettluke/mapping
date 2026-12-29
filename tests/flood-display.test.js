import test from 'node:test';
import assert from 'node:assert/strict';
import {floodLabelBoxes,floodLegendLayout,drawWarningFocus,warningFocusLegend,watchLegendSample,watchLegendFromMap} from '../js/flood-display.js';
import {layoutOutageLabels} from '../js/map-labels.js';
import {projectedBounds} from '../js/geometry.js';

test('the focus outline draws the selected union and identifies warning/watch',()=>{
  const strokes=[],labels=[];let points=[],dash=[];const ctx={save(){},restore(){},beginPath(){points=[];},closePath(){},moveTo:(...point)=>points.push(point),lineTo:(...point)=>points.push(point),setLineDash:value=>{dash=value;},stroke(){strokes.push({points:[...points],colour:this.strokeStyle,width:this.lineWidth,dash});},fillText:value=>labels.push(value)},snapshot={active:true};
  const pixels=()=>Uint8Array.from([0,0,0,0,1,1,0,1,1]);assert.equal(drawWarningFocus(ctx,snapshot,3,3,{pixels}),true);assert.equal(strokes.length,2);assert.equal(strokes[1].colour,'#173f63');assert.equal(strokes[1].width,2.5);assert.deepEqual(strokes[1].dash,[]);assert.ok(strokes.every(stroke=>stroke.points.length===8),'Only the four outside edges are drawn.');
  warningFocusLegend(ctx,10,20,'Flood Warning');warningFocusLegend(ctx,10,40,'Flood Watch');assert.deepEqual(labels,['Selected warning','Selected watch']);const count=strokes.length;assert.equal(drawWarningFocus(ctx,{active:false},3,3),false);assert.equal(drawWarningFocus(ctx,{active:true,floodNotice:null},3,3),false);assert.equal(strokes.length,count);
});

test('native flood name footprints preserve separate names and keep outage labels clear',()=>{
  const w=600,h=400,pixels=new Uint8ClampedArray(w*h*4),ink=(x0,y0,x1,y1)=>{for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)pixels[(y*w+x)*4+3]=255;};
  ink(80,100,160,110);ink(83,118,157,128);ink(350,210,450,223);
  const boxes=floodLabelBoxes(pixels,w,h);assert.equal(boxes.length,2);
  for(const box of boxes)assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=w&&box.y+box.height<=h);
  const positions=layoutOutageLabels([{anchor:[120,115],width:70,height:26},{anchor:[390,215],width:50,height:26}],w,h,{reserved:boxes});
  for(const p of positions){assert.ok(p);for(const b of boxes)assert.ok(p.x+p.width<=b.x||p.x>=b.x+b.width||p.y+p.height<=b.y||p.y>=b.y+b.height);}
});
test('blank and opaque map substitutes cannot be drawn as flood names',()=>{
  assert.equal(floodLabelBoxes(new Uint8ClampedArray(100*80*4),100,80),null);
  assert.equal(floodLabelBoxes(new Uint8ClampedArray(100*80*4).fill(255),100,80),null);
});
test('native flood legend keeps its aspect ratio within the export and reserves explicit unavailable space',()=>{
  const layout=floodLegendLayout({width:300,height:120},1500);assert.equal(layout.width/layout.imageHeight,2.5);assert.ok(layout.height>=layout.imageHeight+30);
  const tall=floodLegendLayout({width:1000,height:1800},1500);assert.ok(tall.imageHeight<=180&&tall.width<=1468);assert.equal(floodLegendLayout(null,1500).height,61);assert.equal(floodLegendLayout(null,1500,'Flood Watch').height,35);
});

import {setCanvasFactory} from '../js/utils.js';
test('watch fallback samples only the selected watch, preserves native pixels and labels its provenance',()=>{
  const width=80,height=60,inside=new Uint8Array(width*height),visible=new Uint8Array(width*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    if(x>=40&&x<76&&y>=8&&y<52)inside[y*width+x]=1;
    if(x<35||x>=40&&x<76&&y>=8&&y<52&&x%4===0)visible[y*width+x]=1;
  }
  const mask={width,height,visible},box=watchLegendSample(mask,inside);
  assert.ok(box);assert.ok(box.x>=40&&box.x+box.width<=76&&box.y>=8&&box.y+box.height<=52);
  const image={width,height},draws=[],texts=[];
  setCanvasFactory((width,height)=>({width,height,getContext:()=>({fillRect(){},strokeRect(){},drawImage(...args){draws.push(args);},fillText(text){texts.push(text);}})}));
  const legend=watchLegendFromMap(image,mask,inside);assert.equal(legend.width,310);assert.equal(draws[0][0],image);assert.deepEqual(draws[0].slice(1,5),[box.x,box.y,box.width,box.height]);assert.deepEqual(texts,['Flood watch area (sample from map)']);
  assert.equal(watchLegendFromMap(image,{width,height,visible:new Uint8Array(width*height)},inside),null);
  assert.equal(watchLegendSample(mask,new Uint8Array(width*height)),null);
});
