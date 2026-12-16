// Handwriting page: the student draws each letter once (up to 3 shapes per letter),
// then any typed text becomes A4 pages in their own hand, exported as a PDF for
// Notability or GoodNotes. A photo of handwritten notes can also be turned into text.
// The letters are kept in the site's database (collection "handwriting", one document
// per character). The tool lives inside a host the page painter leaves alone (data-keep),
// so its canvases survive the site's re-renders.
(function () {
  const U = SH.utils;
  const st = SH.store;
  const GROUPS = [
    ["עברית", [..."אבגדהוזחטיכךלמםנןסעפףצץקרשת"]],
    ["ספרות", [..."0123456789"]],
    ["סימנים", [..."., :;?!-+=()/%"].filter((c) => c !== " ")],
    ["אנגלית", [..."abcdefghijklmnopqrstuvwxyz"]],
  ];
  const ALL = GROUPS.flatMap((g) => g[1]);
  const MAX_V = 3;
  const FONT = '"Amatic SC"';
  const W = 1240, H = 1754, RIGHT = W - 110, LEFT = 110, LH = 64, TOP = 196, S = 0.98, TXT = 60;
  const SAMPLE = `# סיכום מאקרו: מודל קיינס
במשק סגור בשיווי משקל, התוצר נקבע לפי הביקוש המצרפי: Y = C + I + G.
- מכפיל ההוצאה הוא 1/(1-b).
- הגדלה של G מגדילה את התוצר יותר מהסכום עצמו.
| משתנה | שינוי | השפעה על התוצר |
| הוצאות הממשלה | עולות | עולה |
| מסים | עולים | יורד |`;

  const m = {
    glyphs: new Map(), // ch -> [{cv, minX, maxX}]
    loaded: false,
    paper: "grid",
    ink: "#1d3fa8",
    seed: 7,
    cur: "א",
    pages: [],
    el: null,
    dl: null,
  };

  // ---------- letters ----------
  function measure(cv) {
    const d = cv.getContext("2d").getImageData(0, 0, 180, 180).data;
    let mn = 180, mx = -1;
    for (let x = 0; x < 180; x++)
      for (let y = 0; y < 180; y++)
        if (d[(y * 180 + x) * 4 + 3] > 40) {
          if (x < mn) mn = x;
          if (x > mx) mx = x;
          break;
        }
    return mx < 0 ? null : { minX: mn / 2, maxX: (mx + 1) / 2 };
  }
  function fromUrl(url) {
    return new Promise((res) => {
      const im = new Image();
      im.onload = () => {
        const cv = document.createElement("canvas");
        cv.width = cv.height = 180;
        cv.getContext("2d").drawImage(im, 0, 0, 180, 180);
        const b = measure(cv);
        res(b ? { cv, ...b } : null);
      };
      im.onerror = () => res(null);
      im.src = url;
    });
  }
  async function load() {
    if (m.loaded || m.loading) return;
    m.loading = true;
    const rows = await st.handwriting();
    for (const r of rows) {
      const vs = (await Promise.all((r.v || []).filter((u) => /^data:image\/png;base64,/.test(u)).map(fromUrl))).filter(Boolean);
      if (vs.length && ALL.includes(r.ch)) m.glyphs.set(r.ch, vs);
    }
    m.loaded = true;
    m.loading = false;
    if (m.el) {
      paintChars();
      paintPad();
      render();
    }
  }
  const docId = (ch) => "c" + ch.codePointAt(0);
  function save(ch) {
    const vs = m.glyphs.get(ch) || [];
    const p = st.put("handwriting/" + docId(ch), { ch, v: vs.map((g) => g.cv.toDataURL("image/png")) });
    if (p && p.catch) p.catch(() => U.toast("האות לא נשמרה. נסה שוב."));
  }

  // ---------- page layout ----------
  function rng(a) {
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const isHeb = (s) => /[א-ת]/.test(s);
  // "## title", "- item", **bold** and $math$ from Word, PDF or a chat answer
  function clean(line) {
    return line.replace(/\*\*|__|`/g, "").replace(/\$([^$]*)\$/g, "$1").replace(/\\(cdot|times)/g, "·").replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, "($1)/($2)").replace(/\\[a-zA-Z]+/g, "").replace(/[{}]/g, "");
  }
  function parse(text) {
    const out = [];
    text.split("\n").forEach((raw) => {
      const t = raw.trim();
      if (/^\|?\s*:?-{2,}/.test(t)) return; // table rule
      if (t.startsWith("|") && t.endsWith("|") && t.length > 2) {
        const cells = t.slice(1, -1).split("|").map((c) => clean(c.trim()));
        const last = out[out.length - 1];
        if (last && last.table) last.rows.push(cells);
        else out.push({ table: true, rows: [cells] });
        return;
      }
      const h = t.match(/^#{1,6}\s+(.*)/);
      if (h) return out.push({ text: clean(h[1]), title: true });
      const b = t.match(/^[-*•]\s+(.*)/);
      if (b) return out.push({ text: "• " + clean(b[1]) });
      const n = t.match(/^(\d+)[.)]\s+(.*)/);
      if (n) return out.push({ text: n[1] + ". " + clean(n[2]) });
      out.push({ text: clean(t) });
    });
    return out;
  }

  function render() {
    if (!m.el) return;
    const ta = m.el.querySelector("#hw-text");
    const r = rng(m.seed * 997);
    const layer = document.createElement("canvas");
    layer.width = W;
    layer.height = H;
    const lx = layer.getContext("2d");
    const missing = new Set();
    const pages = [];
    let pc, cur, y;

    function paper() {
      cur = document.createElement("canvas");
      cur.width = W;
      cur.height = H;
      cur.className = "hw-pg";
      pc = cur.getContext("2d");
      pc.fillStyle = "#fbfbf6";
      pc.fillRect(0, 0, W, H);
      pc.lineWidth = 1.4;
      if (m.paper === "grid") {
        pc.strokeStyle = "#cddff0";
        for (let yy = 36; yy < H; yy += 32) line(pc, 0, yy, W, yy);
        for (let x = 12; x < W; x += 32) line(pc, x, 0, x, H);
      } else if (m.paper === "lines") {
        pc.strokeStyle = "#bcd3ea";
        for (let yy = TOP; yy < H - 40; yy += LH) line(pc, 0, yy + 6, W, yy + 6);
        pc.strokeStyle = "#e8a3a3";
        line(pc, RIGHT + 40, 0, RIGHT + 40, H);
      }
      lx.clearRect(0, 0, W, H);
      lx.fillStyle = lx.strokeStyle = "#000";
      y = TOP;
    }
    function line(c, a, b, x2, y2) {
      c.beginPath();
      c.moveTo(a, b);
      c.lineTo(x2, y2);
      c.stroke();
    }
    function flush() {
      lx.globalCompositeOperation = "source-in";
      lx.fillStyle = m.ink;
      lx.fillRect(0, 0, W, H);
      lx.globalCompositeOperation = "source-over";
      pc.globalAlpha = 0.93;
      pc.drawImage(layer, 0, 0);
      pc.globalAlpha = 1;
      pages.push(cur);
    }
    function room() {
      if (y > H - 90) {
        flush();
        paper();
      }
    }
    const font = (k = 1) => (lx.font = `700 ${TXT * k}px ${FONT}`);
    // a word as glyphs (own letters) and text runs (the sample hand)
    function items(word) {
      if (!isHeb(word)) {
        const out = [];
        for (const ch of word) out.push(piece(ch));
        return { it: out, ltr: true };
      }
      return { it: [...word].map(piece), ltr: false };
    }
    function piece(ch) {
      const vs = m.glyphs.get(ch) || m.glyphs.get(ch.toLowerCase());
      if (vs) {
        const g = vs[Math.floor(r() * vs.length)];
        return { g, w: (g.maxX - g.minX) * S };
      }
      if (ch.trim() && ALL.includes(ch)) missing.add(ch);
      font();
      return { t: ch, w: lx.measureText(ch).width };
    }
    const wid = (its) => its.reduce((a, b) => a + b.w + 3, 0);
    // draws one item with its right edge at x; returns the new x
    function put(it, x, base) {
      const dy = (r() - 0.5) * 3;
      if (it.g) {
        const k = 0.94 + r() * 0.12, rot = (r() - 0.5) * 0.09, w2 = it.w * k, g = it.g;
        lx.save();
        lx.translate(x - w2 / 2, base + dy);
        lx.rotate(rot);
        lx.scale(k, k);
        lx.drawImage(g.cv, g.minX * 2, 0, (g.maxX - g.minX) * 2, 180, -it.w / 2, -66 * S, it.w, 90 * S);
        lx.restore();
        return x - w2 - 2 - r() * 3;
      }
      font(0.95 + r() * 0.1);
      lx.textAlign = "left";
      lx.fillText(it.t, x - it.w, base + dy);
      return x - it.w - 3;
    }
    // a run of words, wrapped between right and left, right to left; LTR runs keep their order
    function flow(text, right, left, opts = {}) {
      const words = text.split(/\s+/).filter(Boolean);
      const groups = [];
      words.forEach((w) => {
        const last = groups[groups.length - 1];
        if (!isHeb(w) && last && !isHeb(last.s) && !opts.cell) last.s += " " + w;
        else groups.push({ s: w });
      });
      const ws = groups.map((g) => {
        if (!isHeb(g.s)) {
          // trailing . , : belong to the Hebrew sentence, so they go to the left of the run
          const [, body, end] = g.s.match(/^(.*?)([.,:;!?]*)$/);
          const its = [];
          [...body].forEach((ch) => its.push(ch === " " ? { sp: true, w: 16 } : piece(ch)));
          const tail = [...end].map(piece);
          const bw = wid(its);
          return { its, tail, bw, ltr: true, w: bw + wid(tail) };
        }
        const its = items(g.s).it;
        return { its, w: wid(its) };
      });
      const lines = [[]];
      let x = right;
      ws.forEach((w) => {
        if (lines[lines.length - 1].length && x - w.w < left) {
          lines.push([]);
          x = right;
        }
        lines[lines.length - 1].push(w);
        x -= w.w + 22;
      });
      let endX = right;
      lines.forEach((ln, i) => {
        if (!opts.cell) room();
        let x = right - r() * 6;
        const base = opts.base != null ? opts.base + i * LH : y;
        ln.forEach((w) => {
          if (w.ltr) {
            // left to right inside the line: start at the left edge of its box
            let xx = x - w.bw;
            w.its.forEach((it) => {
              if (it.sp) {
                xx += it.w;
                return;
              }
              put(it, xx + it.w, base);
              xx += it.w + 3;
            });
            x -= w.bw;
            w.tail.forEach((it) => (x = put(it, x, base)));
          } else w.its.forEach((it) => (x = put(it, x, base)));
          x -= 20 + r() * 8;
        });
        endX = x;
        if (!opts.cell) y += LH;
      });
      return { endX, lines: lines.length };
    }
    function table(rows) {
      const n = Math.max(...rows.map((r) => r.length));
      const cw = (RIGHT - LEFT) / n;
      rows.forEach((row, ri) => {
        const hgt = Math.max(1, ...row.map((c) => Math.ceil(Math.max(1, wid(items(c || " ").it)) / (cw - 24)))) * LH;
        if (y + hgt > H - 90) {
          flush();
          paper();
        }
        const top = y - LH + 14;
        lx.lineWidth = 2.4;
        lx.lineCap = "round";
        const wob = (a, b, x2, y2) => {
          lx.beginPath();
          lx.moveTo(a + (r() - 0.5) * 3, b + (r() - 0.5) * 3);
          lx.quadraticCurveTo((a + x2) / 2 + (r() - 0.5) * 4, (b + y2) / 2 + (r() - 0.5) * 4, x2 + (r() - 0.5) * 3, y2 + (r() - 0.5) * 3);
          lx.stroke();
        };
        if (ri === 0) wob(RIGHT, top, LEFT, top);
        wob(RIGHT, top + hgt, LEFT, top + hgt);
        for (let c = 0; c <= n; c++) wob(RIGHT - c * cw, top, RIGHT - c * cw, top + hgt);
        row.forEach((cell, ci) => flow(cell || "", RIGHT - ci * cw - 12, RIGHT - (ci + 1) * cw + 12, { cell: true, base: y }));
        y += hgt;
      });
      y += LH * 0.4;
    }

    paper();
    parse(ta.value).forEach((b) => {
      if (b.table) return table(b.rows);
      if (!b.text) {
        y += LH * 0.6;
        return;
      }
      const res = flow(b.text, RIGHT, LEFT);
      if (b.title) {
        const yy = y - LH + 14;
        lx.lineWidth = 3;
        lx.lineCap = "round";
        lx.beginPath();
        lx.moveTo(RIGHT, yy);
        for (let i = RIGHT; i >= res.endX + 10; i -= 20) lx.lineTo(i, yy + Math.sin(i / 37 + m.seed) * 1.6);
        lx.stroke();
        y += LH * 0.3;
      }
    });
    flush();
    m.pages = pages;
    m.el.querySelector("#hw-pages").replaceChildren(...pages);
    const miss = [...missing];
    m.el.querySelector("#hw-miss").innerHTML = miss.length
      ? `${miss.length} תווים בטקסט עוד לא בכתב שלך, והם מופיעים בכתב לדוגמה: ${miss.slice(0, 20).map((c) => `<button class="hw-mchip" data-ch="${U.esc(c)}">${U.esc(c)}</button>`).join("")}`
      : "כל התווים בטקסט בכתב שלך.";
    m.el.querySelector("#hw-count").textContent = pages.length > 1 ? `${pages.length} דפים` : "דף אחד";
  }
  let raf = 0;
  const later = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(render);
  };

  // ---------- drawing pad ----------
  let pad, pctx, drew = false;
  function paintChars() {
    const box = m.el.querySelector("#hw-chars");
    box.innerHTML = GROUPS.map(
      ([label, chars]) => `<div class="hw-grp"><h3>${label} <span class="muted small">${chars.filter((c) => m.glyphs.has(c)).length}/${chars.length}</span></h3><div class="hw-keys">${chars
        .map((c) => `<button class="hw-key ${m.glyphs.has(c) ? "own" : ""} ${c === m.cur ? "on" : ""}" data-ch="${U.esc(c)}" aria-label="האות ${U.esc(c)}${m.glyphs.has(c) ? ", יש " + m.glyphs.get(c).length + " צורות" : ""}">${U.esc(c)}</button>`)
        .join("")}</div></div>`
    ).join("");
    const heb = GROUPS[0][1].filter((c) => m.glyphs.has(c)).length;
    m.el.querySelector("#hw-prog").textContent = `${heb} מתוך 27 אותיות בעברית`;
  }
  function paintPad() {
    m.el.querySelector("#hw-cur").textContent = m.cur;
    const vs = m.glyphs.get(m.cur) || [];
    const list = m.el.querySelector("#hw-vars");
    list.replaceChildren(
      ...vs.map((g, i) => {
        const b = document.createElement("div");
        b.className = "hw-var";
        const c = document.createElement("canvas");
        c.width = c.height = 180;
        c.getContext("2d").drawImage(g.cv, 0, 0);
        const x = document.createElement("button");
        x.textContent = "×";
        x.setAttribute("aria-label", `מחק צורה ${i + 1} של ${m.cur}`);
        x.addEventListener("click", () => {
          vs.splice(i, 1);
          if (!vs.length) m.glyphs.delete(m.cur);
          save(m.cur);
          paintPad();
          paintChars();
          later();
        });
        b.append(c, x);
        return b;
      })
    );
    m.el.querySelector("#hw-vhint").textContent = vs.length >= MAX_V ? "יש 3 צורות לאות הזו. אפשר למחוק אחת כדי לצייר אחרת." : `צורה ${vs.length + 1} מתוך עד 3. כל צורה נוספת מגוונת את הדף.`;
    clearPad();
  }
  function clearPad() {
    pctx.clearRect(0, 0, 90, 90);
    drew = false;
  }
  function pick(ch) {
    m.cur = ch;
    paintChars();
    paintPad();
  }
  function nextMissing() {
    const heb = GROUPS[0][1];
    const i = ALL.indexOf(m.cur);
    const order = heb.concat(ALL.slice(i + 1), ALL.slice(0, i + 1));
    return order.find((c) => !m.glyphs.has(c) && c !== m.cur) || ALL[(i + 1) % ALL.length];
  }
  function keep() {
    if (!drew) return U.toast("ציירו קודם את האות במשבצת.");
    const b = measure(pad);
    if (!b) return;
    const cv = document.createElement("canvas");
    cv.width = cv.height = 180;
    cv.getContext("2d").drawImage(pad, 0, 0);
    const vs = m.glyphs.get(m.cur) || [];
    if (vs.length >= MAX_V) vs.shift();
    vs.push({ cv, ...b });
    m.glyphs.set(m.cur, vs);
    save(m.cur);
    const had = vs.length;
    if (had === 1) pick(nextMissing());
    else paintPad();
    paintChars();
    later();
  }

  // ---------- photo of handwriting -> text ----------
  async function scan(files, what = "photo") {
    const s = SH.services.sample;
    const msg = m.el.querySelector("#hw-umsg");
    if (!s) return (msg.textContent = "הסריקה זמינה רק כשהאתר פתוח ב-Claude.");
    try {
      const lim = s.limits ? await s.limits() : { images: true };
      if (!lim.images) return (msg.textContent = "כאן אי אפשר לשלוח תמונות ל-Claude.");
    } catch {}
    msg.textContent = what === "pdf" ? "ה-PDF סרוק כתמונה, אז Claude קורא אותו…" : "קורא את הטקסט שבתמונה…";
    try {
      const res = await s(
        (files.length > 1 ? "בתמונות יש עמודים של מסמך אחד, לפי הסדר. " : "") +
        "בתמונה יש דף כתוב (ביד או בדפוס), בעברית ואולי גם באנגלית ובנוסחאות. העתק את כל הטקסט כפי שהוא כתוב, שורה אחר שורה, בלי להוסיף, לתקן או לסכם. כותרת כתוב בשורה שמתחילה ב-# , רשימה בשורות שמתחילות ב-- , טבלה בשורות עם | בין התאים, ונוסחאות בכתב רגיל (למשל x^2 או 1/(1-b)). אם מילה לא קריאה, כתוב [?]. החזר רק את הטקסט.",
        { images: files, cache: false }
      );
      const t = String(res.text || "").trim();
      if (!t) return (msg.textContent = "לא נמצא טקסט.");
      setText(t, what === "pdf" ? "הטקסט מה-PDF" : "הטקסט מהתמונה");
    } catch (e) {
      msg.textContent = e && e.code === "not_granted" ? "צריך לאשר לאתר לשאול את Claude." : e && e.code === "rate_limited" ? "יותר מדי בקשות. נסה שוב בעוד דקה." : "הקריאה לא הצליחה. נסה תמונה חדה יותר.";
    }
  }

  // ---------- a file (PDF, Word, text, picture) -> text in the box ----------
  const libs = {};
  function lib(name, src, global) {
    libs[name] =
      libs[name] ||
      new Promise((res, rej) => {
        if (window[global]) return res(window[global]);
        const sc = document.createElement("script");
        sc.src = src;
        sc.onload = () => (window[global] ? res(window[global]) : rej(new Error("load")));
        sc.onerror = () => {
          libs[name] = null;
          rej(new Error("load"));
        };
        document.head.appendChild(sc);
      });
    return libs[name];
  }
  let undo = null;
  function setText(t, from) {
    const ta = m.el.querySelector("#hw-text");
    undo = ta.value;
    ta.value = t;
    try {
      localStorage.setItem("mm-hw-text", t);
    } catch {}
    m.el.querySelector("#hw-umsg").innerHTML = `${U.esc(from)} נכנס לתיבה ונכתב בדפים למטה. אפשר לערוך אותו לפני הייצוא. <button class="hw-undo" id="hw-undo">החזר את הטקסט הקודם</button>`;
    later();
  }
  // Word: headings, lists, tables and paragraphs, in the box's own marks
  function fromHtml(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const out = [];
    const txt = (el) => el.textContent.replace(/\s+/g, " ").trim();
    doc.body.childNodes.forEach(function walk(n) {
      if (n.nodeType !== 1) return;
      const tag = n.tagName;
      if (/^H[1-6]$/.test(tag)) out.push("# " + txt(n));
      else if (tag === "UL" || tag === "OL")
        [...n.children].forEach((li, i) => {
          const sub = [...li.querySelectorAll("ul,ol")];
          sub.forEach((x) => x.remove());
          out.push((tag === "OL" ? i + 1 + ". " : "- ") + txt(li));
          sub.forEach(walk);
        });
      else if (tag === "TABLE") {
        out.push("");
        n.querySelectorAll("tr").forEach((tr) => out.push("| " + [...tr.children].map(txt).join(" | ") + " |"));
        out.push("");
      } else if (tag === "P") out.push(txt(n));
      else n.childNodes.forEach(walk);
    });
    return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  async function fromPdf(buf) {
    const pdfjs = await lib("pdf", "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js", "pdfjsLib");
    // the reader's worker code runs on the page itself (a separate worker from another site is refused)
    await lib("pdfw", "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js", "pdfjsWorker");
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const pdf = await pdfjs.getDocument({ data: buf }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      // lines by their height on the page, top to bottom
      const rows = new Map();
      tc.items.forEach((it) => {
        if (!it.str || !it.str.trim()) return;
        const y = Math.round(it.transform[5] / 3) * 3;
        if (!rows.has(y)) rows.set(y, []);
        rows.get(y).push(it);
      });
      const lines = [...rows.entries()]
        .sort((a, b) => b[0] - a[0])
        .map(([, its]) => {
          const heb = its.some((it) => isHeb(it.str));
          its.sort((a, b) => (heb ? b.transform[4] - a.transform[4] : a.transform[4] - b.transform[4]));
          return its
            .map((it) => it.str)
            .join(" ")
            .replace(/\s+/g, " ")
            .replace(/ ([.,:;!?)])/g, "$1")
            .replace(/(^|\s)([בהולמשכ]) ([A-Za-z0-9]+)-(?=\s|$)/g, "$1$2-$3")
            .trim();
        });
      pages.push({ page, text: lines.join("\n") });
    }
    const text = pages.map((p) => p.text).join("\n\n").trim();
    if (text.replace(/\s/g, "").length > 20 * pdf.numPages || text.length > 200) return { text };
    // a scanned PDF has no text: send its first pages to Claude as pictures
    const imgs = [];
    for (const p of pages.slice(0, 6)) {
      const vp = p.page.getViewport({ scale: 1.6 });
      const cv = document.createElement("canvas");
      cv.width = vp.width;
      cv.height = vp.height;
      await p.page.render({ canvasContext: cv.getContext("2d"), viewport: vp }).promise;
      imgs.push(await new Promise((ok) => cv.toBlob(ok, "image/jpeg", 0.85)));
    }
    return { imgs, more: pages.length > 6 };
  }
  async function importFile(f) {
    const msg = m.el.querySelector("#hw-umsg");
    const name = f.name.toLowerCase();
    try {
      if (f.type.startsWith("image/")) return scan([f]);
      if (name.endsWith(".pdf")) {
        msg.textContent = "קורא את ה-PDF…";
        const r = await fromPdf(await f.arrayBuffer());
        if (r.text) return setText(r.text, "הטקסט מה-PDF");
        if (r.more) U.toast("ה-PDF סרוק, ו-Claude קורא את 6 העמודים הראשונים.");
        return scan(r.imgs, "pdf");
      }
      if (name.endsWith(".docx")) {
        msg.textContent = "קורא את קובץ ה-Word…";
        const mammoth = await lib("word", "https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js", "mammoth");
        const r = await mammoth.convertToHtml({ arrayBuffer: await f.arrayBuffer() });
        const t = fromHtml(r.value);
        return t ? setText(t, "הטקסט מקובץ ה-Word") : (msg.textContent = "לא נמצא טקסט בקובץ.");
      }
      if (name.endsWith(".doc")) return (msg.textContent = "קובץ Word ישן (doc.) לא נקרא כאן. ב-Word: קובץ ← שמירה בשם ← Word Document (docx.), ואז להעלות שוב.");
      if (/\.(txt|md|markdown|csv)$/.test(name) || f.type.startsWith("text/")) {
        const t = (await f.text()).trim();
        const rows = name.endsWith(".csv") ? t.split(/\r?\n/).map((l) => "| " + l.split(",").join(" | ") + " |").join("\n") : t;
        return setText(rows, "הטקסט מהקובץ");
      }
      msg.textContent = "את סוג הקובץ הזה אי אפשר לקרוא. אפשר להעלות PDF, Word (docx), קובץ טקסט או תמונה.";
    } catch (e) {
      msg.textContent = e && e.message === "load" ? "לא הצלחתי לטעון את הכלי שקורא את הקובץ. בדוק את החיבור ונסה שוב." : "לא הצלחתי לקרוא את הקובץ. אם הוא נעול בסיסמה, צריך לפתוח אותו קודם.";
    }
  }

  // ---------- PDF ----------
  let pdfLib = null;
  function jspdf() {
    pdfLib =
      pdfLib ||
      new Promise((res, rej) => {
        if (window.jspdf) return res(window.jspdf);
        const sc = document.createElement("script");
        sc.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
        sc.onload = () => res(window.jspdf);
        sc.onerror = () => {
          pdfLib = null;
          rej();
        };
        document.head.appendChild(sc);
      });
    return pdfLib;
  }
  async function exportPdf() {
    const msg = m.el.querySelector("#hw-msg");
    if (!m.dl) return (msg.textContent = "הייצוא זמין רק כשהאתר פתוח ב-Claude.");
    msg.textContent = "מכין PDF…";
    try {
      const lib = await jspdf();
      const doc = new lib.jsPDF({ unit: "mm", format: "a4" });
      m.pages.forEach((c, i) => {
        if (i) doc.addPage();
        doc.addImage(c.toDataURL("image/jpeg", 0.9), "JPEG", 0, 0, 210, 297);
      });
      const first = parse(m.el.querySelector("#hw-text").value).find((b) => b.text);
      const name = ((first && first.text) || "כתב יד").replace(/[\\/:*?"<>|•]/g, "").trim().slice(0, 60) || "כתב יד";
      await m.dl.save({ filename: name + ".pdf", data: doc.output("arraybuffer") });
      msg.textContent = `נשמר PDF של ${m.pages.length > 1 ? m.pages.length + " דפים" : "דף אחד"}. אפשר לפתוח אותו בנוטביליטי או ב-GoodNotes.`;
    } catch (e) {
      msg.textContent = e && e.code === "declined" ? "הייצוא בוטל." : e && e.code === "rate_limited" ? "רגע, נסה שוב בעוד כמה שניות." : "הייצוא לא הצליח. נסה שוב.";
    }
  }

  // ---------- mount ----------
  function mount() {
    const host = document.getElementById("hw-host");
    if (!host || host.dataset.on) return;
    host.dataset.on = "1";
    if (!document.getElementById("hw-font")) {
      const l = document.createElement("link");
      l.id = "hw-font";
      l.rel = "stylesheet";
      l.href = "https://fonts.googleapis.com/css2?family=Amatic+SC:wght@700&display=swap";
      document.head.appendChild(l);
    }
    host.innerHTML = `
      <div class="hw-grid">
        <section class="card hw-left">
          <div class="card-h"><h2>1. הכתב שלך</h2><span class="muted small" id="hw-prog"></span></div>
          <p class="muted small hw-p">בחרו אות וכתבו אותה במשבצת, מעל הקו האדום. אפשר לשמור עד 3 צורות לכל אות. שומרים בפעם הראשונה את 27 האותיות בעברית, וכל השאר לפי הצורך.</p>
          <div class="hw-padrow">
            <div class="hw-padbox"><span class="hw-cur" id="hw-cur"></span><canvas id="hw-pad" width="180" height="180" aria-label="משבצת לציור האות"></canvas></div>
            <div class="hw-padside">
              <div class="hw-vars" id="hw-vars"></div>
              <p class="muted small" id="hw-vhint"></p>
              <div class="hw-btns"><button class="btn primary" id="hw-keep">שמור את הצורה</button><button class="btn" id="hw-clear">נקה</button></div>
            </div>
          </div>
          <div id="hw-chars"></div>
        </section>
        <section class="card hw-right">
          <div class="card-h"><h2>2. הטקסט</h2></div>
          <p class="muted small hw-p">מקלידים, מדביקים או מעלים קובץ. # לכותרת, - לרשימה, | בין תאים לטבלה.</p>
          <textarea id="hw-text" class="inp" rows="9" aria-label="הטקסט שייכתב בכתב היד"></textarea>
          <div class="hw-btns">
            <label class="btn primary"><input type="file" id="hw-photo" accept=".pdf,.docx,.doc,.txt,.md,.csv,image/*" hidden>העלאת קובץ</label>
            <span class="muted small hw-types">PDF, Word, קובץ טקסט, או צילום של דף כתוב. אפשר גם לגרור קובץ לתיבה.</span>
          </div>
          <p class="small" id="hw-umsg" role="status"></p>
          <p class="small hw-miss" id="hw-miss"></p>
        </section>
      </div>
      <section class="card hw-out">
        <div class="card-h"><h2>3. הדפים</h2><span class="muted small" id="hw-count"></span></div>
        <div class="hw-bar">
          <span class="hw-seg" role="group" aria-label="סוג דף"><button data-paper="grid" aria-pressed="true">משבצות</button><button data-paper="lines" aria-pressed="false">שורות</button><button data-paper="plain" aria-pressed="false">חלק</button></span>
          <span class="hw-seg" role="group" aria-label="צבע עט"><button data-ink="#1d3fa8" aria-pressed="true">כחול</button><button data-ink="#1c1c1c" aria-pressed="false">שחור</button></span>
          <button class="btn" id="hw-again">כתיבה מחדש</button>
          <button class="btn primary" id="hw-pdf">ייצוא ל-PDF</button>
        </div>
        <p class="small" id="hw-msg" role="status"></p>
        <div id="hw-pages" class="hw-pages"></div>
      </section>`;
    m.el = host;
    const ta = host.querySelector("#hw-text");
    try {
      ta.value = localStorage.getItem("mm-hw-text") || SAMPLE;
    } catch {
      ta.value = SAMPLE;
    }
    ta.addEventListener("input", () => {
      try {
        localStorage.setItem("mm-hw-text", ta.value);
      } catch {}
      later();
    });
    pad = host.querySelector("#hw-pad");
    pctx = pad.getContext("2d");
    pctx.scale(2, 2);
    let down = false, lx = 0, ly = 0;
    const pos = (e) => {
      const r = pad.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * 90, ((e.clientY - r.top) / r.height) * 90];
    };
    pad.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      pad.setPointerCapture(e.pointerId);
      down = drew = true;
      [lx, ly] = pos(e);
      pctx.lineWidth = 4.2;
      pctx.lineCap = pctx.lineJoin = "round";
      pctx.strokeStyle = pctx.fillStyle = "#1b1b1b";
      pctx.beginPath();
      pctx.arc(lx, ly, 2.1, 0, 7);
      pctx.fill();
    });
    pad.addEventListener("pointermove", (e) => {
      if (!down) return;
      const [x, y] = pos(e);
      pctx.beginPath();
      pctx.moveTo(lx, ly);
      pctx.lineTo(x, y);
      pctx.stroke();
      lx = x;
      ly = y;
    });
    const up = () => (down = false);
    pad.addEventListener("pointerup", up);
    pad.addEventListener("pointercancel", up);
    host.querySelector("#hw-keep").addEventListener("click", keep);
    host.querySelector("#hw-clear").addEventListener("click", clearPad);
    host.querySelector("#hw-chars").addEventListener("click", (e) => {
      const b = e.target.closest("[data-ch]");
      if (b) pick(b.dataset.ch);
    });
    host.querySelector("#hw-miss").addEventListener("click", (e) => {
      const b = e.target.closest("[data-ch]");
      if (b) {
        pick(b.dataset.ch);
        host.querySelector("#hw-pad").scrollIntoView({ block: "center", behavior: "smooth" });
      }
    });
    host.querySelector("#hw-photo").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (f) importFile(f);
    });
    ta.addEventListener("dragover", (e) => {
      if ([...(e.dataTransfer?.types || [])].includes("Files")) {
        e.preventDefault();
        ta.classList.add("drop");
      }
    });
    ta.addEventListener("dragleave", () => ta.classList.remove("drop"));
    ta.addEventListener("drop", (e) => {
      const f = e.dataTransfer?.files?.[0];
      ta.classList.remove("drop");
      if (!f) return;
      e.preventDefault();
      importFile(f);
    });
    host.querySelector("#hw-umsg").addEventListener("click", (e) => {
      if (e.target.id !== "hw-undo" || undo == null) return;
      ta.value = undo;
      undo = null;
      try {
        localStorage.setItem("mm-hw-text", ta.value);
      } catch {}
      e.currentTarget.textContent = "הטקסט הקודם חזר.";
      later();
    });
    host.querySelectorAll("[data-paper]").forEach((b) =>
      b.addEventListener("click", () => {
        m.paper = b.dataset.paper;
        host.querySelectorAll("[data-paper]").forEach((o) => o.setAttribute("aria-pressed", o === b));
        later();
      })
    );
    host.querySelectorAll("[data-ink]").forEach((b) =>
      b.addEventListener("click", () => {
        m.ink = b.dataset.ink;
        host.querySelectorAll("[data-ink]").forEach((o) => o.setAttribute("aria-pressed", o === b));
        later();
      })
    );
    host.querySelector("#hw-again").addEventListener("click", () => {
      m.seed++;
      later();
    });
    host.querySelector("#hw-pdf").addEventListener("click", exportPdf);
    if (window.claude && claude.use) claude.use("downloads").then((d) => (m.dl = d)).catch(() => {});
    paintChars();
    paintPad();
    new Promise((ok) => setTimeout(ok, 300)).then(() => (document.fonts ? document.fonts.load(`700 70px ${FONT}`, "אבגY") : null)).catch(() => {}).then(render);
    load();
  }

  SH.pages.write = function () {
    queueMicrotask(mount);
    return `<div class="wrap stack hw-page">
      <div class="mk-head">${U.spot("notes", "ill mk-pic")}<div><h1>כתב יד</h1><p class="muted">כל טקסט או קובץ (PDF, Word, צילום), בכתב היד שלך, כקובץ PDF לנוטביליטי.</p></div></div>
      <div id="hw-host" data-keep></div>
    </div>`;
  };
})();
