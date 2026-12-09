// Course files: every slide deck, exercise, exam and document on the course's Moodle page,
// grouped by kind, each a link that opens it in Moodle. The list comes from the
// "ask Moodle" library the bot keeps (collection "library"); no file is stored in the site.
(function () {
  const U = SH.utils;
  const v = (SH.view.files = SH.view.files || { docs: {}, busy: {}, q: "" });
  const GROUPS = [
    ["slides", "מצגות והרצאות"],
    ["exercise", "תרגילים ופתרונות"],
    ["exam", "מבחנים ובחנים לדוגמה"],
    ["material", "חומרי קריאה ומסמכים"],
    ["syllabus", "סילבוס"],
  ];

  function load(courseId) {
    if (v.docs[courseId] || v.busy[courseId] || !SH.library) return;
    v.busy[courseId] = true;
    Promise.all([SH.library.loadMat(courseId), SH.library.loadCore()])
      .then(([mat, core]) => {
        v.docs[courseId] = mat.concat(core.filter((d) => d.courseId === courseId));
      })
      .catch(() => {
        v.docs[courseId] = [];
      })
      .finally(() => {
        v.busy[courseId] = false;
        SH.render();
      });
  }

  const safeUrl = (u) => (/^https:\/\//.test(u || "") ? u : "");

  SH.ui.files = function (course) {
    const docs = v.docs[course.id];
    if (!docs) {
      load(course.id);
      return `<section class="card"><div class="empty"><b>טוען את רשימת הקבצים…</b></div></section>`;
    }
    const q = (v.q || "").trim().toLowerCase();
    const seen = new Set();
    const files = docs.filter((d) => {
      if (!GROUPS.some(([k]) => k === d.kind)) return false;
      if (q && !String(d.title || "").toLowerCase().includes(q)) return false;
      const key = d.kind + "|" + d.title + "|" + d.url;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const groups = GROUPS.map(([k, label]) => [label, files.filter((d) => d.kind === k).sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")) || String(a.title).localeCompare(String(b.title), "he"))]).filter(([, l]) => l.length);
    const search = `<input class="inp fl-q" type="search" id="fl-q-${U.esc(course.id)}" data-change="filesQ" value="${U.esc(v.q || "")}" placeholder="חיפוש קובץ לפי שם" aria-label="חיפוש קובץ">`;
    if (!docs.length) {
      return `<section class="card"><div class="empty"><b>עוד אין קבצים</b>הבוט אוסף את הקבצים מהמודל בכל ריצה. אחרי הריצה הבאה הם יופיעו כאן.</div></section>`;
    }
    return `<section class="card">
      <div class="card-h"><h2>קבצי הקורס במודל</h2>${search}</div>
      <p class="muted small" style="margin:0 0 10px">לחיצה על קובץ פותחת אותו במודל (צריך להיות מחובר למודל בדפדפן).</p>
      ${groups.length ? groups
        .map(([label, list]) => `<div class="fl-group"><h3>${U.esc(label)} <span class="muted small">${list.length}</span></h3><ul class="fl-list">${list
          .map((d) => {
            const url = safeUrl(d.url);
            const parts = String(d.title || "קובץ").split(" · ");
            const file = parts.pop();
            const name = U.esc(file) + (parts.length ? ` <span class="muted small">${U.esc(parts.join(" · "))}</span>` : "");
            const when = d.date ? `<span class="muted small">${U.esc(U.short(d.date))}</span>` : "";
            return `<li>${url ? `<a href="${U.esc(url)}" target="_blank" rel="noopener">${name}</a>` : `<span>${name}</span>`}${when}</li>`;
          })
          .join("")}</ul></div>`)
        .join("") : '<p class="muted">לא נמצא קובץ בשם הזה.</p>'}
    </section>`;
  };

  SH.changes = SH.changes || {};
  SH.changes.filesQ = (el) => {
    v.q = el.value;
    SH.render();
  };
})();
