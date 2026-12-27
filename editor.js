// Keep the basic prompt-only path unchanged. Editor fields are sent only
// with a user-supplied reference, never on a replay of a stored graph.
(() => {
  const root = document.createElement("div");
  root.id = "imageEditor";
  root.hidden = true;
  const t = window.t,
    tDeep = window.tDeep;
  root.innerHTML = `
    <div class="row editBar">
      <button type="button" id="addReference">＋ ${t("Thêm tham chiếu")}</button>
      <button type="button" id="toggleRegion" aria-controls="editRegion" aria-expanded="false">${t("Sửa vùng")}</button>
      <button type="button" id="quickRef" aria-expanded="false">${t("Công cụ")}</button>
    </div>
    <input hidden type="file" multiple id="extraFiles" accept="image/jpeg,image/png,image/webp">
    <div id="extraRefs"></div>
    <div id="editRegion" hidden>
      <div class="regionChoices" role="group" aria-label="${t("Phạm vi chỉnh sửa")}">
        <button type="button" data-region="plain">${t("Toàn ảnh")}</button>
        <button type="button" data-region="paint">${t("Tô vùng")}</button>
        <button type="button" data-region="extend">${t("Mở rộng")}</button>
      </div>
      <div id="editSurface">
        <canvas id="editPhoto" aria-hidden="true"></canvas>
        <canvas id="editMask" aria-label="${t("Tô vùng cần thay đổi")}"></canvas>
      </div>
      <div id="paintTools">
        <div class="row">
          <label for="brushWidth">${t("Cỡ cọ")}</label>
          <input type="range" id="brushWidth" min="1" max="28" value="8">
          <button type="button" id="eraseBrush" aria-pressed="false">${t("Tẩy")}</button>
        </div>
        <div class="row">
          <button type="button" id="undoStroke">${t("Hoàn tác")}</button>
          <button type="button" id="clearMask">${t("Xóa vùng tô")}</button>
        </div>
      </div>
      <div class="row" id="featherTools">
        <label for="feather">${t("Độ mềm mép")}</label>
        <input type="range" id="feather" min="0" max="100" value="0">
        <output></output>
      </div>
      <label class="editorSlider" id="extendTools">
        ${t("Ảnh bên trong")} <input type="range" id="frameScale" min="35" max="95" value="75">
        <output></output>
      </label>
      <div id="frameTools">
        <label class="editorSlider">${t("Ngang")} <input type="range" id="frameX" min="0" max="100" value="50"><output></output></label>
        <label class="editorSlider">${t("Dọc")} <input type="range" id="frameY" min="0" max="100" value="50"><output></output></label>
      </div>
      <small id="regionHint"></small>
    </div>
    <label class="editorSlider">
      ${t("Mức thay đổi")} <input type="range" id="editStrength" min="10" max="100" value="100">
      <output></output>
    </label>
    <div id="refTransforms" hidden></div>`;
  $("#upload").after(root);
  const panel = document.createElement("div");
  panel.id = "resultTransforms";
  panel.hidden = true;
  const tools = document.createElement("button");
  tools.id = "resultTools";
  tools.textContent = t("Công cụ ảnh");
  tools.type = "button";
  tools.setAttribute("aria-expanded", "false");
  $("#caption .actions").append(tools);
  $("#caption").append(panel);

  let working = false;
  for (const [button, box, fromResult] of [
    [tools, panel, true],
    [$("#quickRef"), $("#refTransforms"), false],
  ]) {
    button.onclick = () => {
      box.hidden = !box.hidden;
      button.setAttribute("aria-expanded", String(!box.hidden));
    };
    box.className = "editorTools";
    for (const [action, label] of [
      ["x2", t("Phóng 2×")],
      ["x4", t("Phóng 4×")],
      ["cutout", t("Tách nền")],
      ["face", t("Rõ khuôn mặt")],
    ]) {
      const tool = document.createElement("button");
      tool.type = "button";
      tool.textContent = label;
      tool.onclick = async () => {
        if (working) return;
        const data = new FormData();
        data.set("action", action);
        if (fromResult && current()) data.set("id", current().id);
        else if (!fromResult && reference) data.set("image", reference);
        else return notify(t("Chọn ảnh trước khi dùng công cụ."));
        working = true;
        tool.textContent = t("Đang xử lý…");
        all(".editorTools button").forEach((b) => (b.disabled = true));
        try {
          const response = await fetch("/editor/transform", {
            method: "POST",
            body: data,
          });
          if (!response.ok)
            return notify(tDeep((await response.text()).slice(0, 200)));
          const job = await response.json();
          await refresh();
          openImage(job);
          notify(t("Đã lưu ảnh mới. Ảnh gốc vẫn được giữ."));
        } catch {
          notify(t("Kiểm tra kết nối và thư viện trước khi thử lại."));
        } finally {
          working = false;
          tool.textContent = label;
          all(".editorTools button").forEach((b) => (b.disabled = false));
        }
      };
      box.append(tool);
    }
    if (fromResult) {
      for (const [factor, label] of [
        [2, t("Phóng AI 2×")],
        [4, t("Phóng AI 4×")],
      ]) {
        const tool = document.createElement("button");
        tool.type = "button";
        tool.textContent = label;
        tool.onclick = async () => {
          const j = current();
          if (!j) return notify(t("Chọn ảnh trước khi dùng công cụ."));
          if (working) return;
          working = true;
          tool.textContent = t("Đang xử lý…");
          all(".editorTools button").forEach((b) => (b.disabled = true));
          try {
            const response = await fetch("/upscale", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: j.id, factor }),
            });
            if (!response.ok)
              return notify(tDeep((await response.text()).slice(0, 200)));
            await response.json();
            notify(t("Đã thêm vào hàng đợi. Ảnh mới xuất hiện trong Thư viện."));
          } catch {
            notify(t("Kiểm tra kết nối và hàng đợi trước khi thử lại."));
          } finally {
            working = false;
            tool.textContent = label;
            all(".editorTools button").forEach((b) => (b.disabled = false));
          }
        };
        box.append(tool);
      }
    }
    const note = document.createElement("small");
    note.textContent = t(
      "Lưu bản mới · Phóng bằng Lanczos, tối đa 32 MP. Phóng AI dùng model ESRGAN trong ComfyUI, chạy qua hàng đợi. Vision tách nền và định vị mặt để tăng nét, không tái tạo khuôn mặt.",
    );
    box.append(note);
  }

  const source = $("#ref img");
  const canvas = $("#editMask");
  const mask = canvas.getContext("2d");
  const image = $("#editPhoto");
  const ctx = image.getContext("2d");
  const strength = $("#editStrength");
  const feather = $("#feather");
  const scale = $("#frameScale");
  const frameX = $("#frameX"),
    frameY = $("#frameY");
  const qwen = () =>
    $("#pickModel").selectedOptions[0]?.dataset.arch === "Qwen Image 2.1";
  const ideo = () =>
    $("#pickModel").selectedOptions[0]?.dataset.arch === "Ideogram 4.6";
  const supported = (file) =>
    ["image/jpeg", "image/png", "image/webp"].includes(file.type) &&
    file.size <= 15 * 1024 * 1024;
  let extras = [],
    lastRef,
    mode = "plain",
    erasing = false,
    history = [],
    line = null;
  function renderExtras() {
    const container = $("#extraRefs");
    container.replaceChildren();
    $("#addReference").hidden = !qwen() || extras.length >= 3;
    $("#upload").multiple = !!qwen();
    extras.forEach((entry, n) => {
      const item = document.createElement("button");
      item.type = "button";
      item.title = t("Bỏ ") + entry.file.name;
      item.setAttribute("aria-label", item.title);
      const picture = new Image();
      picture.src = entry.url;
      picture.alt = "";
      item.append(picture, t("Ảnh ") + (n + 2) + " ×");
      item.onclick = () => {
        URL.revokeObjectURL(entry.url);
        extras.splice(n, 1);
        renderExtras();
      };
      container.append(item);
    });
    if (extras.length) {
      const tip = document.createElement("small");
      tip.textContent = t(
        "Ảnh chính là ảnh 1. Mô tả vai trò của từng ảnh bằng số thứ tự. Thêm ảnh sẽ dùng thêm RAM.",
      );
      container.append(tip);
    }
  }
  function clearExtras() {
    extras.forEach((entry) => URL.revokeObjectURL(entry.url));
    extras = [];
    renderExtras();
  }
  function addExtras(files) {
    for (const file of files) {
      if (!qwen() || extras.length === 3) {
        notify(t("Dùng tối đa 4 ảnh với Qwen, 1 ảnh với SD."));
        break;
      }
      if (!supported(file)) {
        notify(t("Chọn PNG, JPEG hoặc WebP, tối đa 15 MiB mỗi ảnh."));
        continue;
      }
      extras.push({ file, url: URL.createObjectURL(file) });
    }
    renderExtras();
  }
  $("#addReference").onclick = () => $("#extraFiles").click();
  $("#extraFiles").onchange = (e) => {
    addExtras([...e.target.files]);
    e.target.value = "";
  };
  function acceptMany(e, files) {
    if (files.length < 2) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!supported(files[0]))
      return notify(t("Ảnh đầu tiên phải là PNG, JPEG hoặc WebP, tối đa 15 MiB."));
    setRef(files[0]);
    syncReference();
    addExtras(files.slice(1));
  }
  const uploadChange = $("#upload").onchange;
  $("#upload").onchange = (e) => {
    const files = [...e.target.files];
    if (files.length >= 2) return acceptMany(e, files);
    uploadChange?.call(e.target, e);
  };
  const dropReference = form.ondrop;
  form.ondrop = (e) => {
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length >= 2) return acceptMany(e, files);
    dropReference?.call(form, e);
  };

  function updateSlider(el) {
    el.parentNode.querySelector("output").textContent = el.value + "%";
  }
  function updateMode() {
    const toggle = $("#toggleRegion");
    toggle.textContent = {
      plain: t("Sửa vùng"),
      paint: t("Tô vùng"),
      extend: t("Mở rộng"),
    }[mode];
    toggle.classList.toggle("on", mode !== "plain");
    all("[data-region]").forEach((b) => {
      b.disabled = ideo() && b.dataset.region !== "plain";
      b.setAttribute("aria-pressed", String(mode === b.dataset.region));
    });
    if (ideo() && mode !== "plain") {
      mode = "plain";
    }
    if (ideo()) strength.value = 100;
    strength.disabled = ideo();
    $("#paintTools").hidden = mode !== "paint";
    $("#featherTools").hidden = mode === "plain";
    $("#extendTools").hidden = $("#frameTools").hidden = mode !== "extend";
    $("#editSurface").hidden =
      mode === "plain" && strength.value === "100" && (qwen() || ideo());
    $("#regionHint").textContent = ideo()
      ? t("Ideogram 4.6 chỉnh theo mô tả và giữ nguyên phần ảnh không đổi.")
      : {
      plain:
        qwen() && strength.value === "100"
          ? t("Ảnh gốc là tham chiếu. Giảm mức thay đổi để bám sát ảnh.")
          : t("Ảnh được cắt giữa theo tỉ lệ đã chọn."),
      paint: t(
        "Tô lên phần muốn thay, rồi nhập mô tả. Ảnh được cắt giữa theo tỉ lệ đã chọn.",
      ),
      extend: t("Mô tả khung cảnh cần vẽ thêm ở vùng ô vuông bên ngoài."),
    }[mode];
    updateSlider(strength);
    updateSlider(scale);
    updateSlider(feather);
    redraw();
  }
  feather.oninput = () => updateSlider(feather);
  $("#toggleRegion").onclick = () => {
    const box = $("#editRegion");
    box.hidden = !box.hidden;
    $("#toggleRegion").setAttribute("aria-expanded", String(!box.hidden));
    updateMode();
  };
  all("[data-region]").forEach(
    (button) =>
      (button.onclick = () => {
        mode = button.dataset.region;
        if (mode === "extend") strength.value = 100;
        updateMode();
      }),
  );
  function defaultStrength() {
    strength.value = qwen() || ideo() || mode === "extend" ? 100 : 70;
  }
  function syncReference() {
    if (reference === lastRef) return;
    lastRef = reference;
    root.hidden = !reference;
    clearExtras();
    history = [];
    line = null;
    mode = "plain";
    erasing = false;
    $("#eraseBrush").setAttribute("aria-pressed", "false");
    $("#editRegion").hidden = $("#refTransforms").hidden = true;
    $("#toggleRegion").setAttribute("aria-expanded", "false");
    $("#quickRef").setAttribute("aria-expanded", "false");
    defaultStrength();
    scale.value = 75;
    frameX.value = frameY.value = 50;
    updateMode();
  }
  source.addEventListener("load", redraw);
  new MutationObserver(syncReference).observe($("#ref"), {
    attributes: true,
    subtree: true,
    attributeFilter: ["src", "hidden"],
  });
  let currentModel = "";
  function updateModel() {
    const model = $("#pickModel").value + ":" + qwen();
    if (model === currentModel) return;
    currentModel = model;
    if (!qwen()) clearExtras();
    defaultStrength();
    updateMode();
    renderExtras();
  }
  window.addEventListener("modelchange", updateModel);
  updateModel();
  strength.oninput = updateMode;
  scale.oninput = frameX.oninput = frameY.oninput = redraw;
  form.addEventListener("change", (e) => {
    if (e.target.name !== "ratio") return;
    if (history.length) notify(t("Đã bỏ vùng tô để khớp với tỉ lệ mới."));
    history = [];
    redraw();
  });
  function redraw() {
    [frameX, frameY, scale].forEach(updateSlider);
    if (!source.complete || !source.naturalWidth || root.hidden) return;
    // Studio uses 1344×768 and 768×1344 for widescreen to align latent tiles.
    const ratio = form.elements.ratio.value;
    const [a, b] = ({ "16:9": "7:4", "9:16": "4:7" }[ratio] || ratio)
      .split(":")
      .map(Number);
    image.width = Math.round((960 * a) / Math.max(a, b));
    image.height = Math.round((960 * b) / Math.max(a, b));
    const w = image.width,
      h = image.height;
    const fw = w / source.naturalWidth,
      fh = h / source.naturalHeight;
    const factor =
      mode === "extend"
        ? (Math.min(fw, fh) * scale.value) / 100
        : Math.max(fw, fh);
    const dw = factor * source.naturalWidth,
      dh = factor * source.naturalHeight;
    const x = mode === "extend" ? frameX.value / 100 : 0.5;
    const y = mode === "extend" ? frameY.value / 100 : 0.5;
    ctx.drawImage(source, (w - dw) * x, (h - dh) * y, dw, dh);
    canvas.width = w;
    canvas.height = h;
    canvas.hidden = mode !== "paint";
    if (mode === "paint") history.forEach(draw);
    $("#undoStroke").disabled = !history.length;
    $("#clearMask").disabled = !history.length;
  }
  function draw(stroke) {
    mask.globalCompositeOperation = stroke.erase
      ? "destination-out"
      : "source-over";
    mask.lineCap = mask.lineJoin = "round";
    mask.strokeStyle = "#8859ff";
    mask.lineWidth = stroke.size;
    mask.beginPath();
    mask.moveTo(...stroke.points[0]);
    for (const point of stroke.points) mask.lineTo(...point);
    mask.stroke();
  }
  function point(e) {
    const r = canvas.getBoundingClientRect();
    return [
      ((e.clientX - r.left) * canvas.width) / r.width,
      ((e.clientY - r.top) * canvas.height) / r.height,
    ];
  }
  canvas.onpointerdown = (e) => {
    if (line || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    line = {
      erase: erasing,
      size:
        (+$("#brushWidth").value * Math.min(canvas.width, canvas.height)) / 100,
      points: [point(e)],
    };
    history.push(line);
    draw(line);
  };
  canvas.onpointermove = (e) => {
    if (!line || !canvas.hasPointerCapture(e.pointerId)) return;
    const last = line.points[line.points.length - 1];
    const next = point(e);
    line.points.push(next);
    draw({ ...line, points: [last, next] });
  };
  canvas.onpointerup =
    canvas.onlostpointercapture =
    canvas.onpointercancel =
      () => {
        line = null;
        redraw();
      };
  $("#eraseBrush").onclick = () => {
    erasing = !erasing;
    $("#eraseBrush").setAttribute("aria-pressed", String(erasing));
  };
  $("#undoStroke").onclick = () => {
    history.pop();
    redraw();
  };
  $("#clearMask").onclick = () => {
    history = [];
    redraw();
  };
  const submitJob = form.onsubmit;
  form.onsubmit = async (e) => {
    syncReference();
    if (reference && mode === "paint" && !history.some((s) => !s.erase)) {
      e.preventDefault();
      $("#editRegion").hidden = false;
      $("#toggleRegion").setAttribute("aria-expanded", "true");
      notify(t("Hãy tô vùng cần chỉnh trước khi tạo ảnh."));
      return;
    }
    return submitJob?.call(form, e);
  };
  form.addEventListener("formdata", (e) => {
    syncReference();
    if (!reference) return;
    const data = e.formData;
    data.set("editorMode", mode);
    data.set("editorStrength", String(+strength.value / 100));
    if (qwen())
      extras.forEach((entry, n) => data.set("editorRef" + (n + 2), entry.file));
    if (mode === "extend") {
      data.set("editorScale", String(+scale.value / 100));
      data.set("editorX", String(+frameX.value / 100));
      data.set("editorY", String(+frameY.value / 100));
      data.set("editorFeather", String(+feather.value / 100));
    }
    if (mode === "paint") {
      let maskCanvas = canvas;
      const soft = +feather.value / 100;
      if (soft > 0) {
        maskCanvas = document.createElement("canvas");
        maskCanvas.width = canvas.width;
        maskCanvas.height = canvas.height;
        const softCtx = maskCanvas.getContext("2d");
        softCtx.filter = `blur(${(soft * 12).toFixed(1)}px)`;
        softCtx.drawImage(canvas, 0, 0);
      }
      const bytes = Uint8Array.from(
        atob(maskCanvas.toDataURL().split(",")[1]),
        (c) => c.charCodeAt(0),
      );
      data.set(
        "editorMask",
        new Blob([bytes], { type: "image/png" }),
        "mask.png",
      );
    }
  });
})();
