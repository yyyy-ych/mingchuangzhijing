/**
 * 协商引擎（模块 F / 3.6）
 * 不当裁判，做三步：合并不覆盖、把孩子的异议中性翻译给家长、家长一键回三种结果。
 * 讲价有边界：总量与睡觉时间归家长，护眼与安全距离归产品，隐私键不需要商量。
 */
import { OBJECTION_REASONS, NEGOTIABLE, NEGOTIATION_POLICY } from '../config/domain.js';
import { build } from './tone.js';

export const REPLY_ACTIONS = {
  approve: { key: 'approve', label: '同意调整', neutral: '按孩子说的调' },
  keep: { key: 'keep', label: '维持原样', neutral: '保持原计划' },
  compromise: { key: 'compromise', label: '折中', neutral: '各让一步' }
};

export function validateObjection({ reason, task, used, limit }) {
  if (!OBJECTION_REASONS[reason]) {
    return { ok: false, code: 'bad_reason', message: '只能从四个理由里挑一个：太多了、太难了、想先做别的、今天不想做这个' };
  }
  const exhausted = used >= limit;
  return {
    ok: true,
    exhausted,
    quota: { used, limit, left: Math.max(0, limit - used) },
    note: exhausted
      ? '今天的讲价次数用完了，这次只能商量，不能自动调整。'
      : `今天还能讲价 ${Math.max(0, limit - used)} 次。`,
    allowedList: NEGOTIABLE
  };
}

/** 把孩子的话翻译成中性措辞，绝不写成“拒绝完成作业” */
export function parentWording(childName, task, reason, note) {
  const r = OBJECTION_REASONS[reason];
  const quoted = note ? `（他说：${note}）` : '';
  const base = {
    too_much: `${childName}觉得今天的${task.subject}有点多，想问问能不能少一点或者拆开${quoted}，你看可以吗？`,
    too_hard: `${childName}觉得「${task.title}」有点难，想换个方式或者先做别的${quoted}，你看可以吗？`,
    want_other_first: `${childName}想先做别的科目，把「${task.title}」往后放${quoted}，你看可以吗？`,
    not_today: `${childName}今天不太想做「${task.title}」，想问问能不能换个时间${quoted}，你看可以吗？`
  }[reason];
  return base || `${childName}对「${task.title}」有一点自己的想法，你看可以吗？`;
}

/** 三种答复的实际效果 */
export function applyReply({ action, task, reason, band, childName }) {
  if (action === 'approve') {
    const effect = reason === 'too_much'
      ? { type: 'trim_segments', segments: splitSegments(task, 2) }
      : { type: 'move_to_end' };
    return {
      status: 'approved',
      effect,
      childText: effect.type === 'move_to_end'
        ? '好，那就往后放。顺序你调，总量不变。'
        : '好，我们拆成两半，中间歇一次。总量还是这些，只是分开写。',
      parentText: '已同意调整，孩子端会看到一句解释。'
    };
  }
  if (action === 'keep') {
    const line = build('reject_reply', {}, band);
    return {
      status: 'kept',
      effect: { type: 'none' },
      childText: line.text,
      templateId: line.templateId,
      tone: line.tone,
      parentText: '已维持原计划。孩子端收到的是一句解释和折中方案，不是“已修改”。'
    };
  }
  if (action === 'compromise') {
    return {
      status: 'compromise',
      effect: { type: 'split', segments: splitSegments(task, 2) },
      childText: '那我们各让一步：这项拆成两段，先写一半，剩下的一半八点前补完。',
      parentText: '已折中：任务拆成两段，总量不变，中间允许一次休息。'
    };
  }
  return { status: 'kept', effect: { type: 'none' }, childText: '这次先按原来的来。', parentText: '未识别操作，保持原样。' };
}

export function splitSegments(task, count = 2) {
  const total = Number(task.est_minutes || 10);
  const seg = Math.max(3, Math.round(total / count));
  return Array.from({ length: count }, (_, i) => ({
    index: i + 1,
    title: `第 ${i + 1} 段`,
    minutes: i === count - 1 ? Math.max(3, total - seg * (count - 1)) : seg
  }));
}

/** 每天留百分之二十空白 */
export function freeQuota(totalMinutes, ratio = NEGOTIATION_POLICY.freeRatio) {
  return {
    ratio,
    minutes: Math.round(totalMinutes * (1 - ratio)),
    freeMinutes: Math.round(totalMinutes * ratio),
    note: '计划里刻意留出的空白，提前做完可以攒下来换一次晚开始或周末多玩二十分钟'
  };
}

export const objectionsForParent = (rows) => rows.map((r) => ({
  ...r,
  reasonLabel: OBJECTION_REASONS[r.reason]?.label || r.reason,
  neutral: r.neutral_text
}));
