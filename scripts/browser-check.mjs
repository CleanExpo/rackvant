import { chromium } from 'playwright';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const axePath=require.resolve('axe-core/axe.min.js');
const content=JSON.parse(await readFile('src/data/pages.json','utf8'));
const base=process.env.TEST_BASE_URL || 'http://127.0.0.1:4321';
const browser=await chromium.launch({headless:true,...(process.env.TEST_BROWSER_PROXY?{proxy:{server:process.env.TEST_BROWSER_PROXY}}:{}),...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{}),args:['--no-sandbox','--disable-dev-shm-usage',...(process.env.BROWSER_EXECUTABLE?['--single-process','--no-zygote','--in-process-gpu','--use-gl=angle','--use-angle=swiftshader']:[])]});
await mkdir('test-results',{recursive:true});
const results={pages:[],responsive:[],flows:[],errors:[],accessibility:[]};
try {
 const page=await browser.newPage({...(process.env.TEST_BROWSER_PROXY?{ignoreHTTPSErrors:true}:{}),viewport:{width:1440,height:1000}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 for(const path of ['/','/platform-demo/',...content.map(p=>p.path)]){
  const response=await page.goto(base+path,{waitUntil:'networkidle'});
  assert.equal(response.status(),200,path);
  const state=await page.evaluate(()=>({h1:document.querySelectorAll('h1').length,overflow:document.documentElement.scrollWidth>innerWidth+1,brokenImages:[...document.images].filter(i=>i.complete && !i.naturalWidth).length,robots:document.querySelector('meta[name=robots]')?.getAttribute('content')}));
  assert.equal(state.h1,1,path);assert.equal(state.overflow,false,path);assert.equal(state.brokenImages,0,path);assert.match(state.robots,/noindex/);
  await page.addScriptTag({path:axePath});
  const axe=await page.evaluate(async()=>await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}));
  if(axe.violations.length)results.accessibility.push({path,violations:axe.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>n.target)}))});
  results.pages.push({path,status:200,...state});
 }
 for(const [name,width,height] of [['desktop',1440,1000],['tablet',768,1024],['mobile',390,844],['small-mobile',360,800]]){
  await page.setViewportSize({width,height});await page.goto(base+'/',{waitUntil:'networkidle'});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,name);
  await page.evaluate(async()=>{for(let y=0;y<document.body.scrollHeight;y+=700){window.scrollTo(0,y);await new Promise(r=>setTimeout(r,60))}window.scrollTo(0,0)});await page.waitForTimeout(200);
  if(name==='desktop'||name==='mobile')await page.screenshot({path:`test-results/home-${name}.png`,fullPage:true});
  results.responsive.push({name,width,overflow:false});
 }
 await page.setViewportSize({width:390,height:844});await page.goto(base+'/',{waitUntil:'networkidle'});
 await page.getByRole('button',{name:'Menu',exact:true}).click();assert.equal(await page.getByRole('button',{name:'Menu',exact:true}).getAttribute('aria-expanded'),'true');await page.keyboard.press('Escape');assert.equal(await page.getByRole('button',{name:'Menu',exact:true}).getAttribute('aria-expanded'),'false');results.flows.push('Mobile menu opens and Escape closes it');
 await page.goto(base+'/request-quote/',{waitUntil:'networkidle'});
 for(const [id,value] of [['name','Mario test'],['email','test@example.invalid'],['company','Test Warehouse'],['location','Ipswich QLD 4305'],['message','Please scope this test warehouse inspection.']])await page.locator('#'+id).fill(value);
 await page.locator('#service').selectOption('Racking inspection');await page.locator('input[name=consent]').check();
 const downloadEvent=page.waitForEvent('download');await page.getByRole('button',{name:/Download my site brief/}).click();const download=await downloadEvent;assert.equal(download.suggestedFilename(),'rackvant-site-brief.txt');assert.match(await page.locator('#form-status').innerText(),/not been sent/);results.flows.push('Pre-launch enquiry creates a local brief and states it was not sent');
 await page.screenshot({path:'test-results/enquiry-mobile.png',fullPage:true});
 await page.goto(base+'/about/',{waitUntil:'networkidle'});await page.locator('video').evaluate(async video=>{video.load();await new Promise((resolve,reject)=>{video.addEventListener('loadedmetadata',resolve,{once:true});video.addEventListener('error',reject,{once:true});});});
 const duration=await page.locator('video').evaluate(video=>video.duration);assert.ok(Math.abs(duration-32.301)<0.2);assert.equal(await page.locator('video').getAttribute('autoplay'),null);await page.getByText('Read the film transcript and visual description',{exact:true}).click();assert.equal(await page.locator('.transcript').getAttribute('open'),'');results.flows.push('Brand film metadata loads, autoplay is absent and transcript expands');
 await page.goto(base+'/',{waitUntil:'networkidle'});
 for(const video of await page.locator('video').all()){
  await video.evaluate(async element=>{element.muted=true;await element.play();});
  await page.waitForTimeout(700);
  const playback=await video.evaluate(element=>({time:element.currentTime,error:element.error?.message||null}));
  assert.ok(playback.time>0.2,'Video advances during playback');assert.equal(playback.error,null);
  await video.evaluate(element=>element.pause());
 }
 results.flows.push('Both homepage films play and advance without media errors');
 await page.goto(base+'/platform-demo/',{waitUntil:'networkidle'});
 await page.locator('#demo-site').selectOption('NZ-WKO-01');assert.equal(await page.locator('#demo-count').innerText(),'1');assert.match(await page.locator('#demo-detail').innerText(),/New Zealand/);
 await page.getByRole('button',{name:'Simulate evidence submission',exact:true}).click();assert.equal(await page.locator('#demo-review').innerText(),'1');assert.equal(await page.locator('#demo-closed').innerText(),'0');
 await page.getByRole('button',{name:'Simulate reviewer acceptance',exact:true}).click();assert.equal(await page.locator('#demo-closed').innerText(),'1');assert.match(await page.locator('#demo-detail').innerText(),/Fictional authorised reviewer acceptance/);
 const sampleDownload=page.waitForEvent('download');await page.getByRole('button',{name:'Download sample record',exact:true}).click();assert.equal((await sampleDownload).suggestedFilename(),'rackvant-SAMPLE-records.json');
 await page.reload({waitUntil:'networkidle'});assert.equal(await page.locator('#demo-count').innerText(),'4');assert.equal(await page.locator('#demo-open').innerText(),'2');
 for(const width of [1440,768,390,360]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'Demo width '+width);}
 await page.screenshot({path:'test-results/demo-mobile.png',fullPage:true});results.flows.push('AU/NZ sample filtering, evidence awaiting verification, reviewed closure, sample export and reload reset pass');
 await page.goto(base+'/guides/as-4084/',{waitUntil:'networkidle'});await page.screenshot({path:'test-results/pillar-mobile.png',fullPage:true});
 const notFound=await page.goto(base+'/this-page-does-not-exist/');assert.equal(notFound.status(),404);results.flows.push('Unknown URL returns the designed 404 with HTTP 404');
 const blocked=await page.request.post(base+'/api/enquiry',{headers:{Origin:base},data:{}});assert.equal(blocked.status(),503);results.flows.push('Unconfigured live enquiry endpoint returns 503, not success');
 results.errors=errors;
 if(errors.length||results.accessibility.length)process.exitCode=1;
} catch(error){results.errors.push(error.stack||String(error));process.exitCode=1;} finally {await browser.close();await writeFile('docs/browser-verification.json',JSON.stringify(results,null,2));console.log(JSON.stringify({pages:results.pages.length,responsive:results.responsive,flows:results.flows,accessibility:results.accessibility,errors:results.errors},null,2));}
