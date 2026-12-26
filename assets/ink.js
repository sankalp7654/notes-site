// Live annotation layer: draw / highlight / laser / erase over the notes with a stylus.
// Pen + mouse draw, fingers scroll (with palm rejection while the pen is down).
// Strokes are anchored to the content column so they scroll with the text.
(() => {
  const toggle = document.querySelector(".ink-toggle");
  if (!toggle) return;
  const anchorEl = document.querySelector(".note-layout") || document.querySelector("main") || document.body;
  const KEY = "ink:" + location.pathname;

  const COLORS = [
    ["ink", null, "Ink"],
    ["yellow", "#facc15", "Yellow"],
    ["green", "#16a34a", "Green"],
    ["red", "#e11d48", "Red"],
    ["blue", "#2563eb", "Blue"],
    ["magenta", "#c026d3", "Magenta"],
  ];
  const SIZES = { pen: [2, 3.5, 6], hl: [14, 22, 32], laser: [4, 6, 9], eraser: [10, 20, 36] };
  const LASER_MS = 1100;

  const svg = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    cursor: svg('<path d="M5 3l14 7-6 2-2 6z"/>'),
    pen: svg('<path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 6l3 3"/>'),
    hl: svg('<path d="M9 15l-4 4h6l1-1"/><path d="M9 15l8-11 4 3-8 11z"/>'),
    laser: svg('<circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>'),
    eraser: svg('<path d="M7 21h11"/><path d="M3.5 14.5l9-9a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8L12 18H7z"/><path d="M8 10l6 6"/>'),
    undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
    clear: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
    target: svg('<circle cx="12" cy="12" r="8"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>'),
    grip: `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>`,
  };

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };

  // ---- State ----
  let strokes = [];
  try { strokes = (JSON.parse(store.get(KEY) || "{}").s || []).filter((s) => s && Array.isArray(s.p)); } catch {}
  const history = [];
  let lasers = [];
  let open = false;
  let tool = "pen";
  let color = "green";
  let size = 1;
  let current = null;      // stroke being drawn
  let predicted = [];      // browser-predicted next points (drawn, never saved) to hide lag
  let hover = null;        // [clientX, clientY] of a hovering pen, after calibration
  // Per-device pen offset in CSS px, added to every pen coordinate. Set by "Calibrate stylus".
  const CAL_KEY = "ink:cal";
  let cal = [0, 0];
  try { const c = JSON.parse(store.get(CAL_KEY) || "null"); if (Array.isArray(c) && c.every(Number.isFinite)) cal = c; } catch {}
  let erasing = null;      // { before, removed }
  let penDown = false, lastPenAt = 0;
  let pan = null, momentum = 0;

  // ---- DOM ----
  const canvas = document.createElement("canvas");
  canvas.className = "ink-canvas";
  canvas.setAttribute("aria-hidden", "true");
  // Plain transparent canvas. Do NOT use { desynchronized: true } here: on some Android/Chrome GPUs it
  // renders this full-screen overlay as opaque black and hides the whole page.
  const ctx = canvas.getContext("2d");
  const bar = document.createElement("div");
  bar.className = "ink-bar";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Annotation tools");
  bar.hidden = true;
  const tb = (id, label, icon, cls = "") => `<button type="button" class="ink-btn ${cls}" data-act="${id}" aria-label="${label}" title="${label}">${icon}</button>`;
  bar.innerHTML =
    `<button type="button" class="ink-btn ink-grip" aria-label="Drag to move toolbar" title="Drag to move toolbar">${I.grip}</button>` +
    tb("cursor", "Interact with page", I.cursor) +
    tb("pen", "Pen", I.pen) +
    tb("hl", "Highlighter", I.hl) +
    tb("laser", "Laser pointer (fades)", I.laser) +
    tb("eraser", "Eraser", I.eraser) +
    `<span class="ink-sep"></span>` +
    COLORS.map(([id, , label]) => `<button type="button" class="ink-swatch" data-color="${id}" aria-label="${label}" title="${label}"><span></span></button>`).join("") +
    `<span class="ink-sep"></span>` +
    `<button type="button" class="ink-btn ink-size" data-act="size" aria-label="Stroke size" title="Stroke size"><span></span></button>` +
    tb("undo", "Undo", I.undo) +
    tb("clear", "Clear all drawings", I.clear) +
    tb("calibrate", "Calibrate stylus", I.target) +
    `<span class="ink-sep"></span>` +
    tb("close", "Close annotation tools", I.close);
  bar.querySelectorAll(".ink-swatch").forEach((b) => {
    const c = COLORS.find(([id]) => id === b.dataset.color);
    b.querySelector("span").style.background = c[1] || "var(--ink)";
  });
  document.body.append(canvas, bar);

  // ---- Helpers ----
  const resolve = (c) => (c === "ink" ? getComputedStyle(document.documentElement).getPropertyValue("--ink").trim() || "#1b1a17" : (COLORS.find(([id]) => id === c)?.[1] || c));
  const origin = () => { const r = anchorEl.getBoundingClientRect(); return [r.left, r.top]; };
  const penXY = (e) => (e.pointerType === "pen" ? [e.clientX + cal[0], e.clientY + cal[1]] : [e.clientX, e.clientY]);
  const toLocal = (e) => { const [ox, oy] = origin(), [cx, cy] = penXY(e); return [Math.round((cx - ox) * 10) / 10, Math.round((cy - oy) * 10) / 10]; };
  const bbox = (s) => {
    if (s._b && s._b.n === s.p.length) return s._b;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < s.p.length; i += 2) { const x = s.p[i], y = s.p[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const pad = s.w / 2;
    return (s._b = { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad, n: s.p.length });
  };
  const snapshot = () => { history.push(strokes.slice()); if (history.length > 100) history.shift(); };
  let saveT = 0;
  const save = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      if (!strokes.length) return store.del(KEY);
      store.set(KEY, JSON.stringify({ v: 1, s: strokes.map(({ t, c, w, p }) => ({ t, c, w, p })) }));
    }, 300);
  };

  // ---- Rendering ----
  let dpr = 1;
  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    // Size in px from innerWidth/innerHeight (not 100vh): on mobile browsers 100vh ignores the
    // address bar, which stretched the canvas and drew ink below the pen tip.
    canvas.style.width = innerWidth + "px";
    canvas.style.height = innerHeight + "px";
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    place();
    draw();
  };
  function path(s, ox, oy) {
    const p = s.p;
    ctx.beginPath();
    ctx.moveTo(p[0] + ox, p[1] + oy);
    if (p.length <= 2) { ctx.lineTo(p[0] + ox + 0.01, p[1] + oy); return; }
    let i = 2;
    for (; i < p.length - 2; i += 2) {
      const mx = (p[i] + p[i + 2]) / 2, my = (p[i + 1] + p[i + 3]) / 2;
      ctx.quadraticCurveTo(p[i] + ox, p[i + 1] + oy, mx + ox, my + oy);
    }
    ctx.lineTo(p[i] + ox, p[i + 1] + oy);
  }
  function paint(s, ox, oy, alpha = 1) {
    ctx.globalAlpha = (s.t === "hl" ? 0.38 : 1) * alpha;
    ctx.lineWidth = s.w;
    ctx.lineCap = s.t === "hl" ? "butt" : "round";
    ctx.lineJoin = "round";
    if (s.t === "laser") {
      ctx.strokeStyle = "#ff2d55";
      ctx.shadowColor = "#ff2d55";
      ctx.shadowBlur = 12;
      path(s, ox, oy); ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(255,255,255,.85)";
      ctx.lineWidth = Math.max(1, s.w / 3);
      path(s, ox, oy); ctx.stroke();
      return;
    }
    ctx.strokeStyle = resolve(s.c);
    path(s, ox, oy); ctx.stroke();
  }
  let raf = 0;
  const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [ox, oy] = origin();
    const vx0 = -ox, vy0 = -oy, vx1 = innerWidth - ox, vy1 = innerHeight - oy;
    const visible = (s) => { const b = bbox(s); return b.x1 >= vx0 && b.x0 <= vx1 && b.y1 >= vy0 && b.y0 <= vy1; };
    // Highlighter strokes first so pen ink sits on top of them.
    for (const s of strokes) if (s.t === "hl" && visible(s)) paint(s, ox, oy);
    for (const s of strokes) if (s.t !== "hl" && visible(s)) paint(s, ox, oy);
    if (current) paint(predicted.length ? { ...current, p: current.p.concat(predicted) } : current, ox, oy);
    if (hover && !current && !erasing) {
      const r = tool === "eraser" ? SIZES.eraser[size] / 2 : Math.max(2.5, SIZES[tool]?.[size] / 2 || 3);
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      ctx.arc(hover[0], hover[1], r, 0, Math.PI * 2);
      if (tool === "eraser") { ctx.lineWidth = 1.5; ctx.strokeStyle = resolve("ink"); ctx.stroke(); }
      else { ctx.fillStyle = tool === "laser" ? "#ff2d55" : resolve(color); ctx.fill(); }
    }
    if (lasers.length) {
      const now = performance.now();
      lasers = lasers.filter((l) => !l.end || now - l.end < LASER_MS);
      for (const l of lasers) paint(l, ox, oy, l.end ? 1 - (now - l.end) / LASER_MS : 1);
      if (lasers.some((l) => l.end)) schedule();
    }
    ctx.globalAlpha = 1;
  }

  // ---- Eraser ----
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }
  function eraseAt(x, y) {
    const r = SIZES.eraser[size] / 2;
    const keep = strokes.filter((s) => {
      const b = bbox(s);
      if (x < b.x0 - r || x > b.x1 + r || y < b.y0 - r || y > b.y1 + r) return true;
      const lim = r + s.w / 2, p = s.p;
      if (p.length <= 2) return Math.hypot(x - p[0], y - p[1]) > lim;
      for (let i = 0; i < p.length - 2; i += 2) if (segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= lim) return false;
      return true;
    });
    if (keep.length !== strokes.length) { strokes = keep; erasing.removed = true; schedule(); }
  }

  // ---- Pointer input ----
  const isEraserButton = (e) => (e.buttons & 32) || (e.pointerType === "pen" && (e.buttons & 2));

  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") {
      // Fingers scroll the page; ignore palms while (or right after) the pen is down.
      if (penDown || performance.now() - lastPenAt < 500 || pan) return;
      momentum = 0;
      pan = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), vx: 0, vy: 0 };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.pointerType === "pen") { penDown = true; pan = null; }
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const mode = isEraserButton(e) ? "eraser" : tool;
    const [x, y] = toLocal(e);
    if (mode === "eraser") {
      erasing = { before: strokes.slice(), removed: false, id: e.pointerId };
      eraseAt(x, y);
    } else {
      current = { t: mode, c: color, w: SIZES[mode][size], p: [x, y], id: e.pointerId };
      schedule();
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (pan && e.pointerId === pan.id) {
      const now = performance.now(), dt = Math.max(1, now - pan.t);
      const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
      window.scrollBy({ left: -dx, top: -dy, behavior: "instant" });
      pan.vx = 0.8 * (-dx / dt) + 0.2 * pan.vx;
      pan.vy = 0.8 * (-dy / dt) + 0.2 * pan.vy;
      Object.assign(pan, { x: e.clientX, y: e.clientY, t: now });
      return;
    }
    if (e.pointerType === "pen" && !current && !erasing) { hover = penXY(e); schedule(); }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    if (erasing && e.pointerId === erasing.id) {
      for (const ev of evs.length ? evs : [e]) eraseAt(...toLocal(ev));
    } else if (current && e.pointerId === current.id) {
      for (const ev of evs.length ? evs : [e]) {
        const [x, y] = toLocal(ev), p = current.p;
        if (Math.hypot(x - p[p.length - 2], y - p[p.length - 1]) >= 0.8) p.push(x, y);
      }
      predicted = current.t === "laser" ? [] : (e.getPredictedEvents?.() || []).slice(0, 2).flatMap((ev) => toLocal(ev));
      draw(); // draw now rather than next frame: one frame less lag behind the pen
    }
  });

  canvas.addEventListener("pointerleave", (e) => { if (e.pointerType === "pen") { hover = null; schedule(); } });
  const finish = (e) => {
    predicted = [];
    if (pan && e.pointerId === pan.id) {
      const { vx, vy } = pan;
      pan = null;
      if (e.type === "pointerup" && Math.hypot(vx, vy) > 0.2) glide(vx * 16, vy * 16);
      return;
    }
    if (e.pointerType === "pen") { penDown = false; lastPenAt = performance.now(); }
    if (erasing && e.pointerId === erasing.id) {
      if (erasing.removed) { history.push(erasing.before); save(); }
      erasing = null;
    } else if (current && e.pointerId === current.id) {
      const s = current;
      current = null;
      delete s.id;
      if (s.t === "laser") { s.end = performance.now(); lasers.push(s); }
      else { snapshot(); strokes.push(s); save(); }
      schedule();
    }
  };
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", finish);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  function glide(vx, vy) {
    const id = ++momentum;
    const step = () => {
      if (id !== momentum) return;
      vx *= 0.94; vy *= 0.94;
      if (Math.hypot(vx, vy) < 0.5) return;
      window.scrollBy({ left: vx, top: vy, behavior: "instant" });
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ---- Toolbar position: drag the grip; it snaps to the nearest screen edge ----
  const POS_KEY = "ink:bar";
  let dock = { edge: "left", pos: 0.5 };
  try { const d = JSON.parse(store.get(POS_KEY) || "null"); if (d && ["left", "right", "top", "bottom"].includes(d.edge)) dock = { edge: d.edge, pos: Math.min(1, Math.max(0, +d.pos || 0.5)) }; } catch {}
  function place() {
    if (bar.hidden) return;
    const W = innerWidth, H = innerHeight, m = 12;
    const topSafe = (document.querySelector(".topbar")?.getBoundingClientRect().bottom || 0) + 8;
    bar.dataset.dock = dock.edge;
    const r = bar.getBoundingClientRect();
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    let x, y;
    if (dock.edge === "left" || dock.edge === "right") {
      x = dock.edge === "left" ? m : W - r.width - m;
      y = clamp(dock.pos * H - r.height / 2, Math.min(topSafe, H - r.height - m), H - r.height - m);
    } else {
      y = dock.edge === "top" ? topSafe : H - r.height - m;
      x = clamp(dock.pos * W - r.width / 2, m, W - r.width - m);
    }
    bar.style.left = Math.max(0, x) + "px";
    bar.style.top = Math.max(0, y) + "px";
  }
  const grip = bar.querySelector(".ink-grip");
  let dragId = null;
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    dragId = e.pointerId;
    grip.setPointerCapture(e.pointerId);
    bar.classList.add("dragging");
  });
  grip.addEventListener("pointermove", (e) => {
    if (e.pointerId !== dragId) return;
    const W = innerWidth, H = innerHeight, x = e.clientX, y = e.clientY;
    const d = { left: x, right: W - x, top: y, bottom: H - y };
    const edge = Object.keys(d).reduce((a, b) => (d[b] < d[a] ? b : a));
    dock = { edge, pos: edge === "left" || edge === "right" ? y / H : x / W };
    place();
  });
  const endDrag = (e) => {
    if (e.pointerId !== dragId) return;
    dragId = null;
    bar.classList.remove("dragging");
    store.set(POS_KEY, JSON.stringify(dock));
  };
  grip.addEventListener("pointerup", endDrag);
  grip.addEventListener("pointercancel", endDrag);

  // ---- Toolbar ----
  function sync() {
    document.body.classList.toggle("inking", open && tool !== "cursor");
    bar.hidden = !open;
    place();
    toggle.setAttribute("aria-pressed", open);
    bar.querySelectorAll("[data-act]").forEach((b) => {
      const a = b.dataset.act;
      if (["cursor", "pen", "hl", "laser", "eraser"].includes(a)) b.setAttribute("aria-pressed", a === tool);
    });
    bar.querySelectorAll(".ink-swatch").forEach((b) => b.setAttribute("aria-pressed", b.dataset.color === color));
    bar.querySelector(".ink-size span").style.setProperty("--d", `${[5, 9, 14][size]}px`);
    bar.querySelector('[data-act="undo"]').disabled = !history.length;
    bar.querySelector('[data-act="clear"]').disabled = !strokes.length;
  }
  function setOpen(v) {
    open = v;
    if (!open) { current = null; erasing = null; pan = null; }
    sync();
    schedule();
  }

  bar.addEventListener("click", (e) => {
    const sw = e.target.closest(".ink-swatch");
    if (sw) {
      color = sw.dataset.color;
      if (tool === "eraser" || tool === "cursor" || tool === "laser") tool = color === "yellow" ? "hl" : "pen";
      return sync();
    }
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const a = b.dataset.act;
    if (["cursor", "pen", "hl", "laser", "eraser"].includes(a)) {
      tool = a;
      if (a === "hl" && color === "ink") color = "yellow";
    } else if (a === "size") size = (size + 1) % 3;
    else if (a === "undo") { if (history.length) { strokes = history.pop(); save(); schedule(); } }
    else if (a === "clear") { if (strokes.length) { snapshot(); strokes = []; save(); schedule(); } }
    else if (a === "close") return setOpen(false);
    else if (a === "calibrate") return calibrate();
    sync();
  });
  // Keep stroke changes reflected in undo/clear button states.
  canvas.addEventListener("pointerup", () => setTimeout(sync));

  // ---- Stylus calibration: tap the centre of 5 targets; the average miss becomes the offset ----
  function calibrate() {
    const T = [[0.5, 0.5], [0.2, 0.25], [0.8, 0.25], [0.2, 0.78], [0.8, 0.78]];
    const ov = document.createElement("div");
    ov.className = "ink-cal";
    ov.innerHTML = `<div class="ink-cal-card"><strong>Calibrate stylus</strong><p>Tap the centre of each target with the pen tip. <span class="ink-cal-step"></span></p><p class="ink-cal-now"></p><div class="ink-cal-actions"><button type="button" data-cal="reset">Reset to zero</button><button type="button" data-cal="cancel">Cancel</button></div></div><div class="ink-cal-target" aria-hidden="true"></div>`;
    document.body.append(ov);
    const target = ov.querySelector(".ink-cal-target"), step = ov.querySelector(".ink-cal-step");
    ov.querySelector(".ink-cal-now").textContent = `Current offset: ${cal[0].toFixed(1)} px across, ${cal[1].toFixed(1)} px down.`;
    const hits = [];
    let i = 0;
    const show = () => {
      target.style.left = T[i][0] * innerWidth + "px";
      target.style.top = T[i][1] * innerHeight + "px";
      step.textContent = `(${i + 1} of ${T.length})`;
    };
    const done = (msg) => { ov.remove(); if (msg) flash(msg); };
    ov.addEventListener("click", (e) => {
      const b = e.target.closest("[data-cal]");
      if (!b) return;
      if (b.dataset.cal === "reset") { cal = [0, 0]; store.del(CAL_KEY); done("Stylus offset reset"); }
      else done();
    });
    ov.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".ink-cal-card")) return;
      e.preventDefault();
      const tx = T[i][0] * innerWidth, ty = T[i][1] * innerHeight;
      const dx = tx - e.clientX, dy = ty - e.clientY;
      if (Math.hypot(dx, dy) > 80) return; // a stray tap, not an attempt at this target
      hits.push([dx, dy]);
      if (++i < T.length) return show();
      const med = (a) => { const v = a.slice().sort((x, y) => x - y); return v[v.length >> 1]; };
      cal = [Math.round(med(hits.map((h) => h[0])) * 10) / 10, Math.round(med(hits.map((h) => h[1])) * 10) / 10];
      store.set(CAL_KEY, JSON.stringify(cal));
      done(`Stylus calibrated: ${cal[0]} px across, ${cal[1]} px down`);
    });
    show();
  }
  function flash(msg) {
    const t = document.createElement("div");
    t.className = "ink-toast";
    t.textContent = msg;
    document.body.append(t);
    setTimeout(() => t.remove(), 2600);
  }

  toggle.addEventListener("click", () => setOpen(!open));
  addEventListener("keydown", (e) => {
    if (!open) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (history.length) { strokes = history.pop(); save(); schedule(); sync(); }
    }
  });

  // ---- Redraw triggers ----
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", resize);
  window.visualViewport?.addEventListener("resize", resize);
  new ResizeObserver(schedule).observe(anchorEl);
  new MutationObserver(schedule).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", schedule);

  resize();
  sync();
})();
