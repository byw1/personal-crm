import Foundation
import SQLite3

/// Reads Messages' database (`~/Library/Messages/chat.db`) and the call
/// history (`~/Library/Application Support/CallHistoryDB/CallHistory.storedata`)
/// read-only, and turns them into what `/api/local/comms/sync` takes.
///
/// Only counts, times, the first line of someone's last unanswered message,
/// and notes you sent yourself leave these files, and only to the CRM server
/// on this Mac. Both files sit behind Full Disk Access.
///
/// Everything here is plain functions on paths, so `--self-test` can run it
/// against small made-up databases.
enum CommsReader {
    static var messagesPath: String { NSHomeDirectory() + "/Library/Messages/chat.db" }
    static var callsPath: String { NSHomeDirectory() + "/Library/Application Support/CallHistoryDB/CallHistory.storedata" }

    enum Access: Equatable {
        case granted
        /// macOS said no: Full Disk Access is off.
        case needsFullDiskAccess
        /// The file isn't there (Messages never set up, or no call history on this Mac).
        case missing

        var label: String {
            switch self {
            case .granted: return "Allowed"
            case .needsFullDiskAccess: return "Needs Full Disk Access"
            case .missing: return "Nothing to read on this Mac"
            }
        }
    }

    /// Opening the file is the only reliable test: macOS answers EPERM without access.
    static func access(_ path: String) -> Access {
        let fd = open(path, O_RDONLY)
        if fd >= 0 { close(fd); return .granted }
        return errno == ENOENT ? .missing : .needsFullDiskAccess
    }

    // MARK: Shapes sent to the server

    struct Day: Codable, Equatable {
        var handle: String
        var day: String
        var channel: String
        var inbound: Int
        var outbound: Int
        var seconds: Int
        var firstOutAt: String?
    }

    struct ThreadRow: Codable, Equatable {
        var handle: String
        var lastInAt: String?
        var lastOutAt: String?
        var lastInKind: String?
        var lastInPreview: String?
    }

    struct Call: Codable, Equatable {
        var id: String
        var handle: String
        var at: String
        var seconds: Int
        var outgoing: Bool
        var answered: Bool
        var video: Bool
    }

    struct Capture: Codable, Equatable {
        var id: String
        var at: String
        var text: String
    }

    struct Payload: Codable {
        var days: [Day] = []
        var threads: [ThreadRow] = []
        var calls: [Call] = []
        var captures: [Capture] = []
    }

    struct SyncResult: Codable, Equatable {
        var days: Int
        var threads: Int
        var touches: Int
        var captures: Int
    }

    enum ReadError: LocalizedError {
        case open(String)
        case query(String)
        var errorDescription: String? {
            switch self {
            case .open(let m): return "Couldn’t open it: \(m)"
            case .query(let m): return "Couldn’t read it: \(m)"
            }
        }
    }

    /// Seconds between 1970 and 2001, Apple's reference date.
    static let appleEpoch: Double = 978_307_200

    // MARK: Messages

    struct MessagesRead {
        var payload: Payload
        /// The highest message ROWID read; the next read starts after it.
        var maxRowID: Int64
    }

