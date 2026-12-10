import Foundation
import UniformTypeIdentifiers
import WebKit

/// Serves the app to its own web view, with no network involved:
///   journal://app/api/...   answered by the engine (JournalEngine)
///   journal://app/...       the journal's screens, from the app bundle's "web" folder
final class JournalSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "journal"
    static let home = URL(string: "journal://app/")!

    private var live = Set<ObjectIdentifier>()   // tasks the web view still wants; main thread only
    private let webRoot: URL = (Bundle.main.resourceURL ?? Bundle.main.bundleURL).appendingPathComponent("web", isDirectory: true)

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        live.insert(ObjectIdentifier(task as AnyObject))

        if url.path.hasPrefix("/api/") {
            let request = task.request
            // Keep the path and query exactly as the page sent them (percent-encoding included).
            var target = url.path
            if let components = URLComponents(url: url, resolvingAgainstBaseURL: false) {
                target = components.percentEncodedPath
                if let query = components.percentEncodedQuery, !query.isEmpty { target += "?" + query }
            }
            JournalEngine.shared.handle(
                method: request.httpMethod ?? "GET",
                url: target,
                headers: request.allHTTPHeaderFields ?? [:],
                body: JournalSchemeHandler.body(of: request)
            ) { response in
                DispatchQueue.main.async {
                    var headers = response.headers
                    headers["cache-control"] = "no-store"
                    self.finish(task, url: url, status: response.status, headers: headers, body: response.body)
                }
            }
            return
        }

        serveFile(for: url, task: task)
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        live.remove(ObjectIdentifier(task as AnyObject))
    }

    /// Sends the answer, unless the web view has already given up on this request.
    private func finish(_ task: WKURLSchemeTask, url: URL, status: Int, headers: [String: String], body: Data) {
        guard live.remove(ObjectIdentifier(task as AnyObject)) != nil else { return }
        var fields = headers
        fields["content-length"] = String(body.count)
        guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: fields) else {
            task.didFailWithError(URLError(.badServerResponse))
            return
        }
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    private func serveFile(for url: URL, task: WKURLSchemeTask) {
        let index = webRoot.appendingPathComponent("index.html")
        var file = index
        let path = url.path
        if path != "/" && !path.isEmpty {
            let candidate = webRoot.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
            var isDirectory: ObjCBool = false
            let inside = candidate.path.hasPrefix(webRoot.standardizedFileURL.path + "/")
            if inside, FileManager.default.fileExists(atPath: candidate.path, isDirectory: &isDirectory), !isDirectory.boolValue {
                file = candidate
            } else if !candidate.pathExtension.isEmpty {
                // A missing asset is a real 404; a missing page is a screen inside the app (below).
                finish(task, url: url, status: 404, headers: ["content-type": "text/plain; charset=utf-8"], body: Data("Not found".utf8))
                return
            }
        }
        guard let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            finish(task, url: url, status: 500, headers: ["content-type": "text/plain; charset=utf-8"], body: Data("The app's screens are missing from this build.".utf8))
            return
        }
        var headers = ["content-type": JournalSchemeHandler.mimeType(for: file)]
        headers["cache-control"] = file == index ? "no-store" : "max-age=31536000, immutable"
        finish(task, url: url, status: 200, headers: headers, body: data)
    }

    private static func mimeType(for file: URL) -> String {
        switch file.pathExtension.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "woff2": return "font/woff2"
        default: return UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        }
    }

    private static func body(of request: URLRequest) -> Data? {
        if let data = request.httpBody { return data }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        let size = 64 * 1024
        let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: size)
        defer { buffer.deallocate() }
        while stream.hasBytesAvailable {
            let read = stream.read(buffer, maxLength: size)
            if read <= 0 { break }
            data.append(buffer, count: read)
        }
        return data
    }
}
