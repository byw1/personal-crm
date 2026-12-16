import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public enum APIError: Error, Equatable, LocalizedError {
    /// The phone was signed out on the server, or the token is wrong.
    case unpaired
    /// No answer: offline, Tailscale off, the Mac asleep.
    case offline(String)
    /// The server said no, with its reason ("Write something first.").
    case rejected(Int, String)
    case badResponse

    public var errorDescription: String? {
        switch self {
        case .unpaired: return "This phone isn’t paired any more. Pair it again from Settings → iPhone in the CRM."
        case let .offline(why): return "Can’t reach your CRM right now (\(why)). Changes are saved and will send when it’s back."
        case let .rejected(_, message): return message
        case .badResponse: return "The CRM sent something this app doesn’t understand. Update the app or the server."
        }
    }

    /// Worth trying again later (as opposed to a request the server will always refuse).
    public var isRetryable: Bool {
        switch self {
        case .offline: return true
        case let .rejected(status, _): return status == 408 || status == 429 || status >= 500
        case .unpaired, .badResponse: return false
        }
    }
}

/// Talks to `/api/mobile/*` on the owner's server.
public struct APIClient: Sendable {
    public let credentials: Credentials
    public var timeout: TimeInterval

    public init(credentials: Credentials, timeout: TimeInterval = 20) {
        self.credentials = credentials
        self.timeout = timeout
    }

    public struct Hello: Decodable, Sendable {
        public struct Device: Decodable, Sendable {
            public var id: String
            public var name: String
        }
        public var ok: Bool
        public var app: String
        public var device: Device
    }

    public struct WriteResult: Decodable, Sendable {
        public var ok: Bool?
        public var message: String?
        public var id: String?
        public var name: String?
        public var touchId: String?
        public var personId: String?
    }

    public func hello() async throws -> Hello { try await get("hello") }

    public func snapshot() async throws -> Snapshot { try await get("snapshot") }

    public func setDeviceName(_ name: String) async throws {
        let _: WriteResult = try await post("hello", body: ["name": .string(name)])
    }

    /// Sends one queued write.
    public func send(_ action: PendingAction) async throws -> WriteResult {
        try await post(action.path, body: action.body)
    }

    // MARK: Plumbing

    func url(_ path: String) -> URL {
        credentials.server.appendingPathComponent("api/mobile").appendingPathComponent(path)
    }

    func get<T: Decodable>(_ path: String) async throws -> T {
        var req = URLRequest(url: url(path), timeoutInterval: timeout)
        req.httpMethod = "GET"
        return try await run(req)
    }

    func post<T: Decodable>(_ path: String, body: [String: JSONValue]) async throws -> T {
        var req = URLRequest(url: url(path), timeoutInterval: timeout)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONEncoder().encode(body)
        return try await run(req)
    }

    private func run<T: Decodable>(_ request: URLRequest) async throws -> T {
        var req = request
        req.setValue("Bearer \(credentials.token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await Self.load(req)
        guard let http = response as? HTTPURLResponse else { throw APIError.badResponse }
        if http.statusCode == 401 { throw APIError.unpaired }
        guard (200..<300).contains(http.statusCode) else {
            let message = (try? JSONDecoder().decode(ErrorBody.self, from: data))?.error
            throw APIError.rejected(http.statusCode, message ?? "The CRM answered \(http.statusCode).")
        }
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw APIError.badResponse
        }
    }

    private struct ErrorBody: Decodable { var error: String }

    /// `URLSession.data(for:)`, written out so it builds on every platform.
    static func load(_ req: URLRequest) async throws -> (Data, URLResponse) {
        try await withCheckedThrowingContinuation { cont in
            URLSession.shared.dataTask(with: req) { data, response, error in
                if let error {
                    cont.resume(throwing: APIError.offline((error as NSError).localizedDescription))
                } else if let data, let response {
                    cont.resume(returning: (data, response))
                } else {
                    cont.resume(throwing: APIError.badResponse)
                }
            }.resume()
        }
    }
}

/// A JSON value, for request bodies that mix strings, numbers, lists and null.
public enum JSONValue: Codable, Equatable, Sendable, ExpressibleByStringLiteral {
    case string(String)
    case number(Double)
    case bool(Bool)
    case array([JSONValue])
    case null

    public init(stringLiteral value: String) { self = .string(value) }

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else { self = .array(try c.decode([JSONValue].self)) }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case let .string(s): try c.encode(s)
        case let .number(n): try c.encode(n)
        case let .bool(b): try c.encode(b)
        case let .array(a): try c.encode(a)
        case .null: try c.encodeNil()
        }
    }

    public var string: String? {
        if case let .string(s) = self { return s }
        return nil
    }
}
