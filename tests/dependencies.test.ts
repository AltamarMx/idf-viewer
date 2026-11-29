/**
 * Dependency graph around an object (B9).
 */
import { describe, expect, it } from 'vitest';
import type { DependencyGraph } from '../src/core/model/dependencies';
import { openFile } from '../src/core/session';
import { diskSchemaLoader, fileBuffer } from './helpers';

const loader = diskSchemaLoader();
const open = (path: string) => openFile({ name: path, buffer: fileBuffer(path) }, loader);
const both = { usedByDepth: 2, usesDepth: 2 };

const idOf = async (path: string, className: string, name: string) => {
  const session = await open(path);
  const obj = session.model.objects.find(
    (o) => o.className.toLowerCase() === className.toLowerCase() && o.fields[0] === name,
  );
  if (!obj) throw new Error(`${className} ${name} not found`);
  return { session, id: obj.id };
};

/** "level class name" of each node, sorted by level. */
const layout = (g: DependencyGraph | null) =>
  (g?.nodes ?? [])
    .slice()
    .sort((a, b) => a.level - b.level)
    .map((n) =>
      n.kind === 'group'
        ? `${n.level} ${n.ids?.length} × ${n.className}`
        : n.kind === 'missing'
          ? `${n.level} missing ${n.value}`
          : `${n.level} ${n.className} ${n.name ?? ''}`.trim(),
    );

describe('dependency graph', () => {
  it('puts what an object uses on the right and what uses it on the left', async () => {
    const { session, id } = await idOf('examples/1ZoneUncontrolled.idf', 'Construction', 'R13WALL');
    const graph = session.dependencies(id, both);
    // Nothing names the walls, so level −2 is empty; the zone the walls name is not on this
    // side (it does not use the construction): it shows when a wall is at the center.
    expect(layout(graph)).toEqual([
      '-1 BuildingSurface:Detailed Zn001:Wall001',
      '-1 BuildingSurface:Detailed Zn001:Wall002',
      '-1 BuildingSurface:Detailed Zn001:Wall003',
      '-1 BuildingSurface:Detailed Zn001:Wall004',
      '0 Construction R13WALL',
      '1 Material:NoMass R13LAYER',
    ]);
    const edge = (to: string) => graph?.edges.find((e) => e.to === to)?.fields.join(', ');
    // Edges go from the object that names to the object named, with the field.
    const layer = graph?.nodes.find((n) => n.name === 'R13LAYER');
    expect(edge(layer?.key ?? '')).toBe('Outside Layer');
    const wall = graph?.nodes.find((n) => n.name === 'Zn001:Wall001');
    expect(graph?.edges.find((e) => e.from === wall?.key)).toMatchObject({
      to: 'center',
      fields: ['Construction Name'],
    });
    expect(graph?.edges.filter((e) => e.to === 'center')).toHaveLength(4);
  });

  it('follows as many levels as asked on each side', async () => {
    const { session, id } = await idOf('examples/1ZoneUncontrolled.idf', 'Construction', 'R13WALL');
    const graph = session.dependencies(id, { usedByDepth: 1, usesDepth: 0 });
    expect(layout(graph)).toHaveLength(5);
    expect(graph?.nodes.every((n) => n.level <= 0 && n.level >= -1)).toBe(true);
  });

  it('groups more than 10 objects of a class on a level, until it is expanded', async () => {
    const { session, id } = await idOf(
      'examples/AirflowNetwork_MultiZone_House.idf',
      'Schedule:Compact',
      'ReportSch',
    );
    const graph = session.dependencies(id, both);
    const group = graph?.nodes.find((n) => n.kind === 'group');
    expect(group).toMatchObject({ level: -1, className: 'Output:Variable' });
    expect(group?.ids).toHaveLength(13);
    expect(graph?.edges.find((e) => e.from === group?.key)).toMatchObject({
      to: 'center',
      fields: ['Schedule Name'],
    });
    const open = session.dependencies(id, { ...both, expanded: [group?.key ?? ''] });
    expect(open?.nodes.filter((n) => n.className === 'Output:Variable')).toHaveLength(13);
  });

  it('shows the other side of an interzone pair on both sides', async () => {
    const { session, id } = await idOf(
      'examples/AirflowNetwork_MultiZone_House.idf',
      'BuildingSurface:Detailed',
      'Living:Interior',
    );
    const graph = session.dependencies(id, { usedByDepth: 1, usesDepth: 1 });
    const garage = graph?.nodes.filter((n) => n.name === 'Garage:Interior');
    expect(garage?.map((n) => n.level).sort()).toEqual([-1, 1]);
  });

  it('marks broken references as missing and objects nothing uses', async () => {
    const text = [
      'Version,26.2;',
      'Material:NoMass,R1,Rough,1,0.9,0.7,0.7;',
      'Material:NoMass,R2,Rough,2,0.9,0.7,0.7;',
      'Construction,Wall,R1,NOT THERE;',
    ].join('\n');
    const session = await openFile({ name: 'broken.idf', text }, loader);
    const wall = session.model.objects.find((o) => o.className === 'Construction');
    const graph = session.dependencies(wall?.id ?? -1, both);
    expect(layout(graph)).toEqual([
      '0 Construction Wall',
      '1 Material:NoMass R1',
      '1 missing NOT THERE',
    ]);
    const missing = graph?.nodes.find((n) => n.kind === 'missing');
    expect(graph?.edges.find((e) => e.to === missing?.key)?.fields).toEqual(['Layer 2']);
    const r2 = session.model.objects.find((o) => o.fields[0] === 'R2');
    expect(session.dependencies(r2?.id ?? -1, both)?.nodes[0]?.unused).toBe(true);
  });
});
