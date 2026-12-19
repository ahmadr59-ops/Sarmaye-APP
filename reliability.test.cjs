const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const {JSDOM}=require('jsdom');
const {IDBFactory}=require('fake-indexeddb');
const html=fs.readFileSync(__dirname+'/index.html','utf8');
const code=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).join('\n;\n').replace(/\ninit\(\);\s*$/,'\n');
const copy=x=>JSON.parse(JSON.stringify(x));
function fixture(factory=new IDBFactory(),storage=new Map()){
  const dom=new JSDOM(html,{url:'https://example.test/Sarmaye-APP/',runScripts:'outside-only'});
  const w=dom.window,ctx=dom.getInternalVMContext();
  w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};
  w.setTimeout=()=>0;w.setInterval=()=>0;w.clearTimeout=()=>{};
  w.indexedDB=factory;w.structuredClone=structuredClone;
  Object.defineProperty(w,'crypto',{value:webcrypto});
  Object.defineProperty(w,'localStorage',{value:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)}});
  w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder;w.File=File;w.Blob=Blob;
  w.URL.createObjectURL=()=> 'blob:test';w.URL.revokeObjectURL=()=>{};
  w.confirm=()=>true;w.prompt=()=>null;w.alert=()=>{};
  w.fetch=async()=>{throw Error('Unexpected network request in isolated test');};
  vm.runInContext(code,ctx);
  const run=src=>vm.runInContext(src,ctx);
  return {w,run,storage,async boot(){await run('openDB()');await run('loadState()');},close(){run('if(db)db.close()');w.close();}};
}
function setup(t,factory,storage){const f=fixture(factory,storage);t.after(()=>{f.close();for(const key of Object.keys(f))delete f[key];});return f;}

test('IndexedDB acknowledges transaction completion, not the put request',async t=>{
  const f=setup(t);await f.boot();
  await f.run(`(async()=>{await dbSet('probe',{ok:true});})()`);
  assert.equal((await f.run(`dbGet('probe')`)).ok,true);
  let tx;
  f.w.__fakeDb={transaction:()=>{tx={objectStore:()=>({put:()=>({})})};return tx;}};
  f.run('db=__fakeDb');
  let settled=false;const p=f.run(`dbSet('probe',{})`).then(()=>{settled=true;},()=>{settled=true;});
  await Promise.resolve();assert.equal(settled,false);
  tx.onabort();await p;assert.equal(settled,true);
  f.run('db=null');
});

test('fallback newer than IndexedDB survives reopening and then returns to IndexedDB',async t=>{
  const factory=new IDBFactory(),storage=new Map();const a=setup(t,factory,storage);await a.boot();
  await a.run(`ST.appName='OLD';sv()`);
  a.run(`dbWriteState=async()=>{throw Error('disk unavailable')};ST.appName='NEW'`);await a.run('sv()');
  assert.equal(JSON.parse(storage.get('srmy1')).appName,'NEW');
  const b=setup(t,factory,storage);await b.boot();assert.equal(b.run('ST.appName'),'NEW');
  await b.run(`ST.appName='RECOVERED';sv()`);
  const c=setup(t,factory,storage);await c.boot();assert.equal(c.run('ST.appName'),'RECOVERED');
});

test('storage quota failure is visible and rejects save',async t=>{
  const f=setup(t);await f.boot();
  f.run(`dbWriteState=async()=>{throw Error('disk')};localStorage.setItem=()=>{throw Error('quota')}`);
  await assert.rejects(f.run('sv()'));
  assert.equal(f.run('storageHealthy'),false);
  assert.ok(f.w.document.getElementById('storage-error').textContent.includes('خروجی نجات'));
});

test('stale tab cannot overwrite a newer revision, including simultaneous writers',async t=>{
  const factory=new IDBFactory(),storage=new Map(),a=setup(t,factory,storage),b=setup(t,factory,storage);
  await a.boot();await b.boot();
  const outcomes=await Promise.allSettled([a.run(`ST.appName='A';sv()`),b.run(`ST.appName='B';sv()`)]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  const rejected=outcomes.find(x=>x.status==='rejected');assert.equal(rejected.reason.code,'STORAGE_CONFLICT');
  const saved=await a.run(`dbGet('state')`);assert.ok(['A','B'].includes(saved.appName));
});

test('missing IndexedDB can reopen a valid local fallback; corrupt data never becomes empty state',async t=>{
  const f=setup(t);await f.boot();const good=copy(f.run('ST'));
  const storage=new Map([['srmy1',JSON.stringify(good)]]);const g=setup(t,undefined,storage);
  g.run(`dbGet=async()=>{throw Error('no IDB')}`);await g.run('loadState()');assert.equal(g.run('ST.schemaVersion'),2);
  storage.set('srmy1','bad json');await assert.rejects(g.run('loadState()'));
});

test('valuation preserves past months, including migration and repeated same-day updates',async t=>{
  const f=setup(t);await f.boot();
  f.run(`today=()=>({y:1405,m:4,d:10});ST.accounts=[{id:'inv',bank:'بورس',initBalance:0}];ST.tx=[
    {id:'o',tp:'income',a:100,accId:'inv',isOpening:true,nature:'opening',y:1405,m:0,day:1},
    {id:'r',tp:'income',a:20,accId:'inv',nature:'revaluation',y:1405,m:1,day:1}];valAcc='inv';document.getElementById('valm-v').value='150'`);
  await f.run('saveVal()');assert.equal(f.run('assetsAt(1,1405)'),120);assert.equal(f.run(`calcAccBalance('inv')`),150);
  f.run(`document.getElementById('valm-v').value='140'`);await f.run('saveVal()');
  assert.equal(f.run(`calcAccBalance('inv')`),140);assert.equal(f.run('assetsAt(1,1405)'),120);
  f.run('delete ST.valV1;delete ST.revalV2;ST=migrateState(ST)');assert.equal(f.run('assetsAt(1,1405)'),120);
});

test('linked deposit cannot become ordinary income and date edit stays linked',async t=>{
  const f=setup(t);await f.boot();
  f.run(`ST.accounts=[{id:'a',bank:'x',initBalance:0}];ST.tx=[{id:'d',tp:'income',cat:'deposit',a:100,nature:'deposit',depositRole:'received',contractId:'c',accId:'a',day:1,m:0,y:1405}];ST.rentalContracts=[{id:'c',deposit:100,periods:[{sy:1405,sm:0,sd:1,dur:12,rent:10}],depositTxIds:{received:'d'}}];etx='d';txtp='income'`);
  await f.run(`finishSaveTx(100,'s1','x',1,0,1405,'a')`);assert.equal(f.run('depositLiability()'),100);assert.equal(f.run('netWorth()'),0);
  await f.run(`finishSaveTx(100,'deposit','x',2,0,1405,'a')`);
  assert.equal(f.run('ST.rentalContracts[0].depositReceivedDate.d'),2);
});

for(const kind of ['Sarafi'])test(`${kind} outbox retains new items during upload and retries idempotently`,async t=>{
  const f=setup(t);await f.boot();const field=kind==='Amlak'?'amlakOutbox':'sarafiOutbox';
  f.run(`ghOn=()=>true;ghSchedule=()=>{};ST.${field}=[{id:'first',a:1,date:{y:1405,m:0,d:1}}]`);await f.run('sv()');
  let release;const uploaded=[];
  f.w.__upload=mut=>{const d={items:{}};mut(d);uploaded.push(copy(d));return new Promise(r=>release=r);};
  f.run('ghInboxUpdate=__upload');const task=f.run(`flush${kind}Outbox()`);
  await new Promise(r=>setImmediate(r));
  f.run(`ST.${field}.push({id:'second',a:2})`);await f.run('sv()');
  assert.equal(await f.run(`flush${kind}Outbox()`),0);
  release(true);assert.equal(await task,1);
  assert.deepEqual(Object.keys(uploaded[0].items),['first']);assert.deepEqual(copy(f.run(`ST.${field}.map(x=>x.id)`)),['second']);
  f.w.__fail=async()=>{throw Error('offline')};f.run('ghInboxUpdate=__fail');assert.equal(await f.run(`flush${kind}Outbox()`),0);
  assert.equal(f.run(`ST.${field}.length`),1);
});
test('Unpaired rent stays queued and never uses a plaintext inbox',async t=>{
  const f=setup(t);await f.boot();
  f.run("ghOn=()=>true;ST.amlakOutbox=[{id:'first',a:1}];ghFetch=()=>{throw Error('forbidden')};ghInboxUpdate=ghFetch");
  assert.equal(await f.run('flushAmlakOutbox()'),0);assert.equal(f.run('ST.amlakOutbox.length'),1);
});
test('HTML-like contract and deposit descriptions are rendered as text in Amlak deposit comparison',async t=>{
  const f=setup(t);await f.boot();
  f.run(`ST.accounts=[{id:'a',bank:'x',initBalance:0}];ST.amlakDep={at:1,total:100,list:[{n:'<img src=x onerror=alert(1)>',dep:100}]};ST.tx=[{id:'d1',tp:'income',cat:'deposit',a:100,nature:'deposit',depositRole:'received',dsc:'<script>alert(1)</script>',accId:'a',day:1,m:0,y:1405}];openDepCompare()`);
  const body=f.w.document.getElementById('depm-body');
  assert.equal(body.querySelector('img'),null);assert.equal(body.querySelector('script'),null);
  assert.ok(body.textContent.includes('<img'));assert.ok(body.textContent.includes('<script>'));
});

test('cancelled share and unconfirmed download do not update backup time',async t=>{
  const f=setup(t);await f.boot();f.w.navigator.canShare=()=>true;
  f.w.navigator.share=async()=>{throw new f.w.DOMException('cancel','AbortError');};
  await f.run('doBackup()');assert.equal(f.run('getLastBackupTs()'),0);
  f.w.navigator.canShare=()=>false;f.w.confirm=()=>false;await f.run('doBackup()');assert.equal(f.run('getLastBackupTs()'),0);
  f.w.navigator.canShare=()=>true;f.w.navigator.share=async()=>{};await f.run('doBackup()');assert.ok(f.run('getLastBackupTs()')>0);
});

test('restore rejects malformed/future input, supports cancellation, and can undo',async t=>{
  const f=setup(t);await f.boot();await f.run(`ST.appName='ORIGINAL';sv()`);const backup=copy(f.run('ST'));backup.appName='RESTORED';
  f.w.__backup=backup;
  await assert.rejects(f.run('applyBackupObject({...__backup,schemaVersion:99})'));
  await assert.rejects(f.run(`applyBackupObject({...__backup,tx:[{id:'bad',tp:'income',a:'10'}]})`));
  await assert.rejects(f.run(`applyBackupObject({...__backup,accounts:[{id:"bad'"}]})`));
  f.w.confirm=()=>false;assert.equal(await f.run('applyBackupObject(__backup)'),false);assert.equal(f.run('ST.appName'),'ORIGINAL');
  f.w.confirm=()=>true;assert.equal(await f.run('applyBackupObject(__backup)'),true);assert.equal(f.run('ST.appName'),'RESTORED');
  await f.run('undoRestore()');assert.equal(f.run('ST.appName'),'ORIGINAL');
});

test('restore stops if recovery snapshot cannot be written',async t=>{
  const f=setup(t);await f.boot();const input=copy(f.run('ST'));input.appName='REPLACEMENT';f.w.__backup=input;
  f.run(`dbSet=async()=>{throw Error('disk')};localStorage.setItem=()=>{throw Error('quota')}`);
  await assert.rejects(f.run('applyBackupObject(__backup)'));assert.notEqual(f.run('ST.appName'),'REPLACEMENT');
});

test('authentication, backgrounding and legacy auto-backup do not write cloud data',async t=>{
  const f=setup(t);await f.boot();let writes=0;
  f.w.__auth={currentUser:{uid:'test'},onAuthStateChanged:fn=>fn({uid:'test'})};
  f.w.__db={collection:()=>({doc:()=>({get:async()=>({exists:false}),set:async()=>writes++})})};
  f.run('fbReady=true;fbAuth=__auth;fbDb=__db;attachCloudListener()');await f.run('cloudAutoBackupIfSignedIn()');assert.equal(writes,0);
});

test('manual cloud backup preserves previous copy, encryption and unrelated fields',async t=>{
  const f=setup(t);await f.boot();let data={data:'{"old":true}',srmEnc:0,amlak:{keep:true}};
  const ref={get:async()=>({exists:true,data:()=>copy(data)})};
  f.w.__db={collection:()=>({doc:()=>ref}),runTransaction:async fn=>fn({get:ref.get,set:(_ref,v)=>{data={...data,...copy(v)}}})};
  f.w.__auth={currentUser:{uid:'test'}};f.w.firebase={firestore:{FieldValue:{serverTimestamp:()=>1}}};f.w.prompt=()=> 'test-password';
  f.run('fbReady=true;fbAuth=__auth;fbDb=__db;renderCloudPanel=()=>{}');assert.equal(await f.run('cloudBackupManual()'),true);
  assert.equal(data.srmEnc,1);assert.equal(data.sarmayePrevious.data,'{"old":true}');assert.equal(data.amlak.keep,true);
  f.w.__envelope=data;assert.equal((await f.run(`decryptJSON(__envelope,'test-password')`)).schemaVersion,2);
  await assert.rejects(f.run(`decryptJSON(__envelope,'wrong')`));
});

test('manual cloud backup refuses a concurrent remote change',async t=>{
  const f=setup(t);await f.boot();let writes=0;
  f.w.__auth={currentUser:{uid:'test'}};f.w.__db={collection:()=>({doc:()=>({get:async()=>({exists:true,data:()=>({data:'old'})})})}),runTransaction:async fn=>fn({get:async()=>({exists:true,data:()=>({data:'new'})}),set:()=>writes++})};
  f.w.prompt=()=>'test-password';f.run('fbReady=true;fbAuth=__auth;fbDb=__db');assert.equal(await f.run('cloudBackupManual()'),false);assert.equal(writes,0);
});

test('GitHub automatic backup refuses unknown remote, manual replacement needs confirmation',async t=>{
  const f=setup(t);await f.boot();const requests=[];
  f.w.__gh=async(_path,opt)=>{requests.push(opt?.method||'GET');if(!_path)return {ok:true,json:async()=>({private:true,full_name:'test/test'})};return opt?.method==='PUT'?{ok:true,json:async()=>({content:{sha:'next'}})}:{ok:true,json:async()=>({sha:'remote'})};};
  f.run(`localStorage.setItem(GH_KEY,JSON.stringify({owner:'test',repo:'test',token:'fake',pass:'test-backup'}));ghFetch=__gh;ST.tx=[{id:'t',tp:'income',a:1,cat:'s1',day:1,m:0,y:1405}]`);
  assert.equal(await f.run('ghBackup(true)'),false);assert.equal(requests.includes('PUT'),false);
  f.w.confirm=()=>false;assert.equal(await f.run('ghBackup(false)'),false);assert.equal(requests.includes('PUT'),false);
  f.w.confirm=()=>true;assert.equal(await f.run('ghBackup(false)'),true);assert.equal(f.run('ghCfg().lastSha'),'next');
});

test('Jalali leap-year boundary and strict numeric parsing',t=>{
  const f=setup(t);
  assert.equal(f.run('jalOrdinal(1404,0,1)-jalOrdinal(1403,11,30)'),1);
  assert.equal(f.run(`toLn('۱۲٫۵')`),12.5);assert.equal(f.run(`toLn('123abc')`),0);assert.equal(f.run(`toLn('Infinity')`),0);
});

function worker(fetcher,initial=new Map()){
  const handlers={},puts=[],deleted=[];const ctx={URL,Request,Response,Promise,Error,setTimeout:()=>0,
    fetch:fetcher,self:{location:{origin:"https://example.test"},addEventListener:(k,f)=>handlers[k]=f,clients:{claim:async()=>{}}},
    caches:{open:async()=>({put:async(k,res)=>{puts.push(res.status);initial.set(k,res)},addAll:async files=>{for(const f of files){const res=await fetcher(f);if(!res.ok)throw Error('precache failed')}}}),
      match:async k=>initial.get(k),keys:async()=>['sarmaye-old','another-app'],delete:async k=>deleted.push(k)}};
  // Resolve relative Requests against an HTTPS origin as a service worker would.
  ctx.Request=class extends Request{constructor(url,opts){super(new URL(url,'https://example.test/Sarmaye-APP/'),opts)}};
  vm.runInNewContext(fs.readFileSync(__dirname+'/sw.js','utf8'),ctx);
  return {handlers,puts,deleted,async request(req){let result;const waits=[];handlers.fetch({request:req,respondWith:p=>result=p,waitUntil:p=>waits.push(p)});const response=await result;await Promise.all(waits);return response;}};
}
test('HTTP failure leaves the working offline HTML intact',async()=>{
  const req={url:"https://example.test/",method:"GET",mode:'navigate',headers:{get:()=>null}},cache=new Map([[req,new Response('working',{headers:{'Content-Type':'text/html'}})]]);
  const w=worker(async()=>new Response('broken',{status:503}),cache);assert.equal(await (await w.request(req)).text(),'working');assert.deepEqual(w.puts,[]);
});
test('failed worker install rejects and activation preserves other applications caches',async()=>{
  const w=worker(async()=>new Response('missing',{status:404}));let install;w.handlers.install({waitUntil:p=>install=p});await assert.rejects(install);
  let activate;w.handlers.activate({waitUntil:p=>activate=p});await activate;assert.deepEqual(w.deleted,['sarmaye-old']);
});

test('normal startup, quick expense and transfer persist and reopen in a full DOM',async t=>{
  const factory=new IDBFactory(),storage=new Map();const f=setup(t,factory,storage);
  await f.run('init()');
  f.run(`ST.accounts=[{id:'a',bank:'بانک آزمایشی',initBalance:0},{id:'b',bank:'بانک دوم',initBalance:0}];upsertOpeningTx(ST.accounts[0],1000)`);await f.run('sv()');
  f.run(`openQuick();qaCat='e7';document.getElementById('qa-amt').value='50';document.getElementById('qa-acc').value='a'`);await f.run('qaSave()');
  assert.equal(f.run(`calcAccBalance('a')`),950);assert.equal(f.run('totals(ST.tx).e'),50);
  f.run(`openQuick();qaTp('transfer');document.getElementById('qa-amt').value='100';document.getElementById('qa-from').value='a';document.getElementById('qa-to').value='b'`);await f.run('qaSave()');
  assert.equal(f.run(`calcAccBalance('a')`),850);assert.equal(f.run(`calcAccBalance('b')`),100);assert.equal(f.run('totals(ST.tx).e'),50);
  const g=setup(t,factory,storage);await g.run('init()');assert.equal(g.run(`calcAccBalance('a')`),850);assert.equal(g.run(`calcAccBalance('b')`),100);
});

test('valid network HTML updates cache; first offline navigation gives a readable error',async()=>{
  const req={url:"https://example.test/",method:"GET",mode:'navigate',headers:{get:()=>null}};
  const good=worker(async()=>new Response('new app',{headers:{'Content-Type':'text/html'}}));
  assert.equal(await (await good.request(req)).text(),'new app');assert.deepEqual(good.puts,[200]);
  const offline=worker(async()=>{throw Error('offline')});assert.equal((await offline.request(req)).status,503);
});

test('in-flight currency response cannot mutate state after a restore epoch changes',async t=>{
  const f=setup(t);await f.boot();let release;
  f.w.__get=()=>new Promise(r=>release=r);f.run("ghOn=()=>true;ghCfg=()=>({owner:'test',repo:'mock',token:'mock'});verifyPrivate=async()=>{};FxChannel.active=()=>'x'.repeat(22);FxChannel.load=async()=>({ref:'x'.repeat(22)});ghFetch=__get");const task=f.run('sarafiSync()');
  await new Promise(r=>setImmediate(r));
  f.run('stateEpoch++');release({ok:true,json:async()=>({type:'file',encoding:'base64',content:Buffer.from(JSON.stringify({target:500,at:100})).toString('base64')})});
  assert.equal(await task,false);assert.equal(f.run(`ST.accounts.some(a=>a.bank==='ارز')`),false);
});

// Daily-use flows: synthetic records only; every external operation is mocked.
const dailyBase=`ST.accounts=[{id:'a',bank:'بانک آزمایشی',initBalance:0},{id:'b',bank:'صندوق آزمایشی',initBalance:0}];ST.tx=[];`;
test('quick chips and repetition prepare a new ordinary transaction without copying its source',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+`ST.lastAccId='a';ST.tx=[{id:'old',tp:'expense',cat:'e7',a:50,day:1,m:0,y:1404,accId:'a',smsHash:'oldhash',stmtN:'source'}];openQuick()`);
  assert.equal(f.w.document.getElementById('qa-acc').value,'a');
  assert.equal(f.w.document.getElementById('qa-more').open,false);
  const chip=f.w.document.querySelector('#qa-chips [data-cat="e7"]');assert.ok(chip);f.run(`(function(){${chip.getAttribute('onclick')}}).call(document.querySelector('#qa-chips [data-cat="e7"]'))`);assert.equal(f.run('qaCat'),'e7');
  f.run(`openReportRows('expense',0,1404);openTxDetails('old');repeatTransaction('old')`);assert.equal(f.run('ST.tx.length'),1);
  assert.equal(+f.w.document.getElementById('qa-day').value,f.run('today().d'));
  await f.run('qaSave()');assert.equal(f.run('ST.tx.length'),2);
  assert.equal(f.run('ST.tx[1].smsHash'),undefined);assert.equal(f.run('ST.tx[1].stmtN'),undefined);
  assert.equal(f.run('ST.tx[1].a'),50);assert.equal(f.w.document.getElementById('ledgerm').classList.contains('on'),false);
});
test('special payments cannot be repeated and details escape descriptions',async t=>{
  const f=setup(t);await f.boot();f.run(dailyBase+`ST.tx=[{id:'p',tp:'expense',cat:'loan',a:80,day:1,m:0,y:1405,accId:'a',nature:'loanPrincipal',loanId:'l',dsc:'<img src=x onerror=alert(1)>'}];openTxDetails('p')`);
  assert.ok(f.w.document.getElementById('txdetail-repeat').hidden);
  assert.equal(f.w.document.querySelector('#txdetail-body img'),null);
  assert.ok(f.w.document.getElementById('txdetail-body').textContent.includes('<img'));
  f.run(`repeatTransaction('p')`);assert.equal(f.w.document.getElementById('qam').classList.contains('on'),false);
});
test('account ledger keeps signed opening, transfers and valuation, independently of transaction filters',async t=>{
  const f=setup(t);await f.boot();f.run(dailyBase+`ST.accounts[0].archived=true;ST.tx=[
    {id:'o',tp:'expense',cat:'opening',isOpening:true,a:100,accId:'a',day:1,m:0,y:1405,nature:'opening'},
    {id:'x',tp:'income',cat:'transfer',isTransfer:true,a:300,accId:'a',day:2,m:0,y:1405,nature:'transfer'},
    {id:'v',tp:'expense',cat:'revaluation',a:25,accId:'a',day:3,m:0,y:1405,nature:'revaluation'}];
    txFilter='income';txAccFilter='b';openAccountLedger('a')`);
  assert.equal(f.run(`ledgerEntries(ledgerQuery).reduce((n,t)=>n+signedAmount(t),0)`),175);
  assert.equal(f.run(`calcAccBalance('a')`),175);
  assert.equal(f.w.document.querySelectorAll('#ledger-list .txi').length,3);
  assert.match(f.w.document.getElementById('ledger-list').textContent,/تعدیل ارزش دارایی/);
  assert.match(f.w.document.getElementById('ledger-list').textContent,/−/);
});
test('report drilldown excludes non-operating rows, paginates without changing totals and supports yearly categories',async t=>{
  const f=setup(t);await f.boot();f.run(dailyBase+`ST.tx=Array.from({length:90},(_,i)=>({id:'e'+i,tp:'expense',cat:'e7',a:10,accId:'a',day:i%28+1,m:0,y:1405,nature:'operating'}));
    ['opening','transfer','deposit','loanPrincipal','revaluation'].forEach((nature,i)=>ST.tx.push({id:'s'+i,tp:'expense',cat:'e7',a:1000,accId:'a',day:1,m:0,y:1405,nature}));openReportRows('expense',0,1405,'e7')`);
  assert.equal(f.run('ledgerEntries(ledgerQuery).length'),90);
  assert.equal(f.run('totals(ledgerEntries(ledgerQuery)).e'),900);
  assert.equal(f.w.document.querySelectorAll('#ledger-list .txi').length,80);
  assert.equal(f.w.document.getElementById('ledger-more').hidden,false);
  const before=f.w.document.getElementById('ledger-summary').textContent;
  f.run('ledgerLimit+=80;renderLedger()');assert.equal(f.w.document.querySelectorAll('#ledger-list .txi').length,90);
  assert.equal(f.w.document.getElementById('ledger-summary').textContent,before);
  f.run(`openReportRows('expense',null,1405,'e7')`);assert.equal(f.run('ledgerEntries(ledgerQuery).length'),90);
});
test('comparison uses equal elapsed days and crosses the Jalali year correctly',async t=>{
  const f=setup(t);await f.boot();f.run(dailyBase+`today=()=>({y:1405,m:1,d:10});ST.tx=[
    {id:'a1',tp:'expense',a:20,cat:'e7',day:5,m:0,y:1405}, {id:'a2',tp:'expense',a:90,cat:'e7',day:20,m:0,y:1405},
    {id:'b1',tp:'expense',a:15,cat:'e7',day:5,m:11,y:1404}, {id:'b2',tp:'expense',a:70,cat:'e7',day:20,m:11,y:1404}]`);
  assert.deepEqual(copy(f.run('monthComparison(0,1405)')), {prev:{m:11,y:1404},day:10,current:{i:0,e:20,b:-20},previous:{i:0,e:15,b:-15}});
  assert.equal(f.run('monthComparison(11,1404).current.e'),85);
});
test('clear filters resets account, date, type and search together',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+`txAccFilter='a';txSearchTerm='test';txFilter='income';txDateFilter='week';renderFilterSummary()`);
  assert.ok(f.w.document.querySelector('#tx-filter-summary button'));
  f.run(f.w.document.querySelector('#tx-filter-summary button').getAttribute('onclick'));
  assert.deepEqual(copy(f.run('[txAccFilter,txSearchTerm,txFilter,txDateFilter]')),['','','all','all']);
});
test('SMS summary displays invalid input honestly and opens uncertain dates for review',async t=>{
  const f=setup(t);await f.boot();f.run(dailyBase+`ST.smsQueue=[{hash:'test',raw:'پیام آزمایشی',p:{keys:[],a:100,tp:'expense',d:{y:1405,m:0,d:2},dateGuessed:true}}];smsqIdx=0;openSmsQueue();document.getElementById('smsq-amt').value='bad';smsCompactSummary()`);
  assert.match(f.w.document.getElementById('smsq-summary').textContent,/مبلغ نیازمند اصلاح/);
  assert.equal(f.w.document.getElementById('smsq-details').open,true);
});
test('monthly budget copy is a draft, save is isolated and survives reopening',async t=>{
  const factory=new IDBFactory(),storage=new Map(),f=setup(t,factory,storage);await f.run('init()');
  f.run(dailyBase+`SM=0;SY=1405;ST.budgets={e7:200};ST.budgetMonths={'1404_11':{e7:300}};openFriendlyBudget();copyPreviousBudget()`);
  assert.equal(f.run('budgetDraft.e7'),300);assert.equal(f.run('budgetsAt().e7'),200);
  f.run('budgetDraft.e7=400');await f.run('saveFriendlyBudget()');
  assert.equal(f.run('budgetsAt(11,1404).e7'),300);assert.equal(f.run('budgetsAt(0,1405).e7'),400);
  const g=setup(t,factory,storage);await g.boot();assert.equal(g.run('budgetsAt(0,1405).e7'),400);
  f.run('openFriendlyBudget();budgetDraft={e7:0}');await f.run('saveFriendlyBudget()');
  assert.deepEqual(copy(f.run('budgetsAt()')),{});
});
const paymentBase=dailyBase+`ST.accounts[0].archived=true;ST.accounts[1].archived=true;
  ST.loans=[{id:'l',n:'وام آزمایشی',remaining:0,active:false,inst:100,day:10}];ST.bankBal={a:{ok:true}};
  ST.tx=[{id:'p',tp:'expense',cat:'loan',a:80,accId:'a',day:2,m:0,y:1405,nature:'loanPrincipal',loanId:'l',installmentId:'g',smsHash:'source'},
  {id:'i',tp:'expense',cat:'e8',a:20,accId:'a',day:2,m:0,y:1405,nature:'operating',loanId:'l',installmentId:'g'}];`;
