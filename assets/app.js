(() => {
  const root = document.documentElement;
  const base = document.body.dataset.base || "./";
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };

  // ---- Theme ----
  document.querySelector(".theme-toggle")?.addEventListener("click", () => {
    const current = root.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = current === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    store.set("theme", next);
  });

  // ---- Copy buttons ----
  document.querySelectorAll(".code").forEach((block) => {
    const btn = block.querySelector(".copy");
    btn?.addEventListener("click", async () => {
      const text = block.querySelector("pre").innerText;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = "Copied ✓";
      } catch {
        btn.textContent = "Press ⌘C";
      }
      btn.classList.add("done");
      setTimeout(() => { btn.textContent = "Copy"; btn.classList.remove("done"); }, 1600);
    });
  });

  // ---- TOC: mobile toggle + scroll spy + reading progress ----
  const toc = document.querySelector(".toc");
  if (toc) {
    const toggle = toc.querySelector(".toc-toggle");
    toggle.addEventListener("click", () => {
      const open = toc.classList.toggle("open");
      toggle.setAttribute("aria-expanded", open);
    });
    toc.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => {
      toc.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
    }));

    const links = new Map([...toc.querySelectorAll("a")].map((a) => [a.getAttribute("href").slice(1), a]));
    const heads = [...document.querySelectorAll(".prose h2[id], .prose h3[id]")].filter((h) => links.has(h.id));
    const bar = document.querySelector(".read-progress span");
    let ticking = false;
    const update = () => {
      ticking = false;
      const y = scrollY + 120;
      let active = heads[0];
      for (const h of heads) { if (h.offsetTop <= y) active = h; else break; }
      links.forEach((a) => a.classList.remove("active"));
      if (active) links.get(active.id)?.classList.add("active");
      const max = document.documentElement.scrollHeight - innerHeight;
      if (bar) bar.style.width = `${Math.min(100, (scrollY / Math.max(1, max)) * 100)}%`;
    };
    addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    update();
  }

  // ---- Glossary filter ----
  const gf = document.querySelector(".gloss-filter");
  if (gf) {
    gf.addEventListener("input", () => {
      const q = gf.value.trim().toLowerCase();
      document.querySelectorAll(".gloss-group").forEach((g) => {
        let any = false;
        g.querySelectorAll(".gloss-item").forEach((it) => {
          const hit = !q || it.textContent.toLowerCase().includes(q);
          it.hidden = !hit;
          any ||= hit;
        });
        g.hidden = !any;
      });
    });
  }

  // ---- Search ----
  const modal = document.querySelector(".search");
  const input = modal.querySelector("input");
  const list = modal.querySelector(".search-results");
  let index = null;
  let sel = 0;

  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const loadIndex = async () => {
    if (index) return index;
    try { index = await (await fetch(`${base}search.json`)).json(); } catch { index = []; }
    return index;
  };
  const open = async () => {
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    input.value = "";
    input.focus();
    await loadIndex();
    render("");
  };
  const close = () => { modal.hidden = true; document.body.style.overflow = ""; };

  function snippet(text, terms) {
    const lower = text.toLowerCase();
    let at = -1;
    for (const t of terms) { at = lower.indexOf(t); if (at >= 0) break; }
    let s = at > 40 ? "…" + text.slice(at - 40, at + 120) : text.slice(0, 160);
    if (text.length > 160) s += "…";
    s = esc(s);
    for (const t of terms) if (t.length > 1) s = s.replace(new RegExp(`(${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"), "<mark>$1</mark>");
    return s;
  }

  function render(q) {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    let results;
    if (!terms.length) {
      results = index.filter((r) => /^\d+\./.test(r.t)).slice(0, 12);
    } else {
      results = index
        .map((r) => {
          const t = r.t.toLowerCase(), x = r.x.toLowerCase();
          let score = 0;
          for (const term of terms) {
            if (t.includes(term)) score += 10;
            else if (x.includes(term)) score += 2;
            else return null;
          }
          return { r, score };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score)
        .slice(0, 20)
        .map((o) => o.r);
    }
    sel = 0;
    list.innerHTML = results.length
      ? results.map((r, i) => `<li><a href="${base}${r.u}" class="${i === 0 ? "sel" : ""}"><span class="sr-week">${esc(r.n)} · ${esc(r.w)}</span><span class="sr-title">${esc(r.t)}</span>${r.x ? `<span class="sr-snip">${snippet(r.x, terms)}</span>` : ""}</a></li>`).join("")
      : `<li class="search-empty">No matches for “${esc(q)}”.</li>`;
  }

  input.addEventListener("input", () => render(input.value));
  input.addEventListener("keydown", (e) => {
    const items = [...list.querySelectorAll("a")];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      items[sel]?.classList.remove("sel");
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[sel].classList.add("sel");
      items[sel].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && items[sel]) {
      e.preventDefault();
      close();
      location.href = items[sel].href;
    }
  });
  list.addEventListener("click", (e) => { if (e.target.closest("a")) close(); });
  modal.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", close));
  document.querySelector(".search-open")?.addEventListener("click", open);
  addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
    if ((e.key === "/" && !typing) || (e.key === "k" && (e.metaKey || e.ctrlKey))) { e.preventDefault(); open(); }
    else if (e.key === "Escape" && !modal.hidden) close();
  });

  // ---- Reactions (Supabase) ----
  const cfg = window.SITE_CONFIG || {};
  const REACTIONS = [
    ["like", "👍", "Helpful"],
    ["love", "❤️", "Loved it"],
    ["fire", "🔥", "Great"],
    ["idea", "💡", "Insightful"],
    ["mind", "🤯", "Mind-blown"],
  ];
  const box = document.querySelector(".reactions");
  if (box && cfg.supabase) {
    const page = box.dataset.page;
    const row = box.querySelector(".rx-row");
    const api = cfg.supabase.url.replace(/\/$/, "") + "/rest/v1";
    const headers = { apikey: cfg.supabase.anonKey, Authorization: "Bearer " + cfg.supabase.anonKey, "Content-Type": "application/json" };
    const mineKey = "rx:" + page;
    let mine = new Set();
    try { mine = new Set(JSON.parse(store.get(mineKey) || "[]")); } catch {}
    const counts = Object.fromEntries(REACTIONS.map(([id]) => [id, 0]));

    row.innerHTML = REACTIONS.map(([id, emoji, label]) =>
      `<button class="rx" type="button" data-id="${id}" aria-pressed="false"><span class="rx-e" aria-hidden="true">${emoji}</span><span class="rx-n">0</span><span class="rx-l">${label}</span></button>`
    ).join("");
    const paint = () => row.querySelectorAll(".rx").forEach((b) => {
      const id = b.dataset.id;
      b.setAttribute("aria-pressed", mine.has(id));
      b.querySelector(".rx-n").textContent = counts[id];
    });
    paint();

    fetch(`${api}/reactions?page=eq.${encodeURIComponent(page)}&select=emoji,count`, { headers })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((rows) => { rows.forEach((r) => { if (r.emoji in counts) counts[r.emoji] = r.count; }); paint(); box.hidden = false; })
      .catch(() => { /* backend unreachable: keep the section hidden */ });

    row.addEventListener("click", async (e) => {
      const btn = e.target.closest(".rx");
      if (!btn || btn.disabled) return;
      const id = btn.dataset.id;
      const on = !mine.has(id);
      const delta = on ? 1 : -1;
      btn.disabled = true;
      on ? mine.add(id) : mine.delete(id);
      counts[id] = Math.max(0, counts[id] + delta);
      paint();
      try {
        const res = await fetch(`${api}/rpc/react`, { method: "POST", headers, body: JSON.stringify({ p_page: page, p_emoji: id, p_delta: delta }) });
        if (!res.ok) throw new Error(res.status);
        const real = await res.json();
        if (typeof real === "number") counts[id] = real;
        store.set(mineKey, JSON.stringify([...mine]));
      } catch {
        on ? mine.delete(id) : mine.add(id); // roll back
        counts[id] = Math.max(0, counts[id] - delta);
      }
      btn.disabled = false;
      paint();
    });
  }

  // ---- Reader count (GoatCounter public counter) ----
  const views = document.querySelector("[data-views]");
  if (views && cfg.goatcounter) {
    const path = location.pathname.replace(/index\.html$/, "");
    fetch(`https://${cfg.goatcounter}.goatcounter.com/counter/${encodeURIComponent(path)}.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d) => {
        const n = parseInt(String(d.count).replace(/[^\d]/g, ""), 10);
        if (!n) return;
        views.textContent = `${n.toLocaleString()} reader${n === 1 ? "" : "s"}`;
        views.hidden = false;
      })
      .catch(() => {});
  }
})();
