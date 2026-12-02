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

const STEP = METRICS.nodeWidth + METRICS.nodeGap;

/**
 * In places: someone whose own line comes down nearer than this to where
 * another couple's line ends moves away, until they are this far from it.
 */
const NEAR_UNDER = 0.3;
const CLEAR_UNDER = 0.5;

/** Cost weights for ordering and candidate selection (all scaled by STEP). */
const CROSSING_EDGE_COST = 5;
const CROSSING_HOP_COST = 8;
const APART_COST = 10000;
const SPAN_QUAD_WEIGHT = 0.5;
const WIDTH_WEIGHT = 0.25;

/**
 * Tidy generational layout.
 *
 * 1. Generations are assigned by relative distance across connected families so
 *    every parent sits directly above their children whenever the graph allows it.
 * 2. Initial horizontal placement starts from `anchor`'s own family on the left
 *    and their partner's family on the right, trying alternative parent-side
 *    orientations so neither side is stranded by file order.
 * 3. Each candidate is improved by row-level ordering search (partner flips,
 *    sibling reordering, and whole-family swaps) paired with exact symmetric
 *    horizontal compaction (PAVA) that closes empty gaps across all rows.
 * 4. The lowest-cost candidate wins: fewest crossings, no split siblings,
 *    shortest horizontal lines, and compact overall width.
 */
export function layoutFamily(graph: FamilyGraph, anchor: string | undefined = graph.me): Layout {
  const generation = assignGenerations(graph);
  const unionsByPerson = buildUnionsByPerson(graph.unions);
  const components = connectedComponents(graph);

  const allNodes = new Map<string, NodeBox>();
  let offsetX = 0;

  // Order components so the one containing `anchor` comes first.
  components.sort((a, b) => {
    const aHas = anchor !== undefined && a.has(anchor) ? 0 : 1;
    const bHas = anchor !== undefined && b.has(anchor) ? 0 : 1;
    return aHas - bHas;
  });

  for (const comp of components) {
    const compUnions = graph.unions.filter((u) => u.partners.some((p) => comp.has(p)) || u.children.some((c) => comp.has(c)));
    const compAnchor = anchor !== undefined && comp.has(anchor) ? anchor : undefined;
    const compNodes = layoutComponent(comp, compUnions, generation, unionsByPerson, compAnchor);

    const xs = [...compNodes.values()].map((n) => n.x);
    const minX = xs.length > 0 ? Math.min(...xs) : 0;
    const maxX = xs.length > 0 ? Math.max(...xs) : 0;
    const shift = offsetX - minX;
    for (const [id, node] of compNodes) {
      node.x += shift;
      allNodes.set(id, node);
    }
    offsetX += maxX - minX + METRICS.clusterGap + STEP;
  }

  const unions: UnionEdge[] = graph.unions.map((union) => {
    const points = union.partners.map((p) => allNodes.get(p)).filter((n): n is NodeBox => !!n);
    const x = points.length > 0 ? average(points.map((p) => p.x)) : 0;
    const y = points.length > 0 ? Math.max(...points.map((p) => p.y)) : 0;
    return { ...union, x, y };
  });

  return normalise(allNodes, unions);
}

function layoutComponent(
  ids: Set<string>,
  unions: Union[],
  generation: Map<string, number>,
  unionsByPerson: Map<string, Union[]>,
  anchor: string | undefined,
): Map<string, NodeBox> {
  const orientations = candidateOrientations(ids, unions, anchor);
  let bestNodes: Map<string, NodeBox> | undefined;
  let bestCost = Infinity;

  for (const { flipOwn, flipPartner } of orientations) {
    const nodes = placeInitial(ids, unions, generation, unionsByPerson, anchor, flipOwn, flipPartner);
    compact(nodes, unions);
    optimizeOrder(nodes, unions, anchor);
    compact(nodes, unions);
    resolveClearances(nodes, unions);

    const cost = globalCost(nodes, unions);
    if (cost < bestCost - 1e-6) {
      bestCost = cost;
      bestNodes = nodes;
    }
  }

  return bestNodes ?? new Map();
}

/**
 * Generates up to 4 canonical parent-side starting orientations (always keeping
 * `anchor`'s own ancestors on the left and their partner's on the right).
 * Parents are sorted canonically by id before flipping so file order never
 * determines which layout wins a tie.
 */
function candidateOrientations(
  ids: Set<string>,
  unions: Union[],
  anchor: string | undefined,
): Array<{ flipOwn: boolean; flipPartner: boolean }> {
  if (anchor === undefined || !ids.has(anchor) || ids.size > 150) {
    return [{ flipOwn: false, flipPartner: false }];
  }
  const parents = new Map<string, string[]>();
  for (const u of unions) {
    for (const c of u.children) if (!parents.has(c)) parents.set(c, u.partners);
  }
  const hasTwoBranches = (id: string) => {
    const p = parents.get(id);
    if (!p || p.length < 2) return false;
    return p.every((parent) => parents.has(parent) || unions.some((u) => u.children.includes(parent)));
  };

  const ownOptions = hasTwoBranches(anchor) ? [false, true] : [false];
  const anchorPartners = unions
    .filter((u) => u.partners.includes(anchor))
    .flatMap((u) => u.partners.filter((p) => p !== anchor));
  const partnerOptions = anchorPartners.some(hasTwoBranches) ? [false, true] : [false];

  const out: Array<{ flipOwn: boolean; flipPartner: boolean }> = [];
  for (const flipOwn of ownOptions) {
    for (const flipPartner of partnerOptions) out.push({ flipOwn, flipPartner });
  }
  return out;
}

