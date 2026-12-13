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
