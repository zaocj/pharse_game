import Phaser from 'phaser';
import { GameScene, H, W } from './game/GameScene.ts';
import { session } from './session.ts';
import { mountHud } from './ui/hud.ts';
import './style.css';

const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'stage',
    width: W,
    height: H,
    backgroundColor: '#e9e7e1',
    antialias: true,
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: [GameScene],
});

mountHud();

// 开发模式下挂到 window 上，方便在控制台里调试（生产构建不包含）
if (import.meta.env.DEV) Object.assign(window, { __game: game, __session: session });
