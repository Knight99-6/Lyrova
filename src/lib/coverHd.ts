// 封面背景高清化（captain 2026-12-27 实报封面背景很糊）：
// 各平台给的封面源多是小图（酷狗 stdmusic/240、QQ R300x300），
// 铺满全屏必然糊。作背景前把已知尺寸段换成大图档，取不到
// 大图时由调用方回退原图。只改尺寸段，不改图片本身。
export function hdCoverUrl(cover: string): string {
  if (!cover) return cover;
  let u = cover;
  // 酷狗：stdmusic/{size}/ 与 softhead/{size}/，1000 档实测可用。
  u = u.replace(/(\/stdmusic\/)\d+(\/)/, '$11000$2');
  u = u.replace(/(\/softhead\/)\d+(\/)/, '$1400$2');
  u = u.replace(/(\/uploadpic\/[^/]+\/)\d+(\/)/, '$1400$2');
  // QQ：T002R300x300M000 -> R800x800。
  u = u.replace(/R\d+x\d+(M000)/, 'R800x800$1');
  // 网易云：picUrl 带 param 裁切参数，放大到 1000。
  if (/music\.126\.net/.test(u)) {
    u = /[?&]param=/.test(u)
      ? u.replace(/([?&]param=)\d+y\d+/, '$11000y1000')
      : `${u}${u.includes('?') ? '&' : '?'}param=1000y1000`;
  }
  // B站：@宽w_高h 后缀是缩略规格，去掉取原图。
  if (/hdslb\.com/.test(u)) u = u.replace(/@\d+w_\d+h[^/]*$/, '');
  return u;
}
