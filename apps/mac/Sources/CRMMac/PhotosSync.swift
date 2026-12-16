import AppKit
import Foundation
import Photos
import SQLite3
import SwiftUI
import UniformTypeIdentifiers

/// Apple Photos faces → people. Reads the names you've put on faces in
/// Photos (People & Pets) straight from the library's database, counts each
/// person's photos (and the ones you're in together), and hands the CRM just
/// that: names, counts, dates. With Photos access it also sends a small copy
/// of the newest photo of each linked person, for their page.
///
/// Photos has no public API for faces, so this reads a copy of
/// `Photos.sqlite`, which needs Full Disk Access. Nothing is written to the
/// library, and nothing leaves this Mac.
@MainActor
final class PhotosController: ObservableObject {
    static let shared = PhotosController()

    enum Problem: Equatable { case needsFullDiskAccess, noLibrary, other(String) }

    @Published private(set) var running = false
    @Published private(set) var result: SyncController.Outcome?
    @Published private(set) var problem: Problem?
    @Published private(set) var status: PhotosStatusInfo?

    private weak var model: AppModel?
    private var timer: Timer?

    var on: Bool {
        get { UserDefaults.standard.bool(forKey: "syncPhotos") }
        set { UserDefaults.standard.set(newValue, forKey: "syncPhotos"); objectWillChange.send() }
    }

