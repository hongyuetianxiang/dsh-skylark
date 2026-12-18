# dsh-skylark · 云雀

**DeepSeek Harness（DSH）的「反射优先」Windows 桌面领航插件**

> 不给 DSH 再加一个「会看截图的壳」，而是给 DSH 装上**反射弧**：
> **UIA 结构化感知 → 本地零 Token 快路径 → 每步可验证的动作 → fail-closed 本地安全闸**；
> 流式微动作、双脑、语音、routine 记忆是这条反射弧的自然延伸（v0.2 / v0.3）。

- 平台：Windows 10/11 x64（PowerShell 5.1 或 PowerShell 7 均可，零 npm 依赖）
- 宿主：DeepSeek Harness `>= 0.2.0-rc.1`
- 许可证：MIT
- 当前版本：**v0.1.0（地基已落地 + 13/13 测试通过）**

---

## 1. 第一性原理：不断追问，问题到底是什么

**Q1：用户真正要的是什么？**
不是「另一个 Skydive」，而是：*在 DSH 的同一个对话里、不额外配 Key、不切应用，一句话把 Windows 桌面上的事办成，并且我敢让它办、它够快、成本扛得住、越用越顺。*

**Q2：桌面操控的本质是什么？**
一个闭环：**感知 → 决策 → 执行 → 验证**，外面套一层**安全与授权**。
从信息论看，模型需要的不是「屏幕像素流」，而是「**当前与意图相关的可操作界面状态**」：有哪些控件、叫什么、是什么类型、有什么值、能做什么动作、在哪个位置、是否可用——这些恰好是 **UI Automation（UIA）** 原生给出的**结构化文本**。像素流里约 95% 是无关信息，传得越多、越慢、越贵、越容易猜错坐标。

**Q3：时间到底花在哪？**（每一项都能被单独打掉）

| 隐性开销 | 典型量级 | 云雀的处理 |
|---|---|---|
| 每次新起 PowerShell/进程 | 1.1–1.5 s | **常驻 UIA 引擎**，冷启动一次（实测 1.06 s），热态 27–41 ms/次 |
| 每步整屏截图 → 视觉 token | 1 次大模型往返 ≈ 0.5–2 s | **结构化快照**（80 个控件约 1–2 KB 文本），无图也能定位 |
| 等完整计划再执行 | 整段生成时长 | 路线图 v0.2：**流式单行微动作**，逐行到达即执行 |
| 把确定性命令也丢给模型 | 每步一次模型调用 | **L0 快路径**：滚动/点击第 N 项/按键/输入/打开/窗口控制，0 Token |
| 模型幻觉点了但没生效，还反复重试 | 每步 ×N | **前后 digest 对比**，`changed=false` 明确告知「先重新观察」 |

**Q4：成本花在哪？**
桌面任务里大部分原子操作是**确定性**的。把「已知按钮、已知文本、滚动、快捷键」也送大模型，是纯浪费。**L0 本地能做的，绝不问模型**。

**Q5：出错的代价由谁承担？**
模型误判 = 真实鼠标点下去。安全不能交给模型「自觉」，必须是**本地、确定性、fail-closed**：
- 删除/清空/支付/发送/提交/密码验证码/关机/命令行 → **默认拦下 → 要用户明确同意 → 显式 `confirm:true` 才放行**；
- 磁盘/注册表/引导区级破坏 → **硬拒绝，confirm 也不放行**。

**Q6：怎么越用越快？**
一次成功的动作轨迹 → 序列化成**参数化 routine**，第二次同类任务 **0 Token 重放**；按应用积累**任务笔记**（v0.3）。

**Q7：这些东西里，哪些是别人已经验证过、可以直接站在肩膀上的？**

