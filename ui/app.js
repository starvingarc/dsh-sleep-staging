"use strict"
// The studio is served by the same dsh Web profile as the shell. Keep styles
// scoped to this document and resolve the host's active theme at runtime.
const dshSkin = (() => {
  const root = document.documentElement
  const host = parent === window ? null : parent.document
  const ns = "http://www.w3.org/2000/svg"
  const sprite = document.createElementNS(ns, "svg")
  sprite.setAttribute("width", "0")
  sprite.setAttribute("height", "0")
  sprite.setAttribute("aria-hidden", "true")
  sprite.style.position = "absolute"
  document.body.prepend(sprite)
  const symbols = {
    new: "new-chat",
    plus: "plus",
    help: "question",
    download: "download",
    upload: "upload",
    panel: "panel-left",
    close: "close",
    file: "paperclip",
    "chev-left": "chevron-left",
    "chev-right": "chevron-right",
    up: "send",
    down: "chevron-down",
    shield: "shield",
    filter: "sliders-two",
    external: "right-up",
    stop: "stop-fill",
    check: "check",
    info: "info",
    suggest: "list-pen",
    expand: "fullscreen",
    zoom: "clock",
    attach: "paperclip",
  }
  const symbol = (key) =>
    "dsw-icon-" + symbols[key] + (key === "stop" ? "-regular" : "-outline-regular")
  // Shell controls move between the sidebar and the leading title seat.
  // Inherit the live reserved width, including when the drawer breakpoint
  // is crossed without a colour/theme change.
  function alignHeader() {
    if (!window.frameElement) return
    const name = "--dsh-frame-leading-clearance"
    root.style.setProperty(
      name,
      parent.getComputedStyle(window.frameElement).getPropertyValue(name) || "0px",
    )
  }
  window.addEventListener("resize", alignHeader)
  function sync() {
    if (!host) return
    alignHeader()
    const current = parent.getComputedStyle(host.body)
    root.classList.toggle("dark", host.body.hasAttribute("data-ds-dark-theme"))
    root.style.fontFamily = current.fontFamily
    for (const key of current) {
      if (
        /^--(?:dsw-(?:alias-|radius-|elevation-|specific-input-|specific-sidebar-|mask-blur)|ds-(?:ease-in-out|transition-duration)|dsh-(?:hairline-width|content-font-))/.test(
          key,
        )
      )
        root.style.setProperty(key, current.getPropertyValue(key))
    }
    // Reuse only named symbols in the active dsh theme. No host assets are
    // exported into the package, model inputs or downloaded reports.
    const entries = Object.keys(symbols)
      .map((k) => host.getElementById(symbol(k)))
      .filter((s) => s?.localName === "symbol")
    sprite.replaceChildren(...entries.map((node) => document.importNode(node, true)))
  }
  sync()
  function glyph(name) {
    if (!Object.hasOwn(symbols, name) || !document.getElementById(symbol(name))) return null
    return `<i data-icon="${name}" aria-hidden="true"><svg focusable="false"><use href="#${symbol(name)}"/></svg></i>`
  }

  // Title attributes don't appear on keyboard focus. Keep an accessible name
  // on each control and share one transient overlay with the native timing.
  function tooltips() {
    const bubble = document.createElement("div")
    bubble.id = "dsh-tip"
    bubble.hidden = true
    bubble.setAttribute("role", "tooltip")
    document.body.append(bubble)
    const target = (el) => el?.closest?.("[data-tip],.square[aria-label],.example a[aria-label]")
    let active, timer
    function hide() {
      clearTimeout(timer)
      active = null
      bubble.hidden = true
    }
    function display(button, delay) {
      if (!button || active === button || button.disabled) return
      hide()
      active = button
      timer = setTimeout(() => {
        if (!button.isConnected || !button.getClientRects().length) return hide()
        const box = button.getBoundingClientRect()
        ;(button.closest("dialog") || document.body).append(bubble)
        bubble.textContent = button.dataset.tip || button.getAttribute("aria-label")
        bubble.hidden = false
        const x = box.left + (box.width - bubble.offsetWidth) / 2
        bubble.style.left = Math.min(innerWidth - bubble.offsetWidth - 8, Math.max(8, x)) + "px"
        bubble.style.top =
          (box.top > bubble.offsetHeight + 14
            ? box.top - bubble.offsetHeight - 7
            : box.bottom + 7) + "px"
      }, delay)
    }
    document.addEventListener("pointerover", (e) => {
      if (e.pointerType === "mouse") display(target(e.target), 480)
    })
    document.addEventListener("pointerout", (e) => {
      if (active && !active.contains(e.relatedTarget)) hide()
    })
    document.addEventListener("focusin", (e) => {
      if (e.target.matches(":focus-visible")) display(target(e.target), 0)
    })
    for (const type of ["focusout", "pointerdown", "scroll", "click"])
      document.addEventListener(type, hide, true)
    window.addEventListener("blur", hide)
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" && !bubble.hidden) {
          e.preventDefault()
          e.stopImmediatePropagation()
        }
        hide()
      },
      true,
    )
  }
  function inputs() {
    const ready = !$("#attachment").hidden
    $("#compute-now").disabled = loading || !ready
    $("#start").disabled = loading || !ready || !$("#task").value.trim()
  }
  // Keep the shared chart controls and listeners in one instance. The Web
  // edition aligns the stage totals with the hypnogram and folds evidence
  // into the selected segment. Print views retain their own layout.
  function composeBoard() {
    $("#overview").after($("#overview-stats"))
    const track = document.createElement("div")
    track.id = "night-track"
    $("#overview-canvas").before(track)
    track.append($("#overview-canvas"), $("#duration"))
    const preview = document.createElement("figure")
    preview.id = "amplitude-preview"
    preview.hidden = true
    preview.innerHTML =
      '<figcaption>峰峰值　·　每 30 秒</figcaption><canvas id="amplitudes" aria-label="全程逐段峰峰值"></canvas>'
    $(".inspection").before(preview)
    new ResizeObserver(paintAmplitudes).observe(preview)
    const toggle = document.createElement("button")
    toggle.id = "scores"
    toggle.className = "plain compact"
    toggle.setAttribute("aria-controls", "details")
    toggle.setAttribute("data-tip", "分期分数、频带功率和邻段对照")
    toggle.innerHTML = '<span id="estimate"></span>' + icon("down")
    const section = document.createElement("div")
    section.id = "details"
    const info = document.createElement("span")
    info.id = "signal-info"
    $(".foot").prepend(info)
    section.append($(".tabs"), $("#bars"), $(".foot"))
    $(".focus .controls").append(toggle)
    $(".focus").after(section)
    $(".decision").prepend($(".queue"))
    $("#verdict").parentNode.classList.add("history")
    $("#verdict").setAttribute("role", "status")
    toggle.onclick = () => {
      showDetails(section.hidden)
      rememberView()
      if (!section.hidden) section.scrollIntoView({ block: "nearest" })
    }
    showDetails(false)
    const dismiss = (e) => {
      if (section.hidden || e.key !== "Escape") return
      e.stopPropagation()
      showDetails(false)
      rememberView()
      toggle.focus()
    }
    section.addEventListener("keydown", dismiss)
    toggle.addEventListener("keydown", dismiss)
    $("#range").setAttribute("aria-label", "选取时间范围")
    $("#range").setAttribute("data-tip", "选取时间范围")
    $("#next-pick").setAttribute("data-tip", "清单下一项　]")
    $("#next-pick").setAttribute("aria-label", "清单下一项")
    $("#next-pick").innerHTML = icon("chev-right")
  }
  function showDetails(visible) {
    $("#details").hidden = !visible
    $("#scores").setAttribute("aria-expanded", String(visible))
  }
  // Apply each explicit dsh inspection once. Ordinary refreshes and later
  // tool calls must respect a user who collapsed or switched the pane.
  let revision = 0
  function restoreDetails(prior, instance) {
    const same = prior.instance === instance
    revision = same ? prior.revision || 0 : 0
    showDetails(same && !!prior.details)
  }
  function detailState() {
    return { instance: work?.instance, revision, details: !$("#details").hidden }
  }
  function annotate() {
    const { focus, labels, queue, decisions, panel } = work
    if (panel && panel.revision > revision) {
      revision = panel.revision
      if (panel.epoch === focus) {
        const target = { neighbors: "context", bands: "band", scores: "prob" }[panel.name]
        if (target) tab = target
        showDetails(!!target)
        if (target)
          requestAnimationFrame(() => {
            if (!$("#details").hidden) $("#details").scrollIntoView({ block: "nearest" })
          })
      }
    }
    if (work.study) {
      $("#verdict").parentNode.hidden = true
      $("#epoch").style.setProperty("--digits", String(focus).length + "ch")
      $("#scores").disabled = !current || current.id !== focus
      text(
        "#estimate",
        work.staged && labels[focus] !== "BAD"
          ? work.selected_model
            ? "最终 " + work.effective[focus]
            : "YASA " + labels[focus]
          : "频带功率",
      )
      $("#timeline").setAttribute(
        "aria-label",
        studyTitle[work.study.summary.kind] + "，当前 #" + focus + "。点击定位，拖选放大。",
      )
      return
    }
    const stacked = $("#lane").value === "both"
    $("#night-track").classList.toggle("stacked", stacked)
    const selected = laneData()[0][1][focus]
    for (const button of all("#duration button")) {
      button.style.setProperty("--level", stageY(button.dataset.stage))
      button.classList.toggle("selected", button.dataset.stage === selected)
      button.setAttribute("aria-label", button.title)
    }
    const n = queue?.ids.length
    $("#pick-count").hidden = !queue || $("#pick-count").textContent === n + " / " + n
    $("#filter").setAttribute(
      "data-tip",
      "筛选复核片段" + (n ? "　" + $("#pick-count").textContent : ""),
    )
    const verdict = decisions[focus]
    $("#verdict").parentNode.hidden = !verdict
    $("#epoch").style.setProperty("--digits", String(focus).length + "ch")
    const loading = !current || current.id !== focus
    $("#scores").disabled = loading
    if (loading) {
      $("#lead").removeAttribute("title")
      text("#signal-info", "")
    }
    text(
      "#estimate",
      work.selected_model ? "最终 " + work.effective[focus] : "YASA " + labels[focus],
    )
    $("#timeline").setAttribute(
      "aria-label",
      "分期图，当前 #" +
        focus +
        "，" +
        stamp(focus) +
        "，" +
        laneData()[0][0] +
        " " +
        selected +
        "。点击定位，拖选放大，方向键切换片段。",
    )
  }
  function estimate(a) {
    $("#scores").disabled = false
    const { recovery, ptp_uv } = a.features
    const description = (recovery ? recovery + " · " : "") + "峰峰值 " + fmt(ptp_uv) + " µV"
    $("#lead").title = description
    text("#signal-info", description)
    if (!a.yasa || a.yasa === "BAD") text("#estimate", a.yasa === "BAD" ? "未分期" : "频带功率")
    else if (work.selected_model) {
      const effective = work.effective[a.id]
      const current =
        effective !== a.automatic
          ? "改判"
          : a.method === "deep"
            ? "深度模型"
            : a.method === "hmc"
            ? "HMC"
            : a.method === "fusion"
              ? "融合"
              : "主导联"
      $("#estimate").innerHTML =
        esc(current) + " <b>" + esc(effective) + "</b>　YASA " + esc(a.yasa)
      $("#estimate").title =
        "YASA " + numberPct(a.score) + " · 自动 " + numberPct(a.automatic_score)
    } else {
      $("#estimate").removeAttribute("title")
      $("#estimate").innerHTML = "YASA <b>" + esc(a.yasa) + "</b>　" + numberPct(a.score)
    }
  }
  function bind() {
    composeBoard()
    const iconOnly = (id, key, label) => {
      const button = $(id)
      button.removeAttribute("title")
      button.setAttribute("aria-label", label)
      button.className = "plain square"
      button.innerHTML = icon(key)
    }
    iconOnly("#full", "expand", "回到全程")
    $("#data-policy").onclick = billing
    $("#task").addEventListener("input", inputs)
    $("#suggest").addEventListener("click", () => queueMicrotask(inputs))
    tooltips()
    inputs()
  }
  return {
    sync,
    icon: glyph,
    bind,
    inputs,
    annotate,
    estimate,
    showDetails,
    detailState,
    restoreDetails,
  }
})()

