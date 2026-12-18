import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const dir = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
export const electron = require(path.join(dir, 'node_modules', 'electron'));
export const appDir = dir;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function reporter() {
  const r = { failed: 0, passed: 0 };
  r.check = (name, ok, extra) => {
    console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : ''));
    if (ok) r.passed++; else r.failed++;
  };
  return r;
}

export async function launchApp({ url, port = 9461, args = [], env = {}, data } = {}) {
  const userData = data || fs.mkdtempSync(path.join(os.tmpdir(), 'flimbus-desktop-'));
  const testPort = port + 1000;
  const exe = process.env.FLIMBUS_EXE || '';
  const proc = spawn(exe || electron, [...(exe ? [] : [dir]), '--remote-debugging-port=' + port, ...args], {
    env: { ...process.env, FLIMBUS_URL: url, FLIMBUS_USER_DATA: userData, FLIMBUS_TEST: String(testPort), ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let log = '';
  let seq = 0;
  const waiters = new Map();
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });
  const exited = new Promise((r) => proc.on('exit', r));
  let sock = null;
  const connect = async () => {
    for (let i = 0; i < 60 && !sock; i++) {
      sock = await new Promise((resolve) => {
        const c = net.connect(testPort, '127.0.0.1');
        c.once('connect', () => resolve(c));
        c.once('error', () => resolve(null));
      });
      if (!sock) await sleep(250);
    }
    if (!sock) return;
    let buf = '';
    sock.setEncoding('utf8');
    sock.on('error', () => {});
    sock.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try { const m = JSON.parse(line); const w = waiters.get(m.id); if (w) { waiters.delete(m.id); w(m.v); } } catch {}
      }
    });
  };
  const cmd = (name, extra = {}, timeout = 6000) => new Promise((resolve, reject) => {
    const id = ++seq;
    const t = setTimeout(() => { waiters.delete(id); reject(new Error('no answer to ' + name)); }, timeout);
    waiters.set(id, (v) => { clearTimeout(t); resolve(v); });
    try { sock.write(JSON.stringify({ cmd: name, id, ...extra }) + '\n'); } catch (e) { clearTimeout(t); reject(e); }
  });
  let browser = null;
  for (let i = 0; i < 50 && !browser; i++) {
    try { browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:' + port, defaultViewport: null }); } catch { await sleep(400); }
  }
  if (!browser) { proc.kill(); throw new Error('could not attach to the app\n' + log); }
  await connect();
  let page = null;
  for (let i = 0; i < 60 && !page; i++) {
    page = (await browser.pages()).find((p) => p.url().startsWith(url));
    if (!page) await sleep(300);
  }
  if (!page) { proc.kill(); throw new Error('app page not found | ' + log.slice(-1200)); }
  const state = () => cmd('state');
  const stop = async () => {
    try { await browser.disconnect(); } catch {}
    try { await cmd('quit', {}, 2500); } catch {}
    await Promise.race([exited, sleep(4000)]);
    try { proc.kill(); } catch {}
    await sleep(400);
    if (!data) { try { fs.rmSync(userData, { recursive: true, force: true }); } catch {} }
  };
  return { proc, page, browser, cmd, state, stop, log: () => log, userData, exited, alive: () => proc.exitCode === null };
}
