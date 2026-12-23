// 多平台登录断言：七个平台药丸、官方注册链接与主进程白名单逐字一致、
// 酷我内嵌官方网页登录、波点私有接口扫码补播、QQ 扫码用 image_url。
import { readFileSync } from 'node:fs';

const modal = readFileSync('src/components/LoginModal.tsx', 'utf8');
const api = readFileSync('src/lib/api.ts', 'utf8');
const main = readFileSync('src-tauri/src/main.rs', 'utf8');
const multi = readFileSync('sidecar/multi.go', 'utf8');
const css = readFileSync('src/index.css', 'utf8');
const views = readFileSync('src/components/Views.tsx', 'utf8');
const app = readFileSync('src/App.tsx', 'utf8');

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

const platforms = [
  ['kugou', '酷狗', 'https://www.kugou.com/'],
  ['kugou-lite', '酷狗概念版', 'https://www.kugou.com/'],
  ['netease', '网易云', 'https://music.163.com/'],
  ['qq', 'QQ音乐', 'https://y.qq.com/'],
  ['bilibili', 'B站', 'https://www.bilibili.com/'],
  ['soda', '汽水', 'https://qishui.douyin.com/'],
  ['kuwo', '酷我', 'https://www.kuwo.cn/'],
  ['bodian', '波点', 'https://bodian.kuwo.cn/'],
];
for (const [id, label, url] of platforms) {
  check(modal.includes(`id: '${id}', label: '${label}', registerUrl: '${url}'`), `药丸 ${label} + 官方链接`);
  check(main.includes(`"${url}"`), `主进程放行 ${url}`);
}
check(modal.includes('没账号？去'), '有官方注册入口');
check(modal.includes("invoke('open_font_download'"), '注册入口走主进程白名单开系统浏览器');
check(main.includes('ALLOWED.contains'), '主进程只放行固定链接，不开放任意 URL');

