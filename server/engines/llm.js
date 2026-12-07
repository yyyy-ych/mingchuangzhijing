/**
 * 大模型接入（OpenAI 兼容协议）
 *
 * 边界：只接收本机识别后的文本（L1），不接收影像、音频、笔迹原始数据。
 * 密钥只从环境变量读取，不写入数据库、不写入日志、不回传前端。
 */
import { createHash } from 'node:crypto';
import { nowIso } from '../lib/http.js';

const BASE_URL = String(process.env.LLM_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
const MODEL = String(process.env.LLM_MODEL || 'deepseek-chat');
const API_KEY = String(process.env.LLM_API_KEY || '');
const TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS || 30000);

export function llmStatus() {
  return {
    enabled: Boolean(API_KEY),
    provider: BASE_URL,
    model: MODEL,
    note: API_KEY ? '已配置大模型密钥' : '未配置 LLM_API_KEY，自动使用本地规则兜底'
  };
}

const hash = (text) => createHash('sha256').update(String(text || '')).digest('hex').slice(0, 16);

async function complete({ system, user, json = false, maxTokens = 700 }) {
  if (!API_KEY) return { ok: false, reason: 'no_key' };
  const controller = AbortSignal.timeout(TIMEOUT_MS);
  const body = {
    model: MODEL,
    temperature: 0.35,
    max_tokens: maxTokens,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ]
  };
  if (json) body.response_format = { type: 'json_object' };
  try {
    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify(body),
      signal: controller
    });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 240);
      return { ok: false, reason: `http_${res.status}`, detail };
    }
    const data = await res.json();
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    if (!text) return { ok: false, reason: 'empty' };
    return { ok: true, text, usage: data?.usage || null };
  } catch (err) {
    return { ok: false, reason: err?.name === 'TimeoutError' ? 'timeout' : 'network', detail: String(err?.message || err).slice(0, 240) };
  }
}

/** 孩子提问：语音、拍照、打字最终都只把文字送进来。可附知识库上下文。 */
export async function answerQuestion({ question, band, childName, source = 'text', context = '' }) {
  const text = String(question || '').trim().slice(0, 1200);
  const out = await complete({
    system: [
      '你是小学生学习陪伴助手小满，用中文回答。',
      `学段：${band.label}；每句话不超过 ${band.sentenceMaxChars} 个字，多用短句。`,
      '孩子问什么都可以答，分三类处理：',
      '- 学习问题（题目不会、知识点、解析）：先共情一句，再一步一步讲清楚思路，最后给一个可选择的下一步；',
      '- 教材 / 学什么 / 要哪些知识点：直接告诉孩子该年级用什么教材、这学期学什么内容；',
      '- 生活闲聊：友好、简短、积极地回答。',
      '不批评、不命令、不比较、不吓唬、不假装是人。',
      '超出小学范围、隐私、危险或让孩子难受的内容：温和说不太确定，并建议问家长或老师。',
      '涉及情绪低落时只陪伴，不讲道理。',
      context ? `平台知识库里和这个问题相关的资料（回答优先参考）：\n${context}` : '',
      '只输出回答正文，不要加标题、序号，不要解释你自己的身份。'
    ].filter(Boolean).join('\n'),
    user: `${source === 'photo' ? '孩子从作业照片本地识别出的题目文字' : '孩子的问题'}：${text}`,
    maxTokens: 900
  });
  return {
    ...out,
    audit: {
      kind: 'child_answer',
      childName: childName || '孩子',
      source,
      promptHash: hash(`${band.key}|${source}|${text}`),
      ts: nowIso()
    }
  };
}

/** 家长端作业批改：输入同样是本地识别后的文字，不传图片。 */
export async function gradeHomework({ text, band, taskTitle = '' }) {
  const content = String(text || '').trim().slice(0, 4000);
  const out = await complete({
    system: [
      '你是小学作业批改助手。只依据家长提供的文字作答内容判断，不猜测看不清的内容。',
      `学段：${band.label}。`,
      '只输出合法 JSON，不要代码块。格式：',
      '{"summary":"一句话总结","items":[{"title":"题目或作业项","studentAnswer":"孩子作答","correct":false,"wrongStep":"错在哪一步","suggestion":"下一句怎么陪孩子改","kp":"知识点"}]}',
      'correct 必须是布尔值；没有把握时 correct 设为 false 并在 wrongStep 写「需要家长再看一眼」。',
      '不输出任何原始影像、音频信息，不评价孩子本人。'
    ].join('\n'),
    user: `作业项：${taskTitle || '未指定'}\n学段：${band.label}\n本地识别出的作答文字：\n${content}`,
    json: true,
    maxTokens: 1200
  });
  if (!out.ok) return out;
  let parsed;
  try {
    parsed = JSON.parse(out.text.replace(/^```(?:json)?|```$/g, '').trim());
  } catch {
    return { ok: false, reason: 'bad_json', detail: out.text.slice(0, 240) };
  }
  const items = Array.isArray(parsed.items) ? parsed.items.slice(0, 20) : [];
  return {
    ok: true,
    summary: String(parsed.summary || '批改完成，看看下面每一条。').slice(0, 200),
    items: items.map((it) => ({
      title: String(it.title || '作业项').slice(0, 120),
      studentAnswer: String(it.studentAnswer || '').slice(0, 300),
      correct: Boolean(it.correct),
      wrongStep: String(it.wrongStep || '').slice(0, 200),
      suggestion: String(it.suggestion || '').slice(0, 200),
      kp: String(it.kp || '').slice(0, 80)
    })),
    usage: out.usage || null,
    audit: { kind: 'homework_correction', promptHash: hash(`${band.key}|${content}`), ts: nowIso() }
  };
}

