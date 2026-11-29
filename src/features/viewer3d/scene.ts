/**
 * three.js scene of the building (C1, C3, C5). Surfaces are merged into two
 * meshes (opaque and glazed) so that thousands of surfaces stay fast; colors and
 * visibility are updated in place. Rendering happens only when something changes.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { GeometryView, SurfaceView } from '../../core/session';
import { isGlazed } from './colors';
import type { Vec3 } from './explode';
import type { SunPathDrawing } from './sunPath';

export type ViewName = 'iso' | 'top' | 'north' | 'south' | 'east' | 'west';

const VIEW_DIRECTIONS: Record<ViewName, [number, number, number]> = {
  iso: [-1, -1.4, 1.1],
  top: [0, -0.0001, 1],
  north: [0, 1, 0.12],
  south: [0, -1, 0.12],
  east: [1, 0, 0.12],
  west: [-1, 0, 0.12],
};

/** Windows sit slightly in front of their wall to avoid flickering. */
const GLASS_OFFSET = 0.02;

/** Plain lighting: sky light plus a light that follows the camera, so colors match the legend. */
const PLAIN_SKY = 2.4;
const PLAIN_HEADLIGHT = 1;
/** Sun lighting (C10): less sky light, so that shade reads as shade, and the sun. */
const SUN_SKY = 1.35;
const SUN_INTENSITY = 1.9;

const THEME = {
  light: { ground: '#d5dadf', label: '#4a545e', hour: '#8a939c', month: '#e8890c' },
  dark: { ground: '#4b5560', label: '#c8d0d8', hour: '#7d8791', month: '#f0a030' },
};

/** A text label that keeps its size on screen. */
function textSprite(text: string, color: string, height: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const px = 48;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const font = `600 ${px}px system-ui, -apple-system, sans-serif`;
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width) + 12;
  canvas.height = px + 12;
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    sizeAttenuation: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set((height * canvas.width) / canvas.height, height, 1);
  sprite.renderOrder = 6;
  return sprite;
}

/** Line segments through the points of each polyline. */
function polylines(lines: THREE.Vector3[][], color: string, opacity: number): THREE.LineSegments {
  const positions: number[] = [];
  for (const line of lines) {
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i] as THREE.Vector3;
      const b = line[i + 1] as THREE.Vector3;
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const material = new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
  return new THREE.LineSegments(geometry, material);
}

interface Slot {
  group: 0 | 1;
  vertexStart: number;
  vertexCount: number;
  triangles: Uint32Array;
  edges: Uint32Array;
  /** Positions as built, before the exploded view moves them. */
  base: Float32Array;
}

interface Group {
  mesh: THREE.Mesh;
  edges: THREE.LineSegments;
  colors: THREE.BufferAttribute;
  /** Surface index of each drawn triangle, for picking. */
  triangleOwner: Int32Array;
}

export class SceneView {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly groups: Group[] = [];
  private readonly slots: Slot[] = [];
  private readonly radius: number;
  private readonly resizeObserver: ResizeObserver;
  private frame = 0;
  private readonly raycaster = new THREE.Raycaster();
  private readonly sky: THREE.HemisphereLight;
  private readonly headlight: THREE.DirectionalLight;
  private grid?: THREE.GridHelper;
  private dark = false;
  onRender?: (northAngle: number) => void;

  constructor(
    private readonly container: HTMLElement,
    private readonly geometry: GeometryView,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // Only the sun casts shadows (C10); without it, enabling the shadow map costs nothing.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    const [sx, sy, sz] = geometry.size;
    this.radius = Math.max(1, Math.hypot(sx, sy, sz) / 2);
    this.camera = new THREE.PerspectiveCamera(40, 1, this.radius / 500, this.radius * 200);
    this.camera.up.set(0, 0, 1);
    this.scene.add(this.camera);

    // Bright ambient light so that colors stay close to the legend.
    this.sky = new THREE.HemisphereLight(0xffffff, 0xd0d4d8, PLAIN_SKY);
    this.scene.add(this.sky);
    this.headlight = new THREE.DirectionalLight(0xffffff, PLAIN_HEADLIGHT);
    this.headlight.position.set(0.3, 0.5, 1);
    this.camera.add(this.headlight);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener('change', () => this.requestRender());

    this.buildMeshes(geometry.surfaces);
    this.addPoints();
    this.addHelpers();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.setView('iso');
  }

