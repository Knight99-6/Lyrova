// 自定义导入字体：文件存 sidecar 数据目录 fonts/，前端用
// FontFace 注册为 LyrovaCustom-<id>，桌面歌词窗与主窗各
// 注册一份。注册失败（文件损坏/已删）静默回退雅黑。
import { api } from './api';
import type { CustomFont } from './api';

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
