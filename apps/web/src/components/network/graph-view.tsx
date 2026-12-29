'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';

export interface DrawnNode {
  id: string;
  name: string;
  initials: string;
  color: string;
  degree: number;
  focus: boolean;
  x: number;
  y: number;
}

export interface DrawnEdge {
  a: string;
  b: string;
  strength: number;
  label: string;
}

const FILL: Record<string, string> = {
  rose: 'fill-rose-500',
  amber: 'fill-amber-500',
  sky: 'fill-sky-500',
  emerald: 'fill-emerald-500',
  violet: 'fill-violet-500',
  neutral: 'fill-neutral-400 dark:fill-neutral-500',
};

/**
 * The network drawing. Positions come from the server (a deterministic
 * layout); this adds hover and focus: point at someone to light up their
 * links and see their name, tap to centre the graph on them.
 */
export function GraphView({
  nodes,
  edges,
  width,
  height,
  hrefFor,
  label,
}: {
  nodes: DrawnNode[];
  edges: DrawnEdge[];
  width: number;
  height: number;
  /** Query string to append, keeping the filters (`&kinds=…`). */
  hrefFor: string;
  label: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const near = useMemo(() => {
    if (!hover) return null;
    const s = new Set([hover]);
    for (const e of edges) {
      if (e.a === hover) s.add(e.b);
      if (e.b === hover) s.add(e.a);
    }
    return s;
  }, [hover, edges]);
  const maxDegree = Math.max(1, ...nodes.map((n) => n.degree));
  const radius = (n: DrawnNode) =>
    n.focus ? 16 : 6 + Math.round(7 * Math.sqrt(n.degree / maxDegree));
  // Names always shown for the focus and the best-connected few; others on hover.
  const named = useMemo(() => {
    const top = [...nodes].sort((a, b) => b.degree - a.degree).slice(0, 6);
    return new Set([...top.map((n) => n.id), ...nodes.filter((n) => n.focus).map((n) => n.id)]);
  }, [nodes]);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="group"
      aria-label={label}
      className="h-auto w-full select-none touch-manipulation"
      onMouseLeave={() => setHover(null)}
    >
      {/* The usual look sits on the group; a line only says how it differs. */}
      <g className="stroke-neutral-300 dark:stroke-neutral-700">
        {edges.map((e) => {
          const a = byId.get(e.a);
          const b = byId.get(e.b);
          if (!a || !b) return null;
          const lit = !!hover && (e.a === hover || e.b === hover);
          return (
            <line
              key={`${e.a}-${e.b}`}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              strokeWidth={lit ? 2.5 : Math.round(75 + e.strength * 150) / 100}
              className={
                lit ? 'stroke-accent-600 dark:stroke-accent-400' : hover ? 'opacity-20' : undefined
              }
            >
              <title>{e.label}</title>
            </line>
          );
        })}
      </g>
      <g>
        {nodes.map((n) => {
          const r = radius(n);
          const dim = near && !near.has(n.id);
          return (
            <Link
              key={n.id}
              href={`/network?focus=${n.id}${hrefFor}`}
              aria-label={`${n.name}, ${n.degree} ${n.degree === 1 ? 'link' : 'links'}${n.focus ? ' (centre)' : ''}`}
              onMouseEnter={() => setHover(n.id)}
              onFocus={() => setHover(n.id)}
              onBlur={() => setHover(null)}
              className={`outline-none transition-opacity focus-visible:[&>circle:first-child]:stroke-accent-600 ${dim ? 'opacity-30' : 'opacity-100'}`}
            >
              <circle
                cx={n.x}
                cy={n.y}
                r={r + 3}
                className={`fill-white stroke-[2.5] dark:fill-neutral-950 ${
                  n.focus || n.id === hover
                    ? 'stroke-accent-600 dark:stroke-accent-400'
                    : 'stroke-transparent'
                }`}
              />
              <circle cx={n.x} cy={n.y} r={r} className={FILL[n.color] ?? FILL.neutral} />
            </Link>
          );
        })}
      </g>
      {/* Initials and names drawn outside the links (whose names are their
          aria-labels), on top, so none hides behind a neighbour. */}
      <g aria-hidden className="pointer-events-none">
        {nodes.map((n) =>
          radius(n) >= 11 ? (
            <text
              key={`i-${n.id}`}
              x={n.x}
              y={n.y}
              dy="0.35em"
              textAnchor="middle"
              className={`fill-white text-[10px] font-semibold transition-opacity ${near && !near.has(n.id) ? 'opacity-30' : ''}`}
            >
              {n.initials}
            </text>
          ) : null,
        )}
        {nodes.map((n) => {
          const show = named.has(n.id) || n.id === hover || (near?.has(n.id) ?? false);
          if (!show) return null;
          return (
            <text
              key={n.id}
              x={n.x}
              y={n.y + radius(n) + 13}
              textAnchor="middle"
              className="fill-neutral-800 stroke-white text-[11px] font-medium [paint-order:stroke] [stroke-width:3px] dark:fill-neutral-100 dark:stroke-neutral-950"
            >
              {n.name}
            </text>
          );
        })}
      </g>
    </svg>
  );
}
