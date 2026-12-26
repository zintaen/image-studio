/* Prompt notebook and device controls. All requests stay on the loopback server. */
(() => {
  const sheet=document.createElement("dialog");
  sheet.id="studioSheet";
  sheet.setAttribute("aria-labelledby","sheetTitle");
  document.body.append(sheet);
  const query=s=>sheet.querySelector(s);
  const node=(tag,text,cls="")=>{const e=document.createElement(tag);e.textContent=text;e.className=cls;return e};
  let options, notebook=[], panelID=0;
  async function api(path,body) {
    const r=await fetch(path,body===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    if(!r.ok)throw new Error((await r.text()).slice(0,200));
    return r.json();
  }
  function say(msg){
    if(sheet.open)query(".sheetMessage").textContent=msg;
    else notify(msg);
  }
  const safe=fn=>async(...args)=>{try{await fn(...args)}catch(e){say(e.message||"Mất kết nối. Vui lòng thử lại.")}};
  function button(label,click,cls="") {
    const b=node("button",label,cls);b.type="button";b.onclick=safe(click);return b
  }
  function openSheet(title,description) {
    panelID++;
    const top=node("div","","sheetHeading"),body=node("div","","sheetBody");
    const h=node("h2",title);h.id="sheetTitle";
    const close=button("×",()=>sheet.close());close.setAttribute("aria-label","Đóng");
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
    ["Điện ảnh","Ngọn hải đăng giữa màn sương lúc bình minh","cinematic lighting, atmospheric depth, subtle film grain","dawn"],
    ["Nhiếp ảnh","Một khu chợ ven sông sau cơn mưa","documentary photography, natural light, 35mm lens","street"],
    ["Anime","Mái trường nhìn ra biển và những đám mây mùa hạ","original anime illustration, expressive linework, cel shading","coast"],
    ["Sản phẩm","Chai nước hoa bằng thủy tinh mờ trên đá cẩm thạch","product photography, seamless backdrop, softbox reflections","object"],
    ["Nội thất","Phòng đọc sách cạnh khu vườn nhỏ","architectural photography, warm materials, balanced perspective","room"],
    ["Màu nước","Cánh đồng hoa dại dưới chân núi","loose watercolor washes, cold pressed paper, delicate edges","hills"]
  ];
  $("#styles").onclick=()=>{
    const body=openSheet("Phong cách",promptBox.value.trim()?"Chọn để thêm phong cách vào cuối mô tả.":"Chọn một gợi ý rồi sửa nội dung theo ý bạn.");
    body.classList.add("styleGrid");
    for(const [name,subject,style,cls] of styles) {
      const b=button("",()=>update((promptBox.value.trim()||subject)+", "+style));
      b.append(node("span","","sample "+cls),node("strong",name),node("small",subject));
      body.append(b);
    }
  };
  $("#ideas").onclick=safe(async()=>{
    const body=openSheet("Kho mô tả","Mô tả đã gửi được lưu riêng trên máy, kể cả sau khi xóa ảnh.");
    const filter=document.createElement("input");filter.type="search";filter.placeholder="Tìm trong lịch sử";filter.setAttribute("aria-label","Tìm mô tả");
    let favorite=false;
    const list=node("div","","notebook"), tools=node("div","","sheetTools");
    const mutate=async(action,text)=>{notebook=await api("/notebook",{action,text});draw()};
    function draw(){
      list.replaceChildren();
      for(const item of notebook.filter(x=>(!favorite||x.saved)&&x.text.toLowerCase().includes(filter.value.toLowerCase()))){
        const row=node("div","","noteRow");
        const star=button(item.saved?"♥":"♡",()=>mutate(item.saved?"unsave":"save",item.text));
        star.title=item.saved?"Bỏ lưu":"Lưu yêu thích";star.setAttribute("aria-label",star.title);
        row.append(button(item.text,()=>update(item.text)),star,button("Xóa",()=>{if(confirm("Xóa mô tả khỏi kho? Ảnh đã tạo vẫn được giữ."))return mutate("forget",item.text)}));
        list.append(row);
      }
      if(!list.children.length)list.append(node("p","Chưa có mô tả phù hợp."));
    }
    const toggle=button("♥ Đã lưu",()=>{favorite=!favorite;toggle.classList.toggle("on",favorite);draw()});
    const add=button("Lưu mô tả hiện tại",async()=>{await mutate("save",promptBox.value.trim());say("Đã lưu trên máy.")});
    add.disabled=!promptBox.value.trim();
    tools.append(toggle,add);body.append(filter,tools,list);
    filter.oninput=draw;
    notebook=await api("/notebook");draw();filter.focus();
  });
  for(const action of ["improve","translate"])$("#"+action).onclick=safe(async()=>{
    const text=promptBox.value.trim();
    if(!text){promptBox.focus();return notify("Nhập mô tả trước khi dùng AI.")}
    const suggestion=$("#suggestion");
    suggestion.hidden=false;
    $("#adopt").disabled=true;
    suggestion.querySelector("p").textContent="AI trên máy đang soạn gợi ý…";
    $("#improve").disabled=$("#translate").disabled=true;
    try{
      const data=await api("/notebook",{action,text});
      suggestion.querySelector("p").textContent=data.text;
      $("#adopt").disabled=false;
      $("#adopt").onclick=()=>{if(text!==promptBox.value.trim()&&!confirm("Thay phần bạn vừa sửa bằng gợi ý này?"))return;update(data.text);suggestion.hidden=true};
    }catch(e){suggestion.querySelector("p").textContent=e.message}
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
      say("Đã lưu trên máy.");
    });
    label.append(desc,select);body.append(label);
  }
  const yesNo=[[true,"Bật"],[false,"Tắt"]];
  async function settingsPanel(){
    const body=openSheet("Cài đặt","Image Studio 2.0 · Chạy cục bộ trên Mac");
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
    tab("Chung",page=>{
      choose(page,"Giao diện","appearance",[["system","Theo macOS"],["light","Sáng"],["dark","Tối"]],"Đổi màu tự động theo hệ thống.");
      choose(page,"AI viết mô tả","provider",[["apple","Apple Intelligence"],["lmstudio","LM Studio"],["ollama","Ollama"]],"Dùng AI trên máy. LM Studio (1234) và Ollama (11434) cần máy chủ cục bộ và chọn model đầu tiên.");
      choose(page,"Thông báo khi hoàn tất","notifications",yesNo,"Cho phép trong Cài đặt hệ thống của macOS.");
      choose(page,"Âm báo","sound",yesNo,"Phát âm báo hệ thống khi có ảnh mới.");
      page.append(node("p","⌘ ↵  Tạo ảnh     ·     Space  Xem nhanh     ·     ← →  Đổi ảnh     ·     ⌘ ⌫  Xóa ảnh"));
    });
    tab("Bộ nhớ",page=>{
      choose(page,"Eco","eco",yesNo,"Giới hạn hàng đợi và giải phóng model khi xử lý xong.");
      choose(page,"Giữ model khi rảnh","warm",[[0,"Không giữ"],[30,"30 giây"],[90,"90 giây"],[180,"3 phút"]],"Chỉ khi Eco tắt và còn đủ RAM, dung lượng.");
      query("#opt-warm").disabled=options.eco;
      choose(page,"Dự phòng ổ trong","reserve",[2,5,8,10,15,20].map(n=>[n,n+" GiB"]),"Cộng thêm dự báo swap cho từng cấu hình.");
      choose(page,"Dọn tự động","cleanup",yesNo,"Xóa ảnh thu nhỏ cũ hơn 30 ngày và log dự phòng cũ hơn 14 ngày khi mở app.");
      page.append(button("Dọn bộ nhớ đệm",async()=>{const r=await api("/maintain/clean",{});say("Đã dọn "+(r.removed/1048576).toFixed(2)+" MiB. Ảnh gốc được giữ nguyên.")}));
    });
    tab("Chẩn đoán",async page=>{
      page.append(node("p","Đang kiểm tra…"));
      const d=await api("/diagnostics");
      page.replaceChildren();
      page.append(node("h3",d.db==="ok"&&d.writable&&connected?"Hệ thống sẵn sàng":"Cần kiểm tra"),
        node("p",`ComfyUI ${connected?"đã kết nối":"ngoại tuyến"} · SQLite ${d.db} · ${d.online}/${d.total} model · ${d.encoders.join(", ")||"Chưa có encoder"}`),
        node("p",`RAM khả dụng ${d.available} GiB · Ổ trong còn ${d.free} GiB · Hàng đợi tối đa ${d.capacity} ảnh`),
        node("p",d.reason||("Ảnh lưu trên "+(d.external?"SSD ngoài":"máy Mac"))));
      const total=Object.values(d.storage).reduce((a,b)=>a+b,0)||1;
      for(const [label,size] of Object.entries(d.storage)){
        const line=node("div","","usage");
        const bar=document.createElement("meter");bar.value=size;bar.max=total;
        line.append(node("span",label),bar,node("span",size>1024?(size/1024).toFixed(2)+" GiB":size.toFixed(1)+" MiB"));page.append(line)
      }
      page.append(button("Xuất chẩn đoán",()=>saveFile("studio-health.json",d)),button("Thử kết nối lại",async()=>{await refresh();tabs.children[2].click()}));
    });
    tab("Dữ liệu",page=>{
      page.append(node("p","Sao lưu cơ sở dữ liệu và danh mục model trong thư mục backup của dự án. Ảnh và trọng số cần sao lưu riêng."),
        button("Sao lưu ngay",async()=>say("Đã tạo backup/"+(await api("/maintain/snapshot",{})).name)),
        button("Xuất cài đặt",async()=>saveFile("image-studio-settings.json",{settings:options,favorites:(await api("/notebook")).filter(x=>x.saved).map(x=>x.text)})));
      const file=document.createElement("input");file.type="file";file.accept="application/json";file.hidden=true;
      file.onchange=safe(async()=>{const f=file.files[0];if(!f)return;if(f.size>4e6)throw Error("Tệp quá lớn.");
        const data=JSON.parse(await f.text());
        if(!data?.settings||!confirm("Áp dụng cấu hình và hợp nhất mô tả đã lưu?"))return;
        options=await api("/settings",data);appearance();refresh();say("Đã nhập cài đặt.");
      });
      page.append(file,button("Nhập cài đặt",()=>file.click()),node("p","Để chuyển thư viện sang SSD, phục hồi bản sao hoặc cập nhật phiên bản, dùng menu Image Studio trên thanh menu macOS."));
    });
    tabs.firstChild.click()
  }
  $("#settingsButton").onclick=safe(settingsPanel);
  options=null;
  Promise.all([api("/settings"),preferences]).then(([v])=>{options=v;appearance()}).catch(()=>notify("Chưa tải được cài đặt."));
  window.addEventListener("imagecomplete",async e=>{
    if(!options)return;
    if(window.webkit?.messageHandlers?.studio){
      window.webkit.messageHandlers.studio.postMessage({sound:options.sound,notify:options.notifications});
    }else if(options.notifications&&"Notification" in window&&Notification.permission==="granted"){
      new Notification("Image Studio",{body:"Ảnh mới đã sẵn sàng."});
    }
  });
})();
