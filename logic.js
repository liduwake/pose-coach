// 动作分析逻辑：输入 MediaPipe 33 个关键点（归一化坐标），输出计次和纠错提示。
// 不依赖浏览器，可以在 Node 里测试。

export const LM = {
  nose: 0, lEar: 7, rEar: 8,
  lSh: 11, rSh: 12, lHip: 23, rHip: 24,
  lKnee: 25, rKnee: 26, lAnk: 27, rAnk: 28,
  lHeel: 29, rHeel: 30, lToe: 31, rToe: 32,
};

export const EXERCISES = {
  squat: { name: '深蹲' },
  rdl: { name: '罗马尼亚硬拉' },
  lunge: { name: '箭步蹲' },
};

// 提示文案（key 用于节流，同一提示几秒内不重复播报）
export const CUES = {
  notVisible: '请让全身进入画面',
  squatDepth: '再蹲深一点',
  squatChest: '胸口抬起来',
  kneeValgus: '膝盖向外推，别内扣',
  heelUp: '脚跟踩稳，别离地',
  rdlKnee: '膝盖微屈就好，臀部往后推',
  rdlBack: '背保持平直，头别低下去',
  rdlLockout: '站直，臀部夹紧',
  lungeTorso: '上身保持直立',
  lungeDepth: '再往下一点',
  lungeKneeIn: '前膝对准脚尖，别内扣',
};

const deg = (r) => (r * 180) / Math.PI;

function pt(lm, i, w, h) {
  const p = lm[i];
  return { x: p.x * w, y: p.y * h, v: p.visibility ?? 1 };
}

// 三点夹角 a-b-c，单位度
export function angle(a, b, c) {
  const v1x = a.x - b.x, v1y = a.y - b.y;
  const v2x = c.x - b.x, v2y = c.y - b.y;
  const d = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (!d) return 180;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / d));
  return deg(Math.acos(cos));
}

// 线段 top->bottom 偏离竖直方向的角度
function leanFromVertical(top, bottom) {
  return deg(Math.atan2(Math.abs(top.x - bottom.x), Math.abs(bottom.y - top.y)));
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.min(a.v, b.v) });

class Ema {
  constructor(alpha = 0.45) { this.a = alpha; this.v = null; }
  push(x) { this.v = this.v == null ? x : this.a * x + (1 - this.a) * this.v; return this.v; }
  reset() { this.v = null; }
}

// 取出常用的点，判断正面还是侧面，选可见度高的一侧
export function measure(lm, w, h) {
  const P = {};
  for (const [k, i] of Object.entries(LM)) P[k] = pt(lm, i, w, h);
  const leftVis = P.lSh.v + P.lHip.v + P.lKnee.v + P.lAnk.v;
  const rightVis = P.rSh.v + P.rHip.v + P.rKnee.v + P.rAnk.v;
  const s = leftVis >= rightVis ? 'l' : 'r';
  const side = {
    sh: P[s + 'Sh'], hip: P[s + 'Hip'], knee: P[s + 'Knee'], ank: P[s + 'Ank'],
    heel: P[s + 'Heel'], toe: P[s + 'Toe'], ear: P[s + 'Ear'],
  };
  const shMid = mid(P.lSh, P.rSh), hipMid = mid(P.lHip, P.rHip);
  const torsoLen = dist(shMid, hipMid) || 1;
  const shoulderW = Math.abs(P.lSh.x - P.rSh.x);
  const frontal = shoulderW / torsoLen > 0.45; // 肩宽占躯干比例大 → 正对镜头
  const legLen = dist(side.hip, side.knee) + dist(side.knee, side.ank) || 1;
  const visible = Math.max(leftVis, rightVis) / 4 > 0.55;
  return { P, side, shMid, hipMid, torsoLen, frontal, legLen, visible };
}

