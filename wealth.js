// Public price cache is separate from the ledger. Quotes never create accounting entries.
const Wealth=(()=>{
  'use strict';
  const base='https://raw.githubusercontent.com/iran-market/iran-market.github.io/main/data/';
  const board='https://raw.githubusercontent.com/ahmadr59-ops/Sarafi-APP/rates/rates.json';
  const extraFx={CNY:'یوان چین',CAD:'دلار کانادا',TRY:'لیر ترکیه',AED:'درهم امارات',GBP:'پوند انگلیس'};
  const symbols={...Object.fromEntries(Object.keys(extraFx).map(c=>[c,c+'_IRR_FREE'])),USD:'USD_IRR_FREE',EUR:'EUR_IRR_FREE',GOLD:'GOLD_18K_IRR',BTC:'BTC_USD',SEKE:'SEKE',BAHAR:'BAHAR',HALF:'HALF',QUARTER:'QUARTER'};
  const names={...extraFx,USD:'دلار آزاد',EUR:'یورو آزاد',GOLD:'گرم طلای ۱۸',BTC:'بیت‌کوین به دلار',SEKE:'سکه امامی',BAHAR:'بهار آزادی · دستی',HALF:'نیم سکه · دستی',QUARTER:'ربع سکه · دستی'};
  const days=[0,1,7,30,31], bands=['فوری','تا فردا','تا یک هفته','تا یک ماه','بیش از ماه / نامعلوم'];
  const key='srm-prices-v1',auto='srm-market-auto',dayMs=86400000;
  const $=id=>document.getElementById(id);
  const pos=x=>Number.isFinite(x)&&x>0&&x<1e14;
  const iso=(y,m,d)=>SarmayeModel.date(y,m,d)[1];
  function nowDay(){const {y,m,d}=todayYMD();return iso(y,m,d);}
  const validDay=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  const tehran=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tehran',year:'numeric',month:'2-digit',day:'2-digit'});
  const validQuote=q=>q&&pos(q.v)&&Number.isSafeInteger(q.at)&&q.at>0&&q.at<=Date.now()+300000&&
    validDay(q.day)&&['tgju','bonbast','alanchand','binance','manual'].includes(q.source);
  function cache(){
    try{
      const data=JSON.parse(localStorage.getItem(key));
      if(data&&data.latest&&data.history&&data.manual)return data;
    }catch{}
    return {latest:{},history:{},manual:{}};
  }
  function save(data){
    localStorage.setItem(key,JSON.stringify(data));
    pricesChanged();
    window.dispatchEvent(new Event('sarmaye-saved'));
  }
  function parseLatest(json){
    const rows=Object.values(json.data.categories).flat(),out={};
    for(const [code,sym] of Object.entries(symbols)){
      if(coin(code))continue;
      const matches=rows.filter(x=>x.symbol===sym);
      const x=matches[0];
      if(matches.length!==1||x.stale!==false||x.quality?.length||x.currency!==(code==='BTC'?'USD':'IRR')||
        x.unit!==(code==='GOLD'?'gram':'unit')||x.unit_size!==1||!pos(x.price))continue;
      const at=Date.parse(x.timestamp);
      if(!Number.isFinite(at)||Date.now()-at>36*3600000)continue;
      const q={v:x.price/(code==='BTC'?1:10),at,day:tehran.format(at),source:x.source};
      const bounds={CNY:[1000,1.5e7],AED:[1000,1.5e7],TRY:[100,1.5e7],GBP:[10000,1.5e7],CAD:[10000,1.5e7],USD:[10000,1e7],EUR:[10000,1.5e7],GOLD:[100000,5e8],BTC:[1000,2e6]}[code];
      if(validQuote(q)&&q.source!=='manual'&&q.v>=bounds[0]&&q.v<=bounds[1])out[code]=q;
    }
    return out;
  }
  // Sarafi 3.1 may carry old values into a newly dated file. Never infer quote time
  // from that file. Require a separate same-day quote, preserving its timestamp.
  function reconcile(market,feed){
    const result={};
    const valid=[1,2].includes(feed?.v)&&Number.isSafeInteger(feed.updatedMs)&&feed.updatedMs<=Date.now()+300000&&
      feed.updatedMs>0&&Date.parse(feed.updatedAt)===Math.floor(feed.updatedMs/1000)*1000;
    for(const [code,q] of Object.entries(market)){
      const ref=valid&&tehran.format(feed.updatedMs)===q.day&&feed.rates?.[code==='GOLD'?'GOLD18':code];
      const v=code==='BTC'?ref?.usd:ref?.toman;
      const direct=ref&&(feed.v===1||freshBoard(feed,ref))&&['TGJU','CoinGecko','Coinbase'].includes(ref.source);
      if(direct&&pos(v)&&Math.abs(v/q.v-1)>0.05)continue;
      const match=!!(direct&&pos(v)&&v===Math.round(q.v));
      result[code]={...q,v:match?v:q.v,board:match};
    }
    const coinQuote=feed?.rates?.SEKE;
    if(valid&&freshBoard(feed,coinQuote)&&coinQuote.source==='TGJU'&&coinQuote.toman>=1e6&&coinQuote.toman<=5e9&&Number.isSafeInteger(coinQuote.toman))
      result.SEKE={v:coinQuote.toman,day:tehran.format(feed.updatedMs),at:feed.updatedMs,source:'tgju',board:true};
    return result;
  }
  function coin(c){return ['SEKE','BAHAR','HALF','QUARTER'].includes(c);}
  function freshBoard(feed,q){return feed.v===2&&q?.stale===false&&q.proxy===false&&q.fetchedMs===feed.updatedMs&&tehran.format(feed.updatedMs)===nowDay();}
  async function current(){
    const [json,feed]=await Promise.all([get('latest.json').catch(()=>({data:{categories:{}}})),get('rates.json').catch(()=>null)]);
    return reconcile(parseLatest(json),feed);
  }
  function parseHistory(code,json){
    if(json.meta?.symbol!==symbols[code]||json.meta.currency!=='IRT'||json.meta.unit!=='toman'||json.meta.interval!=='1d')throw Error('unit');
    const out={},cut=nowDay();
    for(const x of json.data){
      const d=x.t_tehran?.slice(0,10);
      if(validDay(d)&&d<cut&&pos(x.close)&&x.low<=x.close&&x.close<=x.high&&
        !(x.quality||[]).length)out[d]=x.close;
    }
    if(!Object.keys(out).length)throw Error('empty');
    return out;
  }
  async function get(file){
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),18000);
    try{
      const r=await fetch(file==='rates.json'?board:base+file,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:ctrl.signal});
      if(!r.ok||Number(r.headers?.get('content-length'))>3000000)throw Error('http');
      const body=await r.text();if(body.length>3000000)throw Error('large');
      return JSON.parse(body);
    }finally{clearTimeout(timer);}
  }
  let fetching=false,lastAttempt=0;
  async function update(history=false,automatic=false){
    if(__appLocked||stateReplacing)return;
    if(fetching)return marketMessage('دریافت قیمت در حال انجام است.');
    const generation=stateEpoch;
    fetching=true;
    if(!history)lastAttempt=Date.now();
    marketMessage('در حال دریافت قیمت‌های عمومی…');
    try{
      const result=history?await Promise.all(['USD','GOLD'].map(async c=>[c,parseHistory(c,await get('history/'+symbols[c]+'.json'))])):
        await current();
      if(__appLocked||generation!==stateEpoch||stateReplacing||automatic&&!enabled())return;
      const data=cache();let count=0,jumps=0;
      if(history){
        for(const [c,values] of result){
          data.history[c]={...data.history[c],...values};count+=Object.keys(values).length;
        }
      }else{
        for(const [c,q] of Object.entries(result)){
          const old=data.latest[c];
          if(validQuote(old)&&q.at<old.at)continue;
          if(validQuote(old)&&Math.abs(q.v/old.v-1)>0.15){jumps++;continue;}
          if(validQuote(old)&&old.day<q.day&&['USD','GOLD'].includes(c)){
            data.observed??={};data.observed[c]??={};data.observed[c][old.day]=old.v;
          }
          data.latest[c]={...q,received:Date.now()};if(q.day===nowDay())count++;
        }
        if(!Object.keys(result).length)throw Error('no valid quote');
        data.lastReceived=Date.now();
        data.checked=count===5?data.lastReceived:0;
      }
      save(data);
      if($('wm').classList.contains('on')&&session===stateEpoch&&revision===savedRevision)render(editing);
      marketMessage(history?'نرخ‌های معتبر روزانه ذخیره شدند. برآورد با نرخ پیشین در گزارش مشخص است.':
        toFa(count)+' از ۵ نرخ امروز پذیرفته شد. '+(jumps?toFa(jumps)+' تغییر بیش از ۱۵٪ رد شد. پس از بررسی، دستی وارد کنید.':count<5?'زمان، واحد یا جهش نرخ‌های دیگر را بررسی کنید.':''));
    }catch{marketMessage('دریافت یا ذخیره کامل نشد. آخرین نرخ محفوظ است. اتصال را بررسی یا نرخ دستی ثبت کنید.');}
    finally{fetching=false;}
  }
  function enabled(){try{return localStorage.getItem(auto)==='yes';}catch{return false;}}
  function tick(){
    if(document.hidden||!enabled()||navigator.onLine===false||typeof ST==='undefined'||!ST||Date.now()-lastAttempt<900000)return;
    const checked=cache().checked;
    if(!Number.isSafeInteger(checked)||Date.now()-checked>=8*3600000||tehran.format(checked)!==nowDay())update(false,true);
  }
  function quote(data,c){
    const d=nowDay(),m=data.manual[c]?.[d],q=data.latest[c];
    if(validQuote(m)&&m.day===d)return m;
    return validQuote(q)?q:null;
  }
  function daily(data,c,d){
    const manual=data.manual[c]?.[d];if(validQuote(manual)&&manual.day===d)return manual.v;
    const q=data.latest[c];
    if(validQuote(q)&&q.day===d)return q.v;
    const v=data.history[c]?.[d]??data.observed?.[c]?.[d];return pos(v)?v:null;
  }
  function rate(data,c){
    const v=daily(data,c,nowDay());
    if(c!=='BTC')return v;
    const usd=daily(data,'USD',nowDay());return usd&&v?usd*v:null;
  }
  // Missing quotes invalidate just the affected measure. Never apply today's quote retroactively.
  function converted(data){
    const currentDay=nowDay(),byMonth=new Map(),t=todayYMD(),end=t.y*12+t.m;
    for(const r of ST.tx){
      if(!reportRecorded(r))continue;
      const p=r.y*12+r.m;
      if(!byMonth.has(p))byMonth.set(p,[]);
      byMonth.get(p).push(r);
    }
    const result=[];
    for(const [p,rows] of [...byMonth].sort((a,b)=>a[0]-b[0])){
      const m=p%12,y=Math.floor(p/12),ym=y+'-'+String(m+1).padStart(2,'0');
      const last=iso(y,m,p===end?t.d:jMaxDay(m,y)),assets=assetsAt(m,y,true);
      for(const c of ['TOMAN','USD','GOLD']){
        const estimates=new Map();
        function divisor(d,flow=false){
          const exact=c==='TOMAN'?1:daily(data,c,d);
          if(exact||d>=currentDay)return [exact,exact?d:null];
          for(let gap=1;gap<=3;gap++){
            const earlier=new Date(Date.parse(d)-gap*dayMs).toISOString().slice(0,10),v=daily(data,c,earlier);
            if(v){if(flow)estimates.set(d,gap);return [v,earlier];}
          }
          return [null,null];
        }
        const amounts=[0,0,0,0],missing=new Set();
        for(const r of rows){
          const pl=isPnL(r),cash=cashFlowEntry(r,m,y);if(!pl&&!cash)continue;
          const d=iso(y,m,r.day),[price]=divisor(d,true);
          if(!price)missing.add(d);
          function add(i,a){amounts[i]=price&&amounts[i]!=null?amounts[i]+a/price:null;}
          if(pl)add(r.tp==='income'?0:useKey(r)==='current'?1:2,r.a);
          if(cash)add(3,signedAmount(r));
        }
        const [close,used]=divisor(last);
        result.push([ym,c,...amounts,missing.size,last,close,close&&Number.isFinite(assets)?assets/close:null,estimates.size,Math.max(0,...estimates.values()),used]);
      }
    }
    return result;
  }
  function config(id){
    const w=Array.isArray(ST.wealth?.positions)&&ST.wealth.positions.find(p=>p?.id===id);
    return {band:days.includes(w?.band)?w.band:31,code:w?.code==='PROPERTY'||(Object.hasOwn(symbols,w?.code)&&!Object.hasOwn(extraFx,w?.code))?w.code:'',qty:pos(w?.qty)?w.qty:null};
  }
  function linked(a){return fxAccountRef(a);}
  function source(a){
    if(linked(a))return 'FX';
    // An unconfigured dedicated account needs a choice, not a presumed link.
    return config(a.id).code||(a.bank==='سرمایه‌گذاری املاک'&&!valLast(a.id)?'SETUP':'');
  }
  function estimates(accounts){
    const data=cache(),values=new Map(),{later}=balancesThroughToday();
    for(const a of accounts)if(source(a))values.set(a.id,later.has(a.id)?null:valueOf(a,data));
    return values;
  }
  // Do not repeatedly parse the full price history to draw Home and the bell.
  let priceSnapshot;
  function taskPrices(){return priceSnapshot??=cache();}
  function pricesChanged(){
    priceSnapshot=null;
    refreshInvestmentViews();
  }
  function tasks(add){
    const sources=new Set((ST.accounts||[]).filter(a=>!a.archived&&accKind(a)==='invest').map(source));
    if(sources.has('PROPERTY')){
      const p=propertyState(),report=ST.amlakDep;
      if(p.mapped!==1)add('','املاک · چند حساب متصل',"reviewInvestment('hold')",'بررسی');
      else if(!p.ok){
        const reason=!report?'گزارش دریافت نشده':report.incomplete?'گزارش ناقص':
          !report.portfolio?'ارزش دریافت نشده':
          report.portfolio.covered!==report.portfolio.count?'ارزیابی ناقص':
          p.age>90?'ارزیابی قدیمی':'بررسی ارزیابی';
        add('','املاک · '+reason,"reviewInvestment('sync')",'همگام‌سازی');
      }
    }else if(sources.has('SETUP'))add('','املاک · انتخاب روش ارزش‌گذاری',"reviewInvestment('hold')",'تنظیم');
    const codes=[...sources].filter(c=>Object.hasOwn(symbols,c));
    if(codes.length){
      const data=taskPrices();
      if(codes.some(c=>!rate(data,c)))add('','نرخ روز در دسترس نیست',"reviewInvestment('market')",'بررسی نرخ');
    }
  }
  function settlement(a){
    const fx=ST.fxSnapshot;
    if(fx?.account!==a.id||fx.at!==ST.sarafiAt||!Array.isArray(fx.lots)||!Number.isFinite(fx.target)||
       !fx.lots.every(l=>Number.isFinite(l?.base)&&l.base>=0))return null;
    return fx.target-fx.lots.reduce((sum,l)=>sum+l.base,0);
  }
  function propertyState(){
    const a=ST.amlakDep?.portfolio,day=nowDay();
    const mapped=ST.accounts.filter(a=>accKind(a)==='invest'&&!linked(a)&&config(a.id).code==='PROPERTY');
    const age=a&&validDay(a.oldest)?(Date.parse(day)-Date.parse(a.oldest))/dayMs:null;
    const ok=!!(a&&!ST.amlakDep.incomplete&&a.covered===a.count&&a.count>0&&Number.isSafeInteger(a.value)&&a.value>0&&
      age!=null&&age>=0&&age<=90&&Number.isSafeInteger(ST.amlakDep.at)&&ST.amlakDep.at>0&&
      ST.amlakDep.at<=Date.now()+300000&&mapped.length===1);
    return {mapped:mapped.length,ok,value:ok?a.value:null,age,prior:ok&&Date.now()-ST.amlakDep.at>dayMs};
  }
  function audit(){
    const unmatched=[],unknown=[],duplicate=[],seen=new Map(),dueLoans=new Set(),legs=new Map();
    for(const t of ST.tx)if(t.isTransfer){
      if(!legs.has(t.transferId))legs.set(t.transferId,[]);
      legs.get(t.transferId).push(t);
    }
    for(const t of ST.tx){
      if(!reportRecorded(t))continue;
      if(internalLeg(t)&&!findTransferPair(t,legs.get(t.transferId)))unmatched.push(t);
      if(!isPnL(t)||t.isOpening||t.loanId||t.transferFeeFor)continue;
      if(!ST.cats[t.tp]?.some(c=>c.id===t.cat)&&!Object.hasOwn(SYS_CATS,t.cat))unknown.push(t);
      const k=JSON.stringify([t.y,t.m,t.day,t.a,t.accId,t.tp,t.cat]);
      if(seen.has(k))duplicate.push([seen.get(k),t]);else seen.set(k,t);
    }
    for(const l of ST.loans){
      const ids=new Set();
      for(const d of loanDueItems(l)){
        const key=[d.y,d.m,d.day,d.a].join('/');
        if(ids.has(key))dueLoans.add(l.id);
        ids.add(key);
      }
    }
    return {unmatched,unknown,duplicate,dueLoans};
  }
  function valueOf(a,data){
    const b=calcAccBalance(a.id),w=config(a.id),fx=ST.fxSnapshot;
    if(linked(a)){
      if(!fx||fx.account!==a.id||fx.at!==ST.sarafiAt||!Array.isArray(fx.lots)||!fx.lots.length||
        !Number.isFinite(fx.target)||Math.abs(b-fx.target)>=1||sarafiDataInvalid||fxWaiting().length||ST.sarafiOutbox?.length||!Number.isSafeInteger(fx.at)||fx.at>Date.now()+300000||Date.now()-fx.at>dayMs)return null;
      let total=fx.target;
      for(const lot of fx.lots){
        if(lot.qty===0&&lot.base===0)continue;
        const r=rate(data,lot.code);
        if(!(['EUR','USD'].includes(lot.code)||Object.hasOwn(extraFx,lot.code))||!r||!pos(lot.qty)||!Number.isFinite(lot.base))return null;
        total+=lot.qty*r-lot.base;
      }
      return Number.isSafeInteger(Math.round(total))?Math.round(total):null;
    }
    if(w.code==='PROPERTY')return propertyState().value;
    if(coin(w.code)&&!Number.isSafeInteger(w.qty))return null;
    const r=w.code&&rate(data,w.code);
    return r&&w.qty&&Number.isSafeInteger(Math.round(r*w.qty))?Math.round(r*w.qty):null;
  }
  function reason(a,data,property){
    const c=config(a.id),fx=ST.fxSnapshot;
    if(c.code==='PROPERTY'&&!linked(a)){
      const r=ST.amlakDep;
      return property.mapped!==1?'نگاشت تکراری':!r?.portfolio?'گزارش املاک نرسیده':
        r.incomplete||r.portfolio.count!==r.portfolio.covered?'ارزیابی ناقص':
        property.age>90?'ارزیابی بیش از ۹۰ روز':'بررسی گزارش املاک';
    }
    if(linked(a)){
      if(fxWaiting().some(row=>row.t.fxReview))return 'مغایرت پرداخت را در صرافی بررسی کنید';
      if(sarafiDataInvalid||!fx||fx.account!==a.id||fx.at!==ST.sarafiAt||!fx.lots?.length||Date.now()-fx.at>dayMs||fx.at>Date.now()+300000)return 'به‌روزرسانی گزارش صرافی';
      if(fxWaiting().length||ST.sarafiOutbox?.length||Math.abs(calcAccBalance(a.id)-fx.target)>=1)return 'تطبیق انتقال‌های صرافی';
    }else if(!c.code)return 'انتخاب روش ارزش‌گذاری';
    else if(!c.qty||coin(c.code)&&!Number.isSafeInteger(c.qty))return 'اصلاح تعداد یا وزن';
    const missing=missingCodes(a,data);
    return missing.length?'نرخ امروز لازم است · '+missing.map(k=>names[k]).join(' و '):'بررسی مقدار یا منبع';
  }
  function missingCodes(a,data){
    const c=config(a.id);
    const codes=linked(a)?ST.fxSnapshot.lots.filter(l=>l.qty>0).map(l=>l.code):c.code==='BTC'?['BTC','USD']:[c.code];
    return [...new Set(codes)].filter(k=>Object.hasOwn(names,k)&&!daily(data,k,nowDay()));
  }
  function plan(data=cache()){
    const day=nowDay(),buckets=days.map(()=>0),property=propertyState(),now=today();
    const {balances,cash,later,future,unlinked}=balancesThroughToday(now);
    let priced=0,unpriced=0,bookToday=0,sum=0;
    const accounts=ST.accounts.map(a=>{
      const invest=accKind(a)==='invest',book=balances.get(a.id),src=invest?source(a):'';
      const live=src&&!later.has(a.id)?valueOf(a,data):null;
      const used=!src?book:live;
      const problem=used==null?(later.has(a.id)?'ثبت آینده در حساب':reason(a,data,property)):'';
      bookToday+=book;
      if(used!=null)sum+=used;
      if(invest){
        if(live!=null)priced++;else if(!src)unpriced++;
        // Keep negative obligations, never assume an unpriced asset is saleable.
        const adj=linked(a)?settlement(a):0;
        const convertible=used==null?Math.min(0,book):used-Math.max(0,adj||0);
        buckets[days.indexOf(src==='PROPERTY'?31:config(a.id).band)]+=convertible;
      }
      return {a,book,live,used,problem,invest,adjustment:linked(a)?settlement(a):null};
    });
    const adjustment=accounts.find(a=>a.adjustment!=null)?.adjustment??null;
    const dues=ST.loans.filter(l=>l.active!==false).flatMap(l=>loanDueItems(l).filter(s=>s.left>0));
    const missingSchedule=ST.loans.some(l=>l.active!==false&&!loanPlan(l).length);
    const risk=missingSchedule||ST.loans.some(l=>l.active!==false&&((l.historicalUnconfirmed||[]).length||loanInstallments(l.id).some(g=>!loanGroupAllocations(g).length)));
    const budget=ST.wealth?.monthly;
    const rows=days.slice(0,4).map(n=>{
      const due=dues.filter(s=>Date.parse(iso(s.y,s.m,s.day))<=Date.parse(day)+n*dayMs).reduce((a,s)=>a+s.left,0);
      const liquid=buckets.reduce((v,b,i)=>v+(days[i]<=n?b:0),0);
      const living=Number.isSafeInteger(budget)&&budget>=0?Math.ceil(budget*n/30):null;
      return [n,cash,liquid,missingSchedule?null:due,living,future||risk?null:cash-due,future||risk||living==null?null:cash+liquid-due-living];
    });
    const excluded=accounts.filter(x=>x.used==null),incomplete=excluded.length>0;
    const subtotal=accounts.length>excluded.length&&Number.isFinite(sum)&&Math.abs(sum)<=Number.MAX_SAFE_INTEGER?sum:null;
    const status=incomplete?'partial':future||unlinked.length||subtotal==null?'review':priced?'mixed':'book';
    const estimated=status==='mixed'?subtotal:null;
    const pending=ST.tx.some(t=>t.nature==='pendingReceipt');
    const unmatchedLoan=ST.tx.some(t=>t.loanId&&!ST.loans.some(l=>l.id===t.loanId));
    const netIssues=[unmatchedLoan&&'پرداخت بدون وام',(ST.amlakDep?.incomplete||unpostedDeposits().length)&&'بررسی ودیعه',hasUnknownLoanDebt()&&'اصل وام نامعلوم',pending&&'گردش تعیین‌تکلیف‌نشده',
      (depMismatch()||DepositReview.compare().different)&&'تطبیق ودیعه',risk&&'بررسی اقساط'].filter(Boolean);
    const net=estimated!=null&&!netIssues.length?estimated-debtsTotal()-depositLiability():null;
    return {property,incomplete,adjustment,accounts,priced,unpriced,missingSchedule,estimated,future,risk,rows,unlinked,day,
      subtotal,excluded,bookToday,cash,status,net,netIssues};
  }
  function exportTables(){
    const data=cache(),p=plan(data);
    const findings=audit(),a=ST.amlakDep?.portfolio;
    const omissions=new Set();
    for(const x of p.excluded){
      const code=source(x.a);
      if(x.problem.startsWith('ثبت آینده'))omissions.add('future_entry');
      else if(code==='PROPERTY')omissions.add('property_coverage_or_age');
      else if(code==='SETUP')omissions.add('setup_needed');
      else if(x.problem.startsWith('نرخ'))omissions.add('missing_daily_price');
      else if(code==='FX')omissions.add('exchange_status_or_settlement');
      else omissions.add('check_quantity');
    }
    const out={
      Audit:[['unpaired_legs','missing_category_rows','possible_duplicate_rows','loans_with_matching_dues','property_accounts','properties','priced_at_source','oldest_appraisal_g','property_in_estimate','missing_configured_prices','property_in_subtotal'],
        [findings.unmatched.length,findings.unknown.length,findings.duplicate.length,findings.dueLoans.size,p.property.mapped,
          p.property.mapped?a?.count??null:null,p.property.mapped?a?.covered??null:null,p.property.mapped?a?.oldest??null:null,!!(p.property.ok&&p.estimated!=null),p.incomplete,p.subtotal!=null&&p.accounts.some(x=>x.live!=null&&source(x.a)==='PROPERTY')]],
      Liquidity:[['days','book_cash','convertible_investments','scheduled_incl_overdue','living_scenario','cash_less_dues','scenario_balance'],...p.rows],
      Valuation:[['date_g','estimated_assets_including_book_fallback','repriced_accounts','other_investments','review_schedule','deposit_due_unknown','sarafi_non_currency_adjustment','estimated_assets_usd',
        'covered_assets_toman','valuation_status','excluded_accounts','book_through_today','covered_assets_usd','estimated_net_toman','review_net','prices_received_utc','exclusion_reasons'],
        [p.day,p.estimated,p.priced,p.unpriced,p.risk,depositLiability()>0,p.adjustment,p.estimated!=null&&rate(data,'USD')?p.estimated/rate(data,'USD'):null,
          p.subtotal,p.status,p.excluded.length,p.bookToday,p.subtotal!=null&&rate(data,'USD')?p.subtotal/rate(data,'USD'):null,
          p.net,p.netIssues.length>0,Number.isSafeInteger(data.lastReceived)?new Date(data.lastReceived).toISOString():null,[...omissions].join(',')||null]]
    };
    if(Object.keys(data.latest).length||Object.keys(data.manual).length||Object.keys(data.history).length){
      out.Market=[['symbol','value','unit','quoted_utc','source','same_day','matches_sarafi_board','received_utc']];
      for(const c of Object.keys(symbols)){
        const q=quote(data,c);if(q)out.Market.push([c,q.v,c==='BTC'?'USD':'TOMAN',new Date(q.at).toISOString(),q.source,q.day===p.day,q.board===true,Number.isSafeInteger(q.received)?new Date(q.received).toISOString():null]);
      }
      out.Converted=[['month_j','unit','income','current','durable','cash_net','missing_flow_days','valuation_date_g','toman_per_unit','book_assets','estimated_flow_days','max_prior_days','closing_rate_date_g'],...converted(data).filter(r=>r[1]!=='TOMAN')];
    }
    return out;
  }

  const fmt=(n,d=0)=>Number.isFinite(n)?n.toLocaleString('fa-IR',{maximumFractionDigits:d}):'نامعلوم';
  const dateText=at=>Number.isSafeInteger(at)&&at>0?new Date(at).toLocaleString('fa-IR',{timeZone:'Asia/Tehran',dateStyle:'short',timeStyle:'short'}):'دریافت نشده';
  const row=(k,v)=>`<div class="wrow"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
  const btn=(action,text,main=false)=>`<button type="button" class="btn ${main?'btnp':'btns'}" data-act="${action}">${esc(text)}</button>`;
  const link=(action,text)=>`<button type="button" class="wlink" data-act="${action}">${esc(text)} ‹</button>`;
  const options=(set,v)=>Object.entries(set).map(([k,label])=>`<option value="${esc(k)}" ${String(v)===k?'selected':''}>${esc(label)}</option>`).join('');
  const input=(key,label,value='',mode='numeric')=>`<label>${esc(label)}<input inputmode="${mode}" dir="ltr" id="w-${key}" value="${esc(value)}" autocomplete="off"></label>`;
  const block=(id,title,body)=>`<details id="w-${id}"><summary>${esc(title)}</summary>${body}</details>`;
  const message=s=>{
    const node=$('wm-status');node.textContent=s;
    if(s&&$('wm').classList.contains('on'))$('wm').querySelector('.mdl').scrollTop=0;
  };
  // Scheduled price checks must not interrupt an unrelated task.
  const marketMessage=s=>{
    if(!propertyOnly&&page==='market'&&$('wm').classList.contains('on'))message(s);
  };
  let unit='TOMAN',editing=false,session,revision,accountIds=[],issues=[],loanIds=[];
  let checkingProperty=false,propertyNote='',propertyOnly=false;
  function propertyControl(){
    return `<details ${propertyOnly||checkingProperty||propertyNote?'open':''}><summary>بررسی اتصال املاک</summary><div><button type="button" class="btn btns" id="w-property-refresh" data-act="refresh-property" aria-describedby="w-property-status" ${checkingProperty?'disabled':''}>${checkingProperty?'در حال دریافت از املاک…':'بررسی دوباره'}</button>
      <div id="w-property-status" role="status" aria-atomic="true">${esc(propertyNote)}</div></div></details>`;
  }
  function propertySheet(){
    const p=propertyState(),a=ST.amlakDep?.portfolio;
    session=stateEpoch;revision=savedRevision;editing=false;
    $('wm-body').innerHTML=`<div class="wbox">
      ${row('ارزش سهم من',p.ok?fmt(p.value)+' تومان':'در انتظار گزارش معتبر')}
      ${a?row('پوشش ارزیابی',fmt(a.covered)+' از '+fmt(a.count)+' ملک'):''}
      ${ST.amlakDep?.at?row('آخرین گزارش',dateText(ST.amlakDep.at)):''}
      </div>${propertyControl()}${link('property-details','تنظیمات ارزش‌گذاری')}`;
  }
  function propertyResult({error,at,status},previous){
    if(error)return error;
    if(!status)return 'گزارش کامل نیست. در «املاک»، گردش ودیعه‌های قدیمی را بررسی کنید.';
    const a=ST.amlakDep?.portfolio;
    if(ST.amlakDep?.at!==at||ST.amlakDep.incomplete)return 'گزارش با اطلاعات این دستگاه سازگار نیست. اتصال املاک را بررسی کنید.';
    const stamp='گزارش '+dateText(at)+' · ';
    if(status.portfolio===null)return stamp+'ارزش ملک‌ها ارسال نشده است. در املاک «اتصال جمع ارزش سهم به سرمایه» را فعال کنید.';
    if(!a||!status.portfolio)return stamp+'گزارش ارزش معتبر نیست. قیمت، تاریخ و سهم را در املاک بررسی کنید.';
    const p=propertyState();
    if(p.prior)return stamp+'بیش از یک روز گذشته است. ارزش معتبر سهم در برآورد لحاظ شد.';
    if(propertyOnly&&p.ok)return 'ارزش سهم شما در برآورد اعمال شد.';
    const prefix=(at===previous?'گزارش تغییری نکرده است. ':'گزارش دریافت شد. ')+stamp+fmt(a.covered)+' از '+fmt(a.count)+' ملک. ';
    if(!a.count)return prefix+'ملکی در سبد ارزش‌گذاری نیست.';
    if(a.covered!==a.count||p.age==null||p.age<0||p.age>90)return prefix+'تاریخ، قیمت و سهم ملک‌ها را در املاک به‌روز کنید.';
    if(!p.mapped)return prefix+'برای اعمال ارزش، «جمع سهم از املاک» را در یک حساب مخصوص املاک انتخاب و ذخیره کنید.';
    return prefix+(p.ok?'ارزش سهم در برآورد این حساب اعمال شد.':'تنها یک حساب را به جمع سهم وصل کنید.');
  }
  function showPropertyNote(note){
    propertyNote=note;
    const node=$('w-property-status'),button=$('w-property-refresh');
    if(!node||!button)return;
    button.disabled=checkingProperty;
    button.textContent=checkingProperty?'در حال دریافت از املاک…':'بررسی دوباره';
    node.textContent=note;
    if($('w-hold')?.open&&$('wm').classList.contains('on')){
      const rect=button.getBoundingClientRect(),box=$('wm').querySelector('.mdl').getBoundingClientRect();
      if(rect.bottom>=box.top&&rect.top<=box.bottom)node.parentElement.scrollIntoView?.({block:'nearest'});
    }
  }
  async function refreshProperty(){
    if(checkingProperty)return;
    if(editing)return showPropertyNote('ابتدا تغییرات فرم را ذخیره کنید یا این صفحه را ببندید و دوباره باز کنید.');
    const epoch=stateEpoch,previous=ST.amlakDep?.at;
    checkingProperty=true;
    let note='دریافت تأیید نشد. اتصال سبد و اینترنت را بررسی و دوباره تلاش کنید.';
    try{
      showPropertyNote('در حال بررسی آخرین گزارش سبد…');
      const result=await Suite.readStatus();
      if(epoch!==stateEpoch||__appLocked||stateReplacing)return;
      note=propertyResult(result,previous);
      if(!result.error&&$('wm').classList.contains('on'))render(editing);
    }finally{
      checkingProperty=false;
      if(epoch===stateEpoch&&!__appLocked&&!stateReplacing)showPropertyNote(note);
    }
  }
  let savingSection=false,defaults=new Map(),panelWrite=0;
  function noticeSaved(before,rev){
    if(!$('wm').classList.contains('on')||session!==stateEpoch||__appLocked||stateReplacing||savingSection||
       revision!==rev||ledgerWrite!==before+1||(panelWrite!==before&&panelWrite!==ledgerWrite))return;
    panelWrite=ledgerWrite;revision=savedRevision;
  }
  function draftsExcept(committed){
    const drafts=[];
    for(const field of $('wm-body').querySelectorAll('input:not([type=checkbox]),select')){
      if(!field.id||field.id==='w-unit'||field.closest('#wm-body > details')?.id===committed||field.value===defaults.get(field.id))continue;
      drafts.push([field.id,field.value,field.getAttribute('aria-invalid')==='true'?field.nextElementSibling?.textContent:'']);
    }
    return drafts;
  }
  function fieldIssue(field,text){
    if(field.id)$(field.id+'-error')?.remove();
    field.removeAttribute('aria-invalid');field.removeAttribute('aria-errormessage');
    if(!text)return;
    const hint=document.createElement('small');hint.id=field.id+'-error';hint.className='warn';
    hint.textContent=text;field.after(hint);
    field.setAttribute('aria-invalid','true');field.setAttribute('aria-errormessage',hint.id);
  }
  const localDay=d=>validDay(d)?new Date(d+'T12:00:00Z').toLocaleDateString('fa-IR',{timeZone:'Asia/Tehran'}):'—';
  function positionFields(select){
    const n=select.id.slice(6),property=select.value==='PROPERTY',qty=$('w-qty'+n);
    qty.disabled=qty.closest('label').hidden=property||!select.value;
    $('w-band'+n).disabled=property;
    if(property)$('w-band'+n).value='31';
    const manual=$('w-manual'+n);
    if(manual)manual.hidden=!!select.value;
  }
  // One visible page per task. Keep the other fields mounted while navigating.
  const views={home:'ثروت و نقدینگی',quality:'بررسی‌های من',detail:'جزئیات محاسبه',hold:'ارزش‌گذاری',plan:'برنامهٔ نقدینگی',market:'نرخ‌های بازار',reports:'روند ماهانه'};
  const go=(id,title,hint='',style='')=>`<button type="button" class="wgo ${style}" data-act="goto-${id}"><span>${esc(title)}${hint?`<small>${esc(hint)}</small>`:''}</span></button>`;
  let page='home',trail=[];
  function reportMarkup(data){
    const digits=unit==='TOMAN'?0:unit==='USD'?2:5;
    const rows=converted(data).filter(r=>r[1]===unit).reverse();
    return `<p>گردش با نرخ روز ثبت و دارایی دفتری با نرخ آخر دوره. در گذشته، نزدیک‌ترین نرخ قبلی تا سه روز با علامت برآورد به کار می‌رود. ماه جاری تا امروز است. ماه بدون ثبت و نرخ نامعلوم بازسازی نمی‌شوند.</p>
      <select aria-label="واحد گزارش" id="w-unit">${options({TOMAN:'تومان',USD:'دلار',GOLD:'گرم طلای ۱۸'},unit)}</select>
      ${rows.map(([ym,,inc,cur,dur,net,miss,last,,assets,est,gap,used])=>`<div class="wbox"><strong>${toFa(ym)}</strong>
        ${row('درآمد',fmt(inc,digits))}${row('جاری',fmt(cur,digits))}${row('بادوام',fmt(dur,digits))}
        ${row('خالص گردش',fmt(net,digits))}${row('دارایی پایان دوره',fmt(assets,digits))}
        ${est?`<small class="warn">${fmt(est)} روز برآوردی · فاصله تا ${fmt(gap)} روز</small>`:''}
        ${used&&used!==last?`<small class="warn">نرخ پایان دوره از ${esc(used)}</small>`:''}
        ${miss?`<small class="warn">${fmt(miss)} روز گردش بدون نرخ</small>`:''}</div>`).join('')||'هنوز تراکنشی نیست.'}`;
  }
  function displayPage(){
    const reports=$('w-reports');
    if(page==='reports'&&!reports.querySelector('#w-unit')){
      try{reports.insertAdjacentHTML('beforeend',reportMarkup(cache()));}
      catch{message('گزارش ماهانه آماده نشد. تاریخ ثبت‌ها و نرخ‌ها را بررسی کنید.');}
    }
    $('wm-title').textContent=views[page];
    $('wm-back').hidden=!trail.length;
    for(const key of Object.keys(views)){
      const el=$('w-'+key);
      el.hidden=key!==page;
      if(key===page&&key!=='home')el.open=true;
    }
  }
  function visit(key,anchor){
    if(!Object.hasOwn(views,key)||propertyOnly)return;
    const mdl=$('wm').querySelector('.mdl');
    if(page!==key)trail.push({page,top:mdl.scrollTop,focus:document.activeElement?.dataset?.act});
    page=key;message('');displayPage();mdl.scrollTop=0;
    const el=$(anchor)||$('wm-title');
    if(anchor){
      const parent=el.closest('details');if(parent)parent.open=true;
      el.scrollIntoView?.({block:'center'});
    }
    el.focus({preventScroll:true});
  }
  $('wm-back').onclick=()=>{
    if(savingSection||propertyOnly||!trail.length)return;
    const prev=trail.pop();page=prev.page;message('');displayPage();
    $('wm').querySelector('.mdl').scrollTop=prev.top;
    const action=[...$('w-'+page).querySelectorAll('[data-act]')].find(b=>b.dataset.act===prev.focus);
    (action||$('wm-title')).focus({preventScroll:true});
  };

  // A review is an explanation and a route to the original record, never a posting.
  function reviewPages(p,debt,data){
    issues=[];loanIds=ST.loans.map(l=>l.id);
    const checks=[],findings=audit(),match=DepositReview.compare();
    const card=(title,reason,controls)=>`<div class="wbox"><h3>${esc(title)}</h3><p>${esc(reason)}</p>${controls}</div>`;
    const txLink=t=>link('tx-'+(issues.push(t.id)-1),fmtDate(t.day,t.m,t.y)+' · '+fmt(t.a)+' تومان');
    const txList=list=>list.map(txLink).join('<br>');
    for(const x of p.excluded){
      const i=accountIds.indexOf(x.a.id);
      const c=source(x.a);
      const missing=x.problem.startsWith('نرخ امروز')?missingCodes(x.a,data):[];
      const action=missing.length?missing.map(k=>link('rate-'+k,'نرخ '+names[k])).join('<br>'):
        x.problem==='ثبت آینده در حساب'?txList(ST.tx.filter(t=>t.accId===x.a.id&&!reportRecorded(t))):
        linked(x.a)?link('sarafi','بررسی صرافی'):c==='PROPERTY'&&p.property.mapped===1?link('property-report','بررسی گزارش املاک'):link('position-'+i,'تنظیم ارزش حساب');
      checks.push(card(getAccName(x.a.id),'خارج از جمع دارایی‌ها · '+x.problem,action));
    }
    const loans=ST.loans.map((l,i)=>{
      const dues=loanDueItems(l),left=dues.reduce((s,x)=>s+x.left,0),simple=isSimpleLoan(l),active=l.active!==false;
      const missing=loanInstallments(l.id).filter(g=>!loanGroupAllocations(g).length).length;
      const historical=(l.historicalUnconfirmed||[]).length;
      const principal=simple?confirmedPrincipal(l)?.value:l.remaining;
      const reasons=[];
      if(active&&!loanPlan(l).length)reasons.push('برنامهٔ اقساط ناقص است.');
      if(active&&missing)reasons.push(fmt(missing)+' پرداخت به قسطی وصل نشده است.');
      if(active&&historical)reasons.push('سابقهٔ پرداخت به تأیید نیاز دارد.');
      if(principal==null&&(simple?(dues.some(d=>d.left>0)||historical):active))reasons.push('ماندهٔ اصل نامعلوم است. خالص دارایی قابل محاسبه نیست.');
      if(findings.dueLoans.has(l.id))reasons.push('دو سررسید هم‌تاریخ و هم‌مبلغ وجود دارد.');
      if(reasons.length)checks.push(card(l.n||'وام',reasons.join(' '),
        (missing||historical?link('loan-'+i,'تطبیق پرداخت‌ها')+'　':'')+link('debt-'+i,'جزئیات وام')));
      return `<details id="w-loan${i}"><summary>${esc(l.n||'وام')}${active?'':' · غیرفعال'}</summary>
        ${row('ماندهٔ اصل',fmt(principal))}${row('جمع اقساط باقی‌مانده',dues.length?fmt(left):'برنامه ثبت نشده')}
        ${missing?row('پرداخت بدون تخصیص',fmt(missing)):''}
        ${link('loan-'+i,'پرداخت‌ها')}　${link('schedule-'+i,'برنامهٔ اقساط')}
        ${simple&&active?`<p>ماندهٔ اصل طبق بانک، بدون سود آینده. تغییر برنامه یا پرداخت به تأیید دوباره نیاز دارد. برای لغو، مقدار را پاک کنید.</p>
          ${l.bankPrincipal?row('تأیید قبلی',dateText(l.bankPrincipal.at)):''}
          ${input('principal'+i,'ماندهٔ اصل · تومان',principal??'')+btn('principal-'+i,'تأیید ماندهٔ اصل')}`:''}</details>`;
    }).join('');
    const pending=ST.tx.filter(t=>t.nature==='pendingReceipt');
    if(pending.length)checks.push(card('نوع گردش مشخص نیست','تا تعیین نوع این '+fmt(pending.length)+' گردش، بدهی و درآمد قطعی نیست.',txList(pending)));
    const depositIssue=ST.amlakDep?.incomplete||depMismatch()||match.different||unpostedDeposits().length||match.unassigned&&match.available;
    if(depositIssue)
      checks.push(card('ودیعه‌ها',ST.amlakDep?.incomplete?'گزارش املاک ناقص است.':unpostedDeposits().length?'دریافت ثبت‌نشده در قرارداد وجود دارد.':'مبلغ یا ارتباط ودیعه با ملک را تطبیق دهید.',
        link('deposits','تطبیق ودیعه‌ها')+(ST.amlakDep?.incomplete?link('amlak','بررسی اتصال املاک'):'')));
    const orphan=ST.tx.filter(t=>t.loanId&&!loanIds.includes(t.loanId));
    if(orphan.length)checks.push(card('پرداخت بدون وام','وام مرتبط با این ثبت‌ها پیدا نشد.',txList(orphan)));
    if(p.unlinked.length)checks.push(card('گردش بدون حساب','این گردش‌ها در ماندهٔ حساب‌ها محاسبه نشده‌اند.',txList(p.unlinked)));
    if(findings.unmatched.length)checks.push(card('انتقال ناقص','حساب مقابل را بررسی کنید.',txList(findings.unmatched)));
    if(findings.unknown.length)checks.push(card('دستهٔ نامشخص','دسته‌بندی این تراکنش‌ها را بررسی کنید.',txList(findings.unknown)));
    const future=ST.tx.filter(t=>!reportRecorded(t)&&!p.excluded.some(x=>x.a.id===t.accId));
    if(future.length)checks.push(card('ثبت‌های آینده','در ماندهٔ امروز لحاظ نشده‌اند. تاریخ را فقط اگر اشتباه است اصلاح کنید.',txList(future)));
    const extra=findings.duplicate.length?`<details id="w-similar"><summary>شباهت تراکنش‌ها · ${fmt(findings.duplicate.length)} جفت</summary>
      <p>هم‌مبلغ بودن دلیل حذف نیست. هر دو ثبت را بررسی کنید.</p>
      ${findings.duplicate.map(([a,b])=>'<div class="wentry">'+txLink(a)+' / '+txLink(b)+'</div>').join('')}</details>`:'';
    const count=checks.length;
    const quality=block('quality',views.quality,(checks.join('')||'<p>موردی برای پیگیری در محاسبات پیدا نشد.</p>')+extra+
      (debt||match.pending||match.unassigned||ST.amlakDep?link('deposits','تطبیق ودیعه‌ها'):'')+go('detail','جزئیات محاسبه'));
    const accounts=p.accounts.map(x=>`<div class="wentry">${row(getAccName(x.a.id)+(x.a.archived?' · بایگانی':''),x.used==null?'خارج از جمع':fmt(x.used))}
      <small>${esc(x.problem||(x.live==null?'ماندهٔ دفتر':(source(x.a)==='PROPERTY'?'گزارش املاک':linked(x.a)?'گزارش صرافی و نرخ روز':'نرخ روز')+' · به جای '+fmt(x.book)+' دفتر'))}</small></div>`).join('');
    const synced=[['amlak','املاک',ST.amlakDep?.at],['sarafi','صرافی',ST.sarafiAt]].map(([key,label,at])=>{
      const queue=ST[key+'Outbox']?.length;
      return at||queue||ST.bridgeErrors?.[key]?row('آخرین گزارش '+label,dateText(at))+(queue?row('در صف ارسال',fmt(queue)):'')+link(key,'وضعیت اتصال '+label):'';
    }).join('');
    const usd=rate(data,'USD');
    const principalTotal=hasUnknownLoanDebt()?row('جمع اصل وام‌ها','ناقص')+(loansDebt()?row('فقط بخش معلوم',fmt(loansDebt())):''):row('جمع اصل وام‌های فعال',fmt(loansDebt()));
    const detail=block('detail',views.detail,`<p>تومان · ${esc(localDay(p.day))} · هر حساب یک بار در جمع می‌آید.</p>
      ${row('دفتر تا امروز',fmt(p.bookToday))}${p.future?row('دفتر با ثبت‌های آینده',fmt(assetsTotal())):''}
      ${row(p.incomplete?'جمع جزئی دارایی‌ها':'جمع دارایی‌ها تا امروز',fmt(p.subtotal))}
      ${usd&&p.subtotal!=null?row(p.incomplete?'دلار · فقط جمع جزئی':'معادل دارایی به دلار',fmt(p.subtotal/usd,2)):''}
      ${p.unpriced?row('سرمایه‌گذاری با ماندهٔ دفتر',fmt(p.unpriced)):''}
      ${accounts?'<div class="wbox">'+accounts+'</div>':''}
      ${loans?`<div class="wbox"><h3>وام‌ها</h3>${principalTotal}<p>مجموع اقساط می‌تواند شامل سود باشد.</p>${loans}</div>`:''}
      ${debt||ST.amlakDep?row('ودیعه در سرمایه',fmt(debt))+(ST.amlakDep?row('ودیعه در املاک',fmt(ST.amlakDep.total)):'')+link('deposits','تطبیق ودیعه‌ها'):''}
      ${p.net!=null?row('خالص پس از کسر اصل وام و ودیعه',fmt(p.net)):p.netIssues.length||p.incomplete?'<p>تا تکمیل دارایی و بدهی، خالص برآورد نمی‌شود.</p>':''}
      ${p.adjustment?row('تعدیل تسویهٔ صرافی',fmt(p.adjustment))+'<p>تسویه‌ها و مبالغ در راه بر ارزش حساب اثر دارند. تعدیل مثبت در وجه قابل فروش لحاظ نمی‌شود.</p>':''}
      ${synced?'<details id="w-synced"><summary>گزارش‌های دریافتی</summary>'+synced+'</details>':''}`);
    return {quality,detail,count};
  }
  function render(preserve=false,committed=''){
    if(__appLocked||stateReplacing)return;
    $('wm-title').textContent=propertyOnly?'همگام‌سازی املاک':'ثروت و نقدینگی';
    if(propertyOnly)return propertySheet();
    if(preserve&&!committed&&savingSection)return;
    const focused=$('wm-body').contains(document.activeElement)?document.activeElement.id:'';
    const drafts=preserve?draftsExcept(committed):[];
    const previousIds=accountIds.slice(),previousLoans=loanIds.slice();
    const opened=[...$('wm-body').querySelectorAll('details[open]')].map(e=>e.id);
    const data=cache(),p=plan(data),w=ST.wealth||{},debt=depositLiability();
    const dues=p.rows[3][3];
    session=stateEpoch;revision=savedRevision;panelWrite=ledgerWrite;editing=false;
    accountIds=p.accounts.filter(x=>x.invest).map(x=>x.a.id);
    const {quality,detail,count}=reviewPages(p,debt,data);
    const covered=p.accounts.length-p.excluded.length;
    const title={partial:'جمع جزئی دارایی‌ها',mixed:'برآورد دارایی‌ها',book:'دارایی به ارزش دفتر',review:'جمع حساب‌ها · نیازمند بررسی'}[p.status];
    const scope=p.incomplete?fmt(covered)+' از '+fmt(p.accounts.length)+' حساب · '+fmt(p.excluded.length)+' خارج از جمع':
      p.unlinked.length?'گردش بدون حساب لحاظ نشده است':p.future?'بدون ثبت‌های آینده':p.priced&&p.unpriced?'نرخ روز و ماندهٔ دفتری':'';
    const loans=ST.loans.some(l=>l.active!==false);
    const started=p.accounts.some(x=>x.a.id!==SAVINGS_ACC_ID||x.book)||p.accounts.length>0&&(ST.tx.length||loans||debt);
    const summary=`<section id="w-home">
      ${!started?'<div class="wbox"><h3>اولین حساب را اضافه کنید</h3><p>موجودی و دارایی‌ها از حساب‌های شما محاسبه می‌شوند.</p>'+btn('first-account','افزودن حساب',true)+'</div>':
      `<section class="wsum"><div class="whead"><b>${title}</b><span>${esc(localDay(p.day))}</span></div>
        <strong>${p.subtotal==null?'قابل محاسبه نیست':fmt(p.subtotal)+' <small>تومان</small>'}</strong>
        ${p.property.prior?'<small>املاک · بر پایهٔ گزارش '+dateText(ST.amlakDep.at)+'</small>':''}
        ${scope?'<small>'+scope+'</small>':''}
        ${p.net!=null&&(loans||debt)?row('خالص پس از بدهی',fmt(p.net)):''}
        ${p.accounts.some(x=>x.invest)?row('نقد و بانک',fmt(p.cash)):''}
        ${loans?row('اقساط تا ۳۰ روز با معوق',p.future||p.risk?'نیاز به بررسی':fmt(dues)):''}
        ${link('goto-detail','جزئیات محاسبه')}
      </section>`}
      ${count?go('quality','بررسی‌های من · '+fmt(count)+' مورد',p.incomplete?'کدام حساب‌ها در جمع نیامده‌اند؟':p.netIssues.length?'دلیل نامشخص بودن خالص دارایی':'','wcheck'):''}
      <div class="wmenu">
        ${started?go('plan','برنامهٔ نقدینگی','بررسی توان پرداخت تا ۳۰ روز'):''}
        ${go('hold','ارزش‌گذاری سرمایه‌گذاری‌ها')}
        ${go('market','نرخ‌های بازار')}
        ${ST.tx.length?go('reports','روند ماهانهٔ دارایی و مخارج'):''}
      </div></section>`;
    const shown=Object.keys(symbols).filter(c=>!Object.hasOwn(extraFx,c)||ST.fxSnapshot?.lots?.some(l=>l.code===c));
    const priceList=shown.map(c=>{
      const q=quote(data,c);
      return row(names[c],q?fmt(q.v,2):'—')+(q?`<small class="${q.day===p.day?'':'warn'}">${q.day!==p.day?'قدیمی · ':''}${q.source==='manual'?'دستی':esc(q.source)}${q.board===true?' · مطابق صرافی':''} · ${c==='SEKE'?'ثبت تابلو':'زمان نرخ'} ${dateText(q.at)}${q.received?' · دریافت '+dateText(q.received):''}</small>`:'');
    }).join('');
    const market=block('market',views.market,`<p>تومان، به‌جز بیت‌کوین به دلار · زمان تهران. نرخ قدیمی در برآورد امروز استفاده نمی‌شود.</p>
      ${btn('fetch','دریافت نرخ‌های روز',true)}
      <label><input id="w-auto" type="checkbox" ${enabled()?'checked':''}> دریافت خودکار هنگام باز بودن برنامه</label>
      <p>هر ۸ ساعت و برای نرخ ناقص هر ۱۵ دقیقه. درخواست قیمت عمومی به GitHub می‌رود و میزبان نشانی اینترنتی دستگاه را می‌بیند.</p>
      <details id="w-entry"><summary>ثبت نرخ دستی</summary><p>برای همان تاریخ اولویت دارد. برای حذف نرخ دستی، مقدار را پاک و ذخیره کنید.</p>
      <select aria-label="نماد" id="w-asset">${options(Object.fromEntries(shown.map(c=>[c,names[c]])),'USD')}</select>
      <label>روز میلادی<input id="w-day" type="date" value="${p.day}" max="${p.day}"></label>
      ${input('price','تومان برای هر واحد، برای بیت‌کوین دلار','','decimal')}${btn('manual','ذخیرهٔ نرخ دستی')}</details>
      ${priceList}
      <details id="w-history"><summary>منابع و آرشیو نرخ‌ها</summary><p>تابلوی صرافی و Iran Market. تطبیق صرافی فقط نشانهٔ برابری دو قیمت است. برای امامی، زمان دریافت از تابلوی صرافی مبناست. برای نوسان بیش از ۱۵٪، نرخ را بررسی و دستی وارد کنید.</p>
      ${btn('history','دریافت آرشیو دلار و طلا')}
      <small>حدود ۲٫۴ مگابایت پیش از فشرده‌سازی. آخرین روز آرشیو دلار و طلا به ترتیب ${['USD','GOLD'].map(c=>esc(Object.keys(data.history[c]||{}).sort().at(-1)||'—')).join(' و ')}.</small></details>`);
    const reports=block('reports',views.reports,'');
    const forms=p.accounts.filter(x=>x.invest).map(({a,used,problem,book},i)=>{
      const c=config(a.id),last=valLast(a.id);
      return `<details id="w-invest${i}"><summary>${esc(getAccName(a.id))}${a.archived?' · بایگانی':''}<small>${problem?'خارج از جمع · '+esc(problem):(source(a)?'برآورد':'دفتر')+' · '+fmt(used)+' تومان'}</small></summary>
        ${row('دفتر تا امروز',fmt(book))}${problem?row('خارج از جمع',problem):source(a)?row('جایگزین دفتر در جمع',fmt(used)):row('مبنای جمع','ماندهٔ دفتر')}
        ${problem&&linked(a)?link('sarafi','بررسی صرافی'):''}
        ${linked(a)?'<p>مقدار ارز و تعدیلات از صرافی می‌آید. وضعیت باید حداکثر یک روز قبل و بدون انتقال معلق باشد.</p>':
        `<div class="wfields"><label>واحد دارایی<select id="w-code${i}">${options({'':'ارزش دفتر',USD:'دلار',EUR:'یورو',GOLD:'گرم طلای ۱۸',BTC:'بیت‌کوین',SEKE:'سکه امامی',BAHAR:'بهار آزادی',HALF:'نیم سکه',QUARTER:'ربع سکه',PROPERTY:'جمع سهم از املاک'},c.code)}</select></label>
         ${input('qty'+i,'تعداد یا وزن',c.qty??'','decimal')}</div>
         <div id="w-manual${i}">${last?.d?row('آخرین ثبت دستی · '+fmtDate(last.d.d,last.d.m,last.d.y),fmt(last.v)):row('آخرین ثبت دستی','ندارد')}${!a.archived&&(!c.code||source(a)==='SETUP')?link('value-'+i,'ثبت دستی ارزش کل حساب'):''}</div>`}
        <label>زمان نقد شدن<select id="w-band${i}">${options(Object.fromEntries(days.map((k,i)=>[k,bands[i]])),c.band)}</select></label></details>`;
    }).join('');
    const prop=ST.amlakDep?.portfolio;
    const holdings=block('hold',views.hold,`
      ${link('new-account','افزودن حساب سرمایه‌گذاری')}
      ${forms?'<div class="wbox">'+forms+'</div>'+btn('save-hold','ذخیرهٔ مشخصات',true)+'<div id="w-hold-status" role="status"></div>':'<p>هنوز حساب سرمایه‌گذاری ندارید.</p>'}
      <details id="w-guide"><summary>راهنمای ارزش‌گذاری</summary><p>مقدار کل هر حساب تک‌دارایی را پس از خرید و فروش اصلاح کنید. ارزش تخمینی جایگزین مبلغ همان حساب در برآورد می‌شود. ذخیرهٔ مشخصات سندی ثبت نمی‌کند. برای بورس، «ارزش دفتر» و ارزش کل سبد همان کارگزاری را انتخاب کنید. طلای ۱۸ را با وزن خالص و هر نوع سکه را در حساب جدا وارد کنید.</p>
      <p>«جمع سهم از املاک» را فقط به یک حساب سرمایه‌گذاری مخصوص کل املاک وصل کنید. مقدار از املاک می‌آید. اگر ملک‌ها در حساب دیگری هم هستند، ابتدا هم‌پوشانی را رفع کنید. ارزیابی کامل تا ۹۰ روز معتبر است. تاریخ گزارش جداگانه نمایش داده می‌شود.</p>
      </details>
      <details id="w-property"><summary>گزارش ارزش املاک</summary>
      ${row('پوشش در آخرین گزارش املاک',prop?fmt(prop.covered)+' از '+fmt(prop.count):'دریافت نشده')}
      ${row('قدیمی‌ترین تاریخ معتبر در گزارش',localDay(prop?.oldest))}
      ${prop?.covered>0&&prop.covered<prop.count?row('جمع ناقص سهم‌های ارزیابی‌شده · خارج از ارزش کل',fmt(prop.value)):''}
      ${prop?.covered>0&&prop.covered===prop.count?row('جمع سهم در گزارش املاک · تومان',fmt(prop.value)):''}
      ${prop?row('اعتبار گزارش برای حساب',p.property.ok?'پذیرفته شد · '+dateText(ST.amlakDep.at):prop.covered!==prop.count||!prop.count?'پوشش ناقص':!p.property.mapped?'حساب تعیین نشده':'نیاز به بررسی'):''}
      ${prop?row('سهم املاک در دارایی‌ها',p.accounts.some(x=>source(x.a)==='PROPERTY'&&x.live!=null)?fmt(p.property.value):'لحاظ نشده'):''}
      ${propertyControl()}</details>`);
    const scenario=block('plan',views.plan,`
      ${p.risk||p.future?'<p class="warn">ماندهٔ سناریو به دلیل '+(p.risk?'نقص برنامه یا سابقهٔ وام':'وجود ثبت آینده')+' محاسبه نمی‌شود.</p>'+link('goto-quality','بررسی‌های من'):''}
      ${p.incomplete?'<p>ارزش مثبت حساب‌های خارج از جمع، قابل فروش فرض نشده است.</p>':''}
      ${row('نقد و بانک امروز · تومان',fmt(p.cash))}
      ${p.unlinked.length?'<p class="warn">گردش بدون حساب در وجه نقد لحاظ نشده است. سناریو را پس از تطبیق دوباره بررسی کنید.</p>':''}<p>سناریوی بدون درآمد تازه، با خرج یکنواخت و فروش دارایی انتخابی به ارزش نمایش‌داده‌شده، بدون هزینهٔ فروش. بازپرداخت ودیعه و خرج‌های پیش‌بینی‌نشده لحاظ نشده‌اند.</p>
      ${debt>0?row('ودیعهٔ قابل استرداد',fmt(debt)):''}
      ${input('monthly','هزینهٔ ۳۰ روز بدون اقساط · تومان',Number.isSafeInteger(w.monthly)?w.monthly:'')}
      ${btn('save-plan','محاسبه و ذخیره',true)}<div id="w-plan-status" role="status"></div>
      ${p.rows.map(([n,,avail,due,spend,less,rest],i)=>`<details id="w-scenario${i}" ${i===3?'open':''}><summary>${bands[i]}${rest!=null?' · '+(rest<0?'کسری ':'مانده ')+fmt(Math.abs(rest)):''}</summary>
        ${row('اقساط تجمعی'+(p.risk?' · موقت':''),fmt(due))}${row('وجه نقد پس از اقساط',fmt(less))}
        ${row('قابل فروش تا این تاریخ',fmt(avail))}${row('هزینهٔ سناریو',fmt(spend))}
        ${row(rest<0?'کسری احتمالی':'ماندهٔ سناریو',fmt(rest==null?null:Math.abs(rest)))}
        ${debt>0&&rest!=null?row(rest<debt?'کسری در صورت استرداد کل ودیعه':'مانده پس از استرداد کل ودیعه',fmt(Math.abs(rest-debt))):''}</details>`).join('')}`);
    $('wm-body').innerHTML=summary+quality+detail+market+holdings+reports+scenario;
    defaults=new Map([...$('wm-body').querySelectorAll('input,select')].map(e=>[e.id,e.value]));
    for(let [id,v,issue] of drafts){
      // Row order can change during refresh. Never attach a draft to a different account.
      id=id.replace(/^w-(qty|code|band|principal)(\d+)$/,(_,type,i)=>{
        const loan=type==='principal',key=(loan?previousLoans:previousIds)[+i];
        return 'w-'+type+(loan?loanIds:accountIds).indexOf(key);
      });
      const field=$(id);if(!field)continue;
      field.value=v;if(issue)fieldIssue(field,issue);
    }
    for(const select of $('wm-body').querySelectorAll('select[id^="w-code"]')){
      positionFields(select);
    }
    if(drafts.length)editing=true;
    for(let id of opened){
      id=id.replace(/^w-(invest|loan)(\d+)$/,(_,type,i)=>{
        const loan=type==='loan',key=(loan?previousLoans:previousIds)[+i];
        return 'w-'+type+(loan?loanIds:accountIds).indexOf(key);
      });
      if(id&&$(id))$(id).open=true;
    }
    displayPage();
    if(focused&&$(focused)&&!$(focused).disabled)$(focused).focus({preventScroll:true});
  }
  function num(id){
    const raw=normDigits($(id).value).trim();
    if(!raw)return null;
    if(/[,٬ ]/.test(raw)&&!/^\d{1,3}(?:[,٬ ]\d{3})+(?:[.٫]\d+)?$/.test(raw))throw Error('number');
    const v=raw.replace(/[,٬ ]/g,'').replace('٫','.');
    if(!/^\d+(?:\.\d{1,10})?$/.test(v)||!Number.isFinite(+v)||+v>1e14)throw Error('number');
    return +v;
  }
  async function saveSection(hold){
    const section=hold?'w-hold':'w-plan',status=$(section+'-status');
    const note=(text,bad=true)=>{status.className=bad?'warn':'';status.textContent=text;};
    if(savingSection||checkingProperty)return note('عملیات قبلی هنوز تمام نشده است. دوباره تلاش کنید.');
    if(!storageHealthy||revision!==savedRevision||panelWrite!==ledgerWrite)return note('وضعیت دفتر تغییر کرده یا ذخیره ممکن نیست. صفحه را دوباره باز کنید.');
    const invalid=(field,text)=>{fieldIssue(field,text);field.closest('details').open=true;field.focus({preventScroll:true});field.scrollIntoView?.({block:'center'});note(text);};
    let patch;
    if(!hold){
      const field=$('w-monthly');let monthly;
      try{monthly=num(field.id);}catch{monthly=NaN;}
      if(monthly!==null&&!Number.isSafeInteger(monthly))return invalid(field,'هزینه را به تومان، بدون اعشار و با مقدار صفر یا بیشتر وارد کنید یا خالی بگذارید.');
      patch={monthly};
    }else{
      const positions=[];
      for(const [i,id] of accountIds.entries()){
        const a=ST.accounts.find(x=>x.id===id),unitField=$('w-code'+i),bandField=$('w-band'+i);
        if(!a||!bandField||(linked(a)?!!unitField:!unitField))return note('اطلاعات حساب تغییر کرده است. صفحه را دوباره باز کنید.');
        if(unitField&&unitField.selectedIndex<0)return invalid(unitField,'واحد دارایی را انتخاب کنید.');
        const code=unitField?.value||'',band=code==='PROPERTY'?31:Number(bandField.value);
        if(bandField.value===''||!days.includes(band))return invalid(bandField,'زمان نقد شدن را انتخاب کنید.');
        let qty=null;
        if(code==='PROPERTY'){
          if(positions.some(p=>p.code==='PROPERTY'))return invalid(unitField,'جمع سهم املاک فقط به یک حساب وصل می‌شود.');
        }else if(code){
          const field=$('w-qty'+i);
          try{qty=num(field.id);}catch{qty=NaN;}
          if(!Object.hasOwn(symbols,code)||!pos(qty)||coin(code)&&!Number.isSafeInteger(qty))
            return invalid(field,coin(code)?'تعداد سکه باید عدد صحیح مثبت باشد.':'تعداد یا وزن را بزرگ‌تر از صفر وارد کنید.');
        }
        positions.push({id,band,code,qty});
      }
      const dest=positions.find(p=>p.code==='PROPERTY');
      if(dest&&config(dest.id).code!=='PROPERTY'&&!confirm('این حساب، نمایندهٔ تمام املاک است و ارزش آن‌ها در حساب دیگری تکرار نشده است؟ در صورت همگام‌سازی، برآورد کل و پوشش ارزیابی در گزارش تحلیلی می‌آید.'))return;
      patch={positions};
    }
    const state=ST,epoch=stateEpoch,previous=state.wealth,next={...previous,...patch};
    const controls=[...$(section).querySelectorAll('input:enabled,select:enabled')];
    savingSection=true;controls.forEach(e=>e.disabled=true);note('در حال ذخیره…',false);
    state.wealth=next;
    try{await sv();}
    catch{
      if(state.wealth===next){if(previous===undefined)delete state.wealth;else state.wealth=previous;}
      return note('ذخیره نشد. فضای دستگاه و تغییر هم‌زمان دفتر را بررسی کنید.');
    }finally{savingSection=false;controls.forEach(e=>e.disabled=false);}
    if(__appLocked||stateReplacing||epoch!==stateEpoch||ST!==state||!status.isConnected)return;
    if(state.wealth!==next||ledgerWrite!==panelWrite+1)return note('دفتر هم‌زمان تغییر کرد. نتیجه را با باز کردن دوباره بررسی کنید.');
    if(hold)propertyNote='';
    render(true,section);
    $(section+'-status').textContent=hold?'مشخصات سرمایه‌گذاری ذخیره شد.':'هزینهٔ سناریو ذخیره شد.';
    refreshInvestmentViews();
  }
  function canLeave(){
    if(savingSection){message('ذخیره در حال انجام است.');return false;}
    return !editing||!draftsExcept('').some(([id])=>!['w-asset','w-day'].includes(id))||
      confirm('تغییرات ذخیره‌نشدهٔ این صفحه کنار گذاشته شود؟');
  }
  async function act(action){
    if(__appLocked||stateReplacing||session!==stateEpoch){cls('wm');return;}
    if(savingSection)return message('ذخیره در حال انجام است.');
    message('');
    if(action.startsWith('goto-'))return visit(action.slice(5));
    if(action.startsWith('position-'))return visit('hold','w-code'+action.slice(9));
    if(action.startsWith('debt-')){
      const id='w-loan'+action.slice(5);
      $(id).open=true;visit('detail');
      const summary=$(id).querySelector('summary');
      summary.focus({preventScroll:true});summary.scrollIntoView?.({block:'start'});return;
    }
    if(action==='property-report'){
      $('w-property').open=true;return visit('hold','w-property-refresh');
    }
    if(action.startsWith('rate-')){
      const code=action.slice(5);
      if($('w-price').value&&($('w-asset').value!==code||$('w-day').value!==nowDay())){
        visit('market','w-asset');message('پیش‌نویس نرخ قبلی باقی است. ابتدا آن را ذخیره یا پاک کنید.');return;
      }
      $('w-asset').value=code;$('w-day').value=nowDay();
      visit('market','w-asset');message('نرخ '+names[code]+' برای امروز لازم است. '+(coin(code)&&code!=='SEKE'?'نرخ را دستی وارد کنید.':'نرخ روز را دریافت یا دستی ثبت کنید.'));return;
    }
    if(action==='save-hold'||action==='save-plan')return saveSection(action==='save-hold');
    if(action==='fetch'||action==='history')return update(action==='history');
    if(action==='refresh-property')return refreshProperty();
    if(action==='property-details')return review('hold');
    if(action.startsWith('principal-')){
      if(!storageHealthy||revision!==savedRevision||panelWrite!==ledgerWrite)return message('دفتر تغییر کرد. صفحه را دوباره باز کنید.');
      const i=+action.slice(10),l=ST.loans.find(x=>x.id===loanIds[i]),value=num('w-principal'+i);
      if(!isSimpleLoan(l)||l.active===false||value!==null&&(!Number.isSafeInteger(value)||value<0))throw Error('principal');
      if(value===0&&loanDueItems(l).some(d=>d.left>0))return message('اقساط باز دارید. برای ماندهٔ نامعلوم، کادر را خالی بگذارید.');
      if(!confirm((value==null?'لغو ماندهٔ تأییدشده':fmt(value)+' تومان ماندهٔ اصل امروز')+' · '+l.n+'؟'))return;
      const previous=l.bankPrincipal,epoch=stateEpoch,write=ledgerWrite,field=$('w-principal'+i);
      savingSection=true;field.disabled=true;
      if(value===null)delete l.bankPrincipal;
      else l.bankPrincipal={value,at:Date.now(),basis:principalBasis(l)};
      const proposed=l.bankPrincipal;
      try{await sv();}
      catch{
        if(l.bankPrincipal===proposed){
          if(previous===undefined)delete l.bankPrincipal;else l.bankPrincipal=previous;
        }
        if(epoch===stateEpoch&&!__appLocked)return message('تأیید ذخیره نشد. فضای دستگاه و وضعیت دفتر را بررسی کنید.');
        return;
      }finally{savingSection=false;field.disabled=false;}
      if(epoch!==stateEpoch||__appLocked||stateReplacing||!field.isConnected)return;
      if(ledgerWrite!==write+1||l.bankPrincipal!==proposed)return message('دفتر هم‌زمان تغییر کرد. نتیجه را دوباره بررسی کنید.');
      defaults.set('w-principal'+i,field.value);rDash();render(true);return message('ماندهٔ اصل به‌روز شد. تراکنشی تغییر نکرد.');
    }
    if(action==='manual'){
      if(revision!==savedRevision)return message('دفتر تغییر کرد. صفحه را دوباره باز کنید.');
      const c=$('w-asset').value,d=$('w-day').value,v=num('w-price'),data=cache();
      if(!Object.hasOwn(symbols,c)||!validDay(d)||d>nowDay()||v!==null&&!pos(v))throw Error('quote');
      if(v===null&&!data.manual[c]?.[d])return message('برای این روز نرخ دستی ثبت نشده است.');
      if(v===null&&!confirm('نرخ دستی '+names[c]+' برای '+localDay(d)+' حذف شود؟'))return;
      data.manual[c]??={};
      if(v===null)delete data.manual[c][d];else data.manual[c][d]={v,day:d,source:'manual',at:Date.now()};
      save(data);$('w-price').value='';render(true,'w-market');message('نرخ دستی روی دستگاه به‌روز شد.');return;
    }
    if(!canLeave())return;
    cls('wm');
    if(action==='first-account')return openAccForm();
    if(action==='new-account'){openAccForm();$('acc-bank').value='سرمایه‌گذاری';$('accmt').textContent='حساب سرمایه‌گذاری جدید';return;}
    if(action.startsWith('value-'))return openVal(accountIds[+action.slice(6)]);
    if(action.startsWith('schedule-'))return openLoanSchedule(loanIds[+action.slice(9)]);
    if(action.startsWith('tx-'))return openTxDetails(issues[+action.slice(3)]);
    if(action.startsWith('loan-'))return openLoanHistory(loanIds[+action.slice(5)]);
    if(action==='deposits')return openDepCompare();
    if(['sarafi','amlak'].includes(action))openBridgeStatus(action);
  }
  function review(mode){
    if(__appLocked||stateReplacing)return;
    if(!openPanel(mode==='sync'))return;
    if(propertyOnly){
      $('w-property-refresh').click();
      $('wm').querySelector('.x-close').focus({preventScroll:true});
      return;
    }
    const setup=mode==='hold'?accountIds.findIndex(id=>ST.accounts.some(a=>a.id===id&&!a.archived&&source(a)==='SETUP')):-1;
    visit(['market','quality'].includes(mode)?mode:'hold',setup>=0?'w-code'+setup:null);
  }
  $('wealth-review').disabled=false;
  $('wealth-review').onclick=()=>review('quality');
  $('wealth-open').disabled=false;
  $('wealth-open').onclick=()=>openPanel(false);
  function openPanel(compact){
    if(__appLocked||stateReplacing)return false;
    propertyOnly=compact;page='home';trail=[];$('wm-back').hidden=true;
    $('wm-body').textContent='';
    message('');
    if(!checkingProperty)propertyNote='';
    try{render();$('wm').classList.add('on');$('wm').querySelector('.mdl').scrollTop=0;return true;}
    catch{ntf('بررسی ثروت ممکن نشد. تاریخ و اطلاعات دفتر را بررسی کنید.');}
  };
  $('wm-body').onclick=e=>{
    const button=e.target.closest('button[data-act]');if(!button)return;
    if(button.dataset.act==='refresh-property'){act(button.dataset.act).catch(()=>showPropertyNote('دریافت تأیید نشد. اتصال سبد و اینترنت را بررسی و دوباره تلاش کنید.'));return;}
    button.disabled=true;
    act(button.dataset.act).catch(()=>message('ذخیره نشد. مقدار، تاریخ و فضای ذخیره‌سازی را بررسی کنید.')).finally(()=>button.disabled=false);
  };
  $('wm-body').oninput=e=>{
    if(['w-unit','w-auto'].includes(e.target.id))return;
    fieldIssue(e.target,'');
    const status=$(e.target.closest('#wm-body > details')?.id+'-status');if(status)status.textContent='';
    editing=draftsExcept('').length>0;
  };
  $('wm-body').onchange=e=>{
    if(e.target.id.startsWith('w-code')){
      positionFields(e.target);
    }
    if(e.target.id==='w-unit'){unit=e.target.value;render(editing);}
    if(e.target.id==='w-auto'){
      try{localStorage.setItem(auto,e.target.checked?'yes':'no');tick();}
      catch{e.target.checked=false;message('تنظیم ذخیره نشد.');}
    }
  };
  window.addEventListener('sarmaye-pause',()=>{cls('wm');$('wm-body').textContent='';});
  window.addEventListener('online',tick);
  window.addEventListener('storage',e=>{if(e.key===key||e.key===null)pricesChanged();if(e.key===key)window.dispatchEvent(new Event('sarmaye-saved'));});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)pricesChanged();tick();});
  // A deferred script can finish after the first dashboard render.
  setTimeout(()=>{if(ST?.accounts?.length)refreshInvestmentViews();},0);
  setTimeout(tick,4000);setInterval(tick,15*60000);
  return {source,estimates,tasks,review,noticeSaved,canLeave,audit,reconcile,parseLatest,parseHistory,converted,plan,exportTables,update,quote};
})();
