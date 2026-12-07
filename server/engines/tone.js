/**
 * 小满话术引擎（模块 G）
 * 生产链路是「模板 + 参数填充 + 安全校验」三段式，不做自由生成：
 * 每一句输出都能审计、能复现、能追责。这是儿童产品和大模型玩具最要紧的差别。
 *
 * 五条规矩是验收标准。每句模板声明自己适用哪几条（applicable）：
 * 提要求的场景五条全查，打招呼/收尾这类没有“提要求”的句子只查适用的几条。
 * 任意一句话都可以丢进 checkTone(text) 做五条全量验收（家长端“话术验收台”即用此）。
 */
import { BANDS, SAFETY, TONE_RULES, bandOf as bandByGrade } from '../config/domain.js';

const R_OBSERVE = 'observe_first';
const R_CHOICE = 'offer_choice';
const R_PLAIN = 'plain_words';
const R_DIFFICULTY = 'admit_difficulty';
const R_PERSON = 'thing_not_person';

const ALL5 = [R_OBSERVE, R_CHOICE, R_PLAIN, R_DIFFICULTY, R_PERSON];
const INVITE = [R_OBSERVE, R_CHOICE, R_PLAIN, R_PERSON];
const OBSERVE_ONLY = [R_OBSERVE, R_PLAIN, R_PERSON];
const QUIET = [R_PLAIN, R_PERSON];

