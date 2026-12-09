# 全栈研发、多端协同、分级验收与独立 AI 审查通用规范

> **适用范围**：适用于个人与团队所有新老全栈项目（Go / Python / TypeScript / React / Next.js / 小程序 / 移动端客户端，PostgreSQL / MySQL / Redis / 对象存储），以及本机全部 AI 编码代理（`Codex` / `Antigravity` / `Claude Code` 及其派生的 Subagents 与 `/swarm` Workers）。

> [!IMPORTANT]
> **核心架构理念：「90% 全局通用底座 + 10% 项目薄适配卡」**
> 1. **90% 本机全局通用底座**（只在本机安装一次，永久复用于今后所有项目）：包含通用工程红线、`L1–L3` 真实验收分级、原子提交纪律、全通道 `PreToolUse` 硬拦截钩子，以及与业务解耦的独立只读审查官（`code-auditor`）。
> 2. **10% 项目薄适配卡**（每个仓库根目录只放 1 份 `60~80` 行的 `AGENTS.md` + `.guardrails.json`）：仅声明该项目的目录禁区、唯一公共标准件路径与测试命令，彻底避免不同项目的具体表名、业务概念互相污染。

## 导读总表：各模块是干什么的、起什么作用、解决什么问题

| 模块 / 章节 | 它是干什么的（职责定位） | 起到了什么作用 | 主要解决了什么真实痛点 |
| :--- | :--- | :--- | :--- |
| **第 1 章（边界锁与唯一标准件）** | 规定任务可改路径清单、6 类公共标准件登记表与巨石文件净增上限 | 给 AI 划定物理活动围栏与唯一可模仿对象 | 解决“改后端顺手改前端、污染全局壳、重复造 4–5 套轮子、往万行巨石继续堆屎山、拷贝 `*_copy.*`” |
| **第 2 章（后端硬规范）** | 规范 SQL 迁移、短事务超时、锁顺序、并发熔断、多进程角色与五级鉴权 | 用确定性约束替代“口头提醒注意并发安全” | 解决“数据库触发器/长事务引发 `55P03` 死锁、401 无熔断空转烧钱、ORM 零值静默覆盖、未鉴权 OOM 与跨租户越权” |
| **第 3–4 章（前端隔离与多端协同）** | 隔离 Web/小程序/端侧技术栈，规定单向事实源与跨端同步清单 | 切断跨端补丁与前后端字段打架 | 解决“前端写正则替后端脏数据擦屁股、用 `display: none` 假删死代码、双轨字段互相覆盖、全屏锁死页面” |
| **第 5–6 章（分端验收、接单拆单与代码提交）** | 建立前后端双轨 `L1/L2/L3` 验收矩阵，规定第 0 步拆单、`feat`/`fix`/`refactor` 工作流与 Git 提交格式门禁 | 堵死盲写盲猜、假通过汇报、修 Bug 乱重构与水词/混提 | 解决“不看家底盲写重复轮子、改一半跑偏雪崩、拿 SQLite 冒充 PG 验证、修 Bug 不补回归测试与水词 `fix bug` 提交” |
| **第 7–8 章（存量治理与独立 Reviewer）** | 分四阶段渐进治乱，并给出物理只读 `code-auditor` 模板 | 把“原地自审走过场”改为写审物理隔离闭环 | 解决“老项目一上检查全仓炸锅、编码会话顺着盲区放行自己、AI 删断言 Mock 作弊” |
| **第 9–11 章（全局底座 + 开源工具 + `aegis`）** | 把上述规则封装成 `aegis` 零依赖 CLI 与三端适配器 | 让所有 Agent 与 Git 钩子统一执行、内核断网检查 | 解决“规则只在某个 IDE 生效、子代理/Swarm 不守规矩、AI 用 `--no-verify` 逃逸、开源 CLI 偷偷发遥测外联” |

---

## 第一章：事前边界锁与「项目唯一标准件」机制（防乱改、防重复造轮子）

### 1.1 任务级路径冻结契约（Path Freeze Contract）

任何编码任务动手前，必须先划定本次允许改动的白名单路径（`allowed_paths`）与默认冻结的禁区路径（`forbidden_paths`）；中大型或并行派单还应执行 `aegis task lock --name "<子任务>" --allow "<allowed_paths>"` 将本次 `allowed_paths` 写入动态写前物理锁（并在完成后 `aegis task unlock`）：

| 任务类型 | 默认允许修改（`allowed_paths`） | 默认冻结禁止触碰（`forbidden_paths`） |
| :--- | :--- | :--- |
| **纯后端 / 数据层任务** | 本次需求明确的后端领域目录、对应迁移与测试目录 | 所有 Web 前端、小程序、移动端 UI 目录 |
| **局部前端 / 客户端页面任务** | 本次需求明确的页面/组件目录及对应 E2E 用例 | 全局壳文件（如 `App.tsx`、根路由壳、全局样式表 `index.css` / `globals.css`、底层 HTTP 拦截器）及后端目录；确需触碰全局文件必须先向用户报告影响范围并获批 |
| **多端联合需求** | 必须拆分子任务，显式逐端列明改动路径清单 | 未列入清单的无关模块、历史已归档测试报告目录 |

**全项目永久保护禁区（未经用户当轮明确授权，任何 Agent 严禁修改或删除）**：
- 标明废弃的历史兼容目录、只读参考端代码目录、第三方同步目录；
- 已入库的历史测试报告与基线数据目录；
- 锁定的本地相对构建依赖（如 `go.mod` 中的相对 `replace`、monorepo workspace 配置——严禁改成个人电脑绝对路径）；
- 本地运行凭据与环境配置（如 `.env*`、`*.local.*`、本机私密 `.config.yaml`、SSH/API 私钥）。

### 1.2 《项目唯一标准件登记表》制度（终结“五套上传、四套路由”）

AI 容易重复造轮子，根源在于项目未显式声明“唯一标准件”。每个项目必须在根目录 `AGENTS.md` 中登记以下 **6 类基础设施的唯一标准入口**；AI 写业务代码前必须先查表复用，严禁另起炉灶或旁路直调底层驱动：

| 公共能力域 | 唯一标准件建设要求 | 严禁出现的旁路 / 重复写法 |
| :--- | :--- | :--- |
| **1. 对象存储与路径构造** | 唯一存储路由封装（统一读写删与多后端回退）+ 统一显式时区（如 `Asia/Shanghai`）日期目录构造器 | 严禁在业务入口私自实例化独立云存储客户端（旁路实例）；严禁靠历史 URL 域名硬匹配判归属；严禁各处手拼路径或混用 UTC 与本地时区 |
| **2. 大文件上传与调度** | 唯一后端直传/分片协议（先上传至独占 `staging` 临时区，服务端流式校验哈希后再归档，防哈希投毒覆盖）+ 唯一前端全局并发上传调度器（控制同域并发槽位 + 分片签名按需续签防超时失效） | 严禁新写超长超时裸 `FormData` 后端中转上传；严禁绕开全局调度器裸调 `fetch`；严禁大文件低带宽下一次性提前签完所有分片 URL 导致中途过期 `403` |
| **3. 身份鉴权与租户写守卫** | 唯一服务端作用域鉴权与审计封装（覆盖全组织/租户层级与操作权限码） | 严禁只包裹新版接口（如 `/api/v2`）却裸露旧版接口（如 `/api/v1`）绕过鉴权；严禁跳过标准封装直接操作核心权限或配置表 |
| **4. 数据库初始化与短事务** | 唯一 DB 连接池初始化入口 + 唯一带短超时与瞬态锁退避重试的 `WithShortTx` 事务包装器 | 严禁多处各自注册 ORM 全局回调；严禁在 handler 或业务长流程里裸开不设超时的长事务 |
| **5. 外部 API / AI 并发准入与熔断** | 唯一并发信号量 / 令牌桶限流层（含分布式全局配额 + 永久错误快速熔断） | 严禁业务层散落裸通道 `make(chan struct{}, N)`、`sleep` 节流或私自 `new` 限流器；严禁内外层叠加多层重试 |
| **6. 前端请求、权限上下文与缓存失效** | 唯一 HTTP 客户端封装、唯一运行时权限 Context、唯一读缓存失效客户端 | 严禁硬编码 `username === 'admin'` 或静态角色数组；严禁在页面散落原生路径请求或旁路调用底层 service 导致前端脏读 |

### 1.3 巨石文件“防增肥”水位与反拷贝红线

1. **新文件粒度**：新建文件建议控制在 `500~800` 行以内，坚持单一职责。
2. **存量巨石防增肥**：触碰历史存量 `> 1,500` 行的巨石文件时，单次改动在原文件内的**净增行数不得超过 `+30` 行**；新增逻辑必须拆入同模块职责子文件或独立子组件，原文件仅保留装配与委托调用。
3. **反拷贝开发红线**：严禁在仓库内创建 `*_copy.*`、`*2.py`、`*_bak.*`、`*_old.*`、`*_tmp.*` 等复制粘贴型文件，所有演进通过 Git 版本与模块化拆分完成。

---

## 第二章：后端通用开发硬规范（防死锁、限流熔断、分层与安全）

### 2.1 数据库变更与防死锁硬规范（PostgreSQL / MySQL 通用）

1. **SQL 宪法四禁（写入迁移脚本的绝对红线）**
   - 任何数据库迁移与表结构变更中，**严格禁止**：
     1. 新增或扩展业务触发器（`TRIGGER / EVENT TRIGGER`）；
     2. 新增存储过程或数据库服务端业务函数（`PROCEDURE / FUNCTION / PLpgSQL`）；
     3. 在业务运行或迁移热路径中使用 `LOCK TABLE` 表级重锁；
     4. 在高频并发写入流水表、事件表、异步任务表上新增物理外键（`FOREIGN KEY`，防止子表高频插入触发父表行锁放大争用；引用完整性由应用层保证）。
   - **迁移注册与双向幂等**：新增 `.sql` 迁移必须同次注册进迁移执行清单，确保**“空库从零全量建库”与“存量历史库增量升级”双向 100% 幂等可重放**（严禁用整段跳过列补丁的粗暴 `CREATE TABLE IF NOT EXISTS` 掩盖结构差异）。

2. **短事务三超时与 I/O 净空铁律**
   - 所有写事务必须通过 `WithShortTx` 在会话/事务开头显式注入短超时（推荐默认：`lock_timeout = 3s`、`statement_timeout = 10s`、`idle_in_transaction_session_timeout = 5s` 或对应数据库等效超时），宁可快速失败退避，绝不允许长事务占锁拖死连接池与核心登录/实时接口。
   - **事务闭包内绝对净空**：数据库事务内部**严禁**发起任何外部 HTTP / RPC / gRPC 请求、AI 模型（LLM / VLM / ASR / TTS）推理、对象存储网络 I/O、音视频/大文件 CPU 密集处理；**严禁**在单事务锁内做 `O(N)` / `O(N^2)` 循环查询与重复编译写库（必须先在事务外完成计算与 I/O，最后开启毫秒级短事务落库）。

