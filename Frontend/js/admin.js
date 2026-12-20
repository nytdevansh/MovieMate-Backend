/* Admin console: sign-in, live insights and catalogue management. */
(function () {
  "use strict";
  var API = "/api";
  var page = 1, ticket = 0, timer = null, toastTimer = null;

  function byId(id) { return document.getElementById(id); }
  function show(el, on) { el.hidden = !on; }

  async function call(path, options) {
    var response = await fetch(API + path, Object.assign({ cache: "no-store" }, options || {}));
    var payload = await response.json();
    if (!response.ok) {
      var error = new Error(payload.error ? payload.error.message : "Request failed");
      error.status = response.status;
      throw error;
    }
    return payload;
  }
  function post(path, body) {
    return call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  }

  function toast(message) {
    var node = byId("toast");
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { node.classList.remove("show"); }, 2400);
  }

  /* -------------------------------------------------------------- session */
  async function start() {
    var session = (await call("/admin/session")).data;
    show(byId("login-view"), !session.admin);
    show(byId("panel-view"), session.admin);
    if (session.admin) { loadOverview(); loadCatalog(); }
  }
  function signedOut() { show(byId("login-view"), true); show(byId("panel-view"), false); }

  byId("login-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    var button = event.target.querySelector("button");
    button.disabled = true;
    byId("login-error").textContent = "";
    try {
      await post("/admin/login", { username: byId("username").value, password: byId("password").value });
      byId("password").value = "";
      start();
    } catch (error) {
      byId("login-error").textContent = error.message;
    }
    button.disabled = false;
  });
  byId("logout").addEventListener("click", async function () {
    await post("/admin/logout");
    signedOut();
  });

  /* ----------------------------------------------------------------- tabs */
  document.querySelectorAll(".tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      document.querySelectorAll(".tab").forEach(function (t) { t.classList.toggle("active", t === tab); });
      ["overview", "catalogue", "add"].forEach(function (name) { show(byId("tab-" + name), name === tab.dataset.tab); });
      if (tab.dataset.tab === "overview") loadOverview();
    });
  });

  /* ------------------------------------------------------------- overview */
  function cell(text) { var td = document.createElement("td"); td.textContent = text; return td; }
  function row(cells) { var tr = document.createElement("tr"); cells.forEach(function (c) { tr.appendChild(c); }); return tr; }
  function stat(label, value) {
    var box = document.createElement("div"); box.className = "stat";
    var name = document.createElement("span"); name.textContent = label;
    var number = document.createElement("strong"); number.textContent = Number(value).toLocaleString();
    box.append(name, number);
    return box;
  }

  async function loadOverview() {
    try {
      var data = (await call("/admin/overview")).data;
      byId("stats").replaceChildren(
        stat("Movies", data.catalogue.movies), stat("Series", data.catalogue.series),
        stat("Hidden", data.catalogue.hidden), stat("Added by admin", data.catalogue.custom),
        stat("Active sessions", data.engagement.sessions), stat("Titles opened", data.engagement.events.open),
        stat("Saved to lists", data.engagement.events.save), stat("Dismissed", data.engagement.events.dismiss)
      );
      var genres = data.top_genres.map(function (g) { return row([cell(g.name), cell(g.count.toLocaleString())]); });
      byId("genres").replaceChildren.apply(byId("genres"), genres);
      var liked = data.engagement.top_titles.map(function (t) { return row([cell(t.title), cell(t.positive + " positive")]); });
      byId("engaged").replaceChildren.apply(byId("engaged"), liked.length ? liked : [row([cell("No activity yet.")])]);
      byId("status").textContent = "Activity is anonymous and resets when the server restarts.";
    } catch (error) {
      if (error.status === 401) return signedOut();
      byId("status").textContent = "Could not load figures: " + error.message;
    }
  }

  /* ------------------------------------------------------------ catalogue */
  function actionButton(label, onClick) {
    var button = document.createElement("button");
    button.type = "button"; button.className = "ghost row-btn"; button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  async function act(label, path, method) {
    try {
      await call(path, { method: method });
      toast(label);
      loadCatalog();
    } catch (error) {
      if (error.status === 401) return signedOut();
      toast(error.message);
    }
  }

  async function loadCatalog() {
    var mine = ++ticket;
    var query = "?page=" + page + "&status=" + byId("filter").value + "&q=" + encodeURIComponent(byId("query").value.trim());
    try {
      var payload = await call("/admin/titles" + query);
      if (mine !== ticket) return;
      var rows = payload.data.map(function (item) {
        var status = document.createElement("td");
        var badge = document.createElement("span");
        badge.className = "badge" + (item.hidden ? " hidden" : item.custom ? " custom" : "");
        badge.textContent = item.hidden ? "Hidden" : item.custom ? "Added" : "Visible";
        status.appendChild(badge);
        var actions = document.createElement("td");
        actions.className = "right";
        var id = encodeURIComponent(item.content_id);
        if (item.hidden) actions.appendChild(actionButton("Restore", function () { act("Title restored", "/admin/titles/" + id + "/restore", "POST"); }));
        else actions.appendChild(actionButton("Hide", function () { act("Title hidden", "/admin/titles/" + id + "/hide", "POST"); }));
        if (item.custom) actions.appendChild(actionButton("Delete", function () {
          if (window.confirm("Delete \u201c" + item.title + "\u201d permanently?")) act("Title deleted", "/admin/titles/" + id, "DELETE");
        }));
        var title = document.createElement("td");
        if (item.hidden) title.textContent = item.title;
        else { var link = document.createElement("a"); link.href = "/title/" + item.content_id; link.textContent = item.title; title.appendChild(link); }
        return row([title, cell(item.media_type === "tv" ? "Series" : "Movie"), cell(item.release_year ? Math.round(item.release_year) : "—"),
          cell(typeof item.rating === "number" ? item.rating.toFixed(1) : "—"), status, actions]);
      });
      byId("catalog").replaceChildren.apply(byId("catalog"), rows.length ? rows : [row([cell("No titles match.")])]);
      var pages = payload.meta.total_pages || 1;
      byId("page").textContent = "Page " + page + " of " + pages + " · " + payload.meta.total.toLocaleString() + " titles";
      byId("prev").disabled = page <= 1;
      byId("next").disabled = page >= pages;
    } catch (error) {
      if (error.status === 401) return signedOut();
      byId("catalog").replaceChildren(row([cell("Could not load the catalogue: " + error.message)]));
    }
  }

  byId("query").addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(function () { page = 1; loadCatalog(); }, 300); });
  byId("filter").addEventListener("change", function () { page = 1; loadCatalog(); });
  byId("prev").addEventListener("click", function () { page -= 1; loadCatalog(); });
  byId("next").addEventListener("click", function () { page += 1; loadCatalog(); });

  /* ------------------------------------------------------------ add title */
  byId("add-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    var button = event.target.querySelector("button");
    button.disabled = true;
    try {
      await post("/admin/titles", {
        title: byId("f-title").value, media_type: byId("f-type").value, year: byId("f-year").value,
        rating: byId("f-rating").value, genres: byId("f-genres").value,
        poster_url: byId("f-poster").value, overview: byId("f-overview").value
      });
      event.target.reset();
      toast("Title added");
      loadCatalog();
    } catch (error) {
      if (error.status === 401) signedOut(); else toast(error.message);
    }
    button.disabled = false;
  });

  start().catch(function (error) { byId("login-error").textContent = error.message; show(byId("login-view"), true); });
})();
