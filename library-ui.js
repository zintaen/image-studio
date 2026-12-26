/* Image Studio collection tools. The base UI remains usable if this extension fails. */
(() => {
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
  const bytes = (size) =>
    !size
      ? "—"
      : size < 1048576
        ? Math.round(size / 1024) + " KiB"
        : (size / 1048576).toFixed(1) + " MiB";
  const dateLabel = (v) =>
    v
      ? new Date(v).toLocaleString("vi-VN", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "Không có ngày";
  const shortDay = (v) =>
    v
      ? new Date(v).toLocaleDateString("vi-VN", {
          weekday: "long",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        })
      : "Không có ngày";
  const seconds = (j) => Math.round(j.duration || j.seconds || 0);
  const shortTime = (s) =>
    s > 59 ? Math.floor(s / 60) + " phút " + (s % 60) + " giây" : s + " giây";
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
    if (!response.ok) throw Error((await response.text()).slice(0, 180));
    return response.json();
  }
  library.querySelector(".row").classList.add("lib-heading");
  const fullButton = btn("grid", "Tất cả", () => switchTab("all"));
  const trashTab = btn("trash", "Thùng rác", () => switchTab("bin"));
  const tabs = textNode("div", "", "lib-tabs");
  tabs.append(fullButton, $("#favorites"), trashTab);
  library.querySelector(".row").append(tabs);
  $("#favorites").onclick = () => switchTab("star");
  $("#gallery").insertAdjacentHTML(
    "beforebegin",
    `
    <div class="lib-tools" id="lib-tools">
      <button id="lib-filter" aria-expanded="false" aria-controls="lib-filters">${icon("sliders")} Bộ lọc</button>
      <select id="lib-sort" aria-label="Sắp xếp">
        <option value="new">Mới nhất</option><option value="old">Cũ nhất</option>
        <option value="large">Dung lượng lớn</option><option value="small">Dung lượng nhỏ</option>
        <option value="slow">Tạo lâu nhất</option><option value="fast">Tạo nhanh nhất</option>
      </select>
      <label class="lib-resize" title="Cỡ ảnh">${icon("grid")} <input id="lib-size" aria-label="Cỡ ảnh" type="range" min="145" max="360" step="5"></label>
      <button id="lib-select">Chọn ảnh</button>
    </div>
    <div id="lib-filters" class="lib-filters" hidden>
      <label>Album<select id="lib-album"></select></label>
      <label>Thư mục<select id="lib-folder"></select></label>
      <label>Thẻ<select id="lib-tag"></select></label>
      <label>Model<select id="lib-model_label"></select></label>
      <label>Tỉ lệ<select id="lib-ratio"></select></label>
      <label>Từ ngày<input type="date" id="lib-since"></label>
      <label>Đến ngày<input type="date" id="lib-until"></label>
      <button id="lib-duplicates">${icon("copy")} Tìm ảnh trùng</button>
      <button id="lib-reset">Xóa bộ lọc</button>
    </div>
    <div class="lib-banner" id="lib-notice" hidden></div>
    <div id="lib-bulk" class="lib-bulk" hidden>
      <strong id="lib-count"></strong><button id="lib-all">Chọn trang</button>
      <button id="lib-clear">Bỏ chọn</button>
      <button id="lib-compare">${icon("layers")} So sánh</button>
      <button id="lib-label">Phân loại</button>
      <button id="lib-export">${icon("download")} Xuất ảnh</button>
      <button id="lib-restore">Khôi phục</button>
      <button id="lib-remove" class="lib-danger">${icon("trash")} Xóa</button>
    </div>`,
  );
  el("tools").prepend($("#search"));
  $("#search").placeholder = "Tìm mô tả, thẻ, tên file hoặc seed";
  $("#search").setAttribute("aria-label", $("#search").placeholder);
  const filters = [
    "album",
    "folder",
    "tag",
    "model_label",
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
    b.textContent = "Đang kiểm tra…";
    try {
      const result = await data("duplicates", {});
      if (inTrash) return;
      duplicateMode = true;
      activeButton(b, true);
      filterChanged();
      if (result.skipped)
        notify(
          "Không đọc được " + result.skipped + " ảnh. Kiểm tra kết nối SSD.",
        );
    } catch (e) {
      message(e.message);
    } finally {
      b.disabled = false;
      b.innerHTML = icon("copy") + " Tìm ảnh trùng";
    }
  };
  function bulk() {
    const n = chosen.size;
    el("select").textContent = selecting ? "Xong" : "Chọn ảnh";
    activeButton(el("select"), selecting);
    el("bulk").hidden = !selecting;
    el("count").textContent = n + " đã chọn";
    const selectedPage =
      pageItems.length && pageItems.every((j) => chosen.has(j.id));
    el("all").textContent = selectedPage ? "Bỏ chọn trang" : "Chọn trang";
    el("all").disabled = !pageItems.length;
    el("clear").disabled = !n;
    for (const id of ["export", "label", "remove", "restore", "compare"])
      el(id).disabled = !n || mutating;
    for (const id of ["export", "label", "compare"]) el(id).hidden = inTrash;
    el("compare").disabled = n !== 2;
    el("compare").title = "Chọn đúng 2 ảnh để so sánh";
    el("restore").hidden = !inTrash;
    el("remove").innerHTML =
      icon("trash") + (inTrash ? "Chuyển sang Thùng rác macOS" : "Xóa");
    for (const card of all("#gallery .libraryCard")) {
      const yes = chosen.has(card.dataset.id);
      card.classList.toggle("picked", yes);
      card
        .querySelector(".lib-check")
        .setAttribute("aria-pressed", String(yes));
      card.querySelector(".lib-check").textContent = yes ? "✓" : "";
    }
    library.classList.toggle("lib-selecting", selecting);
  }
  function toggle(j) {
    selecting = true;
    if (chosen.has(j.id)) chosen.delete(j.id);
    else if (chosen.size < 100) chosen.set(j.id, j);
    else notify("Mỗi lần chọn tối đa 100 ảnh.");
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
      return notify("Mỗi lần chọn tối đa 100 ảnh.");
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
  function optionList(id, values) {
    const field = el(id),
      v = field.value;
    const opts = [...new Set([...(values || []), ...(v ? [v] : [])])];
    field.replaceChildren(
      new Option("Tất cả", ""),
      ...opts.map((t) => new Option(t, t)),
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
      im.alt = "Không tìm thấy ảnh gốc";
      tileBtn.classList.add("missing");
    }
    tileBtn.ondragstart = (e) => e.preventDefault();
    tileBtn.onclick = (e) => {
      if (selecting || e.metaKey || e.ctrlKey) return toggle(j);
      if (j.missing)
        return notify(
          "Không tìm thấy file gốc. Kiểm tra Finder hoặc kết nối SSD.",
        );
      if (j.archived_at) return viewer(j, pageItems);
      openImage(j);
    };
    tileBtn.title = j.text || j.file;
    const old = tileBtn.querySelector("span");
    old.textContent = j.missing
      ? "Kiểm tra file gốc"
      : j.width + " × " + j.height + " · " + bytes(j.bytes);
    const check = btn("", "", () => toggle(j), "Chọn ảnh");
    check.className = "lib-check";
    const actions = textNode("div", "", "quickActions");
    if (!j.archived_at) {
      const heart = btn(
        "heart",
        "",
        () => toggleStar(j.id),
        stars.has(j.id) ? "Bỏ yêu thích" : "Yêu thích",
      );
      heart.className = "heart";
      heart.setAttribute("aria-pressed", String(stars.has(j.id)));
      actions.append(heart);
    }
    const quick = btn(
      "expand",
      "",
      () => viewer(j, pageItems),
      "Xem nhanh · Space",
    );
    quick.disabled = j.missing;
    actions.append(quick);
    const del = btn(
      j.archived_at ? "reset" : "trash",
      "",
      () => change(j.archived_at ? "restore" : "trash", [j.id]),
      j.archived_at ? "Khôi phục" : "Xóa ảnh",
    );
    if (!j.archived_at) del.className = "trash";
    del.disabled = j.missing;
    actions.append(del);
    card.append(tileBtn, check, actions);
    if (j.album || j.tags?.length || j.folder)
      card.append(
        textNode(
          "div",
          [j.folder, j.album, ...(j.tags || []).map((t) => "#" + t)]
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
      icon("sliders") + " Bộ lọc" + (count ? " · " + count : "");
    activeButton(el("filter"), count > 0);
    activeButton(fullButton, !inTrash && !onlyStars);
    activeButton($("#favorites"), onlyStars);
    activeButton(trashTab, inTrash);
    el("duplicates").hidden = inTrash;
    const notice = el("notice");
    notice.hidden = !(inTrash || duplicateMode);
    notice.textContent = inTrash
      ? "Ảnh còn trên ổ đĩa để bạn khôi phục. Chọn ảnh để chuyển file gốc sang Thùng rác macOS. Số đo hiệu năng vẫn được giữ."
      : duplicateMode
        ? "Các nhóm có điểm ảnh giống hệt nhau, kể cả khi metadata khác. Không có ảnh nào bị tự động xóa."
        : "";
    const grid = $("#gallery");
    grid.setAttribute("aria-busy", "true");
    try {
      const result = await data("browse?" + params);
      if (token !== searchToken) return;
      pageItems = result.items;
      libraryPage = result.page;
      facets = result.facets;
      trashTab.innerHTML =
        icon("trash") +
        " Thùng rác" +
        (result.bin_count ? " · " + result.bin_count : "");
      for (const id of ["album", "folder", "tag", "model_label", "ratio"])
        optionList(id, facets[id === "tag" ? "tags" : id]);
      const fragment = document.createDocumentFragment();
      let last = "";
      for (const j of pageItems) {
        let group = "";
        if (duplicateMode)
          group = "Ảnh trùng · " + j.pixel_hash.slice(0, 8).toUpperCase();
        else if (["new", "old"].includes(el("sort").value))
          group = shortDay(
            inTrash && el("sort").value === "new" ? j.archived_at : j.stamp,
          );
        if (group && group !== last)
          fragment.append(textNode("h3", group, "lib-day"));
        fragment.append(cardFor(j));
        last = group;
      }
      if (!result.total) {
        const state = textNode("div", "", "lib-empty");
        const filtered = count || $("#search").value;
        state.append(
          textNode(
            "h3",
            duplicateMode
              ? "Không có ảnh trùng"
              : filtered
                ? "Không tìm thấy ảnh"
                : inTrash
                  ? "Thùng rác trống"
                  : onlyStars
                    ? "Chưa có ảnh yêu thích"
                    : "Thư viện trống",
          ),
        );
        if (filtered)
          state.append(btn("reset", "Xóa bộ lọc", () => el("reset").click()));
        else if (onlyStars)
          state.append(btn("heart", "Xem tất cả ảnh", () => switchTab("all")));
        else if (!inTrash)
          state.append(btn("spark", "Tạo ảnh đầu tiên", () => view("create")));
        fragment.append(state);
      }
      grid.replaceChildren(fragment);
      $("#prev").disabled = !libraryPage;
      $("#next").disabled = (libraryPage + 1) * 24 >= result.total;
      $("#pages").textContent =
        "Trang " +
        (libraryPage + 1) +
        " / " +
        Math.max(1, Math.ceil(result.total / 24)) +
        " · " +
        result.total +
        " ảnh";
      bulk();
    } catch (e) {
      if (token === searchToken)
        notify("Không tải được thư viện. " + e.message);
    } finally {
      if (token === searchToken) grid.setAttribute("aria-busy", "false");
    }
  };
  const undo = textNode("div", "", "lib-undo");
  undo.hidden = true;
  undo.setAttribute("role", "status");
  document.body.append(undo);
  async function change(action, ids, extra = {}) {
    if (!ids.length || mutating) return;
    if (
      action === "trash" &&
      !confirm(
        "Chuyển " +
          ids.length +
          " ảnh vào Thùng rác Studio? Bạn có thể hoàn tác và khôi phục lại.",
      )
    )
      return;
    if (
      action === "purge" &&
      !confirm(
        "Chuyển " +
          ids.length +
          " file gốc vào Thùng rác macOS? Không thể khôi phục lịch sử ảnh trong Studio sau bước này. Số đo hiệu năng vẫn được giữ.",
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
          undo.replaceChildren(
            textNode("span", ids.length + " ảnh đã vào Thùng rác Studio"),
            btn("reset", "Hoàn tác", () => change("restore", ids)),
          );
          clearTimeout(undoTimer);
          undo.hidden = false;
          undoTimer = setTimeout(() => (undo.hidden = true), 9000);
        } else {
          undo.hidden = true;
          notify("Đã khôi phục " + ids.length + " ảnh.");
        }
      }
      if (action === "purge")
        notify("Đã chuyển " + ids.length + " ảnh vào Thùng rác macOS.");
      if (action === "label") notify("Đã cập nhật " + ids.length + " ảnh.");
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
      btn("close", "", () => d.close(), "Đóng"),
    );
    d.append(top);
    document.body.append(d);
    d.addEventListener("close", () => d.remove(), { once: true });
    return d;
  }
  function organize(items) {
    if (!items.length) return;
    const d = modal("lib-edit", "Phân loại · " + items.length + " ảnh");
    d.insertAdjacentHTML(
      "beforeend",
      `
      <label>Album<input id="lib-album-input" maxlength="120" list="lib-albums" placeholder="Ví dụ, Bộ sưu tập mùa hè"></label>
      <label>Thư mục<input id="lib-folder-input" maxlength="120" list="lib-folders" placeholder="Khách hàng / Dự án"></label>
      <label>Thẻ<input id="lib-tags-input" maxlength="576" placeholder="Chân dung, phim, nắng"></label>
      <small>Thư mục ảo không di chuyển file gốc. Phân tách thẻ bằng dấu phẩy.</small>
      <datalist id="lib-albums"></datalist><datalist id="lib-folders"></datalist>
      <div class="lib-status" role="status"></div>`,
    );
    const multiple = items.length > 1;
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
      else field.placeholder = "Khác nhau · để trống để giữ nguyên";
    }
    const append = document.createElement("input");
    append.type = "checkbox";
    append.checked = multiple && !common.tags;
    if (multiple) {
      const label = textNode("label", "", "lib-toggle");
      label.append(append, document.createTextNode("Thêm thẻ, giữ thẻ cũ"));
      d.append(label);
    }
    const save = btn("", "Lưu", () => {
      const body = { append_tags: append.checked };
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
    d.showModal();
  }
  function exportDialog(items) {
    if (!items.length) return;
    const d = modal("lib-edit", "Xuất " + items.length + " ảnh");
    d.append(
      textNode(
        "p",
        "Tải file ZIP chỉ chứa ảnh, không kèm prompt và cấu hình tạo ảnh. Ảnh trong suốt xuất JPEG sẽ có nền trắng.",
      ),
    );
    for (const format of ["png", "jpeg", "webp"]) {
      const params = new URLSearchParams({ format });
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
  const infoButton = btn(
    "expand",
    "Thông tin",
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
  const beforeButton = btn("layers", "Trước / sau", () => {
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
    if (first.missing) return notify("Không tìm thấy ảnh gốc.");
    openList = list.filter((j) => !j.missing);
    if (!openList.some((j) => j.id === first.id)) openList.unshift(first);
    index = openList.findIndex((j) => j.id === first.id);
    pair = compare
      ? openList.length > 1
        ? openList[1]
        : first.ref
          ? { file: "Ảnh tham chiếu", url: "/ref/" + first.id }
          : null
      : null;
    const d = modal("lib-viewer", pair ? "So sánh" : "Xem nhanh");
    d.insertAdjacentHTML(
      "beforeend",
      `
      <div class="lib-stage">
        <div class="lib-layer"><img class="lib-primary" draggable="false" alt="Ảnh gốc"></div>
        <div class="lib-layer lib-after" hidden><img draggable="false" alt="Ảnh so sánh"></div>
        <div class="lib-split" hidden></div>
        <span class="lib-before-label" hidden></span>
        <span class="lib-after-label" hidden></span>
      </div>
      <input class="lib-divider" type="range" min="0" max="100" value="50" aria-label="Vị trí thanh so sánh" hidden>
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
        status.textContent = "Đã sao chép " + desc + ".";
      } catch {
        const input = document.createElement("textarea");
        input.value = String(value);
        status.replaceChildren(input);
        input.select();
        status.prepend("Nhấn ⌘C để sao chép. ");
      }
    };
    const detail = btn("sliders", "Thông tin", () => {
      info.hidden = !info.hidden;
      activeButton(detail, !info.hidden);
      transform();
    });
    const scale = btn(
      "",
      "100%",
      () => transform(1, 0, 0),
      "Đặt lại mức thu phóng",
    );
    const previous = btn("", "←", () => step(-1), "Ảnh trước");
    const next = btn("", "→", () => step(1), "Ảnh sau");
    const viewResult = btn("edit", "Mở ảnh", () => {
      const j = get();
      d.close();
      openImage(j);
    });
    menu.append(
      previous,
      next,
      btn("", "−", () => transform(zoom / 1.3), "Thu nhỏ"),
      scale,
      btn("", "+", () => transform(zoom * 1.3), "Phóng to"),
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
        ? "So sánh"
        : index + 1 + " / " + openList.length + " · " + j.file;
      left.src = src(j);
      left.alt = j.text || j.file;
      left.onerror = right.onerror = () =>
        (status.textContent = "Không tìm thấy ảnh gốc. Kiểm tra ổ đĩa.");
      previous.hidden = next.hidden = !!pair || openList.length < 2;
      viewResult.hidden = !!j.archived_at;
      right.parentElement.hidden = split.hidden = track.hidden = !pair;
      const a = d.querySelector(".lib-before-label"),
        b = d.querySelector(".lib-after-label");
      a.hidden = b.hidden = !pair;
      if (pair) {
        if (pair.url) {
          left.src = pair.url;
          right.src = src(j);
          a.textContent = "Trước";
          b.textContent = "Sau";
        } else {
          right.src = src(pair);
          a.textContent = "A · " + label(j);
          b.textContent = "B · " + label(pair);
        }
        moveDivider(50);
      }
      const descriptors = [
        ["Đã tạo", dateLabel(j.start || j.stamp)],
        [
          "Model",
          j.model_label || [j.model_name, j.quant].filter(Boolean).join(" · "),
        ],
        ["Bộ mã hóa", j.encoder],
        ["Kích thước", j.width + " × " + j.height],
        ["Dung lượng", bytes(j.bytes)],
        ["Seed", j.seed],
        ["Số bước", j.steps],
        ["Thời gian", shortTime(seconds(j))],
        ["Album", j.album],
        ["Thư mục", j.folder],
        ["Thẻ", j.tags?.join(", ")],
        ["Mô tả", j.text],
        ["Chi tiết cần tránh", j.negative],
      ];
      const dl = document.createElement("dl");
      for (const [k, v] of descriptors)
        if (v != null && v !== "" && v !== "—")
          dl.append(textNode("dt", k), textNode("dd", String(v)));
      const actions = textNode("div", "", "lib-view-tools");
      if (j.text)
        actions.append(btn("copy", "Mô tả", () => copy(j.text, "mô tả")));
      if (j.seed != null)
        actions.append(btn("copy", "Seed", () => copy(j.seed, "seed")));
      if (!j.archived_at) {
        actions.append(
          btn("grid", "Finder", () => change("reveal", [j.id])),
          btn("layers", "Phân loại", () => {
            d.close();
            organize([j]);
          }),
          btn("download", "Xuất ảnh", () => {
            d.close();
            exportDialog([j]);
          }),
        );
      }
      actions.append(
        btn(
          j.archived_at ? "reset" : "trash",
          j.archived_at ? "Khôi phục" : "Xóa",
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
  const chart = textNode("div", "", "lib-charts");
  $("#overview").after(chart);
  function graphReport() {
    chart.replaceChildren();
    const recent = report.slice(0, 18).reverse();
    for (const [i, row] of [...$("#runs").rows].entries()) {
      const run = report[i];
      if (!run) continue;
      row.cells[0].title = run.model || run.quant;
      if (run.archived) {
        row.classList.add("lib-archived");
        row.title = "Ảnh đã xóa · Giữ số đo";
        row.onclick = null;
        row.onkeydown = null;
        row.tabIndex = -1;
        if (!row.querySelector(".lib-archive-tag"))
          row.cells[0].append(textNode("small", "Đã xóa", "lib-archive-tag"));
      }
    }
    if (!recent.length) return;
    for (const [name, key, unit] of [
      ["Thời gian", "duration", "giây"],
      ["RAM ComfyUI", "memory", "GiB"],
      ["RAM máy", "ram", "GiB"],
      ["Swap tăng", "swap", "GiB"],
    ]) {
      const card = textNode("div", "", "lib-chart");
      const title = textNode("div", "", "lib-chart-head");
      const max = Math.max(0, ...recent.map((r) => r[key]));
      title.append(
        textNode("strong", name),
        textNode(
          "small",
          "Đỉnh " + max.toFixed(key === "duration" ? 0 : 2) + " " + unit,
        ),
      );
      const bars = textNode("div", "", "lib-bars");
      const detail = textNode("small", "", "lib-reading");
      const describe = (r) =>
        [
          r.quant,
          r.encoder,
          (r[key] || 0).toFixed(key === "duration" ? 0 : 2) + " " + unit,
        ].join(" · ");
      for (const r of recent) {
        const b = btn(
          "",
          "",
          () => {
            detail.textContent = describe(r);
          },
          describe(r),
        );
        b.onfocus = b.onmouseenter = b.onclick;
        const bar = textNode("i", "");
        bar.style.height = Math.max(2, max ? (100 * r[key]) / max : 2) + "%";
        b.append(bar);
        bars.append(b);
      }
      detail.textContent = describe(recent.at(-1));
      card.append(title, bars, detail);
      chart.append(card);
    }
    const caption = textNode(
      "small",
      recent.length +
        " lượt gần nhất, từ cũ đến mới. Chạm vào cột để xem giá trị. Số đo của ảnh đã xóa vẫn được giữ.",
      "lib-chart-caption",
    );
    chart.append(caption);
  }
  new MutationObserver(graphReport).observe($("#runs"), { childList: true });
  graphReport();
  gallery();
})();
