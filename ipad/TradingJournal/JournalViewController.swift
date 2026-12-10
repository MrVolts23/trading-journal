import UIKit
import UniformTypeIdentifiers
import WebKit

/// The whole app is one screen: a web view showing the journal, served from inside the app.
final class JournalViewController: UIViewController {
    /// In landscape, smaller iPads are a little narrower than the journal's desktop layout wants.
    /// The page is laid out at this width and scaled to fit, so tables and cards are not cut off.
    private static let comfortableDesktopWidth: CGFloat = 1366
    /// The sidebar takes a fair share of that, so even a 13-inch iPad cuts off the small print on
    /// the dashboard cards at natural size. Landscape is laid out this much wider than the screen
    /// (never narrower than the width above) and scaled down to fit.
    private static let landscapeRoom: CGFloat = 1.12
    /// Wider than this (an external display) the page has all the room it needs at natural size.
    private static let roomyFrom: CGFloat = 1600
    /// From this width up the journal shows its desktop layout (sidebar); below it, the touch layout.
    private static let desktopLayoutFrom: CGFloat = 1024
    /// A 13-inch iPad held upright is exactly 1024 wide, which the page would take for a desktop.
    /// Upright it is laid out at this width instead, so it gets the touch layout like other iPads.
    private static let uprightTouchWidth: CGFloat = 960

    private let schemeHandler = JournalSchemeHandler()
    private var webView: WKWebView!
    private var lightTheme = false
    private var appliedViewport = ""
    private var pendingImportId: String?
    private var downloadTargets: [ObjectIdentifier: URL] = [:]

    private static let darkBackground = UIColor(red: 0x11 / 255, green: 0x11 / 255, blue: 0x11 / 255, alpha: 1)
    private static let lightBackground = UIColor.white

    override var preferredStatusBarStyle: UIStatusBarStyle { lightTheme ? .darkContent : .lightContent }
    override var prefersHomeIndicatorAutoHidden: Bool { true }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = JournalViewController.darkBackground

        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(schemeHandler, forURLScheme: JournalSchemeHandler.scheme)
        configuration.allowsInlineMediaPlayback = true
        configuration.userContentController.add(MessageRelay(self), name: "journal")

