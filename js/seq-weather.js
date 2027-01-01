import {checkAbort,clean,json} from './utils.js';
import {manifestCameraAliases} from './camera-manifest-aliases.js';

// Restrict the print fallback to the two public still forms in the catalogue.
// No arbitrary parameters, authentication, GIF or history requests.
export function seqStillUrl(id){
  if(typeof id!=='string')return null;
  const endpoint=/^fetch_[0-9]+$/.test(id)?'image':/^cam_[0-9a-f]{6}$/.test(id)?'camera_image':null;
  return endpoint?'https://data.seqweather.com/api/v1/'+endpoint+'.php?camera='+id+'&type=still':null;
}
export function isSeqStill(url){
  if(typeof url!=='string')return false;
  const id=/[?]camera=([^&]+)&type=still$/.exec(url)?.[1];
  return seqStillUrl(id)===url;
}

export function seqViews(data){
  if(data?.version!==1||!Array.isArray(data.views)||!data.views.length||!Number.isFinite(Date.parse(data.generatedAt)))
    throw new Error('Invalid SEQ Weather catalogue');
  const ids=new Set();
  return data.views.map(({id,label,location,point,credit,type,url})=>{
    if(!isSeqStill(url)||seqStillUrl(id)!==url||ids.has(id)||!Array.isArray(point)||point.length!==2||
      !point.every(Number.isFinite)||point[0]<137||point[0]>155||point[1]<-30||point[1]>-9||
      !['flood','weather'].includes(type)||typeof label!=='string'||!clean(label)||typeof credit!=='string'||!clean(credit))
      throw new Error('Invalid SEQ Weather camera record');
    ids.add(id);
    const owner=clean(credit).replace(/^Images are copyright to /,'© ');
    const name=type==='weather'&&location?clean(location)+' - '+clean(label):clean(label);
    return {id:'seq:'+id,name,url,point,owner,source:'seq',sourceLabel:'SEQ Weather · '+type+' · '+owner,capturedAt:null};
  });
}
export async function loadSeqViews(signal){
  checkAbort(signal);
  const url=new URL('../data/seq-weather-cameras.json',import.meta.url);
  const data=await json(url.href,{signal,timeout:5000});
  checkAbort(signal);
  return seqViews(data);
}