test('settled loan payment on archived account can be corrected; only interest enters expenses',async t=>{
  const f=setup(t);await f.run('init()');f.run(paymentBase+`editInstallment('l','g')`);
  assert.ok(f.w.document.getElementById('loanpaym').classList.contains('on'));
  assert.equal(f.w.document.getElementById('loanpay-acc').value,'a');
  f.w.document.getElementById('loanpay-amt').value='70';f.w.document.getElementById('loanpay-int').value='10';
  await f.run('saveInstallmentEdit()');
  assert.equal(f.run('ST.loans[0].remaining'),20);assert.equal(f.run('ST.loans[0].active'),true);
  assert.equal(f.run(`calcAccBalance('a')`),-70);assert.equal(f.run('totals(ST.tx).e'),10);
  assert.equal(f.run('ST.bankBal.a.ok'),false);assert.equal(f.run('ST.tx.filter(t=>t.smsHash).length'),1);
  await f.run(`removeInstallment('l','g')`);
  assert.equal(f.run('ST.loans[0].remaining'),80);assert.equal(f.run(`calcAccBalance('a')`),0);assert.equal(f.run('totals(ST.tx).e'),0);
  await f.run('doUndo()');assert.equal(f.run('ST.loans[0].remaining'),20);assert.equal(f.run(`calcAccBalance('a')`),-70);
});
test('invalid installment date or excessive principal leaves payment and debt untouched',async t=>{
  const f=setup(t);await f.run('init()');f.run(paymentBase+`editInstallment('l','g');document.getElementById('loanpay-amt').value='200';document.getElementById('loanpay-int').value='0'`);
  const before=copy(f.run('ST'));await f.run('saveInstallmentEdit()');assert.deepEqual(copy(f.run('ST')),before);
  f.run(`document.getElementById('loanpay-amt').value='50';document.getElementById('loanpay-day').value=''`);
  await f.run('saveInstallmentEdit()');assert.deepEqual(copy(f.run('ST')),before);
});
test('bridge acknowledgment history is truthful, retains failures and strips local source from protocol',async t=>{
  const f=setup(t);await f.boot();f.run(dailyBase+`ST.sarafiOutbox=[{id:'q',sourceTxId:'p',a:50}];ST.tx=[{id:'p',sarafiSent:1}];ghOn=()=>true;ghInboxUpdate=async()=>false`);
  assert.match(f.run(`bridgeStateForTx(ST.tx[0])`),/در صف ارسال/);
  await f.run('flushSarafiOutbox()');assert.equal(f.run('ST.sarafiOutbox.length'),1);assert.equal(f.run('(ST.bridgeLog||[]).length'),0);
  assert.ok(f.run('ST.bridgeErrors.sarafi'));
  f.run(`ghInboxUpdate=async mut=>{const d={items:{}};mut(d);if('sourceTxId' in d.items.q)throw Error('protocol leak');return true}`);
  await f.run('flushSarafiOutbox()');assert.equal(f.run('ST.sarafiOutbox.length'),0);assert.equal(f.run('ST.bridgeLog.length'),1);
  assert.equal(f.run('ST.bridgeErrors.sarafi'),undefined);
  assert.match(f.run(`bridgeStateForTx(ST.tx[0])`),/ثبت نهایی را در مقصد بررسی کنید/);
});
test('investment flow separates principal transfers from revaluation and protection separates local save from backup',async t=>{
  const f=setup(t);await f.boot();f.run(dailyBase+`ST.tx=[{id:'o',accId:'a',tp:'income',a:100,nature:'opening'},
    {id:'t',accId:'a',tp:'income',a:70,nature:'transfer',isTransfer:true},
    {id:'v',accId:'a',tp:'expense',a:5,nature:'revaluation'}]`);
  assert.deepEqual(copy(f.run(`investmentFlows('a')`)),{incoming:70,outgoing:0,revaluation:-5});
  await f.run('sv()');f.run('openProtection()');const text=f.w.document.getElementById('protection-body').textContent;
  assert.match(text,/ذخیره روی دستگاه، پشتیبان خارج از دستگاه نیست/);assert.match(text,/هنوز ثبت نشده/);
});
test('learned SMS review keeps the simple path closed and saves the original source only once',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+`ST.smsCatHint={'a|expense':'e7'};ST.smsKeys={known:'a'};
    ST.smsQueue=[{id:'q1',hash:'h1',raw:'فقط متن آزمایشی',sender:'BANK',p:{keys:['known'],bank:'بانک آزمایشی',a:50,tp:'expense',d:{y:1405,m:0,d:2}}}];openSmsQueue()`);
  assert.equal(f.w.document.getElementById('smsq-acc').value,'a');assert.equal(f.w.document.getElementById('smsq-cat').value,'e7');
  assert.equal(f.w.document.getElementById('smsq-details').open,false);
  assert.equal(f.w.document.getElementById('smsq-use').value,'current');f.w.document.getElementById('smsq-use').value='durable';
  await f.run('smsqSave()');assert.equal(f.run('ST.smsQueue.length'),0);assert.equal(f.run('ST.tx.length'),1);
  assert.equal(f.run('ST.tx[0].expenseUse'),'durable');assert.equal(f.run('ST.tx[0].src.raw'),'فقط متن آزمایشی');assert.equal(f.run('ST.tx[0].smsHash'),'h1');
});
test('transfer bridge links the exact local transaction and keeps both financial legs unchanged',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+`const eu=sarafiAcc(true);const id=eu.id;
    ST.tx=[{id:'f',tp:'expense',accId:'a',a:100,isTransfer:true,transferId:'g',day:2,m:0,y:1405},
    {id:'t',tp:'income',accId:id,a:100,isTransfer:true,transferId:'g',day:2,m:0,y:1405}];sfPushFromTransfer('a',id,100,{y:1405,m:0,d:2})`);
  assert.equal(f.run('ST.sarafiOutbox[0].sourceTxId'),'f');assert.equal(f.run('ST.tx.filter(t=>t.sarafiSent).length'),2);
  assert.equal(f.run(`calcAccBalance('a')`),-100);assert.equal(f.run('totals(ST.tx).e'),0);
});
test('new optional backup fields reject malformed data and accept valid month-specific plans',async t=>{
  const f=setup(t);await f.boot();assert.throws(()=>f.run(`validateBackup({...def(),budgetMonths:{'1405_12':{e7:50}}})`));
  assert.throws(()=>f.run(`validateBackup({...def(),budgetMonths:{'1405_0':{e7:'bad'}}})`));
  assert.throws(()=>f.run(`validateBackup({...def(),bridgeLog:[{id:'x',target:'unknown',at:1,a:50}]})`));
  assert.doesNotThrow(()=>f.run(`validateBackup({...def(),budgetMonths:{'1405_0':{e7:50}},bridgeLog:[{id:'x',target:'amlak',at:1,a:50}]})`));
});
test('new screens retain unique DOM identifiers and valid inline action syntax',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+`rRep();openQuick();openProtection();openBridgeStatus()`);
  const ids=[...f.w.document.querySelectorAll('[id]')].map(n=>n.id),seen=new Set();
  for(const id of ids){assert.equal(seen.has(id),false,'duplicate id '+id);seen.add(id);}
  for(const node of f.w.document.querySelectorAll('*'))for(const a of node.attributes){if(a.name.startsWith('on'))assert.doesNotThrow(()=>new vm.Script('(function(event){'+a.value+'})'),a.name+': '+a.value);}
  assert.equal(f.w.document.querySelectorAll('button button').length,0);
});

test('simplified screens preserve financial data and keep advanced history accessible',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+`ST.accounts[0].archived=true;
    ST.tx=[{id:'p',tp:'income',cat:'s1',a:500,accId:'a',day:2,m:0,y:1405,nature:'operating'}];
    ST.fx=[{id:'historic',status:'done',eur:2,pfee:0,pays:[]}];ST.loans=[{id:'l',n:'آزمایشی',remaining:50,inst:10,day:1}];`);
  const before=copy(f.run('ST'));
  f.run(`rDash();openSetSheet();openProtection()`);await f.run('refreshV1Row()');
  assert.deepEqual(copy(f.run('ST')),before);
  assert.equal(f.w.document.getElementById('settings-advanced').open,false);
  assert.equal(f.w.document.getElementById('settings-reset').open,false);
  assert.equal(f.w.document.getElementById('protection-advanced').open,false);
  assert.notEqual(f.w.document.getElementById('set-fx').style.display,'none');
  f.run(f.w.document.getElementById('set-fx').getAttribute('onclick'));
  assert.equal(f.w.document.getElementById('setm').classList.contains('on'),false);
  assert.equal(f.w.document.getElementById('fxm').classList.contains('on'),true);
  assert.equal(f.run(`calcAccBalance('a')`),500);
});

test('pre-upgrade snapshot remains discoverable, downloadable and restorable after cleanup',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+`ST.schemaVersion=1;ST.appName='قبل از ارتقا';ST.tx=[{id:'old',tp:'income',cat:'s1',a:120,accId:'a',day:2,m:0,y:1405}];`);
  const old=copy(f.run('ST'));f.w.__old=old;
  await f.run(`saveSnapshot('state_v1_backup',{savedAt:1,state:__old})`);
  f.run(`ST=migrateState({...ST,appName:'اکنون'});ST.tx.push({id:'new',tp:'expense',cat:'e7',a:20,accId:'a',day:3,m:0,y:1405,nature:'operating'})`);await f.run('sv()');
  f.run('openProtection()');await f.run('refreshV1Row()');
  assert.equal(f.w.document.getElementById('v1-row').style.display,'flex');
  await f.run(f.w.document.getElementById('v1-row').getAttribute('onclick'));
  assert.equal(f.w.document.getElementById('protectionm').classList.contains('on'),false);
  assert.equal(f.w.document.getElementById('v1m').classList.contains('on'),true);
  let downloaded;f.w.__capture=(text)=>{downloaded=JSON.parse(text);return 'shared'};f.run('shareOrDownload=__capture');
  await f.run('downloadV1Backup()');assert.deepEqual(downloaded,old);
  f.w.confirm=()=>false;await f.run('rollbackToV1()');assert.equal(f.run(`calcAccBalance('a')`),100);
  f.w.confirm=()=>true;await f.run('rollbackToV1()');assert.equal(f.run(`calcAccBalance('a')`),120);
  assert.equal(f.run('ST.schemaVersion'),2);assert.equal(f.run('ST.appName'),'قبل از ارتقا');
  assert.deepEqual(copy(await f.run('getV1Backup()')),{savedAt:1,state:old});
  await f.run('undoRestore()');assert.equal(f.run(`calcAccBalance('a')`),100);
});

const reviewQueue=`ST.smsQueue=[{id:'q',hash:'h',raw:'خرید فروشگاه كيان ۱۲۳',sender:'BANK',p:{keys:['bank-key'],bank:'بانک آزمایشی',a:50,tp:'expense',balKnown:true,bal:950,d:{y:1405,m:0,d:2}}}];smsqIdx=0;openSmsQueue();`;
test('explicit SMS dismissal changes only queue and duplicate marker, with targeted undo preserving newer data',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+`ST.bankBal={a:{bal:1000,d:{y:1405,m:0,d:1}}};ST.smsKeys={};ST.smsCatHint={};`+reviewQueue);
  const before=copy(f.run('[ST.tx,ST.bankBal,ST.smsKeys,ST.smsCatHint]'));
  assert.equal(await f.run('smsqDiscard()'),'sms-discarded');
  assert.equal(f.run('ST.smsQueue.length'),0);assert.equal(f.run('ST.smsSeen.h.act'),'ignore');
  assert.deepEqual(copy(f.run('[ST.tx,ST.bankBal,ST.smsKeys,ST.smsCatHint]')),before);
  // A new import and an unrelated financial record arrive before Undo.
  f.run(`ST.smsQueue.push({id:'newq',hash:'newh',p:{a:10,d:{y:1405,m:0,d:3},keys:[]},raw:'new'});ST.tx.push({id:'newtx',tp:'income',a:20,cat:'s1',day:3,m:0,y:1405,accId:'a'})`);await f.run('sv()');await f.run('doUndo()');
  assert.equal(f.run('ST.smsQueue.length'),2);assert.equal(f.run('ST.smsQueue[0].id'),'q');
  assert.equal(f.run('ST.tx[0].id'),'newtx');assert.equal(f.run('ST.smsSeen.h'),undefined);
});
test('ignore through the old selector uses targeted undo and a later expense still gets its own undo',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+reviewQueue+`smsqSetTp('ignore')`);
  await f.run('smsqSave()');assert.equal(f.run('typeof __undoAction'),'function');assert.equal(f.run('__undoSnap'),null);
  await f.run('doUndo()');assert.equal(f.run('ST.smsQueue.length'),1);
  await f.run('smsqDiscard()');f.run(`openQuick();qaCatPick('e7');document.getElementById('qa-amt').value='10';document.getElementById('qa-acc').value='a'`);await f.run('qaSave()');
  assert.equal(f.run('ST.tx.length'),1);assert.equal(f.run('__undoAction'),null);await f.run('doUndo()');assert.equal(f.run('ST.tx.length'),0);
  assert.equal(f.run('ST.smsSeen.h.act'),'ignore');
});
test('dismissed SMS is not re-imported and failed save keeps it recoverable',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+String.raw`smsImport('بانک ملی\nبرداشت: 500,000 ریال\nمانده: 9,500,000 ریال\n1405/01/02');openSmsQueue()`);
  assert.equal(f.run('ST.smsQueue.length'),1);await f.run('smsqDiscard()');
  assert.equal(f.run(String.raw`smsImport('بانک ملی\nبرداشت: 500,000 ریال\nمانده: 9,500,000 ریال\n1405/01/02').dup`),1);
  f.run(reviewQueue+`dbWriteState=async()=>{throw Error('disk')};localStorage.setItem=()=>{throw Error('quota')}`);
  await assert.rejects(f.run('smsqDiscard()'));assert.equal(f.run('ST.smsQueue[0].id'),'q');assert.equal(f.run('ST.smsSeen.h'),undefined);
});
test('category rename preserves ids, transactions, budgets, schedules and rules across reopen',async t=>{
  const factory=new IDBFactory(),storage=new Map(),f=setup(t,factory,storage);await f.run('init()');
  f.run(dailyBase+`SM=0;SY=1405;ST.tx=[{id:'e',tp:'expense',cat:'e7',a:50,accId:'a',day:2,m:0,y:1405,nature:'operating'}];ST.budgetMonths={'1405_0':{e7:100}};ST.recurring=[{id:'r',tp:'expense',cat:'e7',amt:50,day:2}];ST.smsRules=[{id:'rule',tp:'expense',cat:'e7',term:'فروشگاه',accId:'a',enabled:true}];openCatMgr('expense');openCat('expense','e7')`);
  assert.equal(f.w.document.getElementById('catmgr').classList.contains('on'),false);assert.equal(f.w.document.getElementById('ctyp').disabled,true);
  const txBefore=copy(f.run('ST.tx'));f.w.document.getElementById('cnm').value='هزینه شخصی';await f.run('saveCat()');
  assert.deepEqual(copy(f.run('ST.tx')),txBefore);assert.equal(f.run('ST.cats.expense.find(c=>c.id===\'e7\').n'),'هزینه شخصی');
  assert.equal(f.run('ST.budgetMonths[\'1405_0\'].e7'),100);assert.equal(f.run('ST.recurring[0].cat'),'e7');assert.equal(f.run('ST.smsRules[0].cat'),'e7');
  f.run(`openReportRows('expense',0,1405,'e7');openTxDetails('e')`);
  assert.match(f.w.document.getElementById('ledger-title').textContent,/هزینه شخصی/);assert.match(f.w.document.getElementById('txdetail-body').textContent,/هزینه شخصی/);
  const g=setup(t,factory,storage);await g.run('init()');assert.equal(g.run(`getCat('expense','e7').n`),'هزینه شخصی');assert.equal(g.run(`calcAccBalance('a')`),-50);
});
test('renaming rent and profit categories preserves semantics and statement imports resolve previous names',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+`openCat('income','s2');document.getElementById('cnm').value='دریافتی ملک'`);await f.run('saveCat()');
  assert.equal(f.run(`categoryRole(getCat('income','s2'),'rent')`),true);
  f.run(`openQuick();qaTp('income');qaCatPick('s2')`);assert.equal(f.w.document.getElementById('qa-amlakw').style.display,'flex');
  assert.equal(f.run(`stmtCat(ST,'income','اجاره آپارتمان')`),'s2');
  f.run(`openCat('income','s4');document.getElementById('cnm').value='بازده دریافتی'`);await f.run('saveCat()');assert.equal(f.run(`categoryRole(getCat('income','s4'),'profit')`),true);
  // An ordinary category called 'rent' must not silently change accounting role after a rename.
  f.run(`openCat('income','s1');document.getElementById('cnm').value='اجاره نام نمایشی'`);await f.run('saveCat()');assert.equal(f.run(`categoryRole(getCat('income','s1'),'rent')`),false);
});
test('category validation rejects empty or duplicate names, blocks deleting used categories and cancellation is read-only',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+`ST.tx=[{id:'e',tp:'expense',cat:'e7',a:50,day:2,m:0,y:1405}];openCat('expense','e7');document.getElementById('cnm').value=' '`);
  const before=copy(f.run('ST'));await f.run('saveCat()');assert.deepEqual(copy(f.run('ST')),before);
  f.run(`document.getElementById('cnm').value=ST.cats.expense[0].n`);await f.run('saveCat()');assert.deepEqual(copy(f.run('ST')),before);
  await f.run(`delCat('expense','e7')`);assert.deepEqual(copy(f.run('ST')),before);
  f.run(`document.getElementById('cnm').value='تغییر لغوشده';cancelCatEditor()`);assert.deepEqual(copy(f.run('ST')),before);
});
const sampleRules=`ST.smsRules=[{id:'r',tp:'expense',cat:'e2',term:'فروشگاه کیان 123',accId:'a',enabled:true}];`;
test('literal SMS rules normalize Persian and Arabic, respect account and type, and only propose categories',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+sampleRules+`ST.smsKeys={'bank-key':'a'};ST.smsCatHint={'a|expense':'e7'};`+reviewQueue);
  assert.equal(f.w.document.getElementById('smsq-cat').value,'e2');assert.match(f.w.document.getElementById('smsq-cat-suggestion').textContent,/پیشنهاد قاعده/);
  assert.equal(f.run('ST.tx.length'),0);assert.equal(f.run(`smsCategorySuggestion(ST.smsQueue[0],'expense','b').cat`),'');assert.equal(f.run(`smsCategorySuggestion(ST.smsQueue[0],'income','a').cat`),'');
  f.run(`document.getElementById('smsq-cat').value='e7'`);await f.run('smsqSave()');assert.equal(f.run('ST.tx[0].cat'),'e7');assert.equal(f.run('ST.smsRules[0].cat'),'e2');
});
test('conflicting rules require explicit choice; disabled rules stop suggesting; ordinary account hint remains a fallback',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+sampleRules+`ST.smsRules.push({id:'r2',tp:'expense',cat:'e5',term:'فروشگاه',accId:'',enabled:true});ST.smsKeys={'bank-key':'a'};ST.smsCatHint={'a|expense':'e7'};`+reviewQueue);
  assert.equal(f.w.document.getElementById('smsq-cat').value,'');assert.match(f.w.document.getElementById('smsq-cat-suggestion').textContent,/چند قاعده/);
  await f.run('smsqSave()');assert.equal(f.run('ST.tx.length'),0);
  f.run(`ST.smsRules[1].enabled=false;smsqSetTp('expense')`);assert.equal(f.w.document.getElementById('smsq-cat').value,'e2');
  f.run(`ST.smsRules[0].enabled=false;smsqSetTp('expense')`);assert.equal(f.w.document.getElementById('smsq-cat').value,'e7');
});
test('rule editor supports save, edit, disable and delete, persists and never changes existing transactions',async t=>{
  const factory=new IDBFactory(),storage=new Map(),f=setup(t,factory,storage);await f.run('init()');
  f.run(dailyBase+`openSmsRules('expense');document.getElementById('smsrule-term').value='فروشگاه';document.getElementById('smsrule-acc').value='a';document.getElementById('smsrule-cat').value='e2'`);await f.run('saveSmsRule()');assert.equal(f.run('ST.smsRules.length'),1);
  const g=setup(t,factory,storage);await g.run('init()');assert.equal(g.run('ST.smsRules[0].term'),'فروشگاه');
  f.run(`editSmsRule(ST.smsRules[0].id);document.getElementById('smsrule-cat').value='e5'`);await f.run('saveSmsRule()');assert.equal(f.run('ST.smsRules[0].cat'),'e5');
  await f.run('toggleSmsRule(ST.smsRules[0].id)');assert.equal(f.run('ST.smsRules[0].enabled'),false);
  await f.run('deleteSmsRule(ST.smsRules[0].id)');assert.equal(f.run('ST.smsRules.length'),0);assert.equal(f.run('ST.tx.length'),0);
});
test('rule editor rejects malformed and duplicate rules and safely displays HTML-like text',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+`openSmsRules('expense');document.getElementById('smsrule-term').value='از';document.getElementById('smsrule-cat').value='e2'`);await f.run('saveSmsRule()');assert.equal(f.run('ST.smsRules.length'),0);
  f.run(`document.getElementById('smsrule-term').value='<img src=x onerror=alert(1)>'`);await f.run('saveSmsRule()');assert.equal(f.run('ST.smsRules.length'),1);assert.equal(f.w.document.querySelector('#smsrule-list img'),null);
  f.run(`document.getElementById('smsrule-term').value='<img src=x onerror=alert(1)>';document.getElementById('smsrule-cat').value='e5'`);await f.run('saveSmsRule()');assert.equal(f.run('ST.smsRules.length'),1);assert.match(f.w.document.getElementById('smsrule-msg').textContent,/وجود دارد/);
});
test('rule screen retains SMS amount and notes, and new fields survive backup restore without breaking older backups',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+`ST.smsKeys={'bank-key':'a'};`+reviewQueue+`document.getElementById('smsq-amt').value='75';document.getElementById('smsq-dsc').value='یادداشت';document.getElementById('smsq-cat').value='e5';openSmsRules('expense',true);closeSmsRules()`);
  assert.equal(f.w.document.getElementById('smsq-amt').value,'75');assert.equal(f.w.document.getElementById('smsq-dsc').value,'یادداشت');assert.equal(f.w.document.getElementById('smsq-cat').value,'e5');
  f.run(sampleRules);const backup=copy(f.run('ST'));f.w.__backup=backup;await f.run('applyBackupObject(__backup)');assert.equal(f.run('ST.smsRules[0].id'),'r');
  const old=copy(f.run('def()'));delete old.smsRules;f.w.__backup=old;await f.run('applyBackupObject(__backup)');assert.deepEqual(copy(f.run('ST.smsRules')),[]);
  assert.throws(()=>f.run(`validateBackup({...def(),smsRules:[{id:'x',tp:'expense',cat:'missing',term:'term',accId:'',enabled:true}]})`));
  assert.throws(()=>f.run(`validateBackup({...def(),smsRules:'bad'})`));
});
test('double tap on discard removes only the displayed SMS while storage is pending',async t=>{
  const f=setup(t);await f.run('init()');f.run(dailyBase+reviewQueue+`ST.smsQueue.push({...ST.smsQueue[0],id:'second',hash:'secondhash'})`);
  let release;f.w.__hold=()=>new Promise(resolve=>release=resolve);f.run('const originalSave=sv;sv=__hold');
  const first=f.run('smsqDiscard()');await f.run('smsqDiscard()');assert.equal(f.run('ST.smsQueue.length'),1);assert.equal(f.run('ST.smsQueue[0].id'),'second');
  release();await first;f.run('sv=originalSave');await f.run('sv()');
  await f.run('doUndo()');assert.equal(f.run('ST.smsQueue.length'),2);
});

const scheduledLoanBase=dailyBase+`today=()=>({y:1405,m:2,d:20,wd:'آزمایشی'});SM=1;SY=1405;ST.notifLog=[];ST.smsAuditDone=true;ST.loans=[{id:'l',n:'وام نمونه',remaining:1000,principalTotal:1000,total:1000,inst:100,day:10,defaultInterest:0,active:true}];upsertOpeningTx(ST.accounts[0],2000);`;
async function configureLoan(f,month=1,day=10,year=1405){
  f.run(`openLoanSchedule('l');document.getElementById('loan-start-year').value='${year}';fillMon('loan-start-mon',${month});document.getElementById('loan-start-day').value='${day}'`);
  await f.run('saveLoanSchedule()');assert.ok(f.run('Array.isArray(ST.loans[0].schedule)'));
}
async function payLoan(f,amount,interest=0,month=1,day=5,multi=false,index=0){
  f.run(`payInstallment('l',false,'',ST.loans[0].schedule[${index}].id);document.getElementById('loanpay-amt').value='${amount}';document.getElementById('loanpay-int').value='${interest}';document.getElementById('loanpay-acc').value='a';fillMon('loanpay-mon',${month});document.getElementById('loanpay-day').value='${day}';document.getElementById('loanpay-yr').value='1405';document.getElementById('loanpay-multi').checked=${multi}`);
  await f.run('confirmPayInstallment()');
}
test('legacy loan requests explicit tracking start; configuring a schedule never changes cash or existing debt',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+`rDash()`);
  assert.match(f.w.document.getElementById('dashTodo').textContent,/تعیین اولین قسط/);
  const before=copy(f.run('[ST.tx,ST.loans[0].remaining]'));await configureLoan(f);
  assert.deepEqual(copy(f.run('[ST.tx,ST.loans[0].remaining]')),before);
  assert.equal(f.run('ST.loans[0].schedule.length'),10);assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),100);
});
test('late entry with a previous-month payment settles the selected current-month due and posts interest on actual date',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+`ST.loans[0].defaultInterest=20`);await configureLoan(f);
  await payLoan(f,100,20,0,25);
  assert.equal(f.run('loanDueItems(ST.loans[0])[0].status'),'paid');assert.equal(f.run('loanDueItems(ST.loans[0]).filter(s=>s.isDue).length'),0);
  assert.equal(f.run(`calcAccBalance('a')`),1900);assert.equal(f.run('ST.loans[0].remaining'),920);
  assert.equal(f.run('totals(getTx(0,1405)).e'),20);assert.equal(f.run('totals(getTx(1,1405)).e'),0);
  assert.equal(f.run("loanInstallments('l')[0].m"),0);assert.equal(f.run("loanGroupAllocations(loanInstallments('l')[0])[0].dueId"),f.run('ST.loans[0].schedule[0].id'));
});
test('partial payments retain reminder until total is covered; old notification becomes resolved and never duplicates daily',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase);await configureLoan(f);await f.run('chkLoansDue()');
  assert.equal(f.run('ST.notifLog.length'),1);await payLoan(f,25);
  assert.equal(f.run('loanDueItems(ST.loans[0])[0].status'),'partial');assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),75);
  assert.equal(f.run('loanNoticeActive(ST.notifLog[0])'),true);assert.match(f.w.document.getElementById('dashTodo').textContent,/قسط نیازمند پرداخت/);
  await payLoan(f,75);assert.equal(f.run('loanDueItems(ST.loans[0])[0].status'),'paid');assert.equal(f.run('ST.loans[0].remaining'),900);
  assert.equal(f.run('loanNoticeActive(ST.notifLog[0])'),false);f.run('openNotifPanel()');assert.match(f.w.document.getElementById('notif-panel-list').textContent,/پرداخت‌شده/);
  f.run(`today=()=>({y:1405,m:2,d:21,wd:'آزمایشی'})`);await f.run('chkLoansDue()');assert.equal(f.run('ST.notifLog.length'),1);
});
test('one payment can cover multiple dues only with explicit multi-period selection',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase);await configureLoan(f);
  await payLoan(f,250,0,1,5,false);assert.equal(f.run('ST.loans[0].remaining'),1000);
  await payLoan(f,250,0,1,5,true);assert.deepEqual(copy(f.run('loanDueItems(ST.loans[0]).slice(0,3).map(s=>s.left)')),[0,0,50]);
  assert.equal(f.run('ST.loans[0].remaining'),750);assert.equal(f.run("loanGroupAllocations(loanInstallments('l')[0]).length"),3);
});
test('payment correction and deletion reopen only their allocated dues, update notices and support undo',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase);await configureLoan(f);await f.run('chkLoansDue()');await payLoan(f,100);
  f.run(`editInstallment('l',loanInstallments('l')[0].id);document.getElementById('loanpay-amt').value='40'`);await f.run('saveInstallmentEdit()');
  assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),60);assert.equal(f.run('ST.loans[0].remaining'),960);assert.equal(f.run('loanNoticeActive(ST.notifLog[0])'),true);
  await f.run(`removeInstallment('l',loanInstallments('l')[0].id)`);assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),100);assert.equal(f.run(`calcAccBalance('a')`),2000);
  await f.run('doUndo()');assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),60);assert.equal(f.run('ST.loans[0].remaining'),960);
});
test('an already-recorded debit is reclassified as principal and interest without debiting cash twice; detach restores it',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+`ST.loans[0].defaultInterest=20;ST.tx.push({id:'bank',tp:'expense',cat:'e7',a:100,accId:'a',day:25,m:0,y:1405,nature:'operating',smsHash:'bankhash',src:{k:'sms',raw:'آزمایشی'}})`);await configureLoan(f);
  f.run(`payInstallment('l');document.getElementById('loanpay-existing').value='bank';chooseLoanExisting();document.getElementById('loanpay-int').value='20'`);await f.run('confirmPayInstallment()');
  assert.equal(f.run(`calcAccBalance('a')`),1900);assert.equal(f.run('ST.loans[0].remaining'),920);assert.equal(f.run('totals(ST.tx).e'),20);
  assert.equal(f.run(`ST.tx.find(t=>t.id==='bank').smsHash`),'bankhash');assert.equal(f.run('ST.tx.filter(t=>t.loanOriginalTx).length'),1);
  await f.run(`removeInstallment('l',loanInstallments('l')[0].id)`);assert.equal(f.run(`calcAccBalance('a')`),1900);assert.equal(f.run('ST.loans[0].remaining'),1000);assert.equal(f.run('totals(ST.tx).e'),100);
  await f.run('doUndo()');assert.equal(f.run('ST.loans[0].remaining'),920);assert.equal(f.run('totals(ST.tx).e'),20);
});
test('setup can explicitly allocate previous receipts without reposting cash or reducing principal again',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+`ST.loans[0].remaining=900;ST.tx.push({id:'oldpayment',tp:'expense',cat:'loan',nature:'loanPrincipal',loanId:'l',installmentId:'oldgroup',a:100,accId:'a',day:25,m:0,y:1405});openLoanSchedule('l');fillMon('loan-start-mon',1);document.getElementById('loan-start-day').value='10';document.getElementById('loan-start-year').value='1405'`);
  const cash=f.run(`calcAccBalance('a')`);f.w.document.querySelector('[name="loan-include-payment"]').checked=true;await f.run('saveLoanSchedule()');
  assert.equal(f.run('ST.loans[0].remaining'),900);assert.equal(f.run(`calcAccBalance('a')`),cash);assert.equal(f.run('ST.loans[0].schedule.length'),10);assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),0);
});
test('SMS loan payment uses selected due and can attach an exact existing debit without duplication',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+`ST.tx.push({id:'bank',tp:'expense',cat:'e7',a:50,accId:'a',day:2,m:0,y:1405,nature:'operating'});ST.smsKeys={'bank-key':'a'};`);await configureLoan(f);
  f.run(reviewQueue+`smsqSetTp('loan');document.getElementById('smsq-int').value='0';document.getElementById('smsq-loan-existing').value='bank'`);await f.run('smsqSave()');
  assert.equal(f.run('ST.smsQueue.length'),0);assert.equal(f.run(`calcAccBalance('a')`),1950);assert.equal(f.run('ST.loans[0].remaining'),950);assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),50);assert.equal(f.run('totals(ST.tx).e'),0);
});
test('schedule clamps month lengths, validates edits, and never changes receipts when a due date moves',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase);await configureLoan(f,5,31);
  assert.equal(f.run('ST.loans[0].schedule[1].day'),30);assert.equal(f.run('ST.loans[0].schedule[6].day'),f.run('jMaxDay(11,1405)'));
  await payLoan(f,100,0,5,20);const rows=copy(f.run('ST.tx'));
  f.run(`openLoanSchedule('l');editScheduleItem(ST.loans[0].schedule[0].id);document.getElementById('due-edit-amount').value='50'`);await f.run('saveScheduleItem()');assert.equal(f.run('ST.loans[0].schedule[0].a'),100);
  f.run(`document.getElementById('due-edit-amount').value='100';document.getElementById('due-edit-day').value='29'`);await f.run('saveScheduleItem()');assert.deepEqual(copy(f.run('ST.tx')),rows);assert.equal(f.run('ST.loans[0].schedule[0].day'),29);
});
test('interest-only receipt can settle a fee due without changing principal, including edit to a split receipt',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+`ST.loans[0].schedule=[{id:'fee',y:1405,m:1,day:10,a:20,interest:20}];ST.loans[0].remaining=0;ST.loans[0].active=false;`);
  await payLoan(f,20,20);assert.equal(f.run('ST.loans[0].remaining'),0);assert.equal(f.run('loanDueItems(ST.loans[0])[0].status'),'paid');assert.equal(f.run('totals(ST.tx).e'),20);
  f.run(`ST.loans[0].remaining=10;editInstallment('l',loanInstallments('l')[0].id);document.getElementById('loanpay-int').value='10'`);await f.run('saveInstallmentEdit()');assert.equal(f.run('new Set(ST.tx.map(t=>t.id)).size'),f.run('ST.tx.length'));
});
test('schedule and allocations survive reopen and backup, rejecting malformed or overallocated input',async t=>{
  const factory=new IDBFactory(),storage=new Map(),f=setup(t,factory,storage);await f.run('init()');f.run(scheduledLoanBase);await configureLoan(f);await payLoan(f,100);
  assert.doesNotThrow(()=>f.run('validateBackup(ST)'));const g=setup(t,factory,storage);await g.run('init()');assert.equal(g.run('loanDueItems(ST.loans[0])[0].status'),'paid');
  const backup=copy(f.run('ST'));f.w.__loanbackup=backup;await f.run('applyBackupObject(__loanbackup)');assert.equal(f.run('loanDueItems(ST.loans[0])[0].status'),'paid');
  assert.throws(()=>f.run(`validateBackup({...ST,loans:ST.loans.map(l=>({...l,schedule:[{id:'x',y:1405,m:11,day:31,a:100,interest:0}]}))})`));
  assert.throws(()=>f.run(`validateBackup({...ST,tx:ST.tx.map(t=>t.dueAllocations?{...t,dueAllocations:[{dueId:ST.loans[0].schedule[0].id,a:200}]}:t)})`));
});
test('rapid repeated manual payment cannot consume the next installment while save is pending',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase);await configureLoan(f);f.run(`payInstallment('l');document.getElementById('loanpay-amt').value='100';document.getElementById('loanpay-int').value='0'`);
  let release;f.w.__hold=()=>new Promise(resolve=>release=resolve);f.run('const loanRealSave=sv;sv=__hold');const first=f.run('confirmPayInstallment()');await f.run('confirmPayInstallment()');assert.equal(f.run('ST.loans[0].remaining'),900);release();await first;f.run('sv=loanRealSave');await f.run('sv()');assert.equal(f.run("loanInstallments('l').length"),1);
});
test('a second partial payment requires actual interest rather than charging the full default interest again',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+`ST.loans[0].defaultInterest=20`);await configureLoan(f);await payLoan(f,25,20);
  f.run(`payInstallment('l')`);assert.equal(f.w.document.getElementById('loanpay-int').value,'');const before=f.run('ST.loans[0].remaining');await f.run('confirmPayInstallment()');assert.equal(f.run('ST.loans[0].remaining'),before);
  f.run(`document.getElementById('loanpay-int').value='0'`);await f.run('confirmPayInstallment()');assert.equal(f.run('ST.loans[0].remaining'),920);assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),0);
});
test('SMS loan submit is single-flight and cannot post the next queued SMS while storage is pending',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+`ST.smsKeys={'bank-key':'a'};`);await configureLoan(f);
  f.run(reviewQueue+`ST.smsQueue.push({...ST.smsQueue[0],id:'next',hash:'next-hash'});smsqSetTp('loan');document.getElementById('smsq-int').value='0'`);
  let release;f.w.__hold=()=>new Promise(resolve=>release=resolve);f.run('const smsLoanSave=sv;sv=__hold');const first=f.run('smsqSave()');await f.run('smsqSave()');assert.equal(f.run('ST.loans[0].remaining'),950);assert.equal(f.run('ST.smsQueue.length'),1);release();await first;f.run('sv=smsLoanSave');await f.run('sv()');
});
test('linked receipt backup validates and retains the original account and category for safe detach',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+`ST.tx.push({id:'debit',tp:'expense',cat:'e7',a:100,accId:'a',day:2,m:0,y:1405,nature:'operating'})`);await configureLoan(f);
  f.run(`payInstallment('l');document.getElementById('loanpay-existing').value='debit';chooseLoanExisting();document.getElementById('loanpay-int').value='0'`);await f.run('confirmPayInstallment()');
  assert.doesNotThrow(()=>f.run('validateBackup(ST)'));assert.equal(f.run(`categoryInUse('expense','e7')`),true);
  const backup=copy(f.run('ST'));f.w.__linkedBackup=backup;await f.run('applyBackupObject(__linkedBackup)');await f.run(`removeInstallment('l',loanInstallments('l')[0].id)`);assert.equal(f.run(`ST.tx.find(t=>t.id==='debit').cat`),'e7');assert.equal(f.run('ST.loans[0].remaining'),1000);
});
test('statement re-import matches a loan receipt as one bank debit without rewriting principal or interest',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+`ST.loans[0].defaultInterest=20`);await configureLoan(f);await payLoan(f,100,20);
  f.run(`STI={mainId:'a',choice:{},keepOrphan:{},fix:true,pkg:{bank:'آزمایشی',acctNo:'test',period:{from:{y:1405,m:1,d:1},to:{y:1405,m:1,d:30}},opening:{y:1405,m:0,d:1,a:2000},closing:1900,accounts:{},rows:[{n:1,dir:'out',a:100,date:{y:1405,m:1,d:5},nature:'operating',tp:'expense',cat:'متفرقه'}]}}`);
  const receipt=copy(f.run('ST.tx.filter(t=>t.loanId)')),result=f.run('stmtBuild()');assert.equal(result.err,undefined);assert.equal(result.st.diff,0);assert.equal(result.st.created,0);
  assert.deepEqual(copy(result.S.tx.filter(t=>t.loanId).map(t=>({a:t.a,nature:t.nature}))),receipt.map(t=>({a:t.a,nature:t.nature})));
  f.w.__statementState=copy(result.S);f.run('ST=__statementState');assert.equal(f.run('totals(ST.tx).e'),20);assert.equal(f.run('ST.loans[0].remaining'),920);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
  f.run('STI.pkg.rows[0].a=101');const mismatch=f.run('stmtBuild()');assert.ok(mismatch.err);assert.equal(mismatch.S,null);
});
test('SMS can acknowledge an already-recorded loan receipt without paying the next due or withdrawing twice',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+`ST.smsKeys={'bank-key':'a'};`);await configureLoan(f);await payLoan(f,100);
  f.run(`ST.smsQueue=[{id:'bank-q',hash:'bank-h',raw:'پیام آزمایشی قسط',p:{keys:['bank-key'],a:100,tp:'expense',d:{y:1405,m:1,d:5}}}];smsqIdx=0;openSmsQueue();smsqSetTp('loan');document.getElementById('smsq-loan-existing').value='payment:'+loanInstallments('l')[0].id`);
  const before=copy(f.run('[calcAccBalance(\'a\'),ST.loans[0].remaining,loanDueItems(ST.loans[0]).map(s=>s.left)]'));await f.run('smsqSave()');
  assert.deepEqual(copy(f.run('[calcAccBalance(\'a\'),ST.loans[0].remaining,loanDueItems(ST.loans[0]).map(s=>s.left)]')),before);assert.equal(f.run('ST.smsSeen[\'bank-h\'].act'),'loan-linked');assert.equal(f.run("loanInstallments('l').length"),1);
});
test('loan with financial payment history cannot be deleted and orphan its principal or linked source',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase);await configureLoan(f);await payLoan(f,100);const before=copy(f.run('ST'));f.run(`eLoanId='l'`);await f.run('delLoan()');assert.deepEqual(copy(f.run('ST')),before);
});
test('returning from background refreshes dues after a date change without clearing a payment form',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+`today=()=>({y:1405,m:2,d:5,wd:'آزمایشی'})`);await configureLoan(f);f.run(`payInstallment('l');document.getElementById('loanpay-amt').value='45';today=()=>({y:1405,m:2,d:20,wd:'آزمایشی'})`);
  Object.defineProperty(f.w.document,'visibilityState',{value:'visible',configurable:true});f.w.document.dispatchEvent(new f.w.Event('visibilitychange'));await f.run('saveQueue');
  assert.match(f.w.document.getElementById('dashTodo').textContent,/قسط نیازمند پرداخت/);assert.equal(f.w.document.getElementById('loanpay-amt').value,'45');assert.equal(f.run('ST.notifLog.filter(n=>n.type===\'loan\').length'),1);
});

