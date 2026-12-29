// The network the traffic drives on (ADR-014, parts 1 and 2), and its quickest
// way. Pure arithmetic on arrays: no renderer, no DOM, no clock.
//
// The network's shape is declared here and satisfied by io-site's network by
// its shape; the app passes one to the other (the pattern of ADR-010, part 3).

/** One edge of the network as the package gives it. Undirected. */
export interface TrafficNetworkEdge {
  /** The identity of the road it is part of. */
  readonly road: string;
  readonly from: number;
  readonly to: number;
  /** Metres. */
  readonly length: number;
  /** km/h; null: the road carries no vehicles. */
  readonly speed: number | null;
  /** Frame coordinates E N E N ..., from `from` to `to`. */
  readonly points: Float64Array;
}

export interface TrafficNetwork {
  /** Frame coordinates E N E N ... */
  readonly nodes: Float64Array;
  readonly edges: readonly TrafficNetworkEdge[];
}

/** The network as the traffic uses it: arrays by edge, by node and by road. */
export interface Graph {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly nodes: Float64Array;
  readonly from: Int32Array;
  readonly to: Int32Array;
  readonly length: Float64Array;
  /** Metres per second; 0 where the edge carries no vehicles. */
  readonly speed: Float64Array;
  /** Seconds to drive the edge: length / (speed / 3.6); Infinity where it carries no vehicles. */
  readonly time: Float64Array;
  /** The road of every edge, as an index into `roads`. */
  readonly roadOf: Int32Array;
  /** The roads, in the order they first occur in the edges. */
  readonly roads: readonly string[];
  readonly roadIndex: ReadonlyMap<string, number>;
  /** Whether a road has an edge that carries vehicles. */
  readonly carries: Uint8Array;
  /** Vehicle edges at each node, in the file's order: edges adjacentEdge[adjacentStart[v] .. adjacentStart[v+1]). */
  readonly adjacentStart: Int32Array;
  readonly adjacentEdge: Int32Array;
  /** The connected part of the vehicle network a node is in; -1 for a node with no vehicle edge. */
  readonly part: Int32Array;
  readonly partSize: readonly number[];
  /** The points of each edge, and the distance along its points at each one (the last is its drawn length). */
  readonly points: readonly Float64Array[];
  readonly along: readonly Float64Array[];
}

