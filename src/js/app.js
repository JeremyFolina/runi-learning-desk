// App shell: routing, rendering, and one place that wires every click,
// form and change to the handlers registered by components.
(function () {
  const U = SH.utils;
  const st = SH.store;
  const v = SH.view;

  v.page = v.page || "dash";

  // ---------- routing (bare #tokens only) ----------
  function fromHash() {
    const h = (location.hash || "").slice(1);
    if (h === "general" || h === "ask" || h === "write") v.page = h;
    else if (h.startsWith("c-")) {
      v.page = "course";
      v.courseId = h.slice(2);
    }
  }

  function toHash() {
    const token = v.page === "course" ? "c-" + v.courseId : v.page;
    try {
      history.replaceState(null, "", "#" + token);
    } catch {}
  }

  // ---------- render, keeping what the user is typing ----------
  function snapshotInputs(root) {
    const keep = {};
    root.querySelectorAll("input[id], textarea[id], select[id]").forEach((el) => {
      if (el.type === "checkbox") keep[el.id] = { checked: el.checked };
      else keep[el.id] = { value: el.value };
    });
    const a = document.activeElement;
    const focus = a && a.id && root.contains(a) ? { id: a.id, s: a.selectionStart, e: a.selectionEnd } : null;
    const results = document.getElementById("search-results")?.innerHTML || "";
    return { keep, focus, results };
  }

  function restoreInputs(root, snap) {
    Object.entries(snap.keep).forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (!el || !root.contains(el)) return;
      // inputs whose value comes from data keep the data's value unless focused
      if (el.dataset.change && (!snap.focus || snap.focus.id !== id)) return;
      if ("checked" in val) el.checked = val.checked;
      else el.value = val.value;
    });
    const sr = document.getElementById("search-results");
    if (sr && snap.results) sr.innerHTML = snap.results;
    if (snap.focus) {
      const el = document.getElementById(snap.focus.id);
      if (el) {
        el.focus();
        try {
          el.setSelectionRange(snap.focus.s, snap.focus.e);
        } catch {}
      }
    }
  }

  // ---------- paint: change only what changed, so pictures never reload or blink ----------
  const FIELD = /^(INPUT|TEXTAREA|SELECT)$/;

  function morph(from, to) {
    // a tool that draws into its own element (the handwriting page) is left alone
    if (from.hasAttribute("data-keep") && to.hasAttribute("data-keep")) return;
    if (from.isEqualNode(to)) return;
    for (const a of Array.from(from.attributes)) if (!to.hasAttribute(a.name)) from.removeAttribute(a.name);
    for (const a of Array.from(to.attributes)) if (from.getAttribute(a.name) !== a.value) from.setAttribute(a.name, a.value);
    morphKids(from, to);
  }

  function morphKids(from, to) {
    let a = from.firstChild;
    let b = to.firstChild;
    while (b) {
      const next = b.nextSibling;
      if (!a) {
        from.appendChild(b);
      } else {
        const after = a.nextSibling;
        const same = a.nodeType === b.nodeType && a.nodeName === b.nodeName;
        if (!same || (a.nodeType === 1 && (FIELD.test(a.nodeName) || a.id !== b.id) && !a.isEqualNode(b))) from.replaceChild(b, a);
        else if (a.nodeType === 1) morph(a, b);
        else if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue;
        a = after;
      }
      b = next;
    }
    while (a) {
      const after = a.nextSibling;
      from.removeChild(a);
      a = after;
    }
  }

  const painted = new WeakMap();
  function paint(root, html) {
    if (painted.get(root) === html) return;
    painted.set(root, html);
    const t = document.createElement("template");
    t.innerHTML = html;
    morphKids(root, t.content);
  }

  SH.render = function () {
    const side = U.$("#side");
    const main = U.$("#main");
    paint(side, SH.ui.sidebar());

    if (!st.ready()) {
      paint(main, v.page === "dash" ? SH.pages.skeleton() : '<div class="wrap stack"><div class="sk-card"></div><div class="sk-card"></div></div>');
      return;
    }

    const snap = snapshotInputs(main);
    let html = "";
    if (st.mode === "offline") {
      html += `<div class="wrap" style="padding-top:16px"><div class="status-alert" style="background:var(--warn-bg)"><p>הדף פתוח מחוץ ל-Claude, ולכן הוא לא מחובר לנתונים שלך. פתח אותו דרך claude.ai או באפליקציית Claude.</p></div></div>`;
    }
    const page = SH.pages[v.page] || SH.pages.dash;
    html += page();
    paint(main, html);
    document.body.classList.toggle("focus-mode", !!v.focus && v.page === "dash");
    restoreInputs(main, snap);
  };

  // ---------- navigation ----------
  SH.actions.go = (el) => {
    v.page = el.dataset.page || "dash";
    if (v.page === "course") v.courseId = el.dataset.id;
    v.tab = el.dataset.tab || "tasks";
    v.bellOpen = false;
    toHash();
    const show = () => {
      SH.render();
      window.scrollTo({ top: 0 });
    };
    // a short cross-fade between pages, where the browser has it
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (document.startViewTransition && !calm) document.startViewTransition(show);
    else show();
  };

  // ---------- event wiring ----------
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (!el) {
      if (v.bellOpen && !e.target.closest(".bell-wrap")) {
        v.bellOpen = false;
        SH.render();
      }
      return;
    }
    const fn = SH.actions[el.dataset.act];
    if (fn) {
      e.preventDefault();
      fn(el, e);
    }
  });

  document.addEventListener("submit", (e) => {
    const form = e.target.closest("[data-form]");
    if (!form) return;
    e.preventDefault();
    const data = {};
    new FormData(form).forEach((val, key) => (data[key] = val));
    const fn = SH.forms[form.dataset.form];
    if (fn) fn(data, form);
  });

  document.addEventListener("change", (e) => {
    const el = e.target.closest("[data-change]");
    if (!el) return;
    const fn = (SH.changes || {})[el.dataset.change];
    if (fn) fn(el);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && v.bellOpen) {
      v.bellOpen = false;
      SH.render();
    }
  });

  // ---------- pictures that failed to load are asked for again ----------
  // (the page keeps its <img> elements between paints, so a picture that failed once
  // would otherwise stay empty)
  const tries = new WeakMap();
  function retry(img) {
    const n = (tries.get(img) || 0) + 1;
    const src = img.getAttribute("src");
    if (!src || n > 4) return;
    tries.set(img, n);
    setTimeout(() => {
      if (img.isConnected && img.getAttribute("src") === src && !img.naturalWidth) img.src = src;
    }, 400 * n * n);
  }
  document.addEventListener("error", (e) => e.target?.tagName === "IMG" && retry(e.target), true);
  window.addEventListener("load", () => document.querySelectorAll("#main img").forEach((i) => i.complete && !i.naturalWidth && i.loading !== "lazy" && retry(i)));

  // ---------- start ----------
  let pending = false;
  function onChange() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      SH.render();
    });
  }

  fromHash();
  // the text libraries arrive after the page; draw summaries again once they are in
  window.addEventListener("load", onChange);
  st.prime();
  SH.render();
  st.init(onChange);
  SH.services.init(onChange);

  // refresh clocks and countdowns once a minute, unless the user is typing
  setInterval(() => {
    const a = document.activeElement;
    if (!a || !a.matches("input, textarea, select")) SH.render();
  }, 60000);
})();

// ---------- the logo as the icon of the installed Mac app ----------
(async function () {
  const use = window.claude?.use;
  const desktop = use ? await use("desktop").catch(() => null) : null;
  if (!desktop) return;
  try {
    const blob = await fetch("img/icon-512.png").then((r) => r.blob());
    const url = await new Promise((ok) => {
      const fr = new FileReader();
      fr.onload = () => ok(fr.result);
      fr.readAsDataURL(blob);
    });
    await desktop.app.dock.setIcon(url);
  } catch {}
})();
