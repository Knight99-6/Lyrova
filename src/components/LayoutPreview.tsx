// 版式菜单迷你预览（captain 批准）：每版式一个简化示意图，
// 纯 SVG 画字排列方式，不用外部图片。23 版式各有可辨识图案。
import { FS_LAYOUT_DEFAULT_COLORS } from '../lib/fullscreenLayout';
import type { FsLayout } from '../lib/fullscreenLayout';

// 示意字：用「夜」等字排版式骨架，颜色跟版式定版双色。
function Chars({ pts, body, accent, size = 9 }: {
  pts: [number, number][]; body: string; accent: string; size?: number;
}) {
  const glyphs = '把夜晚折成一封信寄给星辰';
  return (
    <>
      {pts.map(([x, y], i) => (
        <text
          key={i} x={x} y={y} fontSize={size} textAnchor="middle"
          fill={i === Math.floor(pts.length / 2) ? accent : body}
          opacity={i === Math.floor(pts.length / 2) ? 1 : 0.75}
        >{glyphs[i % glyphs.length]}</text>
      ))}
    </>
  );
}

const row = (y: number, n = 6, x0 = 14, gap = 10.5): [number, number][] =>
  Array.from({ length: n }, (_, i) => [x0 + i * gap, y]);

export default function LayoutPreview({ layout }: { layout: FsLayout }) {
  const { body, highlight: accent } = FS_LAYOUT_DEFAULT_COLORS[layout];
  const faint = 'rgba(255,255,255,0.35)';
  let inner: React.ReactNode = null;
  // 新版式菜单预览底色与原画一致（星轨深蓝/雨落雨夜/落花暗粉
  // +透视四版原画底色），缩略图能认出原画样子；旧 13 版不变。
  const bg = layout === 'starletter' ? '#101736'
    : layout === 'rainpoem' ? '#0b1018'
    : layout === 'fallflower' ? '#1a0f18'
    : layout === 'deepspace' ? '#0a0e1e'
    : layout === 'starcluster' ? '#0d1024'
    : layout === 'twilightrise' ? '#1a1020'
    : layout === 'tidedust' ? '#08141c'
    : layout === 'ambience' ? '#182228'
    : layout === 'neonblinds' ? '#2c3a48'
    : layout === 'prism' ? '#0a0b16'
    : layout === 'shadowduet' ? '#0e1024'
    : 'rgba(10,12,24,0.85)';
  switch (layout) {
    case 'ambience': // 665 朦胧深邃：雾团+花影+小封面+右歌词
      inner = (<>
        <ellipse cx="30" cy="38" rx="34" ry="10" fill="#b8c8d0" opacity="0.18" />
        <ellipse cx="74" cy="14" rx="30" ry="9" fill="#c8d4dc" opacity="0.15" />
        <circle cx="82" cy="30" r="6" fill="#dcc8ce" opacity="0.35" />
        <rect x="6" y="12" width="18" height="18" rx="3" fill={faint} />
        <Chars pts={row(16, 5, 40)} body={body} accent={accent} size={8} />
        <Chars pts={row(26, 5, 40)} body={body} accent={accent} size={8} />
        <Chars pts={row(36, 4, 40)} body={body} accent={accent} size={8} />
      </>);
      break;
    case 'bigline': // 上下两行大字
      inner = (<>
        <Chars pts={row(20, 5, 16, 13)} body={body} accent={accent} size={12} />
        <Chars pts={row(36, 5, 16, 13)} body={body} accent={accent} size={12} />
      </>);
      break;
    case 'petals': // 左封面 + 歌词 + 花瓣点
      inner = (<>
        <rect x="6" y="10" width="20" height="20" rx="3" fill={faint} />
        <Chars pts={row(20, 5, 38)} body={body} accent={accent} size={8} />
        <Chars pts={row(31, 5, 38)} body={body} accent={accent} size={8} />
        {[[84, 8], [70, 38], [90, 26], [34, 40]].map(([x, y], i) => (
          <ellipse key={i} cx={x} cy={y} rx="3" ry="4.4" fill="#f7a8c5" opacity="0.8" transform={`rotate(30 ${x} ${y})`} />
        ))}
      </>);
      break;
    case 'vinyl': // 唱片圆 + 右歌词
      inner = (<>
        <circle cx="20" cy="23" r="14" fill="none" stroke={faint} strokeWidth="5" />
        <circle cx="20" cy="23" r="4.5" fill={accent} />
        <Chars pts={row(20, 5, 46)} body={body} accent={accent} size={8} />
        <Chars pts={row(31, 5, 46)} body={body} accent={accent} size={8} />
      </>);
      break;
    case 'vertical': // 竖排两列
      inner = (<>
        <Chars pts={Array.from({ length: 4 }, (_, i) => [62, 9 + i * 10] as [number, number])} body={body} accent={accent} size={9} />
        <Chars pts={Array.from({ length: 4 }, (_, i) => [44, 9 + i * 10] as [number, number])} body={body} accent={accent} size={9} />
        <circle cx="18" cy="23" r="9" fill="none" stroke={faint} strokeWidth="2" />
      </>);
      break;
    case 'karaoke': // 电影片尾：居中一行 + 上下黑边
      inner = (<>
        <rect x="0" y="0" width="96" height="7" fill="rgba(0,0,0,0.65)" />
        <rect x="0" y="39" width="96" height="7" fill="rgba(0,0,0,0.65)" />
        <Chars pts={row(27, 6, 20, 11)} body={body} accent={accent} size={10} />
      </>);
      break;
    case 'minimal': // 极简滚动多行小字
      inner = (<>
        {[10, 18, 26, 34, 42].map((y, i) => (
          <Chars key={y} pts={row(y, 6, 18, 10)} body={i === 2 ? accent : body} accent={accent} size={7} />
        ))}
      </>);
      break;
    case 'wordsea': // 字海：满屏小字一行亮
      inner = (<>
        {[9, 17, 25, 33, 41].map((y, i) => (
          <Chars key={y} pts={row(y, 8, 10, 10.5)} body={body} accent={i === 2 ? accent : body} size={7} />
        ))}
      </>);
      break;
    case 'lightriver': // 光河：波浪一行字
      inner = (
        <Chars
          pts={Array.from({ length: 8 }, (_, i) => [10 + i * 11, 25 + Math.sin(i * 1.1) * 8] as [number, number])}
          body={body} accent={accent} size={9}
        />
      );
      break;
    case 'bubble': // 浮生若梦：聊天气泡群唱
      inner = (<>
        <circle cx="14" cy="14" r="6" fill="none" stroke="#8fd8ff" /><text x="14" y="17" fontSize="7" textAnchor="middle" fill="#8fd8ff">梦</text>
        <rect x="24" y="6" width="42" height="15" rx="7" fill="rgba(255,255,255,0.16)" />
        <Chars pts={row(16, 4, 31, 9)} body={body} accent={accent} size={7} />
        <text x="70" y="16" fontSize="5" fill={faint}>01:12</text>
        <circle cx="82" cy="34" r="6" fill="none" stroke="#ffb3c8" /><text x="82" y="37" fontSize="7" textAnchor="middle" fill="#ffb3c8">星</text>
        <rect x="30" y="26" width="42" height="15" rx="7" fill="rgba(205,130,220,0.55)" />
        <Chars pts={row(36, 4, 37, 9)} body={body} accent={accent} size={7} />
        <text x="18" y="36" fontSize="5" fill={faint}>01:18</text>
      </>);
      break;
    case 'tilt': // 侧倾：左唱片 + 右歌词 32° 内嵌 + 最下行倒影
      inner = (<>
        <circle cx="15" cy="23" r="11" fill="none" stroke={faint} strokeWidth="4" />
        <circle cx="15" cy="23" r="3.5" fill={accent} />
        <g transform="translate(34 0) skewY(6) scale(0.82 1)">
          <Chars pts={row(14, 5, 8, 11)} body={body} accent={accent} size={8} />
          <Chars pts={row(26, 5, 8, 11)} body={body} accent={accent} size={10} />
          <Chars pts={row(37, 5, 8, 11)} body={body} accent={accent} size={8} />
        </g>
        <g transform="translate(34 76) skewY(6) scale(0.82 -1)" opacity="0.3">
          <Chars pts={row(37, 5, 8, 11)} body={body} accent={accent} size={8} />
        </g>
      </>);
      break;
    case 'tiltmirror': // 镜面：左歌词 32° 内嵌 + 右方形封面 + 最下行倒影
      inner = (<>
        <g transform="translate(4 0) skewY(-6) scale(0.82 1)">
          <Chars pts={row(14, 5, 8, 11)} body={body} accent={accent} size={8} />
          <Chars pts={row(26, 5, 8, 11)} body={body} accent={accent} size={10} />
          <Chars pts={row(37, 5, 8, 11)} body={body} accent={accent} size={8} />
        </g>
        <g transform="translate(4 76) skewY(-6) scale(0.82 -1)" opacity="0.3">
          <Chars pts={row(37, 5, 8, 11)} body={body} accent={accent} size={8} />
        </g>
        <rect x="68" y="9" width="22" height="22" rx="2" fill={faint} />
      </>);
      break;
    case 'scatter': // 漫天星词：散布 + 关键词放大
      inner = (<>
        <Chars pts={[[16, 14], [38, 30], [58, 12], [78, 34], [26, 38]]} body={body} accent={accent} size={8} />
        <text x="54" y="27" fontSize="16" textAnchor="middle" fill={accent}>星</text>
      </>);
      break;
    case 'starletter': // 星轨折信：天文钟刻度环+轨道+巨字水印+沿轨字
      inner = (<>
        <text x="48" y="38" fontSize="34" fontWeight="800" textAnchor="middle" fill={accent} opacity="0.2">夜</text>
        <circle cx="48" cy="23" r="19" fill="none" stroke={faint} strokeWidth="0.6" />
        {Array.from({ length: 24 }, (_, i) => {
          const a = (i / 24) * Math.PI * 2;
          const r1 = i % 6 === 0 ? 16.5 : 17.8;
          return <line key={i} x1={48 + Math.cos(a) * r1} y1={23 + Math.sin(a) * r1} x2={48 + Math.cos(a) * 19} y2={23 + Math.sin(a) * 19} stroke={faint} strokeWidth="0.6" />;
        })}
        <ellipse cx="48" cy="23" rx="38" ry="15" fill="none" stroke={accent} strokeOpacity="0.4" strokeWidth="0.7" />
        <ellipse cx="48" cy="23" rx="30" ry="11" fill="none" stroke={faint} strokeDasharray="2 3" strokeWidth="0.6" />
        <Chars
          pts={Array.from({ length: 7 }, (_, i) => {
            const a = Math.PI * (1.05 - (i / 6) * 1.55);
            return [48 + Math.cos(a) * 38, 23 - Math.sin(a) * 15 + 3] as [number, number];
          })}
          body={body} accent={accent} size={8.5}
        />
        {[[14, 8], [82, 10], [70, 40], [24, 41]].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="1.1" fill="#ffe9b8" opacity="0.85" />
        ))}
      </>);
      break;
    case 'rainpoem': // 雨落成诗：雾气巨字+雨丝+玻璃水痕+错落凝字
      inner = (<>
        <text x="48" y="38" fontSize="34" fontWeight="700" textAnchor="middle" fill="#dce8ff" opacity="0.16">雨</text>
        {[8, 20, 33, 47, 60, 74, 87].map((x, i) => (
          <line key={x} x1={x} y1={i % 2 ? 6 : 0} x2={x - 4} y2={i % 2 ? 30 : 24} stroke="rgba(160,205,245,0.5)" strokeWidth="0.8" />
        ))}
        {[26, 55, 80].map((x) => (
          <path key={x} d={`M${x} 4 q1.5 12 0 24`} fill="none" stroke="rgba(190,220,255,0.35)" strokeWidth="1.4" strokeLinecap="round" />
        ))}
        <Chars pts={[[13, 32], [26, 21], [39, 35], [52, 24], [65, 37], [79, 27]]} body={body} accent={accent} size={10} />
        {[[13, 36], [39, 39], [65, 41]].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="1.4" fill="rgba(170,215,255,0.8)" />
        ))}
      </>);
      break;
    case 'deepspace': // 深空掠影：字从深处迎面飞掠，远小近大两侧掠过
      inner = (<>
        {[[12, 8], [84, 10], [70, 40], [24, 41], [48, 6]].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="1" fill="#dfeaff" opacity="0.6" />
        ))}
        <Chars pts={[[44, 20], [56, 30]]} body={body} accent={accent} size={6} />
        <Chars pts={[[30, 32], [68, 16]]} body={body} accent={accent} size={10} />
        <text x="16" y="24" fontSize="17" textAnchor="middle" fill={accent}>夜</text>
        <text x="83" y="34" fontSize="14" textAnchor="middle" fill={body} opacity="0.85">远</text>
      </>);
      break;
    case 'starcluster': // 星团环绕：倾斜轨道环上字绕中心转
      inner = (<>
        <ellipse cx="48" cy="23" rx="36" ry="13" fill="none" stroke={accent} strokeOpacity="0.4" strokeWidth="0.7" transform="rotate(-8 48 23)" />
        <Chars
          pts={Array.from({ length: 8 }, (_, i) => {
            const a = (i / 8) * Math.PI * 2;
            return [48 + Math.cos(a) * 36, 23 + Math.sin(a) * 13 + 3] as [number, number];
          })}
          body={body} accent={accent} size={8.5}
        />
        <circle cx="48" cy="23" r="1.6" fill={accent} opacity="0.8" />
      </>);
      break;
    case 'twilightrise': // 暮光旋升：螺旋柱上字旋转上升
      inner = (<>
        <Chars
          pts={Array.from({ length: 7 }, (_, i) => {
            const u = i / 6;
            const a = u * Math.PI * 3.2;
            return [48 + Math.cos(a) * (10 + u * 24), 40 - u * 30] as [number, number];
          })}
          body={body} accent={accent} size={8.5}
        />
        {[[14, 40], [84, 38], [76, 8]].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="1" fill="#ffe3d9" opacity="0.55" />
        ))}
      </>);
      break;
    case 'tidedust': // 潮汐星尘：三维散布远近大小错落漂浮
      inner = (<>
        {[[10, 8], [88, 12], [64, 40], [20, 38], [40, 6]].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="1" fill="#d9f2ee" opacity="0.55" />
        ))}
        <Chars pts={[[26, 16], [58, 34], [78, 20]]} body={body} accent={accent} size={7} />
        <text x="42" y="27" fontSize="15" textAnchor="middle" fill={accent}>潮</text>
        <text x="70" y="38" fontSize="11" textAnchor="middle" fill={body} opacity="0.85">汐</text>
      </>);
      break;
    case 'fallflower': // 落花化蝶：巨字水印+散字大小错落+花瓣+小蝶
      inner = (<>
        <text x="48" y="38" fontSize="34" fontWeight="700" textAnchor="middle" fill="#ffd7e6" opacity="0.15">花</text>
        <Chars pts={[[15, 17], [33, 33], [50, 15], [66, 34], [83, 20]]} body={body} accent={accent} size={10} />
        <g transform="translate(76 37)" fill="#ffb9d4" opacity="0.95">
          <ellipse cx="-4.4" cy="0" rx="4.8" ry="2.8" transform="rotate(-32)" />
          <ellipse cx="4.4" cy="0" rx="4.8" ry="2.8" transform="rotate(32)" />
          <rect x="-0.7" y="-3" width="1.4" height="6" rx="0.7" fill="#8a5a72" />
        </g>
        {[[23, 41], [44, 41], [90, 8], [8, 34], [58, 25]].map(([x, y], i) => (
          <ellipse key={i} cx={x} cy={y} rx="2.6" ry="3.9" fill="#f7a8c5" opacity="0.8" transform={`rotate(${20 + i * 28} ${x} ${y})`} />
        ))}
      </>);
      break;
    case 'neonblinds': // 窗棂流光：雨后玻璃水珠雨痕+粉白字
      inner = (<>
        {[[14, 8], [30, 30], [52, 12], [68, 34], [84, 16], [42, 38], [76, 6]].map(([x, y], i) => (
          <ellipse key={i} cx={x} cy={y} rx="1.6" ry="2.2" fill="#c4d6e6" opacity="0.5" />
        ))}
        {[[22, 4], [60, 2], [88, 10]].map(([x, y], i) => (
          <line key={`r${i}`} x1={x} y1={y} x2={x - 1} y2={y + 14} stroke="#121b25" strokeWidth="1.6" opacity="0.35" strokeLinecap="round" />
        ))}
        <Chars pts={row(27, 6, 20, 11)} body={body} accent={accent} size={10} />
      </>);
      break;
    case 'prism': // 七色归一：字散七色影+底部细光谱线（无实体棱镜）
      inner = (<>
        {['#f27070', '#ecd06a', '#6fd598', '#5cc4e8', '#b07fe0'].map((c, i) => (
          <g key={i} opacity="0.55" transform={`translate(${(i - 2) * 1.6} ${(i - 2) * 1.1})`}>
            <Chars pts={row(24, 6, 20, 11)} body={c} accent={c} size={10} />
          </g>
        ))}
        <Chars pts={row(24, 6, 20, 11)} body={body} accent={body} size={10} />
        <rect x="18" y="36" width="60" height="1" fill={accent} opacity="0.35" />
      </>);
      break;
    case 'shadowduet': // 影随声至：正文上+影子下镜像+中线相遇光
      inner = (<>
        <Chars pts={row(17, 6, 20, 11)} body={body} accent={accent} size={10} />
        <line x1="14" y1="23" x2="82" y2="23" stroke="rgba(205,190,255,0.4)" strokeWidth="0.7" />
        <ellipse cx="48" cy="23" rx="7" ry="1.8" fill="#fff2dc" opacity="0.75" />
        <g transform="translate(0 62) scale(1 -1)" opacity="0.55">
          <Chars pts={row(24, 6, 20, 11)} body="#b39dff" accent="#b39dff" size={10} />
        </g>
      </>);
      break;
  }
  return (
    <svg className="fs-layout-preview" viewBox="0 0 96 46" aria-hidden="true">
      <rect x="0" y="0" width="96" height="46" rx="4" fill={bg} />
      {inner}
    </svg>
  );
}
