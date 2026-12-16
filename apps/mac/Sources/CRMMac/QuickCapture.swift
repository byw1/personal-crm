import AppKit
import Carbon.HIToolbox
import SwiftUI

/// ⌥Space from any app: a small panel to type "Coffee with Sarah, follow up
/// in 2 weeks" and press Return. It reads the line the same way the CRM's
/// Capture box does (`/api/local/capture/*`), shows who it matched before
/// saving, and lets you pick a different Sarah.
///
/// The shortcut is a Carbon hot key: it needs no Accessibility permission and
/// sees only its own key combination, never other typing.
@MainActor
final class QuickCapture: ObservableObject {
    static let shared = QuickCapture()

    /// The shortcuts on offer. A short list beats a key recorder: each one is
    /// known to work and to read well in the menu.
    enum Shortcut: String, CaseIterable, Identifiable {
        case optionSpace, controlOptionSpace, shiftCommandSpace, off
        var id: String { rawValue }

        var label: String {
            switch self {
            case .optionSpace: return "⌥ Space"
            case .controlOptionSpace: return "⌃⌥ Space"
            case .shiftCommandSpace: return "⇧⌘ Space"
            case .off: return "Off"
            }
        }

        fileprivate var carbon: (key: UInt32, modifiers: UInt32)? {
            let space = UInt32(kVK_Space)
            switch self {
            case .optionSpace: return (space, UInt32(optionKey))
            case .controlOptionSpace: return (space, UInt32(optionKey | controlKey))
            case .shiftCommandSpace: return (space, UInt32(shiftKey | cmdKey))
            case .off: return nil
            }
        }
    }

    @Published private(set) var registered = false
    @Published private(set) var problem: String?

    var shortcut: Shortcut {
        get { Shortcut(rawValue: UserDefaults.standard.string(forKey: "captureShortcut") ?? "") ?? .optionSpace }
        set {
            UserDefaults.standard.set(newValue.rawValue, forKey: "captureShortcut")
            objectWillChange.send()
            register()
        }
    }

    private weak var model: AppModel?
    private var hotKey: EventHotKeyRef?
    private var handler: EventHandlerRef?
    private var panel: CapturePanel?

    func start(model: AppModel) {
        self.model = model
        installHandler()
        register()
    }

    // MARK: The hot key

    private func installHandler() {
        guard handler == nil else { return }
        var type = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let callback: EventHandlerUPP = { _, _, _ in
            Task { @MainActor in QuickCapture.shared.toggle() }
            return noErr
        }
        let status = InstallEventHandler(GetApplicationEventTarget(), callback, 1, &type, nil, &handler)
        if status != noErr { AppLog.info("quick capture: couldn't listen for the shortcut (\(status))") }
    }

    private func register() {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        hotKey = nil
        registered = false
        problem = nil
        guard let combo = shortcut.carbon else { return }
        var ref: EventHotKeyRef?
        let id = EventHotKeyID(signature: OSType(0x4352_4D31), id: 1) // "CRM1"
        let status = RegisterEventHotKey(combo.key, combo.modifiers, id, GetApplicationEventTarget(), 0, &ref)
        if status == noErr, let ref {
            hotKey = ref
            registered = true
        } else {
            problem = "Another app is already using \(shortcut.label). Pick a different shortcut."
            AppLog.info("quick capture: \(shortcut.label) is taken (\(status))")
        }
    }

    // MARK: The panel

    func toggle() {
        if let panel, panel.isVisible { panel.close() } else { show() }
    }

    func show() {
        guard let model else { return }
        let capture = CaptureModel(model: model)
        let panel = self.panel ?? CapturePanel()
        self.panel = panel
        panel.show(CaptureView(capture: capture, close: { [weak panel] in panel?.close() }))
    }
}

/// A Spotlight-style floating panel: takes typing without bringing the app
/// forward, so closing it returns you to where you were.
final class CapturePanel: NSPanel {
    static let size = NSSize(width: 620, height: 340)

    init() {
        super.init(
            contentRect: NSRect(origin: .zero, size: Self.size),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        isFloatingPanel = true
        level = .floating
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        isMovableByWindowBackground = true
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
    }

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    func show<V: View>(_ view: V) {
        contentView = NSHostingView(rootView: view)
        // Upper third of the screen the pointer is on, like Spotlight.
        let screen = NSScreen.screens.first { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) } ?? NSScreen.main
        if let f = screen?.visibleFrame {
            setFrameOrigin(NSPoint(x: f.midX - Self.size.width / 2, y: f.maxY - f.height * 0.22 - Self.size.height))
        }
        makeKeyAndOrderFront(nil)
    }

    /// Esc.
    override func cancelOperation(_ sender: Any?) { close() }

    /// Clicking elsewhere puts it away.
    override func resignKey() {
        super.resignKey()
        close()
    }
}

