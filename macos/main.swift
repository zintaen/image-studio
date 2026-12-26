import Cocoa
import WebKit

@MainActor
final class Studio: NSObject, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate {
    let root = URL(fileURLWithPath: (try? String(contentsOf: Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/project.txt"), encoding: .utf8)) ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Projects/Playground/image-studio").path)
    let page = URL(string:"http://127.0.0.1:8189")!
    let window = NSWindow(contentRect: NSRect(x:0,y:0,width:1280,height:850),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
    let browser = WKWebView()
    var children:[Process] = []
    var closing=false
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
                browser.load(URLRequest(url:page))
            } catch {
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
        p.arguments=args
        let log=root.appendingPathComponent("macos/app.log")
        if !FileManager.default.fileExists(atPath:log.path){FileManager.default.createFile(atPath:log.path,contents:nil)}
        let f=try FileHandle(forWritingTo:log)
        f.seekToEndOfFile()
        p.standardOutput=f
        p.standardError=f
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
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool{true}
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply {
        if children.isEmpty || closing {return .terminateNow}
        closing=true
        Task {
            var safe=false
            do {
                let (data,_) = try await URLSession.shared.data(from:URL(string:"http://127.0.0.1:8188/api/queue")!)
                let (models,_) = try await URLSession.shared.data(from:page.appendingPathComponent("models"))
                if let q=try JSONSerialization.jsonObject(with:data) as? [String:[Any]],let m=try JSONSerialization.jsonObject(with:models) as? [String:Any] {
                    safe=q.values.allSatisfy{$0.isEmpty} && m["transfer"] is NSNull
                }
            }catch{}
            if safe { for child in children.reversed() where child.isRunning {child.terminate()} }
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
        a.addButton(withTitle:"Tiếp tục")
        a.addButton(withTitle:"Hủy")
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
