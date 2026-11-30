// General page: weekly summary, grades and the focus timer.
(function () {
  const U = SH.utils;

  function weekly() {
    const list = [...SH.state.weekly].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const w = list[0];
    if (!w) {
      return `<section class="card"><div class="card-h"><h2>סיכום שבועי</h2></div>
        <div class="empty"><b>הסיכום השבועי הראשון יגיע ביום חמישי</b>מה נלמד השבוע בכל קורס, מה עוד פתוח, ואילו כרטיסיות ממתינות לחזרה.</div></section>`;
    }
    return `<div class="page-wrap"><article class="page week-page">
      <header class="page-run"><span>סיכום שבועי</span><span>${U.long(w.date)}</span></header>
      <div class="md">${U.md(w.body)}</div>
    </article></div>`;
  }

  // the weeks of the semester as a row of white columns in front of the sun, drawn
  // as a vector so it fills the whole banner sharply at any width
  function banner() {
    const bars = Array.from({ length: 16 }, (_, i) => {
      const x = 2268 - i * 144;
      const tick = i < 11 ? `<path d="M${x + 25} 382l17 17 31-34" fill="none" stroke="#eea465" stroke-width="13"/>` : "";
      return `<rect x="${x}" y="330" width="96" height="312" fill="#f8f2e2"/>${tick}`;
    }).join("");
    return `<svg class="phead-art" viewBox="0 0 2400 720" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <rect width="2400" height="720" fill="#dee4d6"/>
      <circle cx="820" cy="336" r="250" fill="#3384bd"/>
      ${bars}
      <rect y="640" width="2400" height="8" fill="#012b53"/>
      <rect y="648" width="2400" height="72" fill="#efe1c3"/>
    </svg>`;
  }

  SH.pages.general = function () {
    return `
      <header class="phead phead-full bleed">
        ${banner()}
        <div class="wrap phead-in">
          <div><h1>כללי</h1><p>הסיכום השבועי, הציונים וטיימר הלמידה</p></div>
          <div class="top-actions">${SH.ui.bell()}</div>
        </div>
      </header>
      <div class="wrap stack">
        ${SH.ui.statusAlert()}
        ${weekly()}
        <div class="row row-2">
          ${U.withIll(SH.ui.grades(), "grades")}
          ${U.withIll(SH.ui.timer(), "timer")}
        </div>
      </div>`;
  };
})();