    /// Read what changed since `afterRowID`. Whole days are recounted, so the
    /// server can overwrite them. The first read (`afterRowID` 0) counts the
    /// last `backfillDays` days.
    ///
    /// - groups: include group chats of up to this many other people (0: one-to-one only).
    /// - captureAfterRowID: notes to yourself after this ROWID become captures (nil: off).
    static func readMessages(
        path: String = messagesPath,
        afterRowID: Int64,
        backfillDays: Int = 365,
        groups: Int = 0,
        captureAfterRowID: Int64?,
        now: Date = Date()
    ) throws -> MessagesRead {
        let db = try SQLiteDB(path: path)
        let maxRow = try db.int("SELECT IFNULL(MAX(ROWID), 0) FROM message")
        var out = Payload()
        guard maxRow > afterRowID else { return MessagesRead(payload: out, maxRowID: maxRow) }

        let ts = "(CASE WHEN m.date > 100000000000 THEN m.date / 1000000000.0 ELSE m.date END + \(appleEpoch))"
        let since = now.timeIntervalSince1970 - Double(backfillDays) * 86400
        let maxPeople = max(1, groups)
        let me = myHandles(db)

        // Days with something new.
        let days = try db.rows(
            "SELECT DISTINCT date(\(ts), 'unixepoch', 'localtime') FROM message m WHERE m.ROWID > ? AND \(ts) >= ?",
            [.int(afterRowID), .double(since)]
        ).compactMap { $0[0].stringValue }
        let daySet = Set(days)

        if let first = days.min(), let last = days.max() {
            let start = localDayStart(first)?.timeIntervalSince1970 ?? since
            let end = (localDayStart(last)?.timeIntervalSince1970 ?? now.timeIntervalSince1970) + 86400
            // Per handle, per day, per direction. In a group, their messages count
            // for whoever sent them; yours count for everyone in it.
            let rows = try db.rows(
                """
                SELECT h.id, date(\(ts), 'unixepoch', 'localtime') AS d, m.is_from_me, COUNT(*),
                       MIN(CASE WHEN m.is_from_me = 1 THEN \(ts) END)
                FROM message m
                JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
                JOIN chat_handle_join chj ON chj.chat_id = cmj.chat_id
                JOIN handle h ON h.ROWID = chj.handle_id
                WHERE \(ts) >= ? AND \(ts) < ?
                  AND IFNULL(m.associated_message_type, 0) = 0
                  AND IFNULL(m.item_type, 0) = 0
                  AND (m.is_from_me = 1 OR m.handle_id = h.ROWID OR m.handle_id = 0)
                  AND (SELECT COUNT(*) FROM chat_handle_join x WHERE x.chat_id = cmj.chat_id) <= ?
                GROUP BY h.id, d, m.is_from_me
                """,
                [.double(start), .double(end), .int(Int64(maxPeople))]
            )
            var byKey: [String: Day] = [:]
            for r in rows {
                guard let handle = r[0].stringValue, let day = r[1].stringValue, daySet.contains(day) else { continue }
                if me.contains(normalize(handle)) { continue } // notes to yourself aren't a conversation
                let key = handle + "|" + day
                var d = byKey[key] ?? Day(handle: handle, day: day, channel: "message", inbound: 0, outbound: 0, seconds: 0, firstOutAt: nil)
                let n = Int(r[3].intValue ?? 0)
                if r[2].intValue == 1 {
                    d.outbound += n
                    if let t = r[4].doubleValue { d.firstOutAt = iso(t) }
                } else {
                    d.inbound += n
                }
                byKey[key] = d
            }
            out.days = byKey.values.sorted { ($0.day, $0.handle) < ($1.day, $1.handle) }
        }

        // Who wrote last in each one-to-one conversation that moved (last 31 days).
        let moved = try db.rows(
            """
            SELECT DISTINCT h.id FROM message m
            JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
            JOIN chat_handle_join chj ON chj.chat_id = cmj.chat_id
            JOIN handle h ON h.ROWID = chj.handle_id
            WHERE m.ROWID > ? AND \(ts) >= ?
              AND (SELECT COUNT(*) FROM chat_handle_join x WHERE x.chat_id = cmj.chat_id) = 1
            """,
            [.int(afterRowID), .double(now.timeIntervalSince1970 - 31 * 86400)]
        ).compactMap { $0[0].stringValue }.filter { !me.contains(normalize($0)) }
        for handle in Set(moved).sorted() {
            let r = try db.rows(
                """
                SELECT MAX(CASE WHEN m.is_from_me = 0 THEN \(ts) END), MAX(CASE WHEN m.is_from_me = 1 THEN \(ts) END)
                FROM message m
                JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
                JOIN chat_handle_join chj ON chj.chat_id = cmj.chat_id
                JOIN handle h ON h.ROWID = chj.handle_id
                WHERE h.id = ? AND IFNULL(m.associated_message_type, 0) = 0
                  AND (SELECT COUNT(*) FROM chat_handle_join x WHERE x.chat_id = cmj.chat_id) = 1
                """,
                [.text(handle)]
            ).first
            let lastIn = r?[0].doubleValue
            let lastOut = r?[1].doubleValue
            var th = ThreadRow(handle: handle, lastInAt: lastIn.map(iso), lastOutAt: lastOut.map(iso), lastInKind: lastIn == nil ? nil : "message", lastInPreview: nil)
            // Only an unanswered message needs its first line.
            if let i = lastIn, i > (lastOut ?? 0) {
                let msg = try db.rows(
                    """
                    SELECT m.text, m.attributedBody FROM message m
                    JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
                    JOIN chat_handle_join chj ON chj.chat_id = cmj.chat_id
                    JOIN handle h ON h.ROWID = chj.handle_id
                    WHERE h.id = ? AND m.is_from_me = 0 AND IFNULL(m.associated_message_type, 0) = 0
                      AND (SELECT COUNT(*) FROM chat_handle_join x WHERE x.chat_id = cmj.chat_id) = 1
                    ORDER BY m.date DESC LIMIT 1
                    """,
                    [.text(handle)]
                ).first
                th.lastInPreview = (msg?[0].stringValue?.nilIfEmpty ?? msg?[1].blobValue.flatMap(attributedBodyText)).map { String($0.prefix(200)) }
            }
            out.threads.append(th)
        }

        // Notes to yourself.
        if let after = captureAfterRowID, !me.isEmpty {
            let rows = try db.rows(
                """
                SELECT m.guid, \(ts), m.text, m.attributedBody, h.id FROM message m
                JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
                JOIN chat_handle_join chj ON chj.chat_id = cmj.chat_id
                JOIN handle h ON h.ROWID = chj.handle_id
                WHERE m.ROWID > ? AND IFNULL(m.associated_message_type, 0) = 0 AND IFNULL(m.item_type, 0) = 0
                  AND (SELECT COUNT(*) FROM chat_handle_join x WHERE x.chat_id = cmj.chat_id) = 1
                ORDER BY m.ROWID
                """,
                [.int(max(after, afterRowID))]
            )
            for r in rows {
                guard let guid = r[0].stringValue, let t = r[1].doubleValue, let handle = r[4].stringValue,
                      me.contains(normalize(handle)) else { continue }
                guard let text = r[2].stringValue?.nilIfEmpty ?? r[3].blobValue.flatMap(attributedBodyText) else { continue }
                out.captures.append(Capture(id: guid, at: iso(t), text: text))
            }
        }
        return MessagesRead(payload: out, maxRowID: maxRow)
    }

