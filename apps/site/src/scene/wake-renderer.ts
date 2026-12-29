// Loaded dynamically only when WebGL is available and motion is allowed; nothing here runs on the server.
import type { OGLRenderingContext } from "ogl";
import { Box, Camera, Mesh, Plane, Program, Renderer, Transform, Vec3 } from "ogl";
import type { SessionShape } from "./session-shape.ts";

type Rgb = [number, number, number];
type Role = "request" | "shadowed" | "subagent" | "prompt" | "rule" | "hatch" | "tool" | "link" | "halo";
type Inst = [x: number, y: number, z: number, w: number, h: number, d: number, role: Role, delay: number];
export const ANCHOR_IDS = ["context", "compaction", "lane", "selected"] as const;
export type AnchorId = (typeof ANCHOR_IDS)[number];
type ScreenPoint = { x: number; y: number };
export type WakeRendererOptions = {
  canvas: HTMLCanvasElement;
  host: HTMLElement;
  shape: SessionShape;
  onAnchors: (points: Record<AnchorId, ScreenPoint>) => void;
  onReady: () => void;
  onLost: () => void;
};

const [STEP, BAR, MAX_H, LANE_GAP, GROW_SECONDS] = [0.5, 0.3, 7, 1.5, 0.75];
const delayAt = (step: number) => 0.2 + step * 0.05;

function wakeLayout(shape: SessionShape) {
  const height = (tokens: number) => (tokens / shape.maxTokens) * MAX_H;
  const [solid, glass]: [Inst[], Inst[]] = [[], []];
  const bar = (x: number, z: number, h: number, role: Role, delay: number): Inst => [x, 0, z, BAR, h, BAR, role, delay];
  for (const req of shape.main) {
    const [x, h, d] = [req.step * STEP, height(req.tokens), delayAt(req.step)];
    if (req.step === shape.selected) {
      let y = 0;
      for (const [role, share] of [
        ["hatch", 0.12],
        ["tool", 0.16],
        ["request", 0.72]
      ] as [Role, number][]) {
        solid.push([x, y, 0, 0.42, h * share, 0.42, role, d]);
        y += h * share;
      }
      glass.push([x, -0.02, 0, 0.9, h + 0.5, 0.9, "halo", d]);
    } else {
      solid.push(bar(x, 0, h, req.shadowed ? "shadowed" : "request", d));
    }
  }
  shape.lanes.forEach((lane, idx) => {
    const [sx, lz, d, first] = [lane.spawnStep * STEP, LANE_GAP * (idx + 1), delayAt(lane.spawnStep), lane.bars[0]!];
    for (let i = 1; i < 7; i++) {
      const t = i / 7;
      solid.push([sx + (first.step * STEP - sx) * t, 0, lz * t, 0.07, 0.07, 0.07, "link", d]);
    }
    lane.bars.forEach((req) => solid.push(bar(req.step * STEP, lz, height(req.tokens), "subagent", delayAt(req.step))));
  });
  const [rx, rh, rd] = [
    shape.compaction.step * STEP,
    height(shape.compaction.before) + 0.6,
    delayAt(shape.compaction.step)
  ];
  for (let y = 0; y < rh; y += 0.4) {
    solid.push([rx, y, 0, 0.035, 0.2, 0.035, "rule", rd]);
  }
  solid.push([rx, height(shape.compaction.after), 0, 0.5, 0.035, 0.6, "rule", rd]);
  shape.prompts.forEach((step) => solid.push([step * STEP, 0, 0.5, 0.16, 0.16, 0.16, "prompt", delayAt(step)]));
  const lastStep = Math.max(...shape.main.map((r) => r.step));
  const selected = shape.main.find((r) => r.step === shape.selected)!;
  const laneMid = shape.lanes[0]!.bars[Math.floor(shape.lanes[0]!.bars.length / 2)]!;
  const early = shape.main[Math.floor(shape.compaction.step / 2)]!;
  const anchors: [AnchorId, [number, number, number]][] = [
    ["context", [early.step * STEP, height(early.tokens) + 0.2, 0]],
    ["compaction", [rx, rh + 0.15, 0]],
    ["lane", [laneMid.step * STEP, height(laneMid.tokens) + 0.2, LANE_GAP]],
    ["selected", [selected.step * STEP, height(selected.tokens) + 0.55, 0]]
  ];
  return { solid, glass, anchors, centerX: (lastStep * STEP) / 2 };
}

