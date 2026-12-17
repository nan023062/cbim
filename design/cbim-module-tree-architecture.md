# CBIM 业务模块树与增量编译架构改造方案

本文是 CBIM 客户端向 **AI 原生工程管理软件**演进的全局架构改造方案（目标设计，待分阶段实施）。

核心取舍只有一条：**客户端业务树不再维护平行的 JSON 副本，而是直接读写项目目录中的 `.cbim/`，与 CBIM 插件采用同一套模块存储、结构协议、签认机制和增量编译标准。**

相关配套文档：[核心系统设计](core-system-design.md) · [工作区编码与增量编译检查](workspace-compilation.md) · [资源体系设计](resource-system.md) · [桌面交互设计规范](desktop-ux-spec.md)

---

## 一、设计目标与核心不变式

CBIM 围绕两条正交轴组织软件与数字内容工程，实现 **“人定结构、Agent 团队做细节、人不看细节也能掌控巨型项目”**：

| 维度 | 核心建模 | 职责与边界 | 可移植性 |
| --- | --- | --- | --- |
| **能力维度（员工组织树）** | `Organization → Team → Agent` | 每个 Agent 建模为特定领域与经验的专业员工；团队沉淀可继承的岗位 Skill 与工具需求 | **跨项目可移植**：剥离项目记忆与本机凭据后，整棵组织树或单个员工可直接导入其他项目 |
| **业务维度（工程模块树）** | 虚拟程序集树（`目录 + .cbim/`） | 从宏观到微观分层拆分；每层内节点单一职责、兄弟节点按声明单向依赖；拥有对外契约、依赖关系、决策/纠正记录与模块 Lint | **随项目演进**：结构图即真实工程边界，支持模板导出，但运行时直接锚定项目目录树 |

### 五条不可违背的系统不变式

1. **允许局部膨胀，禁止依赖混乱**：模块宁少勿碎，内部可以很大很复杂，膨胀可以通过局部治理或架构师决定拆分来消化；但跨层越界、循环依赖和穿透内部实现会一点带全，必须被编译系统当场拦住。
2. **模块树永远与目录树一致**：一个模块就是一个目录加它的 `.cbim/`，只拥有目录内尚未分给子模块的文件；子模块目录一定位于父模块目录内。父模块是纯容器，绝不依赖自己的子模块。
3. **结构由人确认，细节由 Agent 执行**：执行 Agent 可以在模块内部放手实现，也可以写下结构改动**提议**并说明理由（`why`）；但在架构师确认前，已确认的层级与依赖规则继续生效，执行 Agent 不能静默改结构绕过门禁。
4. **依赖关系 + 模块 Lint = 工程编译系统**：静态依赖校验保障结构不腐化，模块级与祖先级 Lint 保障代码、配置、美术/动画等各类产物符合业务与质量标准。
5. **双条件停机门禁（目标完成 + 增量编译成功）**：Office 拆解并派发任务（`agent + 模块列表 + 需求和目标`）后，任务执行结束**必须**触发被修改模块的增量编译；只有**目标达成**且**增量编译通过**，任务才允许停下并标为 `completed`。

---

## 二、统一存储与协议（直接复用 CBIM 插件 `.cbim/`）

客户端业务树直接以 CBIM 插件 `format: 4` 的 `.cbim/` 布局作为唯一权威存储，使桌面客户端、CLI（`node .cbim/cbim.cjs`）和外部 AI 工具操作的是同一份结构事实，彻底消除双源漂移。

### 2.1 项目目录 `.cbim/` 统一布局