// Same dsh chat, selection, trace renderer and keyboard navigation for all analyses.
const studyTitle = {
  stage: "睡眠分期图",
  quality: "信号质量",
  spectrum: "频带功率",
  spindles: "纺锤波",
  slow_waves: "慢波",
}
const bandTitles = {
  delta: ["δ", "0.5–4"],
  theta: ["θ", "4–8"],
  alpha: ["α", "8–12"],
  sigma: ["σ", "12–16"],
  beta: ["β", "16–30"],
}
const isEventStudy = (kind) => ["spindles", "slow_waves"].includes(kind)
const studyUnit = (kind) => (kind === "spectrum" ? "%" : kind === "quality" ? "µV" : "次")
function bindStudies() {
  const local = $("#local-task")
  for (const [v, label] of Object.entries(studyTitle)) local.add(new Option(label, v))
  local.onchange = () => {
    text(
      "#compute-now",
      "仅算" +
        (local.value === "stage"
          ? "分期"
          : { quality: "质控", spectrum: "功率", spindles: "纺锤波", slow_waves: "慢波" }[
              local.value
            ]),
    )
  }
  const anchor = document.createElement("div")
  anchor.className = "analysis-title"
  $("#overview").before(anchor)
  const selector = document.createElement("select")
  selector.id = "analysis-kind"
  selector.setAttribute("aria-label", "切换分析")
  for (const [key, name] of Object.entries(studyTitle)) selector.add(new Option(name, key))
  anchor.append($("#overview"))
  anchor.insertAdjacentHTML("beforeend", icon("down"))
  anchor.append(selector)
  const scope = document.createElement("select")
  scope.id = "study-stage"
  scope.setAttribute("aria-label", "分析期别")
  scope.hidden = true
  const clean = document.createElement("button")
  clean.id = "study-clean"
  clean.className = "plain square"
  clean.hidden = true
  clean.innerHTML = icon("filter")
  clean.setAttribute("aria-label", "排除质量提示")
  clean.setAttribute("data-tip", "排除有质量提示的片段")
  clean.onclick = run(async () =>
    switchStudy(work.study.summary.kind, { clean: !work.study.summary.clean }),
  )
  $("#lane").after(scope, clean)
  const link = document.createElement("span")
  link.id = "study-summary"
  link.hidden = true
  const compare = document.createElement("button")
  compare.id = "basis-diff"
  compare.className = "plain"
  compare.hidden = true
  compare.onclick = showBasisChange
  $("#filter").after(link, compare)
  selector.onchange = run(async () => switchStudy(selector.value))
  scope.onchange = run(async () => {
    const [stage, basis] = scope.value.split("/")
    await switchStudy(work.study.summary.kind, {
      stage,
      basis: basis ?? (work.staged ? "reviewed" : "device"),
    })
  })
  $("#duration").addEventListener(
    "click",
    run(async (e) => {
      const b = e.target.closest("[data-band]")?.dataset.band
      if (b) await switchStudy("spectrum", { band: b })
    }),
  )
}
function fillStudyPeriods() {
  const scope = $("#study-stage")
  const s = work.study.summary
  const stages = { sleep: "睡眠", NREM: "NREM", W: "W", R: "REM", N1: "N1", N2: "N2", N3: "N3" }
  scope.replaceChildren(new Option("全期", "all"))
  const add = (title, basis) => {
    const group = document.createElement("optgroup")
    group.label = title
    for (const [v, label] of Object.entries(stages))
      group.append(new Option(label, basis === "reviewed" ? v : v + "/" + basis))
    scope.append(group)
  }
  if (work.staged) {
    add(work.summary.changed ? "当前分期（含改判）" : work.selected_model || "当前分期", "reviewed")
    if (work.summary.changed || s.basis === "yasa" || work.selected_model) add("YASA 原判", "yasa")
  }
  if (
    work.inspection?.compare_with &&
    (!work.selected_model || work.summary.changed || s.basis === "device")
  )
    add(work.inspection.compare_with, "device")
  scope.value = s.stage + (["yasa", "device"].includes(s.basis) ? "/" + s.basis : "")
  scope.title = scope.selectedOptions[0]?.parentElement?.label || "全期"
}
async function switchStudy(kind, override = {}) {
  const token = generation
  const first = work.view[0],
    last = work.view[1]
  const original = work.study?.summary.kind ?? "stage"
  const box = $("#analysis-kind")
  if (box.disabled) return
  box.disabled = $("#study-stage").disabled = $("#study-clean").disabled = true
  $("#analysis").setAttribute("data-updating", "")
  try {
    if (kind === "stage") return await compute()
    const base = work.study?.params ?? {}
    if (
      !work.staged &&
      !work.inspection?.compare_with &&
      override.stage &&
      override.stage !== "all"
    ) {
      throw Error("按期筛选前，请先切换到睡眠分期图。")
    }
    const params = { ...base, first, last, kind, ...override }
    if (kind === "quality") {
      params.stage = "all"
      params.clean = false
    }
    const data = await api("analyze", params)
    if (token === generation) render(data)
  } catch (e) {
    box.value = original
    if (work.study) fillStudyPeriods()
    throw e
  } finally {
    box.disabled = $("#study-stage").disabled = $("#study-clean").disabled = false
    $("#analysis").removeAttribute("data-updating")
  }
}
function updateStudyHeader() {
  const study = work.study,
    kind = study?.summary.kind ?? "stage"
  const board = $("#analysis")
  board.dataset.kind = kind
  board.toggleAttribute("data-signal", !!study)
  $("#analysis-kind").value = kind
  show("#lane", !study)
  show(
    "#study-stage",
    !!study && kind !== "quality" && (work.staged || work.inspection?.compare_with),
  )
  show("#study-clean", !!study && kind !== "quality")
  $("#study-clean").setAttribute("aria-pressed", !!study?.summary.clean)
  show("#filter", !study)
  show("#study-summary", !!study)
  show("#basis-diff", !!study?.summary.basis_change)
  show("#prob-tab", work.staged)
  show("#context-tab", work.staged)
  show("#duration", !study || kind === "spectrum")
  if (!work.staged) tab = "band"
  $("#keep").disabled = work.labels?.[work.focus] === "BAD"
  $("#change").disabled = $("#keep").disabled
}
function metricOf(kind, r, band) {
  if (!r?.epochs) return "—"
  if (kind === "spectrum") return numberPct(r.mean_relative[band])
  if (kind === "quality") return r.flagged + " 段"
  return fmt(r.per_min, 2) + " 次/分"
}
function renderStudy() {
  const { summary: s, ids, timeline } = work.study
  const { kind, all: a, halves, band } = s
  const whole = a.first === 0 && a.last === work.meta.epochs - 1
  text("#overview", studyTitle[kind])
  show("#full", !whole)
  text(
    "#span-label",
    whole ? "放大选区" : stamp(a.first).slice(0, 5) + " – " + stamp(a.last + 1).slice(0, 5),
  )
  fillStudyPeriods()
  const label = kind === "quality" ? "提示" : kind === "spectrum" ? bandTitles[band][0] : "候选"
  const value = isEventStudy(kind) ? (a.count ?? "—") + " 次" : metricOf(kind, a, band)
  const item = (k, v, hint) => `<span title="${esc(hint)}">${esc(k)}<b>${esc(v)}</b></span>`
  $("#overview-stats").innerHTML =
    item(label, value, s.notes) +
    halves
      .map((r, i) =>
        item(
          stamp(r.first).slice(0, 5) + "–" + stamp(r.last + 1).slice(0, 5) + " ",
          metricOf(kind, r, band),
          (i ? "选区后半 · " : "选区前半 · ") +
            stamp(r.first) + " – " + stamp(r.last + 1) + " · " + r.minutes + " 分",
        ),
      )
      .join("")
  $("#timeline").classList.remove("two")
  $("#night-track").classList.remove("stacked")
  $("#duration").innerHTML =
    kind === "spectrum"
      ? Object.entries(bandTitles)
          .map(
            ([key, [symbol, hz]], i) =>
              `<button data-band="${key}" class="${band === key ? "selected" : ""}" aria-pressed="${band === key}" style="--level:${i}" title="${symbol} · ${hz} Hz"><b>${symbol}</b><span>${a.epochs ? numberPct(a.mean_relative[key]) : "—"}</span></button>`,
          )
          .join("")
      : ""
  text(
    "#study-summary",
    fmt(a.minutes) +
      " 分" +
      (a.excluded ? " · 排除 " + a.excluded + " 段" : "") +
      (a.missing_labels ? " · 缺标 " + a.missing_labels + " 段" : "") +
      (s.basis === "device"
        ? " · 对照"
        : s.basis === "yasa"
          ? " · 原判"
          : s.basis === "reviewed" && s.changed_in_range
            ? " · 复核后"
            : s.basis === "reviewed" && work.selected_model
              ? " · " + shortSource(work.selected_model)
              : ""),
  )
  $("#study-summary").title = "有效时间 · " + s.notes
  const diff = s.basis_change
  if (diff) {
    const button = $("#basis-diff")
    const label = `${diff.from.source} → ${diff.to.source}　换入 ${diff.entered.count} 段，换出 ${diff.left.count} 段`
    button.textContent = `+${diff.entered.count}　−${diff.left.count}`
    button.setAttribute("aria-label", label)
    button.setAttribute("data-tip", label)
  }
  $("#pick-count").hidden = true
  $("#picks").innerHTML = ids.length
    ? ids
        .map(
          (i) =>
            `<button data-jump="${i}" title="${stamp(i)} · ${fmt(timeline[i], 2)} ${studyUnit(kind)}" class="${i === work.focus ? "current" : ""}">#${i}</button>`,
        )
        .join("")
    : `<span class="muted">${a.epochs ? "无候选片段" : "没有有效片段"}</span>`
  text("#basis", s.notes)
}
function comparisonLine(d) {
  const power = d.kind === "spectrum"
  const delta = power ? d.relative_delta_pp : d.rate_delta_per_min
  const label = power ? bandTitles[d.band][0] + " 相对功率" : "候选密度"
  const unit = power ? " 个百分点" : " 次/分"
  const metric = delta == null ? "—" : (delta > 0 ? "+" : "") + fmt(delta, 3) + unit
  return `${label} ${metric}　·　有效时间 ${d.minutes_delta > 0 ? "+" : ""}${fmt(d.minutes_delta)} 分`
}
function showBasisChange() {
  const diff = work?.study?.summary.basis_change
  if (!diff) return
  const power = diff.kind === "spectrum"
  const line = (g) => {
    const value = g.epochs
      ? power
        ? fmt(g.relative_pct, 3) + "%"
        : fmt(g.per_min, 3) + " 次/分"
      : "—"
    return `<div class="basis-line"><b>${esc(g.source)}</b><span>${fmt(g.minutes)} 分</span><span>${value}</span></div>`
  }
  const name = (title, group) => {
    const stat = power ? group.mean_relative_pct : group.per_min
    const suffix = power ? "%" : " 次/分"
    return `${title}　${group.count}　·　${power ? "均值" : "密度"} ${fmt(stat, 2)}${suffix}`
  }
  const items = (title, group) =>
    group.count
      ? `<div class="basis-section">${name(title, group)}</div>` +
        group.records
          .map(
            (r) =>
              `<button class="plain basis-line" data-change-epoch="${r.epoch}">
      <b>#${r.epoch}</b><span>${esc(r.from)} → ${esc(r.to)}</span>
      <span>${power ? fmt(r.relative_pct, 2) + "%" : r.events + " 次"}</span></button>`,
          )
          .join("")
      : ""
  modal(
    `${diff.stage}　·　分期依据`,
    `<div class="basis-comparison">${line(diff.from)}${line(diff.to)}
    <div class="basis-value">${esc(comparisonLine(diff))}</div>
    ${items("换入", diff.entered)}${items("换出", diff.left)}
    <div class="basis-foot">保留 ${diff.shared} 段　·　换入 ${diff.entered.count} 段　·　换出 ${diff.left.count} 段</div>
    ${diff.truncated ? "<div class='basis-foot'>每组只列前 12 段，完整记录见逐段导出。</div>" : ""}</div>`,
  )
  for (const button of all("#modal [data-change-epoch]")) {
    button.onclick = run(async () => {
      closeModal()
      if (work?.study?.summary.basis_change !== diff) throw Error("选区已变化，请重新比较。")
      await selectEpoch(+button.dataset.changeEpoch)
    })
  }
}
function studyLabel(i) {
  const { timeline, summary } = work.study
  const v = timeline[i],
    kind = summary.kind
  const label =
    kind === "quality"
      ? "峰峰值"
      : kind === "spectrum"
        ? bandTitles[summary.band][0]
        : studyTitle[kind]
  return (
    "#" +
    i +
    "　" +
    stamp(i) +
    "\n" +
    label +
    " " +
    (v === null ? "—" : fmt(v, 2) + " " + studyUnit(kind)) +
    (work.staged ? "　" + work.labels[i] : "")
  )
}
function paintStudy(g, area, ink, shown) {
  const { w, h, first, last, left, end, x, count, wide } = area
  const { timeline, summary } = work.study
  const { kind } = summary
  const values = timeline.slice(first, last + 1)
  const ceiling = kind === "spectrum" ? 100 : Math.max(1, Math.max(...values))
  const step = Math.pow(10, Math.floor(Math.log10(ceiling)))
  const high = Math.ceil(ceiling / step) * step
  const y = (v) => h - 26 - ((h - 41) * v) / high
  for (const f of isEventStudy(kind) && high % 2 !== 0 ? [0, 1] : [0, 0.5, 1]) {
    const val = high * f
    line(g, left, y(val), end, y(val), ink("line"), 0.8)
    words(
      g,
      fmt(val, 1) + (f === 1 ? " " + studyUnit(kind) : ""),
      left - 9,
      y(val),
      ink("muted"),
      w < 500 ? 10 : 11,
      "right",
    )
  }
  const width = Math.max(1, Math.min(18, (wide / count) * 0.75))
  g.save()
  g.beginPath()
  g.rect(left - 1, 0, 1 + wide * shown, h)
  g.clip()
  let lastX, lastY
  for (let i = first; i <= last; i++) {
    const v = timeline[i],
      px = x(i + 0.5)
    if (v === null) {
      lastX = undefined
      continue
    }
    // A thin baseline distinguishes assessed zeroes from excluded intervals.
    if (isEventStudy(kind)) {
      g.globalAlpha = 0.45
      g.fillStyle = ink("blue")
      g.fillRect(x(i), y(0) - 1.3, Math.max(1, x(i + 1) - x(i)), 2.6)
      g.globalAlpha = 1
    }
    const tint = kind === "quality" && work.qc[i] ? ink("warn") : ink("blue")
    g.fillStyle = tint
    const top = y(v)
    if (kind === "spectrum") {
      g.globalAlpha = 0.11
      g.fillRect(x(i), top, x(i + 1) - x(i) + 0.3, y(0) - top)
      g.globalAlpha = 1
      if (lastX !== undefined) line(g, lastX, lastY, px, top, tint, 1.45)
      if (count < 160 || lastX === undefined) {
        g.beginPath()
        g.arc(px, top, count < 50 ? 2 : 1.15, 0, Math.PI * 2)
        g.fill()
      }
      lastX = px
      lastY = top
    } else if (v > 0) {
      g.globalAlpha = kind === "quality" && !work.qc[i] ? 0.66 : 0.91
      g.fillRect(px - width / 2, top, width, Math.max(1, y(0) - top))
    }
  }
  g.restore()
  if (shown < 1) return
  const px = x(work.focus + 0.5)
  if (px < left || px > end) return
  line(g, px, 5, px, h - 24, ink("blue"), 1.4)
  if (timeline[work.focus] === null) return
  g.beginPath()
  g.arc(px, y(timeline[work.focus]), 4.2, 0, Math.PI * 2)
  g.strokeStyle = ink("bg")
  g.lineWidth = 3
  g.stroke()
  g.fillStyle = ink("blue")
  g.fill()
}
function showStudyEvents(item) {
  if (!work.study || !item.events?.length) return
  const e = item.events[0]
  const button = document.createElement("button")
  button.type = "button"
  button.className = "link event-badge"
  const starts = item.id * 30
  const label = (v) => fmt(v - starts, 2) + " s"
  button.textContent = studyTitle[work.study.summary.kind] + " " + item.events.length + " 次"
  button.title = item.events.map((v) => label(v.start_s) + " – " + label(v.end_s)).join("\n")
  button.onclick = () =>
    $('[data-zoom="' + (1 + Math.floor((e.anchor_s - starts) / 10)) + '"]').click()
  $("#source").append(button)
}