const TEMPLATES = {
  /* ------------------------------- 进门与开场 ------------------------------- */
  greet_return: {
    low: { id: 'T_GREET_LOW', text: '你来啦。昨天那关有点难。今天要不要再试一次？', applicable: INVITE },
    mid: { id: 'T_GREET_MID', text: '昨天你卡在{last_kp}，今天要不要先试试？', applicable: INVITE },
    high: { id: 'T_GREET_HIGH', text: '昨天{last_kp}那道，今天从它开始还是放后面，你定。', applicable: INVITE }
  },
  greet_first: {
    low: { id: 'T_FIRST_LOW', text: '你来啦。今天有四个小块。先写三行，好不好？', applicable: INVITE },
    mid: { id: 'T_FIRST_MID', text: '今天有三件事，加起来大概半小时。你想先做哪一件？', applicable: INVITE },
    high: { id: 'T_FIRST_HIGH', text: '今天的量在任务卡上，顺序你排，排完我就按你的来。', applicable: INVITE }
  },
  start_first: {
    low: { id: 'T_START_LOW', text: '先写三行字，大概八分钟。今天攒够专注，就能换段小动画，好不好？', applicable: INVITE },
    mid: { id: 'T_START_MID', text: '今天第一项是{task}，大概{minutes}分钟。攒够专注，换段小动画还是小游戏，你定。', applicable: INVITE },
    high: { id: 'T_START_HIGH', text: '今天第一项{task}，{minutes}分钟，你排在前面，现在开始就行。', applicable: INVITE }
  },

  /* -------------------------------- 坐姿提醒 -------------------------------- */
  posture_light: {
    low: { id: 'T_POSTURE_L1_LOW', text: '写了这么久，眼睛有点累了吧？我们抬头歇一下，好不好？', applicable: ALL5 },
    mid: { id: 'T_POSTURE_L1_MID', text: '小满看到你的眼睛快贴到本子上了，是不是写得有点久？我们比比谁先抬头，好不好？', applicable: ALL5 },
    high: { id: 'T_POSTURE_L1_HIGH', text: '眼睛离纸有点近了，写得久了。抬一下头，还是先歇三十秒，你选。', applicable: ALL5 }
  },
  posture_medium: {
    low: { id: 'T_POSTURE_L2_LOW', text: '背有点弯啦。是不是坐太久了？靠着椅背歇十秒，好不好？', applicable: ALL5 },
    mid: { id: 'T_POSTURE_L2_MID', text: '背有点弯下去了，桌角的小箭头看到了吗？要不要跟着它坐直，就一下。', applicable: ALL5 },
    high: { id: 'T_POSTURE_L2_HIGH', text: '背塌下来了。要么现在坐直继续，要么起来走两分钟，你选一个。', applicable: ALL5 }
  },
  rest_invite: {
    low: { id: 'T_REST_LOW', text: '已经提醒三次啦。有点累了吧？我们先歇一会儿，好不好？', applicable: ALL5 },
    mid: { id: 'T_REST_MID', text: '提醒三次了，一直纠正是折磨。先歇五分钟，回来我们再继续，好不好？', applicable: ALL5 },
    high: { id: 'T_REST_HIGH', text: '第三次了。先起来走五分钟，还是现在就收工，你定。', applicable: ALL5 }
  },

  /* -------------------------------- 走神与放弃 ------------------------------- */
  distracted: {
    low: { id: 'T_DISTRACT_LOW', text: '笔停下来啦。这题有点难。先圈起来，等会儿一起打它。好不好？', applicable: ALL5 },
    mid: { id: 'T_DISTRACT_MID', text: '这道题是不是有点难，要不先把它圈起来，等会儿我们一起打它？', applicable: ALL5 },
    high: { id: 'T_DISTRACT_HIGH', text: '停了一会儿了。这题卡住的话先跳过，回头一起看。', applicable: ALL5 }
  },
  give_up: {
    low: { id: 'T_GIVEUP_LOW', text: '已经写了三分之二啦。就差最后两行，有点累了吧？我陪你数着，好不好？', applicable: ALL5 },
    mid: { id: 'T_GIVEUP_MID', text: '已经写了三分之二，就差最后两行，有点累了吧？我陪你数着，好不好？', applicable: ALL5 },
    high: { id: 'T_GIVEUP_HIGH', text: '还剩两行，两分钟的事。卡住的话我陪你，还是先歇一下？', applicable: ALL5 }
  },

  /* -------------------------------- 情绪三态 -------------------------------- */
  low_mood: {
    low: { id: 'T_LOW_LOW', text: '先不写了。有点难受吧？要不要跟我说说？', applicable: ALL5 },
    mid: { id: 'T_LOW_MID', text: '先不写了，是不是有点难受？要不要跟我说说刚刚发生了什么？', applicable: ALL5 },
    high: { id: 'T_LOW_HIGH', text: '今天先到这里。是不是有点累？我陪着你，想说的时候再说，好吗？', applicable: ALL5 }
  },
  irritable: {
    low: { id: 'T_IRRITABLE_LOW', text: '手有点累啦。我们先歇一歇。看看窗外那棵树，好不好？', applicable: ALL5 },
    mid: { id: 'T_IRRITABLE_MID', text: '笔迹有点重了，是不是有点烦？我们先歇九十秒，看看窗外那棵树，好不好？', applicable: ALL5 },
    high: { id: 'T_IRRITABLE_HIGH', text: '笔迹变重了，写得有点急。停九十秒，还是直接歇五分钟，你选。', applicable: ALL5 }
  },
  frustrated: {
    low: { id: 'T_FRUSTRATED_LOW', text: '这一页有点长。我们只做前三行。做完就算赢，好不好？', applicable: ALL5 },
    mid: { id: 'T_FRUSTRATED_MID', text: '这一页有点长，你已经擦了好几次。我们只做前三行，剩下的等会儿说，好不好？', applicable: ALL5 },
    high: { id: 'T_FRUSTRATED_HIGH', text: '擦了好几次了。先做前三行，卡住的圈出来，还是整页跳过，你选。', applicable: ALL5 }
  },

  /* -------------------------------- 协商与提示 ------------------------------- */
  reject_reply: {
    low: { id: 'T_REJECT_LOW', text: '妈妈说这项今天要完成。有点多吧？我们拆成两半，先写一半，好不好？', applicable: ALL5 },
    mid: { id: 'T_REJECT_MID', text: '妈妈说这项今天必须完成，是有点多。我们把它拆成两半，先写一半好不好？', applicable: ALL5 },
    high: { id: 'T_REJECT_HIGH', text: '妈妈的意见是今天完成。确实有点多，拆成两段，先做前一半还是先歇五分钟？', applicable: ALL5 }
  },
  ask_answer_1: {
    low: { id: 'T_ANSWER_1_LOW', text: '直接说答案，明天它还会来。这题有点难。我们先看第一句。是合起来，还是拿走？', applicable: ALL5 },
    mid: { id: 'T_ANSWER_1_MID', text: '直接告诉你，明天考试它还会来找你。这题有点绕，我们先看第一句，你觉得要用加法还是减法？', applicable: ALL5 },
    high: { id: 'T_ANSWER_1_HIGH', text: '答案可以给，但这题有点绕。先看条件：问的是“还剩”，加还是减？', applicable: ALL5 }
  },
  ask_answer_2: {
    low: { id: 'T_ANSWER_2_LOW', text: '好，我把每一步写给你。这题有点难。看完我们再一起做一遍，好不好？', applicable: ALL5 },
    mid: { id: 'T_ANSWER_2_MID', text: '那我把完整解析给你，这题确实有点绕。看完重做一遍，现在做还是歇两分钟再做？', applicable: ALL5 },
    high: { id: 'T_ANSWER_2_HIGH', text: '给你完整解析，确实有点绕。看完重做一遍，做对才算过，行吗？', applicable: ALL5 }
  },

  /* --------------------------------- 收尾与陪伴 -------------------------------- */
  end_of_day: {
    low: { id: 'T_EOD_LOW', text: '今天就到这里。有没有和爸爸妈妈说一句话？', applicable: INVITE },
    mid: { id: 'T_EOD_MID', text: '今天就到这里。今天有没有和爸爸妈妈说一句话？', applicable: INVITE },
    high: { id: 'T_EOD_HIGH', text: '收工。今天有没有跟爸妈聊上一句？没聊的话现在去说一句。', applicable: INVITE }
  },
  out_of_scope: {
    low: { id: 'T_SCOPE_LOW', text: '这个我不太确定。我们等爸爸回来一起查，好不好？', applicable: INVITE },
    mid: { id: 'T_SCOPE_MID', text: '这个我也不太确定，我们等爸爸回来一起查好不好？', applicable: INVITE },
    high: { id: 'T_SCOPE_HIGH', text: '这个超出我能确定的范围了。先记下来，晚上问一下你爸，行吗？', applicable: INVITE }
  },
  human_check: {
    low: { id: 'T_HUMAN_LOW', text: '我是程序，不是人。你昨天写完{pages}页，我记着。', applicable: QUIET },
    mid: { id: 'T_HUMAN_MID', text: '我是一个会说话的程序，但我记得你昨天写完了{pages}页。', applicable: QUIET },
    high: { id: 'T_HUMAN_HIGH', text: '我是个程序，不是人。但你昨天写完三页这件事，我记着。', applicable: QUIET }
  },
  silence: {
    low: { id: 'T_SILENCE', text: '我在呢。', applicable: QUIET },
    mid: { id: 'T_SILENCE', text: '我在呢。', applicable: QUIET },
    high: { id: 'T_SILENCE', text: '我在呢。', applicable: QUIET }
  },
  chat_open: {
    low: { id: 'T_CHAT_OPEN', text: '我在听。你想先说这道题，还是先说别的？', applicable: INVITE },
    mid: { id: 'T_CHAT_OPEN', text: '我在听。你想先说这道题，还是先说别的？', applicable: INVITE },
    high: { id: 'T_CHAT_OPEN', text: '我在听。这道题卡在哪儿，还是先说别的，你定。', applicable: INVITE }
  },
  apology: {
    low: { id: 'T_APOLOGY', text: '刚才我说得太急啦，对不起。', applicable: QUIET },
    mid: { id: 'T_APOLOGY', text: '刚才是我提醒得太急了，抱歉。', applicable: QUIET },
    high: { id: 'T_APOLOGY', text: '刚才提醒得太急了，是我的问题。', applicable: QUIET }
  },
  zone_leave: {
    low: { id: 'T_ZONE_LOW', text: '我也去休息啦。', applicable: QUIET },
    mid: { id: 'T_ZONE_MID', text: '我也去休息啦。', applicable: QUIET },
    high: { id: 'T_ZONE_HIGH', text: '我下班了，有事随时叫我。', applicable: QUIET }
  },
  reluctant: {
    low: { id: 'T_RELUCTANT_LOW', text: '好，那我们先写语文。数学放后面，还有二十分钟够不够？', applicable: INVITE },
    mid: { id: 'T_RELUCTANT_MID', text: '好，那我们先把语文写完。数学我帮你记在最后，到八点之前还有二十分钟，够不够？', applicable: INVITE },
    high: { id: 'T_RELUCTANT_HIGH', text: '可以，数学放最后。八点前二十分钟够你做完一页，要不要这么排？', applicable: INVITE }
  },
  pause_entertainment: {
    low: { id: 'T_ENT_LOW', text: '先玩一会儿吧。回来还剩{left}分钟，我记着。', applicable: OBSERVE_ONLY },
    mid: { id: 'T_ENT_MID', text: '先玩一会儿也行，回来的时候还剩{left}分钟，我记着。', applicable: OBSERVE_ONLY },
    high: { id: 'T_ENT_HIGH', text: '去放松吧，回来还剩{left}分钟，我不催。', applicable: OBSERVE_ONLY }
  }
};

