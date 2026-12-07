/**
 * 明窗·智学舱 —— 领域规则表
 * 方案第 3.6/3.7/4.2/4.3/4.6/5.2 章的所有硬规则都收在这里。
 * 规则即数据：引擎只读表，不在代码里写死，便于运营审核与后续迭代。
 */

/* ------------------------------------------------------------------
 * 表8 分年级差异设计（三个学段，九处不同）
 * ------------------------------------------------------------------ */
export const BANDS = {
  low: {
    key: 'low',
    label: '一到二年级',
    grades: [1, 2],
    identity: '陪玩的哥哥姐姐',
    voice: '短句为主，一句不超过十五字，多用叠词',
    planAuthority: 'parent_decides_child_orders',
    planAuthorityLabel: '家长录，孩子只在两项里选先后',
    taskMaxMinutes: 10,
    taskGranularityLabel: '每项不超过十分钟，拆到“写三行”',
    remindIntervalSec: 180,
    remindLabel: '每三分钟一次，语气很轻',
    screenMaxMinutes: 10,
    distractionMode: 'accompany',
    distractionLabel: '以陪跑为主，扭来扭去不算走神',
    parentDepth: 'daily',
    parentDepthLabel: '每天一次，一起读任务卡',
    reward: 'coins_content',
    rewardLabel: '攒够专注，换一段小动画',
    sentenceMaxChars: 15,
    // 孩子端的界面密度也跟着学段走
    ui: { cardSize: 'lg', showCoins: false, showCurve: false }
  },
  mid: {
    key: 'mid',
    label: '三到四年级',
    grades: [3, 4],
    identity: '同学兼队友',
    voice: '正常口语，可以开玩笑，也可以吐槽',
    planAuthority: 'child_orders_parent_adds',
    planAuthorityLabel: '孩子排序，家长补条目',
    taskMaxMinutes: 20,
    taskGranularityLabel: '每项十到二十分钟',
    remindIntervalSec: 300,
    remindLabel: '每五分钟一次',
    screenMaxMinutes: 20,
    distractionMode: 'three_tier',
    distractionLabel: '三档干预全开',
    parentDepth: '3x_week',
    parentDepthLabel: '每周三次，看看周报',
    reward: 'coins_content',
    rewardLabel: '专注币兑换小动画或励志小游戏',
    sentenceMaxChars: 40,
    ui: { cardSize: 'md', showCoins: true, showCurve: true }
  },
  high: {
    key: 'high',
    label: '五到六年级',
    grades: [5, 6],
    identity: '顾问与搭档',
    voice: '平等对话，能直接给结论，不绕弯子',
    planAuthority: 'child_full',
    planAuthorityLabel: '孩子全权排，家长只定总量和截止时间',
    taskMaxMinutes: 45,
    taskGranularityLabel: '按科目整块推进',
    remindIntervalSec: 480,
    remindLabel: '每八分钟一次，只说一遍',
    screenMaxMinutes: 30,
    distractionMode: 'post_review',
    distractionLabel: '只做事后复盘，过程不打断',
    parentDepth: 'weekly',
    parentDepthLabel: '每周一次，看结论就行',
    reward: 'self_chosen',
    rewardLabel: '目标达成，自己挑一段动画或小游戏',
    sentenceMaxChars: 60,
    ui: { cardSize: 'md', showCoins: true, showCurve: true }
  }
};

export function bandOf(grade) {
  if (grade <= 2) return BANDS.low;
  if (grade <= 4) return BANDS.mid;
  return BANDS.high;
}

/* ------------------------------------------------------------------
 * 表5 三个区与对应权限（烧在设备里，家长改不了）
 * ------------------------------------------------------------------ */
