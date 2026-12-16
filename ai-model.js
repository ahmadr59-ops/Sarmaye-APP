// A read-only adapter for Sarmaye's accounting core. No storage, network or UI.
const SarmayeModel = (() => {
  'use strict';
  const schema = 'sarmaye/1';
  const bytes = new TextEncoder();
  const check = (ok, code='data') => { if (!ok) throw Error(code); };
  const sum = rows => rows.reduce((a,t)=>a+t.a,0);
  const two = n => String(n).padStart(2,'0');
  const month = (y,m) => y+'-'+two(m+1);
  const dates = new Map();
  function date(y,m,d) {
    check(Number.isInteger(y) && y>=1380 && y<1500 && Number.isInteger(m) && m>=0 && m<12 &&
      Number.isInteger(d) && d>=1 && d<=jMaxDay(m,y));
    const key = month(y,m)+'-'+two(d);
    if (!dates.has(key)) {
      // Find Nowruz with the same calendar as the app and check every conversion.
      const offset = (m<6?m*31:186+(m-6)*30)+d-1;
      for(let day=19;day<=22;day++){
        const g=new Date(Date.UTC(y+621,2,day+offset));
        const j=gToJ(g.getUTCFullYear(),g.getUTCMonth()+1,g.getUTCDate());
        if(j.y===y && j.m===m+1 && j.d===d){dates.set(key,g.toISOString().slice(0,10));break;}
      }
    }
    check(dates.has(key));
    return [key, dates.get(key)];
  }
  async function hash(value) {
    const digest=await crypto.subtle.digest('SHA-256',bytes.encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  }
  function unique(rows){
    const ids=new Set();
    for(const row of rows){
      check(typeof row.id==='string' && row.id && !ids.has(row.id));
      ids.add(row.id);
    }
    return ids;
  }
  // Accept only structured scalar values. Never pass a source object to the writer.
  function number(n) {
    check(typeof n==='number' && Number.isFinite(n) && Math.abs(n)<1e15 &&
      Number(n.toPrecision(15))===n);
    return n;
  }
  const optional = n=> n==null ? null : number(n);
  function collect(scope, salt){
    check(['summary','full'].includes(scope) && ST.schemaVersion===2 && SCHEMA_VERSION===2,'schema');
    const full=scope==='full', now=todayYMD(), end=now.y*12+now.m;
    const accounts=unique(ST.accounts), loans=unique(ST.loans);
    unique(ST.tx);
    validateLoanSchedules(ST);
    const aliases=new Map();
    function id(type,key){
      if(!key)return null;
      check(typeof key==='string');
      const compound=JSON.stringify([type,key]);
      if(!aliases.has(compound)) aliases.set(compound,{type,compound});
      return aliases.get(compound);
    }
    const labels=new Set([...Object.values(def().cats).flat(),...Object.values(SYS_CATS)].map(c=>c.n));
    const categories=new Map();
    function category(tp,key){
      const token=id(tp==='income'?'ic':'ec',key);
      if(token && !categories.has(token)){
        const name=ST.cats[tp].find(c=>c.id===key)?.n || (Object.hasOwn(SYS_CATS,key)?SYS_CATS[key].n:null);
        categories.set(token,[token,tp,labels.has(name)?name:null]);
      }
      return token;
    }
    const asOf=date(now.y,now.m,now.d);
    const tables={
      Monthly:[['jalali_month','coverage','income','current','durable','expense','surplus','principal','interest_in_expense','unsplit','after_installments','cash_in','cash_out','cash_net','invest_in','invest_out','revaluation','unresolved_invest','assets_observed']],
      Position:[['as_of_j','as_of_g','cash_bank','investments','assets','known_loan_principal','deposits','known_liabilities','net_worth','unknown_principal','unposted_deposits','future_rows_in_balances','sms_pending','unlinked_rows']],
      Loans:[['loan','tracking','active','principal_left','installment','paid_before','unconfirmed','paid_tracked','open_dues','scheduled_left','unscheduled_receipts']],
      Dues:[['loan','due','due_j','due_g','amount','paid','left','status','planned_interest']],
      Budgets:[['jalali_month','category','cap','spent','basis']],
      Categories:[['id','type','standard_label']],
      Spending:[['jalali_month','category','income','current','durable']]
    };
    if(full){
      tables.Accounts=[['account','kind','archived','balance','valuation_j','valuation_g']];
      tables.Transactions=[['id','date_j','date_g','account','direction','amount','nature','category','expense_use','cash_flow','loan','installment','transfer_or_fee']];
    }
    const kinds=['operating','opening','transfer','fx','deposit','loanDisbursement','loanPrincipal','loanUnsplit','revaluation'];
    let start=end, future=0,unlinked=0;
    for(const t of ST.tx){
      const n=natureOf(t), dt=date(t.y,t.m,t.day);
      check(kinds.includes(n) && ['income','expense'].includes(t.tp) && number(t.a)>=0,'schema');
      check(!(t.isTransfer && isPnL(t)) && (!t.expenseUse || ['current','durable'].includes(t.expenseUse)));
      check(!t.loanId || loans.has(t.loanId));
      if(!reportRecorded(t)){future++;continue;}
      if(!accounts.has(t.accId))unlinked++;
      start=Math.min(start,t.y*12+t.m);
      if(full) tables.Transactions.push([id('tx',t.id),...dt,id('a',t.accId),t.tp,t.a,n,
        category(t.tp,t.cat),isPnL(t)&&t.tp==='expense'?useKey(t):null,
        cashFlowEntry(t,t.m,t.y),id('l',t.loanId),id('p',t.installmentId),id('tr',t.transferId||t.transferFeeFor)]);
    }
    const unknown=hasUnknownLoanDebt(), groups=nwGroups();
    tables.Position.push([...asOf,groups.cash,groups.inv,assetsTotal(),loansDebt(),depositLiability(),
      totalLiabilities(),unknown?null:netWorth(),unknown,unpostedDeposits().length,future,ST.smsQueue?.length||0,unlinked]);
    for(const a of ST.accounts){
      number(a.initBalance??0);
      if(full){
        const valuation=valLast(a.id);
        const dt=valuation?.at ? valuation.d : null;
        tables.Accounts.push([id('a',a.id),accKind(a)==='invest'?'invest':'cash_bank',!!a.archived,
          calcAccBalance(a.id),...(dt?date(dt.y,dt.m,dt.d):[null,null])]);
      }
    }
    for(const l of ST.loans){
      const key=id('l',l.id), simple=isSimpleLoan(l), dues=loanDueItems(l);
      const unallocated=loanInstallments(l.id).filter(g=>!loanGroupAllocations(g).length).length;
      if(!simple)number(l.remaining);
      tables.Loans.push([key,simple?'simple':'principal',l.active!==false,simple?null:l.remaining,
        optional(l.inst),optional(l.paidBefore),l.historicalUnconfirmed?.length||0,
        dues.length?dues.filter(s=>!s.left).length:null,dues.length?dues.filter(s=>s.left).length:null,
        dues.length?dues.reduce((a,s)=>a+s.left,0):null,unallocated]);
      for(const s of dues)tables.Dues.push([key,id('d',JSON.stringify([l.id,s.id])),...date(s.y,s.m,s.day),
        s.a,s.paid,s.left,s.status,simple?null:s.interest]);
    }
    const index=investmentIndex();
    const periods=new Set([end]);
    for(const key of Object.keys(ST.budgetMonths||{})){
      check(/^1[34]\d{2}_(?:[0-9]|1[01])$/.test(key));
      const [y,m]=key.split('_').map(Number);
      periods.add(y*12+m);
    }
    for(let p=start;p<=end;p++)periods.add(p);
    for(const p of [...periods].sort((a,b)=>a-b)){
      const y=Math.floor(p/12),m=p%12,ym=month(y,m);
      const rows=reportPeriodRows(m,y), breakdown=new Map();
      for(const t of rows.filter(isPnL)){
        const key=category(t.tp,t.cat);
        if(!breakdown.has(key))breakdown.set(key,[ym,key,0,0,0]);
        breakdown.get(key)[t.tp==='income'?2:useKey(t)==='current'?3:4]+=t.a;
      }
      const specific=!!ST.budgetMonths?.[y+'_'+m];
      for(const [cat,cap] of Object.entries(budgetsAt(m,y))){
        const key=category('expense',cat), item=breakdown.get(key);
        tables.Budgets.push([ym,key,number(cap),p>end?null:item?item[3]+item[4]:0,specific?'month':'default']);
      }
      if(p<start||p>end)continue;
      tables.Spending.push(...breakdown.values());
      const {i,e,b}=totals(rows), parts=expenseParts(rows), {principal,unsplit}=homeLoanTotals(rows);
      const interest=sum(rows.filter(t=>t.loanId&&t.installmentId&&isPnL(t)&&t.tp==='expense'));
      const cash=cashFlowSummary(m,y), inv=investMonthRows(m,y,index);
      check(parts.current+parts.durable===e);
      tables.Monthly.push([ym,!rows.length?'no_records':p===end?'partial':'recorded',i,parts.current,
        parts.durable,e,b,principal,interest,unsplit,b-principal-unsplit,cash.incoming,cash.outgoing,cash.net,
        sum(inv.incoming),sum(inv.outgoing),inv.value.reduce((a,t)=>a+signedAmount(t),0),inv.unresolved,assetsAt(m,y,true)]);
    }
    tables.Categories.push(...categories.values());
    // Resolve only the typed placeholders created above, never arbitrary strings from the ledger.
    return (async()=>{
      const keys=[...aliases.values()];
      for(let i=0;i<keys.length;i+=200)await Promise.all(keys.slice(i,i+200).map(async k=>{
        k.value=k.type+'_'+(await hash([salt,k.compound])).slice(0,20);
      }));
      for(const table of Object.values(tables))for(const row of table){
        check(row.length===table[0].length);
        row.forEach((v,i)=>{
          if(typeof v==='number')number(v);
          else if(v!==null && typeof v==='object'){check(aliases.get(v.compound)===v);row[i]=v.value;}
          else check(v===null||typeof v==='string'||typeof v==='boolean');
        });
      }
      return tables;
    })();
  }
  function workbook(tables, scope, timestamp, previous=[]){
    const position=tables.Position[1], ym=position[0].slice(0,7);
    const history=[['month_j','observed_utc','assets','known_liabilities','net_worth'],
      ...previous.slice(1).filter(row=>row[0]!==ym),[ym,timestamp,position[4],position[7],position[8]]];
    const meta=[['field','value'],['schema',schema],['scope',scope],['snapshot_utc',timestamp],
      ['app',APP_VERSION],['currency','TOMAN (10 IRR)'],['as_of_j',position[0]],['as_of_g',position[1]],
      ['coverage','Recorded entries only. Missing periods and blank cells are unknown.'],
      ['warning','Verify snapshot time. Interest is in expense. Unsplit is outside expense.'],
      ['source','Device ledger. Balances include future entries. History is observed, not reconstructed.']];
    for(const [name,rows] of Object.entries({...tables,History:history}))meta.push(['rows_'+name,rows.length-1]);
    return {Meta:meta,...tables,History:history};
  }
  return {collect,workbook,hash,check,schema};
})();