// Synthetic loans only: no real user names, amounts or contract data.
async function simpleLoan(t,values={},factory=new IDBFactory(),storage=new Map()){
  const f=setup(t,factory,storage);await f.run('init()');f.run(dailyBase+`ST.loans=[];ST.notifLog=[];today=()=>({y:1405,m:2,d:20,wd:'آزمایشی'});SM=1;SY=1405;upsertOpeningTx(ST.accounts[0],2000);openLoanForm();`);
  const fields={'loan-n':'وام آزمایشی','loan-left-count':'2','loan-paid-count':'3','loan-total-count':'5','loan-simple-amount':'100','loan-simple-day':'10','loan-simple-year':'1405',...values};
  for(const [id,value] of Object.entries(fields))f.w.document.getElementById(id).value=value;
  f.run("fillMon('loan-simple-mon',1);loanKindChanged()");await f.run('saveLoan()');
  if(f.run('ST.loans.length'))f.run("ST.tx.forEach(t=>{if(t.loanId===ST.loans[0].id)t.loanId='l'});ST.loans[0].id='l'");
  return f;
}
test('existing-loan count entry builds numbered monthly dues without posting past payments or inventing principal',async t=>{
  const f=await simpleLoan(t);
  assert.equal(f.run('ST.loans.length'),1);assert.equal(f.run('ST.loans[0].trackingMode'),'simple');
  assert.deepEqual(copy(f.run('ST.loans[0].schedule.map(s=>s.number)')),[4,5]);
  assert.equal(f.run("calcAccBalance('a')"),2000);assert.equal(f.run('ST.tx.filter(t=>t.loanId).length'),0);assert.equal(f.run('loansDebt()'),0);
  f.run('NW_SHOW=true;rDash();openLoanList()');assert.match(f.w.document.getElementById('home-assets-total').textContent,/نامشخص/);assert.equal(f.run('activeLoans().length'),1);
  assert.match(f.w.document.getElementById('loan-list').textContent,/اقساط باقی‌مانده۲ قسط/);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
});
test('unknown historical total remains unknown; supplying total alone safely derives already-paid count',async t=>{
  const f=await simpleLoan(t,{'loan-total-count':'','loan-paid-count':''});assert.equal(f.run('ST.loans[0].totalInstallments'),null);assert.equal(f.run('ST.loans[0].paidBefore'),null);assert.equal(f.run('ST.loans[0].schedule[0].number'),undefined);
  const g=await simpleLoan(t,{'loan-total-count':'5','loan-paid-count':''});assert.equal(g.run('ST.loans[0].paidBefore'),3);
});
test('inconsistent counts, fractions, unsafe totals and invalid Jalali dates never mutate state',async t=>{
  const f=await simpleLoan(t,{'loan-total-count':'6'});assert.equal(f.run('ST.loans.length'),0);
  for(const value of ['1.5','-2','0','601','9007199254740992','abc']){
    f.w.document.getElementById('loan-left-count').value=value;await f.run('saveLoan()');assert.equal(f.run('ST.loans.length'),0,value);
  }
  f.run("document.getElementById('loan-left-count').value='2';document.getElementById('loan-total-count').value='5';fillMon('loan-simple-mon',11);document.getElementById('loan-simple-day').value='31'");await f.run('saveLoan()');assert.equal(f.run('ST.loans.length'),0);
  f.run("fillMon('loan-simple-mon',1);document.getElementById('loan-simple-day').value='10';document.getElementById('loan-simple-amount').value='9007199254740991'");await f.run('saveLoan()');assert.equal(f.run('ST.loans.length'),0);
});
test('Persian and Arabic digits work for counts, money and Jalali date fields',async t=>{
  const f=await simpleLoan(t,{'loan-left-count':'۲','loan-paid-count':'٣','loan-total-count':'۵','loan-simple-amount':'۱۰۰','loan-simple-day':'۱۰','loan-simple-year':'۱۴۰۵'});
  assert.equal(f.run('ST.loans[0].schedule[0].a'),100);assert.equal(f.run('ST.loans[0].paidBefore'),3);
});
test('late entry settles selected due, clears its reminder and reports unknown split separately on actual payment date',async t=>{
  const f=await simpleLoan(t);await f.run('chkLoansDue()');assert.equal(f.run('loanNoticeActive(ST.notifLog[0])'),true);
  await payLoan(f,100,0,0,25);
  assert.equal(f.run('loanDueItems(ST.loans[0])[0].status'),'paid');assert.equal(f.run('loanNoticeActive(ST.notifLog[0])'),false);
  assert.equal(f.run("calcAccBalance('a')"),1900);assert.equal(f.run('loansDebt()'),0);assert.equal(f.run('totals(ST.tx).e'),0);
  assert.equal(f.run("loanInstallments('l')[0].unsplit"),100);assert.equal(f.run("ST.tx.find(t=>t.loanId).nature"),'loanUnsplit');
  f.run('SM=0;rRep();openUnsplitLoanRows()');assert.match(f.w.document.getElementById('ys').textContent,/اقساط بدون تفکیک/);assert.match(f.w.document.getElementById('home-month-net').textContent,/مازاد درآمد/);assert.match(f.w.document.getElementById('report-loan-note').textContent,/۱۰۰ تومان/);assert.match(f.w.document.getElementById('ledger-summary').textContent,/۱۰۰ تومان/);
  assert.equal(f.run("ledgerEntries({mode:'loanUnsplit',m:0,y:1405}).length"),1);
  f.run("openTxDetails(ST.tx.find(t=>t.loanId).id)");assert.match(f.w.document.getElementById('txdetail-body').textContent,/اصل و سود مشخص نیست/);
});
test('partial and multi-due simple payments, correction, deletion and undo affect only chosen dues and cash',async t=>{
  const f=await simpleLoan(t);await payLoan(f,40);assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),60);
  f.run("editInstallment('l',loanInstallments('l')[0].id);document.getElementById('loanpay-amt').value='25'");await f.run('saveInstallmentEdit()');assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),75);assert.equal(f.run("calcAccBalance('a')"),1975);
  await f.run("removeInstallment('l',loanInstallments('l')[0].id)");assert.equal(f.run("calcAccBalance('a')"),2000);await f.run('doUndo()');assert.equal(f.run("calcAccBalance('a')"),1975);
  await payLoan(f,175,0,1,5,false);assert.equal(f.run("calcAccBalance('a')"),1975);
  await payLoan(f,175,0,1,5,true);assert.equal(f.run("calcAccBalance('a')"),1800);assert.equal(f.run('activeLoans().length'),0);assert.equal(f.run('hasUnknownLoanDebt()'),false);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
});
test('attaching an ordinary debit to a simple installment never withdraws twice, and detach restores original classification',async t=>{
  const f=await simpleLoan(t);f.run("ST.tx.push({id:'debit-simple',tp:'expense',cat:'e7',nature:'operating',a:100,accId:'a',day:25,m:0,y:1405});payInstallment('l');document.getElementById('loanpay-existing').value='debit-simple';chooseLoanExisting()");await f.run('confirmPayInstallment()');
  assert.equal(f.run("calcAccBalance('a')"),1900);assert.equal(f.run('totals(ST.tx).e'),0);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
  await f.run("removeInstallment('l',loanInstallments('l')[0].id)");assert.equal(f.run("calcAccBalance('a')"),1900);assert.equal(f.run('totals(ST.tx).e'),100);assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),100);
});
test('new loan requires receipt information, records optional dated deposit once and does not count it as income',async t=>{
  const f=await simpleLoan(t,{'loan-kind':'new','loan-total-count':'2','loan-received-amount':'150','loan-received-day':'1','loan-received-year':'1405','loan-received-acc':'a'});
  assert.equal(f.run('ST.loans.length'),1);assert.equal(f.run('ST.loans[0].entryKind'),'new');assert.equal(f.run('ST.loans[0].paidBefore'),0);assert.equal(f.run("calcAccBalance('a')"),2150);assert.equal(f.run('totals(ST.tx).i'),0);
  assert.equal(f.run('ST.tx.find(t=>t.loanId).day'),1);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
  f.run("openLoanForm('l');document.getElementById('loan-n').value='نام اصلاح‌شده'");await f.run('saveLoan()');assert.equal(f.run("calcAccBalance('a')"),2150);assert.equal(f.run('ST.tx.filter(t=>t.loanId).length'),1);
  await f.run("eLoanId='l';delLoan()");assert.equal(f.run("calcAccBalance('a')"),2000);
});
test('new-loan receipt already reflected in balances creates no duplicate deposit; invalid/missing receipt blocks creation',async t=>{
  const f=await simpleLoan(t,{'loan-kind':'new','loan-total-count':'2','loan-received-amount':'150','loan-received-day':'1','loan-received-year':'1405'});assert.equal(f.run("calcAccBalance('a')"),2000);assert.equal(f.run('ST.tx.filter(t=>t.loanId).length'),0);
  const g=await simpleLoan(t,{'loan-kind':'new','loan-total-count':'2','loan-received-amount':''});assert.equal(g.run('ST.loans.length'),0);
  g.run("document.getElementById('loan-received-amount').value='300'");await g.run('saveLoan()');assert.equal(g.run('ST.loans.length'),0);
  g.run("document.getElementById('loan-received-amount').value='150';document.getElementById('loan-received-day').value='21'");await g.run('saveLoan()');assert.equal(g.run('ST.loans.length'),0);
});
test('simple edit form exposes financial fields and name-only edits preserve the schedule',async t=>{
  const f=await simpleLoan(t);f.run("openLoanForm('l')");assert.equal(f.w.document.getElementById('loan-simple-fields').hidden,false);assert.equal(f.w.document.getElementById('loan-advanced-fields').hidden,true);
  assert.equal(f.w.document.getElementById('loan-simple-amount').disabled,false);assert.equal(f.w.document.getElementById('loan-new-receipt').hidden,true);
  const plan=copy(f.run('ST.loans[0].schedule'));f.run("document.getElementById('loan-n').value='نام تازه'");await f.run('saveLoan()');assert.deepEqual(copy(f.run('ST.loans[0].schedule')),plan);
  f.run('openLoanForm()');assert.equal(f.w.document.getElementById('loan-left-count').disabled,false);f.run("document.getElementById('loan-kind').value='new';loanKindChanged()");assert.equal(f.w.document.getElementById('loan-old-counts').hidden,true);assert.equal(f.w.document.getElementById('loan-new-receipt').hidden,false);
});
test('explicit conversion archives legacy schedule without changing receipts, cash or their known split; cancellation is inert',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase);await configureLoan(f);await payLoan(f,100);const receipts=copy(f.run('ST.tx')),balance=f.run("calcAccBalance('a')");
  f.run("openLoanForm('l');startSimpleLoanConversion();document.getElementById('loan-left-count').value='2';document.getElementById('loan-total-count').value='5';document.getElementById('loan-paid-count').value='3';document.getElementById('loan-simple-amount').value='100';document.getElementById('loan-simple-day').value='10';fillMon('loan-simple-mon',2)");
  f.w.confirm=()=>false;await f.run('saveLoan()');assert.deepEqual(copy(f.run('ST.tx')),receipts);assert.equal(f.run('ST.loans[0].trackingMode'),undefined);
  f.w.confirm=()=>true;await f.run('saveLoan()');assert.equal(f.run('ST.loans[0].trackingMode'),'simple');assert.equal(f.run("calcAccBalance('a')"),balance);assert.equal(f.run('ST.loans[0].previousTracking.schedule.length'),10);assert.equal(f.run('ST.tx.find(t=>t.loanId).priorDueAllocations.length'),1);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
  f.run("editInstallment('l',loanInstallments('l')[0].id)");assert.equal(f.w.document.getElementById('loanpay-interest-wrap').hidden,false);await f.run('saveInstallmentEdit()');assert.equal(f.run('ST.tx.find(t=>t.loanId).nature'),'loanPrincipal');assert.equal(f.run('ST.tx.find(t=>t.loanId).priorDueAllocations.length'),1);assert.equal(f.run("calcAccBalance('a')"),balance);
});
test('simple schedule survives persistence, restore and malformed count rejection',async t=>{
  const factory=new IDBFactory(),storage=new Map(),f=await simpleLoan(t,{},factory,storage);await payLoan(f,100);const reopened=setup(t,factory,storage);await reopened.run('init()');assert.equal(reopened.run('loanDueItems(ST.loans[0])[0].status'),'paid');const g=setup(t,new IDBFactory(),new Map());await g.run('init()');g.w.__simpleBackup=copy(f.run('ST'));await g.run('applyBackupObject(__simpleBackup)');
  assert.equal(g.run('loanDueItems(ST.loans[0])[0].status'),'paid');assert.equal(g.run("calcAccBalance('a')"),1900);assert.equal(g.run("loanInstallments('l')[0].unsplit"),100);
  assert.throws(()=>g.run('validateBackup({...ST,loans:ST.loans.map(l=>({...l,installmentCount:20}))})'));
  assert.throws(()=>g.run('validateBackup({...ST,loans:ST.loans.map(l=>({...l,paidBefore:99}))})'));
});
test('SMS acknowledges existing simple payment and posts new unsplit installment without requiring invented interest',async t=>{
  const f=await simpleLoan(t);f.run("ST.smsKeys={'bank-key':'a'}");await payLoan(f,100,0,1,5);
  f.run("ST.smsQueue=[{id:'simple-q',hash:'simple-h',raw:'پیام آزمایشی',p:{keys:['bank-key'],a:100,tp:'expense',d:{y:1405,m:1,d:5}}}];smsqIdx=0;openSmsQueue();smsqSetTp('loan');document.getElementById('smsq-loan-existing').value='payment:'+loanInstallments('l')[0].id");await f.run('smsqSave()');assert.equal(f.run("calcAccBalance('a')"),1900);assert.equal(f.run("loanInstallments('l').length"),1);
  f.run("ST.smsQueue=[{id:'simple-q2',hash:'simple-h2',raw:'پیام آزمایشی',p:{keys:['bank-key'],a:100,tp:'expense',d:{y:1405,m:2,d:5}}}];smsqIdx=0;openSmsQueue();smsqSetTp('loan');document.getElementById('smsq-int').value=''");await f.run('smsqSave()');assert.equal(f.run("calcAccBalance('a')"),1800);assert.equal(f.run('activeLoans().length'),0);assert.equal(f.run('totals(ST.tx).e'),0);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
});
test('new simple loan creation is single-flight, cancellation is inert and unsupported storage never creates data',async t=>{
  const f=await simpleLoan(t);f.run("openLoanForm();document.getElementById('loan-n').value='وام آزمایشی دوم';document.getElementById('loan-left-count').value='2';document.getElementById('loan-simple-amount').value='100';document.getElementById('loan-simple-day').value='10'");
  f.w.confirm=()=>false;await f.run('saveLoan()');assert.equal(f.run('ST.loans.length'),1);f.w.confirm=()=>true;
  f.run('storageHealthy=false');await f.run('saveLoan()');assert.equal(f.run('ST.loans.length'),1);f.run('storageHealthy=true');
  let release;f.w.__hold=()=>new Promise(resolve=>release=resolve);f.run('const realSimpleSave=sv;sv=__hold');const first=f.run('saveLoan()');await f.run('saveLoan()');assert.equal(f.run('ST.loans.length'),2);release();await first;f.run('sv=realSimpleSave');await f.run('sv()');
});
test('count-based monthly schedule clamps short months and amount edits retain count, numbering and previous cash entries',async t=>{
  const f=await simpleLoan(t);f.run("openLoanForm();document.getElementById('loan-n').value='وام ماهانه آزمایشی';document.getElementById('loan-left-count').value='8';document.getElementById('loan-paid-count').value='2';document.getElementById('loan-total-count').value='10';document.getElementById('loan-simple-amount').value='100';document.getElementById('loan-simple-day').value='31';fillMon('loan-simple-mon',5)");await f.run('saveLoan()');
  assert.equal(f.run('ST.loans[1].schedule[1].day'),30);assert.equal(f.run('ST.loans[1].schedule[6].day'),f.run('jMaxDay(11,1405)'));assert.equal(f.run('ST.loans[1].schedule[7].day'),31);
  const before=copy(f.run('ST.tx'));f.run("openLoanSchedule(ST.loans[1].id);editScheduleItem(ST.loans[1].schedule[7].id);document.getElementById('due-edit-amount').value='120'");await f.run('saveScheduleItem()');assert.equal(f.run('ST.loans[1].schedule[7].a'),120);assert.equal(f.run('ST.loans[1].schedule[7].number'),10);assert.deepEqual(copy(f.run('ST.tx')),before);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
});

test('cash-flow reporting includes loan and deposit movements without treating internal transfers or valuations as spending',async t=>{
 const f=setup(t);await f.run('init()');f.run(dailyBase+`SM=1;SY=1405;ST.tx=[
 {id:'inc',tp:'income',a:1000,nature:'operating'},
 {id:'receipt',tp:'income',a:500,nature:'loanDisbursement'},
 {id:'dep',tp:'income',a:200,nature:'deposit'},
 {id:'expense',tp:'expense',a:100,nature:'operating'},
 {id:'principal',tp:'expense',a:80,nature:'loanPrincipal'},
 {id:'unsplit',tp:'expense',a:60,nature:'loanUnsplit'},
 {id:'opening',tp:'income',a:900,nature:'opening'},
 {id:'value',tp:'income',a:400,nature:'revaluation'},
 {id:'out',tp:'expense',a:250,nature:'transfer',isTransfer:true},
 {id:'in',tp:'income',a:250,nature:'transfer',isTransfer:true}
 ].map(t=>({...t,accId:'a',day:5,m:1,y:1405,cat:'e7'}));
 ST.tx.push({id:'unlinked',tp:'expense',a:100,day:5,m:1,y:1405,nature:'operating'});`);
 assert.deepEqual(copy(f.run('cashFlowSummary()')),{incoming:1700,outgoing:240,net:1460});
 const before=copy(f.run('ST'));f.run("rReportOverview();openCashFlowRows('expense')");assert.equal(f.run('ledgerEntries(ledgerQuery).length'),3);assert.match(f.w.document.getElementById('ledger-summary').textContent,/۲۴۰ تومان/);assert.deepEqual(copy(f.run('ST')),before);
 assert.equal(f.run('cashFlowSummary(2,1405).outgoing'),0);
});
test('legacy rent navigation activates More, never the create action, and other tabs remain correctly mapped',async t=>{
 const f=setup(t);await f.run('init()');f.run('nav(2)');assert.equal(f.w.document.querySelector('.nb.on').textContent.trim(),'بیشتر');assert.equal(f.w.document.querySelector('.nb-plus').classList.contains('on'),false);
 f.run('nav(1)');assert.equal(f.w.document.querySelector('.nb[aria-current="page"]').textContent.trim(),'تراکنش‌ها');assert.equal(f.w.document.querySelectorAll('.nb.on').length,1);
});
test('generalized connection UI preserves existing credentials, pending queues and automatic SMS endpoint',async t=>{
 const f=setup(t);await f.run('init()');f.run(`localStorage.setItem(GH_KEY,JSON.stringify({owner:'sample-owner',repo:'private-data',token:'synthetic-token',lastSha:'saved-sha'}));ST.amlakOutbox=[{id:'pending-a',a:1}];ST.sarafiOutbox=[{id:'pending-b',a:2}];`);
 const before=copy(f.run('[ST,ghCfg()]'));f.run('openSms();openBridgeStatus();openProtection();openGhModal()');assert.equal(f.w.document.getElementById('sms-inbox-url').textContent,'https://api.github.com/repos/sample-owner/private-data/contents/sms/');assert.equal(f.w.document.getElementById('gh-owner').value,'sample-owner');assert.deepEqual(copy(f.run('[ST,ghCfg()]')),before);
 assert.match(f.w.document.getElementById('protection-body').textContent,/Firebase/);assert.match(f.w.document.getElementById('bridge-body').textContent,/املاک/);assert.match(f.w.document.getElementById('bridge-body').textContent,/صرافی/);
 f.run('localStorage.removeItem(GH_KEY);openGhModal();openSms()');assert.equal(f.w.document.getElementById('gh-owner').value,'');assert.match(f.w.document.getElementById('sms-inbox-url').textContent,/OWNER\/REPOSITORY/);
});
test('loan list filters and pagination never change dues, payments or balances',async t=>{
 const f=await simpleLoan(t);await payLoan(f,100);const before=copy(f.run('ST'));
 f.run("openLoanSchedule('l')");assert.equal(f.run('loanVisibleDues(loanDueItems(ST.loans[0])).length'),1);
 f.run("setLoanView('paid')");assert.equal(f.run('loanVisibleDues(loanDueItems(ST.loans[0]))[0].status'),'paid');
 f.run("setLoanView('all')");assert.equal(f.run('loanVisibleDues(loanDueItems(ST.loans[0])).length'),2);assert.deepEqual(copy(f.run('ST')),before);
});

