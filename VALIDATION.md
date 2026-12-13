# VALIDATION.md — 实测验证记录

日期：2026-12-10（CST）。开发机：Ubuntu 24.04.5 LTS，Linux 7.0.0-56-generic，4 核，内存 7.8 Gi（可用约 380 Mi，紧张），磁盘 /home 149 Gi 空闲。网络经共享出口代理（`hatch-egress-proxy:3128`），对酷狗接口有明显影响，见“失败 / 未跑通”。

环境版本（实测输出）：

| 工具 | 版本 |
| --- | --- |
| Go | 1.25.5（`~/tools/go/bin/go`，持久目录） |
| Node.js | 24.22.1 |
| npm | 10.9.4 |
| Rust / cargo | 1.100.1（rustup `--profile minimal`，`~/.cargo`） |
| pnpm | 未装（不用；npm 足够） |

## 一、跑通了（有证据）

### 构建与启动

- **Go sidecar**：`go vet` 通过；`go build` 通过，16 MB 二进制；监听 127.0.0.1:17890，`/health` 返回 `{"status":"ok","version":"0.1.0-mvp","logged_in":false,"vip":false}`，17 ms。
- **前端构建**：`npm run build`（`tsc -b && vite build`）通过，产物 `dist/index-CO2XBnYE.js` 277.63 kB（gzip 88.25 kB）。Vite 开发服务器在 `http://localhost:1420/` 能返回页面 HTML；sidecar 与 Vite 同时在线。
- **Tauri Rust 壳**：`cargo check` 通过（修复了一个借用错误：`kill_sidecar` 中 `if let Ok(mut guard) = state.child.lock()` 的临时值析构顺序问题，E0597；改为先 `guard.take()` 到局部变量再处理）；`cargo build` 通过，`Finished dev profile in 3m 30s`，可执行文件 `target/debug/lyricstage` 193 MB（2026-12-10 13:20）。

### KRC 歌词解码（真实数据实测）

- `lyrics.kugou.com` 返回的《晴天》-周杰伦 KRC（fmt=krc，content 5592 字符）解码后 **63 行、63 行逐字、602 个词**，首词“晴”[0,160] ms。
- 转 verbatim LRC 后前端解析器测试（`node scripts/test-lyrics-parser.mjs`）全部通过，包括 t=1000 ms 时应在第 0 行、第 7 个词“杰”[960,1120]；普通 LRC 回退格式也通过（整行一个词，行结束补下一行开始）。
- Go 单元测试通过：`TestParseKRCWords`、`TestQualityLadderOrder`、`TestDecodeRealKRC`（真实 KRC 夹具 `sidecar/testdata/krc_b64.txt`）。

### sidecar 接口（均用 curl 实测）

- `/api/qualities`：匿名时 9 ms 返回全档位 + `available=[standard]`。
- `/api/auth/qr`：0.4 秒返回真实 key 与登录 URL（`https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode=95e808bb…`，2026-12-10 13:0x 实测）。
- `/api/lyric`：POST《晴天》hash，0.7 秒返回真实逐字歌词文本（与 KRC 夹具一致）。
- `/api/search?q=love`：两次返回 10 首歌（含 Love - Keyshia Cole，hash `5F067F4BD7A9A637FFB854C541889FA6`）。
- `/api/home`：返回推荐歌单（含 id `9975511`“细腻情歌｜从爱到离别的旋律篇章”），本次复测 1.1 秒。
- `/api/cover`：代理酷狗图床成功，200，22873 字节，`image/jpeg`。
- 本地 SQLite 接口全部跑通：history 写入+读取、favorites 写入+读取、cache status（0 首/0 字节，上限 2 GB/50 首）、settings（默认值 `cache_max_bytes=2147483648`、`cache_max_count=50`、`quality=auto`）、auth status（`logged_in:false`）。

### 前端挂载（jsdom 冒烟测试，`node scripts/smoke-dom.mjs`）

- 全部通过：应用挂载、侧边栏（首页/搜索/我的音乐/收藏/播放历史/设置）渲染、播放条空状态、无 sidecar 断连横幅、**首页推荐区已渲染**（真实调 sidecar `/api/home` 的数据）。
- 注意：`scripts/smoke-dom.mjs` 的等待时间从 5 秒改到 12 秒，因为 `/api/home` 在共享出口下一次耗时 8.5 秒才返回。

## 二、失败 / 未跑通（原因已定位）

### 1. 匿名取播放链接失败（当前最大卡点）

