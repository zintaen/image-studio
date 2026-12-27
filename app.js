const preferences = fetch("/prefs")
  .then((r) => r.json())
  .catch(() => ({}));
function savePrefs(data) {
  return fetch("/prefs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}
let selectedArchive = null,
  libraryPage = 0,
  searchToken = 0;
const $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)];
const icons = {
  settings: "M3 6h5m4 0h9M3 12h11m4 0h3M3 18h2m4 0h12M12 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M9 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  book: "M5 3h14v18H5zM9 3v18M12 8h4M12 12h3",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  spark: "M10 3Q11 12 20 13Q11 14 10 23Q9 14 1 13Q9 12 10 3ZM19 1v7m-3.5-3.5h7",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  stack: "M4 5h16M4 12h16M4 19h10",
  moon: "M21 14a9 9 0 0 1-11-11A9.5 9.5 0 1 0 21 14Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
  reset: "M3 10a9 9 0 1 1 2 8M3 4v6h6",
  layers: "m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  plus: "M12 4v16M4 12h16",
  close: "M5 5l14 14m0-14L5 19",
  bolt: "M14 2 4 14h7l-1 8 10-12h-7z",
  gem: "M2 9l5-6h10l5 6-10 12zM2 9h20M8 9l4-6 4 6-4 12z",
  sliders: "M3 6h5m4 0h9M3 18h9m4 0h5M8 3h4v6H8zM12 15h4v6h-4z",
  heart: "M12 21 3 12C-2 5 7-1 12 6c5-7 14-1 9 6Z",
  expand: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5",
  download: "M12 2v13m-5-5 5 5 5-5M4 16v5h16v-5",
  copy: "M8 8h12v13H8zM4 16V3h11",
  edit: "M4 16 17 3l4 4-13 13-5 1zM14 6l4 4",
  cpu: "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
};
function icon(id) {
  return (
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
    icons[id] +
    '"/></svg>'
  );
}
all("[data-i]").forEach((e) =>
  e.insertAdjacentHTML("afterbegin", icon(e.dataset.i)),
);
function theme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  $("#theme").innerHTML = icon(dark ? "sun" : "moon");
  localStorage.theme = dark ? "dark" : "light";
}
theme(localStorage.theme === "dark");
$("#theme").onclick = () => theme(localStorage.theme !== "dark");
for (const [r, w, h] of [
  ["1:1", 17, 17],
  ["4:5", 15, 19],
  ["5:4", 19, 15],
  ["16:9", 22, 13],
  ["9:16", 13, 22],
]) {
  $(".ratios").insertAdjacentHTML(
    "beforeend",
    '<label><input type="radio" name="ratio" value="' +
      r +
      '" ' +
      (w === h ? "checked" : "") +
      '><i style="width:' +
      w +
      "px;height:" +
      h +
      'px"></i>' +
      r +
      "</label>",
  );
}
const form = $("form"),
  promptBox = $("#prompt"),
  submit = $("#submit"),
  result = $("#result");
let jobs = [],
  selected,
  reference,
  preview,
  sending = false,
  connected = false,
  onlyStars = false,
  timer,
  lastList = "",
  turbo = false, deviceLimits = {capacity:5}, forecastBlock = "";
const stars = new Set(JSON.parse(localStorage.stars || "[]"));
const live = (j) =>
  ["in_progress", "pending", "running", "queued"].includes(j.status);
const t = window.t,
  tDeep = window.tDeep,
  lang = window.studioLang;
const time = (s) =>
  lang() === "en"
    ? Math.floor(s / 60) + "m " + (s % 60) + "s"
    : Math.floor(s / 60) + " phút " + (s % 60) + " giây";
