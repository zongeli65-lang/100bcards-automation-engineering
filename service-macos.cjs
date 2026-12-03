const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {ROOT, DATA} = require('./lib/config.cjs');
const LABEL = 'local.100bcards-automation-engineering';
const domain = 'gui/' + process.getuid?.();
const file = path.join(os.homedir(), 'Library/LaunchAgents', LABEL + '.plist');
const xml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function command(args, optional = false) {
  const result = spawnSync('/bin/launchctl', args, {encoding:'utf8'});
  if (result.status && !optional) throw new Error(result.stderr.trim() || 'launchctl failed');
  return result;
}
function main() {
  if (process.platform !== 'darwin') throw new Error('launchd service management is macOS-only; use npm start on other platforms');
  const action = process.argv[2];
  if (action === 'status') {const r=command(['print', domain+'/'+LABEL],true);process.stdout.write(r.stdout||r.stderr);process.exitCode=r.status;return;}
  if (action === 'stop') {command(['bootout', domain+'/'+LABEL]);console.log('Service stopped; game data retained');return;}
  if (action === 'remove') {command(['bootout',domain+'/'+LABEL],true);if(fs.existsSync(file))fs.unlinkSync(file);console.log('Service registration removed; game data retained');return;}
  if (action !== 'install') throw new Error('Usage: npm run service -- install|status|stop|remove');
  if (command(['print',domain+'/'+LABEL],true).status===0) throw new Error('Service already exists; stop it before installing again');
  const logs=path.join(DATA,'logs');fs.mkdirSync(logs,{recursive:true,mode:0o700});
  const args=['/usr/bin/caffeinate','-i',process.execPath,path.join(ROOT,'worker.cjs')];
  const env={PATH:process.env.PATH||'/usr/bin:/bin',CARDS_AUTO_DATA_DIR:DATA};
  if(process.env.CARDS_AUTO_CONFIG)env.CARDS_AUTO_CONFIG=path.resolve(process.env.CARDS_AUTO_CONFIG);
  const plist=`<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string><key>ProgramArguments</key><array>${args.map(s=>'<string>'+xml(s)+'</string>').join('')}</array>
<key>WorkingDirectory</key><string>${xml(ROOT)}</string><key>RunAtLoad</key><true/><key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>ThrottleInterval</key><integer>30</integer><key>ExitTimeOut</key><integer>20</integer>
<key>StandardOutPath</key><string>${xml(path.join(logs,'stdout.log'))}</string><key>StandardErrorPath</key><string>${xml(path.join(logs,'stderr.log'))}</string>
<key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k,v])=>'<key>'+xml(k)+'</key><string>'+xml(v)+'</string>').join('')}</dict></dict></plist>`;
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,plist,{mode:0o600});
  command(['bootstrap',domain,file]);console.log('Installed '+LABEL);
}
try{main();}catch(error){console.error(error.message);process.exitCode=1;}
