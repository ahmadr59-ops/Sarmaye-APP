// From the parent of Sarmaye-APP, Amlak-APP and Sarafi-APP run node Sarmaye-APP/tests/finance-integration.cjs (Node 24).
// Install Sarmaye-APP dev dependencies first. Reads source files only, uses synthetic data.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const dir=a=>path.resolve(fs.existsSync(a+'-APP')?a+'-APP':a);
const read=(a,f)=>fs.readFileSync(path.join(dir(a),f),'utf8');
const {JSDOM}=require(require.resolve('jsdom',{paths:[dir('Sarmaye')]}));
const inline=html=>[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).join('\n;\n');
const windows=[];
function make(a,html){
 const dom=new JSDOM(html,{url:'https://example.test/',runScripts:'outside-only'});
 const w=dom.window;windows.push(w);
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
 ghFetch=async()=>({ok:true,json:async()=>({content:window.packet})});`);
 a(`today=()=>({y:1405,m:8,d:26});sv=async()=>{};render=()=>{};closeSheet=()=>{};ntf=m=>{window.note=m};propertyEnabled=()=>true;
 ST=def();const D={y:1405,m:8,d:26};const prop={id:'p',name:'test',value:2000000000,valueDate:D,myShare:60,collector:'me',partner:'partner'};
 ST.properties.push(prop);ST.tenants.push({id:'tenant',name:'test'});
 const ctr={id:'c',propertyId:'p',tenantId:'tenant',status:'active',periods:[{sy:1405,sm:7,sd:1,dur:12,rent:10000000}],deposit:50000000,moves:[]};
 ST.contracts.push(ctr);Suite.current=()=>({data:window.flow,remoteAt:Date.now()});`);
 f(`ghOn=()=>true;ghFileRead=async file=>file==='sarafi-status.json'?{sha:window.statusPacket?'previous':null,data:window.statusPacket}:{sha:null,data:window.input};ghFileWrite=async(file,obj)=>{window.statusPacket=window.output=obj;return {ok:true}};sv=async()=>{};function render(){};const D={y:1405,m:8,d:26};
 function reset(){ST=def();ST.started=true;window.output=null;window.statusPacket=null}
 reset();function deal(kind,amt,rate,fee,paid,day=26,done=true,cur='EUR'){
 const date={...D,d:day},x=addDeal({kind,amt,rate,fee,feeInSettlement:true,date,cur});if(paid)addPay(x.id,{amount:paid,date});if(done)setDone(x.id,true,date);return x}`);
 let tick=Date.now()-100000;
 async function send(st){const data={...st,at:++tick};s.set('packet',Buffer.from(JSON.stringify(data)).toString('base64'));return s('sarafiSync()')}
 async function publish(){f('window.output=null');await f('publishStatus()');return f('window.output')}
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
 // FX
 // Exercise the bridge in memory. Stub UI, storage, commit wrapper, network and clock.
 const ui=read('Sarafi','app.js');
 f(ui.slice(ui.indexOf('function bridgeMatch('),ui.indexOf('function rateAge(')));
 f(`commit=async fn=>{fn();return true};sfInboxRemove=async()=>true`);
 s(`ghInboxUpdate=async fn=>{const b={items:{}};fn(b);window.output=b;return true};reset()`);
 f(`reset();const first=deal('buy',100,100000,0,10000000,20);addRate(100000,D,'EUR')`);
 const initial=await publish();check('FX-INITIAL',await send(initial),true);
 const fxTrace=label=>console.log('TRACE',label,'[bank,fx,net]',JSON.stringify(s('[calcAccBalance("cash"),calcAccBalance(sarafiAcc(false).id),netWorth()]')));
 fxTrace('base');
 check('FX-BASE',s('assetsTotal()'),110000000);
 s(`postPair('T1',5000000);sfPushFromTransfer('cash',sarafiAcc(false).id,5000000,D)`);
 fxTrace('pay-sent');check('FX-PAIR',s('[assetsTotal(),totals(ST.tx).b,cashFlowSummary().net,ST.sarafiOutbox.length]'),[110000000,0,0,1]);
 check('FX-OUTBOX',await s('flushSarafiOutbox()'),1);
 f.set('input',s('window.output'));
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
 const matched=await publish();await send(matched);
 fxTrace('pay-matched');check('FX-MATCHED',s('[assetsTotal(),totals(ST.tx).b]'),[110000000,0]);
 check('FX-SETTLED-COUNT',s('fxWaiting().length'),0);
 check('FX-REORDERED-REVISION',await send(awaiting),false);
 f('setDone(second.id,true,D)');await send(await publish());
 check('FX-DELIVERED',s('assetsTotal()'),110000000);
 f("addSpend({date:D,amt:10,cur:'EUR',cat:'خوراک'})");const spent=await publish();
 await send(spent);await send(spent);
 check('FX-SPEND-REPLAY',s('[assetsTotal(),totals(ST.tx).e,ST.tx.filter(x=>x.sfSpend).length]'),[109000000,1000000,1]);
 s.set('packet',Buffer.from(JSON.stringify({...initial,at:tick-10})).toString('base64'));
 check('FX-OLD-REJECTED',[await s('sarafiSync()'),s('assetsTotal()')],[false,109000000]);
 f('ST.spends=[]');await send(await publish());
 check('FX-SPEND-DELETE',s('[assetsTotal(),totals(ST.tx).e]'),[110000000,0]);
 // Receipt from selling 20 EUR at the fixed cost; symmetric test of the opposite direction.
 s(`reset();`);f(`reset();deal('buy',100,100000,0,10000000,20);addRate(100000,D,'EUR')`);await send(await publish());
 s(`const euro=sarafiAcc(false).id;for(const [tp,accId] of [['expense',euro],['income','cash']])
 ST.tx.push({id:'T2'+tp,tp,accId,transferId:'T2',isTransfer:true,nature:'transfer',cat:'transfer',a:2000000,dsc:'test',y:1405,m:8,day:26});
 sfPushFromTransfer(euro,'cash',2000000,D)`);
 await s('flushSarafiOutbox()');f.set('input',s('window.output'));await f('fetchSfInbox()');
 check('FX-RECEIVE-PENDING',f('[ST.bridge[0].kind,ST.bridge[0].a]'),['recv',2000000]);
 fxTrace('receive-sent');check('FX-RECEIPT-SENT',s('[netWorth(),calcAccBalance("cash")]'),[110000000,102000000]);
 await send(await publish());fxTrace('receive-pending');check('FX-RECEIPT-PENDING',s('netWorth()'),110000000);
 f(`const sale=deal('sell',20,100000,0,0,26,true)`);await f('sfAssign(ST.bridge[0].id,sale.id)');await send(await publish());
 fxTrace('receive-matched');check('FX-RECEIPT-SETTLED',s('[netWorth(),totals(ST.tx).b]'),[110000000,0]);
 f("reset();deal('buy',100,100000,0,10000000,20)");s("reset()");await send(await publish());
 check('FX-ONLY-DEAL',s('assetsTotal()'),110000000);
 f(ui.split('\n').find(line=>line.startsWith('async function delDeal(')));
 await f('delDeal(ST.deals[0].id)');check('FX-REMOVAL-LOCAL',f('[ST.deals.length,bridgeTarget()]'),[0,0]);
 const empty=await publish();if(empty)await send(empty);
 check('FX-LAST-REMOVED',s('assetsTotal()'),100000000);
 check('FX-ZERO-REVISION',empty?.revision,2);
 f('reset()');check('FX-FRESH-NO-PUBLISH',await publish(),null);
 // Standalone FX cases
 f(`reset();deal('buy',100,100000,0,5000000,20,false)`);
 check('FX-FIRST-ADVANCE',f('bridgeParts().paidInTransit'),5000000);
 const advance=await publish();check('FX-FIRST-ADVANCE-PUBLISHED',advance?.target??null,5000000);
 f(`reset();deal('buy',100,100000,100000,10100000,20);deal('buy',100,120000,100000,12100000,21);
 deal('sell',50,130000,50000,6450000,22);addRate(125000,D,'EUR')`);
 check('FX-WEIGHTED-AVG',f('[vault().amt,vault().avg,vault().cost,vault().realized,vault().unreal,bridgeTarget()]'),[150,111000,16650000,900000,2100000,18750000]);
 f("addSwap({fromCur:'EUR',toCur:'USD',fromAmt:50,toAmt:60,date:D})");
 check('FX-SWAP',f("[vault().cost,vault('USD').cost,vault().realized,vault('USD').realized]"),[11100000,5550000,900000,0]);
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
