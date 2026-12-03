const fs = require('node:fs');
const path = require('node:path');
const {setTimeout: sleep} = require('node:timers/promises');
const {chromium} = require('playwright');
const {installStatsHook,startLiveView} = require('./live-view.cjs');

const {CONFIG, ROOT, RUNTIME, PROFILE} = require('./lib/config.cjs');
fs.mkdirSync(RUNTIME,{recursive:true,mode:0o700});
const STATUS=path.join(RUNTIME,'status.json');
let CUTOFF=CONFIG.cutoffAt?Date.parse(CONFIG.cutoffAt):Infinity;
const FREE = /^(?:免费领取|领取)(?:\s*\d+)?$/;
let previous = {};
try {previous=JSON.parse(fs.readFileSync(STATUS));} catch {}
const state = {pid: process.pid, startedAt: new Date().toISOString(), firstStartedAt:previous.firstStartedAt||previous.startedAt,
  state:'starting',cycleCount:previous.cycleCount||0,protectedPreserved:previous.protectedPreserved!==false,
  ...(previous.timerVerifiedAt?{timerVerifiedAt:previous.timerVerifiedAt}:{})};
let context, page;
let liveView, requestedView=null, inspectUntil=0;
let humanUntil=CONFIG.headless?0:Date.now()+CONFIG.manualIdleMs, humanEpoch=0;
let stopped = false;
const labels = new Map([['base:1', '基础包']]);

function isProtected(key, label = '') {
  const type = String(key).split(':')[0];
  return CONFIG.protectedTypes.includes(type) || /同名|姓名|填.*名|namesake|past.?life/i.test(key + ' ' + label)
    ;
}

function timerSeconds(text) {
  return [...text.matchAll(/\b(\d{2}):(\d{2}):(\d{2})\b/g)]
    .map(m => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
}

function writeStatus(patch = {}) {
  Object.assign(state, patch, {heartbeatAt: new Date().toISOString()});
  const temporary = STATUS + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(state, null, 2), {mode: 0o600});
  fs.renameSync(temporary, STATUS);
}

function log(event, extra = {}) {
  console.log(JSON.stringify({at: new Date().toISOString(), event, ...extra}));
}

function withinDeadline() {
  return !stopped && !deadlineReached();
}

function deadlineReached(now = Date.now(), cutoff = CUTOFF) { return now >= cutoff; }

async function snapshot() {
  return page.evaluate(key => {
    const s = JSON.parse(localStorage.getItem(key) || 'null');
    if (!s || !s.packs || !s.level) throw new Error('Saved progress is missing; fresh game refused');
    const active = id => {const e = document.getElementById(id); return !!e && !e.hidden && getComputedStyle(e).display !== 'none';};
    return {
      current: s.currentPack, inventory: s.packs, chests: Number(s.chests || 0), level: s.level.lv,
      home: active('homeView'), market: active('marketView'), result: active('resultView'),
      upgrade: active('levelDialog'), dialog: active('dialog'),
      tray: [...document.querySelectorAll('#tray button')].map(e => ({key: e.dataset.pack, label: e.getAttribute('aria-label') || ''})),
    };
  }, CONFIG.saveKey);
}

async function calm(selector) {
  await page.waitForFunction(selector => {
    if (document.body.classList.contains('chest-collecting')) return false;
    const e = document.querySelector(selector);
    if (!e || e.disabled || !e.getBoundingClientRect().width) return false;
    for (let p = e; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (p.hidden || s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.99) return false;
    }
    return true;
  }, selector, {timeout: 60000});
}

async function waitForHuman(){
  while(withinDeadline()&&Date.now()<humanUntil){
    state.controlMode='manual';state.manualUntil=new Date(humanUntil).toISOString();
    await sleep(300);
  }
  state.controlMode='automatic';state.manualUntil=null;
}