// MARK: - What the server sends

struct CaptureCandidate: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    var company: String?
}

struct CaptureName: Codable, Equatable {
    var text: String
    var firstName: String
    var lastName: String?
    var pick: CaptureCandidate?
    var candidates: [CaptureCandidate]
    var ambiguous: Bool
}

struct CaptureFollowUp: Codable, Equatable {
    var dueOn: String
    var title: String?
}

struct CapturePreviewInfo: Codable, Equatable {
    var label: String
    var kind: String?
    var followUp: CaptureFollowUp?
    var names: [CaptureName]
    var ready: Bool
}

struct CaptureSaved: Codable, Equatable {
    var personIds: [String]
    var created: [String]
    var summary: String
    var url: String
}

/// `{ id }` for someone picked, `{ firstName, lastName }` to add someone new.
struct CaptureChoice: Encodable {
    var id: String?
    var firstName: String?
    var lastName: String?
}

// MARK: - The panel's state

@MainActor
final class CaptureModel: ObservableObject {
    enum Phase: Equatable { case typing, saving, saved(CaptureSaved), failed(String) }

    @Published var text = "" { didSet { if text != oldValue { textChanged() } } }
    @Published private(set) var preview: CapturePreviewInfo?
    @Published private(set) var phase: Phase = .typing
    /// Per name: a person's id, or "" to add someone new. Missing: the server's pick.
    @Published var choices: [Int: String] = [:]
    /// The line `preview` was read from.
    private var previewFor = ""

    private let model: AppModel
    private var pending: Task<Void, Never>?

    init(model: AppModel) { self.model = model }

    var running: Bool { model.server.phase.isRunning }
    private var api: LocalAPI { LocalAPI(base: model.server.localURL, token: model.server.token) }

    private func textChanged() {
        if case .saving = phase { return }
        phase = .typing
        choices = [:]
        pending?.cancel()
        let line = text
        guard !line.trimmingCharacters(in: .whitespaces).isEmpty else { preview = nil; return }
        pending = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 180_000_000)
            guard !Task.isCancelled, let self, self.running else { return }
            struct Body: Encodable { let text: String }
            let p = try? await self.api.post("capture/preview", body: Body(text: line), as: CapturePreviewInfo.self)
            guard !Task.isCancelled, self.text == line else { return }
            self.preview = p
            self.previewFor = line
        }
    }

    /// Who each name will be saved as.
    func choice(for index: Int) -> String {
        if let c = choices[index] { return c }
        return preview?.names[index].pick?.id ?? ""
    }

    func save(then close: @escaping () -> Void) {
        let line = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !line.isEmpty, running else { return }
        if case .saving = phase { return }
        pending?.cancel()
        phase = .saving
        // Only send choices when the preview is for this exact line; otherwise
        // the server reads it afresh and uses its own picks.
        let names = previewFor == text ? (preview?.names ?? []) : []
        let people: [CaptureChoice]? = names.isEmpty ? nil : names.indices.map { (i: Int) -> CaptureChoice in
            let id = choice(for: i)
            return id.isEmpty
                ? CaptureChoice(firstName: names[i].firstName, lastName: names[i].lastName)
                : CaptureChoice(id: id)
        }
        Task {
            struct Body: Encodable { let text: String; let people: [CaptureChoice]? }
            do {
                let saved = try await api.post("capture/save", body: Body(text: line, people: people), as: CaptureSaved.self)
                phase = .saved(saved)
                try? await Task.sleep(nanoseconds: 1_600_000_000)
                if case .saved = phase { close() }
            } catch {
                phase = .failed(error.localizedDescription)
            }
        }
    }

    func open(_ saved: CaptureSaved) { model.openCRM(saved.url) }
}

// MARK: - The panel's view

