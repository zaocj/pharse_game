// 数值核心：纯逻辑，不依赖 Phaser。游戏场景和 scripts/sim.ts 共用这一份。
// 改数值只改这里，然后 `npm run sim` 看通关时长。

export const TOTAL_UNITS = 1_000_000;

export interface ColorDef {
    key: string;
    name: string;
    hex: number;
}

export const COLORS: ColorDef[] = [
    { key: 'red', name: '番茄红', hex: 0xe8483b },
    { key: 'blue', name: '海盐蓝', hex: 0x2f7de1 },
    { key: 'yellow', name: '柠檬黄', hex: 0xf5c518 },
    { key: 'green', name: '薄荷绿', hex: 0x2fb67c },
    { key: 'purple', name: '葡萄紫', hex: 0x8e5bd8 },
    { key: 'orange', name: '橘子橙', hex: 0xf28c28 },
];

/** 金色星星：任何箱子都收，价值 ×GOLD_MULT */
export const GOLD_CHANCE = 1 / 80;
export const GOLD_MULT = 15;

/** 手动连击：2 秒内连续分拣成功算连击，每次 +5%，最多 ×2 */
export const COMBO_WINDOW = 2;
export const COMBO_STEP = 0.05;
export const COMBO_MAX_STEPS = 20;

export type UpgradeId =
    | 'truck'
    | 'grab'
    | 'pack'
    | 'zone'
    | 'magnet'
    | 'mspeed'
    | 'mcap'
    | 'blower'
    | 'storm';

export const UPGRADE_IDS: UpgradeId[] = ['truck', 'grab', 'magnet', 'pack', 'mspeed', 'zone', 'blower', 'mcap', 'storm'];

export type Levels = Record<UpgradeId, number>;

export interface GameState {
    version: 1;
    money: number;
    earned: number;
    sortedUnits: number;
    sortedItems: number;
    levels: Levels;
    stormCharge: number;
    stormsUsed: number;
    maxCombo: number;
    playTime: number;
    finished: boolean;
}

export function newState(): GameState {
    const levels = {} as Levels;
    for (const id of UPGRADE_IDS) levels[id] = 0;
    return {
        version: 1,
        money: 0,
        earned: 0,
        sortedUnits: 0,
        sortedItems: 0,
        levels,
        stormCharge: 0,
        stormsUsed: 0,
        maxCombo: 0,
        playTime: 0,
        finished: false,
    };
}

// ---------- 由等级推导出的全部参数 ----------

const PACK_TABLE = [1,  2,  3,  4,  6,  8,  11,  15,  20,  25,  30];
const GRAB_TABLE = [26, 44, 62, 82, 104, 130];
/** 前几次风暴阈值循序渐进，让玩家开局 20 秒内就能爽一次 */
const STORM_RAMP = [30, 75, 150];

export interface Stats {
    colors: number;
    valueMult: number;
    unloadRate: number; // 件/秒 落到料堆上
    pileCap: number; // 料堆上最多同时多少件
    packSize: number; // 每个物件代表多少"件"
    grabRadius: number; // 拖拽时把半径内同色的一起抓起来
    magnets: number;
    magnetCycle: number; // 一趟来回的秒数
    magnetCap: number; // 一次吸几个
    blowerOn: boolean;
    blowerInterval: number;
    blowerBatch: number;
    stormCost: number; // 充满风暴需要分拣多少个物件
    stormBonus: number; // 风暴期间收入倍率
}

export function getStats(lv: Levels): Stats {
    return {
        colors: 3 + lv.zone,
        valueMult: Math.pow(1.8, lv.zone),
        unloadRate: 1.2 * Math.pow(1.38, lv.truck),
        pileCap: Math.min(700, 80 + 40 * lv.truck),
        packSize: PACK_TABLE[lv.pack],
        grabRadius: GRAB_TABLE[lv.grab],
        magnets: lv.magnet,
        magnetCycle: 2.2 * Math.pow(0.88, lv.mspeed),
        magnetCap: 1 + lv.mcap,
        blowerOn: lv.blower > 0,
        blowerInterval: 10 * Math.pow(0.85, Math.max(0, lv.blower - 1)),
        blowerBatch: 6 + 5 * Math.max(0, lv.blower - 1),
        stormCost: Math.round(300 * Math.pow(0.92, lv.storm)),
        stormBonus: 1.5 + 0.25 * lv.storm,
    };
}