    static var defaultLibrary: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Pictures/Photos Library.photoslibrary", isDirectory: true)
    }

    var library: URL {
        get { UserDefaults.standard.string(forKey: "photosLibrary").map { URL(fileURLWithPath: $0, isDirectory: true) } ?? Self.defaultLibrary }
        set {
            UserDefaults.standard.set(newValue == Self.defaultLibrary ? nil : newValue.path, forKey: "photosLibrary")
            objectWillChange.send()
        }
    }

    var photosAccess: PHAuthorizationStatus { PHPhotoLibrary.authorizationStatus(for: .readWrite) }

    private var api: LocalAPI? {
        guard let model, model.server.phase.isRunning else { return nil }
        return LocalAPI(base: model.server.localURL, token: model.server.token)
    }

    func start(model: AppModel) {
        self.model = model
        // Faces change slowly (Photos names them overnight): every 3 hours is plenty.
        timer = Timer.scheduledTimer(withTimeInterval: 3 * 3600, repeats: true) { _ in
            Task { @MainActor in await PhotosController.shared.syncNow() }
        }
        Task {
            // Give the server a moment to start.
            for _ in 0..<60 where api == nil { try? await Task.sleep(nanoseconds: 2_000_000_000) }
            await refreshStatus()
            await syncNow()
        }
    }

    func refreshStatus() async {
        guard let api else { return }
        status = try? await api.get("photos", as: PhotosStatusInfo.self)
    }

    func setOn(_ value: Bool) async {
        on = value
        guard value else { return }
        if photosAccess == .notDetermined {
            // Only for the small "last photo" pictures; faces work without it.
            _ = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
            objectWillChange.send()
        }
        await syncNow()
    }

    func chooseLibrary() {
        let panel = NSOpenPanel()
        panel.message = "Pick your Photos library"
        panel.directoryURL = library.deletingLastPathComponent()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.treatsFilePackagesAsDirectories = false
        if let type = UTType(filenameExtension: "photoslibrary") { panel.allowedContentTypes = [type] }
        NSApp.activate(ignoringOtherApps: true)
        guard panel.runModal() == .OK, let url = panel.url else { return }
        library = url
        Task { await syncNow() }
    }

    func syncNow() async {
        guard on, !running, let api else { return }
        running = true
        defer { running = false }
        await refreshStatus()
        let library = self.library
        let me = status?.me
        do {
            let people = try await Task.detached(priority: .utility) {
                try PhotosReader.read(library: library, me: me)
            }.value
            problem = nil
            let r = try await api.post("photos/sync", body: PhotosPayload(people: people), as: PhotosSyncResult.self)
            var text = "Found \(r.seen) named \(r.seen == 1 ? "face" : "faces"). \(r.linked) linked to people."
            if r.toReview > 0 { text += " \(r.toReview) to review." }
            let sent = await sendPictures(r.wantThumbs, api: api)
            if sent > 0 { text += " Added \(sent) \(sent == 1 ? "picture" : "pictures")." }
            result = .init(at: Date(), text: text, ok: true)
            await refreshStatus()
        } catch let e as PhotosReader.ReadError {
            switch e {
            case .noAccess: problem = .needsFullDiskAccess
            case .noLibrary: problem = .noLibrary
            case .unreadable(let why): problem = .other(why)
            }
            result = .init(at: Date(), text: e.localizedDescription, ok: false)
        } catch {
            AppLog.info("photos sync failed: \(error.localizedDescription)")
            result = .init(at: Date(), text: error.localizedDescription, ok: false)
        }
    }

    /// Small copies of the newest photo of each linked person. Only with Photos
    /// access; a few at a time, so a big first run doesn't hog the Mac.
    private func sendPictures(_ wanted: [PhotosThumbWanted], api: LocalAPI) async -> Int {
        let access = photosAccess
        guard access == .authorized || access == .limited, !wanted.isEmpty else { return 0 }
        var sent = 0
        for w in wanted.prefix(40) {
            guard let jpeg = await Self.picture(uuid: w.asset) else { continue }
            struct Body: Encodable { let id: String; let asset: String; let jpeg: String }
            if (try? await api.post("photos/thumb", body: Body(id: w.id, asset: w.asset, jpeg: jpeg.base64EncodedString()), as: OK.self)) != nil {
                sent += 1
            }
        }
        return sent
    }

    private static func picture(uuid: String) async -> Data? {
        let found = PHAsset.fetchAssets(withLocalIdentifiers: ["\(uuid)/L0/001"], options: nil)
        guard let asset = found.firstObject else { return nil }
        let options = PHImageRequestOptions()
        options.deliveryMode = .highQualityFormat
        options.resizeMode = .fast
        options.isNetworkAccessAllowed = true
        options.isSynchronous = false
        return await withCheckedContinuation { (done: CheckedContinuation<Data?, Never>) in
            var finished = false
            _ = PHImageManager.default().requestImage(
                for: asset, targetSize: CGSize(width: 800, height: 600), contentMode: .aspectFill, options: options
            ) { image, info in
                guard !finished else { return }
                if (info?[PHImageResultIsDegradedKey] as? Bool) == true { return }
                finished = true
                guard let image, let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) else {
                    done.resume(returning: nil)
                    return
                }
                done.resume(returning: rep.representation(using: .jpeg, properties: [.compressionFactor: 0.8]))
            }
        }
    }

    /// For `--self-test`: read a made-up Photos database (both column layouts)
    /// and check the counts, then check the server takes an empty sync.
    func selfTest(api: LocalAPI) async -> Bool {
        do {
            for newLayout in [true, false] {
                let lib = try PhotosReader.makeSampleLibrary(newLayout: newLayout)
                defer { try? FileManager.default.removeItem(at: lib) }
                let people = try PhotosReader.read(library: lib, me: "ME-UUID")
                let sarah = people.first { $0.name == "Sarah Chen" }
                guard people.count == 2, let sarah, sarah.photos == 2, sarah.lastAsset == "A3",
                      sarah.together?.photos == 1, sarah.together?.lastAsset == "A1"
                else {
                    print("[self-test] photos reader read \(people)")
                    return false
                }
            }
            _ = try await api.post("photos/sync", body: PhotosPayload(people: []), as: PhotosSyncResult.self)
            _ = try await api.get("photos", as: PhotosStatusInfo.self)
            return true
        } catch {
            print("[self-test] photos: \(error.localizedDescription)")
            return false
        }
    }
}

// MARK: - Reading Photos.sqlite

enum PhotosReader {
    enum ReadError: LocalizedError {
        case noAccess, noLibrary, unreadable(String)

        var errorDescription: String? {
            switch self {
            case .noAccess: return "macOS isn’t letting \(Brand.name) read your Photos library. Turn on Full Disk Access for it."
            case .noLibrary: return "There’s no Photos library there. Pick yours with “Change…”."
            case .unreadable(let why): return "Couldn’t read the Photos library: \(why)"
            }
        }
    }