| 来源 | 值得吸收的内核 |
|---|---|
| **Freefall** | 流式微动作（边生成边执行）+ 只传变化帧 + Dry-run / Background / Guide 模式 + planner/decider 双模型 + MCP/CLI |
| **Valen Open Skydive**（上交大+复旦） | 双脑：4B 决策头（意图是否完整 / 风险 / 是否完成 / 目标定位）50–122 ms；全双工语音 |
| **Opensky** | 本地确定性快路径（scroll 等 0 模型调用，实测 266 ms）；本地 Whisper + Qwen3-VL 2B 全离线兜底；Windows 签名安装包；`opensky-cli` 文本接口 |
| **DSH 官方 CUA（dsh-cua-windows）** | UIA 应用/窗口对象、AX 树、per-app 授权与审批、截图与输入分发——**底座，不重造** |
| **dsh-cua-turbo / dsh-skydive(anfreshman)** | `ctx.llm.stream({ reasoningEffort:'off' })` 走 DSH 宿主模型零 Key；流式指令 + 批量动作 + 本地安全刹车；`BatchStatus.HELD` 失败即截断后续输入 |

**同时看到它们的短板**（也就是云雀的机会）：
- Opensky / Freefall 是**独立应用**：另配账号或 API Key、与 DSH 的上下文/额度/权限割裂；Opensky 的 MCP 还在 open 的 issue/PR；Windows 下 `opensky-cli` 的需审批批次在无控制终端时会被直接拒绝。
- 纯视觉克隆：Gemini Live 推流被锁 1 FPS，本地 Qwen3-VL 2B 一步 1.14 s；**每步猜像素坐标**，不可验证。
- 社区 DSH 插件：要么 macOS 专属（SkydiveKit / cua-turbo），要么重写 C# 原生守护进程 / 自带协议（dsh-skydive）、要么依赖额外订阅（OceanDive），要么停在规划阶段。

---

## 2. 云雀架构

```
语音/文字（v0.2: DSH SenseVoice + barge-in）
        │
        ▼
┌─────────────────────────────────────────────────────────────┐
│ L0  本地反射 fastpath（0 token，~30–180 ms）                 │
│     scroll / 点击 N / 按键 / 输入 / 打开 / 窗口控制 / 列窗口    │
└──────────────────────────┬──────────────────────────────────┘
                           │ 未命中
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ L1  结构化感知 + 原子动作（v0.1 已落地）                       │
│     sky_snapshot：UIA 控件树 → #eN 语义快照（27–41 ms）       │
│     sky_act：执行 → 前后 digest 校验 → changed 真/假/未知      │
│     本地安全闸：allow / confirm（要用户同意）/ deny（硬拒）     │
└──────────────────────────┬──────────────────────────────────┘
                           │ 需要推理
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ L2  流式微动作 pilot（v0.2）—— ctx.llm.stream                │
│     reasoningEffort:'off'，单行协议 `c 12` / `t 文本` / `k ctrl+s`│
│     / `s down 5` / `done`；每行到达即：安全校验→执行→后置校验    │
│     失败 HOLD：立即截断同批后续 type/enter，转 replan           │
└──────────────────────────┬──────────────────────────────────┘
                           │ 要思考/工具/文件/技能
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ L3  DSH 协同：同一会话的主 Agent 接手（工具/技能/记忆/交付）     │
│     与 DSH 主对话共用 transcript 与额度（v0.2 接 user-approval） │
└─────────────────────────────────────────────────────────────┘
              ▲                                    ▲
   L4 双脑快判（v0.2：规则 + 本地 Qwen3-VL 2B）   L5 routine 记忆/回放（v0.3）
```

### 2.1 v0.1 已落地（本仓库可运行代码）

| 能力 | 实现 |
|---|---|
| 常驻 UIA 引擎 | `scripts/skylark.ps1 -Daemon`，stdin/stdout JSON 行协议；Node 侧 `lib/ps.js` 自动挑选 PowerShell 7 / Windows PowerShell 5.1，串行队列 + 超时自愈 |
| `sky_snapshot` | 读当前前台窗口 / 按标题正则匹配 / `list` 列顶层窗口；返回控件 `#eN`：类型、名字、AutomationId、值、toggle/select 状态、矩形、可用动作（invoke/value/toggle/select/expand） |
| `sky_act` | `invoke`（优先 UIA 默认动作，不动鼠标）/ `click` / `setValue` / `type`（剪贴板粘贴，中文安全）/ `key`（SendKeys 组合键）/ `scroll` / `open` / `focus` / `wait` / `window`；自动做 **before/after digest** 并返回 `changed` |
| `sky_do` | L0 快路径：`向下滚动`、`向上滚动 5`、`点击 3`（= 最近快照 #e3）、`按 ctrl+s`、`打开 notepad`、`输入 <文字>`、`最大化窗口`、`列出窗口`；未命中返回 `handled:false` 让模型接手 |
| `sky_status` | 引擎/前台窗口/窗口数/版本自检 |
| 本地安全闸 | `lib/safety.js`：**2 条硬拒绝规则 + 10 条需确认规则 + 4 条高危快捷键**，只看本次动作真正要执行的字段（文字/目标名/按键/要打开的程序），逐条给出原因 |
| 测试 | 13 项全绿：快路径解析 4、安全闸 5、真实桌面 live 2、工具注册/端到端 2 |

