import {test} from 'node:test';
import assert from 'node:assert/strict';
import {photoSignature,sameNearbyPhoto} from '../js/camera-similarity.js';
import {removeSeqMirrors} from '../js/seq-weather.js';

const make=(mode)=>{const a=new Uint8Array(48*36*4);for(let i=0;i<48*36;i++){const x=i%48,y=Math.floor(i/48);let v=mode==="dark"?5:mode==="flat"?100:40+((Math.floor(x/4)*37+Math.floor(y/3)*71)%170);if(mode==="copy")v+=((x+y)%5)-2;if(mode==="other")v=40+((Math.floor(x/3)*71+Math.floor(y/4)*37)%170);a.set([v,v,v,255],i*4)}return a};
const sample=(mode,point=[152.41,-27.52],width=640,height=480)=>({camera:{point},signature:photoSignature(make(mode),width,height)});
test('resized and slightly recompressed nearby images match but separate views do not',()=>{
  assert.equal(sameNearbyPhoto(sample('base'),sample('copy',[152.4105,-27.52],320,240)),true);
  assert.equal(sameNearbyPhoto(sample('base'),sample('other')),false);
  assert.equal(sameNearbyPhoto(sample('base'),sample('copy',[153,-27.52])),false);
  assert.equal(sameNearbyPhoto(sample('base'),sample('copy',[152.41,-27.52],640,360)),false);
});
test('dark and flat images are not assumed to be duplicates',()=>{
  assert.equal(sameNearbyPhoto(sample('dark'),sample('dark')),false);
  assert.equal(sameNearbyPhoto(sample('flat'),sample('flat')),false);
});
test('Alexandra Parade original traffic camera retains council mirror as fallback',()=>{
  const point=[153.104996,-26.662069];
  const tmr={id:'tmr:54',name:'Alexandra Headland - Alexandra Parade & Parker Street - South',source:'tmr',point};
  const seq={id:'seq:fetch_122',name:'Alexandra Parade Parker Street',source:'seq',point};
  const other={...tmr,id:'tmr:55',name:'Alexandra Headland - Alexandra Parade & Parker Street - North'};
  const rows=removeSeqMirrors([tmr,other,seq]);
  assert.equal(rows.length,2);
  assert.equal(rows[0].seqMirror.id,seq.id);
  assert.equal(rows[1].seqMirror,undefined);
});