function placeInitial(
  ids: Set<string>,
  unions: Union[],
  generation: Map<string, number>,
  unionsByPerson: Map<string, Union[]>,
  anchor: string | undefined,
  flipOwn: boolean,
  flipPartner: boolean,
): Map<string, NodeBox> {
  const hasParents = new Set(unions.flatMap((u) => u.children));
  const marriedOut = (id: string) =>
    (unionsByPerson.get(id) ?? []).some((u) => u.partners.some((p) => p !== id && hasParents.has(p)));

  const nodes = new Map<string, NodeBox>();
  const placedUnions = new Set<string>();

  interface Cluster {
    ids: string[];
    min: number;
    max: number;
  }
  const empty = (x: number): Cluster => ({ ids: [], min: x, max: x });

  // When placing a root family whose child is already on the page to the left
  // (e.g. in-laws joining from the right), children who connect back left go
  // FIRST so they face the already-placed side instead of pushing siblings in between.
  const place = (id: string, x: number, attachLeft: boolean): Cluster => {
    if (nodes.has(id)) return empty(x);
    const gen = generation.get(id) ?? 0;
    nodes.set(id, { id, x, y: gen * METRICS.rowHeight, generation: gen });
    const cluster: Cluster = { ids: [id], min: x, max: x };

    const personUnions = (unionsByPerson.get(id) ?? []).filter((u) => !placedUnions.has(u.id));
    for (const union of personUnions) placedUnions.add(union.id);

    const spouses = personUnions.map((u) => u.partners.find((p) => p !== id));
    const row: Array<string | undefined> = [];
    const firstSpouse = spouses[0];
    if (personUnions.length >= 2 && firstSpouse && !nodes.has(firstSpouse)) {
      row.push(firstSpouse, id, ...spouses.slice(1));
    } else {
      row.push(id, ...spouses.slice(personUnions.length >= 2 ? 1 : 0));
    }
    const rowIds = [...new Set(row.filter((r): r is string => r !== undefined && (r === id || !nodes.has(r))))];

    // If a spouse we are placing here has additional unplaced partnerships
    // (e.g. a remarriage), pull those partners into the same row now so nobody
    // from another branch ever lands between them.
    for (let rIdx = 0; rIdx < rowIds.length; rIdx++) {
      const member = rowIds[rIdx]!;
      const extra = (unionsByPerson.get(member) ?? []).filter((u) => !placedUnions.has(u.id));
      for (const union of extra) {
        placedUnions.add(union.id);
        personUnions.push(union);
        for (const other of union.partners) {
          if (other !== member && !nodes.has(other) && !rowIds.includes(other)) {
            rowIds.splice(rIdx + 1, 0, other);
          }
        }
      }
    }

    const connectsAlready = (child: string): boolean => {
      if (nodes.has(child)) return true;
      return (unionsByPerson.get(child) ?? []).some(
        (u) => u.partners.some((p) => nodes.has(p)) || u.children.some((c) => nodes.has(c)),
      );
    };

    const orderChildren = (children: string[]) =>
      [...children].sort((a, b) => {
        if (attachLeft) {
          const ca = Number(connectsAlready(a) || marriedOut(a));
          const cb = Number(connectsAlready(b) || marriedOut(b));
          return cb - ca;
        }
        return Number(marriedOut(a)) - Number(marriedOut(b));
      });

    const groups: Array<{ union: Union; ids: string[]; min: number; max: number }> = [];
    let cursor = x;
    for (const union of personUnions) {
      const groupIds: string[] = [];
      let min = Infinity;
      let max = -Infinity;
      for (const child of orderChildren(union.children)) {
        if (nodes.has(child)) continue;
        const sub = place(child, cursor, attachLeft);
        if (sub.ids.length === 0) continue;
        groupIds.push(...sub.ids);
        min = Math.min(min, sub.min);
        max = Math.max(max, sub.max);
        cursor = sub.max + STEP;
      }
      if (groupIds.length > 0) groups.push({ union, ids: groupIds, min, max });
    }

    const indexOf = new Map(rowIds.map((rid, i) => [rid, i]));
    const offsets: number[] = [];
    for (const group of groups) {
      const slots = group.union.partners.map((p) => indexOf.get(p)).filter((i): i is number => i !== undefined);
      if (slots.length === 0) continue;
      const midSlot = (Math.min(...slots) + Math.max(...slots)) / 2;
      offsets.push((group.min + group.max) / 2 - midSlot * STEP);
    }
    const rowLeft = offsets.length > 0 ? Math.max(x, average(offsets)) : x;
    rowIds.forEach((rid, i) => {
      const node = nodes.get(rid);
      const rowGen = generation.get(rid) ?? gen;
      if (node && rid !== id) return;
      if (node) node.x = rowLeft + i * STEP;
      else nodes.set(rid, { id: rid, x: rowLeft + i * STEP, y: rowGen * METRICS.rowHeight, generation: rowGen });
      if (rid !== id) cluster.ids.push(rid);
    });

    let guard = -Infinity;
    for (const group of groups) {
      const slots = group.union.partners.map((p) => indexOf.get(p)).filter((i): i is number => i !== undefined);
      const target =
        slots.length > 0
          ? rowLeft + ((Math.min(...slots) + Math.max(...slots)) / 2) * STEP
          : (group.min + group.max) / 2;
      const shift = Math.max(target - (group.min + group.max) / 2, guard - group.min);
      if (shift !== 0) shiftNodes(nodes, group.ids, shift);
      guard = group.max + shift + STEP;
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

  const first = lineage(ids, unions, anchor, flipOwn, flipPartner);
  const rank = (id: string) => first.get(id) ?? Infinity;
  const pending = [...ids].sort(
    (a, b) => rank(a) - rank(b) || (generation.get(a) ?? 0) - (generation.get(b) ?? 0),
  );
  const attached = (id: string): number => {
    if (hasParents.has(id)) return -Infinity;
    const placed = (unionsByPerson.get(id) ?? []).flatMap((u) => u.children).map((child) => nodes.get(child)?.x);
    return Math.max(-Infinity, ...placed.filter((x): x is number => x !== undefined));
  };
  let cursor = 0;
  let placedAny = false;
  while (pending.length > 0) {
    let next = 0;
    let best = -Infinity;
    // Prefer an unplaced ancestor whose child is already placed; among those,
    // respect lineage rank first (so own-family ancestors precede partner-family ancestors)
    // and otherwise pick the one attached furthest right.
    let bestRank = Infinity;
    pending.forEach((id, i) => {
      if (nodes.has(id)) return;
      const x = attached(id);
      if (x === -Infinity) return;
      const r = rank(id);
      if (r < bestRank || (r === bestRank && x > best)) {
        bestRank = r;
        best = x;
        next = i;
      }
    });
    const id = pending.splice(next, 1)[0]!;
    if (nodes.has(id)) continue;
    const cluster = place(id, cursor, placedAny && best > -Infinity);
    if (cluster.ids.length > 0) {
      cursor = cluster.max + METRICS.clusterGap + STEP;
      placedAny = true;
    }
  }
  return nodes;
}

/**
 * The oldest ancestors of `anchor`, in the order their families go onto the
 * page: up through each parent (canonical order, optionally flipped for own
 * side or partner's side), then the same for each partner — so one's own family
 * is on the left, and the family one married into on the right of it.
 */
function lineage(
  ids: Set<string>,
  unions: Union[],
  anchor: string | undefined,
  flipOwn: boolean,
  flipPartner: boolean,
): Map<string, number> {
  const order = new Map<string, number>();
  if (anchor === undefined || !ids.has(anchor)) return order;
  const parents = new Map<string, string[]>();
  for (const union of unions) {
    for (const child of union.children) if (!parents.has(child)) parents.set(child, union.partners);
  }
  const seen = new Set<string>();
  const up = (id: string, flipFirst: boolean) => {
    if (seen.has(id)) return;
    seen.add(id);
    const above = parents.get(id);
    if (!above) {
      order.set(id, order.size);
    } else {
      const sorted = [...above].sort();
      const ordered = flipFirst ? sorted.reverse() : sorted;
      for (const parent of ordered) up(parent, false);
    }
  };
  up(anchor, flipOwn);
  const partners = unions
    .filter((u) => u.partners.includes(anchor))
    .flatMap((u) => u.partners.filter((p) => p !== anchor))
    .sort();
  for (const partner of partners) up(partner, flipPartner);
  return order;
}

/**
 * Exact symmetric horizontal compaction using Pool Adjacent Violators (PAVA).
 *
 * Keeps every row's left-to-right order and keeps partner chains shoulder to
 * shoulder at `STEP`. Alternates top-down and bottom-up sweeps until the layout
 * settles at the global quadratic minimum of parent–child horizontal distances,
 * automatically closing empty gaps across multi-generation subtrees.
 */
function compact(nodes: Map<string, NodeBox>, unions: Union[], maxPasses = 160): void {
  const { parentUnion, parentIn, rows, generations, married } = rowContext(nodes, unions);
  const chainsByGen = new Map<number, NodeBox[][]>();
  for (const gen of generations) {
    chainsByGen.set(gen, partnerChains(rows.get(gen)!, married));
  }

  for (let pass = 0; pass < maxPasses; pass++) {
    const order = pass % 2 === 0 ? generations : [...generations].reverse();
    let maxMove = 0;
    for (const gen of order) {
      const chains = chainsByGen.get(gen)!;
      const moved = compactRow(chains, nodes, parentUnion, parentIn);
      if (moved > maxMove) maxMove = moved;
    }
    if (maxMove < 0.05) break;
  }
}

/** Solves optimal non-overlapping x-coordinates for one row's partner chains via PAVA. */
function compactRow(
  chains: NodeBox[][],
  nodes: Map<string, NodeBox>,
  parentUnion: Map<string, Union>,
  parentIn: Map<string, Union[]>,
): number {
  if (chains.length === 0) return 0;

  const targets: number[] = [];
  const weights: number[] = [];
  const offsets: number[] = [];
  let acc = 0;

  for (const chain of chains) {
    offsets.push(acc);
    acc += chain.length * STEP;

    const indexInChain = new Map(chain.map((n, k) => [n.id, k]));
    let wSum = 0;
    let wtSum = 0;

    // Pull from parents above each member of the chain.
    for (let k = 0; k < chain.length; k++) {
      const node = chain[k]!;
      const above = parentUnion.get(node.id);
      if (above) {
        const px = unionMidX(above, nodes);
        if (px !== undefined) {
          wSum += 1;
          wtSum += px - k * STEP;
        }
      }
    }

    // Pull from children below each union formed within this chain.
    const seenUnions = new Set<string>();
    for (const node of chain) {
      for (const union of parentIn.get(node.id) ?? []) {
        if (seenUnions.has(union.id) || union.children.length === 0) continue;
        seenUnions.add(union.id);
        const slots = union.partners.map((p) => indexInChain.get(p)).filter((i): i is number => i !== undefined);
        if (slots.length === 0) continue;
        const midOffset = average(slots) * STEP;
        for (const child of union.children) {
          const cx = nodes.get(child)?.x;
          if (cx !== undefined) {
            wSum += 1;
            wtSum += cx - midOffset;
          }
        }
      }
    }

    if (wSum > 0) {
      targets.push(wtSum / wSum);
      weights.push(wSum);
    } else {
      targets.push(chain[0]!.x);
      weights.push(0.001);
    }
  }

  // Pool Adjacent Violators Algorithm for q_0 <= q_1 <= ... <= q_{m-1}
  // where pos(chain_i) = q_i + offsets[i].
  const stack: Array<{ from: number; to: number; wSum: number; wtSum: number }> = [];
  for (let i = 0; i < chains.length; i++) {
    const w = weights[i]!;
    const y = targets[i]! - offsets[i]!;
    stack.push({ from: i, to: i, wSum: w, wtSum: w * y });
    while (stack.length >= 2) {
      const b = stack[stack.length - 1]!;
      const a = stack[stack.length - 2]!;
      if (a.wtSum / a.wSum > b.wtSum / b.wSum) {
        a.to = b.to;
        a.wSum += b.wSum;
        a.wtSum += b.wtSum;
        stack.pop();
      } else {
        break;
      }
    }
  }

  let maxMove = 0;
  for (const pool of stack) {
    const q = pool.wtSum / pool.wSum;
    for (let i = pool.from; i <= pool.to; i++) {
      const pos = q + offsets[i]!;
      const chain = chains[i]!;
      const delta = Math.abs(pos - chain[0]!.x);
      if (delta > maxMove) maxMove = delta;
      for (let k = 0; k < chain.length; k++) chain[k]!.x = pos + k * STEP;
    }
  }
  return maxMove;
}

/**
 * Keeps every person's own vertical line away from where another couple's line
 * ends, and keeps every person off any multi-row vertical drop line passing
 * through their row.
 */
function resolveClearances(nodes: Map<string, NodeBox>, unions: Union[]): void {
  const { parentUnion, rows, generations, married } = rowContext(nodes, unions);

  for (let round = 0; round < 3; round++) {
    let moved = false;
    for (const generation of generations) {
      moved = stepAside(rows.get(generation)!, generation) || moved;
    }
    if (!moved) break;
  }

  function stepAside(row: NodeBox[], generation: number): boolean {
    type Line = { x: number; near: number; clear: number; own: string[]; childrenOnly: boolean };
    const lines: Line[] = [];
    for (const union of unions) {
      if (union.children.length === 0) continue;
      const top = Math.max(...union.partners.map((p) => nodes.get(p)?.generation ?? -Infinity));
      const x = unionMidX(union, nodes);
      if (top === generation - 1 && x !== undefined) {
        lines.push({ x, near: NEAR_UNDER * STEP, clear: CLEAR_UNDER * STEP, own: union.children, childrenOnly: true });
      }
      for (const child of union.children) {
        const node = nodes.get(child);
        const label = METRICS.nodeWidth / 2;
        if (node && top < generation && node.generation > generation) {
          lines.push({ x: node.x, near: label, clear: label, own: [], childrenOnly: false });
        }
      }
    }
    if (lines.length === 0) return false;
    const hit = (node: NodeBox, line: Line) =>
      !line.own.includes(node.id) && (!line.childrenOnly || parentUnion.has(node.id));
    const chains = partnerChains(row, married);
    let moved = false;
    chains.forEach((chain, b) => {
      const clashes = (shift: number, reach: 'near' | 'clear') =>
        chain.some((node) => lines.some((line) => hit(node, line) && Math.abs(node.x + shift - line.x) < line[reach]));
      if (!clashes(0, 'near')) return;
      const moves = chain
        .flatMap((node) =>
          lines
            .filter((line) => hit(node, line))
            .flatMap((line) => [line.x - line.clear - 0.5 - node.x, line.x + line.clear + 0.5 - node.x]),
        )
        .sort((a, c) => Math.abs(a) - Math.abs(c));
      const before = chains[b - 1];
      const previous = before?.[before.length - 1];
      const shift = moves.find(
        (move) => !clashes(move, 'clear') && (move >= 0 || !previous || chain[0]!.x + move - previous.x >= STEP),
      );
      if (shift === undefined) return;
      for (const node of chain) node.x += shift;
      for (let i = 1; i < row.length; i++) {
        const prev = row[i - 1]!;
        const curr = row[i]!;
        if (curr.x - prev.x < STEP) curr.x = prev.x + STEP;
      }
      moved = true;
    });
    return moved;
  }
}

/**
 * Optimises left-to-right ordering row by row:
 * - flips partner orientation (`A — B` ↔ `B — A`) so each spouse faces their own family,
 * - swaps adjacent partner chains (reordering siblings within a family),
 * - moves whole sibling clumps across one another so one branch never traps another's kids.
 *
 * Every candidate change is evaluated after snapping that row with PAVA, and
 * full multi-row compaction runs whenever a pass finds an improvement.
 */
function optimizeOrder(nodes: Map<string, NodeBox>, unions: Union[], anchor: string | undefined, passes = 8): void {
  const { parentUnion, parentIn, rows, generations, married, partnersOf } = rowContext(nodes, unions);

  // Keep `anchor` to the left of their partner(s) so "own family left, partner's right" holds.
  const anchorPartners = new Set(
    anchor === undefined
      ? []
      : unions.filter((u) => u.partners.includes(anchor)).flatMap((u) => u.partners.filter((p) => p !== anchor)),
  );
  const canFlipChain = (chain: NodeBox[]): boolean => {
    if (chain.length < 2 || chain.length > 3) return false;
    if (chain.length === 3) {
      // Middle person must be married to both outer partners so reversing keeps both links adjacent.
      if (!married.has(pairKey(chain[0]!.id, chain[1]!.id)) || !married.has(pairKey(chain[1]!.id, chain[2]!.id))) {
        return false;
      }
    }
    if (anchor !== undefined) {
      const ai = chain.findIndex((n) => n.id === anchor);
      if (ai !== -1 && chain.some((n, i) => i > ai && anchorPartners.has(n.id))) return false;
    }
    return true;
  };

  const snapshot = (row: NodeBox[]) => row.map((n) => n.x);
  const restore = (row: NodeBox[], xs: number[]) => row.forEach((n, i) => (n.x = xs[i]!));

  for (let pass = 0; pass < passes; pass++) {
    let changed = false;
    const order = pass % 2 === 0 ? generations : [...generations].reverse();

    for (const generation of order) {
      const row = rows.get(generation)!;
      row.sort((a, b) => a.x - b.x);
      let chains = partnerChains(row, married);

      // Helper to test an alternative chain list on this row.
      const tryChains = (nextChains: NodeBox[][]): boolean => {
        const beforeCost = rowCost(row, nodes, unions, partnersOf);
        const saved = snapshot(row);
        compactRow(nextChains, nodes, parentUnion, parentIn);
        const nextRow = nextChains.flat();
        const afterCost = rowCost(nextRow, nodes, unions, partnersOf);
        if (afterCost < beforeCost - 1) {
          chains = nextChains;
          row.length = 0;
          row.push(...nextRow);
          changed = true;
          return true;
        }
        restore(row, saved);
        return false;
      };

      // 0. If initial placement interleaved two families' siblings on this row,
      // gather each split family together before fine-grained swaps.
      if (siblingApartPenalty(row, nodes, unions, partnersOf) > 0) {
        const unionChains = new Map<string, number[]>();
        chains.forEach((chain, ci) => {
          for (const node of chain) {
            const pu = parentUnion.get(node.id);
            if (!pu) continue;
            const list = unionChains.get(pu.id) ?? [];
            if (list[list.length - 1] !== ci) list.push(ci);
            unionChains.set(pu.id, list);
          }
        });
        for (const indices of unionChains.values()) {
          if (indices.length < 2) continue;
          const first = indices[0]!;
          const last = indices[indices.length - 1]!;
          if (last - first + 1 === indices.length) continue;
          const set = new Set(indices);
          const group = indices.map((idx) => chains[idx]!);
          const rest = chains.filter((_, idx) => !set.has(idx));
          // Try placing the gathered sibling group at the left end or right end of its original span.
          const leftPos = chains.slice(0, first).filter((_, idx) => !set.has(idx)).length;
          const rightPos = chains.slice(0, last + 1).filter((_, idx) => !set.has(idx)).length;
          for (const pos of new Set([leftPos, rightPos])) {
            const candidate = [...rest];
            candidate.splice(pos, 0, ...group);
            if (tryChains(candidate)) break;
          }
        }
      }

      // 1. Try flipping partner chains (`A — B` ↔ `B — A`).
      for (let i = 0; i < chains.length; i++) {
        const chain = chains[i]!;
        if (!canFlipChain(chain)) continue;
        const flipped = [...chains];
        flipped[i] = [...chain].reverse();
        tryChains(flipped);
      }

      // 2. Try swapping adjacent partner chains (sibling reordering).
      for (let tries = chains.length * chains.length, i = 0; i < chains.length - 1 && tries > 0; tries--) {
        const swapped = [...chains];
        swapped[i] = chains[i + 1]!;
        swapped[i + 1] = chains[i]!;
        if (tryChains(swapped)) {
          i = Math.max(0, i - 1);
        } else {
          i++;
        }
      }

      // 3. Try moving whole sibling clumps across one another (never splits siblings).
      let clumpImproved = true;
      for (let guard = 0; clumpImproved && guard < 12; guard++) {
        clumpImproved = false;
        const clumps = siblingClumps(chains, unions);
        if (clumps.length < 2) break;
        const fullSearch = clumps.length <= 12;
        outer: for (let i = 0; i < clumps.length; i++) {
          const targets = fullSearch
            ? Array.from({ length: clumps.length }, (_, j) => j).filter((j) => j !== i)
            : [i - 1, i + 1].filter((j) => j >= 0 && j < clumps.length);
          for (const j of targets) {
            const reordered = [...clumps];
            const [moved] = reordered.splice(i, 1);
            reordered.splice(j, 0, moved!);
            if (tryChains(reordered.flat())) {
              clumpImproved = true;
              break outer;
            }
          }
        }
      }

      // 4. Re-try flipping partner chains after swaps/moves settled.
      for (let i = 0; i < chains.length; i++) {
        const chain = chains[i]!;
        if (!canFlipChain(chain)) continue;
        const flipped = [...chains];
        flipped[i] = [...chain].reverse();
        tryChains(flipped);
      }
    }

    if (!changed) break;
    compact(nodes, unions, 80);
  }
}

/**
 * Groups consecutive partner chains into maximal sibling clumps: two adjacent
 * chains stay in the same clump whenever a parent union has children on both
 * sides of the boundary between them. Reordering clumps never separates siblings.
 */
function siblingClumps(chains: NodeBox[][], unions: Union[]): NodeBox[][][] {
  if (chains.length <= 1) return chains.length === 1 ? [chains] : [];
  const chainOf = new Map<string, number>();
  chains.forEach((chain, i) => {
    for (const node of chain) chainOf.set(node.id, i);
  });

  // Mark every boundary [i, i+1] spanned by any union's children.
  const locked = new Array<boolean>(chains.length - 1).fill(false);
  for (const union of unions) {
    const indices = union.children.map((c) => chainOf.get(c)).filter((i): i is number => i !== undefined);
    if (indices.length < 2) continue;
    const min = Math.min(...indices);
    const max = Math.max(...indices);
    for (let k = min; k < max; k++) locked[k] = true;
  }

  const clumps: NodeBox[][][] = [];
  let current: NodeBox[][] = [chains[0]!];
  for (let i = 0; i < chains.length - 1; i++) {
    if (locked[i]) {
      current.push(chains[i + 1]!);
    } else {
      clumps.push(current);
      current = [chains[i + 1]!];
    }
  }
  clumps.push(current);
  return clumps;
}

/** Cost of everything touched by one row: crossings, bus spans, and sibling cohesion. */
function rowCost(
  row: NodeBox[],
  nodes: Map<string, NodeBox>,
  unions: Union[],
  partnersOf: Map<string, string[]>,
): number {
  const ids = new Set(row.map((n) => n.id));
  const levels = new Set<number>();
  let total = 0;

  for (const union of unions) {
    if (union.children.length === 0) continue;
    const ux = unionMidX(union, nodes);
    if (ux === undefined) continue;
    const touchesParent = union.partners.some((p) => ids.has(p));
    const childNodes = union.children.map((c) => nodes.get(c)).filter((n): n is NodeBox => !!n);
    const touchesChild = childNodes.some((n) => ids.has(n.id));
    if (!touchesParent && !touchesChild) continue;

    let minX = ux;
    let maxX = ux;
    for (const child of childNodes) {
      levels.add(child.generation);
      total += Math.abs(child.x - ux);
      if (child.x < minX) minX = child.x;
      if (child.x > maxX) maxX = child.x;
    }
    const span = maxX - minX;
    const spanSteps = span / STEP;
    total += span + SPAN_QUAD_WEIGHT * spanSteps * spanSteps * STEP;
  }

  for (const level of levels) {
    total += levelCrossingCost(level, nodes, unions);
  }

  total += siblingApartPenalty(row, nodes, unions, partnersOf);
  total += partnerApartPenalty(row, nodes, unions, partnersOf);
  return total;
}

/** Full layout quality score used to pick the best candidate orientation. */
function globalCost(nodes: Map<string, NodeBox>, unions: Union[]): number {
  const { rows, generations, partnersOf } = rowContext(nodes, unions);
  let total = 0;

  for (const union of unions) {
    if (union.children.length === 0) continue;
    const ux = unionMidX(union, nodes);
    if (ux === undefined) continue;
    const childNodes = union.children.map((c) => nodes.get(c)).filter((n): n is NodeBox => !!n);
    if (childNodes.length === 0) continue;
    let minX = ux;
    let maxX = ux;
    for (const child of childNodes) {
      total += Math.abs(child.x - ux);
      if (child.x < minX) minX = child.x;
      if (child.x > maxX) maxX = child.x;
    }
    const span = maxX - minX;
    const spanSteps = span / STEP;
    total += span + SPAN_QUAD_WEIGHT * spanSteps * spanSteps * STEP;
  }

  for (const gen of generations) {
    total += levelCrossingCost(gen, nodes, unions);
    total += siblingApartPenalty(rows.get(gen)!, nodes, unions, partnersOf);
    total += partnerApartPenalty(rows.get(gen)!, nodes, unions, partnersOf);
  }

  const xs = [...nodes.values()].map((n) => n.x);
  if (xs.length > 0) total += WIDTH_WEIGHT * (Math.max(...xs) - Math.min(...xs));
  return total;
}

/** Crossing cost for all parent–child buses entering `childGen`. */
function levelCrossingCost(childGen: number, nodes: Map<string, NodeBox>, unions: Union[]): number {
  type Edge = { union: Union; couple: string; from: number; to: number };
  type Bus = { couple: string; from: number; left: number; right: number; children: number[] };
  const edges: Edge[] = [];
  const buses: Bus[] = [];

  for (const union of unions) {
    if (union.children.length === 0) continue;
    const ux = unionMidX(union, nodes);
    if (ux === undefined) continue;
    const cxs: number[] = [];
    const couple = [...union.partners].sort().join('+');
    for (const c of union.children) {
      const node = nodes.get(c);
      if (node && node.generation === childGen) {
        cxs.push(node.x);
        edges.push({ union, couple, from: ux, to: node.x });
      }
    }
    if (cxs.length > 0) {
      buses.push({ couple, from: ux, left: Math.min(ux, ...cxs), right: Math.max(ux, ...cxs), children: cxs });
    }
  }

  let cost = 0;
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i]!;
      const b = edges[j]!;
      if (a.couple !== b.couple && (a.from - b.from) * (a.to - b.to) < 0) {
        cost += CROSSING_EDGE_COST * STEP;
      }
    }
  }

  // Orthogonal hop lower bound between every pair of distinct couples' buses:
  // whichever bus runs on top, count the minimum vertical-through-horizontal hops.
  const across = (x: number, bus: Bus) => x > bus.left + 6 && x < bus.right - 6;
  const hops = (high: Bus, low: Bus) =>
    high.children.filter((x) => across(x, low)).length + (across(low.from, high) ? 1 : 0);
  for (let i = 0; i < buses.length; i++) {
    for (let j = i + 1; j < buses.length; j++) {
      const a = buses[i]!;
      const b = buses[j]!;
      if (a.couple === b.couple) continue;
      if (a.right < b.left || b.right < a.left) continue;
      cost += Math.min(hops(a, b), hops(b, a)) * CROSSING_HOP_COST * STEP;
    }
  }

  return cost;
}

