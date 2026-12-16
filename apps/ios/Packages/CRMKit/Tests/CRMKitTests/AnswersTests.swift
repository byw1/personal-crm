import Foundation
import XCTest
@testable import CRMKit

/// The fixture is a real snapshot from the server's sample workspace
/// (apps/web/test/mobile.test.ts checks it still matches what the server sends).
func fixture() throws -> Snapshot {
    let url = try XCTUnwrap(Bundle.module.url(forResource: "snapshot", withExtension: "json", subdirectory: "Fixtures"))
    return try JSONDecoder().decode(Snapshot.self, from: Data(contentsOf: url))
}

let fixtureNow = ISODate.parse("2026-12-16T17:00:00.000Z")!

final class AnswersTests: XCTestCase {
    func testDecodesTheServerSnapshot() throws {
        let s = try fixture()
        XCTAssertEqual(s.version, 1)
        XCTAssertEqual(s.people.count, 11)
        XCTAssertEqual(s.duePeople.count, 5)
        XCTAssertEqual(s.duePeople.first?.name, "Lena Fischer")
        XCTAssertFalse(s.reminders.isEmpty)
    }

    func testLastTalked() throws {
        let a = Answerer(try fixture(), now: fixtureNow)
        let r = a.answer("When did I last talk to Aiko?")
        XCTAssertEqual(r.text, "You called Aiko 3 weeks ago: “Thinking about going freelance.”")
        XCTAssertNotNil(r.personId)
        XCTAssertTrue(a.answer("when did i last speak with lena fischer").text.hasPrefix("You texted Lena"))
        XCTAssertTrue(a.answer("When did I last talk to Lena").text.contains("due for a check-in"))
    }

    func testFamily() throws {
        let a = Answerer(try fixture(), now: fixtureNow)
        // Two Toms: the one with kids saved answers.
        XCTAssertEqual(a.answer("What's Tom's kid's name?").text, "Tom’s kids are Mia and Leo.")
        XCTAssertEqual(a.answer("What’s Tom Okafor’s daughter called").text, "Tom’s daughter is Mia.")
        XCTAssertEqual(a.answer("Who is Tom Okafor's wife?").text, "Tom’s wife is Priya.")
        XCTAssertTrue(a.answer("What's Aiko's husband's name").text.hasPrefix("I don’t have Aiko’s spouse"))
    }

    func testBirthdayWorkAndAbout() throws {
        let a = Answerer(try fixture(), now: fixtureNow)
        XCTAssertTrue(a.answer("When is Maya's birthday?").text.hasPrefix("Maya’s birthday is December 20, in 4 days"))
        XCTAssertEqual(a.answer("Where does Aiko work?").text, "Aiko is a Design Lead at Brightline Studio.")
        let about = a.answer("Tell me about Jonah").text
        XCTAssertTrue(about.contains("Just had a baby"), about)
        XCTAssertTrue(about.contains("You video called Jonah 6 days ago"), about)
        XCTAssertTrue(about.contains("Send the baby book"), about)
    }

    func testWhoIsDueAndUnknown() throws {
        let a = Answerer(try fixture(), now: fixtureNow)
        let due = a.answer("Who should I reach out to today?").text
        XCTAssertTrue(due.hasPrefix("5 people are due: Lena, Priya, Maya, Grace and Marcus."), due)
        XCTAssertEqual(a.answer("When did I last talk to Zed?").text, "I couldn’t find anyone called Zed in your CRM.")
        XCTAssertTrue(a.answer("Any birthdays coming up?").text.hasPrefix("Birthdays coming up: Maya Okafor in 4 days"))
    }

    func testSearch() throws {
        let f = PeopleFinder(try fixture().people)
        XCTAssertEqual(f.search("tom").count, 2)
        XCTAssertEqual(f.search("tom ok").first?.name, "Tom Okafor")
        XCTAssertEqual(f.search("LENA").first?.name, "Lena Fischer")
        XCTAssertTrue(f.search("zzz").isEmpty)
    }

    func testSayAgo() {
        XCTAssertEqual(Say.daysAgo(0), "today")
        XCTAssertEqual(Say.daysAgo(1), "yesterday")
        XCTAssertEqual(Say.daysAgo(20), "2 weeks ago")
        XCTAssertEqual(Say.daysAgo(100), "about 3 months ago")
        XCTAssertEqual(Say.list(["a", "b", "c"]), "a, b and c")
    }
}
