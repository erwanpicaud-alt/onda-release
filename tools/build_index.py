#!/usr/bin/env python3
"""Index des émissions Radio France (titre, chaîne, flux, vignette), relu chaque semaine."""
import re,sys,html,json,gzip,time,datetime,urllib.request,urllib.error
from concurrent.futures import ThreadPoolExecutor
UA={'User-Agent':'ONDA/index (lecteur radio personnel)'}
def req(u,method='GET'):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(u,headers=UA,method=method),timeout=40) as r:
                return r.status, r.read().decode('utf-8','replace')
        except urllib.error.HTTPError as e:
            if e.code in (429,500,502,503): time.sleep(3*(attempt+1)); continue
            return e.code,''
        except Exception: time.sleep(2)
    return 0,''
stations=['franceinter','franceculture','francemusique','fip','franceinfo','mouv']
year=datetime.date.today().year
months=[(y,m) for y in (year-1,year) for m in range(1,13)]
start=time.time(); read_mb=0
def slugs_of(st):
    global read_mb
    found=set()
    for y,m in months:
        for part in range(0,20):
            code,x=req(f'https://www.radiofrance.fr/{st}/sitemap-{y}-{m:02d}-{part}.xml')
            if '<loc>' not in x: break
            read_mb+=len(x)/1e6
            found|=set(re.findall(r'/'+st+r'/podcasts/([^/<]+)/[^<]+</loc>',x))
    return sorted(found)
def head_of(u):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(u,headers=UA),timeout=40) as r:
                return r.status, r.read(12000).decode('utf-8','replace')
        except urllib.error.HTTPError as e: return e.code,''
        except Exception: time.sleep(2)
    return 0,''
def listed(st):
    found=set()
    for u in [f'https://www.radiofrance.fr/{st}/liste-podcasts?p={p}' for p in range(1,13)]+[f'https://www.radiofrance.fr/{st}/podcasts']:
        code,h=req(u)
        new=set(re.findall(r'href="/'+st+r'/podcasts/([^"/?#]+)"',h))-found
        found|=new
        if not new and 'liste' in u: continue
    return {x for x in found if not x.startswith('serie-')}
def meta(h,prop):
    m=re.search(r'<meta property="'+prop+r'" content="([^"]*)"',h)
    return html.unescape(m.group(1)) if m else None
def show(args):
    st,slug=args
    code,h=req(f'https://www.radiofrance.fr/{st}/podcasts/{slug}')
    if code!=200: return (st,slug,'page %s'%code,None)
    f=re.search(r'https://radiofrance-podcast\.net/podcast09/podcast_[0-9a-f-]{36}\.xml',h)
    if not f: return (st,slug,'sans flux',None)
    c,head=head_of(f.group(0))
    if c!=200: return (st,slug,'flux %s'%c,None)
    m=re.search(r'<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?</title>',head,re.S)
    title=html.unescape(m.group(1)).strip() if m else slug.replace('-',' ')
    # Flux « vide » : un seul épisode qui renvoie vers l'appli Radio France.
    if len(head)<12000 and head.count('<item>')==1 and 'Retrouvez tous les' in head: return (st,slug,'vide',f.group(0))
    # Vignette du flux : celle de la page est parfois une image générique.
    img=re.search(r'<itunes:image href="([^"]+)"',head)
    img=re.sub(r'/\d+x\d+(\?.*)?$','/400x400?webp=false',html.unescape(img.group(1))) if img else meta(h,'og:image')
    return (st,slug,'ok',{'t':title,'c':st,'p':slug,'f':f.group(0),'i':img})
pairs=[]
for st in stations:
    a=set(slugs_of(st)); l=listed(st); s=sorted(a|l); print(st,len(a),'dans les archives,',len(l-a),'en plus par les listes',flush=True); pairs+=[(st,x) for x in s]
with ThreadPoolExecutor(6) as ex: results=list(ex.map(show,pairs))
ok={}
for r in results:
    if r[2]=='ok': ok.setdefault(r[3]['f'],r[3])
idx=sorted(ok.values(),key=lambda e:e['t'].lower())
vides=sorted({r[3] for r in results if r[2]=='vide'})
data=json.dumps({'v':1,'shows':idx,'vides':vides},ensure_ascii=False,separators=(',',':')).encode()
# Garde-fou : un index anormalement petit (site changé ou bloqué) ne remplace pas le précédent.
if len(idx)<500:
    print('bilan',[r[2] for r in results][:20]); sys.exit(f'Index trop petit ({len(idx)} émissions) : fichier non remplacé')
open('index-radiofrance.json','wb').write(data)
import collections
print('bilan',collections.Counter(r[2] for r in results))
print('dans le fichier',len(idx),'| Ko',round(len(data)/1024),'| Ko compressé',round(len(gzip.compress(data))/1024),'| archives lues Mo',round(read_mb),'| minutes',round((time.time()-start)/60,1))
