import AppKit
import Foundation

/// Sends one text through the Messages app, for texts you tapped Send on in
/// the CRM (see the web app's server/model/outbox.ts). It's iMessage first;
/// if that account can't take it, SMS through your iPhone (Text Message
/// Forwarding). macOS asks once to let the app control Messages.
///
/// The recipient and text are passed to AppleScript as arguments of a
/// handler, never pasted into the script, so nothing in a text can change
/// what the script does.
@MainActor
enum Messages {
    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    private static let source = """
    on sendText(theHandle, theBody)
        tell application "Messages"
            try
                set svc to 1st account whose service type = iMessage
                send theBody to participant theHandle of svc
                return "imessage"
            on error errIM
                try
                    set svc to 1st account whose service type = SMS
                    send theBody to participant theHandle of svc
                    return "sms"
                on error errSMS
                    error errIM
                end try
            end try
        end tell
    end sendText
    """

    private static func fourCC(_ s: String) -> FourCharCode {
        s.utf8.reduce(0) { ($0 << 8) | FourCharCode($1) }
    }

    /// Sends it, or throws with what Messages said.
    static func send(to handle: String, body: String) throws {
        guard let script = NSAppleScript(source: source) else {
            throw Failure(message: "Couldn't prepare the Messages script.")
        }
        var compileError: NSDictionary?
        guard script.compileAndReturnError(&compileError) else {
            throw Failure(message: "Couldn't prepare the Messages script.")
        }
        let params = NSAppleEventDescriptor.list()
        params.insert(NSAppleEventDescriptor(string: handle), at: 1)
        params.insert(NSAppleEventDescriptor(string: body), at: 2)

        // A "call this handler" Apple event ('ascr'/'psbr', handler name in
        // 'snam', lowercased as AppleScript wants) aimed at our own process.
        let event = NSAppleEventDescriptor(
            eventClass: fourCC("ascr"),
            eventID: fourCC("psbr"),
            targetDescriptor: NSAppleEventDescriptor.currentProcess(),
            returnID: AEReturnID(-1), // kAutoGenerateReturnID
            transactionID: AETransactionID(0) // kAnyTransactionID
        )
        event.setParam(NSAppleEventDescriptor(string: "sendtext"), forKeyword: fourCC("snam"))
        event.setParam(params, forKeyword: fourCC("----"))

        var error: NSDictionary?
        script.executeAppleEvent(event, error: &error)
        if let error {
            let message = error[NSAppleScript.errorMessage] as? String ?? "Messages couldn't send it."
            let code = error[NSAppleScript.errorNumber] as? Int ?? 0
            if code == -1743 {
                throw Failure(message: "macOS didn't let the app use Messages. Allow it in System Settings → Privacy & Security → Automation.")
            }
            throw Failure(message: message)
        }
    }
}
