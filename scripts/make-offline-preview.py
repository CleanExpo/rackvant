"""Create a portable design review from the production output. Python stdlib only."""
import re,json,base64,mimetypes
from pathlib import Path
root=Path(__file__).resolve().parent.parent
out=root.parent/'RACKVANT-Website-Preview.html'
dist=root/'dist'
assets={}
def asset(url):
    if not url.startswith('/'): return url
    clean=url.split('?')[0]
    file=dist/clean.lstrip('/')
    if file.exists() and file.is_file():
        if clean not in assets:
            mime=mimetypes.guess_type(str(file))[0] or 'application/octet-stream'
            assets[clean]='data:'+mime+';base64,'+base64.b64encode(file.read_bytes()).decode()
        return assets[clean]
    return url
css='\n'.join(p.read_text() for p in (dist/'_astro').glob('*.css'))
def cssasset(m):
    url=m.group(1).strip('"\'')
    return 'url("'+asset(url)+'")'
css=re.sub(r'url\(([^)]+)\)',cssasset,css)
pages={}
for p in dist.rglob('index.html'):
    text=p.read_text()
    path='/'+str(p.parent.relative_to(dist)).replace('\\','/').strip('.')
    path=path.rstrip('/')+'/'
    main=re.search(r'<main\b.*?</main>',text,re.S).group()
    main=re.sub(r'<script\b.*?</script>','',main,flags=re.S)
    main=re.sub(r'<source\b[^>]*>',lambda m: '' if 'type="image/' in m.group() else m.group(),main) # retain native img / video fallback
    main=re.sub(r'\s+srcset="[^"]*"','',main)
    for url in re.findall(r'\bsrc="(/[^"]+)"',main): asset(url)
    pages[path]={'title':re.search(r'<title>(.*?)</title>',text,re.S).group(1),'main':main}
home=(dist/'index.html').read_text()
header=re.search(r'<a class="skip-link".*?</header>',home,re.S).group()
footer=re.search(r'<footer\b.*?</footer>',home,re.S).group()
worksheet=asset('/downloads/rackvant-site-preparation-checklist.html')
data=json.dumps({'pages':pages,'assets':assets,'worksheet':worksheet},ensure_ascii=False).replace('</','<\\/')
js=r'''
const D=JSON.parse(document.getElementById('preview-data').textContent);
const menu=document.querySelector('.menu-toggle'),nav=document.querySelector('#main-nav');
function closeMenu(){menu.setAttribute('aria-expanded','false');nav.classList.remove('is-open')}
menu.addEventListener('click',()=>{const open=menu.getAttribute('aria-expanded')!=='true';menu.setAttribute('aria-expanded',String(open));nav.classList.toggle('is-open',open)});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu()});
function render(){const path=location.hash.startsWith('#/')?location.hash.slice(1):'/';const p=D.pages[path]||D.pages['/'];document.querySelector('main').outerHTML=p.main;document.title=p.title+' — offline review';
 document.querySelectorAll('[src]').forEach(el=>{const src=el.getAttribute('src');if(D.assets[src])el.setAttribute('src',D.assets[src])});
 const form=document.querySelector('#enquiry-form');if(form)form.addEventListener('submit',e=>{e.preventDefault();if(!form.reportValidity())return;const v=Object.fromEntries(new FormData(form));const blob=new Blob(['RACKVANT — offline review brief\nNot submitted or booked.\n\n'+Object.entries(v).filter(([k])=>!['consent','website'].includes(k)).map(([k,val])=>k+': '+val).join('\n')],{type:'text/plain'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='rackvant-site-brief.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);document.querySelector('#form-status').textContent='Your site brief is ready to download. It has not been sent to RACKVANT.'});closeMenu();window.scrollTo(0,0)}
document.addEventListener('click',e=>{const a=e.target.closest('a');if(!a)return;const href=a.getAttribute('href');if(href=== '/downloads/rackvant-site-preparation-checklist.html'){e.preventDefault();const link=document.createElement('a');link.href=D.worksheet;link.download='rackvant-site-preparation-checklist.html';link.click()}else if(D.pages[href]){e.preventDefault();if(location.hash==='#'+href)render();else location.hash=href}});
window.addEventListener('hashchange',render);render();
'''
html='<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>RACKVANT — offline website review</title><style>'+css+'</style></head><body>'+header+'<main id="main"></main>'+footer+'<script id="preview-data" type="application/json">'+data+'</script><script>'+js+'</script></body></html>'
out.write_text(html)
print(str(out),out.stat().st_size)
