---
name: fengdi-delegate
description: 当用户要求把编码任务交给风笛/DeepSeek 4.1 Flash Local（尤其 Ultra）执行，或需要“主代理写大计划、另一个模型动手、主代理统筹验收”时使用。包含原生子代理路由、可见思考流的流式观察、直接 API CLI、计划模板、按复杂度分级的看门狗与验收流程。
---

# 风笛委派：主代理统筹，外部模型干活

## 角色分工（强制）

- **主代理 / Lead**：先侦察仓库、确定方案与边界，写出可直接执行的大计划；负责拆分任务、提供上下文、监督进度、审查最终 diff、运行或补做验证、整合交付。主代理保留最终决定权和用户沟通责任。
- **执行者**：优先使用 DSH 原生 `subagent`，让独立子代理在真实工作区动手改代码、读文件、跑测试并汇报。只有原生路由不可用或只需要纯文本分析时，才改用直接 API CLI。
- 用户要求“先写大计划再交出去”时，不能把含糊的一句话直接丢给 worker。计划要足够让一个看不到当前对话的新模型独立开工。
- worker 不提交、不推送；只有用户明确要求送上去时，主代理在验收后处理 git。

## 原生子代理（优先，能直接操作工作区）

已安装的 `@local/fengdi-delegate` 提供 `provider: fengdi-local`，经风笛 OpenAI 兼容 `/v1/chat/completions`（SSE，`api: openai-completions`）调用模型：

| 模型 ID | 用途 | 支持 effort |
|---|---|---|
| `deepseek-4.1flash-local-ultra` | 复杂编码、难 bug、架构/多文件改动，默认首选执行者 | `high`、`max` |
| `deepseek-4.1flash-local` | 较轻的分析、样板代码、复核、小任务 | `high`、`max` |

调用示例（工具参数）：

```json
{
  "name": "fengdi-worker-1",
  "description": "按计划实现缓存模块",
  "provider": "fengdi-local",
  "model": "deepseek-4.1flash-local-ultra",
  "reasoning_effort": "high",
  "prompt": "你是执行子代理。先完整阅读 tmp/delegation/<id>/PLAN.md；按计划在 C:/moj 实现、运行指定验证并汇报。不要 commit/push，不改计划外文件。"
}
```

要点：

- 原生子代理是 fresh context：看不到当前对话、本轮 in-flight turn 和主代理脑内推理。`prompt` 必须自包含，至少给出计划文件的绝对或仓库相对路径，并要求先读计划。
- 子代理继承当前工作目录和工具能力，可以直接实现。主代理在它工作期间不要并发修改同一批文件；独立模块才并行。并发上限遵循运行环境（默认最多 8 个）。
- 常规复杂任务先 `reasoning_effort: high`；特别难的正确性/协议/并发问题再考虑 `max`，成本和耗时更高。两模型不接受 low/medium/xhigh 等档位。
- 用 `list_subagent_models({provider:'fengdi-local'})` 可确认路由在线；安装信息在 `tools/fengdi-delegate-plugin/`，不要泄露环境里的 API Key。
- 子代理正在跑时，主代理不要卡在 `wait_agent` 或反复轮询。做完能独立推进的事后，**直接结束当前回合**，让完成通知自然唤醒自己；同时按下面“等待与看门狗”设置定时器。通知完成后再收集结果。若需返工，用 `send_message` 给同一子代理具体反馈；新独立任务才另起子代理。

## 思考流可观察性（已实测）

- **`/v1/responses` 不公开可读思考过程**：对 `deepseek-4.1flash-local` / `deepseek-4.1flash-local-ultra` 实测只返回 `output_text` 事件；加 `reasoning.summary: auto/detailed` 或 `include: reasoning.encrypted_content` 也没有 reasoning 文本事件。只在 `response.completed.usage.output_tokens_details.reasoning_tokens` 报告消耗的思考 token，因此不能靠它实时判断模型在推敲还是卡住。
- **`/v1/chat/completions` 的 SSE 会给出可读思考增量**：`choices[0].delta.reasoning` 是字符串。实测 Ultra 的33个 reasoning chunk 是自然语言推理；原生 pi-ai 适配器识别 `reasoning_content` / `reasoning` / `reasoning_text` 并映射成 DSH thinking 流。
- 已把原生 `fengdi-local` 路由切到 `openai-completions`，这样原生子代理运行时 DSH 可显示/记录 `reasoning` 内容（实际会话日志已在 `assistant/message.content` 看到 `type: reasoning`；最终只剩模型输出文本）。观察原生子代理时优先看 DSH 界面中的思考流、工具调用、文件变化。若界面被折叠，以可观察产物和看门狗为准。
- 直接 CLI 用 `--api chat --show-reasoning` 可把 reasoning 增量实时写到 stderr，并另存 `.reasoning.md`；适合要人工实时看模型是否在干活的场景。默认 `responses` 模式仍隐藏思考。
- 思考文本是模型生成的可见推理，可能简略或改写，不等同完整内部计算。把它当活动/方向信号，不能把“想了很多”当成正确性证明；最终仍以产物、测试、diff 为准，也不要将大段思考全文灌回主上下文。