    /// The Mac owner's own phone numbers and emails, from the accounts Messages sends from.
    static func myHandles(_ db: SQLiteDB) -> Set<String> {
        var out = Set<String>()
        let sources = [
            "SELECT DISTINCT account FROM message WHERE is_from_me = 1 AND account IS NOT NULL LIMIT 50",
            "SELECT DISTINCT account_login FROM chat WHERE account_login IS NOT NULL LIMIT 50",
            "SELECT DISTINCT last_addressed_handle FROM chat WHERE last_addressed_handle IS NOT NULL LIMIT 50",
        ]
        for q in sources {
            for r in (try? db.rows(q)) ?? [] {
                guard var v = r[0].stringValue?.nilIfEmpty else { continue }
                // "E:me@icloud.com", "P:+15125550100"
                if v.count > 2, v.dropFirst().first == ":" { v = String(v.dropFirst(2)) }
                let n = normalize(v)
                if !n.isEmpty { out.insert(n) }
            }
        }
        return out
    }

    /// Lowercased email, or a phone's last 10 digits (how the server matches people too).
    static func normalize(_ handle: String) -> String {
        let h = handle.trimmingCharacters(in: .whitespaces)
        if h.contains("@") { return h.lowercased() }
        let digits = h.filter(\.isNumber)
        return digits.count >= 7 ? String(digits.suffix(10)) : ""
    }

    /// Newer macOS keeps a message's text only in `attributedBody`, an archived
    /// NSAttributedString (typedstream). The string follows the "NSString" class
    /// name: a few marker bytes, then its length (one byte, or 0x81 + 2 bytes,
    /// or 0x82 + 4 bytes, little-endian), then UTF-8.
    static func attributedBodyText(_ data: Data) -> String? {
        let bytes = [UInt8](data)
        guard let marker = "NSString".data(using: .utf8).map([UInt8].init),
              let found = firstIndex(of: marker, in: bytes) else { return nil }
        var i = found + marker.count
        // Skip to the '+' (0x2B) that starts the string record.
        while i < bytes.count, bytes[i] != 0x2B { i += 1; if i - found > 32 { return nil } }
        i += 1
        guard i < bytes.count else { return nil }
        var length = 0
        switch bytes[i] {
        case 0x81:
            guard i + 2 < bytes.count else { return nil }
            length = Int(bytes[i + 1]) | Int(bytes[i + 2]) << 8
            i += 3
        case 0x82:
            guard i + 4 < bytes.count else { return nil }
            length = Int(bytes[i + 1]) | Int(bytes[i + 2]) << 8 | Int(bytes[i + 3]) << 16 | Int(bytes[i + 4]) << 24
            i += 5
        default:
            length = Int(bytes[i])
            i += 1
        }
        guard length > 0, i + length <= bytes.count else { return nil }
        return String(bytes: bytes[i ..< i + length], encoding: .utf8)?.nilIfEmpty
    }

