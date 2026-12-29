import Link from 'next/link';
import { BRAND } from '@crm/brand';
import { db } from '@/server/db';
import { sampleStatus } from '@/server/model/sample';
import { HelpShortcuts } from '@/components/help-shortcuts';
import { LoadSampleButton, RemoveSampleButton } from '@/components/onboarding';
import { Section, buttonClass } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Help' };

const GUIDE = `https://github.com/${BRAND.repo}/blob/main/docs/guide`;

const linkClass = 'underline underline-offset-2 hover:text-neutral-900 dark:hover:text-neutral-100';

function P({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-neutral-600 dark:text-neutral-400">{children}</p>;
}

/** How the app works, every shortcut, and setting up the phone. */
export default async function HelpPage() {
  await requireUser();
  const sample = sampleStatus(db());
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Help</h1>
        <p className="mt-1 text-sm text-neutral-500">
          How {BRAND.name} works, the keyboard shortcuts, and getting it on your phone. The full
          guide is{' '}
          <a href={`${GUIDE}/README.md`} className={linkClass}>
            on GitHub
          </a>
          .
        </p>
      </div>

      <Section title="Getting started">
        <div className="space-y-3">
          <P>
            The tour takes a minute and walks through Today. With nobody in here yet, load the
            sample people first so there’s something to see.
          </P>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/?tour=1" className={buttonClass}>
              Take the tour
            </Link>
            {sample.loaded ? <RemoveSampleButton /> : <LoadSampleButton />}
          </div>
        </div>
      </Section>

      <Section title="The daily loop">
        <div className="space-y-3">
          <P>
            <b>Circles</b> say how often to check in: Inner circle every 2 weeks, Close monthly,
            Network quarterly (change them on{' '}
            <Link href="/circles" className={linkClass}>
              Circles
            </Link>
            ). Someone with no circle never comes due.
          </P>
          <P>
            <b>Today</b> lists who’s due, reminders that are due, and birthdays in the next two
            weeks. Tap <i>Called</i>, <i>Texted</i> or <i>Met</i> to log a touch: their clock resets
            and they drop off the list. <i>Snooze</i> if now isn’t the time.
          </P>
          <P>
            The <b>weekly review</b> goes through everyone who’s due or nearly due, one at a time.
            Today offers it when it’s been a week.
          </P>
          <P>
            On someone’s page, <b>Talk about next time</b> keeps a list of things to bring up; they
            show on Today and tick off when you log the touch.
          </P>
        </div>
      </Section>

      <Section title="It does some of the work for you">
        <div className="space-y-3">
          <P>
            <b>Open loops.</b> Write “I’ll send her the deck Friday” in a note and it shows on Today
            under Open loops. One tap makes it a reminder.
          </P>
          <P>
            <b>Even out.</b> When far more people are due than you can manage, Today offers to
            spread them over the coming days, about 3 a day (change it in{' '}
            <Link href="/settings/loop" className={linkClass}>
              Settings → Daily loop
            </Link>
            ).
          </P>
          <P>
            <b>Cadences that fit.</b> Once you’ve logged a few touches with someone, their page and{' '}
            <Link href="/circles#fit" className={linkClass}>
              Circles
            </Link>{' '}
            suggest a cadence that matches how often you really talk.
          </P>
          <P>
            <b>⌘K does things.</b> Type “snooze all Network till January”, “tag everyone at Stripe
            fintech” or “move everyone in Austin to Close”. It shows how many people first, and you
            can undo it.
          </P>
          <P>
            <b>Search by meaning.</b>{' '}
            <Link href="/people/meaning" className={linkClass}>
              Ask
            </Link>{' '}
            “who was thinking about leaving their job?” and notes that say “might quit” turn up too.
          </P>
          <P>
            <b>Nightly tidy-up.</b> Phone formats, email case and repeated details get fixed every
            night, with Undo. Sure duplicates and stale records are listed for you to decide.
          </P>
        </div>
      </Section>

      <Section title="Quick capture">
        <div className="space-y-3">
          <P>
            The box at the top of Today takes one line in plain words. It finds the people you name
            (or offers to add them), works out how you were in touch, and sets a reminder if you ask
            for one. It shows what it understood before you press Enter.
          </P>
          <ul className="list-disc space-y-1 pl-5 text-sm text-neutral-600 dark:text-neutral-400">
            <li>Coffee with Sarah from Stripe, follow up in 2 weeks</li>
            <li>Called Mum</li>
            <li>Texted Jonah and Maya about the trip</li>
            <li>Lunch with Sam, remind me to send the deck Friday</li>
          </ul>
        </div>
      </Section>

      <Section title="Keyboard shortcuts">
        <HelpShortcuts />
        <p className="mt-4 text-xs text-neutral-500">
          Single-key shortcuts don’t fire while you’re typing in a field; press Esc first. Press ?
          on any page to see what works there.
        </p>
      </Section>

      <Section id="iphone" title="On your iPhone">
        <div className="space-y-3">
          <P>
            <b>Open it on your phone.</b>{' '}
            <Link href="/settings" className={linkClass}>
              Settings → Access
            </Link>{' '}
            shows a QR code for each address. At home, the Wi-Fi address works. Away from home, use
            Tailscale: install it on the Mac and the phone, sign in to the same account, and press{' '}
            <i>Turn on https with Tailscale</i> on that page.
          </P>
          <P>
            <b>Add it to the Home Screen.</b> In Safari, open the Tailscale (https) address, tap
            Share, then <i>Add to Home Screen</i>. It opens full screen like an app, and passkeys
            (Face ID sign-in) work there too.
          </P>
          <P>
            <b>Log from anywhere with Shortcuts.</b> Two shortcuts, <i>Add person</i> (from the
            share sheet) and <i>Log touch</i> (“Hey Siri, log touch”), each one{' '}
            <i>Get Contents of URL</i> action with a key. Make the key and follow the steps under{' '}
            <Link href="/data#capture" className={linkClass}>
              Import &amp; export → Capture from anywhere
            </Link>
            . No key? A shortcut that opens{' '}
            <code className="font-mono text-xs">/capture?text=…</code> in Safari works too.
          </P>
          <P>
            Step-by-step with pictures of each action:{' '}
            <a href={`${GUIDE}/iphone.md`} className={linkClass}>
              the iPhone guide
            </a>
            .
          </P>
        </div>
      </Section>

      <Section id="android" title="On your Android phone">
        <P>
          Open the Tailscale (https) address in Chrome and tap{' '}
          <i>⋮ → Add to Home screen → Install</i>. Then the CRM is in the Share menu of every app:
          share a contact, a LinkedIn profile or a web page to it.{' '}
          <a href={`${GUIDE}/android.md`} className={linkClass}>
            The Android guide
          </a>{' '}
          has the steps.
        </P>
      </Section>

      <Section title="Claude, Zapier, the extension and rules" id="api">
        <div className="space-y-3">
          <P>
            <Link href="/rules" className={linkClass}>
              Rules
            </Link>{' '}
            do small follow-ups for you: “when I meet someone new, remind me to follow up in 3
            days”. Turn one on from the examples, or build your own.
          </P>
          <P>
            <Link href="/settings/claude" className={linkClass}>
              Settings → Claude
            </Link>{' '}
            connects your own Claude in one click. Ask it “who should I catch up with?” or “plan my
            week”. It can read and tidy up, but never sends anything.
          </P>
          <P>
            <Link href="/settings/integrations" className={linkClass}>
              Settings → Integrations
            </Link>{' '}
            connects the rest: install the browser extension for LinkedIn, or point Zapier and n8n
            at the API and webhooks. The API reference is{' '}
            <a
              href={`https://github.com/${BRAND.repo}/blob/main/docs/api.md`}
              className={linkClass}
            >
              on GitHub
            </a>
            .
          </P>
        </div>
      </Section>

      <Section title="Your data">
        <div className="space-y-3">
          <P>
            Everything is in one database file on the Mac. A backup runs every night;{' '}
            <Link href="/settings/backups" className={linkClass}>
              Settings → Backups
            </Link>{' '}
            picks the folder (an external drive or iCloud Drive is best) and restores any backup
            with one click. It can also keep a second copy somewhere else, and encrypt everything
            with a recovery key.
          </P>
          <P>
            Bring people in from Apple Contacts, Google, LinkedIn, WhatsApp, another CRM or any
            spreadsheet, and export everything any time, on{' '}
            <Link href="/data" className={linkClass}>
              Import &amp; export
            </Link>
            . Deleted things go to the{' '}
            <Link href="/trash" className={linkClass}>
              Trash
            </Link>{' '}
            first; ⌘Z undoes the last one.
          </P>
          <P>
            <Link href="/settings/sign-in" className={linkClass}>
              Settings → Sign-in
            </Link>{' '}
            changes your password, makes recovery codes in case you forget it, and logs who signed
            in and which keys were used. To hide someone from Claude and every other key, choose
            “Make private” on their page.
          </P>
        </div>
      </Section>
    </div>
  );
}