### 2.2 v0.2 / v0.3 路线图（接口已对齐 DSH 内部服务）

- **流式微动作 pilot**：`ctx.llm.stream({ provider, model, messages, reasoningEffort:'off' })` 走 DSH 已有模型与额度，**零额外 Key**；单行协议替换冗长 JSON Tool Call；每行到达即校验执行，失败 `HELD` 截断后续输入。
- **截图降级**：当 UIA 树为空/过浅（Chromium 默认不暴露完整树、游戏、自绘画布），调用 DSH CUA 的窗口截图 + 本地 `qwen3-vl:2b-instruct`（Ollama 一键 pull）兜底；**UIA ref 优先，像素坐标只做最后手段**。
- **语音 + barge-in**：复用 DSH 内置 SenseVoice 本地转写；按住热键说话 / 静音断句；「停 / 改 / 下一句」随时打断正在执行的动作（20 ms 级本地 VAD 判定）。
- **原生审批卡片**：`confirm` 级操作接入 DSH 的 user-approval 流程，并**复用 dsh-cua 的 per-app 授权**（同应用已允许过就不再重复问）。
- **routine 记忆**：成功轨迹 → `{ app, steps:[{action, target, postcondition}], params }`，下次 0 Token 重放；per-app 任务笔记。
- **双脑快判**：本地小模型/规则头做「意图是否完整 / 风险 / 是否完成 / 目标定位」的 50 ms 级判定，大模型只负责规划。
- **bench**：`P50 首动作时延 / 每步 tokens / no-op 率 / 高危拦截率`，随每次改动回归。

---

## 3. 领先在哪（可验证的差异，不吹）

| 方案 | 感知 | 0-Token 快路径 | 后置校验 | 本地安全闸 | 零额外 Key | 与 DSH 同会话 | Windows |
|---|---|---|---|---|---|---|---|
| 官方 `dsh-cua-windows` | UIA ✅ | ❌（靠模型调工具） | 靠模型再读 | per-app 授权 ✅ | ✅ | ✅ | ✅ |
| `dsh-cua-turbo` | UIA | 流式批处理（仍走模型） | 部分 | 授权窗口 | ✅ | ✅ | ❌ macOS |
| `anfreshman/dsh-skydive` | 纯视觉 | ❌（强制 thinking off 也要调模型） | 部分 | 本地刹车 ✅ | ✅（`ctx.llm.stream`） | ✅ | ✅ |
| `SkydiveKit` / `dsh-oceandive` | 截图 / Gemini Live | ❌ | ❌ | 有 | OceanDive 复用订阅 | ✅ | ❌ 主要 macOS |
| **Opensky** | 纯截图 UIA? ❌ | 部分指令（266 ms） | ❌ | 敏感操作确认 | ❌ 要自己的 Key/登录 | ❌ 独立应用 | ✅ |
| **Freefall** | 变化帧流 | 脚本/Demo 模式 | 部分 | 确认 + 双 Esc | ❌ 要 Provider Key | ❌ 独立应用 | 预览版 |
| **Valen Open Skydive** | 双脑/全双工 | ❌ | ❌ | — | ❌ 要模型 | ❌ 独立 | ❌ macOS |
| **云雀 dsh-skylark v0.1** | **UIA 结构化树优先**（27–41 ms/次） | **✅ 10 条本地意图，0 Token** | **✅ before/after digest，`changed` 三态** | **✅ deny/confirm 两级、fail-closed** | **✅ 只用 DSH 自己的工具注册面** | **✅ 原生 DSH 工具** | ✅ 零 npm 依赖 |

