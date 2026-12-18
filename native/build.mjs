import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(dir, 'bin', 'flimbus-audio.exe');
const src = path.join(dir, 'flimbus-audio.cpp');

if (process.argv.includes('--if-missing') && fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs) {
  console.log('flimbus-audio.exe is up to date');
  process.exit(0);
}

function candidates() {
  const list = ['g++'];
  const pk = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const d of fs.readdirSync(pk)) {
      const p = path.join(pk, d, 'mingw64', 'bin', 'g++.exe');
      if (fs.existsSync(p)) list.push(p);
    }
  } catch {}
  return list;
}

fs.mkdirSync(path.dirname(out), { recursive: true });
for (const gpp of candidates()) {
  const r = spawnSync(gpp, ['-O2', '-s', '-static', '-static-libgcc', '-static-libstdc++', '-o', out, src, '-lole32', '-lmmdevapi', '-luuid'], { stdio: 'inherit' });
  if (r.status === 0) { console.log('built ' + out); process.exit(0); }
}
console.error('could not build flimbus-audio.exe: install MinGW-w64 g++ or keep the committed binary');
process.exit(1);