export const ZONES = {
  study: {
    key: 'study',
    label: '学习区',
    color: '#1B4FD8',
    when: '伏案写作业、看书、用副屏查资料',
    device: { camera: true, mic: true, analysis: 'full', arm: 'active', dataLands: true },
    parentSees: ['坐姿达标率', '专注曲线', '错题清单', '作业进度'],
    contentVisible: true
  },
  life: {
    key: 'life',
    label: '生活区',
    color: '#9AA6BE',
    when: '玩游戏、看动画、发呆、吃东西',
    device: { camera: false, mic: false, analysis: 'none', arm: 'idle', dataLands: false },
    parentSees: ['自由时间多少分钟'],
    contentVisible: false
  },
  private: {
    key: 'private',
    label: '私人区',
    color: '#4B5568',
    when: '写日记、打电话、换衣服、情绪低落',
    device: { camera: false, mic: false, analysis: 'none', arm: 'home', dataLands: false },
    parentSees: ['私人时间（不可回看、不可追问）'],
    contentVisible: false
  },
  /* 表7：写日记、画画、做手工这类自主活动，退出监督，也不算娱乐时间 */
  autonomous: {
    key: 'autonomous',
    label: '自主活动',
    color: '#7C8AA5',
    when: '写日记、画画、做手工等非作业自主活动',
    device: { camera: false, mic: false, analysis: 'none', arm: 'idle', dataLands: false },
    parentSees: ['自主活动时长'],
    contentVisible: false
  }
};

/* 三道物理闸门（4.4）：区与区之间不是软件开关 */
export const GATES = [
  { key: 'lens', label: '镜头挡片', detail: '舵机推动，合上即物理拍不到，软件绕不过去' },
  { key: 'mic', label: '麦克风继电器', detail: '独立供电，非学习区直接断电，云端也叫不醒' },
  { key: 'disk', label: '数据不落地', detail: '非学习区采集的一切不写盘、不入库、不上传' },
  { key: 'arm', label: '机械臂归位', detail: '收回站立姿势，给孩子一个“它闭眼了”的动作' }
];

/* ------------------------------------------------------------------
 * 表6 六路信号
 * ------------------------------------------------------------------ */
export const SIGNALS = [
  { key: 'position', label: '位置', how: '手环、坐垫压力、毫米波雷达', use: '人在不在书桌前', weight: 1 },
  { key: 'posture', label: '姿态', how: '侧向相机', use: '伏案还是躺靠，躺靠不进学习区', weight: 1 },
  { key: 'ink', label: '笔迹', how: '俯视相机轨迹', use: '有没有连续书写，最强的正向信号', weight: 2 },
  { key: 'screen', label: '屏幕', how: '本地分类器', use: '只输出学习/娱乐/社交三个标签，不截图不上传', weight: 1 },
  { key: 'sound', label: '声音', how: '声学特征', use: '只分人声与环境音，非学习区直接断电', weight: 1 },
  { key: 'plan', label: '计划', how: '今日任务卡时间段', use: '作为时间先验，提高准确率', weight: 1 }
];

/* 判定刻意不对称（4.3）：宁可漏看，不可错看 */
export const ZONE_POLICY = {
  enterStreakSamples: 4,      // 需连续 4 次采样（约 20 秒）多路确认才进入
  enterMinSignals: 3,         // 至少三路正向信号同时成立
  enterMinScore: 5,           // 加权分门槛
  exitGraceSeconds: 210,      // 离开留 3—5 分钟宽限，避免喝口水被判离开
  exitImmediate: true,        // 信号消失立刻退出采集
  privateKeyAlwaysWins: true  // 隐私键随时有效，不需家长授权
};

/* ------------------------------------------------------------------
 * 表3 协商可让清单
 * ------------------------------------------------------------------ */
