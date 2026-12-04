import type { Union } from '../parser/types';
import { RINGS, weddingRings } from '../ui/icons';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * The connectors on a person's page, drawn into the SVG overlay `svg` after layout, so they
 * stay correct however the rows wrap on a phone: parents above `focus` (the card), partners
 * beside it (below, on a phone), and each couple's children underneath.
 */
export function drawWires(
  svg: SVGSVGElement,
  root: HTMLElement,
  focus: HTMLElement,
  parents: HTMLElement[],
  partners: Map<string, HTMLElement>,
  broods: Array<{ union: Union; tiles: HTMLElement[] }>,
): void {
  const base = root.getBoundingClientRect();
  if (base.width === 0) return;
  svg.setAttribute('viewBox', `0 0 ${base.width} ${base.height}`);
  svg.setAttribute('width', String(base.width));
  svg.setAttribute('height', String(base.height));
  svg.replaceChildren();

  const box = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return {
      cx: rect.left - base.left + rect.width / 2,
      top: rect.top - base.top,
      bottom: rect.top - base.top + rect.height,
      left: rect.left - base.left,
      right: rect.right - base.left,
    };
  };
  const bubbleOf = (element: Element) => box(element.querySelector('.bubble-html') ?? element);

  const path = (d: string, className: string) => {
    const element = document.createElementNS(SVG_NS, 'path');
    element.setAttribute('class', className);
    element.setAttribute('d', d);
    svg.append(element);
  };
  /**
   * Where a married wire has to break to make room for the rings — or nothing,
   * when the span between the two tiles is too short to hold them.
   */
  const ringGap = (from: number, to: number): [number, number] | undefined => {
    if (Math.abs(to - from) < RINGS.clearance * 2 + 8) return undefined;
    const middle = (from + to) / 2;
    const step = Math.sign(to - from) * RINGS.clearance;
    return [middle - step, middle + step];
  };

  const focusBubble = bubbleOf(focus);

  const card = box(focus);
  if (parents.length > 0) {
    // Leave from the bottom of the whole tile so the wire clears the captions.
    const tiles = parents.map(box);
    const bubbles = parents.map(bubbleOf);
    const busY = (Math.max(...tiles.map((p) => p.bottom)) + card.top) / 2;
    const xs = [...bubbles.map((p) => p.cx), focusBubble.cx];
    path(
      [
        ...tiles.map((p, i) => `M ${bubbles[i]!.cx} ${p.bottom} L ${bubbles[i]!.cx} ${busY}`),
        `M ${Math.min(...xs)} ${busY} L ${Math.max(...xs)} ${busY}`,
        `M ${focusBubble.cx} ${busY} L ${focusBubble.cx} ${card.top}`,
      ].join(' '),
      'wire wire-descent',
    );
  }

  // A partner sits beside the card on a wide screen and below it on a phone.
  const partnerGeometry = new Map<string, { bubble: ReturnType<typeof box>; outer: ReturnType<typeof box>; below: boolean }>();
  const wired = new Set<HTMLElement>();
  for (const [unionId, element] of partners) {
    const bubble = bubbleOf(element);
    const outer = box(element);
    const below = bubble.top > card.bottom - 4;
    partnerGeometry.set(unionId, { bubble, outer, below });
    // One wire per partner, however often the two married.
    if (wired.has(element)) continue;
    wired.add(element);

    const status = element.dataset.status ?? 'married';
    const kind = `wire wire-${status}`;
    if (below) {
      const midY = (card.bottom + bubble.top) / 2;
      const gap = status === 'married' ? ringGap(focusBubble.cx, bubble.cx) : undefined;
      if (gap) {
        path(`M ${focusBubble.cx} ${card.bottom} L ${focusBubble.cx} ${midY} L ${gap[0]} ${midY}`, kind);
        path(`M ${gap[1]} ${midY} L ${bubble.cx} ${midY} L ${bubble.cx} ${bubble.top}`, kind);
        svg.append(weddingRings((focusBubble.cx + bubble.cx) / 2, midY));
      } else {
        path(
          `M ${focusBubble.cx} ${card.bottom} L ${focusBubble.cx} ${midY} L ${bubble.cx} ${midY} L ${bubble.cx} ${bubble.top}`,
          kind,
        );
      }
      continue;
    }
    const y = (bubble.top + bubble.bottom) / 2;
    const [from, to] =
      bubble.cx < focusBubble.cx ? [bubble.right, card.left] : [card.right, bubble.left];
    const gap = status === 'married' ? ringGap(from, to) : undefined;
    if (gap) {
      path(`M ${from} ${y} L ${gap[0]} ${y}`, kind);
      path(`M ${gap[1]} ${y} L ${to} ${y}`, kind);
      svg.append(weddingRings((from + to) / 2, y));
    } else {
      path(`M ${from} ${y} L ${to} ${y}`, kind);
    }
  }

  for (const { union, tiles } of broods) {
    if (tiles.length === 0) continue;
    const partner = partnerGeometry.get(union.id);
    // Stacked below the card, the children hang off the partner instead.
    const originX = partner ? (partner.below ? partner.bubble.cx : (partner.bubble.cx + focusBubble.cx) / 2) : focusBubble.cx;
    const originY = partner
      ? partner.below
        ? partner.outer.bottom
        : Math.max(partner.bubble.bottom, card.bottom) - 8
      : card.bottom;
    const children = tiles.map(bubbleOf);
    const busY = Math.max(
      originY + 10,
      Math.min(...children.map((c) => c.top)) - 22,
    );
    const xs = [...children.map((c) => c.cx), originX];
    path(
      [
        `M ${originX} ${originY} L ${originX} ${busY}`,
        `M ${Math.min(...xs)} ${busY} L ${Math.max(...xs)} ${busY}`,
        ...children.map((c) => `M ${c.cx} ${busY} L ${c.cx} ${c.top}`),
      ].join(' '),
      'wire wire-descent',
    );
  }
}
