/**
 * Dependency graph (B9): the object chosen in any view at the center, what uses it on the
 * left and what it uses on the right, one column per level. A click on a box puts it at the
 * center and opens it in the inspector; a group opens with a click.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DependencyGraph, DepNode } from '../../core/model/dependencies';
import { formatInt } from '../../ui/format';
import { idf } from '../../worker/client';

interface Props {
  selectedId: number | null;
  onSelect: (id: number) => void;
}

const BOX_W = 200;
const BOX_H = 44;
const COLUMN = 250;
const ROW = 54;
const PAD = 16;
const DEPTHS = [1, 2, 3];
const ZOOMS = [0.4, 0.55, 0.7, 0.85, 1];

/** Color of each IDD group, by family: geometry blue, constructions brown, schedules purple… */
const FAMILIES: [RegExp, string][] = [
  [/^(Thermal Zones and Surfaces|Advanced Construction|Detailed Ground|Room Air)/, '#3b7dc4'],
  [/^Surface Construction Elements/, '#b8692f'],
  [/^Schedules/, '#8e5cc8'],
  [/^(Internal Gains|Exterior Equipment)/, '#cf4a43'],
  [/^(Zone Airflow|AirflowNetwork)/, '#16958b'],
  [/^Daylighting/, '#c99a00'],
  [/^(Simulation Parameters|Location and Climate|Compliance)/, '#4c9640'],
  [/^Output Reporting/, '#7c8691'],
  [/^(Performance Curves|Performance Tables|Fluid Properties)/, '#8a8f2a'],
  [/^(Energy Management|Python Plugin|External Interface)/, '#50618a'],
];
const HVAC = '#c2477e';
const OTHER = '#6b7785';

function groupColor(group?: string): string {
  if (!group) return OTHER;
  for (const [pattern, color] of FAMILIES) if (pattern.test(group)) return color;
  return HVAC;
}

interface Placed {
  node: DepNode;
  x: number;
  y: number;
}

/** Columns by level, each centered on the tallest one. */
function place(graph: DependencyGraph) {
  const levels = new Map<number, DepNode[]>();
  for (const n of graph.nodes) levels.set(n.level, [...(levels.get(n.level) ?? []), n]);
  const keys = [...levels.keys()].sort((a, b) => a - b);
  const min = keys[0] ?? 0;
  const rows = Math.max(...[...levels.values()].map((l) => l.length), 1);
  const placed = new Map<string, Placed>();
  for (const [level, list] of levels) {
    const top = PAD + ((rows - list.length) * ROW) / 2;
    list.forEach((node, i) => {
      placed.set(node.key, { node, x: PAD + (level - min) * COLUMN, y: top + i * ROW });
    });
  }
  const max = keys.at(-1) ?? 0;
  return {
    placed,
    width: PAD * 2 + (max - min) * COLUMN + BOX_W,
    height: PAD * 2 + rows * ROW - (ROW - BOX_H),
  };
}