async function click(selector, expectedPack) {
  await waitForHuman();
  if (!withinDeadline()) throw new Error('CUTOFF');
  writeStatus({currentAction: selector});
  for (let attempt = 0; attempt < 4; attempt++) {
    const before = await snapshot();
    if (before.upgrade && !selector.includes('#levelDialogOk')) {await upgradeIfNeeded(); continue;}
    if (selector.includes('#againButton') && !before.result) return false;
    try {
      await calm(selector);
      await waitForHuman();
      const movingPack = selector === '#homeView:not([hidden]) #pouch';
      if (movingPack) {
        const selected = await snapshot();
        if (!expectedPack || selected.current !== expectedPack || isProtected(selected.current, labels.get(selected.current)) || !selected.inventory[expectedPack]) {
          throw new Error('Pack type changed before click; opening refused');
        }
      }
      await page.locator(selector).evaluate(e => e.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'}));
      const uncovered = await page.locator(selector).evaluate(e => {
          const r = e.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return hit === e || e.contains(hit);
        });
      if (!uncovered) {await sleep(200); continue;}
      if (!withinDeadline()) throw new Error('CUTOFF');
      await page.evaluate(()=>{window.__100bcardsAutomationInput=true;});
      try{await page.locator(selector).click({timeout:1500,force:true});}
      finally{await page.evaluate(()=>{window.__100bcardsAutomationInput=false;}).catch(()=>{});}
      await sleep(80);
      return true;
    } catch (error) {
      if (error.message === 'CUTOFF') throw error;
      const after = await snapshot();
      if (after.upgrade && !selector.includes('#levelDialogOk')) {await upgradeIfNeeded(); continue;}
      if (selector.includes('#againButton') && !after.result) return false;
      throw new Error('Action ' + selector + ': ' + error.message.split('\n')[0]);
    }
  }
  throw new Error('Control stayed covered after retries at ' + selector);
}

async function upgradeIfNeeded() {
  const s = await snapshot();
  if (s.upgrade) {
    await click('#levelDialog:not([hidden]) #levelDialogOk');
    await page.waitForFunction(() => !document.getElementById('levelDialog') || document.getElementById('levelDialog').hidden, null, {timeout: 5000});
    return true;
  }
  return false;
}

async function finishResult() {
  let resultSeen = false;
  for (let i = 0; i < 100 && withinDeadline(); i++) {
    const s = await snapshot();
    if (s.upgrade) {await upgradeIfNeeded(); continue;}
    if (s.dialog) throw new Error('Unexpected input dialog preserved without entering or submitting data');
    if (s.result) {
      resultSeen = true;
      const selector = '#resultView:not([hidden]) #againButton';
      await calm(selector);
      await click(selector);
      await sleep(100);
      continue;
    }
    if (resultSeen && s.home) {await sleep(300); await upgradeIfNeeded(); return;}
    await sleep(100);
  }
  if (!withinDeadline()) throw new Error('CUTOFF');
  throw new Error('Pack continuation did not reach the next-pack boundary');
}

async function home() {
  await upgradeIfNeeded();
  const s = await snapshot();
  if (s.result) await finishResult();
  if ((await snapshot()).dialog) throw new Error('Existing input dialog left untouched');
  await click('#homeButton');
  await page.locator('#homeView:not([hidden])').waitFor({state: 'visible'});
  await upgradeIfNeeded();
}

async function claimChests() {
  for (let i = 0; i < 30 && withinDeadline(); i++) {
    await upgradeIfNeeded();
    const s = await snapshot();
    if (!s.chests) return;
    await click('#homeView:not([hidden]) #levelChest');
    await page.waitForFunction(({key, before}) => JSON.parse(localStorage.getItem(key)).chests < before,
      {key: CONFIG.saveKey, before: s.chests}, {timeout: 5000});
    await sleep(250);
  }
}

async function marketClaims() {
  await upgradeIfNeeded();
  await click('#marketButton');
  await page.locator('#marketView:not([hidden])').waitFor({state: 'visible'});
  let count = 0;
  for (let i = 0; i < 100 && withinDeadline(); i++) {
    let target;
    for (const b of await page.locator('#marketView:not([hidden]) button').filter({hasText: FREE}).all()) {
      if (await b.isEnabled()) {target = b; break;}
    }
    if (!target) return count;
    writeStatus({currentAction: 'free_market_claim'});
    await waitForHuman();
    if (!withinDeadline()) throw new Error('CUTOFF');
    await page.evaluate(()=>{window.__100bcardsAutomationInput=true;});
    try{await target.click({timeout:10000});}
    finally{await page.evaluate(()=>{window.__100bcardsAutomationInput=false;}).catch(()=>{});}
    count++;
    await sleep(120);
  }
  throw new Error('Free-market claim limit reached');
}

async function learnLabels(s) {
  for (const p of s.tray) labels.set(p.key, p.label);
}

async function openOne() {
  await upgradeIfNeeded();
  let s = await snapshot();
  await learnLabels(s);
  const eligible = key => s.inventory[key] > 0 && labels.has(key) && !isProtected(key, labels.get(key));
  const key = eligible(s.current) ? s.current : Object.keys(s.inventory).find(eligible);
  if (!key) return false;
  if (!/^[a-zA-Z0-9_:-]+$/.test(key)) throw new Error('Unrecognized pack identifier refused');
  if (s.current !== key) {
    await click('#homeView:not([hidden]) #tray button[data-pack="' + key + '"]');
    await page.waitForFunction(({saveKey, key}) => JSON.parse(localStorage.getItem(saveKey)).currentPack === key,
      {saveKey: CONFIG.saveKey, key}, {timeout: 5000});
    await sleep(400);
  }
  s = await snapshot();
  if (s.current !== key || isProtected(s.current, labels.get(s.current)) || !s.inventory[key]) throw new Error('Pack selection verification failed');
  const heldBefore = Object.fromEntries(Object.entries(s.inventory).filter(([k]) => isProtected(k, labels.get(k))));
  const beforeHuman=humanEpoch;
  await click('#homeView:not([hidden]) #pouch', key);
  await page.waitForFunction(() => ['resultView', 'levelDialog', 'dialog'].some(id => {const e = document.getElementById(id); return e && !e.hidden && getComputedStyle(e).display !== 'none';}),
    null, {timeout: 10000});
  await finishResult();
  const after = await snapshot();
  for (const [held, quantity] of Object.entries(humanEpoch===beforeHuman?heldBefore:{})) {
    if (Number(after.inventory[held] || 0) < quantity) {
      writeStatus({state: 'blocked', protectedPreserved: false});
      throw new Error('PROTECTED_PACK_CHANGED');
    }
  }
  return true;
}

async function cycle() {
  const started = Date.now();
  writeStatus({state: 'working', lastCycleAt: new Date().toISOString(), nextWakeAt: null, lastError: null});
  await home();
  await marketClaims();
  await home();
  while (withinDeadline() && Date.now() - started < CONFIG.cycleBudgetMs) {
    if (requestedView) {await showRequestedView();return {next:Date.now()+60000,complete:false};}
    await claimChests();
    if (await openOne()) continue;
    const got = await marketClaims();
    if (got) {await home(); continue;}
    const s = await snapshot();
    await learnLabels(s);
    const pending = s.chests || Object.entries(s.inventory).some(([k, n]) => n > 0 && labels.has(k) && !isProtected(k, labels.get(k)));
    if (pending) {await home(); continue;}
    const text = await page.locator('#marketView').innerText();
    const timers = timerSeconds(text);
    if (!timers.length) throw new Error('Visible refresh countdown missing');
    const next = Math.min(CUTOFF, Date.now() + Math.max(1, Math.min(...timers)) * 1000 + 3000);
    return {next, complete: true};
  }
  return {next: Math.min(CUTOFF, Date.now() + 1000), complete: false};
}

async function launch() {
  context = await chromium.launchPersistentContext(PROFILE, {
    ...(CONFIG.browserExecutable?{executablePath:CONFIG.browserExecutable}:{}),
    headless: CONFIG.headless,
    reducedMotion: 'reduce',
    chromiumSandbox: true,
    ignoreDefaultArgs: ['--unsafely-disable-devtools-self-xss-warnings', '--disable-client-side-phishing-detection'],
    viewport: CONFIG.headless?{width:1120,height:820}:null,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  });
  if(!CONFIG.headless){
    await context.exposeBinding('__100bcardsHumanTouch',()=>{humanUntil=Date.now()+CONFIG.manualIdleMs;humanEpoch++;writeStatus({controlMode:'manual',manualUntil:new Date(humanUntil).toISOString()});});
    await context.addInitScript(()=>{for(const kind of ['pointerdown','wheel','keydown'])addEventListener(kind,e=>{if(e.isTrusted&&!window.__100bcardsAutomationInput)window.__100bcardsHumanTouch().catch(()=>{});},true);});
  }
  page = context.pages()[0] || await context.newPage();
  // Verify the imported save before loading any game code that could create a new save.
  const blank = route => route.fulfill({status: 200, contentType: 'text/html', body: '<!doctype html><title>Save verification</title>'});
  await page.route(CONFIG.origin + '/**', blank);
  await page.goto(CONFIG.origin, {waitUntil: 'domcontentloaded', timeout: 45000});
  const imported = await page.evaluate(key => {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    return !!localStorage.getItem('__100bcards_auto_imported') && !!saved?.packs && !!saved?.level;
  }, CONFIG.saveKey);
  if (!imported) throw new Error('Original save import marker missing; fresh start refused');
  await page.unroute(CONFIG.origin + '/**', blank);
  await installStatsHook(context);
  await page.goto(CONFIG.origin, {waitUntil: 'domcontentloaded', timeout: 45000});
  await page.locator('#marketButton').waitFor({state: 'attached', timeout: 30000});
  const s = await snapshot();
  if (!s.level || !await page.evaluate(() => localStorage.getItem('__100bcards_auto_imported'))) throw new Error('Original save import marker missing; fresh start refused');
  if(!CONFIG.headless && CONFIG.windowPlacement==='right'){
    const size=await page.evaluate(()=>({w:screen.availWidth,h:screen.availHeight,top:screen.availTop||0}));
    try{const cdp=await context.newCDPSession(page);const {windowId}=await cdp.send('Browser.getWindowForTarget');await cdp.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal'}});await cdp.send('Browser.setWindowBounds',{windowId,bounds:{left:Math.floor(size.w/2),top:size.top,width:Math.floor(size.w/2),height:size.h}});}catch{log('window_position_skipped');}
    await page.locator('#binderButton').evaluate(e=>e.click());
    writeStatus({controlMode:'manual',manualUntil:new Date(humanUntil).toISOString()});
  }
}

async function showRequestedView(){
  if(!requestedView)return;
  const view=requestedView;requestedView=null;
  await upgradeIfNeeded();
  if((await snapshot()).result)await finishResult();
  await click('#'+({home:'homeButton',binder:'binderButton',market:'marketButton',trophy:'trophyButton'}[view]));
  inspectUntil=Date.now()+60000;
}

function initializeDeadline(){
  const file=path.join(RUNTIME,'run.json');
  if(CONFIG.cutoffAt){CUTOFF=Date.parse(CONFIG.cutoffAt);return;}
  let saved;try{saved=JSON.parse(fs.readFileSync(file,'utf8'));}catch{}
  if(saved?.cutoffAt&&Number.isFinite(Date.parse(saved.cutoffAt))){CUTOFF=Date.parse(saved.cutoffAt);return;}
  CUTOFF=Date.now()+CONFIG.runHours*3600000;
  fs.writeFileSync(file,JSON.stringify({startedAt:new Date().toISOString(),cutoffAt:new Date(CUTOFF).toISOString()}),{mode:0o600});
}

async function main() {
  if (process.argv.includes('--status')) {console.log(fs.readFileSync(STATUS, 'utf8')); return;}
  initializeDeadline();
  if (deadlineReached()) {writeStatus({state: 'stopped', stoppedAt: new Date().toISOString(), nextWakeAt: null}); return;}
  const verifyTimer = process.argv.includes('--verify-timer');
  let timerTestPending = verifyTimer && !state.timerVerifiedAt;
  let next = Date.now();
  const heartbeat = setInterval(() => writeStatus(), 10000);
  heartbeat.unref();
  process.on('SIGTERM', () => {stopped = true;});
  process.on('SIGINT', () => {stopped = true;});
  try {
    await launch();
    liveView=await startLiveView({getPage:()=>page,getStatus:()=>state,runtime:RUNTIME,
      requestView:async view=>{requestedView=view;if(state.state==='sleeping')await showRequestedView();}});
    writeStatus({saveVerified: true});
    while (withinDeadline()) {
      if (Math.max(next,inspectUntil,humanUntil) > Date.now()) {
        writeStatus({state: 'sleeping', nextWakeAt: new Date(next).toISOString()});
        while (withinDeadline() && Date.now() < Math.max(next,inspectUntil,humanUntil)) await sleep(500);
      }
      if (!withinDeadline()) break;
      try {
        const result = await cycle();
        state.cycleCount++;
        if (timerTestPending) {next = Math.min(CUTOFF, Date.now() + 5000); timerTestPending = false; state.timerTestScheduledAt = new Date(next).toISOString();}
        else {next = result.next; if (verifyTimer && !state.timerVerifiedAt) state.timerVerifiedAt = new Date().toISOString();}
        writeStatus({lastCycleComplete: result.complete, lastCycleFinishedAt: new Date().toISOString()});
        log('cycle_finished', {complete: result.complete, nextWakeAt: new Date(next).toISOString()});
        if (process.argv.includes('--once')) break;
      } catch (error) {
        if (error.message === 'CUTOFF') break;
        if (error.message === 'PROTECTED_PACK_CHANGED' || /input dialog/.test(error.message)) throw error;
        const message = error.message.split('\n')[0].slice(0, 180);
        let ui = null;
        try {ui = await page.evaluate(() => {
          const ids = ['homeButton','marketButton','pouch','againButton','levelDialogOk'];
          return ids.map(id => {const e = document.getElementById(id); if (!e) return {id, exists:false};const r=e.getBoundingClientRect();const cover=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);const ancestors=[];for(let p=e;p&&ancestors.length<4;p=p.parentElement){const s=getComputedStyle(p);ancestors.push({id:p.id,hidden:p.hidden,events:s.pointerEvents,display:s.display});}return {id,rect:{x:r.x,y:r.y,w:r.width,h:r.height},scrollY,viewportHeight:innerHeight,coverId:cover?.id,coverTag:cover?.tagName,ancestors};});
        });} catch {}
        writeStatus({state: 'recovering', lastError: message, lastErrorUI: ui});
        log('recovering', {error: message});
        await sleep(2000);
        await page.reload({waitUntil: 'domcontentloaded', timeout: 45000});
        next = Date.now() + 1000;
      }
    }
    writeStatus({state: 'stopped', stoppedAt: new Date().toISOString(), nextWakeAt: null});
  } finally {clearInterval(heartbeat);if(liveView)await liveView.close(); if (context) await context.close();}
}

module.exports = {isProtected, timerSeconds, deadlineReached};
if (require.main === module) main().catch(error => {
  const message = error.message.split('\n')[0].slice(0, 180);
  writeStatus({state: 'blocked', lastError: message});
  log('blocked', {error: message});
  process.exitCode = /PROTECTED_PACK_CHANGED|input dialog|fresh start refused/.test(message) ? 0 : 1;
});
