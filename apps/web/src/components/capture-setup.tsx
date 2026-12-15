'use client';

import { useState, useTransition } from 'react';
import { newCaptureKeyAction } from '@/server/data-actions';
import { linkButtonClass, quietButtonClass } from './ui';

/** The bookmarklet to drag, and the key and steps for the iOS Shortcuts. */
export function CaptureSetup({ origin, hasKey }: { origin: string; hasKey: boolean }) {
  const [key, setKey] = useState<string | null>(null);
  const [had, setHad] = useState(hasKey);
  const [pending, start] = useTransition();

  const bookmarklet = `javascript:(()=>{const s=String(getSelection()).slice(0,4000);window.open(${JSON.stringify(
    `${origin}/capture`,
  )}+'?title='+encodeURIComponent(document.title)+'&url='+encodeURIComponent(location.href)+'&text='+encodeURIComponent(s),'crm-capture','width=560,height=760')})()`;

  return (
    <div className="space-y-6 text-sm">
      <div>
        <h3 className="font-medium">Bookmarklet (any browser)</h3>
        <p className="mt-1 text-neutral-600 dark:text-neutral-400">
          Drag this to your bookmarks bar. On a LinkedIn profile, an email, or anything with a
          signature (select it first), click it: a small window opens with the person filled in, or
          shows them if you already have them.
        </p>
        <p className="mt-3">
          {/* React blocks javascript: URLs in href, so set it after mount. */}
          <a
            ref={(el) => {
              if (el) el.setAttribute('href', bookmarklet);
            }}
            onClick={(e) => e.preventDefault()}
            className="inline-block cursor-grab rounded-md border border-dashed border-neutral-400 px-3 py-1.5 font-medium"
          >
            + Add to CRM
          </a>
        </p>
      </div>

      <div>
        <h3 className="font-medium">iPhone Shortcuts</h3>
        <p className="mt-1 text-neutral-600 dark:text-neutral-400">
          Two shortcuts: <b>Add person</b> (from the share sheet, say on a LinkedIn profile or a
          selected signature) and <b>Log touch</b> (“Hey Siri, log touch”). Each is one
          <i> Get Contents of URL</i> action with this key.
        </p>
        <div className="mt-3 rounded-lg bg-neutral-100 p-3 dark:bg-neutral-800">
          {key ? (
            <>
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                Your key. Copy it now; it won’t be shown again.
              </p>
              <code className="mt-1 block select-all break-all font-mono text-xs">{key}</code>
            </>
          ) : (
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              {had
                ? 'A key is set. Make a new one if you lost it; the old one stops working.'
                : 'No key yet.'}
            </p>
          )}
          <button
            type="button"
            disabled={pending}
            className={`${quietButtonClass} mt-2`}
            onClick={() =>
              start(async () => {
                if (
                  had &&
                  !confirm('Make a new key? Shortcuts using the old one will stop working.')
                )
                  return;
                setKey(await newCaptureKeyAction());
                setHad(true);
              })
            }
          >
            {had ? 'Make a new key' : 'Make a key'}
          </button>
        </div>

        <details className="mt-3">
          <summary className={`${linkButtonClass} cursor-pointer`}>
            How to build “Add person”
          </summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-neutral-600 dark:text-neutral-400">
            <li>
              Shortcuts → + → name it “Add to CRM”. In its settings, turn on Show in Share Sheet
              (accepts Text, URLs, Safari web pages).
            </li>
            <li>
              Add <i>Get Contents of URL</i>: URL{' '}
              <code className="font-mono">{origin}/api/capture/person</code>, Method POST, Headers{' '}
              <code className="font-mono">Authorization</code> ={' '}
              <code className="font-mono">Bearer &lt;your key&gt;</code>, Request Body JSON with{' '}
              <code className="font-mono">text</code> = Shortcut Input.
            </li>
            <li>
              Optionally add <i>Ask for Input</i> first and send it as{' '}
              <code className="font-mono">note</code>.
            </li>
            <li>
              Add <i>Get Dictionary Value</i> “message” from the result, then{' '}
              <i>Show Notification</i>.
            </li>
          </ol>
        </details>
        <details className="mt-2">
          <summary className={`${linkButtonClass} cursor-pointer`}>
            How to build “Log touch”
          </summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-neutral-600 dark:text-neutral-400">
            <li>
              <i>Ask for Input</i> (Text): “Who?”
            </li>
            <li>
              <i>Choose from Menu</i>: Call, Text, Meet, Video, Email. In each, <i>Text</i> with the
              lowercase word.
            </li>
            <li>
              <i>Ask for Input</i>: “Anything to note?” (optional)
            </li>
            <li>
              <i>Get Contents of URL</i>:{' '}
              <code className="font-mono">{origin}/api/capture/touch</code>, POST, the same
              Authorization header, JSON body <code className="font-mono">who</code>,{' '}
              <code className="font-mono">kind</code>, <code className="font-mono">note</code>.
            </li>
            <li>
              <i>Get Dictionary Value</i> “message” (or “error”), then <i>Show Notification</i>.
            </li>
          </ol>
          <p className="mt-2 text-xs text-neutral-500">
            “who” can be a name, nickname, email or phone. If two people match, the reply names them
            so you can be more specific.
          </p>
        </details>
        <p className="mt-3 text-xs text-neutral-500">
          Your phone needs to reach this Mac: the same Wi-Fi, or the remote access set up for it. No
          key at all? A shortcut that just opens{' '}
          <code className="font-mono">{origin}/capture?text=…</code> in Safari works too.
        </p>
      </div>
    </div>
  );
}
