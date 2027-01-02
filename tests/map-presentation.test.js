import {drawLgaBoundaries,labelSpace,labelAnchor,vertexAnchor,placeCallouts} from '../js/lga-map.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {boundarySegments,drawMapBase,drawPlaces,drawRoads,mapHeading,drawMapHeading,MAP_TOP,ROAD_STYLES} from '../js/map-presentation.js';
import {BOM_WARNING_KEY,drawFloodLegend} from '../js/flood-display.js';
import {gaugeCounts,drawGaugeMarkers} from '../js/gauge-map.js';
import {projectedBounds} from '../js/geometry.js';
import {majorRivers} from '../js/sources.js';
import {layoutOutageLabels} from '../js/map-labels.js';

const collection=features=>({type:'FeatureCollection',features}),polygon=(w,s,e,n)=>({type:'Polygon',coordinates:[[[w,s],[e,s],[e,n],[w,n],[w,s]]]}),extent=projectedBounds([150,-28,154,-24]);
function drawing(){const text=[],strokes=[],fills=[],events=[];let segments=[],dash=[],last=[];const ctx={save(){},restore(){},drawImage(){},fillRect:(...p)=>fills.push({p,colour:ctx.fillStyle}),strokeRect(){},rect(){},clip:()=>events.push('clip'),beginPath:()=>{segments=[];},closePath(){},moveTo:(...p)=>{last=p;},lineTo:(...p)=>{segments.push([last,p]);last=p;},setLineDash:d=>{dash=d;},stroke:()=>{events.push('stroke');strokes.push({colour:ctx.strokeStyle,width:ctx.lineWidth,dash:[...dash],segments});},fill(){},arc(){},strokeText(){},fillText:(value,x,y)=>text.push({value:String(value),x,y,colour:ctx.fillStyle}),measureText:value=>({width:String(value).length*7})};return {ctx,text,strokes,fills,events};}

