// 音效：全部用 WebAudio 现场合成，不需要音频文件。
// 浏览器要求用户先有一次点击才能出声，所以在第一次 pointerdown 时调用 unlockAudio()。

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
const MUTE_KEY = 'sort-a-million-muted';
const VOLUME = 0.5;

let muted = (() => {
    try {
        return localStorage.getItem(MUTE_KEY) === '1';
    } catch {
        return false;
    }
})();

export function unlockAudio(): void {
    if (!ctx) {
        try {
            ctx = new AudioContext();
            master = ctx.createGain();
            master.gain.value = muted ? 0 : VOLUME;
            master.connect(ctx.destination);
            noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 1.5, ctx.sampleRate);
            const d = noiseBuf.getChannelData(0);
            for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        } catch {
            ctx = null;
        }
    } else if (ctx.state === 'suspended') {
        void ctx.resume();
    }
}

export function isMuted(): boolean {
    return muted;
}

export function setMuted(m: boolean): void {
    muted = m;
    if (master) master.gain.value = m ? 0 : VOLUME;
    try {
        localStorage.setItem(MUTE_KEY, m ? '1' : '0');
    } catch {
        /* 忽略 */
    }
}

function tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.3, slideTo?: number, delay = 0): void {
    if (!ctx || !master || muted) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(master);
    o.start(t);
    o.stop(t + dur + 0.03);
}

function noise(dur: number, vol: number, freq: number, sweepTo: number): void {
    if (!ctx || !master || !noiseBuf || muted) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.8;
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(master);
    src.start(t);
    src.stop(t + dur + 0.05);
}

// 自动分拣的"嗒"声很密，限流：每 100ms 最多 3 个
let budget = 0;
let budgetT = 0;
function allow(): boolean {
    const now = performance.now();
    if (now - budgetT > 100) {
        budgetT = now;
        budget = 0;
    }
    return budget++ < 3;
}

export const sfx = {
    pick(): void {
        tone(520, 0.06, 'triangle', 0.14, 720);
    },
    /** 手动放进箱子：连击越高音越高 */
    drop(combo: number): void {
        const f = 392 * Math.pow(2, Math.min(combo, 24) / 12);
        tone(f, 0.12, 'triangle', 0.22, f * 1.5);
        tone(f * 2, 0.08, 'sine', 0.07, undefined, 0.02);
    },
    tick(): void {
        if (allow()) tone(880 + Math.random() * 360, 0.035, 'square', 0.02);
    },
    wrong(): void {
        tone(170, 0.2, 'sawtooth', 0.1, 110);
    },
    crate(): void {
        if (!allow()) return;
        tone(330, 0.09, 'square', 0.06);
        tone(495, 0.12, 'square', 0.06, undefined, 0.07);
    },
    gold(): void {
        [0, 4, 7, 12].forEach((s, i) => tone(784 * Math.pow(2, s / 12), 0.18, 'sine', 0.1, undefined, i * 0.05));
    },
    buy(): void {
        tone(660, 0.08, 'triangle', 0.14);
        tone(990, 0.12, 'triangle', 0.14, undefined, 0.06);
    },
    whoosh(): void {
        noise(0.6, 0.18, 400, 1800);
    },
    storm(): void {
        noise(1.3, 0.3, 300, 2400);
        [0, 4, 7, 12, 16, 19, 24].forEach((s, i) =>
            tone(262 * Math.pow(2, s / 12), 0.3, 'triangle', 0.1, undefined, 0.07 * i),
        );
    },
    win(): void {
        [0, 4, 7, 12, 7, 12, 16, 24].forEach((s, i) =>
            tone(392 * Math.pow(2, s / 12), 0.35, 'triangle', 0.13, undefined, 0.12 * i),
        );
    },
};
