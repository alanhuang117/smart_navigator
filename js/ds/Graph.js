const TRAFFIC_LEVELS = [1, 3, 5];

export default class Graph {
  constructor(nodes = [], edges = []) {
    this.nodes = new Map();
    this.adj = new Map();
    this.edges = new Map();

    for (const node of nodes) {
      if (node?.id == null || !Number.isFinite(Number(node.lat)) || !Number.isFinite(Number(node.lng))) {
        throw new TypeError("路網節點必須包含 id、lat 與 lng");
      }
      const id = String(node.id);
      if (this.nodes.has(id)) throw new Error(`重複的路網節點：${id}`);
      this.nodes.set(id, { ...node, id });
      this.adj.set(id, []);
    }

    for (const source of edges) {
      if (source?.id == null || source.u == null || source.v == null) {
        throw new TypeError("路網邊必須包含 id、u 與 v");
      }
      const id = String(source.id);
      const u = String(source.u);
      const v = String(source.v);
      if (!this.nodes.has(u) || !this.nodes.has(v)) {
        throw new Error(`道路 ${id} 參照了不存在的節點`);
      }
      if (this.edges.has(id)) throw new Error(`重複的路網邊：${id}`);

      const edge = {
        ...source,
        id,
        u,
        v,
        length: Number(source.length),
        trafficMultiplier: 1,
        isClosed: false,
        coords: Array.isArray(source.coords) && source.coords.length
          ? source.coords.map((coordinate) => [Number(coordinate[0]), Number(coordinate[1])])
          : [
              [Number(this.nodes.get(u).lat), Number(this.nodes.get(u).lng)],
              [Number(this.nodes.get(v).lat), Number(this.nodes.get(v).lng)],
            ],
      };
      if (!Number.isFinite(edge.length) || edge.length < 0) {
        throw new TypeError(`道路 ${id} 的 length 必須是非負數`);
      }
      if (edge.coords.some((coordinate) => !coordinate.every(Number.isFinite))) {
        throw new TypeError(`道路 ${id} 含有無效座標`);
      }
      this.edges.set(id, edge);
      this.adj.get(u).push(edge);
    }
  }

  getNode(id) {
    return this.nodes.get(String(id));
  }

  getOutgoing(nodeId) {
    return this.adj.get(String(nodeId)) ?? [];
  }

  getEdge(edgeId) {
    return this.edges.get(String(edgeId));
  }

  get edgeCount() {
    return this.edges.size;
  }

  // 同一條雙向實體道路的兩個有向邊同步變更，避免逆向繞過封路。
  getPhysicalPair(edge) {
    const reverse = this.getOutgoing(edge.v).find((candidate) => candidate.v === edge.u);
    return reverse ? [edge, reverse] : [edge];
  }

  toggleClosure(edgeId) {
    const edge = this.getEdge(edgeId);
    if (!edge) throw new RangeError(`找不到道路：${edgeId}`);
    const pair = this.getPhysicalPair(edge);
    const isClosed = !edge.isClosed;
    for (const member of pair) member.isClosed = isClosed;
    return pair;
  }

  toggleTraffic(edgeId) {
    const edge = this.getEdge(edgeId);
    if (!edge) throw new RangeError(`找不到道路：${edgeId}`);
    const currentIndex = TRAFFIC_LEVELS.indexOf(edge.trafficMultiplier);
    const nextMultiplier = TRAFFIC_LEVELS[(currentIndex + 1) % TRAFFIC_LEVELS.length];
    const pair = this.getPhysicalPair(edge);
    for (const member of pair) member.trafficMultiplier = nextMultiplier;
    return pair;
  }

  getClosedEdgeCount() {
    let count = 0;
    for (const edge of this.edges.values()) {
      if (edge.isClosed) count += 1;
    }
    return count;
  }
}
