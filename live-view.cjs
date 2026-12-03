const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const statsHook = `
window.__100bcardsReadStats = () => {
  const keys = save.keys.slice();
  const tiers = RARITIES.map(r => ({tier:r.key,count:0}));
  const urNames = [];
  for (const key of keys) {
    const tier = keyTier(key); tiers[tier].count++;
    if (tier === 4 && urNames.length < 12) {
      const name = nameOf(loadCollectedPerson(key));
      if (!urNames.includes(name)) urNames.push(name);
    }
  }
  return {asOf:new Date().toISOString(),level:save.level.lv,packsOpened:save.draws,
    collected:keys.length,distinctPeople:new Set(keys.map(k=>k.split(':')[0])).size,
    tiers,urNames,retained:Object.entries(save.packs).map(([key,count])=>({key,name:packKind(key).name,count})),
    chests:save.chests};
};
`;

async function installStatsHook(context) {
  await context.route('https://100bcards.com/**', async route => {
    if (!['document', 'script'].includes(route.request().resourceType())) return route.continue();
    const response = await route.fetch();
    const text = await response.text();
    if (!text.includes('let save=load();')) return route.fulfill({response});
    await route.fulfill({response, body:text.replace('let save=load();', 'let save=load();' + statsHook)});
  });
}

async function startLiveView({getPage, getStatus, requestView, runtime}) {
  const token = crypto.randomBytes(24).toString('base64url');
  let port;
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.headers.host !== '127.0.0.1:' + port || !url.pathname.startsWith('/' + token + '/')) {res.writeHead(404);return res.end();}
    const action = url.pathname.slice(token.length + 2);
    try {
      if (!action) {
        res.setHeader('Content-Type','text/html;charset=utf-8');
        return res.end(`<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>1000亿分之一 · 只读实时画面</title>
<style>body{margin:0;background:#eeeae1;font:14px system-ui;color:#30273c}header{position:sticky;top:0;padding:10px 12px;background:#f6f2e8;z-index:2;display:flex;align-items:center;gap:7px;flex-wrap:wrap}button{padding:7px 12px;border:1px solid #bca976;border-radius:8px;background:white;cursor:pointer}#note{font-size:12px;color:#756b73}img{display:block;width:100%;height:auto}#summary{padding:10px 14px;background:#fffaf0;line-height:1.7}</style>
<header><strong>只读实时画面</strong><button onclick="nav('binder')">图鉴</button><button onclick="nav('home')">主页</button><button onclick="nav('market')">市场</button><button onclick="nav('trophy')">奖杯</button><span>截图不能点击；操作游戏请使用真实浏览器窗口。</span><span id="note">连接中…</span></header><div id="summary"></div><img id="frame" alt="当前游戏页面截图">
<script>const base=location.pathname;let busy=false;async function refresh(){if(busy)return;busy=true;try{const r=await fetch(base+'frame?t='+Date.now());if(r.ok){const b=await r.blob();const old=frame.src;frame.src=URL.createObjectURL(b);if(old.startsWith('blob:'))URL.revokeObjectURL(old)}const s=await fetch(base+'status').then(r=>r.json());note.textContent=s.state==='working'?'自动程序运行中':'按刷新时间等待'}catch{note.textContent='连接暂时中断，正在重连'}finally{busy=false}}async function nav(view){await fetch(base+'nav',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({view})});note.textContent='正在切换画面';refresh()}async function stats(){try{const s=await fetch(base+'stats').then(r=>r.json());if(!s.tiers)return;summary.textContent='等级 '+s.level+' · 已开 '+s.packsOpened+' 包 · 收录 '+s.collected+' 份档案　'+s.tiers.map(t=>t.tier+' '+t.count).join(' / ')}catch{}}refresh();stats();setInterval(refresh,2000);setInterval(stats,30000);</script></html>`);
      }
      const page = getPage();
      if (!page || !page.url().startsWith('https://100bcards.com/')) {res.writeHead(503);return res.end('Game is loading');}
      if (action === 'frame') {res.setHeader('Content-Type','image/jpeg');return res.end(await page.screenshot({type:'jpeg',quality:80}));}
      if (action === 'status') {res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(getStatus()));}
      if (action === 'stats') {res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(await page.evaluate(()=>window.__100bcardsReadStats())));}
      if (action === 'nav' && req.method === 'POST') {
        let body='';for await (const part of req) {body+=part;if(body.length>200)throw Error('Request too large');}
        const {view} = JSON.parse(body);
        if (!['home','binder','market','trophy'].includes(view)) throw Error('Unsupported view');
        await requestView(view);res.writeHead(202);return res.end('Requested');
      }
      res.writeHead(404);res.end();
    } catch {res.writeHead(503);res.end('Game is updating');}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  port=server.address().port;
  const url='http://127.0.0.1:'+port+'/'+token+'/';
  fs.writeFileSync(path.join(runtime,'view.json'),JSON.stringify({url,pid:process.pid}),{mode:0o600});
  return {url,close:()=>new Promise(resolve=>server.close(resolve))};
}

module.exports = {installStatsHook,startLiveView};
