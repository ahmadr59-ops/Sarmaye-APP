const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {JSDOM}=require('jsdom');
const {IDBFactory}=require('fake-indexeddb');
const {webcrypto}=require('node:crypto');
const read=f=>fs.readFileSync(__dirname+'/'+f,'utf8');
const html=read('index.html');
const code=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).join('\n;\n').replace(/\ninit\(\);\s*$/,'\n');
const copy=x=>JSON.parse(JSON.stringify(x));
function fixture(t){
  const dom=new JSDOM(html,{url:'https://example.test/',runScripts:'outside-only'});
  const w=dom.window,run=s=>vm.runInContext(s,dom.getInternalVMContext());
  t.after(()=>w.close());
  Object.assign(w,{matchMedia:()=>({matches:false,addEventListener(){}}),scrollTo(){},confirm:()=>true,
    indexedDB:new IDBFactory(),structuredClone,TextEncoder,TextDecoder,fetch:()=>{throw Error('unexpected network');}});
  Object.defineProperty(w,'crypto',{value:webcrypto});
  Object.defineProperty(w.document,'hidden',{value:false,configurable:true});
  Object.defineProperty(w,'isSecureContext',{value:true});
  w.navigator.locks={request:(_,fn)=>fn()};
  run(code);run(read('ai-model.js'));run(read('wealth.js'));run(read('ai-drive.js'));
  run(`
    today=()=>({y:1405,m:9,d:25,wd:'چهارشنبه'});
    ST=def();ST.schemaVersion=2;
    ST.accounts=[{id:'secret-A',bank:'secret-bank',cardno:'secret-card',kind:'bank',initBalance:0},
                 {id:'secret-B',kind:'invest',initBalance:0,archived:true}];
    ST.cats.expense.push({id:'secret-C',n:'=secret-injection'});
    ST.smsQueue=[{raw:'secret-SMS'}];
    ST.budgetMonths={'1405_8':{e2:2000}};
    const post=(id,tp,a,cat,extra={})=>ST.tx.push({id:'secret-'+id,day:1,m:8,y:1405,accId:'secret-A',tp,a,cat,dsc:'secret-text',...extra});
    post(1,'income',10000,'s1');
    post(2,'expense',1200,'e2');
    post(3,'expense',800,'secret-C',{expenseUse:'durable'});
    post(4,'expense',500,'transfer',{isTransfer:true,transferId:'secret-tr'});
    post(5,'income',500,'transfer',{isTransfer:true,transferId:'secret-tr',accId:'secret-B'});
    post(6,'income',100,'revaluation',{nature:'revaluation',accId:'secret-B'});
    post(7,'income',500,'deposit',{nature:'deposit'});
    post(8,'income',3000,'loan',{nature:'loanDisbursement'});
    post(9,'expense',10,'bankFee',{transferFeeFor:'secret-tr'});
    const due=(a)=>({id:'secret-due',y:1405,m:9,day:3,a,interest:0});
    ST.loans=[{id:'secret-l',n:'secret-name',remaining:3000,schedule:[due(700)],inst:700},
      {id:'secret-simple',trackingMode:'simple',remaining:0,entryKind:'existing',installmentCount:1,
       paidBefore:2,schedule:[due(400)],inst:400}];
    postLoanPayment(ST.loans[0],700,100,{y:1405,m:8,d:6},'secret-A',[{dueId:'secret-due',a:700}]);
    postLoanPayment(ST.loans[1],150,0,{y:1405,m:8,d:7},'secret-A',[{dueId:'secret-due',a:150}]);
  `);
  return {w,run,model:run('SarmayeModel'),api:run('SarmayeDrive'),init:()=>run(read('ai-ui.js'))};
}
const salt='a'.repeat(32);
test('synthetic ledger agrees with the core and uses both calendars without leaking free text',async t=>{
  const {run,model}=fixture(t), before=run('JSON.stringify(ST)');
  const data=await model.collect('full',salt);
  const m=copy(data.Monthly[1]);
  assert.deepEqual(m,['1405-09','partial',10000,1310,800,2110,7890,600,100,150,7140,13500,2860,10640,500,0,100,0,10740]);
  assert.deepEqual(copy(data.Position[1]),['1405-09-25','2026-12-16',10140,600,10740,2400,500,2900,null,true,0,0,1,0]);
  assert.equal(data.Dues[2][6],250);assert.equal(data.Dues[2][8],null);
  assert.equal(data.Budgets[1][3],1200);
  assert.equal(run('JSON.stringify(ST)'),before);
  assert.doesNotMatch(JSON.stringify(data),/secret|injection/);
  assert.equal(data.Transactions[1][3],data.Accounts[1][0]);
  const summary=await model.collect('summary',salt);
  assert.ok(!summary.Transactions&&!summary.Accounts);
  assert.equal(summary.Loans[1][0],data.Loans[1][0]);
  assert.notEqual((await model.collect('full','b')).Loans[1][0],data.Loans[1][0]);
});
test('future entries affect app balances, never observed P&L or cash flow. No invented principal history',async t=>{
  const {run,model}=fixture(t);
  run("post('future','income',100,'s1',{day:29}); ST.loans[1].schedule[0].a=150;");
  const s=await model.collect('full',salt);
  assert.equal(s.Position[1][8],7940);assert.equal(s.Position[1][11],1);
  assert.equal(s.Monthly[1][2],10000);assert.equal(s.Monthly[1][11],13500);
  assert.equal(s.Transactions.length,13);
  const book=model.workbook(s,'full','2026-12-16T00:00:00Z');
  assert.equal(book.History.length,2);
  assert.equal(model.workbook(s,'full','2026-12-16T01:00:00Z',book.History).History.length,2);
});
test('unexpected schemas, identifiers and dates fail closed',async t=>{
  const {run,model}=fixture(t);
  for(const s of ['ST.schemaVersion=3','ST.tx[0].nature="secret"','ST.tx[1].id=ST.tx[0].id','ST.tx[0].day=31','ST.loans[0].remaining="secret"']){
    run('var original=structuredClone(ST);'+s);
    assert.throws(()=>model.collect('full',salt));run('ST=original');
  }
});
function remote(t){
  const f=fixture(t),config={tag:salt};
  const file={id:'privateSheet000',mimeType:'application/vnd.google-apps.spreadsheet',
    shared:false,ownedByMe:true,trashed:false,permissions:[{type:'user',role:'owner'}],
    appProperties:{sarmayeExport:salt},modifiedTime:new Date().toISOString()};
  const server={file,writes:0,creates:0,book:{sheets:[{properties:{sheetId:0,title:'Sheet1'},data:[{}]}]}};
  f.w.fetch=async (url,options)=>{
    assert.match(url,/^https:\/\/(www|sheets)\.googleapis\.com\//);
    assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    assert.equal(options.cache,'no-store');
    assert.doesNotMatch(url+options.body,/secret|mock-token|formulaValue/);
    let response=file;
    if(server.status)return {ok:false,status:server.status};
    if(url.endsWith(':batchUpdate')){
      server.writes++;
      if(server.reject)return {ok:false,status:400};
      const {requests}=JSON.parse(options.body);
      const deleted=requests.filter(r=>r.deleteSheet).map(r=>r.deleteSheet.sheetId);
      assert.deepEqual(deleted.slice(0,-1),server.book.sheets.map(s=>s.properties.sheetId));
      server.book.sheets=requests.filter(r=>r.updateCells).map(({updateCells:{start:{sheetId},rows}})=>{
        const properties=requests.find(x=>x.addSheet?.properties.sheetId===sheetId).addSheet.properties;
        for(const row of rows)while(!row.values.at(-1)?.userEnteredValue&&row.values.length)row.values.pop();
        return {properties,data:[{rowData:rows}]};
      });
      if(server.loseWrite)throw new TypeError('response lost');
      response={};
    }else if(url.startsWith('https://sheets.'))response=server.book;
    else if(options.method==='POST'){
      server.creates++;
      if(server.loseCreate)throw new TypeError('response lost');
    }else if(url.includes('spaces=drive'))response={files:[file]};
    return {ok:true,json:async()=>copy(response)};
  };
  const publish=async(scope='full',manual=false)=>f.api.publish({config,token:'mock-token',
    tables:await f.model.collect(scope,salt),scope,manual,persist(){},guard(){},onController(){}});
  return {...f,config,server,publish};
}
test('atomic replacement, no repeated append, scope reduction, edit and delete',async t=>{
  const {config,server,publish,run,api}=remote(t);
  await publish();await publish();
  assert.equal(server.writes,1);assert.equal(server.creates,1);
  assert.doesNotMatch(JSON.stringify(config),/secret|mock-token|Transactions/);
  run("ST.tx[1].a=1000;ST.tx=ST.tx.filter(t=>t.id!=='secret-3')");
  await publish();
  const data=api.decode(server.book).tables;
  assert.equal(data.Monthly[1][5],1110);assert.equal(data.Transactions.length,12);
  await publish('summary');assert.equal(server.writes,3);
  assert.ok(!api.decode(server.book).tables.Transactions);
  const old=copy(server.book), last=copy(config.last);
  server.reject=true;
  await assert.rejects(publish('full'),/rejected/);
  assert.deepEqual(server.book,old);assert.deepEqual(copy(config.last),last);
});
test('recover both lost create and lost write responses without duplicate files or rows',async t=>{
  const {server,publish,config}=remote(t);
  server.loseCreate=true;await assert.rejects(publish(),/retry/);
  assert.equal(config.last,undefined);
  server.loseWrite=true;await assert.rejects(publish(),/retry/);
  assert.ok(config.pending&&!config.last);
  await publish();assert.equal(server.creates,1);assert.equal(server.writes,1);
  assert.ok(config.last&&!config.pending);
});
test('shared, moved into a shared drive, deleted, wrong owner and wrong file are never written',async t=>{
  const {server,publish,config}=remote(t);
  for(const override of [{shared:true},{driveId:'x'},{trashed:true},{ownedByMe:false},
    {appProperties:{}},{permissions:[]},{permissions:[{type:'anyone',role:'reader'}]}]){
    const initial=copy(server.file);
    Object.assign(server.file,override);
    await assert.rejects(publish(),/privacy|missing/);
    for(const k of Object.keys(override))delete server.file[k];
    Object.assign(server.file,initial);
  }
  assert.equal(server.writes,0);assert.ok(!config.last);
});
test('external changes, failed access and throttling never replace last success',async t=>{
  const {server,publish,config}=remote(t);
  await publish();
  const last=copy(config.last);
  for(const [status,reason] of [[401,/auth/],[403,/denied/],[404,/missing/],[429,/retry/],[503,/retry/]]){
    server.status=status;await assert.rejects(publish(),reason);
  }
  server.status=0;
  server.book.sheets[1].data[0].rowData[1].values[3].userEnteredValue={numberValue:888};
  await assert.rejects(publish(),/conflict/);
  server.book.sheets[1].data[0].rowData[1].values[3].userEnteredValue={formulaValue:'=1'};
  await assert.rejects(publish(),/conflict/);
  assert.equal(server.writes,1);assert.deepEqual(copy(config.last),last);
});
test('consent, durable save, manual send, cross-tab guard and lock clear the in-memory session',async t=>{
  const {w,server,run,init}=remote(t);
  const click=id=>w.document.getElementById('ai-'+id).click();
  const el=id=>w.document.getElementById('ai-'+id);
  await run('openDB()');await run('sv()');
  init();click('open');
  assert.equal(server.creates,0);
  let request;
  w.google={accounts:{oauth2:{initTokenClient:opt=>({requestAccessToken(){
    request=opt;opt.callback({scope:opt.scope,access_token:'mock-token',expires_in:3600});
  }})}}};
  el('client').value='123456789-testonly.apps.googleusercontent.com';
  w.confirm=()=>false;click('connect');assert.ok(!request);
  w.confirm=()=>true;click('connect');
  assert.equal(request.scope,'https://www.googleapis.com/auth/drive.file');
  assert.equal(request.include_granted_scopes,false);
  const cfg=JSON.parse(w.localStorage.getItem('sarmaye.ai.v1:/'));
  server.file.appProperties.sarmayeExport=cfg.tag;
  assert.equal(server.creates,0);
  await el('send').onclick();
  assert.equal(server.writes,1);
  assert.doesNotMatch(JSON.stringify(w.localStorage)+run('JSON.stringify(ST)'),/mock-token/);
  run('ST.tx[0].a=9000');
  await el('send').onclick();assert.equal(server.writes,1);
  run('wipeUnlockedSecrets()');assert.equal(el('send').hidden,true);
  request.callback({scope:request.scope,expires_in:3600,access_token:'mock-token'});
  assert.equal(el('send').hidden,true);
});
test('service worker bypasses OAuth, cross-origin resources and POST',()=>{
  let handler;
  vm.runInNewContext(read('sw.js'),{self:{location:{origin:'https://example.test'},
    addEventListener:(name,fn)=>{if(name==='fetch')handler=fn;}},URL});
  for(const [method,url] of [['GET','https://accounts.google.com/gsi/client'],['POST','https://example.test/']]){
    handler({request:{method,url},respondWith:()=>assert.fail()});
  }
});
test('automatic sync resumes online, stops on 401 and never restarts after disconnect',async t=>{
  const {w,server,run,init}=remote(t);
  const el=id=>w.document.getElementById('ai-'+id);
  await run('openDB()');await run('sv()');
  const scheduled=new Map();let seq=0;
  w.setTimeout=(fn,ms)=>{scheduled.set(++seq,{fn,ms});return seq;};
  w.clearTimeout=id=>scheduled.delete(id);
  const drain=async()=>{
    for(const [id,task] of [...scheduled])if(task.ms<=5000){scheduled.delete(id);await task.fn();}
  };
  w.google={accounts:{oauth2:{initTokenClient:opt=>({requestAccessToken(){
    opt.callback({scope:opt.scope,access_token:'mock-token',expires_in:3600});
  }}),revoke:(_,done)=>done({successful:true})}}};
  init();el('client').value='123456789-testonly.apps.googleusercontent.com';
  el('auto').checked=true;el('connect').click();
  server.file.appProperties.sarmayeExport=JSON.parse(w.localStorage.getItem('sarmaye.ai.v1:/')).tag;
  Object.defineProperty(w.navigator,'onLine',{value:false,configurable:true});
  await drain();assert.equal(server.writes,0);
  Object.defineProperty(w.navigator,'onLine',{value:true});
  w.dispatchEvent(new w.Event('online'));await drain();
  assert.equal(server.writes,1);
  await el('copy').onclick();assert.match(el('prompt').value,/snapshot_utc/);
  assert.doesNotMatch(el('prompt').value,/mock-token|secret-/);
  server.status=401;
  await run('ST.tx[1].a=1500;sv()');await drain();
  assert.equal(el('send').hidden,true);
  server.status=0;el('connect').click();el('stop').click();
  await run('sv()');await drain();
  assert.equal(server.writes,1);assert.equal(el('auto').checked,false);
});
test('a missing readback cannot falsely confirm a completed batch',async t=>{
  const {w,server,config,publish}=remote(t);
  const original=w.fetch;
  w.fetch=async (url,options)=>{
    const res=await original(url,options);
    if(url.endsWith(':batchUpdate'))server.status=503;
    return res;
  };
  await assert.rejects(publish(),/retry/);
  assert.equal(server.writes,1);assert.ok(config.pending&&!config.last);
  server.status=0;await publish();assert.ok(config.last);assert.equal(server.writes,1);
});

test('older loan receipts survive a missing loan without inferred debt or duplicate payments',async t=>{
  const {run,model}=fixture(t);
  run('ST.loans.shift(); ST.loans[0].schedule[0].a=150;validateBackup(ST)');
  const before=run('JSON.stringify(ST)');
  for(const scope of ['summary','full']){
    const data=await model.collect(scope,salt);
    assert.deepEqual(copy(data.Quality[1].slice(0,2)),[2,0]);
    assert.deepEqual(copy(data.Monthly[1].slice(5,11)),[2110,7890,600,100,150,7140]);
    assert.equal(data.Position[1][8],null);
    assert.equal(data.Position[1][9],true);
    assert.equal(data.Loans.length,2);
    const book=model.workbook(data,scope,'2026-12-16T00:00:00Z');
    assert.equal(book.History[1][4],null);
    assert.equal(Object.fromEntries(book.Meta).incomplete_loans,true);
    assert.doesNotMatch(JSON.stringify(book),/secret/);
  }
  assert.equal(run('JSON.stringify(ST)'),before);
});

test('missing principal stays unknown, integer categories are pseudonymous and exact decimals survive',async t=>{
  const {run,model}=fixture(t);
  run('ST.loans[0].remaining=null;ST.tx[0].cat=12345678;ST.tx[0].a=0.1;ST.tx[1].a=0.2;validateBackup(ST)');
  const data=await model.collect('full',salt);
  assert.equal(data.Loans[1][3],null);
  assert.equal(data.Quality[1][1],1);
  assert.equal(data.Transactions[1][5],0.1);
  assert.doesNotMatch(JSON.stringify(data),/12345678/);
  run('ST.tx[0].a=1.234567890123456');
  assert.equal((await model.collect('full',salt)).Transactions[1][5],'1.234567890123456');
});

test('on-device check works offline before consent, reports the failing field and redacts exceptions',async t=>{
  const {run,w,init,server}=remote(t);
  const el=id=>w.document.getElementById('ai-'+id);
  init();
  Object.defineProperty(w.navigator,'onLine',{value:false,configurable:true});
  run('ST.tx[1].day=31');
  await el('check').onclick();
  assert.match(el('result').textContent,/تراکنش 2.*تاریخ/);
  run('ST.tx[1].day=2; ST.loans.shift()');
  await el('check').onclick();
  assert.match(el('result').textContent,/بدون وام متناظر/);
  run("nwGroups=()=>{throw Error('secret-financial-text')}");
  await el('check').onclick();
  assert.match(el('result').textContent,/خطای داخلی/);
  assert.doesNotMatch(el('result').textContent,/secret/);
  assert.equal(server.creates,0);
  assert.equal(server.writes,0);
  assert.equal(w.localStorage.length,0);
});

test('row 36 round-trips long decimals and large amounts in summary and full without changing source',async t=>{
  const {run,api,publish,server}=remote(t);
  run("while(ST.tx.length<35)post(ST.tx.length+1,'expense',10,'e2');post(36,'income',1,'s1');");
  for(const amount of [0.1+0.2,1234567.8901234567,1e15,Number.MAX_SAFE_INTEGER,1.234567890123456e-8,120.5]){
    run('ST.tx[35].a='+amount+';validateBackup(ST)');
    const source=run('JSON.stringify(ST)');
    const income=run('totals(reportPeriodRows(8,1405)).i');
    await publish('summary');
    const summary=api.decode(server.book).tables;
    assert.equal(Number(summary.Monthly[1][2]),income);
    assert.ok(!summary.Transactions);
    await publish('full');
    const data=api.decode(server.book).tables;
    assert.deepEqual(data.Monthly,summary.Monthly);
    assert.match(Object.fromEntries(data.Meta).amount_encoding,/numeric text/);
    const value=data.Transactions[36][5];
    assert.equal(Number(value),amount);
    assert.equal(typeof value,amount===120.5?'number':'string');
    assert.equal(Number(data.History[1][2]),run('assetsTotal()'));
    const writes=server.writes;
    await publish('full');
    assert.equal(server.writes,writes);
    assert.equal(run('JSON.stringify(ST)'),source);
  }
});

test('invalid amounts and real expense discrepancies still stop before Google writes',async t=>{
  const {run,server,publish}=remote(t);
  for(const value of ['Infinity','NaN','null','"=1+2"','-1']){
    run('ST.tx[0].a='+value);
    await assert.rejects(publish('summary'),/تراکنش 1/);
  }
  run('ST.tx[0].a=10000;expenseParts=()=>({current:1311,durable:800})');
  await assert.rejects(publish('full'),/تطابق/);
  assert.equal(server.creates,0);
  assert.equal(server.writes,0);
});

test('long fractional expense series retain the core totals across categories',async t=>{
  const {run,model}=fixture(t);
  run("for(let i=0;i<1200;i++)post('decimal'+i,'expense',0.1,'e2',{expenseUse:i%2?'durable':'current'})");
  const data=await model.collect('summary',salt);
  assert.equal(Number(data.Monthly[1][5]),run('totals(reportPeriodRows(8,1405)).e'));
});

test('both scopes carry configured labels, unused labels and renamed labels without serving sensitive text',async t=>{
  const {run,model}=fixture(t);
  run("ST.cats.expense.push({id:'extra',n:'آموزش زبان'},{id:'mask',n:'۶۰۳۷-۹۹۹۹-۱۲۳۴-۱۲۳۴'}); ST.cats.expense.find(c=>c.id==='e2').n='سفر خانوادگی'");
  for(const scope of ['summary','full']){
    const data=await model.collect(scope,salt);
    assert.ok(data.Categories.some(r=>r[2]==='آموزش زبان'));
    assert.ok(data.Spending.some(row=>data.Categories.find(c=>c[0]===row[1])?.[2]==='سفر خانوادگی'));
    assert.equal(data.Checks[1][3],2);
    assert.doesNotMatch(JSON.stringify(data),/secret|۶۰۳۷/);
    assert.equal(data.Adjustments[1][4],100);
  }
});
test('cash scenario is cumulative, uses only remaining dues, and never invents loan principal',async t=>{
  const {run,model}=fixture(t);
  run("ST.wealth={monthly:3000,positions:[{id:'secret-B',band:7}]}; ST.tx[0].accId='missing'");
  const data=await model.collect('summary',salt);
  assert.equal(data.Checks[1][0],1);
  assert.equal(data.Liquidity[1][2],0);
  assert.equal(data.Liquidity[3][2],600);
  assert.equal(data.Liquidity[4][3],250);
  assert.equal(data.Liquidity[4][6],140+600-250-3000);
  assert.equal(data.Position[1][8],null);
  run("post('f','income',1000,'s1',{day:29})");
  assert.equal(run("Wealth.exportTables().Liquidity[4][6]"),null);
});
test('daily USD and gold use each posting date, do not recast internal transfers and keep incomplete totals unknown',t=>{
  const {run}=fixture(t);
  run("ST.tx[1].day=2");
  const rows=run("Wealth.converted({manual:{},latest:{},history:{USD:{'2026-11-22':100,'2026-11-23':200,'2026-11-27':100,'2026-11-28':100,'2026-12-16':400}}})");
  assert.equal(rows[1][2],100);
  assert.equal(rows[1][3],7.1);
  assert.equal(rows[1][4],8);
  assert.equal(rows[1][9],10740/400);
  assert.equal(rows[2][2],null);
  assert.equal(rows[2][9],null);
});
test('market units, Sarafi v3.1 board, stale records, excessive differences, history and manual override',t=>{
  const {run,w}=fixture(t),m=run('Wealth');
  const at=Date.now(),timestamp=new Date(at).toISOString();
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tehran'}).format(at);
  const x={symbol:'USD_IRR_FREE',timestamp,price:1500000,currency:'IRR',unit:'unit',unit_size:1,source:'tgju',stale:false};
  const parse=x=>m.parseLatest({data:{categories:{all:[x]}}});
  assert.equal(parse(x).USD.v,150000);
  assert.ok(!parse({...x,stale:true}).USD&&!parse({...x,currency:'IRT'}).USD);
  const feed={v:1,updatedAt:new Date(Math.floor(at/1000)*1000).toISOString(),updatedMs:at,rates:{USD:{source:'TGJU',toman:150000}}};
  assert.equal(m.reconcile(parse(x),feed).USD.board,true);
  assert.equal(m.reconcile({},feed).USD,undefined);
  feed.rates.USD.toman=100000;
  assert.equal(m.reconcile(parse(x),feed).USD,undefined);
  const history={meta:{symbol:x.symbol,unit:'toman',currency:'IRT',interval:'1d'},data:[{t_tehran:'2026-01-03T00:00:00+03:30',low:125000,high:150000,close:130000}]};
  assert.equal(m.parseHistory('USD',history)['2026-01-03'],130000);
  history.meta.currency='IRR';assert.throws(()=>m.parseHistory('USD',history));
  w.localStorage.setItem('srm-prices-v1',JSON.stringify({manual:{USD:{'2026-12-16':{day:'2026-12-16',at,v:100000,source:'manual'}}},latest:{USD:{day,at,v:150000,source:'tgju'}},history:{}}));
  run("ST.wealth={positions:[{id:'secret-B',code:'USD',qty:5,band:1}]}");
  assert.equal(m.exportTables().Valuation[1][1],10140+500000);
  assert.equal(run("assetsTotal()"),10740);
});
test('Sarafi v2 payload from v3.1 preserves overpayment, avoids duplicate posting and ignores stale status',async t=>{
  const {run,w}=fixture(t);
  const link=await run("FxChannel.derive(FxChannel.generate(),'test/mock')");
  await run('FxChannel.bind')(link,()=>true);
  const st={v:2,at:Date.now(),target:12500,ready:true,byCur:{EUR:{amt:100,mkt:120,value:12000,cost:11000}},spends:[]};
  w.__read=async path=>({ok:true,json:async()=>path?{type:'file',encoding:'base64',sha:'a'.repeat(40),content:await run('FxChannel.seal')(link,'status',st)}:{private:true,full_name:'test/mock'}});
  run("ghCfg=()=>({owner:'test',repo:'mock',token:'mock'});ghOn=()=>true;ghSchedule=()=>{};ghFetch=__read;rDash=()=>{}");
  assert.ok(await run('sarafiSync()'));
  assert.equal(await run('sarafiSync()'),false);
  assert.equal(run('ST.tx.filter(t=>t.sarafi).length'),1);
  assert.equal(run("Wealth.plan({manual:{},latest:{},history:{EUR:{'2026-12-16':130}}}).estimated"),10740+13500);
  st.at++;st.spends=[{id:'invalid',date:{},toman:100}];
  assert.equal(await run('sarafiSync()'),false);
  assert.equal(run('ST.tx.filter(t=>t.sarafi).length'),1);
  assert.ok(!run("Object.hasOwn(rentPayload({date:{},txt:'raw'}),'txt')"));
});
test('SMS imports in bounded groups, saves before cleanup, and retries delete without another import',async t=>{
  const {run,w}=fixture(t);
  const list=Array.from({length:6},(_,i)=>({name:i+'.txt',size:80,type:'file',sha:'a'.repeat(40)}));
  let parallel=0,peak=0,deleted=0;
  w.__pull=async(path,opt)=>{
    if(path==='/contents/sms')return {ok:true,json:async()=>list};
    if(opt.method==='DELETE'){
      assert.ok(run('writes')>0);
      deleted++;return {ok:false,status:409};
    }
    peak=Math.max(peak,++parallel);
    await new Promise(r=>setTimeout(r,5));parallel--;
    return {ok:true,text:async()=>path};
  };
  run("ghOn=()=>true;ghFetch=__pull;rDash=()=>{};let writes=0;sv=async()=>{writes++};let seen=new Set();smsImport=s=>{const added=seen.has(s)?0:1;seen.add(s);return{added}}");
  assert.equal(await run('smsInboxPull(false)'),6);
  assert.equal(peak,4);assert.equal(run('writes'),2);assert.equal(deleted,6);
  assert.equal(await run('smsInboxPull(false)'),0);
  run("sv=async()=>{throw Error('offline')}");
  await run('smsInboxPull(false)');assert.equal(deleted,12);
});

test('a single investment can be repriced by the complete dated Amlak stake, never in addition to its book balance',async t=>{
  const {run,w,model}=fixture(t);
  const a={count:2,covered:2,oldest:'2026-10-01',value:9000,stale:0,private:'secret-tenant'};
  const st={at:Date.now(),v:1,deposits:300,portfolio:a};
  w.stFixture=st;w.fake=async()=>({ok:true,json:async()=>({content:Buffer.from(JSON.stringify(st)).toString('base64')})});
  run("ghOn=()=>true;ghSchedule=()=>{};ghFetch=fake;rDash=()=>{}");
  assert.ok(await run('acceptPropertyStatus(stFixture)'));
  assert.equal(run("Wealth.exportTables().Valuation[1][1]"),null);
  run("ST.wealth={positions:[{id:'secret-B',code:'PROPERTY',band:31}]}");
  const data=await model.collect('full',salt);
  assert.equal(data.Valuation[1][1],10140+9000);
  assert.equal(data.Audit[1][8],true);
  assert.equal(data.Position[1][4],10740);
  assert.equal(data.Liquidity[4][2],0);
  assert.doesNotMatch(JSON.stringify(data),/secret-tenant/);
  st.at++;a.count++;
  assert.ok(await run('acceptPropertyStatus(stFixture)'));
  assert.equal(run('Wealth.exportTables().Valuation[1][1]'),null);
  run("ST.amlakDep.portfolio.count=2;ST.amlakDep.portfolio.oldest='2026-09-16'");
  assert.equal(run('Wealth.exportTables().Valuation[1][1]'),null);
  run("ST.amlakDep.portfolio.oldest='2026-10-01';ST.amlakDep.at=Date.now()-86400001");
  assert.equal(run('Wealth.exportTables().Valuation[1][1]'),19140);
});
test('bank principal snapshot updates known liabilities without a posting and expires on payment edits',async t=>{
  const {run,model}=fixture(t);
  const before=run('JSON.stringify(ST.tx)');
  run('const simple=ST.loans[1];simple.bankPrincipal={value:210,at:Date.now(),basis:principalBasis(simple)}');
  const data=await model.collect('summary',salt);
  assert.equal(data.Position[1][8],10740-2400-210-500);
  assert.equal(data.Loans[2][3],210);
  assert.equal(data.Checks[1][1],0);
  assert.equal(run('JSON.stringify(ST.tx)'),before);
  run("ST.tx.find(x=>x.loanId===simple.id).a++");
  assert.ok(run("hasUnknownLoanDebt()"));
  assert.equal(run('loansDebt()'),2400);
});
test('FX, unknown categories, duplicate candidates and broken transfers are distinct and audit is read only',async t=>{
  const {run,model}=fixture(t);
  run("post('fx','expense',50,'transfer',{isTransfer:true,transferId:'fx_2'});post('a','expense',90,'transfer',{isTransfer:true});post('b','expense',1200,'e2');post('c','expense',70,'lost')");
  const before=run('JSON.stringify(ST)');
  const data=await model.collect('full',salt);
  assert.equal(data.Transactions.at(-4)[6],'fx');
  assert.equal(data.FxFlows[1][1],50);
  assert.equal(data.Audit[1][0],1);
  assert.ok(data.Audit[1][1]>=1);
  assert.equal(data.Audit[1][2],1);
  assert.equal(run('JSON.stringify(ST)'),before);
});
test('past flow prices have a three day limit and a missing current close stays missing',t=>{
  const {run}=fixture(t);
  run("ST.tx=ST.tx.slice(0,1);const prices={latest:{},manual:{},history:{USD:{'2026-11-19':100,'2026-12-15':300}}}");
  const r=run('Wealth.converted(prices)[1]');
  assert.equal(r[2],100);assert.equal(r[9],null);assert.equal(r[10],1);assert.equal(r[11],3);
  assert.equal(run('ST.tx[0].day=2;Wealth.converted(prices)[1][2]'),null);
});
test('Emami coin requires a fresh direct feed and a whole quantity, preserving book assets',t=>{
  const {run}=fixture(t);
  run("const n=Date.now();const quote={source:'TGJU',stale:false,proxy:false,fetchedMs:n,toman:120000000};const board={v:2,updatedMs:n,updatedAt:new Date(Math.floor(n/1000)*1000).toISOString(),rates:{SEKE:quote}};const actual=gToJ(...new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tehran'}).format(n).split('-').map(Number));today=()=>({...actual});");
  assert.equal(run('Wealth.reconcile({},board).SEKE.v'),120000000);
  assert.equal(run("quote.stale=true;Wealth.reconcile({},board).SEKE"),undefined);
  run("quote.stale=false;const cache={latest:Wealth.reconcile({},board),history:{},manual:{}};ST.wealth={positions:[{id:'secret-B',code:'SEKE',qty:2}]}");
  assert.equal(run('Wealth.plan(cache).accounts[1].live'),240000000);
  assert.equal(run('ST.wealth.positions[0].qty=2.5;Wealth.plan(cache).accounts[1].live'),null);
  assert.equal(run('assetsTotal()'),10740);
});

function wealthPanel(t){
  const {w,run}=fixture(t),el=id=>w.document.getElementById(id);
  el('wealth-open').click();
  el('w-hold').open=true;
  const button=()=>el('w-property-refresh'),note=()=>el('w-property-status').textContent;
  async function tap(){
    button().click();
    for(let i=0;i<60&&button().disabled;i++)await new Promise(r=>setTimeout(r,5));
    assert.equal(button().disabled,false);
    assert.ok(el('w-hold').open);
    assert.equal(el('w-property-status').previousElementSibling,button());
    return note();
  }
  return {w,run,el,button,note,tap};
}
test('property refresh shows actionable setup and draft feedback at the tap location',async t=>{
  const {run,w,el,tap}=wealthPanel(t);
  run("ghOn=()=>false");
  assert.match(await tap(),/GitHub/);
  run("ghOn=()=>true;dbGet=async()=>null");
  assert.match(await tap(),/سبد املاک را وصل/);
  el('w-monthly').value='777';
  el('w-monthly').dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.match(await tap(),/تغییرات فرم/);
  assert.equal(el('w-monthly').value,'777');
});
test('property refresh distinguishes missing consent, unreviewed deposits and errors and releases busy state',async t=>{
  const {run,w,button,note,tap}=wealthPanel(t);
  let release,calls=0;
  run('Suite').readStatus=()=>new Promise(resolve=>{calls++;release=resolve});
  button().click();button().click();
  assert.ok(button().disabled);assert.equal(calls,1);assert.match(note(),/در حال بررسی/);
  release({status:null});
  await new Promise(r=>setImmediate(r));
  assert.match(note(),/گردش ودیعه/);
  w.stamp=Date.now();
  run('ST.amlakDep={at:stamp,total:0,portfolio:null};Suite.readStatus=async()=>({at:stamp,status:{portfolio:null}})');
  assert.match(await tap(),/اتصال جمع ارزش سهم/);
  run("Suite.readStatus=async()=>({error:'مخزن خصوصی تأیید نشد'})");
  assert.match(await tap(),/مخزن خصوصی/);
  run("Suite.readStatus=async()=>{throw Error('private-detail')}");
  assert.match(await tap(),/دریافت تأیید نشد/);
  assert.doesNotMatch(note(),/private-detail/);
});
test('a received valuation shows coverage and amount before mapping, without changing book balances',async t=>{
  const {run,w,el,tap}=wealthPanel(t);
  const a={count:2,covered:2,value:9000,oldest:'2026-12-10',stale:0};
  w.report={at:Date.now(),total:0,portfolio:a};
  run('Suite.readStatus=async()=>{ST.amlakDep=report;return {at:report.at,status:report}}');
  const before=run('JSON.stringify([ST.accounts,ST.tx])');
  assert.match(await tap(),/گزارش دریافت شد.*۲ از ۲ ملک.*حساب مخصوص/);
  assert.match(el('w-hold').textContent,/۹٬۰۰۰.*حساب تعیین نشده/s);
  assert.equal(run('Wealth.plan().property.value'),null);
  assert.match(await tap(),/تغییری نکرده/);
  run("ST.wealth={positions:[{id:'secret-B',code:'PROPERTY',band:31}]}");
  assert.match(await tap(),/اعمال شد/);
  assert.equal(run('Wealth.plan().property.value'),9000);
  a.count=3;
  assert.match(await tap(),/۲ از ۳ ملک.*به‌روز/);
  assert.equal(run('Wealth.plan().property.value'),null);
  a.count=2;w.report.at-=86401000;
  assert.match(await tap(),/بیش از یک روز/);
  assert.equal(run('Wealth.plan().property.value'),9000);
  assert.equal(run('Wealth.plan().property.prior'),true);
  assert.equal(run('JSON.stringify([ST.accounts,ST.tx])'),before);
});

test('refresh waits for a concurrent catalog read and rechecks without writing or acknowledging outbox items',async t=>{
  const {run,w,tap}=wealthPanel(t);
  const old=Date.now()-4000;
  let unblock,reads=0,acks=0;
  const data={side:'catalog',v:2,props:[],ack:[],status:{deposits:0,portfolio:null}};
  w.record={dest:'mock/private',ref:'x',data,remoteAt:old};
  run("ghOn=()=>true;dbGet=async()=>record;dbSet=async()=>{};BookPort.ready=async()=>{};CostLink.destination=()=>record.dest;sv=async()=>{};rDash=()=>{}");
  const suite=run('Suite');
  await suite.load();
  run('BookPort').sent=async()=>{acks++};
  run('CostLink').read=async l=>{
    assert.match(l.ref,/v2-catalog/);
    if(++reads===1)await new Promise(r=>{unblock=r});
    return {rows:[data],at:old+reads};
  };
  const existing=suite.readStatus();
  await new Promise(r=>setImmediate(r));
  const pending=tap();
  await new Promise(r=>setImmediate(r));
  assert.equal(reads,1);
  unblock();
  assert.equal((await existing).at,old+1);
  assert.match(await pending,/ارزش ملک‌ها ارسال نشده/);
  assert.equal(reads,2);assert.equal(acks,0);
  assert.equal(run('ST.amlakDep.at'),old+2);
});

function depositPanel(t){
  const f=fixture(t),{run,w}=f;
  run(`
    ST.tx=[];ST.loans=[];ST.smsQueue=[];ST.amlakOutbox=[];
    ST.accounts=[{id:'A',bank:'alpha',initBalance:0},{id:'B',bank:'beta',initBalance:0}];
    const record=(id,a,extra={})=>({id,tp:'income',nature:'deposit',cat:'deposit',depositRole:'received',
      y:1405,m:6,day:9,accId:'A',dsc:'private garden',smsHash:'secret-hash',src:{k:'sms',raw:'secret-msg'},a,...extra});
    ST.tx=[record('d',2100)];
    ST.amlakDep={at:Date.now(),total:8000,byProperty:[{pid:'p',amount:8000}],list:[]};
    CostLink.destination=()=>'mock/repo';
    Suite.current=()=>({remoteAt:ST.amlakDep.at,dest:'mock/repo',data:{props:[{id:'p',name:'private garden'},{id:'q',name:'other house'}]}});
    ghSchedule=()=>{};rDash=rTx=()=>{};sv=async()=>{};
    openDepCompare();
  `);
  const el=id=>w.document.getElementById(id);
  const row=()=>el('depm-body').querySelector('[data-index]');
  async function press(b){b.click();await new Promise(r=>setImmediate(r));}
  async function change(mode,id){
    const box=row();box.querySelector('[data-field=mode]').value=mode;
    if(id)box.querySelector('[data-field='+mode+']').value=id;
    await press(box.querySelector('[data-dep=change]'));
  }
  async function opening(n){
    el('dep-property').value='p';el('dep-amount').value=n;
    await press(el('dep-opening').querySelector('button'));
  }
  return {...f,opening,change,row,press,el};
}
test('deposit review links only on consent, restores opening without new cash and sends no tenant or property text to analytics',async t=>{
  const {run,w,press,row,opening,model}=depositPanel(t);
  const before=run('JSON.stringify([assetsTotal(),cashFlowSummary(6,1405),totals(ST.tx)])');
  assert.equal(row().querySelector('[data-field=pid]').value,'p');
  assert.equal(run('ST.tx[0].depositPid'),undefined);
  await press(row().querySelector('[data-dep=assign]'));
  assert.equal(run('ST.tx[0].depositPid'),'p');
  assert.equal(run('BookPort.send(Suite.current().data).inbox.length'),0);
  w.confirm=()=>false;await opening('5900');assert.equal(run('depositLiability()'),2100);
  w.confirm=()=>true;await opening('۵٬۹۰۰');
  assert.equal(run('depositLiability()'),8000);assert.equal(run('netWorth()'),-5900);
  assert.equal(run('DepositReview.compare().different'),0);
  assert.equal(run('depMismatch()'),null);
  await opening('5900');assert.equal(run('ST.depositOpenings.length'),1);
  assert.equal(run('JSON.stringify([assetsTotal(),cashFlowSummary(6,1405),totals(ST.tx)])'),before);
  run("ST.wealth={monthly:null,positions:[{id:'B',code:'PROPERTY',band:31,qty:null}]}");
  assert.equal(run("validateBackup(migrateState(JSON.parse(JSON.stringify(ST)))).depositOpenings[0].amount"),5900);
  for(const scope of ['summary','full']){
    const data=await model.collect(scope,salt);
    assert.equal(data.Position[1][6],8000);assert.equal(data.Checks[1][9],5900);
    assert.equal(data.Checks[1][6],0);
    assert.doesNotMatch(JSON.stringify(data),/private garden|secret-hash|secret-msg/);
  }
  await opening('2400');assert.equal(run('depositLiability()'),4500);
  await opening('0');assert.equal(run('depositLiability()'),2100);
});
test('deposit pending and income transitions retain cash and bank evidence and never invent revenue',async t=>{
  const {run,model,change}=depositPanel(t);
  await change('pending');
  assert.equal(run('depositLiability()'),0);assert.equal(run('totals(ST.tx).i'),0);
  assert.equal(run('cashFlowSummary(6,1405).incoming'),2100);
  const data=await model.collect('full',salt);
  assert.equal(data.Position[1][8],null);assert.equal(data.Checks[1][12],1);
  assert.equal(data.Transactions[1][6],'pendingReceipt');
  await change('deposit');assert.equal(run('depositLiability()'),2100);
  await change('operating','s5');assert.equal(run('totals(ST.tx).i'),2100);
  assert.equal(run('depositLiability()'),0);
  assert.equal(run("ST.tx.length===1&&ST.tx[0].id==='d'&&ST.tx[0].smsHash==='secret-hash'&&ST.tx[0].src.raw==='secret-msg'&&ST.tx[0].userEdited"),1);
});
test('deposit transfer converts only two existing opposite legs with equal dates and distinct accounts',async t=>{
  const {run,change,row}=depositPanel(t);
  run(`
    for(const [id,extra] of [['match',{}],['same',{accId:'A'}],['day',{day:8}],['loan',{loanId:'l'}],['fee',{transferFeeFor:'tr'}]])
      ST.tx.push(record(id,2100,{tp:'expense',cat:'e1',nature:'operating',depositRole:undefined,accId:'B',...extra}));
    openDepCompare();
  `);
  const before=run("JSON.stringify(ST.accounts.map(a=>calcAccBalance(a.id)))");
  assert.equal(row().querySelector('[data-field=transfer]').options.length,2);
  await change('transfer','day');assert.equal(run('depositLiability()'),2100);
  await change('transfer','match');
  assert.equal(run('findTransferPair(ST.tx[0])?.id'),'match');
  assert.equal(run('ST.tx.length'),6);assert.equal(run('depositLiability()'),0);
  assert.equal(run('totals(ST.tx.slice(0,2)).b'),0);
  assert.equal(run("JSON.stringify(ST.accounts.map(a=>calcAccBalance(a.id)))"),before);
});
test('deposit reconciliation detects offsetting differences and invalid snapshot and backup keys',async t=>{
  const {run,row,opening}=depositPanel(t);
  run(`ST.tx=[record('x',8000,{home:{kind:'deposit',id:'bridge',pid:'q'}})];openDepCompare()`);
  assert.equal(row().querySelector('[data-field=mode]'),null);
  assert.equal(run('DepositReview.compare().different'),2);
  assert.match(run("document.getElementById('depm-body').textContent"),/جمع‌ها برابرند/);
  assert.throws(()=>run("validateBackup({...ST,depositOpenings:[{pid:'p',amount:1},{pid:'p',amount:2}]})"));
  assert.throws(()=>run("validateBackup({...ST,depositOpenings:[{pid:'p',amount:-1}]})"));
  run('ghOn=()=>true');
  assert.equal(await run("acceptPropertyStatus({at:Date.now()+1,deposits:300,byProperty:[{pid:'p',amount:10}]})"),false);
  assert.equal(run('ST.amlakDep.total'),8000);
  await opening('9..12');assert.equal(run('ST.depositOpenings'),undefined);
  run("sv=async()=>{throw Error('storage')}");
  await opening('120');assert.equal(run('depositLiability()'),8000);
});

function auditRows([keys,...rows]){
  return copy(rows).map(row=>Object.fromEntries(keys.map((k,i)=>[k,row[i]])));
}
test('loan audit joins split postings to one payment without leaking lender or contract text',async t=>{
  const {model,run}=fixture(t);
  run("Object.assign(ST.loans[1],{bank:'secret-bank',contractNumber:'secret-contract',note:'secret-note',receivedDate:{y:1405,m:0,d:1},receivedAmount:800})");
  const before=run('JSON.stringify(ST)'),data=await model.collect('full',salt);
  const [loan,simple]=auditRows(data.Loans),[p,q]=auditRows(data.LoanPayments);
  const tx=auditRows(data.Transactions).filter(x=>x.loan===p.loan&&x.installment===p.payment);
  assert.equal(loan.payment_count,1);assert.equal(p.transaction_count,2);assert.equal(tx.length,2);
  assert.equal(tx.reduce((n,x)=>n+x.amount,0),p.amount);
  assert.deepEqual([p.principal,p.interest,p.unsplit,p.needs_review],[600,100,0,false]);
  assert.equal(p.account,tx[0].account);assert.equal(p.date_g,tx[0].date_g);
  assert.deepEqual([q.principal,q.interest,q.unsplit],[null,null,150]);
  assert.deepEqual([simple.received_amount,simple.received_j],[800,'1405-01-01']);
  assert.equal(loan.total_installments,null);assert.equal(loan.known_history,false);
  assert.equal(loan.app_paid,1);assert.equal(loan.app_total,1);
  assert.equal(simple.partial_count,1);assert.equal(simple.payment_amount,150);
  assert.doesNotMatch(JSON.stringify(data),/secret|injection/);
  assert.equal(run('JSON.stringify(ST)'),before);
});
test('loan audit uses explicit many-to-many links even on identical dates and separates declared history',async t=>{
  const {model,run}=fixture(t);
  run(`
    const l=ST.loans[1];
    Object.assign(l,{totalInstallments:4,installmentCount:2,historicalUnconfirmed:[1]});
    Object.assign(l.schedule[0],{number:3,m:8,day:4});
    l.schedule.push({...l.schedule[0],id:'secret-other',number:4});
    postLoanPayment(l,350,0,{y:1405,m:8,d:7},'secret-A',[{dueId:'secret-due',a:250},{dueId:'secret-other',a:100}]);
  `);
  const data=await model.collect('full',salt),l=auditRows(data.Loans)[1];
  assert.deepEqual([l.total_installments,l.plan_count,l.paid_before,l.unconfirmed,l.paid_tracked,l.app_paid,l.app_total],[4,2,2,1,1,2,4]);
  assert.deepEqual([l.matching_due_rows,l.payment_count,l.payment_amount,l.open_dues,l.past_due_count,l.scheduled_left],[2,2,500,1,1,300]);
  const dues=auditRows(data.Dues).filter(d=>d.loan===l.loan);
  const links=auditRows(data.LoanAllocations).filter(a=>a.loan===l.loan);
  const payments=auditRows(data.LoanPayments).filter(p=>p.loan===l.loan);
  assert.equal(links.length,3);assert.notEqual(dues[0].due,dues[1].due);
  assert.deepEqual(dues.map(x=>[x.installment_number,x.same_date_amount,x.past_due]),[[3,true,false],[4,true,true]]);
  for(const d of dues)assert.equal(links.filter(a=>a.due===d.due).reduce((n,a)=>n+a.amount,0),d.paid);
  for(const p of payments)assert.equal(links.filter(a=>a.payment===p.payment).reduce((n,a)=>n+a.amount,0),p.amount);
});
test('loan audit never rematches archived, missing or future allocations',async t=>{
  const {model,run}=fixture(t);
  run(`
    const l=ST.loans[1],r=ST.tx.find(x=>x.loanId===l.id);
    r.priorDueAllocations=r.dueAllocations;delete r.dueAllocations;
    postLoanPayment(l,400,0,{y:1405,m:8,d:7},'secret-A',[]);
    postLoanPayment(l,400,0,{y:1405,m:9,d:3},'secret-A',[{dueId:'secret-due',a:400}]);
  `);
  const data=await model.collect('full',salt),l=auditRows(data.Loans)[1],due=auditRows(data.Dues)[1];
  assert.deepEqual([l.unallocated_count,l.unallocated_amount,l.future_groups_excluded,l.payment_amount],[2,550,1,550]);
  assert.deepEqual([due.paid,due.allocated_to_date],[400,0]);
  assert.deepEqual(auditRows(data.LoanPayments).filter(x=>x.loan===l.loan).map(x=>x.allocation_status).sort(),['prior_plan','unallocated']);
  assert.equal(data.LoanAllocations.length,2);
  assert.doesNotMatch(JSON.stringify(data),/secret/);
});
test('loan audit round trips through private Sheets, removes old links, fails closed and respects scope',async t=>{
  const {publish,api,server,run}=remote(t);
  await publish();await publish();
  const data=api.decode(server.book).tables;
  assert.equal(Object.fromEntries(data.Meta).revision,'1.5');
  assert.equal(Object.fromEntries(data.Meta).rows_LoanPayments,2);
  assert.equal(Object.fromEntries(data.Meta).rows_LoanAllocations,2);
  assert.equal(server.writes,1);
  run('ST.tx.find(t=>t.dueAllocations).dueAllocations[0].a++');
  await assert.rejects(async()=>publish(),/تخصیص/);
  assert.equal(server.writes,1);
  run("ST.tx=ST.tx.filter(t=>t.loanId!=='secret-l')");
  await publish();
  const changed=api.decode(server.book).tables;
  assert.equal(changed.LoanPayments.length,2);assert.equal(changed.LoanAllocations.length,2);
  assert.equal(changed.Dues[1][5],0);
  assert.equal(changed.LoanPayments[1][1],data.LoanPayments[2][1]);
  await publish('summary');
  const summary=api.decode(server.book).tables;
  assert.ok(!summary.LoanPayments&&!summary.LoanAllocations&&!summary.Transactions);
  assert.deepEqual(copy(summary.Loans),copy(changed.Loans));assert.equal(server.creates,1);
});

function relinkFixture(t){
  const f=fixture(t),{run,w}=f;
  run(`
    ghSchedule=()=>{};ST.tx=[];ST.bankBal={'secret-B':{ok:true,d:{y:1405,m:8,d:1},bal:0,delta:0}};
    ST.accounts[1].kind='bank';ST.accounts[1].bank='demo';ST.accounts[1].archived=false;
    const trial=ST.loans[1];ST.loans=[trial];
    Object.assign(trial,{n:'demo',totalInstallments:6,installmentCount:4,
      schedule:[4,4,5,6].map((m,i)=>({id:'due'+i,number:i+3,day:9,m,y:1405,a:400,interest:0}))});
    post('real','expense',400,'loan',{loanId:trial.id,installmentId:'earlier',nature:'loanPrincipal',day:9,m:3,smsHash:'secret-hash'});
    postLoanPayment(trial,400,0,{y:1405,m:4,d:2},'secret-B',[{dueId:'due0',a:400}]);
    postLoanPayment(trial,425,0,{y:1405,m:4,d:2},'secret-B',[{dueId:'due1',a:400},{dueId:'due2',a:25}]);
    postLoanPayment(trial,375,0,{y:1405,m:5,d:4},'secret-A',[{dueId:'due2',a:375}]);
    post('adjust','expense',50,'other',{nature:'revaluation',accId:'secret-B'});
    validateLoanSchedules(ST);openLoanSchedule(trial.id);
  `);
  const el=k=>w.document.getElementById('relink-'+k);
  function choose(){
    assert.ok(el('open'));run('LoanRelink.open()');
    assert.equal(el('extra').options.length,2);
    el('extra').value='0';el('extra').onchange();
    el('real').value='0';el('real').onchange();
    assert.equal(el('date').checked,false);
    assert.match(el('preview').textContent,/تعدیل مانده/);
  }
  return {...f,el,choose};
}
test('relink replaces only the extra debit, retains split coverage and real payment, persists, exports and undoes',async t=>{
  const {run,el,choose,model}=relinkFixture(t);
  await run('openDB()');
  const original=run('JSON.stringify([ST.loans,ST.tx,ST.bankBal])');
  const before=run("calcAccBalance('secret-B')"),other=run("calcAccBalance('secret-A')");
  choose();el('date').checked=true;
  const commit=el('save').onclick;
  await Promise.all([commit(),commit()]);
  assert.ok(el('undo'),el('error')?.textContent);
  assert.equal(run("calcAccBalance('secret-B')"),before+400);
  assert.equal(run("calcAccBalance('secret-A')"),other);
  assert.equal(run("ST.bankBal['secret-B'].ok"),false);
  assert.equal(run("ST.tx.find(x=>x.id==='secret-real').smsHash"),'secret-hash');
  const stored=await run("dbGet('state')");
  assert.equal(stored.tx.length,4);assert.equal(stored.loans[0].schedule[0].m,3);
  assert.equal(stored.tx.find(x=>x.id==='secret-adjust').a,50);
  run('validateBackup(ST)');
  const data=await model.collect('full',salt),loan=auditRows(data.Loans)[0];
  assert.deepEqual([loan.app_paid,loan.open_dues,loan.scheduled_left,loan.payment_amount,loan.matching_due_rows,loan.unallocated_count],[5,1,400,1200,0,0]);
  assert.deepEqual(auditRows(data.LoanAllocations).map(x=>x.amount).sort((a,b)=>a-b),[25,375,400,400]);
  assert.doesNotMatch(JSON.stringify(data),/secret/);
  await el('undo').onclick();
  assert.equal(run('JSON.stringify([ST.loans,ST.tx,ST.bankBal])'),original);
  assert.equal((await run("dbGet('state')")).tx.length,5);
});
test('relink cancels safely, refuses stale previews and rolls back a failed save',async t=>{
  const {run,el,choose,w}=relinkFixture(t);
  choose();w.confirm=()=>false;
  const before=run('JSON.stringify(ST)');
  await el('save').onclick();assert.equal(run('JSON.stringify(ST)'),before);
  w.confirm=()=>true;
  run('ST.tx[0].day++');await el('save').onclick();
  assert.match(el('error').textContent,/تغییر/);
  run('ST.tx[0].day--;sv=async()=>{throw Error("disk")}');
  await el('save').onclick();assert.match(el('error').textContent,/ذخیره نشد/);
  assert.equal(run('JSON.stringify(ST)'),before);assert.equal(run('loanBusy'),false);
});
test('relink preserves due date by default and cannot undo over another change',async t=>{
  const {run,el,choose}=relinkFixture(t);
  choose();await el('save').onclick();
  assert.equal(run('ST.loans[0].schedule[0].m'),4);
  run('ST.tx[0].day++');await el('undo').onclick();
  assert.match(el('error').textContent,/تغییر/);assert.equal(run('ST.tx.length'),4);
});
test('relink requires an earlier unallocated payment in the same simple loan and one fully allocated unsplit debit',t=>{
  const {run,el}=relinkFixture(t);
  for(const change of ["ST.tx[0].loanId='another'","ST.tx[0].a--","ST.tx[0].m=5","ST.tx[1].nature='loanPrincipal'","ST.tx[1].isTransfer=true","ST.tx[1].a--","ST.tx[0].dueAllocations=[{dueId:'due3',a:400}]"]){
    run("var snapshot=structuredClone(ST);"+change+";renderLoanSchedule()");
    assert.equal(el('open'),null,change);run('ST=snapshot');
  }
});

test('active debt without a schedule is unknown in liquidity, never zero',async t=>{
  const {run,model}=fixture(t);
  run("ST.wealth={monthly:300};ST.loans.push({id:'legacy',remaining:700,active:true})");
  const data=await model.collect('summary',salt);
  assert.equal(data.Valuation[1][4],true);
  for(const row of data.Liquidity.slice(1))assert.deepEqual([row[3],row[5],row[6]],[null,null,null]);
  run("ST.loans.at(-1).active=false");
  assert.equal(run("Wealth.exportTables().Liquidity[4][3]"),250);
});
test('home discloses future book entries and unknown legacy principal',t=>{
  const {run}=fixture(t);
  run("NW_SHOW=true;ST.loans=[{id:'legacy',remaining:null,active:true}];post('later','income',100,'s1',{day:29});rDash()");
  assert.match(run("document.getElementById('home-assets-total').textContent"),/نامشخص/);
  assert.match(run("document.getElementById('cash-basis').textContent"),/بدون ثبت.*آینده/);
  assert.equal(run("document.getElementById('netWorth').textContent"),run('nf(Wealth.plan().cash)'));
});

test('general transaction review is independent of property setup and reports pending debits without disclosing evidence',async t=>{
  const {run,model,change,w,el}=depositPanel(t);
  run(`delete ST.amlakDep;Suite.current=()=>null;
    ST.tx=[record('original',350,{tp:'expense',cat:'e2',nature:'operating',depositRole:undefined,expenseUse:'durable'})];
    openTxDetails('original');DepositReview.open('original')`);
  assert.ok(el('tx-nature'));assert.equal(el('dep-opening'),null);
  const balance=run("calcAccBalance('A')");
  w.confirm=()=>false;await change('pending');assert.equal(run('totals(ST.tx).e'),350);
  w.confirm=()=>true;await change('pending');
  assert.equal(run('totals(ST.tx).e'),0);assert.equal(run('ST.tx[0].expenseUse'),undefined);
  assert.equal(run('depositLiability()'),0);assert.equal(run("calcAccBalance('A')"),balance);
  const data=await model.collect('full',salt);
  assert.equal(data.Transactions[1][6],'pendingReceipt');
  assert.equal(data.Position[1][8],null);assert.doesNotMatch(JSON.stringify(data),/secret-msg|secret-hash|private garden/);
  run("DepositReview.open('original')");await change('operating','e2');
  assert.equal(run('totals(ST.tx).e'),350);assert.equal(run('ST.tx[0].smsHash'),'secret-hash');
  assert.equal(run("calcAccBalance('A')"),balance);
});
test('existing income becomes a deposit or a matched transfer without new cash, including a failed write',async t=>{
  const {run,change}=depositPanel(t);
  run(`ST.tx=[record('receipt',130,{nature:'operating',cat:ST.cats.income[0].id,depositRole:undefined}),
    record('other',130,{tp:'expense',nature:'operating',cat:'e2',accId:'B',depositRole:undefined})];
    DepositReview.open('receipt')`);
  const balances="JSON.stringify(ST.accounts.map(a=>calcAccBalance(a.id)))",before=run(balances);
  await change('deposit');assert.equal(run('depositLiability()'),130);assert.equal(run('totals(ST.tx).i'),0);
  assert.equal(run(balances),before);
  run("DepositReview.open('receipt')");await change('operating',run('ST.cats.income[0].id'));
  assert.equal(run('totals(ST.tx).i'),130);
  run("DepositReview.open('receipt');sv=async()=>{throw Error('disk')}");
  const original=run('JSON.stringify(ST)');
  await change('transfer','other');assert.equal(run('JSON.stringify(ST)'),original);
  run("sv=async()=>{};DepositReview.open('receipt')");await change('transfer','other');
  assert.equal(run('findTransferPair(ST.tx[0])?.id'),'other');
  assert.equal(run('totals(ST.tx).e+totals(ST.tx).i'),0);
  assert.equal(run(balances),before);assert.equal(run('ST.tx.length'),2);
});

function homePortfolio(t){
  const f=fixture(t);
  f.run(`
    ST=def(); ST.schemaVersion=2;
    ST.accounts=[{id:'p',bank:'سرمایه‌گذاری املاک',name:'سبد املاک من',kind:'invest',initBalance:0}];
    ST.wealth={positions:[{id:'p',code:'PROPERTY',band:31}]};
    ST.amlakDep={at:Date.now(),total:0,portfolio:{count:2,covered:2,stale:0,oldest:'2026-12-01',value:9000}};
    SY=1405;SM=8;
  `);
  const el=id=>f.w.document.getElementById(id);
  const rows=()=>f.run('buildHomeTodoRows().join("")');
  return {...f,el,rows};
}
test('24.75 linked property with zero book value shows its estimate and never asks for brokerage entry',t=>{
  const {run,el,rows}=homePortfolio(t);
  const before=run('JSON.stringify(ST)');
  run('rInvest();openNotifPanel()');
  assert.equal(run('Wealth.plan().property.value'),9000);
  assert.doesNotMatch(rows(),/املاک|openVal/);
  assert.doesNotMatch(el('notif-panel-list').innerHTML,/املاک|openVal/);
  assert.match(el('invCard').textContent,/سهم من از املاک\s*۹٬۰۰۰/);
  assert.doesNotMatch(el('invCard').innerHTML,/صرافی|openVal/);
  run("cls('notifpanel');openVal('p')");
  assert.equal(el('valm').classList.contains('on'),false);
  assert.ok(el('w-hold').open);
  assert.equal(run('JSON.stringify(ST)'),before);
});
test('24.75 missing, partial and stale portfolios have one sync action. Boundary days and duplicate mapping fail safely',t=>{
  const {run,rows}=homePortfolio(t);
  run('const validStatus=JSON.stringify(ST.amlakDep)');
  for(const expr of ['ST.amlakDep=null','ST.amlakDep.incomplete=true','ST.amlakDep.at=Date.now()+310000',
      'ST.amlakDep.portfolio=null','ST.amlakDep.portfolio.covered=1',"ST.amlakDep.portfolio.oldest='2026-09-16'"]){
    run('ST.amlakDep=JSON.parse(validStatus);'+expr);
    assert.equal((rows().match(/همگام‌سازی/g)||[]).length,1,expr);
    assert.doesNotMatch(rows(),/openVal/);
    assert.equal(run('Wealth.plan().property.value'),null);
  }
  run("ST.amlakDep=JSON.parse(validStatus);ST.amlakDep.portfolio.oldest='2026-09-17'");
  assert.equal(run('Wealth.plan().property.value'),9000);
  run("ST.accounts.push({...ST.accounts[0],id:'second'});ST.wealth.positions.push({id:'second',code:'PROPERTY'})");
  assert.match(rows(),/چند حساب/);
  assert.doesNotMatch(rows(),/openVal|همگام‌سازی/);
  assert.equal(run('Wealth.plan().property.value'),null);
});
test('24.75 a disconnected sync gives local feedback and a successful retry clears the task, with no ledger writes',async t=>{
  const {run,el}=homePortfolio(t);
  const before=run('JSON.stringify([ST.accounts,ST.tx,ST.valHist])');
  run("ST.amlakDep.incomplete=true;ghOn=()=>false;rTodo();reviewInvestment('sync')");
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.match(el('w-property-status').textContent,/GitHub/);
  assert.equal(el('valm').classList.contains('on'),false);
  assert.match(el('dashTodo').textContent,/همگام‌سازی/);
  run(`let calls=0;ghOn=()=>true;ghSchedule=()=>{};
    Suite.readStatus=async()=>{calls++;const r={at:Date.now(),deposits:0,portfolio:ST.amlakDep.portfolio};
      await acceptPropertyStatus(r);return {at:r.at,status:r}};
    cls('wm');reviewInvestment('sync');`);
  for(let i=0;i<80&&el('w-property-refresh').disabled;i++)await new Promise(r=>setTimeout(r,5));
  assert.equal(run('calls'),1);
  assert.match(el('w-property-status').textContent,/اعمال شد/);
  assert.doesNotMatch(el('dashTodo').textContent,/املاک/);
  assert.equal(run('JSON.stringify([ST.accounts,ST.tx,ST.valHist])'),before);
});
test('24.75 market positions, FX, archived accounts and manual brokers use different actions',t=>{
  const {run,rows}=homePortfolio(t);
  run(`for(const code of ['GOLD','USD','SEKE','BAHAR','HALF','QUARTER','BTC']){
    ST.accounts.push({id:code,bank:code,kind:'invest'});ST.wealth.positions.push({id:code,code,qty:1});
  }
  ST.accounts.push({id:'fx',bank:'ارز',kind:'invest'},{id:'broker',bank:'کارگزاری مفید',kind:'invest'},
    {id:'old',bank:'کارگزاری قدیمی',kind:'invest',archived:true})`);
  assert.equal((rows().match(/بررسی نرخ/g)||[]).length,1);
  assert.equal((rows().match(/openVal/g)||[]).length,1);
  assert.match(rows(),/openVal\('broker'\)/);
  run(`localStorage.setItem('srm-prices-v1',JSON.stringify({manual:{},latest:{},history:Object.fromEntries(
    ST.wealth.positions.map(x=>[x.code,{'2026-12-16':100}]))}))`);
  run("document.dispatchEvent(new Event('visibilitychange'))");assert.doesNotMatch(rows(),/بررسی نرخ/);
  run("ST.valHist={broker:[{d:{y:1405,m:8,d:18},v:1}]}");
  assert.doesNotMatch(rows(),/openVal/);
  run("ST.valHist.broker[0].d.d--");
  assert.match(rows(),/openVal\('broker'\)/);
});
test('24.75 an unassigned property offers setup. A manual draft cannot revalue a subsequently linked account',async t=>{
  const {run,rows,el}=homePortfolio(t);
  run("ST.wealth.positions=[]");
  assert.match(rows(),/انتخاب روش/);
  assert.doesNotMatch(rows(),/openVal/);
  run("openVal('p');ST.wealth.positions=[{id:'p',code:'PROPERTY'}]");
  el('valm-v').value='9000';
  await run('saveVal()');
  assert.match(el('valm-err').textContent,/تغییر/);
  assert.equal(run('ST.tx.length'),0);
  assert.equal(run("valLast('p')"),null);
});

function sectionEditor(t){
  const f=homePortfolio(t),{run,el,w}=f;
  run(`
    ST.accounts.push({id:'g',bank:'طلا',kind:'invest',initBalance:0});
    ST.wealth.positions.push({id:'g',code:'GOLD',qty:2,band:7});
    ST.wealth.monthly=3100;ST.wealth.extension='keep';
  `);
  el('wealth-open').click();
  el('w-plan').open=el('w-hold').open=true;
  const input=(key,v)=>{
    const field=el('w-'+key);field.value=v;
    field.dispatchEvent(new w.Event('input',{bubbles:true}));
    field.dispatchEvent(new w.Event('change',{bubbles:true}));
  };
  const submit=async key=>{
    const button=el('w-'+key).querySelector('[data-act="save-'+key+'"]');
    button.click();await run('saveQueue');
    await new Promise(resolve=>setImmediate(resolve));
    return el('w-'+key+'-status')?.textContent;
  };
  return {...f,input,submit};
}
test('24.75.1 holding and monthly edits are independent on disk and preserve unsaved input',async t=>{
  const {run,el,input,submit}=sectionEditor(t);
  await run('openDB()');
  input('monthly','۹٬۱۰۰');input('qty1','۲٫۷۵');
  assert.match(await submit('hold'),/ذخیره شد/);
  const a=await run("dbGet('state')");
  assert.equal(a.wealth.monthly,3100);assert.equal(a.wealth.positions[1].qty,2.75);
  assert.equal(el('w-monthly').value,'۹٬۱۰۰');assert.equal(el('w-plan').open,true);
  input('qty1','');assert.match(await submit('hold'),/وزن/);
  assert.equal(el('w-qty1').getAttribute('aria-invalid'),'true');
  assert.match(await submit('plan'),/ذخیره شد/);
  const b=await run("dbGet('state')");
  assert.equal(b.wealth.monthly,9100);assert.equal(b.wealth.extension,'keep');
  assert.deepEqual(copy(b.wealth.positions),copy(a.wealth.positions));
  assert.equal(el('w-qty1').value,'');assert.match(el('w-qty1-error').textContent,/وزن/);
  assert.ok(el('w-hold').open&&el('w-band0').disabled);
  assert.equal(b.tx.length,0);
});
test('24.75.1 invalid monthly draft never blocks holdings, zero differs from blank',async t=>{
  const {run,el,input,submit}=sectionEditor(t);
  input('monthly','-2');input('qty1','3');
  assert.match(await submit('plan'),/هزینه/);assert.match(await submit('hold'),/ذخیره شد/);
  assert.equal(run('ST.wealth.monthly'),3100);assert.equal(el('w-monthly').value,'-2');
  input('monthly','۰');await submit('plan');assert.equal(run('ST.wealth.monthly'),0);
  input('monthly','');await submit('plan');assert.equal(run('ST.wealth.monthly'),null);
  input('code1','PROPERTY');assert.match(await submit('hold'),/یک حساب/);
  assert.equal(run('ST.wealth.positions[1].code'),'GOLD');
});
test('24.75.1 storage failure preserves drafts and does not commit or show success',async t=>{
  const {run,el,input,submit}=sectionEditor(t);
  const before=run('JSON.stringify(ST.wealth)');
  input('monthly','7000');input('qty1','30');run("sv=async()=>{throw Error('quota')}");
  assert.match(await submit('hold'),/ذخیره نشد/);
  assert.equal(run('JSON.stringify(ST.wealth)'),before);
  assert.equal(el('w-qty1').value,'30');assert.equal(el('w-monthly').value,'7000');
  await submit('plan');assert.equal(run('JSON.stringify(ST.wealth)'),before);
});
test('24.75.1 stale forms refuse writes and lock during save suppresses success',async t=>{
  const {run,el,input,submit}=sectionEditor(t);
  input('monthly','444');await run('sv()');assert.match(await submit('plan'),/تغییر/);
  assert.equal(run('ST.wealth.monthly'),3100);
  el('wealth-open').click();input('monthly','500');run('sv=async()=>{__appLocked=true}');
  assert.doesNotMatch(await submit('plan'),/ذخیره شد/);
});
test('24.75.1 block correction for linked positions including stale and direct entry, preserve original opening',async t=>{
  const {run,el}=homePortfolio(t);
  run(`
    upsertOpeningTx(ST.accounts[0],550);
    ST.accounts.push({id:'fx',bank:'ارز',kind:'invest'},{id:'gold',bank:'طلا',kind:'invest'},{id:'b',bank:'بانک ملی',kind:'bank'});
    ST.wealth.positions.push({id:'gold',code:'GOLD',qty:2});
    openAccList();
  `);
  const before=run('JSON.stringify(ST.tx)');
  for(const id of ['p','fx','gold']){
    assert.equal(el('acclist').querySelector('[onclick*=openBalanceCorrection][data-id="'+id+'"]'),null);
    run("openBalanceCorrection('"+id+"')");assert.equal(run('balanceCorrection'),null);
  }
  assert.ok(el('acclist').querySelector('[onclick*=openBalanceCorrection][data-id="b"]'));
  run("openAccForm('p')");assert.equal(el('acc-init').disabled,true);
  el('acc-init').value='777';el('acc-name').value='نمونه';await run('saveAcc()');
  assert.equal(run('ST.accounts[0].name'),'نمونه');assert.equal(run('JSON.stringify(ST.tx)'),before);
  run("openAccForm('b')");assert.equal(el('acc-init').disabled,false);
  run("ST.wealth.positions=[];openBalanceCorrection('p');ST.wealth.positions=[{id:'p',code:'PROPERTY'}]");
  el('balancecorrection-amount').value='900';await run('saveBalanceCorrection()');
  assert.match(el('balancecorrection-error').textContent,/املاک/);assert.equal(run('JSON.stringify(ST.tx)'),before);
});
test('24.75.1 failed bank correction rolls back both adjustment and SMS review',async t=>{
  const {run,el}=homePortfolio(t);
  run(`ST.accounts.push({id:'cash',bank:'بانک ملی',kind:'bank',initBalance:0});
    ST.bankBal={cash:{d:{y:1405,m:7,d:1},bal:700}};openBalanceCorrection('cash');sv=async()=>{throw Error('quota')}`);
  const before=run('JSON.stringify([ST.tx,ST.bankBal])');
  el('balancecorrection-amount').value='700';await run('saveBalanceCorrection()');
  assert.match(el('balancecorrection-error').textContent,/ذخیره نشد/);
  assert.equal(run('JSON.stringify([ST.tx,ST.bankBal])'),before);
});

async function mockInbox(t){
  const f=homePortfolio(t);
  const link=await f.run("FxChannel.derive(FxChannel.generate(),'test/mock')");
  await f.run('FxChannel.bind')(link,()=>true);f.w.mockLink=link;
  f.run(`
    ghCfg=()=>({owner:'test',repo:'mock',token:'mock'});
    const item={id:'one',kind:'pay',a:100,date:{y:1405,m:1,d:10},acc:'',bank:'',createdAt:1000};
    const envelope=data=>({type:'file',sha:'a'.repeat(40),encoding:'base64',content:ghB64(JSON.stringify(data))});
    let reads=0,puts=[],file=envelope({items:{}}),privateRepo=true;
    CostLink.request=async()=>({private:privateRepo,full_name:'test/mock'});
    ghFetch=async(path,opt)=>{
      if(!opt?.method){reads++;return file?{ok:true,json:async()=>({...file,content:await FxChannel.seal(mockLink,'inbox',JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(file.content),c=>c.charCodeAt(0)))))})}:{ok:false,status:404};}
      puts.push(JSON.parse(opt.body));return {ok:true,json:async()=>({content:{sha:'c'.repeat(40)}})};
    };
    const write=()=>ghInboxUpdate(d=>{d.items.one=item},'sarafi-inbox.json');
  `);
  return f;
}
test('24.75.1 incompatible, encrypted, missing SHA and unreadable inboxes are never overwritten',async t=>{
  const {run}=await mockInbox(t);
  for(const bad of ['{}','{items:[]}','{items:null}','{items:{},encrypted:true}','{items:{one:{}}}','{items:{x:item}}','{items:{one:{...item,a:-1}}}']){
    await assert.rejects(run('file=envelope('+bad+');write()'),/صندوق/);
  }
  for(const bad of ["{sha:''}","{type:'dir'}","{encoding:'none'}","{content:'???'}","{content:btoa('{')}"]){
    await assert.rejects(run('file={...envelope({items:{}}),...'+bad+'};write()'),/صندوق/);
  }
  assert.equal(run('puts.length'),0);
});
test('24.75.1 private repo is verified before read and again before PUT, including replacement during GET',async t=>{
  const {run}=await mockInbox(t);
  await assert.rejects(run('privateRepo=false;write()'));assert.equal(run('reads'),0);
  await assert.rejects(run('privateRepo=true;const get=ghFetch;ghFetch=async(...args)=>{const r=await get(...args);privateRepo=false;return r};write()'));
  await assert.rejects(run('privateRepo=true;ghFetch=async(...args)=>{const r=await get(...args);stateEpoch++;return r};write()'));
  assert.equal(run('puts.length'),0);
});
test('24.75.1 create only on 404 and preserve concurrent items on conflict',async t=>{
  const {run}=await mockInbox(t);
  assert.ok(await run('file=null;write()'));assert.equal(run('puts[0].sha'),undefined);
  assert.ok(await run(`file=envelope({items:{}});const original=ghFetch;
    ghFetch=async(...args)=>{const r=await original(...args);if(args[1]?.method&&puts.length===2){
      file={...envelope({items:{two:{...item,id:'two'}}}),sha:'b'.repeat(40)};return {ok:false,status:409};}return r};
    write()`));
  assert.equal(run('puts[2].sha'),'b'.repeat(40));
  assert.deepEqual(copy(await run("FxChannel.open(mockLink,'inbox',{...file,content:puts[2].content}).then(x=>Object.keys(x.items))")),['two','one']);
});
test('24.75.1 conflicting transfer id stays queued, identical retry does not duplicate it',async t=>{
  const {run}=await mockInbox(t);
  assert.equal(await run('ST.sarafiOutbox=[item];file=envelope({items:{one:{...item,a:200}}});flushSarafiOutbox()'),0);
  assert.equal(run('ST.sarafiOutbox.length'),1);assert.equal(run('puts.length'),0);
  assert.equal(await run('file=envelope({items:{one:item}});flushSarafiOutbox()'),1);
  assert.equal(run('ST.sarafiOutbox.length'),0);
});
test('24.75.1 status cannot post ledger entries from a public or switched destination',async t=>{
  const {run}=await mockInbox(t);const original=run('JSON.stringify(ST)');
  assert.equal(await run('privateRepo=false;sarafiSync()'),false);
  assert.equal(run('reads'),0);
  assert.equal(await run(`privateRepo=true;const get=ghFetch;
    file=envelope({target:500,at:Date.now()});
    CostLink.request=async(dest,path)=>{
      if(!path)return {private:true,full_name:'test/mock'};
      ghCfg=()=>({owner:'another',repo:'demo',token:'mock'});return file;
    };sarafiSync()`),false);
  assert.equal(run('JSON.stringify(ST)'),original);
});
test('24.75.1 inbox sends only protocol fields and does not acknowledge a changed pending row',async t=>{
  const {run}=await mockInbox(t);
  assert.equal(await run("ST.sarafiOutbox=[{...item,bank:'private',acc:'hidden',note:'local-only',date:{...item.date,private:'skip'}}];flushSarafiOutbox()"),1);
  assert.deepEqual(copy(await run("FxChannel.open(mockLink,'inbox',{...file,content:puts[0].content}).then(x=>x.items.one)")),copy(run('item')));
  assert.equal(await run(`ST.sarafiOutbox=[{...item,id:'next'}];const send=ghFetch;
    ghFetch=async(...args)=>{const r=await send(...args);if(args[1]?.method)ST.sarafiOutbox[0].a++;return r};
    flushSarafiOutbox()`),0);
  assert.equal(run('ST.sarafiOutbox[0].a'),101);
});
test('24.75.1 malformed separator cannot erase the monthly budget',async t=>{
  const {input,submit,run}=sectionEditor(t);
  for(const v of ['٬','۱۲٬۳۴','1 2']){input('monthly',v);assert.match(await submit('plan'),/هزینه/);}
  assert.equal(run('ST.wealth.monthly'),3100);
});
test('24.75.1 SMS mismatch is reviewable but cannot align or change the opening of a linked asset',async t=>{
  const {run,el}=homePortfolio(t);
  run("ST.bankBal={p:{d:{y:1405,m:0,d:3},bal:700,delta:100}};openBalIssues()");
  const panel=el('balm-body');
  assert.ok(panel.querySelector('[data-bank=day]'));
  assert.equal(panel.querySelector('[data-bank=align]'),null);
  assert.match(panel.textContent,/در املاک/);
  const before=run('JSON.stringify(ST)');
  await run("balSyncToBank('p')");await run("balFixOpening('p')");
  assert.equal(run('JSON.stringify(ST)'),before);
});

test('covered assets replace each balance once and disclose omitted accounts without leaking names',async t=>{
 const {run,model,el}=homePortfolio(t);
 run(`ST.accounts.push({id:'aa',bank:'bank',kind:'bank',initBalance:1000},
 {id:'bb',bank:'broker',kind:'invest',initBalance:4000},
 {id:'cc',bank:'secret-gold',kind:'invest',initBalance:600},
 {id:'dd',bank:'secret-fx',kind:'invest',initBalance:500});
 ST.wealth.positions.push({id:'cc',code:'GOLD',qty:2},{id:'dd',code:'USD',qty:5});
 ST.wealth.monthly=300;
 const rates={history:{},manual:{},latest:{}};
 const addRate=(c,v)=>rates.latest[c]={v,at:Date.now(),day:'2026-12-16',source:'manual'};`);
 const snap=()=>Array.from(run('(()=>{const p=Wealth.plan(rates);return [p.bookToday,p.subtotal,p.estimated,p.excluded.length,p.rows[3][6]]})()'));
 assert.deepEqual(snap(),[6100,14000,null,2,700]);
 const data=await model.collect('summary',salt);
 assert.deepEqual(Array.from(data.Valuation[1].slice(8,12)),[14000,'partial',2,6100]);
 assert.equal(data.Audit[1][8],false);assert.equal(data.Audit[1][10],true);
 assert.equal(data.Valuation[1][16],'missing_daily_price');
 assert.doesNotMatch(JSON.stringify(data),/secret-/);
 run('reviewInvestment("hold")');
 assert.equal(el('w-qty1').closest('label').hidden,true);
 assert.match(el('wm-body').textContent,/خارج از جمع/);
 run("addRate('USD',100)");assert.deepEqual(snap(),[6100,14500,null,1,700]);
 run("addRate('GOLD',400)");assert.deepEqual(snap(),[6100,15300,15300,0,700]);
 run("rates.latest.USD.day='2026-12-15'");assert.deepEqual(snap(),[6100,14800,null,1,700]);
 run("ST.tx.push({accId:'aa',tp:'income',a:100,y:1406,m:1,day:1})");
 assert.deepEqual(snap(),[6100,14800,null,1,null]);
 assert.equal(run("Wealth.plan(rates).cash"),1000);
});
test('BTC without USD, unapplied property and unresolved debts stay explicit',t=>{
 const {run}=homePortfolio(t);
 run(`ST.accounts.push({id:'a',kind:'invest',bank:'یورو نقدی',initBalance:22});
 ST.wealth.positions.push({id:'a',code:'BTC',qty:0.1});
 const rates={history:{BTC:{'2026-12-16':100}},manual:{},latest:{}};`);
 assert.equal(run('sarafiAcc(false)'),undefined);
 assert.equal(run('investmentSource(ST.accounts[1])'),'BTC');
 assert.match(run('Wealth.plan(rates).excluded[0].problem'),/دلار/);
 run("rates.history.USD={'2026-12-16':50}");
 assert.equal(run('Wealth.plan(rates).net'),9500);
 run("ST.tx.push({accId:'a',nature:'pendingReceipt',a:2,tp:'income',day:2,m:0,y:1405})");
 assert.equal(run('Wealth.plan(rates).net'),null);
 run('ST.amlakDep.portfolio.count++');
 assert.equal(run('Wealth.plan(rates).subtotal'),500);
 run("ST.accounts.push({id:'legacy',kind:'invest',bank:'ارز'})");
 assert.equal(run('sarafiAcc(true)'),null);
 assert.ok(run('fxNeedsChoice()'));
});

function morePanel(t){
  const f=fixture(t),el=id=>f.w.document.getElementById(id);
  const current=()=>{
    const pages=f.w.document.querySelectorAll('#wm-body > :not([hidden])');
    assert.equal(pages.length,1);
    return pages[0];
  };
  const click=async key=>{
    const b=current().querySelector('[data-act="'+key+'"]');
    assert.ok(b,'Missing action '+key+' on '+current().id);
    b.click();await f.run('saveQueue');await new Promise(r=>setImmediate(r));
  };
  return {...f,el,current,click};
}
test('More: fresh and bank-only books show no irrelevant alerts, services or property defaults',async t=>{
  const {run,el,current,click}=morePanel(t);
  run('ST=def();ST.accounts=[];ensureSavingsAccount()');
  el('wealth-open').click();
  assert.ok(current().querySelector('[data-act="first-account"]'));
  run("cls('wm');ST.accounts.push({id:'b',bank:'bank',kind:'bank',initBalance:123})");
  const before=run('JSON.stringify(ST)');
  el('wealth-open').click();
  assert.match(current().textContent,/۱۲۳/);
  assert.doesNotMatch(current().textContent,/املاک|صرافی|وام|اقساط|بررسی‌های من|دلار/);
  assert.equal(el('wm-back').hidden,true);
  assert.equal(el('w-unit'),null);
  await click('goto-hold');await click('new-account');
  assert.equal(el('acc-bank').value,'سرمایه‌گذاری');
  assert.equal(run("accKind({bank:document.getElementById('acc-bank').value})"),'invest');
  assert.equal(run('JSON.stringify(ST)'),before);
});
test('More: GitHub credentials alone do not indicate a paired service',t=>{
  const {run,el}=morePanel(t);
  run("ghOn=()=>true;CostLink.destination=()=>'example';updateMoreSystemStatuses()");
  for(const name of ['amlak','sarafi'])assert.equal(el('more-'+name+'-status').textContent,'تنظیم‌نشده');
  assert.equal(el('ai-open').closest('details').open,false);
  assert.equal(el('set-theme').closest('details').classList.contains('appearance'),true);
  assert.ok(!el('release').contains(el('lock-status-lbl')));
});
test('More: missing FX rate deep links to the right day, back restores the queue and no journal entry changes',async t=>{
  const {run,el,current,click}=morePanel(t);
  run(`ST=def();ST.accounts=[{id:'bank',bank:'bank',kind:'bank',initBalance:300},
    {id:'inv',bank:'<img onerror=bad>',kind:'invest',initBalance:900}];
    ST.wealth={positions:[{id:'inv',code:'EUR',qty:2,band:31}]}`);
  const before=run('JSON.stringify(ST)');
  el('wealth-open').click();assert.match(current().textContent,/جمع جزئی/);
  assert.equal(run('Wealth.plan().subtotal'),300);
  await click('goto-quality');assert.equal(current().id,'w-quality');
  assert.equal(current().querySelector('img'),null);
  assert.match(current().textContent,/یورو/);
  await click('rate-EUR');
  assert.equal(el('w-asset').value,'EUR');assert.ok(el('w-entry').open);
  assert.equal(el('w-day').value,run('Wealth.plan().day'));
  el('w-price').value='۲۰۰';await click('manual');
  el('wm-back').click();assert.equal(current().id,'w-quality');
  assert.equal(current().querySelector('[data-act="rate-EUR"]'),null);
  el('wm-back').click();assert.equal(current().id,'w-home');
  assert.doesNotMatch(current().textContent,/جمع جزئی|بررسی‌های من/);
  assert.equal(run('Wealth.plan().subtotal'),700);
  assert.equal(run('JSON.stringify(ST)'),before);
});
test('More: unresolved loan and pending receipt are actionable. Unknown principal is not displayed as zero',async t=>{
  const {run,el,current,click}=morePanel(t);
  run("post('pending','income',90,'deposit',{nature:'pendingReceipt'});ST.loans[1].n='demo-simple'");
  const before=run('JSON.stringify(ST)');
  el('wealth-review').click();
  assert.equal(current().id,'w-quality');assert.match(current().textContent,/demo-simple/);
  assert.match(current().textContent,/نوع گردش/);
  assert.ok(current().querySelector('[data-act^="tx-"]'));
  await click('debt-1');assert.ok(el('w-loan1').open);
  assert.equal(current().id,'w-detail');assert.match(current().textContent,/جمع اصل وام‌هاناقص/);
  assert.equal(el('w-principal1').value,'');
  el('wm-back').click();assert.equal(current().id,'w-quality');
  assert.equal(run('JSON.stringify(ST)'),before);
});
test('More: an automatic due reminder alone does not invalidate a draft, intervening saves still block writes',async t=>{
  const {run,el,current,click}=morePanel(t);
  await run("openDB()");
  run("ST.loans[1].schedule[0].m=7;ST.notifLog=[]");
  el('wealth-open').click();await click('goto-plan');
  el('w-monthly').value='900';await run('chkLoansDue()');
  assert.ok(run('ST.notifLog.length>0'));
  await click('save-plan');
  assert.equal(run('ST.wealth?.monthly'),900);
  assert.equal(current().id,'w-plan');
  el('w-monthly').value='1100';
  await run('sv()');await run('ST.notifLog=[];chkLoansDue()');
  await click('save-plan');
  assert.match(el('w-plan-status').textContent,/تغییر/);
  assert.equal(run('ST.wealth.monthly'),900);
});
test('More: failed principal storage leaves the loan and journal untouched and keeps input',async t=>{
  const {run,el,click}=morePanel(t);
  const before=run('JSON.stringify([ST.loans,ST.tx])');
  el('wealth-review').click();await click('debt-1');
  el('w-principal1').value='120';
  run("sv=async()=>{throw Error('quota')}");
  await click('principal-1');
  assert.equal(run('JSON.stringify([ST.loans,ST.tx])'),before);
  assert.equal(el('w-principal1').value,'120');
  assert.equal(el('w-principal1').disabled,false);
  assert.match(el('wm-status').textContent,/ذخیره نشد/);
});
test('More: leaving a typed plan requires confirmation, opening reports on demand keeps the draft',async t=>{
  const {w,el,click,current,run}=morePanel(t);
  el('wealth-open').click();await click('goto-plan');
  el('w-monthly').value='333';
  el('w-monthly').dispatchEvent(new w.Event('input',{bubbles:true}));
  el('wm-back').click();await click('goto-reports');
  assert.ok(el('w-unit'));assert.equal(current().id,'w-reports');
  w.confirm=()=>false;run("dismissModal('wm')");
  assert.ok(el('wm').classList.contains('on'));
  el('wm-back').click();await click('goto-plan');
  assert.equal(el('w-monthly').value,'333');
  w.confirm=()=>true;run("dismissModal('wm')");
  assert.ok(!el('wm').classList.contains('on'));
});
