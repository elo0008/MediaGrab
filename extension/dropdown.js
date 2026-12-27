/* Shared custom dropdown component — plain JS, zero remote assets. */
window.MGDropdown = (() => {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const openInstances = new Set();

  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  }

  function makeIcon(kind, cls) {
    const svg = svgEl("svg", {
      class: cls,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": kind === "check" ? "2.5" : kind === "chevron" ? "2.2" : "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    });
    if (kind === "chevron") {
      svg.append(svgEl("polyline", { points: "6 9 12 15 18 9" }));
    } else if (kind === "check") {
      svg.append(svgEl("polyline", { points: "20 6 9 17 4 12" }));
    } else if (kind === "video") {
      svg.append(
        svgEl("rect", { x: "2", y: "2", width: "20", height: "20", rx: "2.18", ry: "2.18" }),
        svgEl("line", { x1: "7", y1: "2", x2: "7", y2: "22" }),
        svgEl("line", { x1: "17", y1: "2", x2: "17", y2: "22" }),
        svgEl("line", { x1: "2", y1: "12", x2: "22", y2: "12" })
      );
    } else if (kind === "audio") {
      svg.append(
        svgEl("path", { d: "M9 18V5l12-2v13" }),
        svgEl("circle", { cx: "6", cy: "18", r: "3" }),
        svgEl("circle", { cx: "18", cy: "16", r: "3" })
      );
    }
    return svg;
  }

  function anyOpen() {
    return openInstances.size > 0;
  }

  function create({
    id = "",
    ariaLabel = "",
    labelledBy = "",
    variant = "simple", // "format" | "simple"
    compact = false,
    options = [],
    value = "",
    minMenuWidth = 0,
    onChange = null,
  } = {}) {
    const root = document.createElement("div");
    root.className = "mg-dd" + (compact ? " compact" : "");
    if (id) root.id = id;

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "mg-dd-trigger";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    if (ariaLabel) trigger.setAttribute("aria-label", ariaLabel);
    if (labelledBy) trigger.setAttribute("aria-labelledby", labelledBy);

    const left = document.createElement("span");
    left.className = "mg-dd-trigger-left";
    const labelEl = document.createElement("span");
    labelEl.className = "mg-dd-label";
    left.append(labelEl);

    const pillEl = variant === "format" ? document.createElement("span") : null;
    if (pillEl) {
      pillEl.className = "mg-dd-pill";
      left.append(pillEl);
    }
    const chevron = makeIcon("chevron", "mg-dd-chevron");
    trigger.append(left, chevron);
    root.append(trigger);

    const menu = document.createElement("div");
    menu.className = "mg-dd-menu" + (compact ? " compact" : "");
    menu.setAttribute("role", "listbox");
    menu.tabIndex = -1;
    menu.dataset.dir = "down";
    menu.hidden = true;
    if (ariaLabel) menu.setAttribute("aria-label", ariaLabel);

    let items = [];
    let optionNodes = [];
    let currentValue = "";
    let isOpen = false;
    let focusedIndex = 0;

    function syncTrigger() {
      const sel = items.find(o => o.value === currentValue) || items[0];
      labelEl.textContent = sel ? sel.label : "";
      if (pillEl) {
        if (sel?.category) {
          pillEl.textContent = sel.category;
          pillEl.hidden = false;
        } else {
          pillEl.hidden = true;
        }
      }
      optionNodes.forEach(({ el, opt }) => {
        const active = sel && opt.value === sel.value;
        el.setAttribute("aria-selected", String(Boolean(active)));
        el.classList.toggle("is-selected", Boolean(active));
      });
    }

    function setFocusIndex(idx) {
      optionNodes.forEach(n => n.el.classList.remove("is-focused"));
      if (!optionNodes.length) return;
      focusedIndex = ((idx % optionNodes.length) + optionNodes.length) % optionNodes.length;
      const target = optionNodes[focusedIndex].el;
      target.classList.add("is-focused");
      target.scrollIntoView({ block: "nearest" });
    }

    function positionMenu() {
      const rect = trigger.getBoundingClientRect();
      const gap = 8;
      const margin = 10;
      const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - gap - margin);
      const spaceAbove = Math.max(0, rect.top - gap - margin);
      menu.style.maxHeight = "";
      menu.style.minWidth = Math.max(rect.width, minMenuWidth || (variant === "format" ? 190 : rect.width)) + "px";
      menu.style.width = variant === "format"
        ? Math.max(rect.width, 190) + "px"
        : rect.width + "px";

      const measuredH = Math.min(340, menu.scrollHeight || 200);
      const openUp = spaceBelow < measuredH && spaceAbove > spaceBelow;
      const avail = openUp ? spaceAbove : spaceBelow;
      const maxH = Math.max(96, Math.min(340, avail));
      menu.style.maxHeight = maxH + "px";
      menu.dataset.dir = openUp ? "up" : "down";

      const menuW = Math.max(rect.width, parseFloat(menu.style.minWidth) || rect.width);
      let leftPos = rect.left;
      if (leftPos + menuW > window.innerWidth - margin) {
        leftPos = Math.max(margin, window.innerWidth - menuW - margin);
      }
      menu.style.left = leftPos + "px";

      if (openUp) {
        menu.style.top = "";
        menu.style.bottom = (window.innerHeight - rect.top + gap) + "px";
      } else {
        menu.style.bottom = "";
        menu.style.top = (rect.bottom + gap) + "px";
      }
    }

    function setOpen(next) {
      if (isOpen === next) return;
      isOpen = next;
      trigger.setAttribute("aria-expanded", String(isOpen));
      root.classList.toggle("is-open", isOpen);
      if (isOpen) {
        // Close any other open dropdown first.
        for (const other of [...openInstances]) {
          if (other !== api) other.close();
        }
        openInstances.add(api);
        if (!menu.parentElement) document.body.append(menu);
        menu.hidden = false;
        positionMenu();
        // Trigger CSS transition on next frame.
        void menu.offsetHeight;
        menu.classList.add("open");
        const selIdx = optionNodes.findIndex(n => n.opt.value === currentValue);
        setFocusIndex(selIdx >= 0 ? selIdx : 0);
      } else {
        openInstances.delete(api);
        menu.classList.remove("open");
        const ref = menu;
        setTimeout(() => {
          if (!isOpen && ref.parentElement) ref.hidden = true;
        }, 160);
      }
    }

    function choose(opt) {
      const changed = opt.value !== currentValue;
      currentValue = opt.value;
      syncTrigger();
      setOpen(false);
      trigger.focus();
      if (changed) {
        if (typeof onChange === "function") onChange(currentValue);
        if (typeof root.onchange === "function") root.onchange({ target: root });
        root.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }

    function setOptions(nextOptions, nextValue) {
      items = Array.isArray(nextOptions) ? nextOptions.slice() : [];
      optionNodes = [];
      menu.replaceChildren();
      let lastGroup = null;
      items.forEach(opt => {
        if (variant === "format" && opt.group && opt.group !== lastGroup) {
          if (lastGroup !== null) {
            const div = document.createElement("div");
            div.className = "mg-dd-divider";
            menu.append(div);
          }
          const gLabel = document.createElement("div");
          gLabel.className = "mg-dd-group-label";
          gLabel.textContent = opt.group;
          menu.append(gLabel);
          lastGroup = opt.group;
        }
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "mg-dd-option";
        btn.setAttribute("role", "option");
        btn.dataset.value = opt.value;
        const innerLeft = document.createElement("span");
        innerLeft.className = "mg-dd-opt-left";
        if (variant === "format" && opt.icon) {
          innerLeft.append(makeIcon(opt.icon, "mg-dd-opt-icon"));
        }
        const textSpan = document.createElement("span");
        textSpan.textContent = opt.label;
        textSpan.style.overflow = "hidden";
        textSpan.style.textOverflow = "ellipsis";
        textSpan.style.whiteSpace = "nowrap";
        innerLeft.append(textSpan);
        const check = makeIcon("check", "mg-dd-check");
        btn.append(innerLeft, check);

        const idx = optionNodes.length;
        btn.addEventListener("mouseenter", () => setFocusIndex(idx));
        btn.addEventListener("click", e => {
          e.stopPropagation();
          choose(opt);
        });
        menu.append(btn);
        optionNodes.push({ el: btn, opt });
      });

      if (nextValue !== undefined) currentValue = nextValue;
      else if (!items.some(o => o.value === currentValue)) currentValue = items[0]?.value || "";
      syncTrigger();
    }

    trigger.addEventListener("click", e => {
      e.stopPropagation();
      setOpen(!isOpen);
    });

    function handleKey(e) {
      if (e.key === "Escape") {
        if (isOpen) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          trigger.focus();
        }
        return;
      }
      if (e.key === "Tab") {
        if (isOpen) setOpen(false);
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        if (!isOpen) setOpen(true);
        else setFocusIndex(focusedIndex + 1);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        if (!isOpen) setOpen(true);
        else setFocusIndex(focusedIndex - 1);
        return;
      }
      if (e.key === "Home" && isOpen) {
        e.preventDefault();
        e.stopPropagation();
        setFocusIndex(0);
        return;
      }
      if (e.key === "End" && isOpen) {
        e.preventDefault();
        e.stopPropagation();
        setFocusIndex(optionNodes.length - 1);
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        if (!isOpen) setOpen(true);
        else if (optionNodes[focusedIndex]) choose(optionNodes[focusedIndex].opt);
      }
    }

    trigger.addEventListener("keydown", handleKey);
    menu.addEventListener("keydown", handleKey);

    document.addEventListener("keydown", e => {
      if (!isOpen || e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      trigger.focus();
    });

    document.addEventListener("mousedown", e => {
      if (!isOpen) return;
      if (!root.contains(e.target) && !menu.contains(e.target)) {
        setOpen(false);
      }
    });
    window.addEventListener("resize", () => {
      if (isOpen) positionMenu();
    });
    window.addEventListener("scroll", () => {
      if (isOpen) positionMenu();
    }, true);

    Object.defineProperty(root, "value", {
      get: () => currentValue,
      set: v => {
        currentValue = v;
        syncTrigger();
      },
    });

    const api = {
      el: root,
      trigger,
      menu,
      get value() { return currentValue; },
      set value(v) { currentValue = v; syncTrigger(); },
      setOptions,
      open: () => setOpen(true),
      close: () => setOpen(false),
      isOpen: () => isOpen,
      position: positionMenu,
    };

    setOptions(options, value);
    return api;
  }

  return { create, anyOpen };
})();
