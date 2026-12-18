import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const svg = fs.readFileSync(path.join(dir, '..', 'public', 'icons', 'icon.svg'), 'utf8');
const edge = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = await puppeteer.launch({ executablePath: edge, headless: true, defaultViewport: { width: 512, height: 512, deviceScaleFactor: 1 } });
try {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><body style="margin:0;background:transparent"><div style="width:512px;height:512px">' + svg.replace(/<svg /, '<svg width="512" height="512" ') + '</div>');
  const png = await page.screenshot({ type: 'png', omitBackground: true, clip: { x: 0, y: 0, width: 512, height: 512 } });
  fs.mkdirSync(path.join(dir, 'build'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'build', 'icon.png'), png);
  console.log('icon', png.length);
} finally { await browser.close(); }
