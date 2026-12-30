// Loaded dynamically only when WebGL is available and motion is allowed; nothing here runs on the server.
import type { OGLRenderingContext } from "ogl";
import { Box, Camera, Mesh, Plane, Program, Renderer, Transform, Vec3 } from "ogl";
import type { SessionMilestone, SessionShape } from "./session-shape.ts";

type Rgb = [number, number, number];
type Role = "request" | "shadowed" | "subagent" | "prompt" | "rule" | "link" | "halo";
type Inst = [x: number, y: number, z: number, w: number, h: number, d: number, role: Role, delay: number];
export type AnchorId = "context" | "compaction" | "lane" | "selected";
type ScreenPoint = { x: number; y: number };
export type WakeRendererOptions = {
  canvas: HTMLCanvasElement;
  host: HTMLElement;
  shape: SessionShape;
  milestones: SessionMilestone[];
  initialMilestone: number;
  onAnchors: (points: Record<AnchorId, ScreenPoint>) => void;
  onReady: () => void;
  onLost: () => void;
};

export type WakeRendererHandle = {
  setMilestone: (index: number) => void;
  dispose: () => void;
};

const [STEP, BAR, MAX_H, LANE_GAP, GROW_SECONDS] = [0.5, 0.3, 7, 1.5, 0.42];
const delayAt = (step: number) => step * 0.014;

function milestoneCoord(shape: SessionShape, m: SessionMilestone): { x: number; h: number; z: number } {
  const height = (tokens: number) => (tokens / shape.maxTokens) * MAX_H;
  const z = m.lane === "main" ? 0 : LANE_GAP * (m.laneIndex + 1);
  return { x: m.step * STEP, h: Math.max(height(m.tokens), 0.16), z };
}

