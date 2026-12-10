import Foundation
import JavaScriptCore

/// The journal's engine: the same backend code the Mac app runs (bundled as engine.js), running
/// here inside JavaScriptCore with the journal's SQLite file underneath.
///
/// All JavaScript and all database work happens on one private queue. Callers hand requests in
/// from any thread and get their answer back on that queue.
final class JournalEngine {
    static let shared = JournalEngine()

    struct Response {
        let status: Int
        let headers: [String: String]
        let body: Data

        static func failure(_ status: Int, _ message: String) -> Response {
            let body = (try? JSONSerialization.data(withJSONObject: ["error": message])) ?? Data()
            return Response(status: status, headers: ["content-type": "application/json; charset=utf-8"], body: body)
        }
    }

    let queue = DispatchQueue(label: "com.tradingjournal.engine", qos: .userInitiated)
    private var context: JSContext?
    private var store: SQLiteStore?
    private var timers: [Int: JSValue] = [:]
    private var timerSequence = 0
    private var generation = 0
    private var bootError: String?

    private init() {}

    // MARK: Starting and stopping

    /// Opens the journal and boots the engine. `completion` gets nil, or what went wrong.
    func start(completion: @escaping (String?) -> Void) {
        queue.async {
            let problem = self.boot()
            completion(problem)
        }
    }

    private func boot() -> String? {
        shutDown()
        generation += 1
        bootError = nil
        do {
            try FileManager.default.createDirectory(at: JournalFiles.documents, withIntermediateDirectories: true)
            store = try SQLiteStore(path: JournalFiles.database.path)
        } catch let error as SQLiteStore.OpenError {
            bootError = "The journal file could not be opened: \(error.message)"
            return bootError
        } catch {
            bootError = "The journal file could not be opened: \(error.localizedDescription)"
            return bootError
        }

        guard let url = Bundle.main.url(forResource: "engine", withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8) else {
            bootError = "The app is missing its engine (engine.js)."
            return bootError
        }
        guard let context = JSContext() else {
            bootError = "JavaScript could not start."
            return bootError
        }
        context.name = "Journal engine"
        if #available(iOS 16.4, *) { context.isInspectable = true }
        self.context = context
        installNative(in: context)

        context.evaluateScript(source, withSourceURL: URL(string: "engine.js"))
        if let thrown = takeException() {
            bootError = "The engine failed to load: \(thrown)"
            return bootError
        }
        let result = context.objectForKeyedSubscript("JournalEngine")?.invokeMethod("boot", withArguments: [])
        if let thrown = takeException() {
            bootError = "The engine failed to start: \(thrown)"
            return bootError
        }
        if result?.forProperty("ok")?.toBool() != true {
            bootError = "The journal could not be prepared: \(result?.forProperty("error")?.toString() ?? "unknown error")"
            return bootError
        }
        return nil
    }

    private func shutDown() {
        timers.removeAll()
        context = nil
        store?.close()
        store = nil
    }

    private func takeException() -> String? {
        guard let context = context, let thrown = context.exception else { return nil }
        context.exception = nil
        let stack = thrown.forProperty("stack")?.toString() ?? ""
        let text = thrown.toString() ?? "unknown error"
        NSLog("[engine] exception: %@\n%@", text, stack)
        return text
    }

    // MARK: What the engine can ask of the app (window.__native in engine.js)

