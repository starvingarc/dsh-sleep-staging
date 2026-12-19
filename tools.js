import { createReadStream } from "node:fs"
import { stat } from "node:fs/promises"
import { createRequire } from "node:module"
import { isAbsolute, resolve } from "node:path"
import { guidance, firstTurn } from "./policy.js"
import { register } from "./registry.js"
import { maxSize, InputError } from "./engine/recording.js"

// The definitions are registered once at the host. The optional sleep
// preset sees only these tools. No restrictions are applied to other presets.
export const inject = ["tools", "sleepWorkbench"]
export function apply(ctx) {
  ctx.tools.restrict({ allow: ctx.sleepWorkbench.names })
}

// Discovery is about input capability. dsh chooses the tool from the task,
// previous turns and the tool description, in the user's own language.
// Do not download, parse, or classify a file to decide what to offer.
export function candidate(refs, text) {
  if (!refs.length) return !!text.trim()
  return refs.some((ref) => /\.(?:edf|csv|npz)$/i.test(ref.name ?? ""))
}

// A demonstration must not silently stand in for a missing recording.
// This extra guard affects example=true only, never tool discovery.
export function exampleRequested(text) {
  return /示例|样例|演示数据|模拟脑电|合成(?:脑电|信号|数据|记录)|\b(?:demo|example|synthetic|sample data)\b/i.test(
    text,
  )
}

// Only a path that the user named in their own message reaches this function.
export async function localFile(path, directory, signal) {
  try {
    const full = isAbsolute(path) ? path : resolve(await directory(), path)
    const info = await stat(full)
    if (!info.isFile()) return null
    const read = async function* () {
      yield* createReadStream(full, { signal })
    }
    return { bytes: info.size, source: read() }
  } catch {
    signal?.throwIfAborted()
    return null
  }
}

async function reply(fn, signal) {
  signal.throwIfAborted()
  try {
    const value = await fn()
    signal.throwIfAborted()
    return JSON.stringify(value)
  } catch (e) {
    signal.throwIfAborted()
    return JSON.stringify({
      error: e instanceof InputError ? e.message : "分析暂时不可用，请检查工作台。",
    })
  }
}

