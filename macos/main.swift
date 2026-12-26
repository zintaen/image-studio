import Cocoa
import WebKit

@MainActor
final class Studio: NSObject, NSWindowDelegate, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate {
    let root = URL(fileURLWithPath: (try? String(contentsOf: Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/project.txt"), encoding: .utf8)) ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Projects/Playground/image-studio").path)
    let page = URL(string:"http://127.0.0.1:8189")!
    let window = NSWindow(contentRect: NSRect(x:0,y:0,width:1280,height:850),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
    let browser = WKWebView()
    var children:[Process] = []
    let sessionID=UUID().uuidString
    var ownsStudio=false, ownsEngine=false, ready=false
    var closing=false, askAgain=false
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
        NSApp.mainMenu=menu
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
                try await ensure("http://127.0.0.1:8188/api/system_stats",["main.py","--listen","127.0.0.1","--offline","--cache-none"])
                try await ensure("http://127.0.0.1:8189/job",["../studio.py"])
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
        if await alive(addr){return}
        let p=Process()
        let dir=root.appendingPathComponent("ComfyUI")
        p.currentDirectoryURL=dir
        p.executableURL=dir.appendingPathComponent(".venv/bin/python")
        if closing {throw CancellationError()}
        var env=ProcessInfo.processInfo.environment
        env["STUDIO_SESSION"]=sessionID
        p.environment=env
        p.arguments=["../setup/service.py",String(getpid())]+args
        if args.first=="main.py" {ownsEngine=true} else {ownsStudio=true}
        try p.run()
        children.append(p)
        for _ in 0..<120 {
            try await Task.sleep(nanoseconds:1_000_000_000)
            if await alive(addr){return}
            if !p.isRunning{break}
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
            sender.reply(toApplicationShouldTerminate:true)
        }
        return .terminateLater
    }
    func webView(_ webView:WKWebView,runOpenPanelWith parameters:WKOpenPanelParameters,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping ([URL]?)->Void){
        let panel=NSOpenPanel()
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