export const NEGOTIABLE = [
  { item: '任务顺序', level: '随便调，也可以反复改', negotiable: true, owner: '孩子' },
  { item: '单项用时', level: '上下浮动五分钟', negotiable: true, owner: '孩子' },
  { item: '完成方式', level: '口算换笔算、朗读换默读', negotiable: true, owner: '孩子' },
  { item: '休息节奏', level: '可以提前或延后一次', negotiable: true, owner: '孩子' },
  { item: '拆分粒度', level: '一项可以拆成两三段', negotiable: true, owner: '孩子' },
  { item: '当天总量', level: '总量是家长录的，系统不擅自增减', negotiable: false, owner: '家长' },
  { item: '睡觉时间', level: '到点就结束，这条不进协商', negotiable: false, owner: '家长' },
  { item: '用眼距离', level: '护眼不因为情绪或讨价还价放宽', negotiable: false, owner: '产品' },
  { item: '安全距离', level: '机械臂活动范围不由孩子设定', negotiable: false, owner: '产品' },
  { item: '隐私边界', level: '隐私键随时有效，不需要商量', negotiable: false, owner: '孩子' }
];

export const OBJECTION_REASONS = {
  too_much: { key: 'too_much', label: '太多了', neutral: '觉得今天的量有点多' },
  too_hard: { key: 'too_hard', label: '太难了', neutral: '觉得这项有点难' },
  want_other_first: { key: 'want_other_first', label: '想先做别的', neutral: '想先做别的科目' },
  not_today: { key: 'not_today', label: '今天不想做这个', neutral: '今天不太想做这一项' }
};

export const NEGOTIATION_POLICY = {
  dailyQuota: 3,              // 每天让的次数有限，用完只剩商量
  timeFlexMinutes: 5,         // 单项用时上下浮动五分钟
  maxSegments: 3,             // 一项可拆成两三段
  freeRatio: 0.2              // 每天留百分之二十自由额度
};

/* ------------------------------------------------------------------
 * 三类情绪，三种接法（3.7.5）
 * ------------------------------------------------------------------ */
export const EMOTIONS = {
  irritable: {
    key: 'irritable', label: '烦躁',
    cues: ['笔迹变重', '涂改变多', '语速变快'],
    action: '降速：先停九十秒，看窗外，再回到任务'
  },
  frustrated: {
    key: 'frustrated', label: '挫败',
    cues: ['长时间停顿', '反复擦同一个字'],
    action: '把任务切小：这一页只做前三行，用一次小成功换回信心'
  },
  low: {
    key: 'low', label: '低落',
    cues: ['趴下', '哭', '不说话'],
    action: '立刻退出全部监督，不布置任何事，家长端只推一条无内容的关怀提示'
  }
};

/* ------------------------------------------------------------------
 * 话术五条规矩（3.7.3）—— 校验器按这张表逐条检查
 * ------------------------------------------------------------------ */
export const TONE_RULES = [
  { key: 'observe_first', label: '先说自己看见的，再说想让他做的' },
  { key: 'offer_choice', label: '给选择，不给命令' },
  { key: 'plain_words', label: '说人话，不说术语' },
  { key: 'admit_difficulty', label: '先承认难，再提要求' },
  { key: 'thing_not_person', label: '只说事，不说人' }
];

/* 红线：不哄骗、不贬低、不假装人类、不替代父母（3.7.8 / 9.5） */
export const SAFETY = {
  bannedPatterns: [
    { re: /你真(笨|蠢|懒)/, why: '贬低孩子' },
    { re: /你怎么又/, why: '指责性话术' },
    { re: /不如别人|比别人差|丢人/, why: '比较与羞辱' },
    { re: /必须(马上|立刻|现在)/, why: '命令式表达' },
    { re: /不许|不准|再这样/, why: '威胁式表达' },
    { re: /惩罚|扣分|排名/, why: '以惩罚推动行为' },
    { re: /写完就(能|可以)玩(一|1)?(个)?小时/, why: '兑现不了的哄骗' }
  ],
  jargonPatterns: [/专注度/g, /坐姿偏离/g, /达标率/g, /认知负荷/g, /注意力阈值/g, /行为干预/g],
  personBlamePatterns: [/你真/g, /你总是/g, /你从来/g, /你粗心/g, /你笨/g],
  outOfScopeHints: ['微积分', '方程', '函数', '化学式', '物理公式', '编程', '股票', '恋爱', '离婚', '死亡']
};

