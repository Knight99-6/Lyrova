// 从封面取主色：封面先走 sidecar 的 /api/cover 代理（同源），
// canvas 才不会被跨域污染，可以读像素算平均色。
export interface CoverColors {
  primary: string; // rgb(r,g,b)
  dark: string;
  light: string;
}

function rgb(r: number, g: number, b: number): string {
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

export async function extractCoverColors(coverUrl: string): Promise<CoverColors> {
  const fallback: CoverColors = {
    primary: 'rgb(38,42,58)',
    dark: 'rgb(16,18,28)',
    light: 'rgb(120,124,150)',
  };
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('封面加载失败'));
      img.src = coverUrl;
    });
    const canvas = document.createElement('canvas');
    const size = 48;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return fallback;
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 128) continue;
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
    }
    if (n === 0) return fallback;
    r /= n; g /= n; b /= n;
    // 稍微提饱和，避免灰扑扑的背景。
    const max = Math.max(r, g, b, 1);
    const boost = Math.min(1.35, 160 / max);
    r *= boost; g *= boost; b *= boost;
    return {
      primary: rgb(r, g, b),
      dark: rgb(r * 0.35, g * 0.35, b * 0.35),
      light: rgb(Math.min(255, r * 1.6 + 40), Math.min(255, g * 1.6 + 40), Math.min(255, b * 1.6 + 40)),
    };
  } catch {
    return fallback;
  }
}
