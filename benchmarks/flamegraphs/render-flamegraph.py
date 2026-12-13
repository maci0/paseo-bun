#!/usr/bin/env python3
"""
Callgrind & V8 CPU-Profile SVG Flamegraph Pipeline.

Zero-dependency Python 3.12 script that:
  1. Parses Valgrind Callgrind (`callgrind.out.*`) files, including compressed
     name tables (`ob=`, `fl=`, `fi=`, `fe=`, `fn=`, `cob=`, `cfl=`, `cfi=`, `cfn=`)
     and `calls=` inclusive/exclusive Ir costs, reconstructing folded call stacks.
  2. Parses Node/V8 `--cpu-prof` (`.cpuprofile`) JSON files (`nodes`, `samples`,
     `timeDeltas`) into folded stacks with exact JS/TS function + file:line frames.
  3. Renders clean, interactive standalone SVG flamegraphs (warm flame palette,
     hover tooltips with counts & %, click-to-zoom, search highlight).
  4. Prints Top-15 self and inclusive hotspots.

Usage:
  ./render-flamegraph.py <input> -o <output.svg> [--title "..."] [--format auto|callgrind|cpuprofile]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from xml.sax.saxutils import escape as xml_escape


# ---------------------------------------------------------------------------
# Data structures
# ---------------------------------------------------------------------------

@dataclass
class ProfileData:
    title: str
    unit: str  # e.g. "Ir" or "µs"
    total_weight: float
    folded: Dict[Tuple[str, ...], float]
    self_costs: Dict[str, float]
    incl_costs: Dict[str, float]
    meta: Dict[str, str] = field(default_factory=dict)


# ---------------------------------------------------------------------------
# Callgrind parser
# ---------------------------------------------------------------------------

_NAME_REF_RE = re.compile(r"^\((\d+)\)(?:\s+(.*))?$")


def _resolve_name(raw: str, table: Dict[int, str]) -> str:
    raw = raw.strip()
    m = _NAME_REF_RE.match(raw)
    if m:
        idx = int(m.group(1))
        name = m.group(2)
        if name is not None and name != "":
            table[idx] = name
            return name
        return table.get(idx, f"({idx})")
    return raw


def _shorten_path(path: str) -> str:
    if not path or path == "???":
        return ""
    p = path.replace("file://", "")
    # Keep repo-relative or last 2 segments
    for marker in ("/paseo/packages/", "/benchmarks/", "/node_modules/"):
        pos = p.find(marker)
        if pos != -1:
            return p[pos + 1 :]
    parts = [seg for seg in p.split("/") if seg]
    if len(parts) >= 2:
        return f"{parts[-2]}/{parts[-1]}"
    return parts[-1] if parts else p


def _format_callgrind_frame(fn: str, fl: str, ob: str) -> str:
    # Strip Callgrind's cycle/clone suffixes lightly only if huge; keep readable
    label = fn if fn else "???"
    # Collapse overly long C++ template argument lists for readability
    if len(label) > 96 and "<" in label:
        out: List[str] = []
        depth = 0
        for ch in label:
            if ch == "<":
                if depth == 0:
                    out.append("<...>")
                depth += 1
            elif ch == ">":
                if depth > 0:
                    depth -= 1
            elif depth == 0:
                out.append(ch)
        short = "".join(out)
        if short:
            label = short
    if len(label) > 110:
        label = label[:107] + "..."

    ob_short = os.path.basename(ob) if ob and ob != "???" else ""
    fl_short = _shorten_path(fl)
    if fl_short and fl_short not in label:
        return f"{label} ({fl_short})"
    if ob_short and ob_short not in label:
        return f"{label} [{ob_short}]"
    return label


def parse_callgrind(filepath: Path, event_name: str = "Ir") -> ProfileData:
    ob_table: Dict[int, str] = {}
    fl_table: Dict[int, str] = {}
    fn_table: Dict[int, str] = {}

    events: List[str] = ["Ir"]
    event_idx = 0
    cmd = ""
    summary_val: Optional[int] = None

    cur_ob = ""
    cur_fl = ""
    cur_fn = ""
    cur_node = ""

    target_ob = ""
    target_fl = ""
    target_fn = ""
    pending_call = False

    self_costs: Dict[str, int] = defaultdict(int)
    edges: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))

    # Position specifiers (line, instr, etc.) determine how many columns precede costs
    num_positions = 1

    with filepath.open("r", encoding="utf-8", errors="replace") as f:
        for raw_line in f:
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue

            if line.startswith("events:"):
                events = line.split(":", 1)[1].strip().split()
                if event_name in events:
                    event_idx = events.index(event_name)
                else:
                    event_idx = 0
                    event_name = events[0] if events else "Ir"
                continue
            if line.startswith("positions:"):
                pos_spec = line.split(":", 1)[1].strip().split()
                num_positions = max(1, len(pos_spec))
                continue
            if line.startswith("cmd:"):
                cmd = line.split(":", 1)[1].strip()
                continue
            if line.startswith("summary:") or line.startswith("totals:"):
                parts = line.split(":", 1)[1].strip().split()
                if len(parts) > event_idx:
                    try:
                        summary_val = int(parts[event_idx])
                    except ValueError:
                        pass
                continue
            if line.startswith(("version:", "creator:", "pid:", "part:", "desc:", "event:", "jfi=", "jfn=", "jump=", "jcnd=")):
                continue

            # Specifiers
            if line.startswith("ob="):
                cur_ob = _resolve_name(line[3:], ob_table)
                continue
            if line.startswith("fl="):
                cur_fl = _resolve_name(line[3:], fl_table)
                continue
            if line.startswith("fi=") or line.startswith("fe="):
                cur_fl = _resolve_name(line[3:], fl_table)
                continue
            if line.startswith("fn="):
                cur_fn = _resolve_name(line[3:], fn_table)
                cur_node = _format_callgrind_frame(cur_fn, cur_fl, cur_ob)
                pending_call = False
                continue
            if line.startswith("cob="):
                target_ob = _resolve_name(line[4:], ob_table)
                continue
            if line.startswith("cfl=") or line.startswith("cfi="):
                target_fl = _resolve_name(line[4:], fl_table)
                continue
            if line.startswith("cfn="):
                target_fn = _resolve_name(line[4:], fn_table)
                continue
            if line.startswith("calls="):
                pending_call = True
                continue

            # Cost line: starts with position token(s) (digits, *, +, -) followed by event counts
            c0 = line[0]
            if c0.isdigit() or c0 in "*+-":
                parts = line.split()
                cost_col = num_positions + event_idx
                if len(parts) > cost_col:
                    try:
                        cost = int(parts[cost_col])
                    except ValueError:
                        pending_call = False
                        continue
                    if pending_call:
                        callee_fl = target_fl or cur_fl
                        callee_ob = target_ob or cur_ob
                        callee_node = _format_callgrind_frame(target_fn, callee_fl, callee_ob)
                        if cur_node and callee_node and cost > 0:
                            edges[cur_node][callee_node] += cost
                        pending_call = False
                        target_fl = ""
                        target_ob = ""
                        target_fn = ""
                    else:
                        if cur_node and cost > 0:
                            self_costs[cur_node] += cost
                else:
                    pending_call = False

    # Compute total Ir and incoming/outgoing weights
    total_ir = sum(self_costs.values())
    if total_ir == 0:
        return ProfileData(
            title=filepath.name,
            unit=event_name,
            total_weight=0.0,
            folded={},
            self_costs={},
            incl_costs={},
            meta={"cmd": cmd},
        )

    all_nodes = set(self_costs.keys()) | set(edges.keys())
    out_sum: Dict[str, int] = defaultdict(int)
    in_sum: Dict[str, int] = defaultdict(int)
    for u, nbrs in edges.items():
        for v, w in nbrs.items():
            all_nodes.add(v)
            if u != v:
                out_sum[u] += w
                in_sum[v] += w

    # Inclusive cost per node (capped at total_ir to avoid cycle inflation)
    incl_costs: Dict[str, float] = {}
    for n in all_nodes:
        incl_costs[n] = float(min(total_ir, self_costs.get(n, 0) + out_sum.get(n, 0)))

    # Identify roots: nodes whose inclusive cost exceeds incoming edge weight
    root_weights: Dict[str, float] = {}
    for n in all_nodes:
        excess = (self_costs.get(n, 0) + out_sum.get(n, 0)) - in_sum.get(n, 0)
        if excess > 0:
            root_weights[n] = float(excess)

    # Sort outgoing edges per node descending for deterministic traversal
    sorted_edges: Dict[str, List[Tuple[str, int]]] = {
        u: sorted(((v, w) for v, w in nbrs.items() if v != u and w > 0), key=lambda kv: -kv[1])
        for u, nbrs in edges.items()
    }

    folded: Dict[Tuple[str, ...], float] = defaultdict(float)
    visited_ever: set[str] = set()
    min_branch = max(1.0, total_ir * 2e-5)
    max_depth = 48

    def walk(node: str, budget: float, path: List[str], active: set[str]) -> None:
        visited_ever.add(node)
        if budget <= 0:
            return
        if len(path) >= max_depth:
            folded[tuple(path)] += budget
            return

        s_cost = self_costs.get(node, 0)
        valid_children: List[Tuple[str, int]] = []
        valid_out = 0
        for child, w in sorted_edges.get(node, ()):
            if child not in active:
                valid_children.append((child, w))
                valid_out += w

        denom = s_cost + valid_out
        if denom <= 0:
            folded[tuple(path)] += budget
            return

        self_share = budget * (s_cost / denom)
        remainder = 0.0
        child_calls: List[Tuple[str, float]] = []
        for child, w in valid_children:
            cb = budget * (w / denom)
            if cb < min_branch:
                remainder += cb
            else:
                child_calls.append((child, cb))

        emit_here = self_share + remainder
        if emit_here > 0:
            folded[tuple(path)] += emit_here

        for child, cb in child_calls:
            active.add(child)
            path.append(child)
            walk(child, cb, path, active)
            path.pop()
            active.remove(child)

    # Scale root weights so their sum matches total_ir if slight drift exists
    root_total = sum(root_weights.values())
    if root_total > 0:
        scale = total_ir / root_total
        for root, rw in sorted(root_weights.items(), key=lambda kv: -kv[1]):
            walk(root, rw * scale, [root], {root})

    # Any nodes with self_cost that were inside disconnected cycles
    unreached = [(n, c) for n, c in self_costs.items() if n not in visited_ever and c > 0]
    for n, c in sorted(unreached, key=lambda kv: -kv[1]):
        folded[(n,)] += float(c)

    # Re-normalize folded total to exact total_ir
    folded_sum = sum(folded.values())
    if folded_sum > 0 and abs(folded_sum - total_ir) / total_ir > 1e-6:
        fix = total_ir / folded_sum
        folded = {k: v * fix for k, v in folded.items()}

    return ProfileData(
        title=f"Callgrind ({event_name}): {filepath.name}",
        unit=event_name,
        total_weight=float(total_ir),
        folded=dict(folded),
        self_costs={k: float(v) for k, v in self_costs.items()},
        incl_costs=incl_costs,
        meta={
            "cmd": cmd,
            "summary_ir": str(summary_val if summary_val is not None else total_ir),
            "functions": str(len(all_nodes)),
        },
    )


# ---------------------------------------------------------------------------
# V8 .cpuprofile parser
# ---------------------------------------------------------------------------

def _format_v8_frame(cf: Dict[str, object]) -> str:
    fn = str(cf.get("functionName") or "").strip() or "(anonymous)"
    url = str(cf.get("url") or "").strip()
    line_num = cf.get("lineNumber")
    if isinstance(line_num, int) and line_num >= 0:
        line_str = f":{line_num + 1}"
    else:
        line_str = ""
    if url:
        short_url = _shorten_path(url)
        return f"{fn} ({short_url}{line_str})"
    return fn


def parse_cpuprofile(filepath: Path, include_idle: bool = False) -> ProfileData:
    with filepath.open("r", encoding="utf-8") as f:
        data = json.load(f)

    nodes_list = data.get("nodes", [])
    nodes: Dict[int, Dict[str, object]] = {}
    parent_map: Dict[int, int] = {}

    for node in nodes_list:
        nid = int(node["id"])
        nodes[nid] = node
        for cid in node.get("children", []) or []:
            parent_map[int(cid)] = nid

    labels: Dict[int, str] = {}
    for nid, node in nodes.items():
        cf = node.get("callFrame") or {}
        labels[nid] = _format_v8_frame(cf)

    samples = data.get("samples") or []
    time_deltas = data.get("timeDeltas") or []

    node_weights: Dict[int, float] = defaultdict(float)
    unit = "µs"

    if samples and len(time_deltas) == len(samples):
        for nid, dt in zip(samples, time_deltas):
            w = float(dt) if dt and dt > 0 else 0.0
            if w > 0:
                node_weights[int(nid)] += w
    elif samples:
        unit = "samples"
        for nid in samples:
            node_weights[int(nid)] += 1.0
    else:
        unit = "hits"
        for nid, node in nodes.items():
            hc = int(node.get("hitCount") or 0)
            if hc > 0:
                node_weights[nid] += float(hc)

    folded: Dict[Tuple[str, ...], float] = defaultdict(float)
    self_costs: Dict[str, float] = defaultdict(float)
    incl_costs: Dict[str, float] = defaultdict(float)
    total_weight = 0.0

    for nid, weight in node_weights.items():
        if weight <= 0 or nid not in nodes:
            continue
        # Walk up to root
        stack: List[str] = []
        cur: Optional[int] = nid
        seen: set[int] = set()
        while cur is not None and cur not in seen:
            seen.add(cur)
            lbl = labels.get(cur, f"node#{cur}")
            if lbl != "(root)":
                stack.append(lbl)
            cur = parent_map.get(cur)
        stack.reverse()
        if not stack:
            continue
        if not include_idle and stack[-1] == "(idle)":
            continue

        key = tuple(stack)
        folded[key] += weight
        total_weight += weight
        self_costs[stack[-1]] += weight
        # Inclusive cost: count each unique frame in the stack once per sample
        for frame in set(stack):
            incl_costs[frame] += weight

    duration_ms = 0.0
    if "startTime" in data and "endTime" in data:
        duration_ms = (float(data["endTime"]) - float(data["startTime"])) / 1000.0

    return ProfileData(
        title=f"V8 CPU Profile ({unit}): {filepath.name}",
        unit=unit,
        total_weight=total_weight,
        folded=dict(folded),
        self_costs=dict(self_costs),
        incl_costs=dict(incl_costs),
        meta={
            "samples": str(len(samples)),
            "nodes": str(len(nodes)),
            "wall_ms": f"{duration_ms:.1f}",
        },
    )


# ---------------------------------------------------------------------------
# SVG Flamegraph Renderer
# ---------------------------------------------------------------------------

def _flame_color(name: str) -> str:
    """Warm flame palette with deterministic shade per frame name."""
    digest = hashlib.md5(name.encode("utf-8", errors="ignore")).digest()
    v1 = digest[0] / 255.0
    v2 = digest[1] / 255.0
    v3 = digest[2] / 255.0

    # Distinguish GC / runtime subtly within warm flame spectrum
    if "(garbage collector)" in name or "GC" in name or "Scavenge" in name:
        r = int(225 + 25 * v1)
        g = int(175 + 45 * v2)
        b = int(55 + 35 * v3)
        return f"rgb({r},{g},{b})"
    if "[libc" in name or "[ld-" in name or "v8::internal::" in name:
        r = int(215 + 35 * v1)
        g = int(85 + 95 * v2)
        b = int(45 + 35 * v3)
        return f"rgb({r},{g},{b})"
    # Classic warm flame (red -> orange -> amber)
    r = int(205 + 50 * v1)
    g = int(50 + 180 * v2)
    b = int(15 + 45 * v3)
    return f"rgb({r},{g},{b})"


def _format_num(val: float, unit: str) -> str:
    if unit == "µs":
        if val >= 1_000_000:
            return f"{val / 1_000_000:.2f} s ({val:,.0f} µs)"
        if val >= 1_000:
            return f"{val / 1_000:.2f} ms ({val:,.0f} µs)"
        return f"{val:,.0f} µs"
    if val >= 1_000_000_000:
        return f"{val / 1_000_000_000:.2f}B {unit} ({val:,.0f})"
    if val >= 1_000_000:
        return f"{val / 1_000_000:.2f}M {unit} ({val:,.0f})"
    if val >= 1_000:
        return f"{val / 1_000:.1f}K {unit} ({val:,.0f})"
    return f"{val:,.0f} {unit}"


def render_svg(
    profile: ProfileData,
    output_path: Path,
    title: Optional[str] = None,
    width: int = 1280,
    frame_height: int = 18,
    min_width_px: float = 0.5,
) -> None:
    title_text = title or profile.title
    total = profile.total_weight
    if total <= 0:
        raise ValueError("Profile has zero total weight; cannot render flamegraph.")

    # Build merged horizontal spans per level
    # Sort stacks lexicographically so adjacent identical prefixes merge cleanly
    sorted_stacks = sorted(profile.folded.items(), key=lambda kv: kv[0])

    # Each span: (level, x_start, x_end, name)
    spans: List[Tuple[int, float, float, str]] = []
    # Active open frames by level: level -> (x_start, name)
    open_frames: Dict[int, Tuple[float, str]] = {}
    max_level = 0
    cursor = 0.0

    # Root bar at level 0
    for stack, weight in sorted_stacks:
        if weight <= 0:
            continue
        depth = len(stack)
        if depth > max_level:
            max_level = depth

        # Find longest common prefix with currently open frames
        common = 0
        while common < depth and (common + 1) in open_frames and open_frames[common + 1][1] == stack[common]:
            common += 1

        # Close diverged levels from top down
        for lvl in sorted([l for l in open_frames.keys() if l > common], reverse=True):
            start_x, fname = open_frames.pop(lvl)
            spans.append((lvl, start_x, cursor, fname))

        # Open new levels
        for lvl in range(common + 1, depth + 1):
            open_frames[lvl] = (cursor, stack[lvl - 1])

        cursor += weight

    # Close remaining open frames
    for lvl in sorted(open_frames.keys(), reverse=True):
        start_x, fname = open_frames.pop(lvl)
        spans.append((lvl, start_x, cursor, fname))

    # Add root "all" span at level 0
    spans.append((0, 0.0, cursor, "all"))

    margin_x = 12
    header_h = 66
    footer_h = 34
    chart_w = width - 2 * margin_x
    chart_h = (max_level + 1) * frame_height
    height = header_h + chart_h + footer_h

    subtitle_parts = [f"Total: {_format_num(total, profile.unit)}"]
    for k, v in profile.meta.items():
        if v and k != "cmd":
            subtitle_parts.append(f"{k}={v}")
    subtitle_text = "  |  ".join(subtitle_parts)

    svg_lines: List[str] = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">',
        f'<svg version="1.1" width="{width}" height="{height}" viewBox="0 0 {width} {height}" '
        f'xmlns="http://www.w3.org/2000/svg" onload="init(evt)">',
        "<defs>",
        '  <linearGradient id="bg" y1="0" y2="1" x1="0" x2="0">',
        '    <stop stop-color="#fdf8f3" offset="5%"/>',
        '    <stop stop-color="#f7efe6" offset="95%"/>',
        "  </linearGradient>",
        "</defs>",
        "<style type=\"text/css\">",
        "  text { font-family: 'Inter', 'DejaVu Sans', 'Liberation Sans', sans-serif; fill: #1f1a17; }",
        "  .title { font-size: 17px; font-weight: 700; }",
        "  .subtitle { font-size: 11.5px; fill: #5e5045; }",
        "  .ctrl { font-size: 12px; fill: #3b2f27; cursor: pointer; user-select: none; }",
        "  .ctrl:hover { fill: #b83200; text-decoration: underline; }",
        "  .frame rect { stroke: rgba(255,255,255,0.55); stroke-width: 0.6; rx: 2; ry: 2; }",
        "  .frame:hover rect { stroke: #1f1a17; stroke-width: 1.1; filter: brightness(1.04); }",
        "  .frame text { font-size: 11px; fill: #1c1510; pointer-events: none; }",
        "  .status { font-size: 12px; font-family: 'JetBrains Mono', 'DejaVu Sans Mono', monospace; fill: #2b211b; }",
        "  .matched rect { fill: #8b5cf6 !important; }",
        "  .faded { opacity: 0.35; }",
        "</style>",
        f'<rect x="0" y="0" width="{width}" height="{height}" fill="url(#bg)"/>',
        f'<text class="title" x="{width / 2:.1f}" y="26" text-anchor="middle">{xml_escape(title_text)}</text>',
        f'<text class="subtitle" x="{width / 2:.1f}" y="45" text-anchor="middle">{xml_escape(subtitle_text)}</text>',
        f'<text id="unzoom" class="ctrl" x="{margin_x}" y="26" onclick="resetZoom()" style="opacity:0.35">Reset Zoom</text>',
        f'<text id="searchbtn" class="ctrl" x="{width - margin_x}" y="26" text-anchor="end" onclick="promptSearch()">Search (Ctrl+F)</text>',
        f'<text id="matched" class="subtitle" x="{width - margin_x}" y="{height - 12}" text-anchor="end"></text>',
        f'<text id="details" class="status" x="{margin_x}" y="{height - 12}">Hover a frame for details; click to zoom.</text>',
        '<g id="frames">',
    ]

    # Sort spans by level ascending, then x_start ascending
    spans.sort(key=lambda s: (s[0], s[1]))
    scale_x = chart_w / cursor
    rendered_count = 0

    for lvl, x0, x1, fname in spans:
        w_val = x1 - x0
        px_w = w_val * scale_x
        if px_w < min_width_px and lvl > 0:
            continue
        px_x = margin_x + x0 * scale_x
        px_y = header_h + (max_level - lvl) * frame_height
        pct = (w_val / cursor) * 100.0
        color = "#e8d5c4" if lvl == 0 else _flame_color(fname)
        tip = f"{fname} ({_format_num(w_val, profile.unit)}, {pct:.2f}%)"

        # Truncate visible label to fit rect width (~6.6px per char)
        max_chars = int((px_w - 6) / 6.6)
        if max_chars >= 3:
            vis = fname if len(fname) <= max_chars else fname[: max_chars - 2] + ".."
        else:
            vis = ""

        esc_name = xml_escape(fname, {'"': "&quot;"})
        esc_tip = xml_escape(tip)
        esc_vis = xml_escape(vis)

        svg_lines.append(
            f'<g class="frame" data-name="{esc_name}" data-x="{x0:.4f}" data-w="{w_val:.4f}" data-lvl="{lvl}" '
            f'onmouseover="showInfo(this)" onmouseout="clearInfo()" onclick="zoomFrame(this)">'
            f"<title>{esc_tip}</title>"
            f'<rect x="{px_x:.2f}" y="{px_y:.2f}" width="{px_w:.2f}" height="{frame_height - 1}" fill="{color}"/>'
            f'<text x="{px_x + 3:.2f}" y="{px_y + frame_height - 5:.2f}">{esc_vis}</text>'
            "</g>"
        )
        rendered_count += 1

    svg_lines.append("</g>")

    # Interactive click-to-zoom + search JS
    js = f"""