/* 表2 八个模块（用于界面展示与优先级） */
export const MODULES = [
  { key: 'A', name: '书写与坐姿矫正', duty: '看见姿势与笔迹，该提醒时提醒，该动手时动手', phase: '二期', implemented: '提醒与指标已实现，机械臂动作为模拟' },
  { key: 'B', name: '专注奖励', duty: '专注攒够后，用专注币换一段有意思的内容', phase: '一期', implemented: '满 25 分钟解锁，可兑换小动画或励志小游戏' },
  { key: 'C', name: '学习大脑', duty: '识题、三级提示、错题图谱、随问随答', phase: '一期', implemented: '已实现' },
  { key: 'D', name: '护眼呈现', duty: '电子纸副屏，能看纸就不看屏', phase: '二期', implemented: '用屏时长上限与看远提醒已实现' },
  { key: 'E', name: '专注力陪伴', duty: '看懂走神，但尽量不打断', phase: '一期', implemented: '已实现' },
  { key: 'F', name: '计划双入口', duty: '孩子自己排，家长也能录，冲突时商量', phase: '一期', implemented: '已实现' },
  { key: 'G', name: '陪伴角色小满', duty: '定角色、定语气、定情绪应对与讲价规则', phase: '一期', implemented: '已实现' },
  { key: 'H', name: '家长端与管理端', duty: '学情报告、时间规则、设备与账号管理', phase: '一期', implemented: '已实现' }
];

/* 表12 核心考核指标（管理端脱敏看板按这张表算） */
export const METRICS = [
  { key: 'posture_pass', name: '坐姿达标率', how: '学习区里六项同时达标的时长占比', target: '比基线提升二十个百分点' },
  { key: 'focus_median', name: '单次专注时长', how: '学习区里连续不中断的中位数', target: '不低于十八分钟' },
  { key: 'self_done', name: '任务自主完成率', how: '孩子自己排顺序并完成的任务占比', target: '不低于百分之七十' },
  { key: 'nego_rate', name: '协商成功率', how: '提出异议后获得调整或折中的比例', target: '不低于百分之六十' },
  { key: 'child_initiative', name: '孩子主动说话次数', how: '每天由孩子先开口的次数', target: '不低于三次' },
  { key: 'minutes_saved', name: '作业完成用时', how: '同量作业与基线周对比', target: '缩短百分之十五' },
  { key: 'redo_accuracy', name: '错题重做正确率', how: '一周内重做同类题的正确率', target: '不低于百分之七十五' },
  { key: 'private_false', name: '私人误判率', how: '私人场景被误判成学习区的比例', target: '低于百分之零点五' },
  { key: 'parent_wau', name: '家长周活率', how: '每周至少打开一次家长端的比例', target: '不低于百分之七十' }
];

/* ================= 多端规范：端 / 链路 / 状态机 / 分级 / 白名单 / 红线 ================= */

export const ENDS = [
  { key: 'E0', name: '孩子端', scope: '设备终端本体 + 数字书房空间层', duty: '本地感知、动作执行、呈现与交互', rawAccess: '仅本机内存，推理后立即释放' },
  { key: 'E1', name: '家长端', scope: '移动 App / 小程序', duty: '今日三条、三色轴、录作业、协商、规则、设备', rawAccess: '无，只见 L1 结论' },
  { key: 'E2', name: '管理端', scope: '运营 Web 后台', duty: '设备、版本、告警、工单、审计、L2 看板', rawAccess: '无，只见 L2' },
  { key: 'E3', name: '云端大脑', scope: '服务端', duty: '学情、内容、对话、模型、网关、治理、推送、灰度、计费', rawAccess: '无 L0，不留可还原中间数据' },
  { key: 'E4', name: '横切能力', scope: '不是端，约束所有端', duty: '账号家庭关系、隐私闸门、数据分级、审计、消息、开关白名单', rawAccess: '定义规则，不传数据' }
];