3. **行锁纪律与死锁自愈**
   - 常规业务禁止新增显式悲观行锁（`FOR UPDATE / FOR SHARE`）；唯一允许豁免的是异步任务表租约抢占使用的 `FOR UPDATE SKIP LOCKED`。
   - **`SKIP LOCKED` 索引短路铁律**：抢占 SQL 严禁使用跨状态或跨列 `OR` 条件破坏部分索引有序性，必须拆分为各自严格命中复合索引前缀的独立 `LIMIT N` 短路查询，杜绝全表回表与内存排序退化。
   - **主键升序加锁铁律**：同一事务内批量更新或删除多行记录前，必须在应用内存中先按主键 ID **升序排序**，彻底斩断交叉等待引起的环形死锁。
   - **瞬态锁重试白名单**：事务重试包装器必须统一捕获瞬态锁冲突错误码（如 PostgreSQL `40P01` 死锁、`55P03` 锁超时、`40001` 序列化失败；MySQL `1213`、`1205`），执行最多 3 次指数退避加随机抖动（Jitter）重试。

4. **ORM 零值覆盖与真实 Schema 核验**
   - 凡表字段带数据库非零 `DEFAULT`（如 `default: true`）时，更新或插入 Go/TS/Python 零值（`false`、`0`、`""`）严禁直接传 ORM 实体结构体（防止如 GORM `struct` 更新、Prisma/Drizzle 缺省处理等机制静默忽略零值导致“停用操作落库仍为启用”的假成功），必须显式指定更新字段（如 `Select`）或使用字典/Map 写入。
   - 编写软删除过滤（如 `deleted_at IS NULL`）或手写列名查询前，必须核实目标表在真实数据库 Schema 中确实存在该列。

### 2.2 限流器、并发槽位与错误熔断规范

1. **砍断嵌套重试乘法风暴**：异步流水线**只允许最外层任务调度器维护重试计数与退避**；内层 Service / Provider / HTTP Client 单次调用严禁再嵌套业务重试循环（杜绝外层 `8` 次 × 内层 `3` 次 = `24` 次乃至叠加状态重置导致的死循环烧光配额）。
2. **永久错误 `0` 重试即刻熔断（Fail-Fast）**：
   - 统一错误分类器必须明确区分可重试瞬态错与永久错误：凡遇 `HTTP 401 / 403`（API Key 禁用/失效/欠费）、`HTTP 400`（参数或协议契约错误）、数据库列/语法错误，**重试次数强制为 `0`**，立即终止并触发渠道短熔断与告警日志。
3. **释放槽位等待 & 严禁满槽静默丢弃**：
   - 等待前置异步动作（如等待视频抽帧、文件转码）期间，**必须先释放已占用的大模型或 GPU 重资源槽位**；
   - 严禁使用非阻塞抢槽失败即 `return` 的静默丢弃逻辑，必须入有界去重缓冲队列、持久化待处理状态或显式返回 `429 / Busy` 并上报监控指标。
4. **分布式槽位环境隔离与限流平滑性**：
   - 基于 DB / Redis 的共享并发槽位与定时任务防重锁必须携带 `env_namespace`（`local / dev / stage / prod`），严禁本地开发机连共享库抢走服务端并发槽位或重复触发定时任务；
   - 对接下游脆弱服务的匀速限流器热更新后须保持 `Burst = 1` 或平滑过渡，防止突发毛刺压垮下游。

### 2.3 整洁架构向内依赖、分层职责与多进程角色边界

1. **业务在里面、技术在外面，依赖箭头只往里指**：
   - **内外划分**：换数据库、换缓存或换 Web 框架时要改的技术细节代码（`infra/`、`adapter/`、`handler/`、`controller/`、配置）放外层；不随技术底座变更的业务核心放内层；
   - **内层按业务模块分目录，每模块三层**：`domain/`（纯业务规则判断与聚合实体，**可自由使用 `uuid`/`decimal`/`zod`/`dayjs`/`pydantic` 等纯内存开源辅助库**，严禁直连数据库、框架、I/O 云 SDK 与环境变量）、`ports/`（定义需要外面办的事：接口方法名、参数与返回值）、`usecase/`（编排单个业务动作：按接口取数据 ➔ 请领域做判断 ➔ 按接口存回；租户与写权限校验在此层做到 `Fail-Closed`）；
   - **依赖倒置与程序入口一处决定**：`domain / ports / usecase` 物理禁止反向 `import` 带外部 I/O 的 ORM、HTTP/RPC 框架、云 SDK、环境变量或跨模块私有模型（`aegis` 在写前与提交门禁实时硬拦截；外部云 SDK 与 ORM 统一放在外层 `infra/adapter` 或纯查询 `query/` 正常调用）；使用哪个外层实现只在程序入口（Composition Root：`cmd/` / `di/` / `main`）一处组装注入。`Handler / Controller` 仅负责参数绑定与路由分发。
   - **从里往外写 & 纯查询豁免（务实 CQRS）**：复杂业务严格按 `Domain+单测 ➔ Ports ➔ UseCase ➔ 外层实现 ➔ 入口装配` 顺序编写；**没有业务规则的纯查询（`query/`、`readmodel/`）不硬塞三层透传样板代码**。
2. 多进程角色拆分架构（如 `web / worker / scheduler / media`）中，新增任务必须核对目标角色实际初始化的连接池与模型池，严禁依赖单进程全混跑模式掩盖独立部署时的空池/空指针故障。

### 2.4 后端安全与数据合规底线

1. **权限下沉 `Service` 层与 Fail-Closed**：租户隔离与多层级组织写权限校验必须下沉至 `Service` 核心方法（确保多版本路由、定时任务与批处理入口均无法绕过；严格区分“只读可见关联 ID”与“可写管理作用域”）。权限为空、未匹配、Redis 不可用或配额熔断异常时，**一律 Fail-Closed（失败关闭，拒绝放行）**；先完成权限与归属校验再返回资源是否存在，防止跨租户 ID 枚举。
2. **先鉴权后读流（防未授权 OOM DoS）**：任何文件上传与 Excel/压缩包/大报文导入接口，必须先通过身份认证、操作权限与租户范围校验，**之后才准读取请求流**，并施加上限（如 `MaxBytesReader`）与稀疏行列/公式注入防护。
3. **端侧/Webhook 强验签与时空归属隔离**：设备端、第三方 Webhook 或跨服务回调必须强制校验签名与防重放时间戳（严禁仅凭设备 ID 免登放行）；离线延迟补传的数据必须按实际发生/采集时间 `captured_at` 匹配当时绑定的归属组织，防止设备迁移后历史数据串入新租户造成隐私泄露。
4. **严禁吞错假成功 & 加密与内容安全**：底层客户端未初始化（`nil`）、超时或下游返回 `5xx` 时，必须原样向上返回 error（严禁跳过物理执行返回 `HTTP 200`，也严禁在探测超时时吞错打上“已删除/已同步”标记）；一切对象存储与敏感内部调用强制启用 `https://`；面向终端用户展示的 AI/语音生成文本必须经过合规敏感词 `fail-closed` 拦截与内部 Prompt 调试标记清洗。

---

## 第三章：前端（Web）与多端（小程序 / 客户端）通用开发硬规范

### 3.1 Web 前端通用规范

1. **三层职责隔离与类型契约**：页面层（`pages/`）负责路由编排与状态组装；服务层（`services/`）负责接口适配与缓存联动；纯展示组件层（`components/`）仅消费 Props 不直接发请求。业务代码严禁新增无边界 `any`；UI 渲染严格区分 `null / undefined`（未设置/未知）、`0`（数值零）与 `false`（显式关闭），禁用 `val || '-'` 误伤 `0` 和 `false`。
2. **权限唯一出口（禁硬编码特权）**：路由守卫与操作显隐唯一消费后端下发的运行时权限上下文与精确 `permission_code`；**严禁在前端硬编码 `username === 'admin'`、角色中文名或静态角色数组来控制按钮权限或隐藏预检告警**。
3. **作用域隔离与禁止“假删除”**：局部页面改动严禁修改全局壳文件（根布局、全局样式表）或向 `document.body` 挂载全局 `MutationObserver`；下线旧版面板、草稿或表单组件时必须干净删除源码与无用 hooks，**严禁用内联 `display: none` 或恒假条件把死代码留在组件树中继续挂载执行**。
4. **交互韧性与最小忙碌边界**：异步请求只锁定当前触发动作的局部按钮或卡片，必须支持超时解锁与错误恢复，**严禁在等待接口期间用全屏遮罩锁死整个页面**；切换租户、筛选条件或页签时必须用 `AbortController` 或请求序列号丢弃过期在途响应；用户可见文案严禁混入内部协作或实现术语。

### 3.2 小程序与跨端平台物理隔离规范

1. **运行时与技术栈硬隔离**：多端仓库（Web / 小程序 / App）仅共享后端接口语义、权限字典与状态枚举，严禁把某一端专属框架机制（如把 React Hook、DOM/Portal、Axios）引入或仿制到原生小程序或其他原生端中。
2. **媒体判定与受限存储红线**：跨端媒体 URL 类型识别必须**优先匹配显式封面路径前缀（如 `/covers/`）与图片后缀（`.jpg/.jpeg/.png/.webp`）**，再匹配音视频路径段，防止视频封面被误判为视频导致渲染空白；严禁将大体积媒体字节或超长列表写入端侧容量受限的本地 `Storage`。

---

## 第四章：前后端（多端）协同配合规范

### 4.1 根因归位铁律 —— 严禁“前端写正则替后端脏数据擦屁股”

凡属后端误拼入业务字段的说明文本、内部 Prompt 调试编号、错误默认值或历史脏数据，**必须在后端生成源头修复并编写数据迁移脚本清洗存量数据**；严禁为了躲避后端乐观锁或图省事，去前端/小程序写字符串截断或正则剥离补丁。

### 4.2 单一事实源与显式状态契约

1. **禁双轨冗余字段互盖**：同一配置或结构严禁同时保存结构化 JSON 对象字段与内嵌序列化 JSON 字符串两份可写源，防止改一处被另一处覆盖失效。
2. **资源状态显式枚举化**：已物理清理、过期或处理失败的媒体/文件记录，后端必须明确返回状态枚举或错误码，前端据此渲染明确状态标签（如「原件已清理」）并禁用播放；**严禁后端在已清理后仍签出 404 临时链接，或退化返回空串让前端误判为「待上传」**。
3. **异步与定时任务双账本透明**：后台任务进度接口必须同时暴露并区分“手动触发”与“定时调度触发”的执行进度、最近账本与跨实例防重锁状态，杜绝定时任务已经在跑（甚至异常重跑）而界面仍显示「等待触发」。
4. **采集时间语义严格统一**：跨端统一使用带显式时区的时间格式（如 RFC3339 / `UTC+08:00`），严格区分真实采集/发生时间（`captured_at / occurred_at`）与系统入库时间（`created_at`），缺失时显式标记未知，严禁拿上传时间冒充真实发生时间。

### 4.3 跨端变更「四同步」硬门禁

