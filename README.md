# 强迫症分拣局 · Sort a Million

把一仓库 1,000,000 件乱七八糟的东西分拣到一件不剩的短平快增量游戏。设计见 [GDD.md](GDD.md)。

## 运行

```bash
npm install
npm run dev        # http://localhost:8090
npm run build      # 输出到 dist/，可以直接传到 itch.io / CrazyGames
npm run typecheck
npm run sim        # 平衡模拟：看多久通关（加 -- idle 看半挂机，加 -- --buys 看购买记录）
```

## 操作

- 拖动物件到同色箱子
- 空格：整理风暴（充满后）
- 右侧商店买升级

## 调试

开发模式下浏览器控制台可以用：

```js
__session.state.money = 1e6          // 给钱
__session.state.stormCharge = 9999   // 充满风暴
```

## 改数值

全部在 `src/core/economy.ts`。改完先跑 `npm run sim`，目标是认真玩 45–75 分钟通关。
