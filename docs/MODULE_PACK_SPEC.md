# CoC 7th AI-KP Engine — 通用模组包规范 (`MODULE_PACK_SPEC v1.0.0`)

本引擎采用**“引擎与模组彻底解耦”**架构。引擎代码（`packages/*`）不包含任何特定模组的剧情、人物、地图或硬编码规则；所有模组内容均以独立的 **Module Pack** 目录形式存放在 `modules/<pack-id>/` 下，启动时由后端自动扫描并通过 `@coc-kp/shared` 的 Zod Schema 严格校验加载。

> **核心原则**：只要按本规范整理目录与 JSON 数据，无需改动一行引擎代码，即可直接游玩任何现代、1920s、密室、沙盒、秘密团或循环机制的 CoC 7th 模组。

---

## 1. 标准目录结构

```text
modules/<pack-id>/
├── manifest.json                  # 必填：模组元信息、L0公开车卡须知、初始时钟、幕目录与文件索引
├── data/
│   ├── maps.json                  # MapAsset[]：总图与室内图元数据、迷雾区、动态叠加层
│   ├── locations.json             # MapLocation[]：地点节点、坐标、子区域空间拓扑、多维状态覆写
│   ├── npcs.json                  # NpcEntity[]：具名 NPC 与怪物属性、性格台词、日程、隐藏动机
│   ├── clues.json                 # ClueEntity[]：线索、证言、神话典籍及阅读/检定/SAN 规则
│   ├── items.json                 # ItemEntity[]：武器、钥匙、道具、遗物及标签（如 enchanted）
│   ├── spells.json                # SpellEntity[]：模组涉及的法术与施放/学习代价
│   ├── events.json                # SceneEvent[]：开局导入、强制主线节点、危机事件、支线、转场与结局
│   ├── companions.json            # CompanionProfile[]：可选 AI 队友独立视野档案与协查邀约
│   ├── rules.json                 # ModuleRulesFile：自定义追踪器、通用规则钩子、KP 文风与全局防泄密词表
│   └── background.json            # ModuleBackgroundSlice[]：按剧透等级与幕分片的背景设定
└── assets/
    └── maps/
        ├── map_dimensions.json    # 可选辅助：各图宽高像素索引
        ├── public/                # 仅放允许向玩家客户端提供的底图与平面图
        └── kp_internal/           # 仅供制作/编排期参考的 KP 底图；服务端静态路由强制拒绝访问
```

---

## 2. 防剧透与信息隔离规范（L0 – L3）

引擎通过四级 `spoilerTier` 与 `unlockCondition` 实现**物理层 + 上下文层双重防剧透**：

| 等级 | 含义 | 可见范围 |
| :--- | :--- | :--- |
| **`L0`** | 开团前完全公开的信息（时代背景、公开车卡须知、公开地标） | 随时可下发前端 UI |
| **`L1`** | 调查员可通过常规探索获得的现场信息、公开线索与基础人设 | 仅在满足 `unlockCondition`（或获取对应线索/到达地点）后下发前端 |
| **`L2`** | 深层阴谋、NPC 隐藏议程、未揭示机制 | 永远不下发前端；仅在当前幕允许（`act.maxKpSpoilerTier >= L2`）时注入 KP 后台上下文 |
| **`L3`** | 终极世界观反转与终局核心黑幕 | 永远不下发前端；**在早期幕中物理裁剪出 KP 上下文**，彻底杜绝大模型在语气中隐性剧透 |

### 强制安全规则
1. **`manifest.json` 面向前端只暴露 L0 字段**：`publicSummary` 与 `playerCreationGuide` 必须保证 **0% 剧透**，绝不透露任何未开团前的反转机制、隐藏势力或终局条件。
2. **动态别名防剧透**：对名称本身即剧透的地点（`MapLocation`）或房间（`SubAreaNode`），必须配置 `publicAlias`（如 `"某处旧宅"`）与 `revealTrueNameCondition`，未满足条件前前端与大地图均只显示别名。
3. **叙事防泄密词表（`redactRules`）**：在 `rules.json` 的 `globalRedactRules` 或各 `act.redactRules` 中声明元术语黑名单与解锁条件（`allowIfFlag` / `allowIfCondition`），引擎的 POV Firewall 将在输出给玩家前校验拦截。

---

## 3. 地图资产与空间拓扑规范

### 3.1 物理隔离
- 放入 `assets/maps/public/` 且在 `data/maps.json` 中声明 `visibility: "public"` 的图片，才允许通过 `/api/modules/:moduleId/maps/:mapId` 下发前端。
- 放入 `assets/maps/kp_internal/` 或声明 `visibility: "kp_only"` 的图片，**严禁暴露给前端**，仅用于模组作者在开发期对照标定坐标。

### 3.2 归一化坐标与多图复用
- 所有大地图标点（`overworldCoord`）、叠加层线条（`overlayLayers`）、迷雾多边形（`fogZones`）均采用 **`[0, 1] × [0, 1]` 归一化坐标**（`x = pixelX / width`, `y = pixelY / height`），与显示缩放无关。
- **一图多用**：多个 `MapLocation` 可指向同一个 `interiorMapAssetId`（例如多座结构相似的工厂），通过 `interiorDisplayTitle` 在前端动态展示当前地点标题。
- **暗黑滤镜**：对白底黑线的黑白平面图，将 `invertForDarkMode` 设为 `true`，前端自动渲染为暗色蓝图风格。

