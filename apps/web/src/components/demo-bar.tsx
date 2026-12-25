import { BRAND } from '@crm/brand';

/** Above every page of the public demo: what this is, start over, get the real thing. */
export function DemoBar() {
  return (
    <aside
      aria-label="About this demo"
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-neutral-900 px-4 py-2 text-center text-sm text-white dark:bg-neutral-800"
    >
      <span>A demo only you can see. It’s deleted when you’re done.</span>
      <span className="flex items-center gap-4">
        <form action="/demo/start" method="post">
          <button className="underline underline-offset-2">Start over</button>
        </form>
        <a
          href={`https://github.com/${BRAND.repo}#readme`}
          className="font-medium underline underline-offset-2"
        >
          Get your own
        </a>
      </span>
    </aside>
  );
}
