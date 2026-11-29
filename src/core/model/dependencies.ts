/**
 * Dependency graph around one object (B9), from the cross references of the IDD (B5).
 *
 * The object sits at level 0. Levels 1, 2… hold what it uses, what those use, and so on
 * ("uses" side); levels −1, −2… what uses it, what uses those… ("used by" side). Each
 * object appears once per side, at the first level it is reached. Edges always go from the
 * object that names another (in one of its fields) to the object named.
 *
 * More than GROUP_LIMIT objects of one class on the same level become one group node, which
 * is not followed further until it is expanded. Broken references of objects on the "uses"
 * side become "missing" nodes.
 */
import type { IdfObject } from '../parser/idf';
import { fieldName } from '../schema/fields';
import type { Schema } from '../schema/types';
import { type IdfModel, objectName } from './model';
import type { ReferenceIndex } from './references';

export const GROUP_LIMIT = 10;
/** Beyond this many nodes the graph stops growing and says so. */
const NODE_LIMIT = 400;

export interface DepNode {
  /** Unique in the graph: `o:<side>:<id>`, `g:<level>:<class>` or `m:<id>:<field>`. */
  key: string;
  kind: 'object' | 'group' | 'missing';
  level: number;
  className: string;
  /** IDD group, for the color. */
  group?: string;
  /** Object id (object nodes). */
  id?: number;
  name?: string;
  /** What to write on the box: the name, or the first values of an object without one. */
  label?: string;
  /** Objects of a group node. */
  ids?: number[];
  /** Nothing uses this object (materials, constructions, schedules, curves; see H4). */
  unused?: boolean;
  /** The name a missing node stands for. */
  value?: string;
}

export interface DepEdge {
  from: string;
  to: string;
  /** Fields of the "from" object that name the "to" object. */
  fields: string[];
}

export interface DependencyGraph {
  center: string;
  nodes: DepNode[];
  edges: DepEdge[];
  /** Some nodes were left out (NODE_LIMIT). */
  truncated: boolean;
}

export interface DependencyOptions {
  /** Levels on the "used by" side (left) and the "uses" side (right). */
  usedByDepth: number;
  usesDepth: number;
  /** Group keys the user expanded. */
  expanded?: string[];
}

/** "* · Zone Mean Air Temperature" for an Output:Variable: its first two values. */
function firstValues(obj: IdfObject): string | undefined {
  const values = obj.fields.filter((f) => f.trim() !== '').slice(0, 2);
  return values.length > 0 ? values.join(' · ') : undefined;
}

