const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const {CONFIG, PROFILE} = require('./lib/config.cjs');

function readImport(file) {
  const input = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (input.origin && input.origin !== CONFIG.origin) throw new Error('Save origin mismatch');
  const value = input.storage?.[CONFIG.saveKey] ?? JSON.stringify(input);
  const save = JSON.parse(value);
  if (!Array.isArray(save.keys) || !save.packs || !Number.isInteger(save.level?.lv) || !Number.isInteger(save.draws)) throw new Error('Invalid game save');
  return {value, save};
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('Usage: npm run import-save -- PATH_TO_SAVE_JSON');
  const {value, save} = readImport(path.resolve(file));
  const context = await chromium.launchPersistentContext(PROFILE, {
    ...(CONFIG.browserExecutable ? {executablePath: CONFIG.browserExecutable} : {}),
    headless: true, chromiumSandbox: true,
    ignoreDefaultArgs: ['--unsafely-disable-devtools-self-xss-warnings', '--disable-client-side-phishing-detection'],
  });
  try {
    const page = context.pages()[0] || await context.newPage();
    // A blank same-origin response lets storage be imported before any game code runs.
    await context.route(CONFIG.origin + '/**', route => route.fulfill({status: 200, contentType: 'text/html', body: '<!doctype html><title>Save import</title>'}));
    await page.goto(CONFIG.origin);
    await page.evaluate(({key, value}) => {
      const current = localStorage.getItem(key);
      if (current && current !== value) throw new Error('Profile already contains a different save; use a separate dataDirectory');
      localStorage.setItem(key, value);
      localStorage.setItem('__100bcards_auto_imported', '1');
      if (localStorage.getItem(key) !== value) throw new Error('Save import verification failed');
    }, {key: CONFIG.saveKey, value});
    console.log(JSON.stringify({imported: true, originalProgressPreserved: true, level: save.level.lv}));
  } finally { await context.close(); }
}

module.exports = {readImport};
if (require.main === module) main().catch(error => {console.error(error.message); process.exitCode = 1;});
