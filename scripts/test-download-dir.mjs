// 下载目录断言（captain 追加）：默认目录写清楚实际路径，
// 选目录走系统文件夹弹窗点选，不再让用户粘贴路径。
import { readFileSync } from 'node:fs';

const views = readFileSync('src/components/Views.tsx', 'utf8');
const main = readFileSync('src-tauri/src/main.rs', 'utf8');
const server = readFileSync('sidecar/server.go', 'utf8');

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

check(server.includes('settings["download_dir_default"]'), '后端给前端实际默认路径');
check(views.includes('download_dir_default'), '设置页显示默认目录实际路径');
check(views.includes('默认是 {settings.download_dir_default'), '设置页写明默认目录');
check(views.includes('选择文件夹'), '有选择文件夹按钮');
check(views.includes("invoke<string | null>('pick_download_dir')"), '按钮调系统选文件夹命令');
check(views.includes('恢复默认'), '自定义后可恢复默认');
check(!views.includes('留空用默认目录'), '不再有粘贴路径输入框');
check(main.includes('async fn pick_download_dir'), '主进程有选文件夹命令');
check(main.includes('FOS_PICKFOLDERS'), '系统对话框只选文件夹');
check(main.includes('pick_download_dir,'), '命令已注册');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('download-dir OK');