struct CaptureView: View {
    @ObservedObject var capture: CaptureModel
    var close: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                BrandMark(size: 26)
                TextField("Coffee with Sarah, follow up in 2 weeks", text: $capture.text)
                    .textFieldStyle(.plain)
                    .font(.system(size: 21))
                    .focused($focused)
                    .onSubmit { capture.save(then: close) }
                    .disabled(capture.phase == .saving)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)

            Divider()
            detail.padding(.horizontal, 16).padding(.vertical, 12)
        }
        .frame(width: CapturePanel.size.width - 40, alignment: .leading)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.primary.opacity(0.1)))
        .shadow(color: .black.opacity(0.25), radius: 18, y: 8)
        .padding(20)
        .frame(width: CapturePanel.size.width, height: CapturePanel.size.height, alignment: .top)
        .tint(Theme.accent)
        .onAppear { DispatchQueue.main.async { focused = true } }
    }

    @ViewBuilder
    private var detail: some View {
        if !capture.running {
            hint(icon: "exclamationmark.triangle.fill", color: Theme.warn, "\(Brand.name) isn’t running yet. Give it a moment.")
        } else {
            switch capture.phase {
            case .saved(let s):
                HStack(spacing: 8) {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.good)
                    Text(s.summary).fixedSize(horizontal: false, vertical: true)
                    Spacer()
                    Button("Open") { capture.open(s); close() }
                }
                .font(.callout)
            case .failed(let message):
                hint(icon: "exclamationmark.triangle.fill", color: Theme.bad, message)
            case .saving:
                HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Saving…").foregroundStyle(.secondary) }
                    .font(.callout)
            case .typing:
                if let p = capture.preview, !capture.text.isEmpty {
                    previewRow(p)
                } else {
                    hint(icon: "sparkles", color: Theme.accent,
                         "Say who and what happened: “Called Mom”, “Lunch with Tom from Stripe”, “Met Jess at Blue Bottle, follow up Friday”.")
                }
            }
        }
    }

    private func previewRow(_ p: CapturePreviewInfo) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                chip(p.label, systemImage: p.kind == nil ? "note.text" : "checkmark")
                ForEach(Array(p.names.enumerated()), id: \.offset) { i, name in
                    personMenu(i, name)
                }
                if let f = p.followUp {
                    chip("Follow up \(Self.day(f.dueOn))", systemImage: "bell")
                }
                Spacer(minLength: 0)
            }
            if p.ready {
                Text("Return to save · Esc to close").font(.caption).foregroundStyle(.secondary)
            } else {
                Text("Name someone so it knows who this was with.").font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private func personMenu(_ i: Int, _ name: CaptureName) -> some View {
        let chosen = capture.choice(for: i)
        let who = name.candidates.first { $0.id == chosen }
        let title = who?.name ?? "New: \([name.firstName, name.lastName].compactMap { $0 }.joined(separator: " "))"
        return Menu {
            ForEach(name.candidates) { c in
                Button { capture.choices[i] = c.id } label: {
                    Text(c.company.map { "\(c.name) · \($0)" } ?? c.name)
                }
            }
            if !name.candidates.isEmpty { Divider() }
            Button("Add as someone new") { capture.choices[i] = "" }
        } label: {
            Label(title, systemImage: who == nil ? "person.badge.plus" : "person.fill")
        }
        .menuStyle(.borderlessButton)
        .fixedSize()
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(Capsule().fill(name.ambiguous && capture.choices[i] == nil ? Theme.warn.opacity(0.18) : Color.primary.opacity(0.07)))
        .help(name.ambiguous ? "More than one person fits. Pick the right one." : "")
    }

    private func chip(_ text: String, systemImage: String) -> some View {
        Label(text, systemImage: systemImage)
            .font(.callout)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Capsule().fill(Color.primary.opacity(0.07)))
    }

    private func hint(icon: String, color: Color, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: icon).foregroundStyle(color)
            Text(text).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
        .font(.callout)
    }

    static func day(_ ymd: String) -> String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        guard let d = f.date(from: ymd) else { return ymd }
        return d.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }
}

// MARK: - Settings screen

/// Quick capture: pick the shortcut, try it.
struct QuickCaptureScreen: View {
    @ObservedObject var capture = QuickCapture.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            PageHeader(
                title: "Quick capture",
                subtitle: "Log a call, coffee or note from any app without opening \(Brand.name)."
            )
            Card(title: "Shortcut", systemImage: "keyboard") {
                Picker("Open quick capture with", selection: Binding(get: { capture.shortcut }, set: { capture.shortcut = $0 })) {
                    ForEach(QuickCapture.Shortcut.allCases) { Text($0.label).tag($0) }
                }
                .pickerStyle(.segmented)
                if let problem = capture.problem {
                    HStack { StatusDot(tone: .bad); Text(problem) }.font(.callout)
                } else if capture.registered {
                    HStack { StatusDot(tone: .good); Text("Press \(capture.shortcut.label) anywhere.") }.font(.callout)
                }
                Button { capture.show() } label: { Label("Try it now", systemImage: "bolt.fill") }
                    .buttonStyle(.primary)
            }
            Card(title: "How it reads what you type", systemImage: "text.magnifyingglass") {
                VStack(alignment: .leading, spacing: 6) {
                    example("Coffee with Sarah", "logs “Met” with Sarah")
                    example("Called Mom, follow up in 2 weeks", "logs a call and adds a reminder")
                    example("Met Jess Park from Stripe", "adds Jess at Stripe if they’re new")
                    example("Tom is moving to Austin", "saves a note on Tom’s page")
                }
                Text("Before you press Return it shows who it matched. Click a name to pick a different person or add someone new.")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func example(_ typed: String, _ result: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(typed).font(.callout.monospaced()).frame(width: 300, alignment: .leading)
            Text(result).font(.callout).foregroundStyle(.secondary)
        }
    }
}