export function dependencyGraph(
  model: IdfModel,
  schema: Schema | undefined,
  references: ReferenceIndex,
  unused: Set<number>,
  centerId: number,
  options: DependencyOptions,
): DependencyGraph | null {
  const centerObj = model.objects[centerId];
  if (!centerObj) return null;
  const expanded = new Set(options.expanded ?? []);
  const classOf = (obj: IdfObject) => schema?.classes[obj.className.toLowerCase()];
  const objectNode = (id: number, level: number, side: string): DepNode => {
    const obj = model.objects[id] as IdfObject;
    const cls = classOf(obj);
    return {
      key: `o:${side}:${id}`,
      kind: 'object',
      level,
      id,
      className: cls?.name ?? obj.className,
      group: cls?.group,
      name: objectName(obj, cls),
      label: objectName(obj, cls) ?? firstValues(obj),
      unused: unused.has(id) || undefined,
    };
  };
  const fieldOf = (from: number, field: number) =>
    fieldName(classOf(model.objects[from] as IdfObject), field);

  const center = objectNode(centerId, 0, 'c');
  center.key = 'center';
  const nodes: DepNode[] = [center];
  const edges = new Map<string, DepEdge>();
  let truncated = false;
  const addEdge = (from: string, to: string, field: string) => {
    const key = `${from}>${to}`;
    const edge = edges.get(key);
    if (!edge) edges.set(key, { from, to, fields: [field] });
    else if (!edge.fields.includes(field)) edge.fields.push(field);
  };

  // One side at a time: `step` gives, for an object, its neighbours on that side with the
  // field that makes the link (from the user's point of view).
  const walk = (
    side: 'uses' | 'usedby',
    depth: number,
    step: (id: number) => { other: number; user: number; field: number }[],
  ) => {
    const sign = side === 'uses' ? 1 : -1;
    // Node key on this side of each object reached; the center is reached at level 0.
    const keyOf = new Map<number, string>([[centerId, 'center']]);
    let frontier = [centerId];
    for (let level = 1; level <= depth && frontier.length > 0; level++) {
      const reached = new Map<number, { user: number; field: number; from: number }[]>();
      for (const id of frontier) {
        for (const link of step(id)) {
          if (keyOf.has(link.other)) continue;
          const list = reached.get(link.other) ?? [];
          list.push({ user: link.user, field: link.field, from: id });
          reached.set(link.other, list);
        }
      }
      // Group by class those that are too many.
      const byClass = new Map<string, number[]>();
      for (const id of reached.keys()) {
        const key = (model.objects[id] as IdfObject).className.toLowerCase();
        byClass.set(key, [...(byClass.get(key) ?? []), id]);
      }
      const next: number[] = [];
      const classKeys = [...byClass.keys()].sort();
      for (const classKey of classKeys) {
        const ids = (byClass.get(classKey) as number[]).sort((a, b) =>
          (objectNode(a, 0, '').label ?? '').localeCompare(
            objectNode(b, 0, '').label ?? '',
            undefined,
            {
              numeric: true,
            },
          ),
        );
        const groupKey = `g:${sign * level}:${classKey}`;
        const grouped = ids.length > GROUP_LIMIT && !expanded.has(groupKey);
        if (grouped) {
          const obj = model.objects[ids[0] as number] as IdfObject;
          const cls = classOf(obj);
          nodes.push({
            key: groupKey,
            kind: 'group',
            level: sign * level,
            className: cls?.name ?? obj.className,
            group: cls?.group,
            ids,
          });
          for (const id of ids) {
            keyOf.set(id, groupKey);
            for (const r of reached.get(id) ?? []) {
              const fromKey = keyOf.get(r.from) as string;
              const field = fieldOf(r.user, r.field);
              if (side === 'uses') addEdge(fromKey, groupKey, field);
              else addEdge(groupKey, fromKey, field);
            }
          }
          continue;
        }
        for (const id of ids) {
          if (nodes.length >= NODE_LIMIT) {
            truncated = true;
            break;
          }
          const node = objectNode(id, sign * level, side);
          nodes.push(node);
          keyOf.set(id, node.key);
          next.push(id);
          for (const r of reached.get(id) ?? []) {
            const fromKey = keyOf.get(r.from) as string;
            const field = fieldOf(r.user, r.field);
            if (side === 'uses') addEdge(fromKey, node.key, field);
            else addEdge(node.key, fromKey, field);
          }
        }
      }
      // Broken references of the objects on the "uses" side point to missing nodes.
      if (side === 'uses') {
        for (const id of frontier) {
          for (const b of brokenBy.get(id) ?? []) {
            const key = `m:${b.objectId}:${b.field}`;
            nodes.push({
              key,
              kind: 'missing',
              level,
              className: b.lists.join(', '),
              value: b.value,
            });
            addEdge(keyOf.get(id) as string, key, b.fieldName);
          }
        }
      }
      frontier = next;
    }
  };

  const brokenBy = new Map<number, ReferenceIndex['broken']>();
  for (const b of references.broken) {
    brokenBy.set(b.objectId, [...(brokenBy.get(b.objectId) ?? []), b]);
  }

  walk('uses', options.usesDepth, (id) =>
    (references.uses.get(id) ?? []).map((e) => ({ other: e.to, user: id, field: e.field })),
  );
  walk('usedby', options.usedByDepth, (id) =>
    (references.usedBy.get(id) ?? []).map((e) => ({ other: e.from, user: e.from, field: e.field })),
  );

  return { center: 'center', nodes, edges: [...edges.values()], truncated };
}