- `/api/song/probe` 对《晴天》hash `B3A52A7A958BF0AED0EBFBA2E9A818B7` 与 Love hash `5F067F4BD7A9A637FFB854C541889FA6` 均返回 `no_playable_quality`，错误为：`kugou audio quality standard unavailable: kugou song info unavailable, errcode=0`。
- 直接 curl 复现：`m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=…` 返回 200 但 `url: ''`、`timeLength: 0`、`bitRate: 0`、`fail_process: 12`（只给元数据和 320/sq hash，不给播放链接）；`trackercdn.kugou.com/i/v2/?pid=2&behavior=play&cmd=25&hash=…` 返回 `errcode: 20028` 无 URL；`www.kugou.com/yy/index.php?r=play/getdata` 返回 `err_code: 20010`、空 data。
- **结论**：从本机匿名取链被酷狗拒绝（需登录态/app token，或共享出口 IP 被风控）。登录后的 VIP 路径（`fetchVIPSongInfo`/`fetchTrackerSongInfo`/`fetchURLV5`）**尚未验证**，必须由 captain 扫码登录后实测。
- `TestLiveKugou`（`LYRICSTAGE_LIVE_TEST=1`）2026-12-10 13:21 复测：搜索成功（搜到“晴天 - 周杰伦 hash=B3A52A7A958BF0AED0EBFBA2E9A818B7 duration=269”），取链段在 22.06 秒后失败，错误同上。

## 五、登录后取链逻辑复查（2026-12-10 21:28，读 `music-lib` 上游源码核对，未登录实测）

结论：登录后的 auto 取链主通道接线正确，扫码登录给的 Cookie 恰好满足 V5 / PrivURLV6 的要求；但有两个坑已处理/待验。

### 查过的链路（按 `GetDownloadURL` 执行顺序）

1. **V5 取链（`fetchURLV5`，`gateway.kugou.com/v5/url`，固定 `quality=flac`）**：要求 Cookie 里有 `token` + `userid` + `KUGOU_API_MID`。扫码登录成功后 `CheckQRLogin` 返回的 Cookie 正好包含这三项（`token`/`userid` 取自扫码结果，`KUGOU_API_MID` 由 `initKugouLoginDevice` 生成）。`GetDownloadURL` 在 `privilege==10/8` 或 `kugouHasAppCookie`（即上述三项齐全）时先走 `fetchVIPSongInfo`，所以扫码登录后 auto 档有真实机会出链。
2. **PrivURLV6（`tracker.kugou.com/v6/priv_url`）**：同样只要求 `token` + `userid` + `KUGOU_API_MID`，扫码 Cookie 满足；请求体里一次要 `128/320/flac/high` 等全部档位。
3. **我的歌单（`GetUserPlaylists`）**：有 App Cookie 时直接走 `gateway.kugou.com/v7/get_all_list`，扫码登录后应能取到。
4. **songinfo v2（`fetchSonginfoV2`）扫码登录走不通**：它硬性要求 Cookie 里有网页端字段 `t` 和 `KugooID`，扫码 Cookie 里没有。所以登录后链路实际是 V5 → PrivURLV6 → tracker → 匿名接口，没有 V2 兜底。**备选**：网页登录后导入 Cookie（前端登录弹窗已有“导入 Cookie”入口）能解锁 V2 路；若扫码登录后取链仍失败，先试这一条。
5. **VIP 判定（`IsVipAccount`）可能误判，需登录后实测**：它调 `vip.kugou.com/recharge/roleinfo`，用 PC UA + 原样 Cookie，要求 `errno==0`、`vipRemains>0`、`isExpiredMember==0`、`role!=0`。扫码 Cookie 没有 `t`/`KugooID`，该接口未必认 App token，存在 VIP 账号被判成非 VIP 的可能；影响：搜索时 `privilege!=10` 的歌不用 SQ hash、跳过 tracker 步骤（V5 路已先行，影响有限）。结果会缓存到换 Cookie 为止；一旦 V5 成功拿到无损链接，缓存会被纠正为 VIP。

### 已修：显式低档位回退到 auto

- **问题**：V5 固定按 FLAC 取链，库的 `GetDownloadURLWithQuality` 会校验返回档位必须等于请求档位；本项目 `resolveLadder` 只向下不向上。所以登录后若在设置里手动选了 320k/128k，仍可能报 `no_playable_quality`，即使 FLAC 链接本来能拿到。默认 `auto` 不受影响。
- **改法**（`sidecar/kugou.go` 的 `ResolveURL`）：显式档位阶梯全部失败后，最后试一次 `GetDownloadURL`（auto）；auto 也失败时仍返回原错误。只在原本必定报错的情况下触发，不改变任何成功路径。代价：回退可能返回比请求更高的音质（多占带宽），实际档位会如实返回给前端展示；设置页提示文案已同步改成“低档位也取不到时会尝试自动档（可能返回更高音质，以实际显示为准）”。
- **验证**：`go vet`、`go test`、`go build` 通过；前端 `npm run build` 通过。登录后真机效果仍待 captain 扫码验证。

### 2. 酷狗搜索接口抖动

- 同一接口在 2026-12-10 12:37–12:42 间多次在“有结果”和“total 0 空列表”之间翻转（`songsearch.kugou.com/song_search_v2` 返回 HTTP 200、status 1、total 0），与关键词、http/https 无关；`mobilecdn.kugou.com` 从本机 curl 直接失败（http:000）。
- 已加 sidecar 侧空结果重试 3 次（间隔 800 ms）；住宅网络下预计更稳定，待 captain 的 Windows 机器上验证。

### 3. 歌词接口与二维码接口曾挂 2 分钟