### 3.3 纯文本空间拓扑（关键！）
大模型无法直接看见前端渲染的平面图。因此，每个可探索的室内房间（`SubAreaNode`）**必须**编写清晰的 `spatialDescription`（方位、入口、家具/机关位置）和 `connectedSubAreaIds`（邻接房间 ID 数组），必要时写明 `lockRule` 与 `requiredItemIds`，确保 KP 叙事与玩家看到的平面图 100% 一致、不发生图文穿帮。

---

## 4. 多维状态条件与覆写 (`StateCondition` & `StateOverride`)

为避免沙盒、多日时间线或循环类模组出现“跨天/跨层串戏”，所有地点（`MapLocation`）、子区域（`SubAreaNode`）、NPC 日程（`NpcEntity.schedule`）、事件（`SceneEvent`）和规则钩子（`RuleHookDef`）均复用同一套声明式 `StateCondition`：

- 时间与章节维度：`actId`、`day` / `dayGte` / `dayLte`、`timeSlot`、`minuteGte` / `minuteLte`
- 世界与循环维度：`worldLayer`（字符串枚举，默认 `"default"`）、`loopCount` / `loopCountGte` / `loopCountLte`
- 状态维度：`flagsAll` / `flagsAny` / `flagsNone`、`cluesAll` / `cluesNone`、`itemsAll`、`locationIs`、`countersGte` / `countersLte`、`trackersGte` / `trackersLte`、`npcAlive` / `npcDead`、`companionTrustGte`

**装配语义**：引擎每回合对 `stateOverrides` 按顺序求值，**仅将当前命中的有效文本注入 KP 上下文**；未命中的未来日期或平行层描述不会进入 LLM 视野。

---

## 5. 自定义追踪器与通用规则钩子 (`data/rules.json`)

CoC 模组常包含特色房规。严禁为单一模组修改引擎源码，请使用以下两种声明式扩展：

1. **`customTrackers` (`CustomTrackerDef[]`)**：
   - 定义任意数值/布尔/枚举/列表型模组追踪器（例如：污染度、成瘾计数、倒计时压力、势力声望、异常共生计数）。
   - 支持配置 `visibleToPlayer`（是否在侧边栏展示）与 `thresholds`（达到阈值时自动注入 `kpDirective` 或执行 `StateEffect`）。
2. **`ruleHooks` (`RuleHookDef[]`)**：
   - 在 11 个标准引擎生命周期触发点（`on_turn_start`、`on_time_advance`、`on_location_enter`、`on_check_before`、`on_check_after`、`on_damage_before`、`on_player_death`、`on_san_loss`、`on_item_use`、`on_act_transition`、`on_loop_reset`）挂载通用动作：
     - `periodic_penalty`：按小时/时间间隔递增检定惩罚或属性扣减；
     - `death_interceptor`：拦截角色死亡并执行特定 SAN 检定、复活或状态跳转；
     - `damage_resistance`：声明特殊破防标签（如要求武器包含 `enchanted` 标签）；
     - `check_modifier`：在特定条件下自动调整检定难度或增减奖惩骰；
     - `ending_switch`：记录关键分歧开关；
     - `custom_directive`：按条件向 KP 注入确定性规则提醒。

---

## 6. AI 队友独立视野档案 (`data/companions.json`)

当多人秘密团需要支持“单人玩家 + AI 队友”游玩时，为每位 AI 队友配置一条 `CompanionProfile`：

- **`publicPersona` & `speechStyle`**：对外形象与说话质感。
- **`privateKnowledge` & `privateSecrets`**：仅该队友子代理可见的个人经历与藏牌（通过 `minTrustToHint` / `minTrustToReveal` 控制阶梯摊牌）。
- **`forbiddenKnowledge`**：明确列出该队友**不知情**的黑幕或玩家秘密，子代理提示词会将其作为硬约束隔离。
- **`offlineBeats`**：分头行动期间由引擎按 `WorldClock` 静默推进的个人进展。
- **`cooperativeHooks`（协查邀约）**：在合适时机通过 BP 机、电话或留条向玩家发出协查邀请，引导单人玩家自然介入队友支线、提升信任并获取关键拼图，既避免主角边缘化，又防止真结局死锁。

---

## 7. 增量分阶段交付（Phase 1 / 后续章节无缝衔接）

大型战役模组可分阶段编译交付，无需改动已有存档：
- 在 `manifest.json` 的 `acts` 数组中，将已编译完成的幕设为 `playable: true`，尚未编译的后续幕设为 `playable: false`；
- 在当前最后一个可玩幕设置 `phaseEndNotice`（例如：“第一幕已完整通关，您的存档与人物状态已安全保留，解锁后续章节模组数据后可无缝续玩。”）；
- 当玩家抵达该幕收束条件时，引擎自动保存里程碑快照并优雅展示收束提示，等待模组包热更新后继续推进。

---

## 8. 校验方式

所有数据文件均对应 `@coc-kp/shared` 导出的 `LoadedModulePackSchema`（Zod）。编译或修改模组包后，务必运行引擎校验脚本确保：
1. Schema 字段类型 100% 合法；
2. 所有交叉引用（`locationId`、`subAreaId`、`interiorMapAssetId`、`npcId`、`clueId`、`itemId`、`spellId`）无悬空 ID；
3. `public/` 地图均存在且无 `kp_only` 路径混入公开字段；
4. 所有 `L0` 字段与 `publicAlias` 不含 `globalRedactRules` 敏感词。