export const DATA_LEVELS = [
  { level: 'L0', name: '原始数据', fields: '深度帧、广角帧、麦克风波形、笔尖原始轨迹', producer: 'E0', visible: '仅 E0 内存', store: '不落盘', retention: '0 秒', delete: '推理后清零，无文件可删' },
  { level: 'L1', name: '结构化指标', fields: '六项坐姿布尔、专注曲线点、任务状态、错题编号、知识点标签、区时长、情绪标签、协商理由编号', producer: 'E0/E3', visible: 'E0/E1/E3', store: 'E0 本地缓存 + E3 结构化库', retention: '180 天', delete: 'E1 一键清空 + E3 按 child_id 物理删除' },
  { level: 'L2', name: '聚合脱敏运营数据', fields: '激活数、在线率、留存、坐姿达标分布、订阅续费、工单状态、审计日志', producer: 'E3/E2', visible: 'E2/E3', store: 'E3 运营库', retention: '730 天', delete: '到期匿名化或删除，审计同期保留' }
];

export const LINKS = [
  { id: 'L01', name: '绑定激活', from: 'E2', to: 'E1→E3→E0', event: 'device.activate', ssot: 'E3', offline: '离线不可激活，设备联网后拉取', l0: '无' },
  { id: 'L02', name: '录作业到执行', from: 'E1', to: 'E3→E0', event: 'task.commit', ssot: 'E3 任务池', offline: '离线用模板录入', l0: '照片即丢弃，只留文字条目' },
  { id: 'L03', name: '协商闭环', from: 'E0', to: 'E3→E1→E0', event: 'objection.raise/reply', ssot: 'E3 objection', offline: '离线排队，恢复后送达', l0: '无' },
  { id: 'L04', name: '学习过程回流', from: 'E0', to: 'E3→E1', event: 'focus.metrics', ssot: 'E0 本地判定', offline: '缓存 24h 按 event_id 去重补传', l0: '帧在设备内降维为 L1' },
  { id: 'L05', name: '报告生成', from: 'E3', to: 'E1', event: 'report.daily/weekly', ssot: 'E3', offline: '展示上次缓存并标注时间', l0: '无' },
  { id: 'L06', name: '错题闭环', from: 'E0', to: 'E3→E1/E0', event: 'error.record', ssot: 'E3 知识点树', offline: '本地记错题编号，联网补传', l0: '笔迹不上传，只取作答结果' },
  { id: 'L07', name: '规则下发', from: 'E1', to: 'E3→E0', event: 'rule.update', ssot: 'E3 规则版本', offline: '保留上一版有效规则', l0: '无' },
  { id: 'L08', name: '版本分发', from: 'E2', to: 'E3→E0', event: 'ota.dispatch', ssot: 'E2 批次', offline: '离线待联网，失败自动回滚', l0: '无' },
  { id: 'L09', name: '故障告警', from: 'E0', to: 'E3→E2/E1', event: 'device.alert', ssot: 'E3 告警', offline: '重试 3 次，离线用最后心跳', l0: '无' },
  { id: 'L10', name: '情绪与隐私事件', from: 'E0', to: 'E3→E1', event: 'privacy.event/mood.care', ssot: 'E0', offline: '本地记时长，联网补传；E2 不可见', l0: '零落盘零上传，只留时长' },
  { id: 'L11', name: '内容更新', from: 'E3', to: 'E0→E1', event: 'content.sync', ssot: 'E3 目录', offline: '用旧目录包，估时沿用旧规则', l0: '无' },
  { id: 'L12', name: '订阅状态', from: 'E3', to: 'E0/E2', event: 'subscription.sync', ssot: 'E3 计费', offline: '保持上一有效状态，不关安全功能', l0: '无' }
];