        let info = Bundle.main.infoDictionary ?? [:]
        let about: [String: Any] = [
            "platform": "ipad",
            "version": info["CFBundleShortVersionString"] as? String ?? "",
            "build": info["CFBundleVersion"] as? String ?? "",
        ]
        let aboutJSON = JournalViewController.json(about)
        configuration.userContentController.addUserScript(WKUserScript(
            source: "window.__TJ_STANDALONE__ = \(aboutJSON);",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))

        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.allowsLinkPreview = false
        webView.allowsBackForwardNavigationGestures = false
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])

        JournalEngine.shared.start { problem in
            DispatchQueue.main.async {
                self.webView.load(URLRequest(url: JournalSchemeHandler.home))
                if let problem = problem { self.tell("The journal could not start", problem) }
            }
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        fitViewport()
    }

    // MARK: Layout width

    /// Portrait and split-screen widths use the journal's touch layout at natural size. Landscape
    /// widths that are a bit short of the desktop layout are scaled to fit it.
    private func fitViewport() {
        guard let webView = webView else { return }
        let width = webView.bounds.width
        guard width > 0 else { return }
        let content: String
        if width >= JournalViewController.desktopLayoutFrom && width < webView.bounds.height {
            content = "width=\(Int(JournalViewController.uprightTouchWidth)), viewport-fit=cover, user-scalable=no"
        } else if width >= JournalViewController.desktopLayoutFrom && width < JournalViewController.roomyFrom {
            let layout = max(JournalViewController.comfortableDesktopWidth, (width * JournalViewController.landscapeRoom).rounded())
            content = "width=\(Int(layout)), viewport-fit=cover, user-scalable=no"
        } else {
            content = "width=device-width, initial-scale=1.0, maximum-scale=1.0, viewport-fit=cover"
        }
        applyViewport(content)
    }

    private func applyViewport(_ content: String) {
        if content == appliedViewport { return }
        appliedViewport = content
        let script = "(function(){var m=document.querySelector('meta[name=viewport]');if(m&&m.getAttribute('content')!==\(JournalViewController.json(content))){m.setAttribute('content',\(JournalViewController.json(content)));}})();"
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    // MARK: Talking with the page

    /// Answers a request the page made with askNative() (frontend/src/lib/nativeBridge.js).
    private func reply(_ id: String?, _ fields: [String: Any]) {
        guard let id = id else { return }
        var detail = fields
        detail["id"] = id
        let script = "window.dispatchEvent(new CustomEvent('journal-native',{detail:\(JournalViewController.json(detail))}));"
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    fileprivate func received(_ body: Any) {
        guard let message = body as? [String: Any] else { return }
        if let theme = message["theme"] as? String {
            lightTheme = theme == "light"
            view.backgroundColor = lightTheme ? JournalViewController.lightBackground : JournalViewController.darkBackground
            setNeedsStatusBarAppearanceUpdate()
        }
        let id = message["id"] as? String
        switch message["action"] as? String {
        case "journalInfo":
            JournalEngine.shared.info { info in
                DispatchQueue.main.async {
                    var fields: [String: Any] = ["ok": true, "sizeBytes": info.sizeBytes]
                    if let modified = info.modified { fields["modified"] = Int(modified.timeIntervalSince1970 * 1000) }
                    if let trades = info.trades { fields["trades"] = trades }
                    self.reply(id, fields)
                }
            }
        case "exportJournal":
            JournalEngine.shared.exportCopy { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let file):
                        self.share(file) { completed in self.reply(id, completed ? ["ok": true] : ["ok": false, "cancelled": true]) }
                    case .failure(let error):
                        self.reply(id, ["ok": false, "error": error.localizedDescription])
                    }
                }
            }
        case "importJournal":
            if let waiting = pendingImportId { reply(waiting, ["ok": false, "cancelled": true]) }
            pendingImportId = id
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
            picker.delegate = self
            picker.allowsMultipleSelection = false
            present(picker, animated: true)
        default:
            break
        }
    }

    // MARK: Helpers

    private static func json(_ value: Any) -> String {
        let wrapped = (try? JSONSerialization.data(withJSONObject: [value])) ?? Data("[null]".utf8)
        let text = String(decoding: wrapped, as: UTF8.self)
        return String(text.dropFirst().dropLast())   // unwrap the one-item array: works for strings too
    }

    private func tell(_ title: String, _ message: String) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        topPresenter.present(alert, animated: true)
    }

    private var topPresenter: UIViewController {
        var top: UIViewController = self
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }

    /// Opens the iPad's share sheet for a file (save to Files, AirDrop, mail...).
    private func share(_ file: URL, done: ((Bool) -> Void)? = nil) {
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, completed, _, _ in done?(completed) }
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = view
            popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            popover.permittedArrowDirections = []
        }
        topPresenter.present(sheet, animated: true)
    }

    private static func temporaryFile(named name: String) -> URL {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("out-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let safe = name.replacingOccurrences(of: "/", with: "-").trimmingCharacters(in: .whitespacesAndNewlines)
        return folder.appendingPathComponent(safe.isEmpty ? "download" : safe)
    }

    /// A link that asks the engine for a file (the trade log's "Export CSV"): fetch it and share it.
    private func shareEngineFile(_ url: URL) {
        var target = url.path
        if let components = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            target = components.percentEncodedPath
            if let query = components.percentEncodedQuery, !query.isEmpty { target += "?" + query }
        }
        JournalEngine.shared.handle(method: "GET", url: target, headers: [:], body: nil) { response in
            DispatchQueue.main.async {
                guard response.status == 200 else {
                    self.tell("Export failed", "The journal could not make that file.")
                    return
                }
                var name = url.lastPathComponent
                if let disposition = response.headers["content-disposition"],
                   let range = disposition.range(of: "filename=") {
                    name = disposition[range.upperBound...].trimmingCharacters(in: CharacterSet(charactersIn: "\"; "))
                } else if name == "csv" {
                    name = "trades.csv"
                }
                let file = JournalViewController.temporaryFile(named: name)
                do {
                    try response.body.write(to: file)
                    self.share(file)
                } catch {
                    self.tell("Export failed", error.localizedDescription)
                }
            }
        }
    }
}

