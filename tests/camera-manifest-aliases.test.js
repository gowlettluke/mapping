import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {removeSeqMirrors} from '../js/seq-weather.js';
import {manifestCameraAliases} from '../js/camera-manifest-aliases.js';
const manifest=JSON.parse(await readFile(new URL('../data/manifest.json',import.meta.url),'utf8'));
const rows=manifest.records.map(r=>({...r,url:'https://example.org/'+r.index+'.jpg'}));
const byId=new Map(rows.map(c=>[c.id,c]));
function chain(c){const ids=[];while(c){assert.ok(!ids.includes(c.id),'fallback cycle');ids.push(c.id);c=c.seqMirror;}return ids;}
test('all manifest aliases retain a primary and every alternate image, even when ordering changes',()=>{
  for(const g of manifestCameraAliases){
    const members=g.members.map(m=>byId.get(m.id));
    assert.ok(members.every(Boolean));
    for(const input of [members,[...members].reverse()]){
      const result=removeSeqMirrors(input);
      assert.equal(result.length,1,g.members[0].id);
      assert.deepEqual(chain(result[0]),members.map(m=>m.id));
    }
    for(const c of members)assert.deepEqual(chain(removeSeqMirrors([c])[0]),[c.id]);
  }
});
test('manifest matching rejects changed names, shifted pins and ambiguous IDs',()=>{
  const original=byId.get('flood:380'),mirror=byId.get('seq:fetch_76');
  assert.equal(removeSeqMirrors([original,{...mirror,name:mirror.name+' West'}]).length,2);
  assert.equal(removeSeqMirrors([original,{...mirror,point:[153,-25]}]).length,2);
  assert.equal(removeSeqMirrors([original,{...original,url:'https://example.org/second.jpg'},mirror]).length,3);
});
test('full manifest retains every alternate and preserves distinct views',()=>{
  const result=removeSeqMirrors(rows);
  const all=result.flatMap(chain);
  assert.equal(all.length,rows.length);
  assert.equal(new Set(all).size,rows.length);
  const roots=new Map(result.map(c=>[c.id,c]));
  for(const id of ['seq:fetch_103','flood:472','flood:498','flood:332:imageurl','flood:333:imageurl','flood:461','flood:462','flood:196','flood:197'])assert.ok(roots.has(id),id);
  for(const group of manifestCameraAliases)assert.deepEqual(chain(roots.get(group.members[0].id)).slice(0,group.members.length),group.members.map(m=>m.id));
  console.log('MANIFEST AUDIT: '+rows.length+' catalogue entries; '+result.length+' primary views; '+(rows.length-result.length)+' fallback aliases');
});