## 主代理写计划的标准流程

1. **先由主代理侦察**：读相关代码、配置、测试和 `git status`，确认已有实现与未提交改动，避免把错误假设交给 worker。
2. 在 `tmp/delegation/<任务ID>/PLAN.md` 写大计划（`tmp/` 为本地临时目录）。模板见下。计划中不放密钥、密码、Token 或无关个人资料。
3. 分派原生子代理，要求它：先读计划 → 逐项实施 → 自检 → 报告改动文件、测试结果、残余风险。若主代理已有明确 API/数据契约，逐字写进计划，别让 worker 猜。
4. worker 运行期间，主代理只做不冲突的准备工作：准备验收脚本、审查基线、梳理集成点；不要修改 worker 负责的文件。没有独立工作可做时直接停止本轮，等完成通知，不要循环 `wait_agent`／空转查状态。结束前按下一节设置看门狗定时器。
5. 完成后主代理必须亲自检查 `git diff`、关键实现和测试输出，复跑相关测试；发现偏差给出具体返工项。最终由主代理整合并向用户汇报，不把 worker 的汇报原样当成验收。

### PLAN.md 必含项目

- **背景与目标**：要解决的实际问题、用户可见结果、必须保持的行为。
- **已确认事实**：主代理读过的文件/行号、当前根因、实测数据；区分事实与假设。
- **改动范围**：允许编辑的具体文件/目录、禁止触碰的文件、已有未提交改动注意事项。
- **逐项实现要求**：每项写清输入/输出、边界条件、数据兼容、错误处理、命名或接口契约；大型任务拆成可验证阶段。
- **测试与验收**：精确命令、要覆盖的正常/失败/边界用例；不能删测试或降低断言来过关。
- **交付格式**：列出修改文件、关键设计、每条测试命令和结果、未解决项。要求不 commit/push。
- **返工条件**：遇到与计划冲突的事实先停下来汇报，不静默改架构。

## 等待与看门狗（强制）

派活之后主代理是统筹者，不是复读机。完成通知会唤醒空闲会话；除此之外要留一个与任务规模匹配的低频看门狗，防止子代理卡住或摸鱼把整个任务挂死。

1. **派活后立即设看门狗**：用 `schedule_create` 给 `target: "this_session"` 设一次性 `COUNT=1` 提醒。同一任务只保留一个看门狗；改期用 `schedule_edit`，不要重复堆提醒。看门狗提示应写清：子代理名、计划/预期产物、允许修改的文件、验收命令、检查是否摸魚的方法，以及“完成后删除；仍在跑有进展则改期”。

   | 任务复杂度 | 典型任务 | 首次唤醒 | 后续间隔 |
   |---|---|---|---|
   | 连通性/超小任务 | 单句问答、只读 smoke、<br>预期1–2分钟 | 2–3分钟 | 通常已完成；未完成先核查错误/限流 |
   | 小型 | 单文件小改、少量测试、文档，<br>预期<10分钟 | 5–6分钟 | 5–8分钟 |
   | 中型（常见编码） | 多文件功能、修 bug、约几百行测试/重构，<br>预期10–25分钟 | 8–10分钟 | 8–10分钟 |
   | 大型 | 迁移、跨模块改造、长测试套件，<br>预期>25分钟 | 15–20分钟 | 10–15分钟 |

   经验校准：Ultra high 完成约700行测试的任务，从派发到最终完成约18–19分钟；前期约8–10分钟用于读计划、审计契约、设计夹具，尚未落盘不等于摸鱼。若预计超过约30分钟，优先把计划拆成可独立验收的小任务，每块用独立子代理，而不是无限等一个巨任务。

2. **先完成独立工作再停**：派活后可以准备验收基线（记录相关文件 hash／`git status`）、阅读不冲突的代码、写/检查 oracle 测试或规划集成；不碰 worker 的工作文件。做完就结束回合，不必陪跑。
3. **看门狗醒来检查可观察进度**：
   - `list_agents` 看子代理 running/inactive；完成通知是否已到。
   - 查看允许产出文件的 mtime/size、是否持续增长，`git diff`/测试输出、计划阶段产物。这是原生子代理最可靠的进度信号。
   - 若在用 CLI chat 模式观察，可查看 stderr 实时 reasoning 日志的增长（`--reasoning-out`）和工具/输出文件。原生子代理可看 DSH 界面中的思考流与工具调用；不要索取或反编译隐藏内部状态，也不要把长时间静默思考或跑测试直接当摸鱼。
   - 不因模型输出冗长推理就认定有进展；必须有阶段产物、工具活动或明确阶段汇报。
