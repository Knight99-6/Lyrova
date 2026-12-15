// 曲风自动推荐版式（captain 批准队列）：第一次播的歌（无歌曲
// 记忆）按歌名/歌手/专辑关键词与时长启发式推荐版式，拿不准
// 返回 null 用全局默认，不乱套。纯函数可测；套用与存歌曲记忆
// 在 player.tsx，用户手动改过即有记忆、之后不再自动覆盖。
import type { FsDecorSet, FsLayout } from './fullscreenLayout.js';

export interface LayoutRecommendInput {
  name: string;
  artist: string;
  album?: string;
  duration?: number; // 秒，0/缺失=未知
  // 是否有译文：决策时歌词还没加载完，调用方一般传不到；
  // 纯函数留这个信号，有译文的外文歌更适合深空掠影。
  hasTranslation?: boolean;
}

export interface LayoutRecommendation {
  layout: FsLayout;
  // 推荐的装饰多选；undefined=不碰装饰、保持全局/记忆的装饰。
  decor?: FsDecorSet;
  reason: string; // 给提示/日志看的中文理由
}

// 关键词表：只收指向性强的词。雨/夜/梦/爱这类满大街的词不收，
// 免得每首歌都被套上同一版式（拿不准就回 null）。
const RULES: { layout: FsLayout; decor?: FsDecorSet; reason: string; words: string[] }[] = [
  {
    layout: 'fallflower', reason: '古风国风',
    words: ['古风', '国风', '国潮', '戏腔', '江湖', '长安', '红尘', '相思', '故里',
      '山水', '琵琶', '古筝', '二胡', '昆曲', '京剧', '黄梅戏', '水墨', '烟雨',
      '长亭', '西楼', '青衣', '花旦', '故人', '归人', '江南'],
  },
  {
    layout: 'lightriver', decor: ['galaxy'], reason: '燃系摇滚',
    words: ['摇滚', '热血', '重金属', '朋克', '燃烧', '战歌', 'rock', 'metal', 'punk'],
  },
  {
    layout: 'deepspace', reason: '星空宇宙',
    words: ['星空', '星辰', '银河', '宇宙', '星河', '星星', '月亮', '星轨', '夜空'],
  },
  {
    layout: 'karaoke', reason: '影视原声',
    words: ['主题曲', '片尾曲', '片头曲', '插曲', 'ost', '原声带', '电影'],
  },
  {
    layout: 'fallflower', reason: '樱花春天',
    words: ['樱花', '春天', '春日', '花开', '落花'],
  },
  {
    layout: 'vinyl', reason: '怀旧经典',
    words: ['怀旧', '经典老歌', '老歌', '岁月留声', '留声机', '黑胶'],
  },
  {
    layout: 'rainpoem', reason: '舒缓治愈',
    words: ['钢琴', '纯音乐', '轻音乐', '治愈', '安眠', '抒情', '慢歌', '民谣'],
  },
];

// 慢歌长时长阈值（秒）：5 分半以上多是抒情慢歌，配雨落成诗。
export const RECOMMEND_SLOW_SECONDS = 330;

function hasCjk(s: string): boolean {
  return /[\u4e00-\u9fff]/.test(s);
}
function hasKanaHangul(s: string): boolean {
  return /[\u3040-\u30ff\uac00-\ud7af]/.test(s);
}
function latinRatio(s: string): number {
  const letters = s.replace(/[^A-Za-z\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, '');
  if (!letters) return 0;
  const latin = (letters.match(/[A-Za-z]/g) ?? []).length;
  return latin / letters.length;
}

export function recommendLayout(input: LayoutRecommendInput): LayoutRecommendation | null {
  const name = (input.name ?? '').trim();
  const artist = (input.artist ?? '').trim();
  const album = (input.album ?? '').trim();
  if (!name && !artist) return null;
  const hay = `${name} ${artist} ${album}`.toLowerCase();

  // 关键词规则优先（指向性最强）。
  for (const rule of RULES) {
    if (rule.words.some((w) => hay.includes(w))) {
      return { layout: rule.layout, decor: rule.decor, reason: rule.reason };
    }
  }

  // 外文歌：歌名是日韩文，或歌名+歌手以拉丁字母为主且歌名无汉字
  // （英文歌），配深空掠影；有译文同样按外文处理。
  if (hasKanaHangul(name) || input.hasTranslation
    || (!hasCjk(name) && latinRatio(`${name} ${artist}`) >= 0.7 && /[A-Za-z]/.test(name))) {
    return { layout: 'deepspace', reason: '外文歌' };
  }

  // 慢歌长时长：只剩时长这一个信号时才用，短歌不猜。
  const duration = input.duration ?? 0;
  if (duration >= RECOMMEND_SLOW_SECONDS) {
    return { layout: 'rainpoem', reason: '长时长慢歌' };
  }

  return null;
}
