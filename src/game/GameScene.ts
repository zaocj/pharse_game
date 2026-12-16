// 主场景：料堆、按住划扫自动分拣、透明网格托盘、磁力吸盘、鼓风机、整理风暴。
// 数值全部来自 session.stats（由 core/economy.ts 推导），这里只管表现和交互。
import Phaser from 'phaser';
import {
    COLORS,
    COMBO_WINDOW,
    GOLD_CHANCE,
    TOTAL_UNITS,
    comboMult,
    currentStormCost,
    fmt,
    settleItem,
    type SortSource,
} from '../core/economy.ts';
import { session } from '../session.ts';
import { sfx, unlockAudio } from './sfx.ts';
import { SHAPES, makeTextures } from './textures.ts';

export const W = 960;
export const H = 680;
/** 料堆区域（和 scripts/sim.ts 的 PILE_AREA 一致） */
export const PILE = { x: 60, y: 66, w: 840, h: 356 };
const RAIL_Y = 446;
const BIN_TOP = 472;
const BIN_H = 194;
const BIN_MARGIN = 36;
const BIN_GAP = 14;
const FONT = '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';

type ItemState = 'falling' | 'pile' | 'reserved' | 'flying';

interface Item {
    img: Phaser.GameObjects.Image;
    color: number; // -1 = 金星
    gold: boolean;
    units: number;
    state: ItemState;
    dx: number; // 吸盘搬运时的偏移
    dy: number;
}

interface Tray {
    container: Phaser.GameObjects.Container;
    reserved: number;
    landed: number;
    cap: number;
    sealing: boolean;
}

interface Bin {
    color: number;
    x: number;
    w: number;
    cols: number;
    rows: number;
    cell: number;
    gap: number;
    trayX: number;
    trayY: number;
    trayW: number;
    trayH: number;
    g: Phaser.GameObjects.Graphics;
    label: Phaser.GameObjects.Text;
    count: Phaser.GameObjects.Text;
    tray: Tray;
    exitingTrays: number;
    dirty: boolean;
}

interface Magnet {
    img: Phaser.GameObjects.Image;
    busy: boolean;
    load: Item[];
}

