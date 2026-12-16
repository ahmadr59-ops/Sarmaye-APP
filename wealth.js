// Public price cache is separate from the ledger. Quotes never create accounting entries.
const Wealth=(()=>{
  'use strict';
  const base='https://raw.githubusercontent.com/iran-market/iran-market.github.io/main/data/';
  const board='https://raw.githubusercontent.com/ahmadr59-ops/Sarafi-APP/rates/rates.json';
  const symbols={USD:'USD_IRR_FREE',EUR:'EUR_IRR_FREE',GOLD:'GOLD_18K_IRR',BTC:'BTC_USD'};
  const names={USD:'دلار آزاد',EUR:'یورو آزاد',GOLD:'گرم طلای ۱۸',BTC:'بیت‌کوین به دلار'};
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
    window.dispatchEvent(new Event('sarmaye-saved'));
  }
  function parseLatest(json){
    const rows=Object.values(json.data.categories).flat(),out={};
    for(const [code,sym] of Object.entries(symbols)){
      const matches=rows.filter(x=>x.symbol===sym);
      const x=matches[0];
      if(matches.length!==1||x.stale!==false||x.quality?.length||x.currency!==(code==='BTC'?'USD':'IRR')||
        x.unit!==(code==='GOLD'?'gram':'unit')||x.unit_size!==1||!pos(x.price))continue;
      const at=Date.parse(x.timestamp);
      if(!Number.isFinite(at)||Date.now()-at>36*3600000)continue;
      const q={v:x.price/(code==='BTC'?1:10),at,day:tehran.format(at),source:x.source};
      const bounds={USD:[10000,1e7],EUR:[10000,1.5e7],GOLD:[100000,5e8],BTC:[1000,2e6]}[code];
      if(validQuote(q)&&q.source!=='manual'&&q.v>=bounds[0]&&q.v<=bounds[1])out[code]=q;
    }
    return out;
  }
  // Sarafi 3.1 may carry old values into a newly dated file. Never infer quote time
  // from that file. Require a separate same-day quote, preserving its timestamp.
  function reconcile(market,feed){
    const result={};
    const valid=feed?.v===1&&Number.isSafeInteger(feed.updatedMs)&&feed.updatedMs<=Date.now()+300000&&
      feed.updatedMs>0&&Date.parse(feed.updatedAt)===Math.floor(feed.updatedMs/1000)*1000;
    for(const [code,q] of Object.entries(market)){
      const ref=valid&&tehran.format(feed.updatedMs)===q.day&&feed.rates?.[code==='GOLD'?'GOLD18':code];
      const v=code==='BTC'?ref?.usd:ref?.toman;
      const direct=ref&&['TGJU','CoinGecko','Coinbase'].includes(ref.source);
      if(direct&&pos(v)&&Math.abs(v/q.v-1)>0.05)continue;
      const match=!!(direct&&pos(v)&&v===Math.round(q.v));
      result[code]={...q,v:match?v:q.v,board:match};
    }
    return result;
  }
  async function current(){
    const [json,feed]=await Promise.all([get('latest.json'),get('rates.json').catch(()=>null)]);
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
    if(fetching||__appLocked||stateReplacing)return;
    const generation=stateEpoch;
    fetching=true;
    if(!history)lastAttempt=Date.now();
    message('در حال دریافت قیمت‌های عمومی…');
    try{
      const result=history?await Promise.all(['USD','GOLD'].map(async c=>[c,parseHistory(c,await get('history/'+symbols[c]+'.json'))])):
        await current();
      if(__appLocked||generation!==stateEpoch||stateReplacing||automatic&&!enabled())return;
      const data=cache();let count=0;
      if(history){
        for(const [c,values] of result){
          data.history[c]={...data.history[c],...values};count+=Object.keys(values).length;
        }
      }else{
        for(const [c,q] of Object.entries(result)){
          const old=data.latest[c];
          if(validQuote(old)&&(q.at<old.at||Math.abs(q.v/old.v-1)>0.15))continue;
          if(validQuote(old)&&old.day<q.day&&['USD','GOLD'].includes(c)){
            data.observed??={};data.observed[c]??={};data.observed[c][old.day]=old.v;
          }
          data.latest[c]=q;count++;
        }
        if(!count)throw Error('no valid quote');
        data.checked=Date.now();
      }
      save(data);
      if($('wm').classList.contains('on')&&session===stateEpoch&&revision===savedRevision)render(editing);
      message(history?'نرخ‌های معتبر روزانه ذخیره شدند. روزهای فاقد نرخ خالی می‌مانند.':
        toFa(count)+' از ۴ نرخ پذیرفته شد. '+(count<4?'زمان، واحد یا جهش نرخ‌های دیگر را بررسی کنید.':''));
    }catch{message('دریافت یا ذخیره کامل نشد. آخرین نرخ محفوظ است. اتصال را بررسی یا نرخ دستی ثبت کنید.');}
    finally{fetching=false;}
  }
  function enabled(){try{return localStorage.getItem(auto)==='yes';}catch{return false;}}
  function tick(){
    if(!document.hidden&&enabled()&&navigator.onLine!==false&&typeof ST!=='undefined'&&ST&&
       Date.now()-lastAttempt>900000&&Date.now()-(cache().checked||0)>8*3600000)update(false,true);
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
    const byMonth=new Map(),t=todayYMD(),end=t.y*12+t.m;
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
        const divisor=d=>c==='TOMAN'?1:daily(data,c,d);
        const amounts=[0,0,0,0],missing=new Set();
        for(const r of rows){
          const pl=isPnL(r),cash=cashFlowEntry(r,m,y);if(!pl&&!cash)continue;
          const d=iso(y,m,r.day),price=divisor(d);
          if(!price)missing.add(d);
          function add(i,a){amounts[i]=price&&amounts[i]!=null?amounts[i]+a/price:null;}
          if(pl)add(r.tp==='income'?0:useKey(r)==='current'?1:2,r.a);
          if(cash)add(3,signedAmount(r));
        }
        const close=divisor(last);
        result.push([ym,c,...amounts,missing.size,last,close,close&&Number.isFinite(assets)?assets/close:null]);
      }
    }
    return result;
  }
  function config(id){
    const w=Array.isArray(ST.wealth?.positions)&&ST.wealth.positions.find(p=>p?.id===id);
    return {band:days.includes(w?.band)?w.band:31,code:Object.hasOwn(symbols,w?.code)?w.code:'',qty:pos(w?.qty)?w.qty:null};
  }
  function linked(a){return a.id===ST.fxSnapshot?.account||a.bank==='ارز'||a.bank==='ارز (یورو)'||
    accKind(a)==='invest'&&/یورو/.test((a.bank||'')+(a.name||''));}
  function settlement(a){
    const fx=ST.fxSnapshot;
    if(fx?.account!==a.id||fx.at!==ST.sarafiAt||!Array.isArray(fx.lots)||!Number.isFinite(fx.target)||
       !fx.lots.every(l=>Number.isFinite(l?.base)&&l.base>=0))return null;
    return fx.target-fx.lots.reduce((sum,l)=>sum+l.base,0);
  }
  function valueOf(a,data){
    const b=calcAccBalance(a.id),w=config(a.id),fx=ST.fxSnapshot;
    if(linked(a)){
      if(!fx||fx.account!==a.id||fx.at!==ST.sarafiAt||!Array.isArray(fx.lots)||!fx.lots.length||
        !Number.isFinite(fx.target)||Math.abs(b-fx.target)>=1||ST.sarafiOutbox?.length||Date.now()-fx.at>dayMs)return null;
      let total=fx.target;
      for(const lot of fx.lots){
        const r=rate(data,lot.code);
        if(!['EUR','USD'].includes(lot.code)||!r||!pos(lot.qty)||!Number.isFinite(lot.base))return null;
        total+=lot.qty*r-lot.base;
      }
      return Math.round(total);
    }
    const r=w.code&&rate(data,w.code);
    return r&&w.qty&&Number.isSafeInteger(Math.round(r*w.qty))?Math.round(r*w.qty):null;
  }
  function plan(data){
    const day=nowDay(),buckets=days.map(()=>0);
    let cash=0,delta=0,priced=0,unpriced=0;
    const accounts=ST.accounts.map(a=>{
      const invest=accKind(a)==='invest',book=calcAccBalance(a.id),live=invest?valueOf(a,data):null;
      if(invest){
        if(live!=null){delta+=live-book;priced++;}else if(book)unpriced++;
        // Receivables and funds in transit are not units available to sell.
        // Leave negative adjustments in place and reserve positive adjustments.
        const adj=linked(a)?settlement(a):0;
        const convertible=linked(a)&&live==null?Math.min(0,book):(live??book)-Math.max(0,adj||0);
        buckets[days.indexOf(config(a.id).band)]+=convertible;
      }else cash+=book;
      return {a,book,live,invest,adjustment:linked(a)?settlement(a):null};
    });
    const adjustment=accounts.find(a=>a.adjustment!=null)?.adjustment??null;
    const future=ST.tx.some(t=>!reportRecorded(t));
    const dues=ST.loans.filter(l=>l.active!==false).flatMap(l=>loanDueItems(l).filter(s=>s.left>0));
    const risk=ST.loans.some(l=>l.active!==false&&((l.historicalUnconfirmed||[]).length||loanInstallments(l.id).some(g=>!loanGroupAllocations(g).length)));
    const unlinked=ST.tx.filter(t=>reportRecorded(t)&&!ST.accounts.some(a=>a.id===t.accId));
    const budget=ST.wealth?.monthly;
    const rows=days.slice(0,4).map(n=>{
      const due=dues.filter(s=>Date.parse(iso(s.y,s.m,s.day))<=Date.parse(day)+n*dayMs).reduce((a,s)=>a+s.left,0);
      const liquid=buckets.reduce((v,b,i)=>v+(days[i]<=n?b:0),0);
      const living=Number.isSafeInteger(budget)&&budget>=0?Math.ceil(budget*n/30):null;
      return [n,cash,liquid,due,living,future?null:cash-due,future||living==null?null:cash+liquid-due-living];
    });
    return {adjustment,accounts,priced,unpriced,estimated:priced&&!future?assetsTotal()+delta:null,future,risk,rows,unlinked,day};
  }
  function exportTables(){
    const data=cache(),p=plan(data);
    const out={
      Liquidity:[['days','book_cash','convertible_investments','scheduled_incl_overdue','living_scenario','cash_less_dues','scenario_balance'],...p.rows],
      Valuation:[['date_g','estimated_assets_including_book_fallback','repriced_accounts','other_investments','review_schedule','deposit_due_unknown','sarafi_non_currency_adjustment'],
        [p.day,p.estimated,p.priced,p.unpriced,p.risk,depositLiability()>0,p.adjustment]]
    };
    if(Object.keys(data.latest).length||Object.keys(data.manual).length||Object.keys(data.history).length){
      out.Market=[['symbol','value','unit','quoted_utc','source','same_day','matches_sarafi_board']];
      for(const c of Object.keys(symbols)){
        const q=quote(data,c);if(q)out.Market.push([c,q.v,c==='BTC'?'USD':'TOMAN',new Date(q.at).toISOString(),q.source,q.day===p.day,q.board===true]);
      }
      out.Converted=[['month_j','unit','income','current','durable','cash_net','missing_flow_days','valuation_date_g','toman_per_unit','book_assets'],...converted(data).filter(r=>r[1]!=='TOMAN')];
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
  const message=s=>{$('wm-status').textContent=s;};
  let unit='TOMAN',editing=false,session,revision,accountIds=[],issues=[],loanIds=[];
  function render(preserve=false){
    if(__appLocked||stateReplacing)return;
    const drafts=preserve?[...$('wm-body').querySelectorAll('input:not([type=checkbox]),select')].map(e=>[e.id,e.value]):[];
    const opened=[...$('wm-body').querySelectorAll('details[open]')].map(e=>e.id);
    const data=cache(),p=plan(data),w=ST.wealth||{},debt=depositLiability(),g=nwGroups();
    const [,,,dues,,,balance]=p.rows[3];
    session=stateEpoch;revision=savedRevision;editing=false;
    const summary=`<div class="wbox">${row('دارایی ثبت‌شده · تومان',fmt(assetsTotal()))}
      ${row('برآورد با نرخ امروز',p.estimated==null?'محاسبه نشده':fmt(p.estimated))}
      ${row('نقد و بانک',fmt(g.cash))}${row('اقساط تا ۳۰ روز با معوق',fmt(dues))}
      ${row('ماندهٔ سناریوی ۳۰ روزه',balance==null?'نیاز به بررسی':fmt(balance))}
      </div>`;
    const priceList=Object.keys(symbols).map(c=>{
      const q=quote(data,c);
      return row(names[c],q?fmt(q.v,2):'—')+(q?`<small class="${q.day===p.day?'':'warn'}">${q.day!==p.day?'قدیمی · ':''}${q.source==='manual'?'دستی':esc(q.source)}${q.board===true?' · مطابق صرافی':''} · ${dateText(q.at)}</small>`:'');
    }).join('');
    const market=block('market','نرخ بازار و تاریخچه',`<p>تابلوی صرافی ۳٫۱ و Iran Market · قیمت تومانی، به‌جز بیت‌کوین · زمان تهران. نرخ قدیمی در ارزش امروز استفاده نمی‌شود. تطبیق صرافی فقط نشانهٔ برابری دو قیمت است. برای نوسان بیش از ۱۵٪، نرخ را بررسی و دستی وارد کنید.</p>
      ${priceList}${btn('fetch','دریافت نرخ‌های روز',true)}
      <label><input id="w-auto" type="checkbox" ${enabled()?'checked':''}> دریافت هر ۸ ساعت هنگام باز بودن اپ</label>
      <p>درخواست به GitHub فقط برای قیمت عمومی است. نشانی اینترنتی دستگاه برای میزبان قابل مشاهده است.</p>
      ${btn('history','دریافت آرشیو دلار و طلا')}
      <small>برای ماه‌های گذشته · حدود ۲٫۴ مگابایت پیش از فشرده‌سازی. آخرین روز آرشیو دلار و طلا به ترتیب ${['USD','GOLD'].map(c=>esc(Object.keys(data.history[c]||{}).sort().at(-1)||'—')).join(' و ')}.</small>
      <details><summary>نرخ دستی یک روز</summary><p>برای همان تاریخ بر نرخ دریافتی اولویت دارد. با پاک کردن مقدار و ذخیره، نرخ دستی حذف می‌شود.</p>
      <select aria-label="نماد" id="w-asset">${options(names,'USD')}</select>
      <label>روز میلادی<input id="w-day" type="date" value="${p.day}" max="${p.day}"></label>
      ${input('price','تومان برای هر واحد، برای بیت‌کوین دلار','','decimal')}${btn('manual','ذخیرهٔ نرخ دستی')}</details>`);
    const digits=unit==='TOMAN'?0:unit==='USD'?2:5;
    const rows=converted(data).filter(r=>r[1]===unit).reverse();
    const reports=block('reports','روند ماهانهٔ دارایی و مخارج',`<p>گردش با نرخ روز ثبت و دارایی دفتری با نرخ آخر دوره. ماه جاری تا امروز است. ماه بدون ثبت و نرخ نامعلوم بازسازی نمی‌شوند.</p>
      <select aria-label="واحد گزارش" id="w-unit">${options({TOMAN:'تومان',USD:'دلار',GOLD:'گرم طلای ۱۸'},unit)}</select>
      ${rows.map(([ym,,inc,cur,dur,net,miss,,,assets])=>`<div class="wbox"><strong>${toFa(ym)}</strong>
        ${row('درآمد',fmt(inc,digits))}${row('جاری',fmt(cur,digits))}${row('بادوام',fmt(dur,digits))}
        ${row('خالص گردش',fmt(net,digits))}${row('دارایی پایان دوره',fmt(assets,digits))}
        ${miss?`<small class="warn">${fmt(miss)} روز گردش بدون نرخ</small>`:''}</div>`).join('')||'هنوز تراکنشی نیست.'}`);
    accountIds=[];
    const forms=p.accounts.filter(x=>x.invest).map(({a,live,book})=>{
      const i=accountIds.push(a.id)-1,c=config(a.id);
      return `<div class="wbox"><strong>${esc(getAccName(a.id))}${a.archived?' · بایگانی':''}</strong>
        ${row('دفتر',fmt(book))}${row('ارزش برآوردی',fmt(live))}
        ${linked(a)?'<p>مقدار ارز و تعدیلات از صرافی می‌آید. وضعیت باید حداکثر یک روز قبل و بدون انتقال معلق باشد.</p>':
        `<div class="wfields"><label>واحد دارایی<select id="w-code${i}">${options({'':'ارزش دفتر',USD:'دلار',EUR:'یورو',GOLD:'گرم طلای ۱۸',BTC:'بیت‌کوین'},c.code)}</select></label>
         ${input('qty'+i,'تعداد یا وزن',c.qty??'','decimal')}</div>`}
        <label>زمان نقد شدن<select id="w-band${i}">${options(Object.fromEntries(days.map((k,i)=>[k,bands[i]])),c.band)}</select></label></div>`;
    }).join('');
    const holdings=block('hold','ارزش‌گذاری سرمایه‌گذاری‌ها',`<p>مقدار کل هر حساب تک‌دارایی را پس از خرید و فروش اصلاح کنید. ارزش تخمینی جایگزین مبلغ همان حساب در برآورد می‌شود. هیچ سندی ثبت نمی‌شود.</p>
      ${row('حساب‌های قیمت‌گذاری‌شده',fmt(p.priced))}${row('سایر سرمایه‌گذاری‌ها با مبلغ دفتر',fmt(p.unpriced))}
      ${forms?forms+btn('save','ذخیرهٔ مشخصات',true):'هنوز حساب سرمایه‌گذاری ندارید.'}`);
    const scenario=block('plan','پیش‌بینی کسری نقدینگی',`<p>سناریوی بدون درآمد تازه، با خرج یکنواخت و فروش دارایی انتخابی به ارزش نمایش‌داده‌شده، بدون هزینهٔ فروش. بازپرداخت ودیعه و خرج‌های پیش‌بینی‌نشده لحاظ نشده‌اند.</p>
      ${input('monthly','هزینهٔ ۳۰ روز بدون اقساط · تومان',Number.isSafeInteger(w.monthly)?w.monthly:'')}
      ${btn('save','محاسبه و ذخیره',true)}
      ${p.rows.map(([n,,avail,due,spend,less,rest],i)=>`<div class="wbox"><strong>${bands[i]}</strong>
        ${row('اقساط تجمعی',fmt(due))}${row('وجه نقد پس از اقساط',fmt(less))}
        ${row('قابل فروش تا این تاریخ',fmt(avail))}${row('هزینهٔ سناریو',fmt(spend))}
        ${row(rest<0?'کسری احتمالی':'ماندهٔ سناریو',fmt(rest==null?null:Math.abs(rest)))}</div>`).join('')}`);
    issues=p.unlinked.map(t=>t.id);loanIds=ST.loans.map(l=>l.id);
    const quality=block('quality','بررسی دفتر، اقساط و اتصال‌ها',`
      ${row('تراکنش بدون حساب معتبر',fmt(issues.length))}
      ${p.unlinked.map((t,i)=>link('tx-'+i,fmtDate(t.day,t.m,t.y)+' · '+fmt(t.a)+' ت')).join('<br>')}
      ${row('اصل بدهی معلومِ وام‌ها',fmt(loansDebt()))}
      <p>برای تطبیق پرداخت‌ها، روی وام بزنید. مبلغ اقساط با ماندهٔ اصل تفاوت دارد.</p>
      ${ST.loans.map((l,i)=>{
        const dues=loanDueItems(l),missing=loanInstallments(l.id).filter(g=>!loanGroupAllocations(g).length).length;
        return `<div class="wbox">${link('loan-'+i,l.n||'وام')}${row('اصل',fmt(isSimpleLoan(l)?null:l.remaining))}
        ${row('اقساط باقی‌مانده',fmt(dues.reduce((s,x)=>s+x.left,0)))}${row('پرداخت بدون تخصیص',fmt(missing))}</div>`;
      }).join('')}
      ${row('ودیعه در سرمایه',fmt(debt))}${row('ودیعه نزد شما در املاک',fmt(ST.amlakDep?.total))}
      ${row('تعدیل تسویهٔ صرافی در آخرین گزارش',fmt(p.adjustment))}
      ${p.adjustment?'<p>تفاوت ماندهٔ صرافی و ارزش خود ارز، شامل تسویه‌ها و مبالغ در راه است. اگر پرداخت شامل کارمزد است، مبلغ معامله را در صرافی تطبیق دهید. تعدیل مثبت در وجه قابل فروش نیامده است.</p>':''}
      ${row('آخرین وضعیت املاک',dateText(ST.amlakDep?.at))}${row('آخرین وضعیت صرافی',dateText(ST.sarafiAt))}
      ${row('در صف املاک / صرافی',fmt(ST.amlakOutbox?.length||0)+' / '+fmt(ST.sarafiOutbox?.length||0))}
      ${ST.amlakDep?btn('deposits','تطبیق ودیعه‌ها'):''}${btn('amlak','بررسی اتصال املاک')+btn('sarafi','بررسی اتصال صرافی')}`);
    const alerts=[p.adjustment&&'تعدیل تسویهٔ صرافی را بررسی کنید.',p.future&&'مانده شامل ثبت آینده است. پیش‌بینی متوقف شد.',p.risk&&'پرداخت‌های تخصیص‌نیافته یا سابقهٔ ناقص را با بانک تطبیق دهید.',
      issues.length&&'تراکنش بدون حساب دارید. مانده‌ها نیاز به بررسی دارند.',hasUnknownLoanDebt()&&'اصل بعضی وام‌ها نامعلوم است. ارزش خالص قطعی نیست.',
      depMismatch()&&'مبلغ ودیعه با املاک اختلاف دارد.'].filter(Boolean);
    $('wm-body').innerHTML=summary+alerts.map(s=>`<p class="warn">${s}</p>`).join('')+quality+market+holdings+reports+scenario;
    for(const [id,v] of drafts)if($(id))$(id).value=v;
    if(drafts.length)editing=true;
    for(const id of opened)if(id&&$(id))$(id).open=true;
  }
  function num(id){
    const v=normDigits($(id).value).replace(/[, ]/g,'').replace('٫','.');
    if(!v)return null;
    if(!/^\d+(?:\.\d{1,10})?$/.test(v)||!Number.isFinite(+v)||+v>1e14)throw Error('number');
    return +v;
  }
  async function act(action){
    if(__appLocked||stateReplacing||session!==stateEpoch){cls('wm');return;}
    message('');
    if(action==='fetch'||action==='history')return update(action==='history');
    if(action==='manual'){
      if(revision!==savedRevision)return message('دفتر تغییر کرد. صفحه را دوباره باز کنید.');
      const c=$('w-asset').value,d=$('w-day').value,v=num('w-price'),data=cache();
      if(!Object.hasOwn(symbols,c)||!validDay(d)||d>nowDay()||v!==null&&!pos(v))throw Error('quote');
      data.manual[c]??={};
      if(v===null)delete data.manual[c][d];else data.manual[c][d]={v,day:d,source:'manual',at:Date.now()};
      save(data);render(true);message('نرخ دستی روی دستگاه به‌روز شد.');return;
    }
    if(action==='save'){
      if(!storageHealthy||revision!==savedRevision)return message('دفتر تغییر کرد. صفحه را ببندید و دوباره باز کنید.');
      const monthly=num('w-monthly');
      if(monthly!==null&&!Number.isSafeInteger(monthly))throw Error('budget');
      const positions=accountIds.map((id,i)=>{
        const band=Number($('w-band'+i).value),code=$('w-code'+i)?.value||'',qty=code?num('w-qty'+i):null;
        if(!days.includes(band)||code&&(!Object.hasOwn(symbols,code)||!pos(qty)))throw Error('qty');
        return {id,band,code,qty};
      });
      ST.wealth={monthly,positions};await sv();render();message('سناریو و مشخصات ذخیره شد.');return;
    }
    cls('wm');
    if(action.startsWith('tx-'))return openTxDetails(issues[+action.slice(3)]);
    if(action.startsWith('loan-'))return openLoanHistory(loanIds[+action.slice(5)]);
    if(action==='deposits')return openDepCompare();
    if(['sarafi','amlak'].includes(action))openBridgeStatus(action);
  }
  $('wealth-open').disabled=false;
  $('wealth-open').onclick=()=>{
    if(__appLocked)return;
    message('');
    try{render();$('wm').classList.add('on');$('wm').querySelector('.mdl').scrollTop=0;}
    catch{ntf('بررسی ثروت ممکن نشد. تاریخ و اطلاعات دفتر را بررسی کنید.');}
  };
  $('wm-body').onclick=e=>{
    const button=e.target.closest('button[data-act]');if(!button)return;
    button.disabled=true;
    act(button.dataset.act).catch(()=>message('ذخیره نشد. مقدار، تاریخ و فضای ذخیره‌سازی را بررسی کنید.')).finally(()=>button.disabled=false);
  };
  $('wm-body').oninput=e=>{if(!['w-unit','w-auto'].includes(e.target.id))editing=true;};
  $('wm-body').onchange=e=>{
    if(e.target.id==='w-unit'){unit=e.target.value;render(editing);}
    if(e.target.id==='w-auto'){
      try{localStorage.setItem(auto,e.target.checked?'yes':'no');tick();}
      catch{e.target.checked=false;message('تنظیم ذخیره نشد.');}
    }
  };
  window.addEventListener('sarmaye-pause',()=>{cls('wm');$('wm-body').textContent='';});
  window.addEventListener('online',tick);
  window.addEventListener('storage',e=>{if(e.key===key)window.dispatchEvent(new Event('sarmaye-saved'));});
  document.addEventListener('visibilitychange',tick);
  setTimeout(tick,4000);setInterval(tick,15*60000);
  return {reconcile,parseLatest,parseHistory,converted,plan,exportTables,update,quote};
})();
