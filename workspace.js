/* Prompt notebook and device controls. All requests stay on the loopback server. */
(() => {
  const t = window.t,
    tDeep = window.tDeep,
    lang = window.studioLang;
  const sheet=document.createElement("dialog");
  sheet.id="studioSheet";
  sheet.setAttribute("aria-labelledby","sheetTitle");
  document.body.append(sheet);
  const query=s=>sheet.querySelector(s);
  const node=(tag,text,cls="")=>{const e=document.createElement(tag);e.textContent=text;e.className=cls;return e};
  let options, notebook=[], panelID=0;
  async function api(path,body) {
    const r=await fetch(path,body===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    if(!r.ok)throw new Error(tDeep((await r.text()).slice(0,200)));
    return r.json();
  }
  function say(msg){
    if(sheet.open)query(".sheetMessage").textContent=msg;
    else notify(msg);
  }
  const safe=fn=>async(...args)=>{try{await fn(...args)}catch(e){say(e.message||t("Mất kết nối. Vui lòng thử lại."))}};
  function button(label,click,cls="") {
    const b=node("button",label,cls);b.type="button";b.onclick=safe(click);return b
  }
  function openSheet(title,description) {
    panelID++;
    const top=node("div","","sheetHeading"),body=node("div","","sheetBody");
    const h=node("h2",title);h.id="sheetTitle";
    const close=button("×",()=>sheet.close());close.setAttribute("aria-label",t("Đóng"));
    top.append(h,close);
    const msg=node("div","","sheetMessage");msg.setAttribute("role","status");
    sheet.replaceChildren(top,node("p",description),msg,body);
    if(!sheet.open)sheet.showModal();
    sheet.scrollTop=0;
    return body;
  }
  function update(value) {
    promptBox.value=value.slice(0,5000);
    promptBox.dispatchEvent(new Event("input",{bubbles:true}));
    sheet.close();
    promptBox.focus();
  }
  const draftKey="studio.draft.v2";
  const saveDraft=()=>localStorage.setItem(draftKey,JSON.stringify({prompt:promptBox.value,negative:$("#negative").value}));
  try{
    const draft=JSON.parse(localStorage.getItem(draftKey)||"{}");
    if(!promptBox.value&&draft.prompt){promptBox.value=draft.prompt;promptBox.oninput()}
    if(draft.negative)$("#negative").value=draft.negative;
  }catch{localStorage.removeItem(draftKey)}
  form.addEventListener("input",saveDraft);
  form.addEventListener("reset",()=>{localStorage.removeItem(draftKey);$("#suggestion").hidden=true});
  window.addEventListener("pagehide",saveDraft);
  const styles=[
    ["Điện ảnh","Cinema","Ngọn hải đăng giữa màn sương lúc bình minh","A lighthouse in morning mist","cinematic lighting, atmospheric depth, subtle film grain","dawn"],
    ["Nhiếp ảnh","Photography","Một khu chợ ven sông sau cơn mưa","A riverside market after rain","documentary photography, natural light, 35mm lens","street"],
    ["Anime","Anime","Mái trường nhìn ra biển và những đám mây mùa hạ","A school rooftop overlooking the sea and summer clouds","original anime illustration, expressive linework, cel shading","coast"],
    ["Sản phẩm","Product","Chai nước hoa bằng thủy tinh mờ trên đá cẩm thạch","A frosted glass perfume bottle on marble","product photography, seamless backdrop, softbox reflections","object"],
    ["Nội thất","Interior","Phòng đọc sách cạnh khu vườn nhỏ","A reading room beside a small garden","architectural photography, warm materials, balanced perspective","room"],
    ["Màu nước","Watercolor","Cánh đồng hoa dại dưới chân núi","A wildflower meadow at the mountain foot","loose watercolor washes, cold pressed paper, delicate edges","hills"]
  ];
  $("#styles").onclick=()=>{
    const body=openSheet(t("Phong cách"),promptBox.value.trim()?t("Chọn để thêm phong cách vào cuối mô tả."):t("Chọn một gợi ý rồi sửa nội dung theo ý bạn."));
    body.classList.add("styleGrid");
    const en=lang()==="en";
    for(const [viName,enName,viDesc,enDesc,style,cls] of styles) {
      const b=button("",()=>update((promptBox.value.trim()||enDesc)+", "+style));
      b.append(node("span","","sample "+cls),node("strong",en?enName:viName),node("small",en?enDesc:viDesc));
      body.append(b);
    }
  };
  $("#ideas").onclick=safe(async()=>{
    const body=openSheet(t("Kho mô tả"),t("Mô tả đã gửi được lưu riêng trên máy, kể cả sau khi xóa ảnh."));
    const filter=document.createElement("input");filter.type="search";filter.placeholder=t("Tìm trong lịch sử");filter.setAttribute("aria-label",t("Tìm mô tả"));
    let favorite=false;
    const list=node("div","","notebook"), tools=node("div","","sheetTools");
    const mutate=async(action,text)=>{notebook=await api("/notebook",{action,text});draw()};
    function draw(){
      list.replaceChildren();
      for(const item of notebook.filter(x=>(!favorite||x.saved)&&x.text.toLowerCase().includes(filter.value.toLowerCase()))){
        const row=node("div","","noteRow");
        const star=button(item.saved?"♥":"♡",()=>mutate(item.saved?"unsave":"save",item.text));
        star.title=item.saved?t("Bỏ lưu"):t("Lưu yêu thích");star.setAttribute("aria-label",star.title);
        row.append(button(item.text,()=>update(item.text)),star,button(t("Xóa"),()=>{if(confirm(t("Xóa mô tả khỏi kho? Ảnh đã tạo vẫn được giữ.")))return mutate("forget",item.text)}));
        list.append(row);
      }
      if(!list.children.length)list.append(node("p",t("Chưa có mô tả phù hợp.")));
    }
    const toggle=button(t("♥ Đã lưu"),()=>{favorite=!favorite;toggle.classList.toggle("on",favorite);draw()});
    const add=button(t("Lưu mô tả hiện tại"),async()=>{await mutate("save",promptBox.value.trim());say(t("Đã lưu trên máy."))});
    add.disabled=!promptBox.value.trim();
    tools.append(toggle,add);body.append(filter,tools,list);
    filter.oninput=draw;
    notebook=await api("/notebook");draw();filter.focus();
  });
  for(const action of ["improve","translate"])$("#"+action).onclick=safe(async()=>{
    const text=promptBox.value.trim();
    if(!text){promptBox.focus();return notify(t("Nhập mô tả trước khi dùng AI."))}
    const suggestion=$("#suggestion");
    suggestion.hidden=false;
    $("#adopt").disabled=true;
    suggestion.querySelector("p").textContent=t("AI trên máy đang soạn gợi ý…");
    $("#improve").disabled=$("#translate").disabled=true;
    try{
      const data=await api("/notebook",{action,text});
      suggestion.querySelector("p").textContent=data.text;
      $("#adopt").disabled=false;
      $("#adopt").onclick=()=>{if(text!==promptBox.value.trim()&&!confirm(t("Thay phần bạn vừa sửa bằng gợi ý này?")))return;update(data.text);suggestion.hidden=true};
    }catch(e){suggestion.querySelector("p").textContent=tDeep(e.message)}
    finally{$("#improve").disabled=$("#translate").disabled=false}
  });
  $("#dismiss").onclick=()=>$("#suggestion").hidden=true;
  const media=matchMedia("(prefers-color-scheme:dark)");
  function appearance(){
    if(!options)return;
    theme(options.appearance==="system"?media.matches:options.appearance==="dark");
  }
  media.addEventListener("change",appearance);
  async function set(values){
    options=await api("/settings",{settings:values});
    if("language" in values)applyLanguage(values.language);
    appearance();forecast();refresh();
  }
  $("#theme").onclick=safe(()=>set({appearance:document.documentElement.classList.contains("dark")?"light":"dark"}));
  const saveFile=(name,data)=>{
    const link=document.createElement("a");
    link.download=name;
    link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  };
  function choose(body,title,key,entries,hint) {
    const label=node("label","","optRow"),desc=node("span","");
    desc.append(node("strong",title),node("small",hint));
    const select=document.createElement("select");
    select.id="opt-"+key;
    for (const [value,name] of entries)select.add(new Option(name,String(value),false,options[key]===value));
    select.onchange=safe(async()=>{const value=entries[select.selectedIndex][0];await set({[key]:value});
      if(key==="eco")query("#opt-warm").disabled=options.eco;
      say(t("Đã lưu trên máy."));
    });
    label.append(desc,select);body.append(label);
  }
  const yesNo=[[true,t("Bật")],[false,t("Tắt")]];
  async function settingsPanel(){
    const body=openSheet(t("Cài đặt"),"Image Studio 2.0 · "+t("Chạy cục bộ trên Mac"));
    const id=panelID;
    options=await api("/settings");
    if(id!==panelID)return;
    const tabs=node("div","","sheetTools"), detail=node("div","");
    body.append(tabs,detail);
    function tab(name,fn){
      const buttonTab=button(name,async()=>{
        tabs.querySelectorAll("button").forEach(b=>b.classList.toggle("on",b===buttonTab));
        detail.replaceChildren();say("");
        const page=node("div","","settingsPage");detail.append(page);
        await fn(page);
      });
      tabs.append(buttonTab);
    }
    tab(t("Chung"),async page=>{
      choose(page,t("Ngôn ngữ"),"language",[["vi","Tiếng Việt"],["en","English"]],t("Đổi giao diện giữa tiếng Việt và English."));
      choose(page,t("Giao diện"),"appearance",[["system",t("Theo macOS")],["light",t("Sáng")],["dark",t("Tối")]],t("Đổi màu tự động theo hệ thống."));
      choose(page,t("AI viết mô tả"),"provider",[["apple","Apple Intelligence"],["lmstudio","LM Studio"],["ollama","Ollama"]],t("Dùng AI trên máy. LM Studio (1234) và Ollama (11434) cần máy chủ cục bộ và chọn model đầu tiên."));
      choose(page,t("Tự gắn thẻ khi tạo xong"),"autotag",yesNo,t("Dùng Vision trên máy để gợi ý thẻ cho ảnh mới. Ảnh đã có thẻ không bị ghi đè."));
      choose(page,t("Thông báo khi hoàn tất"),"notifications",yesNo,t("Cho phép trong Cài đặt hệ thống của macOS."));
      choose(page,t("Âm báo"),"sound",yesNo,t("Phát âm báo hệ thống khi có ảnh mới."));
      page.append(node("p",t("⌘ ↵  Tạo ảnh     ·     Space  Xem nhanh     ·     ← →  Đổi ảnh     ·     ⌘ ⌫  Xóa ảnh")));
      const ver=await api("/version");
      const row=node("div","","optRow"),desc=node("span",""),
        upd=button(t("Kiểm tra cập nhật"),async()=>{
          say(t("Đang kiểm tra…"));
          const r=await fetch("https://api.github.com/repos/zintaen/image-studio/releases/latest",{signal:AbortSignal.timeout(8000)});
          if(!r.ok)throw new Error(t("Không kiểm tra được. Kiểm tra mạng."));
          const d=await r.json(),tag=String(d.tag_name||"").replace(/^v/,""),
            cmp=(a,b)=>{const pa=a.split(".").map(Number),pb=b.split(".").map(Number);for(let i=0;i<3;i++)if((pa[i]||0)!==(pb[i]||0))return(pa[i]||0)-(pb[i]||0);return 0};
          say(cmp(tag,ver.version)>0?t("Có bản mới ")+d.tag_name+" · "+t("Đang dùng ")+ver.version:t("Đang dùng bản mới nhất ("+ver.version+")."));
        });
      desc.append(node("strong",t("Phiên bản")+" "+ver.version),node("small",t("App kiểm tra thủ công qua GitHub Releases. Mọi xử lý ảnh vẫn chạy trên máy.")));
      row.append(desc,upd);page.append(row);
    });
    tab(t("Bộ nhớ"),page=>{
      choose(page,t("Eco"),"eco",yesNo,t("Giới hạn hàng đợi và giải phóng model khi xử lý xong."));
      choose(page,t("Giữ model khi rảnh"),"warm",[[0,t("Không giữ")],[30,t("30 giây")],[90,t("90 giây")],[180,t("3 phút")]],t("Chỉ khi Eco tắt và còn đủ RAM, dung lượng."));
      query("#opt-warm").disabled=options.eco;
      choose(page,t("Dự phòng ổ trong"),"reserve",[2,5,8,10,15,20].map(n=>[n,n+" GiB"]),t("Cộng thêm dự báo swap cho từng cấu hình."));
      choose(page,t("Dọn tự động"),"cleanup",yesNo,t("Xóa ảnh thu nhỏ cũ hơn 30 ngày và log dự phòng cũ hơn 14 ngày khi mở app."));
      page.append(button(t("Dọn bộ nhớ đệm"),async()=>{const r=await api("/maintain/clean",{});say(t("Đã dọn ")+(r.removed/1048576).toFixed(2)+t(" MiB. Ảnh gốc được giữ nguyên."))}));
    });
    tab(t("Chẩn đoán"),async page=>{
      page.append(node("p",t("Đang kiểm tra…")));
      const d=await api("/diagnostics");
      page.replaceChildren();
      page.append(node("h3",d.db==="ok"&&d.writable&&connected?t("Hệ thống sẵn sàng"):t("Cần kiểm tra")),
        node("p",`${t("ComfyUI")} ${connected?t("đã kết nối"):t("ngoại tuyến")} · SQLite ${d.db} · ${d.online}/${d.total} ${t("model")} · ${d.encoders.join(", ")||t("Chưa có encoder")}`),
        node("p",`${t("RAM khả dụng")} ${d.available} GiB · ${t("Ổ trong còn")} ${d.free} GiB · ${t("Hàng đợi tối đa")} ${d.capacity} ${t("ảnh")}`),
        node("p",d.reason||t("Ảnh lưu trên ")+(d.external?t("SSD ngoài"):t("máy Mac"))));
      const total=Object.values(d.storage).reduce((a,b)=>a+b,0)||1;
      for(const [label,size] of Object.entries(d.storage)){
        const line=node("div","","usage");
        const bar=document.createElement("meter");bar.value=size;bar.max=total;
        line.append(node("span",label),bar,node("span",size>1024?(size/1024).toFixed(2)+" GiB":size.toFixed(1)+" MiB"));page.append(line)
      }
      page.append(button(t("Xuất chẩn đoán"),()=>saveFile("studio-health.json",d)),button(t("Thử kết nối lại"),async()=>{await refresh();tabs.children[2].click()}));
    });
    tab(t("Thống kê"),async page=>{
      page.append(node("p",t("Đang tải thống kê…")));
      const s=await api("/stats");
      page.replaceChildren();
      const gib=n=>(n/1073741824).toFixed(2)+" GiB";
      const mins=s.renderSeconds>=3600?(s.renderSeconds/3600).toFixed(1)+" "+t("giờ"):(s.renderSeconds/60).toFixed(1)+" "+t("phút");
      page.append(
        node("h3",t("Thư viện")),
        node("p",s.images+" "+t("ảnh")+" · "+s.completed+" "+t("đã kết xuất")+" · "+s.favorites+" "+t("yêu thích")+" · "+s.trash+" "+t("trong thùng rác")),
        node("p",t("Tổng thời gian render ")+mins+" · "+t("Trung bình ")+Math.round(s.avgSeconds)+"s/"+t("mỗi ảnh")),
        node("p",t("Dung lượng ảnh ")+gib(s.bytes)),
        node("h3",t("Model dùng nhiều")));
      if(s.topModels.length)for(const m of s.topModels)page.append(node("p",m.name+" · ×"+m.count));
      else page.append(node("p",t("Chưa có số liệu.")));
    });
    tab(t("Dữ liệu"),page=>{
      page.append(node("p",t("Sao lưu cơ sở dữ liệu và danh mục model trong thư mục backup của dự án. Ảnh và trọng số cần sao lưu riêng.")),
        button(t("Sao lưu ngay"),async()=>say(t("Đã tạo backup/")+(await api("/maintain/snapshot",{})).name)),
        button(t("Sao lưu thư viện"),async()=>say(t("Đã tạo backup/")+(await api("/maintain/library",{})).name)));
      const restore=document.createElement("input");restore.type="file";restore.accept=".zip,application/zip";restore.hidden=true;
      restore.onchange=safe(async()=>{
        const f=restore.files[0];restore.value="";if(!f)return;
        if(!confirm(t("Nhập thư viện từ bản sao lưu? Ảnh và mục lịch sử trong tệp sẽ được thêm vào thư viện hiện tại.")))return;
        const r=await fetch("/maintain/restore",{method:"POST",headers:{"Content-Type":"application/zip"},body:f});
        if(!r.ok)throw new Error(tDeep((await r.text()).slice(0,200)));
        const d=await r.json();
        say(t("Đã khôi phục ")+d.restored+t(" mục lịch sử, ")+d.images+t(" ảnh mới."));refresh();
      });
      page.append(restore,button(t("Khôi phục thư viện"),()=>restore.click()),
        button(t("Xuất cài đặt"),async()=>saveFile("image-studio-settings.json",{settings:options,favorites:(await api("/notebook")).filter(x=>x.saved).map(x=>x.text)})));
      const file=document.createElement("input");file.type="file";file.accept="application/json";file.hidden=true;
      file.onchange=safe(async()=>{const f=file.files[0];if(!f)return;if(f.size>4e6)throw Error(t("Tệp quá lớn."));
        const data=JSON.parse(await f.text());
        if(!data?.settings||!confirm(t("Áp dụng cấu hình và hợp nhất mô tả đã lưu?")))return;
        options=await api("/settings",data);appearance();refresh();applyLanguage(data.settings?.language);say(t("Đã nhập cài đặt."));
      });
      page.append(file,button(t("Nhập cài đặt"),()=>file.click()),node("p",t("Để chuyển thư viện sang SSD, phục hồi bản sao hoặc cập nhật phiên bản, dùng menu Image Studio trên thanh menu macOS.")));
    });
    tabs.firstChild.click()
  }
  $("#settingsButton").onclick=safe(settingsPanel);
  options=null;
  Promise.all([api("/settings"),preferences]).then(([v])=>{options=v;appearance();applyLanguage(v.language)}).catch(()=>notify(t("Chưa tải được cài đặt.")));
  window.addEventListener("imagecomplete",async e=>{
    if(!options)return;
    if(window.webkit?.messageHandlers?.studio){
      window.webkit.messageHandlers.studio.postMessage({sound:options.sound,notify:options.notifications});
    }else if(options.notifications&&"Notification" in window&&Notification.permission==="granted"){
      new Notification("Image Studio",{body:t("Ảnh mới đã sẵn sàng.")});
    }
  });
  const pick=a=>a[Math.floor(Math.random()*a.length)];
  $("#dice").onclick=()=>{
    const ideas=[
      ["a lighthouse in morning fog","cinematic","coastal dawn","golden hour","serene"],
      ["a night market street","photorealistic","city street","neon night","playful"],
      ["a ceramic vase with flowers","minimalist","studio backdrop","soft studio lighting","calm"],
      ["a red panda in bamboo forest","photorealistic","forest","natural daylight","curious"],
      ["a vintage typewriter","cinematic","cozy indoor","window light","nostalgic"],
      ["a glass perfume bottle","studio product photo","studio backdrop","softbox reflections","elegant"],
      ["a samurai helmet","cinematic","moody indoor","dramatic lighting","epic"],
      ["a watercolor fox","watercolor painting","forest","soft daylight","gentle"],
      ["a bowl of ramen","food photography","cozy indoor","warm light","appetizing"],
      ["a cyberpunk alley","cyberpunk","city street at night","neon signs","futuristic"],
      ["a hot air balloon over valleys","cinematic","mountain valley","golden hour","adventurous"],
      ["an astronaut on a beach","surreal","seaside","bright daylight","whimsical"],
    ];
    const [subject,style,setting,light,mood]=pick(ideas);
    promptBox.value=[subject,style,setting,light+" lighting",mood+" mood","highly detailed"].join(", ");
    promptBox.dispatchEvent(new Event("input",{bubbles:true}));
    promptBox.focus();
  };
  const presetKey="studio.presets.v1";
  const presets=()=>{try{return JSON.parse(localStorage.getItem(presetKey)||"{}")}catch{return{}}};
  function drawPresets(){
    const sel=$("#presetSel"),p=presets(),v=sel.value;
    sel.replaceChildren(new Option(t("— Chọn preset —"),""),...Object.keys(p).map(k=>new Option(k,k)));
    sel.value=v;
  }
  $("#presetSel").onchange=()=>{
    const p=presets()[$("#presetSel").value];if(!p)return;
    form.elements.ratio.value=p.ratio;form.elements.mode.value=p.mode;
    const enc=$("#encoder");if([...enc.options].some(o=>o.value===p.encoder))enc.value=p.encoder;
    $("#copies").value=p.copies||"1";syncMode();forecast();
  };
  $("#presetSave").onclick=()=>{
    const body=openSheet(t("Lưu preset"),t("Lưu tỉ lệ, chế độ, encoder và số ảnh hiện tại."));
    const input=document.createElement("input");input.maxLength=60;input.placeholder=t("Tên preset");
    const save=button(t("Lưu"),()=>{
      const name=input.value.trim();if(!name)return;
      const p=presets();p[name]={ratio:form.elements.ratio.value,mode:form.elements.mode.value,encoder:$("#encoder").value,copies:$("#copies").value};
      localStorage.setItem(presetKey,JSON.stringify(p));drawPresets();$("#presetSel").value=name;sheet.close();
    });save.className="primary";
    body.append(input,save);setTimeout(()=>input.focus(),30);
  };
  $("#presetDel").onclick=()=>{
    const name=$("#presetSel").value;if(!name)return;
    const p=presets();delete p[name];localStorage.setItem(presetKey,JSON.stringify(p));drawPresets();
  };
  drawPresets();
  if (!localStorage.getItem("studio.onboarded.v1")) {
    setTimeout(safe(async()=>{
      if (localStorage.getItem("studio.onboarded.v1")) return;
      const body=openSheet(t("Chào mừng đến Image Studio"),t("Mọi thứ chạy trên máy Mac của bạn — không tài khoản, không gửi ảnh lên mạng."));
      sheet.addEventListener("close",()=>localStorage.setItem("studio.onboarded.v1","1"),{once:true});
      body.append(
        node("p",t("1 · Trả lời Phỏng vấn để có mô tả, hoặc tự viết trong ô Mô tả.")),
        node("p",t("2 · Vào tab Model nếu mới cài — thẻ Thiết lập lần đầu liệt kê phần cần tải.")),
        node("p",t("3 · Ảnh xong tự vào Thư viện kèm thẻ do Vision gợi ý.")),
        button(t("Bắt đầu"),()=>{localStorage.setItem("studio.onboarded.v1","1");sheet.close()})
      );
      body.lastChild.className="primary";
    }),1200);
  }
})();
