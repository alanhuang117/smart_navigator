// 並查集用於忽略方向的弱連通性快篩，不判斷實際行車方向。
export default class UnionFind {
  constructor(items = []) {
    this.parent = new Map();
    this.rank = new Map();
    this.components = 0;
    for (const item of items) this.add(item);
  }

  add(item) {
    if (this.parent.has(item)) return;
    this.parent.set(item, item);
    this.rank.set(item, 0);
    this.components += 1;
  }

  find(item) {
    if (!this.parent.has(item)) {
      throw new RangeError(`UnionFind 找不到節點：${item}`);
    }
    const parent = this.parent.get(item);
    if (parent !== item) {
      this.parent.set(item, this.find(parent));
    }
    return this.parent.get(item);
  }

  union(left, right) {
    let leftRoot = this.find(left);
    let rightRoot = this.find(right);
    if (leftRoot === rightRoot) return false;

    const leftRank = this.rank.get(leftRoot);
    const rightRank = this.rank.get(rightRoot);
    if (leftRank < rightRank) {
      [leftRoot, rightRoot] = [rightRoot, leftRoot];
    }
    this.parent.set(rightRoot, leftRoot);
    if (leftRank === rightRank) {
      this.rank.set(leftRoot, this.rank.get(leftRoot) + 1);
    }
    this.components -= 1;
    return true;
  }

  connected(left, right) {
    return this.find(left) === this.find(right);
  }

  componentCount() {
    return this.components;
  }

  getComponents() {
    const components = new Map();
    for (const item of this.parent.keys()) {
      const root = this.find(item);
      if (!components.has(root)) components.set(root, []);
      components.get(root).push(item);
    }
    return components;
  }
}
