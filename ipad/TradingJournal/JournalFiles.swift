import Foundation

/// Where the journal lives on the iPad.
///
/// Everything is in the app's Documents folder, which shows up in the Files app under
/// "On My iPad > Trading Journal" and is part of the iPad's normal iCloud/computer backup.
enum JournalFiles {
    static var documents: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    }

    /// The live journal. Same file format as the Mac app's journal.db.
    static var database: URL { documents.appendingPathComponent("journal.db") }

    /// Journals that were replaced by an import are kept here (the newest few).
    static var backups: URL { documents.appendingPathComponent("Backups", isDirectory: true) }

    static let keptBackups = 5

    static func removeSidecars(of url: URL) {
        for suffix in ["-wal", "-shm", "-journal"] {
            try? FileManager.default.removeItem(at: URL(fileURLWithPath: url.path + suffix))
        }
    }

    static func stamp() -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd HH.mm.ss"
        return formatter.string(from: Date())
    }

    static func pruneBackups() {
        let manager = FileManager.default
        guard let files = try? manager.contentsOfDirectory(at: backups, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        let sorted = files.filter { $0.pathExtension == "db" }.sorted {
            let a = (try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let b = (try? $1.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return a > b
        }
        for old in sorted.dropFirst(keptBackups) { try? manager.removeItem(at: old) }
    }

    /// True when the file starts the way every SQLite database does.
    static func looksLikeDatabase(_ url: URL) -> Bool {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return false }
        defer { try? handle.close() }
        let head = handle.readData(ofLength: 16)
        return head == Data("SQLite format 3\u{0}".utf8)
    }
}