interface TrailPt {
    x: number;
    y: number;
    life: number;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export class GameScene extends Phaser.Scene {
    private items: Item[] = [];
    private unitsInPlay = 0;
    private spawnAcc = 0;
    private bins: Bin[] = [];
    private binSorted: number[] = [];
    private binPending: number[] = [];
    private popTimer = 0;
    private magnets: Magnet[] = [];
    private swiping = false;
    private swipeTrail: TrailPt[] = [];
    private lastSwipeSfx = 0;
    private lastComboPop = 0;
    private brushG!: Phaser.GameObjects.Graphics;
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
        this.swiping = false;
        this.swipeTrail = [];
        this.lastSwipeSfx = 0;
        this.lastComboPop = 0;
        this.combo = 0;
        this.lastHand = -99;
        this.blowerT = 0;
        this.finishing = false;
        this.binSorted = COLORS.map(() => 0);
        this.binPending = COLORS.map(() => 0);

        makeTextures(this);
        this.drawFloor();
        this.layoutBins();

        this.fan = this.add.image(PILE.x - 6, PILE.y + 6, 'fan').setDepth(40).setScale(0.8);
        this.fan.setVisible(session.stats.blowerOn);

        this.brushG = this.add.graphics().setDepth(58);
        this.syncMagnets();

        if (session.state.sortedItems < 5) {
            this.hint = this.add
                .text(W / 2, PILE.y + PILE.h / 2, '按住鼠标滑过物件，自动归类进托盘', {
                    fontFamily: FONT,
                    fontSize: '24px',
                    fontStyle: 'bold',
                    color: '#33363e',
                    backgroundColor: '#ffd23f',
                    padding: { x: 18, y: 10 },
                })
                .setOrigin(0.5)
                .setDepth(70);
            this.tweens.add({ targets: this.hint, y: this.hint.y - 8, duration: 700, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
        }

        // 开局先倒一小堆，别让人对着空地发呆
        if (!session.state.finished) {
            const first = Math.min(30, session.stats.pileCap);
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
        g.fillRect(PILE.x, 0, PILE.w, 22);
        g.fillStyle(0x45484f, 1);
        for (let x = PILE.x + 10; x < PILE.x + PILE.w; x += 28) g.fillRect(x, 5, 14, 12);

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
            .text(PILE.x + PILE.w - 40, PILE.y + PILE.h + 12, '卸货区', { fontFamily: FONT, fontSize: '13px', color: '#9a958a' })
            .setOrigin(1, 0)
            .setDepth(1);
    }

    private layoutBins(): void {
        for (const b of this.bins) {
            b.g.destroy();
            b.label.destroy();
            b.count.destroy();
            if (b.tray.container.scene) b.tray.container.destroy();
        }
        this.bins = [];
        const n = session.stats.colors;
        const w = (W - BIN_MARGIN * 2 - BIN_GAP * (n - 1)) / n;

        // 按箱子数量自动确定网格托盘规格：保证每个格子方正、严丝合缝
        const rows = 4;
        const cols = n <= 3 ? 6 : n === 4 ? 5 : 4;
        const gap = n >= 6 ? 3 : 4;
        const bayH = 138;
        const bayW = w - 20;
        const cell = Math.min(Math.floor((bayW - gap * (cols - 1)) / cols), Math.floor((bayH - gap * (rows - 1)) / rows), 30);
        const trayW = cols * cell + (cols - 1) * gap;
        const trayH = rows * cell + (rows - 1) * gap;

        for (let i = 0; i < n; i++) {
            const x = BIN_MARGIN + i * (w + BIN_GAP);
            const trayX = x + (w - trayW) / 2;
            const trayY = BIN_TOP + 10 + (bayH - trayH) / 2;
            const g = this.add.graphics().setDepth(20);
            const label = this.add
                .text(x + 12, BIN_TOP + BIN_H - 20, COLORS[i].name, {
                    fontFamily: FONT,
                    fontSize: n > 4 ? '14px' : '16px',
                    fontStyle: 'bold',
                    color: '#ffffff',
                })
                .setOrigin(0, 0.5)
                .setDepth(22);
            const count = this.add
                .text(x + w - 12, BIN_TOP + BIN_H - 20, '', {
                    fontFamily: FONT,
                    fontSize: n > 4 ? '12px' : '13px',
                    fontStyle: 'bold',
                    color: 'rgba(255,255,255,0.9)',
                })
                .setOrigin(1, 0.5)
                .setDepth(22);

            const bin: Bin = {
                color: i,
                x,
                w,
                cols,
                rows,
                cell,
                gap,
                trayX,
                trayY,
                trayW,
                trayH,
                g,
                label,
                count,
                tray: null as unknown as Tray,
                exitingTrays: 0,
                dirty: true,
            };
            bin.tray = this.createTray(bin, false);
            this.bins.push(bin);
        }
    }

    private createTray(b: Bin, slideIn: boolean): Tray {
        const container = this.add.container(b.trayX, b.trayY).setDepth(24);
        const g = this.add.graphics();
        const hex = COLORS[b.color].hex;

        // 透明收纳托盘底板 + 清晰卡槽网格
        g.fillStyle(0xffffff, 0.05);
        g.fillRoundedRect(-5, -5, b.trayW + 10, b.trayH + 10, 8);
        g.lineStyle(1.5, hex, 0.45);
        g.strokeRoundedRect(-5, -5, b.trayW + 10, b.trayH + 10, 8);

        for (let r = 0; r < b.rows; r++) {
            for (let c = 0; c < b.cols; c++) {
                const sx = c * (b.cell + b.gap);
                const sy = r * (b.cell + b.gap);
                g.fillStyle(0x14161a, 0.65);
                g.fillRoundedRect(sx, sy, b.cell, b.cell, 5);
                g.lineStyle(1, hex, 0.22);
                g.strokeRoundedRect(sx, sy, b.cell, b.cell, 5);
            }
        }
        container.add(g);

        if (slideIn) {
            container.y = b.trayY + 18;
            container.alpha = 0;
            this.tweens.add({
                targets: container,
                y: b.trayY,
                alpha: 1,
                duration: 220,
                ease: 'Back.easeOut',
            });
        }

        return {
            container,
            reserved: 0,
            landed: 0,
            cap: b.cols * b.rows,
            sealing: false,
        };
    }

    /** 计算托盘内第 idx 个槽位的局部中心坐标（从下往上、从左往右整齐码放） */
    private slotLocalPos(b: Bin, idx: number): [number, number] {
        const rowFromBottom = Math.floor(idx / b.cols);
        const row = b.rows - 1 - rowFromBottom;
        const col = idx % b.cols;
        return [col * (b.cell + b.gap) + b.cell / 2, row * (b.cell + b.gap) + b.cell / 2];
    }

    private sealTray(b: Bin, tray: Tray): void {
        if (tray.sealing || !tray.container.scene) return;
        tray.sealing = true;
        b.exitingTrays++;
        tray.container.setDepth(32);
        sfx.crate();

        // 如果当前托盘正是活跃托盘，立刻在下方垫上新空托盘，不阻塞后续分拣
        if (b.tray === tray) {
            b.tray = this.createTray(b, true);
        }

        // 满盘封膜高光 + 封口条：强迫症最爽的 0.25 秒展示停顿
        const seal = this.add.graphics();
        seal.fillStyle(0xffffff, 0.28);
        seal.fillRoundedRect(-5, -5, b.trayW + 10, b.trayH + 10, 8);
        seal.lineStyle(3, 0xffd23f, 1);
        seal.strokeRoundedRect(-6, -6, b.trayW + 12, b.trayH + 12, 9);
        // 封箱胶带
        seal.fillStyle(0xffd23f, 0.85);
        seal.fillRect(-5, b.trayH / 2 - 5, b.trayW + 10, 10);
        tray.container.add(seal);

        this.tweens.add({
            targets: seal,
            alpha: 0.75,
            duration: 160,
            ease: 'Quad.easeOut',
        });

        // 微微弹起定格 240ms，再整盘干脆利落地滑走
        this.tweens.add({
            targets: tray.container,
            y: b.trayY - 12,
            duration: 140,
            ease: 'Back.easeOut',
            onComplete: () => {
                this.time.delayedCall(220, () => {
                    if (!tray.container.scene) {
                        b.exitingTrays = Math.max(0, b.exitingTrays - 1);
                        return;
                    }
                    this.tweens.add({
                        targets: tray.container,
                        x: b.trayX + 130,
                        y: b.trayY - 42,
                        alpha: 0,
                        scale: 0.86,
                        duration: 360,
                        ease: 'Cubic.easeIn',
                        onComplete: () => {
                            b.exitingTrays = Math.max(0, b.exitingTrays - 1);
                            tray.container.destroy();
                        },
                    });
                });
            },
        });
    }

    private drawBin(b: Bin): void {
        const g = b.g;
        const hex = COLORS[b.color].hex;
        g.clear();
        // 投影
        g.fillStyle(0x000000, 0.14);
        g.fillRoundedRect(b.x + 3, BIN_TOP + 5, b.w, BIN_H, 14);
        // 工业托盘底座
        g.fillStyle(0x2d3038, 1);
        g.fillRoundedRect(b.x, BIN_TOP, b.w, BIN_H, 14);
        // 托盘凹槽舱
        g.fillStyle(0x1b1d23, 1);
        g.fillRoundedRect(b.x + 8, BIN_TOP + 8, b.w - 16, 140, 10);
        // 底部颜色铭牌
        g.fillStyle(hex, 1);
        g.fillRoundedRect(b.x, BIN_TOP + BIN_H - 38, b.w, 38, { tl: 0, tr: 0, bl: 14, br: 14 });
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
        const it: Item = { img, color, gold, units, state: 'falling', dx: 0, dy: 0 };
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

    // ---------------- 按住划扫自动归类 ----------------

    private onDown(p: Phaser.Input.Pointer): void {
        unlockAudio();
        this.swiping = true;
        this.swipeTrail.push({ x: p.x, y: p.y, life: 1 });
        this.sweepAt(p.x, p.y);
    }

    private onUp(): void {
        this.swiping = false;
    }

    private sweepAt(px: number, py: number): void {
        // 仅在料堆附近生效
        if (py > BIN_TOP - 10) return;
        const r = session.stats.grabRadius + 10;
        const r2 = r * r;
        const caught: Item[] = [];
        for (let i = this.items.length - 1; i >= 0; i--) {
            const it = this.items[i];
            if (it.state !== 'pile') continue;
            const dx = it.img.x - px;
            const dy = it.img.y - py;
            if (dx * dx + dy * dy <= r2) {
                caught.push(it);
                if (caught.length >= 24) break;
            }
        }
        if (!caught.length) return;

        const now = this.time.now / 1000;
        if (now - this.lastHand > COMBO_WINDOW) this.combo = 0;
        this.combo++;
        this.lastHand = now;
        session.state.maxCombo = Math.max(session.state.maxCombo, this.combo);
        const combo = this.combo;

        caught.forEach((it, i) => {
            const bin = this.binOf(it.color, it.img.x);
            this.flyIntoBin(it, bin, 'hand', i * 14, combo, 'hand');
        });

        // 划扫音效节流，避免一帧连响显得刺耳，保持丝滑上行音阶
        if (this.time.now - this.lastSwipeSfx > 55) {
            this.lastSwipeSfx = this.time.now;
            sfx.drop(combo);
        }
        if (combo >= 5 && this.time.now - this.lastComboPop > 500) {
            this.lastComboPop = this.time.now;
            this.floatText(px, py - 26, `连击 ×${comboMult(combo).toFixed(2)}`, '#33363e', 18);
        }
        if (this.hint && session.state.sortedItems >= 4) {
            const h = this.hint;
            this.hint = undefined;
            this.tweens.add({ targets: h, alpha: 0, duration: 400, onComplete: () => h.destroy() });
        }
    }

    private drawBrush(dt: number): void {
        const g = this.brushG;
        g.clear();

        // 衰减划扫拖尾
        for (let i = this.swipeTrail.length - 1; i >= 0; i--) {
            this.swipeTrail[i].life -= dt * 5.5;
            if (this.swipeTrail[i].life <= 0) this.swipeTrail.splice(i, 1);
        }

        if (this.swipeTrail.length > 1) {
            for (let i = 1; i < this.swipeTrail.length; i++) {
                const a = this.swipeTrail[i - 1];
                const b = this.swipeTrail[i];
                g.lineStyle(Math.max(2, b.life * 14), 0xffd23f, b.life * 0.32);
                g.lineBetween(a.x, a.y, b.x, b.y);
            }
        }

        const p = this.input.activePointer;
        const inPile = p.x >= PILE.x - 20 && p.x <= PILE.x + PILE.w + 20 && p.y >= PILE.y - 20 && p.y <= BIN_TOP - 12;
        if (!inPile && !this.swiping) return;

        const r = session.stats.grabRadius;
        if (this.swiping) {
            g.fillStyle(0xffd23f, 0.14);
            g.fillCircle(p.x, p.y, r);
            g.lineStyle(2.5, 0xffd23f, 0.9);
            g.strokeCircle(p.x, p.y, r);
        } else {
            g.lineStyle(1.5, 0x33363e, 0.25);
            g.strokeCircle(p.x, p.y, r);
        }
    }

    private binOf(color: number, nearX?: number): Bin {
        if (color >= 0 && color < this.bins.length) return this.bins[color];
        // 金星：去最近的箱子
        const x = nearX ?? W / 2;
        let best = this.bins[0];
        for (const b of this.bins) if (Math.abs(b.x + b.w / 2 - x) < Math.abs(best.x + best.w / 2 - x)) best = b;
        return best;
    }

    // ---------------- 进托盘 & 归正卡槽 & 结算 ----------------

    private flyIntoBin(
        it: Item,
        bin: Bin,
        source: SortSource,
        delay: number,
        combo = 0,
        flight: 'direct' | 'hand' | 'storm' = 'direct',
    ): void {
        it.state = 'flying';
        this.tweens.killTweensOf(it.img);

        // 预先在托盘里认领一个精准卡槽
        let tray: Tray | null = bin.tray;
        let slotIdx = -1;
        if (tray.reserved >= tray.cap) {
            if (bin.exitingTrays < 2) {
                tray = this.createTray(bin, true);
                bin.tray = tray;
                slotIdx = tray.reserved++;
            } else {
                // 超大风暴并发过多时，溢出物件直接飞入托盘中心结算，不堆叠过多容器
                tray = null;
            }
        } else {
            slotIdx = tray.reserved++;
        }

        let lx = bin.trayW / 2;
        let ly = bin.trayH / 2;
        if (tray && slotIdx >= 0) {
            [lx, ly] = this.slotLocalPos(bin, slotIdx);
        }
        const tx = bin.trayX + lx;
        const ty = bin.trayY + ly;
        const targetScale = (bin.cell - 4) / 26;

        // 规整旋转角度到 [-PI, PI]，这样归正到 0 时走最短路径，不会狂转
        it.img.rotation = Phaser.Math.Angle.Wrap(it.img.rotation);
        it.img.setDepth(flight === 'storm' ? 65 : 52);

        const done = () => this.settle(it, bin, source, combo, tray, lx, ly, targetScale);

        if (flight === 'direct') {
            this.tweens.add({
                targets: it.img,
                x: tx,
                y: ty,
                rotation: 0,
                scale: targetScale,
                duration: source === 'blower' ? rand(380, 540) : rand(210, 290),
                delay,
                ease: source === 'blower' ? 'Quad.easeInOut' : 'Cubic.easeOut',
                onComplete: done,
            });
            return;
        }

        // 划扫 / 风暴：划出弧线，同时在空中把角度平滑摆正到 0
        const x0 = it.img.x;
        const y0 = it.img.y;
        const isStorm = flight === 'storm';
        const cx = (x0 + tx) / 2 + (isStorm ? rand(-60, 60) : rand(-24, 24));
        const cy = Math.min(y0, ty) - (isStorm ? rand(110, 200) : rand(45, 95));
        const r0 = it.img.rotation;
        const dur = isStorm ? rand(560, 800) : rand(280, 380);

        this.tweens.addCounter({
            from: 0,
            to: 1,
            duration: dur,
            delay,
            ease: isStorm ? 'Sine.easeInOut' : 'Cubic.easeOut',
            onUpdate: (tw) => {
                const t = tw.getValue() ?? 0;
                const a = 1 - t;
                it.img.x = a * a * x0 + 2 * a * t * cx + t * t * tx;
                it.img.y = a * a * y0 + 2 * a * t * cy + t * t * ty;
                it.img.rotation = r0 * (1 - t);
                const lift = Math.sin(t * Math.PI) * (isStorm ? 0.32 : 0.22);
                it.img.setScale(1 + lift + (targetScale - 1) * t);
            },
            onComplete: done,
        });
    }

    private settle(
        it: Item,
        bin: Bin,
        source: SortSource,
        combo: number,
        tray: Tray | null,
        lx: number,
        ly: number,
        targetScale: number,
    ): void {
        const idx = this.items.indexOf(it);
        if (idx < 0) return;
        this.items[idx] = this.items[this.items.length - 1];
        this.items.pop();
        this.unitsInPlay -= it.units;

        const gain = settleItem(session.state, session.stats, it.units, it.gold, source, combo);
        const c = bin.color;
        this.binPending[c] += gain;
        this.binSorted[c] += it.units;
        bin.dirty = true;

        if (it.gold) {
            sfx.gold();
            this.sparkle(bin.trayX + lx, bin.trayY + ly, 0xffcf3a);
            this.floatText(bin.x + bin.w / 2, BIN_TOP - 28, `金星 +$${fmt(gain)}`, '#b07a00', 20);
        } else if (source !== 'hand') {
            sfx.tick();
        }

        // 把物件严丝合缝卡进托盘格子，而不是销毁！
        if (tray && tray.container.scene && !tray.sealing) {
            it.img.setPosition(lx, ly);
            it.img.setRotation(0);
            it.img.setScale(targetScale * 1.18);
            tray.container.add(it.img);
            this.tweens.add({
                targets: it.img,
                scale: targetScale,
                duration: 90,
                ease: 'Back.easeOut',
            });
            tray.landed++;
            if (tray.landed >= tray.cap) {
                this.sealTray(bin, tray);
            }
        } else {
            it.img.destroy();
        }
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
        this.tweens.add({ targets: t, y: y - 34, alpha: 0, duration: 750, ease: 'Quad.easeOut', onComplete: () => t.destroy() });
    }

    private sparkle(x: number, y: number, tint: number, n = 10): void {
        for (let i = 0; i < n; i++) {
            const d = this.add.image(x, y, 'dot').setTint(tint).setDepth(75).setScale(rand(0.4, 0.9));
            const a = rand(0, Math.PI * 2);
            const r = rand(20, 60);
            this.tweens.add({
                targets: d,
                x: x + Math.cos(a) * r,
                y: y + Math.sin(a) * r,
                alpha: 0,
                scale: 0.1,
                duration: rand(350, 600),
                onComplete: () => d.destroy(),
            });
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
                            drop.forEach((o, i) => this.flyIntoBin(o, this.binOf(o.color, m.img.x), 'magnet', i * 30, 0, 'direct'));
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
        picks.forEach((it, i) => this.flyIntoBin(it, bin, 'blower', i * 16, 0, 'direct'));
    }

    // ---------------- 整理风暴 ----------------

    storm(): void {
        const s = session.state;
        const st = session.stats;
        if (s.finished || s.stormCharge < currentStormCost(s, st)) return;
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
            onComplete: () =>
                this.tweens.add({ targets: title, alpha: 0, y: title.y - 40, delay: 500, duration: 400, onComplete: () => title.destroy() }),
        });

        const list = this.items.filter((it) => it.state === 'pile' || it.state === 'falling');
        list.sort((a, b) => a.color - b.color || a.img.x - b.img.x);
        const step = Math.min(14, 1200 / Math.max(1, list.length));
        list.forEach((it, i) => this.flyIntoBin(it, this.binOf(it.color, it.img.x), 'storm', i * step, 0, 'storm'));

        // 清完紧急补货：料堆瞬间补满
        this.time.delayedCall(1250 + list.length * step * 0.3, () => {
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

        // 按住划扫分拣 + 刷头光标与拖尾
        if (this.swiping) {
            const p = this.input.activePointer;
            const last = this.swipeTrail[this.swipeTrail.length - 1];
            if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 4) {
                this.swipeTrail.push({ x: p.x, y: p.y, life: 1 });
                if (this.swipeTrail.length > 18) this.swipeTrail.shift();
            }
            this.sweepAt(p.x, p.y);
        }
        this.drawBrush(dt);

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
            this.tweens.add({
                targets: c,
                y: H + 40,
                x: c.x + rand(-80, 80),
                rotation: c.rotation + rand(-8, 8),
                duration: rand(1800, 3200),
                delay: rand(0, 900),
                ease: 'Sine.easeIn',
                onComplete: () => c.destroy(),
            });
        }
        this.time.delayedCall(1200, () => session.emit('finished', undefined));
    }
}
