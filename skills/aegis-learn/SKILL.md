---
name: aegis-learn
description: 当用户在对话中纠正了 AI 编码错误、code-auditor 拦截了典型缺陷、或刚修完可复发的线上/边界 Bug 时使用，将踩坑经验双层沉淀（项目级团队共享 / 全局个人 ~/.aegis/custom/），并优先把代码反模式转为 0-Token 物理硬拦截规则。
---

# Self-Evolution & Experience Persistence (Aegis Learn)

## 何时主动唤醒本技能
1. **用户当场纠偏**：用户在对话中指出“别用这个老方法”、“以后禁止这么写”、“改 X 时必须顺手改 Y”；
2. **审查拦截典型坑**：`code-auditor` 抓出了高复发 `[Blocker]`（如漏时区时间、裸调第三方 SDK、跨租户漏防）；
3. **缺陷修完复盘**：`fix` 任务补齐回归测试后，提炼一条今后永远不再踩同一坑的物理护栏。

## 沉淀核心原则（软经验 ➔ 0-Token 硬门禁）
1. **能写成硬拦截的，绝不仅写提示词**：
   - 明确有坏代码特征（如禁调用某危险函数/裸接口）➔ 用 `--forbid "<regex>"` 直接写入 `.guardrails.json` 或 `~/.aegis/custom/global-guardrails.json`，由 `PreToolUse` 和 `aegis check` 实现 **0-Token 物理秒拦**；
   - 存在“改文件 A 必须同步更新文件 B” ➔ 用 `--pair "path/A:path/B"`；
   - 发现必须彻底锁死的废弃目录 ➔ 用 `--freeze "legacy/foo/"`；
   - 纯架构思路/约定类经验 ➔ 用精简一句话 `--lesson "<单行经验>"`。
2. **双层按需沉淀（不污染无关仓库）**：
   - **项目专有约定**（某项目特有的 API、组件或目录）➔ 默认 `--project`（随仓库 `.aegis/LESSONS.md` + `.guardrails.json` 提交，全团队共享）；
   - **跨所有项目通用的技术/工程铁律** ➔ 加 `--global`（沉淀至 `~/.aegis/custom/`，重装/升级 Aegis 永不丢失），或用 `aegis learn promote <id>` 从单项目一键升格为全局家法。

## 标准执行命令

```bash
# 1. 将代码反模式沉淀为本项目 0-Token 物理硬拦截（支持 --paths 限定生效目录与 --tags 记忆检索标签）
aegis learn add --project --domain backend \
  --title "禁用无时区 time.Now()" \
  --reason "统一使用 clock.NowUTC()" \
  --forbid "time\\.Now\\(\\)" \
  --paths "internal/order,internal/pay" \
  --tags "时区,UTC,订单"

# 2. 按需检索与当前任务最匹配的历史记忆
aegis learn match --query "订单退款 时区" --files "internal/order/service.go"

aegis learn show L-xxxxxxxx  # 用上一步的 ID 读取单条经验详情

# 3. 沉淀文件联动同步约束
aegis learn add --project --domain collaboration \
  --title "改 API 封装必须同步契约清单" \
  --pair "web/src/services/api.ts:scripts/api-contract-manifest.json"

# 4. 沉淀跨项目全局架构经验（存于 ~/.aegis/custom/，升级不丢）
aegis learn add --global --domain frontend \
  --title "列表数字 0 与 false 禁止用 || 兜底" \
  --lesson "渲染数值 0 或布尔 false 时统一使用 ?? 而非 ||，防止误显示为 '-'。"

# 5. 查看与跨端升格
aegis learn list
aegis learn promote L-xxxxxxxx
```