function wakeLayout(shape: SessionShape, milestones: SessionMilestone[]) {
  const height = (tokens: number) => (tokens / shape.maxTokens) * MAX_H;
  const solid: Inst[] = [];
  const bar = (x: number, z: number, h: number, role: Role, delay: number): Inst => [x, 0, z, BAR, h, BAR, role, delay];
  for (const req of shape.main) {
    solid.push(bar(req.step * STEP, 0, height(req.tokens), req.shadowed ? "shadowed" : "request", delayAt(req.step)));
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
  const laneMid = shape.lanes[0]!.bars[Math.floor(shape.lanes[0]!.bars.length / 2)]!;
  const early = shape.main[Math.floor(shape.compaction.step / 2)]!;
  const milestonePos = milestones.map((m) => milestoneCoord(shape, m));
  const staticAnchors: [AnchorId, [number, number, number]][] = [
    ["context", [early.step * STEP, height(early.tokens) + 0.2, 0]],
    ["compaction", [rx, rh + 0.15, 0]],
    ["lane", [laneMid.step * STEP, height(laneMid.tokens) + 0.2, LANE_GAP]]
  ];
  return { solid, staticAnchors, milestonePos, centerX: (lastStep * STEP) / 2 };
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
      rule: tok("--muted-foreground"),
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

const HALO_VERTEX = /* glsl */ `
attribute vec3 position;
uniform mat4 modelViewMatrix,projectionMatrix;
varying float vLevel;
void main(){
  vLevel=position.y+0.5;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
}`;

const HALO_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uColor; uniform float uAlpha;
varying float vLevel;
void main(){
  gl_FragColor=vec4(uColor,uAlpha*mix(0.65,1.0,vLevel));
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

function buildWakeScene(gl: OGLRenderingContext, layout: ReturnType<typeof wakeLayout>) {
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
    axis: { value: [0, 0, 0] },
    haloColor: { value: [0.3, 0.59, 0.87] as Rgb }
  };
  const solidGeo = instancedBoxes(gl, layout.solid);
  const solidProgram = new Program(gl, {
    vertex: BOX_VERTEX,
    fragment: BOX_FRAGMENT,
    uniforms: { uTime: u.time, uGrow: { value: GROW_SECONDS }, uBackground: u.bg, uFog: u.fog, uAlpha: { value: 1 } }
  });
  new Mesh(gl, { geometry: solidGeo.geometry, program: solidProgram, frustumCulled: false }).setParent(scene);

  const createHighlightBox = (alpha: number, transparent: boolean) => {
    const mesh = new Mesh(gl, {
      geometry: new Box(gl, { width: 1, height: 1, depth: 1 }),
      program: new Program(gl, {
        vertex: HALO_VERTEX,
        fragment: HALO_FRAGMENT,
        transparent,
        ...(transparent && { depthWrite: false }),
        uniforms: { uColor: u.haloColor, uAlpha: { value: alpha } }
      })
    });
    mesh.setParent(scene);
    return mesh;
  };
  const haloMesh = createHighlightBox(0.24, true);
  const capMesh = createHighlightBox(1, false);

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

  return { camera, scene, u, solidGeo, haloMesh, capMesh };
}

export function createWakeRenderer(options: WakeRendererOptions): WakeRendererHandle | undefined {
  const { canvas, host, shape, milestones } = options;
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

  const layout = wakeLayout(shape, milestones);
  const { camera, scene, u, solidGeo, haloMesh, capMesh } = buildWakeScene(gl, layout);

  let paletteRoles: Record<Role, Rgb> | undefined;
  let activeIndex = Math.min(Math.max(options.initialMilestone, 0), milestones.length - 1);
  const updateHaloColor = () => {
    if (!paletteRoles) {
      return;
    }
    const m = milestones[activeIndex];
    u.haloColor.value = m?.lane === "subagent" ? paletteRoles.subagent : paletteRoles.request;
  };

  const applyPalette = () => {
    const style = getComputedStyle(document.documentElement);
    const p = readPalette((name) => style.getPropertyValue(name));
    paletteRoles = p.roles;
    paint(solidGeo, layout.solid, p.roles);
    [u.bg.value, u.grid.value, u.axis.value] = [p.background, p.grid, p.roles.rule];
    updateHaloColor();
  };
  applyPalette();
  const themeObserver = new MutationObserver(applyPalette);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

  // Cache container dimensions and scroll progress outside the animation loop to avoid DOM layout reads inside rAF.
  let [width, height, scrolled] = [1, 1, 0];
  const updateScroll = () => {
    const rect = host.getBoundingClientRect();
    scrolled = Math.min(Math.max(-rect.top / Math.max(height, 1), 0), 1);
  };
  const resize = () => {
    [width, height] = [Math.max(host.clientWidth, 1), Math.max(host.clientHeight, 1)];
    renderer.setSize(width, height);
    camera.perspective({ aspect: width / height });
    updateScroll();
  };
  resize();
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  window.addEventListener("scroll", updateScroll, { passive: true });

  const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
  const onPointer = (e: PointerEvent) =>
    void ([ptr.tx, ptr.ty] = [(e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1]);
  window.addEventListener("pointermove", onPointer, { passive: true });

  const goalOf = (index: number) => {
    const pos = layout.milestonePos[index] ?? { x: layout.centerX, h: 2, z: 0 };
    return {
      tx: layout.centerX * 0.65 + pos.x * 0.35,
      ty: 2.1 + Math.min(pos.h * 0.14, 0.9),
      tz: 0.4 + pos.z * 0.35,
      pos
    };
  };
  let goal = goalOf(activeIndex);
  const [target, pt] = [new Vec3(goal.tx, goal.ty, goal.tz), new Vec3()];
  const haloState = { x: goal.pos.x, h: goal.pos.h, z: goal.pos.z };
  const anchors: Record<AnchorId, ScreenPoint> = {
    context: { x: 0, y: 0 },
    compaction: { x: 0, y: 0 },
    lane: { x: 0, y: 0 },
    selected: { x: 0, y: 0 }
  };

  let [visible, frame, start, lastNow, ready] = [true, 0, 0, 0, false];
  const canDraw = () => visible && document.visibilityState === "visible";

  const draw = (now: number) => {
    frame = 0;
    if (gl.isContextLost()) {
      return;
    }
    start ||= now;
    const dt = lastNow > 0 ? Math.min((now - lastNow) / 1000, 0.05) : 0.016;
    lastNow = now;
    const k = 1 - Math.exp(-6.5 * dt);

    u.time.value = 0.48 + (now - start) / 1000;
    ptr.x += (ptr.tx - ptr.x) * k * 0.6;
    ptr.y += (ptr.ty - ptr.y) * k * 0.6;

    target.x += (goal.tx - target.x) * k;
    target.y += (goal.ty - target.y) * k;
    target.z += (goal.tz - target.z) * k;
    haloState.x += (goal.pos.x - haloState.x) * k;
    haloState.h += (goal.pos.h - haloState.h) * k;
    haloState.z += (goal.pos.z - haloState.z) * k;

    haloMesh.position.set(haloState.x, (haloState.h + 0.36) * 0.5 - 0.02, haloState.z);
    haloMesh.scale.set(BAR + 0.42, haloState.h + 0.36, BAR + 0.42);
    capMesh.position.set(haloState.x, haloState.h + 0.14, haloState.z);
    capMesh.scale.set(BAR + 0.24, 0.09, BAR + 0.24);

    const az = 0.42 + ptr.x * 0.08 + Math.sin(u.time.value * 0.16) * 0.03 - scrolled * 0.18;
    const el = 0.5 - ptr.y * 0.04 + scrolled * 0.22;
    const dist = (31 + scrolled * 5) * (width < height * 1.25 ? 1.38 : 1.06);
    u.fog.value = [dist - 2, dist + 24];
    camera.position.set(
      target.x + Math.sin(az) * Math.cos(el) * dist,
      target.y + Math.sin(el) * dist,
      target.z + Math.cos(az) * Math.cos(el) * dist
    );
    camera.lookAt(target);
    renderer.render({ scene, camera });

    for (const [id, pos] of layout.staticAnchors) {
      pt.set(...pos);
      camera.project(pt);
      anchors[id] = { x: (pt.x * 0.5 + 0.5) * width, y: (0.5 - pt.y * 0.5) * height };
    }
    pt.set(goal.pos.x, goal.pos.h + 0.58, goal.pos.z);
    camera.project(pt);
    anchors.selected = { x: (pt.x * 0.5 + 0.5) * width, y: (0.5 - pt.y * 0.5) * height };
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
      lastNow = 0;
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
    setMilestone(index: number) {
      const clamped = Math.min(Math.max(index, 0), milestones.length - 1);
      activeIndex = clamped;
      goal = goalOf(clamped);
      updateHaloColor();
      schedule();
    },
    dispose() {
      cancelAnimationFrame(frame);
      [frame, visible] = [0, false];
      [themeObserver, resizeObserver, visibility].forEach((o) => o.disconnect());
      window.removeEventListener("scroll", updateScroll);
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("visibilitychange", schedule);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  };
}