    private static func firstIndex(of needle: [UInt8], in hay: [UInt8]) -> Int? {
        guard needle.count <= hay.count else { return nil }
        outer: for i in 0 ... (hay.count - needle.count) {
            for j in 0 ..< needle.count where hay[i + j] != needle[j] { continue outer }
            return i
        }
        return nil
    }

    // MARK: Calls

    struct CallsRead {
        var payload: Payload
        var maxPK: Int64
    }

    /// Calls from the last `backfillDays` days, whenever there's a new one
    /// (call history is small). FaceTime is in the same table: call type 8
    /// is video, 16 audio.
    static func readCalls(
        path: String = callsPath,
        afterPK: Int64,
        backfillDays: Int = 365,
        now: Date = Date()
    ) throws -> CallsRead {
        let db = try SQLiteDB(path: path)
        let maxPK = try db.int("SELECT IFNULL(MAX(Z_PK), 0) FROM ZCALLRECORD")
        var out = Payload()
        guard maxPK > afterPK else { return CallsRead(payload: out, maxPK: maxPK) }
        let since = now.timeIntervalSince1970 - Double(backfillDays) * 86400 - appleEpoch
        let rows = try db.rows(
            """
            SELECT Z_PK, ZUNIQUE_ID, CAST(ZADDRESS AS TEXT), ZDATE, IFNULL(ZDURATION, 0),
                   IFNULL(ZORIGINATED, 0), IFNULL(ZANSWERED, 0), IFNULL(ZCALLTYPE, 1)
            FROM ZCALLRECORD WHERE ZDATE >= ? ORDER BY ZDATE
            """,
            [.double(since)]
        )
        var days: [String: Day] = [:]
        var threads: [String: ThreadRow] = [:]
        let dayFormat = DateFormatter()
        dayFormat.calendar = Calendar(identifier: .gregorian)
        dayFormat.locale = Locale(identifier: "en_US_POSIX")
        dayFormat.dateFormat = "yyyy-MM-dd"
        for r in rows {
            guard let handle = r[2].stringValue?.nilIfEmpty, let date = r[3].doubleValue else { continue }
            let id = r[1].stringValue?.nilIfEmpty ?? "pk-\(r[0].intValue ?? 0)"
            let unix = date + appleEpoch
            let seconds = Int((r[4].doubleValue ?? 0).rounded())
            let outgoing = r[5].intValue == 1
            let answered = r[6].intValue == 1 || seconds > 0
            let type = r[7].intValue ?? 1
            let call = Call(id: id, handle: handle, at: iso(unix), seconds: seconds, outgoing: outgoing, answered: answered, video: type == 8)
            out.calls.append(call)

            let day = dayFormat.string(from: Date(timeIntervalSince1970: unix))
            let key = handle + "|" + day
            var d = days[key] ?? Day(handle: handle, day: day, channel: "call", inbound: 0, outbound: 0, seconds: 0, firstOutAt: nil)
            if outgoing { d.outbound += 1 } else { d.inbound += 1 }
            d.seconds += seconds
            days[key] = d

            // A missed call waits on you; any call you made or picked up answers.
            if unix >= now.timeIntervalSince1970 - 31 * 86400 {
                var th = threads[handle] ?? ThreadRow(handle: handle)
                if outgoing || answered { th.lastOutAt = call.at } else { th.lastInAt = call.at; th.lastInKind = "missed_call" }
                threads[handle] = th
            }
        }
        out.days = days.values.sorted { ($0.day, $0.handle) < ($1.day, $1.handle) }
        out.threads = threads.values.sorted { $0.handle < $1.handle }
        return CallsRead(payload: out, maxPK: maxPK)
    }

    // MARK: Helpers

    static func iso(_ unix: Double) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.string(from: Date(timeIntervalSince1970: unix))
    }

    static func localDayStart(_ day: String) -> Date? {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .current
        f.dateFormat = "yyyy-MM-dd"
        return f.date(from: day)
    }

    /// Split a payload so no request is huge. Days stay together, so the
    /// server can add up one handle written two ways.
    static func batches(_ p: Payload, size: Int = 1500) -> [Payload] {
        var out: [Payload] = []
        var current = Payload()
        var count = 0
        var lastDay: String?
        for d in p.days {
            if count >= size, d.day != lastDay {
                out.append(current)
                current = Payload()
                count = 0
            }
            current.days.append(d)
            count += 1
            lastDay = d.day
        }
        out.append(current)
        var rest = Payload(days: [], threads: p.threads, calls: p.calls, captures: p.captures)
        while rest.calls.count > size {
            out.append(Payload(calls: Array(rest.calls.prefix(size))))
            rest.calls.removeFirst(size)
        }
        out.append(rest)
        return out.filter { !$0.days.isEmpty || !$0.threads.isEmpty || !$0.calls.isEmpty || !$0.captures.isEmpty }
    }
}