// 扫码平台含波点不含酷我；酷我走内嵌网页登录，波点私有接口扫码。
check(modal.includes("QR_PLATFORMS: PlatformId[] = ['kugou', 'kugou-lite', 'netease', 'qq', 'bilibili', 'soda', 'bodian']"), '扫码平台清单含波点与概念版');
// 酷狗/概念版分开（captain 定）：左列两独立项、各自扫码退出，
// 不再右边切换覆盖；外链白名单含 YT Music，打不开给可复制链接。
check(modal.includes("label: '酷狗概念版'") && modal.includes("api.createQR(platform === 'kugou-lite' ? 'lite' : 'app')"), '概念版独立项各自扫码');
check(modal.includes("api.logout('lite')") && modal.includes("api.logout('app')"), '两边各自退出互不影响');
check(!modal.includes('kugouLoginType'), '不再有正式/概念版切换覆盖');
check(main.includes('"https://music.youtube.com/"'), '主进程放行 YT Music 注册链接');
check(modal.includes('login2-copy-link') && modal.includes('复制链接'), '外链打不开给可复制链接');
check(modal.includes('微信/QQ扫码登录（官网网页）'), '酷我扫码入口明说微信/QQ官网授权');
check(!modal.includes('暂时不能登录波点'), '波点不再报未接通');
check(modal.includes('去波点官网下载 App'), '波点入口如实标下载 App，不冒充注册/登录');
check(main.includes('open_platform_web_login'), '主进程内嵌网页登录命令');
check(main.includes('https://www.kuwo.cn/'), '酷我官方站内嵌');
check(main.includes('波点请扫码登录，官网只是 App 下载页'), '主进程拒绝拿波点下载页冒充登录');
check(!main.includes('"bodian-login"'), '主进程不再开波点下载页登录窗');
check(multi.includes('"bodian": true'), '后端波点已接通');
// 二维码尺寸回归：平台直回原图（汽水很大）必须限宽，不撑满弹窗。
check(css.includes('.qr-box img') && css.includes('width: 220px') && css.includes('height: 220px'), '二维码显示限 220px');
// 登录页改版回归（captain 批准预览）：左竖列十平台+右二维码区，
// 框加宽限高、左右栏可滚动，矮窗口看全所有内容。
check(css.includes('.modal.login2') && css.includes('width:880px') && css.includes('max-height:calc(100vh - 32px)'), '登录框精致化 820px 并限高');
// 精致化预览回归（captain 批准）：选中淡底+指示条无白框、
// 圆形头像、三级按钮、细滚动条、账号区底部说明。
check(css.includes('color-mix(in srgb, var(--btn-bg,#7d8fd0) 15%, transparent)') && css.includes('.login2-item.active::before'), '选中主题色淡底+指示条');
check(modal.includes('login2-btn-danger') && modal.includes('查看歌单') && !modal.includes('login2-info-card') && !modal.includes('login2-account-note'), '账号区三级按钮，信息卡与ID说明已删');
check(css.includes('.login2-avatar { width:76px') && css.includes('border-radius:50%'), '圆形头像');
check(modal.includes('login2-list') && modal.includes('YT Music') && modal.includes('login2-account'), '左竖列平台含 YT Music 与账号区');
check(css.includes('.login2-main') && css.includes('overflow-y:auto'), '登录右栏可滚动看全');
check(css.includes('.login2-side') && css.includes('overflow-y:auto'), '登录左列可滚动看全十平台');
// v3 头像昵称回归（captain 批准）：左列头像+平台小标识+昵称、
// 账号卡+状态胶囊+信息卡、不再显示 ID、登录计数。
check(modal.includes('login2-badge') && modal.includes('login2-count') && !modal.includes('login2-side-sub'), 'v3 左列头像徽标与登录计数，副标题已删');
check(modal.includes('login2-account-card') && modal.includes('login2-status-pill') && modal.includes('登录正常'), 'v3 账号卡状态胶囊');
check(!modal.includes('· ID ') && !modal.includes('酷狗用户 ${') && !modal.includes('login2-account-note'), '登录页不再显示账号 ID');
// YT Music 设备码：自备密钥、二维码+短码、未实测标注、不补播。
check(modal.includes('youtubeStart') && modal.includes('生成设备码登录') && modal.includes('未实测，不一定成功'), 'YT Music 设备码登录入口');
check(api.includes('/api/official/youtube/start') && api.includes('/api/official/youtube/library'), 'YT Music api 接入');
// captain 指出没直接给 Google Cloud 链接：按钮直达+分行步骤，白名单放行。
check(modal.includes('去 Google Cloud 创建客户端') && modal.includes("openExternal('https://console.cloud.google.com/')"), 'YT Music 区直达 Google Cloud 按钮');
check(main.includes('"https://console.cloud.google.com/"'), '主进程放行 Google Cloud 控制台');
check(modal.includes('启用 YouTube Data API v3') && modal.includes('电视和受限输入设备'), 'YT Music 建客户端分行步骤');
// QQ 扫码根因回归：接口回 image_url 图片、url 为空，前端必须优先用图片。
check(api.includes('image_url?: string'), 'api platformQR 带 image_url');
check(modal.includes('imageUrl || await QRCode.toDataURL'), '前端优先 image_url 再生成二维码');
// QQ 扫码跳下载回归：这张是 ptlogin 二维码只能手机 QQ 扫，
// 提示不能写 QQ音乐 App 扫（captain 用 QQ音乐扫跳下载实报）。
check(modal.includes('用手机 QQ 扫一扫登录（不要用 QQ音乐/微信扫，会跳下载）'), 'QQ 提示用手机 QQ 扫');
check(modal.includes("platform === 'qq' ? '已扫码，请在手机 QQ 上确认'"), 'QQ 已扫码提示手机 QQ 确认');

// 酷我 Cookie 导入：说明去 kuwo.cn、别发聊天，接口对上。
check(modal.includes('www.kuwo.cn'), '酷我说明去 kuwo.cn 登录');
check(modal.includes('kw_token'), '酷我说明需要 kw_token 字段');
check(modal.includes('别发到聊天里'), '酷我 Cookie 别发聊天提醒');
check(api.includes("platformCookie"), 'api 有 platformCookie');
check(api.includes("'/api/platforms/cookie'"), 'api 指向 /api/platforms/cookie');
check(multi.includes('validateKuwoCookie'), '后端校验酷我 Cookie');
check(multi.includes('fallbackOrder = []string{"netease", "qq", "soda", "bilibili", "kuwo", "bodian"}'), '补播顺序 网易→QQ→汽水→B站→酷我→波点');

