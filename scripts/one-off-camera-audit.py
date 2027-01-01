import concurrent.futures as cf
import io, json, math, pathlib, re, urllib.request
from PIL import Image, ImageDraw, ImageOps
import numpy as np

out=pathlib.Path('camera-audit-output')
out.mkdir(exist_ok=True)
def get(url):
    req=urllib.request.Request(url,headers={'User-Agent':'MappingCameraAudit/1.0','Accept':'*/*'})
    with urllib.request.urlopen(req,timeout=20) as r:
        return r.read(12_000_000)

rows=[dict(id='seq:'+v['id'],name=v['label'],point=v['point'],url=v['url'],owner=v['credit']) for v in json.loads(pathlib.Path('data/seq-weather-cameras.json').read_text())['views']]
try:
    url=re.search(r'trafficCameras:"([^"]+)"',pathlib.Path('config.js').read_text()).group(1)
    payload=json.loads(get(url))
    raw=payload if isinstance(payload,list) else payload.get('features',payload.get('webcams',payload.get('data',[])))
    for i,f in enumerate(raw):
        p=f.get('properties',f)
        aliases={re.sub(r'[^a-z0-9]','',k.lower()):v for k,v in p.items()}
        point=(f.get('geometry') or {}).get('coordinates') or [p.get('longitude',p.get('lon',p.get('lng',(p.get('location') or {}).get('longitude')))),p.get('latitude',p.get('lat',(p.get('location') or {}).get('latitude')))]
        images=sorted([(k,v) for k,v in aliases.items() if re.fullmatch(r'imageurl[1-9]?',k) and isinstance(v,str) and v.startswith(('http://','https://'))])
        if not images:
            candidate=(p.get('image') or {}).get('url') if isinstance(p.get('image'),dict) else None
            candidate=candidate or next((aliases[k] for k in ['stillimageurl','cameraurl','webcamurl','photourl','url'] if aliases.get(k)),None)
            images=[('image',candidate)] if isinstance(candidate,str) and candidate.startswith(('https://','http://')) else []
        name=next((p[k] for k in ['Location_Name','location_name','description','name','title'] if p.get(k)),aliases.get('cameraname',aliases.get('sitename',aliases.get('locationname','Camera '+str(i+1)))))
        bid=f.get('id',p.get('camera_id',p.get('id',p.get('objectid',i))))
        for k,v in images:
            rows.append(dict(id='tmr:'+str(bid)+(':'+k if len(images)>1 else ''),name=name,point=list(map(float,point[:2])),url=v,owner='TMR'))
except Exception as e:
    print('TMR catalogue failed:',type(e).__name__,str(e)[:150])

def load(r):
    try:
        im=Image.open(io.BytesIO(get(r['url']))).convert('RGB')
        im.thumbnail((640,480))
        arr=np.asarray(im.resize((48,36),Image.Resampling.LANCZOS)).astype('float32')
        return im,arr,None
    except Exception as e:
        return None,None,type(e).__name__+': '+str(e)[:140]
with cf.ThreadPoolExecutor(max_workers=8) as pool:
    loaded=list(pool.map(load,rows))
for i,r in enumerate(rows):
    r['index']=i
    r['error']=loaded[i][2]
    if loaded[i][0]: r['size']=loaded[i][0].size
def dist(a,b):
    return math.hypot((a[0]-b[0])*math.cos(math.radians((a[1]+b[1])/2)),a[1]-b[1])*111320
pairs=[]
for i,a in enumerate(rows):
    x=loaded[i][1]
    if x is None: continue
    for j in range(i+1,len(rows)):
        y=loaded[j][1]
        if y is None: continue
        d=dist(a['point'],rows[j]['point'])
        mae=float(np.mean(abs(x-y)))
        gx=np.mean(x,axis=2); gy=np.mean(y,axis=2)
        sx=float(gx.std()); sy=float(gy.std())
        corr=float(np.mean((gx-gx.mean())*(gy-gy.mean()))/max(sx*sy,1e-6))
        if d<=250 or (sx>15 and sy>15 and (mae<=18 or corr>=.95)):
            pairs.append(dict(a=i,b=j,metres=round(d),mae=round(mae,2),corr=round(corr,3)))
pairs.sort(key=lambda p:(p['metres']>250,-p['corr'],p['mae']))
def card(sheet,idx,x,y,w=238,h=155):
    r=rows[idx]; im=loaded[idx][0]
    if im:
        pic=ImageOps.contain(im,(w-6,h-32))
        sheet.paste(pic,(x+(w-pic.width)//2,y+(h-32-pic.height)//2))
    draw=ImageDraw.Draw(sheet)
    draw.text((x+3,y+h-31),f"{idx} {r['id']}",fill='black')
    name=str(r['name']).encode('ascii','replace').decode()
    draw.text((x+3,y+h-17),name[:38],fill='black')
    if not im: draw.text((x+6,y+20),'Unavailable',fill='red')
    draw.rectangle((x,y,x+w-1,y+h-1),outline='#aaaaaa')
for n,start in enumerate(range(0,len(rows),24)):
    sheet=Image.new('RGB',(4*238,6*155),'white')
    for k,idx in enumerate(range(start,min(start+24,len(rows)))):
        card(sheet,idx,k%4*238,k//4*155)
    sheet.save(out/f'all-{n:02}.jpg',quality=85)
for n,start in enumerate(range(0,len(pairs),12)):
    sheet=Image.new('RGB',(4*238,6*177),'white')
    draw=ImageDraw.Draw(sheet)
    for k,p in enumerate(pairs[start:start+12]):
        x=k%2*476;y=k//2*177
        card(sheet,p['a'],x,y);card(sheet,p['b'],x+238,y)
        draw.text((x+4,y+157),f"{p['metres']} m; MAE {p['mae']}; corr {p['corr']}",fill='black')
    sheet.save(out/f'pairs-{n:02}.jpg',quality=85)
# Public camera snapshots are temporary workflow artifacts, not source-controlled.
for r in rows: r.pop('url',None)
(out/'audit.json').write_text(json.dumps(dict(rows=rows,pairs=pairs),indent=2))
print('AUDIT SUMMARY',json.dumps(dict(total=len(rows),success=sum(x[0] is not None for x in loaded),failed=sum(x[0] is None for x in loaded),pairs=len(pairs),seq=sum(r['id'].startswith('seq:') for r in rows),tmr=sum(r['id'].startswith('tmr:') for r in rows))))