test('the warning union removes internal joins and retains holes and disconnected areas',()=>{
  const joined=Uint8Array.from([1,1,1,1,1,1,1,1]),edges=boundarySegments(joined,4,2);assert.equal(edges.length,4);assert.deepEqual(edges,[[0,0,4,0],[0,2,4,2],[0,0,0,2],[4,0,4,2]]);
  const hole=Uint8Array.from([1,1,1,1,0,1,1,1,1]);assert.equal(boundarySegments(hole,3,3).length,8);
  const separate=boundarySegments(Uint8Array.from([1,0,1]),3,1);assert.equal(separate.length,8);assert.ok(separate.some(edge=>edge[0]===1&&edge[2]===1));
});
test('BoM warning-area key and reported gauge status remain separate meanings',()=>{
  const {ctx,text}=drawing();drawFloodLegend(ctx,null,1500,0,'Flood Warning');assert.deepEqual(BOM_WARNING_KEY.map(e=>e.label),['Major','Moderate','Minor','Generalised','Below minor','Final warning']);assert.ok(text.some(t=>t.value.includes('standard key')));assert.ok(text.some(t=>t.value==='Below minor'));
  const watch=drawing();drawFloodLegend(watch.ctx,null,1500,0,'Flood Watch');assert.ok(watch.text.some(t=>t.value.includes('Source key unavailable')));assert.equal(watch.text.some(t=>t.value==='Major'),false,'Do not apply warning severities to a watch.');
  assert.deepEqual(gaugeCounts([{category:'major'},{category:'minor'},{category:'below'},{category:'unrecognised'},{category:'unknown'}]),{major:1,moderate:0,minor:1,below:1,unknown:2});
});
test('land context clips LGA strokes before they are drawn and leaves coastline independent',()=>{
  const {ctx,events}=drawing(),land=collection([{geometry:polygon(150,-28,152,-24)}]),snapshot={extent,background:{},lgas:collection([{geometry:polygon(150,-28,154,-24)}]),context:{locator:land,coastline:collection([{geometry:{type:'LineString',coordinates:[[152,-28],[152,-24]]}}])}};
  drawMapBase(ctx,snapshot,1000,800);
  assert.deepEqual(events,['stroke'],'coast remains independent');
  events.length=0;
  drawLgaBoundaries(ctx,snapshot,1000,800);
  assert.deepEqual(events,['clip','stroke','stroke'],'land clip before the light casing and dark line');
});
test('town names above warning fill reserve space for gauge references',()=>{
  const {ctx,text}=drawing(),snapshot={extent,context:{places:collection([{geometry:{type:'Point',coordinates:[152,-26]},properties:{place_name:'Synthetic town'}},{geometry:{type:'Point',coordinates:[152,-26]},properties:{place_name:'Synthetic town'}}])}},boxes=drawPlaces(ctx,snapshot,1000,800);
  assert.equal(boxes.length,1);assert.equal(text.length,1);const gauge=layoutOutageLabels([{anchor:[500,400],width:48,height:22}],1000,800,{reserved:boxes})[0];assert.ok(gauge.x+gauge.width<=boxes[0].x||gauge.x>=boxes[0].x+boxes[0].width||gauge.y+gauge.height<=boxes[0].y||gauge.y>=boxes[0].y+boxes[0].height);
});
test('gauge boxes are white, keep every reference and put PDF links at the header-adjusted positions',()=>{
  const {ctx,text,fills}=drawing(),snapshot={extent,context:{locator:collection([])}},gauges=[{label:'G1',name:'Test River at Crossing',river:'Test River',category:'major',point:[151,-26]},{label:'G2',name:'Unknown site',category:'unknown',point:[153,-26]}];
  const positions=drawGaugeMarkers(ctx,snapshot,gauges,1000,800,{offsetY:MAP_TOP});assert.ok(text.some(t=>t.value==='G1 · Crossing'));assert.ok(text.some(t=>t.value==='G2'));assert.equal(fills.filter(f=>f.colour==='#fff').length,2);gauges.forEach((g,i)=>{assert.equal(g.marker.x,positions[i].x+positions[i].width/2);assert.equal(g.marker.y,positions[i].y+positions[i].height/2+MAP_TOP);});
});
test('road closures have white casing and restrictions use a neutral dashed line',()=>{
  const {ctx,strokes}=drawing(),geometry={type:'LineString',coordinates:[[0,0],[10,10]]};drawRoads(ctx,[{condition:'closed',geometry},{condition:'restricted',geometry}],p=>p);assert.equal(strokes.length,4);assert.match(strokes[0].colour,/255,255,255/);assert.equal(strokes[1].colour,ROAD_STYLES.closed.colour);assert.deepEqual(strokes[1].dash,[]);assert.deepEqual(strokes[3].dash,[7,5]);assert.ok(strokes[3].width<strokes[1].width);assert.notEqual(strokes[3].colour,'#ffaa00');
});
test('geographic headings distinguish map generation from observation time',()=>{
  const snapshot={active:true,profile:'flooding',scopeLabel:'Flood Warning — Barcoo River / Thomson River',generated:new Date('2026-11-04T12:08:00Z'),floodDisplay:{kind:'Flood Warning'}},heading=mapHeading(snapshot,'River gauges');assert.equal(heading.title,'Barcoo and Thomson Rivers');assert.equal(heading.subtitle,'River gauges · Flood Warning');const {ctx,text}=drawing();drawMapHeading(ctx,snapshot,'River gauges',1500);assert.ok(text.some(t=>t.value==='Map generated 04 Nov 2026, 22:08 AEST'));assert.ok(text.every(t=>t.y<MAP_TOP));assert.equal(text.some(t=>t.value.includes('observed')),false);
  assert.equal(mapHeading({...snapshot,scopeLabel:'Final Flood Warning — Barcoo River'},'River gauges').subtitle,'River gauges · Final Flood Warning');
});
test('major-channel loading selects names from the warning and escapes source apostrophes',async()=>{
  let query;await majorRivers([141,-27,147,-21],"Flood Warning — Barcoo River / Thomson River / O'Brien Creek",null,{read:async()=>({features:['Barcoo River','Thomson River','Thomsonia Creek','Tiny Creek',"O'Brien Creek"].map(name=>({attributes:{name}}))}),query:async(url,options)=>{query=options;return collection([]);}});assert.equal(query.where,"hierarchy = 'Major' AND name IN ('Barcoo River','Thomson River','O''Brien Creek')");assert.ok(query.simplify>0);
  await assert.rejects(majorRivers([141,-27,147,-21],'Barcoo River',null,{read:async()=>({features:[],exceededTransferLimit:true})}),/incomplete/);
});