// 汽水扫码没打勾回归：扫码确认后常还要短信验证（MFA），后端必须
// 把 need_sms 等 Extra 透传前端，前端停轮询显示短信区并续流程；
// success 没凭据不能算成功（关弹窗却没打勾）。
check(multi.includes('platformQRCheckPayload'), '后端组扫码响应透传短信验证字段');
check(multi.includes('"need_sms", "need_sms_code", "need_user_sms", "can_up_sms"'), 'Extra 放行短信验证字段');
check(!multi.includes('"encrypt_uid", "verify_params"') || multi.includes('encrypt_uid/verify_params 留在 sidecar'), '验证参数不回传前端');
check(multi.includes('登录未完成：平台没下发凭据'), 'success 没凭据不算登录成功');
check(api.includes('extra?: Record<string, string>'), 'api platformQRCheck 带 extra');
check(modal.includes("extra?.need_sms === 'true'"), '前端识别汽水短信验证');
check(modal.includes('汽水还要短信验证，验证完才算登录成功'), '界面如实说明只扫码不算成功');
check(modal.includes('`${token}|send_code||`') && modal.includes('`${token}|validate|||${smsCode.trim()}`') && modal.includes('`${token}|up_sms||`'), '短信三动作 key 续流程');
check(modal.includes('验证并登录') && modal.includes('我已发送短信，确认登录'), '短信验证码与上行短信入口都在');
check(modal.includes("res.status === 'success' && res.logged_in"), '成功且真登录才关弹窗打勾');

// QQ 微信登录回归：两种扫码（手机QQ/微信）+ 网页登录真入口，
// 不能只有提示去扫码、微信走不通（captain 实报）。
check(modal.includes('手机 QQ 扫码') && modal.includes('微信扫码'), 'QQ 两种扫码切换');
check(modal.includes('用微信扫一扫登录 QQ音乐'), '微信扫码提示');
check(modal.includes('已扫码，请在微信中确认'), '微信已扫码提示');
check(api.includes('login_type: loginType'), 'api platformQR 带 login_type');
check(multi.includes('CreateWXQRLogin') && multi.includes('CheckWXQRLogin'), '后端微信扫码生成/轮询');
check(multi.includes('isQQWXQRKey'), '后端按 key 分发微信轮询');
check(main.includes('"qq-login"') && main.includes('https://y.qq.com/'), '主进程 QQ 内嵌网页登录');
check(main.includes('&["qm_keyst"]'), 'QQ 网页登录判定 qm_keyst');
check(multi.includes('validateQQCookie'), '后端校验 QQ 网页 Cookie');
check(modal.includes('在应用内打开 QQ音乐官网登录（QQ 或微信都行）'), 'QQ 网页登录真入口不只是提示扫码');

// 酷我第三方登录回归：QQ/微信/微博靠 window.open 弹授权窗，
// Tauri 默认拒绝新窗口、点了没反应（captain 实报）。登录窗必须
// 设 on_new_window 放行官方+第三方授权域名，其余仍拒绝。
check(main.includes('.on_new_window('), '登录窗设 on_new_window 处理器');
check(main.includes('web_login_popup_allowed'), '弹窗域名白名单判定');
check(main.includes('NewWindowResponse::Allow') && main.includes('NewWindowResponse::Deny'), '白名单内 Allow、其余 Deny');
for (const suffix of ['"kuwo.cn"', '"qq.com"', '"weibo.com"', '"sina.com.cn"']) {
  check(main.includes(suffix), `弹窗白名单含 ${suffix}`);
}
check(main.includes('url.as_str() == "about:blank"'), 'about:blank 先开空窗写法放行');
check(modal.includes('选微信或 QQ 图标扫码登录'), '酷我界面说明官网微信/QQ扫码');
check(modal.includes('自动保存；失败再手动导入'), '酷我界面说明自动保存与手动导入兜底');

