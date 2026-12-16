// 平衡模拟器：用简化模型跑一局，看多久清空仓库、什么时候买了什么。
// 用法：npm run sim            （默认"认真玩"：每秒约 0.8 次拖拽）
//       npm run sim -- idle    （"半挂机"：15 分钟后基本不动手）
// 模型是近似的：料堆里每种颜色平均分布，抓取数量按密度估算。

import {
    COMBO_MAX_STEPS,
    GOLD_CHANCE,
    GOLD_MULT,
    TOTAL_UNITS,
    UPGRADES,
    UPGRADE_IDS,
    buy,
    comboMult,
    costOf,
    currentStormCost,
    fmt,
    fmtTime,
    getStats,
    isMaxed,
    newState,
    stormChargeOf,
    type UpgradeId,
} from '../src/core/economy.ts';

declare const process: { argv: string[] };

const mode = process.argv[2] ?? 'active';
const PILE_AREA = 840 * 360; // 与 GameScene 的料堆区域一致
const DT = 0.1;
const LIMIT = 4 * 3600;

const s = newState();
let pile = 0; // 料堆上的物件数
let pileUnits = 0;
let blowerTimer = 0;
let t = 0;
const goldAvg = 1 + GOLD_CHANCE * (GOLD_MULT - 1);
const buys: string[] = [];
const milestones = [0.01, 0.1, 0.25, 0.5, 0.75, 0.9, 1];
let nextMs = 0;
let storms = 0;
let lastReport = 0;
const bySource = { hand: 0, magnet: 0, blower: 0, storm: 0 };

function dragsPerSec(): number {
    if (mode === 'idle') return t < 15 * 60 ? 0.8 : 0.05;
    return 0.8;
}

function take(n: number, source: keyof typeof bySource, extra = 1): number {
    n = Math.min(n, pile);
    if (n <= 0) return 0;
    const st = getStats(s.levels);
    const avgUnits = pileUnits / pile;
    const units = avgUnits * n;
    const gain = units * st.valueMult * goldAvg * extra * (source === 'storm' ? st.stormBonus : 1);
    s.money += gain;
    s.earned += gain;
    s.sortedUnits += units;
    s.sortedItems += n;
    pile -= n;
    pileUnits -= units;
    s.stormCharge += n * stormChargeOf(source);
    bySource[source] += units;
    return n;
}

let dragAcc = 0;
while (t < LIMIT && s.sortedUnits < TOTAL_UNITS - 0.5) {
    const st = getStats(s.levels);

    // 卸货
    const room = Math.max(0, st.pileCap - pile);
    const unitsLeft = TOTAL_UNITS - s.sortedUnits - pileUnits;
    const add = Math.min(room, st.unloadRate * DT, unitsLeft / st.packSize);
    if (add > 0) {
        pile += add;
        pileUnits += Math.min(add * st.packSize, unitsLeft);
    }

    // 手动拖拽
    dragAcc += dragsPerSec() * DT;
    while (dragAcc >= 1) {
        dragAcc -= 1;
        const perColor = pile / st.colors;
        const group = 1 + Math.floor((perColor * Math.PI * st.grabRadius ** 2) / PILE_AREA);
        take(Math.min(group, perColor), 'hand', comboMult(COMBO_MAX_STEPS / 2));
    }

    // 吸盘
    if (st.magnets > 0) take((st.magnets * st.magnetCap * DT) / st.magnetCycle, 'magnet');

    // 鼓风机
    if (st.blowerOn) {
        blowerTimer += DT;
        if (blowerTimer >= st.blowerInterval) {
            blowerTimer = 0;
            take(Math.min(st.blowerBatch, (pile / st.colors) * 1.2), 'blower');
        }
    }

    // 风暴：一满就放
    if (s.stormCharge >= currentStormCost(s, st) && pile > st.pileCap * 0.3) {
        s.stormCharge = 0;
        s.stormsUsed++;
        storms++;
        take(pile, 'storm');
        // 风暴后卡车紧急补货：料堆瞬间补满
        const left = TOTAL_UNITS - s.sortedUnits - pileUnits;
        const refill = Math.min(st.pileCap - pile, left / st.packSize);
        pile += refill;
        pileUnits += Math.min(refill * st.packSize, left);
    }

    // 贪心购买：总买当前最便宜的
    for (;;) {
        let best: UpgradeId | null = null;
        let bestCost = Infinity;
        for (const id of UPGRADE_IDS) {
            if (isMaxed(s, id) || !UPGRADES[id].visible(s)) continue;
            const c = costOf(id, s.levels[id]);
            if (c < bestCost) {
                bestCost = c;
                best = id;
            }
        }
        if (!best || !buy(s, best)) break;
        buys.push(`${fmtTime(t).padStart(6)}  ${UPGRADES[best].name} Lv${s.levels[best]}  ($${fmt(bestCost)})`);
    }

    const p = s.sortedUnits / TOTAL_UNITS;
    while (nextMs < milestones.length && p >= milestones[nextMs] - 1e-9) {
        console.log(`[${(milestones[nextMs] * 100).toFixed(0).padStart(3)}%] ${fmtTime(t)}`);
        nextMs++;
    }
    if (t - lastReport >= 300) {
        lastReport = t;
        const lv = UPGRADE_IDS.map((id) => `${id}${s.levels[id]}`).join(' ');
        console.log(`  t=${fmtTime(t)} 已分拣 ${fmt(s.sortedUnits)}  钱 $${fmt(s.money)}  ${lv}`);
    }
    t += DT;
}

console.log(`\n模式: ${mode}   通关: ${s.sortedUnits >= TOTAL_UNITS - 0.5 ? fmtTime(t) : '未通关'}   风暴 ${storms} 次`);
const tot = Object.values(bySource).reduce((a, b) => a + b, 0);
console.log(
    '产出来源: ' +
        Object.entries(bySource)
            .map(([k, v]) => `${k} ${((v / tot) * 100).toFixed(0)}%`)
            .join('  '),
);
if (process.argv.includes('--buys')) console.log('\n购买记录:\n' + buys.join('\n'));