| 位置 | 权威内容 | 所有者与读写规则 |
| --- | --- | --- |
| `<项目>/.cbim/project.json` | 工程根声明：`name / summary / format(4) / architects / layers / loose / ignore / roots / resolvers / governance` | 与 CBIM 插件共享；结构字段由架构师签认 |
| `<项目>/.cbim/confirmed.json` | 架构师 Ed25519 签认的结构快照、各模块确认态及 `improve` 模式的已知问题基线（`known`） | 仅由架构师确认流程写入，任何执行 Agent 不得直接篡改 |
| `<项目>/.cbim/history/` | 结构变更确认与驳回的演进记录 | 随架构师确认/驳回自动追加，入库追踪 |
| `<项目>/.cbim/lint-baseline.json` | 各模块接入时的历史 Lint 基线（只许变好：旧问题列出不拦，新问题必拦） | 仅在明确整理/确认基线时更新 |
| `<项目>/.cbim/local/` | 检查结果缓存、临时提议上下文、运行期中间产物 | `.gitignore` 忽略，不入库 |
| `<模块目录>/.cbim/module.json` | 虚拟程序集声明：`name / summary / kind / layer / group / public / dependsOn / checks / checkGap / layers / arrange / exports / template / mode / risk` | 业务树节点的唯一定义；Agent 可提交提议写入，确认前按提议态标记 |
| `<模块目录>/.cbim/KNOWLEDGE.md` | 模块知识：`职责`、`不负责`、`设计意图`、`契约`、`刻意行为`、`标准`、`工作流`、`决策与纠正记录`、`验证` | 模块上下文入口；改公开面行为同步改契约，被纠正时沉淀 `lesson` |
| `<项目>/.cbim/cability/` | **能力维度员工组织树**：团队、岗位、职责、岗位 Skill 与通用经验配置（不含项目记忆与本机凭据） | 客户端组织架构页与主助理读写，与模块树签名隔离 |
| `<项目>/.cbim/client/` | 客户端项目扩展数据：资源引用、定时任务定义、项目级非结构工作约定（如默认审批策略） | 放独立子目录，在 `project.json` 中登记为 `loose` 或忽略，避免干扰模块文件归属与插件校验 |

> **与旧布局的关系（迁移原则，不做双写）**：
> - 旧设计中的 `<项目>/.cbim/bussinss/business.json` 与 `src/resource/project-architecture.ts` 扫描的 `.cbim/workspace/module.json` 正式退役。
> - 打开包含旧 `bussinss/business.json` 的历史项目时，提供一次性显式导入迁移，将物理目录节点转换为对应目录的 `.cbim/module.json` 与 `KNOWLEDGE.md`，并将旧文件归档标记，运行时绝不再双写。

### 2.2 虚拟程序集的核心规则（与 CBIM 插件保持 100% 一致）

- **每级自定子模块排列**：支持分层（`layers` + `uses` + `within`）、平铺（默认，兄弟间按 `dependsOn` 单向无环依赖）和仅归类（`arrange: "group"`）。
- **最近共同上级判定**：任意两个模块间的引用是否合法，在其最近共同上级那一级的层/兄弟规则下判定。
- **公开面与可见性封装**：外部调用方只能访问目标模块 `public` 声明的入口文件，以及父模块 `exports` 对外公开的子模块；子模块跨出父模块的依赖不得超出父模块 `dependsOn` 声明上限。
- **渐进管控与风险分级**：
  - 管控模式 `mode`：`strict`（全拦）/ `improve`（只许变好，已有问题记基线不拦，新问题拦）/ `observe`（只观察不拦）。往严改即刻生效，往松改需架构师确认。
  - 风险等级 `risk`：`low` / `medium` / `high`。等级越高要求的知识与自动 Lint 越齐（高风险要求写齐职责、不负责、设计意图、契约、验证且具备自动 Lint），缺口直接作为验收问题上报。

---

## 三、能力维度：可跨项目移植的员工树边界

为确保员工组织树能够真正跨项目复用，数据模型明确区分三层归属：

| 层次 | 存储内容 | 存储位置 | 跨项目移植时是否带走 |
| --- | --- | --- | --- |
| **员工本体（可移植资产）** | 团队结构、岗位定位（`position`）、岗位/团队 `skills`、所需连接器类型、领域通用经验（跨项目 `lessons` / 审查清单） | `<项目>/.cbim/cability/` 及资源市场模板 | **带走** |
| **本机执行绑定** | 引擎版本选择、模型供应商配置、API 密钥、连接器账号授权 | 用户目录 `~/.cbim/` 与系统安全凭据区 | **不带走**（目标机器自行绑定） |
| **项目记忆与现场状态** | Office 对话历史、项目内任务记录、Git worktree 现场、项目特有业务知识（各模块的 `.cbim/KNOWLEDGE.md`） | 项目 `.cbim/` 模块知识与运行态缓存 | **不带走**（随项目留存） |

当新项目导入一套员工组织树后，员工立即带着专业领域能力上岗，项目知识则通过每次任务派发时按目标模块列表动态注入。

---

## 四、Office 任务拆解与增量编译闭环

### 4.1 端到端协作与编译闭环

