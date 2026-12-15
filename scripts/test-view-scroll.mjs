// 每页独立滚动位置：FM 滚下去不串到首页，切回 FM 恢复原位。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/viewScroll.ts',
  '--outDir', path.join(os.tmpdir(), 'view-scroll-out'),
  '--module', 'esnext', '--target', 'es2020',
  '--moduleResolution', 'bundler', '--skipLibCheck', '--ignoreConfig',
], { stdio: 'inherit' });
const { viewScrollKey, ViewScrollMemory } = await import(pathToFileURL(path.join(os.tmpdir(), 'view-scroll-out', 'viewScroll.js')).href);

let failures = 0;
const check = (c, m) => { if (!c) { failures++; console.error('FAIL:', m); } else console.log('ok:', m); };

const mem = new ViewScrollMemory();
const fm = viewScrollKey({ name: 'fm' });
const home = viewScrollKey({ name: 'home' });
check(mem.restore(home) === 0, '没滚过的页从顶部开始');
mem.save(fm, 1200);
check(mem.restore(home) === 0, 'FM 滚动不串到首页');
check(mem.restore(fm) === 1200, '切回 FM 恢复原位');
mem.save(home, 300);
check(mem.restore(fm) === 1200 && mem.restore(home) === 300, '两页位置互不影响');
check(viewScrollKey({ name: 'playlist', id: '1' }) !== viewScrollKey({ name: 'playlist', id: '2' }), '不同歌单分开记');
mem.save(fm, -50);
check(mem.restore(fm) === 0, '负值钳到顶部');

const app = readFileSync('src/App.tsx', 'utf8');
check(app.includes('ViewScrollMemory') && app.includes('mainRef'), 'App 已接滚动记忆');
check(app.includes('onScroll'), '滚动时保存当前页位置');

if (failures) process.exit(1);
console.log('view-scroll tests passed');
