const enc = $("#encoder");
const t = window.t,
  tDeep = window.tDeep;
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
  $(".modes small").textContent = sd ? t("20 bước") : t("8 bước");
  const params = new URLSearchParams({
    model: $("#pickModel").value,
    encoder: sd ? "Built-in" : enc.value,
    ratio: form.elements.ratio.value,
    steps: form.elements.mode.value==="quality" ? 35 : sd ? 20 : 8,
  });
  const d = await fetch("/forecast?" + params).then((r) => r.ok?r.json():null).catch(()=>null);
  if (token!==forecastRequest) return;
  if (!d) { $("#forecast").textContent=t("Không có dự báo lúc này."); return; }
  forecastBlock=d.limits?.reason||"";
  render();
  const info = $("#forecast");
  info.classList.toggle("risk", d.warn);
  info.textContent =
    (d.width ? d.width+" × "+d.height+" · " : "") +
    (d.seconds ? t("Khoảng ")+time(d.seconds)+t(" mỗi ảnh") : t("Chưa có số đo thời gian")) +
    (window.studioLastSeconds ? t(" · Lần trước ")+time(window.studioLastSeconds) : "") +
    (d.warn ? t(" · Ổ đĩa sắp đầy, hãy giải phóng thêm chỗ.") : "");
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
    if (!r.ok) return notify(tDeep((await r.text()).slice(0, 180)));
    selected = null;
    notify(t("Đã gửi lại cấu hình gốc, gồm seed và model"));
    await refresh();
  } catch {
    notify(t("Mất kết nối. Kiểm tra hàng đợi trước khi gửi lại."));
  } finally {
    sending = false;
    render();
  }
};
forecast();
