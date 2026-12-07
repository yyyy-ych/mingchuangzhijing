import { all, get } from '../db/index.js';
import {
  DATA_LEVELS, ENDS, FEATURE_FLAGS, LINKS, MODULES, REDLINES,
  STATE_MACHINES, SWITCH_WHITELIST, ZONE_POLICY
} from '../config/domain.js';
import { getState } from '../engines/zone.js';
import { dataLevelOverview, emitLink, linkEvents, redlineSelfCheck, checkTextRedlines } from '../engines/compliance.js';
import { BANDS } from '../config/domain.js';

const SCENARIOS = [
  {
    key: 'grade1', name: '一年级的一个晚上',
    points: [
      { time: '17:00', E0: '待机，无任务卡', E1: '拍照录作业，30 秒拆成 3 张 ≤10 分钟卡', E2: '无动作', E3: '接 L02，图像即丢弃只留文字', E4: 'L0 入口丢弃，只留 L1 条目' },
      { time: '18:00', E0: '灯渐亮→纸感屏→小满打招呼→说今天的事', E1: '收到设备待学习状态', E2: '在线数 +1', E3: '同步区状态，无过程指标', E4: '采集灯亮，与采集一致' },
      { time: '18:20', E0: '完成一张，灯格 +1，孩子数灯', E1: '今日概览完成 1 项', E2: '无动作', E3: '币账本 +1，日终汇总', E4: '只上传完成状态' },
      { time: '19:00', E0: '收尾问一句亲子对话', E1: '收到完成通知', E2: '无动作', E3: '生成日终结论', E4: '不做情感陪伴' }
    ]
  },
  {
    key: 'grade3', name: '三年级的一个晚上',
    points: [
      { time: '19:00', E0: '四路确认进学习区', E1: '三色轴绿段开始', E2: '无动作', E3: 'L04 接区状态', E4: '相机/麦克风开，可落 L1' },
      { time: '19:06', E0: '一级提醒：屏角小灯+一句话', E1: '无实时推送', E2: '无动作', E3: '只记 L1 布尔', E4: '孩子不见术语' },
      { time: '19:16', E0: '第 3 次未纠正，停止提醒转休息邀请', E1: '建议关注休息', E2: '无动作', E3: '休息计数 +1', E4: '不叠加不越级' },
      { time: '19:30', E0: '一级问回课本，二级换数字同类题', E1: '无动作', E2: '无动作', E3: '模板编号可审计', E4: '安全校验全部通过' },
      { time: '19:38', E0: '烦躁停 90 秒看窗外', E1: '只收到“休息了一会儿”', E2: '无动作', E3: '无语调上传', E4: '不录不传音频' }
    ]
  },
  {
    key: 'grade6', name: '六年级的一个晚上',
    points: [
      { time: '19:00', E0: '孩子全权排三科整块任务', E1: '只显示总量和截止', E2: '无动作', E3: '合并不覆盖', E4: '顺序归孩子，总量归家长' },
      { time: '19:40', E0: '走神只记录不打断', E1: '无通知', E2: '无动作', E3: '专注曲线记离座片段', E4: '孩子端只看到曲线' },
      { time: '20:30', E0: '一句复盘，不追问', E1: '周报三条结论', E2: '无动作', E3: '错题挂知识点树', E4: '亲子对话提示' },
      { time: '20:35', E0: '隐私键：闸门全合，零记录', E1: '深灰色块，不可回看', E2: '完全不可见', E3: '只记时长', E4: '0ms 生效，无次数无授权' }
    ]
  }
];

async function currentStates() {
  const child = await get("SELECT id, name FROM users WHERE role = 'child' ORDER BY id LIMIT 1");
  const zone = child ? await getState(child.id) : null;
  const device = await get('SELECT id, active_state, status, firmware, app_version FROM devices ORDER BY id LIMIT 1');
  const objection = await get('SELECT id, status FROM objections ORDER BY created_at DESC LIMIT 1');
  return {
    zone: zone ? { zone: zone.zone, mode: zone.mode, care: zone.care, graceSeconds: zone.graceSeconds, gates: zone.gates } : null,
    device: device ? {
      id: device.id,
      state: device.active_state === 'active' ? 'bound_standby' : device.active_state,
      firmware: device.firmware,
      online: device.status === 'online',
      appVersion: device.app_version
    } : null,
    negotiation: objection ? { state: objection.status, id: objection.id } : { state: 'pending' }
  };
}

export function registerSpec(router) {
  router.get('/api/spec/overview', () => ({
    ends: ENDS,
    modules: MODULES,
    zonePolicy: ZONE_POLICY,
    bands: Object.values(BANDS),
    featureFlags: FEATURE_FLAGS,
    switchWhitelist: SWITCH_WHITELIST,
    counts: {
      ends: ENDS.length,
      links: LINKS.length,
      stateMachines: STATE_MACHINES.length,
      redlines: REDLINES.length,
      dataLevels: DATA_LEVELS.length
    }
  }));

  router.get('/api/spec/links', async (ctx) => ({
    links: LINKS,
    events: await linkEvents(ctx.query.limit || 40),
    note: '所有链路只承载 L1/L2；L0 在 E0 内降维后立即释放'
  }));

  router.post('/api/spec/links/emit', async (ctx) => {
    const b = ctx.body || {};
    const key = await emitLink({
      linkId: b.linkId,
      from: b.from,
      to: b.to,
      event: b.event,
      payload: b.payload || {},
      level: b.level || 'L1',
      idempotencyKey: b.idempotencyKey
    });
    return { ok: true, idempotencyKey: key };
  });

  router.get('/api/spec/state-machines', async () => ({
    machines: STATE_MACHINES,
    current: await currentStates()
  }));

  router.get('/api/spec/data-levels', async () => ({
    levels: await dataLevelOverview(),
    rule: 'L0 永不出设备；私人区不落盘不上传；E2 只见 L2'
  }));

  router.get('/api/spec/redlines', async () => {
    const redlines = await redlineSelfCheck();
    return {
      redlines,
      passed: redlines.filter((r) => r.ok).length,
      total: REDLINES.length
    };
  });

  router.post('/api/spec/redlines/check', (ctx) => {
    const band = BANDS[ctx.body?.band] || BANDS.mid;
    return checkTextRedlines(ctx.body?.text, band);
  });

  router.get('/api/spec/scenarios', () => ({ scenarios: SCENARIOS }));

  router.get('/api/spec/phase-slice', () => ({
    flags: FEATURE_FLAGS,
    note: '一期缺机械臂/电子纸时，用灯光、动效、语音替代，体验不断'
  }));
}