test('missing loan schedule and interest produce persistent actionable SMS errors without changing balances',async t=>{
 const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+"ST.smsKeys={'bank-key':'a'};"+reviewQueue+"smsqSetTp('loan')");const before=copy(f.run('ST.tx'));await f.run('smsqSave()');assert.equal(f.w.document.getElementById('smsq-error').hidden,false);assert.match(f.w.document.getElementById('smsq-error').textContent,/برنامه اقساط/);assert.deepEqual(copy(f.run('ST.tx')),before);assert.equal(f.run('ST.smsQueue.length'),1);
 await configureLoan(f);f.run("returnToSmsReview();document.getElementById('smsq-int').value=''");await f.run('smsqSave()');assert.match(f.w.document.getElementById('smsq-error').textContent,/سود واقعی/);
 f.run("document.getElementById('smsq-int').value='abc'");await f.run('smsqSave()');assert.match(f.w.document.getElementById('smsq-error').textContent,/عدد صحیح/);assert.deepEqual(copy(f.run('ST.tx')),before);
});
test('configuring simple tracking from a queued SMS refreshes its dues and posts exactly one linked bank debit',async t=>{
 const f=setup(t);await f.run('init()');f.run(scheduledLoanBase+"ST.smsKeys={'bank-key':'a'};"+reviewQueue+"smsqSetTp('loan');configureSmsLoan();document.getElementById('loan-left-count').value='2';document.getElementById('loan-simple-amount').value='50';document.getElementById('loan-simple-day').value='10';fillMon('loan-simple-mon',1)");
 await f.run('saveLoan()');f.run('returnToSmsReview()');assert.equal(f.w.document.getElementById('smsq-loan-due').options.length,2);await f.run('smsqSave()');assert.equal(f.run('ST.smsQueue.length'),0);assert.equal(f.run("calcAccBalance('a')"),1950);assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),0);assert.equal(f.run('ST.tx.filter(t=>t.loanId).length'),1);
});
test('SMS can attach to the last paid installment of a settled loan without paying or debiting twice',async t=>{
 const f=await simpleLoan(t);await payLoan(f,200,0,1,5,true);f.run("ST.smsKeys={'bank-key':'a'};ST.smsQueue=[{id:'last-q',hash:'last-h',raw:'رسید آخر',p:{keys:['bank-key'],a:200,tp:'expense',d:{y:1405,m:1,d:5}}}];smsqIdx=0;openSmsQueue();smsqSetTp('loan');document.getElementById('smsq-loan-existing').value='payment:'+loanInstallments('l')[0].id");
 const before=copy(f.run('[calcAccBalance(\'a\'),loanDueItems(ST.loans[0])]'));await f.run('smsqSave()');assert.equal(f.run('ST.smsQueue.length'),0);assert.deepEqual(copy(f.run('[calcAccBalance(\'a\'),loanDueItems(ST.loans[0])]')),before);
});
test('both bank SMS messages attach to one transfer with two accounting legs and distinct source texts',async t=>{
 const f=setup(t);await f.run('init()');f.run(dailyBase+`upsertOpeningTx(ST.accounts[0],1000);ST.smsKeys={ka:'a',kb:'b'};ST.smsQueue=[{id:'qa',hash:'ha',raw:'برداشت آزمایشی',p:{keys:['ka'],a:100,tp:'expense',d:{y:1405,m:1,d:5}}},{id:'qb',hash:'hb',raw:'واریز آزمایشی',p:{keys:['kb'],a:100,tp:'income',d:{y:1405,m:1,d:5}}}];smsqIdx=0;openSmsQueue();smsqSetTp('transfer');document.getElementById('smsq-acc2').value='b'`);await f.run('smsqSave()');
 assert.equal(f.run('ST.tx.filter(t=>t.isTransfer).length'),2);assert.equal(f.run('smsTransferCandidates().length'),1);
 f.run("document.getElementById('smsq-transfer-existing').value=smsTransferCandidates()[0].id");await f.run('smsqSave()');
 assert.equal(f.run('ST.smsQueue.length'),0);assert.equal(f.run('ST.tx.filter(t=>t.isTransfer).length'),2);assert.equal(f.run("calcAccBalance('a')"),900);assert.equal(f.run("calcAccBalance('b')"),100);assert.equal(f.run('totals(ST.tx).e'),0);assert.equal(f.run('totals(ST.tx).i'),0);
 assert.equal(f.run("ST.tx.find(t=>t.smsHash==='ha').src.raw"),'برداشت آزمایشی');assert.equal(f.run("ST.tx.find(t=>t.smsHash==='hb').src.raw"),'واریز آزمایشی');assert.equal(f.run("ST.smsSeen.hb.act"),'transfer-linked');
});
test('ambiguous transfers are never auto-linked and changing the amount invalidates a previously selected link',async t=>{
 const f=setup(t);await f.run('init()');f.run(dailyBase+`ST.smsKeys={kb:'b'};ST.tx=[1,2].flatMap(i=>[{id:'out'+i,transferId:'pair'+i,isTransfer:true,tp:'expense',accId:'a',a:100,day:5,m:1,y:1405},{id:'in'+i,transferId:'pair'+i,isTransfer:true,tp:'income',accId:'b',a:100,day:5,m:1,y:1405}]);ST.smsQueue=[{id:'q',hash:'h',raw:'آزمایشی',p:{keys:['kb'],a:100,tp:'income',d:{y:1405,m:1,d:5}}}];smsqIdx=0;openSmsQueue()`);
 assert.equal(f.run('smsTransferCandidates().length'),2);assert.equal(f.w.document.getElementById('smsq-transfer-existing').value,'');
 f.run("document.getElementById('smsq-transfer-existing').value='in1';document.getElementById('smsq-amt').value='101'");await f.run('smsqSave()');assert.equal(f.run('ST.tx.length'),4);assert.equal(f.run('ST.smsQueue.length'),1);assert.match(f.w.document.getElementById('smsq-error').textContent,/مطابق نیست/);
});
test('More uses consistent cards, separate service panels and no duplicate SMS-import action',async t=>{
 const f=setup(t);await f.run('init()');assert.equal(f.w.document.querySelectorAll('#s4 .more-tile').length,4);assert.equal(f.w.document.querySelectorAll('#s4 [onclick="openSms()" ]').length,0);
 f.run("openBridgeStatus('amlak')");assert.equal(f.w.document.querySelectorAll('#bridge-body h3').length,1);assert.equal(f.w.document.querySelector('#bridge-body h3').textContent,'املاک');f.run("openBridgeStatus('sarafi')");assert.equal(f.w.document.querySelector('#bridge-body h3').textContent,'صرافی');f.run('openProtection();rReportOverview()');assert.match(f.w.document.getElementById('protection-body').textContent,/ساخت پشتیبان/);assert.ok(f.w.document.querySelector('#report-period'));
});

test('loan overview uses known baseline counts but never invents historical payment amounts',async t=>{
 const f=await simpleLoan(t);const before=copy(f.run('ST'));f.run("openLoanSchedule('l')");assert.deepEqual(copy(f.run('loanProgress(ST.loans[0])')),{paid:3,total:5,knownHistory:true,percent:60,remaining:2});assert.equal(f.run('loanProgress({...ST.loans[0],paidBefore:599}).percent'),99);assert.equal(f.w.document.querySelectorAll('.loan-tabs button').length,2);assert.equal(f.w.document.querySelectorAll('.loan-due-card').length,2);assert.equal(f.w.document.querySelectorAll('.loan-due-card details[open]').length,0);
 assert.equal(f.run('loanInstallments(\'l\').reduce((n,g)=>n+loanGroupAmount(g),0)'),0);assert.match(f.w.document.querySelector('.loan-overview').textContent,/پرداخت‌های ثبت‌شده در اپ۰ تومان/);assert.deepEqual(copy(f.run('ST')),before);
 const g=await simpleLoan(t,{'loan-paid-count':'','loan-total-count':''});assert.deepEqual(copy(g.run('loanProgress(ST.loans[0])')),{paid:0,total:2,knownHistory:false,percent:0,remaining:2});assert.match(g.w.document.querySelector('.loan-progress-caption').textContent,/در برنامه ثبت‌شده/);
});
test('checkbox selection is inert; discontiguous selected dues are paid once without consuming the intervening due',async t=>{
 const f=await simpleLoan(t,{'loan-left-count':'3','loan-paid-count':'2'});f.run("openLoanSchedule('l')");const before=copy(f.run('ST'));f.run("toggleLoanDueSelection(ST.loans[0].schedule[0].id,true);toggleLoanDueSelection(ST.loans[0].schedule[2].id,true)");assert.deepEqual(copy(f.run('ST')),before);assert.match(f.w.document.getElementById('loan-payment-bar').textContent,/۲۰۰ تومان/);
 f.run('beginSelectedLoanPayment()');assert.equal(f.w.document.getElementById('loanpay-due-wrap').hidden,true);assert.equal(f.run("toLn(document.getElementById('loanpay-amt').value)"),200);assert.deepEqual(copy(f.run('ST')),before);await f.run('confirmPayInstallment()');
 assert.deepEqual(copy(f.run('loanDueItems(ST.loans[0]).map(s=>s.left)')),[0,100,0]);assert.equal(f.run("calcAccBalance('a')"),1800);assert.equal(f.run("loanInstallments('l').length"),1);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
 f.run("editInstallment('l',loanInstallments('l')[0].id);document.getElementById('loanpay-amt').value='150'");await f.run('saveInstallmentEdit()');assert.deepEqual(copy(f.run('loanDueItems(ST.loans[0]).map(s=>s.left)')),[0,100,50]);assert.equal(f.run("calcAccBalance('a')"),1850);
 await f.run("removeInstallment('l',loanInstallments('l')[0].id)");assert.deepEqual(copy(f.run('loanDueItems(ST.loans[0]).map(s=>s.left)')),[100,100,100]);assert.equal(f.run("calcAccBalance('a')"),2000);await f.run('doUndo()');assert.equal(f.run("calcAccBalance('a')"),1850);
});
test('selected dues reject excess amounts and stale selection; changing tabs clears uncommitted selection only',async t=>{
 const f=await simpleLoan(t);f.run("openLoanSchedule('l');toggleLoanDueSelection(ST.loans[0].schedule[0].id,true);beginSelectedLoanPayment();document.getElementById('loanpay-amt').value='101'");const before=copy(f.run('ST'));await f.run('confirmPayInstallment()');assert.deepEqual(copy(f.run('ST')),before);
 f.run("loanPaymentSelection.ids=['missing'];document.getElementById('loanpay-amt').value='100'");await f.run('confirmPayInstallment()');assert.deepEqual(copy(f.run('ST')),before);
 f.run("cls('loanpaym');openLoanSchedule('l');toggleLoanDueSelection(ST.loans[0].schedule[0].id,true);setLoanView('paid')");assert.equal(f.run('loanSelectedDues.size'),0);assert.deepEqual(copy(f.run('ST')),before);
});
test('known-principal multi-due payment requires actual aggregate interest and keeps principal and expense separate',async t=>{
 const f=setup(t);await f.run('init()');f.run(scheduledLoanBase);await configureLoan(f);f.run("openLoanSchedule('l');toggleLoanDueSelection(ST.loans[0].schedule[0].id,true);toggleLoanDueSelection(ST.loans[0].schedule[2].id,true);beginSelectedLoanPayment()");assert.equal(f.w.document.getElementById('loanpay-int').value,'');await f.run('confirmPayInstallment()');assert.equal(f.run("calcAccBalance('a')"),2000);
 f.run("document.getElementById('loanpay-int').value='20'");await f.run('confirmPayInstallment()');assert.equal(f.run("calcAccBalance('a')"),1800);assert.equal(f.run('ST.loans[0].remaining'),820);assert.equal(f.run('totals(ST.tx).e'),20);assert.deepEqual(copy(f.run('loanDueItems(ST.loans[0]).slice(0,3).map(s=>s.left)')),[0,100,0]);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
});
test('paid due exposes actual account/date/source detail without being hidden behind the schedule overlay',async t=>{
 const f=await simpleLoan(t);await payLoan(f,100,0,0,25);f.run("openLoanSchedule('l');setLoanView('paid')");assert.equal(f.w.document.querySelectorAll('.loan-due-card:not(.loan-historical-card)').length,1);assert.match(f.w.document.querySelector('.loan-due-card:not(.loan-historical-card)').textContent,/۱۴۰۵\/۰۱\/۲۵/);assert.match(f.w.document.querySelector('.loan-due-card').textContent,/بانک آزمایشی/);
 f.run("openLoanReceipt(loanInstallments('l')[0].rows[0].id)");assert.equal(f.w.document.getElementById('loanschedulem').classList.contains('on'),false);assert.equal(f.w.document.getElementById('txdetailm').classList.contains('on'),true);assert.match(f.w.document.getElementById('txdetail-body').textContent,/بازگشت به اقساط/);
});

test('loan landing presents separate clickable cards for loans at the same bank, with no nested actions',async t=>{
 const f=await simpleLoan(t);f.run("ST.loans[0].bank='بانک نمونه';ST.loans.push({...JSON.parse(JSON.stringify(ST.loans[0])),id:'second',n:'وام دوم'});openLoanList()");
 assert.equal(f.w.document.querySelectorAll('.loan-entry-card').length,2);assert.equal(f.w.document.querySelectorAll('.loan-entry-card button').length,0);assert.match(f.w.document.querySelector('.loan-entry-card').textContent,/بانک نمونه/);
 const before=copy(f.run('ST'));f.run("Function(document.querySelector('.loan-entry-card').getAttribute('onclick')).call(document.querySelector('.loan-entry-card'))");assert.equal(f.run('scheduleLoanId'),'l');assert.equal(f.w.document.getElementById('loanm').classList.contains('on'),false);assert.deepEqual(copy(f.run('ST')),before);
});
test('all installments include declared historical rows and tracked dues without fictional amounts or dates',async t=>{
 const f=await simpleLoan(t);f.run("openLoanSchedule('l');setLoanView('all')");assert.equal(f.w.document.querySelectorAll('.loan-due-card').length,5);assert.equal(f.w.document.querySelectorAll('.loan-historical-card').length,3);assert.equal(f.w.document.querySelectorAll('.loan-historical-card [data-due]').length,0);
 const rows=f.w.document.querySelectorAll('.loan-historical-card');assert.match(rows[0].textContent,/قسط ۱/);assert.match(rows[2].textContent,/قسط ۳/);assert.match(rows[0].textContent,/مبلغ، تاریخ واقعی پرداخت و حساب به این قسط متصل نشده/);
 const before=copy(f.run('[ST.tx,ST.loans[0].schedule,calcAccBalance(\'a\'),totals(ST.tx),loansDebt()]'));await f.run('setHistoricalLoanConfirmation(2,false)');assert.deepEqual(copy(f.run('[ST.tx,ST.loans[0].schedule,calcAccBalance(\'a\'),totals(ST.tx),loansDebt()]')),before);assert.equal(f.run('loanProgress(ST.loans[0]).paid'),2);
 f.run("setLoanView('paid')");assert.equal(f.w.document.querySelectorAll('.loan-historical-card').length,2);f.run("setLoanView('history')");assert.equal(f.w.document.querySelectorAll('.loan-historical-card').length,3);
 await f.run('setHistoricalLoanConfirmation(2,true)');assert.equal(f.run('loanProgress(ST.loans[0]).paid'),3);assert.deepEqual(copy(f.run('[ST.tx,ST.loans[0].schedule,calcAccBalance(\'a\'),totals(ST.tx),loansDebt()]')),before);await f.run('doUndo()');assert.equal(f.run('loanProgress(ST.loans[0]).paid'),2);
});
test('historical confirmation cannot settle tracked installments and cancellation changes nothing',async t=>{
 const f=await simpleLoan(t);f.run("openLoanSchedule('l')");const before=copy(f.run('ST'));await f.run('setHistoricalLoanConfirmation(4,true)');assert.deepEqual(copy(f.run('ST')),before);
 f.w.confirm=()=>false;await f.run('setHistoricalLoanConfirmation(1,false)');assert.deepEqual(copy(f.run('ST')),before);
 assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),100);await payLoan(f,100);assert.equal(f.run('loanDueItems(ST.loans[0])[0].left'),0);assert.equal(f.run("calcAccBalance('a')"),1900);
});
test('baseline setup fills previously unknown history without regenerating financial schedules, and survives backup',async t=>{
 const f=await simpleLoan(t,{'loan-paid-count':'','loan-total-count':''});f.run("openLoanSchedule('l');openLoanHistoricalSetup();document.getElementById('loan-historical-count').value='3'");
 const before=copy(f.run('[ST.tx,ST.loans[0].schedule.map(s=>({id:s.id,y:s.y,m:s.m,day:s.day,a:s.a})),calcAccBalance(\'a\')]'));await f.run('saveLoanHistoricalSetup()');assert.equal(f.run('ST.loans[0].totalInstallments'),5);assert.deepEqual(copy(f.run('ST.loans[0].schedule.map(s=>s.number)')),[4,5]);assert.deepEqual(copy(f.run('[ST.tx,ST.loans[0].schedule.map(s=>({id:s.id,y:s.y,m:s.m,day:s.day,a:s.a})),calcAccBalance(\'a\')]')),before);
 await f.run('setHistoricalLoanConfirmation(1,false)');assert.doesNotThrow(()=>f.run('validateBackup(ST)'));const g=setup(t);await g.run('init()');g.w.__historyBackup=copy(f.run('ST'));await g.run('applyBackupObject(__historyBackup)');assert.deepEqual(copy(g.run('ST.loans[0].historicalUnconfirmed')),[1]);assert.equal(g.run("calcAccBalance('a')"),2000);
 assert.throws(()=>g.run('validateBackup({...ST,loans:ST.loans.map(l=>({...l,historicalUnconfirmed:[4]}))})'));assert.throws(()=>g.run('validateBackup({...ST,loans:ST.loans.map(l=>({...l,historicalUnconfirmed:[1,1]}))})'));
});
test('large history paginates and unknown history is never inferred for legacy detailed loans',async t=>{
 const f=await simpleLoan(t,{'loan-paid-count':'40','loan-total-count':'42'});f.run("openLoanSchedule('l');setLoanView('all')");assert.equal(f.w.document.querySelectorAll('.loan-due-card').length,24);f.run('loanViewLimit=48;renderLoanSchedule()');assert.equal(f.w.document.querySelectorAll('.loan-due-card').length,42);
 const g=setup(t);await g.run('init()');g.run(scheduledLoanBase);await configureLoan(g);g.run("openLoanSchedule('l');setLoanView('all')");assert.equal(g.run('loanHistoricalCount(ST.loans[0])'),0);assert.equal(g.w.document.querySelectorAll('.loan-historical-card').length,0);
});
test('total and previously-paid counts derive outstanding count while newer installments still require real account transactions',async t=>{
 const f=await simpleLoan(t,{'loan-left-count':''});assert.equal(f.run('ST.loans[0].schedule.length'),2);assert.equal(f.run('ST.loans[0].totalInstallments'),5);f.run("openLoanSchedule('l');setLoanView('history')");assert.equal(f.w.document.querySelectorAll('#loan-payment-bar button').length,0);
 const before=copy(f.run('ST.tx'));f.run("setLoanView('open');toggleLoanDueSelection(ST.loans[0].schedule[0].id,true)");assert.deepEqual(copy(f.run('ST.tx')),before);f.run('beginSelectedLoanPayment()');assert.deepEqual(copy(f.run('ST.tx')),before);await f.run('confirmPayInstallment()');assert.equal(f.run('ST.tx.filter(t=>t.loanId).length'),1);assert.equal(f.run("calcAccBalance('a')"),1900);
});

test('simple loan editing opens count, amount and date fields and corrects unknown historical totals without cash movement',async t=>{
 const f=await simpleLoan(t,{'loan-paid-count':'','loan-total-count':''});f.run("openLoanForm('l')");for(const id of ['loan-left-count','loan-total-count','loan-paid-count','loan-simple-amount','loan-simple-day','loan-simple-mon','loan-simple-year'])assert.equal(f.w.document.getElementById(id).disabled,false,id);
 const before=copy(f.run('[ST.tx,calcAccBalance(\'a\'),ST.loans[0].schedule]'));f.run("document.getElementById('loan-total-count').value='5'");await f.run('saveLoan()');assert.equal(f.run('ST.loans[0].paidBefore'),3);assert.equal(f.run('ST.loans[0].totalInstallments'),5);assert.deepEqual(copy(f.run('[ST.tx,calcAccBalance(\'a\')]')),before.slice(0,2));assert.deepEqual(copy(f.run('ST.loans[0].schedule.map(s=>s.id)')),before[2].map(s=>s.id));assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
});
test('confirmed edits change only unpaid planned amounts and dates while preserving completed installments and real payments',async t=>{
 const f=await simpleLoan(t);await payLoan(f,100);const settled=copy(f.run('ST.loans[0].schedule[0]')),rows=copy(f.run('ST.tx'));f.run("openLoanForm('l')");assert.equal(f.w.document.getElementById('loan-left-count').value,'1');f.run("document.getElementById('loan-simple-amount').value='125';document.getElementById('loan-simple-day').value='15';fillMon('loan-simple-mon',3)");await f.run('saveLoan()');
 assert.deepEqual(copy(f.run('ST.loans[0].schedule[0]')),settled);assert.deepEqual(copy(f.run('ST.tx')),rows);assert.equal(f.run("calcAccBalance('a')"),1900);assert.equal(f.run('ST.loans[0].schedule[1].a'),125);assert.equal(f.run('ST.loans[0].schedule[1].day'),15);assert.equal(f.run('ST.loans[0].schedule[1].m'),3);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
 await f.run('doUndo()');assert.equal(f.run('ST.loans[0].schedule[1].a'),100);assert.deepEqual(copy(f.run('ST.tx')),rows);
});
test('increasing or reducing remaining count preserves existing due IDs, paid dues and all allocations',async t=>{
 const f=await simpleLoan(t);await payLoan(f,100);const paidId=f.run('ST.loans[0].schedule[0].id'),openId=f.run('ST.loans[0].schedule[1].id'),rows=copy(f.run('ST.tx'));
 f.run("openLoanForm('l');document.getElementById('loan-left-count').value='3'");await f.run('saveLoan()');assert.equal(f.run('ST.loans[0].schedule.length'),4);assert.equal(f.run('ST.loans[0].totalInstallments'),7);assert.equal(f.run('ST.loans[0].schedule[0].id'),paidId);assert.equal(f.run('ST.loans[0].schedule[1].id'),openId);assert.deepEqual(copy(f.run('ST.tx')),rows);
 f.run("openLoanForm('l');document.getElementById('loan-left-count').value='1'");await f.run('saveLoan()');assert.equal(f.run('ST.loans[0].schedule.length'),2);assert.equal(f.run('ST.loans[0].totalInstallments'),5);assert.equal(f.run('ST.loans[0].schedule[0].id'),paidId);assert.equal(f.run('ST.loans[0].schedule[1].id'),openId);assert.deepEqual(copy(f.run('ST.tx')),rows);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
});
test('partial-payment protection rejects deletion or amount changes that would silently settle a due',async t=>{
 const f=await simpleLoan(t);f.run("payInstallment('l',false,'',ST.loans[0].schedule[1].id);document.getElementById('loanpay-amt').value='40';document.getElementById('loanpay-int').value='0'");await f.run('confirmPayInstallment()');const before=copy(f.run('ST'));
 f.run("openLoanForm('l');document.getElementById('loan-left-count').value='1'");await f.run('saveLoan()');assert.deepEqual(copy(f.run('ST')),before);assert.match(f.w.document.getElementById('loan-edit-error').textContent,/پرداخت ناقص/);
 f.run("openLoanForm('l');document.getElementById('loan-simple-amount').value='40'");await f.run('saveLoan()');assert.deepEqual(copy(f.run('ST')),before);assert.match(f.w.document.getElementById('loan-edit-error').textContent,/بدون تراکنش/);
 f.run("openLoanForm('l');document.getElementById('loan-simple-amount').value='120'");await f.run('saveLoan()');assert.equal(f.run('loanDueItems(ST.loans[0])[1].left'),80);assert.deepEqual(copy(f.run('ST.tx')),before.tx);
});
test('cancelled, stale and inconsistent edits are inert, while untouched custom schedule values stay intact',async t=>{
 const f=await simpleLoan(t);f.run("ST.loans[0].schedule[1].a=140;ST.loans[0].schedule[1].day=19;openLoanForm('l')");const before=copy(f.run('ST'));f.w.confirm=()=>false;f.run("document.getElementById('loan-simple-amount').value='120'");await f.run('saveLoan()');assert.deepEqual(copy(f.run('ST')),before);f.w.confirm=()=>true;
 f.run("openLoanForm('l');document.getElementById('loan-paid-count').value='4'");await f.run('saveLoan()');assert.equal(f.run('ST.loans[0].schedule[1].a'),140);assert.equal(f.run('ST.loans[0].schedule[1].day'),19);assert.deepEqual(copy(f.run('ST.tx')),before.tx);
 f.run("openLoanForm('l');document.getElementById('loan-total-count').value='2';document.getElementById('loan-paid-count').value='5'");const valid=copy(f.run('ST'));await f.run('saveLoan()');assert.deepEqual(copy(f.run('ST')),valid);
 f.run("openLoanForm('l');ST.loans[0].note='تغییر همزمان';document.getElementById('loan-n').value='ویرایش قدیمی'");await f.run('saveLoan()');assert.equal(f.run('ST.loans[0].n'),valid.loans[0].n);assert.match(f.w.document.getElementById('loan-edit-error').textContent,/دوباره باز کنید/);
});
test('settled simple loan can be renamed without new cash entries and new planned dues start after its last due',async t=>{
 const f=await simpleLoan(t);await payLoan(f,200,0,1,5,true);const rows=copy(f.run('ST.tx'));f.run("openLoanForm('l');document.getElementById('loan-n').value='عنوان اصلاح‌شده'");await f.run('saveLoan()');assert.equal(f.run('ST.loans[0].n'),'عنوان اصلاح‌شده');assert.deepEqual(copy(f.run('ST.tx')),rows);
 f.run("openLoanForm('l')");assert.equal(f.w.document.getElementById('loan-simple-mon').value,'3');f.run("document.getElementById('loan-left-count').value='1'");await f.run('saveLoan()');assert.equal(f.run('ST.loans[0].schedule[2].m'),3);assert.equal(f.run('ST.loans[0].schedule[0].a'),100);assert.deepEqual(copy(f.run('ST.tx')),rows);assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
});
test('a payment arriving during loan editing invalidates the stale form even when the loan scalar fields stay unchanged',async t=>{
 const f=await simpleLoan(t);f.run("openLoanForm('l');const pendingEditScalar=JSON.stringify(ST.loans[0]);const liveLoan=ST.loans[0];postLoanPayment(liveLoan,25,0,{y:1405,m:1,d:5},'a',[{dueId:liveLoan.schedule[0].id,a:25}]);document.getElementById('loan-simple-amount').value='120'");assert.equal(f.run('JSON.stringify(ST.loans[0])===pendingEditScalar'),true);const before=copy(f.run('ST'));await f.run('saveLoan()');assert.deepEqual(copy(f.run('ST')),before);assert.match(f.w.document.getElementById('loan-edit-error').textContent,/دوباره باز کنید/);
});

test('balance correction preserves history and excludes adjustment from income and cashflow',async t=>{
 const f=setup(t);await f.boot();f.run(`ST.accounts=[{id:'probe',bank:'آزمایشی',initBalance:0}];ST.tx=[{id:'old',tp:'income',cat:'i1',a:1000,accId:'probe',day:1,m:0,y:1405}];rDash=()=>{};rTx=()=>{};`);
 const old=f.run('JSON.stringify(ST.tx[0])');f.run(`openBalanceCorrection('probe');document.getElementById('balancecorrection-amount').value='۷۵۰'`);await f.run('saveBalanceCorrection()');
 assert.equal(f.run("calcAccBalance('probe')"),750);assert.equal(f.run('JSON.stringify(ST.tx[0])'),old);assert.equal(f.run('isPnL(ST.tx[1])'),false);assert.equal(f.run('cashFlowEntry(ST.tx[1],ST.tx[1].m,ST.tx[1].y)'),false);
 f.run(`openBalanceCorrection('probe');document.getElementById('balancecorrection-amount').value='۷۵۰'`);await f.run('saveBalanceCorrection()');assert.equal(f.run('ST.tx.length'),2);
 f.run(`openBalanceCorrection('probe');document.getElementById('balancecorrection-amount').value='abc'`);await f.run('saveBalanceCorrection()');assert.equal(f.run('ST.tx.length'),2);
 f.run(`document.getElementById('balancecorrection-amount').value='900';ST.tx[0].a=1100`);await f.run('saveBalanceCorrection()');assert.equal(f.run('ST.tx.length'),2);assert.match(f.w.document.getElementById('balancecorrection-error').textContent,/تغییر/);
});
test('modal scroll lock persists through stacked sheets and restores previous page position',async t=>{
 const f=setup(t);let restored;f.w.scrollTo=(x,y)=>restored=y;Object.defineProperty(f.w,'scrollY',{value:230});
 f.run(`document.getElementById('transm').classList.add('on');syncModalScroll()`);assert.equal(f.w.document.body.style.top,'-230px');
 f.run(`document.getElementById('accm').classList.add('on');cls('transm');syncModalScroll()`);assert.equal(f.w.document.body.style.position,'fixed');
 f.run(`cls('accm');syncModalScroll()`);assert.equal(f.w.document.body.style.position,'');assert.equal(restored,230);
});
test('connection badge requires successful read and never claims destination import',async t=>{
 const f=setup(t);
 f.run(`ghOn=()=>true;ghCfg=()=>({owner:'example',repo:'demo',token:'mock'});verifyPrivate=async()=>{};ghFetch=async()=>({ok:true,json:async()=>({type:'file',sha:'a'.repeat(40),encoding:'base64',content:ghB64(JSON.stringify({items:{}}))})})`);
 const badge=f.w.document.getElementById('bridge-body');badge.innerHTML='<div id="bridge-access"></div>';
 const ok=()=>badge.querySelector('#bridge-access').classList.contains('ok');
 await f.run("checkBridgeAccess('sarafi')");assert.equal(ok(),false);
 await f.run(`(async()=>{
   const l=await FxChannel.derive(FxChannel.generate(),CostLink.destination());
   await FxChannel.bind(l,()=>true);
   await checkBridgeAccess('sarafi');
 })()`);
 assert.equal(ok(),false);
 await f.run(`(async()=>{
   const l=await FxChannel.load(CostLink.destination());
   const content=await FxChannel.seal(l,'proof',{purpose:'pair'});
   ghFetch=async()=>({ok:true,json:async()=>({type:'file',sha:'a'.repeat(40),encoding:'base64',content})});
   await checkBridgeAccess('sarafi');
 })()`);
 assert.ok(ok());
 f.run(`ghFetch=async()=>({ok:true,json:async()=>({type:'file'})})`);await f.run("checkBridgeAccess('sarafi')");assert.equal(f.w.document.getElementById('bridge-access').classList.contains('ok'),false);
 f.run(`ghFetch=async()=>({ok:false,status:403})`);await f.run("checkBridgeAccess('sarafi')");assert.equal(f.w.document.getElementById('bridge-access').classList.contains('ok'),false);
});

test('renamed category is primary in old rows; historical alias descriptions remain intact in data',async t=>{
 const f=setup(t);await f.run('init()');f.run(dailyBase+`ST.tx=[{id:'oldcat',tp:'expense',cat:'e2',a:50,accId:'a',day:2,m:0,y:1405,dsc:ST.cats.expense.find(c=>c.id==='e2').n}];openCatMgr('expense');openCat('expense','e2');document.getElementById('cnm').value='خواربار'`);
 const before=f.run('JSON.stringify(ST.tx)');await f.run('saveCat()');assert.equal(f.run('JSON.stringify(ST.tx)'),before);
 const markup=f.run('txHtml(ST.tx[0])');assert.match(markup,/خواربار/);assert.doesNotMatch(markup,/سوپرمارکت/);
 assert.match(f.w.document.getElementById('cat-save-feedback').textContent,/ذخیره شد/);
 f.run(`ST.tx[0].dsc='خرید برای مهمانی'`);assert.match(f.run('txHtml(ST.tx[0])'),/خرید برای مهمانی/);
});
test('category saves show progress, block double submission and expose failure without closing editor',async t=>{
 const f=setup(t);await f.run('init()');f.run(`openCat('expense');document.getElementById('cnm').value='دسته آزمایشی';sv=()=>new Promise((resolve,reject)=>{window.finishCategory=resolve;window.failCategory=reject})`);
 const count=f.run('ST.cats.expense.length'),saving=f.run('saveCat()');assert.equal(f.w.document.getElementById('cat-save-button').disabled,true);
 await f.run('saveCat()');assert.equal(f.run('ST.cats.expense.length'),count+1);f.w.failCategory(Error('test failure'));await saving;
 assert.equal(f.run('ST.cats.expense.length'),count);assert.equal(f.w.document.getElementById('cat-save-button').disabled,false);assert.equal(f.w.document.getElementById('catm').classList.contains('on'),true);assert.match(f.w.document.getElementById('cat-save-error').textContent,/ذخیره دسته انجام نشد/);
 f.run(`document.getElementById('cnm').value=''`);await f.run('saveCat()');assert.equal(f.w.document.getElementById('cat-save-error').hidden,false);
});