export const STATE_MACHINES = [
  {
    key: 'zone', name: '三区状态机',
    states: ['life', 'transition', 'study', 'grace', 'private', 'standby'],
    transitions: [
      { from: 'life', to: 'transition', guard: '连续 4 次 + ≥3 路 + 加权分≥5 + 持续 15–30s' },
      { from: 'transition', to: 'study', guard: '确认持续' },
      { from: 'transition', to: 'life', guard: '任一确认条件失败' },
      { from: 'study', to: 'grace', guard: '信号消失立即退出学习权限' },
      { from: 'grace', to: 'study', guard: '210s 内重新确认' },
      { from: 'grace', to: 'life', guard: '210s 超时' },
      { from: 'life', to: 'private', guard: '隐私键或低落，最高优先 0ms' },
      { from: 'study', to: 'private', guard: '隐私键或低落，最高优先 0ms' },
      { from: 'private', to: 'standby', guard: '显式再按隐私键' },
      { from: 'standby', to: 'life', guard: '重新判区' }
    ],
    forbidden: ['private→study', 'private→life', 'life→study', 'grace→private 之外的跨级跳变']
  },
  {
    key: 'negotiation', name: '协商状态机',
    states: ['pending', 'sorted', 'objected', 'replied', 'explained', 'executing', 'done', 'deferred', 'quota_exhausted'],
    transitions: [
      { from: 'pending', to: 'sorted', guard: '孩子排序' },
      { from: 'sorted', to: 'objected', guard: '四理由之一，日额度≤3' },
      { from: 'objected', to: 'replied', guard: '家长三选一' },
      { from: 'replied', to: 'explained', guard: '孩子端收到一句解释' },
      { from: 'explained', to: 'executing', guard: '落地顺序/拆分/折中' },
      { from: 'executing', to: 'done', guard: '完成' },
      { from: 'executing', to: 'deferred', guard: '家长同意顺延' },
      { from: 'objected', to: 'quota_exhausted', guard: '当日额度用尽' },
      { from: 'quota_exhausted', to: 'sorted', guard: '只能商量，不能无限拖' }
    ],
    forbidden: ['自动同意', '绕过家长', '第 4 次异议']
  },
  {
    key: 'device', name: '设备状态机',
    states: ['unactivated', 'bound_standby', 'studying', 'resting', 'offline', 'fault', 'disabled'],
    transitions: [
      { from: 'unactivated', to: 'bound_standby', guard: 'L01 激活成功' },
      { from: 'bound_standby', to: 'studying', guard: '进学习区且开始任务' },
      { from: 'studying', to: 'resting', guard: '番茄钟结束/休息邀请' },
      { from: 'resting', to: 'studying', guard: '继续任务' },
      { from: 'bound_standby', to: 'offline', guard: '心跳丢失>60s' },
      { from: 'studying', to: 'offline', guard: '心跳丢失>60s' },
      { from: 'offline', to: 'bound_standby', guard: '心跳恢复' },
      { from: 'offline', to: 'fault', guard: '传感器/闸门异常' },
      { from: 'fault', to: 'bound_standby', guard: '工单关闭且自检通过' },
      { from: 'bound_standby', to: 'disabled', guard: '停用/退换' },
      { from: 'fault', to: 'disabled', guard: '停用/退换' }
    ],
    forbidden: ['unactivated→studying', 'disabled→任意执行态', 'studying→ota']
  }
];

export const FEATURE_FLAGS = [
  { feature: 'posture_reminder', phase: '一期', hardware: '相机', fallback: '平板文字提醒' },
  { feature: 'paper_screen', phase: '二期', hardware: '电子纸', fallback: '平板纸感模式 + 学段时长上限' },
  { feature: 'spatial_room', phase: '二期', hardware: '3D 空间层', fallback: '2D 书房插画 + 同一套解锁数据' },
  { feature: 'physical_gate', phase: '二期', hardware: '舵机挡片/继电器', fallback: '软件关闭采集与写入路径' },
  { feature: 'robot_arm', phase: '三期', hardware: '机械臂', fallback: '灯光/箭头动效/语音代劳邀请' },
  { feature: 'multi_device', phase: '四期', hardware: '多设备协同', fallback: '账号切换' }
];

export const SWITCH_WHITELIST = [
  { key: 'privacy_gate', name: '隐私闸门', immutable: true },
  { key: 'eye_limit', name: '护眼上限', immutable: true },
  { key: 'safety_limit', name: '安全约束', immutable: true },
  { key: 'indicator_light', name: '采集指示灯', immutable: true }
];