export function buildGraph(network: TrafficNetwork): Graph {
  const nodeCount = network.nodes.length / 2;
  if (!Number.isInteger(nodeCount)) throw new Error('traffic: nodes must hold E, N pairs');
  const edgeCount = network.edges.length;
  const from = new Int32Array(edgeCount);
  const to = new Int32Array(edgeCount);
  const length = new Float64Array(edgeCount);
  const speed = new Float64Array(edgeCount);
  const time = new Float64Array(edgeCount);
  const roadOf = new Int32Array(edgeCount);
  const roads: string[] = [];
  const roadIndex = new Map<string, number>();
  const points: Float64Array[] = [];
  const along: Float64Array[] = [];
  network.edges.forEach((edge, e) => {
    if (!(edge.from >= 0 && edge.from < nodeCount && edge.to >= 0 && edge.to < nodeCount)) throw new Error(`traffic: edge ${e} names a node the network does not have`);
    if (!(edge.length > 0)) throw new Error(`traffic: edge ${e} has no length`);
    if (edge.speed !== null && !(edge.speed > 0)) throw new Error(`traffic: edge ${e} has a speed that is not above 0`);
    from[e] = edge.from;
    to[e] = edge.to;
    length[e] = edge.length;
    speed[e] = edge.speed === null ? 0 : edge.speed / 3.6;
    time[e] = edge.speed === null ? Number.POSITIVE_INFINITY : edge.length / (edge.speed / 3.6);
    let road = roadIndex.get(edge.road);
    if (road === undefined) {
      road = roads.length;
      roads.push(edge.road);
      roadIndex.set(edge.road, road);
    }
    roadOf[e] = road;
    points.push(edge.points);
    const distances = new Float64Array(edge.points.length / 2);
    for (let p = 1; p < distances.length; p += 1) {
      distances[p] = (distances[p - 1] as number) + Math.hypot((edge.points[p * 2] as number) - (edge.points[p * 2 - 2] as number), (edge.points[p * 2 + 1] as number) - (edge.points[p * 2 - 1] as number));
    }
    along.push(distances);
  });
  const carries = new Uint8Array(roads.length);
  // Adjacency over the vehicle edges, in the file's order; an edge from a node to itself is never on a quickest way.
  const degree = new Int32Array(nodeCount + 1);
  for (let e = 0; e < edgeCount; e += 1) {
    if (speed[e] === 0) continue;
    carries[roadOf[e] as number] = 1;
    if (from[e] === to[e]) continue;
    degree[(from[e] as number) + 1] = (degree[(from[e] as number) + 1] as number) + 1;
    degree[(to[e] as number) + 1] = (degree[(to[e] as number) + 1] as number) + 1;
  }
  const adjacentStart = new Int32Array(nodeCount + 1);
  for (let v = 0; v < nodeCount; v += 1) adjacentStart[v + 1] = (adjacentStart[v] as number) + (degree[v + 1] as number);
  const adjacentEdge = new Int32Array(adjacentStart[nodeCount] as number);
  const filled = adjacentStart.slice(0, nodeCount);
  for (let e = 0; e < edgeCount; e += 1) {
    if (speed[e] === 0 || from[e] === to[e]) continue;
    for (const v of [from[e] as number, to[e] as number]) {
      adjacentEdge[filled[v] as number] = e;
      filled[v] = (filled[v] as number) + 1;
    }
  }
  // Connected parts of the vehicle network.
  const part = new Int32Array(nodeCount).fill(-1);
  const partSize: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < nodeCount; start += 1) {
    if (part[start] !== -1 || adjacentStart[start] === adjacentStart[start + 1]) continue;
    const id = partSize.length;
    let size = 0;
    part[start] = id;
    stack.push(start);
    while (stack.length > 0) {
      const v = stack.pop() as number;
      size += 1;
      for (let k = adjacentStart[v] as number; k < (adjacentStart[v + 1] as number); k += 1) {
        const e = adjacentEdge[k] as number;
        const w = from[e] === v ? (to[e] as number) : (from[e] as number);
        if (part[w] === -1) {
          part[w] = id;
          stack.push(w);
        }
      }
    }
    partSize.push(size);
  }
  return { nodeCount, edgeCount, nodes: network.nodes, from, to, length, speed, time, roadOf, roads, roadIndex, carries, adjacentStart, adjacentEdge, part, partSize, points, along };
}

/** A step of a way: an edge and the direction it is driven in. */
export const stepOf = (edge: number, forward: boolean): number => edge * 2 + (forward ? 0 : 1);
export const edgeOfStep = (step: number): number => step >> 1;
export const isForward = (step: number): boolean => (step & 1) === 0;

/**
 * The quickest way from one node to another over the vehicle edges whose road
 * `open` accepts: Dijkstra on the edges' times. Ties go to the way found first:
 * nodes leave the queue by time, then by number; edges are taken in the file's
 * order; a way is replaced only by a quicker one. The steps of the way, or null
 * when there is none.
 */
