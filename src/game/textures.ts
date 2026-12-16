// 运行时用 Graphics 生成全部贴图：不需要任何图片素材。
// 物件画成白色 + 浅灰阴影 + 灰描边，运行时 setTint 上色（乘法），阴影和描边会自然变成深一档的同色。
import Phaser from 'phaser';

export const SHAPES = ['circle', 'square', 'tri', 'diamond', 'hex'] as const;
const S = 32; // 物件贴图尺寸

function poly(g: Phaser.GameObjects.Graphics, pts: [number, number][], fill: boolean): void {
    const v = pts.map(([x, y]) => new Phaser.Math.Vector2(x, y));
    if (fill) g.fillPoints(v, true);
    else g.strokePoints(v, true, true);
}

function regular(cx: number, cy: number, r: number, n: number, rot: number): [number, number][] {
    const out: [number, number][] = [];
    for (let i = 0; i < n; i++) {
        const a = rot + (i / n) * Math.PI * 2;
        out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return out;
}

function star(cx: number, cy: number, r1: number, r2: number): [number, number][] {
    const out: [number, number][] = [];
    for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i / 10) * Math.PI * 2;
        const r = i % 2 === 0 ? r1 : r2;
        out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return out;
}

function shapePath(g: Phaser.GameObjects.Graphics, shape: (typeof SHAPES)[number], fill: boolean, inset = 0): void {
    const c = S / 2;
    switch (shape) {
        case 'circle':
            if (fill) g.fillCircle(c, c, 12 - inset);
            else g.strokeCircle(c, c, 12 - inset);
            break;
        case 'square':
            if (fill) g.fillRoundedRect(5 + inset, 5 + inset, 22 - inset * 2, 22 - inset * 2, 5);
            else g.strokeRoundedRect(5 + inset, 5 + inset, 22 - inset * 2, 22 - inset * 2, 5);
            break;
        case 'tri':
            poly(g, [[c, 4 + inset * 1.5], [29 - inset, 27 - inset * 0.7], [3 + inset, 27 - inset * 0.7]], fill);
            break;
        case 'diamond':
            poly(g, regular(c, c, 13 - inset, 4, -Math.PI / 2), fill);
            break;
        case 'hex':
            poly(g, regular(c, c, 13 - inset, 6, 0), fill);
            break;
    }
}

export function makeTextures(scene: Phaser.Scene): void {
    if (scene.textures.exists('it-circle')) return;
    const g = scene.add.graphics();

    for (const shape of SHAPES) {
        g.clear();
        // 底色（阴影色），再叠一层偏上的白色，做出一点体积感
        g.fillStyle(0xd4d4d4, 1);
        shapePath(g, shape, true);
        g.fillStyle(0xffffff, 1);
        g.save();
        g.translateCanvas(-1, -1.5);
        shapePath(g, shape, true, 2.5);
        g.restore();
        g.lineStyle(2, 0x8a8a8a, 1);
        shapePath(g, shape, false);
        g.generateTexture(`it-${shape}`, S, S);
    }

    // 金色星星（不着色）
    g.clear();
    g.fillStyle(0xc98a00, 1);
    poly(g, star(16, 17, 15, 6.5), true);
    g.fillStyle(0xffcf3a, 1);
    poly(g, star(16, 16, 12.5, 5.5), true);
    g.fillStyle(0xfff3b0, 1);
    g.fillCircle(12, 12, 2.5);
    g.generateTexture('gold', S, S);

    // 磁力吸盘
    g.clear();
    g.fillStyle(0x000000, 0.18);
    g.fillEllipse(22, 38, 30, 8);
    g.fillStyle(0x2b2d33, 1);
    g.fillCircle(22, 20, 16);
    g.fillStyle(0x45484f, 1);
    g.fillCircle(22, 18, 12);
    g.fillStyle(0xffd23f, 1);
    g.fillCircle(22, 18, 6);
    g.fillStyle(0x2b2d33, 1);
    g.fillCircle(22, 18, 2.5);
    g.generateTexture('magnet', 44, 44);

    // 纸箱
    g.clear();
    g.fillStyle(0xa8743a, 1);
    g.fillRoundedRect(0, 4, 40, 30, 3);
    g.fillStyle(0xc9935a, 1);
    g.fillRoundedRect(0, 0, 40, 30, 3);
    g.fillStyle(0xe8d3a8, 1);
    g.fillRect(16, 0, 8, 30);
    g.generateTexture('crate', 40, 34);

    // 风扇
    g.clear();
    g.fillStyle(0x33363e, 1);
    g.fillCircle(28, 28, 27);
    g.fillStyle(0xbfc3cc, 1);
    for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const pts: [number, number][] = [
            [28, 28],
            [28 + Math.cos(a - 0.35) * 22, 28 + Math.sin(a - 0.35) * 22],
            [28 + Math.cos(a + 0.25) * 23, 28 + Math.sin(a + 0.25) * 23],
        ];
        poly(g, pts, true);
    }
    g.fillStyle(0xffd23f, 1);
    g.fillCircle(28, 28, 5);
    g.generateTexture('fan', 56, 56);

    // 粒子
    g.clear();
    g.fillStyle(0xffffff, 1);
    g.fillCircle(5, 5, 5);
    g.generateTexture('dot', 10, 10);
    g.clear();
    g.fillStyle(0xffffff, 1);
    g.fillRect(0, 0, 8, 8);
    g.generateTexture('confetti', 8, 8);

    g.destroy();
}
