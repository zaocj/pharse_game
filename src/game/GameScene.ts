// 主场景：料堆、拖拽分拣、分拣箱、磁力吸盘、鼓风机、整理风暴。
// 数值全部来自 session.stats（由 core/economy.ts 推导），这里只管表现和交互。
import Phaser from 'phaser';
import { COLORS, COMBO_WINDOW, GOLD_CHANCE, TOTAL_UNITS, comboMult, fmt, settleItem, type SortSource } from '../core/economy.ts';
import { session } from '../session.ts';
import { sfx, unlockAudio } from './sfx.ts';
import { SHAPES, makeTextures } from './textures.ts';

export const W = 960;
export const H = 680;
/** 料堆区域（和 scripts/sim.ts 的 PILE_AREA 一致） */
export const PILE = { x: 60, y: 70, w: 840, h: 360 };
const RAIL_Y = 462;
const BIN_TOP = 492;
const BIN_H = 172;
const BIN_MARGIN = 36;
const BIN_GAP = 14;
const BIN_FILL = 40; // 装满多少个打一箱
const FONT = '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';

type ItemState = 'falling' | 'pile' | 'held' | 'reserved' | 'flying';

interface Item {
    img: Phaser.GameObjects.Image;
    color: number; // -1 = 金星
    gold: boolean;
    units: number;
    state: ItemState;
    ox: number; // 被拿起前的位置
    oy: number;
    dx: number; // 拖拽时相对指针的偏移
    dy: number;
}

interface Bin {
    color: number;
    x: number;
    w: number;
    g: Phaser.GameObjects.Graphics;
    label: Phaser.GameObjects.Text;
    count: Phaser.GameObjects.Text;
    dirty: boolean;
}