  private buildMeshes(surfaces: SurfaceView[]) {
    const buckets: SurfaceView[][] = [[], []];
    const order: number[][] = [[], []];
    surfaces.forEach((s, i) => {
      const g = isGlazed(s) ? 1 : 0;
      buckets[g]?.push(s);
      order[g]?.push(i);
    });

    for (const g of [0, 1] as const) {
      const list = buckets[g] as SurfaceView[];
      const vertexCount = list.reduce((n, s) => n + s.positions.length / 3, 0);
      const positions = new Float32Array(vertexCount * 3);
      const normals = new Float32Array(vertexCount * 3);
      const colors = new Float32Array(vertexCount * 3).fill(1);
      let offset = 0;
      list.forEach((s, k) => {
        const n = s.positions.length / 3;
        const shift = g === 1 ? GLASS_OFFSET : 0;
        for (let v = 0; v < n; v++) {
          for (let c = 0; c < 3; c++) {
            positions[(offset + v) * 3 + c] =
              (s.positions[v * 3 + c] as number) + shift * (s.normal[c] as number);
            normals[(offset + v) * 3 + c] = s.normal[c] as number;
          }
        }
        const edges = new Uint32Array(n * 2);
        for (let v = 0; v < n; v++) {
          edges[v * 2] = offset + v;
          edges[v * 2 + 1] = offset + ((v + 1) % n);
        }
        this.slots[order[g]?.[k] as number] = {
          group: g,
          vertexStart: offset,
          vertexCount: n,
          triangles: s.triangles.map((t) => t + offset),
          edges,
          base: positions.slice(offset * 3, (offset + n) * 3),
        };
        offset += n;
      });

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      const colorAttr = new THREE.BufferAttribute(colors, 3);
      geometry.setAttribute('color', colorAttr);
      const material = new THREE.MeshLambertMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        transparent: g === 1,
        opacity: g === 1 ? 0.55 : 1,
        depthWrite: g === 0,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = g;
      // Under the sun (C10) everything receives shadows; glass does not cast them.
      mesh.receiveShadow = true;
      mesh.castShadow = g === 0;

      const edgeGeometry = new THREE.BufferGeometry();
      edgeGeometry.setAttribute('position', geometry.getAttribute('position'));
      const edges = new THREE.LineSegments(
        edgeGeometry,
        new THREE.LineBasicMaterial({ color: 0x3b4450, transparent: true, opacity: 0.55 }),
      );
      this.scene.add(mesh, edges);
      this.groups.push({ mesh, edges, colors: colorAttr, triangleOwner: new Int32Array(0) });
    }
    this.setVisible(surfaces.map(() => true));
  }

  private addHelpers() {
    const size = Math.max(...this.geometry.size, 1);
    const [cx, cy, cz] = this.geometry.center;
    const minZ = -this.geometry.size[2] / 2;
    // Axes at the world origin of the file (x red, y green, z blue).
    const axes = new THREE.AxesHelper(size * 0.15);
    axes.position.set(-cx, -cy, -cz);
    // A light grid under the building.
    const grid = new THREE.GridHelper(Math.ceil(size * 2), 20, 0x9aa3ab, 0xc5cbd1);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = minZ - 0.01;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.35;
    this.grid = grid;
    this.scene.add(axes, grid);
  }

  setTheme(dark: boolean) {
    this.dark = dark;
    this.scene.background = new THREE.Color(dark ? '#151a20' : '#eef1f4');
    for (const g of this.groups) {
      (g.edges.material as THREE.LineBasicMaterial).color.set(dark ? 0xc8d0d8 : 0x3b4450);
    }
    if (this.ground) {
      (this.ground.material as THREE.MeshLambertMaterial).color.set(this.theme.ground);
    }
    if (this.pathDrawing) this.setSunPath(this.pathDrawing, true);
    this.requestRender();
  }

  private get theme() {
    return this.dark ? THEME.dark : THEME.light;
  }