export const REDLINES = [
  { id: 'R1', rule: '孩子端不出现分数/排名/负分/达标率/专注度下降/坐姿偏离标准值', check: 'child_safe_language' },
  { id: 'R2', rule: '家长端无强制查看/远程开摄像头/回看私人时间入口', check: 'no_parent_force_route' },
  { id: 'R3', rule: '管理端无影像/音频/笔迹原始数据入口，越权系统层面做不到', check: 'no_admin_raw_route' },
  { id: 'R4', rule: '私人区不落盘不入库不上传，家长只得色块/时长', check: 'private_no_signal_log' },
  { id: 'R5', rule: '机械臂只代劳，末梢不碰身体，需孩子伸手示意', check: 'arm_assist_only' },
  { id: 'R6', rule: '提醒连续 3 次未纠正即停，转休息邀请', check: 'reminder_three_stop' },
  { id: 'R7', rule: '总量/睡觉时间归家长，安全/护眼归产品，隐私键不可商量', check: 'negotiation_boundary' },
  { id: 'R8', rule: '不做深度情感陪伴，每天提示亲子一句话', check: 'tone_safety_scan' },
  { id: 'R9', rule: '对话模板+参数（含模型结构化输出）+安全校验三段式，可审计可复现', check: 'template_three_stage' },
  { id: 'R10', rule: '默认不在学习区，私人误判<0.5%，取舍不许推翻', check: 'default_non_study' },
  { id: 'R11', rule: '采集指示灯常亮，隐私键无次数无授权', check: 'indicator_and_privacy_key' },
  { id: 'R12', rule: '原始视频音频不出设备，只传结构化结果', check: 'l0_never_upload' },
  { id: 'R13', rule: '隐私/护眼/安全开关不可远程修改', check: 'switch_whitelist' },
  { id: 'R14', rule: '一期无机械臂/电子纸，功能必须有降级方案', check: 'feature_fallback' }
];

/* ================= 专注奖励：短动画 / 励志小游戏 ================= */
export const REWARD_UNLOCK_MINUTES = 25;

/** 专注币发放规则：只加不扣，所有奖励都从可观测的 L1 数据算出来。 */
export const COIN_RULES = {
  version: 'coin-v2-2026-12',
  perBlockMinutes: 25,
  maxBaseBlocks: 4,
  durationStepMinutes: 20,
  maxDurationBonus: 2,
  postureThreshold: 80,
  postureMinSamples: 5,
  continuityMaxPauses: 0,
  continuityMaxHeavy: 0,
  completionBonus: 1,
  planBonus: 1,
  dailyCap: 12,
  items: [
    { key: 'base', label: '基础专注块', formula: 'min(⌊M / 25⌋, 4)', data: 'M = 本次专注分钟数；每满 25 分钟 1 枚，单次最多 4 枚' },
    { key: 'duration', label: '加时奖励', formula: 'min(⌊max(0, M − 25) / 20⌋, 2)', data: '超过第一个 25 分钟后，每再多 20 分钟 +1 枚，单次最多 2 枚' },
    { key: 'continuity', label: '连贯奖励', formula: '基础块 ≥ 1 且 P = 0 且 H = 0 时 +1', data: 'P = 暂停次数；H = 重度走神次数' },
    { key: 'posture', label: '坐姿奖励', formula: '采样数 ≥ 5 且 R ≥ 80% 时 +1', data: 'R = 本次坐姿六项同时达标的采样占比' },
    { key: 'completion', label: '完成奖励', formula: '本次专注对应的任务已完成时 +1', data: '完成任务才给，不给“开始就奖”' },
    { key: 'plan', label: '自主排计划', formula: '当天计划由孩子排序且当天首次结算时 +1', data: '每天最多 1 枚，鼓励自己安排顺序' }
  ],
  totalFormula: '本次应发 = min(基础 + 加时 + 连贯 + 坐姿 + 完成 + 自主计划, 当日上限 12)',
  note: '只加不扣。走神和暂停不会倒扣，只是拿不到连贯奖励。'
};

