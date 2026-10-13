import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
const root=resolve('dist');
async function walk(dir){let all=[];for(const f of await readdir(dir,{withFileTypes:true})){const path=resolve(dir,f.name);all.push(...(f.isDirectory()?await walk(path):[path]));}return all;}
const files=await walk(root),htmlFiles=files.filter(f=>f.endsWith('.html'));
const errors=[], titles=new Set(),descriptions=new Set();let schemas=0,links=0;
const skipFile=new Set(['/api/enquiry']);
for(const file of htmlFiles){
 const html=await readFile(file,'utf8'); const label=file.slice(root.length);
 const title=html.match(/<title>(.*?)<\/title>/s)?.[1]; const desc=html.match(/<meta\s+name="description"\s+content="([^"]*)"/i)?.[1];
 if(!title||titles.has(title))errors.push(label+': missing/duplicate title');else titles.add(title);
 if(!desc||descriptions.has(desc))errors.push(label+': missing/duplicate description');else descriptions.add(desc);
 if((html.match(/<h1(?:\s|>)/g)||[]).length!==1)errors.push(label+': expected one H1');
 if(!html.includes('lang="en-AU"'))errors.push(label+': language missing');
 if(!label.startsWith('/downloads/') && !/<link\s+rel="canonical"\s+href="https?:\/\//.test(html))errors.push(label+': canonical missing');
 const json=[...html.matchAll(/<script\s+type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs)];
 if(!json.length && !label.startsWith('/downloads/'))errors.push(label+': schema missing');
 for(const block of json){try {const value=JSON.parse(block[1]);if(value['@context']!=='https://schema.org'||!Array.isArray(value['@graph']))throw Error();schemas++;}catch{errors.push(label+': invalid schema');}}
 for(const match of html.matchAll(/(?:href|src|poster)="([^"]+)"/g)){
  const target=match[1];if(target.startsWith('http')||target.startsWith('mailto:')||target.startsWith('tel:')||target.startsWith('data:')||target==='#main')continue;
  const parsed=new URL(target,'https://check.invalid'+(label.endsWith('/index.html')?label.replace(/index.html$/,''):label));
  if(target.startsWith('#')){if(!html.includes(`id="${target.slice(1)}"`))errors.push(label+': missing anchor '+target);continue;}
  if(skipFile.has(parsed.pathname))continue;
  const path=resolve(root,'.'+parsed.pathname);let found=files.includes(path)||files.includes(resolve(path,'index.html'));
  if(!found)errors.push(label+': broken local link/asset '+target);else links++;
 }
 if(/href="#"/.test(html))errors.push(label+': placeholder link');
}
const result={htmlPages:htmlFiles.length,uniqueTitles:titles.size,uniqueDescriptions:descriptions.size,validSchemaBlocks:schemas,checkedLocalReferences:links,errors};
console.log(JSON.stringify(result,null,2));
await import('node:fs/promises').then(fs=>fs.writeFile('docs/site-verification.json',JSON.stringify(result,null,2)));
if(errors.length)process.exitCode=1;
