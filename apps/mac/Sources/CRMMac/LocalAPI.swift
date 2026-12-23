import Foundation

/// The app's window onto the running server: `/api/local/*` on localhost,
/// with the token the app handed the server at start. Same data the web
/// Settings pages show, so the two never disagree.
struct LocalAPI {
    let base: URL
    let token: String

    struct APIError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    func get<T: Decodable>(_ path: String, as: T.Type) async throws -> T {
        try await send("GET", path, body: Optional<Empty>.none)
    }

    @discardableResult
    func post<T: Decodable>(_ path: String, as: T.Type) async throws -> T {
        try await send("POST", path, body: Optional<Empty>.none)
    }

    @discardableResult
    func post<T: Decodable, B: Encodable>(_ path: String, body: B, as: T.Type) async throws -> T {
        try await send("POST", path, body: body)
    }

    @discardableResult
    func put<T: Decodable, B: Encodable>(_ path: String, _ body: B, as: T.Type) async throws -> T {
        try await send("PUT", path, body: body)
    }

    struct Empty: Codable {}
    private struct APIFailure: Decodable { let error: String }

    private func send<T: Decodable, B: Encodable>(_ method: String, _ path: String, body: B?) async throws -> T {
        var request = URLRequest(url: base.appendingPathComponent("api/local/\(path)"))
        request.httpMethod = method
        request.timeoutInterval = 120
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let message = (try? JSONDecoder().decode(APIFailure.self, from: data))?.error
            throw APIError(message: message ?? "The CRM answered \(status).")
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}

// MARK: - What the server sends (only the fields the app shows)

struct BackupRun: Codable, Equatable {
    var kind: String
    var ok: Bool
    var at: String
    var file: String?
    var sizeBytes: Int?
    var error: String?
}

struct BackupFile: Codable, Identifiable, Equatable {
    var file: String
    var name: String
    var kind: String
    var at: String
    var sizeBytes: Int
    var id: String { file }
}

struct BackupConfig: Codable, Equatable {
    var dir: String
    var custom: Bool
    var keep: Int
    var hour: Int
    var enabled: Bool
}

struct BackupsInfo: Codable, Equatable {
    var config: BackupConfig
    var defaultDir: String
    var last: BackupRun?
    var lastOk: BackupRun?
    var files: [BackupFile]
}

struct BackupSettingsPatch: Encodable {
    /// `.some(nil)` sends null: back to the default folder.
    var dir: String??
    var keep: Int?
    var hour: Int?
    var enabled: Bool?

    enum CodingKeys: String, CodingKey { case dir, keep, hour, enabled }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        if let dir { try c.encode(dir, forKey: .dir) } // .some(nil) encodes null
        try c.encodeIfPresent(keep, forKey: .keep)
        try c.encodeIfPresent(hour, forKey: .hour)
        try c.encodeIfPresent(enabled, forKey: .enabled)
    }
}

struct AccessURL: Codable, Identifiable, Equatable {
    var url: String
    var label: String
    var note: String
    var works: Bool?
    var id: String { url }
}

struct TailscaleInfo: Codable, Equatable {
    var installed: Bool
    var running: Bool
    var dnsName: String?
    var serving: Bool
    var url: String?
    var error: String?
}

struct AccessInfo: Codable, Equatable {
    var urls: [AccessURL]
    var tailscale: TailscaleInfo
}

struct DiskInfo: Codable, Equatable {
    var path: String
    var freeBytes: Double
    var totalBytes: Double
}

struct LoggedError: Codable, Equatable, Identifiable {
    var at: String
    var message: String
    var id: String { at + message.prefix(40) }
}

struct SystemStatus: Codable, Equatable {
    struct Database: Codable, Equatable {
        struct Schema: Codable, Equatable { var state: String; var applied: Int; var expected: Int }
        var path: String
        var sizeBytes: Double
        var walBytes: Double
        var schema: Schema
    }

    struct Disks: Codable, Equatable {
        var data: DiskInfo?
        var backups: DiskInfo?
    }

    struct Backups: Codable, Equatable {
        var health: String
        var text: String
        var lastOk: BackupRun?
    }

    var version: String
    var commit: String?
    var node: String
    var processUptimeSec: Double
    var database: Database
    var disks: Disks
    var backups: Backups
    var errors: [LoggedError]
}

struct CRMNotification: Codable, Identifiable, Equatable {
    var id: String
    var kind: String
    var title: String
    var body: String
    var url: String
    /// Buttons on it: Done, Snooze, Text. Missing from older servers.
    var actions: [CRMNotificationAction]?
}

struct CRMNotificationAction: Codable, Equatable {
    var id: String
    var title: String
}

/// What the server answers when a notification button is pressed.
struct ActResult: Codable {
    var ok: Bool
    var message: String
    var url: String?
}

/// A text you tapped Send on, waiting for this Mac to send it.
struct OutboxItem: Codable, Identifiable, Equatable {
    var id: String
    var to: String
    var body: String
    var name: String
}

struct OutboxInfo: Codable {
    var items: [OutboxItem]
}

struct Claimed: Codable {
    var ok: Bool
}

/// One release, as the web's VersionInfo (apps/web/src/server/ops/versions.ts).
struct VersionInfo: Codable, Identifiable, Equatable {
    var version: String
    var url: URL
    var publishedAt: String
    /// "newer", "current" or "older".
    var direction: String
    var latest: Bool
    /// Why it can't be used, when it can't.
    var blocked: String?
    /// What going back removes.
    var loses: [String]
    var id: String { version }
    var older: Bool { direction == "older" }
}

struct VersionsInfo: Codable, Equatable {
    var versions: [VersionInfo]
    var error: String?
}

struct NotificationsInfo: Codable, Equatable {
    var items: [CRMNotification]
}

struct OK: Codable {}