// ---------- 升级定义 ----------

export interface UpgradeDef {
    id: UpgradeId;
    name: string;
    max: number;
    baseCost: number;
    growth: number;
    /** 什么时候出现在商店里 */
    visible: (s: GameState) => boolean;
    /** 当前效果 → 下一级效果，给商店显示 */
    effect: (lv: Levels) => string;
}

const f1 = (n: number) => (Math.round(n * 10) / 10).toString();

/** 在 lv 的基础上把某项 +1，用来预览下一级 */
function bump(lv: Levels, id: UpgradeId): Levels {
    return { ...lv, [id]: lv[id] + 1 };
}

function arrow(lv: Levels, id: UpgradeId, max: number, show: (st: Stats) => string): string {
    const now = show(getStats(lv));
    if (lv[id] >= max) return now;
    return `${now} → ${show(getStats(bump(lv, id)))}`;
}

export const UPGRADES: Record<UpgradeId, UpgradeDef> = {
    truck: {
        id: 'truck',
        name: '卸货卡车',
        max: 14,
        baseCost: 10,
        growth: 2.8,
        visible: () => true,
        effect: (lv) => arrow(lv, 'truck', 14, (s) => `${f1(s.unloadRate)} 件/秒，堆 ${s.pileCap}`),
    },
    grab: {
        id: 'grab',
        name: '磁力刷头',
        max: 5,
        baseCost: 25,
        growth: 4.5,
        visible: () => true,
        effect: (lv) => arrow(lv, 'grab', 5, (s) => `划扫半径 ${s.grabRadius}`),
    },
    magnet: {
        id: 'magnet',
        name: '磁力吸盘',
        max: 10,
        baseCost: 25,
        growth: 2.8,
        visible: (s) => s.earned >= 10,
        effect: (lv) => arrow(lv, 'magnet', 10, (s) => `${s.magnets} 台`),
    },
    pack: {
        id: 'pack',
        name: '打包机',
        max: PACK_TABLE.length - 1,
        baseCost: 80,
        growth: 4.4,
        visible: (s) => s.earned >= 40,
        effect: (lv) => arrow(lv, 'pack', PACK_TABLE.length - 1, (s) => `每个 = ${s.packSize} 件`),
    },
    mspeed: {
        id: 'mspeed',
        name: '吸盘提速',
        max: 10,
        baseCost: 150,
        growth: 3.0,
        visible: (s) => s.levels.magnet >= 1,
        effect: (lv) => arrow(lv, 'mspeed', 10, (s) => `${f1(s.magnetCycle)} 秒/趟`),
    },
    zone: {
        id: 'zone',
        name: '开新货区',
        max: 3,
        baseCost: 300,
        growth: 35,
        visible: (s) => s.earned >= 100,
        effect: (lv) =>
            lv.zone >= 3
                ? `${3 + lv.zone} 色，收入 ×${f1(getStats(lv).valueMult)}`
                : `+${COLORS[3 + lv.zone].name}，收入 ×${f1(getStats(lv).valueMult)} → ×${f1(getStats(bump(lv, 'zone')).valueMult)}`,
    },
    blower: {
        id: 'blower',
        name: '分色鼓风机',
        max: 10,
        baseCost: 800,
        growth: 3.1,
        visible: (s) => s.earned >= 300,
        effect: (lv) =>
            lv.blower === 0
                ? '定时把最多的那种颜色一口气吹进箱'
                : arrow(lv, 'blower', 10, (s) => `每 ${f1(s.blowerInterval)} 秒吹 ${s.blowerBatch} 个`),
    },
    mcap: {
        id: 'mcap',
        name: '强力磁铁',
        max: 3,
        baseCost: 2000,
        growth: 9,
        visible: (s) => s.levels.magnet >= 3,
        effect: (lv) => arrow(lv, 'mcap', 3, (s) => `一次吸 ${s.magnetCap} 个`),
    },
    storm: {
        id: 'storm',
        name: '风暴充能',
        max: 8,
        baseCost: 500,
        growth: 3.4,
        visible: (s) => s.stormsUsed >= 1 || s.earned >= 250,
        effect: (lv) => arrow(lv, 'storm', 8, (s) => `充能 ${s.stormCost}，收入 ×${f1(s.stormBonus)}`),
    },
};

