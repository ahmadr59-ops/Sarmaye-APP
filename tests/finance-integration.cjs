// From the parent of Sarmaye-APP, Amlak-APP and Sarafi-APP run node Sarmaye-APP/tests/finance-integration.cjs (Node 24).
// Install Sarmaye-APP dev dependencies first. Reads source files only, uses synthetic data.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const dir=a=>path.resolve(fs.existsSync(a+'-APP')?a+'-APP':a);
const read=(a,f)=>fs.readFileSync(path.join(dir(a),f),'utf8');
const {JSDOM}=require(require.resolve('jsdom',{paths:[dir('Sarmaye')]}));
const inline=html=>[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).join('\n;\n');
// Both real FX1 codecs, a synthetic Contents endpoint, no external credentials.
const windows=[],files=new Map();
let writes=0;
function remote(path,opt={}){
 let data=files.get(path),status=data?200:404;
 if(opt.method==='PUT'){
   const {sha,content}=JSON.parse(opt.body);
   if(sha!==data?.sha)throw Error('stale PUT');
   const next=(++writes).toString(16).padStart(40,'0');
   files.set(path,{type:'file',sha:next,encoding:'base64',content});
   data={content:{sha:next}};status=200;
 }
 return {ok:status===200,status,json:()=>structuredClone(data)};
}
async function pair(client,code,bank=false){
 client.set('testCode',code);
 client("ghOn=()=>true;ghCfg=()=>({owner:'demo',repo:'test',token:'fixture',share:true,approved:true})");
 if(bank)client("CostLink.destination=()=>'demo/test';verifyPrivate=async()=>true;ghFetch=remote;CostLink.request=async(d,p)=>remote(p).json()");
 else client("ghFetch=(ctx,path,opt)=>remote(path,opt);sv=async()=>{};function render(){}");
 await client("(async()=>{const l=await FxChannel.derive(testCode,'demo/test');await FxChannel.bind(l,()=>true)})()");
}
function make(a,html,sharedDB){
 const dom=new JSDOM(html,{url:'https://example.test/',runScripts:'outside-only'});
 const w=dom.window;windows.push(w);
 Object.defineProperty(w,'crypto',{value:require('node:crypto').webcrypto});
 w.indexedDB=sharedDB||new (require(require.resolve('fake-indexeddb',{paths:[dir('Sarmaye')]})).IDBFactory)();
 w.remote=remote;w.resetFiles=()=>files.clear();
 Object.assign(w,{TextEncoder,TextDecoder,structuredClone,fetch:async()=>{throw Error('Network disabled')},
  setTimeout:()=>0,setInterval:()=>0,scrollTo(){},confirm:()=>true,alert(){},matchMedia:()=>({matches:false,addListener(){},addEventListener(){}})});
 const run=src=>vm.runInContext(src,dom.getInternalVMContext(),{filename:a});
 run.set=(k,v)=>{w[k]=JSON.parse(JSON.stringify(v));};
 return run;
}
const records=[];
function check(id,actual,expected){
 let ok=JSON.stringify(actual)===JSON.stringify(expected);
 records.push({id,actual,expected,ok});console.log(ok?'PASS':'REVIEW',id,JSON.stringify(actual),ok?'':'expected '+JSON.stringify(expected));
}
async function main(){
 const th=read('Sarafi','tests/test.html'),t=make('Sarafi-tests',th);
 t(read('Sarafi','ledger.js'));t(inline(th));
 if(!t("document.querySelector('#test-summary').textContent.includes('FAIL: 0')"))throw Error('Sarafi unit tests');
 console.log('SARAFI',t("document.title"),t("document.querySelector('#test-summary').textContent"));
 // Two independent pages, one IndexedDB. Use production persistence and commit.
 const firstPage=make('first-tab',read('Sarafi','index.html'));
 const otherPage=make('old-tab',read('Sarafi','index.html'),firstPage('indexedDB'));
 for(const page of [firstPage,otherPage]){
   page(read('Sarafi','ledger.js'));page(read('Sarafi','sync.js'));
   page('function ntf(){} function render(){} function closeSheet(){}');
   await page('loadState()');
 }
 check('FX-FIRST-WRITE',await firstPage("commit(()=>{const date={y:1405,m:8,d:26};const d=addDeal({date,amt:100,rate:100000});addPay(d.id,{date,amount:6000000})},'saved')"),true);
 check('FX-STALE-WRITE',await otherPage("commit(()=>ST.settings.marker='stale','saved')"),false);
 check('FX-STALE-BLOCKED',otherPage("writeBlocked"),true);
 check('FX-PRIOR-PAYMENT',await otherPage("dbGet('state').then(d=>d.deals[0].pays[0].amount)"),6000000);
 const sh=read('Sarmaye','index.html'),ah=read('Amlak','index.html');
 const s=make('Sarmaye',sh),a=make('Amlak',ah),f=make('Sarafi',read('Sarafi','index.html'));
 s(inline(sh).replace(/\ninit\(\);\s*$/,''));s(read('Sarmaye','ai-model.js'));s(read('Sarmaye','wealth.js'));
 a(inline(ah).replace(/^if\(document.readyState===.*?boot\(\);$/m,''));
 f(read('Sarafi','ledger.js'));f(read('Sarafi','sync.js'));
 console.log('VERSIONS',[s,a,f].map(r=>r('APP_VERSION')));
 s(`today=()=>({y:1405,m:9,d:26,wd:'test'});sv=async()=>{};ghOn=()=>true;storageHealthy=true;rDash=()=>{};ntf=()=>{};
 const D={y:1405,m:8,d:26}, prices={manual:{},latest:{},history:{}};
 function reset(){ST=migrateState(def());SM=8;SY=1405;
 ST.accounts=[{id:'cash',bank:'بانک',kind:'bank',initDate:{y:1405,m:0,d:1},initBalance:0}];ST.tx=[];ST.loans=[];ST.sarafiOutbox=[];upsertOpeningTx(ST.accounts[0],100000000)}
 reset();function put(id,tp,nature,amt,home,accId='cash',day=26,cat='e2'){
 ST.tx.push({id,tp,nature,a:amt,accId,y:1405,m:8,day,home,cat,dsc:id})}
 function postPair(id,amt){const eu=sarafiAcc(true);for(const [tp,accId] of [['expense','cash'],['income',eu.id]])
 ST.tx.push({id:id+tp,tp,accId,transferId:id,isTransfer:true,nature:'transfer',cat:'transfer',a:amt,dsc:'test',y:1405,m:8,day:26})}
`);
 a(`today=()=>({y:1405,m:8,d:26});sv=async()=>{};render=()=>{};closeSheet=()=>{};ntf=m=>{window.note=m};propertyEnabled=()=>true;
 ST=def();const D={y:1405,m:8,d:26};const prop={id:'p',name:'test',value:2000000000,valueDate:D,myShare:60,collector:'me',partner:'partner'};
 ST.properties.push(prop);ST.tenants.push({id:'tenant',name:'test'});
 const ctr={id:'c',propertyId:'p',tenantId:'tenant',status:'active',periods:[{sy:1405,sm:7,sd:1,dur:12,rent:10000000}],deposit:50000000,moves:[]};
 ST.contracts.push(ctr);Suite.current=()=>({data:window.flow,remoteAt:Date.now()});`);
 const code=f('FxChannel.generate()');
 await pair(s,code,true);await pair(f,code);
 f(`const D={y:1405,m:8,d:26};
 function reset(){ST=def();ST.started=true;forgetFxBase();resetFiles()}
 reset();function deal(kind,amt,rate,fee,paid,day=26,done=true,cur='EUR'){
 const date={...D,d:day},x=addDeal({kind,amt,rate,fee,feeInSettlement:true,date,cur});if(paid)addPay(x.id,{amount:paid,date});if(done)setDone(x.id,true,date);return x}`);
 let tick=Date.now()-100000;
 const statusPath=f("FxChannel.path(fxBase||{ref:FxChannel.active('demo/test')},'status')");
 async function send(packet){
   const current=files.get(statusPath);
   files.set(statusPath,packet);
   try{return await s('sarafiSync()')}finally{files.set(statusPath,current)}
 }
 async function publish(){
   if(!await f('publishStatus()'))return null;
   return files.get(statusPath);
 }
 async function inspect(packet){
   f.set('packet',packet);
   return f("(async()=>FxChannel.open(await FxChannel.load('demo/test'),'status',packet))()");
 }
 async function push(){s.set('catalog',a('BookPort.send(window.flow)'));const flow=s('BookPort.send(window.catalog)');a.set('flow',flow);await a('BookPort.receive(window.flow)');return flow}
 async function pull(){s.set('catalog',a('BookPort.send(window.flow)'));await s('BookPort.receive(window.catalog,'+(++tick)+')')}
 const balances=()=>s('[assetsTotal(),depositLiability(),netWorth(),totals(ST.tx).b]');
 check('OPEN',balances(),[100000000,0,100000000,0]);
 s(`put('rent','income','operating',10000000,{kind:'rent',id:'r1',pid:'p'},'cash',26,'s2');
 put('dep','income','deposit',50000000,{kind:'deposit',id:'d1',pid:'p'},'cash',26,'deposit')`);
 await push();await push();check('INBOX-REPLAY',a('ST.bridge.length'),2);
 await a("bridgeResolve('r1','c')");await a("bridgeResolve('d1','c')");
 await push();await a("bridgeResolve('r1','c')");
 check('MATCHED',a('BookPort.send(window.flow).ack.map(x=>x[1])'),['matched','matched']);
 check('RENT-REPLAY',a('[ST.payments.length,collectedCash("p",1405),ST.bridge.length]'),[1,10000000,0]);
 check('DEPOSIT',balances(),[160000000,50000000,110000000,10000000]);
 await pull();
 check('APPRAISAL-60',s('[ST.amlakDep.total,ST.amlakDep.portfolio.value]'),[50000000,1200000000]);
 check('OWNER-RENT',a('cashShares(1405).map(x=>[x.mine,x.other])'),[[6000000,4000000]]);
 check('BANK-RENT-GROSS',s('totals(ST.tx).i'),10000000);
 check('PERSONAL-RENT-BEFORE-SETTLEMENT',s('BookPort.shares(ST.tx,window.catalog).items[0].myRent'),6000000);
 s(`put('ret','expense','deposit',20000000,{kind:'deposit',id:'d2',pid:'p'},'cash',26,'deposit')`);
 await push();await a("bridgeResolve('d2','c')");await pull();
 check('PARTIAL-REFUND',s('[ST.amlakDep.total,depositLiability(),netWorth(),cashFlowSummary().net]'),[30000000,30000000,110000000,40000000]);
 a("recordDeposit(ctr,'in',9000000,D,'partner')");await pull();
 check('PARTNER-DEPOSIT',a('[depositTotal(ctr).held,depStatus().deposits]'),[39000000,30000000]);
 check('OVER-REFUND',a("(()=>{try{recordDeposit(ctr,'out',30000001,D,'me');return false}catch{return true}})()"),true);
 s(`put('cost','expense','operating',5000000,{kind:'op',mode:'ratio',pid:'p'})`);
 check('COST-SPLIT',(await push()).costs[0].slice(4),[3000000,'op',2000000]);
 check('SHARES-REPORT',s('BookPort.shares(ST.tx,window.catalog).items.map(x=>[x.rent,x.myRent,x.cost,x.myCost,x.myRent-x.myCost])'),[[10000000,6000000,5000000,3000000,3000000]]);
 check('PARTNER-RENT-DUE',a('partnerBalances(1405)[0].net'),-4000000);
 check('BANK-COST-GROSS',s('totals(ST.tx).e'),5000000);
 check('PERSONAL-COST-BEFORE-SETTLEMENT',s('BookPort.shares(ST.tx,window.catalog).items[0].myCost'),3000000);
 s(`ST.accounts.push({id:'home',kind:'invest',bank:'سرمایه‌گذاری املاک',initBalance:900000000});
 ST.wealth={positions:[{id:'home',code:'PROPERTY'}]}`);
 check('REPLACE-BOOK-NOT-ADD',s('Wealth.plan(prices).estimated'),1335000000);
 // The bank ledger must not infer a partner receivable or automatically net settlements.
 check('BOOK-NET-WORTH',s('netWorth()'),1005000000);
 check('IF-PARTNER-OFFSET-AGREED',s('(()=>{const x=BookPort.shares(ST.tx,window.catalog).items[0];return netWorth()-(x.rent-x.myRent)+(x.cost-x.myCost)})()'),1003000000);
 s("ST.tx.find(t=>t.id==='rent').a=8000000");await push();
 check('AMEND-SHARES',s('BookPort.shares(ST.tx,window.catalog).missing'),1);
 check('AMEND-AFTER-MATCH',a("BookPort.send(window.flow).ack.find(x=>x[0]==='r1')[1]"),'conflict');
 s("ST.tx=ST.tx.filter(t=>t.id!=='rent')");await push();
 check('DELETE-AFTER-MATCH',a("BookPort.send(window.flow).ack.find(x=>x[0]==='r1')[1]"),'conflict');
 a("prop.valueDate={y:1405,m:0,d:1}");await pull();
 check('STALE-PROPERTY',s('Wealth.plan(prices).estimated'),null);
 // New explicitly tagged rent can settle one exact, unique, unpaid due.
 a("ST.payments=[];ST.bridge=[];ST.bridgeDone={};ST.bankReviews={};window.flow={inbox:[]};ctr.periods[0].sd=D.d");
 const exact={id:'r2',kind:'rent',dir:'in',pid:'p',a:10000000,date:{y:1405,m:8,d:26}};
 a.set('exact',{costs:[],inbox:[exact]});
 a.set('ambiguous',{costs:[],inbox:[exact,{...exact,id:'r3'}]});
 await a('BookPort.receive(ambiguous,Date.now(),true)');
 check('RENT-AMBIGUOUS',a('[ST.payments.length,ST.bridge.length]'),[0,2]);
 await a('BookPort.receive(exact,Date.now(),true)');
 check('RENT-PRESERVE-REVIEW',a('ST.payments.length'),0);
 a('ST.bridge=[]');
 await a('BookPort.receive(exact,Date.now(),true)');
 await a('BookPort.receive(exact,Date.now(),true)');
 check('RENT-AUTO-ONCE',a('[ST.payments.length,ST.payments[0]?.bankId,ST.bridge.length]'),[1,'r2',0]);
 // FX
 // Exercise the bridge in memory. Stub UI, storage, commit wrapper, network and clock.
 const ui=read('Sarafi','app.js');
 f(ui.slice(ui.indexOf('function bridgeMatch('),ui.indexOf('function rateAge(')));
 f(`commit=async fn=>{fn();return true}`);
 for(const c of ['CNY','TRY','CAD','GBP','AED','USD','EUR']){
   s('reset()');f("reset();deal('buy',100,20000,0,2000000,20,true,'"+c+"');addRate(22000,D,'"+c+"');addSpend({cur:'"+c+"',date:D,amt:1.25,loc:'me'})");
   const packet=await publish();
   check('FX4-'+c,await send(packet),true);
   check('FX4-'+c+'-snapshot',s('[ST.fxSnapshot?.lots[0]?.code,ST.fxSnapshot?.lots[0]?.qty,ST.tx.find(t=>t.sfSpend)?.a]'),[c,98.75,25000]);
 }
 s(`reset()`);
 f(`reset();const first=deal('buy',100,100000,0,10000000,20);addRate(100000,D,'EUR')`);
 const initial=await publish();check('FX-INITIAL',await send(initial),true);
 const old=make('old-device',read('Sarafi','index.html'));
 old(read('Sarafi','ledger.js'));old(read('Sarafi','sync.js'));await pair(old,code);
 old.set('copy',f('ST'));old('ST=copy');
 const before=writes;
 await old('publishStatus()');await f('publishStatus()');
 check('NO-IDLE-WRITE',writes,before);
 f("deal('buy',50,100000,0,5000000,21)");
 await send(await publish());
 check('FX-150',s('ST.fxSnapshot.lots[0].qty'),150);
 const latest=writes;
 await old('fetchSfInbox()');
 check('STALE-DEVICE-BLOCK',await old('publishStatus()'),false);
 check('STALE-DEVICE-UNCHANGED',[writes,await s('sarafiSync()'),s('ST.fxSnapshot.lots[0].qty')],[latest,false,150]);
 files.delete(statusPath);
 check('NO-RESURRECTION',await old('publishStatus()'),false);
 f("reset();deal('buy',100,100000,0,10000000,20);addRate(100000,D,'EUR')");
 s('reset()');await send(await publish());
 const fxTrace=label=>console.log('TRACE',label,'[bank,fx,net]',JSON.stringify(s('[calcAccBalance("cash"),calcAccBalance(sarafiAcc(false).id),netWorth()]')));
 fxTrace('base');
 check('FX-BASE',s('assetsTotal()'),110000000);
 s(`postPair('T1',5000000);sfPushFromTransfer('cash',sarafiAcc(false).id,5000000,D)`);
 fxTrace('pay-sent');check('FX-PAIR',s('[assetsTotal(),totals(ST.tx).b,cashFlowSummary().net,ST.sarafiOutbox.length]'),[110000000,0,0,1]);
 check('FX-OUTBOX',await s('flushSarafiOutbox()'),1);

 check('FX-DELIVERY',[await f('fetchSfInbox()'),await f('fetchSfInbox()'),f('ST.bridge.length')],[1,0,1]);
 check('FX-PAY-PENDING',f('[ST.bridge[0].kind,ST.bridge[0].a]'),['pay',5000000]);
 const awaiting=await publish();await send(awaiting);

 check('FX-WAITING-RELOAD',s('ST=migrateState(JSON.parse(JSON.stringify(ST)));fxWaiting().length'),1);
 check('FX-REJECT-LEGACY-WHILE-WAITING',await send({v:2,target:10000000,spends:[],byCur:{}}),false);
 check('FX-PENDING-PNL',s('totals(ST.tx).b'),0);
 check('FX-PENDING-BANK',s('calcAccBalance("cash")'),95000000);
 fxTrace('pay-pending');check('FX-PENDING-NET',s('netWorth()'),110000000);
 f(`const second=deal('buy',50,100000,0,0,26,false);const bid=ST.bridge[0].id`);
 await f('sfAssign(bid,second.id)');await f('sfAssign(bid,second.id)');
 check('FX-ASSIGN-ONCE',f('[paidT(second),ST.bridge.length,bridgeTarget()]'),[5000000,0,15000000]);
 check('FX-OFFLINE-CLAIM',f('Object.keys(ST.fxCleanup).length'),1);
 f('ST=JSON.parse(JSON.stringify(ST))');
 const matched=await publish();await send(matched);
 await f('retireFxReceipts(ghContext())');
 check('FX-REMOVE-AFTER-ACK',f('Object.keys(ST.fxCleanup).length'),0);
 check('FX-INBOX-EMPTY',await f("(async()=>Object.keys((await ghFileRead(ghContext(),'sarafi-inbox.json')).data.items).length)()"),0);
 fxTrace('pay-matched');check('FX-MATCHED',s('[assetsTotal(),totals(ST.tx).b]'),[110000000,0]);
 check('FX-SETTLED-COUNT',s('fxWaiting().length'),0);
 check('FX-REORDERED-REVISION',await send(awaiting),false);
 f('setDone(second.id,true,D)');await send(await publish());
 check('FX-DELIVERED',s('assetsTotal()'),110000000);
 f("addSpend({date:D,amt:10,cur:'EUR',cat:'خوراک'})");const spent=await publish();
 await send(spent);await send(spent);
 check('FX-SPEND-REPLAY',s('[assetsTotal(),totals(ST.tx).e,ST.tx.filter(x=>x.sfSpend).length]'),[109000000,1000000,1]);

 check('FX-OLD-REJECTED',[await send(initial),s('assetsTotal()')],[false,109000000]);
 f('ST.spends=[]');await send(await publish());
 check('FX-SPEND-DELETE',s('[assetsTotal(),totals(ST.tx).e]'),[110000000,0]);
 // Exercise removal via the payment link, without changing the original bank transfer.
 check('FX-BOUND-RECEIPT',s('ST.tx.find(t=>t.fxRef).fxVerified'),true);
 f('byId(ST.deals,second.id).pays=[];reopenDetachedPayments()');
 await send(await publish());
 check('FX-REOPENED',s('[fxWaiting().length,fxWaiting()[0]?.t.fxReview,ST.fxSnapshot,calcAccBalance("cash")]'),[1,true,null,95000000]);
 await f('sfAssign(bid,second.id)');await send(await publish());
 check('FX-RELINKED',s('[fxWaiting().length,assetsTotal()]'),[0,110000000]);
 // Receipt from selling 20 EUR at the fixed cost; symmetric test of the opposite direction.
 s(`reset();`);f(`reset();deal('buy',100,100000,0,10000000,20);addRate(100000,D,'EUR')`);await send(await publish());
 s(`const euro=sarafiAcc(false).id;for(const [tp,accId] of [['expense',euro],['income','cash']])
 ST.tx.push({id:'T2'+tp,tp,accId,transferId:'T2',isTransfer:true,nature:'transfer',cat:'transfer',a:2000000,dsc:'test',y:1405,m:8,day:26});
 sfPushFromTransfer(euro,'cash',2000000,D)`);
 await s('flushSarafiOutbox()');await f('fetchSfInbox()');
 check('FX-RECEIVE-PENDING',f('[ST.bridge[0].kind,ST.bridge[0].a]'),['recv',2000000]);
 fxTrace('receive-sent');check('FX-RECEIPT-SENT',s('[netWorth(),calcAccBalance("cash")]'),[110000000,102000000]);
 await send(await publish());fxTrace('receive-pending');check('FX-RECEIPT-PENDING',s('netWorth()'),110000000);
 f(`const sale=deal('sell',20,100000,0,0,26,true)`);await f('sfAssign(ST.bridge[0].id,sale.id)');await send(await publish());
 fxTrace('receive-matched');check('FX-RECEIPT-SETTLED',s('[netWorth(),totals(ST.tx).b]'),[110000000,0]);
 f("reset();deal('buy',100,100000,0,10000000,20)");s("reset()");await send(await publish());
 check('FX-ONLY-DEAL',s('assetsTotal()'),110000000);
 const beforeClear=files.get(statusPath);f(ui.split('\n').find(line=>line.startsWith('async function delDeal(')));
 await f('delDeal(ST.deals[0].id)');check('FX-REMOVAL-LOCAL',f('[ST.deals.length,bridgeTarget()]'),[0,0]);
 const empty=await publish();if(empty)await send(empty);
 check('FX-LAST-REMOVED',s('assetsTotal()'),100000000);
 check('FX-ZERO-REVISION',(await inspect(empty)).revision>(await inspect(beforeClear)).revision,true);
 f('reset()');check('FX-FRESH-NO-PUBLISH',await publish(),null);
 // Standalone FX cases
 f(`reset();deal('buy',100,100000,0,5000000,20,false)`);
 check('FX-FIRST-ADVANCE',f('bridgeParts().paidInTransit'),5000000);
 const advance=await publish();check('FX-FIRST-ADVANCE-PUBLISHED',(await inspect(advance)).target,5000000);
 f(`reset();deal('buy',100,100000,100000,10100000,20);deal('buy',100,120000,100000,12100000,21);
 deal('sell',50,130000,50000,6450000,22);addRate(125000,D,'EUR')`);
 check('FX-WEIGHTED-AVG',f("[vault('EUR').amt,vault('EUR').avg,vault('EUR').cost,vault('EUR').realized,vault('EUR').unreal,bridgeTarget()]"),[150,111000,16650000,900000,2100000,18750000]);
 f("addSwap({fromCur:'EUR',toCur:'USD',fromAmt:50,toAmt:60,date:D})");
 check('FX-SWAP',f("[vault('EUR').cost,vault('USD').cost,vault('EUR').realized,vault('USD').realized]"),[11100000,5550000,900000,0]);
 f("reset();const over=deal('buy',100,100000,0,12000000,20)");
 check('FX-OVERPAYMENT',f('[bridgeParts().owedToMe,bridgeTarget()]'),[2000000,12000000]);
 f("deal('sell',10,100000,0,1000000,26)");
 check('FX-DIRECTION',f("bridgeMatch({a:1000000,date:D,kind:'pay'})?.d.kind||null"),null);
 f("reset();deal('buy',100,100000,0,7000000,20);addRate(120000,D,'EUR')");
 check('FX-DUE',f('[bridgeParts().owedByMe,bridgeTarget()]'),[3000000,9000000]);
 s('reset()');await send(await publish());
 check('FX-REPRICE-NET',s("prices.history.EUR={[Wealth.plan(prices).day]:130000}; Wealth.plan(prices).estimated"),110000000);
 f("deal('sell',20,120000,0,1200000,22,false)");
 check('FX-EARLY-RECEIPT',f('[bridgeParts().receivedEarly,bridgeTarget()]'),[1200000,7800000]);
 // Liquidity and loans
 s(`reset();ST.wealth={monthly:3000000}; const l={id:'L',n:'test',remaining:9000000,active:true,inst:5000000,
 schedule:[{id:'p1',a:5000000,interest:500000,y:1405,m:8,day:20},{id:'p2',a:5000000,interest:500000,y:1405,m:9,day:20}]};
 ST.loans=[l];function pay(amt,interest){postLoanPayment(l,amt,interest,D,'cash',loanAllocation(l,amt,'p1'))}`);
 check('LOAN-PLAN',s('Wealth.plan(prices).rows[3]'),[30,100000000,0,10000000,3000000,90000000,87000000]);
 s('pay(2000000,200000)');
 check('LOAN-PARTIAL',s('[calcAccBalance("cash"),loansDebt(),netWorth(),totals(ST.tx).e,loanDueItems(l)[0].left]'),[98000000,7200000,90800000,200000,3000000]);
 s('pay(3000000,300000)');
 check('LOAN-COMPLETE',s('[calcAccBalance("cash"),loansDebt(),netWorth(),totals(ST.tx).e,cashFlowSummary().outgoing]'),[95000000,4500000,90500000,500000,5000000]);
 check('LOAN-PLAN-AFTER',s('Wealth.plan(prices).rows[3]'),[30,95000000,0,5000000,3000000,90000000,87000000]);
 check('LOAN-EXCESS-BLOCKED',s("(()=>{try{loanAllocation(l,1,'p1');return false}catch{return true}})()"),true);
 s("reset();ST.wealth={monthly:0};put('future','income','operating',9000000,null,'cash',29,'s1')");
 check('FUTURE-INCOME',s('[totals(reportPeriodRows(8,1405)).i,Wealth.plan(prices).rows[3][6]]'),[0,null]);
 s("reset();ST.wealth={monthly:0};ST.loans=[{id:'unplanned',remaining:1000000,active:true}]");
 check('NO-SCHEDULE',s('[Wealth.plan(prices).missingSchedule,Wealth.plan(prices).rows[3][6]]'),[true,null]);
 s("reset();ST.wealth={monthly:0};put('dep','income','deposit',50000000,null,'cash',26,'deposit')");
 check('TENANT-CASH-BEFORE-REFUND',s('Wealth.plan(prices).rows[3][6]'),150000000);
 check('TENANT-IF-REFUNDED',s('Wealth.plan(prices).rows[3][6]-depositLiability()'),100000000);
 check('TENANT-DEPOSIT-WARNING',s('Wealth.exportTables().Valuation[1][5]'),true);
 s(`reset();for(let i=0;i<50000;i++)ST.tx.push({id:'q'+i,tp:i%2?'expense':'income',nature:'operating',a:i%2?1200:2000,cat:i%2?'e2':'s1',accId:'cash',y:1405,m:8,day:1+(i%20)})`);
 check('LEDGER-50000',s('[calcAccBalance("cash"),totals(ST.tx).b,cashFlowSummary().net]'),[120000000,20000000,20000000]);
 // Deterministic independent settlement identities for simple EUR trades.
 let errors=0;
 for(let i=1;i<=200;i++){
  const qty=10+i,rate=80000+100*i,fee=100*i,paid=Math.round((qty*rate+fee)*(i%5)/3),mark=100000+i*50;
  const actual=f(`reset();deal('buy',${qty},${rate},${fee},${paid},21);addRate(${mark},D,'EUR');bridgeTarget()`);
  if(actual!==qty*mark+paid-qty*rate-fee)errors++;
 }
 check('FX-200-IDENTITIES',errors,0);
 // Equity invariance for 100 partial loan payments. Use fixed 10% interest per payment.
 let loanErrors=0;
 for(let i=1;i<=100;i++){
  const amt=i*50000;
  const result=s(`reset();ST.loans=[{id:'L',n:'test',remaining:9000000,active:true,inst:5000000,
    schedule:[{id:'p1',a:5000000,interest:500000,y:1405,m:8,day:20},{id:'p2',a:5000000,interest:500000,y:1405,m:9,day:20}]}];
    postLoanPayment(ST.loans[0],${amt},${amt/10},D,'cash',loanAllocation(ST.loans[0],${amt},'p1'));
    [calcAccBalance("cash"),loansDebt(),netWorth(),totals(ST.tx).e]`);
  const expected=[100000000-amt,9000000-amt*9/10,91000000-amt/10,amt/10];
  if(JSON.stringify(result)!==JSON.stringify(expected))loanErrors++;
 }
 check('LOAN-100-IDENTITIES',loanErrors,0);
}
main().then(()=>{console.log('SUMMARY',records.length,records.filter(x=>x.ok).length);if(records.some(x=>!x.ok))process.exitCode=1})
.catch(e=>{console.error(e);process.exitCode=2}).finally(()=>windows.forEach(w=>w.close()));
