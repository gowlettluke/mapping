import {json,checkAbort} from './utils.js';
import {isBomGraphUrl} from './graph-export.js';

const stationKey=value=>/^\d{1,8}$/.test(String(value??''))&&Number(value)>0?String(Number(value)):null;
let cachedReference;

export function validateGaugeGraphLinks(data){
  if(data?.schemaVersion!==1||!Array.isArray(data.stations)||!data.stations.length||data.stations.length!==data.stationCount||!Number.isFinite(Date.parse(data.retrievedUtc)))throw new Error('BoM graph reference is unavailable.');
  const seen=new Set();
  for(const row of data.stations){
    const key=stationKey(row.id);
    if(!/^\d{6}$/.test(row.id)||!key||seen.has(key)||!isBomGraphUrl(row.graphUrl))throw new Error('Invalid BoM graph reference.');
    const graph=new URL(row.graphUrl),page=new URL(row.sourceUrl),match=/^\/fwo\/([A-Z]{3}\d{5})\/\1\.(\d{6})\.png$/.exec(graph.pathname);
    if(!match||stationKey(match[2])!==key||page.protocol!=='https:'||!['www.bom.gov.au','bom.gov.au'].includes(page.hostname)||page.username||page.password||page.port||page.search||page.hash||page.pathname!==graph.pathname.replace(/\.png$/,'.plt.shtml'))throw new Error('BoM station graph identity does not match.');
    seen.add(key);
  }
  return data;
}

export async function loadGaugeGraphLinks(signal){
  checkAbort(signal);if(cachedReference)return cachedReference;
  const url=new URL('../data/gauge-graph-links.json',import.meta.url);url.search=new URL(import.meta.url).search;
  const data=validateGaugeGraphLinks(await json(url.href,{signal,timeout:12000}));checkAbort(signal);cachedReference=data;return data;
}

export function addGaugeGraphLinks(gauges,reference){
  const data=validateGaugeGraphLinks(reference),byStation=new Map(data.stations.map(row=>[stationKey(row.id),row]));
  return gauges.map(gauge=>{
    if(gauge.graphUrl)return gauge;
    const source=byStation.get(stationKey(gauge.stationId));
    return source?{...gauge,graphUrl:source.graphUrl,sourceUrl:gauge.sourceUrl||source.sourceUrl,graphLinkSource:'BoM published station page',graphLinkReferenceDate:data.retrievedUtc}:gauge;
  });
}
