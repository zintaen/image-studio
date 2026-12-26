let report = [];
const enc = $("#encoder");
preferences.then((p) => {
  if (p.theme) theme(p.theme === "dark");
  if (p.stars) {
    stars.clear();
    p.stars.forEach((x) => stars.add(x));
    render();
    gallery();
  } else savePrefs({ stars: [...stars], theme: localStorage.theme });
});
$("#theme").addEventListener("click", () =>
  savePrefs({ theme: localStorage.theme }),
);
function architecture() {
  return $("#pickModel").selectedOptions[0]?.dataset.arch || "Qwen Image 2.1";
}
let forecastRequest=0;
async function forecast() {
  const token=++forecastRequest;
  const sd = architecture() !== "Qwen Image 2.1";
  $("#encoding").hidden = sd;
  $(".modes small").textContent = sd ? "20 bước" : "8 bước";
  const params = new URLSearchParams({
    model: $("#pickModel").value,
    encoder: sd ? "Built-in" : enc.value,
    ratio: form.elements.ratio.value,
    steps: form.elements.mode.value==="quality" ? 35 : sd ? 20 : 8,
  });
  const d = await fetch("/forecast?" + params).then((r) => r.ok?r.json():null).catch(()=>null);
  if (token!==forecastRequest) return;
  if (!d) { $("#forecast").textContent="Không có dự báo lúc này."; return; }
  forecastBlock=d.limits?.reason||"";
  render();
  const info = $("#forecast");
  info.classList.toggle("risk", d.warn);
  info.textContent =
    (d.width ? d.width+" × "+d.height+" · " : "") + (d.seconds ? "Khoảng "+time(d.seconds)+" · " : "") + (d.samples
      ? "Swap tăng tối đa đã đo +" + d.swap + " GiB"
      : "Chưa có số đo · dự phòng swap " + d.swap + " GiB") +
    (d.warn ? " · Ít chỗ trống, nên giải phóng dung lượng." : "");
}
window.addEventListener("modelchange", forecast);
enc.onchange = () => {
  savePrefs({ encoder: enc.value });
  forecast();
};
form.addEventListener("change", forecast);
form.addEventListener("reset", () => setTimeout(forecast));
$("#replay").onclick = async () => {
  const j = current();
  if (!j || sending) return;
  if ($("#replay").dataset.fallback==="yes") return reuse(j,"fallback");
  sending = true;
  render();
  try {
    const r = await fetch("/job", {
      method: "POST",
      body: new URLSearchParams({ replay: j.id }),
    });
    if (!r.ok) return notify((await r.text()).slice(0, 180));
    selected = null;
    notify("Đã gửi lại cấu hình gốc, gồm seed và model");
    await refresh();
  } catch {
    notify("Mất kết nối. Kiểm tra hàng đợi trước khi gửi lại.");
  } finally {
    sending = false;
    render();
  }
};
function item(tag, text, parent) {
  const el = document.createElement(tag);
  el.textContent = text;
  parent.append(el);
  return el;
}
async function dashboard() {
  report = await fetch("/performance").then((r) => r.json());
  const list = $("#runs"),
    overview = $("#overview");
  list.replaceChildren();
  overview.replaceChildren();
  $("#export").disabled = !report.length;
  if (!report.length) item("p", "Tạo ảnh để xem thời gian, RAM và swap tại đây.", overview);
  const groups = new Map();
  for (const r of report) {
    const key = r.quant + " · " + r.encoder + " · " + r.steps + " bước";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
    const tr = item("tr", "", list);
    for (const x of [
      r.quant,
      r.encoder,
      r.width + " × " + r.height,
      r.steps,
      time(Math.round(r.duration)),
      r.memory.toFixed(2),
      r.ram.toFixed(2),
      "+" + r.swap.toFixed(2),
    ])
      item("td", x, tr);
    tr.tabIndex = 0;
    tr.onclick = async () => {
      try {
        const res = await fetch("/details/" + r.id);
        if (!res.ok) return notify("Lượt này không còn trong thư viện.");
        openImage(await res.json());
      } catch { notify("Không kết nối được Image Studio."); }
    };
    tr.onkeydown = (e) => {
      if (e.key === "Enter") tr.click();
    };
  }
  for (const [name, rows] of groups) {
    const card = item("div", "", overview);
    item("small", name, card);
    item(
      "h2",
      time(Math.round(rows.reduce((s, r) => s + r.duration, 0) / rows.length)),
      card,
    );
    item(
      "small",
      "Trung bình · " +
        rows.length +
        " ảnh · Đỉnh " +
        Math.max(...rows.map((r) => r.memory)).toFixed(1) +
        " GiB",
      card,
    );
  }
}
$("#export").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  a.download = "image-studio.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
forecast();