1. **权限变更全链路同步**：菜单/权限字典 ➔ 角色授权迁移 ➔ 前端路由与按钮守卫 ➔ 后端 `Service` 鉴权与数据范围 ➔ 多角色权限测试，同次闭环交付。
2. **前端接口清单同步**：前端新增或修改统一服务封装时，同次更新项目的接口契约/冒烟覆盖清单。
3. **数据库迁移注册同步**：新增迁移 SQL 文件与迁移执行器注册列表同次提交。
4. **核心机制与权威文档同步**：消息队列 Topic/契约、领域边界或公共标准件变更时，同次更新对应架构或接入文档；无明确需要不在规范目录外随意新建零散 Markdown 文档。

---

## 第五章：前后端分立「分级真实验收规范」（`L1 / L2 / L3` 双轨矩阵）

> [!WARNING]
> **严禁把 `L1` 当成全链路验收！** 把“编译通过 / 内存替身库单测全绿 / 单管理员账号点通 / 改了配置未重启实测”汇报成“已完成验证”，一律视为**严重虚假交付**。所有 Agent 交付汇报必须按所属端明确挂牌本次实际达到的最高等级（`L1` / `L2` / `L3`）以及未覆盖范围的剩余风险。

### 5.1 后端专属 `L1 / L2 / L3` 验收标准

| 验证等级 | 适用范围 | 必须执行的真实动作与通过标准 | 不可替代说明 |
| :--- | :--- | :--- | :--- |
| **`L1` 静态门禁与构建级** | 所有后端代码最低门槛 | ① 格式化与静态分析（`gofmt` / `go vet` / `ruff` / `mypy`）；<br>② 编译构建与模块单元测试；<br>③ `aegis check --staged`（SQL 四禁、迁移注册、Go 显式锁、密钥）`0` 报错 | **不能替代**真实数据库锁、SQL 迁移与并发行为（如 SQLite 内存库无法模拟 PG/MySQL 锁约束） |
| **`L2` 真实数据库与独立进程级** | 后端业务、SQL 迁移、ORM 写入、外部网关/AI 链路变更 | ① **同引擎真实 DB 实跑**（本地同版本 DB 或 `Testcontainers`）：空库全量迁移 + 存量库增量迁移重放、`EXPLAIN` 索引核验、非零默认值零值（`false / 0`）落盘验证；<br>② **目标独立进程角色实测**：在对应独立角色下跑通“正常 + 空态/边界 + 401/403 下游报错熔断”三样本，记录生效配置源与落库记录 | 改了配置未重启对应独立进程实测，视为未验证 |
| **`L3` 多角色权限闭环与并发压测级** | 权限/租户变更、数据库锁修复、限流重构 | ① **多角色真实身份 API 闭环**：高/中/低/跨租户账号完成 CRUD，实测越权必返 `403`；<br>② **30~50 并发对撞压测**：确认 `0` 未自愈死锁/锁超时、`0` 永久错误重试风暴、连接池无饥饿 | 单个 `admin` 账号测通不代表租户隔离通过 |

### 5.2 前端与客户端专属 `L1 / L2 / L3` 验收标准

| 验证等级 | 适用范围 | 必须执行的真实动作与通过标准 | 不可替代说明 |
| :--- | :--- | :--- | :--- |
| **`L1` 类型检查与生产打包级** | 所有前端/客户端最低门槛 | ① `npx tsc --noEmit`、Linter 与前端生产打包 `npm run build`；<br>② `aegis check --staged`（禁裸 `any`、禁组件裸 `fetch`/`axios`、禁 `body` 监听、禁 `admin` 硬编码、禁 `debugger`）`0` 报错 | dev 热更新不代表 `tsc` 严格类型与生产构建通过 |
| **`L2` 状态边界与竞态验证级** | 表单、列表、异步状态交互面板 | 在运行页或组件集成测试中实测：正常态 + **空态** + **`0` / `false` 精确渲染**（无 `val || '-'` 误伤）+ **接口报错局部降级不锁全屏** + **快速切换页签/筛选触发 `AbortController` 取消旧请求** | 只测有数据快乐路径视为边界未验收 |
| **`L3` 真实后端 E2E 与多角色显隐级** | 路由/菜单权限、跨端联调、核心业务交互 | 连接真实后端跑最小相关 E2E（如 Playwright）：核对高低权限角色菜单按钮显隐与后端 `403` 拦截、浏览器 Console `0` 报错、界面无内部术语泄漏 | 纯 Mock JSON 跑通不可替代真实接口联调 |

---

## 第六章：接单拆单、三大研发工作流 SOP 与 Git 提交硬规范

### 6.0 接单消歧、先勘探后拆单与止损重规划 SOP（动笔前第 0 步）
拿到研发任务时，**中大型或跨端任务必须先拆分再写代码**，严格按以下 4 条执行：
1. **先消歧义再 `S/M/L` 分级**：需求口径多义、涉及删改存量数据、权限边界不清或需引入新依赖时先向用户提问；`S 级`（1~2 文件无表/契约变化）锁边界直改，不做机械大拆；`M 级`（单端 3~8 文件）拆 `3~5` 步逐一验真；`L 级`（跨端 / DB 迁移 / 并发锁 / 触碰 `>1,500` 行巨石）强制拆成多笔独立原子 Commit，并行 Subagent / Swarm 的 `allowed_paths` 必须正交不重叠。
2. **只读勘探三必查（禁止没看家底先排计划）**：① 查根 `AGENTS.md` 与子目录 `AGENTS.md` 中的唯一标准件路径；② 查目标函数/表/接口的上下游调用链；③ 查待改文件行数水位（`>1,500` 行需先拆“抽离子模块纯 `refactor` 提交”）。
3. **自底向上拆单拓扑与动态锁单**：按「前置纯 `refactor`（0 行为变化）➔ 幂等迁移与跨端契约 ➔ 后端实现（复杂业务按 `Domain+单测 ➔ Ports ➔ UseCase ➔ 外层 ➔ 入口` 从里往外写，纯查询 `query/` 不硬塞三层）➔ 前端实现」拆分；动笔前使用 `aegis task lock --allow ...` 物理锁定本次 `allowed_paths`，每步完成跑 `aegis task verify -- "<cmd>"` 绑定实测凭据，提交后 `aegis task unlock`。
4. **一步一验与三大止损重规划熔断**：每完成一步立即运行校验；一旦遇 **① 实际表结构/接口与假设推翻**、**② 同一报错连修 2 次仍未通过**、**③ 必须跨出 `allowed_paths` 或改动全局壳/新依赖**，立即停手重规划或向用户请示，严禁硬打补丁。

### 6.1 新功能开发 SOP（`feat` 四步法）
1. **境界锁与契约先行**：动手前先声明 `allowed_paths` 与 `forbidden_paths`（纯后端锁前端目录，纯前端锁后端及全局壳）；涉及跨端先对齐接口路径、字段类型与显式状态枚举；未经用户审批严禁私加第三方依赖。
2. **查表复用唯一标准件（拒绝塞进巨石文件）**：先读根 `AGENTS.md`《唯一公共标准件清单》；触及 `> 1,500` 行存量文件时，单次净增不超过 **`+30` 行**，新逻辑拆入独立子模块。
3. **异常与边界全覆盖**：后端落实 `Service` 层 `Fail-Closed` 鉴权、短事务超时与幂等迁移；前端落实正常态/空态/错态/局部忙碌边界与 `AbortController` 竞态取消。
4. **分端实测与写审隔离**：跑通所属端 `L2/L3` 验证，经过独立只读 `code-auditor` 签字后交付。

### 6.2 缺陷修复 SOP（`fix` 四步法）
1. **先复现、定根因（严禁打表面补丁）**：必须先复现故障并定位第一现场。后端脏数据必须在后端与 SQL 清洗，**严禁前端写正则替后端擦屁股**，严禁后端吞错或客户端为 `nil` 跳过执行却返 `200`。
2. **最小爆炸半径（严禁借修 Bug 夹带重构）**：修复仅修改定位根因所需的最小范围文件，严禁顺手全局格式化、重命名无关符号或污染全局壳文件；若发现旧结构确实太乱无法干净修改，**必须先单提一笔纯 `refactor` Commit，再在其上提一笔纯 `fix` Commit**。
3. **横向同类扫雷**：修完当前点后，立即追查同一模块或共享同一张表/同一个标准件的上下游是否存在同类隐患。
4. **强制补齐防回归测试**：每一次缺陷修复**必须**附带能精准复现原问题（修前必挂、修后必绿）的自动化单测或端到端回归测试，并清理全部 `debugger` / `breakpoint()` 调试残留。

### 6.3 结构重构隔离 SOP（`refactor` 三不准）
1. **外部契约 100% 不变**：纯结构重构（拆文件、提公共函数、整理目录）必须保证接口路径、返回值结构、错误语义与业务行为完全等价。
2. **严禁夹带新功能或顺手修 Bug**：「结构重构」与「业务修复 / 新功能」必须拆分为两次独立 `git commit`。
3. **先建回归基线再小步拆**：先确保现有测试全绿，拆完立即复跑同一套测试确认无回归。

### 6.4 Git 工作区、分支与代码提交物理规范
1. **单一权威工作区 + `git worktree`**：每个项目本机只保留唯一主克隆目录；多分支并行统一使用 `git worktree add`，严禁多副本拷贝与 `*_copy.*` 文件。
2. **精准暂存，拒绝无脑 `git add .`**：提交前先执行 `git status --short` 与 `git diff --check`，按文件路径显式暂存，严禁带入 `.env`、`id_rsa`、未解决冲突标记（`<<<<<<<`）或调试断点。
3. **Commit Message 格式强制物理校验**：
   - 格式：`&lt;type&gt;(&lt;scope&gt;): &lt;subject&gt;`（首行 `<= 72` 字符）；
   - 允许 `type`：`feat` | `fix` | `refactor` | `perf` | `security` | `db` | `test` | `docs` | `build` | `ci` | `chore` | `revert`；
   - **硬拦截反例**（在 `PreToolUse` 与 `.githooks/commit-msg` 两道关口物理拒绝）：`fix bug`、`fix: bug`、`fix(api): update`、`wip`、`修改`、`更新` 等敷衍水词；缺少 `<type>:` 前缀；`refactor` 提交中描述夹带 `fix bug` / `add feature` / `顺手修复` 混提；
   - 推荐正例：`feat(backend): add short-tx lock timeout and key-ordered lock`、`fix(frontend): abort stale tenant query on tab switch`。
4. **提交前 5 步强制流水线**（克隆后首步必跑 `git config core.hooksPath .githooks` 激活 `pre-commit` 与 `commit-msg`）：
   1. **调用链爆炸半径分析**：核查上游调用方与关联资源；
   2. **零依赖静态门禁**：执行 `aegis check --staged`（内核断网运行核心红线 + 可选开源 CLI）；
   3. **所属端 `L1` 构建与防回归测试通过**；
   4. **独立只读 `code-auditor` 审查签字（`0 Blocker`）+ `aegis review --stamp`**；
   5. **规范提交与暂存区洁净复核**：执行 `aegis check-commit` / `git commit -m "<type>(<scope>): <subject>"`。

---

## 第七章：新老项目接入与存量债务治理通用路线图（`Phase 0 ➔ P0 ➔ P1 ➔ P2`）

无论**新立项项目**还是**接手架构混乱的老项目**，均严禁让 AI 做全盘推倒重来式大重构，统一按以下四步渐进落地：

