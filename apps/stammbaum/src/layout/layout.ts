import type { FamilyGraph, Union } from '../parser/types';

export interface NodeBox {
  id: string;
  /** Centre of the bubble. */
  x: number;
  y: number;
  generation: number;
}

export interface UnionEdge extends Union {
  /** Point the children bus hangs from. */
  x: number;
  y: number;
}

export interface Layout {
  nodes: Map<string, NodeBox>;
  unions: UnionEdge[];
  width: number;
  height: number;
  /** Geometry constants the renderer needs to stay in sync with. */
  metrics: typeof METRICS;
}

export const METRICS = {
  nodeWidth: 132,
  nodeGap: 26,
  /** Vertical distance between two generations. */
  rowHeight: 210,
  bubbleRadius: 38,
  /** Gap between two unrelated top-level families. */
  clusterGap: 90,
  padding: 90,
};

/**
 * In places: someone whose own line comes down nearer than this to where
 * another couple's line ends moves away, until they are this far from it.
 */
const NEAR_UNDER = 0.3;
const CLEAR_UNDER = 0.5;

/**
 * Tidy generational layout.
 *
 * Generations come from a longest-path relaxation (partners share a row).
 * Horizontal placement is a recursive walk: a person's partners sit next to
 * them, each partnership's children are laid out as a band underneath, and the
 * partner row is then slid to sit above the middle of its children.
 *
 * Which side a family lands on follows `anchor` — whoever is looking: their
 * own ancestors start on the left, their partner's family stands to the
 * right. Without one, the oldest people go first in file order, so the sides
 * can change when someone new is written further up the file.
 */