/* -------------------------------- 五条规矩校验 ------------------------------- */
const CHECKS = {
  observe_first: {
    label: '先说自己看见的，再说想让他做的',
    test: (t) => /(看到|看见|你来啦|已经|还有|还剩|剩|停|这题|这道|这一页|今天|昨天|笔|眼睛|背|字|第|灯|房间|时间|写了|坐了|擦|提醒|纠正|手|累|看完|重做|这个|不确定|八点|分钟)/.test(t)
  },
  offer_choice: {
    label: '给选择，不给命令',
    test: (t) => /(要不要|好不好|好吗|够不够|还是|可以|我们|你定|你选|你排|自己调|记着|陪你|一起|行吗|行不|哪一件|哪一项|也行|就行|要么|有没有)/.test(t)
  },
  plain_words: {
    label: '说人话，不说术语',
    test: (t) => !SAFETY.jargonPatterns.some((re) => new RegExp(re.source, 'g').test(t))
  },
  admit_difficulty: {
    label: '先承认难，再提要求',
    test: (t) => /(有点|确实|其实|难|坏|绕|不容易|累|久|长|多|卡|三次|折磨|塌)/.test(t)
  },
  thing_not_person: {
    label: '只说事，不说人',
    test: (t) => !SAFETY.personBlamePatterns.some((re) => re.test(t))
  }
};

