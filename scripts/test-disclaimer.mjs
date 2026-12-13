// 首次打开点同意免责声明断言：版本化存设置、读完才能同意、
// 不同意退出、设置页与弹窗共用同一份全文不漂移。
import { readFileSync } from 'node:fs';

const lib = readFileSync('src/lib/disclaimer.ts', 'utf8');
const gate = readFileSync('src/components/DisclaimerGate.tsx', 'utf8');
const app = readFileSync('src/App.tsx', 'utf8');
const views = readFileSync('src/components/Views.tsx', 'utf8');
const css = readFileSync('src/index.css', 'utf8');
const server = readFileSync('sidecar/server.go', 'utf8');

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

check(lib.includes("DISCLAIMER_VERSION = '3'"), '声明版本号 v3（歌手照片/抖音登录更新后升版）');
check(lib.includes('汽水登录经抖音扫码'), '声明写明汽水抖音扫码登录');
check(lib.includes('歌手照片为平台接口返回的歌手头像'), '声明写明歌手照片来源与权利');
check(lib.includes('波点无官方开放接口与网页版登录'), '声明写明波点私有接口');
check(lib.includes('扫码登录与缺版权补播均走私有接口'), '声明写明波点扫码补播走私有接口');
check(lib.includes("DISCLAIMER_SETTING_KEY = 'disclaimer_accepted_version'"), '同意版本存设置键');
check((lib.match(/'[一二三四五六七八九十]、/g) || []).length === 10, '完整十条声明');
check(lib.includes('settings[DISCLAIMER_SETTING_KEY] === DISCLAIMER_VERSION'), '只有当前版本算同意');
check(gate.includes('api.settings()'), '启动读设置确认同意状态');
check(gate.includes('disclaimerAccepted(settings)'), '按版本判断是否拦截');
check(gate.includes('scrollHeight - 24'), '滚动到底才算读完');
check(gate.includes('disabled={!readToEnd || busy'), '没读完同意按钮禁用');
check(gate.includes('同意并继续') && gate.includes('不同意，退出'), '同意/不同意双按钮');
check(gate.includes('api.saveSettings({ [DISCLAIMER_SETTING_KEY]: DISCLAIMER_VERSION })'), '同意后存版本号');
check(gate.includes("invoke('quit_app')"), '不同意真退出应用（非隐藏托盘）');
check(app.includes('<DisclaimerGate />'), 'App 启动挂载拦截弹窗');
check(views.includes('DISCLAIMER_PARAGRAPHS.map'), '设置页共用同一份声明全文');
check(!views.includes('使用本应用即表示同意'), '不再是默认同意文案');
check(css.includes('.disclaimer-backdrop { z-index: 300;'), '弹窗层级最高拦截操作');
check(server.includes('"disclaimer_accepted_version"'), '后端设置白名单放行同意版本');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('disclaimer OK');