function studyCsv(rows, headers) {
  const columns = rows.length ? Object.keys(rows[0]) : headers
  const cell = (v) => {
    if (v == null) return ""
    const text = String(v)
    return '"' + text.replaceAll('"', '""') + '"'
  }
  return new Blob(
    [
      "\ufeff" +
        [columns.join(","), ...rows.map((r) => columns.map((k) => cell(r[k])).join(","))].join(
          "\r\n",
        ) +
        "\r\n",
    ],
    { type: "text/csv;charset=utf-8" },
  )
}
function studyReport() {
  if (!current || current.id !== work.focus || !Raw || !Heat)
    throw Error("请等波形加载完成后再导出。")
  const { summary: s } = work.study,
    { kind, band, all: a, halves } = s,
    key = work.meta.sha.slice(0, 12)
  const isEvent = isEventStudy(kind)
  const title = (work.meta.example ? "合成示例 · " : "") + studyTitle[kind]
  const desc = [
    {
      none: "全期",
      yasa: "YASA 原判",
      reviewed: s.stage_source,
      device: work.inspection?.compare_with || "设备对照",
    }[s.basis],
    s.stage === "all" ? "" : s.stage,
    s.clean ? "排除质量提示" : "",
    band ? bandTitles[band][0] + " " + bandTitles[band][1] + " Hz" : "",
  ]
    .filter(Boolean)
    .join("　·　")
  function table(header, rows) {
    const line = (items, tag) =>
      "<tr>" + items.map((k) => `<${tag}>${esc(k)}</${tag}>`).join("") + "</tr>"
    return `<table><thead>${line(header, "th")}</thead><tbody>${rows.map((r) => line(r, "td")).join("")}</tbody></table>`
  }
  const groups = [a, ...halves]
  const col =
    kind === "quality"
      ? ["平坦", "突变", "疑似削顶"]
      : isEvent
        ? ["候选数", "次/分"]
        : ["相对功率", "绝对功率 µV²"]
  const values = (g) =>
    kind === "quality"
      ? [g.counts.flat, g.counts.jump, g.counts.clip_suspect]
      : !g.epochs
        ? ["—", "—"]
        : isEvent
          ? [g.count, fmt(g.per_min, 3)]
          : [numberPct(g.mean_relative[band]), fmt(g.mean_uv2[band], 3)]
  const rangeRows = groups.map((g, i) => [
    ["选区", "前半", "后半"][i],
    stamp(g.first) + " – " + stamp(g.last + 1),
    g.minutes,
    g.excluded,
    g.missing_labels,
    ...values(g),
  ])
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src data:;style-src 'unsafe-inline';base-uri 'none'">
  <meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · ${key}</title>
  <style>*{box-sizing:border-box}body{margin:0 auto;padding:4vw;max-width:1050px;font:14px/1.55 system-ui,"PingFang SC",sans-serif;color:#23344a;font-variant-numeric:tabular-nums}small,p{color:#53677b}header{border-bottom:1px solid #b8c5d5;display:flex;justify-content:space-between;padding-bottom:8px}h1{font-size:24px;margin:18px 0 0}h2{font-size:16px;margin:18px 0 8px}img{display:block;width:100%;height:auto}div{overflow:auto}table{border-collapse:collapse;width:100%;text-align:right;font-size:13px;white-space:nowrap}th,td{padding:7px;border-bottom:1px solid #dce3ed}th:first-child,td:first-child{text-align:left}th{background:#f4f7fb;font-weight:500}p{margin:5px 0 10px}section{break-inside:avoid}@page{size:A4;margin:13mm}@media print{body{padding:0}table{font-size:11px}div{overflow:visible}}</style></head><body>
  <header><b>睡眠脑电</b><small>${key}　·　${work.meta.rate} Hz　→　100 Hz</small></header>
  <h1>${esc(title)}</h1><p>${esc(desc)}　·　#${a.first} – #${a.last}</p>
  ${reportGraph(drawTimeline, 197, studyTitle[kind])}
  <div>${table(["范围", "起止时间", "纳入分钟", "排除段", "缺标签段", ...col], rangeRows)}</div>
  ${
    s.basis_change
      ? `<h2>${esc(s.basis_change.from.source)} → ${esc(s.basis_change.to.source)}</h2>
    <p>${esc(comparisonLine(s.basis_change))}　·　换入 ${s.basis_change.entered.count} 段　·　换出 ${s.basis_change.left.count} 段</p>
    <p>${esc(s.basis_change.explanation)}</p>`
      : ""
  }
  ${
    band && a.epochs
      ? `<div>${table(
          ["频带", "Hz", "相对功率", "绝对功率 µV²"],
          Object.entries(bandTitles).map(([k, [symbol, hz]]) => [
            symbol,
            hz,
            numberPct(a.mean_relative[k]),
            fmt(a.mean_uv2[k], 3),
          ]),
        )}</div>`
      : ""
  }
  <section><h2>#${current.id}　${stamp(current.id)} – ${stamp(current.id + 1)}</h2>
  <p>${esc(studyLabel(current.id).split("\n")[1])}　·　峰峰值 ${fmt(current.features.ptp_uv, 2)} µV</p>
  ${reportGraph((c) => markedWave(c, 0, 2), 172, "脑电波形")}
  ${reportGraph((c) => drawHeat(c, 0, 0, 2), 125, "相对时频图")}
  ${current.events?.length ? `<p>候选起止（秒，相对记录起点）　${current.events.map((e) => fmt(e.start_s, 2) + " – " + fmt(e.end_s, 2)).join("　")}</p>` : ""}</section>
  <p>${esc(s.notes)} 仅供研究。</p></body></html>`
  return new Blob([html], { type: "text/html;charset=utf-8" })
}
function studyExportMenu(item) {
  const { kind, all: a } = work.study.summary,
    version = work.version,
    instance = work.instance
  const name = studyTitle[kind]
  modal(
    "导出" + name,
    item("html", "图文报告 · HTML", "当前选区、前后半比较与所选波形") +
      item("csv", "逐段数据 · CSV", `#${a.first} – #${a.last}，含纳入标记与质量提示`) +
      (isEventStudy(kind) ? item("events", "候选事件 · CSV", "起止时间与定位点，单位为秒") : "") +
      item("json", "分析数据 · JSON", "汇总、各段指标与候选事件"),
  )
  for (const el of all("[data-file]"))
    el.onclick = run(async () => {
      const k = el.dataset.file
      const stable = () => {
        if (work?.instance !== instance || work?.version !== version || !work.study)
          throw Error("选区已变化，请重新导出。")
      }
      stable()
      const data = k === "html" ? null : await api("export/measurements")
      stable()
      if (
        data &&
        (data.sha256 !== work.meta.sha ||
          JSON.stringify(data.summary) !== JSON.stringify(work.study.summary))
      )
        throw Error("结果已变化，请重新导出。")
      const blob =
        k === "html"
          ? studyReport()
          : k === "csv"
            ? studyCsv(data.rows)
            : k === "events"
              ? studyCsv(data.events, ["epoch", "start_s", "anchor_s", "end_s"])
              : new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
      save(
        blob,
        `${name}-${work.meta.sha.slice(0, 8)}-${a.first}-${a.last}${k === "events" ? "-events.csv" : "." + k}`,
      )
      closeModal()
    })
}

