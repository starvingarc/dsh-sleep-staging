/** One schema and one dsh event binding for the demo and the installable bundle. */

// This is an extra guard for research calibration, not tool discovery.
// The caller still has to choose the route and pass all signal checks.
export function requestedHmc(text) {
  const value = text.normalize("NFKC")
  return (
    /(?:^|[^a-z0-9])hmc\s*v?\s*1\.1(?![\d.]\d|\w)/i.test(value) &&
    /校准|calibrat(?:e|ion|ed|ing)/i.test(value) &&
    /(?:来自|源自|来源(?:是|为)?|出自|确认|取自|这是|\b(?:from|source|confirm|this is)\b)[:\s]*(?:the\s+)?HMC/i.test(
      value,
    ) &&
    !/(?:不是|并非|不来自|不确定|不清楚|未确认|无法确认|来源不明|未知|是否|[?？]|\b(?:not|never|without|unknown|uncertain|unsure|don't|isn't)\b)/i.test(
      value,
    ) &&
    !/(?:不要|不用|无需|不做|不想|别用|禁止|假如|如果(?=.{0,8}来自)|\b(?:no|if)\b)[^。，,.;]{0,24}(?:校准|calibrat|HMC)/i.test(
      value,
    )
  )
}
// The desktop app attaches a local file as an `@path` or `@"path"` token in the
// message text instead of an uploaded attachment.
export function mentions(text) {
  const token =
    /(?:^|\s)@(?:"([^"\n]+\.(?:edf|csv|npz))"|([^\s"]+?\.(?:edf|csv|npz))(?![\w/\\-]|\.\w))/giu
  const paths = [...text.matchAll(token)].map((m) => m[1] ?? m[2])
  return [...new Set(paths)].map((path) => ({ name: path.split(/[\\/]/).pop(), path }))
}
export function register(
  ctx,
  defineTool,
  invoke,
  attachment,

  stageDescription,
  discovery,

  // dsh 0.2.3 and later replace conditional registration with a registry in
  // which the provider sets the tools each Agent sees. Older hosts evaluate
  // `when` before every step. Both paths apply the same `allow` decision.
  AgentTools,
) {
  const catalog = definitions(stageDescription, discovery)
  const scoped =
    discovery && AgentTools && typeof ctx.tools.include === "function"
      ? new AgentTools()
      : undefined
  const agents = new Map()
  const follow = (agent) => {
    const id = agent?.session?.id
    if (!id) return
    if (!agents.has(id)) agents.set(id, new Set())
    agents.get(id).add(agent)
  }
  // Recompute after every input that `allow` reads: a claimed user turn,
  // a finished tool call (a record may now be bound) and turn end.
  // A failure here must never reach dsh: it would abort the Agent's creation,
  // for example while the user switches presets. A claimed turn retries.
  const refresh = (agent) => {
    if (!scoped || !discovery || !agent) return
    try {
      const turn = turns.get(agent.session.id)
      const names = catalog
        .map(([name]) => name)
        .filter((name) => discovery.allow(agent, name, !!turn?.available, !!turn?.conflict))
      scoped.set(agent, names)
    } catch {}
  }
  const current = new Map()
  // Sessions in which the user has named the NeuraDock headband in any turn.
  const named = new Set()
  // The user turn in which the device question was asked. Its answer must
  // arrive in a later turn, so an agent cannot answer for the user.
  const userTurn = new Map()
  const asked = new Map()
  const turns = new Map()
  const files = (content) => [
    ...content.filter((b) => b.type === "file").map((b) => b.attachment),
    ...content.filter((b) => b.type === "text").flatMap((b) => mentions(b.text)),
  ]
  // Device profiles follow the user's own words in any turn, in every build.
  ctx.on("agent/inbox/claimed", ({ agent, message }) => {
    if (message.source?.kind !== "user") return
    const text = message.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n")
    const id = agent.session.id
    userTurn.set(id, (userTurn.get(id) ?? 0) + 1)
    if (/neura\s*dock/i.test(text.normalize("NFKC"))) named.add(id)
  })
  // dsh resolves conditional tools after inbox.claim but BEFORE user/message
  // is appended. At claim time inspect metadata only. A tool may read bytes
  // solely from the accepted user event, never a queued or discarded prompt.
  if (discovery)
    ctx.on("agent/inbox/claimed", ({ agent, message }) => {
      if (message.source?.kind !== "user") return
      const id = agent.session.id
      const text = message.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n")
      const refs = files(message.content)
      // Snapshot the conflict before sleep_import can create a record.
      turns.set(id, {
        available: discovery.candidate(refs, text),
        conflict: refs.length > 0 && discovery.hasRecord(id),
        example: !refs.length && discovery.exampleRequested(text),
        hmc: requestedHmc(text),
      })
      if (scoped) {
        follow(agent)
        refresh(agent)
      }
    })
  // Tools matter only once a user turn is claimed, so the set is first
  // written there, before the turn's first model step.
  if (scoped)
    ctx.on("agent/disposed", ({ agent }) => {
      agents.get(agent?.session?.id)?.delete(agent)
    })
  const clear = (session) => {
    turns.delete(session.id)
    current.delete(session.id)
  }
  ctx.on("session/event", (session, event) => {
    if (event.type === "user/message" && event.data.source?.kind === "user")
      current.set(session.id, files(event.data.content))
    if (event.type === "turn/end") {
      clear(session)
      agents.get(session.id)?.forEach(refresh)
    }
  })
  ctx.on("session/disposed", (session) => {
    clear(session)
    agents.delete(session.id)
    named.delete(session.id)
    userTurn.delete(session.id)
    asked.delete(session.id)
  })
  for (const [name, description, parameters] of catalog) {
    const tool = defineTool({
      name,
      description,
      parameters,
      output: {
        schema: { type: "string" },
        render: (_args, text) => [{ type: "text", text }],
      },
      async execute(args, exec) {
        if (!exec.agent) throw Error("This tool needs a dsh session.")
        const id = exec.agent.session.id
        const turn = userTurn.get(id) ?? 0
        const device = args?.device
        if (device === "neuradock" && !named.has(id))
          return JSON.stringify({
            error: "用户尚未说明记录来自 NeuraDock 头带。请先询问记录设备，不要猜测。",
          })
        if (device && asked.get(id) === turn)
          return JSON.stringify({
            error: "已向用户提出设备问题。请结束本轮并等待用户回答，不要替用户回答。",
          })
        const track = (text) => {
          if (/"need_device":true|用的是什么设备/.test(text)) asked.set(id, turn)
          refresh(exec.agent)
          return text
        }
        if (name === "sleep_import") {
          const demo = turns.get(id)?.example && args?.example === true
          if (args?.route === "hmc" && !turns.get(id)?.hmc)
            return JSON.stringify({
              error:
                "请本轮明确说明“记录来自 HMC 1.1，请使用同中心校准”。来源未确认时使用常规分期或多导融合。",
            })
          return track(
            await attachment(
              ctx,
              id,
              current.get(id) ?? [],
              exec.signal,
              !!demo,
              exec.callId,
              args,
              exec.agent,
            ),
          )
        }
        return track(await invoke(id, name, args, exec.signal))
      },
    })
    if (scoped) scoped.register(tool)
    else
      ctx.tools.register(
        tool,
        discovery
          ? {
              when: ({ agent, signal }) => {
                const turn = turns.get(agent.session.id)
                return (
                  !signal.aborted &&
                  discovery.allow(agent, name, !!turn?.available, !!turn?.conflict)
                )
              },
            }
          : undefined,
      )
  }
  if (scoped) ctx.effect(() => ctx.tools.include(scoped), "Sleep staging tools")
  return catalog.map(([name]) => name)
}