    /// Everyone with a name in Photos, with their photo counts.
    /// `me` is the owner's Photos id, for "photos together".
    static func read(library: URL, me: String?) throws -> [PhotosPersonOut] {
        let source = library.appendingPathComponent("database/Photos.sqlite")
        let fm = FileManager.default
        guard fm.fileExists(atPath: library.path) else { throw ReadError.noLibrary }
        // Work on a copy: Photos keeps the live file open and busy.
        let dir = fm.temporaryDirectory.appendingPathComponent("crm-photos-\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: dir) }
        let copy = dir.appendingPathComponent("Photos.sqlite")
        do {
            guard fm.fileExists(atPath: source.path) || fm.isReadableFile(atPath: library.path) else { throw ReadError.noAccess }
            try fm.copyItem(at: source, to: copy)
            for suffix in ["-wal", "-shm"] {
                let side = URL(fileURLWithPath: source.path + suffix)
                if fm.fileExists(atPath: side.path) { try fm.copyItem(at: side, to: URL(fileURLWithPath: copy.path + suffix)) }
            }
        } catch let e as ReadError {
            throw e
        } catch {
            let ns = error as NSError
            let denied = ns.code == NSFileReadNoPermissionError
                || (ns.userInfo[NSUnderlyingErrorKey] as? NSError).map { $0.code == Int(EPERM) || $0.code == Int(EACCES) } == true
            if denied || !fm.fileExists(atPath: source.path) { throw ReadError.noAccess }
            throw ReadError.unreadable(error.localizedDescription)
        }
        let db = try SQLiteFile(copy)
        return try readPeople(db, me: me)
    }

    static func readPeople(_ db: SQLiteFile, me: String?) throws -> [PhotosPersonOut] {
        let faceCols = try db.columns("ZDETECTEDFACE")
        let personFK = faceCols.contains("ZPERSONFORFACE") ? "ZPERSONFORFACE" : "ZPERSON"
        let assetFK = faceCols.contains("ZASSETFORFACE") ? "ZASSETFORFACE" : "ZASSET"
        let assetTable = try db.columns("ZASSET").isEmpty ? "ZGENERICASSET" : "ZASSET"
        let assetCols = try db.columns(assetTable)
        guard faceCols.contains(personFK), faceCols.contains(assetFK), assetCols.contains("ZUUID") else {
            throw ReadError.unreadable("this version of Photos stores faces differently.")
        }
        var filters: [String] = []
        if assetCols.contains("ZTRASHEDSTATE") { filters.append("a.ZTRASHEDSTATE = 0") }
        if assetCols.contains("ZHIDDEN") { filters.append("a.ZHIDDEN = 0") }
        let date = assetCols.contains("ZDATECREATED") ? "a.ZDATECREATED" : "0"

        // Named people.
        struct Person { var uuid: String; var name: String }
        var named: [Int64: Person] = [:]
        try db.each("SELECT Z_PK, ZPERSONUUID, ZFULLNAME, ZDISPLAYNAME FROM ZPERSON") { row in
            let name = (row.text(2) ?? row.text(3) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard let uuid = row.text(1), !name.isEmpty else { return }
            named[row.int(0)] = Person(uuid: uuid, name: name)
        }
        guard !named.isEmpty else { return [] }

        // Every face on a visible photo, newest photo first.
        struct Face { var person: Int64; var asset: Int64; var uuid: String; var date: Double }
        var faces: [Face] = []
        let sql = """
            SELECT f.\(personFK), a.Z_PK, a.ZUUID, \(date)
            FROM ZDETECTEDFACE f JOIN \(assetTable) a ON a.Z_PK = f.\(assetFK)
            WHERE f.\(personFK) IS NOT NULL\(filters.map { " AND \($0)" }.joined())
            ORDER BY \(date) DESC
            """
        try db.each(sql) { row in
            let person = row.int(0)
            guard named[person] != nil, let uuid = row.text(2) else { return }
            faces.append(Face(person: person, asset: row.int(1), uuid: uuid, date: row.double(3)))
        }

        let mePK = me.flatMap { m in named.first { $0.value.uuid == m }?.key }
        let mine = Set(faces.lazy.filter { $0.person == mePK }.map(\.asset))

        struct Tally { var assets = Set<Int64>(); var first = Double.infinity; var last: Double?; var lastUUID: String?
                       var together = Set<Int64>(); var lastTogether: Double?; var lastTogetherUUID: String? }
        var tally: [Int64: Tally] = [:]
        for f in faces {
            var t = tally[f.person] ?? Tally()
            if t.assets.insert(f.asset).inserted {
                if t.last == nil { t.last = f.date; t.lastUUID = f.uuid }
                t.first = min(t.first, f.date)
                if f.person != mePK, mine.contains(f.asset) {
                    t.together.insert(f.asset)
                    if t.lastTogether == nil { t.lastTogether = f.date; t.lastTogetherUUID = f.uuid }
                }
            }
            tally[f.person] = t
        }

        let iso = { (d: Double?) -> String? in d.map { SyncController.iso(Date(timeIntervalSinceReferenceDate: $0)) } }
        return named.map { entry -> PhotosPersonOut in
            let p = entry.value
            let t = tally[entry.key] ?? Tally()
            return PhotosPersonOut(
                id: p.uuid,
                name: p.name,
                photos: t.assets.count,
                first: t.first.isFinite ? iso(t.first) : nil,
                last: iso(t.last),
                lastAsset: t.lastUUID,
                together: t.together.isEmpty ? nil : .init(photos: t.together.count, last: iso(t.lastTogether), lastAsset: t.lastTogetherUUID)
            )
        }
        .filter { $0.photos > 0 }
        .sorted { $0.photos > $1.photos }
    }

    /// A tiny Photos-shaped library for the self-test. `newLayout`: macOS 14+
    /// column names (ZPERSONFORFACE / ZASSETFORFACE).
    static func makeSampleLibrary(newLayout: Bool) throws -> URL {
        let lib = FileManager.default.temporaryDirectory.appendingPathComponent("sample-\(UUID().uuidString).photoslibrary", isDirectory: true)
        let dbDir = lib.appendingPathComponent("database", isDirectory: true)
        try FileManager.default.createDirectory(at: dbDir, withIntermediateDirectories: true)
        let db = try SQLiteFile(dbDir.appendingPathComponent("Photos.sqlite"), create: true)
        let p = newLayout ? "ZPERSONFORFACE" : "ZPERSON"
        let a = newLayout ? "ZASSETFORFACE" : "ZASSET"
        try db.exec("""
            CREATE TABLE ZPERSON (Z_PK INTEGER PRIMARY KEY, ZPERSONUUID TEXT, ZFULLNAME TEXT, ZDISPLAYNAME TEXT);
            CREATE TABLE ZASSET (Z_PK INTEGER PRIMARY KEY, ZUUID TEXT, ZDATECREATED REAL, ZTRASHEDSTATE INTEGER, ZHIDDEN INTEGER);
            CREATE TABLE ZDETECTEDFACE (Z_PK INTEGER PRIMARY KEY, \(p) INTEGER, \(a) INTEGER);
            INSERT INTO ZPERSON VALUES (1, 'ME-UUID', 'Owner', NULL), (2, 'SARAH-UUID', 'Sarah Chen', 'Sarah'), (3, 'X', NULL, NULL);
            INSERT INTO ZASSET VALUES (1, 'A1', 700000000, 0, 0), (2, 'A2', 600000000, 0, 0), (3, 'A3', 800000000, 0, 0),
                                      (4, 'A4', 900000000, 1, 0), (5, 'A5', 900000001, 0, 1);
            INSERT INTO ZDETECTEDFACE (\(p), \(a)) VALUES (1, 1), (2, 1), (2, 3), (1, 2), (2, 4), (2, 5), (3, 2), (NULL, 3);
            """)
        return lib
    }
}

/// A small read helper over the SQLite C API (built into macOS).
final class SQLiteFile {
    private var handle: OpaquePointer?

    struct Row {
        let stmt: OpaquePointer
        func int(_ i: Int32) -> Int64 { sqlite3_column_int64(stmt, i) }
        func double(_ i: Int32) -> Double { sqlite3_column_double(stmt, i) }
        func text(_ i: Int32) -> String? {
            guard sqlite3_column_type(stmt, i) != SQLITE_NULL, let c = sqlite3_column_text(stmt, i) else { return nil }
            return String(cString: c)
        }
    }

    init(_ url: URL, create: Bool = false) throws {
        let flags = SQLITE_OPEN_READWRITE | (create ? SQLITE_OPEN_CREATE : 0)
        guard sqlite3_open_v2(url.path, &handle, flags, nil) == SQLITE_OK else {
            let message = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "can't open it"
            sqlite3_close(handle)
            handle = nil
            throw PhotosReader.ReadError.unreadable(message)
        }
        sqlite3_busy_timeout(handle, 5000)
    }

    deinit { sqlite3_close(handle) }

    private var lastError: String { handle.map { String(cString: sqlite3_errmsg($0)) } ?? "unknown error" }

    func exec(_ sql: String) throws {
        guard sqlite3_exec(handle, sql, nil, nil, nil) == SQLITE_OK else { throw PhotosReader.ReadError.unreadable(lastError) }
    }

    func each(_ sql: String, _ body: (Row) throws -> Void) throws {
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(handle, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
            throw PhotosReader.ReadError.unreadable(lastError)
        }
        defer { sqlite3_finalize(stmt) }
        while true {
            let rc = sqlite3_step(stmt)
            if rc == SQLITE_DONE { return }
            guard rc == SQLITE_ROW else { throw PhotosReader.ReadError.unreadable(lastError) }
            try body(Row(stmt: stmt))
        }
    }

    /// Column names of a table; empty when there's no such table.
    func columns(_ table: String) throws -> Set<String> {
        var out = Set<String>()
        try each("PRAGMA table_info(\(table))") { row in
            if let name = row.text(1) { out.insert(name) }
        }
        return out
    }
}

// MARK: - What goes to the server and back

/// `PhotosPersonIn` in apps/web/src/server/model/photos.ts.
struct PhotosPersonOut: Codable, Equatable {
    struct Together: Codable, Equatable { var photos: Int; var last: String?; var lastAsset: String? }
    var id: String
    var name: String
    var photos: Int
    var first: String?
    var last: String?
    var lastAsset: String?
    var together: Together?
}

struct PhotosPayload: Encodable { var people: [PhotosPersonOut] }

struct PhotosThumbWanted: Codable, Equatable { var id: String; var asset: String }

struct PhotosSyncResult: Codable, Equatable {
    var seen: Int
    var linked: Int
    var toReview: Int
    var wantThumbs: [PhotosThumbWanted]
}

struct PhotosStatusInfo: Codable, Equatable {
    var syncedAt: String?
    var me: String?
    var total: Int
    var linked: Int
    var toReview: Int
}

// MARK: - The card on the Contacts & Calendar screen

struct PhotosCard: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var photos = PhotosController.shared

    var body: some View {
        Card(title: "Apple Photos", systemImage: "person.crop.square.on.square.angled") {
            Toggle(isOn: Binding(get: { photos.on }, set: { on in Task { await photos.setOn(on) } })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Link faces from Photos to people").font(.headline)
                    Text("Uses the names you’ve put on faces in Photos (People & Pets). Each person’s page shows how many photos you have of them and your last photo together. Photos never leave this Mac.")
                        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
            .toggleStyle(.switch)

            if photos.on {
                if photos.problem == .needsFullDiskAccess {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .firstTextBaseline) {
                            StatusDot(tone: .bad)
                            Text("Photos keeps faces in its library file, which macOS only lets apps read with Full Disk Access.")
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Text("Open the settings, turn on \(Brand.name) in the list (use + if it isn’t there), then press Read Photos now.")
                            .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                        Button("Open Full Disk Access settings") {
                            NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")!)
                        }
                    }
                    .font(.callout)
                }
                InfoRow(label: "Library") {
                    HStack {
                        Text(photos.library.deletingPathExtension().lastPathComponent).lineLimit(1)
                        Button("Change…") { photos.chooseLibrary() }.controlSize(.small)
                    }
                }
                if photos.photosAccess == .denied || photos.photosAccess == .restricted {
                    InfoRow(label: "Pictures") {
                        HStack {
                            Text("Off: allow Photos access to show the last photo on people’s pages.").foregroundStyle(.secondary)
                            Button("Open settings") {
                                NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Photos")!)
                            }
                            .controlSize(.small)
                        }
                    }
                }
                if let r = photos.result {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        StatusDot(tone: r.ok ? .good : .bad)
                        Text("\(Format.ago(r.at)): \(r.text)")
                            .font(.callout)
                            .foregroundStyle(r.ok ? Color.secondary : Theme.bad)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                } else if let at = photos.status?.syncedAt {
                    InfoRow(label: "Last read") { Text(Format.ago(at)) }
                }
                HStack {
                    Button { Task { await photos.syncNow() } } label: {
                        Label(photos.running ? "Reading…" : "Read Photos now", systemImage: "arrow.triangle.2.circlepath")
                    }
                    .disabled(photos.running)
                    Spacer()
                    if let s = photos.status, s.total > 0 {
                        Button { model.openCRM("settings/photos") } label: {
                            Label(s.toReview > 0 ? "Review \(s.toReview) in \(Brand.name)" : "See links in \(Brand.name)", systemImage: "arrow.up.right.square")
                        }
                        .buttonStyle(.primary)
                    }
                }
            }
        }
        .onAppear { Task { await photos.refreshStatus() } }
    }
}