"use strict"
const icons = {
  signal: "M1 13h4l3-9 5 16 3-12 2.5 5H23",
  plus: "M5 12h14M12 5v14",
  help: "M9 9a3 3 0 1 1 4.4 2.7c-1 .6-1.4 1.2-1.4 2.3M12 17h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  download: "M12 3v12m-4-4 4 4 4-4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4",
  upload: "M12 16V3M7 8l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4",
  panel: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M15 4v16",
  close: "M6 6l12 12M18 6 6 18",
  file: "M6 3h8l5 5v13H5V3h1M14 3v6h5M8 13h7M8 17h5",
  "arrow-right": "M3 12h17m-7-7 7 7-7 7",
  "chev-right": "M9 5l7 7-7 7",
  "chev-left": "M15 5l-7 7 7 7",
  up: "M12 20V4m-6 6 6-6 6 6",
  down: "M6 9l6 6 6-6",
  shield: "M12 2C9 4 6 5 4 5v7c0 5 4 8 8 10 4-2 8-5 8-10V5c-2 0-5-1-8-3ZM9 12l2 2 4-5",
  filter: "M4 6h16M7 12h10M10 18h4",
  zoom: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6M7 10h6M10 7v6",
  external: "M7 17 19 5M8 5h11v11",
  stop: "M6 6h12v12H6z",
  check: "M4 12l5 5L20 6",
  info: "M12 11v6M12 7h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
}
function icon(name) {
  const native = typeof dshSkin === "object" && dshSkin.icon(name)
  if (native) return native
  if (!Object.hasOwn(icons, name))
    name = { new: "plus", suggest: "file", expand: "zoom", attach: "file" }[name] || "info"
  return `<i data-icon="${name}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg></i>`
}
for (const i of all("[data-icon]")) {
  if (i.tagName === "I") i.outerHTML = icon(i.dataset.icon)
  else i.innerHTML = icon(i.dataset.icon)
}
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (k) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[k],
  )
const show = (s, yes) => ($(s).hidden = !yes)
const text = (s, t) => ($(s).textContent = t)
const portable = true
const primarySample = "synthetic"
const sampleNames = { synthetic: "合成示例 · 对照复核", signal: "合成示例 · 信号质控" }
const exampleFiles = { synthetic: "synthetic.npz", signal: "signal.csv" }
const taskDemo =
  "对这份 60 分钟的合成脑电做睡眠分期，汇总各期时长。找出与模拟对照分歧最大的 5 段，打开第一段并解释复核依据。"
const taskPublic =
  "请对这份合成脑电做分期，汇总各期时长。找出有质量提示的片段，打开急跳最明显的一段，说明它发生的时间。"
const taskGeneric = "请绘制睡眠分期图并列出各期时长。找出模型把握最低的 5 段，打开第一段解释依据。"
const localHint = "仅在 dsh 主机上计算，不调用对话模型。"
const chatNotice =
  "问题和分期摘要会发给 dsh 配置的模型。附图会加入 dsh 草稿，发送后可能在后续轮次再次使用。"
const dataHelp = `<h3>数据与模型</h3><p>工作台直接上传的文件由 dsh 主机在内存中处理。释放记录、重启或闲置 2 小时后清除分析数据。为防止旧对话串入新记录，主机保留会话编号的摘要。</p>
<p>仅计算无需模型。交给 dsh 后，模型会接收问题和工具返回的分析摘要。附图需要支持视觉的模型。模型费用由自己的服务商收取。dsh 可保留历史和附件，图片加入草稿时即可上传至主机。标准会话还能调用其他工具，文件名和路径可能发给模型。释放分析不会删除这些历史。</p>`
const comparisonHelp = "有对照时可切换到双轨查看分歧。没有对照时可按低置信度或质量提示筛选。"
const formatHelp = "device 可用 W、N1、N2、N3、R 或 REM。缺失对照标为 BAD。"
const reportMethod =
  "默认自动方案为冻结的深度模型（不依赖设备增益），YASA 移植版作原判对照。使用 EEG 与可用的同步眼电、颏肌电，实际方案逐段列在 CSV 中。设备标签或示例的模拟标签只作参照。"
const billing = () => modal("数据与模型", dataHelp)


const modeName = {
  disagreement: "分期分歧",
  uncertainty: "低置信度",
  quality: "质量提示",
  transition: "分期转换",
  all: "按时间",
}
const labels = { keep: "保留", defer: "暂缓", change: "改判" }
const qcWords = { jump: "急跳", flat: "平坦", clip_suspect: "疑似削顶", missing: "缺失" }
const onlineHint = $("#privacy-text").textContent
let work = null,
  current = null,
  sid = null,
  attachment = null,
  detailKey = 0,
  responseTimer = 0
let loading = false,
  running = false,
  waitingAck = false,
  localMode = false,
  lastStatus = {},
  lastLines = []
let tab = "prob",
  draft = "",
  noticeTimer = 0,
  serial = 0,
  extraError = "",
  pendingSync = null,
  generation = 0
const calls = new Map(),
  cached = new Map()
const narrow = () => matchMedia("(max-width:815px)").matches
function toast(msg) {
  clearTimeout(noticeTimer)
  text("#toast", msg)
  show("#toast", true)
  noticeTimer = setTimeout(() => show("#toast", false), 3400)
}
function error(err) {
  const msg = err?.message || "请求失败，请检查服务器连接。"
  if (!$("#intro").hidden) {
    text("#issue", msg)
    show("#issue", true)
  } else toast(msg)
}
const run =
  (fn) =>
  async (...args) => {
    try {
      await fn(...args)
    } catch (e) {
      error(e)
    }
  }
function host(op, body = {}) {
  return new Promise((resolve, reject) => {
    const requestId = ++serial
    const timer = setTimeout(() => {
      calls.delete(requestId)
      reject(Error("没有收到 dsh 回复，请检查连接并刷新工作台。"))
    }, 18000)
    calls.set(requestId, (m) => {
      clearTimeout(timer)
      if (m.error) reject(Error(m.error))
      else resolve(m)
    })
    window.parent.postMessage({ tag: "sleep-ui", op, requestId, sid, ...body }, location.origin)
  })
}
window.addEventListener("message", (e) => {
  if (e.source !== parent || e.origin !== location.origin || e.data?.tag !== "sleep-host") return
  const m = e.data
  if (m.op === "reply") {
    const fn = calls.get(m.requestId)
    calls.delete(m.requestId)
    fn?.(m)
  } else if (m.op === "theme") {
    document.documentElement.classList.toggle("dark", m.dark)
    if (portable) {
      dshSkin.sync()
      paintAmplitudes()
    }
    plotPreviews()
    drawTimeline()
    plotTrace()
  } else if (portable && m.op === "progress" && m.sid === sid) {
    previewStage(m.progress)
  } else if (m.op === "view") {
    cached.set(m.sid, m)
    if (m.sid === sid) receive(m)
  }
})
async function api(op, args = {}, type = "json", session = sid) {
  const headers = { "x-sleep-client": "workbench", "x-sleep-session": session || "" }
  const file = args instanceof File
  if (portable && !file && work?.instance && session === sid)
    args = { ...args, instance: work.instance }
  headers["content-type"] = file ? "application/octet-stream" : "application/json"
  if (file) headers["x-sleep-size"] = String(args.size)
  let res
  try {
    res = await fetch("/sleep/api/" + op, {
      method: "POST",
      body: file ? args : JSON.stringify(args),
      headers,
      cache: "no-store",
    })
  } catch {
    throw Error("工作台连接中断，请检查 dsh 服务后重试。")
  }
  if (!res.ok) {
    const obj = await res.json().catch(() => ({}))
    throw Error(
      obj.error ||
        (res.status === 401
          ? "dsh 登录已过期，请重新打开工作台。"
          : "服务器未接受请求，请检查文件和连接。"),
    )
  }
  return type === "text" ? res.text() : res.json()
}
function busy(status, label) {
  loading = status
  for (const el of all("#create button,.example button,#create select,#create input"))
    el.disabled = status
  if (portable) dshSkin.inputs()
  text(
    "#start span",
    status ? label : portable ? "交给 dsh" : $("#local-only").checked ? "计算分期" : "开始分析",
  )
}
function chosen(info, name) {
  attachment = info
  show("#drop", !info)
  show("#attachment", !!info)
  if (portable) dshSkin.inputs()
  if (!info) return
  text("#filename", name)
  text(
    "#filesize",
    `${info.format.toUpperCase()} · ${(info.size / 1048576).toFixed(2)} MiB` +
      (info.example ? " · " + sampleNames[info.example] : ""),
  )
  $("#channel").replaceChildren(
    ...info.channels.map((c, i) => new Option(`${c.name} · ${c.rate} Hz · ${c.unit}`, String(i))),
  )
  if (info.channels.length > 1) $("#channel").add(new Option("请选择 EEG 导联", "", true, true), 0)
  show("#channel-field", !!info.channels.length)
  if (portable)
    for (const role of ["eog", "emg"]) {
      const group = info.auxiliary?.[role] ?? []
      const control = $("#" + role)
      control.replaceChildren(
        new Option("不使用", "-1"),
        ...group.map((c, i) => new Option(`${c.name} · ${c.rate} Hz`, String(i))),
      )
      control.value = String(info.recommended?.[role] ?? -1)
      show("#" + role + "-field", !!group.length)
    }
  if (portable) {
    const leads = info.channels.map((c) => c.name.toUpperCase().replace(/^EEG\s+/, ""))
    const matching = ["C4-M1", "C3-M2", "F4-M1"].filter((k) => leads.includes(k))
    const suitable = matching.length >= 2 && matching.some((k) => k.startsWith("C"))
    const select = $("#profile")
    select.value = ""
    const hmc = select.querySelector('[value="hmc"]')
    hmc.disabled = hmc.hidden =
      matching.length !== 3 ||
      !info.channels.some((c) => c.rate === 256) ||
      !info.auxiliary?.eog?.some((c) => c.name === "EOG E1-M2") ||
      !info.auxiliary?.emg?.some((c) => c.name === "EMG chin")
    show("#profile-field", suitable)
    select.onchange = () => {
      if (select.value === "hmc") {
        $("#channel").value = String(leads.indexOf("C4-M1"))
        $("#eog").value = String(info.auxiliary.eog.findIndex((c) => c.name === "EOG E1-M2"))
        $("#emg").value = String(info.auxiliary.emg.findIndex((c) => c.name === "EMG chin"))
      } else if (select.value === "fusion" && !$("#channel").value) {
        $("#channel").value = String(info.recommended?.channel ?? 0)
      }
    }
  }
  show("#gain-field", !portable && info.example === primarySample)
  show("#rate-field", info.format === "csv" && !info.example)
  $("#rate").value = $("#rate-field").hidden ? "100" : ""
  $("#gain").value = String(info.gain)
}
async function upload(file) {
  if (loading || !file) return
  const sample = typeof file === "string"
  const ext = sample ? file : file.name.split(".").pop().toLowerCase()
  if (!sample && (!file.size || file.size > 256 * 1024 ** 2))
    throw Error("请上传非空文件，大小不超过 256 MiB。")
  if (!sample && !["csv", "npz", "edf"].includes(ext))
    throw Error("可上传 EDF、CSV、NPZ。可下载示例查看字段。")
  chosen(null)
  show("#issue", false)
  busy(true, sample ? "读取示例…" : "正在上传…")
  try {
    if (!sid) sid = (await host("new")).sid
    const info = await api("upload/" + ext, sample ? {} : file)
    chosen(info, sample ? exampleFiles[ext] : file.name)
    const q = $("#task")
    if (sample && ["", taskPublic, taskDemo].includes(q.value.trim()))
      q.value = ext === primarySample ? taskDemo : taskPublic
    if (!q.value.trim() && !$("#local-only").checked) q.focus()
  } finally {
    busy(false)
  }
}
function adjustLocal() {
  const yes = $("#local-only").checked
  $("#task").disabled = yes
  text("#privacy-text", yes ? localHint : onlineHint)
  $("#suggest").disabled = yes
  text("#start span", portable ? "交给 dsh" : yes ? "计算分期" : "开始分析")
}
function resetIntro(restoring = false) {
  if (sid) sessionStorage.removeItem("sleep.view." + sid)
  generation++
  ++detailKey
  clearTimeout(responseTimer)
  running = waitingAck = localMode = false
  cached.clear()
  work = current = sid = attachment = Raw = Heat = D = null
  lastStatus = {}
  lastLines = []
  draft = extraError = ""
  tab = "prob"
  zoom = 0
  $("#local-only").checked = false
  $("#task").value = ""
  resetChat()
  if (portable) dshSkin.showDetails(false)
  $("#chat-toggle").classList.remove("unread")
  for (const b of all("[data-zoom]")) b.setAttribute("aria-pressed", b.dataset.zoom === "0")
  chosen(null)
  busy(false)
  adjustLocal()
  show("#intro", !restoring)
  show("#boot", restoring)
  show("#issue", false)
  for (const sel of ["#workspace", "#new", "#open-export", "#chat-toggle"]) show(sel, false)
  text("#record-name", "")
  $("#board").scrollTop = 0
  $("#intro").scrollTop = 0
  requestAnimationFrame(plotPreviews)
}
async function start(onlyCompute = false) {
  if (loading) return
  const question = $("#task").value.trim()
  localMode = onlyCompute || $("#local-only").checked
  if (!question && !localMode) {
    $("#task").focus()
    throw Error(
      portable
        ? "请写下分析任务，或选择仅在主机计算的项目。"
        : "请先写下分析任务，或选择“仅在服务器计算”。",
    )
  }
  if (!attachment) throw Error("请先选择脑电文件，也可以使用下方示例。")
  if (!$("#channel-field").hidden && !$("#channel").value)
    throw Error("请选择用来分期的 EEG 导联。")
  if (!$("#rate-field").hidden && (!$("#rate").value || !$("#rate").checkValidity()))
    throw Error("请输入 64 到 1024 Hz 的整数采样率。")
  show("#issue", false)
  busy(true, "校验记录…")
  try {
    work = await api("prepare", {
      rate: +$("#rate").value,
      channel: +$("#channel").value,
      ...(portable
        ? {
            eog: +$("#eog").value,
            emg: +$("#emg").value,
            profile: $("#profile").value || undefined,
          }
        : {}),
      gain: +$("#gain").value,
      offline: localMode,
    })
    enter(work)
    if (localMode) {
      const task = portable ? $("#local-task").value : "stage"
      if (task === "stage") await compute()
      else await switchStudy(task)
    } else await ask(question, false)
  } finally {
    busy(false)
  }
}
// The parent renders dsh's conversation in the space reserved by #chat.
// Only chart state crosses this boundary. User drafts stay in the host.
// The early view consumes only per-epoch summaries and completed labels. The regular
// state request remains the single source for metrics, review and export.
// Buffer a short burst of completed labels for display. The actual curve is
// clipped, never interpolated. Axis ticks, data coordinates and printed canvases
// are independent of animation progress.
const lessMotion = matchMedia("(prefers-reduced-motion: reduce)")
let sweep = null,
  firstSignal = false
