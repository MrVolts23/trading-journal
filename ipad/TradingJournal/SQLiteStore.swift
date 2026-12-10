import Foundation
import JavaScriptCore
import SQLite3

/// The journal's database file, opened with the SQLite that ships in iPadOS.
///
/// The engine (JavaScript) reaches it through two calls, `exec` and `run`, which mirror what
/// ipad/engine/src/shims/better-sqlite3.js expects. Everything here runs on the engine's queue.
final class SQLiteStore {
    private var db: OpaquePointer?
    private var statements: [String: OpaquePointer] = [:]
    private var functions: [FunctionBox] = []
    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    struct OpenError: Error { let message: String }

    init(path: String) throws {
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
        if sqlite3_open_v2(path, &db, flags, nil) != SQLITE_OK {
            let message = db.map { String(cString: sqlite3_errmsg($0)) } ?? "could not open the journal file"
            sqlite3_close_v2(db)
            db = nil
            throw OpenError(message: message)
        }
        sqlite3_busy_timeout(db, 5000)
    }

    deinit { close() }

    func close() {
        for (_, statement) in statements { sqlite3_finalize(statement) }
        statements.removeAll()
        if let db = db { sqlite3_close_v2(db) }
        db = nil
        functions.removeAll()
    }

    private var lastError: String {
        db.map { String(cString: sqlite3_errmsg($0)) } ?? "the journal file is closed"
    }

    /// Runs one or more statements with no parameters. Returns an error message, or nil.
    func exec(_ sql: String) -> String? {
        guard let db = db else { return "the journal file is closed" }
        var message: UnsafeMutablePointer<CChar>?
        if sqlite3_exec(db, sql, nil, nil, &message) != SQLITE_OK {
            let text = message.map { String(cString: $0) } ?? lastError
            sqlite3_free(message)
            return text
        }
        return nil
    }

    /// Runs one statement. `params` is nil, an array (positional) or a dictionary (named).
    /// Returns { columns, rows, changes, lastInsertRowid } or { error }.
    func run(_ sql: String, params: Any?) -> [String: Any] {
        guard let db = db else { return ["error": "the journal file is closed"] }

        var statement = statements[sql]
        if statement == nil {
            var prepared: OpaquePointer?
            if sqlite3_prepare_v2(db, sql, -1, &prepared, nil) != SQLITE_OK { return ["error": lastError] }
            guard let prepared = prepared else {   // nothing but whitespace or comments
                return ["columns": [String](), "rows": [[Any]](), "changes": 0, "lastInsertRowid": 0]
            }
            if statements.count > 400 {            // dynamic SQL (filters) can grow the cache; start over
                for (_, old) in statements { sqlite3_finalize(old) }
                statements.removeAll()
            }
            statements[sql] = prepared
            statement = prepared
        }
        guard let stmt = statement else { return ["error": "could not prepare the statement"] }
        defer {
            sqlite3_reset(stmt)
            sqlite3_clear_bindings(stmt)
        }

        if let problem = bind(stmt, params) { return ["error": problem] }

        let columnCount = Int(sqlite3_column_count(stmt))
        var columns: [String] = []
        columns.reserveCapacity(columnCount)
        for i in 0..<columnCount { columns.append(String(cString: sqlite3_column_name(stmt, Int32(i)))) }

        var rows: [[Any]] = []
        while true {
            let code = sqlite3_step(stmt)
            if code == SQLITE_ROW {
                var row: [Any] = []
                row.reserveCapacity(columnCount)
                for i in 0..<columnCount { row.append(SQLiteStore.columnValue(stmt, Int32(i))) }
                rows.append(row)
            } else if code == SQLITE_DONE {
                break
            } else {
                return ["error": lastError]
            }
        }
        return [
            "columns": columns,
            "rows": rows,
            "changes": Int(sqlite3_changes(db)),
            "lastInsertRowid": NSNumber(value: sqlite3_last_insert_rowid(db)),
        ]
    }

    private func bind(_ stmt: OpaquePointer, _ params: Any?) -> String? {
        let count = Int(sqlite3_bind_parameter_count(stmt))
        guard count > 0 else { return nil }
        if let list = params as? [Any] {
            if list.count != count { return "Expected \(count) values but got \(list.count)" }
            for (i, value) in list.enumerated() {
                if let problem = bindValue(stmt, Int32(i + 1), value) { return problem }
            }
            return nil
        }
        if let named = params as? [String: Any] {
            for i in 1...count {
                guard let raw = sqlite3_bind_parameter_name(stmt, Int32(i)) else {
                    return "This statement mixes named and unnamed values"
                }
                let name = String(String(cString: raw).dropFirst())   // drop the @ : or $
                guard let value = named[name] else { return "Missing named parameter \"\(name)\"" }
                if let problem = bindValue(stmt, Int32(i), value) { return problem }
            }
            return nil
        }
        return "Expected \(count) values but got none"
    }

