import Cocoa
@preconcurrency import UserNotifications
import WebKit

private func resolveProjectRoot() -> URL {
    let fallback = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Projects/Playground/image-studio")
    guard let raw = try? String(contentsOf: Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/project.txt"), encoding: .utf8) else { return fallback }
    var path = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if path.hasPrefix("~") { path = FileManager.default.homeDirectoryForCurrentUser.path + path.dropFirst() }
    let url = URL(fileURLWithPath: path)
    return FileManager.default.fileExists(atPath: url.appendingPathComponent("studio.py").path) ? url : fallback
}

@MainActor
final class Studio: NSObject, WKScriptMessageHandler, NSWindowDelegate, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate {
    let root = resolveProjectRoot()
    let page = URL(string:"http://127.0.0.1:8189")!
    let window = NSWindow(contentRect: NSRect(x:0,y:0,width:1280,height:850),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
    let browser = WKWebView()
    var children:[Process] = []
    let sessionID=UUID().uuidString
    var ownsStudio=false, ownsEngine=false, ready=false
    var closing=false, askAgain=false
    private var maintenance: [String] = []
    private var monitoring: Task<Void,Never>?
    private var engineArgs: [String] {["main.py","--listen","127.0.0.1","--offline","--cache-none"]}
    private let engineURL="http://127.0.0.1:8188/api/system_stats"
    private let studioURL="http://127.0.0.1:8189/job"
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.host=="127.0.0.1",
              message.frameInfo.request.url?.port==8189, let flags=message.body as? [String:Bool] else{return}
        if flags["sound"]==true { NSSound(named:"Glass")?.play() }
        if flags["notify"]==true {
            let center=UNUserNotificationCenter.current()
            center.requestAuthorization(options:[.alert]) {ok,_ in
                if ok {
                    let content=UNMutableNotificationContent()
                    content.title="Image Studio"
                    content.body="Ảnh mới đã sẵn sàng trong thư viện."
                    center.add(UNNotificationRequest(identifier:UUID().uuidString,content:content,trigger:nil))
                }
            }
        }
    }
    func dialog(_ title:String,_ info:String) {
        let a=NSAlert()
        a.messageText=title
        a.informativeText=info
        a.runModal()
    }
    @objc func automatic(_ item:NSMenuItem) {
        let enabled = item.state != .on
        UserDefaults.standard.set(enabled, forKey:"autoUpdate")
        item.state = enabled ? .on : .off
    }
    @objc func maintain(_ item:NSMenuItem) {
        guard ready, !closing, let action=item.representedObject as? String else{return}
        var args=[action]
        if action=="move" || action=="restore" {
            let panel=NSOpenPanel()
            panel.canChooseDirectories=true
            panel.canChooseFiles=false
            panel.message=action=="move" ? "Chọn thư mục trên ổ ngoài. Studio sao chép, kiểm tra và giữ bản gốc." : "Chọn bản sao lịch sử trong thư mục backup."
            panel.directoryURL=action=="restore" ? root.appendingPathComponent("backup") : URL(fileURLWithPath:"/Volumes")
            guard panel.runModal() == .OK,let url=panel.url else{return}
            args.append(url.path)
        }
        if action=="internal" {args=["move","mac"]}
        let a=NSAlert()
        a.messageText=item.title
        a.informativeText=action=="restore" ? "Thay lịch sử và cài đặt bằng bản đã chọn. Studio sao lưu trạng thái hiện tại trước khi phục hồi rồi thoát." : "Studio sẽ dừng dịch vụ, thực hiện thao tác rồi thoát. Mở lại ứng dụng sau khi hoàn tất."
        a.addButton(withTitle:"Tiếp tục")
        a.addButton(withTitle:"Hủy").keyEquivalent="\u{1b}"
        guard a.runModal() == .alertFirstButtonReturn else{return}
        maintenance=args
        NSApp.terminate(nil)
    }
    func maintenanceProcess(_ arguments:[String]) async -> Bool {
        let p=Process()
        p.currentDirectoryURL=root
        p.executableURL=root.appendingPathComponent("ComfyUI/.venv/bin/python")
        p.arguments=["setup/manage.py"]+arguments
        let pipe=Pipe()
        p.standardOutput=pipe
        p.standardError=FileHandle.nullDevice
        do {
            try p.run()
            let text=await Task.detached {
                String(decoding:pipe.fileHandleForReading.readDataToEndOfFile(),as:UTF8.self)
            }.value
            p.waitUntilExit()
            let last=String(text.split(separator:"\n").last ?? "Xem lại kết nối GitHub và thư mục dự án.")
            if maintenance.isEmpty && (p.terminationStatus != 0 || last.contains("mới nhất")) {return false}
            dialog(p.terminationStatus==0 ? "Image Studio" : "Không thể thực hiện",last)
            return true
        } catch {dialog("Không thể bảo trì",error.localizedDescription);return false}
    }
    func supervise() {
        monitoring=Task {
            var retries=0
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds:2_000_000_000)
                if closing || !ready { continue }
                for child in children where !child.isRunning {
                    children.removeAll{$0 === child}
                    let engine=child.arguments?.contains("main.py")==true
                    if retries>=3 {
                        dialog("Dịch vụ liên tục dừng","Kiểm tra log trong macos và mở lại ứng dụng.")
                        return
                    }
                    retries+=1
                    window.title="Image Studio · Đang khôi phục dịch vụ"
                    do {
                        try await ensure(engine ? engineURL : studioURL,engine ? engineArgs : ["../studio.py"])
                        if !engine { browser.reload() }
                        window.title="Image Studio"
                    } catch {
                        if !closing {dialog("Không thể khôi phục dịch vụ",error.localizedDescription)}
                        return
                    }
                }
            }
        }
    }
    func portBusy(_ addr:String) async -> Bool {
        let p=Process()
        p.executableURL=URL(fileURLWithPath:"/usr/sbin/lsof")
        p.arguments=["-nP","-tiTCP:"+String(URL(string:addr)!.port!),"-sTCP:LISTEN"]
        p.standardOutput=FileHandle.nullDevice
        p.standardError=FileHandle.nullDevice
        do { try p.run(); p.waitUntilExit();return p.terminationStatus==0 }
        catch{return true}
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu=NSMenu()
        for (title,entries) in [
            ("Image Studio",[("Ẩn Image Studio","hide:","h"),("Thoát Image Studio","terminate:","q")]),
            ("Sửa",[("Hoàn tác","undo:","z"),("Cắt","cut:","x"),("Sao chép","copy:","c"),("Dán","paste:","v"),("Chọn tất cả","selectAll:","a")]),
            ("Cửa sổ",[("Thu nhỏ","performMiniaturize:","m"),("Đóng","performClose:","w")])
        ] {
            let parent=NSMenuItem()
            let sub=NSMenu(title:title)
            for v in entries {sub.addItem(withTitle:v.0,action:NSSelectorFromString(v.1),keyEquivalent:v.2)}
            menu.addItem(parent)
            parent.submenu=sub
        }
        if let appMenu=menu.items.first?.submenu {
            for (name,key) in [("Kiểm tra và cài cập nhật…","update"),("Quay về phiên bản trước…","rollback"),("Khôi phục bản sao…","restore"),("Chuyển thư viện sang SSD…","move"),("Đưa thư viện về máy…","internal")].reversed(){
                let entry=NSMenuItem(title:name,action:#selector(maintain(_:)),keyEquivalent:"")
                entry.target=self
                entry.representedObject=key
                appMenu.insertItem(entry,at:0)
            }
            let auto=NSMenuItem(title:"Tự cập nhật khi mở",action:#selector(automatic(_:)),keyEquivalent:"")
            auto.target=self
            auto.state=UserDefaults.standard.bool(forKey:"autoUpdate") ? .on : .off
            appMenu.insertItem(auto,at:1)
            appMenu.insertItem(NSMenuItem.separator(),at:6)
        }
        NSApp.mainMenu=menu
        browser.configuration.userContentController.add(self,name:"studio")
        window.title="Image Studio"
        window.minSize=NSSize(width:730,height:580)
        window.isReleasedWhenClosed=false
        window.delegate=self
        window.center()
        browser.uiDelegate=self
        browser.navigationDelegate=self
        window.contentView=browser
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        browser.loadHTMLString("<body style='background:#f6f6fa;color:#6646db;text-align:center;padding-top:28vh;font:18px system-ui'><h1>Image Studio</h1>Đang khởi động trên máy Mac…</body>",baseURL:nil)
        Task {
            do {
                if UserDefaults.standard.bool(forKey:"autoUpdate") {
                    if await maintenanceProcess(["update"]) {NSApp.terminate(nil);return}
                }
                try await ensure(engineURL,engineArgs)
                try await ensure(studioURL,["../studio.py"])
                supervise()
                ready=true
                browser.load(URLRequest(url:page))
            } catch {
                if closing {return}
                let a=NSAlert()
                a.messageText="Không mở được Image Studio"
                a.informativeText="Kiểm tra thư mục image-studio và tệp macos/app.log. "+error.localizedDescription
                a.runModal()
            }
        }
    }
    func alive(_ addr:String) async -> Bool {
        let r=URLRequest(url:URL(string:addr)!,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:2)
        guard let (_,response)=try? await URLSession.shared.data(for:r) else{return false}
        return (response as? HTTPURLResponse)?.statusCode==200
    }
    func ensure(_ addr:String,_ args:[String]) async throws {
        if await portBusy(addr) {
            throw NSError(domain:"Image Studio",code:1,userInfo:[NSLocalizedDescriptionKey:"Cổng "+String(URL(string:addr)!.port!)+" đã được dùng. Đóng dịch vụ mở riêng rồi thử lại."])
        }
        let p=Process()
        let dir=root.appendingPathComponent("ComfyUI")
        p.currentDirectoryURL=dir
        p.executableURL=dir.appendingPathComponent(".venv/bin/python")
        if closing {throw CancellationError()}
        var env=ProcessInfo.processInfo.environment
        env["STUDIO_SESSION"]=sessionID
        env["STUDIO_PROMPT_HELPER"]=Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/prompt-helper").path
        p.environment=env
        p.arguments=["../setup/service.py",String(getpid())]+args
        if args.first=="main.py" {ownsEngine=true} else {ownsStudio=true}
        try p.run()
        children.append(p)
        for _ in 0..<120 {
            try await Task.sleep(nanoseconds:1_000_000_000)
            if await alive(addr) { return }
            if !p.isRunning { break }
        }
        throw URLError(.cannotConnectToHost)
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool {
        window.makeKeyAndOrderFront(nil);return true
    }
    func windowShouldClose(_ sender:NSWindow) -> Bool {
        RunLoop.main.perform { NSApp.terminate(nil) }
        return false
    }
    func busy(_ action:String) async throws -> Bool {
        var active = false
        if ownsStudio {
            var req = URLRequest(url:page.appendingPathComponent("lifecycle/"+action),timeoutInterval:3)
            req.httpMethod = "POST"
            req.setValue(page.absoluteString,forHTTPHeaderField:"Origin")
            req.setValue(sessionID,forHTTPHeaderField:"X-Studio-Session")
            let (data,_) = try await URLSession.shared.data(for:req)
            guard let value = try JSONSerialization.jsonObject(with:data) as? [String:Bool],
                  let state = value["busy"] else {throw URLError(.badServerResponse)}
            active = state
        }
        if ownsEngine && action != "resume" {
            let req = URLRequest(url:URL(string:"http://127.0.0.1:8188/api/queue")!,
                                 cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:3)
            let (data,_) = try await URLSession.shared.data(for:req)
            guard let q = try JSONSerialization.jsonObject(with:data) as? [String:[Any]] else {
                throw URLError(.badServerResponse)
            }
            active = active || q.values.contains{!$0.isEmpty}
        }
        return active
    }
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply {
        if closing {askAgain=true;return .terminateLater}
        closing=true
        if children.isEmpty {return .terminateNow}
        Task {
            var waiting = false
            while ready {
                let state = try? await busy("drain")
                if state == false {break}
                if !waiting || state == nil || askAgain {
                    askAgain=false
                    let a=NSAlert()
                    a.messageText = state == nil ? "Không kiểm tra được hàng đợi" : "Image Studio đang xử lý"
                    a.informativeText="Chờ để lưu kết quả, hoặc hủy tác vụ và dừng dịch vụ do ứng dụng mở."
                    a.addButton(withTitle:"Chờ xong rồi thoát")
                    a.addButton(withTitle:"Hủy tác vụ và thoát")
                    a.addButton(withTitle:"Quay lại").keyEquivalent="\u{1b}"
                    let choice=a.runModal()
                    if choice == .alertThirdButtonReturn {
                        _ = try? await busy("resume")
                        maintenance=[]
                        closing=false
                        window.title="Image Studio"
                        sender.reply(toApplicationShouldTerminate:false)
                        return
                    }
                    if choice == .alertSecondButtonReturn {
                        for _ in 0..<5 {
                            if (try? await busy("cancel")) != true {break}
                            try? await Task.sleep(nanoseconds:300_000_000)
                        }
                        break
                    }
                    waiting=true
                    window.title="Image Studio · Đang chờ hoàn tất để thoát"
                }
                try? await Task.sleep(nanoseconds:1_000_000_000)
            }
            window.title="Image Studio · Đang dọn dẹp"
            for child in children.reversed() where child.isRunning {child.terminate()}
            while children.contains(where:{$0.isRunning}) {
                try? await Task.sleep(nanoseconds:100_000_000)
            }
            monitoring?.cancel()
            if !maintenance.isEmpty {
                window.title="Image Studio · Đang bảo trì"
                _ = await maintenanceProcess(maintenance)
            }
            sender.reply(toApplicationShouldTerminate:true)
        }
        return .terminateLater
    }
    func webView(_ webView:WKWebView,runOpenPanelWith parameters:WKOpenPanelParameters,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping ([URL]?)->Void){
        let panel=NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for:window){r in completionHandler(r == .OK ? panel.urls:nil)}
    }
    func webView(_ webView: WKWebView,runJavaScriptConfirmPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping (Bool)->Void){
        let a=NSAlert()
        a.messageText=message
        a.addButton(withTitle:message.hasPrefix("Chuyển ") ? "Chuyển vào Thùng rác" : "Tiếp tục")
        a.addButton(withTitle:"Hủy").keyEquivalent="\u{1b}"
        a.beginSheetModal(for:window){r in completionHandler(r == .alertFirstButtonReturn)}
    }
    func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
        let url=action.request.url
        if action.shouldPerformDownload {decisionHandler(.download);return}
        decisionHandler((url?.host=="127.0.0.1" && url?.port==8189) || url?.scheme=="about" ? .allow:.cancel)
    }
    func webView(_ webView:WKWebView,navigationAction:WKNavigationAction,didBecome download:WKDownload){download.delegate=self}
    func download(_ download:WKDownload,decideDestinationUsing response:URLResponse,suggestedFilename:String,completionHandler:@escaping(URL?)->Void){
        let panel=NSSavePanel()
        panel.nameFieldStringValue=suggestedFilename
        panel.beginSheetModal(for:window){r in completionHandler(r == .OK ? panel.url:nil)}
    }
}
MainActor.assumeIsolated {
let app=NSApplication.shared
let controller=Studio()
app.delegate=controller
app.setActivationPolicy(.regular)
app.run()
withExtendedLifetime(controller){}
}