export function createAnalyzer(exercise) {
  const st = {
    phase: 'up', reps: 0, goodReps: 0, cur: null, log: [],
    heelBase: null, ema: { a: new Ema(), b: new Ema(), c: new Ema() },
  };

  function startRep() {
    st.cur = { min: 999, issues: new Set(), depthOk: false };
  }

  function finishRep(extraIssues = []) {
    const r = st.cur;
    extraIssues.forEach((x) => r.issues.add(x));
    st.reps += 1;
    const issues = [...r.issues];
    if (issues.length === 0) st.goodReps += 1;
    const rec = { n: st.reps, min: Math.round(r.min), issues };
    st.log.push(rec);
    st.cur = null;
    return rec;
  }

  // 返回 { reps, phase, live: [cueKey], repDone: rec|null, metrics, view }
  function update(lm, w, h) {
    const m = measure(lm, w, h);
    const out = { reps: st.reps, phase: st.phase, live: [], repDone: null, metrics: {}, view: m.frontal ? '正面' : '侧面' };
    if (!m.visible) { out.live.push('notVisible'); return out; }
    const fn = { squat: squat, rdl: rdl, lunge: lunge }[exercise];
    fn(m, out);
    out.reps = st.reps; out.phase = st.phase;
    return out;
  }

  // ---------- 深蹲 ----------
  function squat(m, out) {
    const { side: s, P, legLen } = m;
    const knee = st.ema.a.push(angle(s.hip, s.knee, s.ank));
    const lean = st.ema.b.push(leanFromVertical(s.sh, s.hip));
    out.metrics = { 膝角: Math.round(knee), 躯干前倾: Math.round(lean) };

    if (st.phase === 'up' && knee > 160) {
      // 站立时记录脚跟基准高度
      st.heelBase = st.heelBase == null ? s.heel.y : 0.8 * st.heelBase + 0.2 * s.heel.y;
    }
    if (st.phase === 'up' && knee < 140) { st.phase = 'down'; startRep(); }

    if (st.phase === 'down') {
      const r = st.cur;
      r.min = Math.min(r.min, knee);
      // 深度：髋部低于或接近膝盖高度
      const hipY = m.frontal ? m.hipMid.y : s.hip.y;
      const kneeY = m.frontal ? (P.lKnee.y + P.rKnee.y) / 2 : s.knee.y;
      if (hipY >= kneeY - 0.06 * legLen || knee < 95) r.depthOk = true;

      if (!m.frontal && lean > 55 && knee < 130) { r.issues.add('squatChest'); out.live.push('squatChest'); }
      if (m.frontal && knee < 150) {
        const kneeW = Math.abs(P.lKnee.x - P.rKnee.x);
        const ankW = Math.abs(P.lAnk.x - P.rAnk.x) || 1;
        if (kneeW / ankW < 0.8) { r.issues.add('kneeValgus'); out.live.push('kneeValgus'); }
      }
      if (!m.frontal && st.heelBase != null && s.heel.y < st.heelBase - 0.05 * legLen) {
        r.issues.add('heelUp'); out.live.push('heelUp');
      }

      if (knee > 160) {
        st.phase = 'up';
        out.repDone = finishRep(r.depthOk ? [] : ['squatDepth']);
      }
    }
  }

  // ---------- 罗马尼亚硬拉 ----------
  function rdl(m, out) {
    const { side: s } = m;
    const hip = st.ema.a.push(angle(s.sh, s.hip, s.knee));
    const knee = st.ema.b.push(angle(s.hip, s.knee, s.ank));
    const back = st.ema.c.push(angle(s.ear, s.sh, s.hip));
    out.metrics = { 髋角: Math.round(hip), 膝角: Math.round(knee), 头背角: Math.round(back) };

    if (st.phase === 'up' && hip < 145) { st.phase = 'down'; startRep(); st.cur.maxTop = 0; }
    if (st.phase === 'down') {
      const r = st.cur;
      r.min = Math.min(r.min, hip);
      if (hip < 120) r.depthOk = true;
      if (knee < 130 && hip < 140) { r.issues.add('rdlKnee'); out.live.push('rdlKnee'); }
      // 2D 只能近似：耳-肩-髋夹角明显变小，说明头和上背往下塌
      if (!m.frontal && back < 140 && hip < 140) { r.issues.add('rdlBack'); out.live.push('rdlBack'); }
      if (hip > 160) {
        st.phase = 'up';
        out.repDone = finishRep();
      }
    }
  }

  // ---------- 箭步蹲 ----------
  function lunge(m, out) {
    const { P, legLen } = m;
    const kl = angle(P.lHip, P.lKnee, P.lAnk);
    const kr = angle(P.rHip, P.rKnee, P.rAnk);
    const knee = st.ema.a.push(Math.min(kl, kr));
    const lean = st.ema.b.push(leanFromVertical(m.shMid, m.hipMid));
    out.metrics = { 前膝角: Math.round(knee), 上身前倾: Math.round(lean) };

    if (st.phase === 'up' && knee < 140) { st.phase = 'down'; startRep(); }
    if (st.phase === 'down') {
      const r = st.cur;
      r.min = Math.min(r.min, knee);
      if (knee < 105) r.depthOk = true;
      if (lean > 25 && knee < 125) { r.issues.add('lungeTorso'); out.live.push('lungeTorso'); }
      if (m.frontal) {
        // 弯曲更多的那条腿是前腿：膝盖不应比脚踝更靠近身体中线
        const front = kl < kr ? ['lKnee', 'lAnk'] : ['rKnee', 'rAnk'];
        const cx = m.hipMid.x;
        const inward = Math.abs(P[front[1]].x - cx) - Math.abs(P[front[0]].x - cx);
        if (knee < 130 && inward > 0.12 * legLen) { r.issues.add('lungeKneeIn'); out.live.push('lungeKneeIn'); }
      }
      if (knee > 155) {
        st.phase = 'up';
        out.repDone = finishRep(r.depthOk ? [] : ['lungeDepth']);
      }
    }
  }

  function reset() {
    st.phase = 'up'; st.reps = 0; st.goodReps = 0; st.cur = null; st.log = []; st.heelBase = null;
    Object.values(st.ema).forEach((e) => e.reset());
  }

  function summary() {
    const counts = {};
    st.log.forEach((r) => r.issues.forEach((k) => { counts[k] = (counts[k] || 0) + 1; }));
    return { exercise, reps: st.reps, goodReps: st.goodReps, issues: counts, log: st.log.slice() };
  }

  return { update, reset, summary };
}
