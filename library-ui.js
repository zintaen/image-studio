/* Image Studio collection tools. The base UI remains usable if this extension fails. */
(() => {
  const t = window.t,
    tDeep = window.tDeep;
  const library = $("#library");
  const smallScreen = matchMedia("(max-width: 620px)");
  const chosen = new Map();
  let pageItems = [],
    inTrash = false,
    selecting = false,
    duplicateMode = false;
  let loading = 0,
    searchDelay,
    facets = {},
    mutating = false;
  let openList = [],
    index = 0,
    pair = null,
    zoom = 1,
    panX = 0,
    panY = 0;
  let undoTimer;
  const rootId = (id) => "#lib-" + id;
  const el = (id) => $(rootId(id));
  const src = (item) =>
    item.archived_at
      ? "/library/bin/" + encodeURIComponent(item.id)
      : url(item);
  const preview = (item) =>
    item.archived_at ? src(item) : "/preview/" + item.id;
  const bytes = (size) =>
    !size
      ? "—"
      : size < 1048576
        ? Math.round(size / 1024) + " KiB"
        : (size / 1048576).toFixed(1) + " MiB";
  const dateLabel = (v) =>
    v
      ? new Date(v).toLocaleString(studioLang() === "en" ? "en-US" : "vi-VN", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : t("Không có ngày");
  const shortDay = (v) =>
    v
      ? new Date(v).toLocaleDateString(studioLang() === "en" ? "en-US" : "vi-VN", {
          weekday: "long",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        })
      : t("Không có ngày");
  const seconds = (j) => Math.round(j.duration || j.seconds || 0);
  const shortTime = (s) =>
    s > 59
      ? studioLang() === "en"
        ? Math.floor(s / 60) + "m " + (s % 60) + "s"
        : Math.floor(s / 60) + " phút " + (s % 60) + " giây"
      : s + " " + t("giây");
  function textNode(tag, content, cls = "") {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = content;
    return node;
  }
  function btn(name, text, handler, tooltip = text) {
    const node = document.createElement("button");
    node.type = "button";
    if (name) node.innerHTML = icon(name);
    if (text) node.append(document.createTextNode(text));
    node.title = tooltip;
    node.setAttribute("aria-label", tooltip);
    node.onclick = handler;
    return node;
  }
  function activeButton(node, active) {
    node.classList.toggle("on", active);
    node.setAttribute("aria-pressed", String(active));
  }
  function message(text) {
    const d = document.querySelector("dialog.lib-dialog[open]");
    if (!d) return notify(text);
    const status = d.querySelector(".lib-status");
    if (status) status.textContent = text;
  }
  async function data(path, body) {
    const response = await fetch(
      "/library/" + path,
      body
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : { cache: "no-store" },
    );
    if (!response.ok) throw Error(tDeep((await response.text()).slice(0, 180)));
    return response.json();
  }
  library.querySelector(".row").classList.add("lib-heading");
  const fullButton = btn("grid", t("Tất cả"), () => switchTab("all"));
  const trashTab = btn("trash", t("Thùng rác"), () => switchTab("bin"));
  trashTab.removeAttribute("aria-label");
  const tabs = textNode("div", "", "lib-tabs");
  tabs.append(fullButton, $("#favorites"), trashTab);
  library.querySelector(".row").append(tabs);
  $("#favorites").onclick = () => switchTab("star");
  $("#gallery").insertAdjacentHTML(
    "beforebegin",
    `
    <div class="lib-tools" id="lib-tools">
      <button id="lib-filter" aria-expanded="false" aria-controls="lib-filters">${icon("sliders")} ${t("Bộ lọc")}</button>
      <select id="lib-sort" aria-label="${t("Sắp xếp")}">
        <option value="new">${t("Mới nhất")}</option><option value="old">${t("Cũ nhất")}</option>
        <option value="large">${t("Dung lượng lớn")}</option><option value="small">${t("Dung lượng nhỏ")}</option>
        <option value="slow">${t("Tạo lâu nhất")}</option><option value="fast">${t("Tạo nhanh nhất")}</option>
      </select>
      <label class="lib-resize" title="${t("Cỡ ảnh")}">${icon("grid")} <input id="lib-size" aria-label="${t("Cỡ ảnh")}" type="range" min="145" max="360" step="5"></label>
      <button id="lib-select">${t("Chọn ảnh")}</button>
    </div>
    <div id="lib-filters" class="lib-filters" hidden>
      <label>${t("Album")}<select id="lib-album"></select></label>
      <label>${t("Thư mục")}<select id="lib-folder"></select></label>
      <label>${t("Thẻ")}<select id="lib-tag"></select></label>
      <label>Model<select id="lib-model_label"></select></label>
      <label>${t("Loại")}<select id="lib-kind"></select></label>
      <label>${t("Tỉ lệ")}<select id="lib-ratio"></select></label>
      <label>${t("Từ ngày")}<input type="date" id="lib-since"></label>
      <label>${t("Đến ngày")}<input type="date" id="lib-until"></label>
      <button id="lib-duplicates">${icon("copy")} ${t("Tìm ảnh trùng")}</button>
      <button id="lib-reset">${t("Xóa bộ lọc")}</button>
    </div>
    <div class="lib-banner" id="lib-notice" hidden></div>
    <div id="lib-bulk" class="lib-bulk" hidden>
      <strong id="lib-count"></strong><button id="lib-all">${t("Chọn trang")}</button>
      <button id="lib-clear">${t("Bỏ chọn")}</button>
      <button id="lib-compare">${icon("layers")} ${t("So sánh")}</button>
      <button id="lib-label">${t("Phân loại")}</button>
      <button id="lib-export">${icon("download")} ${t("Xuất ảnh")}</button>
      <button id="lib-rename">${icon("edit")} ${t("Đổi tên")}</button>
      <button id="lib-sheet">${icon("grid")} ${t("Contact sheet")}</button>
      <button id="lib-restore">${t("Khôi phục")}</button>
      <button id="lib-remove" class="lib-danger">${icon("trash")} ${t("Xóa")}</button>
    </div>`,
  );
  el("tools").prepend($("#search"));
  $("#search").placeholder = t("Tìm mô tả, thẻ, tên file hoặc seed");
  $("#search").setAttribute("aria-label", $("#search").placeholder);

  /* Track B shell: facet rail + main column + inspector */
  const shell = textNode("div", "", "lb-shell");
  const rail = textNode("aside", "", "lb-rail");
  rail.setAttribute("aria-label", t("Bộ lọc thư viện"));
  const railSearch = textNode("div", "", "lb-rail-search");
  railSearch.append($("#search"));
  const navColl = textNode("nav", "", "lb-rail-group");
  navColl.setAttribute("aria-label", t("Bộ sưu tập"));
  const navKind = textNode("nav", "", "lb-rail-group");
  navKind.setAttribute("aria-label", t("Loại"));
  const navTag = textNode("nav", "", "lb-rail-group");
  navTag.setAttribute("aria-label", t("Thẻ phổ biến"));
  rail.append(railSearch, navColl, navKind, navTag);
  const main = textNode("div", "", "lb-main");
  const insp = textNode("aside", "", "lb-inspector");
  insp.setAttribute("aria-label", t("Chi tiết ảnh"));
  for (const child of [...library.children])
    if (child !== $("#search")) main.append(child);
  const statusbar = textNode("div", "", "lb-statusbar");
  main.append(statusbar);
  shell.append(rail, main, insp);
  library.append(shell);
  let lastTotal = 0,
    lastBin = 0;
  function railHead(text) {
    return textNode("p", text, "lb-rail-h");
  }
  function railItem(label, active, fn, count) {
    const b = textNode("button", "", "lb-rail-item");
    b.type = "button";
    b.append(document.createTextNode(label));
    if (count != null) b.append(textNode("span", String(count), "lb-rail-n"));
    if (active) {
      b.classList.add("on");
      b.setAttribute("aria-current", "true");
    }
    b.onclick = fn;
    return b;
  }
  function facetActive(key, value) {
    return !inTrash && !onlyStars && el(key).value === value;
  }
  function drawRail() {
    const coll = [railHead(t("Bộ sưu tập"))];
    coll.push(
      railItem(t("Tất cả ảnh"), !inTrash && !onlyStars, () => switchTab("all")),
      railItem(t("Yêu thích"), onlyStars, () => switchTab("star")),
    );
    for (const a of facets.album || [])
      coll.push(
        railItem(
          a,
          facetActive("album", a),
          () => {
            el("album").value = a;
            filterChanged();
          },
        ),
      );
    coll.push(
      railItem(
        t("Thùng rác"),
        inTrash,
        () => switchTab("bin"),
        lastBin || null,
      ),
    );
    navColl.replaceChildren(...coll);
    const kinds = (facets.kind || []).filter(Boolean);
    const kindNodes = [railHead(t("Loại"))];
    if (kinds.length)
      for (const k of kinds)
        kindNodes.push(
          railItem(
            t(k),
            facetActive("kind", k),
            () => {
              el("kind").value = k;
              filterChanged();
            },
          ),
        );
    else kindNodes.push(textNode("small", t("Chưa có dữ liệu"), "lb-rail-note"));
    navKind.replaceChildren(...kindNodes);
    const tags = (facets.tags || []).slice(0, 8);
    const tagNodes = [railHead(t("Thẻ phổ biến"))];
    if (tags.length) {
      tagNodes.push(
        railItem(t("Tất cả thẻ"), !el("tag").value && !inTrash, () => {
          el("tag").value = "";
          filterChanged();
        }),
      );
      for (const tag of tags)
        tagNodes.push(
          railItem(
            "#" + tag,
            facetActive("tag", tag),
            () => {
              el("tag").value = tag;
              filterChanged();
            },
          ),
        );
    } else tagNodes.push(textNode("small", t("Chưa có thẻ"), "lb-rail-note"));
    navTag.replaceChildren(...tagNodes);
  }
  function drawStatusbar() {
    statusbar.replaceChildren();
    const left = textNode("span", "", "lb-statusbar-l");
    left.textContent =
      lastTotal +
      " " +
      t("ảnh") +
      (chosen.size ? " · " + chosen.size + " " + t("đã chọn") : "");
    const right = textNode("span", "", "lb-statusbar-r");
    right.textContent = t("Space xem nhanh") + " · ⌘⌫ " + t("Xóa ảnh");
    statusbar.append(left, right);
  }
  function drawInspector() {
    insp.replaceChildren();
    insp.append(textNode("p", t("Ảnh đã chọn"), "lb-insp-h"));
    if (selecting && chosen.size === 1) {
      const j = [...chosen.values()][0];
      if (!j.missing) {
        const hero = textNode("div", "", "lb-insp-hero");
        const im = new Image();
        im.src = j.archived_at ? src(j) + "?thumb=1" : "/thumb/" + j.id;
        im.alt = "";
        hero.append(im);
        insp.append(hero);
      }
      const dl = document.createElement("dl");
      dl.className = "lb-meta";
      const rows = [
        [t("Tên hiển thị"), j.name || j.file],
        [t("Loại"), j.kind ? t(j.kind) : ""],
        [t("Kích thước"), j.width && j.height ? j.width + " × " + j.height : ""],
        [t("Dung lượng"), bytes(j.bytes)],
        [t("Đã tạo"), dateLabel(j.start || j.stamp || j.archived_at)],
        [t("Album"), j.album],
        [t("Thẻ"), j.tags?.length ? j.tags.map((x) => "#" + x).join(", ") : ""],
        [t("Model"), j.model_label || j.model_name],
      ];
      for (const [k, v] of rows)
        if (v) dl.append(textNode("dt", k), textNode("dd", String(v)));
      insp.append(dl);
      const actions = textNode("div", "", "lb-insp-actions");
      const add = (iconName, label, fn, cls = "") => {
        const b = btn(iconName, label, fn, label);
        if (cls) b.className = cls;
        actions.append(b);
      };
      if (!j.missing) add("expand", t("Xem nhanh"), () => viewer(j, pageItems));
      if (!j.archived_at) {
        add("layers", t("Phân loại"), () => organize([j]));
        add("download", t("Xuất ảnh"), () => exportDialog([j]));
        add("grid", "Finder", () => change("reveal", [j.id]));
      }
      add(j.archived_at ? "reset" : "trash", j.archived_at ? t("Khôi phục") : t("Xóa ảnh"), () =>
        change(j.archived_at ? "restore" : "trash", [j.id]), "lb-insp-danger");
      insp.append(actions);
    } else if (selecting && chosen.size > 1) {
      insp.append(
        textNode(
          "p",
          chosen.size + " " + t("ảnh đã chọn") + ". " + t("Dùng thanh công cụ phía trên để thao tác hàng loạt."),
          "lb-insp-note",
        ),
      );
    } else {
      insp.append(
        textNode(
          "p",
          lastTotal
            ? lastTotal + " " + t("ảnh trong thư viện.") + " " + t("Chọn ảnh để xem chi tiết, hoặc bấm Space để xem nhanh.")
            : t("Thư viện trống. Tạo ảnh đầu tiên để bắt đầu."),
          "lb-insp-note",
        ),
      );
    }
  }
  const filters = [
    "album",
    "folder",
    "tag",
    "model_label",
    "kind",
    "ratio",
    "since",
    "until",
  ];
  function updateSize() {
    library.style.setProperty("--lib-tile", el("size").value + "px");
    localStorage.setItem("studio.tileSize", el("size").value);
  }
  el("size").value =
    localStorage.getItem("studio.tileSize") ||
    (smallScreen.matches ? 145 : 230);
  el("size").oninput = updateSize;
  updateSize();
  function filterChanged() {
    libraryPage = 0;
    chosen.clear();
    bulk();
    gallery();
  }
  function resetFilters() {
    for (const f of filters) el(f).value = "";
    $("#search").value = "";
    duplicateMode = false;
    activeButton(el("duplicates"), false);
  }
  function switchTab(tab) {
    onlyStars = tab === "star";
    inTrash = tab === "bin";
    selecting = false;
    resetFilters();
    filterChanged();
  }
  $("#search").oninput = () => {
    clearTimeout(searchDelay);
    searchDelay = setTimeout(filterChanged, 160);
  };
  for (const id of [...filters, "sort"]) el(id).onchange = filterChanged;
  el("filter").onclick = () => {
    const h = (el("filters").hidden = !el("filters").hidden);
    el("filter").setAttribute("aria-expanded", String(!h));
  };
  el("reset").onclick = () => {
    resetFilters();
    filterChanged();
  };
  el("duplicates").onclick = async () => {
    const b = el("duplicates");
    if (duplicateMode) {
      duplicateMode = false;
      activeButton(b, false);
      filterChanged();
      return;
    }
    b.disabled = true;
    b.textContent = t("Đang kiểm tra…");
    try {
      const result = await data("duplicates", {});
      if (inTrash) return;
      duplicateMode = true;
      activeButton(b, true);
      filterChanged();
      if (result.skipped)
        notify(t("Không đọc được ") + result.skipped + t(" ảnh. Kiểm tra vị trí lưu ảnh."));
    } catch (e) {
      message(e.message);
    } finally {
      b.disabled = false;
      b.innerHTML = icon("copy") + " " + t("Tìm ảnh trùng");
    }
  };
  function bulk() {
    const n = chosen.size;
    el("select").textContent = selecting ? t("Xong") : t("Chọn ảnh");
    activeButton(el("select"), selecting);
    el("bulk").hidden = !selecting;
    el("count").textContent = n + " " + t("đã chọn");
    const selectedPage =
      pageItems.length && pageItems.every((j) => chosen.has(j.id));
    el("all").textContent = selectedPage ? t("Bỏ chọn trang") : t("Chọn trang");
    el("all").disabled = !pageItems.length;
    el("clear").disabled = !n;
    for (const id of ["export", "label", "remove", "restore", "compare", "rename", "sheet"])
      el(id).disabled = !n || mutating;
    for (const id of ["export", "label", "compare", "rename", "sheet"]) el(id).hidden = inTrash;
    el("compare").disabled = n !== 2;
    el("compare").title = t("Chọn đúng 2 ảnh để so sánh");
    el("restore").hidden = !inTrash;
    el("remove").innerHTML =
      icon("trash") + (inTrash ? " " + t("Chuyển sang Thùng rác macOS") : " " + t("Xóa"));
    for (const card of all("#gallery .libraryCard")) {
      const yes = chosen.has(card.dataset.id);
      card.classList.toggle("picked", yes);
      card
        .querySelector(".lib-check")
        .setAttribute("aria-pressed", String(yes));
      card.querySelector(".lib-check").textContent = yes ? "✓" : "";
    }
    library.classList.toggle("lib-selecting", selecting);
    drawStatusbar();
    drawInspector();
  }
  function toggle(j) {
    selecting = true;
    if (chosen.has(j.id)) chosen.delete(j.id);
    else if (chosen.size < 100) chosen.set(j.id, j);
    else notify(t("Mỗi lần chọn tối đa 100 ảnh."));
    bulk();
  }
  el("select").onclick = () => {
    selecting = !selecting;
    chosen.clear();
    bulk();
  };
  el("clear").onclick = () => {
    chosen.clear();
    bulk();
  };
  el("all").onclick = () => {
    const checked = pageItems.every((j) => chosen.has(j.id));
    if (
      !checked &&
      new Set([...chosen.keys(), ...pageItems.map((j) => j.id)]).size > 100
    )
      return notify(t("Mỗi lần chọn tối đa 100 ảnh."));
    for (const j of pageItems)
      checked ? chosen.delete(j.id) : chosen.set(j.id, j);
    bulk();
  };
  el("remove").onclick = () =>
    change(inTrash ? "purge" : "trash", [...chosen.keys()]);
  el("restore").onclick = () => change("restore", [...chosen.keys()]);
  el("compare").onclick = () =>
    viewer([...chosen.values()][0], [...chosen.values()], true);
  el("label").onclick = () => organize([...chosen.values()]);
  el("export").onclick = () => exportDialog([...chosen.values()]);
  el("rename").onclick = () => renameDialog([...chosen.values()]);
  el("sheet").onclick = () => contactSheet([...chosen.values()]);
  function optionList(id, values) {
    const field = el(id),
      v = field.value;
    const opts = [...new Set([...(values || []), ...(v ? [v] : [])])];
    field.replaceChildren(
      new Option(t("Tất cả"), ""),
      ...opts.map((v) => new Option(id === "kind" ? t(v) : v, v)),
    );
    field.value = v;
  }
  function cardFor(j) {
    const card = textNode("div", "", "libraryCard");
    card.dataset.id = j.id;
    const tileBtn = tile(j, true);
    const im = tileBtn.querySelector("img");
    if (j.archived_at) im.src = src(j) + "?thumb=1";
    if (j.missing) {
      im.removeAttribute("src");
      im.alt = t("Không tìm thấy ảnh gốc");
      tileBtn.classList.add("missing");
    }
    tileBtn.ondragstart = (e) => e.preventDefault();
    tileBtn.onclick = (e) => {
      if (selecting || e.metaKey || e.ctrlKey) return toggle(j);
      if (j.missing)
        return notify(
          t("Không tìm thấy file gốc. Kiểm tra Finder."),
        );
      if (j.archived_at) return viewer(j, pageItems);
      openImage(j);
    };
    tileBtn.title = j.name || j.text || j.file;
    const old = tileBtn.querySelector("span");
    old.textContent = j.missing
      ? t("Kiểm tra file gốc")
      : j.width + " × " + j.height + " · " + bytes(j.bytes);
    const check = btn("", "", () => toggle(j), t("Chọn ảnh"));
    check.className = "lib-check";
    const actions = textNode("div", "", "quickActions");
    if (!j.archived_at) {
      const heart = btn(
        "heart",
        "",
        () => toggleStar(j.id),
        stars.has(j.id) ? t("Bỏ yêu thích") : t("Yêu thích"),
      );
      heart.className = "heart";
      heart.setAttribute("aria-pressed", String(stars.has(j.id)));
      actions.append(heart);
    }
    const quick = btn(
      "expand",
      "",
      () => viewer(j, pageItems),
      t("Xem nhanh · Space"),
    );
    quick.disabled = j.missing;
    actions.append(quick);
    const del = btn(
      j.archived_at ? "reset" : "trash",
      "",
      () => change(j.archived_at ? "restore" : "trash", [j.id]),
      j.archived_at ? t("Khôi phục") : t("Xóa ảnh"),
    );
    if (!j.archived_at) del.className = "trash";
    del.disabled = j.missing;
    actions.append(del);
    card.append(tileBtn, check, actions);
    if (j.kind)
      card.append(textNode("span", t(j.kind), "lib-kind"));
    if (j.album || j.tags?.length || j.folder || j.name)
      card.append(
        textNode(
          "div",
          [j.name, j.folder, j.album, ...(j.tags || []).map((x) => "#" + x)]
            .filter(Boolean)
            .join(" · "),
          "lib-tags",
        ),
      );
    return card;
  }
  gallery = async function collectionPage() {
    if (library.hidden) return;
    const token = ++searchToken;
    const params = new URLSearchParams({
      q: $("#search").value,
      page: Math.max(0, libraryPage),
      sort:
        inTrash && el("sort").value === "new" ? "deleted" : el("sort").value,
      bin: +inTrash,
      favorite: +onlyStars,
      duplicates: +duplicateMode,
    });
    for (const key of filters)
      if (el(key).value) params.set(key, el(key).value);
    const count =
      filters.filter((k) => el(k).value).length + Number(duplicateMode);
    el("filter").innerHTML =
      icon("sliders") + " " + t("Bộ lọc") + (count ? " · " + count : "");
    activeButton(el("filter"), count > 0);
    activeButton(fullButton, !inTrash && !onlyStars);
    activeButton($("#favorites"), onlyStars);
    activeButton(trashTab, inTrash);
    el("duplicates").hidden = inTrash;
    const notice = el("notice");
    notice.hidden = !(inTrash || duplicateMode);
    notice.textContent = inTrash
      ? t("Ảnh vẫn được giữ trên máy để bạn khôi phục. Chọn ảnh để chuyển file gốc sang Thùng rác macOS. Số đo hiệu năng vẫn được giữ.")
      : duplicateMode
        ? t("Các nhóm có điểm ảnh giống hệt nhau, kể cả khi metadata khác. Không có ảnh nào bị tự động xóa.")
        : "";
    const grid = $("#gallery");
    grid.setAttribute("aria-busy", "true");
    try {
      const result = await data("browse?" + params);
      if (token !== searchToken) return;
      pageItems = result.items;
      libraryPage = result.page;
      facets = result.facets;
      lastTotal = result.total || 0;
      lastBin = result.bin_count || 0;
      drawRail();
      drawStatusbar();
      drawInspector();
      trashTab.innerHTML =
        icon("trash") +
        " " +
        t("Thùng rác") +
        (result.bin_count ? " · " + result.bin_count : "");
      for (const id of ["album", "folder", "tag", "kind", "model_label", "ratio"])
        optionList(id, facets[id === "tag" ? "tags" : id]);
      const fragment = document.createDocumentFragment();
      let last = "";
      for (const j of pageItems) {
        let group = "";
        if (duplicateMode)
          group = t("Ảnh trùng · ") + j.pixel_hash.slice(0, 8).toUpperCase();
        else if (["new", "old"].includes(el("sort").value))
          group = shortDay(
            inTrash && el("sort").value === "new" ? j.archived_at : j.stamp,
          );
        if (group && group !== last)
          fragment.append(textNode("h2", group, "lib-day"));
        fragment.append(cardFor(j));
        last = group;
      }
      if (!result.total) {
        const state = textNode("div", "", "lib-empty");
        const filtered = count || $("#search").value;
        state.append(
          textNode(
            "h2",
            duplicateMode
              ? t("Không có ảnh trùng")
              : filtered
                ? t("Không tìm thấy ảnh")
                : inTrash
                  ? t("Thùng rác trống")
                  : onlyStars
                    ? t("Chưa có ảnh yêu thích")
                    : t("Thư viện trống"),
          ),
        );
        if (filtered)
          state.append(btn("reset", t("Xóa bộ lọc"), () => el("reset").click()));
        else if (onlyStars)
          state.append(btn("heart", t("Xem tất cả ảnh"), () => switchTab("all")));
        else if (!inTrash)
          state.append(btn("spark", t("Tạo ảnh đầu tiên"), () => view("create")));
        fragment.append(state);
      }
      grid.replaceChildren(fragment);
      $("#prev").disabled = !libraryPage;
      $("#next").disabled = (libraryPage + 1) * 24 >= result.total;
      $("#pages").textContent =
        t("Trang ") +
        (libraryPage + 1) +
        " / " +
        Math.max(1, Math.ceil(result.total / 24)) +
        " · " +
        result.total +
        " " +
        t("ảnh");
      bulk();
    } catch (e) {
      if (token === searchToken)
        notify(t("Không tải được thư viện. ") + tDeep(e.message));
    } finally {
      if (token === searchToken) grid.setAttribute("aria-busy", "false");
    }
  };
  const undo = textNode("div", "", "lib-undo");
  undo.hidden = true;
  undo.setAttribute("role", "status");
  document.body.append(undo);
  let undoBarTimer;
  function undoBar(nodes) {
    undo.replaceChildren(...nodes);
    undo.hidden = false;
    clearTimeout(undoBarTimer);
    undoBarTimer = setTimeout(() => (undo.hidden = true), 9000);
  }
  async function change(action, ids, extra = {}) {
    if (!ids.length || mutating) return;
    if (
      action === "trash" &&
      !confirm(
        t("Chuyển ") +
          ids.length +
          t(" ảnh vào Thùng rác Studio? Bạn có thể hoàn tác và khôi phục lại."),
      )
    )
      return;
    if (
      action === "purge" &&
      !confirm(
        t("Chuyển ") +
          ids.length +
          t(" file gốc vào Thùng rác macOS? Không thể khôi phục lịch sử ảnh trong Studio sau bước này. Số đo hiệu năng vẫn được giữ."),
      )
    )
      return;
    mutating = true;
    bulk();
    try {
      const result = await data("actions", { action, ids, ...extra });
      if (action === "reveal") return;
      if (action === "trash" || action === "restore") {
        stars.clear();
        result.stars.forEach((k) => stars.add(k));
        localStorage.stars = JSON.stringify([...stars]);
        if (action === "trash") {
          if (ids.includes(selectedArchive?.id)) selectedArchive = null;
          if (ids.includes(selected)) selected = null;
          jobs = jobs.filter((j) => !ids.includes(j.id));
          undoBar([
            textNode("span", ids.length + " " + t("ảnh đã vào Thùng rác Studio")),
            btn("reset", t("Hoàn tác"), () => change("restore", ids)),
          ]);
        } else {
          undo.hidden = true;
          notify(t("Đã khôi phục ") + ids.length + t(" ảnh."));
        }
      }
      if (action === "purge")
        notify(t("Đã chuyển ") + ids.length + t(" ảnh vào Thùng rác macOS."));
      if (action === "label") notify(t("Đã cập nhật ") + ids.length + t(" ảnh."));
      chosen.clear();
      selecting = false;
      if (activeDialog()) activeDialog().close();
      await refresh();
      await gallery();
    } catch (e) {
      message(e.message);
      await gallery();
    } finally {
      mutating = false;
      bulk();
    }
  }
  trashImage = (j) => j && change("trash", [j.id]);
  function activeDialog() {
    return document.querySelector("dialog.lib-dialog[open]");
  }
  function modal(name, label) {
    const d = document.createElement("dialog");
    d.className = "lib-dialog " + name;
    d.setAttribute("aria-label", label);
    const top = textNode("div", "", "lib-modal-head");
    top.append(
      textNode("h2", label),
      btn("close", "", () => d.close(), t("Đóng")),
    );
    d.append(top);
    document.body.append(d);
    d.addEventListener("close", () => d.remove(), { once: true });
    return d;
  }
  function organize(items) {
    if (!items.length) return;
    const d = modal("lib-edit", t("Phân loại · ") + items.length + " " + t("ảnh"));
    d.insertAdjacentHTML(
      "beforeend",
      `
      <label>${t("Album")}<input id="lib-album-input" maxlength="120" list="lib-albums" placeholder="${t("Ví dụ, Bộ sưu tập mùa hè")}"></label>
      <label>${t("Thư mục")}<input id="lib-folder-input" maxlength="120" list="lib-folders" placeholder="${t("Khách hàng / Dự án")}"></label>
      <label>${t("Thẻ")}<input id="lib-tags-input" maxlength="576" placeholder="${t("Chân dung, phim, nắng")}"></label>
      <small>${t("Thư mục ảo không di chuyển file gốc. Phân tách thẻ bằng dấu phẩy.")}</small>
      <datalist id="lib-albums"></datalist><datalist id="lib-folders"></datalist>
      <div class="lib-status" role="status"></div>`,
    );
    const multiple = items.length > 1;
    if (!multiple)
      d.insertAdjacentHTML(
        "beforeend",
        `<label>${t("Tên hiển thị")}<input id="lib-name-input" maxlength="160" placeholder="${t("Để trống để dùng mô tả")}"></label>`,
      );
    const common = {};
    for (const key of ["album", "folder", "tags"]) {
      const field = el(key + "-input");
      if (facets[key] && key !== "tags")
        el(key + "s").replaceChildren(
          ...facets[key].map((v) => new Option(v, v)),
        );
      const names = new Set(
        items.map((j) =>
          key === "tags" ? (j.tags || []).join(", ") : j[key] || "",
        ),
      );
      common[key] = names.size === 1;
      if (common[key]) field.value = [...names][0];
      else field.placeholder = t("Khác nhau · để trống để giữ nguyên");
    }
    const append = document.createElement("input");
    append.type = "checkbox";
    append.checked = multiple && !common.tags;
    if (multiple) {
      const label = textNode("label", "", "lib-toggle");
      label.append(append, document.createTextNode(t("Thêm thẻ, giữ thẻ cũ")));
      d.append(label);
    }
    const save = btn("", t("Lưu"), () => {
      const body = { append_tags: append.checked };
      if (!multiple) body.name = el("name-input").value.trim();
      for (const key of ["album", "folder", "tags"]) {
        const v = el(key + "-input").value.trim();
        if (v || common[key])
          body[key] =
            key === "tags"
              ? v
                  .split(",")
                  .map((t) => t.trim())
                  .filter(Boolean)
              : v;
      }
      change(
        "label",
        items.map((j) => j.id),
        body,
      );
    });
    save.className = "primary";
    d.append(save);
    const suggest = btn("spark", t("Gợi ý thẻ"), async () => {
      suggest.disabled = true;
      const found = new Set();
      for (const j of items.slice(0, 8)) {
        try {
          const r = await fetch("/editor/tag", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: j.id }),
          });
          if (r.ok)
            for (const tag of (await r.json()).tags || [])
              if (tag.length <= 48) found.add(tag);
        } catch {}
      }
      suggest.disabled = false;
      if (!found.size) return message(t("Không gợi ý được thẻ."));
      const field = el("tags-input");
      const have = new Set(
        field.value.split(",").map((x) => x.trim().toLowerCase()),
      );
      const add = [...found].filter((x) => !have.has(x.toLowerCase()));
      field.value = [field.value.trim(), ...add].filter(Boolean).join(", ");
      message(t("Đã thêm ") + add.length + t(" thẻ gợi ý."));
    });
    d.append(suggest);
    d.showModal();
  }
  function exportDialog(items) {
    if (!items.length) return;
    const d = modal("lib-edit", t("Xuất ") + items.length + " " + t("ảnh"));
    d.append(
      textNode(
        "p",
        t("Tải file ZIP chỉ chứa ảnh, không kèm prompt và cấu hình tạo ảnh. Ảnh trong suốt xuất JPEG sẽ có nền trắng."),
      ),
    );
    const keepMeta = document.createElement("input");
    keepMeta.type = "checkbox";
    keepMeta.id = "lib-meta";
    const metaLabel = document.createElement("label");
    metaLabel.className = "lib-toggle";
    metaLabel.append(
      keepMeta,
      document.createTextNode(" " + t("Giữ metadata (prompt, thông số)")),
    );
    d.append(metaLabel);
    for (const format of ["png", "jpeg", "webp"]) {
      const params = new URLSearchParams({ format });
      if (keepMeta.checked) params.set("meta", "1");
      keepMeta.onchange = () => {
        if (keepMeta.checked) params.set("meta", "1");
        else params.delete("meta");
      };
      items.forEach((j) => params.append("id", j.id));
      const link = textNode("a", format.toUpperCase() + " · ZIP");
      link.download = "Image-Studio-" + format + ".zip";
      link.href = "/library/export?" + params;
      link.insertAdjacentHTML("afterbegin", icon("download"));
      link.onclick = () => setTimeout(() => d.close(), 200);
      d.append(link);
    }
    d.showModal();
  }
  function renameDialog(items) {
    if (!items.length) return;
    const d = modal("lib-edit", t("Đổi tên · ") + items.length + " " + t("ảnh"));
    d.insertAdjacentHTML(
      "beforeend",
      `
      <label>${t("Tên mới")}<input id="lib-prefix" maxlength="80" placeholder="${t("Ví dụ: Ảnh bìa")}"></label>
      <label>${t("Bắt đầu từ số")}<input id="lib-start" type="number" min="0" max="9999" value="1"></label>
      <label class="lib-toggle"><input id="lib-pad" type="checkbox" checked> ${t("Thêm số 0 đứng đầu")}</label>
      <small>${t("Đặt tên theo thứ tự ảnh đang chọn, ví dụ «Ảnh bìa 01». Để trống để giữ tên cũ của từng ảnh.")}</small>
      <div class="lib-status" role="status"></div>`,
    );
    const save = btn("", t("Đổi tên"), async () => {
      const prefix = d.querySelector("#lib-prefix").value.trim();
      const start = +d.querySelector("#lib-start").value || 0;
      const pad = d.querySelector("#lib-pad").checked;
      if (!prefix) return message(t("Nhập tên trước."));
      const names = {};
      const oldNames = {};
      items.forEach((j, i) => {
        const n = String(start + i);
        names[j.id] = prefix + " " + (pad ? n.padStart(2, "0") : n);
        oldNames[j.id] = j.name || "";
      });
      try {
        await data("actions", {
          action: "label",
          ids: items.map((j) => j.id),
          names,
        });
        d.close();
        undoBar([
          textNode("span", t("Đã đổi tên ") + items.length + " " + t("ảnh")),
          btn("reset", t("Hoàn tác"), () =>
            change("label", items.map((j) => j.id), { names: oldNames }),
          ),
        ]);
        await refresh();
        await gallery();
      } catch (e) {
        message(e.message);
      }
    });
    save.className = "primary";
    d.append(save);
    d.showModal();
  }
  async function contactSheet(items) {
    const list = items.filter((j) => !j.missing && !j.archived_at);
    if (!list.length) return notify(t("Không có ảnh hợp lệ để xuất."));
    const cell = 360,
      gap = 12,
      cols = Math.min(4, Math.ceil(Math.sqrt(list.length)));
    const rows = Math.ceil(list.length / cols);
    const canvas = document.createElement("canvas");
    canvas.width = cols * (cell + gap) + gap;
    canvas.height = rows * (cell + gap + 22) + gap;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#111";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    let done = 0;
    await Promise.all(
      list.map(
        (j) =>
          new Promise((resolve) => {
            const im = new Image();
            im.onload = () => {
              const i = list.indexOf(j),
                x = gap + (i % cols) * (cell + gap),
                y = gap + Math.floor(i / cols) * (cell + gap + 22);
              const scale = Math.min(cell / im.width, cell / im.height),
                w = im.width * scale,
                h = im.height * scale;
              ctx.drawImage(im, x + (cell - w) / 2, y + (cell - h) / 2, w, h);
              ctx.fillStyle = "#ddd";
              ctx.font = "12px system-ui";
              ctx.fillText((j.name || j.file || "").slice(0, 40), x, y + cell + 16);
              if (++done === list.length) finish();
              resolve();
            };
            im.onerror = () => {
              if (++done === list.length) finish();
              resolve();
            };
            im.src = preview(j);
          }),
      ),
    );
    function finish() {
      canvas.toBlob((blob) => {
        if (!blob) return notify(t("Không xuất được ảnh lưới."));
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "Image-Studio-contact-sheet.png";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        notify(t("Đã xuất ảnh lưới ") + list.length + t(" ảnh."));
      }, "image/png");
    }
  }
  const infoButton = btn(
    "expand",
    t("Thông tin"),
    () =>
      current() &&
      viewer(
        current(),
        jobs.filter((j) => j.file),
        false,
        true,
      ),
  );
  $("#caption .actions").append(infoButton);
  const beforeButton = btn("layers", t("Trước / sau"), () => {
    const j = current();
    if (j?.ref) viewer(j, [j], true);
  });
  $("#caption .actions").append(beforeButton);
  const reflect = () => {
    beforeButton.hidden = !current()?.ref;
  };
  new MutationObserver(reflect).observe(result, {
    attributes: true,
    attributeFilter: ["src", "hidden"],
  });
  reflect();
  $("#zoom").onclick = result.onclick = () =>
    current() &&
    viewer(
      current(),
      jobs.filter((j) => j.file),
    );
  function viewer(first, list, compare = false, showInfo = false) {
    if (first.missing) return notify(t("Không tìm thấy ảnh gốc."));
    openList = list.filter((j) => !j.missing);
    if (!openList.some((j) => j.id === first.id)) openList.unshift(first);
    index = openList.findIndex((j) => j.id === first.id);
    pair = compare
      ? openList.length > 1
        ? openList[1]
        : first.ref
          ? { file: t("Ảnh tham chiếu"), url: "/ref/" + first.id }
          : null
      : null;
    const d = modal("lib-viewer", pair ? t("So sánh") : t("Xem nhanh"));
    d.insertAdjacentHTML(
      "beforeend",
      `
      <div class="lib-stage">
        <div class="lib-layer"><img class="lib-primary" draggable="false" alt="${t("Ảnh gốc")}"></div>
        <div class="lib-layer lib-after" hidden><img draggable="false" alt="${t("Ảnh so sánh")}"></div>
        <div class="lib-split" hidden></div>
        <span class="lib-before-label" hidden></span>
        <span class="lib-after-label" hidden></span>
      </div>
      <input class="lib-divider" type="range" min="0" max="100" value="50" aria-label="${t("Vị trí thanh so sánh")}" hidden>
      <div class="lib-view-tools"></div>
      <div class="lib-info" hidden></div>
      <div class="lib-status" role="status"></div>`,
    );
    const stage = d.querySelector(".lib-stage"),
      track = d.querySelector(".lib-divider"),
      split = d.querySelector(".lib-split"),
      left = d.querySelector(".lib-primary"),
      right = d.querySelector(".lib-after img"),
      menu = d.querySelector(".lib-view-tools"),
      info = d.querySelector(".lib-info"),
      status = d.querySelector(".lib-status");
    const get = () => openList[index];
    const copy = async (value, desc) => {
      try {
        await navigator.clipboard.writeText(String(value));
        status.textContent = t("Đã sao chép ") + desc + ".";
      } catch {
        const input = document.createElement("textarea");
        input.value = String(value);
        status.replaceChildren(input);
        input.select();
        status.prepend(t("Nhấn ⌘C để sao chép. "));
      }
    };
    const detail = btn("sliders", t("Thông tin"), () => {
      info.hidden = !info.hidden;
      activeButton(detail, !info.hidden);
      transform();
    });
    const scale = btn(
      "",
      "100%",
      () => transform(1, 0, 0),
      t("Đặt lại mức thu phóng"),
    );
    const previous = btn("", "←", () => step(-1), t("Ảnh trước"));
    const next = btn("", "→", () => step(1), t("Ảnh sau"));
    const viewResult = btn("edit", t("Mở ảnh"), () => {
      const j = get();
      d.close();
      openImage(j);
    });
    menu.append(
      previous,
      next,
      btn("", "−", () => transform(zoom / 1.3), t("Thu nhỏ")),
      scale,
      btn("", "+", () => transform(zoom * 1.3), t("Phóng to")),
      detail,
      viewResult,
    );
    function transform(z = zoom, x = panX, y = panY) {
      zoom = Math.min(12, Math.max(1, z));
      const lx = (stage.clientWidth * (zoom - 1)) / 2,
        ly = (stage.clientHeight * (zoom - 1)) / 2;
      panX = Math.max(-lx, Math.min(lx, x));
      panY = Math.max(-ly, Math.min(ly, y));
      stage.style.setProperty(
        "--zoom",
        `translate(${panX}px,${panY}px) scale(${zoom})`,
      );
      stage.classList.toggle("is-zoomed", zoom > 1);
      scale.textContent = Math.round(zoom * 100) + "%";
    }
    function moveDivider(value) {
      track.value = Math.max(0, Math.min(100, value));
      stage.style.setProperty("--divider", track.value + "%");
    }
    track.oninput = () => moveDivider(track.value);
    function step(delta) {
      if (pair || openList.length < 2) return;
      index = (index + delta + openList.length) % openList.length;
      paint();
    }
    function paint() {
      const j = get();
      const label = (item) =>
        [item.quant, item.encoder, item.file].filter(Boolean).join(" · ");
      status.textContent = "";
      d.querySelector("h2").textContent = pair
        ? t("So sánh")
        : index + 1 + " / " + openList.length + " · " + j.file;
      left.src = preview(j);
      left.alt = j.text || j.file;
      left.onerror = right.onerror = () =>
        (status.textContent = t("Không tìm thấy ảnh gốc. Kiểm tra thư mục ảnh."));
      previous.hidden = next.hidden = !!pair || openList.length < 2;
      viewResult.hidden = !!j.archived_at;
      right.parentElement.hidden = split.hidden = track.hidden = !pair;
      const a = d.querySelector(".lib-before-label"),
        b = d.querySelector(".lib-after-label");
      a.hidden = b.hidden = !pair;
      if (pair) {
        if (pair.url) {
          left.src = pair.url;
          right.src = preview(j);
          a.textContent = t("Trước");
          b.textContent = t("Sau");
        } else {
          right.src = preview(pair);
          a.textContent = "A · " + label(j);
          b.textContent = "B · " + label(pair);
        }
        moveDivider(50);
      }
      const descriptors = [
        [t("Tên hiển thị"), j.name],
        [t("Đã tạo"), dateLabel(j.start || j.stamp)],
        [
          t("Model"),
          j.model_label || [j.model_name, j.quant].filter(Boolean).join(" · "),
        ],
        [t("Bộ mã hóa"), j.encoder],
        [t("Kích thước"), j.width + " × " + j.height],
        [t("Dung lượng"), bytes(j.bytes)],
        ["Seed", j.seed],
        [t("Số bước"), j.steps],
        [t("Thời gian"), shortTime(seconds(j))],
        [t("Album"), j.album],
        [t("Thư mục"), j.folder],
        [t("Thẻ"), j.tags?.join(", ")],
        [t("Mô tả"), j.text],
        [t("Chi tiết cần tránh"), j.negative],
      ];
      const dl = document.createElement("dl");
      for (const [k, v] of descriptors)
        if (v != null && v !== "" && v !== "—")
          dl.append(textNode("dt", k), textNode("dd", String(v)));
      const actions = textNode("div", "", "lib-view-tools");
      if (j.text)
        actions.append(btn("copy", t("Mô tả"), () => copy(j.text, t("mô tả"))));
      if (j.seed != null)
        actions.append(btn("copy", "Seed", () => copy(j.seed, "seed")));
      if (j.source) {
        const origin = [...openList, ...pageItems, ...jobs].find(
          (x) => x.id === j.source,
        );
        if (origin)
          actions.append(
            btn("reset", t("Về ảnh gốc"), () => {
              d.close();
              viewer(origin, openList);
            }),
          );
      }
      if (!j.archived_at) {
        actions.append(
          btn("grid", "Finder", () => change("reveal", [j.id])),
          btn("layers", t("Phân loại"), () => {
            d.close();
            organize([j]);
          }),
          btn("download", t("Xuất ảnh"), () => {
            d.close();
            exportDialog([j]);
          }),
        );
      }
      actions.append(
        btn(
          j.archived_at ? "reset" : "trash",
          j.archived_at ? t("Khôi phục") : t("Xóa"),
          () => change(j.archived_at ? "restore" : "trash", [j.id]),
        ),
      );
      info.replaceChildren(dl, actions);
      transform(1, 0, 0);
    }
    let drag = null,
      gestureStart = 1;
    stage.onwheel = (e) => {
      e.preventDefault();
      transform(zoom * Math.exp(-0.003 * e.deltaY));
    };
    stage.ondblclick = () => transform(zoom > 1 ? 1 : 2, 0, 0);
    stage.addEventListener("gesturestart", (e) => {
      e.preventDefault();
      gestureStart = zoom;
    });
    stage.addEventListener("gesturechange", (e) => {
      e.preventDefault();
      transform(gestureStart * e.scale);
    });
    stage.onpointerdown = (e) => {
      const box = stage.getBoundingClientRect();
      const slide =
        !!pair &&
        (zoom === 1 ||
          Math.abs(e.clientX - box.left - (box.width * track.value) / 100) <
            25);
      drag = {
        startX: e.clientX,
        startY: e.clientY,
        x: panX,
        y: panY,
        slide,
        id: e.pointerId,
      };
      stage.setPointerCapture(e.pointerId);
      if (slide) moveDivider(((e.clientX - box.left) * 100) / box.width);
    };
    stage.onpointermove = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const box = stage.getBoundingClientRect();
      if (drag.slide) moveDivider(((e.clientX - box.left) * 100) / box.width);
      else if (zoom > 1)
        transform(
          zoom,
          drag.x + e.clientX - drag.startX,
          drag.y + e.clientY - drag.startY,
        );
    };
    stage.onpointerup = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.startX,
        dy = e.clientY - drag.startY;
      if (
        !pair &&
        zoom === 1 &&
        Math.abs(dx) > 55 &&
        Math.abs(dx) > Math.abs(dy) * 1.5
      )
        step(dx < 0 ? 1 : -1);
      drag = null;
    };
    stage.onpointercancel = () => (drag = null);
    d.addEventListener("keydown", (e) => {
      if (e.target.matches("input,textarea")) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const dir = e.key === "ArrowLeft" ? -1 : 1;
        if (pair) moveDivider(+track.value + dir * 3);
        else step(dir);
      } else if (e.code === "Space") {
        e.preventDefault();
        d.close();
      } else if (e.key === "+" || e.key === "=") transform(zoom * 1.3);
      else if (e.key === "-") transform(zoom / 1.3);
      else if ((e.metaKey || e.ctrlKey) && e.key === "Backspace") {
        e.preventDefault();
        if (!get().archived_at) change("trash", [get().id]);
      }
    });
    d.showModal();
    info.hidden = !showInfo;
    activeButton(detail, showInfo);
    paint();
  }
  document.addEventListener("keydown", (e) => {
    if (
      e.defaultPrevented ||
      document.querySelector("dialog[open]") ||
      e.target.closest("input,textarea,select,[contenteditable]")
    )
      return;
    const card = e.target.closest(".libraryCard") || $(".libraryCard:hover");
    const j = library.hidden
      ? !$("#create").hidden
        ? current()
        : null
      : pageItems.find((x) => x.id === card?.dataset.id);
    if ((e.metaKey || e.ctrlKey) && e.key === "Backspace") {
      if (!library.hidden && chosen.size && !inTrash) {
        e.preventDefault();
        change("trash", [...chosen.keys()]);
      } else if (j && !j.archived_at) {
        e.preventDefault();
        change("trash", [j.id]);
      }
    } else if (
      e.code === "Space" &&
      j &&
      !e.target.closest("button:not(.tile),a")
    ) {
      e.preventDefault();
      viewer(j, library.hidden ? jobs.filter((x) => x.file) : pageItems);
    } else if (e.key === "Escape" && selecting && !library.hidden)
      el("select").click();
  });
  gallery();
})();