export function layoutFamily(graph: FamilyGraph, anchor: string | undefined = graph.me): Layout {
  const generation = assignGenerations(graph);
  const unionsByPerson = new Map<string, Union[]>();
  for (const union of graph.unions) {
    for (const partner of union.partners) {
      const list = unionsByPerson.get(partner) ?? [];
      list.push(union);
      unionsByPerson.set(partner, list);
    }
  }

  // Brothers and sisters who married someone with a family of their own in
  // the file go last: their partner is placed to their right, and that
  // family further right still, so nobody else stands between the two.
  const hasParents = new Set(graph.unions.flatMap((u) => u.children));
  const marriedOut = (id: string) =>
    (unionsByPerson.get(id) ?? []).some((u) => u.partners.some((p) => p !== id && hasParents.has(p)));
  const inOrder = (children: string[]) => [...children].sort((a, b) => Number(marriedOut(a)) - Number(marriedOut(b)));

  const nodes = new Map<string, NodeBox>();
  const placedUnions = new Set<string>();
  const step = METRICS.nodeWidth + METRICS.nodeGap;

  interface Cluster {
    ids: string[];
    min: number;
    max: number;
  }

  const empty = (x: number): Cluster => ({ ids: [], min: x, max: x });

  const place = (id: string, x: number): Cluster => {
    if (nodes.has(id)) return empty(x);
    const gen = generation.get(id) ?? 0;
    nodes.set(id, { id, x, y: gen * METRICS.rowHeight, generation: gen });
    const cluster: Cluster = { ids: [id], min: x, max: x };

    const unions = (unionsByPerson.get(id) ?? []).filter((u) => !placedUnions.has(u.id));
    for (const union of unions) placedUnions.add(union.id);

    // Row of partner bubbles. With two or more partnerships the person sits in
    // the middle so both marriage links stay short.
    const spouses = unions.map((u) => u.partners.find((p) => p !== id));
    const row: Array<string | undefined> = [];
    const firstSpouse = spouses[0];
    if (unions.length >= 2 && firstSpouse && !nodes.has(firstSpouse)) {
      row.push(firstSpouse, id, ...spouses.slice(1));
    } else {
      row.push(id, ...spouses.slice(unions.length >= 2 ? 1 : 0));
    }
    // A couple married twice names the same partner twice; they get one bubble.
    const rowIds = [...new Set(row.filter((r): r is string => r !== undefined && (r === id || !nodes.has(r))))];

    // Children first: they decide how wide this cluster is.
    const groups: Array<{ union: Union; ids: string[]; min: number; max: number }> = [];
    let cursor = x;
    for (const union of unions) {
      const ids: string[] = [];
      let min = Infinity;
      let max = -Infinity;
      for (const child of inOrder(union.children)) {
        if (nodes.has(child)) continue;
        const sub = place(child, cursor);
        if (sub.ids.length === 0) continue;
        ids.push(...sub.ids);
        min = Math.min(min, sub.min);
        max = Math.max(max, sub.max);
        cursor = sub.max + step;
      }
      if (ids.length > 0) groups.push({ union, ids, min, max });
    }

    // Slide the partner row so each marriage sits above its own children.
    const indexOf = new Map(rowIds.map((rid, i) => [rid, i]));
    const offsets: number[] = [];
    for (const group of groups) {
      const slots = group.union.partners.map((p) => indexOf.get(p)).filter((i): i is number => i !== undefined);
      if (slots.length === 0) continue;
      const midSlot = (Math.min(...slots) + Math.max(...slots)) / 2;
      offsets.push((group.min + group.max) / 2 - midSlot * step);
    }
    const rowLeft = offsets.length > 0 ? Math.max(x, average(offsets)) : x;
    rowIds.forEach((rid, i) => {
      const node = nodes.get(rid);
      const rowGen = generation.get(rid) ?? gen;
      if (node && rid !== id) return;
      if (node) node.x = rowLeft + i * step;
      else nodes.set(rid, { id: rid, x: rowLeft + i * step, y: rowGen * METRICS.rowHeight, generation: rowGen });
      if (rid !== id) cluster.ids.push(rid);
    });

    // Re-centre each children band under its marriage, keeping bands in order.
    let guard = -Infinity;
    for (const group of groups) {
      const slots = group.union.partners.map((p) => indexOf.get(p)).filter((i): i is number => i !== undefined);
      const target =
        slots.length > 0
          ? rowLeft + ((Math.min(...slots) + Math.max(...slots)) / 2) * step
          : (group.min + group.max) / 2;
      const shift = Math.max(target - (group.min + group.max) / 2, guard - group.min);
      if (shift !== 0) shiftNodes(nodes, group.ids, shift);
      guard = group.max + shift + step;
      cluster.ids.push(...group.ids);
      cluster.min = Math.min(cluster.min, group.min + shift);
      cluster.max = Math.max(cluster.max, group.max + shift);
    }

    for (const rid of rowIds) {
      const node = nodes.get(rid)!;
      cluster.min = Math.min(cluster.min, node.x);
      cluster.max = Math.max(cluster.max, node.x);
    }
    return cluster;
  };

  // Oldest generation first so the tree grows downwards from its roots — but
  // a family whose child is already on the page, married into it, comes next,
  // right beside that child: in-laws' parents and siblings then stand over
  // them, instead of across someone else's branch.
  const first = lineage(graph, anchor);
  const rank = (id: string) => first.get(id) ?? Infinity;
  const pending = [...graph.people.keys()].sort(
    (a, b) => rank(a) - rank(b) || (generation.get(a) ?? 0) - (generation.get(b) ?? 0),
  );
  const attached = (id: string): number => {
    if (hasParents.has(id)) return -Infinity;
    const placed = (unionsByPerson.get(id) ?? []).flatMap((u) => u.children).map((child) => nodes.get(child)?.x);
    return Math.max(-Infinity, ...placed.filter((x): x is number => x !== undefined));
  };
  let cursor = 0;
  while (pending.length > 0) {
    // The family whose child sits furthest right goes next; with none, the oldest left.
    let next = 0;
    let best = -Infinity;
    pending.forEach((id, i) => {
      const x = nodes.has(id) ? -Infinity : attached(id);
      if (x > best) {
        best = x;
        next = i;
      }
    });
    const id = pending.splice(next, 1)[0]!;
    if (nodes.has(id)) continue;
    const cluster = place(id, cursor);
    if (cluster.ids.length > 0) cursor = cluster.max + METRICS.clusterGap + step;
  }

  refine(nodes, graph.unions);
  if (reorder(nodes, graph.unions)) refine(nodes, graph.unions);

  const unions: UnionEdge[] = graph.unions.map((union) => {
    const points = union.partners.map((p) => nodes.get(p)).filter((n): n is NodeBox => !!n);
    const x = points.length > 0 ? average(points.map((p) => p.x)) : 0;
    const y = points.length > 0 ? Math.max(...points.map((p) => p.y)) : 0;
    return { ...union, x, y };
  });

  return normalise(nodes, unions);
}

