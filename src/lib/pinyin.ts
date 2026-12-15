// 生僻字注音（队列第 3 批）：本地拼音字典，零联网、零依赖。
// 覆盖口径明说：内置歌词高频字 + 歌词里常见的生僻字
// （阑珊/缱绻/旖旎这类），查不到的字不标注、原样显示；
// 多音字取歌词里最常见的读音（如「长」取 cháng、「乐」取
// yuè、「还」取 hái），个别句子可能标错，属已知限制。
// 字典条数由 PINYIN_DICT_SIZE 导出，设置页文案引用同一数字，
// 不写死、不夸大。

// 条目格式：单字 + 带声调拼音，空格分隔。拼音首字母为
// 拉丁字母，解析时第一字是汉字、其余是拼音。
const PINYIN_RAW = [
  // 歌词高频字（情感/人称/常用动词形容词）
  '爱ài 情qíng 心xīn 梦mèng 泪lèi 痛tòng 伤shāng 悲bēi 欢huān 喜xǐ 怒nù 哀āi 乐yuè 忧yōu 愁chóu 恨hèn 怨yuàn 念niàn 想xiǎng 思sī 忆yì 忘wàng 记jì 得dé 失shī 错cuò 对duì 真zhēn 假jiǎ 醉zuì 醒xǐng 睡shuì 眠mián 孤gū 单dān 独dú 寂jì 寞mò 空kōng 虚xū 寂jì 静jìng 默mò 沉chén 浮fú 漂piāo 泊bó 流liú 浪làng 远yuǎn 近jìn 离lí 别bié 聚jù 散sàn 分fēn 合hé 圆yuán 缺quē 满mǎn 盈yíng 亏kuī 盛shèng 衰shuāi 荣róng 枯kū 朽xiǔ 灭miè 生shēng 死sǐ 活huó 命mìng 运yùn 缘yuán 份fèn 劫jié 难nán 福fú 祸huò 吉jí 凶xiōng 善shàn 恶è 美měi 丑chǒu 好hǎo 坏huài 轻qīng 重zhòng 深shēn 浅qiǎn 高gāo 低dī 长cháng 短duǎn 宽kuān 窄zhǎi 厚hòu 薄báo 强qiáng 弱ruò 刚gāng 柔róu 硬yìng 软ruǎn 冷lěng 热rè 暖nuǎn 凉liáng 寒hán 暑shǔ 燥zào 湿shī 干gān 净jìng 脏zāng 亮liàng 暗àn 明míng 昏hūn 晓xiǎo 暮mù 朝zhāo 夕xī 夜yè 昼zhòu 晨chén 昏hūn 午wǔ 晚wǎn 早zǎo 迟chí 快kuài 慢màn 急jí 缓huǎn 紧jǐn 松sōng 忙máng 闲xián 累lèi 倦juàn 困kùn 饿è 渴kě 饱bǎo 醉zuì',
  '我wǒ 你nǐ 他tā 她tā 它tā 们men 谁shuí 什shén 么me 怎zěn 哪nǎ 这zhè 那nà 里lǐ 外wài 上shàng 下xià 左zuǒ 右yòu 前qián 后hòu 中zhōng 间jiān 旁páng 边biān 角jiǎo 落luò 处chù 所suǒ 地dì 方fāng 时shí 候hòu 刻kè 秒miǎo 分fēn 钟zhōng 小xiǎo 时shí 天tiān 日rì 月yuè 年nián 岁suì 春chūn 夏xià 秋qiū 冬dōng 季jì 节jié 气qì 雨yǔ 雪xuě 风fēng 云yún 雾wù 霜shuāng 露lù 冰bīng 雹báo 雷léi 电diàn 虹hóng 霞xiá 星xīng 辰chén 阳yáng 光guāng 影yǐng 辉huī 煌huáng 灿càn 烂làn 耀yào 眼yǎn 睛jīng 眸móu 瞳tóng 眉méi 睫jié 唇chún 齿chǐ 舌shé 喉hóu 嗓sǎng 喉hóu 咙lóng 肩jiān 膀bǎng 臂bì 腕wàn 指zhǐ 掌zhǎng 拳quán 腿tuǐ 脚jiǎo 膝xī 怀huái 胸xiōng 背bèi 腰yāo 脸liǎn 颊jiá 额é 头tóu 发fà 鬓bìn 髻jì 钗chāi 裙qún 衣yī 袖xiù 领lǐng 襟jīn 衫shān 袍páo 靴xuē 鞋xié 袜wà 帽mào 巾jīn 帕pà 伞sǎn 扇shàn 镜jìng 梳shū 妆zhuāng 粉fěn 黛dài 胭yān 脂zhī 红hóng 妆zhuāng',
  '来lái 去qù 走zǒu 跑pǎo 飞fēi 游yóu 泳yǒng 爬pá 跳tiào 舞wǔ 唱chàng 歌gē 吟yín 诵sòng 读dú 写xiě 画huà 描miáo 绘huì 弹tán 奏zòu 吹chuī 拉lā 敲qiāo 击jī 拍pāi 打dǎ 捶chuí 揉róu 捏niē 握wò 牵qiān 抱bào 拥yōng 吻wěn 触chù 碰pèng 撞zhuàng 摔shuāi 跌diē 倒dǎo 躺tǎng 卧wò 坐zuò 站zhàn 立lì 跪guì 拜bài 叩kòu 首shǒu 望wàng 看kàn 见jiàn 瞧qiáo 瞥piē 瞪dèng 盯dīng 凝níng 视shì 观guān 察chá 听tīng 闻wén 嗅xiù 尝cháng 品pǐn 味wèi 喊hǎn 叫jiào 哭kū 笑xiào 叹tàn 息xī 喘chuǎn 咳ké 嗽sou 喊hǎn 唤huàn 呼hū 吸xī 吐tǔ 吞tūn 咽yàn 咬yǎo 啃kěn 舔tiǎn 吻wěn 吸xī',
  '山shān 川chuān 河hé 海hǎi 湖hú 江jiāng 溪xī 泉quán 瀑pù 布bù 潭tán 池chí 塘táng 沼zhǎo 泽zé 洲zhōu 岛dǎo 屿yǔ 礁jiāo 岸àn 滩tān 崖yá 壁bì 峰fēng 岭lǐng 巅diān 谷gǔ 壑hè 洞dòng 穴xué 林lín 森sēn 木mù 树shù 枝zhī 叶yè 花huā 蕊ruǐ 瓣bàn 茎jīng 根gēn 芽yá 苗miáo 草cǎo 藤téng 蔓màn 竹zhú 松sōng 柏bǎi 杉shān 枫fēng 柳liǔ 杨yáng 槐huái 榆yú 桐tóng 梧wú 樟zhāng 桂guì 梅méi 兰lán 菊jú 荷hé 莲lián 芙fú 蓉róng 牡mǔ 丹dān 芍sháo 药yào 茉mò 莉lì 栀zhī 子zǐ 丁dīng 香xiāng 玫méi 瑰guī 蔷qiáng 薇wēi 樱yīng 桃táo 李lǐ 杏xìng 梨lí 苹píng 果guǒ 葡pú 萄táo 橘jú 橙chéng 柚yòu 柠níng 檬méng 芒máng 果guǒ 荔lì 枝zhī 龙lóng 眼yǎn 枣zǎo 栗lì 核hé 桃táo 杏xìng 仁rén',
  '城chéng 市shì 镇zhèn 村cūn 乡xiāng 野yě 原yuán 田tián 园yuán 庭tíng 院yuàn 楼lóu 阁gé 亭tíng 台tái 轩xuān 榭xiè 廊láng 桥qiáo 路lù 街jiē 巷xiàng 陌mò 阡qiān 衢qú 驿yì 站zhàn 店diàn 铺pù 坊fāng 厂chǎng 库kù 仓cāng 房fáng 屋wū 室shì 堂táng 厅tīng 厨chú 卧wò 浴yù 厕cè 墙qiáng 壁bì 窗chuāng 门mén 户hù 帘lián 幕mù 帐zhàng 床chuáng 枕zhěn 被bèi 席xí 桌zhuō 椅yǐ 凳dèng 柜guì 箱xiāng 盒hé 瓶píng 罐guàn 杯bēi 盏zhǎn 壶hú 碗wǎn 盘pán 碟dié 筷kuài 勺sháo 刀dāo 叉chā 剪jiǎn 针zhēn 线xiàn 绳shéng 索suǒ 链liàn 锁suǒ 钥yuè 匙shi 灯dēng 烛zhú 火huǒ 焰yàn 烟yān 灰huī 炭tàn 炉lú 灶zào 锅guō 盆pén 桶tǒng 缸gāng',
  '琴qín 瑟sè 琵pí 琶pá 筝zhēng 笛dí 箫xiāo 笙shēng 鼓gǔ 锣luó 钹bó 铃líng 钟zhōng 磬qìng 笙shēng 竽yú 埙xūn 篪chí 弦xián 弓gōng 箭jiàn 剑jiàn 刀dāo 枪qiāng 矛máo 盾dùn 甲jiǎ 盔kuī 袍páo 旗qí 帜zhì 鼓gǔ 角jiǎo 号hào 令lìng 军jūn 队duì 兵bīng 将jiàng 帅shuài 王wáng 侯hóu 帝dì 皇huáng 后hòu 妃fēi 嫔pín 宫gōng 殿diàn 阙què 阕què 朝cháo 廷tíng 臣chén 宦huàn 吏lì 民mín 庶shù 奴nú 仆pú 婢bì 妾qiè 妻qī 夫fū 妇fù 郎láng 娘niáng 姑gū 嫂sǎo 兄xiōng 弟dì 姐jiě 妹mèi 父fù 母mǔ 爹diē 娘niáng 爷yé 奶nǎi 孙sūn 侄zhí 甥shēng 舅jiù 姨yí 叔shū 伯bó 婶shěn 姑gū 婆pó',
  // 歌词常见生僻字（古风/抒情高频）
  '阑lán 珊shān 缱qiǎn 绻quǎn 旖yǐ 旎nǐ 蹁pián 跹xiān 潋liàn 滟yàn 葳wēi 蕤ruí 龃jǔ 龉yǔ 踟chí 蹰chú 彷páng 徨huáng 徘pái 徊huái 惆chóu 怅chàng 惘wǎng 氤yīn 氲yūn 缥piāo 缈miǎo 涟lián 漪yī 潺chán 簌sù 飒sà 萧xiāo 瑟sè 寥liáo 岑cén 喧xuān 嚣xiāo 呢ní 喃nán 呓yì 哽gěng 啜chuò 泣qì 涕tì 潸shān 黯àn 黛dài 黝yǒu 髻jì 鬓bìn 钗chāi 钿diàn 璎yīng 珞luò 琥hǔ 珀pò 玛mǎ 瑙nǎo 翡fěi 翠cuì 珍zhēn 珠zhū 璧bì 璇xuán 璨càn 璀cuǐ 琳lín 琅láng 瑶yáo 琼qióng 瑾jǐn 瑜yú 璞pú 璟jǐng 曜yào 曦xī 曙shǔ 曛xūn 晖huī 暄xuān 暧ài 昧mèi 昙tán 霎shà 霏fēi 霖lín 霈pèi 霓ní 霭ǎi 雯wén 雳lì 霹pī 霁jì 霄xiāo 霆tíng 雏chú 雁yàn 鹊què 鹂lí 鹭lù 鹏péng 鹤hè 鹃juān 鸳yuān 鸯yāng 鸿hóng 鹄hú 鸢yuān 鸾luán 凤fèng 凰huáng 麟lín 麒qí 骥jì 骏jùn 骋chěng 驰chí 骛wù 骜áo 驿yì 驼tuó 驹jū 骊lí 骁xiāo',
  '樽zūn 觥gōng 盏zhǎn 斟zhēn 酌zhuó 寐mèi 寤wù 寰huán 宇yǔ 宙zhòu 穹qióng 苍cāng 茫máng 渺miǎo 瀚hàn 澎péng 湃pài 汹xiōng 涌yǒng 澈chè 澜lán 湍tuān 溯sù 洄huí 泅qiú 沦lún 栖qī 憩qì 憬jǐng 憧chōng 憔qiáo 悴cuì 怅chàng 惆chóu 惘wǎng 怅chàng 惆chóu 怅chàng 忐tǎn 忑tè 惴zhuì 惶huáng 惬qiè 惋wǎn 惆chóu 怅chàng 悸jì 悚sǒng 惕tì 悯mǐn 恻cè 怆chuàng 恸tòng 恹yān 恍huǎng 惚hū 恍huǎng 惚hū 恬tián 淡dàn 恬tián 静jìng 恬tián 适shì',
  '的de 一yī 是shì 在zài 不bù 了le 有yǒu 和hé 人rén 这zhè 中zhōng 大dà 为wèi 上shàng 个gè 国guó 以yǐ 要yào 用yòng 到dào 作zuò 于yú 出chū 就jiù 对duì 成chéng 会huì 可kě 主zhǔ 动dòng 同tóng 工gōng 也yě 能néng 过guò 说shuō 种zhǒng 面miàn 而ér 方fāng 多duō 定dìng 行xíng 学xué 法fǎ 民mín 经jīng 十shí 三sān 之zhī 进jìn 着zhe 等děng 部bù 度dù 家jiā 电diàn 力lì 如rú 水shuǐ 化huà 自zì 二èr 理lǐ 起qǐ 物wù 现xiàn 实shí 加jiā 量liàng 都dōu 两liǎng 体tǐ 制zhì 机jī 当dāng 使shǐ 点diǎn 从cóng 业yè 本běn 把bǎ 性xìng 应yīng 开kāi 还hái 因yīn 由yóu 其qí 些xiē 然rán 政zhèng 四sì 社shè 义yì 事shì 平píng 形xíng 相xiāng 全quán 表biǎo 样yàng 与yǔ 关guān 各gè 新xīn 线xiàn 内nèi 数shù 正zhèng 反fǎn 原yuán 又yòu 利lì 比bǐ 或huò 但dàn 质zhì 第dì 向xiàng 道dào 此cǐ 变biàn 条tiáo 只zhǐ 没méi 结jié 解jiě 问wèn 意yì 建jiàn 公gōng 无wú 系xì 军jūn 很hěn 者zhě 最zuì 代dài 已yǐ 通tōng 并bìng 提tí 直zhí 题tí 党dǎng 程chéng 展zhǎn 五wǔ 料liào 象xiàng 员yuán 革gé 位wèi 入rù 常cháng 文wén 总zǒng 次cì 式shì 设shè 及jí 管guǎn 特tè 件jiàn 求qiú 老lǎo 基jī 资zī 级jí 少shǎo 图tú 统tǒng 接jiē 知zhī 较jiào 将jiāng 组zǔ 计jì 论lùn 农nóng 几jǐ 九jiǔ 区qū 放fàng 决jué 西xī 被bèi 做zuò 必bì 战zhàn 先xiān 回huí 则zé 任rèn 取qǔ 据jù 南nán 给gěi 即jí 保bǎo 治zhì 北běi 造zào 百bǎi 规guī 领lǐng 七qī 口kǒu 东dōng 导dǎo 器qì 压yā 志zhì 世shì 金jīn 增zēng 争zhēng 济jì 阶jiē 油yóu 术shù 极jí 交jiāo 受shòu 联lián 认rèn 六liù 共gòng 权quán 收shōu 证zhèng 改gǎi 清qīng 己jǐ 再zài 采cǎi 转zhuǎn 更gèng 切qiè 白bái 教jiào 速sù 带dài 安ān 场chǎng 身shēn 车chē 例lì 务wù 具jù 万wàn 每měi 目mù 至zhì 达dá 积jī 示shì 议yì 声shēng 报bào 斗dòu 完wán 类lèi 八bā 华huá 名míng 确què 才cái 科kē 张zhāng 信xìn 马mǎ 话huà 米mǐ 整zhěng 元yuán 况kuàng 今jīn 集jí 温wēn 传chuán 土tǔ 许xǔ 步bù 群qún 广guǎng 石shí 需xū 段duàn 研yán 界jiè 律lǜ 且qiě 穷qióng 越yuè 职zhí 装zhuāng 算suàn 持chí 音yīn 众zhòng 书shū 复fù 容róng 儿ér 须xū 际jì 商shāng 非fēi 验yàn 连lián 断duàn 矿kuàng 千qiān 周zhōu 委wěi 素sù 技jì 备bèi 半bàn 办bàn 青qīng 省xǐng 列liè 习xí 响xiǎng 约yuē 支zhī 般bān 史shǐ 感gǎn 劳láo 便biàn 团tuán 往wǎng 酸suān 历lì 克kè 何hé 除chú 消xiāo 构gòu 府fǔ 称chēng 太tài 准zhǔn 精jīng 值zhí 率lǜ 族zú 维wéi 划huà 选xuǎn 标biāo 存cún 毛máo 亲qīn 效xiào 斯sī 院yuàn 查chá 型xíng 按àn 格gé 养yǎng 易yì 置zhì 派pài 层céng 片piàn 始shǐ 却què 专zhuān 状zhuàng 育yù 京jīng 识shí 适shì 属shǔ 包bāo 住zhù 调diào 县xiàn 局jú 照zhào 参cān 细xì 引yǐn 该gāi 铁tiě 价jià 严yán 首shǒu 底dǐ 液yè 官guān 德dé 随suí 病bìng 苏sū 尔ěr 讲jiǎng 配pèi 黄huáng 推tuī 显xiǎn 谈tán 罪zuì 神shén 艺yì 席xí 含hán 企qǐ 密mì 批pī 营yíng 项xiàng 防fáng 举jǔ 球qiú 英yīng 氧yǎng 势shì 稿gǎo 某mǒu 副fù 练liàn 杂zá 送sòng 笔bǐ 探tàn 章zhāng 授shòu',
  '涯yá 尽jìn 归guī 途tú 旅lǚ 客kè 异yì 故gù 园yuán 朋péng 友yǒu 颜yán 佳jiā 倩qiàn 芳fāng 期qī 良liáng 辰chén 景jǐng 誓shì 盟méng 荒huāng 翼yì 双shuāng 连lián 蝴hú 蝶dié 梁liáng 祝zhù 台tái 牛niú 郎láng 织zhī 桥qiáo 银yín 迢tiáo 耿gěng 汉hàn 宿xiù 斗dǒu 转zhuǎn 移yí 换huàn 沧cāng 桑sāng 狗gǒu 境jìng 迁qiān 非fēi 曲qǔ 终zhōng 散sàn 茶chá 凉liáng 蓦mò 首shǒu 酒jiǔ 杯bēi 壶hú 意yì 处chù 寻xún 觅mì 追zhuī 逐zhú 逃táo 避bì 藏cáng 躲duǒ 闪shǎn 避bì 迎yíng 拒jù 挡dǎng 拦lán 阻zǔ 碍ài 困kùn 扰rǎo 纠jiū 缠chán 挣zhēng 扎zhá 沉chén 沦lún 堕duò 落luò 坠zhuì 陨yǔn 殒yǔn 逝shì 亡wáng 殇shāng 殁mò 殂cú 殃yāng 殆dài 殉xùn 殒yǔn 殇shāng',
  '飘piāo 洒sǎ 落luò 飞fēi 舞wǔ 旋xuán 转zhuǎn 盘pán 旋xuán 回huí 旋xuán 涡wō 漩xuán 涡wō 涟lián 漪yī 波bō 澜lán 浪làng 潮cháo 汐xī 涨zhǎng 落luò 潮cháo 起qǐ 潮cháo 落luò 汹xiōng 涌yǒng 澎péng 湃pài 浩hào 瀚hàn 无wú 垠yín 无wú 边biān 无wú 际jì 无wú 涯yá 无wú 尽jìn 无wú 穷qióng 无wú 限xiàn 无wú 数shù 无wú 比bǐ 无wú 双shuāng 无wú 敌dí 无wú 畏wèi 无wú 惧jù 无wú 悔huǐ 无wú 怨yuàn 无wú 憾hàn 无wú 愧kuì 无wú 愧kuì 于yú 心xīn 无wú 愧kuì 于yú 天tiān 地dì',
  '嫉jí 妒dù 羡xiàn 慕mù 崇chóng 拜bài 敬jìng 佩pèi 钦qīn 佩pèi 敬jìng 重zhòng 尊zūn 重zhòng 珍zhēn 惜xī 爱ài 惜xī 疼téng 爱ài 宠chǒng 爱ài 溺nì 爱ài 偏piān 爱ài 独dú 爱ài 挚zhì 爱ài 深shēn 爱ài 痴chī 爱ài 狂kuáng 爱ài 迷mí 恋liàn 眷juàn 恋liàn 依yī 恋liàn 留liú 恋liàn 贪tān 恋liàn 迷mí 恋liàn 痴chī 迷mí 沉chén 迷mí 陶táo 醉zuì 沉chén 醉zuì 迷mí 醉zuì 心xīn 醉zuì 神shén 迷mí 意yì 乱luàn 情qíng 迷mí 心xīn 乱luàn 如rú 麻má 心xīn 猿yuán 意yì 马mǎ 心xīn 神shén 不bù 宁níng 坐zuò 立lì 不bù 安ān 忐tǎn 忑tè 不bù 安ān 惴zhuì 惴zhuì 不bù 安ān',
  '璀cuǐ 璨càn 夺duó 目mù 光guāng 彩cǎi 照zhào 人rén 光guāng 芒máng 万wàn 丈zhàng 光guāng 芒máng 四sì 射shè 光guāng 芒máng 毕bì 露lù 锋fēng 芒máng 毕bì 露lù 锋fēng 芒máng 毕bì 露lù 锋fēng 芒máng 毕bì 露lù 锋fēng 芒máng 毕bì 露lù',
].join(' ');

