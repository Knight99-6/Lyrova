import { readFileSync, readdirSync } from 'node:fs';
let fail = 0;
const check = (ok, name) => { console.log(`${ok ? 'ok' : 'FAIL'}: ${name}`); if (!ok) fail++; };
const views = readFileSync('src/components/Views.tsx', 'utf8');
const fs = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
const dd = readFileSync('src/components/Dropdown.tsx', 'utf8');
const css = readFileSync('src/index.css', 'utf8');
// 全软件无原生 select（注释里的提及不算）
const tsx = readdirSync('src/components').filter((f) => f.endsWith('.tsx'))
  .map((f) => readFileSync(`src/components/${f}`, 'utf8')).join('\n');
check(!/<select[\s>]/.test(tsx), '无原生 select 残留');
check((views.match(/<Dropdown/g) || []).length >= 9, 'Views 九处下拉走统一组件');
check(fs.includes('<Dropdown value={selectedQuality}'), '全屏音质走统一组件');
check(dd.includes('dd-badge') && dd.includes('Escape'), '徽标+Esc 关闭');
check(css.includes('.dd-menu') && css.includes('backdrop-filter'), '毛玻璃面板样式');
if (fail) process.exit(1);
console.log('全部通过');