  // ── Sun and shadows (C10) ──────────────────────────────────────────────

  private sunLight?: THREE.DirectionalLight;
  private sunState: { direction: Vec3 | null; ground: boolean } | null = null;
  private ground?: THREE.Mesh;
  private pathGroup?: THREE.Group;
  private pathDrawing: SunPathDrawing | null = null;

  /**
   * Height of the ground in scene coordinates: world z = 0 when the model reaches it (a
   * basement goes below the ground), otherwise the lowest point of the model.
   */
  private get groundZ(): number {
    const low = this.geometry.center[2] - this.geometry.size[2] / 2;
    const high = this.geometry.center[2] + this.geometry.size[2] / 2;
    const world = low < 0 && high >= 0 ? 0 : low;
    return world - this.geometry.center[2];
  }

  /** Half the side of the ground square, around the model. */
  private get groundHalf(): number {
    return Math.max(this.radius * 2.5, 15);
  }

  /** Radius of the sun path dome. */
  private get domeRadius(): number {
    return Math.max(this.radius * 1.3, 5);
  }

  /**
   * Sun lighting and shadows. `sun` null goes back to the plain lighting; otherwise `direction`
   * is the unit vector toward the sun (x east, y north, z up, as the model), or null when the
   * sun is below the horizon and everything is in shade.
   */
  setSun(sun: { direction: Vec3 | null; ground: boolean } | null) {
    this.sunState = sun;
    this.sky.intensity = sun ? SUN_SKY : PLAIN_SKY;
    this.headlight.intensity = sun ? 0 : PLAIN_HEADLIGHT;
    if (sun && !this.sunLight) {
      const light = new THREE.DirectionalLight(0xffffff, SUN_INTENSITY);
      light.castShadow = true;
      const size = Math.min(4096, this.renderer.capabilities.maxTextureSize);
      light.shadow.mapSize.set(size, size);
      this.scene.add(light, light.target);
      this.sunLight = light;
    }
    if (this.sunLight) this.sunLight.visible = Boolean(sun?.direction);
    const groundOn = Boolean(sun?.ground);
    if (groundOn && !this.ground) {
      const half = this.groundHalf;
      const material = new THREE.MeshLambertMaterial({
        color: this.theme.ground,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
        // Floors on the ground win over it.
        polygonOffset: true,
        polygonOffsetFactor: 2,
        polygonOffsetUnits: 2,
      });
      this.ground = new THREE.Mesh(new THREE.PlaneGeometry(half * 2, half * 2), material);
      this.ground.position.z = this.groundZ;
      this.ground.receiveShadow = true;
      this.scene.add(this.ground);
    }
    if (this.ground) this.ground.visible = groundOn;
    if (this.grid) this.grid.visible = !groundOn;
    this.fitSun();
    this.requestRender();
  }

  /** Box of what is drawn, in scene coordinates. */
  private drawnBox(): THREE.Box3 {
    const box = new THREE.Box3();
    for (const g of this.groups) {
      g.mesh.geometry.computeBoundingBox();
      if (g.mesh.geometry.boundingBox) box.union(g.mesh.geometry.boundingBox);
    }
    return box;
  }

