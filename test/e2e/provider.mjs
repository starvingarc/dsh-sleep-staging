/** Test-only local Messages endpoint. Drives real dsh tool calls and host events.
 * It never connects to a model or reads host credentials. */
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { writeFileSync } from "node:fs"
import { join } from "node:path"

const allowed = [
  "sleep_epoch",
  "sleep_events",
  "sleep_export",
  "sleep_import",
  "sleep_info",
  "sleep_quality",
  "sleep_queue",
  "sleep_spectrum",
  "sleep_stage",
  "sleep_window",
]
const dedicated = [
  ["sleep_info", {}],
  ["sleep_stage", {}],
  ["sleep_queue", { mode: "disagreement", count: 3 }],
  ["sleep_epoch", { epoch: 84 }],
  "合成示例里值得先复核 #84，YASA 和模拟标签不同。",
  ["sleep_info", {}],
  ["sleep_window", { first: 0, last: 29 }],
  ["sleep_epoch", { epoch: 10 }],
  ["sleep_export", {}],
  "已定位 #10，请检查图中的突变。",
  ["sleep_import", {}],
  ["sleep_stage", {}],
  ["sleep_queue", { mode: "quality", count: 2 }],
  ["sleep_epoch", { epoch: 10 }],
  "已经完成导入并打开 #10。",
  ["sleep_import", {}],
  ["sleep_stage", {}],
  ["sleep_queue", { mode: "quality", count: 2 }],
  ["sleep_epoch", { epoch: 10 }],
  "已经完成导入并打开 #10。",
]
function events(item, index) {
  const action = typeof item !== "string"
  const message = {
    id: "msg_" + index,
    type: "message",
    role: "assistant",
    model: "deepseek-flash",
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 110, output_tokens: 0 },
  }
  const block = action
    ? { type: "tool_use", id: "call_" + index, name: item[0], input: {} }
    : { type: "text", text: "" }
  const delta = action
    ? { type: "input_json_delta", partial_json: JSON.stringify(item[1]) }
    : { type: "text_delta", text: item }
  const frames = [
    { type: "message_start", message },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: action ? "tool_use" : "end_turn", stop_sequence: null },
      usage: { output_tokens: 40 },
    },
    { type: "message_stop" },
  ]
  return frames.map((f) => "event: " + f.type + "\ndata: " + JSON.stringify(f) + "\n\n").join("")
}
const standardSteps = [
  "已收到普通表格。",
  ["sleep_import", {}],
  ["sleep_queue", { mode: "quality", count: 2 }],
  ["sleep_epoch", { epoch: 10 }],
  "已定位合成脑电的 **#10**。60 分钟记录中，估计睡眠 **47.5 分钟**。清醒 12.5 分钟，N1、N2、N3 和 REM 分别为 3.5、31、9 和 4 分钟。\n\n| 片段 | 质量提示 |\n|:---|:---|\n| #10 · W | 急跳 |\n| #23 · N2 | 平坦 |\n\n#10 在 3.96–3.97 秒内下降了 182.24 µV。两个片段均计入时长。",
  ["sleep_window", { first: 0, last: 29 }],
  ["sleep_epoch", { epoch: 10 }],
  ["sleep_export", {}],
  "选区已切换到前 15 分钟（#0–#29）。估计睡眠 **8 分钟**，29 段有效对照中有 3 段分歧。\n\n#10 仍为暂缓，复核记录可下载。",
  ["sleep_import", {}],
  "这份记录需要新建会话。",
  ["sleep_import", {}],
  "请在工作台确认采样率。",
  ["sleep_info", {}],
  ["sleep_stage", {}],
  "已完成 CSV 分期。",
  ["sleep_import", {}],
  "请在工作台上传一份记录。",
  ["sleep_info", {}],
  ["sleep_stage", {}],
  ["sleep_epoch", { epoch: 23 }],
  "后附的合成记录已经定位到 #23。",
  ["sleep_import", { example: true }],
  ["sleep_queue", { mode: "quality", count: 2 }],
  ["sleep_epoch", { epoch: 10 }],
  "内置合成示例已完成，质量提示见 #10 和 #23。",
  "睡眠分期描述不同的睡眠阶段。",
  ["sleep_import", { example: true }],
  "等待上传自己的文件。",
  ["sleep_import", {}],
  "已按上文完成分期。",
  ["sleep_info", {}],
  "共有 120 段。",
  ["sleep_window", { first: 0, last: 29 }],
  ["sleep_epoch", { epoch: 23, panel: "neighbors" }],
  "已切到前 15 分钟并定位 #23。",
]
export async function fixture(qa, env, standard = false) {
  const streaming = standard === "stream"
  const studies = standard === "analysis"
  const script = studies
    ? [
        ["sleep_import", { task: "quality" }],
        "合成记录里有两段质量提示。",
        ["sleep_spectrum", { band: "delta" }],
        "全程 δ 平均相对功率为 54.76%。",
        ["sleep_stage", {}],
        ["sleep_events", { event: "spindles", stage: "N2", clean: true }],
        ["sleep_epoch", { epoch: 19 }],
        ["sleep_export", {}],
        "已排除 1 段。N2 前半 13 分钟有 18 次候选，后半 17.5 分钟有 31 次。已定位 #19。",
        ["sleep_queue", { mode: "uncertainty", count: 5 }],
        "已列出 5 个低置信度片段，保留原判。",
      ]
    : streaming
      ? [480, 480, 60].flatMap((minutes) => [["sleep_import", {}], `共 ${minutes} 分钟。`])
      : standard
        ? standardSteps
        : dedicated
  const token = randomBytes(32).toString("hex")
  const seen = [],
    errors = []
  const api = createServer(async (req, res) => {
    if (req.url !== "/v1/messages" || req.headers["x-api-key"] !== token) {
      res.writeHead(404)
      res.end()
      return
    }
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const content = Buffer.concat(chunks).toString()
      const body = JSON.parse(content)
      assert.equal(body.stream, true)
      const i = seen.length
      const names = body.tools?.map((t) => t.name).sort() ?? []
      if (standard) {
        assert.ok(
          names.some((n) => !n.startsWith("sleep_")),
          "standard tools are missing",
        )
        const initial = studies
          ? i === 0
          : streaming
            ? i % 2 === 0
            : [0, 1, 9, 10, 11, 12, 16, 17, 22, 26, 27, 28, 29].includes(i)
        const expected = initial ? ["sleep_import"] : allowed.filter((n) => n !== "sleep_import")
        assert.deepEqual(
          names.filter((n) => n.startsWith("sleep_")),
          expected,
        )
        // dsh may preserve an earlier system prefix while appending guidance
        // updates in the conversation after a change of tool schemas.
        if (!studies && !streaming && [0, 1, 26].includes(i)) {
          assert.doesNotMatch(JSON.stringify(body.system), /当前睡眠记录已接入图表/)
          assert.match(content, /仅处理睡眠记录时适用/)
        }
        if (!studies && !streaming && i === 1)
          assert.match(body.tools.find((t) => t.name === "sleep_import").description, /EEG/)
        if (!studies && !streaming && i === 2)
          assert.ok(content.includes("当前睡眠记录已接入图表"), "missing post-import guidance")
      } else assert.deepEqual(names, allowed)
      const blocks = body.messages?.flatMap((m) => m.content) ?? []
      const results = blocks.filter((b) => b.type === "tool_result")
      for (const r of results) {
        assert.ok(!r.is_error, "tool returned an error")
        const txt = typeof r.content === "string" ? r.content : r.content[0]?.text
        const obj = JSON.parse(txt)
        if (standard && !studies && i === 10 && r === results.at(-1)) {
          assert.match(obj.error, /请新建会话/)
        } else assert.ok(!obj.error, "tool response: " + obj.error)
        // The replay's prose and screenshots must agree with the installed
        // engine, including the manual decision made between the two turns.
        if (studies && r === results.at(-1)) {
          if (i === 1) {
            assert.equal(obj.staged, false)
            assert.equal(obj.summary.kind, "quality")
            assert.equal(obj.summary.all.flagged, 2)
          }
          if (i === 3) {
            assert.equal(obj.staged, false)
            assert.equal(obj.all.mean_relative.delta, 0.547562)
          }
          if (i === 6) {
            assert.deepEqual(
              obj.halves.map((x) => [x.minutes, x.count]),
              [
                [13, 18],
                [17.5, 31],
              ],
            )
            assert.equal(obj.all.excluded, 1)
          }
          if (i === 8) assert.equal(obj.kind, "spindles")
          if (i === 10) {
            assert.deepEqual(obj.records.map(r=>r.id),[90,15,91,84,88])
            assert.ok(obj.records.every(r=>r.review===null && !("suggestion" in r)))
          }
        } else if (streaming && r === results.at(-1)) {
          assert.equal(obj.summary.total_min, i === 5 ? 60 : 480)
        } else if (standard && r === results.at(-1)) {
          if ([2, 23, 30].includes(i)) {
            assert.equal(obj.summary.yasa.sleep_min, 47.5)
            assert.deepEqual(obj.summary.yasa.minutes, { W: 12.5, N1: 3.5, N2: 31, N3: 9, R: 4 })
          }
          if (i === 28) assert.equal(obj.workspace, "upload")
          if (i === 34) assert.equal(obj.yasa.sleep_min, 8)
          if (i === 35) {
            assert.equal(obj.nearby.length, 6)
            assert.deepEqual(obj.selection, [0, 29])
          }
          if (i === 3)
            assert.deepEqual(
              obj.records.map((v) => [v.id, v.yasa, v.qc]),
              [
                [10, "W", "jump"],
                [23, "N2", "flat"],
              ],
            )
          if (i === 4) assert.equal(+obj.features.max_step.delta_uv.toFixed(2), -182.24)
          if (i === 6)
            assert.deepEqual(
              [obj.yasa.sleep_min, obj.disagreements, obj.comparable, obj.pending],
              [8, 3, 29, 1],
            )
          if (i === 7) assert.equal(obj.review?.action, "defer")
          if (i === 8) {
            assert.ok(obj.available.includes("HTML"))
            assert.deepEqual(obj.selection, [0, 29])
            assert.equal(obj.review.action, "defer")
          }
        }
        assert.ok(!obj.display && !obj.sha && !obj.wave && !obj.lead, "unexpected raw field")
      }
      const images = blocks.filter((b) => b.type === "image").length
      assert.ok(i < script.length)
      if (!standard && i === 5)
        assert.equal(images, 1, "the explicitly attached 30-second plot is missing")
      if (standard || i < 5 || i >= 10) assert.equal(images, 0)
      assert.ok(
        !content.includes("eeg_uv\\n") && !content.includes("base64,UEsDB"),
        "recording included in provider body",
      )
      const item = script[i]
      seen.push(typeof item === "string" ? "reply" : item[0])
      res.writeHead(200, { "Content-Type": "text/event-stream" })
      res.end(events(item, i))
    } catch (error) {
      errors.push(error.message.slice(0, 300))
      res.writeHead(400, { "Content-Type": "application/json" })
      res.end(
        JSON.stringify({
          type: "error",
          error: { type: "invalid_request_error", message: "fixture failed" },
        }),
      )
    }
  })
  api.listen(0, "127.0.0.1")
  await once(api, "listening")
  env.DEEPSEEK_API_KEY = token
  env.DEEPSEEK_BASE_URL = "http://127.0.0.1:" + api.address().port
  // Profile overlay belongs exclusively to this example provider.
  const patch = join(qa, "test-provider.yml")
  writeFileSync(
    patch,
    `- id: session-title-llm
  disabled: true
- id: session-log-deepseek
  disabled: true
- id: llm-deepseek
  config:
    apiKeyEnv: DEEPSEEK_API_KEY
    baseURL: !!js process.env.DEEPSEEK_BASE_URL
    thinking: disabled
    reasoningEffort: "off"
    maxTokens: 1300
    retryPolicy:
      mode: normal
      maxRetries: 0
`,
  )
  return {
    patch,
    errors,
    seen,
    close() {
      api.closeAllConnections()
      api.close()
    },
  }
}
