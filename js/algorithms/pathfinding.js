import MinHeap from "../ds/MinHeap.js";

const EARTH_RADIUS_METERS = 6_371_000;

export function haversineDistance(from, to) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(to.lat - from.lat);
  const longitudeDelta = radians(to.lng - from.lng);
  const fromLatitude = radians(from.lat);
  const toLatitude = radians(to.lat);
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(fromLatitude) * Math.cos(toLatitude) * Math.sin(longitudeDelta / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, a)));
}

function admissibleHeuristicScale(graph) {
  let scale = 1;
  for (const edge of graph.edges.values()) {
    if (edge.isClosed) continue;
    const straightLine = haversineDistance(graph.getNode(edge.u), graph.getNode(edge.v));
    if (straightLine > 0) scale = Math.min(scale, edge.length / straightLine);
  }
  return Math.max(0, scale);
}

function createResult(path, pathEdges, totalCost, visitedOrder, startedAt) {
  return {
    path,
    pathEdges,
    totalCost,
    totalDistance: pathEdges.reduce((total, edge) => total + edge.length, 0),
    visitedOrder,
    visitedCount: visitedOrder.length,
    executionTimeMs: performance.now() - startedAt,
  };
}

function search(graph, startId, goalId, useHeuristic) {
  const startedAt = performance.now();
  const start = String(startId);
  const goal = String(goalId);
  if (!graph.getNode(start) || !graph.getNode(goal)) {
    throw new RangeError("起點或終點不在目前路網中");
  }

  // 用所有可通行邊校準 Haversine 下界，抵銷資料取整或不一致造成的高估。
  const heuristicScale = useHeuristic ? admissibleHeuristicScale(graph) : 0;
  const heuristic = (nodeId) => useHeuristic
    ? haversineDistance(graph.getNode(nodeId), graph.getNode(goal)) * heuristicScale
    : 0;
  const distances = new Map([[start, 0]]);
  const previous = new Map();
  const settled = new Set();
  const visitedOrder = [];
  const queue = new MinHeap((left, right) => left.priority - right.priority);
  queue.push({ node: start, distance: 0, priority: heuristic(start) });

  while (queue.size() > 0) {
    const current = queue.pop();
    if (current.distance > distances.get(current.node) || settled.has(current.node)) continue;
    settled.add(current.node);
    visitedOrder.push(current.node);

    if (current.node === goal) break;

    for (const edge of graph.getOutgoing(current.node)) {
      if (edge.isClosed) continue;
      const multiplier = Math.max(1, Number(edge.trafficMultiplier) || 1);
      const nextDistance = current.distance + edge.length * multiplier;
      if (nextDistance >= (distances.get(edge.v) ?? Infinity)) continue;

      distances.set(edge.v, nextDistance);
      previous.set(edge.v, { node: current.node, edge });
      queue.push({
        node: edge.v,
        distance: nextDistance,
        priority: nextDistance + heuristic(edge.v),
      });
    }
  }

  if (!distances.has(goal)) {
    return createResult([], [], Infinity, visitedOrder, startedAt);
  }

  const path = [goal];
  const pathEdges = [];
  let cursor = goal;
  while (cursor !== start) {
    const step = previous.get(cursor);
    if (!step) {
      throw new Error("路徑回溯失敗：前驅節點資料不完整");
    }
    pathEdges.push(step.edge);
    cursor = step.node;
    path.push(cursor);
  }
  path.reverse();
  pathEdges.reverse();
  return createResult(path, pathEdges, distances.get(goal), visitedOrder, startedAt);
}

export function dijkstra(graph, startId, goalId) {
  return search(graph, startId, goalId, false);
}

export function aStar(graph, startId, goalId) {
  return search(graph, startId, goalId, true);
}
