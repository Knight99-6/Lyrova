// 「下一首播放」纯逻辑 + 接线测试：插入/挪位/已是下一首/
// 当前歌本身/同 id 不同来源，及 player 锁定与按钮接线。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const out = path.join(os.tmpdir(), 'play-next-out');
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/playNext.ts',
  '--outDir', out, '--module', 'esnext', '--target', 'es2020',
  '--moduleResolution', 'bundler', '--skipLibCheck', '--ignoreConfig',
], { stdio: 'inherit' });
const { insertPlayNext, sameSongIdentity } = await import(pathToFileURL(path.join(out, 'playNext.js')).href);
let failures = 0;
const check = (c, m) => { if (!c) { failures++; console.error('FAIL:', m); } else console.log('ok:', m); };
const song = (id, source) => ({ id, name: id, artist: '', album: '', duration: 1, source });
const ids = (q) => q.map((s) => s.id).join(',');

const q = [song('a'), song('b'), song('c'), song('d')];
let r = insertPlayNext(q, 1, song('x'));
check(ids(r.queue) === 'a,b,x,c,d' && r.index === 1 && r.at === 2 && r.changed, '新歌插到当前歌正后面');
r = insertPlayNext(q, 1, song('d'));
check(ids(r.queue) === 'a,b,d,c' && r.index === 1 && r.at === 2 && r.changed, '队列后面的歌挪过来不重复');
r = insertPlayNext(q, 2, song('a'));
check(ids(r.queue) === 'b,c,a,d' && r.index === 1 && r.at === 2 && r.changed, '队列前面的歌挪过来当前 index 跟修正');
r = insertPlayNext(q, 1, song('c'));
check(ids(r.queue) === 'a,b,c,d' && r.at === 2 && !r.changed, '已经是下一首原样不改顺序');
r = insertPlayNext(q, 1, song('b'));
check(ids(r.queue) === 'a,b,c,d' && r.at === 1 && !r.changed, '就是当前歌原样 at=index');
r = insertPlayNext(q, 3, song('x'));
check(ids(r.queue) === 'a,b,c,d,x' && r.at === 4, '当前是最后一首插到队尾');
r = insertPlayNext([], -1, song('x'));
check(ids(r.queue) === 'x' && r.index === 0 && r.at === 0, '没在播队列只留这首');
check(sameSongIdentity(song('a', 'qq'), song('a', 'qq')) && !sameSongIdentity(song('a', 'qq'), song('a', 'netease')), '同 id 不同来源算不同歌');
r = insertPlayNext([song('a'), song('x', 'qq'), song('c')], 0, song('x', 'netease'));
check(r.queue.length === 4 && r.at === 1 && r.queue[1].source === 'netease', '同 id 异源当新歌插入不挪旧的');
check(ids(q) === 'a,b,c,d', '不改原队列数组');

const player = fs.readFileSync('src/lib/player.tsx', 'utf8').replace(/\r\n/g, '\n'); // Windows CRLF checkout
const actions = fs.readFileSync('src/components/SongActions.tsx', 'utf8');
const views = fs.readFileSync('src/components/Views.tsx', 'utf8');
const queuePanel = fs.readFileSync('src/components/QueuePanel.tsx', 'utf8');
check(player.includes('const playNext = useCallback') && player.includes('pinnedNextRef'), 'player 下一首播放+锁定接线');
check(player.includes('const pinnedIdx = pinnedNextIndex(s.queue, base);\n    if (pinnedIdx !== null)'), 'next() 锁定优先于随机/单曲循环');
check(player.includes('const nextIdx = pinnedIdx ?? nextAutoIndex'), '预载改预载锁定的下一首');
check(actions.includes('export function PlayNextButton') && actions.includes('已设下一首'), '下一首按钮带反馈');
check(views.includes('<PlayNextButton song={song} />'), '歌曲行有下一首按钮');
check(queuePanel.includes('<PlayNextButton song={s} compact />'), '队列面板有下一首按钮（图标化）');
if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
