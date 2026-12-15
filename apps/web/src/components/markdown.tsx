import Link from 'next/link';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { mentionsToLinks } from '@crm/core/shared';

/**
 * A note's markdown, with @mentions as links. Raw HTML in notes is not
 * rendered (react-markdown's default), so a pasted snippet can't run script.
 */
export function Markdown({ body }: { body: string }) {
  return (
    <div className="prose-note text-sm leading-relaxed">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) =>
            href?.startsWith('/') && !href.startsWith('//') && !href.startsWith('/\\') ? (
              <Link
                href={href}
                className="font-medium text-sky-700 hover:underline dark:text-sky-400"
              >
                {children}
              </Link>
            ) : (
              <a href={href} target="_blank" rel="noreferrer noopener" className="underline">
                {children}
              </a>
            ),
        }}
      >
        {mentionsToLinks(body)}
      </ReactMarkdown>
    </div>
  );
}
