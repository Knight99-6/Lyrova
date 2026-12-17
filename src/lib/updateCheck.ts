// 检查更新（captain 2026-12-17 定）：从 GitHub Release 查，
// 仓库 Knight99-6/Lyrova。修 bug 不打新版号、v0.1.0 安装包
// 覆盖更新，所以除了比版本号，还记安装包基线（sidecar 路
// 是安装包 sha256，API 路是更新时间+大小）：同版号但安装包
// 换了也报有更新。首次检查只记基线不误报（手里这份可能
// 就是最新覆盖版）。
// 403 根因（captain 2026-12-17 实报）：api.github.com 未登录
// 限流 60 次/小时/IP，共享出口 IP 很容易被限。所以先走本地
// sidecar 抓 github.com 发布页（不吃 API 限流），sidecar
// 拿不到才回退 GitHub API，API 限流时明说恢复时间。
export const CURRENT_VERSION = '0.1.0';
export const UPDATE_REPO = 'Knight99-6/Lyrova';
export const UPDATE_API_URL = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
export const UPDATE_PAGE_URL = `https://github.com/${UPDATE_REPO}/releases/latest`;
export const AUTO_UPDATE_KEY = 'lyrova-auto-update-check';
export const UPDATE_STATE_KEY = 'lyrova-update-state';
export const AUTO_UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface UpdateInfo {
  version: string;
  pageUrl: string;
  downloadUrl: string;
  assetStamp: string; // 安装包 updated_at|size，同版覆盖靠它
}

export type UpdateResult =
  | { kind: 'latest'; info: UpdateInfo }
  | { kind: 'update'; info: UpdateInfo; reason: 'version' | 'repacked' }
  | { kind: 'error'; message: string };

export function compareVersion(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

export function parseRelease(json: unknown): UpdateInfo | null {
  if (!json || typeof json !== 'object') return null;
  const r = json as Record<string, unknown>;
  const tag = typeof r.tag_name === 'string' ? r.tag_name : '';
  if (!tag) return null;
  const assets = Array.isArray(r.assets) ? r.assets as Record<string, unknown>[] : [];
  const exe = assets.find((a) => typeof a.name === 'string' && /\.exe$/i.test(a.name as string)) ?? assets[0];
  return {
    version: tag.replace(/^v/i, ''),
    pageUrl: typeof r.html_url === 'string' ? r.html_url : UPDATE_PAGE_URL,
    downloadUrl: exe && typeof exe.browser_download_url === 'string' ? exe.browser_download_url : UPDATE_PAGE_URL,
    assetStamp: exe ? `api:${String(exe.updated_at ?? '')}|${String(exe.size ?? '')}` : '',
  };
}

// sidecar /api/update-check 的信封 { ok, data: { version,
// page_url, download_url, asset_stamp } }。
export function parseSidecarUpdate(json: unknown): UpdateInfo | null {
  if (!json || typeof json !== 'object') return null;
  const env = json as Record<string, unknown>;
  const d = (env.ok === true && env.data && typeof env.data === 'object'
    ? env.data : env) as Record<string, unknown>;
  const version = typeof d.version === 'string' ? d.version.replace(/^v/i, '') : '';
  if (!version) return null;
  return {
    version,
    pageUrl: typeof d.page_url === 'string' ? d.page_url : UPDATE_PAGE_URL,
    downloadUrl: typeof d.download_url === 'string' ? d.download_url : UPDATE_PAGE_URL,
    assetStamp: typeof d.asset_stamp === 'string' ? d.asset_stamp : '',
  };
}

// 基线格式分家：sha256:（sidecar 路）/ api:（API 路）/ 旧版
// 无前缀。换路导致格式变了不算安装包被覆盖，只重置基线，
// 不然升级后首次检查会误报有更新。
function stampFamily(stamp: string): string {
  const prefix = stamp.split(':')[0];
  return prefix === 'sha256' || prefix === 'api' ? prefix : 'legacy';
}

interface UpdateState { lastCheckAt: number; assetStamp: string }

function readState(storage: Pick<Storage, 'getItem'>): UpdateState {
  try {
    const raw = storage.getItem(UPDATE_STATE_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<UpdateState>;
      return { lastCheckAt: Number(s.lastCheckAt) || 0, assetStamp: String(s.assetStamp ?? '') };
    }
  } catch { /* 坏存档当首次 */ }
  return { lastCheckAt: 0, assetStamp: '' };
}

export function autoUpdateEnabled(storage: Pick<Storage, 'getItem'>): boolean {
  return storage.getItem(AUTO_UPDATE_KEY) !== 'off'; // 默认开
}

export function shouldAutoCheck(storage: Pick<Storage, 'getItem'>, now: number): boolean {
  return autoUpdateEnabled(storage) && now - readState(storage).lastCheckAt >= AUTO_UPDATE_INTERVAL_MS;
}

export async function checkForUpdate(
  fetchFn: typeof fetch = fetch,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
  now: number = Date.now(),
  resolveBase: () => Promise<string | null> = async () => {
    try {
      const { sidecarBase } = await import('./api');
      return await sidecarBase();
    } catch { return null; }
  },
): Promise<UpdateResult> {
  let info: UpdateInfo | null = null;
  // 先走本地 sidecar 抓发布页，不吃 GitHub API 限流。
  try {
    const base = await resolveBase();
    if (base) {
      const resp = await fetchFn(`${base.replace(/\/$/, '')}/api/update-check`);
      if (resp.ok) info = parseSidecarUpdate(await resp.json());
    }
  } catch { info = null; }
  if (!info) {
    // sidecar 拿不到才回退 GitHub API。
    try {
      const resp = await fetchFn(UPDATE_API_URL, {
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      });
      if (!resp.ok) {
        if (resp.status === 403 || resp.status === 429) {
          const reset = Number(resp.headers?.get?.('x-ratelimit-reset')) || 0;
          const when = reset
            ? `，约 ${new Date(reset * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} 后恢复`
            : '';
          return { kind: 'error', message: `检查失败，GitHub 接口限流（${resp.status}）${when}，稍后再试。` };
        }
        return { kind: 'error', message: `检查失败（GitHub 返回 ${resp.status}），稍后再试。` };
      }
      info = parseRelease(await resp.json());
    } catch {
      return { kind: 'error', message: '检查失败，连不上 GitHub，检查网络后再试。' };
    }
  }
  if (!info) return { kind: 'error', message: '检查失败，GitHub 上没读到发布信息。' };
  const prev = readState(storage);
  try {
    storage.setItem(UPDATE_STATE_KEY, JSON.stringify({ lastCheckAt: now, assetStamp: info.assetStamp }));
  } catch { /* 存不了只影响覆盖检测 */ }
  if (compareVersion(info.version, CURRENT_VERSION) > 0) return { kind: 'update', info, reason: 'version' };
  if (prev.assetStamp && info.assetStamp && prev.assetStamp !== info.assetStamp
    && stampFamily(prev.assetStamp) === stampFamily(info.assetStamp)) {
    return { kind: 'update', info, reason: 'repacked' };
  }
  return { kind: 'latest', info };
}