    private func installNative(in context: JSContext) {
        guard let native = JSValue(newObjectIn: context) else { return }
        let myGeneration = generation

        let log: @convention(block) (String, String) -> Void = { level, message in
            NSLog("[engine %@] %@", level, message)
        }
        let uuid: @convention(block) () -> String = { UUID().uuidString }

        let sqliteExec: @convention(block) (String) -> Any = { [weak self] sql in
            guard let store = self?.store else { return ["error": "the journal file is closed"] }
            if let problem = store.exec(sql) { return ["error": problem] }
            return NSNull()
        }
        let sqliteRun: @convention(block) (String, JSValue) -> Any = { [weak self] sql, params in
            guard let store = self?.store else { return ["error": "the journal file is closed"] }
            var bound: Any?
            if params.isArray { bound = params.toArray() }
            else if params.isObject { bound = params.toDictionary() }
            return store.run(sql, params: bound)
        }
        let sqliteFunction: @convention(block) (String, JSValue) -> Void = { [weak self] name, function in
            self?.store?.createFunction(name: name, function: function)
        }

        let setTimeout: @convention(block) (JSValue, Double) -> Int = { [weak self] function, milliseconds in
            guard let self = self else { return 0 }
            self.timerSequence += 1
            let id = self.timerSequence
            self.timers[id] = function
            let delay = max(0, milliseconds.isFinite ? milliseconds : 0) / 1000
            self.queue.asyncAfter(deadline: .now() + delay) { [weak self] in
                guard let self = self, self.generation == myGeneration, let function = self.timers.removeValue(forKey: id) else { return }
                function.call(withArguments: [])
                _ = self.takeException()
            }
            return id
        }
        let clearTimeout: @convention(block) (Int) -> Void = { [weak self] id in
            self?.timers.removeValue(forKey: id)
        }

        let httpGet: @convention(block) (String, JSValue, Double, JSValue) -> Void = { [weak self] address, headers, timeout, callback in
            guard let self = self else { return }
            guard let url = URL(string: address), url.scheme == "https" else {
                callback.call(withArguments: ["Bad address", 0, ""])
                return
            }
            var request = URLRequest(url: url)
            request.timeoutInterval = max(1, timeout / 1000)
            if let fields = headers.toDictionary() as? [String: Any] {
                for (key, value) in fields { request.setValue("\(value)", forHTTPHeaderField: key) }
            }
            URLSession.shared.dataTask(with: request) { data, response, error in
                self.queue.async {
                    guard self.generation == myGeneration else { return }
                    if let error = error {
                        callback.call(withArguments: [error.localizedDescription, 0, ""])
                    } else {
                        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                        let text = data.map { String(decoding: $0, as: UTF8.self) } ?? ""
                        callback.call(withArguments: [NSNull(), status, text])
                    }
                    _ = self.takeException()
                }
            }.resume()
        }

        // Swift closures have to be handed over as Objective-C blocks for JavaScript to see functions.
        native.setObject(unsafeBitCast(log, to: AnyObject.self), forKeyedSubscript: "log" as NSString)
        native.setObject(unsafeBitCast(uuid, to: AnyObject.self), forKeyedSubscript: "uuid" as NSString)
        native.setObject(unsafeBitCast(sqliteExec, to: AnyObject.self), forKeyedSubscript: "sqliteExec" as NSString)
        native.setObject(unsafeBitCast(sqliteRun, to: AnyObject.self), forKeyedSubscript: "sqliteRun" as NSString)
        native.setObject(unsafeBitCast(sqliteFunction, to: AnyObject.self), forKeyedSubscript: "sqliteFunction" as NSString)
        native.setObject(unsafeBitCast(setTimeout, to: AnyObject.self), forKeyedSubscript: "setTimeout" as NSString)
        native.setObject(unsafeBitCast(clearTimeout, to: AnyObject.self), forKeyedSubscript: "clearTimeout" as NSString)
        native.setObject(unsafeBitCast(httpGet, to: AnyObject.self), forKeyedSubscript: "httpGet" as NSString)
        context.setObject(native, forKeyedSubscript: "__native" as NSString)
    }

    // MARK: Requests from the screens

    /// Answers one /api request. `completion` runs on the engine's queue, exactly once.
    func handle(method: String, url: String, headers: [String: String], body: Data?, completion: @escaping (Response) -> Void) {
        queue.async {
            if let problem = self.bootError {
                completion(.failure(503, problem))
                return
            }
            guard let context = self.context, let engine = context.objectForKeyedSubscript("JournalEngine"), !engine.isUndefined else {
                completion(.failure(503, "The journal is still starting. Try again in a moment."))
                return
            }

            var request: [String: Any] = ["method": method, "url": url, "headers": headers]
            if let body = body, !body.isEmpty {
                let type = (headers.first { $0.key.lowercased() == "content-type" }?.value ?? "").lowercased()
                if type.contains("json") || type.hasPrefix("text/") || type.contains("urlencoded") {
                    request["bodyText"] = String(decoding: body, as: UTF8.self)
                } else {
                    request["bodyBase64"] = body.base64EncodedString()
                }
            }

            var answered = false
            let reply: @convention(block) (JSValue) -> Void = { out in
                guard !answered else { return }
                answered = true
                let status = Int(out.forProperty("status")?.toInt32() ?? 500)
                var fields: [String: String] = [:]
                if let raw = out.forProperty("headers")?.toDictionary() {
                    for (key, value) in raw { fields["\(key)"] = "\(value)" }
                }
                let text = out.forProperty("bodyText")?.toString() ?? ""
                completion(Response(status: status, headers: fields, body: Data(text.utf8)))
            }
            guard let callback = JSValue(object: unsafeBitCast(reply, to: AnyObject.self), in: context) else {
                completion(.failure(500, "The journal could not take the request."))
                return
            }
            engine.invokeMethod("handle", withArguments: [request, callback])
            if let thrown = self.takeException(), !answered {
                answered = true
                completion(.failure(500, thrown))
            }
        }
    }

