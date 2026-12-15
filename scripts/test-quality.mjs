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

const { normalizeQuality, qualityLabel, networkQualityCap, applyNetworkQuality } = await import(pathToFileURL(path.join(os.tmpdir(), 'quality-out', 'quality.js')).href);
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

// 弱网自动降
check(networkQualityCap(null) === null, '读不到网络不封顶');
check(networkQualityCap({ effectiveType: '4g', downlink: 20 }) === null, '好网不封顶');
check(networkQualityCap({ effectiveType: '2g' }) === 'standard', '2G 封顶标准');
check(networkQualityCap({ saveData: true, effectiveType: '4g' }) === 'standard', '省流封顶标准');
check(networkQualityCap({ effectiveType: '3g' }) === 'high', '3G 封顶高品质');
check(networkQualityCap({ effectiveType: '4g', downlink: 3 }) === 'lossless', '低带宽封顶无损');
check(applyNetworkQuality('hires', { effectiveType: '3g' }) === 'high', 'Hi-Res 弱网降高品质');
check(applyNetworkQuality('standard', { effectiveType: '2g' }) === 'standard', '已是低档不升不降');
check(applyNetworkQuality('auto', { effectiveType: '2g' }) === 'standard', '自动弱网降标准');
check(applyNetworkQuality('hires', { effectiveType: '2g' }, false) === 'hires', '关开关不降');
check(applyNetworkQuality('hires', null) === 'hires', '无网络信息不降');
const pl = readFileSync('src/lib/player.tsx', 'utf8');
check(pl.includes('applyNetworkQuality(quality, currentNetworkInfo()'), '取链走弱网封顶');
check(pl.includes('quality_network_auto'), '弱网开关存设置');
const vw = readFileSync('src/components/Views.tsx', 'utf8');
check(vw.includes('弱网自动降音质'), '设置页有弱网开关');

if (failures > 0) {
  console.error(`${failures} 个失败`);
  process.exit(1);
}
console.log('全部通过');
