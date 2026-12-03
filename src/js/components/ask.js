// "Ask the course": answers only from this course's summaries, transcripts
// and materials, and says which lesson the answer comes from.
(function () {
  const U = SH.utils;
  const st = SH.store;
  const MAX_CHARS = 100000; // the model takes 256 KB, and a Hebrew letter is two bytes
  const view = (SH.view.ask = SH.view.ask || {});
  let ctl = null;
  const KEY = "mm-ask-";

  // one running conversation per course, kept in this browser
  function slot(courseId) {
    if (!view[courseId]) {
      let turns = [];
      try {
        turns = JSON.parse(localStorage.getItem(KEY + courseId) || "[]");
      } catch {}
      view[courseId] = { turns: Array.isArray(turns) ? turns : [], busy: false, err: "" };
    }
    return view[courseId];
  }
  function save(courseId) {
    try {
      localStorage.setItem(KEY + courseId, JSON.stringify(slot(courseId).turns.filter((t) => t.a).slice(-20).map((t) => ({ q: t.q, a: t.a }))));
    } catch {}
  }

  function turnHtml(t, live) {
    return `<article class="mk-turn">
      <div class="chat-who">אתה</div>
      <p class="mk-q">${U.esc(t.q)}</p>
      <div class="chat-who a">Claude</div>
      <div class="mk-a"><div class="md"${live ? ` id="${live}" aria-live="polite"` : ""}>${t.a ? U.md(t.a) : '<span class="muted">חושב…</span>'}</div></div>
    </article>`;
  }

  // the newest question and its answer are what the student wants to see: when the
  // conversation is opened, or a question is added, bring the last turn to the top
  SH.chatShow = (sel, key, shown) => {
    if (shown[sel] === key && document.querySelector(sel)) return;
    shown[sel] = key;
    // after this render is painted, and after a page change has scrolled to the top
    setTimeout(() => {
      const last = document.querySelector(sel + " .mk-turn:last-child");
      if (!last) return;
      const box = last.closest(".chat-thread");
      if (box) box.scrollTop = last.offsetTop - box.offsetTop;
      last.scrollIntoView({ block: "start" });
    }, 60);
  };
  const shown = {};

  SH.ui.ask = function (course) {
    const s = slot(course.id);
    if (s.turns.length) SH.chatShow("#ask-thread-" + CSS.escape(course.id), s.turns.length, shown);
    const off = !SH.services.sample;
    const live = "ask-out-" + course.id;
    return `<section class="card">
      <div class="card-h"><h2>שאל את הקורס</h2>${s.turns.length && !s.busy ? `<button class="btn sm" data-act="askClear" data-id="${U.esc(course.id)}">שיחה חדשה</button>` : '<span class="muted small">עונה רק מתוך הסיכומים, התמלולים וחומרי הקורס</span>'}</div>
      <div class="card-b" style="display:grid;gap:14px">
        ${off ? '<div class="muted">השאלות זמינות כשהאתר פתוח בתוך Claude.</div>' : ""}
        ${s.turns.length ? `<div class="mk-turns chat-thread" id="ask-thread-${U.esc(course.id)}">${s.turns.map((t, i) => turnHtml(t, s.busy && i === s.turns.length - 1 ? live : "")).join("")}</div>` : ""}
        ${s.err ? `<div class="small" style="color:var(--t-required)">${U.esc(s.err)}</div>` : ""}
        <form class="ask-form" data-form="ask" data-id="${U.esc(course.id)}">
          <input class="inp" id="ask-q-${U.esc(course.id)}" name="q" autocomplete="off" placeholder="${s.turns.length ? "המשך לשאול…" : "למשל: מה ההבדל בין שיעור התעסוקה לשיעור ההשתתפות?"}" ${off ? "disabled" : ""} required>
          ${s.busy ? `<button class="btn" type="button" data-act="askStop">עצור</button>` : `<button class="btn primary" type="submit" ${off ? "disabled" : ""}>שאל</button>`}
        </form>
      </div>
    </section>`;
  };

  async function buildContext(courseId) {
    const sums = SH.state.summaries
      .filter((s) => s.courseId === courseId)
      .sort((a, b) => (+a.lesson || 0) - (+b.lesson || 0))
      .map((s) => `### סיכום שיעור ${s.lesson} (${s.date})\n${s.body}`);
    const srcs = (await st.sources(courseId)).map((s) => `### ${s.kind === "transcript" ? "תמלול" : "חומר קורס"}: ${s.title}${s.lesson ? ` (שיעור ${s.lesson})` : ""}\n${s.text}`);
    let ctx = sums.join("\n\n").slice(-MAX_CHARS);
    for (const s of srcs) {
      if (ctx.length + s.length > MAX_CHARS) break;
      ctx += "\n\n" + s;
    }
    return ctx;
  }

  const ERR = {
    not_granted: "השאלות לא אושרו לאתר הזה.",
    rate_limited: "יותר מדי שאלות ברצף. נסה שוב בעוד דקה.",
    session_expired: "צריך להתחבר מחדש ל-Claude.",
    sampling_disabled: "Claude לא זמין בחשבון הזה.",
    refused: "לא התקבלה תשובה לשאלה הזו. נסה לנסח אחרת.",
  };

  SH.forms.ask = async (data, form) => {
    const courseId = form.dataset.id;
    const course = st.course(courseId);
    const s = slot(courseId);
    const q = (data.q || "").trim();
    if (!q || s.busy) return;
    const hist = s.turns
      .filter((t) => t.a)
      .slice(-4)
      .map((t) => `שאלה: ${t.q}\nתשובה: ${t.a.slice(0, 1500)}`)
      .join("\n\n");
    const t = { q, a: "" };
    s.turns.push(t);
    s.busy = true;
    s.err = "";
    SH.render();

    const ctx = await buildContext(courseId);
    const prompt = `אתה עוזר לימודי לסטודנט בקורס "${course.name}".
ענה בעברית, בקצרה ובבהירות, רק על סמך החומר שלמטה. בסוף התשובה ציין מאיזה שיעור או חומר היא לקוחה.
אם התשובה לא נמצאת בחומר, אמור זאת במפורש ואל תמציא.
זו שיחה רציפה: אם השאלה ממשיכה שאלה קודמת ("ומה לגבי…", "תסביר יותר"), ענה בהקשר שלה.

--- חומר הקורס ---
${ctx || "(עוד אין חומר שמור לקורס הזה)"}
--- סוף החומר ---
${hist ? "\n--- השיחה עד עכשיו ---\n" + hist + "\n--- סוף השיחה ---\n" : ""}
שאלה: ${q}`;

    ctl = new AbortController();
    try {
      await SH.services.ask(
        prompt,
        ({ text }) => {
          t.a = text;
          const out = document.getElementById("ask-out-" + courseId);
          if (out) out.innerHTML = U.md(text);
        },
        ctl.signal
      );
    } catch (e) {
      t.a = e?.text || t.a;
      if (e?.code !== "cancelled") s.err = ERR[e?.code] || "התשובה לא הושלמה. נסה שוב.";
      else if (!t.a) t.a = "נעצר.";
    }
    if (!t.a) s.turns.pop();
    s.busy = false;
    save(courseId);
    SH.render();
    document.getElementById("ask-q-" + courseId)?.focus({ preventScroll: true });
  };

  SH.actions.askStop = () => ctl?.abort();
  SH.actions.askClear = (el) => {
    const s = slot(el.dataset.id);
    s.turns = [];
    s.err = "";
    save(el.dataset.id);
    SH.render();
  };
})();