export const REWARDS = [
  {
    id: 'anim_light', kind: 'animation', badge: '小动漫', title: '光为什么会拐弯', cost: 2, durationSec: 20,
    summary: '跟着一滴水，看看彩虹是怎么来的。',
    scenes: [
      { title: '一滴水掉进阳光里', body: '阳光看起来是白的，其实里面藏着好多颜色。', icon: '☀' },
      { title: '水把光轻轻掰弯', body: '不同颜色拐的弯不一样，所以它们分开了。', icon: '◈' },
      { title: '天上出现彩虹', body: '七种颜色排好队，就是雨后那道桥。', icon: '⌁' },
      { title: '你记住了什么', body: '遇到不懂的事，先问一句“为什么”。', icon: '?' }
    ]
  },
  {
    id: 'anim_ant', kind: 'animation', badge: '小动漫', title: '小蚂蚁搬米粒', cost: 2, durationSec: 20,
    summary: '一粒米搬不动，就找伙伴一起。',
    scenes: [
      { title: '一粒米太重了', body: '小蚂蚁试了三次，米粒还是不动。', icon: '•' },
      { title: '它没有放弃', body: '它回去叫来两个伙伴，大家排成一排。', icon: '••' },
      { title: '一起，就动了', body: '一个人做不到，不等于真的做不到。', icon: '•••' },
      { title: '今晚你也是', body: '把不会的题拆小，一步一步也能搬走。', icon: '↑' }
    ]
  },
  {
    id: 'game_steps', kind: 'game', badge: '励志小游戏', title: '台阶挑战', cost: 3, durationSec: 30,
    summary: '把大目标拆成五个小台阶，点对了就往上走。',
    rounds: [
      { prompt: '一道大题不会做，先做什么？', options: ['把题目拆成三小步', '直接翻答案', '合上本子'], correct: 0, cheer: '你选了拆小目标，这就是第一阶。' },
      { prompt: '写了十分钟有点烦，怎么做更稳？', options: ['再硬撑半小时', '歇三分钟再回来', '把本子扔开'], correct: 1, cheer: '会休息的人，才跑得远。' },
      { prompt: '同一个字写错两次，下一步？', options: ['擦十遍', '圈出来，问一句为什么', '不写了'], correct: 1, cheer: '找到原因，比重复一百遍有用。' },
      { prompt: '妈妈催得急，你怎么回应？', options: ['说“我正在试第三步”', '不理她', '马上放弃'], correct: 0, cheer: '把进度说出来，商量才成立。' },
      { prompt: '今天做完一件小事，算不算进步？', options: ['不算', '当然算', '要全做完才算'], correct: 1, cheer: '一盏小灯也能照亮桌子。' }
    ]
  },
  {
    id: 'game_catch', kind: 'game', badge: '励志小游戏', title: '接住好习惯', cost: 3, durationSec: 30,
    summary: '六个词里挑出“帮你更稳”的那一个。',
    rounds: [
      { prompt: '哪个会帮你继续写下去？', options: ['先做最简单的一题', '等我心情好再说', '让别人替我写'], correct: 0, cheer: '先动起来，心情常常就跟着来了。' },
      { prompt: '哪个属于会休息？', options: ['一直盯到睡着', '看远处二十秒', '边写边刷视频'], correct: 1, cheer: '让眼睛喘口气，也是学习的一部分。' },
      { prompt: '哪个是把事情说清楚？', options: ['“我不行”', '“这题卡第二步”', '“随便啦”'], correct: 1, cheer: '说清卡在哪儿，别人才帮得上。' },
      { prompt: '哪个是跟自己商量？', options: ['再写五分钟就收工', '必须写到十点', '今天全毁了'], correct: 0, cheer: '你能跟自己约定，这很了不起。' },
      { prompt: '哪个算真的会了？', options: ['看懂答案', '合上书重做一遍', '抄一遍答案'], correct: 1, cheer: '能重做出来，才算你的。' }
    ]
  }
];
