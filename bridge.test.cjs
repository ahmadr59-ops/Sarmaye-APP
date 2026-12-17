const {execFileSync:cmd,spawn}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
if(process.env.GITHUB_EVENT_NAME!=='push'||process.env.GITHUB_REF_NAME!=='feature/amlak-1.15')process.exit(0);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'suite-'));
const opts={cwd:dir,stdio:'inherit'};
const a=path.join(dir,'Amlak-APP');
cmd('npm',['install','--ignore-scripts','--no-save','--no-audit','--prefix',dir,'playwright@1.56.1'],opts);
cmd('git',['init','-q',a],opts);
cmd('git',['-C',a,'fetch','--depth=1','https://github.com/ahmadr59-ops/Amlak-APP.git','33b7418a09a7796495ae7bd73950d4286d23176e'],opts);
cmd('git',['-C',a,'checkout','-q','FETCH_HEAD'],opts);
fs.symlinkSync(process.cwd(),path.join(dir,'Sarmaye-APP'));
const server=spawn('python3',['-m','http.server','8250','--bind','127.0.0.1'],{cwd:dir,stdio:'ignore'});
try{
 cmd('sleep',['1']);
 const env={...process.env,TEST_PATH:'/Amlak-APP/',CHROME:'/usr/bin/google-chrome'};
 for (const test of ['regression','investment','portfolio']){
   if(fs.existsSync(path.join(a,'tests',test+'.cjs')))cmd(process.execPath,['tests/'+test+'.cjs'],{cwd:a,env,stdio:'inherit',timeout:110000});
 }
 cmd(path.join(dir,'node_modules','.bin','playwright'),['install','--with-deps','webkit'],opts);
 cmd(process.execPath,['tests/portfolio.cjs'],{cwd:a,env:{...env,WEBKIT:'1'},stdio:'inherit',timeout:110000});
}finally{server.kill();}