/**
 * The oldest ancestors of `anchor`, in the order their families go onto the
 * page: up through each parent in the order the file names them, then the
 * same for each partner — so one's own family is on the left, and the family
 * one married into on the right of it. Whoever is written first in the file
 * no longer decides.
 */
function lineage(graph: FamilyGraph, anchor: string | undefined): Map<string, number> {
  const order = new Map<string, number>();
  if (anchor === undefined || !graph.people.has(anchor)) return order;
  const parents = new Map<string, string[]>();
  for (const union of graph.unions) {
    for (const child of union.children) if (!parents.has(child)) parents.set(child, union.partners);
  }
  const seen = new Set<string>();
  const up = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const above = parents.get(id);
    if (!above) order.set(id, order.size);
    else for (const parent of above) up(parent);
  };
  up(anchor);
  for (const union of graph.unions) {
    if (union.partners.includes(anchor)) for (const partner of union.partners) up(partner);
  }
  return order;
}

/**
 * Straightens the first pass: rows are swept repeatedly, pulling every couple
 * towards the middle of its children and every child towards its parents. The
 * left-to-right order of a row never changes and couples move as one block, so
 * the tree stays readable — it just stops stretching connectors across the page
 * when two families marry into each other.
 */
function refine(nodes: Map<string, NodeBox>, unions: Union[], passes = 24): void {
  const step = METRICS.nodeWidth + METRICS.nodeGap;
  const parentUnion = new Map<string, Union>();
  const parentIn = new Map<string, Union[]>();
  for (const union of unions) {
    for (const child of union.children) if (!parentUnion.has(child)) parentUnion.set(child, union);
    for (const partner of union.partners) {
      const list = parentIn.get(partner) ?? [];
      list.push(union);
      parentIn.set(partner, list);
    }
  }

  const rows = new Map<number, NodeBox[]>();
  for (const node of nodes.values()) {
    const row = rows.get(node.generation) ?? [];
    row.push(node);
    rows.set(node.generation, row);
  }
  for (const row of rows.values()) row.sort((a, b) => a.x - b.x);
  const generations = [...rows.keys()].sort((a, b) => a - b);

  const mean = (ids: string[]): number | undefined => {
    const xs = ids.map((id) => nodes.get(id)?.x).filter((x): x is number => x !== undefined);
    return xs.length > 0 ? average(xs) : undefined;
  };

  for (let pass = 0; pass < passes; pass++) {
    const order = pass % 2 === 0 ? generations : [...generations].reverse();
    for (const generation of order) {
      const row = rows.get(generation)!;
      for (const block of blocksOf(row, unions)) {
        // A block stands shoulder to shoulder, around where it already is.
        const centre = average(block.map((node) => node.x));
        block.forEach((node, i) => (node.x = centre + (i - (block.length - 1) / 2) * step));
        const shifts: number[] = [];
        for (const node of block) {
          const above = parentUnion.get(node.id);
          if (above) {
            const target = mean(above.partners);
            if (target !== undefined) shifts.push(target - node.x);
          }
          for (const union of parentIn.get(node.id) ?? []) {
            const target = mean(union.children);
            if (target !== undefined) shifts.push(target - node.x);
          }
        }
        if (shifts.length === 0) continue;
        const shift = average(shifts);
        for (const node of block) node.x += shift;
      }
      spaceOut(row);
    }
  }

  // Last, row by row from the top, so that children follow where their
  // parents ended up: someone with no children of their own goes straight
  // under their parents — an only child right in the middle of the couple —
  // and nobody stays where they would seem to hang from someone else's line.
  for (const generation of generations) {
    const row = rows.get(generation)!;
    underParents(row);
    stepAside(row, generation);
  }
  // A row further down may since have moved someone under a line that was clear before:
  // once more from the top, until nobody has to step aside any more.
  for (let round = 0; round < 3; round++) {
    let moved = false;
    for (const generation of generations) moved = stepAside(rows.get(generation)!, generation) || moved;
    if (!moved) break;
  }

  /** The sweeps end with the parents moving, after their children followed them. */
  function underParents(row: NodeBox[]): void {
    for (const block of blocksOf(row, unions)) {
      if (block.some((node) => (parentIn.get(node.id) ?? []).some((union) => union.children.length > 0))) continue;
      const shifts = block.flatMap((node) => {
        const above = parentUnion.get(node.id);
        const target = above && mean(above.partners);
        return target === undefined ? [] : [target - node.x];
      });
      if (shifts.length === 0) continue;
      const shift = average(shifts);
      for (const node of block) node.x += shift;
    }
    spaceOut(row);
  }

  /**
   * Nobody's own line comes down where another couple's line ends — they
   * would seem to hang from that couple — and no line passes down through
   * someone's name to a person further below. Such a block steps aside, as
   * little as will do, to whichever side has room. Someone who married in has
   * no line of their own, so nothing can seem to hang them anywhere.
   */
  function stepAside(row: NodeBox[], generation: number): boolean {
    type Line = { x: number; near: number; clear: number; own: string[]; childrenOnly: boolean };
    const lines: Line[] = [];
    for (const union of unions) {
      if (union.children.length === 0) continue;
      const top = Math.max(...union.partners.map((p) => nodes.get(p)?.generation ?? -Infinity));
      const x = mean(union.partners);
      if (top === generation - 1 && x !== undefined) {
        lines.push({ x, near: NEAR_UNDER * step, clear: CLEAR_UNDER * step, own: union.children, childrenOnly: true });
      }
      for (const child of union.children) {
        const node = nodes.get(child);
        const label = METRICS.nodeWidth / 2;
        if (node && top < generation && node.generation > generation) lines.push({ x: node.x, near: label, clear: label, own: [], childrenOnly: false });
      }
    }
    if (lines.length === 0) return false;
    const hit = (node: NodeBox, line: Line) => !line.own.includes(node.id) && (!line.childrenOnly || parentUnion.has(node.id));
    const blocks = blocksOf(row, unions);
    let moved = false;
    blocks.forEach((block, b) => {
      // Moves when too near, and then as far as clear of every line.
      const clashes = (shift: number, reach: 'near' | 'clear') =>
        block.some((node) => lines.some((line) => hit(node, line) && Math.abs(node.x + shift - line.x) < line[reach]));
      if (!clashes(0, 'near')) return;
      const moves = block
        .flatMap((node) => lines.filter((line) => hit(node, line)).flatMap((line) => [line.x - line.clear - 0.5 - node.x, line.x + line.clear + 0.5 - node.x]))
        .sort((a, c) => Math.abs(a) - Math.abs(c));
      const before = blocks[b - 1];
      const previous = before?.[before.length - 1];
      const shift = moves.find((move) => !clashes(move, 'clear') && (move >= 0 || !previous || block[0]!.x + move - previous.x >= step));
      if (shift === undefined) return;
      for (const node of block) node.x += shift;
      spaceOut(row);
      moved = true;
    });
    return moved;
  }

  /** Restores a row's minimum spacing without changing anyone's order. */
  function spaceOut(row: NodeBox[]): void {
    for (let i = 1; i < row.length; i++) {
      const previous = row[i - 1]!;
      const node = row[i]!;
      if (node.x - previous.x < step) node.x = previous.x + step;
    }
  }
}