/** Brothers and sisters stand together: only their partners (and their partners' partners) may stand between them. */
function siblingApartPenalty(
  row: NodeBox[],
  nodes: Map<string, NodeBox>,
  unions: Union[],
  partnersOf: Map<string, string[]>,
): number {
  const ids = new Set(row.map((n) => n.id));
  let penalty = 0;
  for (const union of unions) {
    const siblings = union.children.filter((c) => ids.has(c));
    if (siblings.length < 2) continue;
    const near = siblings.flatMap((c) => [c, ...(partnersOf.get(c) ?? [])]);
    const own = new Set(near.flatMap((id) => [id, ...(partnersOf.get(id) ?? [])]));
    const xs = siblings.map((c) => nodes.get(c)!.x);
    const from = Math.min(...xs);
    const to = Math.max(...xs);
    for (const node of row) {
      if (node.x > from && node.x < to && !own.has(node.id)) penalty += APART_COST * STEP;
    }
  }
  return penalty;
}

/** Partners of a union stand side by side with no non-partners between them. */
function partnerApartPenalty(
  row: NodeBox[],
  nodes: Map<string, NodeBox>,
  unions: Union[],
  partnersOf: Map<string, string[]>,
): number {
  const ids = new Set(row.map((n) => n.id));
  let penalty = 0;
  for (const union of unions) {
    const partners = union.partners.filter((p) => ids.has(p));
    if (partners.length < 2) continue;
    const allowed = new Set(partners.flatMap((p) => [p, ...(partnersOf.get(p) ?? [])]));
    const xs = partners.map((p) => nodes.get(p)!.x);
    const from = Math.min(...xs);
    const to = Math.max(...xs);
    for (const node of row) {
      if (node.x > from && node.x < to && !allowed.has(node.id)) penalty += APART_COST * STEP;
    }
  }
  return penalty;
}

