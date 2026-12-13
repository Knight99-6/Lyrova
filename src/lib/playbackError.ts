// 播放错误处理：快速切歌/切音质重设 audio.src 时，上一轮未完成的
// audio.play() 会被新 load 打断，Promise 以 AbortError 拒绝，
// message 是英文 “The play() request was interrupted by a new load
// request.”。这不是真失败——新一轮播放会自己处理状态——必须静默
// 忽略，不能把英文原文塞进播放条报错区（2026-12-11 captain 实测：
// 歌在正常播，报错条却挂着这句英文）。
// 其余真错误统一转中文文案，sidecar 已给中文说明的原样保留。

interface ErrorLike {
  name?: unknown;
  message?: unknown;
}

function asErrorLike(e: unknown): ErrorLike | null {
  return e && typeof e === 'object' ? (e as ErrorLike) : null;
}

/** 是否为 play() 被新 load 打断的 AbortError（应静默忽略）。 */
export function isInterruptedPlayError(e: unknown): boolean {
  const err = asErrorLike(e);
  if (!err) return false;
  if (err.name === 'AbortError') return true;
  return typeof err.message === 'string'
    && err.message.includes('interrupted by a new load request');
}

// 弱网自动重试的错误分类（功能 12）：只有网络类才自动重取链
// 续播，解码失败/被打断重试也没用，直接报错。
// MediaError.code：1=ABORTED（换 src 打断）2=NETWORK（断流）
// 3=DECODE（数据坏）4=SRC_NOT_SUPPORTED。4 多数不是真格式
// 不支持，而是酷狗链接过期/被拒（403/404）时浏览器报的，
// 重取一条新链正是解法，所以与网络类同等重试；真格式问题
// 重试 3 次后照样报错，不会无限循环。
export type MediaErrorKind = 'aborted' | 'network' | 'decode' | 'unsupported' | 'unknown';

export function mediaErrorKind(code: number | null | undefined): MediaErrorKind {
  switch (code) {
    case 1: return 'aborted';
    case 2: return 'network';
    case 3: return 'decode';
    case 4: return 'unsupported';
    default: return 'unknown';
  }
}

/** audio error 事件是否值得自动重取链续播。 */
export function isRetryableMediaError(code: number | null | undefined): boolean {
  const kind = mediaErrorKind(code);
  return kind === 'network' || kind === 'unsupported';
}

/**
 * 取链/起播 Promise 拒绝是否值得自动重试：fetch 网络失败与
 * 链接失效（NotSupportedError）重试；AbortError（被新 load
 * 打断）和 NotAllowedError（自动播放拦截）不重试；
 * sidecar 给的中文业务错误（无版权/会员等）重试也不会变，
 * 不重试，原样报错。
 */
export function isRetryablePlaybackError(e: unknown): boolean {
  if (isInterruptedPlayError(e)) return false;
  const err = asErrorLike(e);
  if (!err) return false;
  const message = typeof err.message === 'string' ? err.message.trim() : '';
  if (/[\u3400-\u9fff]/.test(message)) return false;
  if (err.name === 'NotSupportedError') return true;
  if (err.name === 'TypeError' || /failed to fetch|network/i.test(message)) return true;
  return false;
}

/**
 * 播放失败后是否值得自动跳下一首：AbortError 不是真失败；
 * NotAllowedError 是自动播放拦截，跳哪首都会被拦，只会
 * 把队列烧完，必须停下等 captain 点播放。其余（无版权/
 * 权益不足/链接失效/网络）换一首可能就好，自动跳。
 */
export function isAutoSkippablePlaybackError(e: unknown): boolean {
  if (isInterruptedPlayError(e)) return false;
  const err = asErrorLike(e);
  if (err?.name === 'NotAllowedError') return false;
  return true;
}

/** 真播放失败的中文提示；不把英文原文泄漏到界面。
 * platformName 是当前音频实际来源平台（补播时酷我/波点等），
 * 报错标实际平台，不再一律写酷狗（captain 实测酷我补播
 * 播不了却提示酷狗链接太慢）。 */
export function playbackErrorMessage(e: unknown, platformName = ''): string {
  const err = asErrorLike(e);
  const message = typeof err?.message === 'string' ? err.message.trim() : '';
  // sidecar 返回的中文错误说明信息量够，原样保留。
  if (/[\u3400-\u9fff]/.test(message)) return message;
  if (err?.name === 'NotAllowedError') {
    return '播放被系统拦截，请再点一次播放。';
  }
  if (err?.name === 'NotSupportedError') {
    return '音频格式或链接不受支持，换一首或换个音质试试。';
  }
  if (err?.name === 'TypeError' || /failed to fetch|network/i.test(message)) {
    return '连不上本地音源服务或网络中断，稍后重试。';
  }
  return `播放失败：${platformName || '音频'}链接太慢或已失效，稍后重试或换一首。`;
}