/** What a line crossing another costs, against how far a child stands from its parents. */
const CROSSING = 2;
/** What it costs to stand between two brothers or sisters: more than any line, so it never happens. */
const APART = 1000;

/**
 * The first pass puts each family down whole, one after another, so a row keeps the order in
 * which the families went onto the page. When someone married into a family that came later,
 * a cousin's children can end up on the far side of that couple, a long way from their own
 * parents. Here two neighbouring blocks of a row (see blocksOf) swap places whenever that brings
 * children nearer to their parents, counting every line that would then cross another as a
 * long way too. Rows are swept down and up a few times. True when anything moved.
 */
function reorder(nodes: Map<string, NodeBox>, unions: Union[], passes = 4): boolean {
  const step = METRICS.nodeWidth + METRICS.nodeGap;
  const edges = unions.flatMap((union) =>
    union.partners.every((p) => nodes.has(p))
      ? union.children.filter((child) => nodes.has(child)).map((child) => ({ union, child }))
      : [],
  );
  const unionX = (union: Union) => average(union.partners.map((p) => nodes.get(p)!.x));

  /** Everything a move in this row changes: lines into it, and lines from its couples down. */
  const cost = (row: NodeBox[]): number => {
    const ids = new Set(row.map((node) => node.id));
    const touched = edges.filter((edge) => ids.has(edge.child) || edge.union.partners.some((p) => ids.has(p)));
    const levels = new Set(touched.map((edge) => nodes.get(edge.child)!.generation));
    let total = 0;
    for (const edge of touched) total += Math.abs(nodes.get(edge.child)!.x - unionX(edge.union));
    for (const level of levels) {
      const into = edges
        .filter((edge) => nodes.get(edge.child)!.generation === level)
        .map((edge) => ({ union: edge.union, from: unionX(edge.union), to: nodes.get(edge.child)!.x }));
      for (let i = 0; i < into.length; i++) {
        for (let j = i + 1; j < into.length; j++) {
          const a = into[i]!;
          const b = into[j]!;
          if (a.union !== b.union && (a.from - b.from) * (a.to - b.to) < 0) total += CROSSING * step;
        }
      }
    }
    // Brothers and sisters stand together: only their partners, and their partners' other
    // partners, may stand between them.
    for (const union of unions) {
      const siblings = union.children.filter((child) => ids.has(child));
      if (siblings.length < 2) continue;
      const near = siblings.flatMap((child) => [child, ...(partnersOf.get(child) ?? [])]);
      const own = new Set(near.flatMap((id) => [id, ...(partnersOf.get(id) ?? [])]));
      const xs = siblings.map((child) => nodes.get(child)!.x);
      const [from, to] = [Math.min(...xs), Math.max(...xs)];
      for (const node of row) if (node.x > from && node.x < to && !own.has(node.id)) total += APART * step;
    }
    return total;
  };

  const partnersOf = new Map<string, string[]>();
  for (const union of unions) {
    for (const partner of union.partners) {
      partnersOf.set(partner, [...(partnersOf.get(partner) ?? []), ...union.partners.filter((p) => p !== partner)]);
    }
  }
  const rows = new Map<number, NodeBox[]>();
  for (const node of nodes.values()) rows.set(node.generation, [...(rows.get(node.generation) ?? []), node]);
  const generations = [...rows.keys()].sort((a, b) => a - b);

  let moved = false;
  for (let pass = 0; pass < passes; pass++) {
    let changed = false;
    for (const generation of pass % 2 === 0 ? generations : [...generations].reverse()) {
      const row = rows.get(generation)!;
      row.sort((a, b) => a.x - b.x);
      let blocks = blocksOf(row, unions);
      for (let tries = blocks.length * blocks.length, i = 0; i < blocks.length - 1 && tries > 0; tries--) {
        const left = blocks[i]!;
        const right = blocks[i + 1]!;
        const before = cost(row);
        const was = [...left, ...right].map((node) => node.x);
        // The right block takes the left one's place, the left one ends where the right one did.
        const start = left[0]!.x;
        const end = right[right.length - 1]!.x;
        right.forEach((node, k) => (node.x = start + k * step));
        left.forEach((node, k) => (node.x = end - (left.length - 1 - k) * step));
        if (cost(row) < before - 1) {
          row.sort((a, b) => a.x - b.x);
          blocks = blocksOf(row, unions);
          changed = moved = true;
          i = Math.max(0, i - 1);
        } else {
          [...left, ...right].forEach((node, k) => (node.x = was[k]!));
          i++;
        }
      }
    }
    if (!changed) break;
  }
  return moved;
}