**六条领先点（每一条要么已在 v0.1 实测，要么是别人还没做的空位）：**

1. **感知层换维：UIA 语义树，而不是像素猜坐标。**
   每个控件带类型/名字/值/可用动作/矩形/编号 `#eN`，模型用 `ref="e12"` 引用即精确命中；纯视觉方案只能看截图估 (x,y)。同一屏 80 个控件 ≈ 1–2 KB 文本，**无图也省 token**；常驻后快照 **27–41 ms**（冷启动 1.06 s 只付一次）。
2. **确定性优先：本地 0-Token 快路径。**
   滚动 / 点击第 N 项 / 按键 / 输入 / 打开 / 窗口控制 / 列窗口 → 直接执行，**完全不进模型**。对比 Opensky（仅部分内置命令）、社区插件（全走模型）。
3. **每步可验证：before/after digest 三态语义。**
   `changed: true / false / null` 明确告诉模型「界面变没变」。纯视觉方案普遍是「点了就当成功」，没有后置条件；云雀把「点了没生效」变成模型可见事实，并明示：`changed=false` 时不要盲重试，先重新 `sky_snapshot`。
4. **安全是本地确定的，不是模型自觉。**
   `deny`（磁盘/注册表/格式化，confirm 也不放行）与 `confirm`（删除/支付/发送/密码/关机/命令行/高危快捷键）两级；只看**本次真正要执行的字段**，逐条给原因。其他插件大多只做关键词「高危刹车」或依赖模型判断。
5. **寄生在 DSH 底盘上，零额外配置。**
   只调用最稳定的 `ctx.tools.register`：不装 Electron、不起端口、不配 Key、不改 DSH；PowerShell 用系统自带的 5.1 也能跑（已实测），无任何 npm 依赖。**别人在造新应用，云雀长在 DSH 里。**
6. **升级路径全部踩在 DSH 已验证的宿主服务上。**
   `ctx.llm.stream(reasoningEffort:'off')`、DSH SenseVoice、user-approval、dsh-cua 的 per-app 授权——社区插件已经验证可用的接口，v0.2 直接对接，不用发明新协议。

**诚实边界（v0.1 不做什么）：**
- 还不包含「自动规划循环」：v0.1 的工具由 DSH 主模型来调用；流式 pilot 是 v0.2。当前它让 DSH「看得准、动得快、点得安全」，但多轮自主规划仍走 DSH 正常对话循环。
- Chromium 系应用（Chrome / 豆包 / Electron 应用）默认不暴露完整 UIA 树：v0.1 会如实返回较浅的树（`truncated`/元素少）；v0.2 用截图 + 本地 VLM 兜底。
- `win+` 组合键暂不支持（`open <app>` 可替代）；`type` 会覆盖剪贴板。
- 不支持 macOS / Linux（v0.1 专注 Windows，用 DSH 的 `inject:['tools']` 面，其他平台会安全返回错误）。

---

## 4. 安装与使用

```powershell
# 方式一：从 GitHub 安装（推荐）
dsh plugin --profile desktop add github:hongyuetianxiang/dsh-skylark

# 方式二：本地目录
dsh plugin --profile desktop add C:\path\to\dsh-skylark
```

1. 重启 DSH（或重载插件）；
2. 新建会话，先自检：

> 调 `sky_status` 确认引擎就绪；再 `sky_snapshot` 看当前窗口；然后试试 `sky_do("向下滚动")`。

3. 典型工作流：
   - 看：`sky_snapshot {}` → 得到 `#e1 … #e80`
   - 做：`sky_act {op:"invoke", ref:"e12"}`（或 `sky_do {command:"点击 12"}`）
   - 确认结果：返回里 `changed` 为 `true` 即界面已变；`false` 时先 `sky_snapshot` 再说
   - 被拦：`sky_act` 返回 `blocked:true, needsConfirmation:true` → **先向用户说明** → 用户明确同意 → 再 `confirm:true` 重调

