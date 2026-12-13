// 返回上一级导航栈测试（captain 定）：下钻压栈、逐级
// 返回、栈空回主页、同页不重复压；接线靠源码断言。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/navStack.ts',
  '--outDir', path.join(os.tmpdir(), 'nav-stack-out'),
  '--module', 'esnext', '--target', 'es2020',
  '--moduleResolution', 'bundler', '--skipLibCheck', '--ignoreConfig',
], { stdio: 'inherit' });
const { pushNav, popNav } = await import(pathToFileURL(path.join(os.tmpdir(), 'nav-stack-out', 'navStack.js')).href);

let failures = 0;
const check = (c, m) => { if (!c) { failures++; console.error('FAIL:', m); } else console.log('ok:', m); };
const home = { name: 'home' }, my = { name: 'my' };
const pl = { name: 'playlist', id: '1', title: '单' };
const artist = { name: 'artist', id: '2', title: '歌手' };
const album = { name: 'album', id: '3', title: '专' };

// 我的音乐 -> 歌单 -> 歌手 -> 专辑，逐级返回原路
let stack = [];
stack = pushNav(stack, my, pl);
stack = pushNav(stack, pl, artist);
stack = pushNav(stack, artist, album);
let r = popNav(stack, home); check(r.view === artist, '专辑返回歌手页');
r = popNav(r.stack, home); check(r.view === pl, '歌手返回歌单页');
r = popNav(r.stack, home); check(r.view === my, '歌单返回我的音乐不回主页');
r = popNav(r.stack, home); check(r.view === home, '栈空回主页兜底');
check(pushNav([], pl, { ...pl }).length === 0, '同页不重复压栈');

const app = readFileSync('src/App.tsx', 'utf8').replace(/\r\n/g, '\n');
const views = readFileSync('src/components/Views.tsx', 'utf8').replace(/\r\n/g, '\n');
check(!views.includes('返回首页') && !views.includes('返回搜索'), '无写死返回首页/搜索');
check((views.match(/onClick=\{onBack\}>← 返回</g) || []).length === 3, '歌单/歌手/相似三处返回上一级');
check(app.includes('setNavStack([])'), '侧栏一级页清栈');
check(app.includes('searchVisited'), '搜索页保活返回不丢结果');
if (failures) process.exit(1);
console.log('nav-stack all ok');