// Remove council catalogue codes from titles before matching and display.
// Preserve street numbers, distances and camera view suffixes.
function cameraTitle(camera){
  const name=clean(camera.name).replace(/^\d{1,2}\.\d{2}\s+(?!(?:km|m)\b)(?=[a-z])/i,'');
  return name===camera.name?camera:{...camera,name};
}
function viewName(name){
  return name.toLowerCase()
    .replace(/(?:·\s*view\s*|#)(\d+)$/i,(_,n)=>n==='1'?'':' view '+n)
    .replace(/['’]/g,'').replace(/[^a-z0-9]+/g,' ').trim()
    .replace(/\brd\b/g,'road').replace(/\bhwy\b/g,'highway').replace(/\bck\b/g,'creek');
}
function nearby([x,y],[lon,lat]){
  const east=(x-lon)*Math.cos(lat*Math.PI/180);
  return Math.hypot(east,y-lat)*111320<=75;
}
// These twelve public views were visually confirmed on 2027-01-01.
// IDs are not enough on their own: also check the view label and coordinates.
const confirmedTrafficViews=new Map([
  ['seq:fetch_141','tmr:64'],
  ['seq:fetch_124','tmr:146'],
  ['seq:fetch_128','tmr:167'],
  ['seq:fetch_136','tmr:53'],
  ['seq:fetch_127','tmr:68'],
  ['seq:fetch_138','tmr:66'],
  ['seq:fetch_122','tmr:54'],
  ['seq:fetch_132','tmr:67'],
  ['seq:fetch_144','tmr:70'],
  ['seq:fetch_126','tmr:69'],
  ['seq:fetch_123','tmr:113'],
  ['seq:fetch_133','tmr:119']
]);
function confirmedTrafficMatch(original,seq,name){
  if(original.camera.source!=='tmr'||confirmedTrafficViews.get(seq.id)!==original.camera.id||
    !nearby(original.camera.point,seq.point))return false;
  if(seq.id==='seq:fetch_122')return name==='alexandra parade parker street'&&
    /^alexandra headland alexandra parade parker street(?: intersection)? south(?: 4572)?$/.test(original.name);
  return !!name&&original.name===name;
}

// Confirmed mirror at Boonah. The council's URL spells Gully differently
// and SEQ Weather appends the street and town. Prefer this known pair.
function exactView(original,seq,name){
  if(original.name===name&&nearby(original.camera.point,seq.point))return true;
  // Live audit: the council-labelled Alexandra Parade view is the TMR
  // Alexandra Headland south-facing camera. Keep the original with fallback.
  if(seq.id==='seq:fetch_122'&&name==='alexandra parade parker street'&&original.camera.source==='tmr'&&
    (original.camera.id==='tmr:54'||/^alexandra headland alexandra parade parker street(?: intersection)? south(?: 4572)?$/.test(original.name))&&
    Math.hypot((original.camera.point[0]-seq.point[0])*Math.cos(seq.point[1]*Math.PI/180),original.camera.point[1]-seq.point[1])*111320<=200)return true;
  if(seq.id!=='seq:fetch_15'||name!=='salt gulley crossing macquarie st boonah')return false;
  if(original.camera.url==='https://public.disasterwatch-iotp.com.au/prospectpublicimages/1545/Salt%20Gully%20Crossing.jpeg')return true;
  return original.camera.source==='flood'&&/^salt gulle?y crossing$/.test(original.name)&&nearby(original.camera.point,seq.point);
}
// A name can finish with an address or locality. Extra view details instead
// identify another camera, even when the coordinates are identical.
const direction=/\b(?:north|south|east|west|northeast|northwest|southeast|southwest|n|s|e|w|ne|nw|se|sw|nne|nnw|sse|ssw|ene|ese|wnw|wsw)(?:bound|ern|wards?)?\b|\b[nesw]b\b/;
const viewDetail=/^[a-z]$|\d|\b(?:view\w*|angle|cam|camera|lens|ptz|zoom|panorama|alternate|alternative|left|right|front|rear|uphill|downhill|outgoing|incoming|reverse|opposite|side|upstream|downstream|inbound|outbound|looking|facing|towards?|approach\w*|departure|lane|upper|lower|low point|high point|entry|exit)\b/;
function extendedLocation(a,b){
  const [short,long]=a.length<=b.length?[a,b]:[b,a];
  if(!short.includes(' ')||!long.startsWith(short+' '))return false;
  const extra=long.slice(short.length+1);
  return !direction.test(extra)&&!viewDetail.test(extra);
}

// Confirmed pairs can have offset pins. Require both full labels and the
// catalogue ID, and still apply the one-to-one check inside the warning.
const confirmedFloodViews=new Map([
  ['seq:fetch_14',['churchbank weir','churchbank weir peak crossing churchbank weir road mutdapilly']],
  ['seq:fetch_232',['cunningham highway at bridge over warrill creek','warrill creek cunningham highway amberley']]
]);

// "Main Rd at Three Mile Bridge over Example Creek" may also be listed
// as "Example Creek Three Mile Bridge - Main Road, Town". Keep named bridges.
function crossingName(name){
  const match=/^(.+ (?:road|highway|street|drive|avenue|boulevard)) (?:at )?(?:(.+) )?bridge over (.+ (?:creek|river|brook))$/.exec(name);
  if(!match)return '';
  const [,road,bridge,water]=match;
  return [water,bridge&&bridge+' bridge',road].filter(Boolean).join(' ');
}

function reorderedCrossing(roadFirst,waterFirst,rawLabel){
  const crossing=crossingName(roadFirst);
  if(!crossing)return false;
  // Only a comma-delimited locality can follow the complete crossing.
  return waterFirst===crossing||(viewName(rawLabel.split(',')[0])===crossing&&extendedLocation(crossing,waterFirst));
}

function locationMatch(original,seq,name){
  const flood=original.camera.source==='flood';
  const known=confirmedFloodViews.get(seq.id);
  if(flood&&known&&original.name===known[0]&&name===known[1])return true;
  if(!nearby(original.camera.point,seq.point))return false;
  if(extendedLocation(original.name,name))return true;
  return flood&&(reorderedCrossing(original.name,name,seq.name)||reorderedCrossing(name,original.name,original.camera.name));
}

export function removeSeqMirrors(rows){
  const cameras=rows.map(cameraTitle);
  const originals=cameras.filter(c=>c.source!=='seq').map(camera=>({camera,name:viewName(camera.name)}));
  const mirrors=new Map(),hidden=new Set();
  function pair(camera,seq){
    mirrors.set(camera,seq);
    hidden.add(seq);
  }
  // Metadata-audited aliases: exact IDs, full labels and nearby audited pins.
  // No inference based solely on proximity, image dimensions or view count.
  // Keep aliases as backup images rather than deleting source records.
  function metres(a,b){
    return Math.hypot((a[0]-b[0])*Math.cos(b[1]*Math.PI/180),a[1]-b[1])*111320;
  }
  for(const group of manifestCameraAliases){
    const present=group.members.flatMap(member=>{
      const matches=cameras.filter(c=>c.id===member.id&&c.source===member.source&&
        viewName(c.name)===viewName(cameraTitle(member).name)&&metres(c.point,member.point)<=40);
      return matches.length===1?matches:[];
    });
    if(present.length<2||(group.members.length>2&&present[0].id!==group.members[0].id)||present.some(c=>hidden.has(c)||mirrors.has(c))||
      present.some(a=>present.some(b=>metres(a.point,b.point)>group.maxGap)))continue;
    for(let i=1;i<present.length;i++)pair(present[i-1],present[i]);
  }
  // Reserve visually confirmed original TMR feeds before generic label matches.
  for(const seq of cameras){
    if(seq.source!=='seq'||hidden.has(seq)||mirrors.has(seq))continue;
    const name=viewName(seq.name);
    const match=originals.find(o=>!hidden.has(o.camera)&&!mirrors.has(o.camera)&&confirmedTrafficMatch(o,seq,name));
    if(match)pair(match.camera,seq);
  }
  // Reserve exact matches before considering any shortened names.
  const remaining=[];
  for(const seq of cameras){
    if(seq.source!=='seq'||hidden.has(seq)||mirrors.has(seq))continue;
    const name=viewName(seq.name);
    if(!name)continue;
    const match=originals.find(o=>!hidden.has(o.camera)&&!mirrors.has(o.camera)&&exactView(o,seq,name));
    if(match)pair(match.camera,seq);
    else remaining.push({seq,name});
  }
  // Only merge alternate labels when both records have a single possible partner.
  const matches=new Map(),counts=new Map();
  for(const {seq,name} of remaining){
    const candidates=originals.filter(o=>!hidden.has(o.camera)&&!mirrors.has(o.camera)&&locationMatch(o,seq,name));
    for(const {camera} of candidates)counts.set(camera,(counts.get(camera)||0)+1);
    if(candidates.length===1)matches.set(seq,candidates[0].camera);
  }
  for(const [seq,camera] of matches)if(counts.get(camera)===1)pair(camera,seq);
  // Visual audit: Somerset fetch_55 and Lockyer Valley fetch_104 show
  // the same bridge, with offset pins and different crops. fetch_103 is the
  // separate road approach and must not be grouped with the bridge.
  const bridge=cameras.find(c=>c.source==='seq'&&c.id==='seq:fetch_104'&&
    viewName(c.name)==='lockyer creek forest hill fernvale road glenore grove view 2');
  const copy=cameras.find(c=>c.source==='seq'&&c.id==='seq:fetch_55'&&
    viewName(c.name)==='lockyer creek forest hill fernvale road glenore grove');
  if(bridge&&copy&&!mirrors.has(bridge)&&!mirrors.has(copy)&&Math.hypot((bridge.point[0]-copy.point[0])*Math.cos(bridge.point[1]*Math.PI/180),bridge.point[1]-copy.point[1])*111320<=150){
    // Prefer the Lockyer Valley-labelled bridge unless an existing original
    // has already matched the Somerset copy. Keep both as fallback URLs.
    // Do not merge two independently matched ArcGIS originals without evidence.
    if(!hidden.has(copy))pair(bridge,copy);
    else if(!hidden.has(bridge))pair(copy,bridge);
  }
  function attach(camera){return mirrors.has(camera)?{...camera,seqMirror:attach(mirrors.get(camera))}:camera;}
  return cameras.filter(c=>!hidden.has(c)).map(attach);
}
