# 异常回收局 · Anomaly Haul

> A solo top-down extraction shooter where **the loot is alive**. You go in with a sidearm and nothing else; every anomaly you pick up is both your build and a rule you have to obey. The more it is worth, the harder it is to walk out with.

单人俯视角的搜打撤。你只带一把配枪进去——没有改枪、没有弹药经济，战斗力全在路上捡：收容舱里的**活体奇物**背上就生效，每件是一个增益，外加一条必须守的**收容规程**。

- **战利品即构筑**：背包只有 3 格，背哪几件就是这一局的打法。
- **奇物是规程，不是词条**：「别停步，否则它尖啸」「每开一枪堆热量，满了就地熔毁」「正面弹反子弹，背后挨打翻倍」。规程之间会打架，也会和撤离本身打架——滑索要站定按住 3 秒，而你背着一件站定 1.6 秒就把你冻住的东西。
- **未知 → 已知**：没带出去过的奇物，规程是 `[数据删除]`。背上才知道它要你怎样，带出去才写进图鉴。
- **隔离箱**：放进去的奇物增益和规程一起停摆，阵亡也带得回来。只有一格。
- **越值钱越要命**：外围是稳态奇物，金库是灾级；开灾级的舱，回收队立刻出发。局外的军械库只卖「多一种选择」（多一格、多一只箱、多一条路），不卖诅咒打折。

目前是第一个可玩的竖切（M1）：一张设施地图、14 件奇物（每局随机摆 8 件）、5 种敌人、3 + 1 条撤离路线、局外的图鉴和军械库。规则、数值和验收数据见 [docs/设计.md](docs/设计.md)。

## 怎么跑

需要 Node ≥ 22、pnpm 10，和支持 WebGPU 的浏览器（桌面版 Chrome / Edge）。

```sh
git clone --recurse-submodules https://github.com/LSP-Game-Studio/anomaly-haul.git
cd anomaly-haul
pnpm install
pnpm dev          # http://localhost:5181
```

> **引擎是私有子模块。** `engine/` 指向工作室自研的 WebGPU 引擎 dreamengine（私有仓库），没有权限的话子模块拉不下来，也就构建不了。规则内核（`packages/kernel`）和机器人模拟（`tools/sim`）不依赖引擎，但工作区的安装步骤需要它在。

操作：`WASD` 移动 · 鼠标瞄准、左键开火 · `空格` 冲刺 · `E` 交互（开舱、开箱、拉闸、滑索要站定按住）· `R` 换弹 · `Q` 急救针 · `G` 诱饵 · `1–4` 把背包里那一件放进隔离箱 · `Shift+1–4` 丢下 · `Z / X` 从隔离箱取回。

地址参数：`?seed=7` 固定种子 · `?mute=1` 静音 · `?fresh=1` 不读存档。

画面右下角的小字是版本号（`轮次 · 提交`），点一下复制；反馈问题时带上它。线上的 `/build.json` 是同一个版本号。开新一轮只改仓库根 `package.json` 的 `"round"`。

线上试玩：<https://anomaly.lspstudio.app>（手动发布：`pnpm deploy:web`，发布地址和密钥放在本机的 `~/.lsp-games.env`，见 `scripts/deploy-site.mjs` 的文件头）。

## 检查

```sh
pnpm check                       # 类型检查 + 内核的单元测试（每条规程一个测试）
pnpm sim                         # 机器人打几百局，出验收表（撤离率、时长、每条规程咬不咬人）
node apps/web/qa/raid.mjs        # 无头 Chrome 照剧本打一局：开舱 → 触发规程 → 撤离 → 结算 → 图鉴 → 军械库
node apps/web/qa/gallery.mjs     # 把各种预警线、特效、场景一样样摆出来截图
```

截图存在 `apps/web/qa/out/`（不入库）。

## 仓库结构

| 目录 | 内容 |
|---|---|
| `packages/kernel` | 规则内核：60 Hz 定步长、确定（同种子同输入同结果）、不碰 DOM。地图（格子、视线、寻路）、一局的模拟、奇物的规程、局外存档 |
| `packages/game` | 画面、界面、声音、输入：把内核接到引擎上。界面全部由显卡画（`@dream/ui`），整页只有一张画布 |
| `apps/web` | 网页入口和自检脚本 |
| `tools/sim` | 机器人和模拟：和真人走同一个 `step(input)`，调平衡、出验收数据用 |
| `engine/` | dreamengine（子模块，私有） |
| `docs/设计.md` | 规则、数值、模拟的验收表、没定的问题 |

人形角色没有美术资产：用的是引擎里按标准骨架现搭的人台（`buildMannequin`）和程序化的持枪动作；音效是 WebAudio 现合成的。
