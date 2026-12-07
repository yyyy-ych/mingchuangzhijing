/**
 * 录作业（模块 F 第二道门 / 模块 H）
 * 拍照、说一句话、用模板，三种方式都行，全程三十秒。
 * 这里实现“说一句话”的自然语言拆解；拍照走同一套拆解（示例 OCR 文本）。
 */
import { bandOf } from '../config/domain.js';
import { get } from '../db/index.js';

const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function num(s, fallback = 1) {
  if (!s) return fallback;
  if (/^\d+$/.test(s)) return Number(s);
  if (CN_NUM[s]) return CN_NUM[s];
  if (/^十[一二三四五六七八九]$/.test(s)) return 10 + CN_NUM[s[1]];
  if (/^[一二三四五六七八九]十$/.test(s)) return CN_NUM[s[0]] * 10;
  return fallback;
}

const SUBJECT_HINTS = [
  { subject: '语文', re: /语文|抄词|生字|听写|作文|日记|背诵|默写|阅读|课文朗读|字词/ },
  { subject: '数学', re: /数学|口算|计算|竖式|应用题|练习册|试卷|奥数|退位|进位|乘法|除法/ },
  { subject: '英语', re: /英语|单词|Unit|unit|朗读|听读|拼读/ }
];

const RULES = [
  { re: /抄(写)?(词|词语|生字)/, minutes: 4, unit: '页', kp: 'kp_c_g3_1', label: '抄写词语' },
  { re: /听写/, minutes: 8, unit: '次', kp: 'kp_c_g3_1', label: '听写' },
  { re: /背诵|背(课文|单词|古诗)/, minutes: 10, unit: '篇', kp: 'kp_c_g3_2', label: '背诵' },
  { re: /作文|写话|日记/, minutes: 25, unit: '篇', kp: 'kp_c_g3_3', label: '作文' },
  { re: /口算/, minutes: 12, unit: '页', kp: 'kp_m_g3_1', label: '口算' },
  { re: /练习册/, minutes: 15, unit: '页', kp: 'kp_m_g3_1', label: '练习册' },
  { re: /(试卷|卷子|单元测)/, minutes: 30, unit: '张', kp: 'kp_m_g3_1', label: '试卷' },
  { re: /(竖式|计算题)/, minutes: 12, unit: '页', kp: 'kp_m_g3_1', label: '计算' },
  { re: /读(课文|单词|英语)|朗读|跟读/, minutes: 10, unit: '遍', kp: 'kp_e_g3_2', label: '朗读' },
  { re: /预习/, minutes: 8, unit: '课', kp: 'kp_c_g3_3', label: '预习' }
];

function guessSubject(text, title) {
  for (const h of SUBJECT_HINTS) if (h.re.test(text) || h.re.test(title)) return h.subject;
  return '综合';
}

/** 一条片段 → 一张任务卡 */
async function parseFragment(fragment, band, index) {
  const raw = fragment.trim();
  if (!raw) return null;
  let subject = guessSubject(raw, raw);
  let rule = RULES.find((r) => r.re.test(raw));
  let title = raw
    .replace(/^(今天|今晚|语文|数学|英语)[:：]?/, '')
    .replace(/^(要|需要|还有)/, '')
    .trim() || raw;

  // 数量：两页 / 三遍 / 第 12 页
  const pageMatch = raw.match(/第\s*([0-9一二三四五六七八九十]+)\s*页/);
  const countMatch = raw.match(/([0-9一二三四五六七八九十两]+)\s*(页|遍|次|行|篇|张|课|题)/);
  const count = countMatch ? num(countMatch[1]) : 1;
  const unit = countMatch ? countMatch[2] : (rule?.unit || '项');

  let minutes = (rule ? rule.minutes : 10);
  if (unit === '遍') {
    const per = band.key === 'low' ? 2 : band.key === 'mid' ? 3 : 4;
    minutes = Math.max(4, per * count);
  } else if (rule && ['页', '篇', '张', '课'].includes(unit)) {
    minutes = Math.max(4, rule.minutes === 4 ? 4 * count : Math.round(rule.minutes * (0.6 + 0.4 * count)));
  } else if (count > 1 && unit === '题') {
    minutes = Math.max(5, Math.round(count * 0.6));
  }
  if (pageMatch) {
    title = `${title.replace(/第\s*[0-9一二三四五六七八九十]+\s*页/, '').trim()}第 ${num(pageMatch[1])} 页`;
  }

  // 学段：低年级每项不超过十分钟，超了就拆成两三段
  const segmentCount = Math.min(3, Math.ceil(minutes / band.taskMaxMinutes));
  const segments = minutes > band.taskMaxMinutes
    ? Array.from({ length: segmentCount }, (_, i) => ({
      index: i + 1,
      title: `第 ${i + 1} 段`,
      minutes: Math.round(minutes / segmentCount)
    }))
    : null;
  if (segments) minutes = Math.min(minutes, band.taskMaxMinutes * segments.length);

  const kp = rule
    ? await get('SELECT * FROM knowledge_points WHERE id = ?', rule.kp)
    : null;
  // 学科兜底的知识点
  const fallbackKp = await get('SELECT * FROM knowledge_points WHERE subject = ? ORDER BY grade ASC LIMIT 1', subject);

  const confidence = rule && subject !== '综合' ? 0.92 : rule ? 0.78 : 0.55;
  return {
    tempId: `tmp_${index}`,
    subject,
    title: title.slice(0, 30),
    estMinutes: minutes,
    unit,
    count,
    kpIds: [kp?.id || fallbackKp?.id].filter(Boolean),
    kpName: kp?.name || fallbackKp?.name || null,
    segments,
    confidence,
    matchedBy: rule ? rule.label : '通用估算',
    needConfirm: confidence < 0.7,
    raw
  };
}

export async function parseHomework(text, { childId, source = 'parent_text' } = {}) {
  const child = childId ? await get('SELECT * FROM users WHERE id = ?', childId) : null;
  const band = child ? bandOf(child.grade) : bandOf(3);
  const fragments = String(text || '')
    .split(/[，,、；;。\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const tasks = (await Promise.all(fragments.map((f, i) => parseFragment(f, band, i)))).filter(Boolean);
  const total = tasks.reduce((a, t) => a + t.estMinutes, 0);
  return {
    source,
    band: { key: band.key, label: band.label, taskMaxMinutes: band.taskMaxMinutes },
    tasks,
    totalMinutes: total,
    freeMinutes: Math.round(total * 0.2),
    note: total > 0
      ? `拆出 ${tasks.length} 项，共约 ${total} 分钟。按${band.label}的粒度，每项不超过 ${band.taskMaxMinutes} 分钟。`
      : '没有认出条目，换个说法试试，比如“语文抄词两页、数学口算一页、英语读课文三遍”。',
    examples: ['语文抄词两页、数学口算一页、英语读课文三遍', '数学练习册第 12 页，语文背诵古诗一首']
  };
}