test('report month navigation, category bars and both six-month trends follow selected historical period without changing data',async t=>{
 const f=setup(t);await f.run('init()');f.run(dailyBase+`SY=1404;SM=0;ST.tx=[{id:'report1',tp:'expense',cat:'e2',a:80,accId:'a',day:1,m:0,y:1404},{id:'report2',tp:'expense',cat:'e7',a:20,accId:'a',day:2,m:0,y:1404}];rRep()`);
 const before=f.run('JSON.stringify(ST)');assert.equal(f.w.document.querySelector('#report-period option:checked').textContent,'فروردین ۱۴۰۴');assert.match(f.w.document.getElementById('report-trend-period').textContent,/آبان ۱۴۰۳ تا فروردین ۱۴۰۴/);
 assert.match(f.w.document.getElementById('report-categories').textContent,/۸۰٪/);assert.equal(f.w.document.querySelector('[data-report-view=month]').firstElementChild.id,'report-overview');assert.equal(f.w.document.querySelectorAll('#report-cashflow h3').length,1);
 assert.ok(f.w.document.querySelector('#assetTrend button[onclick="openAssetRows(0,1404)"]'));
 f.run('shiftReportMonth(-1)');assert.equal(f.run('SM'),11);assert.equal(f.run('SY'),1403);f.run('shiftReportMonth(1)');assert.equal(f.run('JSON.stringify(ST)'),before);
 f.run("selectReportPeriod('1404_1.5')");assert.equal(f.run('SM'),0);
 f.run("openReportRows('expense',SM,SY,'e2')");assert.equal(f.run('ledgerEntries(ledgerQuery).length'),1);
});
test('report empty comparison avoids fabricated percentages and installment cash drilldown excludes internal transfers',async t=>{
 const f=setup(t);await f.run('init()');f.run(dailyBase+`SY=1404;SM=2;ST.tx=[];rRep()`);assert.match(f.w.document.getElementById('trend-comparison').textContent,/داده کافی/);assert.match(f.w.document.getElementById('report-categories').textContent,/ثبت نشده/);
 f.run(`ST.tx=[{id:'p',tp:'expense',cat:'loan',nature:'loanPrincipal',a:90,loanId:'l',accId:'a',day:1,m:2,y:1404},{id:'i',tp:'expense',cat:'e8',nature:'operating',a:10,loanId:'l',accId:'a',day:1,m:2,y:1404},{id:'tr',tp:'expense',cat:'transfer',isTransfer:true,a:50,accId:'a',day:1,m:2,y:1404}];rRep();openInstallmentCashRows()`);
 assert.equal(f.run('ledgerEntries(ledgerQuery).length'),2);assert.match(f.w.document.getElementById('ledger-summary').textContent,/۱۰۰ تومان/);assert.equal(f.run('totals(getTx(SM,SY)).e'),10);
});

const pair44=`ST.accounts=['a','b','c','d'].map(id=>({id,bank:id,initBalance:0}));ST.tx=[];
const row=(id,accId,tp,tid,a=100)=>({id,accId,tp,a,day:5,m:1,y:1405,isTransfer:true,cat:'transfer',...(tid?{transferId:tid}:{})});
ST.tx=[row('out','a','expense','pair'),row('in','b','income','pair')];`;
const statement44=`STI={pkg:{acctNo:'fixture',period:{from:{y:1405,m:1,d:1},to:{y:1405,m:1,d:5}},opening:{y:1405,m:1,d:1,a:1000},closing:900,accounts:{dest:{bank:'b'}},rows:[{n:1,date:{y:1405,m:1,d:5},dir:'out',a:100,nature:'ignore'}]},mainId:'a',choice:{},keepOrphan:{},fix:true};`;
test('statement ignore, re-import and wrong destination preserve both accounts; gross withdrawal includes the existing fee',async t=>{
 const f=setup(t);await f.run('init()');f.run(pair44+statement44);
 await f.run('stmtCommit()');await f.run('stmtCommit()');
 assert.deepEqual(copy(f.run("[calcAccBalance('a'),calcAccBalance('b'),ST.tx.filter(internalLeg).length]")),[900,100,2]);
 f.run("STI.pkg.rows[0].nature='transfer';STI.pkg.rows[0].other='dest';STI.pkg.accounts.dest.bank='c'");
 assert.equal(f.run('stmtBuild().S'),null);
 f.run("STI.pkg.accounts.dest.bank='b';writeFee('pair',5,'a',5,1,1405);STI.pkg.rows[0].a=105;STI.pkg.closing=895");
 await f.run('stmtCommit()');await f.run('stmtCommit()');
 assert.deepEqual(copy(f.run("[calcAccBalance('a'),calcAccBalance('b'),totals(ST.tx.filter(t=>!t.isOpening)).e,ST.tx.filter(internalLeg).length]")),[895,100,5,2]);
});
test('ambiguous legacy legs cannot be deleted or edited until a specific counterpart is confirmed',async t=>{
 const f=setup(t);await f.run('init()');f.run(pair44+"ST.tx=[row('out','a','expense'),row('wrong','d','income'),row('other','c','expense'),row('right','b','income')];openTransfer('out');");
 assert.equal(f.run('findTransferPair(ST.tx[0])'),null);assert.equal(f.w.document.getElementById('dtransb').disabled,true);
 await f.run('delTransfer()');assert.equal(f.run('ST.tx.length'),4);
 f.run("document.querySelector('#trans-pair-choice').value='right'");await f.run("document.querySelector('#trans-repair button').onclick()");
 assert.equal(f.run('findTransferPair(ST.tx[0]).id'),'right');await f.run('delTransfer()');
 assert.deepEqual(copy(f.run('ST.tx.map(t=>t.id)')),['wrong','other']);
});
test('quick transfer charges just the fee; edit updates queued exchange amount and delete cancels dispatch',async t=>{
 const f=setup(t);await f.run('init()');f.run(pair44+`ST.tx=[];openQuick();qaTp('transfer');const put=(id,v)=>document.getElementById(id).value=v;
 put('qa-from','a');put('qa-to','b');put('qa-amt','1000');put('qa-fee','۵');`);
 await f.run('Promise.all([qaSave(),qaSave()])');assert.deepEqual(copy(f.run("[calcAccBalance('a'),calcAccBalance('b'),totals(ST.tx).e]")),[-1005,1000,5]);
 f.run("const debit=ST.tx.find(t=>internalLeg(t)&&t.tp==='expense');ST.sarafiOutbox=[{id:'q',sourceTxId:debit.id,a:1000}];openTransfer(debit.id);put('trans-from','a');put('trans-to','b');put('trans-fee','7');put('trans-amt','1500')");
 await f.run('doTransfer()');assert.deepEqual(copy(f.run("[calcAccBalance('a'),calcAccBalance('b'),totals(ST.tx).e,ST.sarafiOutbox[0].a]")),[-1507,1500,7,1500]);
 f.run('sarafiFlushing=true');await f.run('delTransfer()');assert.equal(f.run('ST.tx.length'),3);f.run('sarafiFlushing=false');await f.run('delTransfer()');
 assert.deepEqual(copy(f.run('[ST.tx.length,ST.sarafiOutbox.length]')),[0,0]);
});
test('gross SMS attaches to a funded transfer only on user confirmation; second receipt does not create income',async t=>{
 const f=setup(t);await f.run('init()');f.run(pair44+`writeFee('pair',5,'a',5,1,1405);ST.smsKeys={ka:'a',kb:'b'};ST.smsQueue=[['ka',105,'expense'],['kb',100,'income']].map(([key,a,tp],i)=>({id:'q'+i,hash:'h'+i,raw:'receipt '+i,p:{keys:[key],a,tp,d:{y:1405,m:1,d:5}}}));smsqIdx=0;openSmsQueue()`);
 assert.equal(f.w.document.getElementById('smsq-transfer-existing').value,'out');assert.match(f.w.document.querySelector('#smsq-savebar button').textContent,/اتصال/);
 assert.equal(f.run('ST.tx.filter(t=>t.src).length'),0);await f.run('smsqSave()');await f.run('smsqSave()');
 assert.deepEqual(copy(f.run("[ST.smsQueue.length,ST.tx.length,calcAccBalance('a'),calcAccBalance('b'),totals(ST.tx).i,totals(ST.tx).e]")),[0,3,-105,100,0,5]);
 f.run("openTxDetails('out')");const detail=f.w.document.getElementById('txdetail-body').textContent;assert.match(detail,/receipt 0/);assert.match(detail,/receipt 1/);
});
test('mixed-day bank snapshot shows uncertainty and opens only the corresponding account and day',async t=>{
 const f=setup(t);await f.run('init()');f.run(pair44+`ST.tx.push({id:'a2',tp:'expense',accId:'a',a:30,day:5,m:1,y:1405},{id:'a3',tp:'income',accId:'a',a:1000,day:4,m:1,y:1405});ST.bankBal={a:{d:{y:1405,m:1,d:5},bal:900,delta:-100}};openBalIssues()`);
 assert.match(f.w.document.getElementById('balm-body').textContent,/ترتیب نامشخص/);assert.doesNotMatch(f.w.document.getElementById('balm-body').textContent,/اصلاح موجودی اولیه/);
 f.run("openBankDay('a')");assert.deepEqual(copy(f.run("ledgerEntries(ledgerQuery).map(t=>t.id).sort()")),['a2','out']);
});
test('transfer filter and account inflows differ from P&L: principal is only a cash outflow',async t=>{
 const f=setup(t);await f.run('init()');f.run(pair44+"ST.tx.push({id:'prin',tp:'expense',a:25,accId:'a',nature:'loanPrincipal',dsc:'principal-only',y:1405,m:1,day:5});setTxFilter('expense')");
 assert.doesNotMatch(f.w.document.getElementById('txl').textContent,/principal-only/);
 f.run("setTxAccFilter('a')");assert.equal(f.w.document.querySelectorAll('#txl .txi').length,2);
 f.run("setTxAccFilter('');setTxFilter('transfer')");assert.equal(f.w.document.querySelectorAll('#txl .txi').length,1);
});
test('old pending exchange instructions with a missing source stay unsent; a new gross SMS can post its net and fee separately',async t=>{
 const f=setup(t);await f.run('init()');f.run(pair44+"ST.tx=[];ST.sarafiOutbox=[{id:'orphan',sourceTxId:'missing',kind:'pay',a:100}];ghOn=()=>true;let calls=0;ghInboxUpdate=async()=>{calls++;return true;}");
 assert.equal(await f.run('sendSarafiOutbox()'),0);assert.equal(f.run('calls'),0);
 f.run("ghOn=()=>false;ST.smsKeys={ka:'a'};ST.smsQueue=[{id:'q',hash:'h',raw:'gross',p:{keys:['ka'],a:105,tp:'expense',d:{y:1405,m:1,d:5}}}];smsqIdx=0;openSmsQueue();smsqSetTp('transfer');document.getElementById('smsq-acc2').value='b';document.getElementById('smsq-fee').value='5'");await f.run('smsqSave()');
 assert.deepEqual(copy(f.run("[calcAccBalance('a'),calcAccBalance('b'),totals(ST.tx).e,ST.smsQueue.length]")),[-105,100,5,0]);
});

test('monthly investment trend counts only confirmed portfolio-boundary flows and drills into the same signed amounts',async t=>{
 const f=setup(t);await f.run('init()');f.run(`today=()=>({y:1405,m:1,d:12});SY=1405;SM=0;
 ST.accounts=['bank','fund','gold','other'].map(id=>({id,bank:id,kind:['gold','fund'].includes(id)?'invest':'bank',archived:id==='gold'}));ST.tx=[];
 const tr=(id,from,to,a,day=1)=>['expense','income'].forEach((tp,i)=>ST.tx.push({id:id+i,accId:i?to:from,tp,a,day,m:0,y:1405,isTransfer:true,transferId:id}));
 tr('a','bank','fund',800);tr('b','gold','bank',90);tr('c','fund','gold',400);tr('d','other','bank',200);tr('future','bank','gold',500,18);
 ST.tx.push({id:'v',accId:'gold',tp:'expense',a:30,day:1,m:0,y:1405,nature:'revaluation'},{id:'unpaired',accId:'fund',tp:'income',a:72,day:1,m:0,y:1405,isTransfer:true});
 const saved=JSON.stringify(ST);rRep();switchTrend('invest')`);
 for(const [key,ids,amount] of [['incoming',['a1'],'۸۰۰'],['outgoing',['b0'],'۹۰'],['net',['a1','b0'],'۷۱۰'],['value',['v'],'-۳۰']]){
  f.run("openTrendInvestment('"+key+"')");assert.deepEqual(copy(f.run('ledgerEntries(ledgerQuery).map(x=>x.id).sort()')),ids);
  assert.ok(f.w.document.getElementById('ledger-summary').textContent.includes(amount));
 }
 f.run("showReportView('investTrend');showReportView('month');selectTrendMonth(trendAnchor)");
 assert.match(f.w.document.querySelector('#bch button[aria-pressed=true]').getAttribute('aria-label'),/سرمایه‌گذاری ۸۰۰ تومان/);
 assert.equal(f.w.document.querySelector('#invest-overlay'),null);assert.equal(f.w.document.querySelector('#report-loan-note').closest('[data-report-view]').dataset.reportView,'budget');assert.equal(f.w.document.querySelectorAll('.invest-bar').length,6);assert.match(f.w.document.querySelector('#trend-readout').textContent,/سرمایه‌گذاری۸۰۰ تومان/);
 assert.deepEqual(copy(f.run('totals(reportPeriodRows(0,1405))')),{i:0,e:0,b:0});f.run("switchTrend('invest')");
 assert.match(f.w.document.querySelector('#trend-detail').textContent,/طرف مقابل/);assert.equal(f.run('JSON.stringify(ST)===saved'),true);
});
test('selecting a month keeps the six month window across Nowruz and aligns totals, categories and day cutoff',async t=>{
 const f=setup(t);await f.run('init()');f.run(`today=()=>({y:1405,m:1,d:12});SY=1405;SM=0;ST.tx=Array.from({length:7},(_,i)=>({id:'c'+i,tp:'expense',a:i+1,y:1405,m:0,day:1,cat:'e'+i}));
 ST.tx.push({id:'later',tp:'expense',a:900,day:13,m:0,y:1405,cat:'e0'},{id:'old',tp:'income',a:45,day:20,m:11,y:1404,cat:'s1'});rRep()`);
 const d=f.w.document,anchor=f.run('trendAnchor');assert.equal(d.querySelectorAll('#bch button').length,6);assert.match(d.querySelector('#bch [aria-pressed=true]').textContent,/تا امروز/);
 assert.match(d.querySelector('#report-categories summary').textContent,/۳ تومان/);f.run('selectTrendMonth(trendAnchor)');assert.match(d.querySelector('#trend-readout').textContent,/۲۸ تومان/);assert.match(d.querySelector('#trend-comparison').textContent,/۲۸ تومان/);
 f.run("openReportRows('expense')");assert.equal(f.run('ledgerEntries(ledgerQuery).length'),7);
 assert.ok(d.querySelector('#report-categories').nextElementSibling===d.querySelector('#report-trend'));
 f.run('selectTrendMonth(trendAnchor-1)');assert.equal(f.run('SY'),1404);assert.equal(f.run('SM'),11);assert.equal(f.run('trendAnchor'),anchor);
 assert.match(d.querySelector('#bch [aria-pressed=true]').getAttribute('aria-label'),/۴۵ تومان/);assert.match(d.querySelector('#trend-comparison').textContent,/هزینه ثبت نشده/);assert.match(d.querySelector('#report-categories').textContent,/ثبت نشده/);assert.equal(d.querySelector('#report-period').value,'1404_11');
 f.run("switchTrend('invest');shiftReportMonth(-1)");assert.equal(f.run('trendAnchor'),anchor-2);assert.match(d.querySelector('#trend-detail').textContent,/شناسایی نشد/);
});

test('matched-day averages across Nowruz: selected month and future expenses excluded, category increase opens the same ledger',async t=>{
 const f=setup(t);await f.run('init()');f.run(dailyBase+`today=()=>({y:1405,m:1,d:15});SY=1405;SM=0;
 const add=(id,y,m,day,a,cat='food',tp='expense')=>ST.tx.push({id,y,m,day,a,cat,tp,accId:'a'});
 for(const m of [9,10,11]){add('food'+m,1404,m,10,60);add('bus'+m,1404,m,10,15,'bus');add('late'+m,1404,m,20,500);}
 add('foodNow',1405,0,15,80);add('busNow',1405,0,12,10,'bus');add('future',1405,0,16,300);add('next',1405,1,1,400);
 const before=JSON.stringify(ST);rRep();setTrendAverage('expense');`);
 assert.match(f.w.document.querySelector('#avg-key').textContent,/۷۵ تومان · تا روز ۱۵/);assert.match(f.w.document.querySelector('#trend-comparison').textContent,/۲۰٪ بیشتر/);
 assert.equal(f.w.document.querySelectorAll('.avg-rule').length,6);
 assert.equal(f.w.document.querySelector('#category-insight').dataset.cat,'food');
 f.run("openReportRows('expense',SM,SY,'food')");assert.match(f.w.document.querySelector('#ledger-bench').textContent,/۶۰ تومان/);
 assert.deepEqual(copy(f.run("ledgerEntries(ledgerQuery).map(x=>x.id)")),['foodNow']);
 assert.equal(f.run('cashFlowSummary().outgoing'),90);
 f.run("openReportRows('expense',null,1405)");assert.equal(f.run('ledgerEntries(ledgerQuery).length'),2);
 assert.equal(f.run('assetsAt(0,1405,true)'),-1815);assert.equal(f.run('JSON.stringify(ST)===before'),true);
 f.run("ST.tx=ST.tx.filter(t=>t.m!==10||t.day>15);renderReportTrend(trendAnchor)");
 assert.match(f.w.document.querySelector('#trend-comparison').textContent,/داده کافی/);
});
test('one optional full-month mean switches series without counting internal transfers; missing category baseline never invents percentage',async t=>{
 const f=setup(t);await f.run('init()');f.run(dailyBase+`today=()=>({y:1405,m:6,d:8});SY=1405;SM=3;
 for(let m=0;m<4;m++)for(const [tp,a] of [['income',200],['expense',100]])ST.tx.push({id:tp+m,y:SY,m,day:4,tp,a,cat:m===3?'new':'old',accId:'a'});
 ST.tx.push({id:'move',y:SY,m:2,day:4,tp:'expense',a:5000,cat:'transfer',isTransfer:true,accId:'a'});rRep();setTrendAverage('expense');`);
 const d=f.w.document;assert.match(d.querySelector('#avg-key').textContent,/۱۰۰ تومان/);assert.equal(d.querySelectorAll('#bch button')[5].querySelectorAll('.avg-rule').length,1);
 f.run("setTrendAverage('income')");assert.match(d.querySelector('#avg-key').textContent,/۲۰۰ تومان/);
 f.run("openReportRows('expense',3,1405,'new')");assert.doesNotMatch(d.querySelector('#ledger-bench').textContent,/٪|Infinity|NaN/);
 f.run("switchTrend('invest')");assert.equal(d.querySelectorAll('.avg-rule').length,0);assert.equal(d.querySelector('#avg-wrap').hidden,true);
});
test('installment coverage uses due dates and linked payment dates as of report end; the historical month does not borrow later payments',async t=>{
 const f=setup(t);await f.run('init()');f.run(dailyBase+`today=()=>({y:1405,m:3,d:15});ST.loans=[{id:'l',schedule:[{id:'may',a:100,y:1405,m:1,day:28},{id:'june',a:100,y:1405,m:2,day:10},{id:'later',a:90,y:1405,m:2,day:20}]},{id:'legacy',remaining:500}];
 const add=(id,m,day,dueId,a)=>ST.tx.push({id,installmentId:id,loanId:'l',tp:'expense',cat:'loan',nature:'loanUnsplit',a,y:1405,m,day,accId:'a',dueAllocations:[{dueId,a}]});
 add('partial',1,28,'may',40);add('paid-late',2,2,'may',60);add('early',1,29,'june',25);add('future',2,16,'june',75);SM=2;SY=1405;rRep();`);
 assert.deepEqual(copy(f.run('installmentCoverage(1,1405)')),{due:100,paid:40,left:60});
 assert.deepEqual(copy(f.run('installmentCoverage(2,1405)')),{due:100,paid:25,left:75});
 assert.equal(f.w.document.querySelector('#dues-progress').value,25);assert.equal(f.run("cashFlowSummary().outgoing"),60);
 assert.equal(f.run('installmentCoverage(3,1405)'),null);
});

test('report navigation shows one scope, retains month and active sub-tab, normalizes legacy aliases, labels full-history export and never edits the ledger',async t=>{
 const f=setup(t);await f.run('init()');f.run(dailyBase+"SY=1405;SM=3;ST.budgets={};ST.budgetMonths={};ST.accounts=[];nav(3);");
 const d=f.w.document,p=d.querySelector('#report-view'),snap=f.run('JSON.stringify(ST)'),visible=()=>[...d.querySelectorAll('[data-report-view]')].filter(x=>!x.hidden).map(x=>x.dataset.reportView);
 assert.deepEqual(visible(),['month']);assert.equal(d.querySelector('#avg-controls').open,false);
 for(const v of ['budget','wealth','year','month']){
  p.value=v;f.run("showReportView(document.getElementById('report-view').value)");assert.deepEqual(visible(),[v]);
  assert.equal(d.querySelector('#report-date').hidden,false);
  assert.equal(d.querySelector('[data-period-kind=year]').hidden,v!=='year');assert.equal(d.querySelector('#report-period').value,'1405_3');
 }
 for(const [legacy,expected] of [['cash','budget'],['savings','wealth'],['assets','wealth'],['investTrend','wealth']]){
  f.run(`showReportView('${legacy}')`);assert.deepEqual(visible(),[expected]);
 }
 assert.equal(d.querySelector('#report-budget-empty').hidden,false);assert.equal(d.querySelector('#report-assets-empty').hidden,false);
 f.run("showReportView('year');selectReportPeriod('1404_3')");assert.deepEqual(visible(),['year']);assert.match(d.querySelector('#ys').textContent,/۱۴۰۴/);
 assert.match(d.querySelector('[data-report-view=year] button[onclick="exportCSV()"]').textContent,/همه/);
 f.run('nav(0);nav(3)');assert.deepEqual(visible(),['year']);assert.equal(d.querySelector('#report-period').value,'1404_3');assert.equal(f.run('JSON.stringify(ST)'),snap);
});

test('home, chart and expense ledger share the same cutoff; category history separates unknown periods and the selected budget',async t=>{
 const f=setup(t);await f.run('init()');f.run(dailyBase+`NW_SHOW=true;today=()=>({y:1405,m:1,d:10,wd:'شنبه'});SY=1405;SM=0;ST.budgetMonths={'1405_0':{food:180},'1404_11':{food:70}};
 const add=(id,y,m,day,a,cat,tp='expense',extra={})=>ST.tx.push({id,y,m,day,a,cat,tp,accId:'a',...extra});
 for(const m of [9,10,11]){add('old'+m,1404,m,1,50,'food');add('last'+m,1404,m,20,90,'food');}
 add('bus',1404,8,2,30,'bus');add('now',1405,0,9,130,'food');add('pay',1405,0,7,300,'s1','income');add('tomorrow',1405,0,11,700,'food');add('futurePay',1405,0,11,500,'s1','income');add('internal',1405,0,6,240,'food','expense',{isTransfer:true});add('futureLoan',1405,0,12,65,'loan','expense',{nature:'loanUnsplit'});
 const snapshot=JSON.stringify(ST);rDash();nav(3)`);
 const d=f.w.document,txt=id=>d.querySelector(id).textContent;
 assert.equal(txt('#di'),'۳۰۰');assert.equal(txt('#de'),'۱۳۰');assert.match(txt('#home-month-net'),/۱۷۰ تومان/);assert.doesNotMatch(txt('#home-month-net'),/اقساط تفکیک‌نشده ·|موقت/);
 assert.match(txt('#report-overview'),/پس‌انداز واقعی: ۵۷٪/);assert.match(txt('#report-overview'),/\+۱۷۰ ت/);
 assert.ok(d.querySelectorAll('#trend-readout button').length>=3);assert.match(txt('#trend-readout'),/۱۳۰ تومان/);assert.match(txt('#trend-readout'),/۳۰۰ تومان/);
 assert.equal(d.querySelector('#category-insight').closest('details'),null);assert.match(txt('#category-insight'),/۸۰ تومان/);assert.match(txt('#category-insight'),/همین بازه/);
 f.run("openReportRows('expense',SM,SY,'food')");const bars=[...d.querySelectorAll('.category-history-row')].map(e=>e.textContent);
 assert.equal(bars.length,6);assert.match(bars[0],/بدون ثبت هزینه/);assert.match(bars[1],/۰ تومان/);assert.match(bars[4],/۱۴۰ تومان/);assert.match(bars[5],/تا امروز.*۱۳۰ تومان/);
 assert.match(txt('#category-history p'),/۱۸۰ تومان/);assert.match(txt('#ledger-summary'),/۱۳۰ تومان/);assert.deepEqual(copy(f.run('ledgerEntries(ledgerQuery).map(t=>t.id)')),['now']);
 f.run("openReportRows('income')");assert.equal(d.querySelector('#category-history').hidden,true);
 f.run("selectTrendMonth(trendAnchor-1);openReportRows('expense',SM,SY,'food')");assert.match(txt('#category-history p'),/۷۰ تومان/);assert.match(txt('#ledger-summary'),/۱۴۰ تومان/);assert.equal(f.run('JSON.stringify(ST)===snapshot'),true);
});

test('expense use is optional and survives edits and backup without changing amounts or category IDs',async t=>{
 const f=setup(t);await f.run('init()');f.run(dailyBase+`const td=today();SY=td.y;SM=td.m-1;ST.tx=[{id:'legacy',tp:'expense',cat:'e7',a:20,day:1,m:SM,y:SY,accId:'a'}];openQuick();qaCatPick('e7');document.getElementById('qa-amt').value='80';document.getElementById('qa-acc').value='a';document.getElementById('qa-use').value='durable'`);await f.run('qaSave()');
 const tx=f.run('ST.tx[1].id');f.w.key49=tx;
 f.run("openReportRows('expense')");let split=f.w.document.getElementById('expense-split');assert.match(split.textContent,/خرید بادوام۸۰ تومان/);assert.match(split.textContent,/هزینهٔ جاری۲۰ تومان/);
 f.run("edTx(key49);document.getElementById('t-use').value='current'");await f.run("finishSaveTx(80,'e7','',td.d,SM,SY,'a')");
 const backup=copy(f.run('ST'));f.w.back49=backup;await f.run('applyBackupObject(back49)');assert.equal(f.run("ST.tx.find(x=>x.id===key49).expenseUse"),'current');
 assert.equal(f.run("ST.tx.find(x=>x.id==='legacy').expenseUse"),undefined);assert.equal(f.run("ST.tx.find(x=>x.id===key49).cat"),'e7');assert.equal(f.run("calcAccBalance('a')"),-100);assert.equal(f.run('totals(ST.tx).e'),100);
});

test('monthly expense stack reconciles with the filtered ledger after editing a past purchase',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 f.run(dailyBase+`SY=1400;SM=4;curScreen=3;ST.tx=[['groceries',30,'current'],['fridge',60,'durable'],['desk',10,null]].map(([id,a,use])=>({id,tp:'expense',cat:'e7',a,day:1,m:SM,y:SY,accId:'a',...(use?{expenseUse:use}:{})}));rRep();selectTrendMonth(SY*12+SM)`);
 const bars=()=>Array.from(d.querySelectorAll('#bch button[aria-pressed=true] .expense-stack b'),el=>el.style.height);
 assert.deepEqual(bars(),['40%','60%']);assert.match(d.querySelector('#avg-key').textContent,/کل هزینه/);
 f.run(d.querySelector('#trend-readout button[onclick*="current"]').getAttribute('onclick'));assert.deepEqual(copy(f.run('ledgerEntries(ledgerQuery).map(t=>t.id).sort()')),['desk','groceries']);
 f.run("openTxDetails('desk');editDetailedTx()");assert.equal(d.getElementById('t-use').value,'current');d.getElementById('t-use').value='durable';await f.run("finishSaveTx(10,'e7','',1,SM,SY,'a')");
 assert.deepEqual(bars(),['30%','70%']);assert.equal(f.run("calcAccBalance('a')"),-100);
 f.run(d.querySelector('#trend-readout button[onclick*="durable"]').getAttribute('onclick'));assert.deepEqual(copy(f.run('ledgerEntries(ledgerQuery).map(t=>t.id).sort()')),['desk','fridge']);
 assert.match(d.querySelector('#ledger-summary').textContent,/۷۰ تومان/);
});

test('gzip backup compression shrinks encrypted and cloud backups and splits Firestore history document',async t=>{
 const f=setup(t);f.w.CompressionStream=CompressionStream;f.w.DecompressionStream=DecompressionStream;await f.boot();
 f.run(`ST.accounts=[{id:'a',bank:'بانک ملی',initBalance:0}];for(let i=0;i<60;i++)ST.tx.push({id:'tx'+i,tp:'expense',cat:'e7',a:1000+i,dsc:'خرید روزمره تکراری برای آزمایش فشرده‌سازی متن فارسی',day:1,m:0,y:1405,accId:'a',nature:'operating'})`);
 const rawLen=f.run('JSON.stringify(ST).length');
 const enc=await f.run(`encryptJSON(ST,'pass-123')`);
 assert.equal(enc.srmEnc,1);assert.equal(enc.zip,'gzip');assert.ok(enc.data.length<rawLen*0.6);
 f.w.__enc=enc;const dec=await f.run(`decryptJSON(__enc,'pass-123')`);assert.equal(dec.tx.length,60);
 let mainDoc={srmEnc:0,data:JSON.stringify({...copy(f.run('ST')),appName:'PREV_CLOUD'}),amlak:{keep:true}},prevDoc=null;
 const prevRef={get:async()=>({exists:!!prevDoc,data:()=>copy(prevDoc)})};
 const mainRef={get:async()=>({exists:true,data:()=>copy(mainDoc)}),collection:name=>({doc:id=>{assert.equal(name,'history');assert.equal(id,'previous');return prevRef;}})};
 f.w.__db={collection:()=>({doc:()=>mainRef}),runTransaction:async fn=>fn({get:mainRef.get,set:(target,v)=>{if(target===prevRef)prevDoc=copy(v);else{mainDoc={...mainDoc,...copy(v)};if(mainDoc.sarmayePrevious==='__DEL__')delete mainDoc.sarmayePrevious;}}})};
 f.w.__auth={currentUser:{uid:'u1'}};f.w.firebase={firestore:{FieldValue:{serverTimestamp:()=>99,delete:()=>'__DEL__'}}};
 f.w.prompt=()=>'test-password';f.run(`ST.appName='CUR_CLOUD';fbReady=true;fbAuth=__auth;fbDb=__db;renderCloudPanel=()=>{}`);
 assert.equal(await f.run('cloudBackupManual()'),true);
 assert.equal(mainDoc.zip,'gzip');assert.equal(mainDoc.sarmayePrevious,undefined);assert.equal(mainDoc.sarmayePreviousSplit,true);assert.equal(mainDoc.amlak.keep,true);
 assert.ok(prevDoc&&prevDoc.data);
 await f.run('cloudRestore(true)');assert.equal(f.run('ST.appName'),'PREV_CLOUD');
 await f.run('cloudRestore(false)');assert.equal(f.run('ST.appName'),'CUR_CLOUD');
});