  /**
   * Places the sun far along its direction and fits its shadow camera tightly around the model
   * and its shadow on the ground, so the shadow map spends its pixels where shadows fall.
   */
  private fitSun() {
    const light = this.sunLight;
    const direction = this.sunState?.direction;
    if (!light || !direction) return;
    const dir = new THREE.Vector3(...direction).normalize();
    const box = this.drawnBox();
    if (box.isEmpty()) return;
    const corners: THREE.Vector3[] = [];
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
    const points = [...corners];
    if (this.sunState?.ground && dir.z > 1e-3) {
      // Where the corners' shadows fall on the ground, within the ground square.
      const half = this.groundHalf;
      const z0 = this.groundZ;
      for (const c of corners) {
        const t = (c.z - z0) / dir.z;
        if (t <= 0) continue;
        points.push(
          new THREE.Vector3(
            THREE.MathUtils.clamp(c.x - dir.x * t, -half, half),
            THREE.MathUtils.clamp(c.y - dir.y * t, -half, half),
            z0,
          ),
        );
      }
    }
    const center = box.getCenter(new THREE.Vector3());
    const reach = points.reduce((r, p) => Math.max(r, p.distanceTo(center)), 1);
    light.position.copy(center).addScaledVector(dir, reach * 2);
    light.target.position.copy(center);
    light.updateMatrixWorld();
    light.target.updateMatrixWorld();
    const camera = light.shadow.camera;
    if (Math.abs(dir.z) > 0.99) camera.up.set(0, 1, 0);
    else camera.up.set(0, 0, 1);
    light.shadow.updateMatrices(light);
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const p of points) {
      const v = p.clone().applyMatrix4(camera.matrixWorldInverse);
      min.min(v);
      max.max(v);
    }
    const pad = Math.max(max.x - min.x, max.y - min.y) * 0.02 + 0.1;
    camera.left = min.x - pad;
    camera.right = max.x + pad;
    camera.bottom = min.y - pad;
    camera.top = max.y + pad;
    camera.near = Math.max(0.01, -max.z - pad);
    camera.far = -min.z + pad;
    camera.updateProjectionMatrix();
    // Offsets against "shadow acne", in proportion to the size of a shadow map pixel.
    const texel = (camera.right - camera.left) / light.shadow.mapSize.x;
    light.shadow.normalBias = texel * 1.5;
    light.shadow.bias = -0.0002;
  }

  /** Where a direction toward the sun meets the dome (scaled by `scale`), in scene coordinates. */
  private onDome(p: Vec3, scale = 1): THREE.Vector3 {
    const r = this.domeRadius * scale;
    return new THREE.Vector3(p[0] * r, p[1] * r, this.groundZ + p[2] * r);
  }

  private static disposeGroup(group: THREE.Group) {
    group.traverse((o) => {
      if (o instanceof THREE.LineSegments || o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
      if (o instanceof THREE.Sprite) {
        o.material.map?.dispose();
        o.material.dispose();
      }
    });
  }

  private pathDay?: THREE.Group;

  /**
   * Sun path diagram around the model, on the ground; null removes it. The month arcs and hour
   * lines are rebuilt only when `drawing.base` changes; the day's arc and the sun every time.
   */
  setSunPath(drawing: SunPathDrawing | null, rebuild = false) {
    const had = Boolean(this.pathDrawing);
    const baseChanged = rebuild || drawing?.base !== this.pathDrawing?.base;
    if (this.pathGroup && (baseChanged || !drawing)) {
      this.scene.remove(this.pathGroup);
      SceneView.disposeGroup(this.pathGroup);
      this.pathGroup = undefined;
    }
    if (this.pathDay) {
      this.scene.remove(this.pathDay);
      SceneView.disposeGroup(this.pathDay);
      this.pathDay = undefined;
    }
    this.pathDrawing = drawing;
    if (drawing && !this.pathGroup) this.pathGroup = this.buildPathBase(drawing);
    if (drawing) {
      const day = new THREE.Group();
      if (drawing.day.length > 1) {
        day.add(polylines([drawing.day.map((p) => this.onDome(p))], '#f76707', 1));
      }
      if (drawing.sun) {
        const sun = new THREE.Mesh(
          new THREE.SphereGeometry(this.domeRadius * 0.03, 24, 16),
          new THREE.MeshBasicMaterial({ color: '#fcc419' }),
        );
        sun.position.copy(this.onDome(drawing.sun));
        day.add(sun);
        day.add(polylines([[this.onDome([0, 0, 0]), this.onDome(drawing.sun)]], '#fab005', 0.8));
      }
      this.pathDay = day;
      this.scene.add(day);
    }
    // The dome is larger than the model: frame it when it appears or goes away.
    if (had !== Boolean(drawing)) this.refit(true);
    this.requestRender();
  }

  /** Month arcs, hour lines and their labels, and the horizon with the cardinal points. */
  private buildPathBase(drawing: SunPathDrawing): THREE.Group {
    const at = (p: Vec3, scale = 1) => this.onDome(p, scale);
    const theme = this.theme;
    const group = new THREE.Group();
    const { base } = drawing;
    group.add(
      polylines(
        base.months.map((l) => l.map((p) => at(p))),
        theme.month,
        0.45,
      ),
    );
    group.add(
      polylines(
        base.hours.map((l) => l.map((p) => at(p))),
        theme.hour,
        0.55,
      ),
    );
    // Horizon circle with a tick every 10° (longer at the cardinal points).
    const flat = (deg: number): Vec3 => {
      const t = THREE.MathUtils.degToRad(deg);
      return [Math.sin(t), Math.cos(t), 0];
    };
    const circle: THREE.Vector3[] = [];
    for (let a = 0; a <= 360; a += 5) circle.push(at(flat(a)));
    const ticks: THREE.Vector3[][] = [];
    for (let a = 0; a < 360; a += 10) {
      ticks.push([at(flat(a)), at(flat(a), a % 90 === 0 ? 1.08 : 1.03)]);
    }
    group.add(polylines([circle, ...ticks], theme.hour, 0.9));
    for (const [text, a] of [
      ['N', 0],
      ['E', 90],
      ['S', 180],
      ['W', 270],
    ] as const) {
      const label = textSprite(text, theme.label, 0.03);
      label.position.copy(at(flat(a), 1.15));
      group.add(label);
    }
    for (const h of base.hourLabels) {
      const label = textSprite(h.text, theme.label, 0.022);
      label.position.copy(at(h.at, 1.05));
      group.add(label);
    }
    this.scene.add(group);
    return group;
  }

  /**
   * Test hook: renders now and returns the brightness (0–1) of the pixel where each world point
   * (EnergyPlus coordinates) is drawn, or null when it is off screen.
   */
  sample(points: Vec3[]): (number | null)[] {
    this.renderer.render(this.scene, this.camera);
    const gl = this.renderer.getContext();
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const [cx, cy, cz] = this.geometry.center;
    const pixel = new Uint8Array(4);
    return points.map(([x, y, z]) => {
      const ndc = new THREE.Vector3(x - cx, y - cy, z - cz).project(this.camera);
      if (Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1 || ndc.z > 1) return null;
      const px = Math.round(((ndc.x + 1) / 2) * (size.x - 1));
      const py = Math.round(((ndc.y + 1) / 2) * (size.y - 1));
      gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return (
        (0.2126 * (pixel[0] as number) +
          0.7152 * (pixel[1] as number) +
          0.0722 * (pixel[2] as number)) /
        255
      );
    });
  }

  /** One CSS color per surface; `lighter` surfaces are mixed with white (glazing). */
  setColors(colors: string[], lighter?: boolean[]) {
    const color = new THREE.Color();
    const white = new THREE.Color(1, 1, 1);
    this.slots.forEach((slot, i) => {
      color.set(colors[i] ?? '#ffffff');
      if (lighter?.[i]) color.lerp(white, 0.45);
      const attr = (this.groups[slot.group] as Group).colors;
      for (let v = 0; v < slot.vertexCount; v++) {
        attr.setXYZ(slot.vertexStart + v, color.r, color.g, color.b);
      }
    });
    for (const g of this.groups) g.colors.needsUpdate = true;
    this.requestRender();
  }

  setVisible(visible: boolean[]) {
    this.groups.forEach((group, g) => {
      const triangles: number[] = [];
      const owners: number[] = [];
      const edges: number[] = [];
      this.slots.forEach((slot, i) => {
        if (slot.group !== g || !visible[i]) return;
        for (let t = 0; t < slot.triangles.length; t += 3) {
          triangles.push(
            slot.triangles[t] as number,
            slot.triangles[t + 1] as number,
            slot.triangles[t + 2] as number,
          );
          owners.push(i);
        }
        for (const e of slot.edges) edges.push(e);
      });
      group.mesh.geometry.setIndex(triangles);
      group.mesh.geometry.computeBoundingSphere();
      group.edges.geometry.setIndex(edges);
      group.triangleOwner = Int32Array.from(owners);
    });
    this.requestRender();
  }

  /** Opacity of the opaque surfaces (C7); 1 draws them solid. */
  setOpacity(opacity: number) {
    const group = this.groups[0];
    if (!group) return;
    const material = group.mesh.material as THREE.MeshLambertMaterial;
    material.opacity = opacity;
    material.transparent = opacity < 1;
    material.depthWrite = opacity >= 1;
    material.needsUpdate = true;
    this.requestRender();
  }

  /** Horizontal cut (C7): hides everything above `z` (scene coordinates), or nothing when null. */
  setCut(z: number | null) {
    this.renderer.localClippingEnabled = z !== null;
    const planes = z === null ? [] : [new THREE.Plane(new THREE.Vector3(0, 0, -1), z)];
    this.cutPlanes = planes;
    for (const g of this.groups) {
      (g.mesh.material as THREE.Material).clippingPlanes = planes;
      (g.edges.material as THREE.Material).clippingPlanes = planes;
    }
    if (this.points) (this.points.material as THREE.Material).clippingPlanes = planes;
    if (this.pairs) (this.pairs.material as THREE.Material).clippingPlanes = planes;
    if (this.openings)
      for (const o of [this.openings.mesh, this.openings.edges])
        (o.material as THREE.Material).clippingPlanes = planes;
    this.requestRender();
  }

  /** Exploded view (C7): moves each surface by `offsets[i]` and each point by `pointOffsets[i]`. */
  setOffsets(offsets: Vec3[], pointOffsets: Vec3[]) {
    this.groups.forEach((group, g) => {
      const attr = group.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const array = attr.array as Float32Array;
      this.slots.forEach((slot, i) => {
        if (slot.group !== g) return;
        const [dx, dy, dz] = offsets[i] ?? [0, 0, 0];
        for (let v = 0; v < slot.vertexCount; v++) {
          const at = (slot.vertexStart + v) * 3;
          array[at] = (slot.base[v * 3] as number) + dx;
          array[at + 1] = (slot.base[v * 3 + 1] as number) + dy;
          array[at + 2] = (slot.base[v * 3 + 2] as number) + dz;
        }
      });
      attr.needsUpdate = true;
      group.mesh.geometry.computeBoundingSphere();
    });
    if (this.points) {
      const attr = this.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      this.geometry.daylightingPoints.forEach((p, i) => {
        const [dx, dy, dz] = pointOffsets[i] ?? [0, 0, 0];
        attr.setXYZ(i, p.position[0] + dx, p.position[1] + dy, p.position[2] + dz);
      });
      attr.needsUpdate = true;
      this.points.geometry.computeBoundingSphere();
    }
    this.refit();
    this.requestRender();
  }

  private pairs?: THREE.LineSegments;
  private cutPlanes: THREE.Plane[] = [];

  /** Lines between interzone pairs, each with its color; empty removes them. */
  setPairLines(segments: { from: Vec3; to: Vec3; color: string }[]) {
    if (this.pairs) {
      this.scene.remove(this.pairs);
      this.pairs.geometry.dispose();
      (this.pairs.material as THREE.Material).dispose();
      this.pairs = undefined;
    }
    if (segments.length > 0) {
      const positions = new Float32Array(segments.length * 6);
      const colors = new Float32Array(segments.length * 6);
      const color = new THREE.Color();
      segments.forEach((s, i) => {
        positions.set([...s.from, ...s.to], i * 6);
        color.set(s.color);
        colors.set([color.r, color.g, color.b, color.r, color.g, color.b], i * 6);
      });
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const material = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false });
      material.clippingPlanes = this.cutPlanes;
      this.pairs = new THREE.LineSegments(geometry, material);
      this.pairs.renderOrder = 4;
      this.scene.add(this.pairs);
    }
    this.requestRender();
  }

  private openings?: { mesh: THREE.Mesh; edges: THREE.LineSegments };

  /** Open parts of operable openings, drawn in front of their glass; empty removes them. */
  setOpenings(quads: { corners: Vec3[]; color: string }[]) {
    if (this.openings) {
      for (const o of [this.openings.mesh, this.openings.edges]) {
        this.scene.remove(o);
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
      this.openings = undefined;
    }
    if (quads.length > 0) {
      const positions = new Float32Array(quads.length * 12);
      const colors = new Float32Array(quads.length * 12);
      const index: number[] = [];
      const edges: number[] = [];
      const color = new THREE.Color();
      quads.forEach((q, i) => {
        color.set(q.color);
        q.corners.forEach((c, k) => {
          positions.set(c, i * 12 + k * 3);
          colors.set([color.r, color.g, color.b], i * 12 + k * 3);
        });
        const b = i * 4;
        index.push(b, b + 1, b + 2, b, b + 2, b + 3);
        edges.push(b, b + 1, b + 1, b + 2, b + 2, b + 3, b + 3, b);
      });
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geometry.setIndex(index);
      const material = new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      material.clippingPlanes = this.cutPlanes;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = 2;
      const edgeGeometry = new THREE.BufferGeometry();
      edgeGeometry.setAttribute('position', geometry.getAttribute('position'));
      edgeGeometry.setIndex(edges);
      const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x1b2a1f });
      edgeMaterial.clippingPlanes = this.cutPlanes;
      const lines = new THREE.LineSegments(edgeGeometry, edgeMaterial);
      lines.renderOrder = 2;
      this.scene.add(mesh, lines);
      this.openings = { mesh, edges: lines };
    }
    this.requestRender();
  }

  /** Daylighting reference points (C9). */
  setPointsVisible(visible: boolean[]) {
    if (!this.points) return;
    const index: number[] = [];
    visible.forEach((v, i) => {
      if (v) index.push(i);
    });
    this.points.geometry.setIndex(index);
    this.requestRender();
  }

  private points?: THREE.Points;

  private addPoints() {
    const list = this.geometry.daylightingPoints;
    if (list.length === 0) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(Float32Array.from(list.flatMap((p) => p.position)), 3),
    );
    const material = new THREE.PointsMaterial({
      color: 0xffb300,
      size: 9,
      sizeAttenuation: false,
      depthTest: false,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.renderOrder = 3;
    this.scene.add(this.points);
  }

  /** Index of the surface under the pointer, or null. */
  pick(clientX: number, clientY: number): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(pointer, this.camera);
    const hits = this.raycaster.intersectObjects(
      this.groups.map((g) => g.mesh),
      false,
    );
    const hit = hits[0];
    if (!hit || hit.faceIndex == null) return null;
    const group = this.groups.find((g) => g.mesh === hit.object);
    const owner = group?.triangleOwner[hit.faceIndex];
    return owner === undefined ? null : owner;
  }

  setView(name: ViewName) {
    this.frame3d(new THREE.Vector3(...VIEW_DIRECTIONS[name]).normalize());
  }

  /** Center and radius of what is drawn; they grow when the parts are pulled apart. */
  private bounds = { center: new THREE.Vector3(), radius: 0 };

  /** Looks at the model from `dir` (from the target to the camera) so that all of it fits. */
  private frame3d(dir: THREE.Vector3) {
    let radius = this.bounds.radius || this.radius;
    if (this.pathGroup) {
      // The sun path dome, centered on the ground under the model.
      const dome = new THREE.Vector3(0, 0, this.groundZ).distanceTo(this.bounds.center);
      radius = Math.max(radius, dome + this.domeRadius * 1.1);
    }
    const distance = (radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 1.05;
    this.controls.target.copy(this.bounds.center);
    this.camera.position.copy(this.bounds.center).addScaledVector(dir, distance);
    this.controls.update();
    this.requestRender();
  }

  /** After moving the parts: refit the camera, keeping the direction it looks from. */
  private refit(force = false) {
    const box = this.drawnBox();
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const same =
      sphere.center.distanceTo(this.bounds.center) < 1e-6 &&
      Math.abs(sphere.radius - this.bounds.radius) < 1e-6;
    this.fitSun();
    if (same && !force) return;
    this.bounds = { center: sphere.center, radius: Math.max(sphere.radius, 1) };
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.frame3d(dir);
  }

  requestRender() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.renderer.render(this.scene, this.camera);
      if (this.onRender) {
        // Screen direction of true north (+y in EnergyPlus world coordinates).
        const a = new THREE.Vector3(0, 0, 0).project(this.camera);
        const b = new THREE.Vector3(0, this.radius * 0.1, 0).project(this.camera);
        this.onRender(Math.atan2(b.x - a.x, b.y - a.y));
      }
    });
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