function startLine() {
  if (lessMotion.matches || document.hidden) return
  const token = col("slide")
  const duration = parseFloat(token) * (token.endsWith("ms") ? 1 : 1000)
  if (!(duration > 0)) return
  const start = performance.now()
  const line = { fraction: 0, raf: 0 }
  sweep = line
  function paint(t) {
    if (line !== sweep) return
    const x = Math.min(1, Math.max(0, (t - start) / (duration * 1.5)))
    line.fraction = 1 - (1 - x) ** 2
    if (x >= 1) sweep = null
    else line.raf = requestAnimationFrame(paint)
    drawTimeline()
  }
  line.raf = requestAnimationFrame(paint)
}
function signalReady() {
  if (firstSignal && !lessMotion.matches && !document.hidden) $("#analysis").dataset.draw = "signal"
  firstSignal = false
}
function finishDraw() {
  firstSignal = false
  delete $("#analysis").dataset.draw
  if (!sweep) return
  cancelAnimationFrame(sweep.raf)
  sweep = null
  drawTimeline()
}

// During the whole-record calculation, plot one measured peak-to-peak
// value per epoch. This shares the time axis with the hypnogram. A selected
// epoch replaces this overview with its actual 100 Hz trace.
let overview = null
function paintAmplitudes() {
  const c = $("#amplitudes")
  if (!overview?.peaks?.length || !c?.clientWidth) return
  const plot = context(c)
  if (!plot) return
  const { g, w, h } = plot
  const { left, end, x } = timelineArea()
  const { limit, unit, divisor } = amplitudeScale(overview.peakMax)
  const top = 12,
    bottom = h - 25,
    height = bottom - top
  g.fillStyle = col("bg")
  g.fillRect(0, 0, w, h)
  for (const fraction of [0, 0.5, 1]) {
    const y = bottom - fraction * height
    line(g, left, y, end, y, col("line"), 0.75)
    words(
      g,
      fmt((limit * fraction) / divisor, 2) + (fraction === 1 ? " " + unit : ""),
      left - 12,
      y,
      col("muted"),
      11,
      "right",
    )
  }
  const width = Math.max(1, (x(1) - x(0)) * 0.74)
  g.fillStyle = col("blue")
  g.globalAlpha = 0.68
  const values = overview.peaks
  for (let i = 0; i < values.length; i++) {
    const bar = (height * values[i]) / limit
    g.fillRect(x(i + 0.5) - width / 2, bottom - bar, width, bar)
  }
  g.globalAlpha = 1
  words(g, "00:00", left, h - 9, col("muted"), 11, "center")
  words(g, stamp(overview.total).replace(/:00$/, ""), end, h - 9, col("muted"), 11, "right")
}

let incoming = null
function previewStage(stage) {
  if (
    !stage ||
    work ||
    !sid ||
    !Number.isInteger(stage.total) ||
    stage.total < 1 ||
    stage.total > 2880 ||
    !Array.isArray(stage.labels) ||
    !Array.isArray(stage.peaks) ||
    stage.labels.length > stage.total ||
    stage.peaks.length > stage.total
  )
    return
  if (stage.labels.length && !incoming?.labels.length) startLine()
  if (!incoming) {
    incoming = stage
    show("#boot", false)
    show("#workspace", true)
    show("#waiting", false)
    show("#analysis", true)
    $("#analysis").setAttribute("aria-busy", "true")
    $("#analysis").inert = true
    text("#record-name", sampleNames[stage.example] || "导入记录 · " + stage.format.toUpperCase())
    text("#overview", "睡眠分期图")
    $("#duration").innerHTML = hypOrder
      .map(
        (k) => `<button disabled style="--level:${stageY(k)}"><b>${k}</b><span>–</span></button>`,
      )
      .join("")
    foldChat(narrow())
    show("#chat-toggle", true)
  }
  if (stage.labels.length < incoming.labels.length) return
  incoming = stage
  if (stage.peaks?.length && stage.peakMax > 0) {
    overview = stage
    show("#amplitude-preview", true)
    paintAmplitudes()
  }
  const total = stage.total,
    done = stage.labels.length
  $("#analysis").dataset.predicted = String(done)
  text(
    "#overview-stats",
    `${done || stage.scanned === total ? "分期" : "提取特征"}　${done || stage.scanned === total ? done : stage.scanned} / ${total}`,
  )
  drawTimeline()
}
function finishPreview() {
  incoming = null
  $("#analysis").inert = false
  $("#analysis").removeAttribute("aria-busy")
  delete $("#analysis").dataset.predicted
  delete $("#analysis").dataset.awaitingFocus
}
function landing() {
  resetChat()
  show("#workspace", false)
  parent.postMessage({ tag: "sleep-ui", op: "landing", sid }, location.origin)
}

let lastSurface = ""
function resetChat() {
  finishPreview()
  finishDraw()
  overview = null
  show("#amplitude-preview", false)
  lastSurface = ""
}
function reportSurface() {
  if ((!work && !incoming) || !sid) return
  const box = $("#chat")
  const state = {
    tag: "sleep-ui",
    op: "surface",
    sid,
    top: $("#workspace").getBoundingClientRect().top,
    width: box.offsetWidth,
    offline: localMode,
    visible: !localMode && !$("#workspace").classList.contains("fold"),
    blocked: $("#modal").open,
    focus: work?.focus ?? -1,
    epochs:
      (work?.staged || work?.study) && !$("#analysis").hasAttribute("data-awaiting-focus")
        ? work.meta.epochs
        : 0,
    reduce: matchMedia("(prefers-reduced-motion:reduce)").matches,
  }
  const key = JSON.stringify(state)
  if (key === lastSurface) return
  lastSurface = key
  window.parent.postMessage(state, location.origin)
}
function foldChat(fold) {
  fold = !!fold || localMode
  $("#workspace").classList.toggle("fold", fold)
  // Narrow layouts overlay the chart. Keep tab order in the visible pane.
  $("#board").inert = narrow() && !fold
  const button = $("#chat-toggle")
  if (!fold) button.classList.remove("unread")
  button.setAttribute("aria-expanded", String(!fold))
  button.setAttribute("aria-label", localMode ? "开启 dsh 对话" : fold ? "打开对话" : "收起对话")
  reportSurface()
}
async function ask(text) {
  if (!text.trim() || localMode) return
  setRunning(true)
  try {
    await host("ask", { text: text.trim() })
  } catch (e) {
    setRunning(false)
    throw e
  }
}
function receive(event) {
  if (!work) {
    if (event.task && !$("#task").value && !$("#intro").hidden) {
      $("#task").value = event.task
      dshSkin.inputs()
    }
    return
  }
  if (localMode) return
  const ended = running && !event.running
  setRunning(event.running)
  if (ended && $("#workspace").classList.contains("fold")) $("#chat-toggle").classList.add("unread")
  if (ended || event.updated)
    sync()
      .then(() => {
        // A summary-only reply may end without changing the analysis revision.
        if (work && !running && $("#analysis").hasAttribute("data-awaiting-focus")) render(work)
      })
      .catch(error)
}
function renderChat() {
  reportSurface()
}
function bindChat() {
  // Any deliberate interaction wins over the first-draw animation.
  for (const name of ["pointerdown", "keydown", "wheel"])
    document.addEventListener(name, finishDraw, { passive: true })
  lessMotion.addEventListener("change", finishDraw)
  document.addEventListener("visibilitychange", finishDraw)
  $("#heat").addEventListener("animationend", (e) => {
    if (e.animationName === "plot-sweep") delete $("#analysis").dataset.draw
  })
  $("#back").onclick = () =>
    parent.postMessage({ tag: "sleep-ui", op: "back", sid }, location.origin)
  const changes = new ResizeObserver(reportSurface)
  changes.observe($("#chat"))
  changes.observe($("#workspace"))
  new MutationObserver(reportSurface).observe($("#modal"), {
    attributes: true,
    attributeFilter: ["open"],
  })
  matchMedia("(prefers-reduced-motion:reduce)").addEventListener("change", reportSurface)
  $("#chat-toggle").onclick = () => {
    if (!localMode) return foldChat(!$("#workspace").classList.contains("fold"))
    modal(
      "开启 dsh 对话",
      `<p>${chatNotice}</p><div class="line"><button class="solid" id="allow">开启对话</button></div>`,
    )
    $("#allow").onclick = run(async () => {
      await api("consent", { enable_chat: true })
      localMode = false
      closeModal()
      foldChat(false)
    })
  }
  window.addEventListener(
    "message",
    run(async (e) => {
      const msg = e.data
      if (
        e.source !== parent ||
        e.origin !== location.origin ||
        msg?.tag !== "sleep-host" ||
        msg.op !== "action" ||
        msg.sid !== sid ||
        !work ||
        localMode
      )
        return
      if (msg.action === "policy") return billing()
      if (!work.staged && !work.study) return
      if (msg.action === "jump") return selectEpoch(msg.epoch)
      if (msg.action === "export") return exportMenu()
      if (msg.action === "mention") return host("mention", { epoch: work.focus })
      if (msg.action === "plot") {
        const epoch = work.focus,
          active = sid,
          token = generation
        const plot = await traceAttachment(epoch)
        if (active !== sid || generation !== token) return
        await api("consent", { image: true, epoch })
        if (active === sid && generation === token && epoch === work?.focus)
          await host("attach", { plot, epoch })
      }
    }),
  )
}