**排查**
- 若报「无法启动 skylark PowerShell 引擎」：确认执行策略允许，或设置环境变量 `SKYLARK_PWSH` 指向 `pwsh.exe` / `powershell.exe`。
- 快照元素很少：目标可能是 Chromium/游戏类窗口（UIA 树浅），等 v0.2 的截图兜底；或先用 `sky_do` / `sky_act` 的键盘路径（`key`、`type`）操作。

---

## 5. 工具手册（速查）

| 工具 | 作用 | 关键参数 |
|---|---|---|
| `sky_snapshot` | 读 UIA 结构化快照（无副作用） | `window`（active / 标题正则 / `list`）、`maxElements`(≤200)、`maxDepth`(≤14) |
| `sky_act` | 执行一个原子动作 + 前后校验 | `op`：`invoke` `click` `setValue` `type` `key` `scroll` `open` `focus` `wait` `window`；`ref` / `name`+`ctrl` / `x,y`；`text` `keys` `dir` `amount` `app` `mode`；`confirm`、`dryRun`、`window` |
| `sky_do` | 本地确定性快指令（0 Token） | `command`；`confirm` / `dryRun` / `window` |
| `sky_status` | 引擎与桌面自检 | — |

**L0 快路径文法**：`向下滚动 [N]`、`向上滚动 [N]`、`点击 N` / `点第 N 个` / `click N`、`按 <组合键>`、`打开 <应用|URL>`、`输入 <文字>`、`最大化/最小化/还原窗口`、`列出窗口`。

**安全闸规则（摘要）**

- `deny`（硬拒）：`format X:`、`diskpart`、`bcdedit`、`vssadmin`、`cipher /w`、`reg add|delete|import`、`regedit`、磁盘格式化/重建分区/全盘清除…
- `confirm`（需用户同意后 `confirm:true`）：删除/清空/卸载/重置、支付/转账/下单、发送/提交/发布、密码/验证码/token、关机/重启/锁屏/注销、打开 cmd/powershell/regedit/taskmgr/wsl、`win+r` / `win+l` / `win+x` / `alt+f4` / `ctrl+alt+del` / `ctrl+shift+esc`、往「发送/消息」类字段写字…

---

## 6. 文件结构

```
dsh-skylark/
├─ index.js               # 插件入口：注册 sky_snapshot / sky_act / sky_do / sky_status
├─ cordis.patch.yml       # DSH 插件补丁清单
├─ package.json           # dsh.bundle.patch 指向 cordis.patch.yml
├─ lib/
│  ├─ ps.js               # 常驻 PowerShell 引擎桥（JSON 行协议、串行队列、超时自愈）
│  ├─ safety.js           # 本地安全闸（deny / confirm / allow）
│  ├─ fastpath.js         # L0 本地快指令文法
│  └─ format.js           # 快照/结果压成紧凑文本 + digest
├─ scripts/
│  └─ skylark.ps1         # Windows UIA 引擎（snapshot / act / list / ping，含 -Daemon 模式）
└─ test/                  # 13 项测试：fastpath / safety / live / plugin
```

**实测**（本机，Windows 11 x64）：常驻引擎冷启动（起进程 + ping）**1057 ms**；热态 `sky_snapshot` 连续 5 次 **178 / 34 / 27 / 33 / 41 ms**；`node --test` **13/13 通过**。

---

## 7. 参考与致谢

- Opensky — https://github.com/saadkamal/opensky （`docs/cli.md`）
- Freefall — https://github.com/walidboulanouar/freefall
- Valen Open Skydive — https://github.com/Valen-Team/open-skydive
- dsh-skydive (Windows) — https://github.com/anfreshman/dsh-skydive
- dsh-cua-turbo — https://github.com/howtomakeaname/dsh-cua-turbo
- DeepSeek Harness 官方 CUA / UIA 文档（`@deepseek-ai/dsh-cua`、`dsh-cua-windows`）
- 社区参考：`wuhene/freefall-windows`、`weishuyue/SkydiveKit`、`Kirakila7/dsh-oceandive`

> 云雀 v0.1 是一个**地基**：先把「看得准、动得快、点得安全、每步有回执」做扎实；v0.2 的流式 pilot / 截图兜底 / 语音 / DSH 审批，v0.3 的 routine / 双脑 / bench，都会沿同一条反射弧往上长。