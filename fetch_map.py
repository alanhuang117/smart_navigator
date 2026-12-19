"""Fetch and export a cleaned driving network from OpenStreetMap.

Install dependencies with: pip install osmnx networkx requests
"""

import json
import math
from pathlib import Path

import networkx as nx
import osmnx as ox
import requests


CENTER = (25.1340, 121.7500)
DATA_DIRECTORY = Path(__file__).resolve().parent / "data"
OSM_XML_PATH = DATA_DIRECTORY / "keelung.osm"
OUTPUT_PATH = DATA_DIRECTORY / "map_data.json"
OSM_MAP_URL = "https://api.openstreetmap.org/api/0.6/map?bbox=121.740,25.127,121.753,25.137"
USER_AGENT = "SmartNavigatorStudentProject/1.0"
DRIVABLE_HIGHWAYS = frozenset(
    {
        "motorway",
        "trunk",
        "primary",
        "secondary",
        "tertiary",
        "residential",
        "unclassified",
        "living_street",
    }
)
DRIVABLE_HIGHWAYS_WITH_LINKS = DRIVABLE_HIGHWAYS | {
    f"{highway}_link" for highway in DRIVABLE_HIGHWAYS
}


def _round_coord(lat: float, lng: float) -> list[float]:
    return [round(lat, 5), round(lng, 5)]


def _road_name(value: object) -> str:
    if isinstance(value, list):
        value = next((item for item in value if isinstance(item, str)), None)
    return value if isinstance(value, str) and value else "未命名道路"


def _is_oneway(value: object) -> bool:
    if isinstance(value, str):
        return value.strip().lower() in {"yes", "true", "1", "-1"}
    return bool(value)


def _is_drivable_highway(value: object) -> bool:
    highway_values = [value] if isinstance(value, str) else value
    return isinstance(highway_values, (list, tuple, set)) and any(
        highway in DRIVABLE_HIGHWAYS_WITH_LINKS
        for highway in highway_values
        if isinstance(highway, str)
    )


def _keep_largest_drivable_scc(graph: nx.MultiDiGraph) -> nx.MultiDiGraph:
    for u, v, key, attributes in list(graph.edges(keys=True, data=True)):
        if not _is_drivable_highway(attributes.get("highway")):
            graph.remove_edge(u, v, key)

    graph.remove_nodes_from(list(nx.isolates(graph)))
    components = list(nx.strongly_connected_components(graph))
    if not components:
        raise ValueError("OSM XML 中找不到符合行車道路條件的強連通路網。")

    return graph.subgraph(max(components, key=len)).copy()


def main() -> None:
    DATA_DIRECTORY.mkdir(parents=True, exist_ok=True)
    print(f"正在從 OpenStreetMap 下載區域 XML：{OSM_MAP_URL}", flush=True)
    response = requests.get(
        OSM_MAP_URL,
        headers={"User-Agent": USER_AGENT},
        timeout=30,
    )
    response.raise_for_status()
    OSM_XML_PATH.write_bytes(response.content)
    print(f"OSM XML 已儲存：{OSM_XML_PATH}", flush=True)

    graph = ox.graph_from_xml(OSM_XML_PATH, simplify=True)
    graph = _keep_largest_drivable_scc(graph)

    nodes = []
    for node_id, attributes in sorted(graph.nodes(data=True), key=lambda item: str(item[0])):
        nodes.append(
            {
                "id": str(node_id),
                "lat": round(float(attributes["y"]), 5),
                "lng": round(float(attributes["x"]), 5),
            }
        )

    simple_graph = nx.DiGraph()
    simple_graph.add_nodes_from(graph.nodes(data=True))
    for u, v, parallel_edges in graph.edges(data=True):
        # MultiDiGraph yields parallel edges separately; keep the shortest so far.
        current = simple_graph.get_edge_data(u, v)
        edge_data = parallel_edges
        if current is None or float(edge_data.get("length", math.inf)) < float(
            current.get("length", math.inf)
        ):
            simple_graph.add_edge(u, v, **edge_data)

    edges = []
    for index, (u, v, attributes) in enumerate(
        sorted(simple_graph.edges(data=True), key=lambda item: (str(item[0]), str(item[1])))
    ):
        geometry = attributes.get("geometry")
        if geometry is not None:
            coords = [_round_coord(lat, lng) for lng, lat, *_ in geometry.coords]
        else:
            u_attributes = simple_graph.nodes[u]
            v_attributes = simple_graph.nodes[v]
            coords = [
                _round_coord(float(u_attributes["y"]), float(u_attributes["x"])),
                _round_coord(float(v_attributes["y"]), float(v_attributes["x"])),
            ]

        edges.append(
            {
                "id": f"e_{index}",
                "u": str(u),
                "v": str(v),
                "length": float(attributes.get("length", 0.0)),
                "name": _road_name(attributes.get("name")),
                "oneway": _is_oneway(attributes.get("oneway", False)),
                "coords": coords,
            }
        )

    data = {
        "meta": {
            "center": [CENTER[0], CENTER[1]],
            "node_count": len(nodes),
            "edge_count": len(edges),
        },
        "nodes": nodes,
        "edges": edges,
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_PATH.open("w", encoding="utf-8") as output_file:
        json.dump(data, output_file, ensure_ascii=False, indent=2)

    size_kb = OUTPUT_PATH.stat().st_size / 1024
    print(f"節點數：{len(nodes)}")
    print(f"邊數：{len(edges)}")
    print(f"檔案大小：{size_kb:.2f} KB")
    print(f"輸出檔案：{OUTPUT_PATH}")


if __name__ == "__main__":
    main()