- `krcs.kugou.com` 与 `lyrics.kugou.com` 各挂过一次 `context deadline exceeded`（`music-lib` 默认超时 2 分钟），但同 URL 用 curl 与原生 Go 客户端复测均 0.2–0.5 秒正常，且共享客户端+随机 X-Forwarded-For 头复测也正常；判定为共享出口代理的偶发 stalls，非固定故障。sidecar 已加 25–30 秒超时兜底。
- `/api/auth/qr` 曾一次耗时 1m47.41 秒（2026-12-10 13:04:40 日志），后复测 0.4 秒正常；同上，归因于出口 stalls，已加 30 秒超时。

### 4. 手机号验证码登录未实现

- `music-lib` 未提供该接口，因此 sidecar 的 `/api/auth/phone` 返回 501，并在前端注明；不要假装已实现。

### 5. Tauri 完整打包未验证

- 只跑过 `cargo check` 与 `cargo build`（Linux dev 可执行文件）；未跑 `tauri build`，MSI/NSIS 只能在 Windows 上打。

### 6. 无浏览器渲染验证

- `/opt/meta-chromium/chrome` 直接启动失败（`Hatch WebGL domain policy is required for browser startup`，系受管浏览器）；未用其做 headless 渲染检查。前端渲染验证以 jsdom 冒烟测试为准。

## 三、未验证（不要声称已完成）

- captain 扫码登录后：登录状态、VIP 判定、VIP 音质档位（Hi-Res/FLAC/320k）是否真实可用、取链+探测+实际播放出声、我的歌单、已播缓存写入与断网播放。
- `TestLiveKugou` 全链路：目前只在搜索→取链段失败于匿名取链（符合上文结论），未完整跑通。
- Windows 真机：`scripts/build-sidecar.bat` + `npm run tauri build` 打 MSI/NSIS、安装运行、DPAPI 凭据加密（当前为 AES-GCM 文件占位）。

## 五、自查（2026-12-10 21:30 后，独立复查，commit 见 git log）

复查人重新跑了一遍构建/测试/接口，并走查了全部核心代码。结论：文档与代码基本对得上，MVP 声称跑通的项复测都通；但发现 1 个打包必现故障和 4 个明确小 bug，都已修并重测。

### 已验证没问题（复测）

- `go vet` / `go test ./...` 通过（含 KRC 解码 63 行/602 词）；`npm run build` 通过（278.00 kB）；`cargo check` 通过；`node scripts/test-lyrics-parser.mjs` 通过；`node scripts/smoke-dom.mjs` 全部通过。
- sidecar 实测（匿名，不用 captain 账号，临时数据目录）：`/health` 正常；搜索 love/晴天命中（hash 与上文一致）；`/api/home` 8.4 秒返回推荐歌单（含 id 9975511）；`/api/lyric` 0.47 秒返回 KRC 逐字歌词；`/api/auth/qr` 0.67 秒返回真实 key 与 URL；`/api/qualities` 匿名只返回 standard；`/api/cache/status`、`/api/settings`、`/api/auth/status` 均正常。
- 匿名取链失败复现：`/api/song/probe` 对晴天返回 `no_playable_quality`（`kugou song info unavailable, errcode=0`，8.4 秒），与第二节结论一致。
- 安全：全仓库 grep 无硬编码密钥/Token/Cookie/密码；日志只打方法+路径+耗时，不打 Token/Cookie；`.gitignore` 覆盖 node_modules/dist/target/.dev-data/凭据与缓存目录；`dist/`、`src-tauri/binaries/` 未入库；凭据 AES-256-GCM 加密文件存本机（key.bin 与 cookie.enc 同目录 0600，Windows 正式版改 DPAPI 的占位说明属实）。
- 代码与文档一致：搜索空结果 3 次重试在 `kugou.go` 里确实有；KRC 解码、逐字时间戳、LRU 缓存上限（2GB/50 首，设置里可改，非法值回退默认值）都与文档一致；Tauri sidecar 拉起（随机端口+端口文件+10 秒超时）与退出关闭逻辑在 `main.rs` 里。

### 发现并修好的问题