// 网页登录页签回归：除酷狗外其他平台网页登录以前只指向扫码
//（captain 实报）。网易云/B站必须有真入口（内嵌官方站自动抓
// Cookie）；波点官网只有下载页不给假页签；汽水改抖音扫码
//（captain 定，自有扫码查询首次就限流）。
check(!modal.includes('去扫码登录'), '网页登录页签不再只指向扫码');
check(modal.includes('在应用内打开${platformName}官网登录，登录后自动保存'), '各平台网页登录真入口文案');
check(modal.includes("platform !== 'bodian'"), '波点不显示假网页登录页签');
check(modal.includes('抖音扫码登录') && modal.includes('用抖音 App 扫码，登录后自动保存为汽水登录'), '汽水抖音扫码入口');
check(modal.includes('汽水 App 扫码（备用）'), '汽水 App 扫码留备用');
check(modal.includes('去汽水官网下载 App'), '汽水入口如实标下载 App');
check(main.includes('https://www.douyin.com/') && main.includes('抖音扫码登录汽水'), '主进程汽水内嵌抖音官网');
check(!main.includes('"soda-login"'), '主进程不再开汽水下载页登录窗');
// 汽水重扫仍没歌单回归：普通抖音窗保留旧登录态，轮询
// round=0 就命中旧 session 保存关窗，没等新扫码。必须无痕。
check(main.includes('web_login_incognito') && main.includes('.incognito(web_login_incognito(&platform))'), '汽水抖音登录窗无痕真扫码');
check(main.includes('"douyin-login-fresh"'), '汽水抖音登录窗用新标签避旧窗');
// 登录后我的音乐必须重拉并清旧报错，不能还挂旧失效错误。
check(views.includes('refreshKey') && views.includes('useEffect(refresh, [refreshKey])'), '我的音乐登录后重拉歌单');
check(app.includes('refreshKey={authTick}'), 'App 把登录变化传给我的音乐');
check(views.includes("setPlatformErrors((prev) => ({ ...prev, [sec.platform]: '' }))"), '平台歌单重拉前清旧报错');
for (const [label, site, marker] of [
  ['netease-login', 'https://music.163.com/', '&["MUSIC_U"]'],
  ['bilibili-login', 'https://www.bilibili.com/', '&["SESSDATA"]'],
]) {
  check(main.includes(`"${label}"`) && main.includes(site), `主进程 ${label} 内嵌官方站`);
  check(main.includes(marker), `主进程 ${label} 登录判定 ${marker}`);
}
check(multi.includes('validatePlatformWebCookie'), '后端按平台校验网页 Cookie');
check(multi.includes('cookieHasField(cookie, "music_u")'), '后端网易云认 MUSIC_U');
check(multi.includes('cookieHasField(cookie, "sessdata")'), '后端 B站认 SESSDATA');
check(multi.includes('sodaRealSessionCookie(cookie)'), '后端汽水只认真 session');
check(!multi.includes('只有酷我/QQ 用网页登录'), '后端不再拒绝其他平台网页登录');

// Spotify/Apple 官方接入未真机实测（captain 定加声明）：
// 两个登录页都必须如实写未实测、不一定成功，不能只写官方接入。
check(modal.includes('（未实测，播放需 Premium）'), 'Spotify 登录页未实测声明');
check(modal.includes('未实测，播放需订阅'), 'Apple Music 登录页未实测声明');


