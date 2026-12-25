import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Next.js renders a layout and its page at the same time, so the signed-in
 * layout's redirect doesn't stop the page: its output would go out in the body
 * of that redirect. Every page (and its title) has to check for itself, first.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'app', '(app)');
const pages = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((f) => /(^|\/)page\.tsx$/.test(f))
  .map((f) => join(root, f));

/** The first statement of a function, found from its declaration. */
function firstStatement(source: string, declaration: RegExp): string | null {
  const m = declaration.exec(source);
  if (!m) return null;
  let i = m.index + m[0].length;
  for (let depth = 0; i < source.length; i++) {
    if ('({['.includes(source[i]!)) depth++;
    else if (')}]'.includes(source[i]!) && --depth === 0) break;
  }
  return source.slice(i + 1).match(/^[^{]*\{\s*([^;]*;)/)?.[1] ?? '';
}

const guard = /^(const user = )?await requireUser\(\);$/;

describe('signed-in pages', () => {
  it('finds the pages', () => expect(pages.length).toBeGreaterThan(40));

  it.each(pages.map((p) => [relative(root, p), p]))('%s checks sign-in first', (_name, path) => {
    const source = readFileSync(path, 'utf8');
    expect(firstStatement(source, /export default (?:async )?function \w+/)).toMatch(guard);
    const title = firstStatement(source, /export (?:async )?function generateMetadata/);
    if (title !== null) expect(title).toMatch(guard);
  });
});
