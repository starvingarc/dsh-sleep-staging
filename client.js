window.__ModuleLoader__.load({
  id: "dsh-sleep-staging",
  factory: (require) => {
    const exports = {},
      portableBuild = true,
      studyAvailable = false,
      id = "dsh-sleep-staging"
    const { createElement } = require("react")
    function Icon() {
      return createElement(
        "svg",
        { viewBox: "0 0 24 24", width: 19, height: 19, fill: "none", "aria-hidden": true },
        createElement("path", {
          d: "M2 12h4l3-7 4 14 3-10 2 3h4",
          stroke: "currentColor",
          strokeWidth: 1.8,
          strokeLinejoin: "round",
          strokeLinecap: "round",
        }),
      )
    }

    /** Mounted in dsh's main slot. Session.prompt and the real eventSource are the only chat path. */

    const panelID = "dsh-sleep-workbench"
    const preset = portableBuild ? "sleep-staging" : "sleep"
    const eligible = (s) => !!s && (!portableBuild || s.projectionValues?.agentPreset === preset)
    const savedApply = exports.apply
    const React = require("react")
    const storeKey = portableBuild ? "sleep.staging.session" : "sleep.workbench.session"
    const titleLive = () => "睡眠分期"
    const recordKey = (sid) => "sleep.staging.attached." + sid
    const linked = (sid) => portableBuild && sessionStorage.getItem(recordKey(sid)) === "1"
    // Only an accepted result from the matching named tool can open a panel.
    // The same decoder backs both live navigation and completed-turn actions.
    function toolValue(message) {
      if (!message || message.isError) return null
      try {
        const value = JSON.parse(message.content.find((b) => b.type === "text")?.text)
        return value && typeof value === "object" && !value.error ? value : null
      } catch {
        return null
      }
    }
    const opened = (value) => ["upload", "confirm", "analysis"].includes(value?.workspace)
    // A successful visual tool in the foreground may reveal its own session.
    // A pure state read, an unrelated tool, an error or a replay cannot.
    function chartTurn(snapshot, fresh = snapshot.entries, importOnly = false) {
      for (let i = fresh.length - 1; i >= 0; i--) {
        const e = fresh[i].event
        if (e.type !== "tool/result" || e.surfaceOp !== "append" || e.data.message.isError) continue
        const message = e.data.message
        if (
          importOnly &&
          !message.content?.some((b) => b.type === "text" && b.text.includes('"workspace"'))
        )
          continue
        const call = snapshot.entries.findLast(
          ({ event: v }) =>
            v.type === "tool/call" &&
            v.data.callId === message.toolCallId &&
            v.data.turn === e.data.turn,
        )
        const name = call?.event.data.name
        if (name === "sleep_import") {
          if (opened(toolValue(message))) return e.data.turn
        } else if (
          !importOnly &&
          [
            "sleep_stage",
            "sleep_window",
            "sleep_queue",
            "sleep_epoch",
            "sleep_export",
            "sleep_quality",
            "sleep_spectrum",
            "sleep_events",
          ].includes(name) &&
          toolValue(message)
        )
          return e.data.turn
      }
      return null
    }
    /** Only the EEG-specific actions live here. The transcript, composer, queue,
     * approvals, attachments, Markdown, settings and stop controls all belong
     * to the official Web conversation, mounted on the same SessionReference. */
    const ui = require("@deepseek-ai/dsh-client-ui-primitives")
    const seat = "sleep.recording.conversation"
    const Chart = React.createContext(null)
    function NativeConversation({ renderFactorySlot }) {
      return renderFactorySlot("conversation.content", {
        variant: "embedded",
        phase: "active",
        hero: false,
      })
    }
    function command(label, glyph, onClick, more = {}) {
      return createElement(
        ui.Tooltip,
        { key: label, label, portal: true },
        createElement(
          ui.Button,
          { size: "sm", "aria-label": label, onClick, ...more },
          typeof glyph === "string" ? glyph : createElement(glyph, { size: 16 }),
        ),
      )
    }
    function plotActions(chart, sessionId) {
      if (chart.sessionId !== sessionId || !chart.epochs) return null
      return createElement(
        React.Fragment,
        null,
        command("在输入框引用 #" + chart.focus, "#" + chart.focus, () => chart.post("mention"), {
          style: { fontVariantNumeric: "tabular-nums" },
        }),
        command("附当前段图", ui.IconPaperclipOutlineRegular, () => chart.post("plot")),
      )
    }
    // Use dsh's turn-local event projection, like its built-in scheduled tasks.
    // Retain only the navigation facts. No transcript scan or Markdown matching.
    const turnKey = "sleep-staging-result"
    const reviewTurn = {
      kind: turnKey,
      match(event) {
        if (event.type === "turn/start") return { id: String(event.data.turn), role: "start" }
        if (
          (event.type === "tool/call" && event.data.name.startsWith("sleep_")) ||
          (event.type === "tool/result" && event.surfaceOp === "append")
        )
          return { id: String(event.data.turn), role: "update" }
        return null
      },
      start(_, { event }) {
        return { turn: event.data.turn, calls: new Map(), actions: null }
      },
      update({ state }, { event }) {
        if (event.type === "tool/call") {
          const calls = new Map(state.calls)
          calls.set(event.data.callId, event.data.name)
          return { ...state, calls }
        }
        const message = event.data.message
        const name = state.calls.get(message.toolCallId)
        if (!name) return state
        const value = toolValue(message)
        if (!value) return state
        const actions = { ...state.actions }
        if ((name === "sleep_import" && opened(value)) || (name === "sleep_stage" && value.yasa))
          actions.result = true
        else if (name === "sleep_export" && Array.isArray(value.available)) actions.download = true
        else if (name === "sleep_epoch" && Number.isInteger(value.id)) actions.focus = value.id
        else if (["sleep_quality", "sleep_spectrum", "sleep_events"].includes(name) && value.kind) {
          actions.result = true
          actions.ids = value.examples?.map((v) => v.epoch) ?? []
        } else if (name === "sleep_queue" && Array.isArray(value.records))
          actions.ids = value.records.slice(0, 6).map((item) => item?.id)
        else return state
        return { ...state, actions }
      },
      buildLocationData({ state }, scope, previous) {
        if (scope !== "turn" || !state?.actions) return null
        if (previous?.value === state.actions) return previous
        return { kind: "turn", turn: state.turn, key: turnKey, value: state.actions }
      },
    }
    function contributeRecording(ctx, openWorkspace) {
      ctx.uiConversation.events.register(reviewTurn)
      ctx.effect(
        () => ctx.slots.inject(seat, () => ctx.slots.register({ name: seat }, NativeConversation)),
        "EEG conversation",
      )
      // Use the host's completed-turn extension. Do not rewrite its Markdown,
      // intercept links or mount new controls in unrelated chats.
      function EpochLinks({ sessionId, turn }) {
        const chart = React.useContext(Chart)
        const actions = turn.data.get(turnKey)
        if (!actions || (chart && (chart.sessionId !== sessionId || !chart.epochs))) return null
        const { result, download } = actions
        if (!chart) {
          // A single link on a successful import/staging turn survives reloads.
          // Its identity is the host session, never an id parsed from Markdown.
          if (!result) return null
          return createElement(
            ui.Button,
            {
              size: "sm",
              "data-sleep-result": "",
              "aria-label": "打开睡眠分期",
              style: {
                display: "inline-flex",
                alignSelf: "flex-start",
                width: "fit-content",
                gap: 7,
                color: "var(--dsw-alias-link)",
              },
              onClick: () => {
                sessionStorage.setItem(recordKey(sessionId), "1")
                openWorkspace(sessionId)
              },
            },
            createElement(Icon),
            "睡眠分期",
            createElement(ui.IconChevronRightOutlineRegular, { size: 14 }),
          )
        }
        const ids = new Set()
        for (const id of [actions.focus, ...(actions.ids ?? [])])
          if (Number.isInteger(id) && id >= 0 && id < chart.epochs && ids.size < 6) ids.add(id)
        if (!download && !ids.size) return null
        return createElement(
          "div",
          {
            "data-sleep-links": "",
            style: {
              display: "flex",
              alignItems: "center",
              gap: 5,
              flexWrap: "wrap",
              marginBlock: 5,
            },
          },
          ...Array.from(ids, (n) =>
            command("定位 #" + n, "#" + n, () => chart.post("jump", n), {
              "aria-pressed": n === chart.focus,
              "data-sleep-jump": n,
              style: {
                fontVariantNumeric: "tabular-nums",
                color: "var(--dsw-alias-link)",
                ...(chart.focus === n
                  ? { background: "var(--dsw-alias-state-business-tertiary)" }
                  : {}),
              },
            }),
          ),
          download
            ? command("导出分析记录", ui.IconDownloadOutlineRegular, () => chart.post("export"), {
                "data-sleep-export": "",
              })
            : null,
        )
      }
      const tail = "conversation.chat.turnTail"
      ctx.effect(
        () =>
          ctx.slots.inject(tail, () => ctx.slots.register({ name: tail, id: panelID }, EpochLinks)),
        "EEG turn actions",
      )
    }
    // The dsh tool lifecycle remains authoritative. This optional same-origin
    // stream can reveal a verified recording earlier than the final tool receipt.
    // The host does not expose a per-tool partial output API in this version.
    function observeAnalysis(sid, callId, start) {
      const abort = new AbortController()
      const stream = {
        sid,
        callId,
        data: null,
        publish: null,
        claimed: false,
        stop() {
          abort.abort()
          stream.publish = null
        },
      }
      const read = async () => {
        const result = await fetch("./sleep/api/progress", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-sleep-client": "workbench",
            "x-sleep-session": sid,
          },
          cache: "no-store",
          signal: abort.signal,
          body: JSON.stringify({ callId }),
        })
        if (!result.ok || !result.body) return
        const reader = result.body.pipeThrough(new TextDecoderStream()).getReader()
        let text = ""
        while (!abort.signal.aborted) {
          const next = await reader.read()
          if (next.done) return
          text += next.value
          const lines = text.split("\n")
          text = lines.pop() || ""
          if (text.length > 4096) return stream.stop()
          for (const line of lines) {
            if (!line.trim()) continue
            const event = JSON.parse(line)
            if (!stream.data) {
              if (!Number.isInteger(event.total) || event.total < 1 || event.total > 2880)
                return stream.stop()
              stream.data = { ...event, scanned: 0, peaks: [], labels: [] }
              if (abort.signal.aborted || !start(stream)) return stream.stop()
            } else if (
              Array.isArray(event.labels) &&
              event.offset === stream.data.labels.length &&
              event.offset + event.labels.length <= stream.data.total
            ) {
              stream.data.labels.push(...event.labels)
            } else if (
              Number.isInteger(event.scanned) &&
              Array.isArray(event.peaks) &&
              event.scanned === stream.data.peaks.length + event.peaks.length &&
              event.scanned <= stream.data.total
            ) {
              stream.data.peaks.push(...event.peaks)
              stream.data.scanned = event.scanned
              stream.data.peakMax = event.peakMax
            }
            stream.publish?.()
          }
        }
      }
      void read().catch(() => stream.stop())
      return stream
    }
    // Keep the host conversation's bottom anchor, or the reader's relative place.
    // No Markdown, user text, or screenshot is captured.
    function conversationPosition(sid) {
      const body = Array.from(document.querySelectorAll("[data-conversation-content]")).find(
        (el) => el.dataset.conversationSession === sid && !el.closest("[data-sleep-conversation]"),
      )
      const scroller = body?.querySelector("[data-conversation-scroll]")
      if (!body || !scroller) return null
      const range = scroller.scrollHeight - scroller.clientHeight
      return {
        fraction: range > 0 && range - scroller.scrollTop > 24 ? scroller.scrollTop / range : 1,
        focused: body.contains(document.activeElement) && document.activeElement?.isContentEditable,
        contentWidth: getComputedStyle(body).getPropertyValue("--dsh-chat-content-width"),
        composerWidth: getComputedStyle(body).getPropertyValue("--dsh-composer-card-max-width"),
        header: body.offsetTop,
      }
    }
    // The graph renders at its final pixel size behind the live dsh conversation.
    // Move their shared edge. No screenshot, cloned composer or scaled text.
    function slideConversation(el, opening, position) {
      const parent = el.parentElement
      const reduced = matchMedia("(prefers-reduced-motion: reduce)")
      const available = parent.clientWidth
      if (!available || reduced.matches || available < 816 || !el.clientWidth || el.inert)
        return null
      const style = getComputedStyle(el)
      const token = style
        .getPropertyValue(opening ? "--ds-transition-duration-slow" : "--ds-transition-duration")
        .trim()
      const duration = token
        ? parseFloat(token) * (token.endsWith("ms") ? 1 : 1000)
        : opening
          ? 300
          : 200
      const curve = style.getPropertyValue("--ds-ease-in-out").trim() || "ease-in-out"
      const dock = el.getBoundingClientRect().width
      if (duration <= 0 || dock >= available) return null
      const scroll = el.querySelector("[data-conversation-scroll]")
      const follow = () => {
        if (scroll && position)
          scroll.scrollTop =
            position.fraction * Math.max(0, scroll.scrollHeight - scroll.clientHeight)
      }
      const width = (px) => ({
        width: px + "px",
        top: px === available && position?.header ? position.header + "px" : style.top,
      })
      const motion = el.animate(
        opening ? [width(available), width(dock)] : [width(dock), width(available)],
        { duration, easing: curve, fill: opening ? "none" : "forwards" },
      )
      el.dataset.sleepMotion = opening ? "opening" : "closing"
      const stop = () => motion.cancel()
      const resize = new ResizeObserver(() => {
        if (Math.abs(parent.clientWidth - available) > 1) stop()
        else follow()
      })
      resize.observe(parent)
      if (scroll && position) resize.observe(scroll)
      follow()
      const onIntent = () => {
        resize.disconnect()
      }
      for (const k of ["wheel", "touchstart", "pointerdown", "keydown"])
        el.addEventListener(k, onIntent, { passive: true })
      reduced.addEventListener("change", stop)
      void motion.finished
        .catch(() => {})
        .then(() => {
          if (el.dataset.sleepMotion === (opening ? "opening" : "closing"))
            delete el.dataset.sleepMotion
          resize.disconnect()
          reduced.removeEventListener("change", stop)
          for (const k of ["wheel", "touchstart", "pointerdown", "keydown"])
            el.removeEventListener(k, onIntent)
        })
      return motion
    }
    function useConversationPanel(ctx, ref, opening) {
      const [owner, setOwner] = React.useState(null)
      const [surfaceState, setDock] = React.useState(null)
      const pane = React.useRef(null)
      const origin = React.useRef(opening?.origin)
      // Mount the native transcript immediately for a connected conversation.
      // The iframe reports its measured geometry when it has something to show.
      const pending = opening && !surfaceState && owner?.sessionId === opening.sid && origin.current
      const dock = pending
        ? {
            sid: opening.sid,
            visible: true,
            width: "100%",
            top: origin.current.header || 52,
            epochs: 0,
            reduce: true,
          }
        : surfaceState
      const ready = !!surfaceState
      const motion = React.useRef(null)
      React.useLayoutEffect(() => {
        const el = pane.current
        if (!el || !origin.current) return
        const last = origin.current
        // Keep the host's measured line length as the upper bound during the
        // handoff. Embedded and main otherwise use different text widths.
        const content = el.querySelector("[data-conversation-content]")
        if (content) {
          if (last.contentWidth)
            content.style.setProperty(
              "--dsh-chat-content-width",
              `min(calc(100% - 32px), ${last.contentWidth})`,
            )
          if (last.composerWidth)
            content.style.setProperty(
              "--dsh-composer-card-max-width",
              `min(calc(100% - 16px), ${last.composerWidth})`,
            )
        }
        const scroller = el.querySelector("[data-conversation-scroll]")
        if (scroller)
          scroller.scrollTop = last.fraction * (scroller.scrollHeight - scroller.clientHeight)
        if (!ready) return
        origin.current = null
        if (el.inert) return
        if (last.focused)
          el.querySelector('[contenteditable="true"]')?.focus({ preventScroll: true })
        motion.current = slideConversation(el, true, last)
      }, [!!owner, ready])
      React.useEffect(() => () => motion.current?.cancel(), [])
      function back(navigate) {
        const el = pane.current
        if (
          !el ||
          !el.isConnected ||
          el.inert ||
          origin.current ||
          el.dataset.sleepMotion === "closing"
        ) {
          if (el?.dataset.sleepMotion !== "closing") navigate()
          return
        }
        motion.current?.cancel()
        const closing = slideConversation(
          el,
          false,
          opening?.origin && { header: opening.origin.header, fraction: 1 },
        )
        if (!closing) return navigate()
        motion.current = closing
        void closing.finished
          .catch(() => {})
          .then(() => {
            if (el.isConnected) navigate()
          })
      }
      function clear() {
        setOwner(null)
        setDock(null)
      }
      // Let the regular composer own image preview, removal, upload and sending.
      function attach(binding, plot, epoch) {
        if (
          !(plot instanceof Blob) ||
          plot.type !== "image/png" ||
          plot.size > 4000000 ||
          !Number.isInteger(epoch) ||
          epoch < 0 ||
          epoch > 2879
        )
          throw Error("invalid chart")
        const conversation = binding.ctx.get("conversation")
        const input = conversation.input.for(binding.ctx)
        const drafts = conversation.createDrafts(
          binding.sessionId,
          [new File([plot], "epoch-" + epoch + ".png", { type: plot.type })],
          true,
        )
        if (!input.addAttachments(drafts.map((draft) => draft.id))) {
          conversation.releaseDraftAttachments(drafts)
          throw Error("composer busy")
        }
        input.focus()
      }
      function render(frame, { renderSlot, SessionProvider }) {
        const active = owner && dock && !dock.offline && dock.sid === owner.sessionId
        const open = active && dock.visible && !dock.blocked
        const post = (action, epoch) =>
          ref.current?.contentWindow?.postMessage(
            {
              tag: "sleep-host",
              op: "action",
              sid: dock.sid,
              action,
              epoch,
            },
            location.origin,
          )
        const duration = "var(--ds-transition-duration-slow, .3s)"
        const surface = active
          ? createElement(
              Chart.Provider,
              { value: { sessionId: dock.sid, focus: dock.focus, epochs: dock.epochs, post } },
              createElement(
                "aside",
                {
                  "aria-label": "脑电分析对话",
                  "data-sleep-conversation": dock.sid,
                  "aria-hidden": !open,
                  ref: (element) => {
                    pane.current = element
                    if (element) element.inert = !open
                  },
                  style: {
                    position: "absolute",
                    right: 0,
                    bottom: 0,
                    top: dock.top,
                    width: dock.width,
                    maxWidth: "100%",
                    minHeight: 0,
                    display: "flex",
                    flexDirection: "column",
                    borderLeft: "var(--dsh-hairline-width, 1px) solid var(--dsw-alias-border-l2)",
                    background: "var(--dsw-alias-bg-base)",
                    boxSizing: "border-box",
                    pointerEvents: open ? "auto" : "none",
                    visibility: open ? "visible" : "hidden",
                    transform: dock.visible ? "translateX(0)" : "translateX(100%)",
                    transition:
                      dock.reduce || dock.blocked
                        ? "none"
                        : "transform " +
                          duration +
                          " var(--ds-ease-in-out,ease), visibility 0s " +
                          (open ? "0s" : duration),
                  },
                },
                createElement(SessionProvider, { session: owner.reference }, renderSlot(seat, {})),
              ),
            )
          : null
        return createElement(
          "div",
          {
            style: {
              position: "relative",
              minWidth: 0,
              minHeight: 0,
              overflow: "hidden",
              // dsh reserves a 48px leading row for Web drawers. Share that
              // row with the chart title. The shell still owns its leading button.
              flex: "1 1 auto",
              width: "100%",
              marginBlockStart:
                "min(0px, calc(var(--dsh-frame-top-clearance, 0px) - min(48px, var(--dsh-frame-leading-clearance, 0px))))",
            },
          },
          frame,
          surface,
        )
      }
      return {
        render,
        attach,
        clear,
        setOwner,
        setDock,
        back,
        endOpening: () => setDock({ offline: true }),
      }
    }
    // The host already owns and renders the messages. The chart frame needs
    // only a running flag plus the accepted task for an incomplete upload.
    function recordingEvent(entries, running) {
      const at = entries.findLastIndex(
        ({ event: e }) => e.type === "user/message" && e.data.source?.kind === "user",
      )
      const task =
        at >= 0 && chartTurn({ entries }, entries.slice(at + 1), true) !== null
          ? entries[at].event.data.content
              .filter((v) => v.type === "text")
              .map((v) => v.text)
              .join("\n")
          : ""
      const end = entries.at(-1)?.event
      return { running, task, updated: end?.type === "tool/result" || end?.type === "turn/end" }
    }

    exports.inject = [
      "slots",
      "layout",
      "sessions",
      "uiWorkspace",
      ...(portableBuild ? ["conversation", "uiConversation", "workspaces"] : []),
    ]
    exports.apply = (ctx) => {
      if (studyAvailable) savedApply(ctx)
      let handoff = null
      if (portableBuild) contributeRecording(ctx, openWorkspace)
      function Workbench(props) {
        const ref = React.useRef(null)
        const opening = React.useRef(handoff).current
        const native = portableBuild ? useConversationPanel(ctx, ref, opening) : null
        React.useLayoutEffect(() => {
          if (handoff === opening) handoff = null
          let disposed = false
          let held,
            binding,
            stop = []
          let scheduled = 0
          const post = (payload) =>
            ref.current?.contentWindow?.postMessage(
              { tag: "sleep-host", ...payload },
              location.origin,
            )
          function clear() {
            native?.clear()
            cancelAnimationFrame(scheduled)
            scheduled = 0
            for (const remove of stop) remove()
            stop = []
            held?.release()
            binding = held = null
          }
          function tick() {
            if (!binding || scheduled) return
            scheduled = requestAnimationFrame(() => {
              scheduled = 0
              if (!binding) return
              const entries = binding.eventSource.getSnapshot().entries
              const running = binding.session.getSnapshot().running
              const stream = opening?.stream
              if (stream?.publish && stream.sid === binding.sessionId) {
                post({ op: "progress", sid: stream.sid, progress: stream.data })
                if (stream.data.labels.length === stream.data.total) stream.publish = null
              }
              post({ op: "view", sid: binding.sessionId, ...recordingEvent(entries, running) })
            })
          }
          function plainDraft() {
            if (!binding) return null
            const input = binding.ctx.get("conversation")?.input.for(binding.ctx)
            const value = input?.state.getSnapshot()
            if (
              !value ||
              value.phase !== "plain" ||
              value.attachmentIds.length ||
              value.occurrences.length
            )
              return null
            return { input, text: value.draft }
          }
          // The panel may mount before the first host catalog. At that point
          // sessions.retain rejects any prior ID, even one that is still active.
          let cancelWait
          async function catalog() {
            const list = ctx.sessions.list
            if (list.getSnapshot().phase === "pending") {
              await new Promise((resolve, reject) => {
                const finish = (ready) => {
                  clearTimeout(timer)
                  unsubscribe()
                  cancelWait = undefined
                  if (ready) resolve()
                  else reject(Error("Session list not ready"))
                }
                const check = () => {
                  if (list.getSnapshot().phase === "ready") finish(true)
                }
                cancelWait = () => finish(false)
                const timer = setTimeout(cancelWait, 13500)
                const unsubscribe = list.subscribe(check)
                check()
              })
            }
            return list.getSnapshot()
          }
          async function bind(sid) {
            clear()
            const owner = ctx.sessions.retain(sid, { source: "sleep-workbench" })
            held = owner
            if (opening?.sid === sid) native?.setOwner({ reference: owner, sessionId: sid })
            const ready = await owner.ready
            if (disposed || held !== owner) return
            binding = ready
            native?.setOwner({ reference: owner, sessionId: sid })
            sessionStorage.setItem(storeKey, sid)
            stop = [ready.eventSource.subscribe(tick), ready.session.subscribe(tick)]
            tick()
          }
          // Retain the same session before first paint, including while the
          // iframe is still loading. The host keeps streaming and accepts stop.
          const warm = opening ? bind(opening.sid).catch(() => false) : null
          async function receive(e) {
            if (
              e.source !== ref.current?.contentWindow ||
              e.origin !== location.origin ||
              e.data?.tag !== "sleep-ui"
            )
              return
            const { op, requestId, sid, text } = e.data
            try {
              if (op === "hello") {
                post({ op: "theme", dark: document.body.hasAttribute("data-ds-dark-theme") })
                const current = sessionStorage.getItem(storeKey)
                if (warm && opening.sid === current) {
                  await warm
                  if (disposed) return
                  if (!binding) throw Error("inactive")
                  if (opening.stream) opening.stream.publish = tick
                } else if (current) {
                  const list = await catalog()
                  if (disposed) return
                  const item = list.byId[current]
                  if (eligible(item) || (item && linked(current))) await bind(current)
                  else if (sessionStorage.getItem(storeKey) === current)
                    sessionStorage.removeItem(storeKey)
                }
              } else if (native && op === "landing") {
                native.endOpening()
                return
              } else if (op === "new") {
                const list = await catalog()
                if (disposed) return
                // Follow the selected dsh workspace, if unambiguous. Never reuse a blank
                // dsh session here since it may be bound to an earlier recording.
                let target = {}
                if (portableBuild) {
                  const items = ctx.workspaces.list.getSnapshot().items ?? []
                  const current =
                    items.length === 1
                      ? items[0]
                      : items.find((w) =>
                          w.sessionIds.some(
                            (key) =>
                              ctx.sessions.retainInfo(key).getSnapshot()?.retainedBy?.mainView,
                          ),
                        )
                  if (current) target = { workspaceId: current.workspaceId }
                } else {
                  const cwd = list.ids.map((i) => list.byId[i]?.cwd).find(Boolean)
                  if (cwd) target = { cwd }
                }
                await bind(await ctx.sessions.create({ agentPreset: preset, ...target }))
              } else if (op === "study" && studyAvailable) {
                ctx.layout.selectPanel(id)
              } else if (portableBuild && op === "back") {
                native.back(() => {
                  if (disposed) return
                  if (binding) ctx.uiWorkspace.openSession(binding.sessionId)
                  else ctx.layout.selectPanel(null)
                })
                return
              } else if (op === "sidebar") {
                ctx.layout.toggleSidebar()
              } else {
                if (!binding || binding.sessionId !== sid) throw Error("inactive")
                if (native && op === "surface") {
                  sessionStorage.setItem(recordKey(sid), "1")
                  native.setDock(e.data)
                  return
                }
                if (native && op === "attach") {
                  native.attach(binding, e.data.plot, e.data.epoch)
                } else if (native && op === "mention" && Number.isInteger(e.data.epoch)) {
                  const input = binding.ctx.get("conversation").input
                  const ref = "#" + e.data.epoch
                  const prompt = input.for(binding.ctx).state.getSnapshot().draft.trim()
                    ? ref
                    : "请解释 " + ref + " 的分期依据。"
                  const state = input.requestDraftInitialization(binding, {
                    prompt,
                    whenDraftExists: "append",
                  })
                  if (state === "blocked") throw Error("busy")
                  input.for(binding.ctx).focus()
                } else if (op === "reset") {
                  if (portableBuild) sessionStorage.removeItem(recordKey(sid))
                  clear()
                  sessionStorage.removeItem(storeKey)
                } else if (op === "native") ctx.uiWorkspace.openSession(sid)
                else if (op === "cancel") await binding.session.cancel()
                else if (
                  op === "ask" &&
                  typeof text === "string" &&
                  text.trim() &&
                  text.length <= 3000
                ) {
                  if (native) await binding.ctx.get("conversation").send(text)
                  else {
                    const result = await binding.session.prompt([{ type: "text", text }], "queue")
                    if (!result.ok) throw Error(result.error?.code ?? "prompt")
                  }
                  const prior = plainDraft()
                  if (prior?.text.trim() === text) prior.input.setDraft("")
                } else throw Error("invalid")
              }
              post({
                op: "reply",
                requestId,
                sid: binding?.sessionId ?? null,
                draft: op === "hello" ? plainDraft()?.text : undefined,
                progress: op === "hello" ? opening?.stream?.data : undefined,
                // A warm binding may have published before the iframe subscribed.
                view:
                  portableBuild && op === "hello" && binding
                    ? recordingEvent(
                        binding.eventSource.getSnapshot().entries,
                        binding.session.getSnapshot().running,
                      )
                    : undefined,
              })
            } catch (err) {
              if (disposed) return
              post({
                op: "reply",
                requestId,
                error:
                  op === "new"
                    ? "无法创建 dsh 会话，请检查工作区。"
                    : "dsh 未接收这次操作，请重试。",
              })
              console.warn(
                "sleep workbench",
                op,
                String(err?.rpcError?.code ?? err?.name ?? "error"),
              )
            }
          }
          let frame = 0
          function changed() {
            if (frame) return
            frame = requestAnimationFrame(() => {
              frame = 0
              post({ op: "theme", dark: document.body.hasAttribute("data-ds-dark-theme") })
            })
          }
          // Live font, appearance and custom themes also change without a dark-mode switch.
          const theme = new MutationObserver(changed)
          theme.observe(document.body, {
            attributes: true,
            attributeFilter: ["data-ds-dark-theme", "style", "class"],
          })
          theme.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ["data-ds-theme-source", "style"],
          })
          const unsubscribe = portableBuild ? ctx.on("theme/change", changed) : undefined
          window.addEventListener("message", receive)
          return () => {
            theme.disconnect()
            cancelAnimationFrame(frame)
            if (typeof unsubscribe === "function") unsubscribe()
            disposed = true
            opening?.stream?.stop()
            cancelWait?.()
            window.removeEventListener("message", receive)
            clear()
          }
        }, [])
        const frame = createElement("iframe", {
          title: titleLive(),
          ref,
          src: "./sleep",
          style: {
            width: "100%",
            height: "100%",
            display: "block",
            border: 0,
            background: "var(--dsw-alias-bg-base, transparent)",
          },
        })
        return native ? native.render(frame, props) : frame
      }
      ctx.effect(
        () =>
          ctx.slots.inject("main", () => {
            const stop = ctx.slots.register(
              {
                name: "main",
                key: panelID,
                ...(portableBuild
                  ? { children: { [seat]: { kind: "single", scope: "session" } } }
                  : {}),
              },
              Workbench,
            )
            if (portableBuild) return stop
            const timer = setTimeout(() => {
              if (!ctx.layout.panelInfo.getSnapshot().activePanelId) ctx.layout.selectPanel(panelID)
            }, 300)
            return () => {
              clearTimeout(timer)
              stop()
            }
          }),
        "Sleep workspace",
      )
      function useSleepSession(sessionId) {
        const list = ctx.sessions.list
        return React.useSyncExternalStore(
          (notify) => list.subscribe(notify),
          () => eligible(list.getSnapshot().byId[sessionId]),
        )
      }
      function openWorkspace(sessionId, stream) {
        if (portableBuild && linked(sessionId)) {
          handoff = { sid: sessionId, stream, origin: conversationPosition(sessionId) }
        }
        sessionStorage.setItem(storeKey, sessionId)
        ctx.layout.selectPanel(panelID)
      }
      function OpenRecording({ sessionId }) {
        const dedicated = useSleepSession(sessionId)
        const [record, setRecord] = React.useState("")
        React.useEffect(() => {
          if (!portableBuild) return
          const binding = ctx.sessions.binding(sessionId)
          if (!binding) return
          const source = binding.eventSource
          const show = () => {
            sessionStorage.setItem(recordKey(sessionId), "1")
            setRecord(sessionId)
          }
          // dsh loads cold sessions with replace(), then may prepend older pages.
          // Restore the shortcut from those receipts, but only switch panels for
          // a live, foreground action. Leave streamed text windows lazy.
          const restore = () => {
            if (linked(sessionId)) setRecord(sessionId)
            else {
              const snapshot = source.getSnapshot()
              if (chartTurn(snapshot, snapshot.entries, true) !== null) show()
            }
          }
          restore()
          let pending
          function reveal(turn, stream) {
            if (
              document.visibilityState !== "visible" ||
              ctx.sessions.binding(sessionId) !== binding
            )
              return false
            if (!ctx.sessions.retainInfo(sessionId).getSnapshot()?.retainedBy?.mainView)
              return false
            // A user who went back during a running answer should stay in chat.
            const key = recordKey(sessionId) + ".opened"
            if (sessionStorage.getItem(key) === String(turn)) return false
            sessionStorage.setItem(key, String(turn))
            if (stream) stream.claimed = true
            show()
            openWorkspace(sessionId, stream)
            return true
          }
          const unsubscribe = source.subscribe(() => {
            const snapshot = source.getSnapshot()
            const { change } = snapshot
            if (change.kind === "replace" || change.kind === "prepend") return restore()
            if (change.kind !== "append") return
            for (const { event } of change.entries) {
              const d = event.data
              if (
                event.type === "tool/call" &&
                d.name === "sleep_import" &&
                document.visibilityState === "visible" &&
                ctx.sessions.retainInfo(sessionId).getSnapshot()?.retainedBy?.mainView
              ) {
                pending?.stop()
                pending = observeAnalysis(sessionId, d.callId, (stream) => reveal(d.turn, stream))
              }
              if (
                pending &&
                !pending.claimed &&
                (event.type === "turn/end" ||
                  (event.type === "tool/result" && d.message.toolCallId === pending.callId))
              ) {
                pending.stop()
                pending = null
              }
            }
            const turn = chartTurn(snapshot, change.entries)
            if (turn === null) return
            if (!reveal(turn)) show()
          })
          return () => {
            unsubscribe()
            if (!pending?.claimed) pending?.stop()
          }
        }, [sessionId])
        if (!dedicated && record !== sessionId) return null
        if (portableBuild) return command("脑电工作台", Icon, () => openWorkspace(sessionId))
        return createElement(
          "button",
          {
            type: "button",
            title: "脑电工作台",
            "aria-label": "脑电工作台",
            onClick: () => openWorkspace(sessionId),
            style: {
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 28,
              height: 28,
              cursor: "pointer",
              color: "inherit",
              background: "transparent",
              border: 0,
              padding: 0,
            },
          },
          Icon(),
        )
      }
      const toolbar = "conversation.input.left"
      ctx.effect(
        () =>
          ctx.slots.inject(toolbar, () =>
            ctx.slots.register(
              { name: toolbar, id: panelID, order: -50 },
              function AddEEG({ sessionId }) {
                const embedded = portableBuild && React.useContext(Chart)
                const dedicated = useSleepSession(sessionId)
                if (embedded) return plotActions(embedded, sessionId)
                if (!dedicated) return null
                if (portableBuild)
                  return command("导入脑电 · 保留当前任务", Icon, () => openWorkspace(sessionId), {
                    "aria-label": "导入脑电",
                  })
                return createElement(
                  "button",
                  {
                    type: "button",
                    title: "导入脑电 · 保留当前任务",
                    "aria-label": "导入脑电",
                    style: {
                      display: "inline-flex",
                      cursor: "pointer",
                      padding: 5,
                      color: "inherit",
                      border: 0,
                      background: "none",
                    },
                    onClick: () => {
                      sessionStorage.setItem(storeKey, sessionId)
                      ctx.layout.selectPanel(panelID)
                    },
                  },
                  Icon(),
                )
              },
            ),
          ),
        "Sleep composer action",
      )
      const target = "conversation.session.header.utilities"
      ctx.effect(
        () =>
          ctx.slots.inject(target, () =>
            ctx.slots.register({ name: target, id: panelID, order: -12 }, OpenRecording),
          ),
        "Show recording",
      )
    }

    return exports
  },
})
