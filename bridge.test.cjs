const assert=require('node:assert/strict');
const {execFileSync:cmd,spawn}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
if(process.env.GITHUB_EVENT_NAME!=='push'||process.env.GITHUB_REF_NAME!=='fix/portfolio-pairing-24.66.1')process.exit(0);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'suite-'));
const opts={cwd:dir,stdio:'inherit'};
const a=path.join(dir,'Amlak-APP');
cmd('npm',['install','--ignore-scripts','--no-save','--no-audit','--prefix',dir,'playwright@1.56.1'],opts);
cmd('git',['init','-q',a],opts);
cmd('git',['-C',a,'fetch','--depth=1','https://github.com/ahmadr59-ops/Amlak-APP.git','32c29842608477c593e10e01a70a8a06aabb0802'],opts);
cmd('git',['-C',a,'checkout','-q','FETCH_HEAD'],opts);
const filename=path.join(a,'tests','portfolio.cjs');
const touch=fs.readFileSync(filename,'utf8').replace("document.getElementById('book-key').value=code;await Suite.pair();",`
 });
 await s.locator('#book-key').fill('C1-abc');
 await s.locator('#book-pair').tap();
 assert.match(await s.locator('#book-error').innerText(),/۴۶/);
 await s.locator('#book-key').fill('\u200f'+code+'\u200e');
 await s.locator('#book-pair').tap();
 await s.waitForFunction(()=>Suite.current()?.read && !document.querySelector('#book-key'),null,{timeout:10000});
 assert.match(await s.locator('#book-connect').innerText(),/تبادل تأیید شد/);
 console.log('Mobile touch: short code feedback, RTL paste, valid code and confirmed exchange passed');
 await s.evaluate(async code=>{
`);
assert.ok(touch.includes('Mobile touch:'));
fs.writeFileSync(filename,touch);

fs.symlinkSync(process.cwd(),path.join(dir,'Sarmaye-APP'));
const server=spawn('python3',['-m','http.server','8250','--bind','127.0.0.1'],{cwd:dir,stdio:'ignore'});
try{
 cmd('sleep',['1']);
 const env={...process.env,TEST_PATH:'/Amlak-APP/',CHROME:'/usr/bin/google-chrome'};
 for (const test of ['portfolio']){
   if(fs.existsSync(path.join(a,'tests',test+'.cjs')))cmd(process.execPath,['tests/'+test+'.cjs'],{cwd:a,env,stdio:'inherit',timeout:110000});
 }
 // Use a matching WebKit distribution on new GitHub-hosted Ubuntu runners.
 const clean=path.join(dir,'web');fs.mkdirSync(clean);
 for(const [src,dst] of [[a,'Amlak-APP'],[process.cwd(),'Sarmaye-APP']]){
   const to=path.join(clean,dst);fs.mkdirSync(to);
   for(const f of fs.readdirSync(src))if(/^[^./]+[.](js|html|woff2|ttf|png|json)$/.test(f))fs.copyFileSync(path.join(src,f),path.join(to,f));
 }
 fs.copyFileSync(path.join(a,'tests','portfolio.cjs'),path.join(clean,'portfolio.cjs'));
 cmd('docker',['run','--rm','--network=none','--shm-size=1gb','-e','WEBKIT=1','-v',clean+':/run-test:ro','-v',path.join(dir,'node_modules')+':/node_modules:ro','-w','/run-test','mcr.microsoft.com/playwright:v1.56.1-noble','bash','-c','python3 -m http.server 8250 --bind 127.0.0.1 >/dev/null 2>&1 & sleep 1; node portfolio.cjs'],{...opts,timeout:210000});
}finally{server.kill();}
