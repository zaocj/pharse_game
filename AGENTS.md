# AGENTS.md

## 文档同步规则

- **每次修改游戏代码后，必须同步更新 `GDD.md`**，确保文档与当前实现保持一致。
- 需要重点核对并同步的内容包括但不限于：
  - 核心玩法、操作方式与交互手感（`src/game/GameScene.ts`）
  - 数值配置、升级树、解锁条件与风暴/经济公式（`src/core/economy.ts`）
  - 界面文案与反馈表现（`src/ui/hud.ts`、`src/game/textures.ts`、`src/game/sfx.ts`）
  - 若改动了平衡数值，需同步运行 `npm run sim` 并在 `GDD.md` 中更新对应的模拟结果。
- 如仅为纯重构、注释调整或未改变玩法/数值/表现的改动，可简要确认 `GDD.md` 无需变更。