1. **打包必现故障（最严重）**：`tauri.conf.json` 原来没有 `bundle.externalBin`，`build-sidecar.bat/.sh` 也只产出 `sidecar/sidecar.exe`，`npm run tauri build` 打出的 MSI/NSIS 里根本没有 sidecar——装完启动即报“找不到 sidecar 二进制”。修：配置加 `externalBin: ["binaries/sidecar"]`，两个构建脚本改为同步一份带 target triple 后缀的二进制到 `src-tauri/binaries/`（Windows：`sidecar-x86_64-pc-windows-msvc.exe`，Linux：`sidecar-x86_64-unknown-linux-gnu`），`.gitignore` 加 `src-tauri/binaries/`。验证：`bash scripts/build-sidecar.sh` 产出并同步成功；`cargo check` 通过（Tauri 的 build.rs 会校验 externalBin 文件存在，没先跑构建脚本会直接报错，顺序见 README）。Windows 打包本身仍未验证（见下）。
2. **音质降级阶梯与实际档位表对不上**：`qualityLadder` 写的是 `ultra/spatial/hires/lossless/high/standard`，但 music-lib 的 `ListQualityOptions` 实际返回 `hires/lossless/high/higher/standard/low`——没有 ultra/spatial，还漏了 higher（192k ogg）和 low（64k）。前台选“较高品质 192k”或“低品质 64k”时会被静默当成 auto。修：阶梯改为与库一致，`TestQualityLadderOrder` 改为逐项对照库的档位表；`go test` 通过。
3. **全屏页 VIP 标签误标**：之前是“实际档位 ≠ standard 就显示 · VIP”，auto 档（ResolveURL 成功时返回的 quality 就是 "auto"）也会被标成 VIP。修：按档位表查 label 与 vip 标志显示，只有 vip:true 的档（Hi-Res/无损）才标 VIP，auto 显示“自动”。
4. **7 个接口没有超时兜底**：歌单/专辑搜索、歌单/专辑/榜单歌曲、榜单列表、我的歌单直接调 music-lib（库内默认超时 2 分钟），卡住会拖垮 UI；只有歌曲搜索和首页包了 withTimeout。修：全部包 25 秒 withTimeout；`go vet`/`go test` 通过。
5. **前端 fetch 没有超时**：sidecar 一挂请求无限挂起。修：`api.ts` 的 `req()` 加 AbortController，90 秒超时（sidecar 侧最长单次约 60 秒：首页三路串行各 20 秒）；冒烟测试重跑通过。
6. **CORS 是 `*`**：sidecar 在 127.0.0.1 随机端口上对任意源开放，本地任何网页都能调它（读历史/收藏、清缓存、退出登录）。修：白名单只放 `https://tauri.localhost`、`http://localhost:1420`、`http://127.0.0.1:1420`，无 Origin 的请求（curl/脚本）不受影响。验证：`Origin: http://localhost:1420` 拿到 ACAO 头，`Origin: https://evil.example.com` 拿不到；冒烟测试重跑通过。
7. **缓存扩展名推断**：酷狗链接常不带后缀，Hi-Res/无损实际是 FLAC，之前一律按 mp3 存缓存，播缓存时 Content-Type 会错。修：无后缀时按实际档位推断（hires/lossless → flac）。未登录实测，见下。

### 还没验证 / 修不了 / 需要 captain 做的事

- **必须扫码登录才能验播放**：匿名取链失败是酷狗侧行为，登录后的 VIP 取链路径（`fetchVIPSongInfo`/`fetchTrackerSongInfo`/`fetchURLV5`）仍未验证；登录后需验 VIP 档位、取链+探测+实际出声、我的歌单、已播缓存写入与断网播放。手机号登录仍未实现（501）。
- **必须 Windows 真机才能验打包**：externalBin 修完后，仍需在 Windows 上跑 `scripts\build-sidecar.bat` + `npm run tauri build`，确认 MSI/NSIS 里有 sidecar、装完能启动、DPAPI 凭据加密（当前为 AES-GCM 文件占位）。
- **CORS 白名单的 Tauri 源未在打包应用里验证**：`https://tauri.localhost` 是 Tauri 2 默认源，开发环境（Vite 1420）已验证，正式包里的实际 Origin 需 Windows 上确认；若不对，应用内请求会被浏览器挡。
- **缓存 FLAC 推断未验证**：需登录后播一首无损歌，确认缓存文件扩展名与 Content-Type 正确。
- **未修（记下来，不擅自重构）**：`withTimeout` 超时的 goroutine 会在后台继续跑完（代码里已注明，MVP 可接受）；Tauri 启动失败时（sidecar 找不到）应用直接起不来，没有友好的前端报错页；`SettingsView` 的缓存上限输入框每敲一个字符就保存一次（有服务端非法值回退兜底，不会写坏）。
- **已修（2026-12-11 自查，见第六节）**：`handleStream` 每次播都重新取链的问题已修（复用 `/api/song/url` 刚解析的链接，内存缓存 10 分钟）；`App.tsx` 健康检查已改为断连 3 秒重试、连通后 10 秒轮询。

## 四、关键引用（复查时用）

- 关键测试 hash：《晴天》-周杰伦 `B3A52A7A958BF0AED0EBFBA2E9A818B7`（duration 269 秒，album_audio_id `590964610`，album_id `82564821`）；Love - Keyshia Cole `5F067F4BD7A9A637FFB854C541889FA6`。
- sidecar 开发端口约定：17890（`scripts/dev.sh`）；Vite 开发端口：1420；Tauri `get_sidecar_port` 命令供前端拿随机端口。
- 上游源码（module 缓存）：`~/go/pkg/mod/github.com/guohuiyuan/music-lib@v1.1.3-0.20261116162321-90b29428b646/`。
- 规避记录：`music-lib` 内部默认超时 2 分钟，sidecar 已加 25–30 秒超时；匿名调 `/api/qualities` 不再调 `AvailableQualityOptions`（它内部先搜歌再逐档探测，在不稳网络下能拖几分钟），直接返回 `[standard]`。

## 六、自查（2026-12-11 09:0x–10:0x，commit c150f5f 起）