<script type="text/ecmascript"><![CDATA[
  var TOTAL = {cursor:.6f};
  var MARGIN_X = {margin_x};
  var CHART_W = {chart_w};
  var UNIT = {json.dumps(profile.unit)};
  var frames = [];
  var detailsEl, matchedEl, unzoomEl;
  var currentZoom = null;

  function init(evt) {{
    detailsEl = document.getElementById("details");
    matchedEl = document.getElementById("matched");
    unzoomEl = document.getElementById("unzoom");
    var gs = document.getElementById("frames").getElementsByTagName("g");
    for (var i = 0; i < gs.length; i++) {{
      var g = gs[i];
      frames.push({{
        el: g,
        rect: g.getElementsByTagName("rect")[0],
        text: g.getElementsByTagName("text")[0],
        name: g.getAttribute("data-name"),
        x: parseFloat(g.getAttribute("data-x")),
        w: parseFloat(g.getAttribute("data-w")),
        lvl: parseInt(g.getAttribute("data-lvl"), 10),
        title: g.getElementsByTagName("title")[0].textContent
      }});
    }}
    window.addEventListener("keydown", function(e) {{
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {{
        e.preventDefault();
        promptSearch();
      }} else if (e.key === "Escape") {{
        clearSearch();
      }}
    }});
  }}

  function showInfo(g) {{
    var t = g.getElementsByTagName("title")[0];
    if (detailsEl && t) detailsEl.textContent = "Function: " + t.textContent;
  }}

  function clearInfo() {{
    if (detailsEl) detailsEl.textContent = "Hover a frame for details; click to zoom.";
  }}

  function fitText(textEl, name, pxW) {{
    var maxChars = Math.floor((pxW - 6) / 6.6);
    if (maxChars < 3) {{
      textEl.textContent = "";
    }} else if (name.length <= maxChars) {{
      textEl.textContent = name;
    }} else {{
      textEl.textContent = name.slice(0, maxChars - 2) + "..";
    }}
  }}

  function zoomFrame(g) {{
    var zx = parseFloat(g.getAttribute("data-x"));
    var zw = parseFloat(g.getAttribute("data-w"));
    var zlvl = parseInt(g.getAttribute("data-lvl"), 10);
    if (zlvl === 0) {{
      resetZoom();
      return;
    }}
    currentZoom = {{ x: zx, w: zw, lvl: zlvl }};
    unzoomEl.style.opacity = "1.0";
    var scale = CHART_W / zw;
    for (var i = 0; i < frames.length; i++) {{
      var f = frames[i];
      if (f.lvl < zlvl) {{
        // Ancestor or sibling below zoom level
        if (f.x <= zx + 1e-6 && f.x + f.w >= zx + zw - 1e-6) {{
          f.el.style.display = "";
          f.el.classList.add("faded");
          f.rect.setAttribute("x", MARGIN_X.toFixed(2));
          f.rect.setAttribute("width", CHART_W.toFixed(2));
          f.text.setAttribute("x", (MARGIN_X + 3).toFixed(2));
          fitText(f.text, f.name, CHART_W);
        }} else {{
          f.el.style.display = "none";
        }}
      }} else {{
        f.el.classList.remove("faded");
        if (f.x + f.w <= zx + 1e-6 || f.x >= zx + zw - 1e-6) {{
          f.el.style.display = "none";
        }} else {{
          f.el.style.display = "";
          var nx = MARGIN_X + Math.max(0, f.x - zx) * scale;
          var nw = Math.min(zw, f.x + f.w - zx) * scale - Math.max(0, f.x - zx) * scale;
          f.rect.setAttribute("x", nx.toFixed(2));
          f.rect.setAttribute("width", Math.max(0.5, nw).toFixed(2));
          f.text.setAttribute("x", (nx + 3).toFixed(2));
          fitText(f.text, f.name, nw);
        }}
      }}
    }}
  }}

  function resetZoom() {{
    currentZoom = null;
    unzoomEl.style.opacity = "0.35";
    var scale = CHART_W / TOTAL;
    for (var i = 0; i < frames.length; i++) {{
      var f = frames[i];
      f.el.style.display = "";
      f.el.classList.remove("faded");
      var nx = MARGIN_X + f.x * scale;
      var nw = f.w * scale;
      f.rect.setAttribute("x", nx.toFixed(2));
      f.rect.setAttribute("width", nw.toFixed(2));
      f.text.setAttribute("x", (nx + 3).toFixed(2));
      fitText(f.text, f.name, nw);
    }}
  }}

  function clearSearch() {{
    for (var i = 0; i < frames.length; i++) {{
      frames[i].el.classList.remove("matched");
    }}
    if (matchedEl) matchedEl.textContent = "";
  }}

  function promptSearch() {{
    var term = window.prompt("Highlight frames matching regex (empty to clear):", "");
    if (term === null) return;
    clearSearch();
    if (!term) return;
    var re;
    try {{ re = new RegExp(term, "i"); }} catch (e) {{ alert("Invalid regex: " + e); return; }}
    var intervals = [];
    for (var i = 0; i < frames.length; i++) {{
      var f = frames[i];
      if (f.lvl > 0 && re.test(f.name)) {{
        f.el.classList.add("matched");
        intervals.push([f.x, f.x + f.w]);
      }}
    }}
    intervals.sort(function(a, b) {{ return a[0] - b[0]; }});
    var merged = 0;
    var curStart = -1, curEnd = -1;
    for (var j = 0; j < intervals.length; j++) {{
      var s = intervals[j][0], e = intervals[j][1];
      if (s > curEnd) {{
        if (curEnd > curStart) merged += (curEnd - curStart);
        curStart = s; curEnd = e;
      }} else if (e > curEnd) {{
        curEnd = e;
      }}
    }}
    if (curEnd > curStart) merged += (curEnd - curStart);
    var pct = (merged / TOTAL) * 100.0;
    if (matchedEl) matchedEl.textContent = "Matched: " + pct.toFixed(2) + "% (" + term + ")";
  }}
]]></script>
"""
    svg_lines.append(js)
    svg_lines.append("</svg>\n")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text("\n".join(svg_lines), encoding="utf-8")


# ---------------------------------------------------------------------------
# Hotspot summary printing
# ---------------------------------------------------------------------------

def print_hotspots(profile: ProfileData, top_n: int = 15) -> None:
    total = profile.total_weight
    print(f"\n=== {profile.title} ===")
    print(f"Total {profile.unit}: {total:,.0f}")
    if profile.meta:
        meta_str = ", ".join(f"{k}={v}" for k, v in profile.meta.items() if v)
        print(f"Meta: {meta_str}")

    print(f"\nTop {top_n} SELF hotspots:")
    print(f"  {'%':>6}  {'Self ' + profile.unit:>15}  Function")
    print(f"  {'-'*6}  {'-'*15}  {'-'*50}")
    for fn, val in sorted(profile.self_costs.items(), key=lambda kv: -kv[1])[:top_n]:
        pct = (val / total * 100.0) if total > 0 else 0.0
        print(f"  {pct:5.2f}%  {val:15,.0f}  {fn}")

    print(f"\nTop {top_n} INCLUSIVE hotspots:")
    print(f"  {'%':>6}  {'Incl ' + profile.unit:>15}  Function")
    print(f"  {'-'*6}  {'-'*15}  {'-'*50}")
    for fn, val in sorted(profile.incl_costs.items(), key=lambda kv: -kv[1])[:top_n]:
        pct = (val / total * 100.0) if total > 0 else 0.0
        print(f"  {pct:5.2f}%  {val:15,.0f}  {fn}")


def detect_format(filepath: Path) -> str:
    name = filepath.name.lower()
    if name.endswith(".cpuprofile") or name.endswith(".json"):
        return "cpuprofile"
    if "callgrind" in name:
        return "callgrind"
    with filepath.open("r", encoding="utf-8", errors="replace") as f:
        head = f.read(256).lstrip()
    if head.startswith("{"):
        return "cpuprofile"
    return "callgrind"


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Render Callgrind or V8 .cpuprofile SVG flamegraphs.")
    parser.add_argument("input", type=Path, help="Path to callgrind.out.* or *.cpuprofile file")
    parser.add_argument("-o", "--output", type=Path, required=True, help="Output SVG path")
    parser.add_argument("--title", type=str, default=None, help="Custom flamegraph title")
    parser.add_argument("--format", choices=["auto", "callgrind", "cpuprofile"], default="auto")
    parser.add_argument("--event", type=str, default="Ir", help="Callgrind event column (default: Ir)")
    parser.add_argument("--width", type=int, default=1280, help="SVG width in pixels (default: 1280)")
    parser.add_argument("--top", type=int, default=15, help="Number of hotspots to print (default: 15)")
    parser.add_argument("--include-idle", action="store_true", help="Include (idle) samples in cpuprofile")
    parser.add_argument("--folded-out", type=Path, default=None, help="Optional path to save folded stacks")
    args = parser.parse_args(argv)

    fmt = detect_format(args.input) if args.format == "auto" else args.format
    if fmt == "callgrind":
        profile = parse_callgrind(args.input, event_name=args.event)
    else:
        profile = parse_cpuprofile(args.input, include_idle=args.include_idle)

    if args.title:
        profile.title = args.title

    if args.folded_out:
        args.folded_out.parent.mkdir(parents=True, exist_ok=True)
        with args.folded_out.open("w", encoding="utf-8") as f:
            for stack, weight in sorted(profile.folded.items(), key=lambda kv: -kv[1]):
                f.write(f"{';'.join(stack)} {weight:.2f}\n")

    render_svg(profile, args.output, title=args.title, width=args.width)
    print_hotspots(profile, top_n=args.top)
    print(f"\nWrote SVG flamegraph: {args.output} ({args.output.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