function hexToRgb(value: string): Rgb {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value.trim());
  return m ? [parseInt(m[1]!, 16) / 255, parseInt(m[2]!, 16) / 255, parseInt(m[3]!, 16) / 255] : [0.5, 0.5, 0.5];
}

function readPalette(read: (token: string) => string): { roles: Record<Role, Rgb>; background: Rgb; grid: Rgb } {
  const tok = (n: string) => hexToRgb(read(n));
  const [background, request] = [tok("--background"), tok("--kind-request")];
  const mix = (i: 0 | 1 | 2) => request[i] + (background[i] - request[i]) * 0.42;
  const shadowed: Rgb = [mix(0), mix(1), mix(2)];
  return {
    background,
    grid: tok("--input"),
    roles: {
      request,
      shadowed,
      subagent: tok("--kind-subagent"),
      prompt: tok("--kind-user"),
      tool: tok("--kind-tool"),
      rule: tok("--muted-foreground"),
      hatch: tok("--hatch-edge"),
      link: tok("--lane-link"),
      halo: request
    }
  };
}

const BOX_VERTEX = /* glsl */ `
attribute vec3 position,normal,offset,size,color; attribute float delay;
uniform mat4 modelViewMatrix,projectionMatrix; uniform float uTime,uGrow;
varying vec3 vNormal,vColor; varying float vLevel,vDepth;
void main(){
  float t=clamp((uTime-delay)/uGrow,0.0,1.0), grown=1.0-pow(1.0-t,3.0);
  vec3 p=position+vec3(0.0,0.5,0.0), w=vec3(offset.x+p.x*size.x,(offset.y+p.y*size.y)*grown,offset.z+p.z*size.z);
  vNormal=normal; vColor=color; vLevel=p.y;
  vec4 view=modelViewMatrix*vec4(w,1.0); vDepth=-view.z; gl_Position=projectionMatrix*view;
}`;

const BOX_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uBackground; uniform vec2 uFog; uniform float uAlpha;
varying vec3 vNormal,vColor; varying float vLevel,vDepth;
void main(){
  float d=max(dot(vNormal,normalize(vec3(0.45,0.8,0.4))),0.0), top=step(0.5,vNormal.y);
  vec3 c=vColor*(0.7+0.42*d)*mix(0.78,1.0,vLevel);
  c=mix(c,min(vColor*1.22,vec3(1.0)),top*0.5);
  gl_FragColor=vec4(mix(c,uBackground,smoothstep(uFog.x,uFog.y,vDepth)),uAlpha);
}`;

const FLOOR_VERTEX = /* glsl */ `
attribute vec3 position; uniform mat4 modelMatrix,modelViewMatrix,projectionMatrix;
varying vec3 vWorld; varying float vDepth;
void main(){
  vWorld=(modelMatrix*vec4(position,1.0)).xyz;
  vec4 view=modelViewMatrix*vec4(position,1.0); vDepth=-view.z; gl_Position=projectionMatrix*view;
}`;

const FLOOR_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uGrid,uAxis; uniform vec2 uFog,uExtent; varying vec3 vWorld; varying float vDepth;
float line(float c,float s,float w){ return 1.0-smoothstep(w,w*2.5,abs(fract(c/s-0.5)-0.5)*s); }
void main(){
  float ticks=line(vWorld.x,1.0,0.012)*0.55+line(vWorld.z,1.0,0.012)*0.3;
  float axis=(1.0-smoothstep(0.0,0.03,abs(vWorld.z)))*step(-0.3,vWorld.x)*step(vWorld.x,uExtent.x+0.3);
  float fog=1.0-smoothstep(uFog.x,uFog.y,vDepth);
  float edge=1.0-smoothstep(uExtent.y*0.4,uExtent.y,length(vWorld.xz-vec2(uExtent.x*0.5,0.0)));
  gl_FragColor=vec4(mix(uGrid,uAxis,axis),max(ticks*0.5,axis*0.9)*fog*edge);
}`;

