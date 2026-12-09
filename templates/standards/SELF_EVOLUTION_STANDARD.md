# 双层自进化与经验沉淀标准（Aegis Self-Evolution Standard）

> 再完备的初始规则也不可能预设每个团队的专属业务踩坑。本标准定义了 **「`aegis-learn` 技能触发 ➔ `aegis learn` CLI 固化 ➔ `PreToolUse` 与 `aegis check` 0-Token 物理拦截」** 的越用越强闭环。

---

## 一、双层经验池架构（团队共享 vs 个人全局免疫，升级不丢）

| 层级 | 存储位置 | 适用范围 | 持久化与生命周期保障 |
| :--- | :--- | :--- | :--- |
| **项目级经验层<br>（`--project`，默认）** | 仓内 `.aegis/learned-rules.json`<br>+ `.aegis/LESSONS.md`<br>+ `.guardrails.json` | 当前项目的特有业务坑、内部封装入口名、特定文件联动约束 | 随 `git commit` 共享给全部团队成员及任意 AI 代理 |
| **全局个人进化层<br>（`--global`）** | 用户目录 `~/.aegis/custom/`<br>（`learned-rules.json` + `GLOBAL_LESSONS.md` + `global-guardrails.json`） | 跨项目通用的工程铁律（如禁用裸时间函数、全局禁库/禁路径模式） | **独立于插件与运行时安装包**：执行 `install-global` 重装升级或 `uninstall-global` 时**永久保留不被清空** |

---

## 二、核心演进原则：「软记忆」优先升级为「0-Token 硬门禁」

如果把所有历史教训全堆进 Markdown 提示词，规则文档会越来越胖（既浪费 Token，又稀释模型注意力）。Aegis 强制遵循以下进化优先级：

1. **第一优先级：`--forbid` 代码反模式物理拦截（`0` 上下文 Token 开销）**
   - 只要教训有明确代码特征，直接固化成 `learnedForbidPatterns` 正则并带 `domain` 作用域；
   - 写入文件前 `PreToolUse` 钩子当场拒写，提交前 `aegis check --staged` 二次拦截；AI 就算彻底忘了提示词也写不进代码。
2. **第二优先级：`--pair` 文件配对同步 & `--freeze` 冻结路径（`0` 上下文 Token 开销）**
   - 把“改接口封装忘同步契约”、“误改旧目录”直接变成确定性规则。
3. **第三优先级：`--lesson` 高密度单行软规则（仅保留非模式化的架构判断）**
   - 自动按 SHA-256 去重更新；当 `lesson` 超过 `30` 条时自动告警，提醒把高频反模式转化为 `--forbid` 瘦身。

---

## 三、防误伤、防自锁与防膨胀三重保护

1. **正则安全防爆检查**：禁止保存空正则或匹配常规安全基线代码（如 `.*`、`.+`）的通配正则，防止全仓误杀。
2. **规则文件防自锁隔离**：`.guardrails.json` 与 `.aegis/` 目录自动豁免 `learnedForbidPatterns` 扫描，确保修改规则台账本身不会把自己锁死。
3. **分域与五维精准匹配**：沉淀规则按 `backend`、`frontend`、`general` 自动隔离扩展名与目录范围（后端正则不误伤前端，前端正则不误伤后端）；支持通过 `--paths` / `--tags` 绑定目录与业务标签，开窗记忆胶囊与 `aegis learn match` 会按项目形态、任务锁路径与中英文提问词零依赖动态召回最相关的经验。

---

## 四、常用命令速查

```bash
aegis learn add --title "..." --reason "..." --forbid "<regex>" [--paths "<p1,p2>"] [--tags "<t1,t2>"] [--domain backend|frontend|general] [--project | --global]
aegis learn add --title "..." --lesson "..." [--paths "<p1,p2>"] [--tags "<t1,t2>"] [--project | --global]
aegis learn add --title "..." --pair "src/api.ts:scripts/contract.json"
aegis learn match [--query "<text>"] [--files "<f1,f2>"] [--limit <n>]
aegis learn list [--project | --global | --all] [--json]
aegis learn promote <L-xxxxxxxx>         # 将某项目验证有效的规则一键升格为本机全局免疫
aegis learn remove <L-xxxxxxxx> [--global | --project]
```