extension CommsReader.ThreadRow {
    init(handle: String) {
        self.init(handle: handle, lastInAt: nil, lastOutAt: nil, lastInKind: nil, lastInPreview: nil)
    }
}

/// A small read-only SQLite wrapper.
final class SQLiteDB {
    enum Value {
        case int(Int64), double(Double), text(String), blob(Data), null

        var intValue: Int64? {
            switch self {
            case .int(let v): return v
            case .double(let v): return Int64(v)
            default: return nil
            }
        }
        var doubleValue: Double? {
            switch self {
            case .int(let v): return Double(v)
            case .double(let v): return v
            default: return nil
            }
        }
        var stringValue: String? {
            switch self {
            case .text(let v): return v
            case .int(let v): return String(v)
            case .blob(let d): return String(data: d, encoding: .utf8)
            default: return nil
            }
        }
        var blobValue: Data? {
            if case .blob(let d) = self { return d }
            return nil
        }
    }

    private var handle: OpaquePointer?

    init(path: String, readOnly: Bool = true) throws {
        let flags = readOnly ? (SQLITE_OPEN_READONLY | SQLITE_OPEN_URI) : (SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE)
        let target = readOnly ? "file:\(path.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? path)?mode=ro" : path
        if sqlite3_open_v2(target, &handle, flags, nil) != SQLITE_OK {
            let message = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "unknown error"
            sqlite3_close(handle)
            handle = nil
            throw CommsReader.ReadError.open(message)
        }
        sqlite3_busy_timeout(handle, 3000)
    }

    deinit { sqlite3_close(handle) }

    func exec(_ sql: String) throws {
        if sqlite3_exec(handle, sql, nil, nil, nil) != SQLITE_OK {
            throw CommsReader.ReadError.query(String(cString: sqlite3_errmsg(handle)))
        }
    }

    func int(_ sql: String) throws -> Int64 {
        try rows(sql).first?[0].intValue ?? 0
    }

    func rows(_ sql: String, _ args: [Value] = []) throws -> [[Value]] {
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(handle, sql, -1, &stmt, nil) == SQLITE_OK else {
            throw CommsReader.ReadError.query(String(cString: sqlite3_errmsg(handle)))
        }
        defer { sqlite3_finalize(stmt) }
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for (i, a) in args.enumerated() {
            let n = Int32(i + 1)
            switch a {
            case .int(let v): sqlite3_bind_int64(stmt, n, v)
            case .double(let v): sqlite3_bind_double(stmt, n, v)
            case .text(let v): sqlite3_bind_text(stmt, n, v, -1, transient)
            case .blob(let d): _ = d.withUnsafeBytes { sqlite3_bind_blob(stmt, n, $0.baseAddress, Int32(d.count), transient) }
            case .null: sqlite3_bind_null(stmt, n)
            }
        }
        var out: [[Value]] = []
        while true {
            let rc = sqlite3_step(stmt)
            if rc == SQLITE_DONE { break }
            guard rc == SQLITE_ROW else { throw CommsReader.ReadError.query(String(cString: sqlite3_errmsg(handle))) }
            var row: [Value] = []
            for c in 0 ..< sqlite3_column_count(stmt) {
                switch sqlite3_column_type(stmt, c) {
                case SQLITE_INTEGER: row.append(.int(sqlite3_column_int64(stmt, c)))
                case SQLITE_FLOAT: row.append(.double(sqlite3_column_double(stmt, c)))
                case SQLITE_TEXT: row.append(.text(sqlite3_column_text(stmt, c).map { String(cString: $0) } ?? ""))
                case SQLITE_BLOB:
                    let n = Int(sqlite3_column_bytes(stmt, c))
                    if let p = sqlite3_column_blob(stmt, c), n > 0 { row.append(.blob(Data(bytes: p, count: n))) } else { row.append(.blob(Data())) }
                default: row.append(.null)
                }
            }
            out.append(row)
        }
        return out
    }
}