export function quickestWay(graph: Graph, origin: number, destination: number, open: (road: number) => boolean): number[] | null {
  if (origin === destination) return [];
  const { nodeCount, adjacentStart, adjacentEdge, from, to, time, roadOf } = graph;
  const best = new Float64Array(nodeCount).fill(Number.POSITIVE_INFINITY);
  const done = new Uint8Array(nodeCount);
  const came = new Int32Array(nodeCount).fill(-1);
  // A binary heap of (time, node), ordered by time then node.
  const heapTime: number[] = [];
  const heapNode: number[] = [];
  const before = (a: number, b: number): boolean => (heapTime[a] as number) < (heapTime[b] as number) || (heapTime[a] === heapTime[b] && (heapNode[a] as number) < (heapNode[b] as number));
  const swap = (a: number, b: number): void => {
    const t = heapTime[a] as number;
    heapTime[a] = heapTime[b] as number;
    heapTime[b] = t;
    const n = heapNode[a] as number;
    heapNode[a] = heapNode[b] as number;
    heapNode[b] = n;
  };
  const push = (t: number, v: number): void => {
    heapTime.push(t);
    heapNode.push(v);
    let k = heapTime.length - 1;
    while (k > 0) {
      const parent = (k - 1) >> 1;
      if (!before(k, parent)) break;
      swap(k, parent);
      k = parent;
    }
  };
  const pop = (): number => {
    const v = heapNode[0] as number;
    const lastTime = heapTime.pop() as number;
    const lastNode = heapNode.pop() as number;
    if (heapTime.length > 0) {
      heapTime[0] = lastTime;
      heapNode[0] = lastNode;
      let k = 0;
      for (;;) {
        const left = k * 2 + 1;
        const right = left + 1;
        let smallest = k;
        if (left < heapTime.length && before(left, smallest)) smallest = left;
        if (right < heapTime.length && before(right, smallest)) smallest = right;
        if (smallest === k) break;
        swap(k, smallest);
        k = smallest;
      }
    }
    return v;
  };
  best[origin] = 0;
  push(0, origin);
  while (heapTime.length > 0) {
    const v = pop();
    if (done[v] === 1) continue;
    done[v] = 1;
    if (v === destination) break;
    const here = best[v] as number;
    for (let k = adjacentStart[v] as number; k < (adjacentStart[v + 1] as number); k += 1) {
      const e = adjacentEdge[k] as number;
      if (!open(roadOf[e] as number)) continue;
      const w = from[e] === v ? (to[e] as number) : (from[e] as number);
      if (done[w] === 1) continue;
      const through = here + (time[e] as number);
      if (through < (best[w] as number)) {
        best[w] = through;
        came[w] = e;
        push(through, w);
      }
    }
  }
  if (done[destination] !== 1) return null;
  const steps: number[] = [];
  let v = destination;
  while (v !== origin) {
    const e = came[v] as number;
    const forward = to[e] === v;
    steps.push(stepOf(e, forward));
    v = forward ? (from[e] as number) : (to[e] as number);
  }
  return steps.reverse();
}

/** The place at a distance along an edge driven in a direction, and the heading there (a unit vector). */
export function placeOnEdge(graph: Graph, step: number, distance: number, out: { e: number; n: number; he: number; hn: number }): void {
  const edge = edgeOfStep(step);
  const points = graph.points[edge] as Float64Array;
  const along = graph.along[edge] as Float64Array;
  const drawn = along[along.length - 1] as number;
  const share = Math.min(1, Math.max(0, distance / (graph.length[edge] as number)));
  const forward = isForward(step);
  const at = (forward ? share : 1 - share) * drawn;
  // The segment that holds `at`: the last point whose distance is at or below it.
  let low = 0;
  let high = along.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((along[middle] as number) <= at) low = middle;
    else high = middle;
  }
  const a = low;
  const b = Math.min(low + 1, along.length - 1);
  const span = (along[b] as number) - (along[a] as number);
  const t = span > 0 ? (at - (along[a] as number)) / span : 0;
  const de = (points[b * 2] as number) - (points[a * 2] as number);
  const dn = (points[b * 2 + 1] as number) - (points[a * 2 + 1] as number);
  out.e = (points[a * 2] as number) + de * t;
  out.n = (points[a * 2 + 1] as number) + dn * t;
  const norm = Math.hypot(de, dn);
  const sign = forward ? 1 : -1;
  out.he = norm > 0 ? (sign * de) / norm : 0;
  out.hn = norm > 0 ? (sign * dn) / norm : 0;
}