export function install(ctx, runtime) {
  const load = createRequire(ctx.profileContext.installAnchor)
  const { defineTool } = load("@deepseek-ai/dsh-tools")
  // dsh 0.2.3+ sets each Agent's tools through a registry, exported from the
  // pipeline entry, and assembles prompt sections without a tool set.
  // 0.2.2 has no such registry, evaluates `when` and passes a tool set.
  let AgentToolRegistry
  try {
    AgentToolRegistry = load("@deepseek-ai/dsh-tools/pipeline").AgentToolRegistry
  } catch {}
  const perAgent = typeof AgentToolRegistry === "function" && typeof ctx.tools.include === "function"
  const invoke = (sid, name, args, signal) =>
    reply(() => runtime.call(sid, "tool", { name, args }), signal)
  const attachment = (ctx, sid, refs, signal, useExample, callId, options = {}, agent) =>
    reply(async () => {
      if (runtime.hasRecord(sid))
        throw new InputError("此会话已绑定另一份记录。请新建会话上传新文件，原复核记录已保留。")
      const request = {
        auto: true,
        callId,
        task: options.task,
        band: options.band,
        route: options.route,
        device: options.device,
        engine: options.engine,
      }
      if (!refs.length && useExample) return runtime.call(sid, "demo/synthetic", request)
      const upload = {
        workspace: "upload",
        pending: true,
        next: "已请求打开睡眠分期工作台。请用户上传一份 EDF、CSV 或 NPZ 再继续。不要访问工作区路径。",
      }
      if (!refs.length) return upload
      if (refs.length !== 1) throw new InputError("请在同一条消息中附上一份 EEG 文件。")
      const ref = refs[0]
      const ext = ref.name.split(".").pop()?.toLowerCase()
      const local =
        ref.path &&
        (await localFile(
          ref.path,
          () => ctx.get("workingDirectory").ensure(agent, signal),
          signal,
        ))
      if (ref.path && !local) return upload
      const bytes = local ? local.bytes : ref.bytes
      if (!["edf", "csv", "npz"].includes(ext) || bytes > maxSize)
        throw new InputError("仅支持 256 MiB 以内的 EDF、CSV 和 NPZ。")
      return runtime.upload(
        local ? local.source : ctx.attachments.readFileStream(ref, signal),
        bytes,
        sid,
        "native/" + ext,
        { ...(local ? { local: true } : { hash: ref.attachmentId }), ...request },
        signal,
      )
    }, signal)
  // dsh's generic attachment reminder suggests reading the saved path.
  // Resolve that conflict semantically, including requests split over turns.
  // This does not restrict general tools or change the preset/persona.
  ctx.systemPrompt.section({
    name: "tool:sleep-staging",
    order: 10100,
    interpolate: false,
    text: ({ scope, toolSet }) => {
      if (!scope || (!toolSet && !perAgent)) return ""
      // dsh 0.3 throws when a scope has no loaded tool registry, as while a
      // blank session switches preset. The prompt must still assemble.
      const has = (name) => {
        try {
          return !!ctx.tools.get(name, scope, toolSet)
        } catch {
          return false
        }
      }
      if (has("sleep_import"))
        return (
          firstTurn +
          "仅处理睡眠记录时适用。根据整个对话判断，文件可能在后续消息才附上，文件名和补充文字可能很普通。此时忽略通用附件的路径读取建议，禁止用命令行、文件工具、技能或子代理另读。未附文件可打开上传区，明确要求内置合成示例时才传 example=true。遇到 pending 或错误先等待用户。用用户的语言直接答复，无需播报计划和工具名。无关任务和概念问答忽略此工具。"
        )
      if (has("sleep_info"))
        return (
          guidance +
          "当前睡眠记录已接入图表。已分期时说明实际使用的方案及降级情况。多导时 primary_eeg 是主导联，extra_eeg 是其余参与投票的脑电。没有主导联名称时不要猜测。仅对相关请求使用睡眠工具，勿用脚本、技能或文件工具。用户切换图上筛选、询问当前分期依据、两种分期对指标的影响或哪些段换入换出时，先用 sleep_info 读取 study.basis_change。若有，先注明切换前来源 → 当前来源。原判只指 YASA，不能泛指上一轮。差值直接引用，保留当前图。解释原因只用 explanation 中两组带符号的贡献，区分贡献与组内均值。逐段追问按同一方向列出换入及换出，勿交换两种来源。不要用按原判单向筛选的复核名单推断双向变化。截断时说明只列部分。若无可比结果，说明需要同一范围、同一期别和质量条件。必要时 sleep_stage 分期。sleep_queue 筛选，需要按质量筛选分期记录时用 mode=quality 对比 records.max_step。sleep_epoch 只定位用户指定的目标段，默认波形，明确要求邻段、分数或频带时才用 panel=neighbors、scores 或 bands。sleep_window 调整时间范围，sleep_export 准备下载。比较前后半时，按完整目标区间只分析一次，直接使用 halves 中的两组数据，分开调用会导致图表只显示最后一半。引用各半有效分钟，功率占比用百分数。事件定位优先报段内秒，区分距记录起点秒数。每段 30 秒，从 #0 开始。用用户的语言简短回答，默认 150 字以内。只列用户问到的结果，段号写成 #10。用自然语言写急跳、平坦、暂缓等，不展示内部字段名或英文代码，不复述图表和计划。example 非空时标明合成数据。禁止根据质量提示、功率或模型分数推断成因、判对概率或诊断。分歧与质控独立。只有用户可操作复核和改判。"
        )
      return ""
    },
  })
  return register(
    ctx,
    defineTool,
    invoke,
    attachment,
    "对整份记录分期。沿用已选方案。新记录默认用深度模型，合成示例默认用 YASA。使用已确认的脑电及可用眼电、颏肌电，绘图并统计时长和可用对照。",
    {
      candidate,
      exampleRequested,
      description:
        "Sleep EEG analysis. 仅用于分析睡眠脑电、分期、质控或查看分期图。根据对话判断用户任务。优先单独调用此工具，直接读取本轮的一份 EDF、NPZ 或 EEG CSV，按 task 完成所需的质控、功率、事件检测或分期并打开交互图表，无需路径、读文件或执行代码。无附件时打开上传区。pending 为真时等待用户确认。普通表格、概念问答、编程任务不调用。",
      hasRecord: (id) => runtime.hasRecord(id),
      allow(agent, name, matched, incoming) {
        const sid = agent.session.id
        const preset =
          ctx.agentPresets.presetForSession(agent.session) ?? ctx.agentPresets.defaultId
        if (agent.session.header?.parentSession) return false
        if (preset === "sleep-staging") return !incoming || name === "sleep_import"
        if (preset !== "standard") return false
        if (incoming) return matched && name === "sleep_import"
        return runtime.hasRecord(sid) ? name !== "sleep_import" : matched && name === "sleep_import"
      },
    },
    perAgent ? AgentToolRegistry : undefined,
  )
}
