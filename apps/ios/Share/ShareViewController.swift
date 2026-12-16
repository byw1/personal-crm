import Contacts
import CRMKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers
import WidgetKit

/// "Share → Personal CRM" from Contacts, Safari, LinkedIn, Mail or anywhere
/// with a name, link or signature. Fills in what it can, you check it, and
/// it's added (straight away, or when the CRM is next reachable).
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        Task { @MainActor in
            let draft = await ShareDraft.read(items)
            let form = ShareForm(draft: draft, paired: Store.shared.isPaired) { [weak self] in
                self?.extensionContext?.completeRequest(returningItems: nil)
            }
            let host = UIHostingController(rootView: form)
            addChild(host)
            host.view.frame = view.bounds
            host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(host.view)
            host.didMove(toParent: self)
        }
    }
}

/// What came in, sorted into fields.
struct ShareDraft {
    var name = ""
    var email = ""
    var phone = ""
    var company = ""
    var title = ""
    var link = ""
    var text = ""

    static func read(_ items: [NSExtensionItem]) async -> ShareDraft {
        var d = ShareDraft()
        for item in items {
            if let t = item.attributedContentText?.string, !t.isEmpty { d.text += (d.text.isEmpty ? "" : "\n") + t }
            for provider in item.attachments ?? [] {
                if provider.hasItemConformingToTypeIdentifier(UTType.vCard.identifier),
                   let data = await loadData(provider, UTType.vCard.identifier),
                   let c = (try? CNContactVCardSerialization.contacts(with: data))?.first {
                    d.name = [c.givenName, c.familyName].filter { !$0.isEmpty }.joined(separator: " ")
                    d.email = (c.emailAddresses.first?.value as String?) ?? d.email
                    d.phone = c.phoneNumbers.first?.value.stringValue ?? d.phone
                    d.company = c.organizationName
                    d.title = c.jobTitle
                    d.link = c.urlAddresses.first.map { $0.value as String } ?? d.link
                } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
                          let url = await loadItem(provider, UTType.url.identifier) as? URL {
                    d.link = url.absoluteString
                } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
                          let text = await loadItem(provider, UTType.plainText.identifier) as? String {
                    // A link shared as text (some apps do) goes in the link field.
                    if let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
                       url.scheme?.hasPrefix("http") == true {
                        d.link = url.absoluteString
                    } else {
                        d.text += (d.text.isEmpty ? "" : "\n") + text
                    }
                }
            }
        }
        // "Sarah Lindqvist | LinkedIn" → Sarah Lindqvist.
        if d.name.isEmpty, !d.link.isEmpty, let title = d.text.split(separator: "\n").first {
            let cleaned = title.split(separator: "|").first.map(String.init)?
                .replacingOccurrences(of: " - LinkedIn", with: "")
                .trimmingCharacters(in: .whitespaces) ?? ""
            if cleaned.split(separator: " ").count <= 4 { d.name = cleaned }
        }
        return d
    }

    private static func loadItem(_ p: NSItemProvider, _ type: String) async -> NSSecureCoding? {
        await withCheckedContinuation { cont in
            p.loadItem(forTypeIdentifier: type, options: nil) { item, _ in cont.resume(returning: item) }
        }
    }

    private static func loadData(_ p: NSItemProvider, _ type: String) async -> Data? {
        await withCheckedContinuation { cont in
            _ = p.loadDataRepresentation(forTypeIdentifier: type) { data, _ in cont.resume(returning: data) }
        }
    }
}

struct ShareForm: View {
    @State var draft: ShareDraft
    let paired: Bool
    let close: () -> Void
    @State private var saving = false
    @State private var result: String?

    var body: some View {
        NavigationStack {
            Form {
                if !paired {
                    Section {
                        Text("Open Personal CRM and pair it with your CRM first. Then sharing adds people in one tap.")
                    }
                } else if let result {
                    Section { Label(result, systemImage: "checkmark.circle.fill").foregroundStyle(Theme.good) }
                } else {
                    Section {
                        TextField("Name", text: $draft.name)
                        TextField("Company", text: $draft.company)
                        TextField("Title", text: $draft.title)
                    }
                    Section {
                        TextField("Email", text: $draft.email).keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                        TextField("Phone", text: $draft.phone).keyboardType(.phonePad)
                        TextField("Link", text: $draft.link).keyboardType(.URL).textInputAutocapitalization(.never)
                    }
                    if !draft.text.isEmpty {
                        Section("Also read") {
                            Text(draft.text).font(.footnote).foregroundStyle(.secondary).lineLimit(6)
                        }
                    }
                }
            }
            .navigationTitle("Add to Personal CRM")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(result == nil ? "Cancel" : "Done", action: close) }
                if paired && result == nil {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(saving ? "Adding…" : "Add") { Task { await save() } }
                            .bold()
                            .disabled(saving || (draft.name.isEmpty && draft.email.isEmpty && draft.link.isEmpty
                                && draft.text.isEmpty))
                    }
                }
            }
        }
        .tint(Theme.accent)
    }

    private func save() async {
        saving = true
        let action = PendingAction.addPerson([
            "name": draft.name, "email": draft.email, "phone": draft.phone, "company": draft.company,
            "title": draft.title, "link": draft.link, "text": draft.text,
        ])
        Store.shared.enqueue(action)
        let outcome = await Syncer(timeout: 8).sync(fetch: false)
        WidgetCenter.shared.reloadAllTimelines()
        saving = false
        if case .synced = outcome {
            result = action.summary
        } else {
            result = "\(action.summary). It’ll reach your CRM next time it’s reachable."
        }
        try? await Task.sleep(for: .seconds(1.2))
        close()
    }
}