4. **按情况处理**：
   - 已完成：读取完成通知/产物，删除看门狗（`schedule_edit action: "delete"`），进入主代理独立验收。
   - 仍在运行且有实质进展：不打断，用 `schedule_edit` 把同一个看门狗推迟一个对应间隔。
   - 首次检查尚无产物：考虑阅读/审计耗时，发简短消息询问当前阶段、是否有阻塞、下一次可交付是什么，不一定责备。
   - 已承诺的短暂期限仍无产物、或连续两个检查点无明显新活动：发具体催促（所处阶段、期望文件/下一步、明确时限、先交付最小可运行版本/先汇报阻塞）。若工具提供中断/收回能力且确已卡死，可按语义中止；否则如实报告用户。不要连续刷消息。
   - 子代理报告阻塞或需要决策：主代理读证据后补计划或调整范围；有实质返工才继续派发，重新安排看门狗。
5. **收尾必做**：无论成功、失败或放弃，删除看门狗；验收时检查子代理没有越界改动无关文件。

> 没有定时工具时明确说明无法设提醒，仍不要忙等。不要为获得定时能力而擅自改 profile。

## 直接 API 工具（原生不可用 / 只要文本产出 / 要实时看思考）

`tools/fengdi-delegate.mjs` 直接调用风笛 API，`stream:true` 解析 HTTP SSE，保存最终文本并把 JSON 摘要打印到 stdout。密钥从进程环境或项目 `.env.local`/`.env` 的 `FENGDI_API_KEY` 读取，脚本不写出密钥。

默认 Responses 模式（隐藏思考）：

```bash
node tools/fengdi-delegate.mjs \
  --plan tmp/delegation/<id>/PLAN.md \
  --file path/to/relevant-file.js \
  --model deepseek-4.1flash-local-ultra \
  --effort high \
  --max-output-tokens 16384 \
  --out tmp/delegation/<id>/result.md
```

可读思考链观察模式（Chat Completions SSE；会实时把 reasoning 打到 stderr）：

```bash
node tools/fengdi-delegate.mjs \
  --api chat --show-reasoning \
  --model deepseek-4.1flash-local-ultra --effort high \
  --prompt '请分析并给出方案…' \
  --out tmp/delegation/<id>/answer.md \
  --reasoning-out tmp/delegation/<id>/reasoning.md \
  2> tmp/delegation/<id>/live-reasoning.log
```

- `--show-reasoning` 在没显式给 `--api` 时自动选 `chat`；`--api responses` 仍不支持显示可读思考，会明确拒绝 `--show-reasoning`。
- Chat 模式 stderr 实时含 `[reasoning]` 包围的思考增量，选项 `--verbose` 还会打印每条 SSE 到达时间与增量长度；stdout 仍只有单行 JSON 摘要（含 `reasoningChars`、`reasoningChunks`、`reasoningFile`、usage）。`--reasoning-out` 未指定时默认保存为结果文件旁的 `<out>.reasoning.md`。
- 默认模型 `deepseek-4.1flash-local`，默认 effort `high`；复杂任务显式 `--model deepseek-4.1flash-local-ultra`。`--file` 可重复（单文件上限1 MiB）；`--instructions-file` 可加系统指令。
- `--previous-response-id` 仅用于 Responses 模式；最终文本默认只落盘，长结果不要无脑 `--print`。
- **重要限制**：该 CLI 是 text-only 一次性 worker，没有文件/Shell 工具，不能实际改仓库或跑测试。适合实时观察分析过程、评审、大段代码/补丁建议；需要它真正动手时用原生子代理。若只用 CLI 产出补丁，由主代理审查并实际应用、验证并承担最终结果。
- 报错保留 HTTP 状态、错误码/消息、`traceId`；绝不输出认证头或 Key。超时或 SSE 未收到完成信号会非零退出。

## 模型与成本提示

- `/v1/models` 实测包含 `deepseek-4.1flash-local` 与 `deepseek-4.1flash-local-ultra`；二者仅支持 `reasoning_effort` 的 `high`、`max`，默认 `high`。
- Ultra 的单价/推理消耗明显更高；是否值得由任务难度决定。验证连通性用最小提示，真实改动才给大计划。
- 任何时候用户要求“送上去”都由主代理完成最终审查后执行；worker 的完成消息只是输入，不是验收结论。
