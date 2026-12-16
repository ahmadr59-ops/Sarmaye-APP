// Only Google receives the selected projection. The OAuth token stays in the caller's closure.
const SarmayeDrive = (()=>{
  'use strict';
  const {check,hash,workbook}=SarmayeModel;
  const mime='application/vnd.google-apps.spreadsheet';
  const files='https://www.googleapis.com/drive/v3/files';
  const sheets='https://sheets.googleapis.com/v4/spreadsheets/';
  const fields='id,mimeType,ownedByMe,shared,trashed,appProperties,driveId,permissions(type,role,deleted)';
  const validId=id=>typeof id==='string' && /^[a-zA-Z0-9_-]{8,180}$/.test(id);
  const nonce=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  function assertPrivate(file, config){
    check(validId(file.id) && file.id===config.file && file.mimeType===mime && file.trashed===false,'missing');
    check(file.ownedByMe===true && file.shared===false && !file.driveId &&
      file.appProperties?.sarmayeExport===config.tag && file.permissions?.length===1 &&
      file.permissions[0].type==='user' && file.permissions[0].role==='owner' && !file.permissions[0].deleted,'privacy');
  }
  function cell(v){
    if(v===null)return {};
    if(typeof v==='number')return {userEnteredValue:{numberValue:v}};
    if(typeof v==='boolean')return {userEnteredValue:{boolValue:v}};
    check(typeof v==='string','schema');
    return {userEnteredValue:{stringValue:v}};
  }
  // Old tab IDs are a generation guard. A second writer deleting an already
  // replaced tab invalidates its entire batch. No separate clear/append step.
  function batch(tables,oldIds){
    const used=new Set(oldIds);
    function newId(){
      let n;
      do {n=crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;}while(used.has(n));
      used.add(n);return n;
    }
    const guard=newId();
    const requests=[{addSheet:{properties:{sheetId:guard,title:'Stage_'+guard}}},
      ...oldIds.map(sheetId=>({deleteSheet:{sheetId}}))];
    for(const [title,rows] of Object.entries(tables)){
      const sheetId=newId(), width=rows[0].length;
      const gridProperties={rowCount:Math.max(rows.length,2),columnCount:width,frozenRowCount:1};
      requests.push({addSheet:{properties:{sheetId,title,gridProperties}}},
        {updateCells:{start:{sheetId,rowIndex:0,columnIndex:0},rows:rows.map(r=>({values:r.map(cell)})),fields:'userEnteredValue'}},
        {repeatCell:{range:{sheetId,startRowIndex:0,endRowIndex:1},cell:{userEnteredFormat:{
          backgroundColor:{red:0.07,green:0.25,blue:0.45},textFormat:{bold:true,foregroundColor:{red:1,green:1,blue:1}}
        }},fields:'userEnteredFormat(backgroundColor,textFormat)'}},
        {updateDimensionProperties:{range:{sheetId,dimension:'COLUMNS',startIndex:0,endIndex:width},
          properties:{pixelSize:220},fields:'pixelSize'}});
      if(title==='Meta')requests.push({updateDimensionProperties:{range:{sheetId,dimension:'COLUMNS',startIndex:1,endIndex:2},
        properties:{pixelSize:680},fields:'pixelSize'}});
    }
    requests.push({deleteSheet:{sheetId:guard}});
    return {requests};
  }
  function decode(data){
    const tables=Object.create(null), ids=[];
    check(data.sheets?.length,'conflict');
    for(const sheet of data.sheets){
      const {title,sheetId}=sheet.properties;
      check(Number.isInteger(sheetId) && !Object.hasOwn(tables,title),'conflict');
      ids.push(sheetId);
      const rows=(sheet.data?.[0]?.rowData||[]).map(row=>(row.values||[]).map(c=>{
        const v=c.userEnteredValue;
        if(!v)return null;
        check(!Object.hasOwn(v,'formulaValue'),'conflict');
        return v.stringValue??v.numberValue??v.boolValue??null;
      }));
      const width=rows[0]?.length||0;
      for(const row of rows){
        check(row.length<=width,'conflict');
        while(row.length<width)row.push(null);
      }
      tables[title]=rows;
    }
    return {tables,ids};
  }
  async function publish({config,token,tables,scope,manual,persist,guard,onController}){
    check(/^[0-9a-f]{32}$/.test(config.tag),'config');
    async function request(url,body){
      guard();
      const controller=new AbortController();
      onController(controller);
      const timer=setTimeout(()=>controller.abort(),30000);
      try{
        const res=await fetch(url,{headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},
          method:body?'POST':'GET',body,signal:controller.signal,cache:'no-store',credentials:'omit',
          redirect:'error',referrerPolicy:'no-referrer'});
        guard();
        if(!res.ok)throw Error(({401:'auth',403:'denied',404:'missing',409:'conflict',429:'retry'})[res.status]||
          (res.status>=500?'retry':'rejected'));
        const json=await res.json();
        guard();return json;
      }catch(e){
        if(e.name==='AbortError'||e.name==='TypeError'||e.name==='SyntaxError')throw Error('retry');
        throw e;
      }finally{clearTimeout(timer);onController(null);}
    }
    function save(change){guard();Object.assign(config,change);persist();}
    if(!config.file){
      if(config.creating){
        // A creation response could have got lost. Never create another file on retry.
        const q=encodeURIComponent("appProperties has { key='sarmayeExport' and value='"+config.tag+"' } and trashed=false");
        const list=await request(files+'?spaces=drive&fields=nextPageToken,files(id)&q='+q);
        check(list.files?.length===1&&!list.nextPageToken,'missing');
        save({file:list.files[0].id,creating:false});
      }else{
        save({creating:true});
        const made=await request(files+'?fields=id',JSON.stringify({name:'Sarmaye AI · '+config.tag.slice(0,8),
          mimeType:mime,appProperties:{sarmayeExport:config.tag}}));
        check(validId(made.id),'missing');
        save({file:made.id,creating:false});
      }
    }
    check(validId(config.file),'config');
    const url=sheets+config.file;
    const inspect=async()=>assertPrivate(await request(files+'/'+config.file+'?fields='+fields),config);
    const read=async()=>decode(await request(url+'?fields=sheets(properties(sheetId,title),data(rowData(values(userEnteredValue))))'));
    await inspect();
    const current=await read();
    const digest=await hash(current.tables);
    const accept=(info,modified)=>save({last:{...info,modified,verified:new Date().toISOString()},pending:null});
    const verifyTime=async()=>{
      const file=await request(files+'/'+config.file+'?fields='+fields+',modifiedTime');
      assertPrivate(file,config);
      check(Number.isFinite(Date.parse(file.modifiedTime)),'retry');
      return file.modifiedTime;
    };
    if(config.pending?.digest===digest){
      accept(config.pending,await verifyTime());
    }else if(config.last){
      check(config.last.digest===digest,'conflict');
    }else{
      check(current.ids.length===1 && !Object.values(current.tables)[0].length,'conflict');
    }
    const content=await hash([SarmayeModel.schema,scope,tables]);
    if(config.last?.content===content&&!manual&&!config.pending){
      accept(config.last,await verifyTime());
      return;
    }
    const timestamp=new Date().toISOString();
    const next=workbook(tables,scope,timestamp,current.tables.History);
    const body=JSON.stringify(batch(next,current.ids));
    check(new TextEncoder().encode(body).length<=8000000,'size');
    const pending={digest:await hash(next),content,timestamp,scope};
    await inspect();
    save({pending});
    await request(url+':batchUpdate',body);
    const verified=await read();
    check(await hash(verified.tables)===pending.digest,'conflict');
    accept(pending,await verifyTime());
  }
  return {publish,batch,decode,assertPrivate,validId,nonce};
})();
