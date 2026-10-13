import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { Readable } from 'node:stream';
import enquiry from '../api/enquiry.js';
const root = resolve('dist');
const types = { '.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.avif':'image/avif','.mp4':'video/mp4','.mp3':'audio/mpeg','.woff2':'font/woff2','.vtt':'text/vtt','.xml':'application/xml','.txt':'text/plain' };
const port = Number(process.env.PORT || 4321);
const server = createServer(async (req,res) => {
  try {
    const url = new URL(req.url,'http://127.0.0.1:'+port);
    if (url.pathname === '/api/enquiry' || url.pathname === '/api/enquiry/') {
      const request = new Request(url,{method:req.method,headers:req.headers,...(req.method !== 'GET' && req.method !== 'HEAD' ? {body:Readable.toWeb(req),duplex:'half'} : {})});
      const reply = await enquiry.fetch(request); res.writeHead(reply.status,Object.fromEntries(reply.headers)); res.end(Buffer.from(await reply.arrayBuffer())); return;
    }
    let file = resolve(root,'.'+decodeURIComponent(url.pathname));
    if (file !== root && !file.startsWith(root+'/')) { res.writeHead(403); res.end(); return; }
    let status=200;
    try { const info=await stat(file); if(info.isDirectory()) file=resolve(file,'index.html'); } catch { file=resolve(root,'404.html'); status=404; }
    const bytes = await readFile(file);res.writeHead(status,{'Content-Type':types[extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff'});res.end(req.method==='HEAD'?undefined:bytes);
  } catch {res.writeHead(500);res.end('Unable to serve this request.');}
});
server.listen(port,'127.0.0.1',()=>console.log(`RACKVANT production preview at http://127.0.0.1:${port}`));
