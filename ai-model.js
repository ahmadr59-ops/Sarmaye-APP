// A read-only adapter for Sarmaye's accounting core. No storage, network or UI.
const SarmayeModel = (() => {
  'use strict';
  const schema = 'sarmaye/1';
  const bytes = new TextEncoder();
  const check = (ok, code='data') => { if (!ok) throw Error(code); };
  // Diagnostic messages use fixed labels and row numbers only, never raw ledger values.
  class LedgerIssue extends Error {}
  function requireField(valid, location, reason) {
    if(!valid)throw new LedgerIssue(location+' · '+reason);
  }
  const sum = rows => rows.reduce((a,t)=>a+t.a,0);
  const two = n => String(n).padStart(2,'0');
  const month = (y,m) => y+'-'+two(m+1);
  const dates = new Map();
  function date(y,m,d,location='تاریخ دستگاه') {
    requireField(Number.isInteger(y) && y>=1380 && y<1500 && Number.isInteger(m) && m>=0 && m<12 &&
      Number.isInteger(d) && d>=1 && d<=jMaxDay(m,y),location,'تاریخ شمسی نامعتبر است');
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
    requireField(dates.has(key),location,'تبدیل تاریخ به میلادی ممکن نشد');
    return [key, dates.get(key)];
  }
  async function hash(value) {
    const digest=await crypto.subtle.digest('SHA-256',bytes.encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  }
  function unique(rows,label){
    const ids=new Set();
    for(const [index,row] of rows.entries()){
      const where=label+' '+(index+1);
      requireField(typeof row.id==='string' && row.id,where,'شناسه معتبر نیست');
      requireField(!ids.has(row.id),where,'شناسه تکراری است');
      ids.add(row.id);
    }
    return ids;
  }
  // Accept only structured scalar values. Never pass a source object to the writer.
  function number(n,where) {
    requireField(Number.isFinite(n),where,'عدد معتبر نیست');
    return n;
  }
  // Serialize only after the core has finished its arithmetic. Use the shortest
  // round-trip representation of the stored Number if Sheets may round it.
  function sheetNumber(n,where) {
    number(n,where);
    if(Math.abs(n)>=1e15 || Number(n.toPrecision(15))!==n)return String(n);
    return n;
  }
  const optional = (n,where)=> n==null ? null : number(n,where);
  // Use exactly the groups and active allocations shown by the app. A receipt can
  // contain two postings, cover several dues, or predate this schedule entirely.
  function appendLoan(tables,id,l,where,asOf){
    const key=id('l',l.id), simple=isSimpleLoan(l), dues=loanDueItems(l);
    const dueKey=d=>id('d',JSON.stringify([l.id,d]));
    const matchKey=d=>[d.y,d.m,d.day,d.a].join('/');
    const matches=new Map(), applied=new Map();
    for(const d of dues)matches.set(matchKey(d),(matches.get(matchKey(d))||0)+1);
    const payments=loanInstallments(l.id);
    let recorded=0,amount=0,unassigned=0,unassignedAmount=0,withoutDue=0,excluded=0;
    for(const g of payments){
      const links=loanGroupAllocations(g), total=loanGroupAmount(g);
      if(!links.length)withoutDue++;
      // Dues reflect the plan including future postings. Cash rows follow Transactions.
      if(!g.rows.every(t=>reportRecorded(t))){excluded++;continue;}
      const sameDate=g.rows.every(t=>t.y===g.y&&t.m===g.m&&t.day===g.day);
      const sameAccount=g.rows.every(t=>t.accId===g.accId);
      const prior=g.rows.some(t=>Array.isArray(t.priorDueAllocations)&&t.priorDueAllocations.length);
      recorded++;amount+=total;
      if(!links.length){unassigned++;unassignedAmount+=total;}
      if(tables.LoanPayments){
        const payment=id('p',g.id);
        const split=g.unsplit===0;
        tables.LoanPayments.push([key,payment,...(sameDate?date(g.y,g.m,g.day,where):[null,null]),
          sameAccount?id('a',g.accId):null,total,split||g.principal?g.principal:null,
          split||g.interest?g.interest:null,g.unsplit,g.rows.length,links.length,sum(links),
          links.length?'allocated':prior?'prior_plan':'unallocated',
          !sameDate||!sameAccount||sum(g.rows)!==total||(!split&&!!(g.principal||g.interest))]);
        for(const a of links)tables.LoanAllocations.push([key,payment,dueKey(a.dueId),a.a]);
      }
      for(const a of links)applied.set(a.dueId,(applied.get(a.dueId)||0)+a.a);
    }
    const progress=loanProgress(l), principal=confirmedPrincipal(l);
    const paid=dues.filter(s=>!s.left).length, hasPlan=dues.length>0;
    let pastDue=0,similar=0;
    for(const [i,s] of dues.entries()){
      const dt=date(s.y,s.m,s.day,where+'، سررسید');
      const overdue=s.left>0&&dt[0]<asOf[0], match=matches.get(matchKey(s))>1;
      if(overdue)pastDue++;
      if(match)similar++;
      tables.Dues.push([key,dueKey(s.id),...dt,s.a,s.paid,s.left,s.status,simple?null:s.interest,
        i+1,s.number??null,match,overdue,applied.get(s.id)||0]);
    }
    const received=simple&&l.receivedDate;
    tables.Loans.push([key,simple?'simple':'principal',l.active!==false,simple?principal?.value??null:(l.remaining??null),
      optional(l.inst,where),optional(l.paidBefore,where),l.historicalUnconfirmed?.length||0,
      hasPlan?paid:null,hasPlan?progress.remaining:null,hasPlan?dues.reduce((a,s)=>a+s.left,0):null,
      withoutDue,principal?new Date(l.bankPrincipal.at).toISOString():null,
      simple?l.totalInstallments??null:null,hasPlan?dues.length:null,
      hasPlan?progress.total:null,hasPlan?progress.paid:null,progress.knownHistory,
      hasPlan?dues.filter(d=>d.status==='partial').length:null,hasPlan?pastDue:null,hasPlan?similar:null,
      recorded,amount,unassigned,unassignedAmount,excluded,simple?l.receivedAmount??null:null,
      ...(received?date(received.y,received.m,received.d,where):[null,null])]);
  }
  function collect(scope, salt){
    check(['summary','full'].includes(scope) && ST.schemaVersion===2 && SCHEMA_VERSION===2,'schema');
    const full=scope==='full', now=todayYMD(), end=now.y*12+now.m;
    const accounts=unique(ST.accounts,'حساب'), loans=unique(ST.loans,'وام');
    unique(ST.tx,'تراکنش');
    try{validateLoanSchedules(ST);}
    catch{throw new LedgerIssue('برنامهٔ وام یا تخصیص پرداخت به قسط را بررسی کنید.');}
    const aliases=new Map();
    function id(type,key){
      if(key==null || key==='')return null;
      requireField(typeof key==='string' || Number.isSafeInteger(key),'ارتباط رکوردها','نوع شناسه معتبر نیست');
      const compound=JSON.stringify([type,key]);
      if(!aliases.has(compound)) aliases.set(compound,{type,compound});
      return aliases.get(compound);
    }
    // Configured labels only. Never fall back to a description or a raw category key.
    let masked=0;
    function label(name){
      if(typeof name!=='string'||!name.trim())return null;
      const clean=name.trim().normalize('NFKC').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'');
      if(clean.length>100||/^[=+@-]|https?:\/\/|@|(?:^|\s)رمز|شماره حساب|شماره کارت|کد تأیید/i.test(clean)||clean.replace(/\D/gu,'').length>=6||(clean.match(/\p{Nd}/gu)||[]).length>=6){
        masked++;return null;
      }
      return clean;
    }
    const categories=new Map();
    function category(tp,key){
      const token=id(tp==='income'?'ic':'ec',key);
      if(token && !categories.has(token)){
        const name=ST.cats[tp].find(c=>c.id===key)?.n || (Object.hasOwn(SYS_CATS,key)?SYS_CATS[key].n:null);
        categories.set(token,[token,tp,label(name)]);
      }
      return token;
    }
    for(const tp of ['income','expense'])for(const c of ST.cats[tp])category(tp,c.id);
    const asOf=date(now.y,now.m,now.d);
    const tables={
      Monthly:[['jalali_month','coverage','income','current','durable','expense','surplus','principal','interest_in_expense','unsplit','after_installments','cash_in','cash_out','cash_net','invest_in','invest_out','revaluation','unresolved_invest','assets_observed']],
      Position:[['as_of_j','as_of_g','cash_bank','investments','assets','known_loan_principal','deposits','known_liabilities','net_worth','unknown_principal','unposted_deposits','future_rows_in_balances','sms_pending','unlinked_rows']],
      Loans:[['loan','tracking','active','principal_left','installment','paid_before','unconfirmed','paid_tracked','open_dues','scheduled_left','unscheduled_receipts','principal_confirmed_utc',
        'total_installments','plan_count','app_total','app_paid','known_history','partial_count','past_due_count','matching_due_rows',
        'payment_count','payment_amount','unallocated_count','unallocated_amount','future_groups_excluded','received_amount','received_j','received_g']],
      Dues:[['loan','due','due_j','due_g','amount','paid','left','status','planned_interest',
        'plan_order','installment_number','same_date_amount','past_due','allocated_to_date']],
      Budgets:[['jalali_month','category','cap','spent','basis']],
      Categories:[['id','type','label']],
      Spending:[['jalali_month','category','income','current','durable']]
    };
    if(full){
      tables.LoanPayments=[['loan','payment','date_j','date_g','account','amount','principal','interest','unsplit',
        'transaction_count','due_count','allocated','allocation_status','needs_review']];
      tables.LoanAllocations=[['loan','payment','due','amount']];
      tables.Accounts=[['account','kind','archived','balance','valuation_j','valuation_g']];
      tables.Transactions=[['id','date_j','date_g','account','direction','amount','nature','category','expense_use','cash_flow','loan','installment','transfer_or_fee']];
    }
    const kinds=['operating','opening','transfer','fx','deposit','pendingReceipt','loanDisbursement','loanPrincipal','loanUnsplit','revaluation'];
    let start=end, future=0,unlinked=0,unlinkedLoans=0,missingPrincipal=0;
    for(const [index,t] of ST.tx.entries()){
      const where='تراکنش '+(index+1);
      const n=t.isTransfer&&!internalLeg(t)?'fx':natureOf(t), dt=date(t.y,t.m,t.day,where);
      requireField(kinds.includes(n) && ['income','expense'].includes(t.tp),where,'نوع تراکنش پشتیبانی نمی‌شود');
      requireField(number(t.a,where)>=0,where,'مبلغ منفی است');
      requireField(!(t.isTransfer && isPnL(t)),where,'انتقال با درآمد یا هزینه تداخل دارد');
      requireField(!t.expenseUse || ['current','durable'].includes(t.expenseUse),where,'نوع هزینه معتبر نیست');
      // The core keeps receipts when the original loan is no longer in the list.
      // Preserve their accounting nature without assigning them to a new loan.
      if(t.loanId && !loans.has(t.loanId))unlinkedLoans++;
      if(!reportRecorded(t)){future++;continue;}
      if(!accounts.has(t.accId))unlinked++;
      start=Math.min(start,t.y*12+t.m);
      if(full) tables.Transactions.push([id('tx',t.id),...dt,id('a',t.accId),t.tp,t.a,n,
        category(t.tp,t.cat),isPnL(t)&&t.tp==='expense'?useKey(t):null,
        cashFlowEntry(t,t.m,t.y),id('l',t.loanId),id('p',t.installmentId),id('tr',t.transferId||t.transferFeeFor)]);
    }
    for(const [index,loan] of ST.loans.entries()){
      if(isSimpleLoan(loan))continue;
      if(loan.remaining==null){
        if(loan.active!==false)missingPrincipal++;
      }else number(loan.remaining,'ماندهٔ وام '+(index+1));
    }
    const unknown=hasUnknownLoanDebt() || unlinkedLoans>0 || missingPrincipal>0;
    const deposits=DepositReview.compare();
    const groups=nwGroups();
    tables.Position.push([...asOf,groups.cash,groups.inv,assetsTotal(),loansDebt(),depositLiability(),
      totalLiabilities(),unknown||deposits.pending?null:netWorth(),unknown,unpostedDeposits().length,future,ST.smsQueue?.length||0,unlinked]);
    for(const [index,a] of ST.accounts.entries()){
      const where='حساب '+(index+1);
      number(a.initBalance??0,where);
      if(full){
        const valuation=valLast(a.id);
        const dt=valuation?.at ? valuation.d : null;
        tables.Accounts.push([id('a',a.id),accKind(a)==='invest'?'invest':'cash_bank',!!a.archived,
          calcAccBalance(a.id),...(dt?date(dt.y,dt.m,dt.d,where):[null,null])]);
      }
    }
    ST.loans.forEach((loan,index)=>appendLoan(tables,id,loan,'وام '+(index+1),asOf));
    const index=investmentIndex();
    const periods=new Set([end]);
    for(const key of Object.keys(ST.budgetMonths||{})){
      requireField(/^1[34]\d{2}_(?:[0-9]|1[01])$/.test(key),'بودجه','دورهٔ ماهانه معتبر نیست');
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
        tables.Budgets.push([ym,key,number(cap,'بودجهٔ '+ym),p>end?null:item?item[3]+item[4]:0,specific?'month':'default']);
      }
      if(p<start||p>end)continue;
      tables.Spending.push(...breakdown.values());
      const {i,e,b}=totals(rows), parts=expenseParts(rows), {principal,unsplit}=homeLoanTotals(rows);
      const interest=sum(rows.filter(t=>t.loanId&&t.installmentId&&isPnL(t)&&t.tp==='expense'));
      const cash=cashFlowSummary(m,y), inv=investMonthRows(m,y,index);
      // Positive expense sums can differ by accumulation order. For integer
      // amounts in the safe range the two sums must still match exactly.
      const integerExpenses=rows.every(t=>t.tp!=='expense'||!isPnL(t)||Number.isSafeInteger(t.a));
      const tolerance=integerExpenses && Number.isSafeInteger(e) ? 0 :
        (rows.length+2)*Number.EPSILON*Math.abs(e);
      requireField(Math.abs(parts.current+parts.durable-e)<=tolerance,
        'گزارش '+ym,'جمع هزینه‌ها تطابق ندارد');
      tables.Monthly.push([ym,!rows.length?'no_records':p===end?'partial':'recorded',i,parts.current,
        parts.durable,e,b,principal,interest,unsplit,b-principal-unsplit,cash.incoming,cash.outgoing,cash.net,
        sum(inv.incoming),sum(inv.outgoing),inv.value.reduce((a,t)=>a+signedAmount(t),0),inv.unresolved,assetsAt(m,y,true)]);
    }
    if(unlinkedLoans || missingPrincipal){
      tables.Quality=[['unlinked_loan_rows','active_loans_missing_principal','warning'],
        [unlinkedLoans,missingPrincipal,'Loan history is incomplete. Do not infer missing balances or net worth.']];
    }
    tables.Categories.push(...categories.values());
    const simple=ST.loans.filter(l=>isSimpleLoan(l)&&!confirmedPrincipal(l)&&(loanDueItems(l).some(s=>s.left>0)||l.historicalUnconfirmed?.length));
    const allocations=ST.loans.reduce((n,l)=>n+loanInstallments(l.id).filter(g=>!loanGroupAllocations(g).length).length,0);
    tables.Checks=[['unlinked_accounts','unknown_simple_principal','payments_without_due','masked_labels','pending_amlak','pending_sarafi','deposit_difference','amlak_utc','sarafi_utc','opening_deposit_included','unassigned_deposits','property_deposit_differences','pending_receipts'],
      [unlinked,simple.length,allocations,masked,ST.amlakOutbox?.length||0,ST.sarafiOutbox?.length||0,
       Number.isFinite(ST.amlakDep?.total)?ST.amlakDep.total-depositLiability():null,
       ...[ST.amlakDep?.at,ST.sarafiAt].map(v=>Number.isSafeInteger(v)&&v>0&&v<8640000000000000?new Date(v).toISOString():null),
       (ST.depositOpenings||[]).reduce((s,r)=>s+r.amount,0),deposits.unassigned,deposits.different,deposits.pending]];
    tables.FxFlows=[['month_j','to_exchange','from_exchange']];
    tables.Adjustments=[['month_j','manual_balance_correction','manual_valuation','sarafi','other_revaluation']];
    for(const [ym] of tables.Monthly.slice(1)){
      const [y,m]=ym.split('-').map(Number), amounts=[0,0,0,0];
      for(const t of reportPeriodRows(m-1,y))if(natureOf(t)==='revaluation')
        amounts[t.balanceCorrection?0:t.valManual?1:t.sarafi?2:3]+=signedAmount(t);
      const fx=reportPeriodRows(m-1,y).filter(t=>t.isTransfer&&!internalLeg(t));
      tables.FxFlows.push([ym,...['expense','income'].map(tp=>fx.filter(t=>t.tp===tp).reduce((s,t)=>s+t.a,0))]);
      tables.Adjustments.push([ym,...amounts]);
    }
    if(typeof Wealth!=='undefined')Object.assign(tables,Wealth.exportTables());
    // Resolve only the typed placeholders created above, never arbitrary strings from the ledger.
    return (async()=>{
      const keys=[...aliases.values()];
      for(let i=0;i<keys.length;i+=200)await Promise.all(keys.slice(i,i+200).map(async k=>{
        k.value=k.type+'_'+(await hash([salt,k.compound])).slice(0,20);
      }));
      for(const [name,table] of Object.entries(tables))for(const [index,row] of table.entries()){
        check(row.length===table[0].length);
        row.forEach((v,i)=>{
          if(typeof v==='number')row[i]=sheetNumber(v,name+' · '+(index+1)+' · '+table[0][i]);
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
    const meta=[['field','value'],['schema',schema],['revision','1.5'],['scope',scope],['snapshot_utc',timestamp],
      ['app',APP_VERSION],['currency','TOMAN (10 IRR)'],['as_of_j',position[0]],['as_of_g',position[1]],
      ['amount_encoding','TOMAN amounts can be numbers or numeric text (including exponent notation). Parse both as decimals before summing. Source values reflect app precision.'],
      ['valuation','Valuation.covered_assets is a gross subtotal through today. partial excludes accounts. review requires reconciliation. book uses ledger only. mixed replaces priced balances once. Do not add Position or property to these amounts.'],
      ['coverage','Recorded entries only. Missing periods and blank cells are unknown.'],
      ['warning','Verify snapshot time. Interest is in expense. Unsplit is outside expense.'],
      ['source','Device ledger. Balances include future entries. History is observed, not reconstructed.']];
    meta.push(['loan_counts','app_paid = paid_tracked + known paid_before - unconfirmed. When known_history is false, progress covers the plan only. Historical counts are not cash.'],
      ['loan_plan','Dues.paid includes future postings. allocated_to_date excludes future groups. same_date_amount is a review flag only. scheduled_left includes any scheduled interest.']);
    if(scope==='full')meta.push(['loan_links','Join LoanPayments.payment to Transactions.installment within loan. LoanAllocations maps each payment to Dues.due. Never add these views together.'],
      ['loan_receipts','Payment groups of listed loans only. prior_plan and unallocated have no current due. Never infer matches or split unsplit amounts. Check needs_review and future_groups_excluded.']);
    for(const [name,rows] of Object.entries({...tables,History:history}))meta.push(['rows_'+name,rows.length-1]);
    if(tables.Quality)meta.push(['incomplete_loans',true]);
    return {Meta:meta,...tables,History:history};
  }
  return {collect,workbook,hash,check,schema,LedgerIssue,date};
})();