test('PIN lock encrypts GitHub secrets at rest, migrates legacy SHA-256 PINs, enforces lockout and survives ghBackup sha updates',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 f.run(`localStorage.setItem(GH_KEY,JSON.stringify({owner:'ahmad',repo:'bk',token:'ghp_secret_token',pass:'bk_secret_pass',lastSha:'sha0'}))`);
 d.getElementById('sec-pin1').value='۱۲۳۴';d.getElementById('sec-pin2').value='1234';
 await f.run('enablePinLock()');
 assert.ok(f.run('ST.security.pinSalt'));assert.equal(f.run('ST.security.pinIter'),150000);
 const storedRaw=f.storage.get('srm_gh_cfg');
 assert.ok(!storedRaw.includes('ghp_secret_token'));assert.ok(!storedRaw.includes('bk_secret_pass'));
 assert.equal(JSON.parse(storedRaw).enc.v,1);assert.equal(f.run('ghCfg().token'),'ghp_secret_token');
 f.run('lockApp()');
 assert.equal(d.getElementById('lockscr').style.display,'flex');
 assert.equal(f.run('ghOn()'),false);assert.equal(f.run('ghCfg().token'),undefined);
 for(let i=0;i<4;i++){d.getElementById('lockpin').value='9999';await f.run('submitLockPin()');}
 assert.ok(f.run('pinCooldownRemaining()')>0);
 d.getElementById('lockpin').value='1234';await f.run('submitLockPin()');
 assert.equal(f.run('__appLocked'),true);
 f.run('resetPinFailures()');
 d.getElementById('lockpin').value='۱۲۳۴';await f.run('submitLockPin()');
 assert.equal(f.run('__appLocked'),false);assert.equal(f.run('ghCfg().token'),'ghp_secret_token');assert.equal(f.run('ghCfg().pass'),'bk_secret_pass');
 f.w.__ghPut=async(_p,opt)=>!_p?{ok:true,json:async()=>({private:true,full_name:'ahmad/bk'})}:opt?.method==='PUT'?{ok:true,json:async()=>({content:{sha:'sha1'}})}:{ok:true,json:async()=>({sha:'sha0'})};
 f.run(`ghFetch=__ghPut;ST.tx=[{id:'t1',tp:'income',cat:'s1',a:100,day:1,m:0,y:1405}]`);
 assert.equal(await f.run('ghBackup(true)'),true);
 assert.equal(f.run('ghCfg().lastSha'),'sha1');
 assert.ok(!f.storage.get('srm_gh_cfg').includes('ghp_secret_token'));
 // Legacy SHA-256 PIN auto-upgrades on first unlock
 const legacyHash=await f.run(`hashPin('5678')`);
 f.run(`ST.security={enabled:true,pinHash:'${legacyHash}'};lockApp()`);
 d.getElementById('lockpin').value='5678';await f.run('submitLockPin()');
 assert.equal(f.run('__appLocked'),false);assert.ok(f.run('ST.security.pinSalt'));
});

test('background auto-lock and WebAuthn biometric unlock protect and restore session secrets',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 const rawCredId=new Uint8Array([11,22,33,44,55,66,77,88]);
 f.w.PublicKeyCredential=function(){};
 Object.defineProperty(f.w.navigator,'credentials',{configurable:true,value:{
  create:async()=>({rawId:rawCredId.buffer}),
  get:async()=>({rawId:rawCredId.buffer})
 }});
 f.run(`localStorage.setItem(GH_KEY,JSON.stringify({owner:'u',repo:'r',token:'bio_tok',pass:'bio_pw'}))`);
 d.getElementById('sec-pin1').value='4321';d.getElementById('sec-pin2').value='4321';
 await f.run('enablePinLock()');
 await f.run('toggleBiometricLock()');
 assert.equal(f.run('bioConfigured()'),true);
 // Simulate 3 minutes in background with default 2-minute auto-lock
 f.run('NW_SHOW=true');
 let vis='hidden';Object.defineProperty(d,'visibilityState',{configurable:true,get:()=>vis});
 f.run('checkBackgroundVisibility();__hiddenAt-=180000');
 vis='visible';f.run('checkBackgroundVisibility()');
 assert.equal(f.run('__appLocked'),true);assert.equal(f.run('NW_SHOW'),false);assert.equal(f.run('ghOn()'),false);
 assert.equal(d.getElementById('lockbio').style.display,'block');
 assert.equal(await f.run('unlockWithBiometric()'),true);
 assert.equal(f.run('__appLocked'),false);assert.equal(d.getElementById('lockscr').style.display,'none');
 assert.equal(f.run('ghCfg().token'),'bio_tok');
});

test('Quick Add fast Toman multipliers and inline calculator evaluate cleanly and reject incomplete expressions',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 f.run(`ST.accounts=[{id:'a',bank:'بانک ملت',initBalance:0}];openQuick();qaCatPick('e7');document.getElementById('qa-acc').value='a'`);
 d.getElementById('qa-amt').value='120';f.run(`qaScaleLast(1000);qaAppendOp('+')`);
 assert.equal(d.getElementById('qa-amt').value,'۱۲۰٬۰۰۰+');
 // Unfinished trailing operator must not silently post partial expression
 d.getElementById('qa-amt').value='۱۲۰٬۰۰۰+abc';await f.run('qaSave()');assert.equal(f.run('ST.tx.length'),0);
 d.getElementById('qa-amt').value='120';f.run(`qaScaleLast(1000);qaAppendOp('+')`);
 d.getElementById('qa-amt').value+='85';f.run(`qaScaleLast(1000)`);
 assert.match(d.getElementById('qa-words').textContent,/۲۰۵٬۰۰۰/);
 await f.run('qaSave()');
 assert.equal(f.run('ST.tx.length'),1);assert.equal(f.run('ST.tx[0].a'),205000);
 f.run(`openQuick();qaCatPick('e7');document.getElementById('qa-acc').value='a'`);
 d.getElementById('qa-amt').value='2';f.run(`qaScaleLast(1000000);qaAppendOp('-')`);
 d.getElementById('qa-amt').value+='250';f.run(`qaScaleLast(1000);qaCommitExpr()`);
 assert.equal(d.getElementById('qa-amt').value,'۱٬۷۵۰٬۰۰۰');
 // Non-positive subtraction is rejected
 d.getElementById('qa-amt').value='100-150';await f.run('qaSave()');assert.equal(f.run('ST.tx.length'),1);
});

test('recurring items clamp short months, surface in Home tasks, support skip/undo and satisfy via pre-filled Quick Add',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 // Esfand 1404 (non-leap 29-day month), day 29 -> a recurring item due on 31st must clamp and become due
 f.run(`today=()=>({y:1404,m:12,d:29,wd:'شنبه'});ST.accounts=[{id:'a',bank:'بانک ملی',initBalance:0},{id:'b',bank:'بانک سامان',initBalance:0}]`);
 f.run(`openRecurring();openRec(null);rtyp('expense');document.getElementById('rcat').value='e1';document.getElementById('ramt').value='۲۵۰٬۰۰۰';document.getElementById('rdsc').value='قبض اینترنت';document.getElementById('racc').value='b';document.getElementById('rday').value='31'`);
 await f.run('saveRec()');
 assert.equal(f.run('ST.recurring.length'),1);assert.equal(f.run('ST.recurring[0].accId'),'b');
 assert.equal(f.run('dueRecurringItems().length'),1);
 f.run('rDash()');assert.match(d.getElementById('dashTodo').textContent,/قبض اینترنت/);
 const recId=f.run('ST.recurring[0].id');
 await f.run(`skipRecurringMonth('${recId}')`);assert.equal(f.run('dueRecurringItems().length'),0);
 await f.run('doUndo()');assert.equal(f.run('dueRecurringItems().length'),1);
 // Confirming with a slightly different actual bill amount still satisfies this month's recurring task via recId
 f.run(`actRecurring('${recId}')`);
 assert.equal(d.getElementById('qam').classList.contains('on'),true);
 assert.equal(d.getElementById('qa-acc').value,'b');
 d.getElementById('qa-amt').value='275000';
 await f.run('qaSave()');
 assert.equal(f.run('ST.tx.length'),1);assert.equal(f.run('ST.tx[0].a'),275000);assert.equal(f.run('ST.tx[0].accId'),'b');
 assert.equal(f.run('dueRecurringItems().length'),0);
 assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
});

test('legacy in-app tenant screens are retired while historical rental data, accounting and Amlak bridge remain intact',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 for(const id of ['s2','tenm','paym','depdatem','smsremind','renewm','propCard','propTbl'])assert.equal(d.getElementById(id),null);
 for(const fn of ['rTen','openTM','openPay','openDepDateModal','renderDepositNotice','openSmsRemind','rPropTable','unpaidRentSummary'])assert.equal(typeof f.w[fn],'undefined');
 // Legacy screen index 2 and old notification deep-links route safely to More / Amlak bridge
 f.run('nav(2)');assert.equal(d.getElementById('s4').classList.contains('on'),true);
 f.run(`ST.notifLog=[{id:'n1',type:'rent',tenantId:'ten1',read:false},{id:'n2',type:'renew',tenantId:'ten1',read:false}]`);
 await f.run(`gotoTenant('ten1','n1')`);
 assert.equal(d.getElementById('bridgem').classList.contains('on'),true);assert.equal(f.run('ST.notifLog[0].read'),true);
 f.run(`cls('bridgem')`);await f.run(`gotoRenew('ten1','n2')`);
 assert.equal(d.getElementById('bridgem').classList.contains('on'),true);assert.equal(f.run('ST.notifLog[1].read'),true);
 // Historical v1/v2 rental data, deposit liabilities and Amlak export survive migration, backup validation and restore
 const legacySample={
  sm:2,sy:1405,schemaVersion:1,cats:copy(f.run('def().cats')),
  accounts:[{id:'a1',bank:'بانک ملت',initBalance:0}],
  tx:[
   {id:'r1',tp:'income',cat:'s2',a:12000000,dsc:'اجاره واحد ۲',day:5,m:2,y:1405,accId:'a1',isRent:true,tenantId:'ten1',payKey:'ten1_1405_2'},
   {id:'dep1',tp:'income',cat:'deposit',a:200000000,dsc:'ودیعه واحد ۲',day:1,m:0,y:1405,accId:'a1',nature:'deposit',depositRole:'received',contractId:'ten1'}
  ],
  ten:[{id:'ten1',n:'علی رضایی',unit:'واحد ۲',tp:'مسکونی',rent:12000000,dep:200000000,due:5,start_d:1,start_m:0,start_y:1405,periods:[{sd:1,sm:0,sy:1405,dur:12,rent:12000000}],depReceived:true,depReceivedDate:'۱۴۰۵/۰۱/۰۱',accId:'a1'}],
  pay:{'ten1_1405_2':{status:'paid',amount:12000000,date:'۱۴۰۵/۰۳/۰۵',txId:'r1'}}
 };
 f.w.__legacy=legacySample;
 assert.equal(await f.run('applyBackupObject(__legacy)'),true);
 assert.equal(f.run('ST.rentalContracts.length'),1);
 assert.equal(f.run('ST.tenants.length'),1);
 assert.equal(f.run('ST.properties.length'),1);
 assert.equal(f.run('depositLiability()'),200000000);
 assert.equal(f.run(`calcAccBalance('a1')`),212000000);
 assert.equal(f.run('netWorth()'),12000000);
 assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
 // Bridge modal exposes legacy contract export for Amlak and deposit comparison
 f.run(`openBridgeStatus('amlak')`);
 assert.match(d.getElementById('bridge-body').textContent,/خروجی قراردادهای قدیمی/);
 assert.match(d.getElementById('bridge-body').textContent,/مقایسهٔ ودیعه‌ها/);
 const exp=copy(f.run('buildRentExport()'));
 assert.equal(exp.type,'sarmaye-rent-export');assert.equal(exp.rentalContracts.length,1);
 // Forwarding a new rent receipt to Amlak outbox from Quick Add still works
 f.run(`cls('bridgem');openQuick();qaTp('income');qaCatPick('s2');document.getElementById('qa-acc').value='a1';document.getElementById('qa-amt').value='12000000';document.getElementById('qa-amlak').checked=true`);
 await f.run('qaSave()');
 assert.equal(f.run('ST.amlakOutbox.length'),1);assert.equal(f.run('ST.amlakOutbox[0].a'),12000000);
});

test('neobank and new bank SMS profiles parse Rial/Toman amounts, learn deposit keys, extract merchants and pre-fill rule editor safely',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 f.run(`ST.accounts=[{id:'saman1',bank:'بانک سامان',name:'بلو',initBalance:975000},{id:'wep1',bank:'ویپاد',initBalance:1685000},{id:'mehr1',bank:'بانک مهر ایران',initBalance:3000000}]`);
 // 1) BluBank conversational Rial SMS + merchant + alias matching to Saman/Blu account
 const blu=copy(f.run(String.raw`parseBankSms('BLU','بلوبانک\nخرید از کافه نادری\n۱,۲۵۰,۰۰۰ ریال از حساب شما کسر شد.\nموجودی: ۸,۵۰۰,۰۰۰ ریال\n۱۴۰۵/۰۴/۱۰ ۱۴:۲۲')`));
 assert.equal(blu.profile,'blu');assert.equal(blu.bank,'بلوبانک');assert.equal(blu.tp,'expense');
 assert.equal(blu.a,125000);assert.equal(blu.bal,850000);assert.equal(blu.party,'کافه نادری');
 assert.deepEqual(blu.d,{y:1405,m:3,d:10});assert.equal(blu.time,'14:22');
 f.w.__blu=blu;assert.equal(f.run('smsAccFor(__blu).id'),'saman1');
 // 2) Wepod conversational Toman SMS (must NOT divide Toman by 10)
 const wep=copy(f.run(String.raw`parseBankSms('Wepod','ویپاد\nخرید اینترنتی از اسنپ فود\n۲۸۵,۰۰۰ تومان از حساب شما برداشت شد\nموجودی: ۱,۴۰۰,۰۰۰ تومان\n۱۴۰۵/۰۴/۱۱')`));
 assert.equal(wep.profile,'wepod');assert.equal(wep.a,285000);assert.equal(wep.bal,1400000);assert.equal(wep.party,'اسنپ فود');
 // 3) Mehr Iran with سپرده identity key + payer name
 const mehr=copy(f.run(String.raw`parseBankSms('QMB','بانک قرض الحسنه مهر ایران\nواریز به سپرده: 9012345678\nمبلغ: 15,000,000 ریال\nواریزکننده: علی رضایی\nمانده: 45,000,000 ریال\n1405/04/12')`));
 assert.equal(mehr.profile,'mehr');assert.equal(mehr.tp,'income');assert.equal(mehr.a,1500000);assert.equal(mehr.party,'علی رضایی');assert.ok(mehr.keys.includes('a:9012345678'));
 // 4) Pasargad, Saderat, Sepah, Keshavarzi + guard against card/account numbers polluting merchant name
 assert.equal(f.run(String.raw`parseBankSms('BPI','بانک پاسارگاد\nخرید: 900,000 ریال\nپذیرنده: فروشگاه افق کوروش در تاریخ 1405/04/12').party`),'فروشگاه افق کوروش');
 assert.equal(f.run(String.raw`parseBankSms('BSI','بانک صادرات ایران\nبرداشت از سپرده 0102345678001\nمبلغ 4,200,000 ریال\nدرگاه: دیجی کالا\n1405/04/12').profile`),'saderat');
 assert.equal(f.run(String.raw`parseBankSms('SEPAH','بانک سپه\nکسر از حساب: 750,000 ریال\nبابت: شارژ ساختمان\nمانده: 5,000,000 ریال\n1405/04/12').party`),'شارژ ساختمان');
 assert.equal(f.run(String.raw`parseBankSms('BKI','بانک کشاورزی\nخرید از کارت 6037****1234\nمبلغ: 300,000 ریال\n1405/04/12').party`),'');
 assert.equal(f.run(String.raw`parseBankSms('BKI','بانک کشاورزی\nخرید از حساب جاری\nمبلغ: 300,000 ریال\n1405/04/12').party`),'');
 // 5) End-to-end SMS review pre-fills merchant in description & rule editor, escapes HTML, and keeps details closed
 f.run(String.raw`smsImport('بلوبانک\nخرید از کافه نادری <img src=x onerror=1>\n۱,۲۵۰,۰۰۰ ریال از حساب شما کسر شد.\nموجودی: ۸,۵۰۰,۰۰۰ ریال\n۱۴۰۵/۰۴/۱۰ ۱۴:۲۲');openSmsQueue()`);
 assert.equal(d.getElementById('smsq-details').open,false);
 assert.equal(d.querySelector('#smsq-party img'),null);
 assert.match(d.getElementById('smsq-party').textContent,/کافه نادری/);
 assert.match(d.getElementById('smsq-dsc').value,/کافه نادری/);
 f.run(`document.getElementById('smsq-cat').value='e2';openSmsRules('expense',true)`);
 assert.match(d.getElementById('smsrule-term').value,/کافه نادری/);
 f.run('closeSmsRules()');await f.run('smsqSave()');
 assert.equal(f.run('ST.tx.length'),1);assert.equal(f.run('ST.tx[0].a'),125000);assert.match(f.run('ST.tx[0].dsc'),/کافه نادری/);
});

test('budget pacing compares elapsed days in current month honestly and shows final outcome on past months',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 // Mehr 1405 (30-day month, m=6 zero-based), day 10 => 33% of month elapsed
 f.run(`today=()=>({y:1405,m:7,d:10,wd:'جمعه'});SY=1405;SM=6;ST.accounts=[{id:'a',bank:'بانک ملت',initBalance:0}];
  ST.budgetMonths={'1405_6':{e2:3000000,e5:3000000,e1:3000000,e3:1000000},'1405_5':{e2:2000000}};
  ST.tx=[
   {id:'fast1',tp:'expense',cat:'e2',a:1800000,day:8,m:6,y:1405,accId:'a'},
   {id:'slow1',tp:'expense',cat:'e5',a:450000,day:5,m:6,y:1405,accId:'a'},
   {id:'ok1',tp:'expense',cat:'e1',a:1000000,day:9,m:6,y:1405,accId:'a'},
   {id:'over1',tp:'expense',cat:'e3',a:1200000,day:7,m:6,y:1405,accId:'a'},
   {id:'past1',tp:'expense',cat:'e2',a:1500000,day:25,m:5,y:1405,accId:'a'}
  ];rRep()`);
 assert.equal(d.querySelectorAll('#budgetTbl .budget-pace-tick').length,4);
 assert.equal(d.querySelector('#budgetTbl [data-pace="fast"]')!==null,true);
 assert.equal(d.querySelector('#budgetTbl [data-pace="slow"]')!==null,true);
 assert.equal(d.querySelector('#budgetTbl [data-pace="onTrack"]')!==null,true);
 assert.equal(d.querySelector('#budgetTbl [data-pace="over"]')!==null,true);
 f.run(`openReportRows('expense',6,1405,'e2')`);
 assert.match(d.querySelector('#category-history p').textContent,/۳٬۰۰۰٬۰۰۰ تومان.*تندتر از آهنگ ماه/);
 // Past month (Shahrivar 1405, m=5): no live time tick, shows completed month status
 f.run(`cls('ledgerm');selectReportPeriod('1405_5')`);
 assert.equal(d.querySelectorAll('#budgetTbl .budget-pace-tick').length,0);
 assert.match(d.getElementById('budgetTbl').textContent,/پایان ماه: در محدوده بودجه/);
});

test('event #tags support 1-tap chips, normalize Persian/Arabic text, filter cross-month transactions and aggregate in reports',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 f.run(`today=()=>({y:1405,m:1,d:15,wd:'شنبه'});SY=1405;SM=0;ST.accounts=[{id:'a',bank:'بانک ملت',initBalance:0}]`);
 // Pure numbers after # (e.g. receipt #1405) must not become event tags
 assert.equal(f.run(`extractTags('فاکتور شماره #1405').length`),0);
 // Trip spanning Esfand 1404 and Farvardin 1405 across 3 categories (including Arabic ي/ك variant)
 f.run(`ST.tx=[
  {id:'old0',tp:'expense',cat:'e7',a:900000,dsc:'خرید قدیمی بدون تگ',day:5,m:8,y:1404,accId:'a'},
  {id:'tr1',tp:'expense',cat:'e5',a:1200000,dsc:'بنزین جاده #سفر_شمال',day:28,m:11,y:1404,accId:'a'},
  {id:'tr2',tp:'expense',cat:'e7',a:3500000,dsc:'اقامت ویلا #سفر_شمال',day:2,m:0,y:1405,accId:'a'}
 ]`);
 // Add 3rd trip item via Quick Add + 1-tap tag chip toggle
 f.run(`openQuick();qaCatPick('e2');document.getElementById('qa-acc').value='a';document.getElementById('qa-amt').value='800000';document.getElementById('qa-dsc').value='ناهار'`);
 assert.match(d.getElementById('qa-tag-chips').textContent,/#سفر_شمال/);
 f.run(`toggleTagInInput('qa-dsc','سفر_شمال','qa-tag-chips')`);
 assert.equal(d.getElementById('qa-dsc').value,'ناهار #سفر_شمال');
 await f.run('qaSave()');
 // Filter on Transactions screen (#s1) spans all months (bypasses 2-month truncation) and displays total
 f.run(`nav(1);setTxTagFilter('سفر_شمال')`);
 assert.equal(d.querySelectorAll('#txl .txi').length,3);
 assert.match(d.getElementById('tx-filter-summary').textContent,/۵٬۵۰۰٬۰۰۰ تومان/);
 f.run('clearTxFilters()');assert.equal(f.run('txTagFilter'),'');
 // Reports screen (#s3) shows both selected month (4,300,000) and full cross-month event total (5,500,000)
 f.run('nav(3)');
 const tagCard=d.getElementById('report-tags');
 assert.equal(tagCard.hidden,false);
 assert.match(tagCard.textContent,/این ماه: ۴٬۳۰۰٬۰۰۰ تومان/);
 assert.match(tagCard.textContent,/کل رویداد: ۵٬۵۰۰٬۰۰۰ تومان/);
 f.run(`openTagRows('سفر_شمال')`);
 assert.equal(f.run('ledgerEntries(ledgerQuery).length'),3);
 assert.match(d.getElementById('ledger-summary').textContent,/جمع هزینه: ۵٬۵۰۰٬۰۰۰ تومان · ۳ ثبت/);
 // Tapping tag chip in transaction details navigates directly to filtered transactions
 f.run(`openTxDetails('tr1');filterByTagFromModal('سفر_شمال')`);
 assert.equal(d.getElementById('s1').classList.contains('on'),true);
 assert.equal(f.run('txTagFilter'),'سفر_شمال');
 assert.equal(d.querySelectorAll('button button').length,0);
});

test('Home onboarding, persistent balance visibility, scoped month reset, specific month tx jump, report tabs and modal Escape back-stack work seamlessly',async t=>{
 const factory=new IDBFactory(),storage=new Map(),f=setup(t,factory,storage);await f.run('init()');const d=f.w.document;
 // 1) First-time onboarding card appears on empty state and dismisses cleanly
 assert.equal(d.getElementById('home-onboarding').hidden,false);
 await f.run('dismissOnboarding()');
 assert.equal(d.getElementById('home-onboarding').hidden,true);
 // 2) Balance visibility preference persists across reopen, while PIN lock still hides it
 assert.equal(f.run('NW_SHOW'),false);
 f.run('toggleNwShow()');assert.equal(f.run('NW_SHOW'),true);
 const g=setup(t,factory,storage);await g.run('init()');
 assert.equal(g.run('NW_SHOW'),true);
 // Scoped month reset button appears when viewing a non-current month
 g.run('changeMonth(-1)');assert.equal(g.w.document.getElementById('home-cur-month').hidden,false);
 g.run('goCurrentMonth()');assert.equal(g.w.document.getElementById('home-cur-month').hidden,true);
 // 3) Transactions collapsible filter drawer + 1-tap jump to historical month + RTL transfer arrow
 g.run(`ST.accounts=[{id:'a1',bank:'بانک ملت',initBalance:0},{id:'a2',bank:'بانک سامان',initBalance:0}];
  ST.tx=[
   {id:'oldAzar',tp:'expense',cat:'e2',a:420000,dsc:'خرید قدیمی آذر',day:12,m:8,y:1404,accId:'a1'},
   {id:'trOut',tp:'expense',cat:'transfer',a:500000,dsc:'انتقال به بانک سامان',day:5,m:0,y:1405,accId:'a1',isTransfer:true,transferId:'trp1'},
   {id:'trIn',tp:'income',cat:'transfer',a:500000,dsc:'دریافت از بانک ملت',day:5,m:0,y:1405,accId:'a2',isTransfer:true,transferId:'trp1'}
  ];nav(1)`);
 const gd=g.w.document;
 assert.equal(gd.getElementById('tx-adv-filters').hidden,true);
 assert.match(gd.getElementById('txl').textContent,/بانک ملت ← بانک سامان/);
 assert.doesNotMatch(gd.getElementById('txl').textContent,/➜/);
 g.run(`setTxPeriodPick('1404_8')`);
 assert.equal(gd.querySelectorAll('#txl .txi').length,1);
 assert.match(gd.getElementById('tx-filter-summary').textContent,/آذر ۱۴۰۴/);
 g.run('toggleTxAdvFilters()');assert.equal(gd.getElementById('tx-adv-filters').hidden,false);
 g.run(`setTxAccFilter('a1')`);assert.match(gd.getElementById('tx-more-filters-btn').textContent,/فیلترها \(۱\)/);
 g.run('clearTxFilters()');assert.equal(g.run('txPeriodFilter'),'');
 // 4) Reports horizontal tab bar syncs with report views
 g.run(`nav(3);showReportView('budget')`);
 assert.equal(gd.querySelector('#report-tabs [data-report-tab="budget"]').getAttribute('aria-selected'),'true');
 assert.equal(gd.getElementById('report-view').value,'budget');
 // 5) Edit form (#txm) populates synchronously, evaluates inline math & marks .input-error on bad input
 g.run(`edTx('oldAzar')`);
 assert.equal(gd.getElementById('tcat').value,'e2');assert.equal(gd.getElementById('tacc').value,'a1');
 gd.getElementById('tamt').value='300';g.run(`txmScaleLast(1000);txmAppendOp('+')`);
 gd.getElementById('tamt').value+='150';g.run(`txmScaleLast(1000);txmCommitExpr()`);
 assert.equal(gd.getElementById('tamt').value,'۴۵۰٬۰۰۰');
 gd.getElementById('tamt').value='100+bad';await g.run('saveTx()');
 assert.equal(gd.getElementById('tamt').classList.contains('input-error'),true);
 g.run(`cls('txm')`);
 // 6) Masked password modal & Escape modal return-stack (acclist -> accm -> Escape -> acclist)
 g.w.__useSecretModal=true;
 const secretP=g.run(`askSecretModal('رمز آزمایشی','توضیح',false)`);
 assert.equal(gd.getElementById('passpromptm').classList.contains('on'),true);
 assert.equal(gd.getElementById('passprompt-inp').type,'password');
 gd.getElementById('passprompt-inp').value='sec-99';g.run('resolveSecretModal(true)');
 assert.equal(await secretP,'sec-99');
 g.run(`openAccList();openAccForm(null)`);
 assert.equal(gd.getElementById('accm').classList.contains('on'),true);
 assert.equal(gd.getElementById('acclist').classList.contains('on'),false);
 gd.dispatchEvent(new g.w.KeyboardEvent('keydown',{key:'Escape'}));
 assert.equal(gd.getElementById('accm').classList.contains('on'),false);
 assert.equal(gd.getElementById('acclist').classList.contains('on'),true);
});

test('Reports v24.58: RTL asset sparkline coordinates, immediate KPI overview, income/expense category switch, ARIA tablist keys and future-month guard',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 f.run(`today=()=>({y:1405,m:4,d:15,wd:'دوشنبه'});SY=1405;SM=3;
  ST.accounts=[{id:'b1',bank:'بانک ملت',kind:'bank',initBalance:10000000},{id:'inv1',bank:'صندوق طلا',kind:'invest',initBalance:5000000}];
  ST.tx=[
   {id:'i0',tp:'income',cat:'s1',a:20000000,day:2,m:0,y:1405,accId:'b1'},
   {id:'i1',tp:'income',cat:'s1',a:25000000,day:2,m:1,y:1405,accId:'b1'},
   {id:'i2',tp:'income',cat:'s1',a:30000000,day:2,m:2,y:1405,accId:'b1'},
   {id:'i3',tp:'income',cat:'s1',a:40000000,day:3,m:3,y:1405,accId:'b1'},
   {id:'i3b',tp:'income',cat:'s2',a:10000000,day:5,m:3,y:1405,accId:'b1'},
   {id:'e0',tp:'expense',cat:'e2',a:10000000,day:4,m:0,y:1405,accId:'b1'},
   {id:'e1',tp:'expense',cat:'e2',a:12000000,day:4,m:1,y:1405,accId:'b1'},
   {id:'e2',tp:'expense',cat:'e2',a:14000000,day:4,m:2,y:1405,accId:'b1'},
   {id:'e3',tp:'expense',cat:'e2',a:15000000,day:6,m:3,y:1405,accId:'b1'},
   {id:'trOut',tp:'expense',cat:'transfer',a:8000000,day:7,m:3,y:1405,accId:'b1',isTransfer:true,transferId:'invTr1'},
   {id:'trIn',tp:'income',cat:'transfer',a:8000000,day:7,m:3,y:1405,accId:'inv1',isTransfer:true,transferId:'invTr1'}
  ];nav(3)`);
 // 1) Immediate KPI hero card without tapping any bar + future-month navigation guard
 assert.match(d.getElementById('report-overview').textContent,/۵۰٬۰۰۰٬۰۰۰/);
 assert.match(d.getElementById('report-overview').textContent,/۱۵٬۰۰۰٬۰۰۰/);
 assert.match(d.getElementById('report-overview').textContent,/پس‌انداز واقعی: ۷۰٪/);
 assert.equal(d.getElementById('report-cur-month').hidden,true);
 const nextBtn=d.querySelector('.report-period-control button[aria-label="ماه بعد"]');
 assert.equal(nextBtn.disabled,true);
 f.run('shiftReportMonth(1)');assert.equal(f.run('SM'),3);
 f.run('shiftReportMonth(-1)');assert.equal(f.run('SM'),2);assert.equal(d.getElementById('report-cur-month').hidden,false);
 f.run('goReportCurrentMonth()');assert.equal(f.run('SM'),3);assert.equal(d.getElementById('report-cur-month').hidden,true);
 // 2) Category switch between Expenses & Incomes + colored category icon badges + income category history drilldown
 assert.ok(d.querySelectorAll('#report-categories .report-cat-ic svg').length>=1);
 f.run(`setReportCatType('income')`);
 assert.match(d.getElementById('report-categories').textContent,/منابع درآمد/);
 assert.match(d.getElementById('report-categories').textContent,/۸۰٪ از درآمدها/);
 f.run(`openReportRows('income',SM,SY,'s1')`);
 assert.equal(d.getElementById('category-history').hidden,false);
 assert.match(d.getElementById('category-history').textContent,/۴۰٬۰۰۰٬۰۰۰ تومان/);
 f.run(`cls('ledgerm');setReportCatType('expense')`);
 // 3) RTL #assetTrend SVG coordinates (oldest on right cx=275 -> newest on left cx=25) & Wealth tab consolidation
 f.run(`showReportView('wealth')`);
 const svg=d.querySelector('#assetTrend svg');
 assert.equal(svg.getAttribute('role'),'img');
 assert.equal(svg.getAttribute('preserveAspectRatio'),null);
 const cxs=[...svg.querySelectorAll('circle')].map(c=>Number(c.getAttribute('cx')));
 assert.equal(cxs[0],275);
 assert.equal(cxs[cxs.length-1],25);
 assert.ok(cxs[0]>cxs[cxs.length-1]);
 assert.equal(d.getElementById('wealth-invest-trend').hidden,false);
 assert.match(d.getElementById('wealth-invest-trend').textContent,/۸٬۰۰۰٬۰۰۰ تومان/);
 assert.match(d.getElementById('savRate').textContent,/۷۰٪/);
 assert.match(d.getElementById('savRate').textContent,/۱۶٪/);
 // 4) WAI-ARIA tablist keyboard navigation (RTL ArrowLeft moves forward, Home returns to first tab)
 const tablist=d.getElementById('report-tabs');
 tablist.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
 assert.equal(f.run('activeReportView'),'year');
 assert.equal(d.getElementById('rtab-year').getAttribute('tabindex'),'0');
 assert.equal(d.getElementById('rtab-wealth').getAttribute('tabindex'),'-1');
 tablist.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Home',bubbles:true}));
 assert.equal(f.run('activeReportView'),'month');
});

