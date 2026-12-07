/**
 * 三级提示引擎（模块 C / 3.3.2）
 * 一级不给答案，先问回去；二级给同类题换数字；三级只拆卡住的那一步。
 * 连续两次要答案 → 给完整解析，但必须重做一遍。
 */
import { all, get } from '../db/index.js';
import { build } from './tone.js';

const LEVEL_LABEL = {
  1: '第一级 · 不给答案，先问回去',
  2: '第二级 · 换一道同类题',
  3: '第三级 · 只拆卡住的那一步'
};

export async function kpOf(task) {
  const ids = JSON.parse(task.kp_ids || '[]');
  if (!ids.length) return null;
  return await get('SELECT * FROM knowledge_points WHERE id = ?', ids[0]) || null;
}

export async function questionOf(task) {
  const kp = await kpOf(task);
  if (!kp) return null;
  return await get('SELECT * FROM questions WHERE kp_id = ? AND kind = ? LIMIT 1', kp.id, 'original')
    || await get('SELECT * FROM questions WHERE kp_id = ? LIMIT 1', kp.id);
}

async function variantOf(question) {
  if (!question) return null;
  return await get('SELECT * FROM questions WHERE kp_id = ? AND kind = ? AND id != ? LIMIT 1', question.kp_id, 'variant', question.id)
    || await get('SELECT * FROM questions WHERE kp_id = ? AND id != ? LIMIT 1', question.kp_id, question.id);
}

export async function makeHint(task, level, band) {
  const kp = await kpOf(task);
  const question = await questionOf(task);
  if (!kp) {
    return {
      level,
      title: LEVEL_LABEL[level],
      body: `小满还没认出新这项对应哪个知识点。先把“${task.title}”拆小一点：我们只做前一小段好不好？`,
      kp: null,
      templateId: 'HINT_NO_KP'
    };
  }

  if (level <= 1) {
    return {
      level: 1,
      title: LEVEL_LABEL[1],
      body: `这道题考的是「${kp.name}」。你还记不记得课本上那句话——${kp.hint_line}？先找找题目里哪一句话在说这件事，找到告诉我。`,
      guidingQuestion: '题目里哪句话在说「一共」或者「还剩」？',
      kp,
      templateId: 'HINT_L1'
    };
  }

  if (level === 2) {
    const variant = await variantOf(question);
    return {
      level: 2,
      title: LEVEL_LABEL[2],
      body: variant
        ? `数字换一下，我们再做一遍：${variant.stem} 算完这题，再回到刚才那题，你会发现是一样的。`
        : `我们换个小一点的数字，把同样的方法走一遍，再回到原题。`,
      variant: variant ? { id: variant.id, stem: variant.stem, answer: variant.answer } : null,
      kp,
      templateId: 'HINT_L2'
    };
  }

  const steps = question ? JSON.parse(question.steps || '[]') : [];
  const stuckIndex = Math.min(1, Math.max(0, steps.length - 2));
  return {
    level: 3,
    title: LEVEL_LABEL[3],
    body: steps.length
      ? `只看卡住的这一步：${steps[stuckIndex]}。前后的步骤都不讲，你自己写，写完我再看。`
      : `这一步先这样想：把题目里的条件画出来，再看问的是什么。只讲这一步，其余你自己来。`,
    step: steps.length ? { index: stuckIndex, text: steps[stuckIndex], total: steps.length } : null,
    kp,
    question: question ? { id: question.id, stem: question.stem } : null,
    templateId: 'HINT_L3'
  };
}

/** 孩子点“我就要看答案” */
export async function answerRequest(task, timesAsked, band) {
  const question = await questionOf(task);
  if (timesAsked < 1) {
    const line = build('ask_answer_1', {}, band);
    return {
      mode: 'redirect',
      timesAsked: timesAsked + 1,
      text: line.text,
      templateId: line.templateId,
      tone: line.tone,
      requireRedo: false
    };
  }
  const steps = question ? JSON.parse(question.steps || '[]') : [];
  const line = build('ask_answer_2', {}, band);
  return {
    mode: 'full',
    timesAsked: timesAsked + 1,
    text: line.text,
    templateId: line.templateId,
    tone: line.tone,
    requireRedo: true,
    analysis: {
      question: question ? question.stem : task.title,
      answer: question ? question.answer : '见解析',
      steps
    }
  };
}

/** 错题挂到知识点树，给家长的是结论，给孩子的是另一套话 */
export async function weakPoints(childId, days = 7) {
  const rows = await all(
    `SELECT e.kp_id, k.name, k.subject, COUNT(*) AS wrong_count,
            SUM(CASE WHEN e.redo_done = 1 THEN 1 ELSE 0 END) AS redo_done,
            SUM(CASE WHEN e.redo_correct = 1 THEN 1 ELSE 0 END) AS redo_correct
       FROM error_records e LEFT JOIN knowledge_points k ON k.id = e.kp_id
      WHERE e.child_id = ? AND e.ts >= datetime('now', ?)
      GROUP BY e.kp_id ORDER BY wrong_count DESC`,
    childId, `-${days} days`
  );
  return rows.map((r) => ({
    kpId: r.kp_id,
    name: r.name,
    subject: r.subject,
    wrongCount: Number(r.wrong_count),
    redoDone: Number(r.redo_done || 0),
    redoCorrect: Number(r.redo_correct || 0),
    parentAction: r.kp_id === 'kp_m_g3_1'
      ? '建议下周加练十题，只练退位，别混其他类型'
      : `建议下周挑五题「${r.name}」单独练一遍`,
    childMessage: `这个知识点你已经拿下 ${Math.max(1, Number(r.redo_correct || 0) + 1)} 次了，再赢一次就升级`
  }));
}