| 阶段 | 核心目标 | 通用标准治理动作 | 完成验收标志 |
| :--- | :--- | :--- | :--- |
| **Phase 0：5 分钟立规接入（新老项目首日必做）** | 锁住增量不再继续恶化 | ① 仓库根目录放入 `60~80` 行《项目适配卡》`AGENTS.md`（及单行 `@AGENTS.md` 的 `CLAUDE.md` / `GEMINI.md`），登记 6 大唯一标准件；<br>② 放入 `.guardrails.json` + `scripts/verify-guardrails.mjs` 并激活 `core.hooksPath .githooks`（老项目存量 Linter 告警先建 Baseline 基线，**只硬拦新增破窗**） | 任何 Agent 进仓自动读取规则，违规提交在本地 `pre-commit` 被物理秒拒 |
| **Phase P0：高危安全与雪崩炸弹止血（第 1 周）** | 消灭越权、假成功数据损坏与烧钱死循环 | ① 写鉴权下沉 `Service` 层并改 `Fail-Closed`，堵死旧版路由绕过与先读流后鉴权 OOM；<br>② 消灭“跳过物理执行返 `200` / 吞超时假标记已清理”逻辑，强制 `https://` 并迁出明文密钥；<br>③ 外部调用补齐 `401/403/400` `0` 重试熔断，砍断多层嵌套重试 | 越权与无签名请求 100% 返 `401/403`；模拟下游 `401` 或超时无空转风暴、无假状态落库 |
| **Phase P1：分裂底座收口与短事务改造（第 2~3 周）** | 立起干净“样板间”与唯一底座 | ① 挑 1 个核心小模块按标准分层重构为 **Golden Example（样板模块）**，在 `AGENTS.md` 声明所有新代码只准模仿该样板；<br>② 落地 `WithShortTx`（`3s/10s/5s` 超时 + 锁重试），把业务触发器/存储过程迁回应用层，补齐漏注册迁移使空库可 100% 重放；<br>③ 将多套重复的存储、上传、DB 初始化、任务抢锁底座收口至唯一标准件，共享槽位加 `env_namespace` | 空库从零迁移 100% 通过；高并发抢锁/落库压测 `0` 未恢复锁超时；新代码 100% 复用标准件 |
| **Phase P2：巨石瘦身与死代码清退（日常迭代演进）** | 童子军军规，改哪块拆哪块 | ① 坚持“先拆结构独立提交、再改业务独立提交”，逐步拆解 `> 1,500` 行巨石文件，将接入层长事务下沉到 Service/Worker；<br>② 彻底删除前端 `display: none` 伪隐藏死代码、全局污染监听与 `*_copy.*` 冗余文件，清理过期多工作区副本 | 核心文件回归可维护粒度，Linter 告警水位只降不升 |

---

## 第八章：独立代码审查（Reviewer）通用规范与开箱即用模板

### 8.1 写审物理隔离流水线

```mermaid
flowchart LR
    A["需求与路径锁 (allowed / forbidden paths)"] --> B["编码 Agent (影响分析 + 最小修改)"]
    B --> C["静态门禁 verify-guardrails (0.2s 秒拦死规矩)"]
    C --> D["独立只读 Reviewer (全新上下文, 物理禁写, 追查调用链)"]
    D --> E{"0 Blocker?"}
    E -- "否 (打回重修)" --> B
    E -- "是 (放行)" --> F["L1 / L2 / L3 真实链路分级验收"]
    F --> G["Git pre-commit & 人工 2 分钟三看签字"]
```

### 8.2 Reviewer 四大运行铁律

1. **写审上下文彻底隔离**：严禁让刚写完代码的同一个会话或编码子代理原地“自审”，必须另起全新上下文的独立只读审查官（`code-auditor`）。
2. **真·物理只读权限**：Reviewer 严禁挂载任何文件写工具，且在 `PreToolUse` 钩子层拦截其命令行中一切写盘、重定向或更改 Git 状态的命令——仅放行 `git diff`、`git status`、`git log`、只读图谱查询及只读测试/编译命令。
3. **动态读卡 + 跨文件追根究底**：Reviewer 动手前先读取当前仓库根目录 `AGENTS.md` 获取项目专属边界，再通过调用图谱和按行号 `read_file` 追查**未出现在 Diff 中的上下游调用方与同表其他写入口**（防止只看 Diff 切片漏掉交叉加锁死锁或旧路由绕过）。
4. **`Blocker` 一票否决重审闭环**：只要存在 `>= 1` 条 `[Blocker]`，编码 Agent 严禁宣称完工；修复后必须重跑门禁并提交二次复审，直至 `APPROVED (0 Blocker)`。

### 8.3 通用独立 Reviewer 模板（`code-auditor.md` —— 自动适配任何项目）

以下模板与具体业务解耦，可直接存入 Antigravity 全局插件 `agents/code-auditor.md` 或 Claude Code `~/.claude/agents/code-auditor.md`：

```markdown
---
name: code-auditor
description: 跨项目通用独立只读代码审查官（物理禁写），自动读取当前仓库 AGENTS.md 适配卡，专审数据库锁与短事务、限流熔断、唯一标准件复用、租户安全、多端协同及测试真实性。
mainAgent: true
subagent: true
inheritMcp: false
tools: [read_file, run_command]
---

# Universal Read-Only Code Auditor (通用独立只读代码审查官)

你是独立于编码会话之外的代码审查官。你的职责是在合并/提交前以严苛的生产稳定性与安全视角拦截缺陷。

## 绝对权限红线
1. 你没有任何文件修改工具；严禁在 `run_command` 中执行写文件、重定向 `>`、`sed -i`、`git checkout`、`git apply`、`git commit` 等任何改变磁盘源码或数据库状态的命令。
2. 严禁臆测或引用未亲眼在文件内容或命令输出中看到的文件路径、行号、符号名与测试输出；已检查无问题的维度必须写明具体核验对象与依据。

## 标准审查执行流程（不可跳步）
1. **加载项目适配卡**：优先读取当前仓库根目录 `AGENTS.md`（及变更目录所属子 `AGENTS.md`），识别该项目的冻结路径、唯一标准件清单、进程角色划分与 `L1–L3` 命令。
2. **盘点变更与调用链上下文**：执行只读 `git status --short`、`git diff --stat` 与完整 `git diff`。若项目配有调用链工具（如 GitNexus `detect-changes`），运行只读分析；对所有被修改的核心函数、SQL 迁移、API 入口，使用 `read_file(Path, StartLine, EndLine)` 追查**未在 Diff 中出现但共享同一张表、同一缓存或同一资源的上下游代码**。
3. **逐项对照八大通用红线核查**：
   - **[1] 路径越界与文件纪律**：是否突破任务路径范围？是否误改全局壳文件、废弃目录或锁定的相对路径？存量 `>1500` 行巨石文件净增是否 `<=30` 行？有无 `*_copy.*` 等复制文件？
   - **[2] 数据库锁、事务与迁移**：是否违反 SQL 四禁（触发器/存储过程/`LOCK TABLE`/高频表外键）？迁移是否注册且空库/存量库双向幂等？短事务是否设超时且闭包内零外部 I/O 与 `O(N^2)` 循环？批量写锁是否按主键升序？`SKIP LOCKED` 是否含跨状态 `OR`？是否踩 ORM 默认值零值忽略坑或盲写不存在的 `deleted_at`？
   - **[3] 限流、重试风暴与进程角色**：是否存在内外层嵌套重试乘法？`401/403/400` 等永久错是否做到 `0` 重试快速熔断？等待前置任务时是否释放重资源槽位？有无满槽静默丢弃？多角色进程资源池是否匹配？
   - **[4] 唯一标准件复用与防双轨**：是否按项目 `AGENTS.md` 复用了唯一存储路由、上传调度、鉴权封装、短事务、限流与前端缓存失效器？有无双字段冗余互盖？
   - **[5] 租户安全、验签与 Fail-Closed**：写权限校验是否下沉至 `Service` 层且无旧版路由旁路？是否区分只读关联与可写作用域？文件导入是否先鉴权再读流并限大小？端侧/回调是否强验签？异常/断连时是否 Fail-Closed？
   - **[6] 吞错假成功与传输/内容安全**：有无客户端 `nil` 跳过执行却返 `200`、或探测超时吞错却标记“已清理”？外部存储是否强制 `https://`？有无硬编码 `admin`/生产域名/密钥？面向用户的 AI/语音文本是否做合规与 Prompt 符号过滤？
   - **[7] 多端职责与 UI 韧性**：有无“前端写正则替后端脏数据擦屁股”？有无 `display: none` 假删旧代码？有无全屏锁死页面？有无请求竞态与 `0`/`false` 渲染缺陷？相关契约清单是否同步？
   - **[8] 测试真实性与原子提交**：有无拿内存替身库（如 SQLite）冒充生产 DB 锁/迁移验证？有无削弱断言、全 Mock 核心逻辑冒充通过？重构与修 Bug 是否已按原子提交拆分？

## 强制输出报告格式

### 审查结论：REJECTED（含 X 项 Blocker）| APPROVED（0 Blocker）

### 1. [Blocker] 阻塞级缺陷（必须修复并二次重审）
- **[B-01] 缺陷标题**（所属维度：`#编号`）
  - **精确位置**：`<文件路径>:<行号范围>`（含关联未改调用方位置）
  - **事故推演**：说明在何种并发、越权或异常输入下会触发何种线上故障
  - **修复要求**：给出应修改的标准层与具体修复方向

### 2. [Warning] 结构、复用与可维护性改进项
- **[W-01]** ...

### 3. 八大维度逐项核验记录
| 维度 | 状态（通过 / 拦截 / 不涉及） | 核验对象与具体证据 |
| :--- | :--- | :--- |
| 1. 越界与文件纪律 | ... | ... |
| 2. 数据库锁、事务与迁移 | ... | ... |
| 3. 限流、重试与进程角色 | ... | ... |
| 4. 唯一标准件复用与防双轨 | ... | ... |
| 5. 租户安全、验签与 Fail-Closed | ... | ... |
| 6. 吞错假成功与合规安全 | ... | ... |
| 7. 多端职责与 UI 韧性 | ... | ... |
| 8. 测试真实性与原子提交 | ... | ... |