    private func bindValue(_ stmt: OpaquePointer, _ index: Int32, _ value: Any) -> String? {
        var code = SQLITE_OK
        if value is NSNull {
            code = sqlite3_bind_null(stmt, index)
        } else if let text = value as? String {
            code = sqlite3_bind_text(stmt, index, text, -1, SQLiteStore.transient)
        } else if let number = value as? NSNumber {
            let d = number.doubleValue
            // Whole numbers go in as integers, as they do on the Mac.
            if d.isFinite, d == d.rounded(), abs(d) < 9_007_199_254_740_992 {
                code = sqlite3_bind_int64(stmt, index, Int64(d))
            } else {
                code = sqlite3_bind_double(stmt, index, d)
            }
        } else {
            return "The journal can only store numbers, text and empty values"
        }
        return code == SQLITE_OK ? nil : lastError
    }

    private static func columnValue(_ stmt: OpaquePointer, _ index: Int32) -> Any {
        switch sqlite3_column_type(stmt, index) {
        case SQLITE_INTEGER:
            return NSNumber(value: sqlite3_column_int64(stmt, index))
        case SQLITE_FLOAT:
            return NSNumber(value: sqlite3_column_double(stmt, index))
        case SQLITE_TEXT:
            guard let bytes = sqlite3_column_text(stmt, index) else { return NSNull() }
            let length = Int(sqlite3_column_bytes(stmt, index))
            return String(decoding: UnsafeBufferPointer(start: bytes, count: length), as: UTF8.self)
        case SQLITE_BLOB:
            guard let bytes = sqlite3_column_blob(stmt, index) else { return NSNull() }
            return Data(bytes: bytes, count: Int(sqlite3_column_bytes(stmt, index))).base64EncodedString()
        default:
            return NSNull()
        }
    }

    /// A single whole number from the database (counts), or nil.
    func scalarInt(_ sql: String) -> Int? {
        let result = run(sql, params: nil)
        guard let rows = result["rows"] as? [[Any]], let first = rows.first?.first as? NSNumber else { return nil }
        return first.intValue
    }

    // MARK: SQL functions written in JavaScript (market_day and friends)

    private final class FunctionBox {
        let function: JSValue
        init(_ function: JSValue) { self.function = function }
    }

    func createFunction(name: String, function: JSValue) {
        guard let db = db else { return }
        let box = FunctionBox(function)
        functions.append(box)   // keeps the box alive for as long as the database is open
        let pointer = Unmanaged.passUnretained(box).toOpaque()
        sqlite3_create_function_v2(db, name, -1, SQLITE_UTF8 | SQLITE_DETERMINISTIC, pointer, { context, argc, argv in
            guard let context = context, let user = sqlite3_user_data(context) else { return }
            let box = Unmanaged<FunctionBox>.fromOpaque(user).takeUnretainedValue()
            var arguments: [Any] = []
            for i in 0..<Int(argc) {
                guard let value = argv?[i] else { arguments.append(NSNull()); continue }
                switch sqlite3_value_type(value) {
                case SQLITE_INTEGER: arguments.append(NSNumber(value: sqlite3_value_int64(value)))
                case SQLITE_FLOAT: arguments.append(NSNumber(value: sqlite3_value_double(value)))
                case SQLITE_TEXT:
                    if let bytes = sqlite3_value_text(value) {
                        let length = Int(sqlite3_value_bytes(value))
                        arguments.append(String(decoding: UnsafeBufferPointer(start: bytes, count: length), as: UTF8.self))
                    } else {
                        arguments.append(NSNull())
                    }
                default: arguments.append(NSNull())
                }
            }
            let jsContext = box.function.context
            let result = box.function.call(withArguments: arguments)
            if let thrown = jsContext?.exception {
                jsContext?.exception = nil
                sqlite3_result_error(context, thrown.toString() ?? "function failed", -1)
                return
            }
            guard let result = result, !result.isNull, !result.isUndefined else {
                sqlite3_result_null(context)
                return
            }
            if result.isNumber {
                let d = result.toDouble()
                if d.isFinite, d == d.rounded(), abs(d) < 9_007_199_254_740_992 {
                    sqlite3_result_int64(context, Int64(d))
                } else {
                    sqlite3_result_double(context, d)
                }
            } else if result.isBoolean {
                sqlite3_result_int64(context, result.toBool() ? 1 : 0)
            } else {
                let text = result.toString() ?? ""
                sqlite3_result_text(context, text, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
            }
        }, nil, nil, nil)
    }
}
