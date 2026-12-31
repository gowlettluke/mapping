// Convert a locally supplied map-data export. No external requests.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {seqViews} from '../js/seq-weather.js';

if(!process.argv[2])throw new Error('Supply the downloaded SEQ Weather map-data JSON path');
const data=JSON.parse((await readFile(process.argv[2],'utf8')).replace(/^\uFEFF/,''));
if(data.success!==true||data.stale||!Array.isArray(data.locations)||data.warnings?.length)
  throw new Error('Check the source export before replacing the catalogue');
const views=data.locations.flatMap(site=>site.status!=='active'?[]:site.cameras.map(camera=>({
  id:camera.camera_id,label:camera.label,type:camera.type,
  ...(camera.type==='weather'?{location:site.location_name}:{}),
  point:[site.coordinates.longitude,site.coordinates.latitude],
  credit:site.credits,url:camera.feeds.still_image
})));
const catalogue={version:1,generatedAt:data.generated_at,views};
seqViews(catalogue);
const dest=new URL('../data/seq-weather-cameras.json',import.meta.url);
await mkdir(new URL('.',dest),{recursive:true});
const lines=views.map(view=>'    '+JSON.stringify(view));
await writeFile(dest,'{\n  "version": 1,\n  "generatedAt": '+JSON.stringify(data.generated_at)+',\n  "views": [\n'+lines.join(',\n')+'\n  ]\n}\n');
console.log('Saved '+views.length+' camera views from '+catalogue.generatedAt);
