import AVFoundation
import CRMKit
import SwiftUI

/// First run: scan the QR code on Settings → iPhone in the CRM. One step.
struct PairView: View {
    @Environment(AppModel.self) private var model
    @State private var scanning = false
    @State private var typing = false
    @State private var code = ""
    @State private var working = false

    var body: some View {
        VStack(spacing: 24) {
            Spacer()
            Mark(size: 88)
            VStack(spacing: 8) {
                Text("Personal CRM").font(.largeTitle.weight(.bold))
                Text("Your people, on your iPhone. Works offline, with widgets and Siri.")
                    .multilineTextAlignment(.center).foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 12) {
                Step(n: 1, text: "On your Mac, open the CRM and go to Settings → iPhone.")
                Step(n: 2, text: "Click Pair an iPhone.")
                Step(n: 3, text: "Tap Scan code below and point at the QR code.")
            }
            .padding()
            .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16))

            if let error = model.pairingError {
                Text(error).font(.footnote).foregroundStyle(Theme.bad).multilineTextAlignment(.center)
            }
            Spacer()
            Button {
                scanning = true
            } label: {
                HStack {
                    if working { ProgressView().tint(.white) }
                    Text(working ? "Connecting…" : "Scan code").bold()
                }
                .frame(maxWidth: .infinity, minHeight: 52)
                .foregroundStyle(.white)
                .background(Theme.gradient, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .disabled(working)
            Button("Enter code instead") { typing = true }
                .font(.subheadline)
        }
        .padding(24)
        .sheet(isPresented: $scanning) {
            ScannerSheet { value in
                scanning = false
                connect(value)
            }
        }
        .alert("Enter code", isPresented: $typing) {
            TextField("Paste the code from Settings → iPhone", text: $code)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("Connect") { connect(code) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Under the QR code, click Copy next to “Enter code”, and paste it here.")
        }
    }

    private func connect(_ value: String) {
        working = true
        Task {
            await model.pair(code: value)
            working = false
        }
    }
}

private struct Step: View {
    let n: Int
    let text: String
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Text("\(n)").font(.subheadline.bold()).foregroundStyle(.white)
                .frame(width: 24, height: 24).background(Theme.accent, in: Circle())
            Text(text).font(.subheadline)
        }
    }
}

/// The camera, looking for a QR code.
struct ScannerSheet: View {
    @Environment(\.dismiss) private var dismiss
    let found: (String) -> Void
    @State private var denied = AVCaptureDevice.authorizationStatus(for: .video) == .denied

    var body: some View {
        NavigationStack {
            ZStack {
                if denied || AVCaptureDevice.default(for: .video) == nil {
                    ContentUnavailableView("No camera", systemImage: "camera.fill",
                                           description: Text("Allow camera access in Settings, or use Enter code instead."))
                } else {
                    QRScanner(found: found).ignoresSafeArea()
                    RoundedRectangle(cornerRadius: 24).stroke(Color.white, lineWidth: 3)
                        .frame(width: 240, height: 240)
                }
            }
            .navigationTitle("Scan the code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }
}

struct QRScanner: UIViewControllerRepresentable {
    let found: (String) -> Void

    func makeUIViewController(context: Context) -> ScannerController {
        let c = ScannerController()
        c.found = found
        return c
    }

    func updateUIViewController(_ controller: ScannerController, context: Context) {}
}

final class ScannerController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var found: ((String) -> Void)?
    private let session = AVCaptureSession()
    private var preview: AVCaptureVideoPreviewLayer?
    private var done = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: setUp()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { ok in
                if ok { DispatchQueue.main.async { self.setUp() } }
            }
        default: break
        }
    }

    private func setUp() {
        guard let camera = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: camera),
              session.canAddInput(input) else { return }
        session.addInput(input)
        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else { return }
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        output.metadataObjectTypes = [.qr]
        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspectFill
        view.layer.addSublayer(layer)
        preview = layer
        layer.frame = view.bounds
        DispatchQueue.global(qos: .userInitiated).async { [session] in session.startRunning() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview?.frame = view.bounds
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        let s = session
        DispatchQueue.global(qos: .userInitiated).async { s.stopRunning() }
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject],
                        from connection: AVCaptureConnection) {
        guard !done, let value = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue,
              Credentials.parse(value) != nil else { return }
        done = true
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        found?(value)
    }
}