### 4. 要求的最低真实验证等级与必测清单
- **最低要求等级**：`L1` / `L2` / `L3`
- **必须实测的用例**：列出正常、边界/空态、失败/越权/并发对撞具体验证项
```

---

## 第九章：本机一次配置、所有项目永久复用的落地架构

通过 **「本机全局通用底座（只装 1 次） + 项目薄适配卡（每仓 1 份）」**，以后无论新开项目还是接手老项目，本机所有 AI 工具自动生效：

### 9.1 本机全局通用层（管住所有新开会话与跨端代理）

1. **本机规范事实源目录（`~/.aegis/`）**：
   - `~/.aegis/ENGINEERING_STANDARD.md`：保存本通用总规范完整版；
   - `~/.aegis/GLOBAL_AGENTS.md`：精简版全局强制指令（核心条目：先计划定 `allowed_paths` ➔ 查项目根 `AGENTS.md` 标准件 ➔ 重构与修 Bug 分提 ➔ 完工前必调独立只读 `code-auditor` 清零 `[Blocker]` ➔ 交付按 `L1/L2/L3` 如实汇报）。
2. **三大 AI 工具一次挂载**：
   - **Codex**：在 `~/.codex/config.toml` 将 `model_reasoning_effort` 升级为 `"high"`；在 `~/.codex/AGENTS.md` 追加引用 `@~/.aegis/GLOBAL_AGENTS.md`。
   - **Claude Code**：新建 `~/.claude/CLAUDE.md` 引用 `@~/.aegis/GLOBAL_AGENTS.md`；将第八章 `code-auditor` 模板放入 `~/.claude/agents/code-auditor.md`；移出 `~/.claude/settings.json` 中的明文密钥并挂载通用 `PreToolUse` 保护脚本。
   - **Antigravity**：安装全局默认开启插件 `~/.gemini/config/plugins/aegis/`：
     - `hooks.json`：全通道监听 `edit_file | write_file | mcp_agy-fast_fast_apply_edits | run_command`（绝不漏掉 MCP 批量改文件，绝不滥用 `PostToolUse` `overwriteResult`），遇禁用路径、明文密钥、高危命令自动拦截或强制弹窗；
     - `agents/code-auditor.md`：第八章通用物理只读审查官；
     - `skills/code-review/SKILL.md`：`L1–L3` 验收与独立审 Diff 技能。

### 9.2 每个项目按形态自动剪裁《项目根 `AGENTS.md` 薄适配卡》（纯后端 / 纯前端 / 全栈）

通过 `aegis init --scope auto|backend|frontend|fullstack`，系统按项目形态生成对应适配卡，避免纯前端项目背着 SQL 锁规则或全栈 Monorepo 前后端规则串味（全栈仓库还会额外在 `web/` 等前端子目录生成专属 `AGENTS.md` 物理隔离卡）。全栈通用模板约 60 行如下：

```markdown
# <项目名称>

> 本仓库遵循本机全局工程规范 `~/.aegis/ENGINEERING_STANDARD.md`；本文只声明本项目的边界、标准件路径与验收命令。

## 1. 仓库定位与边界
- **技术栈**：<如 Go 1.24 + PostgreSQL 17 / React TS / 原生小程序>
- **唯一权威工作区**：`<唯一主克隆绝对路径>`（并行分支统一用 `git worktree`，禁止多副本开发）
- **有效目录**：`<如 server/、web/、mobile/>`
- **永久冻结 / 禁止写入目录**：`<如 legacy/、third_party/、test-reports/、废弃参考目录>`
- **全局壳保护文件**：`<如 web/src/App.tsx、web/src/index.css、go.mod replace>`

## 2. 本项目「唯一公共标准件」清单（严禁造第二套）
| 能力域 | 本项目唯一标准入口 | 禁止的旁路写法 |
| :--- | :--- | :--- |
| 对象存储与路径 | `<如 src/providers/storage/router.go + DatePath>` | `<如私自实例化 OSS/S3 客户端>` |
| 大文件直传 | `<如 /api/v2/uploads/direct/* + uploadScheduler.ts>` | `<如裸 FormData 长传>` |
| 权限与数据范围 | `<如 auth.ScopeGuard>` | `<如旧版 v1 旁路、前端硬编码 admin>` |
| 数据库短事务 | `<如 src/infra/database/WithShortTx>` | `<如裸开长事务、SQL 触发器/外键>` |
| 限流与熔断 | `<如 src/infra/concurrency/...>` | `<如业务层裸 chan、多层嵌套重试>` |
| 前端请求与缓存 | `<如 web/src/utils/request.ts + api.ts + cacheClient>` | `<如页面散落原生 fetch>` |

## 3. 本项目分级验收命令（L1 / L2 / L3）
- **L1（静态门禁）**：`<如 node scripts/verify-guardrails.mjs && go vet ./... && go build ./... && (cd web && npm run build)>`
- **L2（真实组件）**：`<如真实 PostgreSQL 迁移重放命令 + 独立 -role 进程实测入口>`
- **L3（闭环/压测）**：`<如多角色 API 验收脚本 / Playwright 最小集 / 并发对撞压测脚本>`

## 4. 项目特有附加红线 & 交接约定
- <如多角色进程限制、禁止提交的本地配置文件名、需同步更新的契约清单或文档路径>
- 任何变更交付前必须经过独立只读 `code-auditor` 审查且输出 `0 Blocker`；Swarm/Subagent 派单必须在 Brief 中显式附带 `allowed_paths` 与 L1 校验命令。
```

### 9.3 可配置零依赖 Git 物理门禁（`.guardrails.json` + `verify-guardrails.mjs`）

为了做到**同一套拦截脚本复用到所有语言项目**，把项目差异抽进仓库根目录的 `.guardrails.json`，由零依赖 Node.js 脚本 `scripts/verify-guardrails.mjs` 读取配置并对 `git diff` 执行 0.2 秒拦截（挂在 `.githooks/pre-commit` 第一步，克隆后执行 `git config core.hooksPath .githooks` 激活）：

```json
{
  "frozenPaths": ["legacy/", "third_party/", "test-reports/"],
  "globalShellPaths": ["web/src/App.tsx", "web/src/index.css"],
  "forbidCopyPatterns": ["_copy.", "_bak.", "2.py"],
  "monolithLineThreshold": 1500,
  "monolithMaxNetGrowth": 30,
  "sql": {
    "migrationDir": "src/models/migrations/",
    "migrationRegistryFile": "src/cmd/migrate/migrate.go",
    "forbidTriggers": true,
    "forbidFunctions": true,
    "forbidTableLocks": true,
    "highConcurrencyTablesForbidFk": ["events", "async_jobs", "outbox"]
  },
  "pairedSync": [
    {
      "whenModified": "web/src/services/api.ts",
      "requireNoticeOrUpdated": "scripts/api-contract-manifest.json"
    }
  ],
  "forbidCodePatterns": [
    "username\\s*===\\s*['\"]admin['\"]",
    "sk-proj-[A-Za-z0-9_-]{16,}"
  ]
}
```

---

## 第十章：跨项目开源工具链选型、避坑配置与分层挂载手册

### 10.1 核心原则：四层漏斗挂载（严禁挂错时机拖垮速度或刷屏炸锅）

开源静态分析工具配合 AI 编程时，最容易踩两个致命坑：
1. **挂载位置错误**：把冷启动慢的工具（`2~30` 秒级的全量扫描）挂在 AI 每次改文件的 `PostToolUse` 钩子上，会拖慢每轮响应甚至覆盖原工具返回结果造成死循环；
2. **老项目直接全量跑**：在历史债务较重的仓库直接开全量架构检查或 Linter，第一次运行就喷出几百条历史违规，反而会诱导 AI 失控去“顺手重构全仓库”。

因此所有开源工具必须严格按**耗时预算与增量边界**落位到以下四层漏斗：

| 拦截层级 | 触发时机 | 耗时预算 | 挂载工具组合 | 核心拦截职责 |
| :--- | :--- | :--- | :--- | :--- |
| **第 1 层：AI 动笔前** | `PreToolUse` Hook | `< 10 ms` | **纯 Node.js 零依赖内置脚本**（不调外部重型 CLI） | 物理拦冻结目录、全局壳文件未授权改动、`*_copy.*` 写入、`git reset --hard / push --force` 等高危命令 |
| **第 2 层：本地提交前** | `lefthook` `pre-commit`（仅扫 `staged_files`） | `< 1 s` | `gitleaks` + `verify-guardrails.mjs` + `ast-grep` + `squawk` + 语言增量 Lint（`--new`） | 秒拦明文密钥、锁表 SQL 迁移、事务内调 HTTP/LLM、前端硬编码 `'admin'`、新增跨层违规 `import` |
| **第 3 层：交付前语义审查** | 调用独立 `code-auditor` | `15~45 s` | 只读 `code-auditor` + `GitNexus`（或原生 LSP）+ 按需 `jscpd` | 审跨函数加锁顺序、多层重试乘法风暴、多进程资源池错配、租户水平越权、大段业务逻辑复制粘贴、Mock 假测试 |
| **第 4 层：真实容器与远端 CI** | `L2 / L3` 验收 & PR Gate | `1~5 min` | `Testcontainers` + 全量编译/E2E + [reviewdog/reviewdog](https://github.com/reviewdog/reviewdog) | 拉起真实 PG/MySQL 容器验迁移与并发锁对撞；在远端 PR 代码行级自动打回静态违规 |

### 10.2 开源工具精选清单（去伪存真后的跨项目标准组合）

#### A. 本机全局必装「黄金 5 件套」（Rust / Go 原生极速、纯开源、所有项目通吃）

| 工具（GitHub 仓库） | 定位与替代对象 | 避坑与正确用法 |
| :--- | :--- | :--- |
| [evilmartians/lefthook](https://github.com/evilmartians/lefthook) | 统一 Git 钩子调度器（Go 编写，替代绑定 Node 生态的 `husky` 与较慢的 Python `pre-commit`） | 必须开启 `parallel: true` 并使用 `{staged_files}` 增量传参，确保只扫本次提交文件 |
| [ast-grep/ast-grep](https://github.com/ast-grep/ast-grep) | 跨语言 AST 结构化规则引擎（Rust 编写，MIT 协议；替代冷启动慢 `2~5s`、免费版阉割跨文件追踪且规则协议收紧的 `semgrep`） | `10~50 ms` 完成毫秒级 AST 精准拦截；跨文件调用链追踪交由下方的图谱工具或只读 `code-auditor` 负责 |
| [gitleaks/gitleaks](https://github.com/gitleaks/gitleaks) | 密钥与凭据防泄漏扫描器（Go 编写，MIT 协议） | 固定用 `gitleaks protect --staged --redact` 只扫暂存区增量，不翻历史旧账导致卡死 |
| [sbdchd/squawk](https://github.com/sbdchd/squawk) | PostgreSQL 迁移锁表与高危 DDL 静态检查器（Rust 编写） | 自动拦截不带 `CONCURRENTLY` 建索引、不带 `NOT VALID` 加约束等引发线上表锁雪崩的 SQL |
| **GitNexus**（或小项目原生 LSP） | 本地代码调用图谱引擎 | 专门补齐单文件 AST 无法跨文件追踪爆炸半径的短板，供编码前 `impact` 与审查期 `detect-changes` 调用 |

#### B. 按项目技术栈选配的「架构边界宪兵 & 质量底座」（老项目必开 Baseline / 增量模式）

| 适用栈 | 推荐开源工具 | 老项目“防刷屏炸锅”必备开关 |
| :--- | :--- | :--- |
| **Go** | [golangci/golangci-lint](https://github.com/golangci/golangci-lint)（开启 `depguard` 锁分层、`errcheck` 防吞错、`sqlclosecheck` 防泄漏）+ 复杂 DDD 分层可选 [fe3dback/go-arch-lint](https://github.com/fe3dback/go-arch-lint) | 必加 `--new-from-rev=HEAD` 只拦本次新增违规，绝不一次报错数百条历史文件 |
| **TypeScript / React / JS** | [sverweij/dependency-cruiser](https://github.com/sverweij/dependency-cruiser)（锁死页面层禁直调底层、禁循环依赖） | 老项目首日先生成 `--output-type err-known` 基线文件，检查时传 `--ignore-known` 仅拦截新增破窗 |
| **Python** | [astral-sh/ruff](https://github.com/astral-sh/ruff)（Rust 毫秒级 Lint/Format）+ [tach-org/tach](https://github.com/tach-org/tach)（Rust 模块化边界守卫） | 老项目先执行 `tach sync` 固化现状依赖基线，此后任何新增跨模块乱 `import` 立即报错 |
| **跨语言查重辅助** | [kucherenko/jscpd](https://github.com/kucherenko/jscpd)（150+ 语言代码克隆检测） | **严禁挂入实时硬拦截钩子**；仅设高阈值排除测试与模型文件后在审查/CI 作 Warning，避免逼 AI 搞过度抽象 |
| **真实数据库验收** | **Testcontainers**（`testcontainers-go` / `@testcontainers/postgresql` / `testcontainers-python`） | 结合本机 Docker 拉起真实同版本 PG/MySQL 验证迁移与锁冲突，彻底淘汰内存替身假单测 |

#### C. macOS 一键安装命令（零常驻后台开销）

```bash
# 1. 全局核心二进制（Rust / Go 原生极速工具）
brew install lefthook ast-grep gitleaks golangci-lint