function rememberView() {
  if (!sid) return
  sessionStorage.setItem(
    "sleep.view." + sid,
    JSON.stringify({
      lane: $("#lane").value,
      tab,
      zoom,
      ...(portable ? dshSkin.detailState() : {}),
    }),
  )
}
function enter(data) {
  show("#intro", false)
  show("#workspace", true)
  show("#boot", false)
  show("#new", true)
  show("#chat-toggle", true)
  const m = data.meta
  text("#record-name", sampleNames[m.example] || "导入记录 · " + m.format.toUpperCase())
  let prior = {}
  try {
    prior = JSON.parse(sessionStorage.getItem("sleep.view." + sid) || "{}") || {}
  } catch {}
  $("#lane").value = ["yasa", "both", "other", "final"].includes(prior.lane) ? prior.lane : "yasa"
  tab = ["prob", "band", "context"].includes(prior.tab) ? prior.tab : "prob"
  zoom = [0, 1, 2, 3].includes(prior.zoom) ? prior.zoom : 0
  for (const b of all("[data-zoom]")) b.setAttribute("aria-pressed", +b.dataset.zoom === zoom)
  if (portable) dshSkin.restoreDetails(prior, data.instance)
  foldChat(narrow() && !!(data.staged || data.study))
  render(data)
  if (cached.has(sid)) receive(cached.get(sid))
  renderChat()
}
async function compute() {
  if (running || (loading && work?.staged)) return
  const token = generation
  setRunning(true)
  text("#waiting-title", "正在计算分期")
  try {
    const result = await api("compute")
    if (token === generation) {
      render(result)
      if (narrow() || (localMode && !portable)) foldChat(true)
    }
  } finally {
    setRunning(false)
  }
}
function setRunning(value) {
  running = value
  $("#new").disabled = value
  if (!portable) composerState(value)
  if (!work) return
  show("#spinner", value)
  if (!work.staged) show("#compute", !value)
  if (!value) clearTimeout(responseTimer)
  else if (!responseTimer) responseTimer = setTimeout(poll, 300)
  if (!value) responseTimer = 0
}
async function poll() {
  if (!running || !sid) return
  try {
    await sync()
  } catch (e) {
    error(e)
  }
  if (running) responseTimer = setTimeout(poll, 680)
}
async function sync() {
  const active = sid
  if (!work || !active) return
  if (pendingSync?.id === active) return pendingSync.promise
  const runSync = async () => {
    const status = await api("status")
    if (!work || active !== sid) return
    if (status.expired) {
      expired()
      return
    }
    lastStatus = status
    if (status.ready && work.version < status.version && !status.busy) {
      const next = await api("state")
      if (work && active === sid && work.version < next.version) render(next)
    }
    if (!work) return
    if (!work.staged && !work.study) waiting()
    if (!running || lastStatus.error) renderChat()
    if (!portable) text("#cost", status.calls ? `本次 ¥${status.cny.toFixed(3)}` : "查看费用")
  }
  const promise = runSync()
  pendingSync = { id: active, promise }
  try {
    await promise
  } finally {
    if (pendingSync?.promise === promise) pendingSync = null
  }
}
function expired() {
  host("reset").catch(() => {})
  resetIntro()
  text("#issue", "文件已释放，历史对话仍可在 dsh 中查看。请重新选择文件。")
  show("#issue", true)
}
function waiting() {
  const f = work.meta
  text(
    "#waiting-title",
    lastStatus.busy ||
      (localMode && running
        ? "正在计算睡眠分期"
        : running
          ? "dsh 正在分析任务"
          : work.inspection
            ? "质量检查完成"
            : "记录已就绪"),
  )
  text("#waiting-data", `${f.lead}　·　${f.rate} Hz　·　${elapsed(f.epochs)}　·　${f.epochs} 段`)
  const rows = ["已读取 " + f.format.toUpperCase() + " 记录"]
  if (f.rate !== 100) rows.push("已将采样率从 " + f.rate + " Hz 转为 100 Hz")
  if (f.trim_s) rows.push("已舍弃末尾不足一段的 " + f.trim_s + " 秒")
  if (work.inspection) rows.push(`质量筛查标记 ${work.inspection.flagged} 段`)
  $("#progress").innerHTML = rows.map((v) => `<li>${icon("check")}${esc(v)}</li>`).join("")
  show("#compute", !running)
  show("#spinner", running)
}
function render(data) {
  const first = !(work?.staged || work?.study)
  const ready = !!(data.staged || data.study)
  const changedPlot =
    work?.study?.summary.kind !== data.study?.summary.kind ||
    work?.study?.summary.band !== data.study?.summary.band ||
    work?.staged !== data.staged ||
    work?.study?.summary.stage !== data.study?.summary.stage ||
    work?.study?.summary.clean !== data.study?.summary.clean ||
    work?.study?.summary.basis !== data.study?.summary.basis
  if (work?.version > data.version) return
  if (portable && (first || changedPlot) && ready) {
    const revealed = incoming?.labels.length
    finishPreview()
    if (!revealed) startLine()
    firstSignal = true
  }
  if (changedPlot) current = null
  if (portable && data.staged && (!work?.staged || work.instance !== data.instance)) {
    $("#lane").value = data.selected_model ? "final" : "yasa"
  }
  if (portable)
    $("#lane").querySelector('[value="final"]').textContent = data.selected_model
      ? data.summary?.changed
        ? "最终分期"
        : data.selected_model + " · 当前"
      : "复核后"
  work = data
  show("#waiting", !ready)
  show("#analysis", ready)
  // The default review queue is a fallback. While dsh is still choosing
  // a target, let the user inspect the timeline without flashing its first row.
  const waitingForFocus =
    portable && work.action === "sleep_import" && cached.get(sid)?.running && !localMode
  if (portable) {
    $("#analysis").toggleAttribute("data-awaiting-focus", !!waitingForFocus)
    if (!waitingForFocus) {
      overview = null
      show("#amplitude-preview", false)
    }
  }
  show("#open-export", ready && !waitingForFocus)
  if (!ready) {
    waiting()
    return
  }
  if (first && narrow()) foldChat(true)
  const w = work,
    s = w.current,
    q = w.queue,
    i = w.focus
  if (portable) updateStudyHeader()
  const comparator = w.summary?.compare_with
  if (w.staged && !w.study && portable && tab === "band" && !current && first) tab = "prob"
  if (w.study) renderStudy()
  else {
    for (const option of all('#lane [value="other"],#lane [value="both"]')) {
      option.hidden = option.disabled = !comparator
    }
    if (!comparator && ["other", "both"].includes($("#lane").value)) $("#lane").value = "yasa"
    const lane = $("#lane").value
    $("#lane").querySelector('[value="other"]').textContent = comparator || "对照"
    const whole = w.view[0] === 0 && w.view[1] === w.meta.epochs - 1
    text("#overview", whole ? "睡眠分期图" : "选区分期")
    show("#full", !whole)
    text(
      "#span-label",
      whole ? "放大选区" : stamp(s.first).slice(0, 5) + " – " + stamp(s.last + 1).slice(0, 5),
    )
    const [trackName, labels] = laneData()[0]
    const summary = labels.slice(s.first, s.last + 1)
    const basis = lane === "both" ? esc(trackName) + " · " : ""
    const valid = summary.filter((k) => k !== "BAD"),
      asleep = valid.filter((k) => k !== "W").length
    $("#overview-stats").innerHTML =
      `<span>记录<b>${fmt(s.total_min)} 分</b></span><span>${basis}睡眠<b>${fmt(asleep / 2)} 分</b></span>${portable && s.yasa.unscored_min ? `<span title="缺失或连续有效信号不足">未分期<b>${fmt(s.yasa.unscored_min)} 分</b></span>` : comparator ? `<button data-mode="disagreement" title="YASA 与${s.compare_with}。缺少有效对照 ${s.missing_other} 段">${w.selected_model && w.summary.changed ? "自动分歧" : "分歧"}<b>${s.disagreements} / ${s.comparable}</b></button>` : `<button data-mode="transition" title="筛选分期转换片段">分期转换<b>${s.transitions} 次</b></button>`}<button data-mode="quality" title="查看质量提示">质量提示<b>${s.qc}</b></button>`
    $("#timeline").classList.toggle("two", lane === "both")
    $("#duration").innerHTML = hypOrder
      .map((k) => {
        const n = summary.filter((x) => x === k).length
        return `<button data-stage="${k}" style="--tint:${stageColor[k]}" title="${stageName[k]} · ${n} 段 · ${numberPct(n / summary.length)}，定位首段" ${n ? "" : "disabled"}><i></i><b>${k}</b><span>${fmt(n / 2)} 分</span></button>`
      })
      .join("")
    text(
      "#filter-label",
      q ? modeName[q.mode] + (q.stage === "all" ? "" : " · " + q.stage) : "复核清单",
    )
    const otherRange = q && (q.first !== s.first || q.last !== s.last)
    const scopeLabel = !otherRange
      ? ""
      : q.first === 0 && q.last === w.meta.epochs - 1
        ? "全程 · "
        : `#${q.first}–${q.last} · `
    text(
      "#pick-count",
      q
        ? `${scopeLabel}${q.gap_minutes ? "≥ " + q.gap_minutes + " 分钟 · " : ""}${q.ids.length} / ${q.available}`
        : "",
    )
    $("#pick-count").title = q
      ? `清单 #${q.first} 到 #${q.last} · 已选段数 / 间隔筛选前的候选段数`
      : ""
    $("#picks").innerHTML = q
      ? q.ids.length
        ? q.ids
            .map(
              (v) =>
                `<button data-jump="${v}" title="${stamp(v)} · YASA ${w.labels[v]}${comparisonText(w.summary.compare_with, w.other[v])}" class="${v === i ? "current" : ""}">#${v}${w.decisions[v] ? icon(w.decisions[v].action === "defer" ? "info" : "check") : ""}</button>`,
            )
            .join("")
        : '<span class="muted">该范围没有符合条件的片段</span>'
      : '<span class="muted">选择筛选条件，或在对话中指定</span>'
  }
  const item = $("#picks .current")
  if (item) {
    const picks = $("#picks")
    picks.scrollLeft =
      item.offsetLeft - picks.offsetLeft - (picks.clientWidth - item.offsetWidth) / 2
  }
  $("#epoch").value = i
  $("#prev").disabled = i === 0
  $("#next").disabled = i === w.meta.epochs - 1
  text("#focus-time", stamp(i) + " – " + stamp(i + 1))
  text(
    "#lead",
    (portable && w.meta.example ? "EEG" : w.meta.lead) +
      "　" +
      w.meta.hz +
      " Hz" +
      (portable && w.staged && !w.study && current?.id === i && current?.model?.includes("-")
        ? "　+ " + current.model.split("-").slice(1).join(" · ").toUpperCase()
        : ""),
  )
  const d = w.decisions[i]
  text("#verdict", d ? labels[d.action] + (d.stage ? "为 " + d.stage : "") : "人工复核")
  text("#keep", "保留 " + (w.automatic?.[i] ?? w.labels?.[i] ?? ""))
  show("#undo", !!d)
  for (const el of all(".decision .outline")) el.classList.toggle("active", d?.action === el.id)
  show("#next-pick", !!(w.study?.ids ?? q?.ids)?.length)
  if (!w.study)
    text(
      "#basis",
      `YASA ×${w.meta.gain} ${comparator ? "· " + (comparator === "模拟对照" ? comparator : "对照 " + comparator) + " " : ""}· 已操作 ${w.summary.reviewed} 段 · 改判 ${w.summary.changed} 段${w.summary.pending ? " · 暂缓 " + w.summary.pending + " 段" : ""}`,
    )
  if (portable) dshSkin.annotate()
  drawTimeline()
  if (waitingForFocus) {
    renderChat()
    return
  }
  if (!current || current.id !== i) {
    if (!portable) $("#attach").checked = false
    loadDetails(i).catch(error)
  } else displayBars()
  renderChat()
}
async function loadDetails(i) {
  const k = ++detailKey
  current = null
  $("#traces").classList.add("loading")
  text("#source", "载入波形…")
  text("#bars", "")
  text("#vs", "")
  try {
    const item = await api("detail", { epoch: i })
    const payload = await loadTrace(item.display)
    if (k !== detailKey || work.focus !== i) return
    current = item
    showTrace(item.display, payload)
    if (portable && item.model?.includes("-") && !work.study)
      text(
        "#lead",
        work.meta.lead +
          "　" +
          work.meta.hz +
          " Hz　+ " +
          item.model.split("-").slice(1).join(" · ").toUpperCase(),
      )
    const xy = item.features
    $("#source").innerHTML =
      (portable
        ? `<span class="peak">峰峰值 ${fmt(xy.ptp_uv)} µV</span>`
        : `${esc(xy.recovery)}　峰峰值 ${fmt(xy.ptp_uv)} µV `) +
      (item.qc
        ? `<span class="warning">${item.qc
            .split(",")
            .map((q) => esc(qcWords[q]))
            .join("、")}</span>`
        : "")
    const step = xy.max_step,
      flat = item.longest_flat
    if (step || flat) {
      const btn = document.createElement("button")
      btn.className = "link warning"
      btn.type = "button"
      btn.dataset.mark = step ? "jump" : "flat"
      btn.textContent = step
        ? `${step.start_s.toFixed(2)}–${step.end_s.toFixed(2)} s · ${step.delta_uv >= 0 ? "+" : ""}${step.delta_uv.toFixed(2)} µV`
        : `${flat.start_s.toFixed(2)}–${flat.end_exclusive_s.toFixed(2)} s`
      btn.title = step ? "放大查看最大相邻采样变化" : "放大查看最长连续等值区间的起点"
      btn.onclick = () =>
        $('[data-zoom="' + (1 + Math.floor((step ?? flat).start_s / 10)) + '"]').click()
      $("#source").append(btn)
    }
    if (portable) showStudyEvents(item)
    displayBars()
    $("#traces").classList.remove("loading")
    if (portable) signalReady()
  } catch (e) {
    if (k === detailKey) {
      Raw = Heat = D = null
      for (const el of [$("#wave"), $("#heat")]) el.width = el.width
      $("#source").innerHTML = '<button class="link" data-reload>重新载入波形</button>'
      throw e
    }
  }
}
function comparisonText(name, value) {
  return name ? " · " + name + " " + (value === "BAD" ? "缺失" : value) : ""
}
function displayBars() {
  if (!current) return
  rememberView()
  if (!current?.probabilities && tab === "prob") tab = "band"
  const active = tab === "prob",
    a = current
  if (portable) dshSkin.estimate(a)
  $("#prob-tab").setAttribute("aria-pressed", active)
  $("#band-tab").setAttribute("aria-pressed", tab === "band")
  $("#context-tab").setAttribute("aria-pressed", tab === "context")
  $("#bars").classList.toggle("neighbors", tab === "context")
  if (tab === "context") {
    const rows = [...a.nearby, a].sort((l, r) => l.id - r.id)
    text("#vs", a.compare_with ? "YASA / " + a.compare_with : "YASA")
    $("#bars").innerHTML = rows
      .map((v) => {
        const other = v.other === "BAD" ? "缺失" : v.other
        return `<button class="plain" data-jump="${v.id}" aria-pressed="${v.id === a.id}" title="${v.at} · YASA ${v.yasa}${comparisonText(a.compare_with, other)}"><span>#${v.id}</span><b>${v.yasa}${a.compare_with ? `<small> / </small>${other}` : ""}</b></button>`
      })
      .join("")
    return
  }
  const bands = {
    delta: ["δ", "0.5–4"],
    theta: ["θ", "4–8"],
    alpha: ["α", "8–12"],
    sigma: ["σ", "12–16"],
    beta: ["β", "16–30"],
  }
  const values = active ? a.probabilities : a.features.rel_power
  $("#bars").innerHTML = Object.entries(values)
    .map(([k, v]) => {
      const caption = active ? k : bands[k][0]
      const tip = active ? "YASA " + k : bands[k][1] + " Hz"
      return `<div title="${tip} · ${v == null ? "—" : fmt(v * 100, 3) + "%"}" style="--tint:${active ? stageColor[k] : col("blue")}"><div class="line"><b>${caption}</b><span>${numberPct(v)}</span></div><div class="bar"><i style="width:${v * 100}%"></i></div></div>`
    })
    .join("")
  $("#vs").innerHTML =
    (a.yasa ? (a.yasa === "BAD" ? "未分期" : `YASA <b>${a.yasa}</b>`) : "") +
    (a.compare_with ? `　${a.compare_with} <b>${a.other === "BAD" ? "缺失" : a.other}</b>` : "") +
    (a.rf && a.compare_with !== "RF" ? `　RF <b>${a.rf}</b>` : "")
}