/** Splits a sorted row into contiguous partner chains (couples / remarriages). */
function partnerChains(row: NodeBox[], married: Set<string>): NodeBox[][] {
  const chains: NodeBox[][] = [];
  let current: NodeBox[] = [];
  for (const node of row) {
    if (current.length > 0 && current.some((m) => married.has(pairKey(m.id, node.id)))) {
      current.push(node);
    } else {
      if (current.length > 0) chains.push(current);
      current = [node];
    }
  }
  if (current.length > 0) chains.push(current);
  return chains;
}

function rowContext(nodes: Map<string, NodeBox>, unions: Union[]) {
  const parentUnion = new Map<string, Union>();
  const parentIn = new Map<string, Union[]>();
  const married = new Set<string>();
  const partnersOf = new Map<string, string[]>();

  for (const union of unions) {
    for (const child of union.children) if (!parentUnion.has(child)) parentUnion.set(child, union);
    for (const partner of union.partners) {
      const list = parentIn.get(partner) ?? [];
      list.push(union);
      parentIn.set(partner, list);
      partnersOf.set(partner, [...(partnersOf.get(partner) ?? []), ...union.partners.filter((p) => p !== partner)]);
    }
    if (union.partners.length === 2) {
      married.add(pairKey(union.partners[0]!, union.partners[1]!));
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

  return { parentUnion, parentIn, rows, generations, married, partnersOf };
}

function connectedComponents(graph: FamilyGraph): Set<string>[] {
  const adj = new Map<string, Set<string>>();
  for (const id of graph.people.keys()) adj.set(id, new Set());
  for (const union of graph.unions) {
    const all = [...union.partners, ...union.children];
    for (const id of all) if (!adj.has(id)) adj.set(id, new Set());
    for (let i = 1; i < all.length; i++) {
      adj.get(all[0]!)!.add(all[i]!);
      adj.get(all[i]!)!.add(all[0]!);
    }
  }
  const visited = new Set<string>();
  const components: Set<string>[] = [];
  for (const start of adj.keys()) {
    if (visited.has(start)) continue;
    const comp = new Set<string>();
    const queue = [start];
    visited.add(start);
    while (queue.length > 0) {
      const u = queue.pop()!;
      comp.add(u);
      for (const v of adj.get(u)!) {
        if (!visited.has(v)) {
          visited.add(v);
          queue.push(v);
        }
      }
    }
    components.push(comp);
  }
  return components;
}

function buildUnionsByPerson(unions: Union[]): Map<string, Union[]> {
  const map = new Map<string, Union[]>();
  for (const union of unions) {
    for (const partner of union.partners) {
      const list = map.get(partner) ?? [];
      list.push(union);
      map.set(partner, list);
    }
  }
  return map;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}+${b}` : `${b}+${a}`;
}

function unionMidX(union: Union, nodes: Map<string, NodeBox>): number | undefined {
  const xs = union.partners.map((p) => nodes.get(p)?.x).filter((x): x is number => x !== undefined);
  return xs.length > 0 ? average(xs) : undefined;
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
 * Generation numbering:
 *
 * - every child sits strictly below both of its parents,
 * - partners share a row,
 * - brothers and sisters share a row,
 * - and connected ancestor branches (such as a married-in partner's parents,
 *   grandparents, aunts/uncles, and cousins) align by exact relative generation
 *   so everyone in the same generation stays on the same level.
 *
 * Loops (e.g. a typo making someone their own ancestor, or an aunt married to
 * her nephew) break back-edges and fall back to longest-path + tight-component
 * slack tightening so rows stay bounded and floating subtrees still sink down.
 */
export function assignGenerations(graph: FamilyGraph): Map<string, number> {
  const ids = [...new Set([...graph.people.keys(), ...graph.unions.flatMap((u) => [...u.partners, ...u.children])])];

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

  // Directed group graph: parent group -> child group.
  const below = new Map<string, Set<string>>(groups.map((g) => [g, new Set()]));
  for (const union of graph.unions) {
    for (const partner of union.partners) {
      for (const child of union.children) below.get(find(partner))!.add(find(child));
    }
  }

  // Iterative DFS to break any directed cycles and compute topological order.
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

  // Reverse adjacency on the now-acyclic group DAG.
  const above = new Map<string, Set<string>>(groups.map((g) => [g, new Set()]));
  for (const [u, children] of below) {
    for (const v of children) above.get(v)!.add(u);
  }

  // Solve each undirected connected component of the group DAG.
  const row = new Map<string, number>();
  const visited = new Set<string>();

  for (const start of order) {
    if (visited.has(start)) continue;

    // Fast path: relative BFS (parent = child - 1, child = parent + 1).
    const comp: string[] = [];
    const rel = new Map<string, number>([[start, 0]]);
    visited.add(start);
    const queue = [start];
    let head = 0;
    while (head < queue.length) {
      const u = queue[head++]!;
      comp.push(u);
      const r = rel.get(u)!;
      for (const v of below.get(u)!) {
        if (!visited.has(v)) {
          visited.add(v);
          rel.set(v, r + 1);
          queue.push(v);
        }
      }
      for (const p of above.get(u)!) {
        if (!visited.has(p)) {
          visited.add(p);
          rel.set(p, r - 1);
          queue.push(p);
        }
      }
    }

    let consistent = true;
    for (const u of comp) {
      const r = rel.get(u)!;
      for (const v of below.get(u)!) {
        if (rel.get(v)! !== r + 1) {
          consistent = false;
          break;
        }
      }
      if (!consistent) break;
    }

    if (consistent) {
      const minR = Math.min(...comp.map((u) => rel.get(u)!));
      for (const u of comp) row.set(u, rel.get(u)! - minR);
      continue;
    }

    // Fallback (only when an undirected cycle has mismatched generation lengths):
    // longest-path from roots, then shift tight components to remove floating slack.
    const compSet = new Set(comp);
    const compOrder = order.filter((g) => compSet.has(g));
    for (const u of compOrder) row.set(u, 0);
    for (const u of compOrder) {
      const r = row.get(u)!;
      for (const v of below.get(u)!) row.set(v, Math.max(row.get(v)!, r + 1));
    }

    for (let iter = 0; iter < comp.length; iter++) {
      // Find connected components of tight edges (row(v) - row(u) === 1).
      const seenTight = new Set<string>();
      let shifted = false;
      for (const seed of comp) {
        if (seenTight.has(seed)) continue;
        const tc = new Set<string>([seed]);
        seenTight.add(seed);
        const q = [seed];
        let qh = 0;
        while (qh < q.length) {
          const u = q[qh++]!;
          const r = row.get(u)!;
          for (const v of below.get(u)!) {
            if (!seenTight.has(v) && row.get(v)! === r + 1) {
              seenTight.add(v);
              tc.add(v);
              q.push(v);
            }
          }
          for (const p of above.get(u)!) {
            if (!seenTight.has(p) && row.get(p)! === r - 1) {
              seenTight.add(p);
              tc.add(p);
              q.push(p);
            }
          }
        }

        let outCount = 0;
        let inCount = 0;
        let minOutSlack = Infinity;
        let minInSlack = Infinity;
        for (const u of tc) {
          const r = row.get(u)!;
          for (const v of below.get(u)!) {
            if (!tc.has(v)) {
              outCount++;
              minOutSlack = Math.min(minOutSlack, row.get(v)! - r - 1);
            }
          }
          for (const p of above.get(u)!) {
            if (!tc.has(p)) {
              inCount++;
              minInSlack = Math.min(minInSlack, r - row.get(p)! - 1);
            }
          }
        }

        if (outCount > inCount && minOutSlack > 0 && Number.isFinite(minOutSlack)) {
          for (const u of tc) row.set(u, row.get(u)! + minOutSlack);
          shifted = true;
          break;
        }
        if (inCount > outCount && minInSlack > 0 && Number.isFinite(minInSlack)) {
          for (const u of tc) row.set(u, row.get(u)! - minInSlack);
          shifted = true;
          break;
        }
      }
      if (!shifted) break;
    }

    const minR = Math.min(...comp.map((u) => row.get(u)!));
    for (const u of comp) row.set(u, row.get(u)! - minR);
  }

  return new Map(ids.map((id) => [id, row.get(find(id)) ?? 0]));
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