背景：2026-12-11 凌晨登录后点播报错已定位（99740cd 已部署到 knight）：登录/VIP 正常，取链返回无损 FLAC 24MB/首，热点到酷狗极慢（/api/home 43 秒、/api/stream 最长 4m7 秒），audio.play() 成功开始后音频元素 error。本次自查只动本地仓库，未动 knight 文件、未重启 Lyrova、未改 captain 设置；knight 上只读了日志和 /api/song/probe（不下载、不写缓存）。

### 根因 1：低档位永远拿不到 MP3——V5 把 tracker 遮住了（已定位，修法已实现，未登录实测）

- 实测（2026-12-11 09:0x，knight，登录态，sidecar 端口 57673）：
  - `/api/search?q=晴天` 返回的歌带全套 Extra：`file_hash=B3A52A7A958BF0AED0EBFBA2E9A818B7`（= 主 hash）、`ogg_128_hash=D6E0229D1BCD4453981743F6B53F9D75`、`hq_hash=1B56126A8A03924F1DD066259C095CBC`、`ogg_320_hash=6BB59E9DAFACFE4332E07F9E9841E912`、`sq_hash=0A69169202DE95AAF24A9944CCF0730D`、`res_hash=D667BC5EE93F201126697CB3BA745009`。
  - `/api/song/probe` 带完整 song + `quality=standard` → `quality=auto`，206，`audio/x-flac`，31,633,244 字节；裸 hash + standard 同样回退 auto；完整 song + high 同样回退 auto。**Extra 齐全也拿不到低档位**，排除“收藏/历史丢 Extra”的假说。
  - 当时 `/api/auth/status`：`logged_in=true, vip=true`；`/api/qualities` 的 available 只有 `lossless`。
- 机制（读 music-lib 源码核对，`kugou/quality.go` + `kugou/kugou.go`）：
  - `GetDownloadURLWithQuality` 对每个分档 hash 调 `fetchKugouQualityInfo`，它先调 `fetchVIPSongInfo`，而 `fetchURLV5` 的参数里写死 `"quality": "flac"`——V5 对任何 hash 都返回无损链接；`fetchKugouQualityInfo` 拿到第一个非空 URL 就直接返回，不继续试 tracker/songinfo；外层的档位校验随即判“档位不符”，换下一个 hash，同样失败。真正按 hash 出文件的 tracker 接口因此永远轮不到。
  - `fetchPrivURLV6` 请求体一次要 `128/320/flac/high` 等全部档位，但只取一个 URL，不做分档选择。
  - `fetchSonginfoV2` 需要网页 Cookie 的 `t` + `KugooID`，扫码登录给不了，走不通。
- 修法（c150f5f，`sidecar/kugou.go` 新增 `resolveViaTracker`）：显式档位先用分档 hash 直接问 trackercdn（与库相同的三个地址与 MD5 key 公式），按与库相同的档位线分类，一致才用；拿不到再走库逐档（只试所要档位一次，不再向下爬——low/standard 用同一套 hash，向下爬只是重复同一批失败，白白烧掉几十秒，库内单次调用最长 2 分钟，外层 30 秒上限一到就直接报错，连回退 auto 的机会都没了），最后回退 auto。
- 匿名验证边界（本机 curl 实测，2026-12-11）：tracker v2 对 ogg_128/file_hash/hq_hash/sq_hash 一律 `errcode: 20028`；cmd=4 返回 `The Resource Needs to be Paid`；`m.kugou.com/getSongInfo.php` 返回 `需要付费`、空 URL。**tracker 直连必须登录态，匿名测不到**——登录态实测必须等部署到 knight 后用 `/api/song/probe` 验（探 standard/high 是否还回退 auto）。“higher（192k）”大概率仍拿不到：没有 192k 专属 hash（ogg_320 是 320k ogg），分类线会把它判为 high。
- 顺带：`low` 接受 standard 文件（真实 64k 文件基本不存在，128k/3.6MB 相对 24MB FLAC 已是可接受的降级）；`higher` 档位的 ogg 推断补进 `handleSongURL`（之前只推断了 hires/lossless→flac）。

### 根因 2：VIP 一会儿 true 一会儿 false——取链失败污染了库内缓存（已定位并修）

- 实测：2026-12-11 早 08:4x 部署检查 `/api/auth/status` 返回 `vip:false, vip_error:""`；09:0x 再查变回 `vip:true`，中间没有重登录、没有重启 sidecar。
- 机制：music-lib 的 `IsVipAccount` 与取链共用一个库内 `isVipCache`——`fetchVIPSongInfo` 一次失败就把该缓存写成 `false`，此后 `IsVipAccount` 直接返回 false，不再问 `vip.kugou.com`；某次取链成功又把它翻回 true。我们的 sidecar 原先还把这个 false 再缓存 10 分钟。
- 修法（c150f5f，`sidecar/kugou.go` 的 `IsVIP`）：false 时重建 client 清掉库内缓存，再探一次 `vip.kugou.com`；两次都说不是才信，且只缓存 2 分钟（true 仍 10 分钟）。`vip_error` 非空时前端“我的音乐”页显示“VIP 状态暂未确认”，不再直接写“非 VIP”。

