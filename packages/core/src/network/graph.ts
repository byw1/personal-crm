/**
 * Lays out a small network (up to a few hundred nodes) for drawing as SVG: a
 * force-directed layout (Fruchterman–Reingold) that is deterministic, so the
 * same people always land in the same places and the server can draw it.
 */
export interface LayoutNode {
  id: string;
  /** Keep this node at the centre (the person you're exploring around). */
  pinned?: boolean;
}

export interface LayoutEdge {
  a: string;
  b: string;
  /** Pull strength, 1 by default. */
  weight?: number;
}

export interface Point {
  x: number;
  y: number;
}

/** A small stable hash, for starting positions. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Positions in a `width` × `height` box with `pad` kept clear at the edges.
 * Nodes start on a spiral ordered by id hash, then settle over `iterations`.
 */
export function layoutGraph(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  opts: {
    width?: number;
    height?: number;
    pad?: number;
    iterations?: number;
    /** Nodes end at least this far apart (as room allows), so circles don't overlap. */
    minDist?: number;
  } = {},
): Map<string, Point> {
  const width = opts.width ?? 800;
  const height = opts.height ?? 560;
  const pad = opts.pad ?? 40;
  const n = nodes.length;
  const out = new Map<string, Point>();
  if (n === 0) return out;
  const cx = width / 2;
  const cy = height / 2;
  if (n === 1) {
    out.set(nodes[0]!.id, { x: cx, y: cy });
    return out;
  }
  const idx = new Map(nodes.map((nd, i) => [nd.id, i]));
  const order = [...nodes.keys()].sort((a, b) => hash(nodes[a]!.id) - hash(nodes[b]!.id));
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const r0 = Math.min(width, height) / 2 - pad;
  order.forEach((i, k) => {
    const angle = k * 2.399963; // golden angle
    const r = r0 * Math.sqrt((k + 0.5) / n);
    xs[i] = cx + r * Math.cos(angle);
    ys[i] = cy + r * Math.sin(angle);
  });
  const pinned = nodes.map((nd) => !!nd.pinned);
  pinned.forEach((p, i) => {
    if (p) {
      xs[i] = cx;
      ys[i] = cy;
    }
  });
  const links = edges
    .map((e) => ({ a: idx.get(e.a), b: idx.get(e.b), w: e.weight ?? 1 }))
    .filter(
      (e): e is { a: number; b: number; w: number } =>
        e.a !== undefined && e.b !== undefined && e.a !== e.b,
    );

  const area = (width - 2 * pad) * (height - 2 * pad);
  const k = Math.sqrt(area / n) * 0.9;
  const iterations = opts.iterations ?? (n > 150 ? 120 : 300);
  // Runs unbounded, with a pull to the middle so separate groups stay near
  // each other, then the result is scaled to fit the box.
  const gravity = 0.25;
  let temp = Math.min(width, height) / 6;
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  for (let it = 0; it < iterations; it++) {
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let ddx = xs[i]! - xs[j]!;
        let ddy = ys[i]! - ys[j]!;
        let d2 = ddx * ddx + ddy * ddy;
        if (d2 < 0.01) {
          ddx = ((i * 7 + j * 13) % 10) / 10 - 0.5;
          ddy = ((i * 11 + j * 3) % 10) / 10 - 0.5;
          d2 = ddx * ddx + ddy * ddy || 0.01;
        }
        const f = (k * k) / d2; // repulsion k²/d along the unit vector
        dx[i] = dx[i]! + ddx * f;
        dy[i] = dy[i]! + ddy * f;
        dx[j] = dx[j]! - ddx * f;
        dy[j] = dy[j]! - ddy * f;
      }
    }
    for (const { a, b, w } of links) {
      const ddx = xs[a]! - xs[b]!;
      const ddy = ys[a]! - ys[b]!;
      const d = Math.sqrt(ddx * ddx + ddy * ddy) || 0.01;
      const f = (d / k) * Math.min(3, w); // attraction d²/k along the unit vector
      dx[a] = dx[a]! - ddx * f;
      dy[a] = dy[a]! - ddy * f;
      dx[b] = dx[b]! + ddx * f;
      dy[b] = dy[b]! + ddy * f;
    }
    for (let i = 0; i < n; i++) {
      dx[i] = dx[i]! + (cx - xs[i]!) * gravity * (k / 10);
      dy[i] = dy[i]! + (cy - ys[i]!) * gravity * (k / 10);
    }
    for (let i = 0; i < n; i++) {
      if (pinned[i]) continue;
      const len = Math.sqrt(dx[i]! * dx[i]! + dy[i]! * dy[i]!) || 1;
      const step = Math.min(len, temp);
      xs[i] = xs[i]! + (dx[i]! / len) * step;
      ys[i] = ys[i]! + (dy[i]! / len) * step;
    }
    temp = Math.max(0.5, temp * 0.97);
  }
  // Fit to the box. With a pinned node, scale around the centre so it stays there.
  const anyPinned = pinned.some(Boolean);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, xs[i]!);
    maxX = Math.max(maxX, xs[i]!);
    minY = Math.min(minY, ys[i]!);
    maxY = Math.max(maxY, ys[i]!);
  }
  const halfW = width / 2 - pad;
  const halfH = height / 2 - pad;
  if (anyPinned) {
    const sx = halfW / Math.max(1e-6, cx - minX, maxX - cx);
    const sy = halfH / Math.max(1e-6, cy - minY, maxY - cy);
    for (let i = 0; i < n; i++) {
      xs[i] = cx + (xs[i]! - cx) * sx;
      ys[i] = cy + (ys[i]! - cy) * sy;
    }
  } else {
    const mx = (minX + maxX) / 2;
    const my = (minY + maxY) / 2;
    const sx = halfW / Math.max(1e-6, (maxX - minX) / 2);
    const sy = halfH / Math.max(1e-6, (maxY - minY) / 2);
    for (let i = 0; i < n; i++) {
      xs[i] = cx + (xs[i]! - mx) * sx;
      ys[i] = cy + (ys[i]! - my) * sy;
    }
  }
  // Push apart anything still too close, inside the box.
  const minDist = opts.minDist ?? 0;
  if (minDist > 0) {
    for (let pass = 0; pass < 60; pass++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const ddx = xs[j]! - xs[i]!;
          const ddy = ys[j]! - ys[i]!;
          const d = Math.sqrt(ddx * ddx + ddy * ddy);
          if (d >= minDist) continue;
          moved = true;
          const ux = d > 0.01 ? ddx / d : Math.cos(i + j);
          const uy = d > 0.01 ? ddy / d : Math.sin(i + j);
          const push = (minDist - d) / (pinned[i] || pinned[j] ? 1 : 2);
          if (!pinned[i]) {
            xs[i] = xs[i]! - ux * push;
            ys[i] = ys[i]! - uy * push;
          }
          if (!pinned[j]) {
            xs[j] = xs[j]! + ux * push;
            ys[j] = ys[j]! + uy * push;
          }
        }
      }
      for (let i = 0; i < n; i++) {
        xs[i] = Math.min(width - pad, Math.max(pad, xs[i]!));
        ys[i] = Math.min(height - pad, Math.max(pad, ys[i]!));
      }
      if (!moved) break;
    }
  }
  nodes.forEach((nd, i) =>
    out.set(nd.id, { x: Math.round(xs[i]! * 10) / 10, y: Math.round(ys[i]! * 10) / 10 }),
  );
  return out;
}