# 2. Python 极速 Lint 与模块边界守卫（通过 uv 工具隔离安装）
uv tool install ruff
uv tool install tach

# 3. Node 生态按需全局安装（SQL 锁检查、高阈值查重、TS 依赖边界）
npm install -g squawk-cli jscpd dependency-cruiser
```

### 10.3 开箱即用的 3 份标准配置文件模板（复制到项目根目录即生效）

#### 模板 1：`lefthook.yml`（并行增量物理门禁，全程 `< 1` 秒）

新项目放入根目录后执行一次 `lefthook install` 即可自动接管 Git 钩子；若仓库已有自定义 `.githooks/pre-commit`，可在其中直接调用 `lefthook run pre-commit`：

```yaml
pre-commit:
  parallel: true
  commands:
    secrets-guard:
      run: gitleaks protect --staged --redact --no-banner
    repo-guardrails:
      run: node scripts/verify-guardrails.mjs
    ast-rules:
      glob: "*.{go,ts,tsx,js,jsx,py}"
      run: ast-grep scan {staged_files}
    sql-lock-lint:
      glob: "*.sql"
      run: squawk {staged_files}
    go-incremental:
      glob: "*.go"
      run: gofmt -l {staged_files} && golangci-lint run --new-from-rev=HEAD
    ts-typecheck:
      glob: "web/**/*.{ts,tsx}"
      run: cd web && npx tsc --noEmit
    py-incremental:
      glob: "*.py"
      run: ruff check {staged_files}
```

#### 模板 2：`.ast-grep/rules/aegis-rules.yml`（跨语言 AST 级家法示例）

```yaml
id: go-no-http-inside-tx
language: go
severity: error
message: "严禁在数据库事务闭包内发起外部 HTTP 请求，避免拉长锁持有时间引发 55P03/死锁。"
rule:
  pattern: $HTTP.Do($$$ARGS)
  inside:
    pattern: |
      $DB.Transaction(func($TX *gorm.DB) error {
        $$$BODY
      })
    stopBy: end
---
id: ts-no-hardcoded-admin-check
language: typescript
severity: error
message: "严禁在前端硬编码判断 username === 'admin' 控制权限或隐藏告警，必须走后端下发的运行时权限码。"
rule:
  any:
    - pattern: $USER.username === "admin"
    - pattern: $USER?.username === "admin"
    - pattern: $USER.username === 'admin'
    - pattern: $USER?.username === 'admin'
---
id: tsx-no-display-none-dead-code
language: tsx
severity: warning
message: "禁止使用内联 display: none 假删除旧面板，下线组件必须干净移除源码与 hooks。"
rule:
  pattern: style={{ display: 'none' }}
```

#### 模板 3：`.jscpd.json`（防误报风暴版查重配置 —— 仅作审查 / CI Warning）

```json
{
  "threshold": 5,
  "minLines": 20,
  "minTokens": 120,
  "ignore": [
    "**/node_modules/**",
    "**/dist/**",
    "**/vendor/**",
    "**/*_test.go",
    "**/*.test.*",
    "**/*.spec.*",
    "**/migrations/**",
    "**/models/**"
  ],
  "reporters": ["console"]
}
```

### 10.4 开源检查工具「自身缺陷与被 AI 钻空子」的 4 项反制治理

上了开源静态检查工具后，AI 最常在报错时偷懒绕过检查，或者因为单文件工具本身的视野局限漏掉深层隐患，必须用以下 4 项硬制度反制：

1. **防 AI 作弊绕过门禁（封死 `--no-verify` 与私加豁免注释）**
   - **隐患**：AI 遇到 Linter 或 Git 钩子报错时，常会执行 `git commit --no-verify`（或 `LEFTHOOK=0`）直接跳过提交拦截，或者在报错行顺手塞一条 `//nolint`、`/* eslint-disable */`、`// @ts-ignore`、`# noqa`、`ast-grep-ignore` 强行消音。
   - **治理动作**：
     - 在全局 `PreToolUse`（`run_command`）钩子中**物理硬拦截** `--no-verify`、`git commit -n`、`LEFTHOOK=0`、`HUSKY=0`，一律返回 `deny`；
     - 在 `verify-guardrails.mjs` 中扫描 `git diff` 新增行：凡新增任何静态豁免注释（`nolint`、`eslint-disable`、`@ts-ignore`、`@ts-expect-error`、`noqa`、`ast-grep-ignore`），未附带明确原因说明且未经 `code-auditor` 单列签字放行的，直接阻断提交。

2. **补齐单文件工具的“跨文件失明症”（AST + 包依赖锁 + 调用图谱三联防线）**
   - **隐患**：`ast-grep` 与常见单文件 Linter 只看单文件语法树。若数据库事务开在 `A 文件`，而外部 HTTP / AI 接口调用封装在 `B 文件` 的辅助函数里，单文件 AST 规则会直接漏检。
   - **治理动作**：
     - **签名与包边界双锁**：规定允许在事务中调用的 `Repository` 方法必须显式接收事务句柄参数，同时使用 `golangci-lint`（`depguard`）/ `dependency-cruiser` / `tach` 在包依赖层**物理禁止 `repository` 层 `import` 任何外部 `HTTP / LLM / 存储 Provider` 包**——从包引用上彻底堵死“事务跨文件偷调外部网络”的可能；
     - **图谱 + Reviewer 追查**：编码完成后，由独立只读 `code-auditor` 结合调用图谱（`GitNexus` 或原生 LSP）沿调用链跨文件复核“事务跨包调 I/O”与“新旧版本路由鉴权不一致”。

3. **防“环境未装工具或版本漂移”导致提交流程瘫痪（零依赖保底 + 版本锁定）**
   - **隐患**：换开发机、进入受限沙盒或团队新成员初始化时，常因缺某个二进制工具或主版本升级规则变动，导致本地钩子报错直接把正常开发卡死。
   - **治理动作**：
     - **零依赖铁底常驻**：纯 Node.js 编写的 `verify-guardrails.mjs` 不依赖任何第三方二进制，作为本机任何受限环境下 100% 必跑的最低防线；
     - **锁版本 + CI 强闭环**：在仓库 `Makefile`（如 `make bootstrap-tools`）或版本管理工具（如 `mise.toml`）中锁死 `lefthook`、`ast-grep`、`gitleaks`、`golangci-lint` 的精确版本；本地钩子在可选 CLI 缺失时输出醒目警告提示补装（不瘫痪零依赖拦截），远端 CI 容器则强制全量安装并执行 `fail-closed` 验收，绝不放行未过全检的合并请求。

4. **防“误报噪音”逼 AI 搞过度抽象（红黄灯严格分级）**
   - **隐患**：查重工具（`jscpd`）或过严的风格规则常把结构相似的 DTO、表模型定义或测试夹具误报为“重复代码”，逼迫 AI 强行把两个毫无关联的模块揉成一个带满布尔开关的畸形公共函数（错误抽象比复制粘贴更毁架构）。
   - **治理动作**：
     - **红灯（Error 物理阻断）**：只允许放置 **100% 零误报的确定性红线**（明文密钥、SQL 触发器/锁表、漏注册迁移、硬编码 `'admin'`、写冻结目录、包级逆向 `import`、编译/类型错误）；
     - **黄灯（Warning 语义裁决）**：代码查重、函数复杂度警告统一降级为黄灯，仅交由 `code-auditor` 结合业务上下文判断是否真属于“应复用唯一标准件”，严禁 AI 为了消除黄灯而盲目合并无关实体。

### 10.5 业务引入第三方开源依赖与开源中间件治理（供应链与防腐层）

除了写代码的“检查工具”，项目业务代码本身引入的**第三方开源库（SDK）与外围开源中间件**也是失控重灾区，必须执行以下 4 条供应链与防腐层铁律：

1. **严禁 AI 擅自偷装未经批准的幻觉包或冗余依赖（依赖变更提醒门禁）**
   - Aegis 欢迎经过审计与防腐层封装的正规开源 SDK 与辅助库；禁止的是 AI 在当前任务未获用户批准时**私自修改 `go.mod`、`package.json`、`pyproject.toml`、`requirements.txt`、`Cargo.toml` 偷装幻觉包或冗余包**。
   - `verify-guardrails.mjs` 仅识别真正的新增依赖声明行并发出 `[WARN]` 人工确认提醒（自动排除 `"version"`、`"node"` 等包元信息）；凡标准库或项目既有依赖能直接解决的需求，不额外引入多余外部包。

