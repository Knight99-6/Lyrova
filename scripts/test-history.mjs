// 播放历史/搜索历史入口与清空按钮断言（captain 要加，两样原本已有，
// 缺清空/单条删除）。
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const app = readFileSync('src/App.tsx', 'utf8');
const views = readFileSync('src/components/Views.tsx', 'utf8');
const api = readFileSync('src/lib/api.ts', 'utf8');

assert.match(app, /播放历史/, '侧栏要有播放历史入口');
assert.match(app, /HistoryView/, '播放历史页要挂上');
assert.match(views, /最近搜索/, '搜索页要显示最近搜索');
assert.match(views, /removeSearchHistory/, '搜索记录要能单条删');
assert.match(views, /clearSearchHistory/, '搜索记录要能清空');
assert.match(views, /clearHistory/, '播放历史要能清空');
assert.match(api, /clearSearchHistory.*DELETE/s, 'api 清空搜索历史走 DELETE');
assert.match(api, /clearHistory.*DELETE/s, 'api 清空播放历史走 DELETE');
console.log('history ok');

// 历史搜索：纯过滤逻辑 + 界面接线
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/historySearch.ts', '--outDir', path.join(os.tmpdir(), 'history-search-out'),
  '--module', 'esnext', '--target', 'es2020', '--moduleResolution', 'bundler',
  '--skipLibCheck', '--ignoreConfig'], { stdio: 'inherit' });
const { filterHistoryByQuery } = await import(pathToFileURL(path.join(os.tmpdir(), 'history-search-out', 'historySearch.js')).href);
const rows = [
  { name: 'Call your name', artist: '泽野弘之', album: 'OST' },
  { name: 'Avid', artist: 'SawanoHiroyuki', album: '86' },
  { name: '江南', artist: '林俊杰', album: '第二天堂' },
];
assert.equal(filterHistoryByQuery(rows, '').length, 3, '空搜索全部');
assert.equal(filterHistoryByQuery(rows, 'avid')[0].name, 'Avid', '歌名大小写不敏感');
assert.equal(filterHistoryByQuery(rows, '林俊杰')[0].name, '江南', '按歌手搜');
assert.equal(filterHistoryByQuery(rows, 'call 泽野').length, 1, '多词全部命中');
assert.equal(filterHistoryByQuery(rows, '不存在').length, 0, '搜不到为空');
assert.match(views, /在历史里搜歌名、歌手、专辑/, '历史页有搜索框');
assert.match(views, /api\.history\(500\)/, '历史取 500 条供搜索');
console.log('history search ok');

// 搜索历史无服务器等效：导出/导入备份文件合并去重，
// 明说没有云服务器、不会自动跨设备同步，不假装云同步。
assert.match(views, /没有云服务器/, '明说无云服务器');
assert.match(views, /不会自动跨设备同步/, '明说不能自动跨设备');
assert.match(views, /不假装云同步/, '不假装云同步');
assert.match(views, /导出备份文件/, '搜索历史可导出备份文件');
assert.match(views, /导入备份合并/, '搜索历史可导入备份合并');
assert.match(views, /mergeSearchHistory\(current, imported\)/, '导入与本机合并去重');
assert.match(views, /kind: 'search-history'/, '搜索历史备份带 kind');
assert.match(views, /不是搜索历史备份/, '导入错文件明说');
assert.match(views, /\/api\/search-history/, '导入走现有 sidecar 搜索历史接口');
console.log('search-history backup ok');