export function costOf(id: UpgradeId, level: number): number {
    const u = UPGRADES[id];
    return Math.ceil(u.baseCost * Math.pow(u.growth, level));
}

export function isMaxed(s: GameState, id: UpgradeId): boolean {
    return s.levels[id] >= UPGRADES[id].max;
}

export function canBuy(s: GameState, id: UpgradeId): boolean {
    return !isMaxed(s, id) && UPGRADES[id].visible(s) && s.money >= costOf(id, s.levels[id]);
}

export function buy(s: GameState, id: UpgradeId): boolean {
    if (!canBuy(s, id)) return false;
    s.money -= costOf(id, s.levels[id]);
    s.levels[id] += 1;
    return true;
}

// ---------- 分拣结算 ----------

export type SortSource = 'hand' | 'magnet' | 'blower' | 'storm';

export function comboMult(combo: number): number {
    return 1 + Math.min(combo, COMBO_MAX_STEPS) * COMBO_STEP;
}

/** 分拣一个物件：返回入账金额，并更新状态 */
export function settleItem(
    s: GameState,
    st: Stats,
    units: number,
    gold: boolean,
    source: SortSource,
    combo = 0,
): number {
    let mult = st.valueMult * (gold ? GOLD_MULT : 1);
    if (source === 'hand') mult *= comboMult(combo);
    if (source === 'storm') mult *= st.stormBonus;
    const gain = units * mult;
    s.money += gain;
    s.earned += gain;
    s.sortedUnits += units;
    s.sortedItems += 1;
    if (source !== 'storm') s.stormCharge = Math.min(currentStormCost(s, st), s.stormCharge + stormChargeOf(source));
    return gain;
}

/** 当前这一次风暴所需的充能值（前 3 次递增：30 → 75 → 150 → 标准上限） */
export function currentStormCost(s: GameState, st: Stats = getStats(s.levels)): number {
    if (s.stormsUsed < STORM_RAMP.length) {
        return Math.min(st.stormCost, STORM_RAMP[s.stormsUsed]);
    }
    return st.stormCost;
}

/** 风暴主要靠亲手分拣充能：手动 +1，机器 +0.05 */
export function stormChargeOf(source: SortSource): number {
    return source === 'hand' ? 1 : source === 'storm' ? 0 : AUTO_STORM_CHARGE;
}
export const AUTO_STORM_CHARGE = 0.05;

export function remainingUnits(s: GameState): number {
    return Math.max(0, TOTAL_UNITS - s.sortedUnits);
}

// ---------- 存档 ----------

const SAVE_KEY = 'sort-a-million-save-v1';

export function saveGame(s: GameState): void {
    try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(s));
    } catch {
        /* 无痕模式等情况下存不了，忽略 */
    }
}

export function loadGame(): GameState | null {
    try {
        const raw = localStorage.getItem(SAVE_KEY);
        if (!raw) return null;
        const data = JSON.parse(raw) as Partial<GameState>;
        if (data.version !== 1) return null;
        const base = newState();
        return { ...base, ...data, levels: { ...base.levels, ...(data.levels ?? {}) } };
    } catch {
        return null;
    }
}

export function clearSave(): void {
    try {
        localStorage.removeItem(SAVE_KEY);
    } catch {
        /* 忽略 */
    }
}

// ---------- 数字格式 ----------

export function fmt(n: number): string {
    if (n < 1000) return n < 10 && n % 1 !== 0 ? n.toFixed(1) : Math.floor(n).toString();
    const units = ['K', 'M', 'B', 'T'];
    let u = -1;
    let v = n;
    while (v >= 1000 && u < units.length - 1) {
        v /= 1000;
        u++;
    }
    return (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + units[u];
}

export function fmtTime(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
}