export function definitions(stageDescription, discovery) {
  const range = {
    first: { type: "integer", description: "第一段，包含本段，省略从 #0 开始" },
    last: { type: "integer", description: "最后一段，包含本段，省略至记录末" },
  }
  const scope = {
    stage: {
      type: "string",
      enum: ["all", "W", "N1", "N2", "N3", "R", "NREM", "sleep"],
      description: "默认所有时间段，无需分期。指定睡眠期时先取得相应分期。",
    },
    basis: {
      type: "string",
      enum: ["reviewed", "yasa", "device"],
      description: "按分期筛选时使用复核后（默认）、原判或已有对照。",
    },
    clean: {
      type: "boolean",
      description: "另排除所有质量提示段，默认 false。始终排除完全恒定的 EEG。",
    },
    ...range,
  }
  const stated = {
    type: "string",
    enum: ["neuradock", "other"],
    description:
      "仅当用户已在消息中说明记录设备时填写，只影响 YASA 原判。NeuraDock 头带用 neuradock，YASA 输入按 NeuraDock 公开教程的固定增益乘 5；其他设备用 other。用户没说就不填，禁止根据文件、幅度或频谱猜测。",
  }
  const device = {
    type: "string",
    enum: ["neuradock", "other", "unknown"],
    description:
      "仅用于 YASA。按用户对设备问题的回答填写：NeuraDock 头带用 neuradock（YASA 输入乘 5），其他设备 other，用户说不知道用 unknown。不能替用户回答。",
  }
  const engine = {
    type: "string",
    enum: ["deep", "yasa"],
    description:
      "没指定模型时省略此参数。普通记录默认用深度模型，合成示例默认用 YASA。明确要求深度模型时用 deep。仅当用户明确要求 YASA 或复现教程结果时用 yasa，此时单导记录需先问设备。多导融合和 HMC 校准固定用 yasa。",
  }
  const band = {
    type: "string",
    enum: ["delta", "theta", "alpha", "sigma", "beta"],
    description: "图表显示的频带，默认 delta。数值返回所有五带。",
  }
  const catalog = [
    [
      "sleep_import",
      discovery?.description ??
        "导入本轮由用户在原生 dsh 消息中附上的一份 EEG 文件。无路径参数。收到待确认提示后请等待用户在脑电工作台中确认。",
      discovery
        ? {
            route: {
              type: "string",
              enum: ["auto", "eeg", "first", "fusion", "adaptive", "hmc"],
              description:
                "默认 auto，选择可靠的单条中央 EEG 与可用辅助信号，由深度模型分期，要求尽量准确时也用 auto。adaptive 自动检查导联并在具备同步 C4-M1、C3-M2、F4-M1 时改做基于 YASA 的多导融合，无需来源。用户仅要求单导时用 eeg。first 固定首选通道，不比较缺失率。明确要求多导融合用 fusion。用户明确确认来自 HMC 1.1 并要求同中心校准时使用 hmc。其他来源禁止使用 hmc。",
            },
            task: {
              type: "string",
              enum: ["stage", "quality", "spectrum", "spindles", "slow_waves"],
              description:
                "默认 stage。仅质控用 quality，频谱用 spectrum，纺锤波用 spindles，慢波用 slow_waves。若需按睡眠期筛选，先用 stage，后调用对应分析。",
            },
            band,
            engine,
            device: stated,
            example: {
              type: "boolean",
              description: "仅在用户明确要求用内置合成示例且未附文件时设为 true。默认 false。",
            },
          }
        : {},
    ],
    ["sleep_info", "读取当前文件时长、质量、导联采样率、已选片段及复核进度。无需做分期。", {}],
    ["sleep_stage", stageDescription, { engine, device }],
    ...(discovery
      ? [
          [
            "sleep_quality",
            "独立质控和峰峰值图。无需分期，返回质量提示计数、最明显的跳变与平坦段。",
            range,
          ],
          [
            "sleep_spectrum",
            "在指定范围计算 EEG 五频带的相对和绝对功率，比较前后半，显示频带时间图。可指定 stage。",
            { ...scope, band },
          ],
          [
            "sleep_events",
            "检测纺锤波或慢波候选，按全段及前后半报告数量、每分钟密度和时刻，图表定位。可指定 stage。",
            {
              ...scope,
              event: { type: "string", enum: ["spindles", "slow_waves"], required: true },
            },
          ],
        ]
      : []),
    [
      "sleep_queue",
      "按一种标准筛选候选段，更新名单并定位第一段。分歧只选对照或自动方案与 YASA 原判不同的片段，按 YASA 对该标签的支持度从低到高排列。" +
        (discovery
          ? "质量模式会返回 max_step 段内突变时刻和幅度。不指定条件而要求优先复核时用 uncertainty，不建议替代标签。"
          : ""),
      {
        mode: {
          type: "string",
          enum: ["disagreement", "uncertainty", "quality", "transition", "all"],
          required: true,
          description:
            "依次为分歧、最高分最低（用深度模型时按其分数）、信号质量有提示、进入新分期、按时间",
        },
        count: {
          type: "integer",
          description: "希望列出几段，1 到 200，默认 10。结果最多返回前 12 段详情。",
        },
        gap_minutes: {
          type: "integer",
          description: "可选。按排名取段时各段起点的最小间隔分钟数，整数 0–1440。默认 0。",
        },
        stage: {
          type: "string",
          enum: ["W", "N1", "N2", "N3", "R", "all"],
          description: "仅限指定分期（用深度模型时按其分期，否则按 YASA），默认所有分期。",
        },
        ...range,
      },
    ],
    [
      "sleep_epoch",
      discovery
        ? "定位或打开片段时默认展示波形，返回时间、分期、质量、突变和复核决定。只在用户明确要求时才展开其他面板。"
        : "在图中定位指定段，读取分期、五类分数、来源、质量、频谱、相邻段与复核情况。不会上传波形。",
      {
        epoch: { type: "integer", description: "零基段号，省略表示工作台选中段。" },
        ...(discovery
          ? {
              panel: {
                type: "string",
                enum: ["wave", "neighbors", "scores", "bands"],
                description:
                  "定位、质控、突变用 wave（默认）。仅当用户要求比较邻段用 neighbors 展开前后各三段，要求分数用 scores，要求频带功率用 bands。各面板保持统计范围。",
              },
            }
          : {}),
      },
    ],
    [
      "sleep_window",
      discovery
        ? "仅在用户明确要求改变统计区间时调用，不传参数恢复整晚。局部邻段比较由 sleep_epoch 的 panel=neighbors 完成，不要另外缩短整晚视图。"
        : "将图表和统计切换到指定片段范围，返回 YASA 和复核后的分期时长及对照分歧。不传参数恢复全记录。",
      range,
    ],
    [
      "sleep_export",
      discovery
        ? "准备下载当前选区图表和全程复核记录。用户点击下载图标选择格式。保留全部人工决定。"
        : "刷新整份记录的 Markdown 报告和逐段 CSV，提示用户从工作台下载。",
      {},
    ],
  ]

  return catalog
}
