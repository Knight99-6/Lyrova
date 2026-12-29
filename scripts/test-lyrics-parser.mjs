// 前端歌词解析器测试：用 sidecar 解出来的真实 verbatim LRC
//（《晴天》- 周杰伦，KRC 转来）验证逐字时间戳解析。
// 跑法：node scripts/test-lyrics-parser.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/lyrics.ts',
  '--outDir', path.join(os.tmpdir(), 'lyrics-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { parseLyric, activeLineIndex, activeWordIndex, isLyricCreditLine, verticalSubTokens, verticalTranslationChars, normalizeTranslationFontSize, lyricTextUnits, timedLyricUnits } = await import(pathToFileURL(path.join(os.tmpdir(), 'lyrics-out', 'lyrics.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

const raw = fs.readFileSync('sidecar/testdata/verbatim_sample.lrc', 'utf8');
const parsed = parseLyric(raw);
check(parsed.lines.length === 51, `真实歌词 63 行滤掉 12 行制作名单应为 51 行，实际 ${parsed.lines.length} 行`);
check(parsed.tags.ti === '晴天', `标题应为 晴天，实际 ${parsed.tags.ti}`);
const first = parsed.lines[0];
check(first.words.length > 5, `首行应有多个逐字时间戳，实际 ${first.words.length} 个词`);
check(first.words[0].text === '晴' && first.words[0].start === 0 && first.words[0].end === 160,
  `首词应为 晴 [0,160]，实际 ${JSON.stringify(first.words[0])}`);
const wordTimed = parsed.lines.filter((l) => l.words.length > 1).length;
check(wordTimed === 51, `逐字行应为 51，实际 ${wordTimed}`);

// 播放到 1000ms 时：应在第 0 行，第 7 个词（杰，960-1120）。
check(activeLineIndex(parsed.lines, 1000) === 0, 't=1000ms 应在第 0 行');
check(activeWordIndex(parsed.lines[0], 1000) === 6, `t=1000ms 词下标应为 6，实际 ${activeWordIndex(parsed.lines[0], 1000)}`);

// 普通 LRC 回退格式。
const plain = parseLyric('[ti:Test]\n[00:10.00]第一行\n[00:15.50]第二行\n');
check(plain.lines.length === 2, '普通 LRC 应解析出 2 行');
check(plain.lines[0].words.length === 1 && plain.lines[0].words[0].text === '第一行', '普通 LRC 整行应为一个词');
check(plain.lines[0].end === 15500, `普通 LRC 行结束应为下一行开始 15500，实际 ${plain.lines[0].end}`);

// KRC language 轨道交错输出（music-lib ConvertVerbatimLRC 形态：
// 原文→罗马音→翻译，同起止时间戳，罗马音逐词继承原文时间戳，
// 翻译整行一个词）。样本按该格式构造。
const both = parseLyric([
  '[00:01.00]家[00:01.48]まで[00:01.98]',
  '[00:01.00]ie[00:01.48]made[00:01.98]',
  '[00:01.00]送我回家[00:01.98]',
  '[00:02.50]世界[00:03.30]',
].join('\n'));
check(both.lines.length === 2, `原文+罗马音+翻译应合并为 1 行加下行，实际 ${both.lines.length} 行`);
check(both.lines[0].text === '家まで' && both.lines[0].roma === 'ie made'
  && both.lines[0].translation === '送我回家',
  `合并字段错误: ${JSON.stringify(both.lines[0])}`);
check(both.lines[0].words.length === 2 && both.lines[1].translation === undefined
  && both.lines[1].roma === undefined, '无附属行的行不应带翻译/罗马音字段');
check(activeLineIndex(both.lines, 2600) === 1, '合并后当前行判定应仍准');

const tsOnly = parseLyric('[00:01.00]你[00:01.50]好[00:02.00]\n[00:01.00]hello[00:02.00]');
check(tsOnly.lines.length === 1 && tsOnly.lines[0].translation === 'hello'
  && tsOnly.lines[0].roma === undefined, `只有翻译应合并为 translation: ${JSON.stringify(tsOnly.lines)}`);

const romaOnly = parseLyric('[00:01.00]你[00:01.50]好[00:02.00]\n[00:01.00]ni[00:01.50]hao[00:02.00]');
check(romaOnly.lines.length === 1 && romaOnly.lines[0].roma === 'ni hao'
  && romaOnly.lines[0].translation === undefined, `只有罗马音应合并为 roma: ${JSON.stringify(romaOnly.lines)}`);

// 罗马音数据缺尾：只剩第一个词、结束时间早于原文行尾，仍是罗马音。
const romaTrunc = parseLyric(
  '[00:01.00]你[00:01.50]好[00:02.00]啊[00:02.50]\n[00:01.00]ni[00:01.50]');
check(romaTrunc.lines.length === 1 && romaTrunc.lines[0].roma === 'ni',
  `截断罗马音应合并: ${JSON.stringify(romaTrunc.lines)}`);

// 单词原文 + 两行附属：形态不可区分，靠输出顺序定性（罗马音在前）。
const oneWord = parseLyric('[00:01.00]愛[00:02.00]\n[00:01.00]ai[00:02.00]\n[00:01.00]爱[00:02.00]');
check(oneWord.lines.length === 1 && oneWord.lines[0].roma === 'ai'
  && oneWord.lines[0].translation === '爱', `单词行双附属应按顺序定性: ${JSON.stringify(oneWord.lines)}`);

// 普通 LRC 双语：同时间戳两行单戳文本，第二行按翻译合并。
const plainBi = parseLyric('[00:10.00]hello world\n[00:10.00]你好世界\n[00:15.00]next\n');
check(plainBi.lines.length === 2 && plainBi.lines[0].translation === '你好世界'
  && plainBi.lines[0].end === 15000, `普通 LRC 双语应合并且行尾补齐: ${JSON.stringify(plainBi.lines)}`);

// 容错：时间戳不对齐不合并；同起点但逐字时间戳对不上的多词行不合并；
// 完全重复行丢弃。
const misaligned = parseLyric('[00:01.00]你[00:01.50]好[00:02.00]\n[00:01.01]hello[00:02.00]');
check(misaligned.lines.length === 2 && misaligned.lines[0].translation === undefined,
  '开始时间戳差 10ms 不应合并');
const nonMirror = parseLyric('[00:01.00]你[00:01.50]好[00:02.00]\n[00:01.00]a[00:01.30]b[00:02.00]');
check(nonMirror.lines.length === 2 && nonMirror.lines[0].roma === undefined,
  '逐字时间戳对不上的同起点行不应误吞为罗马音');
const dup = parseLyric('[00:01.00]你[00:01.50]好[00:02.00]\n[00:01.00]你[00:01.50]好[00:02.00]');
check(dup.lines.length === 1, '完全重复行应丢弃');

// 真实样本无翻译轨道：滤名单后 51 行且不带附属字段。
check(parsed.lines.every((l) => l.translation === undefined && l.roma === undefined),
  '无翻译轨道的真实歌词不应出现附属字段');

// 制作名单/版权行过滤（captain《小半》截图：名单占顶部当歌词唱）。
const credits = parseLyric([
  '[00:00.00]和声：戾格[00:02.00]',
  '[00:02.00]混音师：雷昊宇[00:04.00]',
  '[00:04.00]制作统筹：林晓渝[00:06.00]',
  '[00:06.00]出品：胖达工作室[00:08.00]',
  '[00:08.00]词曲提供：词曲家[00:10.00]',
  '[00:10.00]未经著作权人书面许可，不得以任何方式（包括翻唱、翻录等）使用[00:14.00]',
  '[00:14.00]看[00:14.50]过[00:15.00]怎[00:15.50]样[00:16.00]的[00:16.50]风[00:17.00]景[00:18.00]',
  '[00:18.00]才不愿沉溺阴影[00:22.00]',
].join('\n'));
check(credits.lines.length === 2 && credits.lines[0].text === '看过怎样的风景',
  `名单行应全过滤只剩歌词: ${JSON.stringify(credits.lines.map((l) => l.text))}`);
check(isLyricCreditLine('作词：某人') && isLyricCreditLine('未经著作权人书面许可，不得以任何方式使用')
  && !isLyricCreditLine('看过怎样的风景') && !isLyricCreditLine('制作梦想的旅途'),
  '名单判定只认行首工种/版权声明，不误伤歌词');

// 秋原依《错季》第一句不见了（captain 实报）：推广行、推广
// 名单与第一句同为 34.65 秒。名单行不许把同起点正文当
// 翻译吞掉，制作公司/推广/星曜计划行本身也要过滤。
const cuojiPlain = parseLyric([
  '[00:21.25]制作公司：Hikoon Music',
  '[00:34.65]『酷狗音乐人 • 星曜计划』',
  '[00:34.65]推广：璀璨星河',
  '[00:34.65]话题结束在最炎热的天气',
  '[00:42.22]分手两个字就像一句咒语',
].join('\n'));
check(cuojiPlain.lines.length === 2 && cuojiPlain.lines[0].text === '话题结束在最炎热的天气',
  `同起点推广行不吞第一句（普通LRC）: ${JSON.stringify(cuojiPlain.lines.map((l) => l.text))}`);
const cuojiVerbatim = parseLyric([
  '[00:34.65]『[00:34.65]酷[00:34.65]狗[00:34.65]音[00:34.65]乐[00:34.65]人 [00:34.65]• [00:34.65]星[00:34.65]曜[00:34.65]计[00:34.65]划』[00:34.65]',
  '[00:34.65]推[00:34.65]广[00:34.65]：[00:34.65]璀[00:34.65]璨[00:34.65]星[00:34.65]河[00:34.65]',
  '[00:34.65]话[00:35.00]题[00:35.50]结[00:36.00]束[00:42.22]',
  '[00:42.22]分[00:43.00]手[00:47.66]',
].join('\n'));
check(cuojiVerbatim.lines.length === 2 && cuojiVerbatim.lines[0].text === '话题结束',
  `同起点推广行不吞第一句（逐字）: ${JSON.stringify(cuojiVerbatim.lines.map((l) => l.text))}`);
check(isLyricCreditLine('制作公司：Hikoon Music') && isLyricCreditLine('推广：璀璨星河')
  && isLyricCreditLine('『酷狗音乐人 • 星曜计划』') && !isLyricCreditLine('话题结束在最炎热的天气'),
  '制作公司/推广/星曜计划算名单，第一句不误伤');

// 对唱标记残行（captain 截图竖排次行只剩「合：」）：
// 独立残行过滤，行首标记剥掉保留正文。
const duet = parseLyric([
  '[00:00.00]别忘记刚才有练过[00:04.00]',
  '[00:04.00]合：[00:05.00]',
  '[00:05.00]合：散落一地拥抱[00:09.00]',
  '[00:09.00]男：又是艳阳天[00:13.00]',
].join('\n'));
check(duet.lines.length === 3
  && duet.lines[1].text === '散落一地拥抱'
  && duet.lines[2].text === '又是艳阳天',
  `对唱残行应过滤/剥标记: ${JSON.stringify(duet.lines.map((l) => l.text))}`);

check(JSON.stringify(verticalSubTokens('But things changed suddenly', true)) === JSON.stringify(['But','things','changed','suddenly']),
  '竖排译文按词不拆字母');
check(JSON.stringify(verticalSubTokens('下一句歌词', false)) === JSON.stringify(['下','一','句','歌','词']),
  '竖排下一句保持逐字不变');

// Call your name 实证：译文行尾（下一句开始）长于原文行尾，
// 仍须合并为 translation，不能成独立行绕过翻译开关。
const longTrans = parseLyric([
  "[00:58.92]I [00:59.06]lost [00:59.24]my [00:59.48]dreams [01:00.59]in [01:01.76]this [01:02.18]disaster[01:03.36]",
  "[00:58.92]我失去了梦想[01:06.03]",
  "[01:06.03]I'm [01:06.40]crying[01:07.92]",
].join('\n'));
check(longTrans.lines.length === 2 && longTrans.lines[0].text.includes('disaster')
  && longTrans.lines[0].translation === '我失去了梦想',
  `长行尾译文应合并: ${JSON.stringify(longTrans.lines)}`);
// 102 译文列：字母正立逐个、空格保留；译文字号钳制。
check(JSON.stringify(verticalTranslationChars('I am crying')) === JSON.stringify(['I',' ','a','m',' ','c','r','y','i','n','g']),
  '译文列应字母逐个保留空格');
check(normalizeTranslationFontSize('16') === 16 && normalizeTranslationFontSize(99) === 32
  && normalizeTranslationFontSize(1) === 10 && normalizeTranslationFontSize(undefined) === 16,
  '译文字号应钳制 10-32 默认 16');

console.log('歌词解析器测试全部通过');

// 分词单位：中文逐字、其他语言按单词/词组不拆字母。
check(JSON.stringify(lyricTextUnits('把夜晚折成')) === JSON.stringify(['把','夜','晚','折','成']), '中文逐字');
check(JSON.stringify(lyricTextUnits("don't stop, believin'")) === JSON.stringify(["don't",' ','stop,',' ',"believin'"]), '英文整词标点贴词');
check(JSON.stringify(lyricTextUnits('너의 이름은 희망')) === JSON.stringify(['너의',' ','이름은',' ','희망']), '韩语按词组');
check(lyricTextUnits('君の名は希望です').join('|') === '君|の|名|は|希望|です', '日语按词组分词');
check(JSON.stringify(lyricTextUnits('Привет мир')) === JSON.stringify(['Привет',' ','мир']), '俄语整词');
check(JSON.stringify(lyricTextUnits('ฉันรักเธอ')) === JSON.stringify(['ฉัน','รัก','เธอ']), '泰语按词组');
const enUnits = timedLyricUnits([{start:0,end:100,text:'l'},{start:100,end:200,text:'o'},{start:200,end:300,text:'v'},{start:300,end:400,text:'e'},{start:400,end:500,text:' '},{start:500,end:900,text:'you'}]);
check(enUnits.length === 2 && enUnits[0].text === 'love' && enUnits[0].start === 0 && enUnits[0].end === 400, 'KRC逐字母跨词合并整词时间');
check(enUnits[1].text === 'you' && enUnits[1].start === 500, '英文第二词时间');
if (failures > 0) { console.error(`${failures} 项失败`); process.exit(1); }