function space(rows,w,h){
  const pixels=new Uint8ClampedArray(rows.length*rows[0].length*4);
  [...rows.join('')].forEach((c,i)=>{pixels[i*4+3]=c==='.'?255:0;});
  return labelSpace(pixels,rows[0].length,rows.length,w,h);
}
test('LGA text fits inside one visible piece even with an unusable geographic centre',()=>{
  const rows=['...##......','...##......','...##......','...##......'];
  const box=space(rows,5,3);
  assert.equal(box.x,8);
  assert.equal(box.y,2);
  assert.equal(space(rows,7,2),null,'do not bridge separate pieces');
});
test('Interior LGA layout leaves blocked areas for the callout pass',()=>{
  const rows=['..........','...####...','...####...','..........','..........'];
  assert.equal(space(rows,6,3),null);
  const box=space(rows,6,2);
  assert.deepEqual([box.x,box.y],[5,4]);
  assert.deepEqual(space(rows,6,2),box,'repeatable across exports');
});
test('shared LGA edges are stroked once per style, with no offscreen paths',()=>{
  const {ctx,strokes}=drawing();
  const lgas=collection([polygon(150,-28,152,-24),polygon(152,-28,154,-24),polygon(140,-28,142,-24)].map(geometry=>({geometry})));
  drawLgaBoundaries(ctx,{extent,lgas},1000,800);
  assert.equal(strokes.length,2);
  assert.ok(strokes[0].width>strokes[1].width);
  assert.equal(strokes[1].segments.length,8);
  assert.ok(strokes[1].width<ROAD_STYLES.closed.width);
});

test('narrow coastal fragments and subpixel islands retain an anchor inside the view',()=>{
  const pixels=new Uint8ClampedArray(5*4);
  pixels[7]=15;pixels[15]=180;
  const {x,y}=labelAnchor(pixels,5,1);
  assert.deepEqual([x,y],[3.5,.5]);
  assert.equal(labelAnchor(new Uint8ClampedArray(4),1,1),null);
  const islands={type:'MultiPolygon',coordinates:[polygon(-20,-30,-18,-28).coordinates,polygon(8,9,8.03,9.02).coordinates]};
  assert.deepEqual(vertexAnchor(islands,p=>p,10,10),{x:8,y:9,score:0});
  assert.equal(vertexAnchor(islands,p=>p,5,5),null,'empty space between islands is not an LGA');
});

test('all crowded LGA names get a distinct readable callout without covering priority labels',()=>{
  const w=220,h=160,costs=new Float64Array(w*h);
  for(let y=56;y<66;y++)costs.fill(1e5,y*w+90,y*w+134);
  const items=Array.from({length:18},(_,i)=>({
    full:'Council '+i,ax:400+(i%6)*14,ay:300+Math.floor(i/6)*14,
    formats:[{width:96,height:20,lines:['Council '+i]}]
  }));
  const labels=placeCallouts(items,costs.slice(),w,h,4,4);
  assert.deepEqual(labels.map(l=>l.full),items.map(item=>item.full));
  assert.deepEqual(labels,placeCallouts(items,costs.slice(),w,h,4,4));
  for(const [i,a] of labels.entries()){
    assert.ok(a.x>=2&&a.x+a.bw<=w-2&&a.y>=2&&a.y+a.bh<=h-2);
    for(const b of [...labels.slice(0,i),{x:90,y:56,bw:44,bh:10}]){
      assert.ok(a.x+a.bw<=b.x||a.x>=b.x+b.bw||a.y+a.bh<=b.y||a.y>=b.y+b.bh);
    }
  }
});

test('a fully occupied overlay never silently drops an LGA name',()=>{
  const items=[{full:'Palm Island',ax:1,ay:1,formats:[{width:90,height:22,lines:['PALM ISLAND']}]}];
  const result=placeCallouts(items,new Float64Array(100*75).fill(1),100,75,4,4);
  assert.equal(result[0].full,'Palm Island');
  assert.ok(result[0].cx>=45&&result[0].cy>=11);
});