test('Home and More v24.59: priority To-Do inbox, unified bell, Monthly Budget Pulse, week preview and 3-group More hub with live statuses',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 f.run(`NW_SHOW=true;today=()=>({y:1405,m:7,d:10,wd:'جمعه'});SY=1405;SM=6;
  ST.accounts=[{id:'a1',bank:'بانک ملت',initBalance:12000000},{id:'a2',bank:'بانک سامان',initBalance:3000000,archived:true}];
  ST.budgetMonths={'1405_6':{e2:4000000}};
  ST.recurring=[{id:'r1',tp:'expense',cat:'e2',amt:600000,dsc:'اشتراک ابری',day:5,accId:'a1',active:true}];
  ST.tx=[{id:'tx1',tp:'expense',cat:'e2',a:3000000,dsc:'خرید هفتگی',day:9,m:6,y:1405,accId:'a1'}];
  ST.amlakOutbox=[{id:'ob1',a:5000000}];
  rDash();`);
 // 1) Home header date, no duplicate ? help button, and #dashTodo placed before #home-month-summary
 assert.match(d.querySelector('#s0 .hdr #td').textContent,/جمعه/);
 assert.equal(d.querySelectorAll('#s0 [onclick="showHelp(0)"]').length,0);
 assert.equal(d.querySelectorAll('#s4 [onclick="showHelp(0)"]').length,1);
 assert.equal(Boolean(d.getElementById('dashTodo').compareDocumentPosition(d.getElementById('home-month-summary'))&4),true);
 // 2) Unified bell badge & panel reflect live waiting tasks (recurring + outbox + backup)
 assert.equal(d.getElementById('nb0').style.display,'flex');
 f.run('openNotifPanel()');
 assert.match(d.getElementById('notif-panel-list').textContent,/اشتراک ابری/);
 assert.match(d.getElementById('notif-panel-list').textContent,/صف املاک و صرافی/);
 f.run(`cls('notifpanel')`);
 // 3) Home Monthly Budget Pulse & Weekly Summary preview
 assert.equal(d.getElementById('home-budget-pulse').hidden,false);
 assert.match(d.getElementById('home-budget-pulse').textContent,/۷۵٪/);
 assert.match(d.getElementById('home-week-preview').textContent,/۳٬۰۰۰٬۰۰۰ ت/);
 // When all tasks are cleared, #dashTodo is hidden and cleared
 f.run(`ST.recurring=[];ST.amlakOutbox=[];setLastBackupTs();rDash()`);
 assert.equal(d.getElementById('dashTodo').hidden,true);
 assert.equal(d.getElementById('dashTodo').textContent,'');
 assert.equal(d.getElementById('nb0').style.display,'none');
 // 4) More (#s4) 3-group layout with live counts, backup health, bridge status and inline settings
 f.run(`ST.amlakOutbox=[{id:'ob2',a:1000000}];ST.recurring=[{id:'r2',tp:'expense',cat:'e2',amt:500000,day:25,active:true}];nav(4)`);
 assert.equal(d.querySelectorAll('#s4 .more-tile').length,4);
 assert.match(d.getElementById('acc-count-display').textContent,/۱ حساب فعال · ۱ آرشیو/);
 assert.match(d.getElementById('budget-count').textContent,/۱ دسته · ۷۵٪ مصرف/);
 assert.match(d.getElementById('rec-count').textContent,/۱ مورد فعال/);
 assert.match(d.getElementById('more-backup-status').textContent,/آخرین فایل .* · [۰-۹]{4}/);
 assert.match(d.getElementById('more-amlak-status').textContent,/۱ مورد در صف/);
 // Customizing app name from More updates Home header title too
 f.run('editAppName()');
 d.getElementById('appnm-inp').value='سرمایه من';
 await f.run('saveAppName()');
 assert.equal(d.getElementById('home-app-title').textContent,'سرمایه من');
 assert.equal(d.querySelectorAll('button button').length,0);
});

test('Bank balance reconciliation v24.60: suppresses minor/queued/corrected noise on Home and resolves gaps via 1-tap Quick Add, non-PnL sync or bulk dismiss',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 f.run(`NW_SHOW=true;today=()=>({y:1405,m:7,d:10,wd:'جمعه'});SY=1405;SM=6;setLastBackupTs();
  ST.accounts=[{id:'a1',bank:'بانک ملت',initBalance:1000000},{id:'a2',bank:'بانک سامان',initBalance:2000000}];
  ST.tx=[{id:'tx0',tp:'expense',cat:'e2',a:100000,day:5,m:6,y:1405,accId:'a1'}];
  ST.bankBal={
   a1:{d:{y:1405,m:6,d:5},bal:888000,delta:-100000},
   a2:{d:{y:1405,m:6,d:5},bal:1550000,delta:-450000}
  };
  ST.smsQueue=[{id:'q1',hash:'hq1',raw:'test',p:{a:50000,tp:'expense',keys:[],d:{y:1405,m:6,d:6}}}];
  rDash();`);
 // 1) While smsQueue has pending items, Home suppresses bank balance alerts
 assert.equal(f.run('homeBalIssues().length'),0);
 assert.doesNotMatch(d.getElementById('dashTodo').textContent,/مغایرت|بانک ملت|بانک سامان/);
 // Once SMS queue is cleared: minor 12,000 diff on a1 stays suppressed on Home, while 450,000 diff on a2 surfaces with account and date only
 f.run(`NW_SHOW=false;ST.smsQueue=[];rDash()`);
 assert.match(d.getElementById('dashTodo').textContent,/بانک سامان · بررسی مانده/);
 assert.doesNotMatch(d.getElementById('dashTodo').textContent,/۴۵۰٬۰۰۰/);
 f.run('NW_SHOW=true;rDash()');
 assert.equal(f.run('homeBalIssues().length'),1);
 assert.equal(f.run('balIssues().length'),2);
 assert.match(d.getElementById('dashTodo').textContent,/بانک سامان · بررسی مانده/);
 assert.doesNotMatch(d.getElementById('dashTodo').textContent,/کمتر از اپ|۴۵۰٬۰۰۰/);
 assert.doesNotMatch(d.getElementById('dashTodo').textContent,/بانک ملت/);
 // 2) Accounts sheet still exposes "تطبیق با بانک" even for the minor 12,000 discrepancy on a1
 f.run(`openAccList()`);
 assert.equal(d.querySelectorAll('#acclist button[onclick*="openBalIssues"]').length,2);
 // 3) 1-tap "ثبت هزینه جامانده" pre-fills Quick Add with a2, 450,000 Toman and date 1405/7/5; saving eliminates a2 discrepancy
 f.run(`cls('acclist');balRecordMissing('a2')`);
 assert.equal(d.getElementById('qam').classList.contains('on'),true);
 assert.equal(d.getElementById('qa-acc').value,'a2');
 assert.equal(d.getElementById('qa-amt').value,'۴۵۰٬۰۰۰');
 assert.equal(Number(d.getElementById('qa-day').value),5);
 f.run(`qaCatPick('e2')`);await f.run('qaSave()');
 assert.equal(f.run('balIssues().length'),1);
 assert.equal(f.run("calcAccBalance('a2')"),1550000);
 // 4) 1-tap "هم‌تراز کردن موجودی با بانک" aligns a1 to 888,000 without affecting PnL expenses, and supports Undo
 const expBefore=f.run('totals(ST.tx).e');
 await f.run(`balSyncToBank('a1')`);
 assert.equal(f.run("calcAccBalance('a1')"),888000);
 assert.equal(f.run('totals(ST.tx).e'),expBefore);
 assert.equal(f.run('balIssues().length'),0);
 await f.run('doUndo()');
 assert.equal(f.run('balIssues().length'),1);
 assert.equal(f.run("calcAccBalance('a1')"),900000);
 // 5) Manual balance correction supersedes older bankBal snapshots; balOkAll dismisses multiple issues in 1 tap
 f.run(`openBalanceCorrection('a1');document.getElementById('balancecorrection-amount').value='888000'`);await f.run('saveBalanceCorrection()');
 assert.equal(f.run('balIssues().length'),0);
 assert.match(f.run("accountCheckText('a1')"),/اصلاح دستی موجودی پس از آخرین پیامک/);
 f.run(`ST.bankBal={
   a1:{d:{y:1405,m:6,d:12},bal:788000,delta:-100000},
   a2:{d:{y:1405,m:6,d:12},bal:1450000,delta:-100000}
  };openBalIssues()`);
 assert.match(d.getElementById('balm-body').textContent,/نادیده‌گرفتن همه/);
 await f.run('balOkAll()');
 assert.equal(f.run('balIssues().length'),0);
 assert.equal(d.getElementById('balm').classList.contains('on'),false);
 assert.equal(d.querySelectorAll('button button').length,0);
});


test('GitHub backup enforces both a password and verified private destination before writing',async t=>{
  const f=setup(t);await f.boot();let writes=0;
  f.w.blocked=async(path,o)=>{if(o.method==='PUT')writes++;return path?{ok:false,status:404}:{ok:true,json:async()=>({private:false,full_name:'test/test'})}};
  f.run("ghFetch=blocked;localStorage.setItem(GH_KEY,JSON.stringify({owner:'test',repo:'test',token:'fake'}));ST.tx=[{id:'t',tp:'income',a:1,cat:'s1',day:1,m:0,y:1405}]");
  assert.equal(await f.run('ghBackup(false)'),false);
  f.run("localStorage.setItem(GH_KEY,JSON.stringify({owner:'test',repo:'test',token:'fake',pass:'test-only'}))");
  assert.equal(await f.run('ghBackup(false)'),false);assert.equal(writes,0);
});
test('Portfolio button keeps visible feedback on missing repo, malformed code and failed or slow reads',async t=>{
 const f=setup(t);await f.boot();const d=f.w.document;
 await f.run('Suite.load()');
 const id=k=>d.getElementById('book-'+k);
 const token='C1-'+'A'.repeat(43);
 f.run("openBridgeStatus('amlak')");
 await f.run('Suite.pair()');
 assert.ok(!id('error').hidden);assert.match(id('error').textContent,/کپی/);
 id('key').value=token;await f.run('Suite.pair()');
 assert.match(id('error').textContent,/GitHub/);
 f.run("ghCfg=()=>({owner:'demo',repo:'private',token:'fixture'});openBridgeStatus('amlak')");
 id('key').value='C1-short';await f.run('Suite.pair()');
 assert.match(id('error').textContent,/۴۶/);
 f.w.confirm=()=>{throw Error('No browser prompt expected');};
 let calls=0,release;
 f.w.hold=async()=>{calls++;return new Promise(res=>{release=res;});};
 f.run("ghFetch=hold");
 id('key').value='\u200f'+token+'\u200e';
 const first=f.run('Suite.pair()');await f.run('Suite.pair()');
 assert.equal(id('pair').disabled,true);assert.notEqual(id('progress').textContent,'');
 for(let i=0;i<60&&!release;i++)await new Promise(r=>setTimeout(r,5));
 assert.equal(calls,1);release({ok:true,json:async()=>({private:false,full_name:'demo/private'})});
 await first;
 assert.equal(id('pair').disabled,false);assert.match(id('error').textContent,/خصوصی/);
 assert.ok(id('key').value.includes(token));assert.ok(!id('connect').innerHTML.includes(token));
 assert.equal(f.run('Suite.current()'),null);
 f.run("ghFetch=async()=>{throw new TypeError('network')}");
 await f.run('Suite.pair()');assert.match(id('error').textContent,/اینترنت/);
 f.run("cls('bridgem')");assert.equal(id('key').value,'');
});
test('Portfolio pairing retries local key lookup and explains storage failure without sending',async t=>{
 const f=setup(t);await f.boot();let writes=0;
 f.w.forbidden=()=>{writes++;throw Error('blocked')};
 f.run("const savedLookup=dbGet;dbGet=async()=>{throw Error('blocked')};ghFetch=forbidden;ghCfg=()=>({owner:'demo',repo:'private',token:'fixture'});openBridgeStatus('amlak')");
 const d=f.w.document;
 d.getElementById('book-key').value='C1-'+'A'.repeat(43);
 await f.run('Suite.pair()');
 assert.equal(writes,0);assert.match(d.getElementById('book-error').textContent,/حافظه/);
 assert.equal(d.getElementById('book-pair').disabled,false);
 f.run("dbGet=savedLookup;ghFetch=async()=>({ok:false,status:403})");
 await f.run('Suite.pair()');assert.match(d.getElementById('book-error').textContent,/توکن/);
 f.run("wipeUnlockedSecrets()");assert.equal(d.getElementById('book-key').value,'');
});

const safetyBase=dailyBase+`
  ghSchedule=()=>{};SM=8;SY=1405;ST.loans=[];ST.accounts[0].initBalance=1000;
  ST.tx=[{id:'early',tp:'expense',cat:'e2',accId:'a',y:1405,m:0,day:1,a:100}];
  ST.bankBal={a:{d:{y:1405,m:0,d:3},bal:700,delta:-100}};`;
test('expired snapshot undo cannot overwrite a subsequently saved budget',async t=>{
  const f=setup(t);await f.run('init()');f.run(safetyBase);
  await f.run("balSyncToBank('a')");
  await f.run('openFriendlyBudget();budgetDraft={e2:300};saveFriendlyBudget()');
  await f.run('doUndo()');
  assert.equal(f.run('budgetsAt().e2'),300);
  assert.equal(f.run("calcAccBalance('a')"),700);
  assert.equal((await f.run("dbGet('state')")).budgetMonths['1405_8'].e2,300);
});
test('unsaved foreground changes also invalidate snapshot undo',async t=>{
  const f=setup(t);await f.run('init()');f.run(safetyBase);
  await f.run("balSyncToBank('a')");await f.run("ST.tx[0].dsc='new';doUndo()");
  assert.equal(f.run('ST.tx[0].dsc'),'new');
});
test('editing a description preserves imported amounts including fractions of a toman',async t=>{
  const f=setup(t);await f.run('init()');f.run(safetyBase);
  for(const amount of [101.7,0.1,15002.9,500]){
    f.run(`ST.tx[0].a=${amount};edTx('early');document.getElementById('tdsc').value='edited'`);
    await f.run('saveTx()');
    assert.equal(f.run('ST.tx[0].dsc'),'edited');assert.equal(f.run('ST.tx[0].a'),amount);
    assert.equal((await f.run("dbGet('state')")).tx[0].a,amount);
  }
  await f.run("edTx('early');document.getElementById('tamt').value='۱۲٫۵+۲٫۶';saveTx()");
  assert.equal(f.run('ST.tx[0].a'),15.1);
});
test('bank reconciliation reopens after a backdated change even with a later correction',async t=>{
  const f=setup(t);await f.run('init()');f.run(safetyBase);
  await f.run("balSyncToBank('a')");
  assert.equal(f.run('balIssues().length'),0);
  f.run('ST.tx.shift()');
  assert.equal(f.run("balIssues()[0]?.app"),800);
  await f.run("balOk('a')");
  f.run("ST.tx.push({id:'later',tp:'expense',accId:'a',a:45,y:1405,m:0,day:6})");
  assert.equal(f.run('balIssues().length'),0);
  f.run('ST.tx[0].a+=20');
  assert.equal(f.run("balIssues()[0]?.diff"),-80);
  f.run('ST.bankBal.a.ok=false;ST.tx[1].balanceCorrection=true');
  assert.equal(f.run('balIssues().length'),1);
  assert.match(f.run("accountCheckText('a')"),/تطبیق دوباره/);
  f.run('openBalIssues()');
  assert.doesNotMatch(f.w.document.getElementById('balm-body').textContent,/هم‌تراز کردن/);
  await f.run("balSyncToBank('a')");
  assert.equal(f.run('ST.tx.length'),2);
});
test('GitHub secrets without PIN are session only, with SHA support and no stale tab reuse',async t=>{
  const f=setup(t);await f.run('init()');
  await f.run("persistGhCfgObject({owner:'sample',repo:'demo',token:'fake-token',pass:'fake-pass'})");
  f.run("saveGhLastSha('revision')");
  assert.doesNotMatch(f.storage.get('srm_gh_cfg'),/fake-token|fake-pass/);
  assert.equal(f.run('ghCfg().token'),'fake-token');
  assert.equal(f.run('ghCfg().lastSha'),'revision');
  const g=setup(t,undefined,f.storage);await g.boot();
  assert.equal(g.run('ghOn()'),false);
  await g.run("persistGhCfgObject({owner:'sample',repo:'other',token:'different',pass:'different'})");
  assert.equal(f.run('ghOn()'),false);
});
test('disabling a PIN never writes decrypted GitHub credentials and locking clears inputs',async t=>{
  const f=setup(t);await f.run('init()');
  await f.run("persistGhCfgObject({owner:'sample',repo:'demo',token:'mock-token',pass:'mock-pass'})");
  await f.run("document.getElementById('sec-pin1').value=document.getElementById('sec-pin2').value='1234';enablePinLock()");
  assert.ok(f.run('ghRawCfg().enc'));
  f.run('openGhModal();lockApp()');
  assert.equal(f.w.document.getElementById('gh-pass').value,'');
  assert.equal(f.w.document.getElementById('gh-token').value,'');
  await f.run("document.getElementById('lockpin').value='1234';submitLockPin()");
  f.w.confirm=()=>false;await f.run('disablePinLock()');assert.ok(f.run('ghRawCfg().enc'));
  f.w.confirm=()=>true;await f.run('disablePinLock()');
  assert.doesNotMatch(f.storage.get('srm_gh_cfg'),/mock-token|mock-pass/);
  assert.equal(f.run('ghCfg().pass'),'mock-pass');
});
test('missing wrapping key cannot downgrade encrypted credentials',async t=>{
  const f=setup(t);await f.boot();
  f.run("ST.security={enabled:true};localStorage.setItem(GH_KEY,JSON.stringify({enc:{v:1},owner:'demo'}))");
  const raw=f.storage.get('srm_gh_cfg');
  await assert.rejects(f.run("persistGhCfgObject({token:'dummy',pass:'test'})"));
  assert.equal(f.storage.get('srm_gh_cfg'),raw);
});
test('transfer description edits retain both fractional legs and leave P&L unchanged',async t=>{
  const f=setup(t);await f.run('init()');
  f.run(pair44+`ST.tx.forEach(t=>t.a=31.6);openTransfer('out');
    document.getElementById('trans-from').value='a';document.getElementById('trans-to').value='b';
    document.getElementById('trans-dsc').value='edited'`);
  await f.run('doTransfer()');
  assert.match(f.run("ST.tx[0].dsc"),/edited/);
  assert.deepEqual(copy(f.run("[calcAccBalance('a'),calcAccBalance('b'),totals(ST.tx).e]")),[-31.6,31.6,0]);
});
test('legacy credentials remain recoverable until explicit PIN migration and SHA updates do not rewrite them',async t=>{
  const f=setup(t);await f.run('init()');
  const raw=JSON.stringify({owner:'example',repo:'demo',token:'old-token',pass:'old-pass',lastSha:'first'});
  f.storage.set('srm_gh_cfg',raw);f.run("saveGhLastSha('next');openGhModal()");
  assert.match(f.w.document.getElementById('gh-status').textContent,/بدون رمزنگاری/);
  assert.equal(f.storage.get('srm_gh_cfg'),raw);
  assert.doesNotMatch(f.storage.get('srm_gh_cfg_legacy_rev'),/old-token|old-pass/);
  f.w.confirm=()=>false;await f.run('saveGhCfg()');assert.equal(f.storage.get('srm_gh_cfg'),raw);
  await f.run("document.getElementById('sec-pin1').value=document.getElementById('sec-pin2').value='4567';enablePinLock()");
  assert.doesNotMatch(f.storage.get('srm_gh_cfg'),/old-token|old-pass/);
  assert.equal(f.run('ghCfg().lastSha'),'next');
  assert.equal(f.storage.has('srm_gh_cfg_legacy_rev'),false);
});
test('bank review invalidates stale acknowledgements without changing transactions',async t=>{
  const f=setup(t);await f.run('init()');f.run(safetyBase+'ST.bankBal.a.ok=true');
  const tx=f.run('JSON.stringify(ST.tx)');
  assert.equal(f.run('balIssues().length'),1);
  await f.run("balOk('a')");assert.equal(f.run('balIssues().length'),0);
  f.run('ST.accounts[0].initBalance+=500');
  assert.equal(f.run('balIssues().length'),1);
  assert.equal(f.run('JSON.stringify(ST.tx)'),tx);
});

// Payment facts, allocation and the original bank record have different lifetimes.
function chooseAllocation(f,indices){
  f.run("openLoanHistory('l');PaymentAllocation.open('l',loanInstallments('l')[0].id)");
  const boxes=f.w.document.querySelectorAll('#allocation-choices input');
  boxes.forEach((box,i)=>box.checked=indices.includes(i));
  f.run('PaymentAllocation.preview()');
  return f.w.document.getElementById('allocation-save');
}
test('moving an unsplit payment to non-adjacent dues preserves cash, identity, history and can be undone',async t=>{
  const f=await simpleLoan(t,{'loan-left-count':'3','loan-total-count':'6'});
  await payLoan(f,175,0,1,5,true);
  const facts="JSON.stringify(ST.tx.map(({dueAllocations,...t})=>t))",before=f.run(facts);
  assert.equal(chooseAllocation(f,[0,2]).disabled,false);
  await f.run('PaymentAllocation.save()');
  assert.equal(f.run(facts),before);
  assert.deepEqual(copy(f.run('loanDueItems(ST.loans[0]).map(s=>s.left)')),[0,100,25]);
  assert.equal(f.run("calcAccBalance('a')"),1825);
  assert.equal(f.run("ST.loans[0].paidBefore"),3);
  assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
  await f.run('doUndo()');
  assert.deepEqual(copy(f.run('loanDueItems(ST.loans[0]).map(s=>s.left)')),[0,25,100]);
});
test('removing allocation reopens a settled simple schedule while retaining the actual payment',async t=>{
  const f=await simpleLoan(t);await payLoan(f,200,0,1,5,true);
  assert.equal(f.run('ST.loans[0].active'),false);
  chooseAllocation(f,[]);await f.run('PaymentAllocation.save(true)');
  assert.equal(f.run('ST.loans[0].active'),true);
  assert.equal(f.run("loanGroupAmount(loanInstallments('l')[0])"),200);
  assert.equal(f.run('loanProgress(ST.loans[0]).remaining'),2);
  assert.equal(chooseAllocation(f,[0,1]).disabled,false);
  await f.run('PaymentAllocation.save()');
  assert.equal(f.run('ST.loans[0].active'),false);assert.equal(f.run("calcAccBalance('a')"),1800);
});
test('moving a split payment does not repost interest or reduce principal again',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase);await configureLoan(f);await payLoan(f,100,20);
  chooseAllocation(f,[1]);await f.run('PaymentAllocation.save()');
  assert.deepEqual(copy(f.run("loanDueItems(ST.loans[0]).slice(0,2).map(s=>s.left)")),[100,0]);
  assert.equal(f.run('ST.tx.filter(t=>t.dueAllocations).length'),1);
  chooseAllocation(f,[]);await f.run('PaymentAllocation.save(true)');
  assert.deepEqual(copy(f.run("[calcAccBalance('a'),ST.loans[0].remaining,totals(ST.tx).e]")),[1900,920,20]);
  assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
});
test('allocation refuses excess, cancellation, stale changes, lost storage and a paused form',async t=>{
  const f=await simpleLoan(t);await payLoan(f,100);
  const initial=f.run('JSON.stringify(ST)');
  assert.equal(chooseAllocation(f,[0,1]).disabled,true);
  await f.run('PaymentAllocation.save()');
  chooseAllocation(f,[1]);f.w.confirm=()=>false;await f.run('PaymentAllocation.save()');
  assert.equal(f.run('JSON.stringify(ST)'),initial);f.w.confirm=()=>true;
  f.run('ST.loans[0].schedule[1].a=45');await f.run('PaymentAllocation.save()');
  assert.match(f.w.document.getElementById('allocation-preview').textContent,/تغییر/);
  assert.equal(chooseAllocation(f,[1]).disabled,true);
  await f.run('PaymentAllocation.save()');assert.equal(f.run('loanDueItems(ST.loans[0])[1].paid'),0);
  f.run('ST.loans[0].schedule[1].a=100;sv=async()=>{throw Error("disk")}');
  chooseAllocation(f,[1]);await f.run('PaymentAllocation.save()');
  assert.match(f.w.document.getElementById('allocation-preview').textContent,/ذخیره نشد/);
  assert.equal(f.run('JSON.stringify(ST)'),initial);
  chooseAllocation(f,[1]);f.run("window.dispatchEvent(new Event('sarmaye-pause'))");
  assert.equal(f.w.document.getElementById('loanhistory-body').textContent,'');
  await f.run('PaymentAllocation.save()');assert.equal(f.run('JSON.stringify(ST)'),initial);
});
test('an older pending debit links directly, requires a due and cannot be changed into another withdrawal',async t=>{
  const f=await simpleLoan(t),el=id=>f.w.document.getElementById(id);
  f.run(`ST.tx.push({id:'older',a:70,tp:'expense',cat:'pendingReceipt',nature:'pendingReceipt',accId:'a',y:1404,m:1,day:1,smsHash:'test',src:{k:'sms',raw:'sample'}});
    for(let i=0;i<151;i++)ST.tx.push({id:'n'+i,a:1,tp:'expense',cat:'e2',accId:'a',y:1405,m:0,day:2});
    rTx();openPendingRows();openTxDetails('older')`);
  assert.equal(el('pending-review').hidden,false);assert.equal(el('ledger-list').querySelectorAll('.txi').length,1);
  const old=copy(f.run("ST.tx.find(t=>t.id==='older')")),balance=f.run("calcAccBalance('a')");
  el('tx-loan').value='l';f.run('startLoanLink()');
  assert.equal(el('loanpay-existing').disabled,true);assert.equal(el('loanpay-amt').disabled,true);
  await f.run('confirmPayInstallment()');assert.equal(f.run("loanInstallments('l').length"),0);
  el('loanpay-due').selectedIndex=2;f.run('paymentDueChanged()');
  assert.equal(f.run("toLn(payEl('amt').value)"),70);
  await f.run('confirmPayInstallment()');assert.equal(f.run('loanDueItems(ST.loans[0])[1].paid'),70);
  f.run("editInstallment('l',loanInstallments('l')[0].id);payEl('amt').value='80'");
  await f.run('saveInstallmentEdit()');assert.equal(f.run("calcAccBalance('a')"),balance);
  assert.equal(f.run("loanGroupAmount(loanInstallments('l')[0])"),70);
  assert.doesNotThrow(()=>f.run('validateBackup(ST)'));
  await f.run("removeInstallment('l',loanInstallments('l')[0].id)");
  assert.deepEqual(copy(f.run("ST.tx.find(t=>t.id==='older')")),old);
  assert.equal(f.run("calcAccBalance('a')"),balance);
});
test('protected records never become candidate loan withdrawals or general corrections',async t=>{
  const f=await simpleLoan(t);
  f.run("const probe={id:'probe',tp:'expense',cat:'e2',a:23,accId:'a',m:0,day:1,y:1405}");
  assert.equal(f.run('linkableLoanTx(probe)'),true);
  for(const key of ['transferFeeFor','recId','fxId','home','building','loanId','amlakSent','sarafiSent','isRent','isTransfer','isOpening','balanceCorrection']){
    assert.equal(f.run("DepositReview.canChange({...probe,"+key+":true})||linkableLoanTx({...probe,"+key+":true})"),false,key);
  }
  f.run("ST.amlakOutbox=[{sourceTxId:'probe'}]");
  assert.equal(f.run("linkableLoanTx(probe)"),false);
});
test('a split edit preserves the existing distribution and rejects invalid interest instead of substituting zero',async t=>{
  const f=setup(t);await f.run('init()');f.run(scheduledLoanBase);await configureLoan(f);
  f.run(`const parts=ST.loans[0].schedule.slice(0,2).map(s=>({dueId:s.id,a:50}));
    postLoanPayment(ST.loans[0],100,30,{y:1405,m:1,d:5},'a',parts);
    editInstallment('l',loanInstallments('l')[0].id);payEl('int').value='oops'`);
  const before=f.run('JSON.stringify(ST)');
  await f.run('saveInstallmentEdit()');assert.equal(f.run('JSON.stringify(ST)'),before);
  await f.run("payEl('int').value='۲۰';saveInstallmentEdit()");
  assert.equal(f.run('totals(ST.tx).e'),20);
  assert.deepEqual(copy(f.run("loanGroupAllocations(loanInstallments('l')[0])")),copy(f.run('parts')));
  assert.equal(f.run("calcAccBalance('a')"),1900);
});

