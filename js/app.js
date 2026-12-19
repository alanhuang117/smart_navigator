import Graph from "./ds/Graph.js";
import UnionFind from "./ds/UnionFind.js";
import { aStar, dijkstra } from "./algorithms/pathfinding.js";

const KEIRUN_CENTER = [25.134, 121.75];
const $ = (selector) => document.querySelector(selector);
const elements = {
  networkStatus: $("#network-status"),
  liveDot: $(".live-dot"),
  mapMessage: $("#map-message"),
  startLabel: $("#start-label"),
  endLabel: $("#end-label"),
  modeHint: $("#mode-hint"),
  algorithm: $("#algorithm-select"),
  runSearch: $("#run-search"),
  runCompare: $("#run-compare"),
  animationToggle: $("#animation-toggle"),
  animationSpeed: $("#animation-speed"),
  speedOutput: $("#speed-output"),
  routeSummary: $("#route-summary"),
  islandToggle: $("#island-toggle"),
  comparisonBanner: $("#comparison-banner"),
  dijkstraLegend: $("#legend-dijkstra-extra"),
  astarLegend: $("#legend-astar-explored"),
  resetNetwork: $("#reset-network"),
};

const map = L.map("map", { zoomControl: false, preferCanvas: true }).setView(KEIRUN_CENTER, 14);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  maxZoom: 19,
}).addTo(map);
L.control.zoom({ position: "bottomright" }).addTo(map);

const roadLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);
const explorationLayer = L.layerGroup().addTo(map);
const markerLayer = L.layerGroup().addTo(map);
const islandLayer = L.layerGroup().addTo(map);
const roadLayers = new Map();
let hoveredRoad = null;
const state = {
  graph: null,
  unionFind: null,
  start: null,
  end: null,
  mode: null,
  results: { dijkstra: null, astar: null },
  components: new Map(),
  mainComponentRoot: null,
  isolatedNodes: new Set(),
  activeRun: 0,
  routeAnimationFrame: null,
};

const MODE_HINTS = {
  start: "點擊地圖，起點會自動吸附至最近的真實路口。",
  end: "點擊地圖，目的地會自動吸附至最近的真實路口。",
  block: "點擊道路切換封閉狀態；雙向道路會同步封閉兩個方向。",
  traffic: "點擊道路循環切換順暢 1×、壅塞 3×、極度壅塞 5×。",
};

function setMessage(title, message) {
  elements.mapMessage.innerHTML = `<h2>${title}</h2><p>${message}</p>`;
  elements.mapMessage.hidden = false;
}

function showDataError(error) {
  console.error("路網資料載入失敗：", error);
  elements.networkStatus.textContent = "無法載入路網";
  elements.liveDot.classList.remove("is-live");
  setMessage(
    "尚未載入地圖資料",
    '請先產生 <code>data/map_data.json</code>，並透過 VS Code Live Server 或在專案目錄執行 <code>python -m http.server</code> 開啟頁面。直接雙擊 HTML（file://）會被瀏覽器封鎖資料讀取。',
  );
  elements.routeSummary.textContent = "請確認 data/map_data.json 已存在，並由本機伺服器提供。";
  elements.routeSummary.classList.add("is-error");
}

