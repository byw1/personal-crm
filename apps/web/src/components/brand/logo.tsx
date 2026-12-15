import { BRAND, markShapes } from '@crm/brand';

/**
 * The mark: two linked rings. Drawn from @crm/brand so it matches the app
 * icon. `tone="ember"` paints it in the accent; `tone="ink"` follows the text.
 */
export function Mark({
  className = 'h-6 w-6',
  tone = 'ember',
  id = 'mark',
}: {
  className?: string;
  tone?: 'ember' | 'ink';
  /** Unique per page when more than one mark is shown (mask ids). */
  id?: string;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      aria-hidden
      className={`${className} ${tone === 'ember' ? 'text-accent-500' : ''}`}
      dangerouslySetInnerHTML={{ __html: markShapes('currentColor', id) }}
    />
  );
}

/** The app icon in miniature: the mark in white on an ember tile. */
export function AppTile({
  className = 'h-8 w-8',
  id = 'tile',
}: {
  className?: string;
  id?: string;
}) {
  return (
    <span
      aria-hidden
      className={`${className} inline-flex shrink-0 items-center justify-center rounded-[28%] bg-gradient-to-b from-[#ff7a59] to-accent-600 shadow-sm ring-1 ring-inset ring-black/5`}
    >
      <svg
        viewBox="0 0 100 100"
        className="h-[70%] w-[70%] text-white"
        dangerouslySetInnerHTML={{ __html: markShapes('currentColor', id) }}
      />
    </span>
  );
}

/** Mark and name together, for the header and the sign-in screens. */
export function Logo({ size = 'md', id = 'logo' }: { size?: 'md' | 'lg'; id?: string }) {
  const lg = size === 'lg';
  return (
    <span className="inline-flex items-center gap-2">
      <AppTile className={lg ? 'h-10 w-10' : 'h-7 w-7'} id={id} />
      <span
        className={`font-display font-semibold tracking-tight ${lg ? 'text-xl' : 'text-[15px]'}`}
      >
        {BRAND.name}
      </span>
    </span>
  );
}