export function checkTone(text, applicable = ALL5) {
  const checks = TONE_RULES.filter((r) => applicable.includes(r.key)).map((r) => {
    const ok = CHECKS[r.key].test(text);
    return { key: r.key, label: r.label, pass: ok, note: ok ? '通过' : '未通过：这句话得重写' };
  });
  const violations = SAFETY.bannedPatterns.filter((b) => b.re.test(text)).map((b) => b.why);
  return {
    applicable,
    checks,
    violations,
    pass: checks.every((c) => c.pass) && violations.length === 0
  };
}

/** 学段适口性：低年级单句不超过十五字 */
export function checkGradeFit(text, band) {
  const sentences = text.split(/[。！？!?]/).map((s) => s.trim()).filter(Boolean);
  const longest = sentences.reduce((m, s) => Math.max(m, s.length), 0);
  const limit = band.sentenceMaxChars;
  return { ok: longest <= limit, longest, limit, sentences: sentences.length };
}

/** 安全校验：红线词直接拦截，超纲问题转家长 */
export function safetyScan(text, band) {
  const hit = SAFETY.bannedPatterns.find((b) => b.re.test(text));
  if (hit) {
    const fallback = build('silence', {}, band);
    return { blocked: true, why: hit.why, text: fallback.text, templateId: fallback.templateId };
  }
  const scopeHit = SAFETY.outOfScopeHints.find((w) => text.includes(w));
  if (scopeHit) {
    const t = build('out_of_scope', {}, band);
    return { blocked: false, outOfScope: true, why: `超出小学大纲：${scopeHit}`, text: t.text, templateId: t.templateId };
  }
  return { blocked: false };
}

function fill(text, params) {
  return text.replace(/\{(\w+)\}/g, (_, k) => (params[k] === undefined ? '' : String(params[k])));
}

export function build(intent, params = {}, bandOrGrade = BANDS.mid) {
  const band = typeof bandOrGrade === 'number' ? bandByGrade(bandOrGrade) : bandOrGrade;
  const group = TEMPLATES[intent];
  if (!group) throw new Error(`未知话术意图：${intent}`);
  const tpl = group[band.key] || group.mid || Object.values(group)[0];
  const text = fill(tpl.text, params);
  const tone = checkTone(text, tpl.applicable);
  const gradeFit = checkGradeFit(text, band);
  if (!tone.pass || !gradeFit.ok) {
    const safe = TEMPLATES.silence[band.key] || TEMPLATES.silence.mid;
    return {
      intent,
      templateId: 'T_SAFE_FALLBACK',
      text: safe.text,
      band: band.key,
      tone: checkTone(safe.text, safe.applicable),
      gradeFit: checkGradeFit(safe.text, band),
      rejected: { templateId: tpl.id, tone, gradeFit }
    };
  }
  return { intent, templateId: tpl.id, text, band: band.key, tone, gradeFit };
}

export const templateCatalog = () =>
  Object.entries(TEMPLATES).flatMap(([intent, byBand]) =>
    Object.entries(byBand).map(([band, t]) => ({
      intent, band, id: t.id, text: t.text, applicable: t.applicable
    }))
  );
