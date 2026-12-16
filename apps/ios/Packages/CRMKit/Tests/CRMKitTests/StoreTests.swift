import Foundation
import XCTest
@testable import CRMKit

final class PairingTests: XCTestCase {
    let token = "crmd_" + String(repeating: "A", count: 43)

    func testQRLink() {
        let c = Credentials.parse("personalcrm://pair?server=https%3A%2F%2Fmini.tail1.ts.net&token=\(token)")
        XCTAssertEqual(c?.server.absoluteString, "https://mini.tail1.ts.net")
        XCTAssertEqual(c?.token, token)
    }

    func testTypedCode() {
        XCTAssertEqual(Credentials.parse("http://192.168.1.5:3100/ \(token)\n")?.server.absoluteString,
                       "http://192.168.1.5:3100")
        XCTAssertEqual(Credentials.parse("mini.tail1.ts.net \(token)")?.server.absoluteString,
                       "https://mini.tail1.ts.net")
        XCTAssertNil(Credentials.parse("https://x.example crmk_capturekey"))
        XCTAssertNil(Credentials.parse("hello"))
        XCTAssertNil(Credentials.parse("ftp://x \(token)"))
    }
}

final class StoreTests: XCTestCase {
    func tempStore() -> Store {
        Store(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
    }

    func testQueuedTouchShowsStraightAwayAndSurvivesRestart() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let store = Store(directory: dir)
        let snap = try fixture()
        store.saveSnapshot(snap)
        let lena = try XCTUnwrap(snap.people.first { $0.firstName == "Lena" })
        XCTAssertEqual(store.snapshot.duePeople.first?.id, lena.id)

        store.enqueue(.logTouch(personId: lena.id, name: lena.name, kind: .call, note: "Spring visit",
                                at: fixtureNow))
        let after = Store(directory: dir).snapshot
        XCTAssertFalse(after.due.contains { $0.id == lena.id })
        let l = try XCTUnwrap(after.person(lena.id))
        XCTAssertEqual(l.lastTouchKind, "call")
        XCTAssertEqual(l.lastTouchNote, "Spring visit")
        XCTAssertEqual(l.health, "ok")
        XCTAssertEqual(Store(directory: dir).outbox.count, 1)
        XCTAssertEqual(Store(directory: dir).outbox.first?.summary, "Called Lena")
    }

    func testReminderDoneAndSnooze() throws {
        let store = tempStore()
        let snap = try fixture()
        store.saveSnapshot(snap)
        let r = try XCTUnwrap(snap.reminders.first)
        store.enqueue(.reminderDone(id: r.id, title: r.title))
        XCTAssertFalse(store.snapshot.reminders.contains { $0.id == r.id })
        let due = try XCTUnwrap(snap.duePeople.last)
        store.enqueue(.snooze(personId: due.id, name: due.name, until: "2026-12-23"))
        XCTAssertFalse(store.snapshot.due.contains { $0.id == due.id })
    }

    func testBodyCarriesClientId() {
        let a = PendingAction.addPerson(["name": "Jess Park", "email": " ", "link": "https://linkedin.com/in/jess"])
        XCTAssertEqual(a.body["clientId"], .string(a.id))
        XCTAssertNil(a.body["email"])
        XCTAssertEqual(a.summary, "Added Jess Park")
    }

    func testSignOutClearsEverything() throws {
        let store = tempStore()
        store.credentials = Credentials(server: URL(string: "https://x.example")!, token: "crmd_x")
        store.saveSnapshot(try fixture())
        store.enqueue(.reminderDone(id: "r", title: "t"))
        store.signOut()
        XCTAssertNil(store.credentials)
        XCTAssertFalse(store.hasSnapshot)
        XCTAssertTrue(store.outbox.isEmpty)
    }

    func testSyncWithoutPairingDoesNothing() async {
        let outcome = await Syncer(store: tempStore()).sync()
        XCTAssertEqual(outcome, .notPaired)
    }

    func testSyncWhenServerIsDownKeepsTheQueue() async throws {
        let store = tempStore()
        // Port 9 on localhost: nothing listens, so the connection is refused.
        store.credentials = Credentials(server: URL(string: "http://127.0.0.1:9")!, token: "crmd_test")
        store.enqueue(.reminderDone(id: "r1", title: "Call the bank"))
        let outcome = await Syncer(store: store).sync()
        guard case .offline = outcome else { return XCTFail("expected offline, got \(outcome)") }
        XCTAssertEqual(store.outbox.count, 1)
        XCTAssertEqual(store.outbox.first?.attempts, 1)
        XCTAssertNotNil(store.status.lastError)
    }
}