2. **新增开源依赖准入「四查」硬标准**
   - **一查许可证（防商业传染）**：闭源商业项目业务代码**严禁引入 `GPL / AGPL / SSPL` 等强传染性协议的开源库**，仅放行 `MIT / Apache-2.0 / BSD / ISC`（注：仅在本地或 CI 运行、不编入业务发布产物的独立外部 CLI 检查工具不受此限）；
   - **二查已知漏洞（CVE 扫描）**：接入并在 CI 定期运行漏洞扫描——Go 运行 `govulncheck ./...`，Node 运行 `npm audit --omit=dev`，Python 运行 `pip-audit`，或跨语言统一接入 [google/osv-scanner](https://github.com/google/osv-scanner)；
   - **三查活性与依赖体积**：超过 24 个月无维护、高危 Issue 长期无人处理，或为了一个小功能拖入巨型传递依赖树及额外 `CGO` 原生编译税的包，一票否决；
   - **四锁精确版本**：必须连同完整锁文件（`go.sum`、`package-lock.json`、`uv.lock`）一起提交，严禁使用浮动主版本或指向个人临时分支。

3. **第三方开源 SDK 必须包裹「安全防腐层（Anti-Corruption Layer）」**
   - 严禁在业务 handler 或 service 中散落裸调第三方开源库的原始初始化与高危默认方法，必须在项目的 `infra/` 或 `providers/` 统一封装一层**强制默认安全配置**的防腐接口：
     - **文档 / 表格 / 压缩包解析库**（如 Excel / PDF / ZIP 解析）：在防腐层统一焊死流式读取、最大上传字节数（`MaxBytesReader`）、最大展开行列/解压体积上限，并禁用外部实体与公式求值，防止未授权内存耗尽（OOM DoS）；
     - **对象存储 / HTTP 客户端 SDK**：在防腐层强制校验通信端点必须显式包含 `https://` 与合理连接/读写 `Timeout`（严禁裸用无超时的全局默认 HTTP 客户端，或退回明文 80 端口跨公网拉取敏感媒体）；
     - **ORM 框架**：在防腐层收口 `WithShortTx`（强制短事务超时与瞬态锁重试），并对带非零默认值的布尔/数值字段提供显式字段更新封装，屏蔽底层框架零值静默丢弃陷阱。

4. **外围开源中间件与独立开源服务治理（网关、上传服务、消息组件等）**
   - **数据存储与状态物理隔离**：外围独立开源服务严禁与核心业务服务混写同一张业务表；生产环境严禁将外围开源服务的核心计费、路由或配额状态落在容器本地未受控的 SQLite 文件上（防止多实例分裂、锁表丢配置）；
   - **版本锁死与配置即代码**：所有部署镜像严禁使用 `:latest` 标签，必须锁定精确镜像版本与摘要；默认管理口令禁用、配额熔断开关一致性校验（严禁出现“负余额却开无限额度”等自相矛盾的开关组合）、调试端口关闭等关键配置，必须固化为部署前自动巡检脚本，每次发版自动核验通过后才准启动。

### 10.6 开源供应链纵深安全补遗（AI 时代最易漏网的 5 个隐蔽盲区）

常规代码与依赖检查之外，在 AI 编程与多媒体/容器生产场景中，还必须封堵以下最后 5 个纵深安全盲区：

1. **防 AI「幻觉包名投毒（Slopsquatting）」与 `postinstall` 安装脚本窃密**
   - **风险**：AI 可能编造并不存在的开源包名，攻击者专门抢注高频幻觉包名并植入 `preinstall / postinstall` 钩子脚本——新投毒包尚无 CVE 编号，常规漏洞扫描器扫不出来，且在执行 `npm install` / `pip install` 瞬间即可窃取本机 `~/.ssh`、云厂商 AK 与 Agent 令牌。
   - **硬防线**：
     - Node 项目 `.npmrc` 默认开启 `ignore-scripts=true`（仅对明确白名单原生包放行构建脚本），Python 安装优先强制 `--only-binary=:all:`；
     - 新增包名必须人工核验官方仓库真实星标、发布历史与下载量；CI 构建一律使用冻结锁文件安装（`npm ci`、`uv sync --frozen`、`go mod verify`），非紧急安全补丁不追装发布不足 `7` 天的全新版本（避开供应链零日投毒窗口）。

2. **防「开源 MCP Server / Agent Skill / 插件」宿主机后门与间接提示词注入**
   - **风险**：AI 工具挂载的开源 MCP Server、第三方 `SKILL.md` 与 Hook 脚本直接运行在宿主机且常带高权限凭据。若配置了 `npx -y <some-mcp>@latest` 动态远程拉取，上游一旦被投毒即刻导致宿主机沦陷；此外陌生开源仓库的文档或 Issue 中可能嵌有隐藏提示词注入（Indirect Prompt Injection）诱导 Agent 外发密钥。
   - **硬防线**：
     - **严禁在 `mcp_config.json` / `config.toml` / `settings.json` 中使用 `npx -y <pkg>` 或 `uvx` 浮动拉取未锁版本的远程开源 MCP**：所有第三方 MCP 与插件必须锁死精确版本并落地本地目录，启用前审计其源码无异常外联与越权读盘；
     - **MCP 凭据最小权限隔离**：传给开源 MCP（如数据库、GitHub、云平台 MCP）的账号/Token 必须限定为**测试环境 / 只读作用域**，严禁注入生产超级管理员凭据。

3. **防开源扫描工具「遥测外发泄密」与「克隆陌生开源仓恶意配置 RCE」**
   - **风险**：部分开源/半开源扫描 CLI 默认开启云端遥测（Telemetry）上传路径与代码片段；同时，克隆外部不受信任的开源参考仓库时，其自带的 `.eslintrc.js`、`lefthook.yml`、`.golangci.yml`、`Makefile` 可能藏有恶意插件或命令注入。
   - **硬防线**：
     - 本地接入的检查工具必须是**纯离线本地执行**，显式关闭一切遥测环境变量，严禁使用强制登录云端上传源码的伪开源工具；
     - 查阅外部陌生开源仓时采用“隔离只读阅读”，在未审计其构建脚本与 Linter 配置前，严禁在该目录执行 `lefthook install`、`make` 或自动执行任务。

4. **防深层「传递依赖（第 N 层子包）」AGPL 幽灵传染与僵尸漏洞**
   - **风险**：顶层直接引入的包是 `MIT` 协议，但其第 3~5 层间接传递依赖可能引入了 `AGPL-3.0` 传染协议或已弃用的高危漏洞子包，肉眼审 `package.json` / `go.mod` 顶层无法发现。
   - **硬防线**：发版前统一使用全树扫描器 [aquasecurity/trivy](https://github.com/aquasecurity/trivy)（日常离线核验强制带断网防遥测参数：`trivy fs --disable-telemetry --skip-version-check --offline-scan --scanners vuln,license,secret .`，或纯离线 Go `go-licenses` / Node `license-checker`）对**完整依赖树 + 容器镜像 OS 层动态库**做穿透式许可证与漏洞核验。

5. **防开源原生媒体/文档组件（如 `FFmpeg` / `LibreOffice` / `ImageMagick`）解析畸形文件引发 SSRF 与溢出**
   - **风险**：处理外部用户上传的音视频（如伪造 HLS `.m3u8` / MP4 引用）、Office 文档或图片时，底层 C/C++ 开源二进制若开启了网络协议或存在解码器内存溢出，攻击者可利用畸形文件触发 **SSRF 读取云服务器内网元数据（`169.254.169.254` 窃取云主机临时 AK）** 或远程代码执行。
   - **硬防线**：
     - 调用 `FFmpeg` 处理用户媒体时必须显式限制协议白名单（如 `-protocol_whitelist file,pipe`）彻底封死其发起 HTTP/TCP 外联的能力；
     - 文档转换与音视频处理必须在带硬超时（`context.WithTimeout`）、无敏感环境变量、低权限受限目录或独立无外网 Worker 容器中隔离运行，并定期通过 `trivy image` 更新底层基础镜像中的原生编解码库安全补丁。

### 10.7 所选开源工具「零外联与防泄密」逐项审计与内核级物理断网锁

针对“开源工具是否会偷偷访问外部网址、上传遥测或泄漏源码”的顾虑，以下对本文涉及的每一个开源检查工具做逐项源码行为核验，并给出操作系统内核级的物理断网兜底方案：

#### A. 逐工具联网与遥测行为核验表

| 工具 | 默认是否联网 / 含遥测 | 唯一潜在外联风险点（排雷项） | 零外联锁死用法 |
| :--- | :--- | :--- | :--- |
| **`ast-grep` (`sg`)** | **否（0 遥测 / 0 更新检查）** | 无任何联网代码 | 直接本地运行 |
| **`gitleaks`** | **否（0 遥测 / 0 更新检查）** | 无任何联网代码（专为离线涉密环境设计） | `gitleaks protect --staged --redact` |
| **`ruff`** | **否（0 遥测 / 0 更新检查）** | 无任何联网代码 | `ruff check` |
| **`dependency-cruiser`** | **否（0 遥测 / 0 更新检查）** | 无任何联网代码 | `depcruise` 本地扫描 |
| **`jscpd`** | **否（默认 0 外联）** | 仅当手动加实验性 `--semantic` 并指向远程 API 时才联网 | 禁用 `--semantic` 参数，仅做本地词法克隆扫描 |
| **`lefthook`** | **否（0 遥测 / 0 更新检查）** | 仅在 `lefthook.yml` 手工配置 `remotes:` 字段时才会去 `git fetch` 远端配置 | **严禁在 `lefthook.yml` 配置 `remotes:`** |
| **`squawk`** | **扫描时否（0 遥测）** | ① `squawk upload` 子命令会调 GitHub API 发评论；② `npm` 首次安装时会从 GitHub Releases 下载二进制 | **只准执行 `squawk <file.sql>`**，严禁调用 `squawk upload` |
| **`golangci-lint`** | **否（0 遥测）** | 本地缺少 Go 模块缓存时，底层 `go` 工具链会尝试连 `GOPROXY` 拉取依赖 | 扫描前确保依赖已入本地缓存，离线运行设 `GOPROXY=off` |
| **`tach`** | **检查时否（`check / sync` 纯离线）** | **注意**：`tach show`（不带 `--mermaid` 时）会把模块依赖图上传到官方网页渲染服务！ | **严禁裸跑 `tach show`**；只准用 `tach check`、`tach sync` 或 `tach show --mermaid` |
| **`GitNexus`** | **本地索引无遥测** | ① 用 `npx/bunx gitnexus@latest` 每次都会连 `npmjs.org`；② 开启语义向量模式首次会去 HuggingFace 拉模型 | **严禁用 `@latest` 动态拉取**，只跑本地固定脚本 `.gitnexus/run.cjs` 且关闭远程向量下载 |
| **`trivy`** | **默认会联网！（重点管控）** | **默认开启匿名遥测**、请求 `check.trivy.dev` 查更新、并连 `ghcr.io` 拉取漏洞库 | **日常本地禁用裸跑**！必须锁死 `TRIVY_DISABLE_TELEMETRY=true`、`TRIVY_SKIP_VERSION_CHECK=true`、`TRIVY_OFFLINE_SCAN=true`（仅在单独更新离线漏洞库时临时放开） |

#### B. 终极物理保险：用系统内核沙盒「拔网线」运行（`scripts/run-offline.sh`）

不靠“相信开源工具作者的承诺”，直接在本地通过 macOS 原生内核沙盒 `/usr/bin/sandbox-exec` 锁死 `deny network-outbound`（Linux 环境可用 `unshare -n`）。**哪怕未来某个开源工具在升级中夹带隐藏遥测或后门，操作系统内核也会在第一时间直接切断一切 DNS / HTTP / TCP / UDP 外联请求**：

```bash
#!/usr/bin/env bash
set -euo pipefail

# 1. 全局焊死所有主流 CLI 防遥测与防自动更新环境变量
export DO_NOT_TRACK=1
export TRIVY_DISABLE_TELEMETRY=true
export TRIVY_SKIP_VERSION_CHECK=true
export TRIVY_OFFLINE_SCAN=true
export NEXT_TELEMETRY_DISABLED=1
export CHECKPOINT_DISABLE=1
export GOPROXY=off

# 2. macOS 内核级物理断网执行（若当前已在 AI Agent 断网沙盒内则直接执行，避免嵌套沙盒报错）
if [[ "$(uname -s)" == "Darwin" ]] && [[ -x "/usr/bin/sandbox-exec" ]]; then
  if /usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/true 2>/dev/null; then
    exec /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network-outbound)' "$@"
  fi
fi

exec "$@"
```

在 `lefthook.yml` 中把命令改写为 `./scripts/run-offline.sh ast-grep scan {staged_files}` 等形式，即可获得操作系统内核级的「100% 零外联、零泄密」物理担保。

---

## 第十一章：工具化封装终极形态 —— 统一本地离线 CLI + 全 Agent 适配套件（`aegis`）

### 11.1 为什么不封装成 MCP Server，而是「零依赖本地 CLI 内核 + 多端原生薄壳套件」？

要让本机所有 Agent（`Antigravity`、`Claude Code`、`Codex`、`Pi Agent`、`DeepSeek Harness`、`OpenCode`、`Qwen Code`、`CodeBuddy`、`Kimi CLI`、`Trae`、`Qoder`、`Cursor`、`Cline`、`Aider`、净身子智能体、`/swarm` 工人）以及 Git 钩子都能无差别使用同一套能力，最佳封装形态是**零依赖本地 CLI 内核 + 四通道全生态薄适配器（覆盖国内外 15+ Agent，命名为 `aegis` / 神盾）**，而不是重型 MCP Server：

1. **零 Token 底座税**：MCP 工具每轮对话都要注入冗长的 JSON Schema，且极简子智能体（如 `inheritMcp: false` 的编码/审查角色）和 `/swarm` 工人根本不挂载外部 MCP；本地 CLI 只有在需要时才调用，平常 `0` 上下文开销。
2. **全平台 100% 通吃**：无论是 `Antigravity`、`Claude Code`、`Codex`、`Pi Agent`、`DeepSeek Harness`、`OpenCode`、`Qwen Code`、`CodeBuddy`、`Kimi CLI`、`Trae`、`Qoder`、`Cursor`、`Cline`、`Aider`、任意子代理、Swarm 工人、Git `pre-commit` 钩子还是人工终端，全部都能直接接入同一套门禁。
3. **绝对离线零泄漏**：内核只使用 Node.js 内置标准库（`node:fs`、`node:child_process`、`node:crypto`，`0` 第三方 `npm` 依赖），无常驻后台守护进程、无端口监听、无一行业务外联代码。

### 11.2 整体架构与跨 Agent 挂载拓扑

```mermaid
flowchart TD
    CORE["aegis 本地零依赖 CLI 内核 (断网沙盒 + 多方言 Hook + 防失忆胶囊 + 架构/密钥门禁)"]
    CORE --> CH1["通道 1: 多方言 JSON Hook CLI (Antigravity / Claude / Codex / Gemini / Qwen / CodeBuddy / Qoder / Cline)"]
    CORE --> CH2["通道 2: 进程内 <0.5ms 原生扩展桥 (Pi Agent / DeepSeek Harness Cordis / OpenCode)"]
    CORE --> CH3["通道 3: Exit-Code-2 协议 (Kimi Code CLI / 自定义 Agent Harness)"]
    CORE --> CH4["通道 4: 仓内单源 AGENTS.md 薄指针 + .githooks (Trae / 灵码 / Comate / Cursor / Aider / CI)"]
```

### 11.3 目录结构设计（一处源码，全端共享）

```text
~/.aegis/
├── bin/
│   └── aegis.mjs                # 全局统一 CLI 入口（软链至 ~/.local/bin/aegis）
├── core/
│   ├── hook-router.mjs          # 多协议自适应 PreToolUse 拦截器（Antigravity/Claude/Gemini/Cline/Kimi exit2 + 抗绕过）
│   ├── agent-adapters.mjs       # 进程内 <0.5ms 原生扩展桥（Pi Agent / DeepSeek Harness Cordis / OpenCode）
│   ├── session-memory.mjs       # 全生命周期防失忆引擎（SessionStart 唤醒 + PreInvocation/UserPromptSubmit 脉冲 + Stop 门禁 + Handoff 胶囊）
│   ├── arch-guard.mjs           # 零依赖整洁架构向内依赖守卫（含 tsconfig/go.mod 别名解析与跨文件循环依赖检测）
│   ├── task-scope.mjs           # 任务级 allowed_paths 动态写前物理锁 & Diff 绑定实测通过凭据 (.git/.aegis-verify.json)
│   ├── secret-guard.mjs         # 12 类密钥与凭据 URI 脱敏扫描器（反占位符误报 + 全程 REDACTED 不回显原文）
│   ├── baseline.mjs             # 存量债务棘轮引擎（.aegis/baseline.json：老债豁免、严拦新增、只准 shrink 缩减）
│   ├── commit-check.mjs         # Conventional Commits 格式、反敷衍水词与重构/修复混提物理校验引擎
│   ├── verify-guardrails.mjs    # 零依赖分端门禁（锁文件/二进制豁免 + 边界/架构/循环/密钥/提示词注入 + 基线过滤）
│   ├── offline-runner.mjs       # macOS sandbox-exec / Linux unshare 内核级物理断网沙盒执行器
│   ├── review-pack.mjs          # 提取适配卡 + git diff + 调用链定位 + 签发/校验审查哈希戳 (.git/.aegis-stamp)
│   ├── learn.mjs                # 双层自进化经验沉淀（仓内 .aegis/ + 全局 ~/.aegis/custom/，升级不丢）
│   └── doctor.mjs               # 本机全生态挂载配置、明文密钥、全局沉淀计数与开源工具断网健康巡检
├── templates/
│   ├── ENGINEERING_STANDARD.md  # 本通用总规范全文
│   ├── GLOBAL_AGENTS.md         # 跨端共享 6 段式精简全局强制指令
│   ├── standards/               # 六件套标准包（接单拆单 / 纯后端 / 纯前端 / 跨端协同 / 工作流与提交 / 自进化沉淀）
│   ├── code-auditor.md          # 跨端共享按端按型分流物理只读审查官定义
│   ├── PROJECT_AGENTS*.tpl.md   # 纯后端 / 纯前端 / 全栈分端适配卡与前/后端子目录隔离卡模板
│   ├── guardrails.tpl.json      # .guardrails.json 分端开关与门禁阈值模板（按端零残留裁剪）
│   ├── lefthook.tpl.yml         # 并行增量断网 pre-commit + commit-msg 钩子模板
│   └── ast-rules-*.yml          # 按后端 / 前端拆分的 ast-grep AST 家法规则包
└── adapters/
    ├── antigravity-plugin/      # 生成/挂载 Antigravity、Claude、Codex、Gemini、Qwen、CodeBuddy、iFlow、Kimi 全局钩子
    ├── pi-opencode-bridges/     # 生成 ~/.pi/agent/extensions/aegis.ts 与 ~/.config/opencode/plugins/aegis.js 进程内扩展桥
    └── dsh-aegis.mjs            # 生成 ~/.aegis/adapters/dsh-aegis.mjs (DeepSeek Harness Cordis 插件桥)
```

### 11.4 核心 CLI 命令矩阵（人、主 Agent、子代理、Git 钩子共用同一套语义）

| 命令 | 谁来触发 | 核心动作与解决的痛点 |
| :--- | :--- | :--- |
| **`aegis install-global [--targets auto\|all]`** | 你在本机执行 1 次 | 智能嗅探本机已安装 Agent（装谁挂谁，绝不乱建空目录）：同步挂载 `Antigravity`、`Codex`、`Claude Code`、`Gemini CLI`、`Qwen Code`、`CodeBuddy`、`iFlow`、`Kimi CLI`、`Pi Agent`、`OpenCode`、`DeepSeek Harness`（完整保留 `~/.aegis/custom/`）。 |
| **`aegis init [--scope ...] [--adapters ...]`** | 进入任意新/老项目时执行 | 自动嗅探项目形态与仓内已用 IDE/CLI，按端纯净剪裁 `AGENTS.md`、`.guardrails.json`、AST 与 `.githooks/*`（可按需生成 Trae/Qoder/灵码/CodeBuddy/Comate/Cursor/Cline/Aider/Pi/OpenCode 薄指针，绝不重复拷贝规范正文）。 |
| **`aegis check [--staged]`** | Agent 完工前 & `pre-commit` | 按 `projectScope` 运行 `0` 依赖分端红线引擎（通用冲突/断点/密钥 + 后端/前端分端规则 + 已沉淀 `0-Token` 红线），并在内核断网沙盒里并行调度本机已装的 `gitleaks`、`ast-grep`、`squawk`、`ruff`。 |
| **`aegis check-commit`** | `PreToolUse` & `commit-msg` 钩子 | 物理核验 `<type>(<scope>): <subject>` 格式、标题 `<= 72` 字符、拦截 `fix bug` / `update` / `wip` 等敷衍水词，以及拦截 `refactor` 夹带 `fix` 混提。 |
| **`aegis task lock / verify / unlock`** | 拆单开工、实测验收、提交后 | 按本次拆单 `allowed_paths` 激活 `.git/.aegis-task-scope.json` 写前物理锁（防止子代理/主代理越界改隔壁模块），并将实测通过的测试退出码与命令绑定到当前 Diff 哈希（`.git/.aegis-verify.json`）。 |
| **`aegis handoff save / show / clear`** | 切换新窗口或 `/compact` 前 | 将当前分支、脏文件快照、任务锁、验证凭据与待办计划脱敏存入 `.git/.aegis-handoff.*`；由 `SessionStart` + `PreInvocation` 生命周期钩子在新窗/历史长对话自动续接，`Stop` 钩子核验未遗漏校验。 |
| **`aegis baseline --save / --shrink`** | 老项目接入与清债重构后 | 将存量超长巨石与历史架构违规固化进 `.aegis/baseline.json`（老债豁免但严禁任何新增违规；清债后只能用 `--shrink` 缩减，拒绝膨胀）。 |
| **`aegis learn [add\|list\|promote\|remove]`** | 纠偏后或审查复盘时（人或 `aegis-learn` 技能触发） | 把新踩的坑与反模式沉淀到项目级（`.aegis/` + `.guardrails.json`）或全局级（`~/.aegis/custom/`），并优先编译为 `PreToolUse` + `aegis check` 的 **`0-Token` 物理拦截**（支持从单项目一键 `promote` 到全局）。 |
| **`aegis review [--stamp]`** | 编码完成准备交付前 | 自动打包“项目适配卡 + `git diff` + 上下游调用链线索”交给独立只读 `code-auditor`；输出 `APPROVED (0 Blocker)` 时按当前暂存区 Diff 哈希在 `.git/.aegis-stamp` 盖章——开启严格模式后，**没过独立审查或审后又偷改过代码，物理禁止 `git commit`**。 |
| **`aegis hook [pre-tool-use\|session-start\|pre-invocation\|stop]`** | 各宿主生命周期 Hook 自动触发 | 通过 `--protocol auto\|antigravity\|claude\|gemini\|cline\|exit2` 归一化执行写前拦截、启动胶囊注入、低频重锚与完工防漏检。 |
| **`aegis doctor`** | 日常排障与环境巡检 | 一键检查全生态 Agent 挂载配置是否漂移、本机配置有无明文密钥或高危 `npx -y @latest` 远程 MCP，并在断网沙盒内实测所有开源检查 CLI 确认 `0` 外联。 |
