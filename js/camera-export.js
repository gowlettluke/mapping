import {isSeqStill} from './seq-weather.js';
import {checkAbort} from './utils.js';
import {graphDimensions} from './graph-export.js';
import {renderWebMapPrintImage} from './wms.js';

// Carpentaria publishes extensionless JPEGs. Keep the feed's spelling and
// space encoding intact. No other API Gateway host, route or query is allowed.
const carpentariaStills=[
  'https://akcl5hth66.execute-api.ap-southeast-2.amazonaws.com/dev/latest/carpentaria?placeName=',
  'https://bgnve882ji.execute-api.ap-southeast-2.amazonaws.com/production/latest/Carpentaria?placeName='
];
export function isCarpentariaStill(raw){
  if(typeof raw!=='string')return false;
  const prefix=carpentariaStills.find(value=>raw.startsWith(value));
  if(!prefix)return false;
  const place=raw.slice(prefix.length);
  return place.length<=120&&/^[A-Za-z0-9][A-Za-z0-9_-]*(?:(?:[+]|%20)[A-Za-z0-9_-]+)*$/.test(place);
}

// Only these public still-image paths may go to the organisation print task.
// DisasterWatch site names can contain spaces. Do not decode path separators.
export function publicCameraImageType(raw){
  try{
    if(isSeqStill(raw)||isCarpentariaStill(raw))return 'image/jpeg';
    const url=new URL(raw);
    if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash)return null;
    // Sightmaster serves the latest still without a file extension.
    if(url.hostname==='portal.sightmaster.com.au'&&/^\/latest\/\d+$/.test(url.pathname))return 'image/jpeg';
    const traffic=url.hostname==='cameras.qldtraffic.qld.gov.au'&&/^\/(?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9_.-]+\.(?:jpe?g|png)$/i.test(url.pathname);
    const disasterWatch=url.hostname==='public.disasterwatch-iotp.com.au'&&
      url.pathname.startsWith('/prospectpublicimages/')&&
      /^\/\d+\/[a-z0-9](?:[a-z0-9_.()-]|%20)*\.(?:jpe?g|png)$/i.test(url.pathname.slice('/prospectpublicimages'.length));
    if(!traffic&&!disasterWatch)return null;
    return /\.png$/i.test(url.pathname)?'image/png':'image/jpeg';
  }catch{return null;}
}
export function cameraPrintMap(url,naturalWidth,naturalHeight){
  const contentType=publicCameraImageType(url);if(!contentType)throw new Error('Unsupported public camera image URL.');
  if(!Number.isInteger(naturalWidth)||!Number.isInteger(naturalHeight)||naturalWidth<32||naturalHeight<32||naturalWidth>10000||naturalHeight>10000)throw new Error('Camera image dimensions are unavailable.');
  const scale=Math.min(1,1000/naturalWidth,680/naturalHeight),width=Math.round(naturalWidth*scale),height=Math.round(naturalHeight*scale),dpi=600;
  const symbol={type:'esriPMS',url,contentType,width:width*72/dpi,height:height*72/dpi,angle:0,xoffset:0,yoffset:0};
  return {width,height,webMap:{mapOptions:{extent:{xmin:-width/height,ymin:-1,xmax:width/height,ymax:1,spatialReference:{wkid:3857}},spatialReference:{wkid:3857},background:{color:[255,255,255,255]}},
    operationalLayers:[{id:'public-camera-photo',opacity:1,visibility:true,featureCollection:{layers:[{layerDefinition:{name:'Public camera photograph',geometryType:'esriGeometryPoint',fields:[{name:'OBJECTID',type:'esriFieldTypeOID',alias:'OBJECTID'}],objectIdField:'OBJECTID',drawingInfo:{renderer:{type:'simple',symbol}}},featureSet:{geometryType:'esriGeometryPoint',spatialReference:{wkid:3857},features:[{geometry:{x:0,y:0,spatialReference:{wkid:3857}},attributes:{OBJECTID:1}}]}}]}}],baseMap:{baseMapLayers:[]},exportOptions:{outputSize:[width,height],dpi}}};
}
export async function renderCameraPrintImage({url,request,printTask,signal,dimensions=graphDimensions}){
  checkAbort(signal);if(!publicCameraImageType(url))throw new Error('Unsupported public camera image URL.');if(!printTask)throw new Error('No organisation image export service is available.');
  const size=await dimensions(url,signal);checkAbort(signal);
  const {webMap,width,height}=cameraPrintMap(url,...size),image=await renderWebMapPrintImage({request,printTask,webMap,width,height,signal});
  // Reject blank print output, but do not impose a brightness threshold on
  // night-time cameras or infer that an upstream placeholder is unavailable.
  const pixels=image.getContext('2d',{willReadFrequently:true}).getImageData(0,0,width,height).data;
  let first=null,varied=false,visible=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4;if(pixels[i+3]<32)continue;visible++;const rgb=[pixels[i],pixels[i+1],pixels[i+2]];if(!first)first=rgb;else if(Math.max(...rgb.map((v,j)=>Math.abs(v-first[j])))>3)varied=true;}
  if(visible<width*height/4||!varied)throw new Error('The image export did not contain a readable camera photograph.');
  checkAbort(signal);return image;
}