function formatNumber(value, digits = 0) {
  return Number(value).toLocaleString("zh-TW", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatMetric(value, digits = 1) {
  return Number.isFinite(value) ? formatNumber(value, digits) : "—";
}

function refreshUnionFind() {
  const unionFind = new UnionFind(state.graph.nodes.keys());
  for (const edge of state.graph.edges.values()) {
    if (!edge.isClosed) unionFind.union(edge.u, edge.v);
  }
  state.unionFind = unionFind;
  state.components = unionFind.getComponents();

  let mainComponentSize = 0;
  state.mainComponentRoot = null;
  for (const [root, nodes] of state.components) {
    if (nodes.length > mainComponentSize) {
      state.mainComponentRoot = root;
      mainComponentSize = nodes.length;
    }
  }
  state.isolatedNodes = new Set();
  for (const [root, nodes] of state.components) {
    if (root !== state.mainComponentRoot) {
      for (const nodeId of nodes) state.isolatedNodes.add(nodeId);
    }
  }
}

function refreshStructureStats() {
  $("#stat-nodes").textContent = formatNumber(state.graph.nodes.size);
  $("#stat-edges").textContent = formatNumber(state.graph.edgeCount);
  $("#stat-closed").textContent = formatNumber(state.graph.getClosedEdgeCount());
  $("#stat-components").textContent = formatNumber(state.unionFind.componentCount());
  $("#stat-isolated").textContent = formatNumber(state.isolatedNodes.size);
  const mainSize = state.components.get(state.mainComponentRoot)?.length ?? 0;
  const integrity = state.graph.nodes.size ? (mainSize / state.graph.nodes.size) * 100 : 0;
  $("#stat-integrity").textContent = `${formatNumber(integrity, 1)}%`;
}

function roadStyle(edge) {
  if (edge.isClosed) {
    return { color: "#fb7185", weight: 3.2, opacity: 0.95, dashArray: "7 7" };
  }
  if (elements.islandToggle.checked && state.isolatedNodes.has(edge.u)) {
    return { color: "#ff5722", weight: 3.2, opacity: 0.96, dashArray: "6 5" };
  }
  if (edge.trafficMultiplier >= 5) {
    return { color: "#c390ff", weight: 3, opacity: 0.95 };
  }
  if (edge.trafficMultiplier >= 3) {
    return { color: "#ffad5c", weight: 2.8, opacity: 0.92 };
  }
  return { color: "#8da9bf", weight: 1.7, opacity: 0.58 };
}

function refreshIslandVisualization() {
  islandLayer.clearLayers();
  for (const edge of state.graph.edges.values()) {
    const layer = roadLayers.get(edge.id);
    layer?.setStyle(roadStyle(edge));
    layer?.setTooltipContent(roadTooltipContent(edge));
  }

  if (!elements.islandToggle.checked) return;
  for (const nodeId of state.isolatedNodes) {
    const node = state.graph.getNode(nodeId);
    const icon = L.divIcon({
      className: "island-node-icon",
      html: "<span></span>",
      iconSize: [14, 14],
      iconAnchor: [7, 7],
    });
    L.marker([node.lat, node.lng], {
      icon,
      interactive: false,
      keyboard: false,
    }).addTo(islandLayer);
  }
}

function roadTooltipContent(edge) {
  const content = document.createElement("div");
  content.className = "road-tooltip-content";

  const title = document.createElement("strong");
  title.textContent = edge.name || "未命名道路";
  content.append(title);

  const direction = document.createElement("span");
  direction.textContent = `方向：${edge.oneway ? "單行道" : "雙向通行"}`;

  const length = document.createElement("span");
  length.textContent = `長度：${formatNumber(edge.length, 1)} 公尺`;

  const status = document.createElement("span");
  const statusText = edge.isClosed
    ? "施工封閉"
    : edge.trafficMultiplier >= 5
      ? "塞車 5x"
      : edge.trafficMultiplier >= 3
        ? "塞車 3x"
        : "順暢";
  status.textContent = `狀態：${statusText}`;

  content.append(direction, length, status);
  return content;
}

function bindRoadInteraction(layer, edge) {
  layer.on("mouseover", () => {
    if (hoveredRoad && hoveredRoad.layer !== layer) {
      hoveredRoad.layer.closeTooltip();
      hoveredRoad.layer.setStyle(roadStyle(hoveredRoad.edge));
    }
    hoveredRoad = { layer, edge };
    layer.setTooltipContent(roadTooltipContent(edge));
    layer.setStyle({ color: "#73efff", weight: 4.5, opacity: 1 });
    layer.bringToFront();
  });
  layer.on("mouseout", () => {
    layer.setStyle(roadStyle(edge));
    if (hoveredRoad?.layer === layer) hoveredRoad = null;
  });
  layer.on("click", (event) => {
    L.DomEvent.stopPropagation(event);
    if (state.mode === "start" || state.mode === "end") {
      updateEndpoint(state.mode, event.latlng.lat, event.latlng.lng);
    } else if (state.mode === "block") {
      const changed = state.graph.toggleClosure(edge.id);
      refreshUnionFind();
      refreshStructureStats();
      refreshIslandVisualization();
      const action = edge.isClosed ? "已封閉" : "已解除封閉";
      showMapMessage(`${action}「${edge.name}」${changed.length > 1 ? "（雙向同步）" : ""}`);
      prepareForNavigationAfterRoadChange();
    } else if (state.mode === "traffic") {
      const changed = state.graph.toggleTraffic(edge.id);
      for (const member of changed) {
        const memberLayer = roadLayers.get(member.id);
        memberLayer?.setStyle(roadStyle(member));
        memberLayer?.setTooltipContent(roadTooltipContent(member));
      }
      showMapMessage(`「${edge.name}」路況更新為 ${edge.trafficMultiplier}×${changed.length > 1 ? "（雙向同步）" : ""}`);
      prepareForNavigationAfterRoadChange();
    } else {
      showMapMessage(`${edge.name} · ${formatNumber(edge.length, 1)} m · ${edge.trafficMultiplier}×${edge.isClosed ? " · 已封閉" : ""}`);
    }
  });
}

function showMapMessage(message) {
  const notice = $("#map-notice");
  if (!notice) return;
  notice.textContent = message;
  notice.classList.add("is-visible");
  window.clearTimeout(showMapMessage.timer);
  showMapMessage.timer = window.setTimeout(() => notice.classList.remove("is-visible"), 2200);
}

function drawRoads() {
  roadLayer.clearLayers();
  roadLayers.clear();
  for (const edge of state.graph.edges.values()) {
    const layer = L.polyline(edge.coords, {
      ...roadStyle(edge),
      interactive: true,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(roadLayer);
    layer.bindTooltip(roadTooltipContent(edge), {
      sticky: true,
      className: "road-tooltip",
    });
    bindRoadInteraction(layer, edge);
    roadLayers.set(edge.id, layer);
  }
}

function placeMarker(nodeId, label, kind) {
  const node = state.graph.getNode(nodeId);
  const icon = L.divIcon({
    className: `route-marker route-marker-${kind}`,
    html: `<div>${label}</div>`,
    iconSize: [27, 27],
    iconAnchor: [13, 13],
  });
  L.marker([node.lat, node.lng], { icon, keyboard: false }).addTo(markerLayer);
}

function refreshMarkers() {
  markerLayer.clearLayers();
  if (state.start) placeMarker(state.start, "A", "start");
  if (state.end) placeMarker(state.end, "B", "end");
  elements.startLabel.textContent = state.start ? describeNode(state.start) : "尚未設定";
  elements.endLabel.textContent = state.end ? describeNode(state.end) : "尚未設定";
}

function describeNode(nodeId) {
  const node = state.graph.getNode(nodeId);
  return `${node.id} · ${node.lat.toFixed(5)}, ${node.lng.toFixed(5)}`;
}

function nearestNode(latitude, longitude) {
  let nearest = null;
  let shortestDistance = Infinity;
  for (const node of state.graph.nodes.values()) {
    const distance = (node.lat - latitude) ** 2
      + ((node.lng - longitude) * Math.cos((latitude * Math.PI) / 180)) ** 2;
    if (distance < shortestDistance) {
      shortestDistance = distance;
      nearest = node;
    }
  }
  return nearest;
}

function setMode(mode) {
  state.mode = state.mode === mode ? null : mode;
  document.querySelectorAll("[data-mode]").forEach((button) => {
    const active = button.dataset.mode === state.mode;
    if (button.classList.contains("mode-button")) {
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    if (button.classList.contains("text-button")) {
      button.textContent = active ? "點地圖選取中" : "在地圖選取";
    }
  });
  elements.modeHint.textContent = state.mode
    ? MODE_HINTS[state.mode]
    : "選擇模式，再點擊地圖或道路進行操作。";
  map.getContainer().style.cursor = state.mode ? "crosshair" : "";
}

function resetResults() {
  state.activeRun += 1;
  if (state.routeAnimationFrame !== null) {
    window.cancelAnimationFrame(state.routeAnimationFrame);
    state.routeAnimationFrame = null;
  }
  state.results = { dijkstra: null, astar: null };
  elements.runSearch.disabled = false;
  elements.runCompare.disabled = false;
  routeLayer.clearLayers();
  explorationLayer.clearLayers();
  elements.comparisonBanner.hidden = true;
  elements.dijkstraLegend.hidden = true;
  elements.astarLegend.hidden = true;
  renderComparison();
}

function renderComparison() {
  const dijkstraResult = state.results.dijkstra;
  const astarResult = state.results.astar;
  $("#dijkstra-visited").textContent = dijkstraResult ? formatNumber(dijkstraResult.visitedCount) : "—";
  $("#astar-visited").textContent = astarResult ? formatNumber(astarResult.visitedCount) : "—";
  $("#dijkstra-time").textContent = dijkstraResult ? `${formatMetric(dijkstraResult.executionTimeMs, 3)} ms` : "—";
  $("#astar-time").textContent = astarResult ? `${formatMetric(astarResult.executionTimeMs, 3)} ms` : "—";
  $("#dijkstra-distance").textContent = dijkstraResult?.path.length ? `${formatNumber(dijkstraResult.totalDistance, 1)} m` : "—";
  $("#astar-distance").textContent = astarResult?.path.length ? `${formatNumber(astarResult.totalDistance, 1)} m` : "—";
  $("#dijkstra-cost").textContent = dijkstraResult?.path.length ? formatNumber(dijkstraResult.totalCost, 1) : "—";
  $("#astar-cost").textContent = astarResult?.path.length ? formatNumber(astarResult.totalCost, 1) : "—";
  const saved = dijkstraResult?.visitedCount && astarResult
    ? (1 - astarResult.visitedCount / dijkstraResult.visitedCount) * 100
    : null;
  $("#astar-saved").textContent = saved == null ? "—" : `${saved >= 0 ? "+" : ""}${formatNumber(saved, 1)}%`;
}

function updateRouteSummary(result, algorithmName) {
  elements.routeSummary.classList.remove("is-success", "is-error");
  if (!result.path.length) {
    elements.routeSummary.textContent = "受限於單行道無法到達：兩端物理連通，但有向路網中不存在可行路徑。";
    elements.routeSummary.classList.add("is-error");
    return;
  }
  const algorithm = algorithmName === "astar" ? "A*" : "Dijkstra";
  elements.routeSummary.textContent = `${algorithm} 找到 ${result.pathEdges.length} 段道路；加權成本 ${formatNumber(result.totalCost, 1)}，實際距離 ${formatNumber(result.totalDistance, 1)} m，探索 ${formatNumber(result.visitedCount)} 個路口。`;
  elements.routeSummary.classList.add("is-success");
}

function drawFinalPath(result) {
  if (!result.pathEdges.length) return;
  const coordinates = [];
  for (const edge of result.pathEdges) {
    const start = state.graph.getNode(edge.u);
    const first = edge.coords[0];
    const last = edge.coords[edge.coords.length - 1];
    const edgeCoordinates = map.distance(first, [start.lat, start.lng])
      <= map.distance(last, [start.lat, start.lng])
      ? edge.coords
      : [...edge.coords].reverse();
    coordinates.push(...(coordinates.length ? edgeCoordinates.slice(1) : edgeCoordinates));
  }
  L.polyline(coordinates, {
    color: "#27dfff",
    weight: 12,
    opacity: 0.32,
    className: "route-glow",
    lineCap: "round",
    lineJoin: "round",
  }).addTo(routeLayer);
  L.polyline(coordinates, {
    color: "#c8fbff",
    weight: 4,
    opacity: 1,
    lineCap: "round",
    lineJoin: "round",
  }).addTo(routeLayer);

  const distances = [0];
  for (let index = 1; index < coordinates.length; index += 1) {
    distances.push(distances[index - 1] + map.distance(coordinates[index - 1], coordinates[index]));
  }
  const totalDistance = distances[distances.length - 1];
  const vehicle = L.marker(coordinates[0], {
    icon: L.divIcon({
      className: "route-vehicle-icon",
      html: "<span></span>",
      iconSize: [16, 16],
      iconAnchor: [8, 8],
    }),
    interactive: false,
    keyboard: false,
  }).addTo(routeLayer);
  if (totalDistance <= 0) return;

  const startedAt = performance.now();
  const duration = Math.max(4500, Math.min(14000, totalDistance * 4));
  const animateVehicle = (now) => {
    const progress = Math.min(1, (now - startedAt) / duration);
    const traveled = totalDistance * progress;
    let segment = 1;
    while (segment < distances.length - 1 && distances[segment] < traveled) segment += 1;
    const segmentLength = distances[segment] - distances[segment - 1];
    const segmentProgress = segmentLength > 0
      ? (traveled - distances[segment - 1]) / segmentLength
      : 0;
    const from = coordinates[segment - 1];
    const to = coordinates[segment];
    vehicle.setLatLng([
      from[0] + (to[0] - from[0]) * segmentProgress,
      from[1] + (to[1] - from[1]) * segmentProgress,
    ]);

    if (progress < 1) {
      state.routeAnimationFrame = window.requestAnimationFrame(animateVehicle);
    } else {
      state.routeAnimationFrame = null;
    }
  };
  state.routeAnimationFrame = window.requestAnimationFrame(animateVehicle);
}

function drawExploredEdges(nodeIds, color, opacity) {
  for (const nodeId of nodeIds) {
    if (nodeId === state.end) continue;
    for (const edge of state.graph.getOutgoing(nodeId)) {
      if (edge.isClosed) continue;
      L.polyline(edge.coords, {
        color,
        weight: 2,
        opacity,
        dashArray: "3 4",
        interactive: false,
        lineCap: "round",
        lineJoin: "round",
      }).addTo(explorationLayer);
    }
  }
}

function drawExploredNodes(nodeIds, color, opacity) {
  for (const nodeId of nodeIds) {
    const node = state.graph.getNode(nodeId);
    if (!node) continue;
    L.circleMarker([node.lat, node.lng], {
      radius: 4,
      color,
      weight: 1.4,
      opacity,
      fillColor: color,
      fillOpacity: opacity,
      interactive: false,
    }).addTo(explorationLayer);
  }
}

function drawComparisonVisualization(dijkstraResult, astarResult) {
  const astarNodes = new Set(astarResult.visitedOrder);
  const dijkstraOnlyNodes = dijkstraResult.visitedOrder
    .filter((nodeId) => !astarNodes.has(nodeId));

  drawExploredEdges(dijkstraOnlyNodes, "#a855f7", 0.45);
  drawExploredNodes(dijkstraOnlyNodes, "#a855f7", 0.45);
  drawExploredEdges(astarResult.visitedOrder, "#06b6d4", 0.8);
  drawExploredNodes(astarResult.visitedOrder, "#06b6d4", 0.8);
  drawFinalPath(astarResult);

  const reduction = dijkstraResult.visitedCount
    ? (1 - astarResult.visitedCount / dijkstraResult.visitedCount) * 100
    : 0;
  const comparisonMessage = reduction >= 0
    ? `A* 減少了 ${formatNumber(reduction, 1)}% 的探索節點`
    : `A* 多探索了 ${formatNumber(Math.abs(reduction), 1)}% 的節點`;
  elements.comparisonBanner.textContent = `對比模式：${comparisonMessage}（Dijkstra: ${formatNumber(dijkstraResult.visitedCount)} 點 vs A*: ${formatNumber(astarResult.visitedCount)} 點）`;
  elements.comparisonBanner.hidden = false;
  elements.dijkstraLegend.hidden = false;
  elements.astarLegend.hidden = false;
}

function delay(milliseconds) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

async function animateResult(result, runId, shouldAnimate) {
  if (shouldAnimate) {
    const visited = new Set();
    const drawnEdges = new Set();
    const pause = Number(elements.animationSpeed.value);
    for (let index = 0; index < result.visitedOrder.length; index += 1) {
      const nodeId = result.visitedOrder[index];
      if (runId !== state.activeRun) return;
      const node = state.graph.getNode(nodeId);
      if (!node) continue;
      const progress = result.visitedOrder.length > 1
        ? index / (result.visitedOrder.length - 1)
        : 0;
      const red = Math.round(84 + (195 - 84) * progress).toString(16).padStart(2, "0");
      const green = Math.round(215 + (144 - 215) * progress).toString(16).padStart(2, "0");
      const blue = Math.round(232 + (255 - 232) * progress).toString(16).padStart(2, "0");
      const color = `#${red}${green}${blue}`;
      L.circleMarker([node.lat, node.lng], {
        radius: 3.5,
        color,
        weight: 1.2,
        opacity: 0.35 + progress * 0.55,
        fillColor: color,
        fillOpacity: 0.16 + progress * 0.5,
      }).addTo(explorationLayer);
      for (const edge of state.graph.getOutgoing(nodeId)) {
        if (visited.has(edge.v) && !drawnEdges.has(edge.id)) {
          L.polyline(edge.coords, {
            color,
            weight: 1.8,
            opacity: 0.18 + progress * 0.42,
            dashArray: "3 4",
            interactive: false,
          }).addTo(explorationLayer);
          drawnEdges.add(edge.id);
        }
      }
      visited.add(nodeId);
      if (pause > 0) await delay(pause);
    }
  }
  if (runId !== state.activeRun) return;
  drawFinalPath(result);
}

function updateEndpoint(mode, latitude, longitude) {
  const node = nearestNode(latitude, longitude);
  if (!node) return;
  state[mode] = node.id;
  refreshMarkers();
  map.panTo([node.lat, node.lng]);
  showMapMessage(`${mode === "start" ? "起點" : "目的地"}已吸附至路口 ${node.id}`);
  setMode(null);
  if (state.start && state.end) recalculateAfterChange();
}

function runSearch({ compare = false } = {}) {
  if (!state.start || !state.end) {
    elements.routeSummary.classList.remove("is-success");
    elements.routeSummary.textContent = "請先設定起點與目的地，再開始尋路。";
    elements.routeSummary.classList.add("is-error");
    return;
  }

  resetResults();
  const runId = state.activeRun;
  if (!state.unionFind.connected(state.start, state.end)) {
    elements.routeSummary.classList.remove("is-success");
    elements.routeSummary.textContent = "路網已斷裂（Union-Find 攔截）：起點與終點位於不同弱連通元件，未執行尋路。";
    elements.routeSummary.classList.add("is-error");
    return;
  }

  const chosenAlgorithm = elements.algorithm.value;
  let displayAlgorithm = chosenAlgorithm;
  if (compare) {
    state.results.dijkstra = dijkstra(state.graph, state.start, state.end);
    state.results.astar = aStar(state.graph, state.start, state.end);
  } else if (chosenAlgorithm === "astar") {
    state.results.astar = aStar(state.graph, state.start, state.end);
  } else {
    state.results.dijkstra = dijkstra(state.graph, state.start, state.end);
  }

  const result = state.results[displayAlgorithm];
  renderComparison();
  updateRouteSummary(result, displayAlgorithm);
  elements.runSearch.disabled = true;
  elements.runCompare.disabled = true;
  if (compare) {
    drawComparisonVisualization(state.results.dijkstra, state.results.astar);
    elements.runSearch.disabled = false;
    elements.runCompare.disabled = false;
    return;
  }
  animateResult(result, runId, elements.animationToggle.checked)
    .catch((error) => {
      console.error("搜尋動畫播放失敗：", error);
      if (runId === state.activeRun) {
        elements.routeSummary.textContent = `路徑已計算，但動畫播放失敗：${error.message}`;
        elements.routeSummary.classList.add("is-error");
      }
    })
    .finally(() => {
      if (runId === state.activeRun) {
        elements.runSearch.disabled = false;
        elements.runCompare.disabled = false;
      }
    });
}

function recalculateAfterChange() {
  resetResults();
  if (!state.start || !state.end) return;
  elements.routeSummary.classList.remove("is-error", "is-success");
  elements.routeSummary.textContent = "路況已更新，正在重新規劃路徑…";
  runSearch();
}

function prepareForNavigationAfterRoadChange() {
  resetResults();
  elements.routeSummary.classList.remove("is-error", "is-success");
  elements.routeSummary.textContent = "路況已更新，請按「開始導航」重新規劃路徑。";
}

function resetNetwork() {
  if (!state.graph) return;
  resetResults();
  setMode(null);
  for (const edge of state.graph.edges.values()) {
    edge.isClosed = false;
    edge.trafficMultiplier = 1;
  }
  refreshUnionFind();
  refreshStructureStats();
  refreshIslandVisualization();
  elements.routeSummary.classList.remove("is-error", "is-success");
  elements.routeSummary.textContent = "路網已重置：封路、塞車與對比圖層已清除，可重新開始導航。";
  showMapMessage("路網已重置：封路與塞車狀態已清除");
}

function validateData(data) {
  if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
    throw new TypeError("JSON 格式不符：需要 nodes 與 edges 陣列");
  }
}

function fitNetworkBounds() {
  const bounds = L.latLngBounds([]);
  for (const node of state.graph.nodes.values()) {
    bounds.extend([node.lat, node.lng]);
  }
  if (bounds.isValid()) map.fitBounds(bounds, { padding: [40, 40] });
}

async function loadNetwork() {
  try {
    const response = await fetch("data/map_data.json");
    if (!response.ok) throw new Error(`HTTP ${response.status}：找不到 data/map_data.json`);
    const data = await response.json();
    validateData(data);
    state.graph = new Graph(data.nodes, data.edges);
    if (state.graph.nodes.size === 0) throw new Error("地圖資料沒有任何節點");
    refreshUnionFind();
    drawRoads();
    refreshStructureStats();
    refreshIslandVisualization();
    elements.networkStatus.textContent = `${formatNumber(state.graph.nodes.size)} 個路口已載入`;
    elements.liveDot.classList.add("is-live");
    elements.mapMessage.hidden = true;
    $("#fit-map").addEventListener("click", fitNetworkBounds);
    map.on("click", (event) => {
      if (state.mode === "start" || state.mode === "end") {
        updateEndpoint(state.mode, event.latlng.lat, event.latlng.lng);
      }
    });
    map.invalidateSize();
    fitNetworkBounds();
  } catch (error) {
    showDataError(error);
  }
}

document.querySelectorAll("[data-mode]").forEach((button) => {
  button.addEventListener("click", () => setMode(button.dataset.mode));
});
elements.runSearch.addEventListener("click", () => runSearch());
elements.runCompare.addEventListener("click", () => runSearch({ compare: true }));
elements.islandToggle.addEventListener("change", () => {
  if (state.graph) refreshIslandVisualization();
});
elements.resetNetwork.addEventListener("click", resetNetwork);
elements.animationSpeed.addEventListener("input", () => {
  elements.speedOutput.value = `${elements.animationSpeed.value} ms`;
  elements.speedOutput.textContent = `${elements.animationSpeed.value} ms`;
});

loadNetwork();
