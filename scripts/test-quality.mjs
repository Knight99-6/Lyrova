// 音质档位迁移测试：已删假档位 low/higher 映射到真实档位，
// 其余值原样保留，避免菜单把已删档位又加回来。
// 跑法：node scripts/test-quality.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/quality.ts',
  '--outDir', path.join(os.tmpdir(), 'quality-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { normalizeQuality, qualityLabel } = await import(pathToFileURL(path.join(os.tmpdir(), 'quality-out', 'quality.js')).href);
import { readFileSync } from 'node:fs';

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

check(normalizeQuality('low') === 'standard', 'low 迁移到 standard');
check(normalizeQuality('higher') === 'high', 'higher 迁移到 high');
check(normalizeQuality('standard') === 'standard', 'standard 原样');
check(normalizeQuality('high') === 'high', 'high 原样');
check(normalizeQuality('lossless') === 'lossless', 'lossless 原样');
check(normalizeQuality('hires') === 'hires', 'hires 原样');
check(normalizeQuality('auto') === 'auto', 'auto 原样');
check(normalizeQuality('') === 'auto', '空值回 auto');
check(normalizeQuality(undefined) === 'auto', 'undefined 回 auto');
check(normalizeQuality(' HIGH ') === 'high', '大小写与空格规范化');

check(qualityLabel('auto') === '自动', 'auto 中文标签');
check(qualityLabel('standard') === '标准 128k', 'standard 中文标签');
check(qualityLabel('high') === '高品质 320k', 'high 中文标签');
check(qualityLabel('lossless') === '无损', 'lossless 中文标签');
check(qualityLabel('hires') === 'Hi-Res 无损', 'hires 中文标签');
check(qualityLabel('low') === '标准 128k', 'low 迁移后中文标签');
check(!/[a-z]/.test(qualityLabel('weird')), '未知档位不露英文');
// 播放栏音质按钮常驻：无歌曲空栏也渲染 qualityButton，不再以
// qualityResolved 为条件（captain：一开始就露出来）。
const pb = readFileSync('src/components/PlayerBar.tsx', 'utf8');
check(pb.includes('pb-empty-hint') && pb.includes('{qualityButton}'), '空播放栏渲染音质按钮');
check(!pb.includes('{p.qualityResolved && ('), '音质按钮不以已解析为条件');
check(pb.includes('qualityLabel(p.qualityResolved || selectedQuality)'), '标签中文且未解析显示设置档位');

if (failures > 0) {
  console.error(`${failures} 个失败`);
  process.exit(1);
}
console.log('全部通过');