export default function DependenciesTab({ selectedId, onSelect }: Props) {
  const [center, setCenter] = useState<number | null>(selectedId);
  const [usedByDepth, setUsedByDepth] = useState(2);
  const [usesDepth, setUsesDepth] = useState(2);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [graph, setGraph] = useState<DependencyGraph | null>(null);
  const [zoom, setZoom] = useState(1);
  const history = useRef<number[]>([]);
  const goingBack = useRef(false);
  const centerRef = useRef<HTMLButtonElement>(null);

  // The center follows the object chosen anywhere (here, in another tab or the search).
  useEffect(() => {
    if (selectedId === null || selectedId === center) return;
    if (center !== null && !goingBack.current) history.current.push(center);
    goingBack.current = false;
    setCenter(selectedId);
    setExpanded([]);
  }, [selectedId, center]);

  useEffect(() => {
    if (center === null) return;
    let live = true;
    idf.dependencies(center, { usedByDepth, usesDepth, expanded }).then((g) => {
      if (live) setGraph(g);
    });
    return () => {
      live = false;
    };
  }, [center, usedByDepth, usesDepth, expanded]);

  const layout = useMemo(() => (graph ? place(graph) : null), [graph]);
  const groups = useMemo(
    () =>
      [
        ...new Set(
          (graph?.nodes ?? []).filter((n) => n.kind !== 'missing').map((n) => n.group ?? ''),
        ),
      ]
        .filter(Boolean)
        .sort(),
    [graph],
  );

  // Bring the center into view when the graph changes (not when the user scrolls).
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each new graph
  useLayoutEffect(() => {
    centerRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [graph]);

  if (center === null) {
    return (
      <div className="content">
        Choose an object in any tab, or search with Ctrl/⌘+K, to see what it uses and what uses it.
      </div>
    );
  }

  const back = () => {
    const previous = history.current.pop();
    if (previous === undefined) return;
    goingBack.current = true;
    onSelect(previous);
  };
  const centerNode = graph?.nodes.find((n) => n.key === graph.center);

  return (
    <div className="deps">
      <div className="deps-toolbar">
        <button
          type="button"
          className="btn small"
          disabled={history.current.length === 0}
          onClick={back}
        >
          ← Back
        </button>
        <DepthPicker label="Used by" value={usedByDepth} onChange={setUsedByDepth} />
        <DepthPicker label="Uses" value={usesDepth} onChange={setUsesDepth} />
        <span className="deps-depth">
          Zoom{' '}
          <span className="btn-group">
            <button
              type="button"
              className="btn small"
              aria-label="Zoom out"
              disabled={zoom <= (ZOOMS[0] as number)}
              onClick={() => setZoom((z) => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)] as number)}
            >
              −
            </button>
            <button
              type="button"
              className="btn small"
              aria-label="Zoom in"
              disabled={zoom >= (ZOOMS.at(-1) as number)}
              onClick={() =>
                setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)] as number)
              }
            >
              +
            </button>
          </span>{' '}
          <span className="count">{Math.round(zoom * 100)} %</span>
        </span>
        <ul className="deps-legend">
          {groups.map((g) => (
            <li key={g}>
              <span className="swatch" style={{ background: groupColor(g) }} />
              {g}
            </li>
          ))}
        </ul>
      </div>
      <p className="count deps-note">
        Left: what uses <strong>{centerNode?.label ?? centerNode?.className ?? '…'}</strong>; right:
        what it uses. Click a box to put it at the center and open it in the inspector. More than 10
        objects of a class on a level are grouped; click the group to show them.
        {graph?.truncated && ' The graph was cut at 400 boxes.'}
      </p>
      {graph && layout && (
        <div className="deps-scroll">
          <div className="deps-canvas" style={{ width: layout.width, height: layout.height, zoom }}>
            <svg width={layout.width} height={layout.height} className="deps-edges" aria-hidden>
              <defs>
                <marker
                  id="deps-arrow"
                  viewBox="0 0 10 10"
                  refX="10"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M0,0 L10,5 L0,10 z" className="deps-arrowhead" />
                </marker>
              </defs>
              {graph.edges.map((e) => {
                const a = layout.placed.get(e.from);
                const b = layout.placed.get(e.to);
                if (!a || !b) return null;
                const x1 = a.x + BOX_W;
                const y1 = a.y + BOX_H / 2;
                const x2 = b.x - 2;
                const y2 = b.y + BOX_H / 2;
                const mid = (x1 + x2) / 2;
                const d = `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
                return (
                  <g key={`${e.from}>${e.to}`} className="deps-edge">
                    <path d={d} className="deps-line" markerEnd="url(#deps-arrow)" />
                    <path d={d} className="deps-hit">
                      <title>{e.fields.join(', ')}</title>
                    </path>
                  </g>
                );
              })}
            </svg>
            {[...layout.placed.values()].map(({ node, x, y }) => (
              <NodeBox
                key={node.key}
                node={node}
                x={x}
                y={y}
                center={node.key === graph.center}
                buttonRef={node.key === graph.center ? centerRef : undefined}
                onOpen={() => {
                  if (node.kind === 'object' && node.id !== undefined && node.key !== graph.center)
                    onSelect(node.id);
                  if (node.kind === 'group') setExpanded((list) => [...list, node.key]);
                }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function DepthPicker(props: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <span className="deps-depth">
      {props.label}{' '}
      <span className="btn-group">
        {DEPTHS.map((d) => (
          <button
            key={d}
            type="button"
            className={`btn small${props.value === d ? ' primary' : ''}`}
            aria-label={`${props.label}: ${d} level${d > 1 ? 's' : ''}`}
            aria-pressed={props.value === d}
            onClick={() => props.onChange(d)}
          >
            {d}
          </button>
        ))}
      </span>
    </span>
  );
}

function NodeBox(props: {
  node: DepNode;
  x: number;
  y: number;
  center: boolean;
  buttonRef?: React.Ref<HTMLButtonElement>;
  onOpen: () => void;
}) {
  const { node } = props;
  const color = node.kind === 'missing' ? 'var(--error)' : groupColor(node.group);
  const [title, subtitle] =
    node.kind === 'group'
      ? [`${formatInt(node.ids?.length ?? 0)} × ${node.className}`, 'click to show them']
      : node.kind === 'missing'
        ? [`Not found: ${node.value}`, node.className]
        : [node.label ?? node.className, node.className];
  const tip =
    node.kind === 'group'
      ? `${title}: click to show them`
      : node.kind === 'missing'
        ? `${title} (${node.className}): a broken reference`
        : `${node.className}${node.name ? ` "${node.name}"` : ''}${node.unused ? ', not used by any object' : ''}`;
  return (
    <button
      ref={props.buttonRef}
      type="button"
      className={`deps-node ${node.kind}${props.center ? ' center' : ''}`}
      style={{ left: props.x, top: props.y, width: BOX_W, height: BOX_H, borderLeftColor: color }}
      title={tip}
      onClick={props.onOpen}
    >
      <span className="deps-title">{title}</span>
      <span className="deps-sub">
        {subtitle}
        {node.unused && <span className="deps-unused">not used</span>}
      </span>
    </button>
  );
}
