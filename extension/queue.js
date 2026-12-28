/* Shared download queue renderer — plain JS, textContent only, in-place progress patching. */
window.MGQueue = (() => {
  const SVG_NS = "http://www.w3.org/2000/svg";

  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  }

  function makeIcon(kind, cls = "") {
    const svg = svgEl("svg", {
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": kind === "check" ? "2.5" : kind === "spin" ? "2.2" : "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    });
    if (cls) svg.setAttribute("class", cls);
    if (kind === "download") {
      svg.append(
        svgEl("path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }),
        svgEl("polyline", { points: "7 10 12 15 17 10" }),
        svgEl("line", { x1: "12", y1: "15", x2: "12", y2: "3" })
      );
    } else if (kind === "spin") {
      svg.append(svgEl("path", { d: "M21 12a9 9 0 1 1-6.219-8.56" }));
    } else if (kind === "clock") {
      svg.append(
        svgEl("circle", { cx: "12", cy: "12", r: "9" }),
        svgEl("polyline", { points: "12 7 12 12 15 14" })
      );
    } else if (kind === "check") {
      svg.append(svgEl("polyline", { points: "20 6 9 17 4 12" }));
    } else if (kind === "alert") {
      svg.append(
        svgEl("circle", { cx: "12", cy: "12", r: "9" }),
        svgEl("line", { x1: "12", y1: "8", x2: "12", y2: "12" }),
        svgEl("line", { x1: "12", y1: "16", x2: "12.01", y2: "16" })
      );
    } else if (kind === "scissors") {
      svg.append(
        svgEl("circle", { cx: "6", cy: "6", r: "3" }),
        svgEl("circle", { cx: "6", cy: "18", r: "3" }),
        svgEl("line", { x1: "20", y1: "4", x2: "8.12", y2: "15.88" }),
        svgEl("line", { x1: "14.47", y1: "14.48", x2: "20", y2: "20" }),
        svgEl("line", { x1: "8.12", y1: "8.12", x2: "12", y2: "12" })
      );
    } else if (kind === "folder") {
      svg.append(svgEl("path", { d: "M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" }));
    } else if (kind === "x") {
      svg.append(
        svgEl("line", { x1: "18", y1: "6", x2: "6", y2: "18" }),
        svgEl("line", { x1: "6", y1: "6", x2: "18", y2: "18" })
      );
    } else if (kind === "chevronUp") {
      svg.append(svgEl("polyline", { points: "18 15 12 9 6 15" }));
    } else if (kind === "chevronDown") {
      svg.append(svgEl("polyline", { points: "6 9 12 15 18 9" }));
    }
    return svg;
  }

  function el(tag, cls = "", text = "") {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  function shortUrl(raw) {
    if (!raw || typeof raw !== "string") return "Media download";
    try {
      const u = new URL(raw);
      const tail = (u.pathname + u.search).replace(/^\/+/, "");
      const label = tail ? `${u.hostname}/${tail}` : u.hostname;
      return label.length > 48 ? label.slice(0, 47) + "…" : label;
    } catch {
      return raw.length > 48 ? raw.slice(0, 47) + "…" : raw;
    }
  }

  function displayName(job) {
    if (job.file?.path) {
      const name = job.file.path.split(/[\\/]/).pop();
      if (name) return name;
    }
    if (job.title) return job.title;
    if (job.kind === "downloadAll" && job.request?.name) return job.request.name + ".zip";
    return shortUrl(job.url || job.request?.url || "");
  }

  function visualState(job) {
    if (job.status === "completed") return "saved";
    if (job.status === "queued") return "queued";
    if (job.status === "failed" || job.status === "interrupted" || job.status === "incomplete") return "failed";
    if (job.phase === "finishing") return "finishing";
    if (job.phase === "downloading" || (typeof job.percent === "number" && job.percent > 0)) return "downloading";
    return "starting";
  }

  function summarize(jobs = [], batch = null) {
    const active = jobs.filter(j => j.status === "active");
    const queued = jobs.filter(j => j.status === "queued");
    const saved = jobs.filter(j => j.status === "completed");
    const failed = jobs.filter(j => j.status === "failed" || j.status === "interrupted" || j.status === "incomplete");

    let text = "All clear";
    if (active.length && queued.length) text = `${active.length} active, ${queued.length} queued`;
    else if (active.length) text = `${active.length} active`;
    else if (queued.length) text = `${queued.length} queued`;
    else if (saved.length && failed.length) text = `${saved.length} saved, ${failed.length} failed`;
    else if (saved.length) text = `${saved.length} saved`;
    else if (failed.length) text = `${failed.length} failed`;

    const avgPct = active.length
      ? Math.round(active.reduce((s, j) => s + (j.phase === "finishing" ? 100 : (Number(j.percent) || 0)), 0) / active.length)
      : 0;

    // Batch-wide summary for the compact on-page card (keeps finished items in total until idle).
    const useBatch = batch && Array.isArray(batch.ids);
    const idSet = useBatch ? new Set(batch.ids) : null;
    const bActive = useBatch ? active.filter(j => idSet.has(j.id)) : active;
    const bQueued = useBatch ? queued.filter(j => idSet.has(j.id)) : queued;
    const bSaved = useBatch ? saved.filter(j => idSet.has(j.id)) : saved;
    const bFailed = useBatch ? failed.filter(j => idSet.has(j.id)) : failed;
    const clearedDone = useBatch ? (Number(batch.clearedDone) || 0) : 0;
    const clearedFailed = useBatch ? (Number(batch.clearedFailed) || 0) : 0;

    const batchDone = clearedDone + bSaved.length;
    const batchFailed = clearedFailed + bFailed.length;
    const batchTotal = batchDone + batchFailed + bActive.length + bQueued.length;
    const activeSum = bActive.reduce((s, j) => s + (j.phase === "finishing" ? 100 : (Number(j.percent) || 0)), 0);
    const batchPct = batchTotal > 0 ? Math.round((batchDone * 100 + activeSum) / batchTotal) : 0;

    let compactSub = `${avgPct}% complete`;
    if (batchTotal >= 2) {
      const parts = [`${batchDone} of ${batchTotal} done`];
      if (bQueued.length > 0) parts.push(`${bQueued.length} queued`);
      if (batchFailed > 0) parts.push(`${batchFailed} failed`);
      compactSub = parts.join(" · ");
    } else if (batchTotal === 1 && bActive.length === 1) {
      const pct = bActive[0].phase === "finishing" ? 100 : Math.round(Number(bActive[0].percent) || 0);
      compactSub = `${pct}% complete`;
    }

    return {
      text,
      activeCount: active.length,
      queuedCount: queued.length,
      savedCount: saved.length,
      failedCount: failed.length,
      finishedCount: saved.length + failed.length,
      totalCount: jobs.length,
      avgPct,
      batchDone,
      batchFailed,
      batchTotal,
      batchPct,
      compactSub,
    };
  }

  function wireConfirmCancelAll(btn, onConfirm) {
    let timer = null;
    let armed = false;
    function reset() {
      armed = false;
      clearTimeout(timer);
      timer = null;
      btn.textContent = "Cancel all";
      btn.classList.remove("is-confirming");
    }
    btn.addEventListener("click", e => {
      e.stopPropagation();
      if (btn.disabled) return;
      if (!armed) {
        armed = true;
        btn.textContent = "Confirm?";
        btn.classList.add("is-confirming");
        timer = setTimeout(reset, 3000);
        return;
      }
      reset();
      onConfirm();
    });
    return reset;
  }

  function updateScrollFade(listEl, topFade, bottomFade) {
    if (!listEl || !topFade || !bottomFade) return;
    const canScroll = listEl.scrollHeight > listEl.clientHeight + 2;
    if (!canScroll) {
      topFade.style.opacity = "0";
      bottomFade.style.opacity = "0";
      return;
    }
    topFade.style.opacity = listEl.scrollTop > 6 ? "1" : "0";
    const remaining = listEl.scrollHeight - listEl.clientHeight - listEl.scrollTop;
    bottomFade.style.opacity = remaining > 6 ? "1" : "0";
  }

  function createListController({ container, fadeTop, fadeBottom, onAction, emptyText = "No downloads", emptySub = "Start a download to see it here." }) {
    const rows = new Map(); // id -> { wrap, card, state, els }

    container.addEventListener("scroll", () => updateScrollFade(container, fadeTop, fadeBottom));

    function buildCard(job, vstate) {
      const card = el("div", "mgq-card");
      const row = el("div", "mgq-row");
      const name = displayName(job);
      const pct = Math.max(0, Math.min(100, Number(job.percent) || 0));
      const pctLabel = Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;

      const badge = el("div", "mgq-badge");
      const textWrap = el("div", "mgq-text");
      const titleEl = el("p", "mgq-title");
      const metaEl = el("p", "mgq-meta");
      textWrap.append(titleEl, metaEl);
      row.append(badge, textWrap);

      let barFill = null;
      const refs = { badge, titleEl, metaEl, barFill: null };

      if (vstate === "downloading" || vstate === "starting" || vstate === "finishing") {
        badge.classList.add("is-dl");
        badge.append(makeIcon(vstate === "finishing" ? "spin" : "download", vstate === "finishing" ? "mgq-anim-spin" : vstate === "starting" ? "mgq-anim-pulse" : ""));
        titleEl.textContent = name;
        titleEl.title = name;
        if (vstate === "downloading") {
          metaEl.classList.add("is-mono");
          metaEl.textContent = job.speed ? `${pctLabel} ${job.speed}` : pctLabel;
        } else if (vstate === "finishing") {
          metaEl.classList.add("is-mono");
          metaEl.textContent = "Finishing · 100%";
        } else {
          metaEl.textContent = (typeof job.progress === "string" && job.progress.startsWith("Collecting"))
            ? job.progress
            : "Starting download…";
        }
        // Cancel stays enabled even while finishing!
        const cancelBtn = el("button", "mgq-pill-cancel", "Cancel");
        cancelBtn.type = "button";
        cancelBtn.addEventListener("click", e => {
          e.stopPropagation();
          onAction("cancel", job);
        });
        row.append(cancelBtn);

        const track = el("div", "mgq-bar-track");
        barFill = el("div", "mgq-bar-fill");
        if (vstate === "starting") barFill.classList.add("is-indeterminate");
        else if (vstate === "finishing") barFill.classList.add("is-finishing");
        else barFill.style.width = `${pct}%`;
        track.append(barFill);
        refs.barFill = barFill;
        card.append(row, track);
      } else if (vstate === "queued") {
        badge.classList.add("is-queued");
        badge.append(makeIcon("clock"));
        titleEl.textContent = name;
        titleEl.title = name;
        metaEl.textContent = "Queued";
        const cancelBtn = el("button", "mgq-pill-cancel", "Cancel");
        cancelBtn.type = "button";
        cancelBtn.addEventListener("click", e => {
          e.stopPropagation();
          onAction("cancel", job);
        });
        row.append(cancelBtn);
        card.append(row);
      } else if (vstate === "saved") {
        badge.classList.add("is-saved");
        badge.append(makeIcon("check"));
        titleEl.textContent = "Saved";
        metaEl.textContent = name;
        metaEl.title = name;
        const actions = el("div", "mgq-actions");
        if (typeof UI !== "undefined" && UI.canTrimFile(job.file)) {
          const trimBtn = el("button", "mgq-icon-btn");
          trimBtn.type = "button";
          trimBtn.title = "Trim in editor";
          trimBtn.setAttribute("aria-label", "Trim in editor");
          trimBtn.append(makeIcon("scissors"));
          trimBtn.addEventListener("click", e => {
            e.stopPropagation();
            onAction("trim", job);
          });
          actions.append(trimBtn);
        }
        const folderBtn = el("button", "mgq-icon-btn");
        folderBtn.type = "button";
        folderBtn.title = "Show in folder";
        folderBtn.setAttribute("aria-label", "Show in folder");
        folderBtn.append(makeIcon("folder"));
        folderBtn.addEventListener("click", e => {
          e.stopPropagation();
          onAction("folder", job);
        });
        const removeBtn = el("button", "mgq-icon-btn");
        removeBtn.type = "button";
        removeBtn.title = "Remove from list";
        removeBtn.setAttribute("aria-label", "Remove from list");
        removeBtn.append(makeIcon("x"));
        removeBtn.addEventListener("click", e => {
          e.stopPropagation();
          onAction("remove", job);
        });
        actions.append(folderBtn, removeBtn);
        row.append(actions);
        card.append(row);
      } else {
        badge.classList.add("is-failed");
        badge.append(makeIcon("alert"));
        titleEl.textContent = name;
        titleEl.title = name;
        metaEl.classList.add("is-error");
        const errLabel = job.status === "incomplete"
          ? `${job.included || 0} of ${job.total || 0} ready`
          : (job.error || "Download failed");
        metaEl.textContent = job.status === "interrupted" ? `Interrupted · ${errLabel}` : `Failed · ${errLabel}`;
        metaEl.title = errLabel;
        const actions = el("div", "mgq-actions");
        const retryBtn = el("button", "mgq-pill-retry", "Retry");
        retryBtn.type = "button";
        retryBtn.addEventListener("click", e => {
          e.stopPropagation();
          onAction("retry", job);
        });
        const removeBtn = el("button", "mgq-icon-btn");
        removeBtn.type = "button";
        removeBtn.title = "Remove from list";
        removeBtn.setAttribute("aria-label", "Remove from list");
        removeBtn.append(makeIcon("x"));
        removeBtn.addEventListener("click", e => {
          e.stopPropagation();
          onAction("remove", job);
        });
        actions.append(retryBtn, removeBtn);
        row.append(actions);
        card.append(row);
      }

      return { card, refs };
    }

    function render(jobs = []) {
      const nextIds = new Set(jobs.map(j => j.id));

      // Remove rows no longer present.
      for (const [id, entry] of [...rows.entries()]) {
        if (!nextIds.has(id)) {
          rows.delete(id);
          entry.wrap.classList.add("is-leaving");
          setTimeout(() => {
            entry.wrap.remove();
            updateScrollFade(container, fadeTop, fadeBottom);
          }, 220);
        }
      }

      if (!jobs.length) {
        if (!container.querySelector(".mgq-empty")) {
          const empty = el("div", "mgq-empty");
          const iconBox = el("div", "mgq-badge is-queued");
          iconBox.append(makeIcon("download"));
          empty.append(iconBox, el("p", "mgq-empty-title", emptyText), el("p", "mgq-empty-sub", emptySub));
          container.replaceChildren(empty);
        }
        updateScrollFade(container, fadeTop, fadeBottom);
        return;
      }

      const emptyEl = container.querySelector(".mgq-empty");
      if (emptyEl) emptyEl.remove();

      let cursor = container.firstElementChild;
      for (const job of jobs) {
        const vstate = visualState(job);
        const existing = rows.get(job.id);
        if (existing) {
          if (existing.state === vstate) {
            // In-place update: never replay CSS animations!
            const name = displayName(job);
            if (vstate === "downloading") {
              const pct = Math.max(0, Math.min(100, Number(job.percent) || 0));
              const pctLabel = Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;
              existing.refs.titleEl.textContent = name;
              existing.refs.titleEl.title = name;
              existing.refs.metaEl.textContent = job.speed ? `${pctLabel} ${job.speed}` : pctLabel;
              if (existing.refs.barFill) existing.refs.barFill.style.width = `${pct}%`;
            } else if (vstate === "starting" || vstate === "finishing" || vstate === "queued") {
              existing.refs.titleEl.textContent = name;
              existing.refs.titleEl.title = name;
              if (vstate === "starting" && typeof job.progress === "string" && job.progress.startsWith("Collecting")) {
                existing.refs.metaEl.textContent = job.progress;
              }
            }
          } else {
            const { card, refs } = buildCard(job, vstate);
            existing.inner.replaceChildren(card);
            existing.card = card;
            existing.refs = refs;
            existing.state = vstate;
          }
          if (existing.wrap !== cursor) {
            container.insertBefore(existing.wrap, cursor);
          } else {
            cursor = cursor.nextElementSibling;
          }
        } else {
          const wrap = el("div", "mgq-item-wrap is-entering");
          wrap.setAttribute("role", "listitem");
          wrap.dataset.itemId = job.id;
          const inner = el("div", "mgq-item-inner");
          const { card, refs } = buildCard(job, vstate);
          inner.append(card);
          wrap.append(inner);
          container.insertBefore(wrap, cursor);
          rows.set(job.id, { wrap, inner, card, refs, state: vstate });
          requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.remove("is-entering")));
        }
      }
      requestAnimationFrame(() => updateScrollFade(container, fadeTop, fadeBottom));
    }

    return { render };
  }

  return { makeIcon, displayName, summarize, wireConfirmCancelAll, createListController };
})();
