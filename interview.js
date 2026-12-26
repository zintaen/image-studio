/* Guided prompt interview: a deterministic state machine builds an English
   prompt the user can edit before sending. AI polish reuses /notebook. */
(() => {
  const t = window.t,
    tDeep = window.tDeep;
  const STEPS = [
    {
      key: "subject",
      ask: ["Bạn muốn tạo hình ảnh gì?", "What do you want to create?"],
      hint: ["Mô tả chủ thể, ví dụ «một chú mèo», «ly cà phê»", "Describe the subject, e.g. a cat, a coffee cup"],
      kind: "text",
      chips: [
        ["Chân dung một người", "portrait of a person"],
        ["Phong cảnh", "landscape"],
        ["Đồ vật / sản phẩm", "product still life"],
        ["Thú cưng", "pet"],
        ["Đồ ăn", "food photography"],
        ["Kiến trúc", "architecture"],
        ["Trừu tượng", "abstract art"],
      ],
    },
    {
      key: "expression",
      when: (a) => /portrait|person|people|face|người|chân dung/i.test(a.subject || ""),
      ask: ["Biểu cảm hoặc tạo dáng?", "Expression or pose?"],
      kind: "choice",
      options: [
        ["Tự tin", "confident"],
        ["Cười tự nhiên", "natural smile"],
        ["Trầm tư", "thoughtful"],
        ["Kịch tính", "dramatic"],
        ["Tự nhiên, không tạo dáng", "candid, unposed"],
      ],
    },
    {
      key: "activity",
      when: (a) => /\bpet\b|dog|cat|puppy|kitten|thú/i.test(a.subject || ""),
      ask: ["Thú cưng đang làm gì?", "What is the pet doing?"],
      kind: "choice",
      options: [
        ["Đang chơi", "playing happily"],
        ["Đang nghỉ", "resting"],
        ["Ngồi nhìn ống kính", "sitting and looking at the camera"],
        ["Đang chạy", "running"],
      ],
    },
    {
      key: "shot",
      when: (a) => /product|still life|food|object|đồ vật|đồ ăn|sản phẩm/i.test(a.subject || ""),
      ask: ["Góc chụp hoặc bố cục?", "Shot or composition?"],
      kind: "choice",
      options: [
        ["Cận cảnh", "close-up macro"],
        ["Đời thường", "lifestyle in use"],
        ["Tối giản studio", "minimal studio"],
      ],
    },
    {
      key: "style",
      ask: ["Phong cách bạn thích?", "Which style do you prefer?"],
      kind: "choice",
      options: [
        ["Điện ảnh", "cinematic"],
        ["Ảnh chụp thật", "photorealistic"],
        ["Anime", "anime style"],
        ["Màu nước", "watercolor painting"],
        ["3D render", "3d render"],
        ["Tối giản", "minimalist"],
        ["Cổ điển / vintage", "vintage film"],
        ["Cyberpunk", "cyberpunk"],
      ],
    },
    {
      key: "setting",
      ask: ["Bối cảnh ở đâu?", "Where is it set?"],
      kind: "choice",
      options: [
        ["Trong nhà ấm cúng", "cozy indoor"],
        ["Thiên nhiên ngoài trời", "outdoor nature"],
        ["Phố thị", "city street"],
        ["Studio", "studio backdrop"],
        ["Biển", "seaside"],
        ["Rừng", "forest"],
        ["Vũ trụ", "outer space"],
        ["Dưới nước", "underwater"],
      ],
    },
    {
      key: "light",
      ask: ["Ánh sáng thế nào?", "What lighting?"],
      kind: "choice",
      options: [
        ["Hoàng hôn", "golden hour"],
        ["Studio mềm", "soft studio lighting"],
        ["Kịch tính", "dramatic lighting"],
        ["Neon ban đêm", "neon night"],
        ["Ánh sáng tự nhiên", "natural daylight"],
        ["Ánh trăng", "moonlight"],
      ],
    },
    {
      key: "mood",
      ask: ["Tâm trạng của bức ảnh?", "What mood?"],
      kind: "choice",
      options: [
        ["Yên bình", "serene"],
        ["Kịch tính", "dramatic"],
        ["Vui tươi", "playful"],
        [" Bí ẩn", "mysterious"],
        ["Hoành tráng", "epic"],
        ["Ấm áp", "cozy"],
      ],
    },
    {
      key: "ratio",
      ask: ["Tỉ lệ ảnh?", "Which aspect ratio?"],
      kind: "ratio",
      options: [],
    },
    {
      key: "avoid",
      ask: ["Có gì muốn tránh không? (tuỳ chọn)", "Anything to avoid? (optional)"],
      kind: "text",
      optional: true,
      placeholder: ["Ví dụ: chữ, watermark, viền…", "e.g. text, watermark, border…"],
    },
  ];

  const panel = document.getElementById("interviewPanel");
  const manual = document.querySelector(".tb-manual");
  const pathBtns = [...document.querySelectorAll(".tb-path-btn")];
  const answers = {};
  let current = "subject",
    draft = "",
    polishing = false;
  const flow = () => STEPS.filter((s) => !s.when || s.when(answers));

  function setPath(mode, restart = false) {
    const interview = mode === "interview";
    pathBtns.forEach((b) => {
      const on = b.dataset.path === mode;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    panel.hidden = !interview;
    manual.hidden = interview;
    try {
      localStorage.setItem("studio.path", mode);
    } catch {}
    if (interview && (restart || !panel.childNodes.length)) {
      for (const k of Object.keys(answers)) delete answers[k];
      current = "subject";
      draft = "";
      render();
    }
  }
  window.studioInterviewPath = setPath;
  for (const b of pathBtns) b.onclick = () => setPath(b.dataset.path, true);
  const savedPath = (() => {
    try {
      return localStorage.getItem("studio.path");
    } catch {
      return null;
    }
  })();
  if (savedPath === "interview") setPath("interview");
  function syncPrompt() {
    if (!Object.keys(answers).length) return;
    const value = buildPrompt();
    if (promptBox.value !== value) {
      promptBox.value = value;
      promptBox.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  function L(pair) {
    return window.studioLang() === "en" ? pair[1] : pair[0];
  }
  function el(tag, text, cls = "") {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }

  function buildPrompt() {
    const parts = [];
    if (answers.subject) parts.push(answers.subject);
    if (answers.expression) parts.push(answers.expression + " expression");
    if (answers.activity) parts.push(answers.activity);
    if (answers.shot) parts.push(answers.shot + " shot");
    if (answers.style) parts.push(answers.style);
    if (answers.setting) parts.push(answers.setting + " scene");
    if (answers.light) parts.push(answers.light + " lighting");
    if (answers.mood) parts.push(answers.mood + " mood");
    parts.push("highly detailed");
    return parts.join(", ");
  }

  function render() {
    const steps = flow();
    let pos = steps.findIndex((s) => s.key === current);
    if (pos < 0) {
      const order = STEPS.findIndex((s) => s.key === current);
      const following = steps.find((s) => STEPS.indexOf(s) > order);
      pos = following ? steps.indexOf(following) : steps.length - 1;
      current = steps[pos].key;
    }
    const step = steps[pos];
    syncPrompt();
    panel.replaceChildren();
    const head = el("div", null, "sheetHeading");
    head.append(
      el("h2", t("Phỏng vấn") + " · " + (pos + 1) + "/" + steps.length),
      (() => {
        const b = el("button", "×");
        b.type = "button";
        b.setAttribute("aria-label", t("Đóng"));
        b.onclick = () => setPath("manual");
        return b;
      })(),
    );
    const progress = el("div", null, "interviewProgress");
    progress.style.width = ((pos + 1) / steps.length) * 100 + "%";
    const body = el("div", null, "interviewBody");
    body.append(el("p", L(step.ask), "interviewAsk"));
    if (step.hint) body.append(el("small", L(step.hint)));

    if (step.kind === "ratio") {
      const row = el("div", null, "ratioChips");
      for (const input of form.querySelectorAll('input[name="ratio"]')) {
        const b = el("button", input.value, "chip");
        b.type = "button";
        b.classList.toggle("on", answers.ratio === input.value);
        b.onclick = () => {
          answers.ratio = input.value;
          draft = input.value;
          render();
        };
        row.append(b);
      }
      body.append(row);
    } else {
      if (step.chips || step.options) {
        const row = el("div", null, "chipRow");
        for (const pair of step.chips || step.options) {
          const b = el("button", L(pair), "chip");
          b.type = "button";
          b.classList.toggle("on", answers[step.key] === pair[1]);
          b.onclick = () => {
            answers[step.key] = pair[1];
            draft = step.kind === "text" ? pair[1] : "";
            render();
          };
          row.append(b);
        }
        body.append(row);
      }
      const input = document.createElement(step.kind === "text" ? "input" : "input");
      input.type = "text";
      input.className = "interviewInput";
      input.placeholder = step.placeholder ? L(step.placeholder) : L(step.ask);
      input.value = draft || answers[step.key] || "";
      input.oninput = () => (draft = input.value);
      input.onkeydown = (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          next();
        }
      };
      body.append(input);
      setTimeout(() => input.focus(), 30);
    }

    const foot = el("div", null, "sheetTools");
    if (pos > 0) {
      const back = el("button", t("← Quay lại"), "ghost");
      back.type = "button";
      back.onclick = () => {
        current = steps[pos - 1].key;
        draft = "";
        render();
      };
      foot.append(back);
    }
    const skip = el("button", step.optional ? t("Bỏ qua") : t("Tiếp tục"), "primary");
    skip.type = "button";
    skip.onclick = () => next();
    foot.append(skip);
    body.append(foot);
    panel.append(head, progress, body);
  }

  function next() {
    const steps = flow();
    const step = steps.find((s) => s.key === current);
    const value = (draft || "").trim();
    if (step.kind === "ratio") {
      // answers.ratio already holds the form value.
    } else if (step.kind === "text") {
      if (!value && !step.optional) return;
      answers[step.key] = value || answers[step.key] || "";
    } else if (value) {
      answers[step.key] = value;
    }
    draft = "";
    const pos = steps.findIndex((s) => s.key === current);
    if (pos + 1 >= flow().length) return review();
    current = flow()[pos + 1].key;
    render();
  }

  function review() {
    panel.replaceChildren();
    const head = el("div", null, "sheetHeading");
    head.append(el("h2", t("Kiểm tra prompt")), (() => {
      const b = el("button", "×");
      b.type = "button";
      b.onclick = () => setPath("manual");
      return b;
    })());
    const body = el("div", null, "interviewBody");
    const promptArea = document.createElement("textarea");
    promptArea.className = "interviewPrompt";
    promptArea.value = buildPrompt();
    promptArea.rows = 4;
    const negArea = document.createElement("textarea");
    negArea.className = "interviewPrompt";
    negArea.rows = 2;
    negArea.placeholder = t("Chi tiết cần tránh");
    negArea.value = answers.avoid || "";
    body.append(
      el("label", t("Mô tả (tiếng Anh)")),
      promptArea,
      el("label", t("Chi tiết cần tránh")),
      negArea,
    );
    const row = el("div", null, "sheetTools");
    const polish = el("button", t("Trau chuốt AI"), "ghost");
    polish.type = "button";
    polish.onclick = async () => {
      if (polishing) return;
      polishing = true;
      polish.disabled = true;
      try {
        const r = await fetch("/notebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "improve", text: promptArea.value }),
        });
        if (r.ok) promptArea.value = (await r.json()).text;
        else notify(tDeep((await r.text()).slice(0, 160)));
      } catch {
        notify(t("Mất kết nối. Vui lòng thử lại."));
      } finally {
        polishing = false;
        polish.disabled = false;
      }
    };
    const apply = el("button", t("Dùng prompt này"), "primary");
    apply.type = "button";
    apply.onclick = () => {
      promptBox.value = promptArea.value.slice(0, 5000);
      promptBox.dispatchEvent(new Event("input", { bubbles: true }));
      $("#negative").value = negArea.value.slice(0, 1500);
      if (answers.ratio) {
        form.elements.ratio.value = answers.ratio;
        form.elements.ratio.dispatchEvent(new Event("change", { bubbles: true }));
      }
      setPath("manual");
      if (typeof render === "function") render();
      promptBox.focus();
    };
    row.append(polish, apply);
    body.append(row);
    panel.append(head, body);
  }

  $("#interview").onclick = () => setPath("interview", true);
})();