function modal(title, body) {
  text("#modal-title", title)
  $("#modal-body").innerHTML = body
  if (!$("#modal").open) $("#modal").showModal()
}
function closeModal() {
  $("#modal").close()
}
function guide(format = false) {
  const scope = `<h3>可用记录</h3><p>每次使用一份 5 分钟至 24 小时的连续脑电，最大 256 MiB。片段从 #0 开始，每段 30 秒。尾部不足一段会舍弃。采样率为 64 至 1024 Hz 的整数，统一重采样到 100 Hz。</p>
 <h3>EDF 或连续 EDF+</h3><p>选择一个以 V、mV 或 µV 标注的 EEG 导联。${portable ? "可加入同一记录里的眼电和颏肌电，低采样率包络会排除。" : ""}请确认导联用途，暂不支持 EDF+D，不拼接断点。单导联最多 3,200 万点。</p>
 <h3>CSV</h3><p>第一行写 eeg_uv，每行一个 µV 数值；也支持 time_s,eeg_uv。请填写真实采样率，最多 2,000 万行。</p>
 <h3>NPZ</h3><p>需有 fs=100 和二维数值数组 nd_uv，形状为段数 × 3000，单位 µV。可提供每段一个设备标签的定长字符串数组 device。${formatHelp}</p>`
  const help = `<h3>从任务开始</h3><p>写下分析目标，选择文件或示例。dsh 会根据任务选择工具。${portable ? "点图表标题切换质控、分期、频谱和事件分析。" : ""}仅计算时会跳过任务描述，直接计算整份记录的分期。</p>
 <h3>读图和追问</h3><p>在分期图上点击定位，拖动框选区间。${portable ? "点图下方的 YASA 分数，可展开频带功率和邻段对照。" : ""}左右键逐段移动，方括号切换复核清单。点对话里的段号也可以跳转。“邻段对照”按时间列出当前段及前后各三段，可逐个打开。${comparisonHelp}急跳段的橙色标记指示相邻采样变化最大的位置，点秒数可放大到对应的 10 秒。</p>
 <h3>怎样理解结果</h3><p>分歧数只统计有有效对照的段。清醒为 W，快速眼动期为 R。分期时长由各段相加。最高模型分数不代表判对概率。结果仅供教学研究。</p>
 ${dataHelp}`
  modal(
    format ? "文件要求" : "使用说明",
    format ? scope : help + '<button class="link" id="to-formats">查看文件要求</button>',
  )
  if (!format) $("#to-formats").onclick = () => guide(true)
}
function reviewFilter(mode, stage) {
  const q = work.queue
  modal(
    "筛选复核片段",
    `<form id="pick-form">
 <label>优先查看<select id="mode">${Object.entries(modeName)
   .filter(([key]) => key !== "disagreement" || work.summary.compare_with)
   .map(([k, v]) => `<option value="${k}">${v}</option>`)
   .join("")}</select></label>
 <label>YASA 期别<select id="stage-filter"><option value="all">所有分期</option>${hypOrder.map((k) => `<option value="${k}">${k}</option>`).join("")}</select></label>
 <label>最多列出<input id="limit" type="number" min="1" max="200" value="${q?.count || 5}" required></label>
 <label>最小间隔（分钟）<input id="gap" type="number" min="0" max="1440" value="${q?.gap_minutes || 0}" required></label>
 <label>范围<select id="scope"><option value="view">当前范围</option><option value="all">全部记录</option></select></label>
 <p id="explain"></p>
 <button class="solid" type="submit">更新清单</button></form>`,
  )
  const field = $("#mode")
  field.value = mode ?? q?.mode ?? (work.summary.compare_with ? "disagreement" : "uncertainty")
  $("#stage-filter").value = stage ?? (mode ? "all" : q?.stage) ?? "all"
  field.onchange = () =>
    text(
      "#explain",
      {
        disagreement: `仅选 YASA 与${work.summary.compare_with}分歧的片段，优先显示 YASA 对对照标签支持度最低的段，缺失对照不参与。`,
        uncertainty: "按 YASA 的最高类别分数从低到高排列。",
        quality: "仅选有质量提示的片段，优先查看峰峰值较大的段。质量标记不等于判错。",
        transition: "筛选刚进入新分期的第一段，优先看 YASA 分数低的段。",
        all: "按记录起点至终点排列。",
      }[field.value] + " 间隔从片段起点算起。按排名依次选取，可能少于指定数量。",
    )
  field.onchange()
  $("#pick-form").onsubmit = run(async (e) => {
    e.preventDefault()
    const [first, last] = $("#scope").value === "view" ? work.view : [0, work.meta.epochs - 1]
    const args = {
      mode: field.value,
      count: +$("#limit").value,
      gap_minutes: +$("#gap").value,
      stage: $("#stage-filter").value,
      first,
      last,
    }
    closeModal()
    render(await api("filter", args))
  })
}
function rangeDialog() {
  const [first, last] = work.view
  modal(
    "查看时间区间",
    `<form id="times">
 <label>起点<input id="from" type="text" value="${stamp(first)}" required></label>
 <label>终点<input id="to" type="text" value="${stamp(last + 1)}" required></label>
 <p>相对记录起点，格式为 时:分:秒。起止时间将向两侧对齐到 30 秒边界，记录终点为 ${stamp(work.meta.epochs)}。</p>
 <div class="error" id="time-error" hidden></div>
 <button class="solid">查看选区</button></form>`,
  )
  const seconds = (val) => {
    if (!/^\d{1,2}:[0-5]\d(:[0-5]\d)?$/.test(val.trim())) return NaN
    const [h, m, s = 0] = val.trim().split(":").map(Number)
    return h * 3600 + m * 60 + s
  }
  $("#times").onsubmit = run(async (e) => {
    e.preventDefault()
    const a = seconds($("#from").value),
      b = seconds($("#to").value)
    if (!(0 <= a && a < b && b <= work.meta.seconds)) {
      text("#time-error", "请检查时间格式和区间范围。")
      show("#time-error", true)
      return
    }
    closeModal()
    await changeWindow(Math.floor(a / 30), Math.ceil(b / 30) - 1)
  })
}
const changeWindow = run(async (first, last) => render(await api("window", { first, last })))
const selectEpoch = run(async (i) => {
  if (!work?.staged && !work?.study) return
  if (!Number.isInteger(i) || i < 0 || i >= work.meta.epochs) {
    $("#epoch").value = work.focus
    throw Error(`段号范围是 0 至 ${work.meta.epochs - 1}。`)
  }
  render(await api("select", { epoch: i }))
  if (narrow()) foldChat(true)
})
function advance(d) {
  const ids = work.study?.ids ?? work.queue?.ids
  if (!ids?.length) return
  const j = ids.indexOf(work.focus)
  selectEpoch(ids[j < 0 ? 0 : (j + d + ids.length) % ids.length])
}
const decide = run(async (action, stage, i = work.focus) => {
  const data = await api("decision", { action, stage, epoch: i })
  render(data)
  if (!portable || work?.focus !== i)
    toast(`#${i}　${action === "undo" ? "已撤销" : labels[action] + (stage ? "为 " + stage : "")}`)
})
function change() {
  const i = work.focus
  modal(
    "改判 #" + i,
    `<p>${work.selected_model ? work.selected_model + " 自动分期为 " + work.automatic[i] + "，" : ""}YASA 原判为 ${work.labels[i]}。只改变这份记录的复核层，仍会保留原始模型结果。</p>
 <form id="change-form"><label>新的分期<select id="next-stage" required><option value="">请选择</option>${hypOrder
   .filter((k) => k !== (work.automatic ?? work.labels)[i])
   .map((k) => `<option>${k}</option>`)
   .join("")}</select></label>
 <button class="solid">确认改判</button></form>`,
  )
  $("#change-form").onsubmit = (e) => {
    e.preventDefault()
    const k = $("#next-stage").value
    closeModal()
    decide("change", k, i)
  }
}
function save(blob, name) {
  const a = document.createElement("a")
  const url = URL.createObjectURL(blob)
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
function exportMenu() {
  const item = (k, t, desc) =>
    `<button class="export-item quiet" data-file="${k}">${icon("download")}<span>${t}<small>${desc}</small></span></button>`
  if (work.study) return studyExportMenu(item)
  modal(
    "导出分析结果",
    item("html", "图文报告 · HTML", "当前选区、信号图、全程汇总和复核记录，可打印为 PDF") +
      item("csv", "逐段结果 · CSV", `共 ${work.meta.epochs} 段，含各分期分数、对照和人工决定`) +
      item("md", "分析记录 · Markdown", "全程时长、复核清单、数据来源与方法说明") +
      "<p>导出文件包含研究数据，请保存在授权范围内。报告按点击导出时的结果生成。</p>",
  )
  for (const el of all("[data-file]"))
    el.onclick = run(async () => {
      const k = el.dataset.file
      const fingerprint = work.meta.sha.slice(0, 8)
      const blob =
        k === "html"
          ? makeReport()
          : new Blob([await api("export/" + k, {}, "text")], {
              type: k === "csv" ? "text/csv;charset=utf-8" : "text/markdown;charset=utf-8",
            })
      save(blob, `睡眠分期-${fingerprint}.${k}`)
      closeModal()
    })
}
$("#create").onsubmit = run(async (e) => {
  e.preventDefault()
  await start()
})
$("#local-only").onchange = adjustLocal
if (portable) {
  dshSkin.bind()
  bindStudies()
  $("#compute-now").onclick = run(() => start(true))
}
$("#drop").onclick = () => $("#file").click()
$("#file").onchange = run(async (e) => {
  const file = e.target.files[0]
  e.target.value = ""
  await upload(file)
})
const dropTarget = portable ? $("#intro") : $("#drop")
dropTarget.ondragover = (e) => {
  e.preventDefault()
  if (e.dataTransfer.types.includes("Files")) dropTarget.classList.add("active")
}
dropTarget.ondragleave = (e) => {
  if (!dropTarget.contains(e.relatedTarget)) dropTarget.classList.remove("active")
}
dropTarget.ondrop = run(async (e) => {
  e.preventDefault()
  dropTarget.classList.remove("active")
  if (e.dataTransfer.files.length !== 1) throw Error("每次只分析一份记录。")
  await upload(e.dataTransfer.files[0])
})
$("#remove").onclick = run(async () => {
  if (sid) await api("release")
  chosen(null)
  show("#issue", false)
})
$("#suggest").onclick = () => {
  $("#task").value =
    attachment?.example === primarySample
      ? taskDemo
      : portable && attachment?.example
        ? taskPublic
        : taskGeneric
  $("#task").focus()
}
for (const el of all("[data-sample]")) el.onclick = run(() => upload(el.dataset.sample))
$("#format").onclick = () => guide(true)
$("#help").onclick = () => guide()
$("#dismiss").onclick = closeModal
$("#modal").onclick = (e) => {
  if (e.target !== $("#modal")) return
  const box = e.target.getBoundingClientRect()
  if (
    e.clientX < box.left ||
    e.clientX > box.right ||
    e.clientY < box.top ||
    e.clientY > box.bottom
  )
    closeModal()
}
$("#new").onclick = () => {
  modal(
    "新建分析",
    `<p>这会释放当前信号、分期和手动复核决定，dsh 仍保留这次会话记录。需要留存的结果请先导出。</p><div class="line">${work.staged ? '<button class="outline" id="save-first">导出结果</button>' : ""}<button class="solid" id="reset">释放并新建</button></div>`,
  )
  if ($("#save-first")) $("#save-first").onclick = exportMenu
  $("#reset").onclick = run(async () => {
    await api("release")
    await host("reset")
    closeModal()
    resetIntro()
  })
}
$("#open-export").onclick = exportMenu
bindChat()
$("#task").onkeydown = (e) => {
  if (e.key !== "Enter" || e.isComposing || e.shiftKey) return
  if (e.ctrlKey || e.metaKey || portable) {
    e.preventDefault()
    if (portable && !attachment && !loading) return $("#file").click()
    $("#create").requestSubmit()
  }
}
$("#compute").onclick = run(compute)
$("#lane").onchange = () => render(work)
$("#range").onclick = rangeDialog
$("#full").onclick = () => changeWindow(0, work.meta.epochs - 1)
$("#filter").onclick = () => reviewFilter()
$("#prev").onclick = () => selectEpoch(work.focus - 1)
$("#next").onclick = () => selectEpoch(work.focus + 1)
$("#epoch").onchange = (e) => selectEpoch(/^\d+$/.test(e.target.value) ? +e.target.value : -1)
$("#epoch").onkeydown = (e) => {
  if (e.key === "Enter") e.target.blur()
}
$("#keep").onclick = () => decide("keep")
$("#defer").onclick = () => decide("defer")
$("#change").onclick = change
$("#undo").onclick = () => decide("undo")
$("#next-pick").onclick = () => advance(1)
for (const kind of ["prob", "band", "context"])
  $("#" + kind + "-tab").onclick = () => {
    tab = kind
    displayBars()
  }
document.addEventListener("click", (e) => {
  const el = e.target.closest("button")
  if (!el || el.disabled) return
  const a = el.dataset
  if (a.jump) selectEpoch(+a.jump)
  if (a.context) {
    tab = "context"
    selectEpoch(+a.context)
  }
  if (!portable && a.suggest) {
    $("#question").value = a.suggest
    $("#question").dispatchEvent(new Event("input"))
    $("#question").focus()
  }
  if (a.mode) reviewFilter(a.mode)
  if (a.stage) {
    const [, arr] = laneData()[0]
    selectEpoch(arr.indexOf(a.stage, work.view[0]))
  }
  if (a.zoom) {
    zoom = +a.zoom
    rememberView()
    for (const btn of all("[data-zoom]")) btn.setAttribute("aria-pressed", btn === el)
    plotTrace()
  }
  if ("reload" in a) loadDetails(work.focus).catch(error)
  if ("export" in a) exportMenu()
})
document.addEventListener("keydown", (e) => {
  if (
    (!work?.staged && !work?.study) ||
    $("#modal").open ||
    e.target.closest("input,select,textarea") ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey
  )
    return
  if (e.key === "ArrowRight" && work.focus < work.meta.epochs - 1) selectEpoch(work.focus + 1)
  else if (e.key === "ArrowLeft" && work.focus > 0) selectEpoch(work.focus - 1)
  else if (e.key === "]") advance(1)
  else if (e.key === "[") advance(-1)
  else if (e.key === "Escape" && narrow()) foldChat(true)
  else return
  e.preventDefault()
})
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && work) sync().catch(error)
})
matchMedia("(max-width:815px)").addEventListener("change", (e) => {
  if (work) foldChat(e.matches)
})
async function initialize() {
  bindPlots()
  fetch("./sleep/previews.json", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((x) => {
      cards = x
      plotPreviews()
    })
    .catch(() => {})
  let reply
  try {
    reply = await host("hello")
  } catch {
    text(
      "#boot",
      portable
        ? "请回到 dsh 会话，发送脑电分析任务或打开已有的分期结果。"
        : "请从 dsh 侧栏打开睡眠分期工作台。若连接中断，请重新打开 dsh。",
    )
    return
  }
  const prior = reply.view ?? (reply.sid && cached.get(reply.sid))
  resetIntro(!!reply.sid)
  if (!reply.sid) return
  sid = reply.sid
  if (portable && reply.progress) previewStage(reply.progress)
  if (prior) cached.set(sid, prior)
  const status = await api("status")
  if (!status.ready) {
    if (portable) landing()
    if (status.retired) {
      await host("reset")
      resetIntro()
      // dsh can reuse a blank session after offline review. Carry its unsent text only.
      if (reply.draft?.trim()) {
        $("#task").value = reply.draft
        if (portable) dshSkin.inputs()
      }
      text("#issue", "这次分析已释放。原会话可在 dsh 中查看，选择文件将创建新会话。")
      show("#issue", true)
      return
    }
    const pending = status.expired ? null : await api("pending")
    if (pending?.format) chosen(pending, "dsh 附件 · " + pending.format.toUpperCase())
    show("#intro", true)
    const view = cached.get(sid)
    if (view) receive(view)
    if (reply.draft?.trim()) {
      $("#task").value = reply.draft
      if (portable) dshSkin.inputs()
    }
    show("#boot", false)
    show("#intro", true)
    return
  }
  lastStatus = status
  localMode = !!status.offline
  const data = await api("state")
  enter(data)
  if (!portable && reply.draft?.trim()) {
    $("#question").value = reply.draft
    $("#question").dispatchEvent(new Event("input"))
  }
  await sync()
}
initialize().catch((e) => {
  if (portable && !work) {
    landing()
    show("#boot", true)
  }
  if (!$("#boot").hidden) text("#boot", "暂时无法恢复这次分析，请检查连接并刷新重试。")
  else error(e)
})
