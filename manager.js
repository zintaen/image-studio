(() => {
  const tt = window.t;
  const picker = $("#pickModel"),
    drive = $("#drive"),
    preset = $("#preset"),
    add = $("#addModel");
  let source = "hf",
    items = [],
    components = [],
    places = [],
    busy = false,
    uploading = false,
    previous = "",
    transferSeen = false,
    chosen = "",
    manifestReady = false,
    requestedDrive = "mac",
    upscaleModel = null,
    reload = false;
  const component = (id) => components.find((c) => c.id === id);
  const isSD = (m) => m && ["SDXL", "SD 1.5"].includes(m.arch);
  const prettySize = (n) =>
    n >= 2 ** 30
      ? (n / 2 ** 30).toFixed(2) + " GiB"
      : (n / 2 ** 20).toFixed(1) + " MiB";
  const label = (m) =>
    (m.name.startsWith("qwen-image-2.1-omni-") ? "Omni v0.2" : m.name) +
    " · " +
    m.kind;
  function element(tag, text = "", cls = "") {
    const node = document.createElement(tag);
    node.textContent = typeof text === "string" ? tt(text) : text;
    if (cls) node.className = cls;
    return node;
  }
  function button(text, fn, cls = "") {
    const b = element("button", text, cls);
    b.type = "button";
    b.onclick = fn;
    return b;
  }
  function selectField(parent, title, options, value) {
    const wrap = element("label", title),
      select = element("select");
    for (const [id, label, disabled] of options) {
      const o = new Option(tt(label), id, id === value, id === value);
      o.disabled = !!disabled;
      select.add(o);
    }
    wrap.append(select);
    parent.append(wrap);
    return select;
  }
  function message(text, error = false) {
    const node = $("#modelMessage");
    node.textContent = tt(text);
    node.classList.toggle("error", error);
    if (
      text &&
      (!node.getClientRects().length ||
        node.getBoundingClientRect().top > innerHeight - 32 ||
        node.getBoundingClientRect().bottom < 0)
    )
      notify(text);
  }
  function status(m, encoder, fastMode, style) {
    const sd = isSD(m);
    const installed = (id) =>
      manifestReady
        ? !!component(id)?.online
        : id === "vae" ||
          (id === "turbo"
            ? typeof turbo !== "undefined" && turbo
            : Array.from($("#encoder").options).some(
                (x) => x.value === id && !x.disabled,
              ));
    const fast = !!sd || installed("turbo");
    let reason = "";
    if (!m)
      reason = previous
        ? "Model chưa được cài. Mở Model để thêm."
        : "Đang kiểm tra model…";
    else if (!m.online)
      reason = m.invalid
        ? "Sai SHA-256. Kiểm tra lại model."
        : "Model ngoại tuyến. Kết nối SSD hoặc chọn model khác.";
    else if (!sd && !installed(encoder))
      reason =
        "Thiếu encoder " +
        (encoder || "Qwen") +
        ". Mở Model để cài hoặc đổi bộ mã hóa.";
    else if (!sd && !installed("vae"))
      reason = "Thiếu VAE Qwen 2.1. Mở Model để cài.";
    else if (fastMode && !fast)
      reason = "Thiếu LoRA Turbo. Chọn Chất lượng hoặc cài LoRA trong Model.";
    else if (style && !installed(style))
      reason = "LoRA không có sẵn. Kiểm tra cấu hình của model.";
    return { ready: !reason, reason, fast };
  }
  window.studioProfile = () => {
    const m = items.find((x) => x.id === picker.value);
    return m?.profileSaved ? m.profile : null;
  };
  window.studioCheck = (j) => {
    const m = items.find((x) => x.id === (j ? j.model : picker.value));
    const encoder = j ? j.encoder : $("#encoder").value;
    const fast = j ? j.steps === 8 : form.elements.mode.value === "fast";
    return status(m, encoder, fast, j ? j.styleLora : m?.profile?.lora);
  };
  function configure(m) {
    if (!m?.profile) return;
    const profile = m.profile;
    const enc = $("#encoder");
    if (
      !isSD(m) &&
      component(profile.encoder)?.online &&
      (m.profileSaved || !component(enc.value)?.online)
    ) {
      enc.value = profile.encoder;
      for (const option of enc.options)
        option.defaultSelected = option.value === profile.encoder;
    }
    for (const key of ["mode", "ratio"]) {
      let value = profile[key];
      if (key === "mode" && value === "fast" && !window.studioCheck().fast)
        value = "quality";
      for (const input of form.querySelectorAll('input[name="' + key + '"]')) {
        input.defaultChecked = input.checked = input.value === value;
      }
    }
  }
  function choose(key) {
    chosen = key;
    savePrefs({ model: key }).catch(() =>
      notify("Chưa lưu được model mặc định."),
    );
    drawModels(true);
    render();
  }
  const assets = element("div", "", "assetList"),
    partialList = element("div", "", "assetList"),
    setupCard = element("div", "", "setupCard");
  setupCard.hidden = true;
  const heroCard = element("section", "", "mbHero");
  const heroText = element("div", "", "mbHeroText");
  const heroEyebrow = element("p", "", "mbEyebrow");
  heroEyebrow.textContent = tt("Hệ thống sẵn sàng");
  const heroTitle = element("h2", "Bạn cần tạo ảnh, hay thêm thành phần?");
  heroTitle.className = "mbHeroTitle";
  const heroDesc = element(
    "p",
    "Mọi thứ chạy 100% trên máy này. Chọn mục tiêu, Studio gợi ý đúng gói cần tải.",
    "mbMuted",
  );
  heroText.append(heroEyebrow, heroTitle, heroDesc);
  const heroActions = element("div", "", "mbHeroActions");
  const goCreate = button(tt("Tạo ảnh ngay"), () => view("create"), "primary");
  const goAdd = button(tt("Thêm thành phần"), () => {
    $(".importCard").scrollIntoView({ block: "center" });
    role.focus({ preventScroll: true });
  });
  heroActions.append(goCreate, goAdd);
  heroCard.append(heroText, heroActions);
  $(".managerGrid").before(setupCard);
  setupCard.before(heroCard);
  $(".diskCard").before(assets);
  $(".diskCard").after(partialList);
  $(".cost").textContent =
    "Dung lượng trọng số gồm các thành phần trong cấu hình đã lưu. RAM thực tế còn phụ thuộc vào độ phân giải, bộ nhớ đệm và macOS.";
  const roleField = element("div", "", "roleField");
  $(".sources").before(roleField);
  const role = selectField(
    roleField,
    "Loại file",
    [
      ["model", "Model tạo ảnh · GGUF / SafeTensors"],
      ["style", "LoRA phong cách · SafeTensors"],
      ["INT8", "Text Encoder · INT8"],
      ["BF16", "Text Encoder · BF16"],
      ["vae", "VAE · Qwen 2.1"],
      ["turbo", "LoRA · Omni Turbo 8 bước"],
    ],
    "model",
  );
  role.id = "assetRole";
  const fixedHint = element("small");
  $("#hfSource").append(fixedHint);
  function changeSource(v) {
    source = v;
    all("[data-source]").forEach((b) => {
      b.classList.toggle("on", b.dataset.source === v);
      b.setAttribute("aria-pressed", b.dataset.source === v);
    });
    for (const tab of ["hf", "link", "file"])
      $("#" + tab + "Source").hidden = tab !== v;
    $("#destination").hidden = v === "link";
    const fixed = component(role.value);
    preset.hidden = $('label[for="preset"]').hidden = role.value !== "model";
    const custom =
      role.value === "style" || (!fixed && preset.value === "custom");
    $("#hfUrl").hidden = !custom;
    $("#hfHint").hidden = !!fixed;
    fixedHint.hidden = !fixed;
    fixedHint.textContent = fixed
      ? fixed.name +
        " · " +
        prettySize(fixed.bytes) +
        tt(" · Xác minh SHA-256 trước khi cài.")
      : "";
    $("#hfHint").textContent = custom
      ? tt("Dán liên kết công khai đến từng file trên huggingface.co.")
      : preset.value === "Q4_K_M"
        ? tt("Bản nhẹ cho máy ít dung lượng.")
        : tt("Giữ độ chính xác cao hơn Q4, cần nhiều bộ nhớ hơn.");
    $("#gguf").accept =
      role.value === "model" ? ".gguf,.safetensors" : ".safetensors";
    add.textContent = {
      hf: tt("Kiểm tra và tải"),
      link: tt("Kiểm tra và liên kết"),
      file: tt("Kiểm tra và nhập"),
    }[v];
    message("");
  }
  all("[data-source]").forEach(
    (b) => (b.onclick = () => changeSource(b.dataset.source)),
  );
  preset.onchange = role.onchange = () => changeSource(source);
  changeSource(source);
  function showDrives(drives) {
    drive.replaceChildren();
    $("#disks").replaceChildren();
    for (const d of drives) {
      drive.add(new Option(d.label + tt(" · Còn ") + d.free + tt(" GiB"), d.id));
      const row = element("div", "", "row");
      row.append(
        element("strong", d.label),
        element("span", "Còn " + d.free + " GiB"),
      );
      $("#disks").append(row);
    }
    if (drives.some((d) => d.id === requestedDrive))
      drive.value = requestedDrive;
    else {
      requestedDrive = "";
      drive.prepend(new Option(tt("Chọn lại ổ đĩa…"), "", true, true));
      drive.options[0].disabled = true;
      drive.value = "";
      message("Ổ đĩa đã ngắt. Hãy chọn lại nơi lưu.", true);
    }
  }
  drive.onchange = () => {
    requestedDrive = drive.value;
    message("");
  };
  async function post(url, body, type = "application/json") {
    const r = await fetch(url, {
      method: "POST",
      body,
      headers: { "Content-Type": type },
    });
    if (!r.ok) throw Error(window.tDeep((await r.text()).slice(0, 200)));
    return r.json();
  }
  async function task(fn) {
    if (uploading || transferSeen) return;
    uploading = true;
    message("");
    progress(null);
    try {
      await fn();
    } catch (e) {
      message(e.message, true);
    } finally {
      uploading = false;
      progress(null);
      await sync();
    }
  }
  function perform(action, data) {
    return task(async () => {
      const resp = await post("/models/" + action, JSON.stringify(data));
      if (action === "profile" && data.id === chosen)
        configure({
          profile: data,
          profileSaved: true,
          arch: items.find((m) => m.id === chosen)?.arch,
        });
      previous = "";
      message(resp.message);
    });
  }
  function storageTools(entry, container, removable = false) {
    const tools = element("details", "", "assetTools");
    tools.append(element("summary", "Vị trí và kiểm tra"));
    if (entry.sha) {
      const hash = element("small", "SHA-256 · " + entry.sha);
      hash.className = "digest";
      tools.append(hash);
    }
    const controls = element("div", "", "buttons");
    controls.append(
      button("Xác minh SHA-256", () => perform("verify", { id: entry.id })),
    );
    if (removable) {
      controls.append(
        button(
          entry.owned ? "Chuyển vào Thùng rác" : "Gỡ liên kết",
          () => {
            const prompt = entry.owned
              ? tt("Chuyển ") +
                entry.name +
                tt(" trên ") +
                entry.location +
                tt(" vào Thùng rác?")
              : tt("Gỡ liên kết ") + entry.name + tt(" và giữ file gốc?");
            if (
              confirm(
                prompt +
                  tt(" Các cấu hình phụ thuộc vào file có thể ngừng hoạt động."),
              )
            )
              perform("detach", { id: entry.id });
          },
          "remove",
        ),
      );
    }
    tools.append(controls);
    const options = places.filter((d) => d.id !== entry.drive);
    if (entry.online && (entry.movable || entry.owned) && options.length) {
      const wrap = element("div", "", "relocate");
      const target = selectField(
        wrap,
        "Chuyển sang",
        options.map((d) => [d.id, d.label]),
        options[0].id,
      );
      wrap.append(
        button("Chuyển file", () => {
          if (
            confirm(
              tt("Chuyển ") +
                entry.name +
                tt(" từ ") +
                entry.location +
                tt(" sang ") +
                target.selectedOptions[0].text +
                tt("? Bản gốc sẽ được xóa sau khi xác minh bản sao."),
            )
          )
            perform("move", { id: entry.id, drive: target.value });
        }),
      );
      tools.append(wrap);
    } else if (entry.online && (entry.movable || entry.owned))
      tools.append(
        element("small", "Cắm SSD ngoài có quyền ghi để chuyển file."),
      );
    else if (entry.online)
      tools.append(
        element(
          "small",
          "Đây là file liên kết bên ngoài. Studio giữ nguyên vị trí gốc.",
        ),
      );
    container.append(tools);
  }
  function profilePanel(m, block) {
    const p = m.profile;
    if (!p) return;
    const details = element("details", "", "assetTools");
    details.append(element("summary", "Cấu hình mặc định"));
    const fields = element("div", "", "profileFields");
    const modes = selectField(
      fields,
      "Chế độ",
      [
        [
          "fast",
          tt("Nhanh · ") + (isSD(m) ? 20 : 8) + tt(" bước"),
          !isSD(m) && !component("turbo")?.online,
        ],
        ["quality", tt("Chất lượng · 35 bước")],
      ],
      p.mode,
    );
    const ratio = selectField(
      fields,
      "Tỉ lệ",
      ["1:1", "4:5", "5:4", "9:16", "16:9"].map((x) => [x, x]),
      p.ratio,
    );
    const encoder = isSD(m)
      ? null
      : selectField(
          fields,
          "Bộ mã hóa",
          ["INT8", "BF16"].map((x) => [
            x,
            x + (component(x)?.online ? "" : tt(" · Chưa cài")),
            !component(x)?.online,
          ]),
          p.encoder,
        );
    const style = selectField(
      fields,
      "LoRA phong cách",
      [
        ["", "Không dùng"],
        ...components
          .filter((c) => c.custom && c.arch === m.arch)
          .map((c) => [c.id, c.name, !c.online]),
      ],
      p.lora,
    );
    const intensity = element("label", "Cường độ LoRA");
    const amount = element("input");
    amount.type = "range";
    amount.min = 0;
    amount.max = 1.5;
    amount.step = 0.05;
    amount.value = p.strength;
    const value = element("output", amount.value);
    amount.oninput = () => (value.textContent = amount.value);
    intensity.append(value, amount);
    style.onchange = () => (intensity.hidden = !style.value);
    style.onchange();
    fields.append(intensity);
    const save = button("Lưu cấu hình", () =>
      perform("profile", {
        id: m.id,
        mode: modes.value,
        ratio: ratio.value,
        encoder: encoder?.value || "Built-in",
        lora: style.value,
        strength: Number(amount.value),
      }),
    );
    details.append(fields, save);
    block.append(details);
  }
  function benchmark(m) {
    const p = m.profile;
    if (!p) return;
    const state = status(m, p.encoder, p.mode === "fast", p.lora);
    if (!state.ready) return message(state.reason, true);
    if (
      !confirm(
        tt("Đo một lượt tạo ảnh với ") +
          label(m) +
          " · " +
          p.encoder +
          " · " +
          (p.mode === "fast" ? tt("Nhanh") : tt("Chất lượng")) +
          tt("? Studio dùng tỉ lệ 1:1, seed 42 và lưu ảnh vào thư viện."),
      )
    )
      return;
    return task(async () => {
      const data = new URLSearchParams({
        model: m.id,
        encoder: p.encoder,
        mode: p.mode,
        ratio: "1:1",
        seed: "42",
        benchmark: "1",
        prompt:
          "A small ceramic blue teapot beside a yellow lemon on a wooden table, morning sunlight, still life photography",
      });
      await post("/job", data, "application/x-www-form-urlencoded");
      await refresh();
      view("queue");
      notify(tt("Đang đo. Xem kết quả trong Hàng đợi khi hoàn tất."));
    });
  }
  function drawModels(apply = false) {
    if (!items.some((m) => m.id === chosen))
      chosen =
        items.find((m) => m.kind === "Q4_K_M" && m.online)?.id ||
        items.find((m) => m.online)?.id ||
        "default";
    picker.replaceChildren();
    $("#installed").replaceChildren();
    $("#modelCount").textContent = items.length + " " + tt("model");
    if (!items.length)
      $("#installed").textContent = tt(
        "Chưa có model. Thêm file hoặc liên kết SSD để bắt đầu.",
      );
    for (const m of items) {
      const selected = m.id === chosen;
      const option = new Option(
        tt(label(m)) + (m.online ? "" : tt(" · Ngoại tuyến")),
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
            " GiB" +
            tt(" · Trọng số ≈ ") +
            m.ram +
            " GiB",
        ),
      );
      row.append(mark, info);
      block.append(row);
      const p = m.profile;
      if (p) {
        const result = status(m, p.encoder, p.mode === "fast", p.lora);
        const note = element(
          "small",
          result.ready
            ? tt("Sẵn sàng") +
                " · " +
                p.encoder +
                " · " +
                (p.mode === "fast" ? tt("Nhanh") : tt("Chất lượng")) +
                " · " +
                p.ratio +
                (p.lora ? " · " + component(p.lora)?.name : "")
            : result.reason,
          result.ready ? "ok" : "issue",
        );
        block.append(note);
      }
      const controls = element("div", "", "buttons");
      const use = button(
        !m.online ? "Ngoại tuyến" : selected ? "✓ Đang chọn" : "Chọn model",
        () => {
          choose(m.id);
          notify(tt("Đã chọn ") + label(m));
        },
        selected ? "on" : "",
      );
      use.disabled = !m.online || selected;
      controls.append(use);
      if (m.online && p)
        controls.append(button("Đo hiệu năng", () => benchmark(m)));
      if (m.id !== "default") {
        const remove = button(
          m.owned ? "Chuyển vào Thùng rác" : "Gỡ liên kết",
          () => {
            if (
              !confirm(
                m.owned
                  ? tt("Chuyển file ") +
                      m.name +
                      tt(" trên ") +
                      m.location +
                      tt(" vào Thùng rác?")
                  : tt("Gỡ ") +
                      m.name +
                      tt(" khỏi Studio? File gốc vẫn còn trên ổ đĩa."),
              )
            )
              return;
            task(async () => {
              await post("/models/remove/" + m.id);
              if (selected) choose("default");
              message("Đã gỡ model.");
            });
          },
          "remove",
        );
        remove.disabled = m.owned && !m.online;
        controls.append(remove);
      }
      block.append(controls);
      if (m.online) profilePanel(m, block);
      storageTools(m, block);
      $("#installed").append(block);
    }
    picker.value = chosen;
    const m = items.find((x) => x.id === chosen);
    if (apply) configure(m);
    $("#modelInfo").textContent = m?.online
      ? m.arch +
        " · " +
        m.location +
        (m.profile?.lora ? " · " + component(m.profile.lora)?.name : "")
      : tt("Kiểm tra ổ đĩa hoặc đổi model");
    window.dispatchEvent(new Event("modelchange"));
  }
  picker.onchange = () => choose(picker.value);
  const PURPOSE = {
    text_encoders: [
      "Bộ mã hóa văn bản",
      "Đọc mô tả và ảnh tham chiếu trước khi tạo ảnh. INT8 nhẹ hơn, BF16 đầy đủ hơn.",
    ],
    vae: [
      "Bộ giải mã ảnh (VAE)",
      "Chuyển kết quả trung gian thành ảnh hoàn chỉnh.",
    ],
    "loras-speed": [
      "LoRA tốc độ",
      "Cho chế độ Nhanh: ít bước lấy mẫu hơn, ảnh ra nhanh hơn.",
    ],
    "loras-style": [
      "LoRA phong cách",
      "Điều chỉnh phong cách ảnh. Chỉ dùng LoRA tương thích với model.",
    ],
  };
  const groupOf = (c) =>
    c.category === "loras"
      ? c.id === "turbo"
        ? "loras-speed"
        : "loras-style"
      : PURPOSE[c.category]
        ? c.category
        : "other";
  function componentCard(c) {
    const card = element("div", "", "assetItem");
    const row = element("div", "", "row"),
      info = element("div");
    info.append(
      element("strong", c.name),
      element(
        "small",
        [
          prettySize(c.bytes),
          c.custom
            ? c.arch
            : c.category === "text_encoders"
              ? "Encoder"
              : "Qwen 2.1",
          c.online ? c.location : tt(c.issue),
        ].join(" · "),
      ),
    );
    row.append(info);
    const state = element(
      "span",
      "",
      "assetState " +
        (!c.installed ? "off" : c.online ? (c.verified ? "ok" : "hint") : "bad"),
    );
    state.textContent = !c.installed
      ? tt("Chưa cài")
      : c.online
        ? c.verified
          ? tt("Đã xác minh")
          : tt("Có sẵn")
        : tt("Cần kiểm tra");
    row.append(state);
    if (!c.installed) {
      row.append(
        button("Cài", () => {
          role.value = c.id;
          changeSource("hf");
          $(".importCard").scrollIntoView({ block: "center" });
          add.focus({ preventScroll: true });
        }),
      );
    }
    card.append(row);
    if (c.installed) storageTools(c, card, true);
    return card;
  }
  function drawSetup() {
    const online = (id) => !!component(id)?.online;
    const sdReady = items.some((m) => m.online && isSD(m));
    const steps = [];
    if (!items.some((m) => m.online))
      steps.push({
        role: "model",
        preset: "Q4_K_M",
        name: "Model tạo ảnh · Q4_K_M",
        size: "≈ 4,5 GB",
        desc: "Bắt buộc. Trái tim của việc tạo ảnh.",
      });
    if (!sdReady && !online("INT8") && !online("BF16"))
      steps.push({
        role: "INT8",
        name: "Bộ mã hóa văn bản · INT8",
        size: "≈ 9,4 GB",
        desc: "Bắt buộc. Bản nhẹ, đủ dùng.",
      });
    if (!sdReady && !online("vae"))
      steps.push({
        role: "vae",
        name: "Bộ giải mã ảnh · VAE",
        size: "≈ 0,7 GB",
        desc: "Bắt buộc. Giải mã ảnh cuối cùng.",
      });
    if (!online("turbo"))
      steps.push({
        role: "turbo",
        name: "LoRA Turbo · 8 bước",
        size: "≈ 0,7 GB",
        desc: "Tùy chọn. Cần cho chế độ Nhanh.",
        optional: true,
      });
    setupCard.hidden = !steps.length;
    const requiredMissing = steps.some((s) => !s.optional);
    heroEyebrow.textContent = requiredMissing
      ? tt("Thiết lập lần đầu")
      : steps.length
        ? tt("Sẵn sàng · có thể thêm tốc độ")
        : tt("Hệ thống sẵn sàng");
    heroEyebrow.className =
      "mbEyebrow " + (requiredMissing ? "warn" : steps.length ? "hint" : "ok");
    if (!steps.length) return;
    setupCard.replaceChildren(
      element("h3", steps.every((s) => s.optional) ? "Gợi ý thêm" : "Thiết lập lần đầu"),
      element(
        "small",
        "Studio cần các thành phần sau để tạo ảnh. Tải một lần, dùng mãi trên máy này.",
      ),
    );
    for (const s of steps) {
      const row = element("div", "", "setupStep");
      row.append(
        element("strong", s.name),
        element("small", s.size + " · " + tt(s.desc)),
      );
      row.append(
        button(s.optional ? "Tải thêm" : "Tải", () => {
          role.value = s.role;
          if (s.preset) preset.value = s.preset;
          changeSource("hf");
          $(".importCard").scrollIntoView({ block: "center" });
          add.focus({ preventScroll: true });
        }),
      );
      setupCard.append(row);
    }
  }
  function drawAssets(partials) {
    const headRow = element("div", "", "assetHead");
    const missingRequired = components.filter(
      (c) => c.installed && !c.online && ["text_encoders", "vae"].includes(c.category),
    ).length;
    const health = element(
      "span",
      "",
      "assetState " + (missingRequired ? "bad" : "ok"),
    );
    health.textContent = missingRequired
      ? tt("Thiếu ") + missingRequired + " " + tt("mục bắt buộc")
      : tt("Đủ dùng");
    headRow.append(element("h3", "Thành phần đã cài"), health);
    assets.replaceChildren(
      headRow,
      element(
        "small",
        tt("Các thành phần trên trang này phục vụ tạo ảnh. AI phỏng vấn và viết mô tả dùng trợ lý trong Cài đặt."),
        "assetNote",
      ),
    );
    const buckets = {};
    for (const c of components) (buckets[groupOf(c)] ||= []).push(c);
    const order = ["text_encoders", "vae", "loras-speed", "loras-style", "other"];
    for (const key of order) {
      const list = buckets[key];
      if (!list?.length) continue;
      const [title, desc] = PURPOSE[key] || ["Thành phần khác", ""];
      const head = element("div", "", "assetGroup");
      head.append(element("h4", title), element("small", desc));
      assets.append(head);
      for (const c of list) assets.append(componentCard(c));
    }
    const upHead = element("div", "", "assetGroup");
    upHead.append(
      element("h4", "Phóng lớn ảnh"),
      element(
        "small",
        "Tuỳ chọn. Dùng cho nút Phóng AI trong trình chỉnh sửa. Tự động chuyển đổi sang SafeTensors sau khi tải.",
      ),
    );
    assets.append(upHead);
    const upCard = element("div", "", "assetItem"),
      upRow = element("div", "", "row"),
      upInfo = element("div");
    upInfo.append(element("strong", "4x-UltraSharp · ESRGAN"));
    const upSmall = element("small");
    upSmall.textContent = upscaleModel
      ? prettySize(66961958) + " · " + upscaleModel
      : "≈ 64 MB · " + tt("Chưa cài");
    upInfo.append(upSmall);
    upRow.append(upInfo);
    const upState = element(
      "span",
      "",
      "assetState " + (upscaleModel ? "ok" : "off"),
    );
    upState.textContent = upscaleModel ? tt("Có sẵn") : tt("Chưa cài");
    upRow.append(upState);
    if (!upscaleModel)
      upRow.append(
        button("Cài", () =>
          task(async () => {
            const data = await post("/upscale/model");
            message("Đã cài model phóng lớn.");
            previous = "";
          }),
        ),
      );
    upCard.append(upRow);
    assets.append(upCard);
    partialList.replaceChildren();
    partialList.hidden = !partials.length;
    if (partials.length) partialList.append(element("h3", "Tải dở"));
    for (const d of partials) {
      const row = element("div", "", "assetItem"),
        buttons = element("div", "", "buttons");
      row.append(
        element("strong", d.name),
        element(
          "small",
          d.location +
            " · " +
            prettySize(d.bytes) +
            (d.total ? " / " + prettySize(d.total) : ""),
        ),
      );
      if (d.url)
        buttons.append(
          button("Tải tiếp", () => {
            requestedDrive = d.drive;
            drive.value = d.drive;
            role.value = d.role;
            preset.value = "custom";
            $("#hfUrl").value = d.url;
            changeSource("hf");
            add.click();
          }),
        );
      buttons.append(
        button(
          "Dọn file tạm",
          () => {
            if (confirm(tt("Chuyển file tải dở ") + d.name + tt(" vào Thùng rác?")))
              perform("discard", { id: d.id });
          },
          "remove",
        ),
      );
      row.append(buttons);
      partialList.append(row);
    }
  }
  function progress(t) {
    const running = !!t || uploading;
    add.disabled = running;
    $("#transfer").hidden = !running;
    all(".importCard input,.importCard select,[data-source],#rescan").forEach(
      (e) => (e.disabled = running),
    );
    const bar = $("#transfer progress");
    if (t?.total) {
      bar.value = (100 * t.done) / t.total;
      $("#transfer span").textContent =
        t.done === t.total
          ? "Đang xác minh file…"
          : t.name + " · " + bar.value.toFixed(1) + "%";
    } else {
      bar.removeAttribute("value");
      $("#transfer span").textContent = tt("Đang kiểm tra…");
    }
    transferSeen = !!t;
  }
  async function sync() {
    if (busy) {
      reload = true;
      return;
    }
    busy = true;
    try {
      const r = await fetch("/models", { cache: "no-store" });
      if (!r.ok) throw Error();
      const d = await r.json(),
        parts = d.components || [],
        partials = d.partials || [];
      const signature = JSON.stringify([
        d.items,
        parts,
        partials,
        d.drives.map((x) => x.id),
        d.upscale || null,
      ]);
      places = d.drives;
      const ds = JSON.stringify(d.drives);
      if (drive.dataset.last !== ds) {
        showDrives(d.drives);
        drive.dataset.last = ds;
      }
      if (signature !== previous) {
        items = d.items;
        components = parts;
        upscaleModel = d.upscale || null;
        manifestReady = Array.isArray(d.components);
        const first = !chosen;
        if (first) chosen = (await preferences).model || d.preferred;
        previous = signature;
        drawModels(first && !!items.find((x) => x.id === chosen)?.profileSaved);
        drawAssets(partials);
        drawSetup();
        changeSourceWithoutReset();
        render();
      }
      progress(d.transfer);
    } catch (e) {
      message("Không đọc được danh sách model. Thử làm mới.", true);
    } finally {
      busy = false;
      if (reload) {
        reload = false;
        sync();
      }
    }
  }
  function changeSourceWithoutReset() {
    if (component(role.value))
      fixedHint.textContent =
        component(role.value).name +
        " · " +
        prettySize(component(role.value).bytes) +
        tt(" · Xác minh SHA-256 trước khi cài.");
  }
  $("#rescan").onclick = () =>
    task(async () => {
      await post("/models/rescan");
      previous = "";
      message("Đã cập nhật danh sách model và ổ đĩa.");
    });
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
      type = "application/json",
      probe;
    const params = new URLSearchParams({
      source,
      drive: drive.value,
      role: role.value,
    });
    if (source === "file") {
      const f = $("#gguf").files[0];
      if (!f || !/[.](gguf|safetensors)$/i.test(f.name))
        return message("Chọn GGUF hoặc SafeTensors.", true);
      params.set("name", f.name);
      body = f;
      type = "application/octet-stream";
      probe = JSON.stringify({ name: f.name, size: f.size });
    } else if (source === "link") {
      const path = $("#localPath").value.trim();
      if (!path) return message("Dán đường dẫn file trước khi liên kết.", true);
      probe = body = JSON.stringify({ path });
    } else {
      const url =
        role.value !== "model" || preset.value === "custom"
          ? $("#hfUrl").value.trim()
          : "https://huggingface.co/chatrlabs/Qwen-Image-2.1-Uncensored-Omni-Quantized/resolve/main/omni_v0.2/qwen-image-2.1-omni-v0.2-" +
            preset.value +
            ".gguf";
      probe = body = JSON.stringify({ url });
    }
    if (source !== "link" && !drive.value)
      return message("Chọn ổ đĩa để lưu.", true);
    await task(async () => {
      const meta = await post("/models/preflight?" + params, probe);
      if (meta.existing)
        return message("Đã có file trùng SHA-256. Không tạo bản sao.");
      const target =
        source === "link" ? tt("Giữ tại chỗ") : drive.selectedOptions[0]?.text;
      if (
        !confirm(
          [
            meta.name,
            meta.arch + " · " + prettySize(meta.size),
            target,
            meta.offset
              ? tt("Đã có ") + prettySize(meta.offset) + tt(". Tiếp tục tải?")
              : tt("Tiếp tục thêm vào Studio?"),
          ].join("\n"),
        )
      )
        return;
      const data = await post("/models/add?" + params, body, type);
      message(
        data.existing
          ? "Đã có file trùng SHA-256. Không tạo bản sao."
          : "Đã thêm vào Studio.",
      );
      $("#gguf").value = "";
      $("#localPath").value = "";
    });
  };
  all("[data-view=models]").forEach((e) => e.addEventListener("click", sync));
  function route() {
    const tab = location.hash.slice(1);
    if (["create", "models", "library", "queue"].includes(tab))
      view(tab);
  }
  window.addEventListener("hashchange", route);
  route();
  sync();
  setInterval(() => {
    if (
      !document.hidden &&
      (!$("#models").hidden ||
        uploading ||
        transferSeen ||
        !$("#create").hidden)
    )
      sync();
  }, 3000);
})();