/**
 * Splits a row into blocks that move together: couples side by side, and a
 * brother or sister with no family of their own next to the sibling beside
 * them — so they stay together instead of drifting off towards their parents
 * when that sibling has married into another family.
 */
function blocksOf(row: NodeBox[], unions: Union[]): NodeBox[][] {
  const married = new Set(
    unions.flatMap((u) => (u.partners.length === 2 ? [u.partners.slice().sort().join('+')] : [])),
  );
  const parentsOf = new Map<string, string>();
  for (const union of unions) for (const child of union.children) parentsOf.set(child, union.id);
  const ownFamily = new Set(unions.flatMap((u) => u.partners));
  const together = (a: string, b: string) =>
    married.has([a, b].sort().join('+')) ||
    (parentsOf.get(a) !== undefined && parentsOf.get(a) === parentsOf.get(b) && (!ownFamily.has(a) || !ownFamily.has(b)));
  const blocks: NodeBox[][] = [];
  let current: NodeBox[] = [];
  for (const node of row) {
    const previous = current[current.length - 1];
    if (previous && together(previous.id, node.id)) current.push(node);
    else {
      if (current.length > 0) blocks.push(current);
      current = [node];
    }
  }
  if (current.length > 0) blocks.push(current);
  return blocks;
}

function shiftNodes(nodes: Map<string, NodeBox>, ids: string[], dx: number): void {
  for (const id of ids) {
    const node = nodes.get(id);
    if (node) node.x += dx;
  }
}

