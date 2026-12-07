import { all, get } from '../db/index.js';
import { BANDS, MODULES, NEGOTIABLE, OBJECTION_REASONS, SIGNALS, TONE_RULES, ZONE_POLICY } from '../config/domain.js';
import { checkGradeFit, checkTone, safetyScan, templateCatalog } from '../engines/tone.js';
import { zoneMatrix } from '../engines/zone.js';
import { POSTURE_STANDARD } from '../engines/focus.js';
import { NEGOTIATION_POLICY } from '../config/domain.js';
import { llmStatus } from '../engines/llm.js';

const CONTENT_GUIDE = [
  { title: '答案不出小学大纲', body: '超出范围统一转给家长，小满会说“这个我也不太确定”。' },
  { title: '敏感内容白名单', body: '价值观、历史、安全类内容走白名单审校。' },
  { title: '对话安全校验', body: '角色对话过敏感词与情绪安全校验，不允许贬低、威胁或诱导性表达。' }
];

export function registerMeta(router) {
  router.get('/api/meta/bootstrap', async () => ({
    product: {
      name: '明窗·智学舱',
      tagline: '一张桌子，一个伴',
      line: '孩子愿意坐下来，是因为有人陪，不是因为有人管。',
      role: '小满取自节气：麦粒渐满，尚未全满。不用考满分，小满就好。'
    },
    bands: Object.values(BANDS),
    modules: MODULES,
    zones: zoneMatrix(),
    zonePolicy: ZONE_POLICY,
    signals: SIGNALS,
    negotiable: NEGOTIABLE,
    negotiationPolicy: NEGOTIATION_POLICY,
    objectionReasons: Object.values(OBJECTION_REASONS),
    toneRules: TONE_RULES,
    postureStandard: POSTURE_STANDARD,
    contentGuide: CONTENT_GUIDE,
    llm: llmStatus(),
    demoAccounts: await all('SELECT username, name, role, grade FROM users ORDER BY role')
  }));

  router.get('/api/meta/llm', () => llmStatus());

  router.get('/api/meta/tone-templates', () => ({
    rules: TONE_RULES,
    templates: templateCatalog()
  }));

  /** 话术验收台：任意一句话，五条规矩逐条检查 */
  router.post('/api/meta/tone-check', (ctx) => {
    const text = String(ctx.body.text || '').trim();
    const band = BANDS[ctx.body.band] || BANDS.mid;
    const tone = checkTone(text);
    const fit = checkGradeFit(text, band);
    const safety = safetyScan(text, band);
    return {
      text,
      band: band.key,
      tone,
      gradeFit: fit,
      safety,
      verdict: tone.pass && fit.ok ? '合格' : '不合格，得重写',
      suggestions: [
        ...tone.checks.filter((c) => !c.pass).map((c) => `补上：${c.label}`),
        ...(fit.ok ? [] : [`低年级单句不超过 ${fit.limit} 字，当前最长 ${fit.longest} 字`]),
        ...tone.violations.map((v) => `触碰红线：${v}`)
      ]
    };
  });

  router.get('/api/meta/health', async () => ({
    ok: true,
    families: Number((await get('SELECT COUNT(*) AS n FROM families'))?.n || 0),
    children: Number((await get('SELECT COUNT(*) AS n FROM users WHERE role = ?', 'child'))?.n || 0),
    devices: Number((await get('SELECT COUNT(*) AS n FROM devices'))?.n || 0),
    knowledgePoints: Number((await get('SELECT COUNT(*) AS n FROM knowledge_points'))?.n || 0),
    time: new Date().toISOString()
  }));
}
