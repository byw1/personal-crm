import AppKit
import Foundation

/// For `--self-test`: build small Messages and call-history databases with the
/// real tables, read them with `CommsReader`, and post the result to the
/// server. CI runs this on real Macs, so the SQL and the attributedBody
/// decoding are checked against macOS's own SQLite and NSArchiver.
enum CommsSelfTest {
    static func run(api: LocalAPI) async -> Bool {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("crm-comms-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let chat = dir.appendingPathComponent("chat.db").path
            let calls = dir.appendingPathComponent("CallHistory.storedata").path
            let now = Date()
            try makeMessages(chat, now: now)
            try makeCalls(calls, now: now)

            let m = try CommsReader.readMessages(path: chat, afterRowID: 0, groups: 0, captureAfterRowID: 0, now: now)
            func check(_ ok: Bool, _ what: String) throws {
                if !ok { throw CommsReader.ReadError.query("self-test: \(what)") }
            }
            let sam = m.payload.days.filter { $0.handle == "+15125550100" }
            try check(!sam.isEmpty, "days with Sam, got \(m.payload.days)")
            try check(
                sam.reduce(0) { $0 + $1.inbound } == 3 && sam.reduce(0) { $0 + $1.outbound } == 1 && sam.contains { $0.firstOutAt != nil },
                "counts without the tapback, got \(sam)"
            )
            try check(!m.payload.days.contains { $0.handle == "me@example.com" }, "notes to self aren't counted")
            let th = m.payload.threads.first { $0.handle == "+15125550100" }
            try check(th?.lastInPreview == "Dinner Friday?", "preview from attributedBody, got \(String(describing: th))")
            try check(m.payload.captures.map(\.text) == ["Met Jess at Blue Bottle"], "capture, got \(m.payload.captures)")
            let again = try CommsReader.readMessages(path: chat, afterRowID: m.maxRowID, captureAfterRowID: m.maxRowID, now: now)
            try check(again.payload.days.isEmpty && again.payload.captures.isEmpty, "nothing new on a second read")

            let c = try CommsReader.readCalls(path: calls, afterPK: 0, now: now)
            try check(c.payload.calls.count == 2, "two calls, got \(c.payload.calls)")
            try check(c.payload.calls.contains { $0.video && $0.seconds == 300 }, "FaceTime video")
            try check(c.payload.threads.contains { $0.lastInKind == "missed_call" }, "missed call waits")

            var all = m.payload
            all.days += c.payload.days
            all.threads += c.payload.threads
            all.calls = c.payload.calls
            var captures = 0
            for batch in CommsReader.batches(all) {
                let r = try await api.post("comms/sync", body: batch, as: CommsReader.SyncResult.self)
                captures += r.captures
            }
            try check(captures == 1, "server took the capture")
            let status = try await api.get("comms", as: CommsStatus.self)
            try check(status.last != nil && status.handles >= 1, "comms status")
            return true
        } catch {
            print("[self-test] comms: \(error.localizedDescription)")
            return false
        }
    }

    private static func appleNanos(_ d: Date) -> Int64 {
        Int64((d.timeIntervalSince1970 - CommsReader.appleEpoch) * 1_000_000_000)
    }

    /// The subset of Messages' schema the reader uses, with the same names.
    private static func makeMessages(_ path: String, now: Date) throws {
        let db = try SQLiteDB(path: path, readOnly: false)
        try db.exec("""
        CREATE TABLE handle (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, service TEXT);
        CREATE TABLE chat (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT, chat_identifier TEXT, account_login TEXT, last_addressed_handle TEXT);
        CREATE TABLE message (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT, text TEXT, attributedBody BLOB,
          handle_id INTEGER DEFAULT 0, date INTEGER, is_from_me INTEGER DEFAULT 0, account TEXT,
          associated_message_type INTEGER DEFAULT 0, item_type INTEGER DEFAULT 0);
        CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER, PRIMARY KEY (chat_id, message_id));
        CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER, UNIQUE (chat_id, handle_id));
        INSERT INTO handle (id, service) VALUES ('+15125550100', 'iMessage'), ('me@example.com', 'iMessage');
        INSERT INTO chat (guid, chat_identifier, account_login) VALUES ('c1', '+15125550100', 'E:me@example.com'), ('c2', 'me@example.com', 'E:me@example.com');
        INSERT INTO chat_handle_join VALUES (1, 1), (2, 2);
        """)
        let yesterday = now.addingTimeInterval(-86400)
        let body = NSArchiver.archivedData(withRootObject: NSAttributedString(string: "Dinner Friday?"))
        // (guid, text, attributedBody, handle, date, fromMe, chat, reaction)
        let rows: [(String, String?, Data?, Int64, Date, Int64, Int64, Int64)] = [
            ("m1", "hey", nil, 1, yesterday, 0, 1, 0),
            ("m2", "Can't wait", nil, 1, now.addingTimeInterval(-3600), 0, 1, 0),
            ("m3", "sure", nil, 1, now.addingTimeInterval(-3000), 1, 1, 0),
            ("m4", "Loved “sure”", nil, 1, now.addingTimeInterval(-2900), 0, 1, 2000), // a tapback: not counted
            ("m5", nil, body, 1, now.addingTimeInterval(-60), 0, 1, 0),
            ("m6", "Met Jess at Blue Bottle", nil, 2, now.addingTimeInterval(-30), 1, 2, 0),
        ]
        for (i, r) in rows.enumerated() {
            _ = try db.rows(
                "INSERT INTO message (guid, text, attributedBody, handle_id, date, is_from_me, account, associated_message_type) VALUES (?, ?, ?, ?, ?, ?, 'E:me@example.com', ?)",
                [.text(r.0), r.1.map { SQLiteDB.Value.text($0) } ?? .null, r.2.map { SQLiteDB.Value.blob($0) } ?? .null, .int(r.3), .int(appleNanos(r.4)), .int(r.5), .int(r.7)]
            )
            _ = try db.rows("INSERT INTO chat_message_join VALUES (?, ?)", [.int(r.6), .int(Int64(i + 1))])
        }
    }

    private static func makeCalls(_ path: String, now: Date) throws {
        let db = try SQLiteDB(path: path, readOnly: false)
        try db.exec("""
        CREATE TABLE ZCALLRECORD (Z_PK INTEGER PRIMARY KEY, ZUNIQUE_ID VARCHAR, ZADDRESS BLOB, ZDATE TIMESTAMP,
          ZDURATION FLOAT, ZORIGINATED INTEGER, ZANSWERED INTEGER, ZCALLTYPE INTEGER);
        """)
        let at = now.timeIntervalSince1970 - CommsReader.appleEpoch
        _ = try db.rows("INSERT INTO ZCALLRECORD VALUES (1, 'u1', '+15125550100', ?, 300, 1, 1, 8)", [.double(at - 7200)])
        _ = try db.rows("INSERT INTO ZCALLRECORD VALUES (2, 'u2', '+15125550100', ?, 0, 0, 0, 1)", [.double(at - 600)])
    }
}