```mermaid
flowchart TD
    U[用户向主 Office 提出目标] --> A[主助理读取组织树与模块结构图]
    A --> P["拆解为任务批: Agent + 模块列表 + 需求与验收目标 + dependsOn"]
    P --> S[OfficeTaskManager 校验 DAG 并调度就绪任务]
    S --> C["按任务装配上下文: 员工 Skill + 目标模块 KNOWLEDGE + 依赖模块公开面"]
    C --> E[员工 Agent 在任务工作树中编码或修改产物]
    E --> D["扫描真实文件 diff, 归属到被修改模块集合 M_changed"]
    D --> K["计算增量编译范围: M_changed + 祖先容器链 + 公开面受影响下游"]
    K --> B["执行增量编译: 结构依赖检查 + 模块与祖先 Lint"]
    B --> G{"目标完成 且 编译通过?"}
    G -->|编译失败 且 未超返修预算| R[将结构化诊断回灌同一 Agent 返修]
    R --> E
    G -->|目标未完成 / 超预算 / 遇待确认结构阻塞| H["任务转 suspended, 上报主助理与架构师"]
    G -->|两者同时满足| OK["任务转 completed, 解锁下游任务"]
```

### 4.2 任务契约升级（从单工作区到模块列表）

单条 Office 任务的核心契约调整为：

- `id`：任务唯一标识
- `agentId`：执行该任务的员工岗位 ID（主助理按能力维度匹配）
- `moduleIds: readonly string[]`：本次任务授权并聚焦的业务模块路径列表（取自 `.cbim/` 模块树，如 `["src/framework/business", "src/logic/projects"]`）
- `goal` & `acceptanceCriteria`：需求说明与可核查的目标完成标准
- `dependsOn: readonly string[]`：任务间先后依赖，提交整批任务图时拒绝缺依赖或成环
- `compilation`：任务级编译状态机（`idle` → `compiling` → `passed` | `failed` | `blocked_by_structure`），保存最近一次增量编译范围、诊断列表与返修轮次

### 4.3 执行期上下文与写边界（不看全仓细节）

1. **按需读图**：主助理先看顶层结构图，按职责展开相关分支选出 `moduleIds`，不把整仓代码读进上下文。
2. **员工上下文最小化**：成员 Agent 启动前自动注入：
   - 自身岗位与祖先团队的 `position` + `skills` + 通用经验；
   - `moduleIds` 中每个模块的 `module.json` 与 `KNOWLEDGE.md`（优先「纠正过的错误」「刻意行为」「契约」「标准」「工作流」）；
   - `moduleIds` 直接依赖模块的**公开面摘要与契约**（不含依赖模块内部实现）。
3. **写边界与结构提议**：成员默认只能在 `moduleIds` 对应的模块目录内写入产物；若发现现有边界装不下或需新增依赖，只能通过结构提议工具写下 `change` + `why`，不得绕过规则直接修改其他模块内部文件。

### 4.4 增量编译的范围、顺序与门禁规则

任务中 Agent 声称完成一轮实现后，由宿主/Office（而非 Agent 自行口头宣称）强制执行增量编译：

1. **真实改动归属**：基于工作树真实文件变更（新增、修改、删除、重命名），按“最近带 `.cbim/module.json` 的祖先目录”映射到实际被修改模块集合 `M_changed`（删除与移动同时保留原归属模块）。
2. **受影响编译范围**：
   - **自身集合**：`M_changed`（即使 Agent 越界触碰了 `moduleIds` 之外的文件，也会如实纳入检查并直接报错）；
   - **祖先容器链**：`M_changed` 到项目根的所有祖先模块（检查父级分层、兄弟单向依赖、父级依赖上限、以及挂在父节点的跨子模块规则）；
   - **下游消费者**：若某变更触及模块的 `public` 公开面、契约或 `exports`，将声明依赖它的直接下游模块加入增量编译范围。
3. **执行顺序与两半检查**：
   - **结构编译**：检验跨层违规、依赖成环、未声明依赖、绕过 `public` / `exports`、超出上级 `dependsOn` 上限、风险等级规格缺口、以及是否触犯未确认结构边界；
   - **模块 Lint 编译**：自底向上（变更叶子模块 → 祖先容器 → 受影响下游）运行各模块 `module.json` 中登记的 `checks`；默认复用内容哈希未变的有效回执，遇到 `lint-baseline.json` 中既有基线项只展示不阻断，**任何新增失败立刻阻断**；`slow` 慢检在任务终验收/合并门禁阶段执行。
4. **双条件停机与返修闭环**：
   - **编译失败**：任务不得进入 `completed`；系统生成结构化诊断（违规类别、模块、规则 ID、文件与行号、实际值与期望值），回灌给同一 Agent 进入下一轮返修，直至编译通过或达到返修上限。
   - **结构提议阻塞**：若任务包含尚未被架构师确认的越权结构提议（例如新增跨层依赖或改松管控），编译门禁明确标记 `blocked_by_structure`，任务暂停为 `suspended` 并汇总待确认清单给架构师审阅。
   - **异常与环境故障**：Lint 命令缺失、环境故障或超时绝不视为通过，记为执行失败并暂停待恢复。