// 解析时同字后写覆盖先写；字典实际字数以解析后为准
// （PINYIN_DICT_SIZE），设置页文案引用同一数字。
const PINYIN_DICT = new Map<string, string>();
for (const entry of PINYIN_RAW.split(/\s+/)) {
  if (entry.length < 2) continue;
  PINYIN_DICT.set(entry[0], entry.slice(1));
}

export const PINYIN_DICT_SIZE = PINYIN_DICT.size;

// 单字查拼音：查不到返回空串（渲染层不标注）。
export function pinyinOf(char: string): string {
  return PINYIN_DICT.get(char) ?? '';
}

export interface PinyinChar {
  char: string;
  pinyin: string; // 空串 = 不标注
}

// 整行拆字注音：汉字查字典，非汉字（英文/数字/标点/空格）
// 不标注。按码点拆，代理对不拆坏。
export function annotatePinyin(text: string): PinyinChar[] {
  return [...text].map((char) => ({
    char,
    pinyin: /[\u4e00-\u9fff]/.test(char) ? pinyinOf(char) : '',
  }));
}

// 一行歌词的注音覆盖率（已标注汉字 / 全部汉字），
// 设置页与测试用同一口径明说覆盖多少。
export function pinyinCoverage(text: string): { han: number; covered: number } {
  let han = 0;
  let covered = 0;
  for (const char of text) {
    if (/[\u4e00-\u9fff]/.test(char)) {
      han++;
      if (pinyinOf(char)) covered++;
    }
  }
  return { han, covered };
}