function average(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * Generation numbering. Rows only ever move down, until nothing changes:
 *
 * - every child sits at least one row below both of its parents,
 * - partners share a row,
 * - brothers and sisters share a row — one who married into a younger
 *   generation takes the others along, rather than leaving them stranded
 *   rows above,
 * - and people with no parents in the file sit right above their children
 *   instead of up on the first row: someone's in-laws belong over them, not
 *   at the top of the page with a line running down past everyone between.
 *
 * Everyone who has to share a row is one group, and the groups are laid out
 * by the longest line of parents and children above them. A file in which
 * someone ends up their own ancestor — a typo like `p60 -> p0` — or one whose
 * rows cannot all be kept, such as an aunt married to her nephew, has a
 * parent-child link that would push rows down forever; that link is left out
 * here, so the tree still has a bottom.
 */
export function assignGenerations(graph: FamilyGraph): Map<string, number> {
  const ids = [...new Set([...graph.people.keys(), ...graph.unions.flatMap((u) => [...u.partners, ...u.children])])];
  const hasParents = new Set(graph.unions.flatMap((u) => u.children));

  // Partners share a row, and so do the children of one partnership.
  const leader = new Map(ids.map((id) => [id, id]));
  const find = (id: string): string => {
    let root = id;
    while (leader.get(root) !== root) root = leader.get(root)!;
    for (let at = id; at !== root; ) {
      const next = leader.get(at)!;
      leader.set(at, root);
      at = next;
    }
    return root;
  };
  const join = (members: string[]) => {
    for (const member of members.slice(1)) leader.set(find(member), find(members[0]!));
  };
  for (const union of graph.unions) {
    join(union.partners);
    join(union.children);
  }
  const groups = [...new Set(ids.map(find))];

  // Each group's children's groups, and those links that close a loop: one
  // group in itself, or back to a group above it.
  const below = new Map<string, Set<string>>(groups.map((g) => [g, new Set()]));
  for (const union of graph.unions) {
    for (const partner of union.partners) {
      for (const child of union.children) below.get(find(partner))!.add(find(child));
    }
  }
  const order: string[] = [];
  const state = new Map<string, 'open' | 'done'>();
  for (const start of groups) {
    if (state.has(start)) continue;
    state.set(start, 'open');
    const stack: Array<{ group: string; next: Iterator<string> }> = [{ group: start, next: below.get(start)!.values() }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const step = top.next.next();
      if (step.done) {
        state.set(top.group, 'done');
        order.push(top.group);
        stack.pop();
        continue;
      }
      const child = step.value;
      if (state.get(child) === 'open') below.get(top.group)!.delete(child);
      else if (!state.has(child)) {
        state.set(child, 'open');
        stack.push({ group: child, next: below.get(child)!.values() });
      }
    }
  }
  order.reverse();

  // Rows only ever move down: the longest line from the top, then parents
  // nobody knows down to their children, until nothing changes.
  const floor = new Map(groups.map((g) => [g, 0]));
  const row = new Map<string, number>();
  const gen = (id: string) => row.get(find(id)) ?? 0;
  const ownWithChildren = new Map<string, Union[]>();
  for (const union of graph.unions) {
    if (union.children.length === 0) continue;
    for (const partner of union.partners) ownWithChildren.set(partner, [...(ownWithChildren.get(partner) ?? []), union]);
  }
  const deepest = groups.length;
  for (let pass = 0; pass <= ids.length; pass++) {
    for (const group of order) row.set(group, floor.get(group)!);
    for (const group of order) {
      for (const child of below.get(group)!) row.set(child, Math.max(row.get(child)!, row.get(group)! + 1));
    }
    let changed = false;
    // Parents of their own nobody knows: down to just above their nearest children.
    for (const id of ids) {
      if (hasParents.has(id)) continue;
      const own = ownWithChildren.get(id) ?? [];
      // A partner with parents in the file keeps the couple where it is.
      if (own.length === 0 || own.some((u) => u.partners.some((p) => hasParents.has(p)))) continue;
      const to = Math.min(...own.flatMap((u) => u.children.map(gen))) - 1;
      // Never further down than there are rows — that would be a loop again.
      if (to > gen(id) && to < deepest) {
        floor.set(find(id), to);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return new Map(ids.map((id) => [id, gen(id)]));
}

/** Moves everything into positive space and pads the edges. */
function normalise(nodes: Map<string, NodeBox>, unions: UnionEdge[]): Layout {
  const boxes = [...nodes.values()];
  const minX = boxes.length > 0 ? Math.min(...boxes.map((n) => n.x)) : 0;
  const minY = boxes.length > 0 ? Math.min(...boxes.map((n) => n.y)) : 0;
  const dx = METRICS.padding - minX;
  const dy = METRICS.padding - minY;
  for (const node of boxes) {
    node.x += dx;
    node.y += dy;
  }
  for (const union of unions) {
    const points = union.partners.map((p) => nodes.get(p)).filter((n): n is NodeBox => !!n);
    if (points.length > 0) {
      union.x = average(points.map((p) => p.x));
      union.y = Math.max(...points.map((p) => p.y));
    }
  }
  return {
    nodes,
    unions,
    width: Math.max(...boxes.map((n) => n.x), 0) + METRICS.padding,
    height: Math.max(...boxes.map((n) => n.y), 0) + METRICS.padding,
    metrics: METRICS,
  };
}