/// WKUserContentController keeps its handlers alive, so it gets this go-between instead of the
/// view controller itself.
private final class MessageRelay: NSObject, WKScriptMessageHandler {
    private weak var owner: JournalViewController?
    init(_ owner: JournalViewController) { self.owner = owner }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        owner?.received(message.body)
    }
}

// MARK: - Replacing the journal with a file

extension JournalViewController: UIDocumentPickerDelegate {
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        let id = pendingImportId
        pendingImportId = nil
        guard let file = urls.first else {
            reply(id, ["ok": false, "cancelled": true])
            return
        }
        JournalEngine.shared.replaceJournal(with: file) { problem in
            DispatchQueue.main.async {
                if let problem = problem {
                    self.reply(id, ["ok": false, "error": problem])
                } else {
                    self.reply(id, ["ok": true])
                }
            }
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        reply(pendingImportId, ["ok": false, "cancelled": true])
        pendingImportId = nil
    }
}

// MARK: - Navigation, downloads and links

extension JournalViewController: WKNavigationDelegate, WKDownloadDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
        let scheme = (url.scheme ?? "").lowercased()

        if navigationAction.shouldPerformDownload { return decisionHandler(.download) }   // <a download> (exports, flipped charts)

        if scheme == JournalSchemeHandler.scheme {
            if url.path.hasPrefix("/api/") && navigationAction.targetFrame?.isMainFrame != false {
                shareEngineFile(url)            // never navigate the app itself to a raw data answer
                return decisionHandler(.cancel)
            }
            return decisionHandler(.allow)
        }
        if scheme == "blob" || scheme == "data" || scheme == "about" { return decisionHandler(.allow) }
        if ["http", "https", "mailto", "tel"].contains(scheme) {
            if navigationAction.targetFrame?.isMainFrame == false { return decisionHandler(.allow) }   // embedded videos
            UIApplication.shared.open(url)      // real web links open in Safari, not inside the journal
            return decisionHandler(.cancel)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let file = JournalViewController.temporaryFile(named: suggestedFilename)
        downloadTargets[ObjectIdentifier(download)] = file
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let file = downloadTargets.removeValue(forKey: ObjectIdentifier(download)) { share(file) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloadTargets.removeValue(forKey: ObjectIdentifier(download))
        tell("Download failed", error.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        appliedViewport = ""   // a fresh page has the stock viewport again
        fitViewport()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.load(URLRequest(url: JournalSchemeHandler.home))   // iPadOS reclaimed the page's memory; bring it back
    }
}

// MARK: - Things a page normally asks the browser for

extension JournalViewController: WKUIDelegate {
    /// window.open(): the journal uses it for "Export CSV" and for outside links.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = navigationAction.request.url else { return nil }
        if url.scheme == JournalSchemeHandler.scheme {
            if url.path.hasPrefix("/api/") { shareEngineFile(url) } else { webView.load(URLRequest(url: url)) }
        } else if ["http", "https", "mailto"].contains((url.scheme ?? "").lowercased()) {
            UIApplication.shared.open(url)
        }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        topPresenter.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        topPresenter.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(alert.textFields?.first?.text) })
        topPresenter.present(alert, animated: true)
    }
}
