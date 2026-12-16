// DOM 界面：顶部积压计数、右侧商店、风暴按钮、通关结算。
// 每 120ms 从 session 读一次数据刷新，商店点击直接调用 core/economy.ts 的 buy()。
import {
    TOTAL_UNITS,
    UPGRADES,
    UPGRADE_IDS,
    buy,
    canBuy,
    costOf,
    currentStormCost,
    fmt,
    fmtTime,
    isMaxed,
    remainingUnits,
    type UpgradeId,
} from '../core/economy.ts';
import { isMuted, setMuted, sfx, unlockAudio } from '../game/sfx.ts';
import { session } from '../session.ts';

const $ = (id: string) => document.getElementById(id) as HTMLElement;

interface Card {
    el: HTMLButtonElement;
    lv: HTMLElement;
    eff: HTMLElement;
    cost: HTMLElement;
    shown: boolean;
}

export function mountHud(): void {
    const shop = $('shop');
    const cards = new Map<UpgradeId, Card>();

    for (const id of UPGRADE_IDS) {
        const el = document.createElement('button');
        el.className = 'card';
        el.hidden = true;
        el.innerHTML = `<span class="name"></span><span class="lv"></span><span class="eff"></span><span class="cost"></span>`;
        (el.querySelector('.name') as HTMLElement).textContent = UPGRADES[id].name;
        el.addEventListener('click', () => {
            unlockAudio();
            if (!buy(session.state, id)) return;
            session.refresh();
            sfx.buy();
            session.emit('bought', id);
            session.save();
            el.classList.remove('bump');
            void el.offsetWidth;
            el.classList.add('bump');
            render();
        });
        shop.appendChild(el);
        cards.set(id, {
            el,
            lv: el.querySelector('.lv') as HTMLElement,
            eff: el.querySelector('.eff') as HTMLElement,
            cost: el.querySelector('.cost') as HTMLElement,
            shown: false,
        });
    }

    // 风暴按钮
    const stormBtn = $('storm') as HTMLButtonElement;
    const stormFill = stormBtn.querySelector('.fill') as HTMLElement;
    const stormInfo = $('stormInfo');
    stormBtn.addEventListener('click', () => session.emit('storm', undefined));

    // 静音
    const muteBtn = $('mute') as HTMLButtonElement;
    const paintMute = () => (muteBtn.textContent = isMuted() ? '声音：关' : '声音：开');
    muteBtn.addEventListener('click', () => {
        setMuted(!isMuted());
        unlockAudio();
        paintMute();
    });
    paintMute();

    // 重置：点两次确认（避免误触）
    const resetBtn = $('reset') as HTMLButtonElement;
    let armed = 0;
    resetBtn.addEventListener('click', () => {
        if (!armed) {
            resetBtn.textContent = '再点一次确认';
            resetBtn.classList.add('armed');
            armed = window.setTimeout(() => {
                armed = 0;
                resetBtn.textContent = '重新开始';
                resetBtn.classList.remove('armed');
            }, 3000);
            return;
        }
        clearTimeout(armed);
        armed = 0;
        resetBtn.textContent = '重新开始';
        resetBtn.classList.remove('armed');
        session.reset();
    });

    // 通关
    const win = $('win');
    const showWin = () => {
        const s = session.state;
        $('winTime').textContent = fmtTime(s.playTime);
        $('winItems').textContent = fmt(s.sortedItems);
        $('winCombo').textContent = String(s.maxCombo);
        $('winStorms').textContent = String(s.stormsUsed);
        win.hidden = false;
    };
    session.on('finished', showWin);
    session.on('reset', () => {
        win.hidden = true;
        for (const c of cards.values()) c.shown = false;
        samples.length = 0;
    });
    $('again').addEventListener('click', () => session.reset());
    if (session.state.finished) showWin();

    // 收入速度：最近 5 秒的平均
    const samples: number[] = [];
    window.setInterval(() => {
        samples.push(session.state.earned);
        if (samples.length > 6) samples.shift();
    }, 1000);

    const remainEl = $('remain');
    const progEl = $('prog');
    const moneyEl = $('money');
    const rateEl = $('rate');
    const clockEl = $('clock');

    function render(): void {
        const s = session.state;
        const st = session.stats;
        const remain = remainingUnits(s);
        remainEl.textContent = `${Math.ceil(remain).toLocaleString('en-US')} 件`;
        progEl.style.width = `${(s.sortedUnits / TOTAL_UNITS) * 100}%`;
        moneyEl.textContent = `$${fmt(s.money)}`;
        const rate = samples.length > 1 ? (samples[samples.length - 1] - samples[0]) / (samples.length - 1) : 0;
        rateEl.textContent = `+$${fmt(Math.max(0, rate))}/秒`;
        clockEl.textContent = fmtTime(s.playTime);

        const stormNeed = currentStormCost(s, st);
        const frac = Math.min(1, s.stormCharge / stormNeed);
        stormFill.style.width = `${frac * 100}%`;
        const ready = frac >= 1 && !s.finished;
        stormBtn.classList.toggle('ready', ready);
        stormBtn.disabled = !ready;
        stormInfo.textContent = ready
            ? `准备就绪 · 按空格 · 收入 ×${st.stormBonus.toFixed(2).replace(/\.?0+$/, '')}`
            : `划扫充能 ${Math.floor(s.stormCharge)}/${stormNeed}`;

        for (const id of UPGRADE_IDS) {
            const c = cards.get(id)!;
            const u = UPGRADES[id];
            const visible = u.visible(s);
            c.el.hidden = !visible;
            if (!visible) continue;
            if (!c.shown) {
                c.shown = true;
                c.el.classList.add('fresh');
            }
            const lv = s.levels[id];
            const maxed = isMaxed(s, id);
            c.lv.textContent = `Lv ${lv}/${u.max}`;
            c.eff.textContent = u.effect(s.levels);
            c.cost.textContent = maxed ? '已满级' : `$${fmt(costOf(id, lv))}`;
            c.el.classList.toggle('ok', canBuy(s, id));
            c.el.classList.toggle('max', maxed);
            c.el.disabled = maxed;
        }
    }

    render();
    window.setInterval(render, 120);
    window.addEventListener('beforeunload', () => session.save());
    document.addEventListener('visibilitychange', () => document.hidden && session.save());
}