    // MARK: The journal file itself

    struct Info {
        let sizeBytes: Int
        let modified: Date?
        let trades: Int?
    }

    func info(completion: @escaping (Info) -> Void) {
        queue.async {
            let values = try? JournalFiles.database.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
            let trades = self.store?.scalarInt("SELECT COUNT(*) FROM trades")
            completion(Info(sizeBytes: values?.fileSize ?? 0, modified: values?.contentModificationDate, trades: trades))
        }
    }

    /// Writes a copy of the journal that is safe to share. Returns the copy's location.
    func exportCopy(completion: @escaping (Result<URL, Error>) -> Void) {
        queue.async {
            do {
                _ = self.store?.exec("PRAGMA wal_checkpoint(TRUNCATE)")
                let folder = FileManager.default.temporaryDirectory.appendingPathComponent("export-\(UUID().uuidString)", isDirectory: true)
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let copy = folder.appendingPathComponent("Trading Journal backup \(JournalFiles.stamp()).db")
                try FileManager.default.copyItem(at: JournalFiles.database, to: copy)
                completion(.success(copy))
            } catch {
                completion(.failure(error))
            }
        }
    }

    /// Replaces the journal with another journal file. The journal being replaced is kept in
    /// Backups. If the new file turns out not to work, the old journal is put back.
    /// `completion` gets nil on success, or a plain-English reason.
    func replaceJournal(with source: URL, completion: @escaping (String?) -> Void) {
        queue.async {
            let manager = FileManager.default
            guard JournalFiles.looksLikeDatabase(source) else {
                completion("That file is not a Trading Journal file.")
                return
            }
            // Look inside before touching anything: it has to be a journal, not some other database.
            do {
                let probe = try SQLiteStore(path: source.path)
                let hasTrades = probe.scalarInt("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'trades'") ?? 0
                probe.close()
                JournalFiles.removeSidecars(of: source)
                if hasTrades == 0 {
                    completion("That file is a database, but not a Trading Journal.")
                    return
                }
            } catch {
                completion("That file could not be opened.")
                return
            }

            self.shutDown()
            let live = JournalFiles.database
            let backup = JournalFiles.backups.appendingPathComponent("journal before replace \(JournalFiles.stamp()).db")
            do {
                try manager.createDirectory(at: JournalFiles.backups, withIntermediateDirectories: true)
                if manager.fileExists(atPath: live.path) { try manager.moveItem(at: live, to: backup) }
                JournalFiles.removeSidecars(of: live)
                try manager.copyItem(at: source, to: live)
            } catch {
                if !manager.fileExists(atPath: live.path), manager.fileExists(atPath: backup.path) {
                    try? manager.moveItem(at: backup, to: live)
                }
                _ = self.boot()
                completion("The file could not be copied in: \(error.localizedDescription)")
                return
            }

            if let problem = self.boot() {
                // Put the old journal back.
                self.shutDown()
                try? manager.removeItem(at: live)
                JournalFiles.removeSidecars(of: live)
                if manager.fileExists(atPath: backup.path) { try? manager.moveItem(at: backup, to: live) }
                _ = self.boot()
                completion("That journal could not be used, so nothing was changed. (\(problem))")
                return
            }
            JournalFiles.pruneBackups()
            completion(nil)
        }
    }
}