---

## 五、分层架构改造映射（As-Is → To-Be）

本方案严格遵守 [06《架构设计原则和工程结构规范》](../ainative/docs/06-架构设计原则和工程结构规范.md) 与 [src 九层架构](../src/ARCHITECTURE.md)，只让 `resource` 碰 `.cbim/` 磁盘协议，让 `framework` 保持纯领域规则与端口，`logic` 负责编排用例，`bridge` 负责受限通信与工具门禁，`view` 负责架构视角呈现。

| 分层 | 当前实现（As-Is） | 目标改造（To-Be） | 关键边界与解债 |
| --- | --- | --- | --- |
| `src/core` | 原子文件 IO、哈希、序列化等通用技术机制 | 保持无业务身份，按需补齐子进程超时与输出截断基础能力 | 不引入任何 CBIM 业务概念 |
| `src/framework` | [project.ts](../src/framework/business/project.ts) 仅支持 `WorkspaceTree` 目录查找与 Workflow 继承；[task-manager.ts](../src/framework/office/task-manager.ts) 仅支持单 `workspaceInstanceId` 且执行完即 `completed` | 1. `framework/business` 升级为**模块树领域模型与编译范围规划器**（`ModuleNode / ModuleTree / CompileScope / CompileDiagnostic / ModuleCompilerPort`）<br>2. `framework/cability` 明确员工可移植资产与项目记忆边界<br>3. `framework/office` 的 `OfficeTask` 升级为 `moduleIds[]` + `compilation` 状态机，`OfficeTaskManager` 在执行完成后强制经过注入的编译门禁，不允许绕过编译进入 `completed` | 纯领域模型与端口，不直接读盘、不依赖 `cbim.cjs` 具体进程 |
| `src/resource` | [project-architecture.ts](../src/resource/project-architecture.ts) 扫描旧 `.cbim/workspace/module.json`；尚无 `.cbim/` 插件协议适配器 | 1. 新增 `resource/cbim/`：实现与 CBIM 插件 `format: 4` 完全一致的 `.cbim/` 读写、图构建、结构校验、Lint 调度与 `confirmed.json` 签认校验<br>2. 提供旧 `.cbim/bussinss/` 与 `.cbim/workspace/` 一次性迁移导入器<br>3. 退役旧 `.cbim/workspace/module.json` 扫描 | **顺带解债**：拆除 `src/resource/connectors/connector-packages.ts → src/logic` 越层依赖 |
| `src/logic` | [business-contract.ts](../src/logic/projects/business-contract.ts)、[business-directory.ts](../src/logic/projects/business-directory.ts)、[project-trees.ts](../src/logic/projects/project-trees.ts) 读写 `.cbim/bussinss/business.json`；[office-dispatch.ts](../src/logic/projects/office-dispatch.ts) 单工作区派发、无编译回环 | 1. `BusinessDirectory` 改接 `resource/cbim/`，提供 `Map / Read / Propose / Confirm / Reject / Check`，严格区分“架构师确认”与“Agent 提议”<br>2. `ProjectTrees` 仅保留 `.cbim/cability/` 员工树读写，移除 `.cbim/bussinss/` 写入<br>3. `OfficeDispatch` 支持批量任务图提交（打通 `cbim_office_plan` → `SubmitGraph`）、多模块上下文装配、基于 Git worktree diff 的增量编译触发与自动返修循环 | **顺带解债**：拆除 `src/logic/engines/catalog/supported-engines.ts → src/engine-plugins` 反向依赖环 |
| `src/bridge` | [office-tools.ts](../src/bridge/server/desktop/office-tools.ts) 中 `cbim_project_write` 直接改业务树；`cbim_office_dispatch` 只接单 `workspaceId + directory` | 1. IPC 契约新增模块树视图、待确认结构提议列表、架构师确认/驳回、增量编译结果查询接口<br>2. `OfficeTools` 暴露只读图查询与模块知识读取，将 Agent 对业务树的写入收敛为**结构提议**，并将 `cbim_office_dispatch` 升级为 `memberId + moduleIds[] + goal + acceptanceCriteria` | 门禁与鉴权保留在宿主侧，不信任模型口头宣称“已编译通过” |
| `src/view` | 业务架构页按旧节点表单编辑，缺少依赖图、分层关系、待确认提议和编译状态展示 | 1. 业务架构页升级为**架构师视角工作台**：分层模块树 + 单向依赖可视化 + 管控模式/风险标签 + 待确认结构提议一键确认/驳回<br>2. Office 对话与任务队列展示每个任务的绑定模块、编译阶段（编码中 / 增量编译中 / 返修中 / 待结构确认 / 已通过）与结构化诊断 | 对应模块 UX 原型后续落入 `design-ux/` |