const url = (j) => "/image/" + j.id;
function syncCopies() {
  const sel = $("#copies"),
    cap = Math.max(1, deviceLimits.capacity || 5);
  if (sel.options.length === cap) return;
  sel.replaceChildren(
    ...Array.from({ length: cap }, (_, i) => {
      const n = i + 1;
      return new Option(n === 1 ? t("1 ảnh") : n + " " + t("ảnh"), String(n));
    }),
  );
}
const current = () =>
  jobs.find((j) => j.id === selected && j.file) ||
  (selectedArchive?.id === selected ? selectedArchive : null) ||
  jobs.find((j) => j.file);
function notify(text) {
  clearTimeout(timer);
  $("#toast").textContent = text;
  $("#toast").hidden = false;
  timer = setTimeout(() => ($("#toast").hidden = true), 4200);
}
function view(name) {
  if (!["create", "library", "queue", "models"].includes(name)) name = "create";
  for (const id of ["create", "library", "queue", "models"])
    $("#" + id).hidden = id !== name;
  all("nav button").forEach((e) =>
    e.classList.toggle("on", e.dataset.view === name),
  );
  if (location.hash !== "#" + name) history.replaceState(null, "", "#" + name);
  window.scrollTo(0, 0);
  if (name === "library") gallery();
}
all("[data-view]").forEach((e) => (e.onclick = () => view(e.dataset.view)));
function openImage(j) {
  selectedArchive = j;
  selected = j.id;
  view("create");
  render();
  if (innerWidth <= 800) $("article").scrollIntoView();
}
function tile(j, caption = false) {
  const b = document.createElement("button"),
    im = new Image();
  b.type = "button";
  im.loading = "lazy";
  im.src = "/thumb/" + j.id;
  im.alt = j.text;
  im.onerror = () => { im.alt = t("Không tìm thấy file ảnh"); b.classList.add("missing"); };
  b.className = "tile";
  b.title = j.text;
  b.append(im);
  b.classList.toggle("on", current()?.id === j.id);
  if (caption) {
    let s = document.createElement("span");
    s.textContent =
      (stars.has(j.id) ? "♥  " : "") +
      j.width +
      " × " +
      j.height +
      "  ·  " +
      j.steps +
      " " +
      t("bước");
    b.append(s);
  }
  b.onclick = () => openImage(j);
  return b;
}
function libraryCard(j) {
  const card = document.createElement("div");
  card.className = "libraryCard";
  card.append(tile(j, true));
  const actions = document.createElement("div");
  actions.className = "quickActions";
  const favorite = stars.has(j.id);
  for (const [name, label, fn] of [
    ["heart", favorite ? t("Bỏ yêu thích") : t("Yêu thích"), () => toggleStar(j.id)],
    ["trash", t("Xóa ảnh"), () => trashImage(j)],
  ]) {
    const b = document.createElement("button");
    b.innerHTML = icon(name);
    b.title = label;
    b.setAttribute("aria-label", label);
    b.className = name;
    if (name === "heart") b.setAttribute("aria-pressed", favorite);
    b.onclick = fn;
    actions.append(b);
  }
  card.append(actions);
  return card;
}
async function trashImage(j) {
  if (!j || !confirm(t("Chuyển ") + j.file + t(" vào Thùng rác và xóa lượt này khỏi lịch sử? Ảnh tham chiếu vẫn được giữ."))) return;
  try {
    const r = await fetch("/library/" + encodeURIComponent(j.id) + "/trash", {method:"POST"});
    if (!r.ok) return notify(tDeep((await r.text()).slice(0,160)));
    stars.delete(j.id);
    localStorage.stars = JSON.stringify([...stars]);
    if (selectedArchive?.id === j.id) selectedArchive = null;
    if (selected === j.id) selected = null;
    jobs = jobs.filter(x => x.id !== j.id);
    render();
    await refresh();
    await gallery();
    notify(t("Đã xóa khỏi thư viện. Ảnh gốc có thể khôi phục từ Thùng rác."));
  } catch {
    notify(t("Mất kết nối. Kiểm tra thư viện trước khi thử lại."));
  }
}
$("#trashImage").onclick = () => trashImage(current());
async function gallery() {
  if ($("#library").hidden) return;
  const token = ++searchToken;
  const params = new URLSearchParams({
    page: libraryPage,
    q: $("#search").value,
  });
  if (onlyStars) params.set("stars", [...stars].join(","));
  const { items, total } = await fetch("/library?" + params).then((r) =>
    r.json(),
  );
  if (token !== searchToken) return;
  if (libraryPage && libraryPage * 24 >= total) {
    libraryPage = Math.max(0, Math.ceil(total / 24) - 1);
    return gallery();
  }
  $("#gallery").replaceChildren(...items.map(libraryCard));
  if (!total) $("#gallery").textContent = $("#search").value ? t("Không tìm thấy ảnh. Thử từ khóa khác.") : onlyStars ? t("Bấm trái tim trên ảnh để thêm vào mục yêu thích.") : t("Tạo ảnh đầu tiên để bắt đầu thư viện.");
  $("#prev").disabled = !libraryPage;
  $("#next").disabled = (libraryPage + 1) * 24 >= total;
  $("#pages").textContent =
    t("Trang ") +
    (libraryPage + 1) +
    " / " +
    Math.max(1, Math.ceil(total / 24)) +
    " · " +
    total +
    " " +
    t("ảnh");
}
$("#prev").onclick = () => {
  libraryPage--;
  gallery();
};
$("#next").onclick = () => {
  libraryPage++;
  gallery();
};
$("#search").oninput = () => {
  libraryPage = 0;
  gallery();
};
$("#favorites").onclick = () => {
  libraryPage = 0;
  onlyStars = !onlyStars;
  $("#favorites").classList.toggle("on", onlyStars);
  $("#favorites").setAttribute("aria-pressed", onlyStars);
  gallery();
};
$("#star").onclick = () => toggleStar(current().id);
function toggleStar(id) {
  stars.has(id) ? stars.delete(id) : stars.add(id);
  localStorage.stars = JSON.stringify([...stars]);
  savePrefs({ stars: [...stars] });
  render();
};
async function cancel(j) {
  if (!confirm(t("Hủy tác vụ tạo ảnh này?"))) return;
  try {
    const r = await fetch("/cancel/" + j.id, { method: "POST" });
    if (!r.ok) throw Error();
    notify(t("Đã gửi yêu cầu hủy"));
    await refresh();
  } catch {
    notify(t("Không thể hủy tác vụ. Kiểm tra lại hàng đợi."));
  }
}
function label(j) {
  if (j.status === "completed") return t("Hoàn tất");
  if (["pending", "queued"].includes(j.status)) return t("Đang chờ");
  if (live(j))
    return j.step ? t("Bước ") + j.step + " / " + j.steps : t("Đang chuẩn bị");
  if (["cancelled", "canceled", "interrupted"].includes(j.status))
    return t("Đã dừng");
  return t("Không tạo được ảnh");
}
function qbThumb(j) {
  const wrap = document.createElement("span");
  wrap.className = "qb-thumb";
  if (j.file) {
    const im = new Image();
    im.loading = "lazy";
    im.src = "/thumb/" + j.id;
    im.alt = "";
    wrap.append(im);
  } else wrap.textContent = "✦";
  return wrap;
}
function qbMeta(parts) {
  return parts.filter(Boolean).join(" · ");
}
function tasks() {
  const host = $("#tasks");
  const pending = [...jobs.filter(live)].reverse();
  const running = pending[0] || null;
  const waiting = pending.slice(1);
  const done = jobs.filter((j) => !live(j)).slice(0, 8);
  const frag = document.createDocumentFragment();
  const modeLabel = (j) =>
    j.steps ? (j.steps <= 20 ? t("Nhanh") : t("Chất lượng")) : "";
  if (running) {
    const hero = document.createElement("section");
    hero.className = "qb-hero";
    const stage = document.createElement("div");
    stage.className = "qb-hero-stage";
    if (running.file) {
      const im = new Image();
      im.src = "/thumb/" + running.id;
      im.alt = "";
      stage.append(im);
    } else stage.textContent = "◐";
    const info = document.createElement("div");
    const eyebrow = document.createElement("p");
    eyebrow.className = "qb-eyebrow";
    eyebrow.textContent =
      label(running) +
      (running.seconds ? " · " + t("Đã chạy ") + time(running.seconds) : "");
    const prompt = document.createElement("p");
    prompt.className = "qb-prompt";
    prompt.textContent = running.error ? tDeep(running.error) : running.text;
    const bar = document.createElement("progress");
    bar.max = running.steps || 100;
    if (running.step) bar.value = running.step;
    const meta = document.createElement("div");
    meta.className = "qb-hero-meta";
    meta.textContent = qbMeta([
      running.ratio,
      modeLabel(running),
      running.model_name || "",
      running.step && running.steps
        ? t("Bước ") + running.step + " / " + running.steps
        : "",
    ]);
    const stop = document.createElement("button");
    stop.type = "button";
    stop.className = "muted";
    stop.textContent = t("Hủy ảnh này");
    stop.onclick = () => cancel(running);
    info.append(eyebrow, prompt, bar, meta, stop);
    hero.append(stage, info);
    frag.append(hero);
  }
  if (waiting.length || done.length) {
    const cols = document.createElement("div");
    cols.className = "qb-cols";
    if (waiting.length) {
      const card = document.createElement("section");
      card.className = "qb-card";
      const head = document.createElement("div");
      head.className = "qb-card-head";
      const h = document.createElement("h2");
      h.textContent = t("Tiếp theo");
      const count = document.createElement("span");
      count.className = "qb-count";
      count.textContent = waiting.length + " " + t("ảnh chờ");
      head.append(h, count);
      const list = document.createElement("ol");
      list.className = "qb-queue";
      waiting.forEach((j, i) => {
        const li = document.createElement("li");
        const pos = document.createElement("span");
        pos.className = "qb-pos";
        pos.textContent = i + 1;
        const body = document.createElement("div");
        const strong = document.createElement("strong");
        strong.textContent = j.text;
        const small = document.createElement("small");
        small.textContent = qbMeta([modeLabel(j), j.steps ? j.steps + " " + t("bước") : ""]);
        body.append(strong, small);
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "qb-icon";
        cancelBtn.textContent = "✕";
        cancelBtn.setAttribute("aria-label", t("Hủy"));
        cancelBtn.title = t("Hủy");
        cancelBtn.onclick = () => cancel(j);
        li.append(pos, qbThumb(j), body, cancelBtn);
        list.append(li);
      });
      card.append(head, list);
      cols.append(card);
    }
    if (done.length) {
      const card = document.createElement("section");
      card.className = "qb-card";
      const head = document.createElement("div");
      head.className = "qb-card-head";
      const h = document.createElement("h2");
      h.textContent = t("Đã xong gần đây");
      head.append(h);
      const list = document.createElement("ul");
      list.className = "qb-done";
      for (const j of done) {
        const li = document.createElement("li");
        if (!j.file) li.classList.add("qb-done--fail");
        const body = document.createElement("div");
        const strong = document.createElement("strong");
        strong.textContent = j.file ? j.file : label(j);
        const small = document.createElement("small");
        small.textContent = j.error
          ? tDeep(j.error)
          : qbMeta([
              j.file ? label(j) : "",
              j.seconds ? time(j.seconds) : "",
              j.steps ? j.steps + " " + t("bước") : "",
            ]);
        body.append(strong, small);
        const act = document.createElement("button");
        act.type = "button";
        act.textContent = j.file ? t("Xem ảnh") : t("Thử lại");
        act.onclick = () => (j.file ? openImage(j) : reuse(j));
        if (j.file) li.append(qbThumb(j));
        li.append(body, act);
        list.append(li);
      }
      card.append(head, list);
      cols.append(card);
    }
    frag.append(cols);
  }
  if (!frag.childNodes.length) {
    const empty = document.createElement("div");
    empty.className = "qb-empty";
    empty.innerHTML = '<span class="qb-empty-glyph" aria-hidden="true">✦</span>';
    const h = document.createElement("h3");
    h.textContent = t("Không có gì đang chạy");
    const p = document.createElement("p");
    p.className = "qb-muted";
    p.textContent = t("Mô tả ý tưởng của bạn, Image Studio sẽ lo phần còn lại.");
    const go = document.createElement("button");
    go.type = "button";
    go.className = "primary";
    go.style.width = "auto";
    go.textContent = t("Tạo ảnh");
    go.onclick = () => view("create");
    empty.append(h, p, go);
    frag.append(empty);
  }
  host.replaceChildren(frag);
}
function syncMode(){
  const fast = $("[value=fast]");
  const arch = $("#pickModel").selectedOptions[0]?.dataset.arch;
  const allowed = arch === "Qwen Image 2.1" ? turbo : arch !== "Ideogram 4.6";
  const magicWrap = $("#magicWrap");
  if (magicWrap) magicWrap.hidden = arch !== "Ideogram 4.6";
  if (fast.disabled === allowed) {
    fast.disabled = !allowed;
    fast.defaultChecked = allowed;
    $("[value=quality]").defaultChecked = !allowed;
    form.elements.mode.value = allowed ? "fast" : "quality";
  }
}
window.addEventListener("modelchange",syncMode);
function render() {
  const pending = jobs.filter(live).reverse(),
    j = current(),
    running = pending[0];
  $("#count").textContent = pending.length;
  $("#progress").hidden = !running;
  if (running) {
    $("#stage").textContent =
      (running.step ? Math.min(99,Math.round(100*running.step/running.steps))+"% · " : "") +
      (running.stage && !running.step ? t(running.stage)+" · " : "") +
      label(running) +
      " · " +
      time(running.seconds || 0) +
      (running.step && running.seconds && running.step < running.steps ?
        " · " + t("Còn khoảng ") + time(Math.ceil(running.seconds / running.step * (running.steps-running.step))) : "");
    $("progress").max = running.steps;
    if (running.step) $("progress").value = running.step;
    else $("progress").removeAttribute("value");
    $("#stop").onclick = () => cancel(running);
  }
  $("#title").textContent =
    running && j ? t("Ảnh đã tạo") : running ? t("Đang tạo ảnh") : t("Kết quả");
  const check = window.studioCheck?.();
  syncCopies();
  const meta = $("#canvasMeta");
  if (meta)
    meta.textContent = [
      $("#pickModel").selectedOptions[0]?.text?.replace(/\s*·\s*Ngoại tuyến$/, "") || "",
      form.elements.ratio?.value || "",
      form.elements.mode?.value === "quality" ? t("Chất lượng") : t("Nhanh"),
      $("#copies").value ? Number($("#copies").value) + " " + t("ảnh") : "",
    ]
      .filter(Boolean)
      .join(" · ");
  const count = Number($("#copies").value);
  const reason = (check && !check.ready && check.reason) || deviceLimits.reason || forecastBlock ||
     (pending.length + count > deviceLimits.capacity ? t("Có thể xếp thêm ")+Math.max(0,deviceLimits.capacity-pending.length)+t(" ảnh. Giảm số ảnh hoặc chờ lượt hiện tại.") : "");
  $("#blocker").hidden = !reason;
  $("#blocker").textContent = tDeep(reason);
  submit.disabled =
    sending || !!reason || check?.ready===false ||
    !connected ||
    pending.length >= deviceLimits.capacity ||
    !$("#pickModel").value ||
    $("#pickModel").selectedOptions[0]?.disabled;
  $("#variation").disabled = submit.disabled || j?.model==="local-edit";
  $("#submit span").innerHTML =
    icon("spark") +
    (sending ? t("Đang gửi…") : pending.length ? t("Thêm vào hàng đợi") : t("Tạo ảnh"));
  result.hidden = $("#caption").hidden = $(".heading .actions").hidden = !j;
  $("#placeholder").hidden = !!j;
  if (j) {
    if (result.getAttribute("src") !== url(j)) {
      result.src = url(j);
      $("#description").classList.remove("full");
      $("#download").href = url(j);
      $("#download").download = j.file;
      $("#description").textContent = j.text;
      $("#meta").textContent =
        (j.model_name || "Omni v0.2") +
        " · " +
        (j.quant || "BF16") +
        " · " +
        (j.encoder || "BF16") +
        " · " +
        j.width +
        " × " +
        j.height +
        "  ·  " +
        j.steps +
        " " +
        t("bước") +
        (j.seconds ? "  ·  " + time(j.seconds) : "");
    }
    $("#star").classList.toggle("on", stars.has(j.id));
    $("#star").setAttribute("aria-pressed", stars.has(j.id));
    const replay = window.studioCheck?.(j);
    const local = j.model==="local-edit";
    const fallback = !local && (replay?.ready===false || (j.encoder && j.encoder!=="Built-in" && [...$("#encoder").options].some(o=>o.value===j.encoder && o.disabled)));
    const replayButton=$("#replay");
    replayButton.dataset.fallback=fallback?"yes":"no";
    replayButton.disabled = sending || !connected || local || (fallback && submit.disabled);
    replayButton.title = local ? t("Dùng Chỉnh ảnh để chỉnh tiếp") : fallback ? (replay?.reason || t("Thiếu model cũ")) + ". " + t("Nạp mô tả, ảnh và seed với cấu hình hiện tại.") : t("Dùng lại seed và cấu hình gốc");
    replayButton.lastChild.textContent = fallback ? t("Dùng cấu hình hiện tại") : t("Chạy lại");
  }
  let sig = JSON.stringify([
    jobs.map((x) => [x.id, x.status, x.file]),
    j?.id,
    [...stars],
  ]);
  if (sig !== lastList) {
    lastList = sig;
    gallery();
    $("#strip").replaceChildren(
      ...jobs
        .filter((x) => x.file)
        .slice(0, 12)
        .map((x) => tile(x)),
    );
    tasks();
  } else if (!$("#queue").hidden) tasks();
}
$("#description").onclick = (e) => e.target.classList.toggle("full");
$("#zoom").onclick = result.onclick = () => {
  $("dialog img").src = result.src;
  $("dialog").showModal();
};
$("dialog").onclick = () => $("dialog").close();
function setRef(file) {
  if (
    file &&
    (!["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size > 15 * 1024 * 1024)
  ) {
    notify(t("Chọn JPEG, PNG hoặc WebP tối đa 15 MB."));
    return;
  }
  if (preview) URL.revokeObjectURL(preview);
  reference = file;
  $("#ref").hidden = !file;
  $("#upload").value = "";
  if (file) {
    preview = URL.createObjectURL(file);
    $("#ref img").src = preview;
  }
  promptBox.placeholder = file
    ? t("Bạn muốn thay đổi điều gì trong ảnh?")
    : t("Bạn muốn tạo hình ảnh như thế nào?");
}
$("#attach").onclick = () => $("#upload").click();
$("#upload").onchange = (e) => {
  if (e.target.files[0]) setRef(e.target.files[0]);
};
$("#remove").onclick = () => setRef();
form.ondragover = (e) => e.preventDefault();
form.ondrop = (e) => {
  e.preventDefault();
  if (e.dataTransfer.files[0]) setRef(e.dataTransfer.files[0]);
};
form.onpaste = (e) => {
  if (e.clipboardData.files[0]) {
    e.preventDefault();
    setRef(e.clipboardData.files[0]);
  }
};
promptBox.oninput = () =>
  ($("#chars").textContent = promptBox.value.length + " / 5000");
form.onreset = () => {
  setRef();
  derivedFrom = null;
  $("#composer details").open = false;
  setTimeout(promptBox.oninput);
};
function fill(j) {
  view("create");
  promptBox.value = j.text;
  promptBox.oninput();
  form.elements.ratio.value = j.ratio;
  form.elements.mode.value = [8, 20].includes(j.steps) ? "fast" : "quality";
  const enc = $("#encoder");
  if ([...enc.options].some((o) => o.value === j.encoder)) enc.value = j.encoder;
  $("#negative").value = j.negative || "";
  $("#seed").value = "";
  syncMode();
  if (typeof forecast === "function") forecast();
  promptBox.focus();
}
async function fromImage(path) {
  const r = await fetch(path);
  if (!r.ok) throw Error();
  setRef(new File([await r.blob()], "reference.png", { type: "image/png" }));
}
let derivedFrom = null;
async function reuse(j, variation = false) {
  try {
    setRef();
    derivedFrom = j.id;
    if (j.ref) await fromImage("/ref/" + j.id);
    fill(j);
    if (variation==="fallback") {
      $("#seed").value = String(j.seed ?? "");
      notify(t("Đã nạp mô tả và seed. Kiểm tra rồi bấm Tạo ảnh."));
    } else if (variation) form.requestSubmit();
  } catch {
    notify(t("Không mở được ảnh tham chiếu."));
  }
}
$("#reuse").onclick = () => reuse(current());
$("#variation").onclick = () => reuse(current(), true);
$("#edit").onclick = async () => {
  try {
    const j = current();
    derivedFrom = j.id;
    await fromImage(url(j));
    fill({ ...j, text: "", negative: "" });
  } catch {
    notify(t("Không mở được ảnh."));
  }
};
form.onkeydown = (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
    e.preventDefault();
    form.requestSubmit();
  }
};
form.onsubmit = async (e) => {
  e.preventDefault();
  if (submit.disabled || !promptBox.value.trim()) {
    if (!promptBox.value.trim() && window.studioInterviewPath)
      window.studioInterviewPath("manual");
    promptBox.focus();
    return;
  }
  if ($("#batchLines").checked) {
    const lines = promptBox.value
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    if (lines.length > 1) {
      sending = true;
      render();
      let sent = 0;
      try {
        const seed = $("#seed").value;
        for (const line of lines) {
          const data = new FormData(form);
          data.set("prompt", line.slice(0, 5000));
          data.set("model", $("#pickModel").value);
          if (seed && /^\d+$/.test(seed))
            data.set("seed", String(Number(seed) + sent));
          if (reference) data.append("image", reference);
          if (derivedFrom) data.set("source", derivedFrom);
          const r = await fetch("/job", { method: "POST", body: data });
          if (!r.ok) {
            notify(
              (sent ? t("Đã gửi ") + sent + "/" + lines.length + t(" ảnh. ") : "") +
                tDeep((await r.text()).slice(0, 160)),
            );
            return;
          }
          const j = await r.json();
          jobs = [j, ...jobs.filter((x) => x.id !== j.id)];
          sent++;
        }
        notify(t("Đã thêm ") + sent + t(" ảnh vào hàng đợi"));
        if (innerWidth <= 800) $("article").scrollIntoView();
        derivedFrom = null;
      } catch {
        notify(t("Mất kết nối. Kiểm tra hàng đợi trước khi gửi lại."));
      } finally {
        sending = false;
        render();
      }
      return;
    }
  }
  const data = new FormData(form);
  const copies=Number($("#copies").value);
  data.set("model", $("#pickModel").value);
  if (reference) data.append("image", reference);
  if (derivedFrom) data.set("source", derivedFrom);
  sending = true;
  render();
  try {
    const seed = data.get("seed");
    if(seed && Number(seed)+copies-1>999999999999999) return notify(t("Giảm seed để tạo nhiều ảnh."));
    for (let n=0;n<copies;n++) {
      if(seed) data.set("seed",String(Number(seed)+n));
      const r = await fetch("/job", { method: "POST", body: data });
      if (!r.ok) {
        notify((n ? t("Đã gửi ")+n+"/"+copies+t(" ảnh. ") : "") + tDeep((await r.text()).slice(0, 160)));
        return;
      }
      const j = await r.json();
      jobs = [j, ...jobs.filter((x) => x.id !== j.id)];
      selected = null;
    }
    notify(t("Đã thêm ")+copies+t(" ảnh vào hàng đợi"));
    if (innerWidth <= 800) $("article").scrollIntoView();
    derivedFrom = null;
  } catch {
    notify(t("Mất kết nối. Kiểm tra hàng đợi trước khi gửi lại."));
  } finally {
    sending = false;
    render();
  }
};
async function refresh() {
  try {
    const r = await fetch("/job", { signal: AbortSignal.timeout(8000) });
    const data = await r.json();
    const done = data.jobs.find(
      (j) => j.file && jobs.some((x) => x.id === j.id && live(x)),
    );
    if (done) {
      selected = done.id;
      notify(t("Đã tạo ảnh trong ") + time(done.seconds));
      window.dispatchEvent(new CustomEvent("imagecomplete",{detail:done}));
    }
    if (
      data.jobs.some(
        (j) =>
          !live(j) && !j.file && jobs.some((x) => x.id === j.id && live(x)),
      )
    )
      notify(t("Tác vụ đã dừng. Xem chi tiết trong Hàng đợi."));
    jobs = data.jobs;
    const last = jobs
      .filter((j) => j.status === "completed" && j.seconds)
      .sort((a, b) => (b.start || 0) - (a.start || 0))[0];
    window.studioLastSeconds = last && last.seconds;
    connected = data.online;
    turbo = data.turbo;
    deviceLimits=data.limits||{capacity:5};
    const picker = $("#encoder");
    const available = data.encoders;
    for (const opt of picker.options)
      opt.disabled = !available.includes(opt.value);
    if (available.length && picker.dataset.ready !== available.join(",")) {
      picker.dataset.ready = available.join(",");
      preferences.then((p) => {
        const choice = available.includes(p.encoder) ? p.encoder : available.includes("INT8") ? "INT8" : available[0];
        for (const opt of picker.options)
          opt.defaultSelected = opt.value === choice;
        picker.value = choice;
        forecast();
      });
    }
    syncMode();
    document.documentElement.classList.remove("starting");
    if (typeof forecast==="function") forecast();
    $("#warning").hidden = data.free >= 10;
    $("#warning").textContent =
      t("Ổ đĩa còn ") +
      data.free +
      t(" GiB trống. Nên đóng bớt ứng dụng trước khi tạo thêm ảnh.");
    $("#status").textContent = connected ? t("Chạy trên máy Mac") : t("Mất kết nối");
  } catch {
    connected = false;
    $("#status").textContent = t("Mất kết nối");
  }
  $("#status").classList.toggle("ready", connected);
  $("#queueNote").textContent = lang()==="en"
    ? "The machine renders one image at a time. You can queue up to " +
      deviceLimits.capacity +
      " images at once."
    : "Máy xử lý lần lượt từng ảnh. Bạn có thể gửi tối đa " +
      deviceLimits.capacity +
      " ảnh cùng lúc.";
  render();
}
submit.disabled = true;
refresh();
const events = new EventSource("/events");
events.onmessage = () => {
  refresh();
};
setInterval(refresh, 15000);
