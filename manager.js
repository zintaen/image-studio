(() => {
  const picker = $("#pickModel"),
    drive = $("#drive"),
    preset = $("#preset"),
    add = $("#addModel");
  let source = "hf",
    items = [],
    busy = false,
    uploading = false,
    previous = "",
    transferSeen = false;
  let chosen = "";
  function message(text, error = false) {
    const node = $("#modelMessage");
    node.textContent = text;
    node.classList.toggle("error", error);
  }
  function changeSource(v) {
    source = v;
    all("[data-source]").forEach((b) =>
      b.classList.toggle("on", b.dataset.source === v),
    );
    for (const tab of ["hf", "link", "file"])
      $("#" + tab + "Source").hidden = tab !== v;
    $("#destination").hidden = v === "link";
    add.textContent = {
      hf: "Tải model",
      link: "Liên kết model",
      file: "Nhập file",
    }[v];
    message("");
  }
  all("[data-source]").forEach(
    (b) => (b.onclick = () => changeSource(b.dataset.source)),
  );
  preset.onchange = () => {
    message("");
    $("#hfUrl").hidden = preset.value !== "custom";
    $("#hfHint").textContent = {
      Q4_K_M: "Bản nhẹ nhất trong hai lựa chọn. Phù hợp khi máy ít dung lượng.",
      Q8_0: "Giữ độ chính xác cao hơn Q4, cần nhiều bộ nhớ hơn.",
      custom:
        "Dán liên kết file GGUF hoặc SafeTensors công khai trên huggingface.co, không dùng trang chủ của kho.",
    }[preset.value];
  };
  preset.onchange();
  function label(m) {
    return (
      (m.name.startsWith("qwen-image-2.1-omni-") ? "Omni v0.2" : m.name) +
      " · " +
      m.kind
    );
  }
  function element(tag, text, cls) {
    const e = document.createElement(tag);
    e.textContent = text || "";
    if (cls) e.className = cls;
    return e;
  }
  function choose(key) {
    chosen = key;
    savePrefs({ model: key });
    drawModels();
    render();
  }
  function drawModels() {
    if (!items.some((m) => m.id === chosen))
      chosen =
        items.find((x) => x.kind === "Q4_K_M" && x.online)?.id || "default";
    picker.replaceChildren();
    $("#installed").replaceChildren();
    $("#modelCount").textContent = items.length + " model";
    for (const m of items) {
      const selected = m.id === chosen;
      const option = new Option(
        label(m) + (m.online ? "" : " · Ngoại tuyến"),
        m.id,
        selected,
        selected,
      );
      option.dataset.arch = m.arch;
      option.disabled = !m.online;
      picker.add(option);
      const block = element(
        "div",
        "",
        selected ? "modelItem chosen" : "modelItem",
      );
      const row = element("div", "", "row"),
        mark = element("span", "", "mark"),
        info = element("div");
      mark.innerHTML = icon("layers");
      info.append(
        element("strong", label(m)),
        element(
          "small",
          m.location +
            " · " +
            m.size +
            " GiB · RAM trọng số ≈ " +
            m.ram +
            " GiB",
        ),
      );
      row.append(mark, info);
      block.append(row);
      const controls = element("div", "", "buttons");
      const use = element(
        "button",
        !m.online
          ? "Kiểm tra ổ đĩa hoặc file"
          : selected
            ? "✓ Đang chọn"
            : "Chọn model",
        selected ? "on" : "",
      );
      use.disabled = !m.online || selected;
      use.onclick = () => {
        choose(m.id);
        notify("Đã chọn " + label(m));
      };
      controls.append(use);
      if (m.id !== "default") {
        const remove = element(
          "button",
          m.owned ? "Chuyển vào Thùng rác" : "Gỡ liên kết",
          "remove",
        );
        remove.disabled = m.owned && !m.online;
        remove.onclick = async () => {
          if (
            !confirm(
              m.owned
                ? "Chuyển file " +
                    m.name +
                    " trên " +
                    m.location +
                    " vào Thùng rác?"
                : "Gỡ " + m.name + " khỏi Studio? File gốc vẫn còn trên ổ đĩa.",
            )
          )
            return;
          try {
            await post("/models/remove/" + m.id);
            if (selected) choose("default");
            await sync();
            message("Đã gỡ model.");
          } catch (e) {
            message(e.message, true);
          }
        };
        controls.append(remove);
      }
      block.append(controls);
      $("#installed").append(block);
    }
    picker.value = chosen;
    window.dispatchEvent(new Event("modelchange"));
    const m = items.find((x) => x.id === chosen);
    $("#modelInfo").textContent = m?.online
      ? m.arch + " · " + m.location
      : "Kiểm tra ổ đĩa hoặc đổi model";
  }
  picker.onchange = () => choose(picker.value);
  function showDrives(drives) {
    const prev = drive.value;
    drive.replaceChildren();
    $("#disks").replaceChildren();
    for (const d of drives) {
      drive.add(new Option(d.label + " · Còn " + d.free + " GiB", d.id));
      const row = element("div", "", "row");
      row.append(
        element("strong", d.label),
        element("span", "Còn " + d.free + " GiB"),
      );
      $("#disks").append(row);
    }
    if (drives.some((d) => d.id === prev)) drive.value = prev;
    else if (prev && prev !== "mac") {
      drive.selectedIndex = -1;
      message("Ổ đĩa đã ngắt. Hãy chọn lại nơi lưu.", true);
    }
  }
  async function post(url, body, type = "application/json") {
    const r = await fetch(url, {
      method: "POST",
      body,
      headers: { "Content-Type": type },
    });
    if (!r.ok) throw Error((await r.text()).slice(0, 200));
    return r.json();
  }
  function progress(t) {
    const running = !!t || uploading;
    add.disabled = running;
    $("#transfer").hidden = !running;
    all("#models input,#models select,[data-source]").forEach(
      (e) => (e.disabled = running),
    );
    const bar = $("#transfer progress");
    if (t?.total) {
      bar.value = (t.done / t.total) * 100;
      $("#transfer span").textContent =
        t.done === t.total
          ? "Đang xác minh file…"
          : t.name + " · " + bar.value.toFixed(1) + "%";
    } else {
      bar.removeAttribute("value");
      $("#transfer span").textContent = "Đang kiểm tra…";
    }
    if (transferSeen && !t && !uploading && !$("#modelMessage").textContent)
      message("Đã kết thúc nhập. Kiểm tra danh sách model.");
    transferSeen = !!t;
  }
  async function sync() {
    if (busy) return;
    busy = true;
    try {
      const r = await fetch("/models", { cache: "no-store" });
      if (!r.ok) throw Error();
      const d = await r.json(),
        signature = JSON.stringify(d.items);
      if (signature !== previous) {
        items = d.items;
        if (!chosen) chosen = (await preferences).model || d.preferred;
        drawModels();
        previous = signature;
        render();
      }
      const ds = JSON.stringify(d.drives);
      if (drive.dataset.last !== ds) {
        showDrives(d.drives);
        drive.dataset.last = ds;
      }
      progress(d.transfer);
    } catch {
      message("Không đọc được danh sách model. Thử làm mới.", true);
    } finally {
      busy = false;
    }
  }
  $("#rescan").onclick = async () => {
    await post("/models/rescan");
    previous = "";
    sync();
  };
  $("#abortImport").onclick = async () => {
    try {
      await post("/models/abort");
      message("Đang hủy…");
    } catch (e) {
      message(e.message, true);
    }
  };
  add.onclick = async () => {
    if (uploading) return;
    let body,
      type = "application/json";
    const params = new URLSearchParams({ source, drive: drive.value });
    if (source === "file") {
      const f = $("#gguf").files[0];
      if (!f || !/[.](gguf|safetensors)$/i.test(f.name))
        return message("Chọn GGUF hoặc SafeTensors.", true);
      params.set("name", f.name);
      body = f;
      type = "application/octet-stream";
    } else if (source === "link") {
      const path = $("#localPath").value.trim();
      if (!path) return message("Dán đường dẫn file trước khi liên kết.", true);
      body = JSON.stringify({ path });
    } else {
      const url =
        preset.value === "custom"
          ? $("#hfUrl").value.trim()
          : "https://huggingface.co/chatrlabs/Qwen-Image-2.1-Uncensored-Omni-Quantized/resolve/main/omni_v0.2/qwen-image-2.1-omni-v0.2-" +
            preset.value +
            ".gguf";
      body = JSON.stringify({ url });
    }
    if (source !== "link" && !drive.value)
      return message("Chọn ổ đĩa để lưu.", true);
    uploading = true;
    message("");
    progress(null);
    try {
      const data = await post("/models/add?" + params, body, type);
      message(
        data.existing
          ? "Model này đã có trong danh sách."
          : "Đã thêm model. Bấm Chọn model để sử dụng.",
      );
      $("#gguf").value = "";
      $("#localPath").value = "";
    } catch (e) {
      message(e.message, true);
    } finally {
      uploading = false;
      progress(null);
      await sync();
    }
  };
  all("[data-view=models]").forEach((e) => e.addEventListener("click", sync));
  function route() {
    const tab = location.hash.slice(1);
    if (["create", "models", "library", "queue", "performance"].includes(tab))
      view(tab);
  }
  window.addEventListener("hashchange", route);
  route();
  sync();
  setInterval(() => {
    if (
      !$("#models").hidden ||
      uploading ||
      transferSeen ||
      chosen !== "default"
    )
      sync();
  }, 2500);
})();
