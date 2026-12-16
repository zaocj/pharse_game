// 全局会话：当前存档 + 推导参数 + 一个很小的事件总线（UI 和场景之间通信）
import { clearSave, getStats, loadGame, newState, saveGame, type Stats, type UpgradeId } from './core/economy.ts';

type Events = {
    bought: UpgradeId;
    storm: void;
    reset: void;
    finished: void;
};
type Handler<T> = (payload: T) => void;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const handlers: Record<string, Handler<any>[]> = {};

export const session = {
    state: loadGame() ?? newState(),
    stats: null as unknown as Stats,

    refresh(): void {
        this.stats = getStats(this.state.levels);
    },
    save(): void {
        saveGame(this.state);
    },
    reset(): void {
        clearSave();
        this.state = newState();
        this.refresh();
        this.emit('reset', undefined);
    },

    on<K extends keyof Events>(evt: K, fn: Handler<Events[K]>): void {
        (handlers[evt] ??= []).push(fn);
    },
    emit<K extends keyof Events>(evt: K, payload: Events[K]): void {
        for (const fn of (handlers[evt] ?? []) as Handler<Events[K]>[]) fn(payload);
    },
};

session.refresh();