---

## 六、分阶段实施路线与验证安排

为保证每一步都可独立 Review、可增量验证、不把现有桌面客户端打断，分 6 个阶段推进：

| 阶段 | 目标与范围 | 完成标志与验证方式 |
| --- | --- | --- |
| **Phase 0：基建清理与解债** | 修复 `tests/modules.json` 失效登记（`src/bridge/server/ipc`）；拆除 `src/resource → src/logic` 和 `src/logic → src/engine-plugins` 两个源码越层/成环问题；按需整理历史排版基线 | `pnpm test:module` 恢复可用；`cbim check` 中源码跨层/成环债归零 |
| **Phase 1：`.cbim/` 统一协议与迁移层** | 落地 `src/resource/cbim/` 与 `src/framework/business/` 新模型；支持直接读写 `project.json`、`confirmed.json`、各目录 `module.json` 与 `KNOWLEDGE.md`；实现旧 `bussinss/business.json` 一次性迁移 | 用本仓库自身作为真实测试项目打开：客户端读出的模块树、依赖、待处理项与 `node .cbim/cbim.cjs map/check` 输出 100% 一致 |
| **Phase 2：增量编译系统落地** | 在 `resource/cbim/` 与 `framework/business/` 接入基于 diff 的受影响模块计算、依赖检查与模块/祖先增量 Lint 执行器及诊断格式化 | 针对合法改动、新增跨层引用、新增环、破坏公开面、模块 Lint 新增失败、既有基线不阻断 6 类用例建立契约与单元测试 |
| **Phase 3：Office 多模块派发与双条件门禁** | 升级 `OfficeTask` / `OfficeTaskManager` / `OfficeDispatch` / `OfficeTools`；打通任务批调度、模块上下文装配、执行后强制增量编译与失败自动返修循环 | 端到端集成测试证明：编译失败时任务必返修或转 `suspended`，绝不标 `completed`；修复通过且目标达成后自动解锁下游 |
| **Phase 4：架构师工作台与编译状态 UI** | 升级 `src/view` 业务架构页（模块图、分层依赖、待确认提议审阅与确认）及 Office 任务编译态展示；同步 `design-ux/` | 桌面实机交互验收：用户不读源码即可完成审阅提议、确认结构、追踪多模块任务编译与返修 |
| **Phase 5：员工树跨项目移植闭环** | 固化 `.cbim/cability/` 的员工能力与通用经验导出/导入契约，验证剥离项目记忆后的跨项目复用 | 在两个独立项目间导出/导入员工组织树，确认不泄漏原项目历史与凭据，且新项目可直接按模块树派发 |

---

## 七、待架构师拍板的 3 个关键取舍

进入 Phase 1 编码前，以下 3 项架构决策需要确认：

1. **协议与编译内核复用策略**
   - **推荐方案**：将 CBIM 插件的 `.cbim` 核心引擎抽为共享纯 Node 内核包（或由客户端直接内嵌同源协议内核），客户端只在其外层包一层 `resource/cbim` 适配与进程隔离；同时当目标项目自带 `.cbim/cbim.cjs` 时保持格式版本兼容。这样客户端、插件和 CLI 永远跑同一份规则，零协议漂移。
   - **备选方案**：在 `src/resource/cbim` 独立用 TypeScript 重写一套解析与校验器，后续需双边同步维护协议升级。
2. **桌面端架构师签认体验**
   - **推荐方案**：桌面客户端在本机安全凭据区为用户自动生成/导入 Ed25519 架构师密钥对，并在项目初始化或添加架构师时写入 `project.json`；用户在桌面 UI 点「确认结构」时自动用该密钥签写 `confirmed.json`，与 CLI / CBIM 插件共享同一套防篡改签认协议。
3. **多模块任务的 Git Worktree 粒度与编译现场**
   - **推荐方案**：一次 Office 会话维护一个集成工作树，任务批内无文件冲突的并行子任务在各自临时 worktree 编码后立即执行局部增量编译，通过后再按拓扑序合入 Office 集成工作树并做一次集成增量编译，避免并行成员互相踩脏编译现场，同时保证最终交付版本整体可编译。
