// Reuse the live renderers on fixed-width canvases so print resolution, colours and
// the full 30-second trace do not depend on zoom, device width or dark mode.
function graphCanvas(render, height) {
  const c = document.createElement("canvas")
  c.style.cssText = `position:fixed;top:0;left:0;width:900px;height:${height}px;visibility:hidden;pointer-events:none`
  document.body.append(c)
  try {
    render(c)
    return c
  } finally {
    c.remove()
  }
}

function reportGraph(render, height, title) {
  const c = graphCanvas(render, height)
  return `<img width="900" height="${height}" alt="${esc(title)}" src="${c.toDataURL("image/png")}">`
}

// Only the chosen epoch, never an EDF header, file name, transcript or other patients.
function traceAttachment(epoch) {
  if (!current || current.id !== epoch || !Raw || !Heat) throw Error("请等波形加载完成后再附图。")
  const wave = graphCanvas((c) => markedWave(c, 0, 1.5), 200)
  const heat = graphCanvas((c) => drawHeat(c, 0, 0, 1.5), 148)
  const c = document.createElement("canvas")
  c.width = wave.width
  c.height = wave.height + heat.height + 50
  const g = c.getContext("2d")
  g.fillStyle = "#fff"
  g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = "#263246"
  g.font = "22px sans-serif"
  g.fillText(
    `${work.meta.example ? "Synthetic · " : ""}EEG #${epoch}  /  30 s     ·     100 Hz     ·     relative spectrogram 0.5 – 30 Hz`,
    32,
    36,
  )
  g.drawImage(wave, 0, 50)
  g.drawImage(heat, 0, wave.height + 50)
  return new Promise((resolve, reject) =>
    c.toBlob((blob) => (blob ? resolve(blob) : reject(Error("图像生成失败。"))), "image/png"),
  )
}

