/* MovieMate dashboard: every title on screen comes from the REST API. */
(function () {
  "use strict";

  var API_BASE = "/api";
  var FALLBACK_POSTER = "/media/fallback/poster.svg";
  var PAGE_SIZE = 60;

  var state = {
    moviesPage: 1,
    seriesPage: 1,
    moviesTotalPages: 1,
    seriesTotalPages: 1,
    trending: [],
    searchTimer: null,
    activeTitle: null,
    lastFocus: null,
    myList: readList()
  };

  /* ------------------------------------------------------------- utilities */
  function readList() {
    try {
      var saved = JSON.parse(localStorage.getItem("moviemate.myList") || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch (error) {
      return [];
    }
  }

  function saveList() {
    try {
      localStorage.setItem("moviemate.myList", JSON.stringify(state.myList));
    } catch (error) {
      /* private browsing: the list still works for this page view */
    }
  }

  async function apiGet(path) {
    var response = await fetch(API_BASE + path, {
      headers: { Accept: "application/json" },
      cache: "no-store"
    });
    var payload;
    try {
      payload = await response.json();
    } catch (error) {
      throw new Error("The server returned an unreadable response.");
    }
    if (!response.ok || payload.success === false) {
      throw new Error((payload.error && payload.error.message) || "Request failed (" + response.status + ").");
    }
    return payload;
  }

  async function apiPost(path, body) {
    var response = await fetch(API_BASE + path, {
      method: "POST",
      headers: { "Accept": "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store"
    });
    var payload;
    try {
      payload = await response.json();
    } catch (error) {
      throw new Error("The server returned an unreadable response.");
    }
    if (!response.ok || payload.success === false) {
      throw new Error((payload.error && payload.error.message) || "Request failed (" + response.status + ").");
    }
    return payload;
  }

  function sendFeedback(contentId, event) {
    // Learning signals are best-effort; they never block the UI.
    apiPost("/feedback", { content_id: contentId, event: event }).catch(function () {});
  }

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function safeUrl(url) {
    return typeof url === "string" && url.trim() ? url.trim() : FALLBACK_POSTER;
  }

  function posterImage(url, alt) {
    var image = element("img");
    image.src = safeUrl(url);
    image.alt = alt || "Poster";
    image.loading = "lazy";
    image.decoding = "async";
    image.addEventListener("error", function () {
      if (!image.src.endsWith(FALLBACK_POSTER)) image.src = FALLBACK_POSTER;
    });
    return image;
  }

  function metaLine(item, extra) {
    var parts = [item.release_year || "Year unknown"];
    if (Array.isArray(item.genres) && item.genres.length) parts.push(item.genres.slice(0, 2).join(", "));
    if (typeof item.rating === "number") parts.push("★ " + item.rating.toFixed(1));
    if (item.media_type === "tv") parts.push("Series");
    if (extra) parts.push(extra);
    return parts.join(" · ");
  }

  var toastTimer = null;
  function toast(message) {
    var node = document.getElementById("mm-toast");
    if (!node) {
      node = element("div", "mm-toast");
      node.id = "mm-toast";
      node.setAttribute("role", "status");
      document.body.appendChild(node);
    }
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { node.classList.remove("show"); }, 2200);
  }

  function addToMyListButton(contentId) {
    var button = element("button", "mm-add", state.myList.indexOf(contentId) >= 0 ? "✓" : "+");
    button.type = "button";
    button.title = state.myList.indexOf(contentId) >= 0 ? "Remove from My List" : "Add to My List";
    button.addEventListener("click", function (event) {
      event.stopPropagation();
      var index = state.myList.indexOf(contentId);
      if (index >= 0) {
        state.myList.splice(index, 1);
        button.textContent = "+";
        button.title = "Add to My List";
        sendFeedback(contentId, "remove");
        toast("Removed from My List");
      } else {
        state.myList.unshift(contentId);
        button.textContent = "✓";
        button.title = "Remove from My List";
        sendFeedback(contentId, "save");
        toast("Added to My List");
      }
      saveList();
      if (isVisible("page-mylist")) renderMyList();
    });
    return button;
  }

  function cardFor(item, extra, options) {
    // An article with an explicit role avoids nested interactive controls:
    // the card opens details, while the + / hide buttons are separate actions.
    var card = element("article", "card mm-card");
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", "Open details for " + (item.title || "title"));
    var poster = posterImage(item.poster_url, (item.title || "Title") + " poster");
    card.appendChild(poster);
    var title = element("strong", "mm-card-title", item.title || "Untitled");
    var meta = element("span", "mm-card-meta", metaLine(item, extra));
    card.append(title, meta, addToMyListButton(item.content_id));

    if (options && options.dismissible) {
      var hide = element("button", "mm-hide", "×");
      hide.type = "button";
      hide.title = "Show fewer like this";
      hide.setAttribute("aria-label", "Show fewer titles like " + (item.title || "this title"));
      hide.addEventListener("click", function (event) {
        event.stopPropagation();
        sendFeedback(item.content_id, "dismiss");
        card.remove();
      });
      card.appendChild(hide);
    }

    card.addEventListener("click", function () { openDetails(item.content_id); });
    card.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openDetails(item.content_id);
      }
    });
    return card;
  }

  function grid(container, items, extra) {
    var wrapper = element("div", "card-grid mm-grid");
    items.forEach(function (item) { wrapper.appendChild(cardFor(item, extra)); });
    container.appendChild(wrapper);
    return wrapper;
  }

  /* A horizontally scrolling row with arrow buttons (home page). */
  function row(container, items) {
    var wrap = element("div", "mm-row-wrap");
    var track = element("div", "mm-row");
    items.forEach(function (item) { track.appendChild(cardFor(item)); });
    function arrow(direction, label) {
      var button = element("button", "mm-arrow mm-arrow-" + (direction < 0 ? "prev" : "next"), direction < 0 ? "‹" : "›");
      button.type = "button";
      button.setAttribute("aria-label", label);
      button.addEventListener("click", function () {
        track.scrollBy({ left: direction * track.clientWidth * 0.85, behavior: "smooth" });
      });
      return button;
    }
    wrap.append(arrow(-1, "Scroll left"), track, arrow(1, "Scroll right"));
    container.appendChild(wrap);
  }

  function sectionHeading(container, text, hint) {
    var heading = element("div", "mm-section-heading");
    heading.appendChild(element("h2", "", text));
    if (hint) heading.appendChild(element("span", "mm-hint", hint));
    container.appendChild(heading);
  }

  function stateMessage(container, text) {
    container.appendChild(element("p", "mm-message", text));
  }

  function loadingText(text, withCards) {
    var wrapper = element("div", "mm-loading", text);
    wrapper.setAttribute("role", "status");
    wrapper.setAttribute("aria-live", "polite");
    if (withCards) {
      var skeletons = element("div", "mm-skeleton");
      skeletons.setAttribute("aria-hidden", "true");
      for (var index = 0; index < 6; index += 1) skeletons.appendChild(element("span"));
      wrapper.appendChild(skeletons);
    }
    return wrapper;
  }

  function isVisible(pageId) {
    var page = document.getElementById(pageId);
    return Boolean(page && page.classList.contains("active"));
  }

  /* --------------------------------------------------------------- overlays */
  function ensureOverlay() {
    var overlay = document.getElementById("mm-detail-overlay");
    if (!overlay) {
      overlay = element("div", "mm-detail");
      overlay.id = "mm-detail-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-labelledby", "mm-detail-title");
      var panel = element("div", "mm-detail-panel");
      panel.id = "mm-detail-panel";
      overlay.appendChild(panel);
      document.body.appendChild(overlay);
      overlay.addEventListener("click", function (event) {
        if (event.target === overlay) closeDetails();
      });
    }
    return overlay;
  }

  function closeDetails() {
    var overlay = document.getElementById("mm-detail-overlay");
    if (overlay) overlay.classList.remove("open");
    state.activeTitle = null;
    document.body.style.overflow = "";
    if (state.lastFocus && document.contains(state.lastFocus)) {
      state.lastFocus.focus();
    }
    state.lastFocus = null;
    if (window.location.pathname.indexOf("/title/") === 0) {
      window.history.pushState({}, "", "/dashboard.html");
    }
  }

  function link(label, url, className) {
    var anchor = element("a", className || "mm-link", label);
    anchor.href = url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    return anchor;
  }

  function providerCard(provider) {
    var anchor = element("a", "mm-provider");
    anchor.href = provider.link || "https://www.justwatch.com/";
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    if (provider.logo_url) anchor.appendChild(posterImage(provider.logo_url, provider.name));
    anchor.appendChild(element("span", "mm-provider-name", provider.name));
    return anchor;
  }

  function renderAvailability(target, availability) {
    var providers = availability.providers || {};
    var labels = {
      flatrate: "Stream",
      free: "Free",
      ads: "Free with ads",
      rent: "Rent",
      buy: "Buy"
    };
    var total = 0;
    Object.keys(labels).forEach(function (key) {
      var items = providers[key] || [];
      if (!items.length) return;
      total += items.length;
      target.appendChild(element("h3", "", labels[key] + " · " + availability.region));
      var row = element("div", "mm-provider-grid");
      items.forEach(function (provider) { row.appendChild(providerCard(provider)); });
      target.appendChild(row);
    });
    if (!total) {
      target.appendChild(element("p", "mm-note", "No providers are listed for " + availability.region + " in TMDB right now."));
    }
    var links = element("div", "mm-links");
    links.appendChild(link("See all provider options", availability.provider_page_url));
    target.appendChild(links);
    target.appendChild(element("p", "mm-note", availability.note || ""));
  }

  function renderCinema(target, cinema) {
    if (!cinema || !cinema.applicable) {
      target.appendChild(element("p", "mm-note", "This is a TV series, so cinema showtimes are not applicable."));
      if (cinema && cinema.links) {
        var seriesLinks = element("div", "mm-links");
        cinema.links.forEach(function (item) { seriesLinks.appendChild(link(item.label, item.url)); });
        target.appendChild(seriesLinks);
      }
      return;
    }
    var dates = cinema.release_dates || [];
    if (dates.length) {
      var dateRow = element("div", "mm-dates");
      dates.forEach(function (item) {
        dateRow.appendChild(element("span", "mm-date", item.country + " · " + item.date + " · " + item.type));
      });
      target.appendChild(dateRow);
    }
    var cinemaLinks = element("div", "mm-links");
    (cinema.links || []).forEach(function (item) { cinemaLinks.appendChild(link(item.label, item.url)); });
    target.appendChild(cinemaLinks);
    target.appendChild(element("p", "mm-note", "TMDB supplies release dates, not live seat availability. Open a ticketing link above for current showtimes near you."));
  }

  function renderSimilar(target, results, meta) {
    if (!results.length) {
      target.appendChild(element("p", "mm-note", "No similar titles were found for this title."));
      return;
    }
    var gridNode = element("div", "card-grid mm-grid");
    results.forEach(function (item) {
      gridNode.appendChild(cardFor(
        item,
        "match " + Number(item.similarity_score).toFixed(3),
        { dismissible: true }
      ));
    });
    target.appendChild(gridNode);
    var label = meta && meta.personalization && meta.personalization.ranking ===
      "time_decayed_repetition_penalty_epsilon_greedy_bandit"
      ? "Ranked by story similarity, with recently shown titles lowered and your feedback applied."
      : "Ranked by story similarity only; this session has no personalisation yet.";
    target.appendChild(element("p", "mm-note", label + " Use × to show fewer like a title."));
  }

  function renderDetail(payload) {
    var overlay = ensureOverlay();
    var panel = document.getElementById("mm-detail-panel");
    panel.replaceChildren();

    var close = element("button", "mm-detail-close", "×");
    close.type = "button";
    close.title = "Close details";
    close.addEventListener("click", closeDetails);
    panel.appendChild(close);

    var hero = element("div", "mm-hero");
    hero.appendChild(posterImage(payload.backdrop_url || payload.poster_url, payload.title + " backdrop"));
    var heroContent = element("div", "mm-hero-content");
    heroContent.appendChild(element("span", "mm-kind", payload.media_type === "tv" ? "Series" : "Movie"));
    var heading = element("h2", "", payload.title || "Untitled");
    heading.id = "mm-detail-title";
    heroContent.appendChild(heading);
    heroContent.appendChild(element("p", "mm-detail-meta", metaLine(payload)));
    var heroActions = element("div", "mm-actions");
    var listButton = element("button", "mm-action", state.myList.indexOf(payload.content_id) >= 0 ? "✓ In My List" : "+ My List");
    listButton.type = "button";
    listButton.addEventListener("click", function () {
      var at = state.myList.indexOf(payload.content_id);
      if (at >= 0) { state.myList.splice(at, 1); sendFeedback(payload.content_id, "remove"); toast("Removed from My List"); }
      else { state.myList.unshift(payload.content_id); sendFeedback(payload.content_id, "save"); toast("Added to My List"); }
      saveList();
      listButton.textContent = state.myList.indexOf(payload.content_id) >= 0 ? "✓ In My List" : "+ My List";
      if (isVisible("page-mylist")) renderMyList();
    });
    heroActions.appendChild(listButton);
    heroContent.appendChild(heroActions);
    hero.appendChild(heroContent);
    panel.appendChild(hero);

    var body = element("div", "mm-detail-body");
    body.appendChild(element("p", "mm-overview", payload.overview || payload.short_description || "No overview was provided in the dataset."));

    var chips = element("div", "mm-chips");
    (payload.genres || []).forEach(function (genre) { chips.appendChild(element("span", "mm-chip", genre)); });
    if (payload.number_of_seasons) chips.appendChild(element("span", "mm-chip", payload.number_of_seasons + " season" + (payload.number_of_seasons === 1 ? "" : "s")));
    if (payload.number_of_episodes) chips.appendChild(element("span", "mm-chip", payload.number_of_episodes + " episodes"));
    if (payload.status) chips.appendChild(element("span", "mm-chip", payload.status));
    body.appendChild(chips);

    if ((payload.cast || []).length) body.appendChild(element("p", "mm-detail-meta", "Cast: " + payload.cast.slice(0, 8).join(", ")));
    if ((payload.director || []).length) body.appendChild(element("p", "mm-detail-meta", "Director: " + payload.director.join(", ")));
    if (payload.homepage) body.appendChild(link("Official website", payload.homepage, "mm-link"));

    var availability = element("section", "mm-block");
    availability.appendChild(element("h2", "", "Streaming & where to watch"));
    availability.appendChild(loadingText("Loading live providers…"));
    body.appendChild(availability);

    var cinema = element("section", "mm-block");
    cinema.appendChild(element("h2", "", "Cinema showtimes"));
    cinema.appendChild(loadingText("Loading cinema links…"));
    body.appendChild(cinema);

    var similar = element("section", "mm-block");
    similar.appendChild(element("h2", "", "More like this"));
    similar.appendChild(loadingText("Finding similar titles…", true));
    body.appendChild(similar);

    panel.appendChild(body);
    overlay.classList.add("open");
    document.body.style.overflow = "hidden";
    close.focus();

    var id = encodeURIComponent(payload.content_id);
    function fill(section, heading, request, draw, failure) {
      request.then(function (response) {
        section.replaceChildren(element("h2", "", heading));
        draw(response);
      }).catch(function (error) {
        section.replaceChildren(element("h2", "", heading), element("p", "mm-note", failure(error)));
      });
    }
    var watch = apiGet("/titles/" + id + "/watch");
    fill(availability, "Streaming & where to watch", watch,
      function (response) { renderAvailability(availability, response.data); },
      function () { return "Availability could not be loaded right now."; });
    fill(cinema, "Cinema showtimes", watch,
      function (response) { renderCinema(cinema, response.data.cinema); },
      function () { return "Cinema links could not be loaded right now."; });
    fill(similar, "More like this", apiGet("/titles/" + id + "/recommendations?limit=12"),
      function (response) { renderSimilar(similar, response.data, response.meta); },
      function (error) {
        return error.message.indexOf("not in the trained model") >= 0
          ? "This title was added recently, so the model has no similar titles for it yet."
          : "Recommendations could not be loaded: " + error.message;
      });
  }

  async function openDetails(contentId, pushState) {
    if (!contentId) return;
    state.activeTitle = contentId;
    var overlay = ensureOverlay();
    var panel = document.getElementById("mm-detail-panel");
    if (!overlay.classList.contains("open")) state.lastFocus = document.activeElement;
    overlay.classList.add("open");
    document.body.style.overflow = "hidden";
    panel.replaceChildren(loadingText("Loading title details…"));
    sendFeedback(contentId, "open");

    if (pushState !== false && window.history && window.history.pushState) {
      window.history.pushState({ mmTitle: contentId }, "", "/title/" + encodeURIComponent(contentId));
    }
    try {
      var response = await apiGet("/titles/" + encodeURIComponent(contentId));
      if (state.activeTitle !== contentId) return;
      renderDetail(response.data);
    } catch (error) {
      panel.replaceChildren(
        element("div", "mm-loading", "Could not load this title: " + error.message),
        (function () {
          var back = element("button", "mm-action", "Close");
          back.addEventListener("click", closeDetails);
          return back;
        })()
      );
    }
  }

  /* ----------------------------------------------------------------- data */
  async function loadSection(pageId, path, heading, hint) {
    var container = document.getElementById(pageId);
    if (!container) return [];
    try {
      var response = await apiGet(path);
      sectionHeading(container, heading, hint);
      if (!response.data.length) stateMessage(container, "No titles are available here yet.");
      else grid(container, response.data, hint ? undefined : "top pick");
      return response.data;
    } catch (error) {
      sectionHeading(container, heading);
      stateMessage(container, "Could not load titles: " + error.message);
      return [];
    }
  }

  var LANGUAGE_NAMES = {
    en: "English", hi: "Hindi", ja: "Japanese", ko: "Korean", fr: "French", es: "Spanish", zh: "Chinese",
    de: "German", pt: "Portuguese", it: "Italian", ta: "Tamil", te: "Telugu", ml: "Malayalam", tl: "Filipino",
    tr: "Turkish", ru: "Russian", th: "Thai", id: "Indonesian", sv: "Swedish", pl: "Polish"
  };
  function languageName(code) { return LANGUAGE_NAMES[code] || code.toUpperCase(); }

  var browse = {
    movies: { id: "page-movies", path: "/movies", noun: "movies" },
    tv: { id: "page-tv", path: "/series", noun: "series" }
  };
  var genreList = null;
  var languageList = [];

  async function setupBrowse(kind) {
    var cfg = browse[kind];
    var container = document.getElementById(cfg.id);
    if (!container) return;
    if (!genreList) {
      try {
        var filters = (await apiGet("/filters")).data;
        genreList = filters.genres;
        languageList = filters.languages;
      } catch (error) { genreList = []; languageList = []; }
    }
    var bar = element("div", "mm-filters");
    var genre = element("select");
    genre.setAttribute("aria-label", "Filter by genre");
    genre.appendChild(new Option("All genres", ""));
    genreList.forEach(function (name) { genre.appendChild(new Option(name, name)); });
    var language = element("select");
    language.setAttribute("aria-label", "Filter by language");
    language.appendChild(new Option("All languages", ""));
    languageList.forEach(function (code) { language.appendChild(new Option(languageName(code), code)); });
    var sort = element("select");
    sort.setAttribute("aria-label", "Sort order");
    [["popularity_desc", "Most popular"], ["release_date_desc", "Newest"], ["title_asc", "A to Z"]].forEach(function (pair) {
      sort.appendChild(new Option(pair[1], pair[0]));
    });
    var count = element("span", "mm-hint");
    bar.append(genre, language, sort, count);
    var results = element("div", "mm-results");
    var more = element("button", "mm-action", "Load more");
    more.type = "button";
    container.append(bar, results, more);

    var page = 1, pages = 1, ticket = 0;
    async function load(reset) {
      var mine = ++ticket;
      if (reset) { page = 1; results.replaceChildren(loadingText("Loading " + cfg.noun + "…", true)); }
      var query = "?page=" + page + "&per_page=" + PAGE_SIZE + "&sort=" + sort.value +
        (genre.value ? "&genre=" + encodeURIComponent(genre.value) : "") +
        (language.value ? "&language=" + encodeURIComponent(language.value) : "");
      try {
        var response = await apiGet(cfg.path + query);
        if (mine !== ticket) return;
        if (reset) results.replaceChildren();
        if (!response.data.length && reset) stateMessage(results, "Nothing matches these filters.");
        else grid(results, response.data);
        pages = response.meta.total_pages || 1;
        count.textContent = response.meta.total.toLocaleString() + " titles";
        more.hidden = page >= pages;
      } catch (error) {
        if (mine === ticket) results.replaceChildren(element("p", "mm-message", "Could not load " + cfg.noun + ": " + error.message));
      }
    }
    cfg.apply = function (choice) {
      genre.value = choice.genre || "";
      language.value = choice.language || "";
      sort.value = "popularity_desc";
      load(true);
    };
    genre.addEventListener("change", function () { load(true); });
    language.addEventListener("change", function () { load(true); });
    sort.addEventListener("change", function () { load(true); });
    more.addEventListener("click", function () { page += 1; load(false); });
    load(true);
  }

  async function renderMyList() {
    var container = document.getElementById("page-mylist");
    if (!container) return;
    var dynamic = container.querySelector("#mm-my-list-dynamic");
    if (!dynamic) {
      dynamic = element("div");
      dynamic.id = "mm-my-list-dynamic";
      container.appendChild(dynamic);
    }
    dynamic.replaceChildren();
    if (!state.myList.length) {
      dynamic.appendChild(element("p", "mm-message", "Use the + button on any title to add it here."));
      return;
    }
    sectionHeading(dynamic, "Saved titles", state.myList.length + " saved");
    var results = await Promise.all(state.myList.map(function (id) {
      return apiGet("/titles/" + encodeURIComponent(id)).then(function (response) {
        return response.data;
      }).catch(function () { return null; });
    }));
    var valid = results.filter(Boolean);
    if (!valid.length) stateMessage(dynamic, "Saved titles could not be loaded.");
    else grid(dynamic, valid);
  }

  function renderShuffle() {
    var container = document.getElementById("page-shuffle");
    if (!container) return;
    var dynamic = container.querySelector("#mm-shuffle-dynamic");
    if (!dynamic) {
      dynamic = element("div");
      dynamic.id = "mm-shuffle-dynamic";
      container.appendChild(dynamic);
    }
    dynamic.replaceChildren();
    var button = element("button", "mm-action", "Pick something for me");
    button.addEventListener("click", function () {
      var pool = state.trending.length ? state.trending : state.shufflePool || [];
      if (!pool.length) return;
      var picked = pool[Math.floor(Math.random() * pool.length)];
      openDetails(picked.content_id);
    });
    dynamic.appendChild(button);
    dynamic.appendChild(element("p", "mm-note", "Picks from the live trending catalogue."));
  }

  async function runSearch(query) {
    var container = document.getElementById("page-search");
    if (!container) return;
    var dynamic = container.querySelector("#mm-search-dynamic");
    if (!dynamic) {
      dynamic = element("div");
      dynamic.id = "mm-search-dynamic";
      container.appendChild(dynamic);
    }
    if (!query) {
      dynamic.replaceChildren();
      return;
    }
    dynamic.replaceChildren(element("p", "mm-note", "Searching…"));
    try {
      var response = await apiGet("/search?q=" + encodeURIComponent(query) + "&limit=50");
      dynamic.replaceChildren();
      sectionHeading(dynamic, "Results for “" + query + "”", response.data.length + " found");
      if (!response.data.length) stateMessage(dynamic, "No movies or series matched that search.");
      else grid(dynamic, response.data);
    } catch (error) {
      dynamic.replaceChildren(element("p", "mm-note", "Search failed: " + error.message));
    }
  }

  function renderHero(container, item) {
    var hero = element("section", "home-hero");
    hero.appendChild(posterImage(item.backdrop_url || item.poster_url, ""));
    var text = element("div", "home-hero-text");
    text.append(
      element("span", "home-hero-label", "Most popular right now"),
      element("h2", "", item.title),
      element("p", "mm-detail-meta", metaLine(item)),
      element("p", "home-hero-blurb", item.short_description || "")
    );
    var actions = element("div", "mm-actions");
    var info = element("button", "mm-action mm-primary", "More info");
    info.type = "button";
    info.addEventListener("click", function () { openDetails(item.content_id); });
    var add = element("button", "mm-action", state.myList.indexOf(item.content_id) >= 0 ? "✓ In My List" : "+ My List");
    add.type = "button";
    add.addEventListener("click", function () {
      var at = state.myList.indexOf(item.content_id);
      if (at >= 0) { state.myList.splice(at, 1); sendFeedback(item.content_id, "remove"); toast("Removed from My List"); }
      else { state.myList.unshift(item.content_id); sendFeedback(item.content_id, "save"); toast("Added to My List"); }
      saveList();
      add.textContent = state.myList.indexOf(item.content_id) >= 0 ? "✓ In My List" : "+ My List";
    });
    actions.append(info, add);
    text.appendChild(actions);
    hero.appendChild(text);
    container.appendChild(hero);
  }

  function showBrowse(kind, choice) {
    var nav = document.querySelector('button.nav-item[data-target="' + browse[kind].id + '"]');
    if (nav) nav.click();
    if (browse[kind].apply) browse[kind].apply(choice);
    window.scrollTo({ top: 0 });
  }

  function renderCategories(container, categories) {
    if (!categories.length) return;
    sectionHeading(container, "Browse by category", "opens the full list");
    var grid = element("div", "cat-grid");
    categories.forEach(function (category) {
      var tile = element("button", "cat-tile");
      tile.type = "button";
      tile.appendChild(posterImage(category.image, ""));
      tile.append(
        element("span", "cat-name", category.name),
        element("span", "cat-count", category.count.toLocaleString() + " titles")
      );
      tile.addEventListener("click", function () { showBrowse("movies", { genre: category.name }); });
      grid.appendChild(tile);
    });
    container.appendChild(grid);
  }

  function renderLanguages(container, languages) {
    if (!languages.length) return;
    sectionHeading(container, "Browse by language", "movies");
    var list = element("div", "chip-row");
    languages.forEach(function (item) {
      var chip = element("button", "chip", item.name);
      chip.type = "button";
      chip.appendChild(element("span", "", item.count.toLocaleString()));
      chip.addEventListener("click", function () { showBrowse("movies", { language: item.code }); });
      list.appendChild(chip);
    });
    container.appendChild(list);
  }

  async function loadHome() {
    var container = document.getElementById("page-home");
    var loading = loadingText("Loading your home page…", true);
    container.replaceChildren(loading);
    try {
      var data = (await apiGet("/home")).data;
      container.replaceChildren();
      if (data.hero) renderHero(container, data.hero);
      data.rows.forEach(function (section) {
        if (!section.items.length) return;
        sectionHeading(container, section.title, section.hint);
        row(container, section.items);
        if (section.title === "Trending movies") renderCategories(container, data.categories || []);
      });
      renderLanguages(container, data.languages || []);
    } catch (error) {
      container.replaceChildren();
      stateMessage(container, "Could not load the home page: " + error.message);
    }
  }

  async function loadAccount() {
    var box = document.getElementById("account");
    try {
      var user = (await apiGet("/session")).data;
      if (!user) {
        var signIn = element("a", "mm-link", "Sign in");
        signIn.href = "/";
        box.replaceChildren(signIn);
        return;
      }
      var out = element("button", "mm-action", "Sign out");
      out.type = "button";
      out.addEventListener("click", async function () {
        await fetch(API_BASE + "/session", { method: "DELETE" });
        window.location.assign("/");
      });
      box.replaceChildren(element("span", "", "Signed in as " + user.email), out);
    } catch (error) {
      box.replaceChildren();
    }
  }

  function bindNavigation() {
    document.querySelectorAll("button.nav-item").forEach(function (item) {
      item.addEventListener("click", function () {
        document.querySelectorAll(".nav-item").forEach(function (nav) {
          nav.removeAttribute("aria-current");
        });
        item.setAttribute("aria-current", "page");
        var target = item.getAttribute("data-target");
        document.querySelectorAll("button.nav-item").forEach(function (nav) {
          nav.classList.toggle("active", nav === item);
        });
        document.querySelectorAll(".page-section").forEach(function (page) {
          page.classList.toggle("active", page.id === target);
        });
        if (target === "page-home") loadHome();
        if (target === "page-mylist") renderMyList();
        if (target === "page-shuffle") renderShuffle();
      });
    });
    var search = document.querySelector('#page-search .search-input');
    if (search) {
      search.setAttribute("type", "search");
      search.setAttribute("aria-label", "Search movies and series");
      search.addEventListener("input", function () {
        clearTimeout(state.searchTimer);
        var query = search.value.trim();
        state.searchTimer = setTimeout(function () { runSearch(query); }, 320);
      });
      search.addEventListener("keydown", function (event) {
        if (event.key === "Enter") event.preventDefault();
      });
    }
    window.addEventListener("popstate", function (event) {
      if (event.state && event.state.mmTitle) openDetails(event.state.mmTitle, false);
      else {
        var overlay = document.getElementById("mm-detail-overlay");
        if (overlay) overlay.classList.remove("open");
        state.activeTitle = null;
        document.body.style.overflow = "";
      }
    });
  }

  async function init() {
    bindNavigation();
    var activeNav = document.querySelector(".nav-item.active");
    if (activeNav) activeNav.setAttribute("aria-current", "page");
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeDetails();
    });
    loadAccount();
    loadHome();
    renderMyList();
    renderShuffle();

    var movieTrending = loadSection(
      "page-trending", "/trending?limit=8&media_type=movie", "Trending movies", "live from TMDB catalogue"
    );
    var seriesTrending = apiGet("/trending?limit=8&media_type=tv").then(function (response) {
      return response.data;
    }).catch(function () { return []; });

    Promise.all([movieTrending, seriesTrending]).then(function (results) {
      state.trending = (results[0] || []).concat(results[1] || []);
      state.shufflePool = state.trending;
      if (results[1] && results[1].length) {
        var trendingContainer = document.getElementById("page-trending");
        if (trendingContainer && !document.getElementById("mm-trending-series")) {
          sectionHeading(trendingContainer, "Trending series", "live from the catalogue");
          var seriesGrid = grid(trendingContainer, results[1], "top pick");
          seriesGrid.id = "mm-trending-series";
        }
      }
      renderShuffle();
    });

    setupBrowse("movies");
    setupBrowse("tv");

    var deepLink = window.location.pathname.match(/^\/title\/([^/]+)$/);
    if (deepLink) openDetails(decodeURIComponent(deepLink[1]), false);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