interface Magnet {
    img: Phaser.GameObjects.Image;
    busy: boolean;
    load: Item[];
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export class GameScene extends Phaser.Scene {
    private items: Item[] = [];
    private unitsInPlay = 0;
    private spawnAcc = 0;
    private bins: Bin[] = [];
    private binFill: number[] = [];
    private binSorted: number[] = [];
    private binPending: number[] = [];
    private popTimer = 0;
    private magnets: Magnet[] = [];
    private held: Item[] = [];
    private holdColor = 0;
    private holdRing!: Phaser.GameObjects.Graphics;
    private hoverG!: Phaser.GameObjects.Graphics;
    private combo = 0;
    private lastHand = -99;
    private blowerT = 0;
    private fan!: Phaser.GameObjects.Image;
    private hint?: Phaser.GameObjects.Text;
    private saveT = 0;
    private finishing = false;

    constructor() {
        super('game');
    }

    create(): void {
        this.items = [];
        this.unitsInPlay = 0;
        this.spawnAcc = 0;
        this.bins = [];
        this.magnets = [];
        this.held = [];
        this.combo = 0;
        this.blowerT = 0;
        this.finishing = false;
        this.binFill = COLORS.map(() => 0);
        this.binSorted = COLORS.map(() => 0);
        this.binPending = COLORS.map(() => 0);

        makeTextures(this);
        this.drawFloor();
        this.layoutBins();

        this.fan = this.add.image(PILE.x - 6, PILE.y + 6, 'fan').setDepth(40).setScale(0.8);
        this.fan.setVisible(session.stats.blowerOn);

        this.hoverG = this.add.graphics().setDepth(45);
        this.holdRing = this.add.graphics().setDepth(55);
        this.syncMagnets();

        if (session.state.sortedItems < 3) {
            this.hint = this.add
                .text(W / 2, PILE.y + PILE.h / 2, '把物件拖进下面同色的箱子', {
                    fontFamily: FONT,
                    fontSize: '26px',
                    fontStyle: 'bold',
                    color: '#33363e',
                    backgroundColor: '#ffd23f',
                    padding: { x: 16, y: 10 },
                })
                .setOrigin(0.5)
                .setDepth(70);
            this.tweens.add({ targets: this.hint, y: this.hint.y - 8, duration: 700, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
        }

        // 开局先倒一小堆，别让人对着空地发呆
        if (!session.state.finished) {
            const first = Math.min(24, session.stats.pileCap);
            for (let i = 0; i < first; i++) this.spawnItem(true);
        }

        this.input.on('pointerdown', this.onDown, this);
        this.input.on('pointerup', this.onUp, this);
        this.input.on('pointerupoutside', this.onUp, this);
        this.input.keyboard?.on('keydown-SPACE', () => this.storm());

        // session 的监听只注册一次：场景重启（重开一局）后还是同一个实例，回调照样有效
        if (!this.listening) {
            this.listening = true;
            session.on('bought', (id) => {
                if (id === 'zone') this.layoutBins();
                if (id === 'magnet') this.syncMagnets();
                if (id === 'blower') this.fan.setVisible(true);
            });
            session.on('storm', () => this.storm());
            session.on('reset', () => this.scene.restart());
        }
        this.events.once('shutdown', () => {
            this.input.off('pointerdown', this.onDown, this);
            this.input.off('pointerup', this.onUp, this);
            this.input.off('pointerupoutside', this.onUp, this);
            this.input.keyboard?.off('keydown-SPACE');
        });
    }

    private listening = false;

    // ---------------- 场景布置 ----------------

    private drawFloor(): void {
        const g = this.add.graphics().setDepth(0);
        g.fillStyle(0xe9e7e1, 1);
        g.fillRect(0, 0, W, H);
        g.lineStyle(1, 0xdcd8cf, 1);
        for (let x = 0; x <= W; x += 40) g.lineBetween(x, 0, x, H);
        for (let y = 0; y <= H; y += 40) g.lineBetween(0, y, W, y);

        // 卸货传送带
        g.fillStyle(0x33363e, 1);
        g.fillRect(PILE.x, 0, PILE.w, 24);
        g.fillStyle(0x45484f, 1);
        for (let x = PILE.x + 10; x < PILE.x + PILE.w; x += 28) g.fillRect(x, 6, 14, 12);

        // 料堆区：浅色底 + 四角警示角标
        g.fillStyle(0xf3f1ec, 1);
        g.fillRoundedRect(PILE.x - 10, PILE.y - 10, PILE.w + 20, PILE.h + 20, 18);
        g.lineStyle(2, 0xcfcac0, 1);
        g.strokeRoundedRect(PILE.x - 10, PILE.y - 10, PILE.w + 20, PILE.h + 20, 18);
        const corner = (x: number, y: number, sx: number, sy: number) => {
            g.fillStyle(0xffd23f, 1);
            g.fillRect(x, y, 34 * sx, 7 * sy);
            g.fillRect(x, y, 7 * sx, 34 * sy);
            g.fillStyle(0x33363e, 1);
            for (let i = 0; i < 3; i++) {
                g.fillRect(x + (10 + i * 9) * sx, y, 4 * sx, 7 * sy);
                g.fillRect(x, y + (10 + i * 9) * sy, 7 * sx, 4 * sy);
            }
        };
        corner(PILE.x - 10, PILE.y - 10, 1, 1);
        corner(PILE.x + PILE.w + 10, PILE.y - 10, -1, 1);
        corner(PILE.x - 10, PILE.y + PILE.h + 10, 1, -1);
        corner(PILE.x + PILE.w + 10, PILE.y + PILE.h + 10, -1, -1);

        // 吸盘轨道
        g.lineStyle(3, 0xcfcac0, 1);
        g.lineBetween(BIN_MARGIN, RAIL_Y, W - BIN_MARGIN, RAIL_Y);

        this.add
            .text(PILE.x + PILE.w - 40, PILE.y + PILE.h + 14, '卸货区', { fontFamily: FONT, fontSize: '13px', color: '#9a958a' })
            .setOrigin(1, 0)
            .setDepth(1);
    }

    private layoutBins(): void {
        for (const b of this.bins) {
            b.g.destroy();
            b.label.destroy();
            b.count.destroy();
        }
        this.bins = [];
        const n = session.stats.colors;
        const w = (W - BIN_MARGIN * 2 - BIN_GAP * (n - 1)) / n;
        for (let i = 0; i < n; i++) {
            const x = BIN_MARGIN + i * (w + BIN_GAP);
            const g = this.add.graphics().setDepth(20);
            const label = this.add
                .text(x + w / 2, BIN_TOP + BIN_H - 23, COLORS[i].name, {
                    fontFamily: FONT,
                    fontSize: n > 4 ? '16px' : '19px',
                    fontStyle: 'bold',
                    color: '#ffffff',
                })
                .setOrigin(0.5)
                .setDepth(21);
            const count = this.add
                .text(x + w / 2, BIN_TOP + 82, '', { fontFamily: FONT, fontSize: '15px', color: '#e7e8ec' })
                .setOrigin(0.5)
                .setDepth(22);
            this.bins.push({ color: i, x, w, g, label, count, dirty: true });
        }
    }

    private drawBin(b: Bin): void {
        const g = b.g;
        const hex = COLORS[b.color].hex;
        g.clear();
        g.fillStyle(0x000000, 0.12);
        g.fillRoundedRect(b.x + 3, BIN_TOP + 6, b.w, BIN_H, 14);
        g.fillStyle(0x33363e, 1);
        g.fillRoundedRect(b.x, BIN_TOP, b.w, BIN_H, 14);
        // 投入口
        g.fillStyle(0x1d1f24, 1);
        g.fillRoundedRect(b.x + 10, BIN_TOP + 10, b.w - 20, 24, 8);
        // 装填进度
        const gx = b.x + 14;
        const gy = BIN_TOP + 48;
        const gw = b.w - 28;
        const gh = 62;
        g.fillStyle(0x272a30, 1);
        g.fillRoundedRect(gx, gy, gw, gh, 8);
        const frac = this.binFill[b.color] / BIN_FILL;
        if (frac > 0) {
            g.fillStyle(hex, 0.85);
            const fh = Math.max(8, gh * frac);
            g.fillRoundedRect(gx, gy + gh - fh, gw, fh, 8);
        }
        // 颜色铭牌
        g.fillStyle(hex, 1);
        g.fillRoundedRect(b.x, BIN_TOP + BIN_H - 46, b.w, 46, { tl: 0, tr: 0, bl: 14, br: 14 });
        b.count.setText(this.binSorted[b.color] > 0 ? `${fmt(this.binSorted[b.color])} 件` : '');
        b.dirty = false;
    }

    private syncMagnets(): void {
        const n = session.stats.magnets;
        while (this.magnets.length < n) {
            const i = this.magnets.length;
            const x = BIN_MARGIN + 30 + ((W - BIN_MARGIN * 2 - 60) * (i + 0.5)) / 10;
            const img = this.add.image(x, RAIL_Y, 'magnet').setDepth(50).setScale(0);
            this.tweens.add({ targets: img, scale: 1, duration: 350, ease: 'Back.easeOut' });
            this.magnets.push({ img, busy: false, load: [] });
        }
    }

    // ---------------- 生成 ----------------

    private unitsAvailable(): number {
        return TOTAL_UNITS - session.state.sortedUnits - this.unitsInPlay;
    }

    private pilePoint(): [number, number] {
        // 70% 堆在中间（三个随机数平均≈正态），30% 均匀撒开
        let u: number;
        let v: number;
        if (Math.random() < 0.7) {
            u = (Math.random() + Math.random() + Math.random()) / 3;
            v = (Math.random() + Math.random() + Math.random()) / 3;
        } else {
            u = Math.random();
            v = Math.random();
        }
        return [PILE.x + 14 + u * (PILE.w - 28), PILE.y + 14 + v * (PILE.h - 28)];
    }

    private spawnItem(burst = false): void {
        const st = session.stats;
        const avail = this.unitsAvailable();
        if (avail <= 0) return;
        const units = Math.min(st.packSize, avail);
        const gold = Math.random() < GOLD_CHANCE;
        const color = gold ? -1 : Math.floor(Math.random() * st.colors);
        const [tx, ty] = this.pilePoint();
        const key = gold ? 'gold' : `it-${SHAPES[Math.floor(Math.random() * SHAPES.length)]}`;
        const img = this.add.image(tx + rand(-40, 40), -30, key).setDepth(10).setRotation(rand(0, Math.PI * 2));
        if (!gold) img.setTint(COLORS[color].hex);
        const it: Item = { img, color, gold, units, state: 'falling', ox: tx, oy: ty, dx: 0, dy: 0 };
        this.items.push(it);
        this.unitsInPlay += units;
        this.tweens.add({
            targets: img,
            x: tx,
            y: ty,
            rotation: img.rotation + rand(-2, 2),
            duration: burst ? rand(380, 650) : rand(500, 800),
            delay: burst ? rand(0, 900) : 0,
            ease: 'Bounce.easeOut',
            onComplete: () => {
                if (it.state === 'falling') it.state = 'pile';
            },
        });
    }

    // ---------------- 手动拖拽 ----------------

    private onDown(p: Phaser.Input.Pointer): void {
        unlockAudio();
        if (this.held.length) return;
        let hit: Item | null = null;
        for (let i = this.items.length - 1; i >= 0; i--) {
            const it = this.items[i];
            if (it.state !== 'pile') continue;
            const dx = it.img.x - p.x;
            const dy = it.img.y - p.y;
            if (dx * dx + dy * dy < 18 * 18) {
                hit = it;
                break;
            }
        }
        if (!hit) return;

        const r = session.stats.grabRadius;
        const group = [hit];
        if (r > 0 && !hit.gold) {
            for (const o of this.items) {
                if (o === hit || o.state !== 'pile' || o.color !== hit.color) continue;
                const dx = o.img.x - hit.img.x;
                const dy = o.img.y - hit.img.y;
                if (dx * dx + dy * dy < r * r) {
                    group.push(o);
                    if (group.length >= 60) break;
                }
            }
        }
        for (const g of group) {
            this.tweens.killTweensOf(g.img);
            g.state = 'held';
            g.ox = g.img.x;
            g.oy = g.img.y;
            g.dx = (g.img.x - p.x) * 0.4;
            g.dy = (g.img.y - p.y) * 0.4;
            g.img.setDepth(60).setScale(1.15);
        }
        this.held = group;
        this.holdColor = hit.color;
        sfx.pick();
    }

    private onUp(p: Phaser.Input.Pointer): void {
        if (!this.held.length) return;
        const group = this.held;
        this.held = [];
        this.holdRing.clear();
        this.hoverG.clear();
        const bin = this.binAt(p.x, p.y);

        if (bin) {
            const ok = this.holdColor === -1 || bin.color === this.holdColor;
            if (ok) {
                const now = this.time.now / 1000;
                if (now - this.lastHand > COMBO_WINDOW) this.combo = 0;
                this.combo++;
                this.lastHand = now;
                session.state.maxCombo = Math.max(session.state.maxCombo, this.combo);
                const combo = this.combo;
                group.forEach((g, i) => this.flyIntoBin(g, bin, 'hand', i * 14, combo));
                sfx.drop(combo);
                if (combo >= 3) this.floatText(p.x, p.y - 30, `连击 ×${comboMult(combo).toFixed(2)}`, '#33363e', 20);
                if (this.hint && session.state.sortedItems >= 2) {
                    const h = this.hint;
                    this.hint = undefined;
                    this.tweens.add({ targets: h, alpha: 0, duration: 400, onComplete: () => h.destroy() });
                }
                return;
            }
            // 放错箱子：弹回原位
            sfx.wrong();
            this.flashBin(bin, 0xe8483b);
            this.floatText(p.x, p.y - 30, '颜色不对', '#e8483b', 18);
            for (const g of group) {
                g.state = 'flying';
                g.img.setScale(1);
                this.tweens.add({
                    targets: g.img,
                    x: g.ox,
                    y: g.oy,
                    duration: 320,
                    ease: 'Back.easeOut',
                    onComplete: () => {
                        g.state = 'pile';
                        g.img.setDepth(10);
                    },
                });
            }
            return;
        }

        // 没放进箱子：就地放下（限制在料堆区里）
        for (const g of group) {
            g.state = 'pile';
            g.img.setScale(1).setDepth(10);
            const x = Phaser.Math.Clamp(g.img.x, PILE.x + 10, PILE.x + PILE.w - 10);
            const y = Phaser.Math.Clamp(g.img.y, PILE.y + 10, PILE.y + PILE.h - 10);
            if (x !== g.img.x || y !== g.img.y) this.tweens.add({ targets: g.img, x, y, duration: 220, ease: 'Quad.easeOut' });
        }
    }

    private binAt(x: number, y: number): Bin | null {
        if (y < BIN_TOP - 40) return null;
        for (const b of this.bins) if (x >= b.x - BIN_GAP / 2 && x <= b.x + b.w + BIN_GAP / 2) return b;
        return null;
    }

    private binOf(color: number, nearX?: number): Bin {
        if (color >= 0 && color < this.bins.length) return this.bins[color];
        // 金星：去最近的箱子
        const x = nearX ?? W / 2;
        let best = this.bins[0];
        for (const b of this.bins) if (Math.abs(b.x + b.w / 2 - x) < Math.abs(best.x + best.w / 2 - x)) best = b;
        return best;
    }

    private flashBin(b: Bin, color: number): void {
        const g = this.add.graphics().setDepth(46);
        g.lineStyle(5, color, 1);
        g.strokeRoundedRect(b.x - 3, BIN_TOP - 3, b.w + 6, BIN_H + 6, 16);
        this.tweens.add({ targets: g, alpha: 0, duration: 450, onComplete: () => g.destroy() });
    }

    // ---------------- 进箱 & 结算 ----------------

    private flyIntoBin(it: Item, bin: Bin, source: SortSource, delay: number, combo = 0, arc = false): void {
        it.state = 'flying';
        this.tweens.killTweensOf(it.img);
        const tx = bin.x + bin.w / 2 + rand(-bin.w * 0.3, bin.w * 0.3);
        const ty = BIN_TOP + 22;
        const done = () => this.settle(it, bin, source, combo);
        if (!arc) {
            this.tweens.add({
                targets: it.img,
                x: tx,
                y: ty,
                scale: 0.55,
                duration: source === 'blower' ? rand(420, 620) : rand(200, 280),
                delay,
                ease: source === 'blower' ? 'Quad.easeIn' : 'Cubic.easeIn',
                onComplete: done,
            });
            return;
        }
        // 风暴：沿二次贝塞尔曲线抛进箱子
        const x0 = it.img.x;
        const y0 = it.img.y;
        const cx = (x0 + tx) / 2 + rand(-60, 60);
        const cy = Math.min(y0, ty) - rand(120, 220);
        const r0 = it.img.rotation;
        const spin = rand(-6, 6);
        it.img.setDepth(65);
        this.tweens.addCounter({
            from: 0,
            to: 1,
            duration: rand(650, 900),
            delay,
            ease: 'Sine.easeIn',
            onUpdate: (tw) => {
                const t = tw.getValue() ?? 0;
                const a = 1 - t;
                it.img.x = a * a * x0 + 2 * a * t * cx + t * t * tx;
                it.img.y = a * a * y0 + 2 * a * t * cy + t * t * ty;
                it.img.rotation = r0 + spin * t;
                it.img.setScale(1 + 0.4 * Math.sin(t * Math.PI) - 0.45 * t);
            },
            onComplete: done,
        });
    }

    private settle(it: Item, bin: Bin, source: SortSource, combo: number): void {
        const idx = this.items.indexOf(it);
        if (idx < 0) return;
        this.items[idx] = this.items[this.items.length - 1];
        this.items.pop();
        this.unitsInPlay -= it.units;
        const gain = settleItem(session.state, session.stats, it.units, it.gold, source, combo);
        const c = bin.color;
        this.binPending[c] += gain;
        this.binSorted[c] += it.units;
        this.binFill[c]++;
        if (this.binFill[c] >= BIN_FILL) {
            this.binFill[c] = 0;
            this.popCrate(bin);
        }
        bin.dirty = true;
        if (it.gold) {
            sfx.gold();
            this.sparkle(it.img.x, it.img.y, 0xffcf3a);
            this.floatText(it.img.x, BIN_TOP - 34, `金星 +$${fmt(gain)}`, '#b07a00', 20);
        } else if (source !== 'hand') {
            sfx.tick();
        }
        it.img.destroy();
    }

    private popCrate(b: Bin): void {
        sfx.crate();
        const c = this.add.image(b.x + b.w / 2, BIN_TOP + 10, 'crate').setDepth(48).setScale(0.6);
        this.tweens.add({
            targets: c,
            y: BIN_TOP - 70,
            scale: 1,
            duration: 380,
            ease: 'Back.easeOut',
            onComplete: () => {
                this.tweens.add({ targets: c, x: W + 60, y: BIN_TOP - 120, rotation: 0.6, alpha: 0, duration: 600, ease: 'Quad.easeIn', onComplete: () => c.destroy() });
            },
        });
    }

    private floatText(x: number, y: number, s: string, color: string, size = 16): void {
        const t = this.add
            .text(x, y, s, {
                fontFamily: FONT,
                fontSize: `${size}px`,
                fontStyle: 'bold',
                color,
                stroke: '#ffffff',
                strokeThickness: 4,
            })
            .setOrigin(0.5)
            .setDepth(80);
        this.tweens.add({ targets: t, y: y - 36, alpha: 0, duration: 800, ease: 'Quad.easeOut', onComplete: () => t.destroy() });
    }

    private sparkle(x: number, y: number, tint: number, n = 10): void {
        for (let i = 0; i < n; i++) {
            const d = this.add.image(x, y, 'dot').setTint(tint).setDepth(75).setScale(rand(0.4, 0.9));
            const a = rand(0, Math.PI * 2);
            const r = rand(20, 60);
            this.tweens.add({ targets: d, x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, alpha: 0, scale: 0.1, duration: rand(350, 600), onComplete: () => d.destroy() });
        }
    }

    // ---------------- 自动化 ----------------

    private updateMagnets(): void {
        const st = session.stats;
        const cyc = st.magnetCycle * 1000;
        for (const m of this.magnets) {
            if (m.busy) continue;
            const target = this.randomPileItem();
            if (!target) return;
            m.busy = true;
            const load = [target];
            target.state = 'reserved';
            if (st.magnetCap > 1 && !target.gold) {
                for (const o of this.items) {
                    if (load.length >= st.magnetCap) break;
                    if (o.state !== 'pile' || o.color !== target.color) continue;
                    const dx = o.img.x - target.img.x;
                    const dy = o.img.y - target.img.y;
                    if (dx * dx + dy * dy < 50 * 50) {
                        o.state = 'reserved';
                        load.push(o);
                    }
                }
            }
            this.tweens.add({
                targets: m.img,
                x: target.img.x,
                y: target.img.y,
                duration: cyc * 0.4,
                ease: 'Sine.easeInOut',
                onComplete: () => {
                    m.load = load.filter((o) => o.state === 'reserved');
                    m.load.forEach((o, i) => {
                        o.state = 'flying';
                        this.tweens.killTweensOf(o.img);
                        o.dx = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 9;
                        o.dy = 6;
                        o.img.setDepth(49);
                    });
                    const bin = this.binOf(target.color, m.img.x);
                    this.tweens.add({
                        targets: m.img,
                        x: bin.x + bin.w / 2,
                        y: BIN_TOP - 14,
                        duration: cyc * 0.42,
                        ease: 'Sine.easeInOut',
                        onComplete: () => {
                            const drop = m.load;
                            m.load = [];
                            drop.forEach((o, i) => this.flyIntoBin(o, this.binOf(o.color, m.img.x), 'magnet', i * 30));
                            this.time.delayedCall(cyc * 0.18, () => (m.busy = false));
                        },
                    });
                },
            });
        }
    }

    private randomPileItem(): Item | null {
        const n = this.items.length;
        if (!n) return null;
        for (let k = 0; k < 12; k++) {
            const it = this.items[Math.floor(Math.random() * n)];
            if (it.state === 'pile') return it;
        }
        for (const it of this.items) if (it.state === 'pile') return it;
        return null;
    }

    private blow(): void {
        const st = session.stats;
        const counts = new Array(st.colors).fill(0) as number[];
        for (const it of this.items) if (it.state === 'pile' && !it.gold) counts[it.color]++;
        let best = 0;
        for (let i = 1; i < counts.length; i++) if (counts[i] > counts[best]) best = i;
        if (counts[best] === 0) return;
        const picks = this.items
            .filter((it) => it.state === 'pile' && it.color === best)
            .sort((a, b) => b.img.y - a.img.y)
            .slice(0, st.blowerBatch);
        const bin = this.binOf(best);
        sfx.whoosh();
        this.tweens.add({ targets: this.fan, rotation: this.fan.rotation + Math.PI * 6, duration: 900, ease: 'Cubic.easeOut' });
        // 一道风
        const gust = this.add.graphics().setDepth(44);
        gust.fillStyle(COLORS[best].hex, 0.14);
        gust.fillRect(PILE.x - 10, 0, PILE.w + 20, 70);
        gust.y = PILE.y - 70;
        this.tweens.add({ targets: gust, y: BIN_TOP - 40, alpha: 0, duration: 650, ease: 'Quad.easeIn', onComplete: () => gust.destroy() });
        picks.forEach((it, i) => this.flyIntoBin(it, bin, 'blower', i * 16));
    }

    // ---------------- 整理风暴 ----------------

    storm(): void {
        const s = session.state;
        const st = session.stats;
        if (s.finished || s.stormCharge < st.stormCost) return;
        unlockAudio();
        s.stormCharge = 0;
        s.stormsUsed++;
        sfx.storm();
        this.cameras.main.flash(160, 255, 255, 255);
        this.cameras.main.shake(380, 0.005);

        const title = this.add
            .text(W / 2, PILE.y + PILE.h / 2, '整理风暴！', {
                fontFamily: FONT,
                fontSize: '64px',
                fontStyle: 'bold',
                color: '#33363e',
                stroke: '#ffd23f',
                strokeThickness: 10,
            })
            .setOrigin(0.5)
            .setDepth(90)
            .setScale(0.3);
        this.tweens.add({
            targets: title,
            scale: 1,
            duration: 300,
            ease: 'Back.easeOut',
            onComplete: () => this.tweens.add({ targets: title, alpha: 0, y: title.y - 40, delay: 500, duration: 400, onComplete: () => title.destroy() }),
        });

        // 手里拿着的也算进去
        this.held = [];
        this.holdRing.clear();
        this.hoverG.clear();
        const list = this.items.filter((it) => it.state === 'pile' || it.state === 'falling' || it.state === 'held');
        list.sort((a, b) => a.color - b.color || a.img.x - b.img.x);
        const step = Math.min(14, 1300 / Math.max(1, list.length));
        list.forEach((it, i) => this.flyIntoBin(it, this.binOf(it.color, it.img.x), 'storm', i * step, 0, true));

        // 清完紧急补货：料堆瞬间补满
        this.time.delayedCall(1300 + list.length * step * 0.3, () => {
            const n = session.stats.pileCap - this.items.length;
            for (let i = 0; i < n; i++) this.spawnItem(true);
        });
    }

    // ---------------- 主循环 ----------------

    update(_time: number, delta: number): void {
        const dt = Math.min(delta / 1000, 0.1);
        const s = session.state;
        const st = session.stats;
        if (!s.finished) s.playTime += dt;

        // 卸货
        this.spawnAcc += st.unloadRate * dt;
        while (this.spawnAcc >= 1) {
            if (this.items.length >= st.pileCap || this.unitsAvailable() <= 0) {
                this.spawnAcc = Math.min(this.spawnAcc, 1);
                break;
            }
            this.spawnAcc -= 1;
            this.spawnItem();
        }

        // 拖拽跟随 + 箱子高亮
        if (this.held.length) {
            const p = this.input.activePointer;
            const k = Math.min(1, dt * 18);
            for (const g of this.held) {
                g.img.x += (p.x + g.dx - g.img.x) * k;
                g.img.y += (p.y + g.dy - g.img.y) * k;
            }
            this.holdRing.clear();
            if (this.held.length > 1) {
                this.holdRing.lineStyle(2, 0x33363e, 0.35);
                this.holdRing.strokeCircle(p.x, p.y, st.grabRadius * 0.4 + 18);
            }
            this.hoverG.clear();
            const b = this.binAt(p.x, p.y);
            if (b) {
                const ok = this.holdColor === -1 || b.color === this.holdColor;
                this.hoverG.lineStyle(5, ok ? 0x33363e : 0xe8483b, 1);
                this.hoverG.strokeRoundedRect(b.x - 4, BIN_TOP - 4, b.w + 8, BIN_H + 8, 17);
            }
        }

        // 吸盘
        if (this.magnets.length) this.updateMagnets();
        for (const m of this.magnets) {
            for (const o of m.load) {
                o.img.x = m.img.x + o.dx;
                o.img.y = m.img.y + o.dy;
            }
        }

        // 鼓风机
        if (st.blowerOn) {
            this.blowerT += dt;
            if (this.blowerT >= st.blowerInterval) {
                this.blowerT = 0;
                this.blow();
            }
        }

        // 每个箱子的收入合并成一条飘字
        this.popTimer += dt;
        if (this.popTimer > 0.4) {
            this.popTimer = 0;
            for (const b of this.bins) {
                const v = this.binPending[b.color];
                if (v > 0) {
                    this.floatText(b.x + b.w / 2, BIN_TOP - 12, `+$${fmt(v)}`, '#33363e', 15);
                    this.binPending[b.color] = 0;
                }
            }
        }
        for (const b of this.bins) if (b.dirty) this.drawBin(b);

        // 存档
        this.saveT += dt;
        if (this.saveT > 5) {
            this.saveT = 0;
            session.save();
        }

        // 通关
        if (!s.finished && !this.finishing && s.sortedUnits >= TOTAL_UNITS && this.items.length === 0) this.finish();
    }

    private finish(): void {
        this.finishing = true;
        session.state.finished = true;
        session.save();
        sfx.win();
        for (let i = 0; i < 160; i++) {
            const c = this.add
                .image(rand(0, W), rand(-200, -20), 'confetti')
                .setTint(COLORS[i % COLORS.length].hex)
                .setDepth(95)
                .setRotation(rand(0, 6));
            this.tweens.add({ targets: c, y: H + 40, x: c.x + rand(-80, 80), rotation: c.rotation + rand(-8, 8), duration: rand(1800, 3200), delay: rand(0, 900), ease: 'Sine.easeIn', onComplete: () => c.destroy() });
        }
        this.time.delayedCall(1200, () => session.emit('finished', undefined));
    }
}
