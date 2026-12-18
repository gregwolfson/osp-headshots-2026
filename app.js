(function () {
  "use strict";
  var G = window.GALLERY || { people: [] };
  var people = G.people || [];
  var LKEY = "headshot-picks:v2:" + (G.client || "gallery");
  var picks = {};          // { personId: { file, at, note } }  confirmed choices
  var online = false;      // true when the save service answers
  var pending = 0;         // saves in flight
  var lastChange = 0;      // time of the latest local change
  var app = document.getElementById("app");

  // ---------- helpers ----------
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "class") n.className = attrs[k];
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }
  function full(f) { return "photos/full/" + f + ".jpg"; }
  function thumb(f) { return "photos/thumb/" + f + ".jpg"; }
  function byId(id) { return people.filter(function (x) { return x.id === id; })[0]; }
  function favOf(p) { var f = p.photos.filter(function (x) { return x.favorite; }); return f.length ? f[0].file : null; }
  function rec(p) { return picks[p.id] || {}; }
  function confirmed(p) { return rec(p).file || null; }
  function pickOf(p) { return confirmed(p) || favOf(p); }      // what shows as selected
  function statusOf(p) { return confirmed(p) ? "ok" : (favOf(p) ? "fav" : "need"); }
  function badge(p) {
    var s = statusOf(p);
    if (s === "ok") return el("span", { class: "badge ok", text: "✓ Confirmed" });
    if (s === "fav") return el("span", { class: "badge fav", text: "★ Pre-selected, please confirm" });
    return el("span", { class: "badge need", text: "Needs a pick" });
  }
  function toast(msg) {
    var t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove("show"); }, 2400);
  }

  // ---------- saving ----------
  function loadLocal() { try { return JSON.parse(localStorage.getItem(LKEY)) || {}; } catch (e) { return {}; } }
  function saveLocal() { try { localStorage.setItem(LKEY, JSON.stringify(picks)); } catch (e) {} }
  function fetchState() {
    var url = G.saveUrl || "save.php";
    return fetch(url + (G.saveUrl ? "?t=" + Date.now() : ""), { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    }).then(function (j) {
      if (!j || !j.ok) throw new Error("bad");
      online = true; picks = j.picks || {}; return true;
    });
  }
  function post(body) {
    if (!online) return Promise.resolve(null);
    pending++; lastChange = Date.now();
    var done = function () { pending--; lastChange = Date.now(); };
    // text/plain keeps this a "simple" request, which Google Apps Script accepts from another site
    return fetch(G.saveUrl || "save.php", { method: "POST", headers: { "Content-Type": G.saveUrl ? "text/plain;charset=utf-8" : "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok || !j.ok) throw new Error(j && j.error || "Save failed"); return j; }); })
      .then(function (j) { done(); return j; }, function (e) { done(); throw e; });
  }
  function choose(p, file) {
    var before = picks[p.id];
    var next = Object.assign({}, before || {}, { file: file, at: new Date().toISOString() });
    picks[p.id] = next; saveLocal(); updateProgress();
    return post({ person: p.id, name: p.name, file: file }).then(function (j) {
      if (j) { picks = j.picks || picks; updateProgress(); }
      return true;
    }, function (err) {
      if (before) picks[p.id] = before; else delete picks[p.id];
      updateProgress(); toast("Couldn't save. Check your connection and try again.");
      return false;
    });
  }
  function unchoose(p) {
    var before = picks[p.id];
    delete picks[p.id]; saveLocal(); updateProgress();
    return post({ person: p.id, name: p.name, clear: true }).then(function (j) {
      if (j) { picks = j.picks || picks; updateProgress(); }
      return true;
    }, function () {
      if (before) picks[p.id] = before; updateProgress(); toast("Couldn't save. Check your connection and try again.");
      return false;
    });
  }
  function updateProgress() {
    var t = people.length, ok = 0, fav = 0, need = 0;
    people.forEach(function (p) { var s = statusOf(p); if (s === "ok") ok++; else if (s === "fav") fav++; else need++; });
    document.getElementById("progText").textContent = ok + " of " + t + " confirmed";
    var sub = [];
    if (fav) sub.push(fav + " pre-selected, awaiting confirmation");
    if (need) sub.push(need + " need a pick");
    document.getElementById("progSub").textContent = sub.length ? sub.join(" · ") : "All done. Thank you!";
    document.getElementById("progBar").style.width = (t ? ok / t * 100 : 0) + "%";
    document.getElementById("progBar2").style.width = (t ? fav / t * 100 : 0) + "%";
  }

  // ---------- routing ----------
  // #/            all folders
  // #/p/<id>      one person's folder
  // ?person=<id>  link straight to one person's folder
  var single = (function () { var m = /[?&]person=([^&]+)/.exec(location.search); return m ? decodeURIComponent(m[1]) : null; })();
  function route(keepScroll) {
    var h = location.hash.replace(/^#\/?/, "");
    if (!keepScroll) window.scrollTo(0, 0);
    if (h.indexOf("p/") === 0 && byId(h.slice(2))) return renderPerson(byId(h.slice(2)));
    if (single && byId(single)) return renderPerson(byId(single));
    renderHome();
  }
  window.addEventListener("hashchange", function () { route(false); });
  function go(h) { location.hash = h; }

  function modeBanner() {
    if (online) return null;
    return el("div", { class: "mode", text: "Choices can\u2019t reach the online list right now, so they are only saved in this browser. Check your connection and reload the page." });
  }

  // ---------- home ----------
  var filterText = "", filterMode = "all", sortMode = "shoot", dayMode = "all";
  function renderHome() {
    current = null; renderPerson.redraw = null;
    app.innerHTML = "";
    app.appendChild(modeBanner() || el("span"));
    var due = G.dueDate ? " Please make your choice by " + G.dueDate + "." : "";
    app.appendChild(el("section", { class: "intro" }, [
      el("div", null, [
        el("h2", { text: "Find your folder and choose your headshot" }),
        el("p", { text: "Open the folder with your name to see your photos, then choose the one you'd like retouched as your final headshot. If you picked a favorite during the photo session, it's already selected. Just confirm it or choose another. Your choice saves automatically, and you can change it later." + due })
      ])
    ]));
    app.appendChild(el("div", { class: "legend" }, [
      el("span", null, [el("i", { class: "dot", style: "background:var(--warn)" }), "Needs a pick"]),
      el("span", null, [el("i", { class: "dot", style: "background:var(--gold)" }), "Pre-selected, please confirm"]),
      el("span", null, [el("i", { class: "dot", style: "background:var(--ok)" }), "Confirmed"])
    ]));
    var search = el("input", { type: "search", placeholder: "Search for your name…", value: filterText, "aria-label": "Search by name" });
    function select(label, value, opts, onchange) {
      var s = el("select", { "aria-label": label }, opts.map(function (o) { return el("option", { value: o[0], text: o[1] }); }));
      s.value = value; s.addEventListener("change", function () { onchange(s.value); draw(); });
      return el("label", { class: "ctl" }, [el("span", { text: label }), s]);
    }
    var sessions = []; people.forEach(function (p) { if (p.session && sessions.indexOf(p.session) < 0) sessions.push(p.session); });
    var tools = el("div", { class: "tools" }, [
      search,
      select("Sort", sortMode, [["shoot", "Day & time photographed"], ["az", "Name A–Z"], ["za", "Name Z–A"], ["status", "Needs a pick first"]], function (v) { sortMode = v; }),
      select("Day", dayMode, [["all", "Both days"]].concat(sessions.map(function (s) { return [s, s]; })), function (v) { dayMode = v; }),
      select("Show", filterMode, [["all", "Everyone"], ["open", "Not confirmed yet"], ["need", "Needs a pick"], ["fav", "Pre-selected, not confirmed"], ["ok", "Confirmed"]], function (v) { filterMode = v; })
    ]);
    app.appendChild(tools);
    var countLine = el("div", { class: "count" });
    app.appendChild(countLine);
    var grid = el("div", { class: "grid" });
    app.appendChild(grid);
    function draw() {
      grid.innerHTML = "";
      var q = filterText.toLowerCase().trim();
      var list = people.filter(function (p) {
        var s = statusOf(p);
        var okFilter = filterMode === "all" || (filterMode === "open" ? s !== "ok" : s === filterMode);
        return (!q || p.name.toLowerCase().indexOf(q) > -1) && okFilter && (dayMode === "all" || p.session === dayMode);
      });
      var rank = { need: 0, fav: 1, ok: 2 };
      list.sort(function (x, y) {
        if (sortMode === "az") return x.name.localeCompare(y.name);
        if (sortMode === "za") return y.name.localeCompare(x.name);
        if (sortMode === "status") return (rank[statusOf(x)] - rank[statusOf(y)]) || (people.indexOf(x) - people.indexOf(y));
        return people.indexOf(x) - people.indexOf(y);
      });
      countLine.textContent = "Showing " + list.length + " of " + people.length + " people";
      if (!list.length) grid.appendChild(el("p", { text: "No one matches.", style: "color:var(--muted)" }));
      var lastSess = null;
      list.forEach(function (p) {
        if (sortMode === "shoot" && p.session !== lastSess) { lastSess = p.session; grid.appendChild(el("h3", { class: "dayhead", text: p.session || "" })); }
        var pk = pickOf(p);
        var strip = el("div", { class: "strip", style: "grid-template-columns: repeat(" + p.photos.length + ", 1fr)" }, p.photos.map(function (ph) {
          return el("img", { src: thumb(ph.file), alt: "", loading: "lazy", class: ph.file === pk ? "on" : "" });
        }));
        grid.appendChild(el("button", { class: "folder", onclick: function () { go("/p/" + p.id); } }, [
          el("div", { class: "cover" }, [el("img", { src: thumb(pk || p.photos[0].file), alt: p.name, loading: "lazy" })]),
          strip,
          el("div", { class: "meta" }, [
            el("div", { class: "name", text: p.name }),
            el("div", { class: "sess", text: (p.session ? p.session + " · " : "") + p.photos.length + " photos" }),
            badge(p)
          ])
        ]));
      });
    }
    search.addEventListener("input", function () { filterText = search.value; draw(); });
    draw();
    renderHome.redraw = draw;
  }

  // ---------- person ----------
  var current = null;
  function renderPerson(p) {
    current = p;
    app.innerHTML = "";
    app.appendChild(modeBanner() || el("span"));
    app.appendChild(el("div", { class: "crumbs" }, [el("button", { text: "← All people", onclick: function () { if (single) location.href = location.pathname; else go("/"); } })]));
    var head = el("div", { class: "person-head" });
    app.appendChild(head);
    var cands = el("div", { class: "cands" });
    app.appendChild(cands);
    function drawHead() {
      head.innerHTML = "";
      var s = statusOf(p), msg;
      if (s === "ok") msg = "Thank you! Your choice is saved. To change it, choose another photo. To undo it, click Confirmed again.";
      else if (s === "fav") msg = "The photo marked ★ was your favorite during the session. Press Confirm to keep it, or choose another photo.";
      else msg = "Click a photo to see it larger, then press Choose on the one you'd like.";
      head.appendChild(el("div", null, [el("h2", { text: p.name }), el("p", { text: (p.session ? p.session + ". " : "") + msg })]));
      head.appendChild(badge(p));
    }
    function draw() {
      drawHead();
      cands.innerHTML = "";
      var conf = confirmed(p), pk = pickOf(p);
      p.photos.forEach(function (ph, i) {
        var isConf = ph.file === conf, isPending = !conf && ph.file === pk;
        var label = isConf ? "Confirmed" : isPending ? "Confirm" : "Choose";
        var btn = el("button", { class: "pick", title: isConf ? "Click to undo your choice" : "" }, [el("span", { class: "radio" }), label]);
        if (isConf) {
          btn.addEventListener("mouseenter", function () { btn.lastChild.textContent = "Undo"; });
          btn.addEventListener("mouseleave", function () { btn.lastChild.textContent = "Confirmed"; });
        }
        btn.addEventListener("click", function () {
          btn.disabled = true; btn.lastChild.textContent = "Saving…";
          if (isConf) { unchoose(p).then(function (ok) { draw(); if (ok) toast("Choice removed for " + p.name + ". Nothing is confirmed now."); }); return; }
          choose(p, ph.file).then(function (ok) { draw(); if (ok) toast("Saved: photo " + (i + 1) + " for " + p.name); });
        });
        var img = el("img", { src: thumb(ph.file), alt: p.name + ", photo " + (i + 1) });
        var card = el("div", { class: "cand" + (isConf ? " sel" : isPending ? " pending" : "") }, [
          el("div", { class: "ph", onclick: function () { openLB(p, i); } }, [
            img,
            ph.favorite ? el("span", { class: "tag", text: "★ Your favorite on the day" }) : null,
            el("span", { class: "zoom", text: "Click to enlarge" })
          ]),
          el("div", { class: "row" }, [el("span", { class: "fname", text: "Photo " + (i + 1) + " · " + ph.file }), btn])
        ]);
        cands.appendChild(card);
        var big = new Image(); big.onload = function () { img.src = big.src; }; big.src = full(ph.file);
      });
    }
    renderPerson.redraw = draw;
    draw();

    var idx = people.indexOf(p), prev = people[idx - 1], next = people[idx + 1];
    var pager = el("div", { class: "pager" });
    if (single) { pager.appendChild(el("span")); }
    else {
      pager.appendChild(prev ? el("button", { class: "btn ghost", text: "← " + prev.name, onclick: function () { go("/p/" + prev.id); } }) : el("span"));
      pager.appendChild(next ? el("button", { class: "btn ghost", text: next.name + " →", onclick: function () { go("/p/" + next.id); } }) : el("span"));
    }
    app.appendChild(pager);
  }

  // ---------- lightbox ----------
  var lb = document.getElementById("lb"), lbImg = document.getElementById("lbImg"), lbI = 0, lbP = null;
  function openLB(p, i) { lbP = p; lbI = i; lb.classList.add("open"); drawLB(); }
  function closeLB() { lb.classList.remove("open"); if (renderPerson.redraw && current === lbP) renderPerson.redraw(); }
  function drawLB() {
    var ph = lbP.photos[lbI];
    lbImg.src = full(ph.file); lbImg.alt = lbP.name + ", photo " + (lbI + 1);
    document.getElementById("lbName").textContent = lbP.name;
    document.getElementById("lbCount").textContent = "Photo " + (lbI + 1) + " of " + lbP.photos.length + (ph.favorite ? " · ★ your favorite on the day" : "");
    var conf = confirmed(lbP) === ph.file, isPend = !confirmed(lbP) && pickOf(lbP) === ph.file;
    document.getElementById("lbPick").classList.toggle("on", conf);
    document.getElementById("lbPickText").textContent = conf ? "Confirmed (click to undo)" : isPend ? "Confirm this photo" : "Choose this photo";
  }
  document.getElementById("lbClose").addEventListener("click", closeLB);
  document.getElementById("lbPrev").addEventListener("click", function () { lbI = (lbI + lbP.photos.length - 1) % lbP.photos.length; drawLB(); });
  document.getElementById("lbNext").addEventListener("click", function () { lbI = (lbI + 1) % lbP.photos.length; drawLB(); });
  document.getElementById("lbPick").addEventListener("click", function () {
    var f = lbP.photos[lbI].file;
    document.getElementById("lbPickText").textContent = "Saving…";
    if (confirmed(lbP) === f) { unchoose(lbP).then(function () { drawLB(); }); return; }
    choose(lbP, f).then(function (ok) { drawLB(); if (ok) toast("Saved: photo " + (lbI + 1)); });
  });
  lb.addEventListener("click", function (e) { if (e.target === lb || e.target.classList.contains("stage")) closeLB(); });
  document.addEventListener("keydown", function (e) {
    if (!lb.classList.contains("open")) return;
    if (e.key === "Escape") closeLB();
    if (e.key === "ArrowLeft") document.getElementById("lbPrev").click();
    if (e.key === "ArrowRight") document.getElementById("lbNext").click();
  });

  // ---------- refresh from the server now and then, so the status stays current ----------
  function refresh() {
    // Never let a background refresh overwrite a choice that is still saving or was just made.
    if (!online || pending || lb.classList.contains("open")) return;
    var startedAt = Date.now();
    var url = G.saveUrl || "save.php";
    fetch(url + (G.saveUrl ? "?t=" + startedAt : ""), { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok || pending || lastChange >= startedAt) return;
      picks = j.picks || {};
      updateProgress();
      if (current && renderPerson.redraw) renderPerson.redraw();
      else if (renderHome.redraw) renderHome.redraw();
    }, function () {});
  }

  // ---------- init ----------
  document.getElementById("hTitle").textContent = G.title || "Headshot Selection";
  document.title = (G.title || "Headshot Selection") + (G.client ? " – " + G.client : "");
  document.getElementById("hSub").textContent = (G.client || "") + (G.studio ? " · " + G.studio : "");
  document.getElementById("foot").textContent = "Choices save automatically. You can come back and change yours at any time.";
  function start() { updateProgress(); route(false); }
  if (location.protocol === "file:" && !G.saveUrl) { picks = loadLocal(); start(); }
  else fetchState().then(start, function () { picks = loadLocal(); start(); });
  setInterval(refresh, 30000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) refresh(); });
})();
