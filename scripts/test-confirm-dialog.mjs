// 自定义确认弹窗断言：全应用不再用原生 confirm/alert/prompt
// （captain 实报「tauri.localhost 显示」丑），统一走 askConfirm
// 毛玻璃卡随主题；宿主挂在 .app 内吃主题变量，层级在登录之上、
// 免责声明之下，Esc/遮罩取消，默认聚焦取消防回车误删。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);
}
for (const file of walk('src').filter((f) => /\.tsx?$/.test(f))) {
  const src = readFileSync(file, 'utf8');
  check(!/\bwindow\.(confirm|alert|prompt)\s*\(/.test(src), `${file} 不用原生弹窗`);
  check(!/(^|[^\w.])(confirm|alert|prompt)\s*\(/.test(src.replace(/askConfirm/g, '')),
    `${file} 不裸调原生弹窗`);
}

const dialog = readFileSync('src/components/ConfirmDialog.tsx', 'utf8');
check(dialog.includes('export function askConfirm'), '有 askConfirm 入口');
check(dialog.includes('export function ConfirmHost'), '有 ConfirmHost 宿主');
check(dialog.includes('role="alertdialog"'), '弹窗是 alertdialog');
check(dialog.includes("e.key === 'Escape'"), 'Esc 取消');
check(dialog.includes('cancelRef.current?.focus()'), '默认聚焦取消');
check(dialog.includes('glass-alert-card confirm-card'), '卡面走毛玻璃随主题');

const app = readFileSync('src/App.tsx', 'utf8');
check(app.includes('<ConfirmHost />'), 'App 挂了 ConfirmHost');
check(app.indexOf('<ConfirmHost />') > app.indexOf('data-theme={appTheme}'),
  'ConfirmHost 在 .app 内吃主题变量');

const views = readFileSync('src/components/Views.tsx', 'utf8');
check((views.match(/askConfirm\(/g) ?? []).length === 2, '两处删除确认都走 askConfirm');
check(views.includes("title: '删除本地歌单'"), '删歌单弹窗有标题');
check(views.includes("title: '从歌单移除'"), '批量移除弹窗有标题');

const css = readFileSync('src/index.css', 'utf8');
check(css.includes('.confirm-backdrop { z-index: 250;'), '确认层级 250（登录上、免责下）');
check(css.includes('var(--btn-bg'), '确认卡边框走主题色变量');
check(css.includes('.app[data-theme="sakura-light"] .confirm-backdrop'), '浅色主题有适配');
// captain 定弹窗按钮给框框：取消/确定都有明确边框+框底，方圆角非胶囊
check(css.includes('.confirm-actions .btn {'), '弹窗按钮有专属框底规则');
check(/\.confirm-actions \.btn \{[^}]*border-radius: 10px;/.test(css), '弹窗按钮方圆角框');
check(/\.confirm-actions \.btn \{[^}]*border: 1px solid/.test(css), '弹窗按钮有可见边框');
check(css.includes('.confirm-actions .btn.ghost {'), '取消按钮有框底');
check(css.includes('.confirm-actions .btn.danger {'), '删除按钮有框底');
check(css.includes('.app[data-theme="sakura-light"] .confirm-actions .btn.ghost'), '浅色主题取消框适配');

// 全应用弹窗精致化（captain 定不够精致+扫其他弹窗）：统一深墨玻璃语言
check(dialog.includes('confirm-icon'), '确认弹窗有图标徽章');
check(css.includes('.modal:not(.login2) {'), '非登录 modal 精致化（免责/引导/接龙/故事卡）');
check(css.includes('.song-menu {') && css.includes('加入歌单菜单'), '加入歌单菜单精致化');
check(css.includes('@keyframes fs-notice-in'), '全屏提示条入场');
const dlCss = readFileSync('src/desktop-lyric.css', 'utf8');
check(dlCss.includes('桌面歌词样式菜单精致化'), '桌面样式菜单精致化');
// captain 定不能太透要看清字：卡底约九成不透明，只透一点光晕
check(css.includes('blur(34px) saturate(1.25)'), '弹窗毛玻璃强模糊');
check(css.includes('rgba(20,18,32,.90)'), '弹窗卡底九成不透明看清字');
check(!css.includes('rgba(20,18,32,.58)'), '弹窗不再六成太透');
check(css.includes('新建歌单没框框'), '新建歌单输入框加框');
// captain 定新建歌单要弹窗：点按钮弹对话框，不是页面内输入框
check(views.includes('create-playlist-card'), '新建歌单是弹窗卡');
check(views.includes('aria-label="新建歌单"'), '新建歌单弹窗有无障碍名');
check(views.includes('setCreateOpen(true)'), '点新建歌单打开弹窗');
check(!views.includes('placeholder="新歌单名…" />\n        <button className="btn" type="submit"'), '页面内不再有新建输入框');
check(css.includes('.create-playlist-input {'), '新建歌单弹窗输入框有框');
// captain 嫌旧音符图标糙、加号不要：定上一版黑胶无加号
check(!views.includes('M9 18V6l10-2v11'), '新建歌单不用旧音符图标');
check(!views.includes('M18.5 15.5v6M15.5 18.5h6'), '新建歌单图标无加号（captain定上一版黑胶）');
check(views.includes('M14.8 7.6a5.1 5.1 0 1 1-6.9 6.2'), '新建歌单图标是黑胶纹路');
check(views.includes('stroke="#efa9ba"'), '黑胶左上粉色弧保留');
// captain 截图加入本地歌单菜单丑：首数胶囊+新建按钮有框，左边列表图标不要
const songActions = readFileSync('src/components/SongActions.tsx', 'utf8');
check(!songActions.includes('song-menu-item-icon'), '加入歌单菜单左边列表图标去掉（captain定不要）');
check(songActions.includes('song-menu-item-count'), '加入歌单菜单首数胶囊');
check(songActions.includes('song-menu-create-btn'), '加入歌单菜单新建按钮有框');
check(css.includes('加入本地歌单菜单精致化'), '加入歌单菜单精致化样式');

// captain 截图新建弹窗跑偏右上被裁：页面切换动画不得用 both
// 永久保留 transform，否则 fixed 弹窗按页面包装层定位不按窗口居中
check(css.includes('.page-transition { animation: page-transition-in .26s ease backwards; }'),
  '页面切换动画 fill backwards 不留 transform 定位参照');
check(!css.includes('.page-transition { animation: page-transition-in .26s ease both; }'),
  '页面切换动画不用 both');
check(css.includes('to { opacity: 1; transform: none; }'),
  '页面切换末帧 transform none');
check(css.includes('max-height: calc(100vh - 32px)'), '确认卡限高不被窗口裁');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('confirm-dialog OK');
