import Foundation

/// Where the CRM is and the phone's key to it.
public struct Credentials: Codable, Equatable, Sendable {
    public var server: URL
    public var token: String

    public init(server: URL, token: String) {
        self.server = server
        self.token = token
    }

    /// Reads what Settings → iPhone hands out: the QR code's
    /// `personalcrm://pair?server=…&token=…` link, or the "Enter code" text
    /// (`https://mini.tailnet.ts.net crmd_…`).
    public static func parse(_ raw: String) -> Credentials? {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let comps = URLComponents(string: text), comps.scheme?.lowercased() == "personalcrm" {
            let items = comps.queryItems ?? []
            guard let s = items.first(where: { $0.name == "server" })?.value,
                  let t = items.first(where: { $0.name == "token" })?.value
            else { return nil }
            return make(server: s, token: t)
        }
        let parts = text.split(whereSeparator: { $0 == " " || $0 == "\n" || $0 == "\t" }).map(String.init)
        guard parts.count == 2 else { return nil }
        return make(server: parts[0], token: parts[1])
    }

    private static func make(server: String, token: String) -> Credentials? {
        guard token.hasPrefix("crmd_"), token.count > 20 else { return nil }
        var s = server.trimmingCharacters(in: .whitespaces)
        if !s.contains("://") { s = "https://" + s }
        while s.hasSuffix("/") { s.removeLast() }
        guard let url = URL(string: s), let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http", url.host != nil
        else { return nil }
        return Credentials(server: url, token: token)
    }
}
