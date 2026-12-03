const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {isProtected, timerSeconds, deadlineReached} = require('./worker.cjs');
const {decode} = require('./extract-save.cjs');
const {startLiveView} = require('./live-view.cjs');

async function main() {
  for(const key of ['past:1','namesake:1'])assert.equal(isProtected(key),true);
  assert.equal(isProtected('new:1','需要填写姓名'),true);
  for(const key of ['base:1','goldFamous:1','th:3'])assert.equal(isProtected(key),false);
  assert.deepEqual(timerSeconds('基础包 00:02:03 货架 00:14:59'),[123,899]);
  assert.deepEqual(timerSeconds('80级可免费领取'),[]);
  const end=Date.parse('2030-01-01T00:00:00Z');
  assert.equal(deadlineReached(end-1,end),false);assert.equal(deadlineReached(end,end),true);
  assert.equal(decode(Buffer.concat([Buffer.from([1]),Buffer.from('save-key','latin1')])),'save-key');
  assert.equal(decode(Buffer.concat([Buffer.from([0]),Buffer.from('原存档','utf16le')])),'原存档');
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'100bcards-test-'));let view;
  try{
    const local=path.join(temp,'config.json');const data=path.join(temp,'data');
    fs.writeFileSync(local,JSON.stringify({cutoffAt:'2000-01-01T00:00:00Z',dataDirectory:data}));
    const child=spawnSync(process.execPath,['worker.cjs'],{cwd:__dirname,env:{...process.env,CARDS_AUTO_CONFIG:local,CARDS_AUTO_DATA_DIR:data},encoding:'utf8'});
    assert.equal(child.status,0,child.stderr);
    assert.equal(JSON.parse(fs.readFileSync(path.join(data,'runtime/status.json'))).state,'stopped');
    assert.equal(fs.existsSync(path.join(data,'profile')),false,'Expired run must not launch a browser');
    let navigation=null;
    view=await startLiveView({runtime:temp,getStatus:()=>({state:'sleeping'}),requestView:async v=>{navigation=v;},getPage:()=>({url:()=> 'https://100bcards.com/',screenshot:async()=>Buffer.from('frame'),evaluate:async()=>({collected:0,tiers:[]})})});
    assert.equal((await fetch(view.url+'status')).status,200);
    assert.equal((await fetch(new URL('/not-authorized/',view.url))).status,404);
    assert.equal((await fetch(view.url+'frame')).headers.get('cache-control'),'no-store');
    await fetch(view.url+'nav',{method:'POST',body:JSON.stringify({view:'binder'})});assert.equal(navigation,'binder');
    const bad=await fetch(view.url+'nav',{method:'POST',body:JSON.stringify({view:'arbitrary-code'})});assert.notEqual(bad.status,202);
  }finally{if(view)await view.close();fs.rmSync(temp,{recursive:true,force:true});}
  console.log('PASS: protected packs, timer parsing, exact cutoff, save encoding, local-view access and navigation');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
