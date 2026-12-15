// CI 前端测试包装：失败时把 FAIL 行发 ::error:: annotation，
// 公开 annotations API 可查（Actions 日志需登录，公开仓也看不到）。
import { spawnSync } from 'node:child_process';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const r = spawnSync(npm, ['test'], { encoding: 'utf8', shell: process.platform === 'win32' });
process.stdout.write(r.stdout || '');
process.stderr.write(r.stderr || '');
const code = r.status ?? 1;
if (code !== 0 && process.env.GITHUB_ACTIONS === 'true') {
  const lines = `${r.stdout || ''}\n${r.stderr || ''}`.split('\n')
    .filter((l) => /FAIL|项失败|Error/.test(l)).slice(0, 20)
    .map((l) => l.trim()).join(' | ') || 'npm test failed without FAIL lines';
  console.log(`::error title=Frontend tests failure::${lines.replace(/%/g, '%25')}`);
}
process.exit(code);