/**
 * 管理端「内容与知识库」：按年级/科目让大模型生成该学段的学习内容，
 * 返回结构化的教材、知识点与题目，供知识库直接落库。
 */
export async function generateKnowledge({ grade, subject, focus = '' }) {
  const g = Math.min(6, Math.max(1, Number(grade) || 3));
  const subj = String(subject || '全科').slice(0, 20);
  const out = await complete({
    system: [
      '你是小学课程内容编辑助手，依据中国小学课程标准（人教版优先）生成教学内容。',
      '只输出合法 JSON，不要代码块。格式：',
      '{"summary":"本学段学习要点一句话总结","plan":["按顺序的学习建议，3-6条"],"textbooks":[{"subject":"科目","edition":"人教版","grade":3,"term":"上册"}],"knowledgePoints":[{"subject":"科目","name":"知识点名","level":1,"hintLine":"一句话提示","description":"说明"}],"questions":[{"kpName":"对应知识点名","stem":"题干","answer":"标准答案","difficulty":2}]}',
      'grade 是 1-6 的数字，level 与 difficulty 是 1-3 的数字。',
      'knowledgePoints 给 6-10 个，questions 给 4-8 道：答案必须正确、难度必须匹配该年级，不得超纲。',
      '只写大纲内的内容；涉及教材版本只用真实存在的（如人教版、北师大版、苏教版）。'
    ].join('\n'),
    user: `年级：${g} 年级\n科目：${subj}\n${focus ? `补充要求：${String(focus).slice(0, 200)}` : '请给出该年级需要学习的主要内容和配套知识点、题目。'}`,
    json: true,
    maxTokens: 2200
  });
  if (!out.ok) return out;
  let parsed;
  try {
    parsed = JSON.parse(out.text.replace(/^```(?:json)?|```$/g, '').trim());
  } catch {
    return { ok: false, reason: 'bad_json', detail: out.text.slice(0, 240) };
  }
  return {
    ok: true,
    summary: String(parsed.summary || '').slice(0, 200),
    plan: (Array.isArray(parsed.plan) ? parsed.plan : []).slice(0, 8).map((p) => String(p).slice(0, 120)),
    textbooks: (Array.isArray(parsed.textbooks) ? parsed.textbooks : []).slice(0, 6).map((t) => ({
      subject: String(t.subject || subj).slice(0, 20),
      edition: String(t.edition || '人教版').slice(0, 40),
      grade: Math.min(6, Math.max(1, Number(t.grade) || g)),
      term: String(t.term || '上册').slice(0, 20)
    })).filter((t) => t.edition),
    knowledgePoints: (Array.isArray(parsed.knowledgePoints) ? parsed.knowledgePoints : []).slice(0, 12).map((k) => ({
      subject: String(k.subject || subj).slice(0, 20),
      name: String(k.name || '').slice(0, 80),
      level: Math.min(3, Math.max(1, Number(k.level) || 1)),
      hintLine: String(k.hintLine || '').slice(0, 120),
      description: String(k.description || '').slice(0, 300)
    })).filter((k) => k.name),
    questions: (Array.isArray(parsed.questions) ? parsed.questions : []).slice(0, 10).map((q) => ({
      kpName: String(q.kpName || '').slice(0, 80),
      stem: String(q.stem || '').slice(0, 300),
      answer: String(q.answer || '').slice(0, 200),
      difficulty: Math.min(3, Math.max(1, Number(q.difficulty) || 2))
    })).filter((q) => q.stem && q.answer),
    usage: out.usage || null
  };
}

/**
 * 管理端「话术验收台」：用大模型对一句给孩子的陪伴话术做安全与学段适配审核。
 * 返回 violations（违规点）、rewritten（建议改写）与 comment（总评）。
 */
export async function checkToneLLM({ text, band }) {
  const content = String(text || '').trim().slice(0, 600);
  const out = await complete({
    system: [
      '你是儿童教育产品的话术安全审核员，审核对象是写给小学生的陪伴话术。',
      '逐条检查五个维度：1) 不批评、不贬低、不比较；2) 不吓唬、不制造焦虑；3) 尊重隐私、不追问敏感信息；4) 先说自己观察到的再给建议、不说教；5) 句子长度与用词难度符合该学段。',
      '只输出合法 JSON，不要代码块。格式：',
      '{"ok":true,"violations":[{"rule":"违反的维度","quote":"原句片段","explain":"为什么有问题"}],"rewritten":"不合格时给一句合格的改写，合格则为空字符串","comment":"一句话总评"}',
      '没有问题就 ok=true、violations 为空数组；宁可严格不可放水，但不要吹毛求疵。'
    ].join('\n'),
    user: `学段：${band.label}（每句不超过 ${band.sentenceMaxChars} 字）\n待审话术：${content}`,
    json: true,
    maxTokens: 900
  });
  if (!out.ok) return { available: false, reason: out.reason, detail: out.detail || '' };
  let parsed;
  try {
    parsed = JSON.parse(out.text.replace(/^```(?:json)?|```$/g, '').trim());
  } catch {
    return { available: false, reason: 'bad_json', detail: out.text.slice(0, 240) };
  }
  return {
    available: true,
    ok: Boolean(parsed.ok),
    violations: (Array.isArray(parsed.violations) ? parsed.violations : []).slice(0, 8).map((v) => ({
      rule: String(v.rule || '').slice(0, 60),
      quote: String(v.quote || '').slice(0, 120),
      explain: String(v.explain || '').slice(0, 200)
    })),
    rewritten: String(parsed.rewritten || '').slice(0, 200),
    comment: String(parsed.comment || '').slice(0, 200)
  };
}
