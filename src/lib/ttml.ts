// Apple TTML 逐字歌词 → verbatim LRC（parseLyric 形态）。
// 与 sidecar ttml.go 同口径：span 逐词、p 逐行。

function ttmlTimeMs(v: string): number {
  const clean = v.trim().replace(/s$/, '');
  if (!clean) return 0;
  let sec = 0;
  for (const part of clean.split(':')) {
    const f = parseFloat(part);
    if (Number.isNaN(f)) return 0;
    sec = sec * 60 + f;
  }
  return Math.round(sec * 1000);
}

function stamp(ms: number): string {
  const t = Math.max(0, ms);
  const mm = String(Math.floor(t / 60000)).padStart(2, '0');
  const ss = String(Math.floor(t / 1000) % 60).padStart(2, '0');
  const xx = String(Math.floor((t % 1000) / 10)).padStart(2, '0');
  return `[${mm}:${ss}.${xx}]`;
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function convertTtmlToVerbatimLrc(ttml: string): string {
  const lines: string[] = [];
  const pRe = /<p\b[^>]*\bbegin="([^"]*)"[^>]*\bend="([^"]*)"[^>]*>([\s\S]*?)<\/p>/g;
  let pm: RegExpExecArray | null;
  while ((pm = pRe.exec(ttml)) !== null) {
    const [, pBegin, pEnd, inner] = pm;
    const spanRe = /<span\b[^>]*\bbegin="([^"]*)"[^>]*\bend="([^"]*)"[^>]*>([^<]*)<\/span>/g;
    let sm: RegExpExecArray | null;
    let line = '';
    let lineEnd = ttmlTimeMs(pEnd);
    let hasSpan = false;
    while ((sm = spanRe.exec(inner)) !== null) {
      const text = unescapeXml(sm[3]);
      if (!text.trim()) continue;
      hasSpan = true;
      line += stamp(ttmlTimeMs(sm[1])) + text;
      lineEnd = Math.max(lineEnd, ttmlTimeMs(sm[2]));
    }
    if (hasSpan) {
      if (lineEnd > 0) line += stamp(lineEnd);
      lines.push(line);
    } else {
      const text = unescapeXml(inner.replace(/<[^>]+>/g, '')).trim();
      if (text) lines.push(stamp(ttmlTimeMs(pBegin)) + text);
    }
  }
  return lines.join('\n');
}