### 其他已修（c150f5f，证据与影响）

- **首页三路串行**：`handleHome` 原来推荐/榜单/热门串行各 20 秒上限，最长 60 秒；热点下实测 43 秒。改为三路并行，上限为最慢一路（20 秒）。本地冒烟测试 12 秒等待内首页已渲染。
- **每次播放取链两次**：`handleStream` 之前无视 `/api/song/url` 的结果重新 `ResolveURL`，双倍耗时且两次结果可能不一致（前台显示 standard，流实际播回退的 FLAC）。改为内存缓存已解析链接 10 分钟（按 hash+档位），未命中时取链加 30 秒上限（之前无上限，库内调用最长 2 分钟）。
- **封面代理无超时**：`handleCover` 用 `http.DefaultClient`，热点下一次封面拖 34.9 秒。改用 20 秒超时 client。
- **探针档位不一致**：`handleSongProbe` 调 `qualityForPlay` 时传 `nil`，忽略保存的音质设置（只认 auto）；改为传 server，与 `handleSongURL` 一致。
- **缓存文件头校验**：`cache.go` 下载完校验文件头（flac=`fLaC`、ogg=`OggS`、mp3=`ID3`/帧同步），防止酷狗错误页（HTML/JSON）被当成音频存进缓存；之前只看 HTTP 状态码。2026-12-11 实测 knight 缓存里的 13 个 FLAC 全部以 `fLaC` 开头，校验与此一致。
- **误导文案**：播放失败文案“可能系统代理干扰了酷狗链接，先关系统代理再试”已证实是误导（FlClash 的 `ProxyOverride` 含 localhost，Go 客户端不读系统代理）——`player.tsx` 的 audio error 文案与 `server.go` 两处探测/流失败文案都已改成真实原因（链接太慢/失效、弱网下无损 FLAC 更容易失败）。
- **档位下拉只给能拿到的**：设置页与全屏播放器的音质下拉之前用全档位表（`q.all`），实测 available 只有 lossless，standard/low/high 选了也拿不到。改为用 `available`，当前保存的档位不在其中时保留为一个选项，避免下拉空白；提示文案改为实话（酷狗接口多数情况下只出无损 FLAC，实际档位以播放条显示为准）。
- **健康检查退避**：`App.tsx` 之前不管通不通都是每 3 秒 `/health`，日志每 3 秒一条。改为断连 3 秒重试、连通后 10 秒轮询；sidecar 挂掉最晚 10 秒才在横幅体现，可接受。
- **`build-sidecar.bat` 只同步两处**：之前只同步到 `sidecar\` 与 `src-tauri\binaries\`，`src-tauri\target\release\sidecar.exe`（Tauri 直接跑 exe 时优先找的位置）须手动拷；2026-12-11 00:40 的重编就是因此用了旧 sidecar，把 CORS 修复悄悄回退了。bat 现已补上第三处（目录不存在时跳过，不报错）。
- **`scripts/smoke-dom.mjs` 成功分支缺 `process.exit(0)`**：App 的健康检查定时器一直挂着事件循环，成功时 node 永远不结束（本次自查中实测挂了 4 分钟以上无输出）；已补上。另：该脚本要求先起 sidecar（17890），没起时失败是环境问题，不是代码问题。
- **日志无敏感信息**：复查通过——日志只打方法+路径+耗时+Origin，不打 Cookie/Token；`handleAuthCookie` 不记 Cookie 内容。

### 本次验证（本地，2026-12-11）

- `go vet`、`go test ./...`（新增 `sidecar/audit_test.go`：档位分类线、tracker 地址 key 公式——对照值是 2026-12-11 直接 curl trackercdn 实测的、分档 hash 键表、文件头校验、匿名 VIP、已解析链接缓存）、`npm run build`（278.66 kB）、`cargo check`、`node scripts/test-lyrics-parser.mjs`、`node scripts/smoke-dom.mjs`（8/8，sidecar 起在 17890）全部通过。
- 本地 sidecar 冒烟（临时数据目录，匿名）：`/health` ok；`/api/qualities` 返回全档位 + available=[standard]；`/api/song/probe` 探 standard 干净返回 `no_playable_quality`（“音质 standard 取链失败，已回退 auto 仍失败”），3.15 秒，无挂起。

### 还没验证 / 修不了 / 需要 captain 做的事

- **tracker 直连必须登录态实测**：部署 c150f5f 到 knight 后，用 `/api/song/probe` 对一首带 Extra 的歌（搜索结果里拿）探 standard/high，看是否还回退 auto；再点播确认是否真的出 128k/320k 链接、缓存文件是否变小。这是本次自查最大的待验项。
- **点播出声**：《世上只有爸爸好》已缓存完 24MB FLAC，再点应从本地立即出声——仍需 captain 在桌面上点，**不要说已出声**。
- **VIP 显示**：IsVIP 修完后，观察侧边栏/我的音乐页的 VIP 是否还会翻来覆去；若 `vip_error` 出现，把原文发回来。
- **MSI/NSIS 打包**：仍未验（WiX 下载曾超时）；`build-sidecar.bat` 现在同步三处，但打包本身须在 Windows 真机上跑 `npm run tauri -- build` 验证。
- **手机号验证码登录**：仍未实现（501，music-lib 未提供接口）。
- **凭据仍是 AES 文件加密**：key.bin 与 cookie.enc 同目录 0600，正式版改 DPAPI；本次未动（须 Windows 真机实现与验证）。
## 七、网页登录 Cookie 导入（2026-12-11，本地实现，未部署到 knight）

背景：tracker 直连在登录态下仍是死的（2026-12-11 09:45 部署验证：trackercdn 三个地址对每个分档 hash 都返回空 URL，显式档位仍回退 auto 出 24–31MB FLAC）。captain 选了“试网页登录 Cookie 导入”这条路。本次只动本地仓库，未动 knight。

### 现状（查代码确认，不是猜的）

- 导入入口本来就存在：`src/components/LoginModal.tsx` 的“导入 Cookie”页签 → `api.importCookie` → `POST /api/auth/cookie` → `sidecar/server.go` 的 `handleAuthCookie` → AES-256-GCM 加密存 `cookie.enc`（0600）→ `setCookie` 重建 music-lib client。前端提示已写“只存本机，不上传”。
- 但旧实现是“原样存入”：不解析字段、不校验、不区分 App/网页 Cookie；粘贴垃圾串也返回 `logged_in:true`；`cookieUserID` 只认 `userid`，网页 Cookie 只有 `KugooID` 时 `/api/auth/status` 的 user_id 为空。

### 字段清单（读 music-lib v1.1.3-0.20261116162321-90b29428b646 源码核对）

| 接口 | 要的 Cookie 字段 | 扫码 Cookie 有没有 |
|---|---|---|
| V5（`fetchURLV5`） | `token` + `userid`（≠0）+ `KUGOU_API_MID`，`dfid` 可选（缺了随机生成） | 有 |
| PrivURLV6 | 同上，另可选 `vip_token`/`viptoken`、`vip_type` | 有（缺 vip_token） |
| songinfo v2（`fetchSonginfoV2`） | 硬性 `t` + `KugooID`，另用 `mid`/`kg_mid`、`uuid`、`dfid`/`kg_dfid` | **没有** |
| tracker（`fetchTrackerSongInfo`） | 不解析字段，整串原样发，服务端自认 | — |
| VIP 判定（`vip.kugou.com`） | 不解析字段，整串原样发 | — |
| 我的歌单 | `userid` + `token` + `KUGOU_API_MID` + `dfid` | 有（缺 dfid，用随机） |

扫码登录给的 Cookie 字段（`login.go`）：`token`、`userid`、`KUGOU_API_GUID`、`KUGOU_API_MID`、`KUGOU_API_MAC`、`KUGOU_API_DEV`。无 `t`、`KugooID`、`dfid`。

### 补了什么

- **合并式导入，不是替换**（`sidecar/cookie.go` 新增）：纯网页串直接替换会断掉 V5/PrivURLV6/我的歌单（它们硬性要求 App 三件套）。导入时保留已存的 App 身份字段，叠加网页字段（`t`、`KugooID`、`mid`、`kg_mid`、`uuid`、`dfid`、`kg_dfid` 等）；网页串里零散的同名 `token`/`userid`/`KUGOU_API_MID` 不覆盖 App 身份；但粘贴的串本身带有完整 App 三件套时，App 字段正常覆盖（双向合并都通）。
- **校验与报错**：粘贴的串既无网页字段（`t`/`KugooID` 任一）又无 App 字段时返回 400，明确告诉用户缺了什么；只有 `t` 缺 `KugooID` 时接受进来并报缺字段，不一棍子打死。
- **状态可查**：`/api/auth/status` 新增 `cookie_source`（`app`/`web`/`merged`/`anonymous`）、`app_cookie`、`web_cookie`、`songinfo_v2`；`cookieUserID` 回退到 `KugooID`；导入返回里只含字段名与布尔值，**不含任何 Cookie 值**（测试覆盖了不泄漏）。
- **前端**：导入页签写清三步操作（www.kugou.com 登录 → F12 网络 → 复制请求头里的整串 Cookie → 粘贴），并写明“Cookie 就是登录凭据，只存本机，千万别发到聊天里”；导入成功后显示服务端返回的提示与补上的字段名，再点“完成”关闭；“我的音乐”页显示 `merged` 时标注“网页登录已合并（songinfo v2 可用）”。
- **回归 bug（真跑发现的）**：第一版合并只处理了“网页串贴到 App 串上”，反向（App 串贴到已存的网页串上）会把 App 字段全丢掉——本地真跑 sidecar 时复现并修掉，补了 `TestMergeImportedCookieAppOntoWeb` 与 `TestHandleAuthCookieAppOntoWeb`。

### 本次验证（本地，2026-12-11，假 Cookie，不连酷狗）

- `go vet`、`go test ./...`（新增 `sidecar/cookie_test.go`：解析、双向合并、字段判定、user_id 回退、处理器三态、返回体不泄漏值）、`npm run build`（279.92 kB）、`cargo check` 全部通过。
- 真跑 sidecar（临时数据目录，端口 17892）：匿名状态 `cookie_source=anonymous`；导入网页串 → `web`、`songinfo_v2=true`、`user_id` 从 KugooID 取到、`added_web_fields=[t KugooID mid dfid]`；再导入 App 串 → `merged`、`app_cookie=true`、`web_cookie=true`；无意义串 `foo=bar` → 400 且不存盘；日志里无假 Cookie 值。

### 部署后待验证（knight，真网页 Cookie）

- captain 按应用内三步拿到网页 Cookie 并导入后，`/api/auth/status` 应为 `merged`、`songinfo_v2=true`。
- 用 `/api/song/probe` 对带 Extra 的歌探 standard/high：看是否还回退 auto，是否真的出 128k/320k 链接、缓存文件是否变小。这是本次最关键的待验项——**本地无法验证**：songinfo v2 与 tracker 认不认网页 Cookie、返回什么档位，只有真 Cookie + 真接口能测。
- VIP 是否变 true（`vip.kugou.com` 对合并后的整串 Cookie 的判定）。
- 注意：网页 Cookie 会过期，过期后取链/VIP 会失败，需重新导入；退出登录即清除本地凭据。

### 风险

- Cookie 就是登录凭据：泄露等于账号被盗用。导入只存本机 AES 加密文件，绝不经聊天传递；captain 只在应用内粘贴，不要发给任何人（包括发给我）。
- 网页登录本身走酷狗正常登录流程，无额外接口调用；但酷狗可能对网页端登录做风控，Cookie 有效期未知，过期需重导。
- songinfo v2 拿到链接也不保证是低档位：该接口只返回一个 play_url，档位由服务端定，实测为准，不要先声称“导入就能拿 128k”。


## 八、songinfo v2 接进取链路径（2026-12-11，本地实现，未部署）

### 背景

2026-12-11 12:22 验证：captain 已导入网页 Cookie（`cookie_source=merged`、`songinfo_v2=true`），但《晴天》探 standard/high 仍回退 auto 出 31.6MB FLAC。查代码发现 `ResolveURLInfo` 的解析路径里根本没调 songinfo v2：只有 tracker 直连 → 库 `GetDownloadURLWithQuality`（V5 写死 flac）→ 回退 auto；`songinfo_v2:true` 只是“Cookie 里有网页字段”的指示灯。

### 接线位置（`sidecar/kugou.go`，`ResolveURLInfo` 显式档位分支）

新顺序：1. tracker 直连 → **2. songinfo v2（新增）** → 3. 库逐档（V5）→ 4. 回退 auto。放第 2 步的原因：V5 对显式低档位注定失败（返回 FLAC、库内校验判档位不符），走它只是白烧时间；v2 是剩下的唯一一条可能返回真正低档位文件的路。失败不影响后路。

### 判定方法

- 库的 `GetDownloadURLBySonginfo` 只返回一个 URL 字符串（码率/体积/扩展名都在库内丢了），档位由服务端定，所以必须自己探链：`probeAudioHead` 对链接做 Range 探测（只读响应头与前 1KB），扩展名取 URL 后缀、缺了用 Content-Type；体积优先取 Content-Range 的总数，206 的 Content-Length（1024）绝不当总体积；再用与库相同的档位线 `classifyKugouQuality` 分类，分类与所要档位一致才用（`low` 也接受 `standard`，与 tracker 路同一规则）。
- 没拿到体积时，lossy 档一律不接受（320k 也会被算成 low，宁可放弃也不错标）；只有无损扩展名本身能定档，不受这条限制。
- 边界：只有 Cookie 里有网页字段（`t` + `KugooID`，`hasWebCookie`）时才走 v2，匿名/纯扫码登录直接跳过；v2 单步总预算 20 秒（库内 `utils.Get` 默认 2 分钟超时，两个 songinfo 请求串行，必须自己卡上限）；日志只记 hash 前 8 位与判定结果，不记 Cookie 值、token、完整链接。

### 本次验证（本地）

- `go vet`、`go test ./...`（新增 `sidecar/songinfo_test.go`：Content-Type 映射、Content-Range 解析、档位接受规则、v2 判定表、httptest 探链四种响应、探链超时、无网页字段时跳过且不发请求）、`npm run build`（279.94 kB）、`cargo check` 全部通过。

### 部署后待验证（knight，真网页 Cookie）

- 用 `/api/song/probe` 对带 Extra 的歌探 standard/high：是否还回退 auto；若拿到链接，看 `quality` 字段与缓存文件大小是否真的变小（128k 约 3.6MB、320k 约 8MB，而非 31.6MB FLAC）。
- v2 返回的档位由服务端定，仍不保证拿到 128k/320k；若 v2 也只给 FLAC，低档位问题就无解于当前接口组合，需另想办法（或接受现状）。
- VIP 是否受影响（v2 不走 VIP 判定接口，预期无影响，顺带观察）。
