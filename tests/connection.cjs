// Run from the parent of Sarmaye-APP, Sarafi-APP and Amlak-APP with Playwright installed.
// node Sarmaye-APP/tests/connection.cjs. Local code only, synthetic credentials and a mock Contents API.
const {chromium}=require('playwright'),fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME||undefined});
 try{
 const cases=['Amlakpin','Sarafipin','Amlak','Sarafi','Amlakfb','Amlakempty','Amlakreject','Sarafireject','Amlakpublic'];
 for(const arg of cases){
 const app=arg.startsWith('Amlak')?'Amlak':'Sarafi',realty=app==='Amlak',firebase=arg.endsWith('fb'),reject=arg.endsWith('reject');
 const seed={name:'srm_gh_cfg',value:JSON.stringify({owner:'mock',repo:'private',token:'test-private',pass:'no-sharing'})};
 const ctx=await browser.newContext({storageState:{cookies:[],origins:[{origin:firebase?'https://finational-managment.web.app':'https://ahmadr59-ops.github.io',localStorage:arg.endsWith('empty')?[]:[seed]}]},viewport:{width:390,height:844},timezoneId:'Asia/Tehran',locale:'fa-IR',hasTouch:true,isMobile:true,serviceWorkers:'block'});
 const errors=[],requests=[],db=new Map();let writes=0,confirmed=0;
 const gh='https://ahmadr59-ops.github.io/',main=firebase?'https://finational-managment.web.app/':gh+'Sarmaye-APP/',origin=firebase?'https://amlak-ahmadr59.web.app/':gh+app+'-APP/';
 ctx.on('page',p=>{
   p.on('pageerror',e=>{errors.push(e.message);console.log('page error',e.message)});
   p.on('dialog',async d=>{if(d.message().includes('تبادل خودکار')){confirmed++;if(reject)return d.dismiss();}await d.accept();});
   p.setDefaultTimeout(6000);
 });
 await ctx.route('**/*',async r=>{
  const req=r.request(),u=req.url(),url=new URL(u);
  if(u.startsWith(origin)||u.startsWith(main)){
   const base=u.startsWith(main)?main:origin;
   const file=url.pathname.slice(new URL(base).pathname.length)||'index.html';
   const f=path.resolve(fs.existsSync(app+'-APP')?(base===main?'Sarmaye-APP':app+'-APP'):(base===main?'Sarmaye':app),file);
   if(!file.includes('..')&&fs.existsSync(f)&&fs.statSync(f).isFile())return r.fulfill({path:f});
  }
  if(!u.startsWith('https://api.github.com/repos/mock/private'))return r.abort();
  requests.push([req.method(),u]);
  if(u.endsWith('/mock/private'))return r.fulfill({json:{private:arg!=='Amlakpublic',full_name:'mock/private'}});
  if(!u.includes('/contents/amlak-cost-v2-')&&!u.includes('/contents/sarafi-')&&!u.includes('/contents/fx1-'))return r.fulfill({status:404,json:{}});
  const old=db.get(url.pathname);
  if(req.method()==='PUT'){
    const b=req.postDataJSON();
    if(b.sha!==old?.sha)return r.fulfill({status:409,json:{}});
    const packet=Buffer.from(b.content,'base64').toString();
    assert.ok(!packet.includes('test-private')&&!packet.includes('no-sharing'));
    const entry={type:'file',encoding:'base64',content:b.content,sha:(++writes).toString(16).padStart(40,'0')};
    db.set(url.pathname,entry);
    return r.fulfill({json:{content:{sha:entry.sha}}});
  }
  return r.fulfill(old?{json:old}:{status:404,json:{}});
 });
 if(arg.endsWith('pin')){
   const setup=await ctx.newPage();await setup.goto(main);
   await setup.waitForFunction("appStarted");
   await setup.evaluate("document.getElementById('sec-pin1').value=document.getElementById('sec-pin2').value='3257';enablePinLock()");
   assert.ok(await setup.evaluate("!!ghRawCfg().enc"));await setup.close();
 }
 const peer=await ctx.newPage();await peer.goto(origin);await peer.waitForFunction(()=>!!document.getElementById('hdate').textContent);
 if(!realty)await peer.evaluate(async()=>{ST.started=true;ST.openings=[{cur:'USD',bals:{me:100},cost:1000000,date:today()}];await sv();});
 await peer.evaluate(()=>openConnections());
 const sw=peer.locator('#sheet [role=switch]').first();
 const [hub]=await Promise.all([ctx.waitForEvent('page'),sw.click()]);
 const opened=realty?"Suite.current()?.read && Suite.current()?.sent":"!!FxChannel.active(CostLink.destination())";
 try{
 await hub.waitForLoadState();
 if(arg.endsWith('pin')){
   await hub.waitForSelector('#lockpin');
   assert.equal(confirmed,0);
   await hub.fill('#lockpin','3257');await hub.evaluate("submitLockPin()");
 }
 if(arg.endsWith('empty')){
   await hub.fill('#connect-repo','mock/private');await hub.fill('#connect-token','test-private');
   await hub.locator('#bridge-config button').first().click();
 }
 if(reject||arg==='Amlakpublic'){
   await peer.waitForFunction("document.querySelector('#link-setup')?.textContent.includes('کامل نشد')");assert.equal(confirmed,1);assert.equal(await peer.evaluate('ghOn()'),false);assert.equal(writes,0);
   console.log('PASS',arg);await ctx.close();continue;
 }
 await hub.waitForFunction(opened,null,{timeout:6500});
 await peer.waitForFunction(realty?"Suite.current()?.read && !Suite.busy()":"!!fxBase?.checked&&!fxRunning",null,{timeout:7000});
 await peer.waitForTimeout(400);
 assert.equal(confirmed,1);
 assert.equal(await peer.evaluate('ghCfg().pass'),"");
 assert.ok(!hub.url().includes('test-private')&&!hub.url().includes('no-sharing'));
 assert.equal(await peer.evaluate("document.documentElement.scrollWidth<=innerWidth"),true);
 assert.equal(await peer.evaluate('document.body.innerHTML.includes("test-private")'),false);
 const sel=realty?'#book-connect':'#fx-connect';
 await hub.waitForSelector(sel);
 if(!realty)await hub.waitForFunction('!fxReading&&!sarafiFlushing');
 if(process.env.SHOTS)await peer.screenshot({path:'./'+arg+'.png'});if(process.env.SHOTS)await hub.screenshot({path:'./hub'+arg+'.png'});
 await sw.click();
 assert.ok(await peer.evaluate(realty?'Suite.stopped()':'fxStopped()'));
 await hub.locator(sel+' [role=switch]').click();
 assert.ok(await hub.evaluate(realty?'Suite.stopped()':'fxStopped()'));
 const n=writes,reads=requests.length;
 assert.equal(await peer.evaluate("document.querySelector('#sheet [role=switch]').getAttribute('aria-checked')"),'false');
 await peer.evaluate(realty?'Suite.sync(true)':'syncFx(true)');
 await hub.evaluate(realty?'Suite.sync(true)':'sarafiSync()');
 assert.equal(n,writes);assert.equal(requests.length,reads);
 assert.ok(await peer.evaluate(realty?'Suite.current()?.read':'FxChannel.registered()'));
 await sw.click();
 await hub.locator(sel+' [role=switch]').click();
 await peer.waitForTimeout(650);
 assert.ok(!await hub.evaluate(realty?'Suite.stopped()':'fxStopped()'));
 assert.ok(!await peer.evaluate(realty?'Suite.stopped()':'fxStopped()'));
 assert.equal(requests.some(([m,url])=>m==='PUT'&&url.includes('backup')),false);
 if(!arg.endsWith('empty')){
   await hub.evaluate("toggleAutoBackup()");
   assert.equal(await hub.evaluate("automaticBackupPaused()"),true);
   assert.ok(await hub.evaluate(realty?'Suite.current()&&!Suite.stopped()':"!!FxChannel.active(CostLink.destination())&&!fxStopped()"));
   assert.ok(!await hub.evaluate("ghBackup(true)"));
 }
 if(!realty&&!arg.endsWith('pin')){
   const ref=await peer.evaluate("FxChannel.active(ghDest(ghCfg()))");
   await hub.close();await peer.reload();await peer.waitForSelector('.hero');
   await peer.evaluate('openConnections()');
   assert.ok(!await peer.evaluate('ghOn()'));
   const [renewal]=await Promise.all([ctx.waitForEvent('page'),sw.click()]);
   await peer.waitForFunction("ghOn()&&bridgeOn()",null,{timeout:6400});
   assert.equal(await peer.evaluate("FxChannel.active(ghDest(ghCfg()))"),ref);
   assert.equal(confirmed,2);
 }
 assert.deepEqual(errors,[]);
 console.log('PASS',arg,'approval, exchange, pause/resume, independent backup',writes);
 }catch(e){
 console.log('FAIL',arg,confirmed,writes,requests.slice(-7).map(([m,u])=>m+' '+u.split('/').pop().slice(0,19)));
 console.log((await peer.locator('#sheet').innerText()).slice(0,390));
 if(!hub.isClosed())console.log(await hub.evaluate(()=>[location.href,!!localStorage.getItem(GH_KEY),appStarted,__appLocked,!!ghOn(),document.hidden,!!window.opener,document.getElementById('bridge-body')?.innerText?.slice(0,310),document.getElementById('toast')?.innerText]));
 console.log(e.message);process.exitCode=1;
 }
 await ctx.close();
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