// QQ 微信扫码坏图回归：接口回 open.weixin.qq.com 远程图，
// 前端 CSP img-src 只放行 data:/本地，sidecar 必须内联 data URI。
check(multi.includes('inlineRemoteQRImage'), '后端内联远程二维码图');
check(multi.includes('"data:" + ctype + ";base64,"'), '远程图转 data URI');
// 汽水生成慢/扫了不打勾回归：串行轮询避限流冷却、生成竞态
// 防护、成功没存上凭据如实报错，不能静默卡着。
check(modal.includes('qrGenRef'), '二维码生成竞态防护');
check(!modal.includes("platform === 'soda' ? 4000"), '汽水不再 4 秒连查烧次数');
// knight 日志 2026-12-13 实证：汽水每张码只能查约 3 次，自动
// 轮询扫码前烧完、限流后 60 秒重试仍限流，扫了永不打勾。
// 必须扫码确认后手动点按钮才查，限流直接让重新生成新码。
check(modal.includes('sodaArmedRef') && modal.includes("platform === 'soda' && !sodaArmedRef.current"), '汽水没点确认前不查后端烧次数');
check(modal.includes('我已扫码确认，完成登录'), '汽水扫码确认后手动完成登录按钮');
check(modal.includes('不要提前点'), '汽水如实说明不要提前点');
check(modal.includes('rate_limited') && modal.includes('这张二维码已作废'), '汽水限流停轮询让重新生成不傻等');
// 自查 2026-12-13：点按钮后查到还没确认必须停查等再点，
// 已确认才自动补查（间隔 8 秒最多 3 次），两次查询间冷却；
// need_sms 必须排在限流判定前，限流缓存结果也带 need_sms，
// 先判限流会把能走短信流程的码误判作废。
check(modal.includes("extra?.confirmed === 'true' && sodaConfirmedPolls < 3"), '汽水已确认才自动补查且有上限');
check(modal.includes('startSodaCooldown') && modal.includes('sodaCooling'), '汽水两次查询间冷却防连点');
check(modal.indexOf("need_sms === 'true'") < modal.indexOf("extra?.rate_limited === 'true'"), '汽水短信验证优先于限流作废判定');
check(modal.includes('不要重新扫码'), '汽水短信撞限流提示等冷却不重扫');
check(multi.includes('sodaRealSessionCookie'), '后端汽水假成功 sid_guard 不打勾');
check(modal.includes('qrMsg'), '扫码状态显示后端文案区分请确认/等待下发');
check(multi.includes('extra_keys='), '后端日志记 Extra 键名定位卡点');
// 扫码轮询必须串行（上次查完才排下次），固定间隔会重叠
// 烧汽水查询次数；资料轮询/Apple 同步的 setInterval 不在此列。
check(modal.includes('串行轮询') && modal.includes('timer = setTimeout(poll, 2500)'), '扫码串行轮询不重叠');
check(modal.includes('平台说登录成功但凭据没存上'), '成功没打勾如实报错');
check(modal.includes('汽水接口有时慢，稍等几秒'), '汽水生成慢有提示');
check(multi.includes('platform qr create') && multi.includes('platform qr check'), '后端记二维码生成耗时与轮询状态');


// 酷我网页已登录没反应回归：判定字段扩 userid/websid/csrf，
// 登录窗已开着也要挂轮询，Cookie 查站点+裸域，日志只记名。
check(main.includes('&["userid"]') && main.includes('&["websid"]') && main.includes('&["csrf"]'), '酷我判定字段扩 userid/websid/csrf');
check(multi.includes('"websid", "csrf"'), '后端酷我校验认 websid/csrf');
check(main.includes('WEB_LOGIN_POLLING'), '网页登录轮询防重入');
check(main.includes('窗已开着也要继续往下挂轮询'), '登录窗已开着也要挂轮询');
check(main.includes('web_login_cookie_urls'), 'Cookie 查站点+裸域');
check(main.includes('lyrova-web-login.log') && main.includes('cookie_names='), '网页登录日志只记 Cookie 名');

check(modal.includes('AccountAvatar') && modal.includes('api.coverUrl') && modal.includes('onError'), '账号头像走封面代理+失败首字兜底');
check(modal.includes('setDirect(true)') && modal.includes('代理图'), '账号头像代理失败先直连原图再兜底（QQ 头像 403 回归）');
check(modal.includes('login2-item-avatar') && modal.includes('className="login2-avatar"'), '左列与右边头像同兜底');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('multi-platform-login OK');

// 头像昵称自动更新回归（captain 定）：登录页打开期间 5 秒
// 轮询原地更新，不用关掉重开、不用重新登录；Apple 网页登录
// 资料定期经伴侣窗重同步，登录瞬间存空也能补上。
check(modal.includes('setInterval') && modal.includes('api.platforms().then(setPlatforms)') && modal.includes('5000'), '登录页打开期间轮询资料原地更新');
check(modal.includes('syncApple') && modal.includes('appleProfile()') && modal.includes('api.appleWebSession(prof.name, prof.avatar'), 'Apple 资料定期重同步不用重登');
check(modal.includes('clearInterval(poll)'), '关登录页停轮询不后台打接口');