function makeReport() {
  if (!current || current.id !== work.focus) throw Error("请等波形加载完成后再导出。")
  const { meta, summary: s, queue: q, view, decisions, other, labels: y, scores, effective } = work
  const [start, end] = view
  const range = work.current
  const zoomed = start > 0 || end + 1 < meta.epochs
  const synthetic = portable && meta.example
  const title = synthetic
    ? "合成脑电复核记录"
    : (sampleNames[meta.example] || "睡眠脑电") + "复核记录"
  const i = current.id,
    f = current.features,
    final = s.after_review || s.automatic || s.yasa
  const scope = `${stamp(start)} – ${stamp(end + 1)}`
  const period = (id) => `#${id}　${stamp(id)}`
  const decision = (id) => {
    const d = decisions[id]
    return d ? labels[d.action] + (d.stage ? "为 " + d.stage : "") : "未复核"
  }
  const comparison = (id) => (!s.compare_with ? "—" : other[id] === "BAD" ? "缺失" : other[id])
  const quality = (id) =>
    work.qc[id]
      ? work.qc[id]
          .split(",")
          .map((k) => qcWords[k])
          .join("、")
      : "无"
  const metric = (name, value, unit = "") =>
    `<div>${name}<strong>${value}<small>${unit}</small></strong></div>`
  const table = (
    columns,
    rows,
  ) => `<div class="table"><table><thead><tr>${columns.map((v) => `<th>${esc(v)}</th>`).join("")}</tr></thead>
     <tbody>${rows.map((row) => `<tr>${row.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
  const lane = $("#lane").value
  const active = lane === "other" ? other : lane === "final" ? effective : y
  const track =
    lane === "both"
      ? "YASA（上）和" + s.compare_with + "（下）"
      : $("#lane").selectedOptions[0].text
  const legend = hypOrder
    .map(
      (k) =>
        `<span><i style="background:${stageColor[k]}"></i>${k}　${active.slice(start, end + 1).filter((v) => v === k).length / 2} 分</span>`,
    )
    .join("")
  const key = meta.sha.slice(0, 12)
  const roster = Object.keys(decisions)
    .map(Number)
    .sort((a, b) => a - b)
  const details = q
    ? `<h2>复核清单 <span>${modeName[q.mode]}　${q.ids.length} / ${q.available} 段</span></h2>
 <p>从 #${q.first} 到 #${q.last}，${q.stage === "all" ? "所有分期" : "只看 " + q.stage}。${q.mode === "disagreement" ? "按 YASA 对有效对照标签的分数从低到高排列。" : ""}${q.gap_minutes ? "按排名依次选取起点相距至少 " + q.gap_minutes + " 分钟的片段。" : ""}</p>
 ${
   q.ids.length
     ? table(
         ["顺位", "段号与起点", "YASA", "最高分", s.compare_with || "对照", "质量提示", "复核"],
         q.ids.map((id, j) => [
           j + 1,
           period(id),
           y[id],
           numberPct(scores[id]),
           comparison(id),
           quality(id),
           decision(id),
         ]),
       )
     : "<p>没有符合条件的片段。</p>"
 }`
    : ""
  const head = (title) =>
    `<div class="head"><b>睡眠分期　/　${title}</b><span>${meta.format.toUpperCase()}　·　${key}</span></div>`
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
 <meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src data:;style-src 'unsafe-inline';base-uri 'none'">
 <title>睡眠分期复核记录 · ${key}</title>
 <style>
 *{box-sizing:border-box}body{font:14px/1.58 system-ui,"PingFang SC","Noto Sans CJK SC",sans-serif;font-variant-numeric:tabular-nums;color:#1c2b3d;background:#eff2f5;margin:0;padding:18px}
 article{background:#fff;max-width:968px;margin:0 auto 16px;padding:4% 5%}
 h1{font-size:25px;letter-spacing:.02em;margin:20px 0 5px}h2{font-size:17px;display:flex;gap:8px;align-items:baseline;justify-content:space-between;flex-wrap:wrap;margin:22px 0 7px;color:#182a44;break-after:avoid}
 h2 span,.head span{font-size:12px;color:#53647c;font-weight:450}
 .head,.legend,.row{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:6px 12px}
 .head{padding-bottom:10px;border-bottom:1.5px solid #27476d;color:#27476d;font-size:13px}
 p{margin:4px 0 9px;color:#4b5b70;overflow-wrap:anywhere}
 .numbers{display:grid;grid-template-columns:repeat(4,1fr);margin:17px 0;background:#f3f6fa;padding:14px;gap:8px 16px;font-size:12px;color:#445771}
 strong{display:block;font-size:21px;color:#193856}small{font-size:12px;font-weight:400;margin-left:4px}
 .legend,.row{font-size:13px;padding:7px 0}.legend i{display:inline-block;width:7px;height:7px;border-radius:1px;margin-right:6px}
 .legend{border-bottom:1px solid #d1dbe6;padding-bottom:14px}.row{border-top:1px solid #d1dbe6;margin-top:10px}
 img{width:100%;height:auto;display:block;break-inside:avoid}
 .table{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:13px;text-align:right;white-space:nowrap}
 tr{break-inside:avoid}td,th{border-bottom:1px solid #dae1eb;padding:6px 8px}
 th{background:#f1f5f9;color:#3e5067;font-weight:550}th:first-child,td:first-child{text-align:left}
 .method{font-size:12px;color:#4e6077;border-top:1px solid #ced8e4;margin-top:22px;padding-top:12px;break-inside:avoid}
 .method p:last-child{margin-bottom:0}code{font:11px ui-monospace,monospace;overflow-wrap:anywhere}
 @media screen and (max-width:620px){body{padding:0}article{padding:18px 14px}.numbers{grid-template-columns:repeat(2,1fr)}}
 @media print{@page{margin:13mm;size:A4}body{font-size:12px;padding:0;background:white;print-color-adjust:exact;-webkit-print-color-adjust:exact}article{padding:0;margin:0}article+article{break-before:page}
 h1{font-size:22px;margin-top:13px}h2{font-size:16px;margin-top:18px}.numbers{margin:12px 0;padding:10px 13px}strong{font-size:19px}
 .row,.legend,table{font-size:12px}.table{overflow:visible}td,th{padding:5px 7px}p{orphans:2;widows:2}}
 </style></head><body>
 <article>${head("图形与证据")}
 <h1>${esc(title)}</h1>
 <p>${synthetic ? "单导 EEG" : esc(meta.lead)}　·　原始采样率 ${meta.rate} Hz　·　全程 ${meta.epochs} 段，每段 30 秒　·　YASA ×${meta.gain}${
   portable
     ? `　·　${Object.entries(s.model_epochs ?? {})
         .filter(([k]) => k !== "missing")
         .map(([k, n]) => k.toUpperCase() + " " + n + " 段")
         .join(" / ")}`
     : ""
 }</p>
 <div class="numbers">${metric(zoomed ? "选区时长" : "全程记录", range.total_min, "分钟")}${metric(range.automatic ? "最终睡眠" : "YASA 估计睡眠", (range.automatic ? range.after_review || range.automatic : range.yasa).sleep_min, "分钟")}${range.compare_with ? metric("与" + range.compare_with + "分歧", range.comparable ? range.disagreements + " / " + range.comparable : "—") : metric("分期转换", range.transitions, "次")}${metric("质量提示", range.qc, "段")}</div>
 <h2>睡眠分期图 <span>${scope}　·　${esc(track)}</span></h2>
 ${reportGraph(drawTimeline, lane === "both" ? 220 : 155, "分期时间图")}
 <div class="legend">${legend}</div>
 <p>蓝线标出当前段。${q ? "底部短线标出清单内片段，绿色表示已操作。" : ""}${lane === "both" ? "上方时长按当前范围的 YASA 计算。" : ""}</p>
 <h2>片段 #${i} <span>${stamp(i)} – ${stamp(i + 1)}　·　${decision(i)}</span></h2>
 <p>${y[i] === "BAD" ? "无有效分期" : `YASA ${y[i]}（最高分 ${numberPct(current.score)}）`}${comparisonText(s.compare_with, other[i])}${current.rf && s.compare_with !== "RF" ? "　RF " + current.rf : ""}　·　${esc(f.recovery)}　·　质量提示　${quality(i)}</p>
 ${reportGraph((c) => markedWave(c, 0, 2.5), 170, "30 秒单导波形")}
 ${reportGraph((c) => drawHeat(c, 0, 0, 2.5), 134, "段内相对强度时频谱")}
 <div class="row">${Object.entries(f.rel_power)
   .map(
     ([k, v]) =>
       `<span>${{ delta: "δ", theta: "θ", alpha: "α", sigma: "σ", beta: "β" }[k]}　${numberPct(v)}</span>`,
   )
   .join("")}</div>
 <p>上图为减去段内中位数后的整段波形，峰峰值 ${fmt(f.ptp_uv)} µV。${f.max_step ? `橙线标记最大相邻采样变化，位于 ${f.max_step.start_s.toFixed(2)}–${f.max_step.end_s.toFixed(2)} 秒，变化量 ${f.max_step.delta_uv > 0 ? "+" : ""}${f.max_step.delta_uv.toFixed(2)} µV。` : ""}${current.longest_flat ? `橙色区间标记最长连续等值采样，位于 ${current.longest_flat.start_s.toFixed(2)}–${current.longest_flat.end_exclusive_s.toFixed(2)} 秒（不含右端）。` : ""}下图为 0.5–30 Hz 时频谱，颜色从深蓝到黄表示段内强度由低到高。频带占比按完整 30 秒计算。</p>
 </article>
 <article>${head("分期与复核")}
 <h1>全程统计</h1>
 <p>记录 ${s.total_min} 分钟，YASA 估计睡眠 ${s.yasa.sleep_min} 分钟，${s.automatic ? esc(s.selected_model) + " 自动分期 " + s.automatic.sleep_min + " 分钟，" : ""}最终 ${final.sleep_min} 分钟。质量提示 ${s.qc} 段。${s.yasa.unscored_min ? `未分期 ${s.yasa.unscored_min} 分钟。` : ""}${s.compare_with && s.comparable ? `与${esc(s.compare_with)}分歧 ${s.disagreements} / ${s.comparable}${s.missing_other ? "，已排除 " + s.missing_other + " 段缺失对照" : ""}。` : "没有有效对照，未计算分歧。"}</p>
 ${table(
   [
     "睡眠阶段",
     "段数",
     "YASA 分钟",
     "占全程",
     ...(s.automatic ? [s.selected_model + " 分钟"] : []),
     "最终分钟",
   ],
   ["W", "N1", "N2", "N3", "R"].map((k) => [
     k,
     s.yasa.epochs[k],
     s.yasa.minutes[k],
     s.yasa.fraction_of_record_pct[k].toFixed(1) + "%",
     ...(s.automatic ? [s.automatic.minutes[k]] : []),
     final.minutes[k],
   ]),
 )}
 ${details}
 <h2>人工复核 <span>已操作 ${s.reviewed} 段　·　改判 ${s.changed} 段　·　暂缓 ${s.pending} 段</span></h2>
 ${
   roster.length
     ? table(
         ["段号与起点", "YASA", s.compare_with || "对照", "决定", "采用分期"],
         roster.map((id) => [period(id), y[id], comparison(id), decision(id), effective[id]]),
       )
     : "<p>尚未记录人工决定。</p>"
 }
 <div class="method">
 <p>${Object.entries(meta.sources)
   .map(([k, v]) => esc(k) + " " + v + " 段")
   .join(
     "，",
   )}。统一为 100 Hz。${meta.trim_s ? `舍弃不足一段的尾部 ${meta.trim_s} 秒。` : ""}${reportMethod}</p>
 <p>时间相对记录起点，段号从 #0 开始。W 为清醒，R 为 REM。睡眠时长为 N1、N2、N3、R 之和。保留、暂缓与未操作的片段沿用 YASA。质量提示不扣减时长。</p>
 <p>仅供教学研究。未读取 PSG 参考标签，分歧不代表判错。最高分不能解释为临床准确率。</p>
 <p>输入文件 SHA-256　<code>${esc(meta.sha)}</code></p></div>
 </article></body></html>`
  return new Blob([html], { type: "text/html;charset=utf-8" })
}