function instancedBoxes(gl: OGLRenderingContext, instances: Inst[]) {
  const n = instances.length;
  const [offset, size, color, delay] = [
    new Float32Array(n * 3),
    new Float32Array(n * 3),
    new Float32Array(n * 3),
    new Float32Array(n)
  ];
  instances.forEach(([x, y, z, w, h, d, , dl], i) => {
    offset.set([x, y, z], i * 3);
    size.set([w, h, d], i * 3);
    delay[i] = dl;
  });
  const geometry = new Box(gl, {
    attributes: {
      offset: { instanced: 1, size: 3, data: offset },
      size: { instanced: 1, size: 3, data: size },
      color: { instanced: 1, size: 3, data: color },
      delay: { instanced: 1, size: 1, data: delay }
    }
  });
  return { geometry, color };
}

function paint(mesh: { geometry: Box; color: Float32Array }, instances: Inst[], roles: Record<Role, Rgb>) {
  instances.forEach((it, i) => mesh.color.set(roles[it[6]], i * 3));
  mesh.geometry.attributes.color!.needsUpdate = true;
}

export function createWakeRenderer(options: WakeRendererOptions): { dispose: () => void } | undefined {
  const { canvas, host, shape } = options;
  const ctxAttrs = { alpha: true, antialias: true, premultipliedAlpha: false };
  if (!(canvas.getContext("webgl2", ctxAttrs) ?? canvas.getContext("webgl", ctxAttrs))) {
    return undefined;
  }
  let renderer: Renderer;
  try {
    renderer = new Renderer({ canvas, dpr: Math.min(window.devicePixelRatio, 2), alpha: true, antialias: true });
  } catch {
    return undefined;
  }
  const gl = renderer.gl;
  if (gl.isContextLost()) {
    return undefined;
  }
  gl.clearColor(0, 0, 0, 0);
  const onContextLost = () => options.onLost();
  canvas.addEventListener("webglcontextlost", onContextLost);

  const layout = wakeLayout(shape);
  const [camera, scene, extent] = [
    new Camera(gl, { fov: 28, near: 0.1, far: 120 }),
    new Transform(),
    layout.centerX * 2
  ];
  const u = {
    fog: { value: [16, 42] },
    time: { value: 0 },
    bg: { value: [0, 0, 0] },
    grid: { value: [0, 0, 0] },
    axis: { value: [0, 0, 0] }
  };
  const boxMesh = (instances: Inst[], uAlpha: number, glass = false) => {
    const mesh = instancedBoxes(gl, instances);
    const uniforms = {
      uTime: u.time,
      uGrow: { value: GROW_SECONDS },
      uBackground: u.bg,
      uFog: u.fog,
      uAlpha: { value: uAlpha }
    };
    const program = new Program(gl, {
      vertex: BOX_VERTEX,
      fragment: BOX_FRAGMENT,
      ...(glass && { transparent: true, depthWrite: false }),
      uniforms
    });
    new Mesh(gl, { geometry: mesh.geometry, program, frustumCulled: false }).setParent(scene);
    return mesh;
  };
  const [solidGeo, glassGeo] = [boxMesh(layout.solid, 1), boxMesh(layout.glass, 0.2, true)];
  const floorProg = new Program(gl, {
    vertex: FLOOR_VERTEX,
    fragment: FLOOR_FRAGMENT,
    transparent: true,
    depthWrite: false,
    uniforms: { uGrid: u.grid, uAxis: u.axis, uFog: u.fog, uExtent: { value: [extent, 14] } }
  });
  const floor = new Mesh(gl, { geometry: new Plane(gl, { width: extent + 40, height: 40 }), program: floorProg });
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(layout.centerX, -0.001, 0);
  floor.setParent(scene);

  const applyPalette = () => {
    const style = getComputedStyle(document.documentElement);
    const p = readPalette((name) => style.getPropertyValue(name));
    paint(solidGeo, layout.solid, p.roles);
    paint(glassGeo, layout.glass, p.roles);
    [u.bg.value, u.grid.value, u.axis.value] = [p.background, p.grid, p.roles.rule];
  };
  applyPalette();
  const themeObserver = new MutationObserver(applyPalette);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

  let [width, height] = [1, 1];
  const resize = () => {
    [width, height] = [Math.max(host.clientWidth, 1), Math.max(host.clientHeight, 1)];
    renderer.setSize(width, height);
    camera.perspective({ aspect: width / height });
  };
  resize();
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);

  const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
  const onPointer = (e: PointerEvent) =>
    void ([ptr.tx, ptr.ty] = [(e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1]);
  window.addEventListener("pointermove", onPointer, { passive: true });

  let [visible, frame, start, ready] = [true, 0, 0, false];
  const canDraw = () => visible && document.visibilityState === "visible";
  const [target, pt] = [new Vec3(layout.centerX + 1.8, 2.4, 0.8), new Vec3()];
  const anchors: Record<AnchorId, ScreenPoint> = {
    context: { x: 0, y: 0 },
    compaction: { x: 0, y: 0 },
    lane: { x: 0, y: 0 },
    selected: { x: 0, y: 0 }
  };

  const draw = (now: number) => {
    frame = 0;
    if (gl.isContextLost()) {
      return;
    }
    start ||= now;
    u.time.value = (now - start) / 1000;
    ptr.x += (ptr.tx - ptr.x) * 0.05;
    ptr.y += (ptr.ty - ptr.y) * 0.05;
    const rect = host.getBoundingClientRect();
    const scrolled = Math.min(Math.max(-rect.top / Math.max(rect.height, 1), 0), 1);
    const az = 0.42 + ptr.x * 0.1 + Math.sin(u.time.value * 0.18) * 0.04 - scrolled * 0.25;
    const el = 0.5 - ptr.y * 0.05 + scrolled * 0.3;
    const dist = (32 + scrolled * 6) * (width < height * 1.1 ? 1.45 : 1);
    u.fog.value = [dist - 2, dist + 24];
    camera.position.set(
      target.x + Math.sin(az) * Math.cos(el) * dist,
      target.y + Math.sin(el) * dist,
      target.z + Math.cos(az) * Math.cos(el) * dist
    );
    camera.lookAt(target);
    renderer.render({ scene, camera });
    for (const [id, pos] of layout.anchors) {
      pt.set(...pos);
      camera.project(pt);
      anchors[id] = { x: (pt.x * 0.5 + 0.5) * width, y: (0.5 - pt.y * 0.5) * height };
    }
    options.onAnchors(anchors);
    if (!ready) {
      ready = true;
      options.onReady();
    }
    if (canDraw()) {
      frame = requestAnimationFrame(draw);
    }
  };

  const schedule = () => {
    if (!frame && canDraw()) {
      frame = requestAnimationFrame(draw);
    }
  };
  const visibility = new IntersectionObserver((es) => {
    visible = es.some((e) => e.isIntersecting);
    schedule();
  });
  visibility.observe(host);
  document.addEventListener("visibilitychange", schedule);
  schedule();

  return {
    dispose() {
      cancelAnimationFrame(frame);
      [frame, visible] = [0, false];
      [themeObserver, resizeObserver, visibility].forEach((o) => o.disconnect());
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("visibilitychange", schedule);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  };
}