test('24.71 statement validation names missing periods, invalid rows and duplicates before preview',async t=>{
 const f=setup(t);await f.run('init()');const baseline=f.run('JSON.stringify(ST)');
 f.run(`const day71={y:1405,m:0,d:1}, sample71={type:'sarmaye-statement-import',bank:'بانک',acctNo:'test',opening:{...day71,a:500},closing:400,
 rows:[{n:1,date:day71,dir:'out',a:100,nature:'operating'}]}`);
 assert.throws(()=>f.run('validateStatementFile(sample71)'),/بازه/);
 f.run('sample71.period={from:day71,to:day71};validateStatementFile(sample71)');
 assert.throws(()=>f.run('validateStatementFile({...sample71,rows:sample71.rows.concat(sample71.rows)})'),/ردیف/);
 assert.throws(()=>f.run('validateStatementFile({...sample71,rows:[null]})'),/ردیف/);
 assert.equal(f.run('JSON.stringify(ST)'),baseline);
});
test('24.71 localized amount search pages long days without changing totals or filters',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 f.run(dailyBase+`ST.tx=Array.from({length:101},(_,i)=>({id:'pg'+i,tp:'expense',a:1500,cat:'e2',accId:'a',day:1,m:0,y:1405,nature:'operating'}));
 setTxAccFilter('a');setTxSearch('۱٬۵۰۰')`);
 const rows=()=>d.querySelectorAll('#txl .txi').length;
 assert.equal(rows(),80);assert.match(d.querySelector('#txl .dayhdr').textContent,/۱۵۱٬۵۰۰/);
 f.run(d.getElementById('tx-next').getAttribute('onclick'));assert.equal(rows(),101);
 f.run(d.querySelector('#tx-filter-summary button:last-child').getAttribute('onclick'));
 assert.equal(f.run('txAccFilter'),'a');assert.equal(f.run('txSearchTerm'),'');assert.equal(rows(),80);
 assert.equal(f.run('ST.tx.length'),101);
});
test('24.71 loan shortcut only prepares payment, multiple late installments open the schedule',async t=>{
 const f=await simpleLoan(t);const d=f.w.document;
 f.run("cls('loanschedulem');openLoanList()");
 assert.ok(d.querySelector('#loan-list .next-due'));
 const before=f.run('JSON.stringify(ST)');
 f.run("reviewNextDue('l',true)");
 assert.equal(d.getElementById('loanpay-due').value,f.run('ST.loans[0].schedule[0].id'));
 assert.ok(d.getElementById('loanpaym').classList.contains('on'));
 assert.equal(f.run('JSON.stringify(ST)'),before);
 f.run("cls('loanpaym');today=()=>({y:1405,m:4,d:20});openLoanList()");
 assert.equal(d.querySelector('#loan-list .next-due'),null);
 f.run("reviewNextDue('l',true)");assert.ok(d.getElementById('loanschedulem').classList.contains('on'));
 assert.equal(f.run('JSON.stringify(ST)'),before);
});
test('24.71 release badge, form mode and calculator UI do not change the ledger',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document,before=f.run('JSON.stringify(ST)');
 const release=d.getElementById('release');assert.equal(d.getElementById('release-badge').hidden,false);
 release.open=true;release.dispatchEvent(new f.w.Event('toggle'));
 assert.equal(f.storage.get('srm_release_seen'),f.run('APP_VERSION'));
 f.run('openLoanForm()');
 const parent=()=>d.getElementById('loan-total-group').parentElement.id;
 assert.equal(parent(),'loan-count-options');
 f.run("document.getElementById('loan-kind').value='new';loanKindChanged()");
 assert.equal(parent(),'loan-total-new');
 f.run("cls('loanfm');openQuick()");
 assert.ok(d.getElementById('qa-k-plus').hidden);
 f.run("toggleCalculator(document.getElementById('qa-calc'))");
 assert.equal(d.getElementById('qa-k-plus').hidden,false);
 assert.equal(f.run('JSON.stringify(ST)'),before);
});

test('24.71 secondary settings and weekly content stay inside their own screens',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 for(const selector of ['#s0 .daily-left #rtx','#s0 #home-week-details #dashWeek','#s4 .appearance #set-theme','#s4 .appearance #cat-inc-count','#s4 #more-about','#s4 #settings-reset','.app > .bnav'])
   assert.ok(d.querySelector(selector),selector);
 assert.equal(d.querySelectorAll('.app>.scr').length,4);
 assert.equal(d.querySelectorAll('.app .ov').length,0);
});

test('24.72 linked FX legs keep their signed effect until receipt, even when the delivery log rolls over',async t=>{
  const f=setup(t);await f.boot();
  f.run(`ST=migrateState(def());const eur=sarafiAcc(true),date={y:1405,m:0,d:1};
    for(const [id,kind,a] of [['b','expense',5000000],['s','income',2000000]]){
      const base={a,y:1405,m:0,day:1,transferId:id,isTransfer:true,nature:'transfer'};
      ST.tx.push({...base,id,tp:kind,accId:'cash'}, {...base,id:id+'2',tp:kind==='expense'?'income':'expense',accId:eur.id});
      sfPushFromTransfer(kind==='expense'?'cash':eur.id,kind==='expense'?eur.id:'cash',a,date);
    }
    const [buy,sale]=ST.sarafiOutbox.map(x=>x.id);
    ST.sarafiOutbox=[];ST.bridgeLog=[];ST=migrateState(JSON.parse(JSON.stringify(ST)));
    const status={v:2,phase:'active',revision:1,target:10000000,receipts:{settled:[],ignored:[],waiting:[buy,sale]}};`);
  assert.equal(f.run('fxReconcile(status).target'),13000000);
  assert.equal(f.run('fxReconcile({...status,target:15000000,receipts:{settled:[buy],ignored:[],waiting:[sale]}}).target'),13000000);
  assert.equal(f.run('fxReconcile({...status,target:13000000,receipts:{settled:[buy,sale],ignored:[],waiting:[]}}).target'),13000000);
  assert.equal(f.run('fxReconcile({...status,receipts:{settled:[buy],ignored:[],waiting:[buy]}})'),null);
  assert.equal(f.run('fxReconcile({v:2,target:10000000})'),null);
  assert.equal(f.run('ST.fxRevision=1;fxReconcile(status)'),null);
});

test('24.72 property allocation uses dated ownership and does not change bank transactions or net worth',async t=>{
  const f=setup(t);await f.boot();
  f.run(`today=()=>({y:1405,m:9,d:26});const data={props:[{id:'p',name:'ملک',share:80,history:[[null,60],[[1405,8,20],80]]}],ack:[['r','matched','p|rent|in|10000000|1405|8|15']]};
    const base={m:8,y:1405,nature:'operating',accId:'bank'};
    ST.tx=[{...base,day:15,tp:'income',a:10000000,home:{id:'r',pid:'p',kind:'rent'}},
      {...base,day:21,tp:'expense',a:5000000,home:{pid:'p',kind:'op',mode:'ratio'}}];
    const before=JSON.stringify(ST),nw=netWorth();`);
  assert.deepEqual(copy(f.run('BookPort.shares(ST.tx,data).items[0]')),{name:'ملک',rent:10000000,cost:5000000,myRent:6000000,myCost:4000000,shared:true});
  assert.equal(f.run('JSON.stringify(ST)===before&&netWorth()===nw'),true);
  assert.equal(f.run("data.ack[0][1]='conflict';BookPort.shares(ST.tx,data).missing"),1);
  assert.equal(f.run('BookPort.shares(ST.tx,null).missing'),2);
});
test('24.73 quick transfer suggests only an unambiguous bank pair and keeps the direction visible',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 const a={id:'a',bank:'ملی',kind:'bank'},b={id:'b',bank:'ملت',kind:'bank'};
 function start(accounts,last='a'){
  f.run('ST=migrateState(def());ST.accounts='+JSON.stringify(accounts)+';ST.lastAccId='+JSON.stringify(last)+';openQuick();qaTp("transfer")');
  return d.getElementById('qa-to').value;
 }
 assert.equal(start([a,b]),'b');
 assert.match(d.getElementById('quick-submit').textContent,/ملی.*ملت/);
 f.run('qaSwap()');assert.match(d.getElementById('quick-submit').textContent,/ملت.*ملی/);
 assert.equal(f.run('ST.tx.length'),0);
 assert.equal(start([a,b],''),'');
 assert.equal(start([a,b,{id:'c',bank:'صادرات'}]),'');
 assert.equal(start([a,b,{id:'c',bank:'صادرات',archived:true}]),'b');
 assert.equal(start([a,{...b,bank:a.bank}]),'');
 assert.equal(start([a,{...b,kind:'invest'}]),'');
 assert.equal(start([a,{...b,id:f.run('SAVINGS_ACC_ID')}]),'');
});
test('24.73 next installment review shows the funding account and amount before saving',async t=>{
 const f=await simpleLoan(t),d=f.w.document;
 f.run("cls('loanschedulem');openLoanList();reviewNextDue('l',true)");
 const impact=d.getElementById('pay-impact').textContent;
 assert.ok(impact.includes(d.getElementById('loanpay-acc').selectedOptions[0].textContent));
 assert.ok(impact.includes(f.run("money(toLn(payEl('amt').value))")));
});

const bankReview74=`
 ST=migrateState(def());ghSchedule=()=>{};ST.smsAuditDone=true;setLastBackupTs();
 ST.accounts=[{id:'bank',bank:'بانک نمونه',initBalance:50000000},{id:'broker',bank:'کارگزاری',kind:'invest',initBalance:0}];
 const sampleDay={day:16,m:8,y:1405},sampleLeg={...sampleDay,isTransfer:true,transferId:'pair',nature:'transfer',a:50000000};
 ST.tx=[{...sampleDay,id:'salary',accId:'bank',tp:'income',a:1010397,cat:'i1'},
   {...sampleLeg,id:'debit',accId:'bank',tp:'expense'},
   {...sampleLeg,id:'credit',accId:'broker',tp:'income'},
   {...sampleDay,id:'later',day:17,accId:'bank',tp:'expense',balanceCorrection:true,nature:'revaluation',a:100}];
 ST.bankBal={bank:{d:{d:16,m:8,y:1405},time:'09:10',bal:51010397,delta:1010397}};
`;
test('24.74 a matching transfer can be reviewed and undone without rewriting either leg or a later adjustment',async t=>{
 const f=setup(t);await f.run('init()');f.run(bankReview74);
 const d=f.w.document,tx=f.run("JSON.stringify(ST.tx)"),worth=f.run("netWorth()");
 f.run("rDash();openBalIssues()");
 assert.ok(d.querySelector('#balm-body [data-bank="afterSMS"]'));
 assert.match(d.getElementById('balm-body').textContent,/انتقال به کارگزاری/);
 assert.equal(f.run('balIssues()[0].app'),1010397);
 assert.equal(f.run('balIssues()[0].diff'),50000000);
 assert.equal(d.querySelector('#balm-body [data-bank="align"]'),null);
 f.run("openBankDay('bank','bankAdjustments')");
 assert.deepEqual(copy(f.run("ledgerEntries(ledgerQuery).map(t=>t.id)")),['later']);
 f.run("returnToBankReview();prepareBankReview('bank','afterSMS')");
 assert.equal(f.run('balIssues().length'),1);
 await f.run("confirmBankReview()");
 assert.equal(f.run("balIssues().length"),0);
 assert.match(f.run("accountCheckText('bank')"),/انتقال پس از پیامک/);
 assert.equal(f.run('JSON.stringify(ST.tx)'),tx);assert.equal(f.run('netWorth()'),worth);
 await f.run("doUndo()");assert.equal(f.run('balIssues().length'),1);
 assert.equal(f.run('JSON.stringify(ST.tx)'),tx);
});
test('24.74 checks transfer direction, pairing, overlapping amounts, SMS origin and fees before suggesting timing',async t=>{
 const f=setup(t);await f.run('init()');f.run(bankReview74);
 const hint=()=>f.run('!!bankTransferHint(balIssues()[0])');
 assert.ok(hint());
 f.run("ST.bankBal.bank.sourceTxId='debit'");assert.equal(hint(),false);
 f.run("delete ST.bankBal.bank.sourceTxId; ST.tx[2].a--");assert.equal(hint(),false);
 f.run("ST.tx[2].a++;ST.tx[3].transferFeeFor='pair'");assert.equal(hint(),false);
 f.run("delete ST.tx[3].transferFeeFor;ST.tx.push({...ST.tx[1],id:'dup',transferId:'other'});ST.accounts[0].initBalance+=50000000");
 assert.equal(hint(),false);
 f.run("ST.tx.pop();ST.accounts[0].initBalance-=50000000;ST.bankBal.bank.bal-=100000000");
 assert.equal(hint(),false);
 f.run("ST.bankBal.bank.bal+=100000000;ST.bankBal.bank.time='';openBalIssues()");
 assert.equal(f.w.document.querySelector('[data-bank=afterSMS]'),null);
});
test('24.74 prevents an expired confirmation and reopens after offsetting edits or transfer changes',async t=>{
 const f=setup(t);await f.run('init()');f.run(bankReview74);
 f.run("prepareBankReview('bank','afterSMS');ST.bankBal.bank.time='09:11'");
 await f.run("confirmBankReview()");assert.equal(f.run('balIssues().length'),1);
 await f.run("prepareBankReview('bank','afterSMS');confirmBankReview()");
 assert.equal(f.run('balIssues().length'),0);
 f.run("ST.tx[2].accId='other'");assert.equal(f.run('balIssues().length'),1);
 f.run("ST.tx[2].accId='broker';ST.tx.push({...ST.tx[0],id:'adj1',a:100},{...ST.tx[0],id:'adj2',a:100,tp:'expense'})");
 assert.equal(f.run('balIssues()[0].diff'),50000000);
});
test('24.74 uncertain transfer is never posted as missing income, auto-balanced or bulk dismissed',async t=>{
 const f=setup(t);await f.run('init()');f.run(bankReview74);
 const before=f.run("ST.tx.pop();ST.tx.shift();ST.bankBal.bank.bal=50000000;JSON.stringify(ST.tx)");
 assert.equal(f.run("bankCheck('bank',ST.bankBal.bank.d,50000000)"),'uncertain');
 f.run("balRecordMissing('bank')");assert.equal(f.w.document.getElementById('qam').classList.contains('on'),false);
 await f.run("balSyncToBank('bank')");await f.run('balOkAll()');
 assert.equal(f.run('balIssues().length'),1);assert.equal(f.run('JSON.stringify(ST.tx)'),before);
 f.run("ST.bankBal.bank.bal=0");assert.equal(f.run("balIssues().length"),0);
});
test('24.74 dashboard keeps SMS in quick entry, monthly bars respect privacy, no monetary claim on alert',async t=>{
 const f=setup(t);await f.run('init()');const d=f.w.document;
 f.run(bankReview74+"SY=1405;SM=8;NW_SHOW=false;rDash()");
 assert.equal(d.querySelector('#s0 [onclick*=smsPasteQuick]'),null);
 assert.ok(d.querySelector('#qam #quick-sms'));
 assert.equal(d.getElementById('di-bar').style.width,'0%');
 assert.doesNotMatch(d.getElementById('dashTodo').textContent,/۵۰٬۰۰۰٬۰۰۰|بیشتر از اپ/);
 f.run("openQuick();document.getElementById('qa-amt').value='123';smsPasteQuick()");
 assert.ok(d.querySelector('#qam.on'));assert.equal(d.activeElement.id,'smst');
 f.run("cls('smsm')");assert.equal(d.getElementById('qa-amt').value,'123');
});

test('cancel payment returns to the same schedule without changing balances or dues',async t=>{
 const f=await simpleLoan(t);
 const before=copy(f.run('ST'));
 f.run("openLoanSchedule('l');toggleLoanDueSelection(ST.loans[0].schedule[0].id,true);beginSelectedLoanPayment()");
 const d=f.w.document;
 f.run(d.querySelector('#loanpaym [onclick="cancelLoanPayment()"]').getAttribute('onclick'));
 assert.ok(d.getElementById('loanschedulem').classList.contains('on'));
 assert.ok(!d.getElementById('loanpaym').classList.contains('on'));
 assert.deepEqual(copy(f.run('ST')),before);
});

test('24.79 an edited FX leg cannot reuse a stale or unbound receipt',async t=>{
  const f=setup(t);await f.boot();
  f.run(`ST=migrateState(def());
    const leg={id:'t',a:9000000,y:1405,m:8,day:28,isTransfer:true,transferId:'x',tp:'expense',fxRef:'b',fxRev:1,fxReview:true};
    ST.tx=[leg];
    const status={v:2,phase:'active',revision:1,target:10000000};
    function checkReceipt(stamps){
      return fxReconcile({...status,receipts:{settled:['b'],waiting:[],ignored:[],stamps}});
    }`);
  assert.equal(f.run("checkReceipt().hold"),true);
  assert.equal(f.run("checkReceipt([['b','pay|10000000|1405|8|28|0']]).marks[0].result"),null);
  assert.equal(f.run("checkReceipt([['b','pay|9000000|1405|8|27|1']]).hold"),true);
  assert.equal(f.run("checkReceipt([['b','pay|9000000|1405|8|28|1']]).marks[0].result"),'settled');
  assert.equal(f.run("checkReceipt([['b','one'],['b','two']])"),null);
  assert.equal(f.run("fxReconcile({...status,receipts:{settled:[],ignored:[],waiting:['b'],review:['b']}}).hold"),true);
});

test('24.79 FX spending follows category changes unless the user classified it locally',async t=>{
  const f=setup(t);await f.boot();
  f.run(`ST=migrateState(def());const eu=sarafiAcc(true);
    ST.cats.expense=[{id:'travel',n:'سفر'},{id:'food',n:'خوراک'}];
    const expense={id:'one',amt:20,cur:'USD',toman:2000000,date:{y:1405,m:8,d:28}};
    const refresh=cat=>sarafiSpends([{...expense,cat}],eu);
    refresh('سفر');const imported=ST.tx.find(t=>t.sfSpend==='one');`);
  assert.equal(f.run('imported.cat'),'travel');
  assert.equal(f.run("delete imported.sfAutoCat;refresh('خوراک');imported.cat"),'food');
  assert.equal(f.run("imported.cat='local';refresh('سفر');imported.cat"),'local');
  assert.equal(f.run("ST.tx.filter(t=>t.sfSpend).length"),1);
});

test('24.79 receipts from older currency books cannot certify a new valuation',async t=>{
  const f=setup(t);await f.boot();
  f.run(`ST=migrateState(def());
    const leg={id:'bank',a:10000000,y:1405,m:8,day:28,isTransfer:true,transferId:'x',tp:'expense',fxRef:'b',fxResult:'settled'};
    ST.tx=[leg];ST.sarafiOutbox=[];
    const status={v:2,phase:'active',revision:1,target:-1000000,receipts:{settled:['b'],ignored:[],waiting:[]}};`);
  assert.equal(f.run('fxWaiting().length'),1);
  assert.equal(f.run('fxReconcile(status).hold'),true);
  assert.match(f.run('fxPendingRow(fxWaiting()[0])'),/رسید قدیمی/);
  f.run('queueBankReview(leg,fxBankStamp(leg))');
  assert.equal(f.run('ST.sarafiOutbox[0].id'),'b');
  assert.equal(f.run('ST.sarafiOutbox[0].rev'),1);
  assert.equal(f.run('fxReconcile(status).hold'),true);
  assert.equal(f.run("status.receipts.stamps=[['b','pay|10000000|1405|8|28|1']];fxReconcile(status).hold"),false);
});

async function biometricFixture(t){
  const f=setup(t);await f.run('init()');
  const {w,run}=f,d=w.document,id=new Uint8Array([12,13,14]).buffer;
  let vis='visible',calls=0;
  Object.defineProperty(d,'visibilityState',{configurable:true,get:()=>vis});
  w.PublicKeyCredential=function(){};
  const auth={create:async()=>({rawId:id}),get:async options=>{
    calls++;auth.options=options;return auth.respond();
  },respond:async()=>({rawId:id})};
  Object.defineProperty(w.navigator,'credentials',{value:auth});
  d.getElementById('sec-pin1').value=d.getElementById('sec-pin2').value='4321';
  await run('enablePinLock()');await run('toggleBiometricLock()');
  return {run,d,w,auth,calls:()=>calls,visibility:v=>{vis=v;d.dispatchEvent(new w.Event('visibilitychange'));}};
}
test('auto biometric unlock starts once on a visible lock and coalesces repeated taps',async t=>{
  const {run,w,auth,calls}=await biometricFixture(t);
  const locked=run('lockApp()');
  w.dispatchEvent(new w.Event('pageshow'));
  const active=run('bioAttempt.result');
  assert.equal(run('unlockWithBiometric()'),active);
  assert.equal(await active,true);await locked;
  assert.equal(calls(),1);assert.equal(auth.options.publicKey.userVerification,'required');
  assert.equal(run('__appLocked'),false);
});
test('hidden lock waits for foreground, cancellation stays locked, cooldown prevents prompts',async t=>{
  const {run,auth,visibility,calls,d}=await biometricFixture(t);
  auth.respond=async()=>{throw Object.assign(Error(),{name:'NotAllowedError'});};
  run('ST.security.autoLockMin=0');visibility('hidden');
  assert.equal(run('__appLocked'),true);assert.equal(run('bioAttempt'),null);
  visibility('visible');assert.equal(await run('bioAttempt.result'),false);
  visibility('hidden');visibility('visible');
  assert.equal(calls(),1);assert.equal(run('__appLocked'),true);assert.equal(run('bioAttempt'),null);
  d.getElementById('lockpin').value='4321';await run('submitLockPin()');
  assert.equal(run('__appLocked'),false);
  run('localStorage.setItem(PIN_LOCKOUT_KEY,JSON.stringify({until:Date.now()+30000}));lockApp()');
  assert.equal(run('bioAttempt'),null);assert.equal(calls(),1);
});
test('late biometric completion cannot unlock a subsequent lock after PIN entry',async t=>{
  const {run,auth,d}=await biometricFixture(t);
  let ready,finish;const started=new Promise(r=>ready=r),success=auth.respond;
  auth.respond=()=>new Promise(resolve=>{finish=()=>resolve(success());ready();});
  run('lockApp()');const p=run('bioAttempt.result');await started;
  d.getElementById('lockpin').value='4321';await run('submitLockPin()');
  assert.equal(auth.options.signal.aborted,true);
  auth.respond=async()=>null;run('lockApp()');finish();
  assert.equal(await p,false);await run('bioAttempt?.result');assert.equal(run('__appLocked'),true);
});
async function backupFixture(t){
  const f=setup(t);await f.boot();
  const api={file:{sha:'base'},puts:0};
  f.w.remoteBackup=async(path,opt={})=>{
    if(!path)return {ok:true,json:async()=>({private:true,full_name:'test/test'})};
    if(opt.method==='PUT'){
      api.puts++;
      const body=JSON.parse(opt.body);
      if(api.conflict)return {ok:false,status:409};
      api.file={sha:'posted'+api.puts,encoding:'base64',content:body.content};
      if(api.lock)f.run('lockApp()');
      if(api.drop)throw Error('response lost');
      return {ok:true,json:async()=>({content:{sha:api.file.sha}})};
    }
    return {ok:true,json:async()=>copy(api.file)};
  };
  await f.run("localStorage.setItem(GH_KEY,JSON.stringify({owner:'test',repo:'test',token:'fixture-token',pass:'fixture-pass',lastSha:'base'}));ghFetch=remoteBackup;ST.tx=[{id:'t',tp:'income',a:1,cat:'s1',day:1,m:0,y:1405}];sv()");
  return {...f,api};
}
test('lost backup response is recognized from encrypted bytes, without a second write',async t=>{
  const {run,api,storage}=await backupFixture(t);api.drop=true;
  assert.equal(await run('ghBackup(true)'),false);
  assert.doesNotMatch(storage.get('srm_gh_pending'),/fixture|income|token|pass/);
  api.drop=false;
  assert.equal(await run('ghBackup(true)'),true);
  assert.equal(api.puts,1);assert.equal(run('ghCfg().lastSha'),'posted1');
  assert.equal(run('!!pendingGhBackup()'),false);assert.equal(storage.has('srm_gh_pending'),false);
});
test('locking during PUT recovers after PIN unlock and does not skip subsequent edits',async t=>{
  const {run,api,w}=await backupFixture(t);
  w.document.getElementById('sec-pin1').value=w.document.getElementById('sec-pin2').value='4321';
  await run('enablePinLock()');api.lock=true;
  assert.equal(await run('ghBackup(true)'),false);assert.equal(run('__appLocked'),true);
  w.document.getElementById('lockpin').value='4321';await run('submitLockPin()');
  api.lock=false;await run('ST.tx[0].a=42;sv()');
  assert.equal(await run('ghBackup(true)'),true);assert.equal(api.puts,2);
  assert.equal(run('ghCfg().lastSha'),'posted2');assert.equal(run('!!pendingGhBackup()'),false);
});
test('another writer after a lost response remains a true conflict, and branch-only 409 is retryable',async t=>{
  const {run,api,storage}=await backupFixture(t);api.conflict=true;
  assert.equal(await run('ghBackup(true)'),false);assert.equal(storage.has('srm_gh_issue'),false);
  api.conflict=false;api.drop=true;await run('ghBackup(true)');
  api.file={sha:'other',content:'b3RoZXI=',encoding:'base64'};api.drop=false;
  assert.equal(await run('ghBackup(true)'),false);
  assert.equal(storage.get('srm_gh_issue'),'conflict');assert.equal(api.puts,2);
  assert.equal(run('ghCfg().lastSha'),'base');
});
test('read-only GitHub comparison checks the entire encrypted state including non-transaction changes',async t=>{
  const {run,api,storage,w}=await backupFixture(t);
  const before=copy(run('ST')),message=()=>w.document.getElementById('gh-comparison').textContent;
  storage.set('srm_gh_issue','conflict');run('openGhModal()');
  assert.equal(w.document.getElementById('gh-compare').hidden,false);
  async function compare(expr){
    api.file={sha:'origin',encoding:'base64',content:await run("(async()=>ghB64(JSON.stringify(await encryptJSON("+expr+",ghCfg().pass))))()")};
    await run('ghCompare()');
    assert.equal(api.puts,0);assert.deepEqual(copy(run('ST')),before);
  }
  await compare('{...ST,loans:[{id:"loan"}]}');
  assert.match(message(),/وام‌ها/);assert.equal(storage.get('srm_gh_issue'),'conflict');
  await compare('{...ST,tx:[{...ST.tx[0],a:9},{id:"remote"}]}');
  assert.match(message(),/فقط در GitHub ۱/);assert.match(message(),/محتوای متفاوت ۱/);
  assert.equal(run('ghCfg().lastSha'),'base');
  api.file.content='dGVzdA==';await run('ghCompare()');assert.match(message(),/کامل نشد/);
  assert.equal(storage.get('srm_gh_issue'),'conflict');
  await compare('{...ST,_savedAt:1,_storageRev:"elsewhere"}');
  assert.match(message(),/یکسان/);assert.equal(storage.has('srm_gh_issue'),false);
  assert.equal(run('ghCfg().lastSha'),'origin');assert.equal(run('!!pendingGhBackup()'),false);
});

test('passkey repair preserves the old pairing on cancel and registers a discoverable platform credential',async t=>{
  const {auth,run,d}=await biometricFixture(t);
  run('openSecuritySettings()');
  assert.equal(d.getElementById('sec-bio-repair').style.display,'flex');
  const pin=run('ST.security.pinHash'),cfg=copy(run('bioCfg()')),secret=await run("dbGet('bio_secret')");
  auth.create=async()=>{throw Object.assign(Error(),{name:'NotAllowedError'});};
  await run('registerBiometric()');
  assert.deepEqual(copy(run('bioCfg()')),cfg);
  assert.equal(await run("dbGet('bio_secret')"),secret);
  const id=new Uint8Array([66,77,88]).buffer;let options;
  auth.create=async o=>{options=o;return {rawId:id,response:{getTransports:()=>['internal','hybrid']}};};
  await run('registerBiometric()');
  assert.equal(options.publicKey.authenticatorSelection.residentKey,'required');
  assert.equal(options.publicKey.authenticatorSelection.authenticatorAttachment,'platform');
  assert.equal(run('ST.security.pinHash'),pin);
  assert.notEqual(run('bioCfg().credB64'),cfg.credB64);
  auth.respond=async()=>({rawId:id});
  run('lockApp()');assert.equal(await run('bioAttempt.result'),true);
  assert.deepEqual(copy(auth.options.publicKey.allowCredentials[0].transports),['internal','hybrid']);
  assert.equal(auth.options.publicKey.userVerification,'required');
});
test('comparison identifies a remote-only transaction locally, clears on close and detects a newer remote version',async t=>{
  const {run,api,storage,w}=await backupFixture(t);
  storage.set('srm_gh_issue','conflict');
  const content=await run(`(async()=>ghB64(JSON.stringify(await encryptJSON({...ST,tx:[...ST.tx,
    {id:'r',tp:'expense',a:41500,m:8,y:1405,day:28,cat:'e2',dsc:'<i>خرید</i>'}]},ghCfg().pass))))()`);
  api.file={sha:'r1',content,encoding:'base64'};
  await run('openGhModal();ghCompare()');
  const box=w.document.getElementById('gh-comparison');
  assert.match(box.textContent,/فقط در GitHub ۱/);
  assert.match(box.textContent,/۱۴۰۵\/۰۹\/۲۸/);
  assert.match(box.textContent,/۴۱٬۵۰۰ تومان/);
  assert.match(box.textContent,/سوپرمارکت/);
  assert.match(box.textContent,/خرید/);assert.equal(box.children.length,0);
  assert.equal(run('ST.tx.length'),1);assert.equal(api.puts,0);
  run("cls('ghm')");assert.equal(box.textContent,'');
  api.file.sha='r2';run('openGhModal()');
  w.confirm=()=>true;assert.equal(await run('ghBackup(false)'),false);
  assert.equal(api.puts,0);assert.equal(storage.get('srm_gh_issue'),'conflict');
  await run('ghCompare()');w.confirm=()=>false;
  assert.equal(await run('ghBackup(false)'),false);assert.equal(api.puts,0);
  w.confirm=()=>true;assert.equal(await run('ghBackup(false)'),true);
  assert.equal(api.puts,1);assert.equal(storage.has('srm_gh_issue'),false);
});

test('Sarafi v4 preserves the currency and fractional amount when importing a linked expense twice',async t=>{
 const f=setup(t);await f.boot();
 for(const [code,label] of Object.entries({CNY:'یوان چین',GBP:'پوند انگلیس',TRY:'لیر ترکیه',CAD:'دلار کانادا',AED:'درهم امارات'})){
   f.w.code=code;
   f.run(`for(let i=0;i<2;i++)sarafiSpends([{id:'fx-test',toman:50000,amt:1.25,date:{y:1405,m:8,d:2},cur:code}],{id:'fx'})`);
   assert.equal(f.run("ST.tx.filter(t=>t.sfSpend==='fx-test').length"),1);
   const title=f.run("ST.tx.find(t=>t.sfSpend==='fx-test').dsc");
   assert.ok(title.includes(label)&&title.includes('۱٫۲۵')&&!title.includes('€'));
 }
});
