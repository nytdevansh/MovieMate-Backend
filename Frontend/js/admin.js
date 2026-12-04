/* Insights page: every number is computed by the server from live state. */
(function () {
  "use strict";
  var API_BASE = "/api";
  var page = 1;
  var timer = null;
  var latest = 0;

  function byId(id) { return document.getElementById(id); }

  async function apiGet(path) {
    var response = await fetch(API_BASE + path, { cache: "no-store" });
    var payload = await response.json();
    if (!response.ok) throw new Error(payload.error.message);
    return payload;
  }

  function row(cells, href) {
    var tr = document.createElement("tr");
    cells.forEach(function (value, index) {
      var td = document.createElement("td");
      if (href && index === 0) {
        var anchor = document.createElement("a");
        anchor.href = href;
        anchor.textContent = value;
        td.appendChild(anchor);
      } else {
        td.textContent = value;
      }
      tr.appendChild(td);
    });
    return tr;
  }

  function stat(label, value) {
    var box = document.createElement("div");
    box.className = "stat";
    var name = document.createElement("span");
    name.textContent = label;
    var number = document.createElement("strong");
    number.textContent = Number(value).toLocaleString();
    box.append(name, number);
    return box;
  }

  async function loadOverview() {
    try {
      var data = (await apiGet("/admin/overview")).data;
      byId("stats").replaceChildren(
        stat("Movies", data.catalogue.movies),
        stat("Series", data.catalogue.series),
        stat("Genres", data.catalogue.genres),
        stat("Titles in model", data.model.titles),
        stat("Active sessions", data.engagement.sessions),
        stat("Titles opened", data.engagement.events.open),
        stat("Saved to lists", data.engagement.events.save),
        stat("Dismissed", data.engagement.events.dismiss)
      );
      byId("genres").replaceChildren.apply(byId("genres"), data.top_genres.map(function (item) {
        return row([item.name, item.count.toLocaleString()]);
      }));
      var engaged = data.engagement.top_titles.map(function (item) {
        return row([item.title, item.positive + " positive"], "/title/" + item.content_id);
      });
      byId("engaged").replaceChildren.apply(byId("engaged"), engaged.length ? engaged : [row(["No activity yet."])]);
      byId("status").textContent = "Live figures. Activity is anonymous and resets when the server restarts.";
    } catch (error) {
      byId("status").textContent = "Could not load figures: " + error.message;
    }
  }

  async function loadCatalog() {
    var request = ++latest;
    var query = byId("query").value.trim();
    var type = byId("type").value;
    byId("type").disabled = Boolean(query);
    try {
      var payload = await apiGet(query
        ? "/search?limit=50&q=" + encodeURIComponent(query)
        : "/" + type + "?per_page=20&page=" + page);
      if (request !== latest) return;
      var rows = payload.data.map(function (item) {
        return row([item.title, item.release_year || "—", item.genres.join(", ") || "—",
          typeof item.rating === "number" ? item.rating.toFixed(1) : "—"], "/title/" + item.content_id);
      });
      byId("catalog").replaceChildren.apply(byId("catalog"), rows.length ? rows : [row(["No titles match."])]);
      var pages = query ? 1 : payload.meta.total_pages || 1;
      byId("page").textContent = query ? payload.data.length + " results" : "Page " + page + " of " + pages;
      byId("prev").disabled = Boolean(query) || page <= 1;
      byId("next").disabled = Boolean(query) || page >= pages;
    } catch (error) {
      byId("catalog").replaceChildren(row(["Could not load the catalogue: " + error.message]));
    }
  }

  byId("query").addEventListener("input", function () {
    clearTimeout(timer);
    timer = setTimeout(function () { page = 1; loadCatalog(); }, 320);
  });
  byId("type").addEventListener("change", function () { page = 1; loadCatalog(); });
  byId("prev").addEventListener("click", function () { page -= 1; loadCatalog(); });
  byId("next").addEventListener("click", function () { page += 1; loadCatalog(); });
  loadOverview();
  loadCatalog();
})();
