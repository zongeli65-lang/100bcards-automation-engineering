const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ClassicLevel } = require('classic-level');

function decode(value) {
  if (value[0] === 0) return value.subarray(1).toString('utf16le');
  if (value[0] === 1) return value.subarray(1).toString('latin1');
  throw new Error('Unknown Chromium string encoding');
}

async function main() {
  const args = process.argv.slice(2);
  if(args.length!==2) throw new Error('Usage: node extract-save.cjs SOURCE_LEVELDB OUTPUT_JSON');
  const source = args[0];
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), '100bcards-save-'));
  const prefix = Buffer.from('_https://100bcards.com\0');
  let db;
  try {
    for (const item of fs.readdirSync(source)) {
      if (/^(CURRENT|MANIFEST-\d+|\d+\.(log|ldb|sst))$/.test(item)) {
        fs.copyFileSync(path.join(source, item), path.join(temporary, item));
      }
    }
    db = new ClassicLevel(temporary, {keyEncoding: 'buffer', valueEncoding: 'buffer', createIfMissing: false});
    await db.open();
    const storage = {};
    for await (const [key, value] of db.iterator()) {
      if (key.subarray(0, prefix.length).equals(prefix)) {
        const name=decode(key.subarray(prefix.length));
        if(name==='human-archive-pixel-2') storage[name]=decode(value);
      }
    }
    if (!Object.keys(storage).length) throw new Error('Original game save not found; refusing a fresh game');
    const output = path.resolve(args[1]);
    if(fs.existsSync(output)) throw new Error('Output exists; choose a new backup filename');
    fs.writeFileSync(output, JSON.stringify({origin: 'https://100bcards.com', storage}), {mode: 0o600});
    const summary = Object.entries(storage).map(([key, value]) => {
      let fields = [];
      try { fields = Object.keys(JSON.parse(value)); } catch {}
      return {key, bytes: Buffer.byteLength(value), fields};
    });
    console.log(JSON.stringify({saved: true, entries: summary}));
  } finally {
    if (db) await db.close();
    fs.rmSync(temporary, {recursive: true, force: true});
  }
}

module.exports={decode};
if(require.main===module)main().catch(error => { console.error(error.message); process.exitCode = 1; });
