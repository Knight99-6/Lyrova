// 自定义导入字体：文件存 sidecar 数据目录 fonts/，前端用
// FontFace 注册为 LyrovaCustom-<id>，桌面歌词窗与主窗各
// 注册一份。注册失败（文件损坏/已删）静默回退雅黑。
import { api } from './api.js';
import type { CustomFont } from './api.js';

export type { CustomFont };

const registered = new Set<string>();

export async function registerCustomFonts(fonts: CustomFont[]): Promise<void> {
  if (typeof document === 'undefined' || !('FontFace' in window)) return;
  await Promise.all(fonts.map(async (f) => {
    const family = `LyrovaCustom-${f.id}`;
    if (registered.has(family)) return;
    registered.add(family);
    try {
      const url = await api.fontFileUrl(f.id);
      const face = new FontFace(family, `url(${url})`);
      await face.load();
      document.fonts.add(face);
    } catch {
      registered.delete(family);
    }
  }));
}

export async function loadAndRegisterCustomFonts(): Promise<CustomFont[]> {
  try {
    const { fonts } = await api.fonts();
    await registerCustomFonts(fonts);
    return fonts;
  } catch {
    return [];
  }
}

// 一键下载安装开源字体（设置页）：直链指向官方仓库的单个字体
// 文件，走 raw.githubusercontent.com（该域名带
// Access-Control-Allow-Origin: *，前端 fetch 可跨域读；
// GitHub Release 资产与 jsDelivr 对 20MB+ 的中文字体不可靠，
// 故不用）。下载后转 File 交现有 importCustomFont 导入注册，
// 与手动导入同一条路（sidecar 校验魔数、50MB 上限）。
// 注意：打包应用的 CSP connect-src 目前只放行 self 与
// 127.0.0.1，真机 fetch 外部直链可能被安全策略拦截——
// 失败时界面明说并保留官网链接手动下载导入，不假装成功。
export interface OpenFontDownload {
  id: string;
  label: string;
  filename: string;
  url: string;
  sizeLabel: string;
  license: string;
}

export const OPEN_FONT_DOWNLOADS: OpenFontDownload[] = [
  {
    id: 'lxgw-wenkai',
    label: '霞鹜文楷',
    filename: 'LXGWWenKai-Regular.ttf',
    url: 'https://raw.githubusercontent.com/lxgw/LxgwWenKai/main/fonts/TTF/LXGWWenKai-Regular.ttf',
    sizeLabel: '约 25MB',
    license: 'SIL OFL 1.1',
  },
  {
    id: 'source-han-sans-sc',
    label: '思源黑体',
    filename: 'SourceHanSansSC-Regular.otf',
    url: 'https://raw.githubusercontent.com/adobe-fonts/source-han-sans/release/OTF/SimplifiedChinese/SourceHanSansSC-Regular.otf',
    sizeLabel: '约 16MB',
    license: 'SIL OFL 1.1',
  },
  {
    id: 'source-han-serif-sc',
    label: '思源宋体',
    filename: 'SourceHanSerifSC-Regular.otf',
    url: 'https://raw.githubusercontent.com/adobe-fonts/source-han-serif/release/OTF/SimplifiedChinese/SourceHanSerifSC-Regular.otf',
    sizeLabel: '约 24MB',
    license: 'SIL OFL 1.1',
  },
];

// 与 sidecar fonts.go 同口径的字体文件头魔数：
// TTF 00 01 00 00 / 'true'、OTF 'OTTO'、TTC 'ttcf'、
// WOFF 'wOFF'、WOFF2 'wOF2'。下载到 HTML 错误页时在这里挡下。
export function isFontMagic(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (tag === 'OTTO' || tag === 'ttcf' || tag === 'wOFF' || tag === 'wOF2' || tag === 'true') return true;
  return bytes[0] === 0x00 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00;
}

export const FONT_IMPORT_MAX_BYTES = 50 * 1024 * 1024;

// 下载单个开源字体并转成 File。任何失败都抛带原因的 Error，
// 调用方原样显示（不静默、不假装装好）。
export async function downloadOpenFont(
  entry: OpenFontDownload,
  fetchImpl: typeof fetch = fetch,
): Promise<File> {
  let res: Response;
  try {
    res = await fetchImpl(entry.url);
  } catch {
    throw new Error(
      `下载${entry.label}失败：连不上字体直链（网络不通，或应用安全策略/CORS 拦截了外部下载）。` +
      '可以点下面官网链接用浏览器下载字体文件，再在上面手动导入。',
    );
  }
  if (!res.ok) {
    throw new Error(`下载${entry.label}失败：字体直链返回 HTTP ${res.status}，稍后重试，或点官网链接手动下载导入。`);
  }
  const blob = await res.blob();
  if (blob.size === 0) {
    throw new Error(`下载${entry.label}失败：拿到的文件是空的，稍后重试。`);
  }
  if (blob.size > FONT_IMPORT_MAX_BYTES) {
    throw new Error(`下载${entry.label}失败：文件 ${(blob.size / 1024 / 1024).toFixed(1)}MB 超过导入上限 50MB。`);
  }
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  if (!isFontMagic(head)) {
    throw new Error(`下载${entry.label}失败：拿到的不是字体文件（可能被重定向到错误页），稍后重试或手动下载导入。`);
  }
  const type = entry.filename.endsWith('.otf') ? 'font/otf' : 'font/ttf';
  return new File([blob], entry.filename, { type });
}
