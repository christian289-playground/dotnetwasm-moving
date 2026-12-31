import * as THREE from 'three';
import { createCrewView } from './crew.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createSwitch } from '../silk/switch.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';

const MAX_CONTACTS = 12;
const AMBER = 0xffb552, MINT = 0x63dfba, RED = 0xff4d48;
// 시점은 방향만 정하고 거리는 화면 크기에 맞춰 계산한다. cut은 벽을 잘라 보여 주는 높이다.
const views = [
  { eye: [.58, .62, .82], cut: 1.25 },
  { eye: [.62, 1.05, .62], cut: .62 },
  { eye: [-.42, .8, 1], cut: 0 },
  { eye: [.36, 1.02, .8], cut: .62 },
  { eye: [-.65, 1.15, .86], cut: .7 }
];

/** 장면 그리기만 맡는다. 충돌과 경로는 모두 C#에서 받는다. */
export function createStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const output = createSwitch(renderer);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.localClippingEnabled = true;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x111218);
  scene.fog = new THREE.Fog(0x111218, 11, 24);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
  scene.environmentIntensity = .3;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(36, 1, .1, 60);
  const key = new THREE.DirectionalLight(0xffdfb4, 3.6);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -.0004;
  key.shadow.normalBias = .02;
  key.shadow.radius = 5;
  Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 18 });
  const rim = new THREE.DirectionalLight(0x8b9cff, .8);
  scene.add(key, key.target, rim, rim.target, new THREE.HemisphereLight(0xc4cbff, 0x2a2420, .3));

  const ground = new THREE.Mesh(new THREE.CircleGeometry(26, 48).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x15161d, roughness: .95 }));
  ground.position.y = -.121;
  ground.receiveShadow = true;
  const grid = new THREE.GridHelper(40, 80, 0x30333f, 0x22242e);
  grid.position.y = -.119;
  scene.add(ground, grid);

  // 접촉 범위 안의 표면만 붉게 칠한다. 벽과 가구가 같은 값을 읽는다.
  const contact = {
    low: { value: Array.from({ length: MAX_CONTACTS }, () => new THREE.Vector3()) },
    high: { value: Array.from({ length: MAX_CONTACTS }, () => new THREE.Vector3()) },
    count: { value: 0 }
  };
  function finish(material, { cap = false, planks = false } = {}) {
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, { uLow: contact.low, uHigh: contact.high, uCount: contact.count });
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSpot;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvSpot = (modelMatrix * vec4(transformed, 1.)).xyz;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vSpot;
        uniform vec3 uLow[${MAX_CONTACTS}], uHigh[${MAX_CONTACTS}];
        uniform int uCount;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        ${planks ? `float row = floor(vSpot.z / .16);
        float board = floor((vSpot.x + fract(sin(row * 12.9) * 437.5) * 1.4) / 1.4);
        float tone = fract(sin(dot(vec2(row, board), vec2(41.3, 17.7))) * 4375.5);
        float seam = smoothstep(.0, .006, abs(fract(vSpot.z / .16) - .5) * -.16 + .08);
        diffuseColor.rgb *= mix(.55, .82 + tone * .42, seam);` : ''}`)
        .replace('#include <opaque_fragment>', `
        float heat = 0.;
        for (int i = 0; i < ${MAX_CONTACTS}; i++) {
          if (i >= uCount) break;
          float d = length(max(max(uLow[i] - vSpot, vSpot - uHigh[i]), 0.));
          heat = max(heat, 1. - smoothstep(.015, .11, d));
        }
        outgoingLight = mix(outgoingLight, vec3(1.6, .06, .04), heat * .92);
        ${cap ? 'if (!gl_FrontFacing) outgoingLight = vec3(.20, .17, .24);' : ''}
        #include <opaque_fragment>`);
    };
    material.customProgramCacheKey = () => `moving-${cap}-${planks}`;
    return material;
  }

  const house = new THREE.Group(), body = new THREE.Group(), trail = new THREE.Group(), ghost = new THREE.Group();
  scene.add(house, body, trail, ghost);
  const hullLines = new THREE.LineBasicMaterial({ color: MINT, transparent: true, opacity: .8 });
  const grabber = new THREE.MeshBasicMaterial({ visible: false });
  const onion = new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: .085, depthWrite: false });
  const lost = new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: .17, depthWrite: false });
  const zones = new THREE.Group(), contours = new THREE.Group();
  body.add(zones, contours);
  const wrap = finish(new THREE.MeshStandardMaterial({ color: 0xba9bff, transparent: true, opacity: .24, depthWrite: false }));
  const hands = finish(new THREE.MeshStandardMaterial({ color: 0xff78b3, transparent: true, opacity: .78, depthWrite: false }));
  const wrapEdges = new THREE.LineBasicMaterial({ color: 0xd1baff, toneMapped: false });
  const handEdges = new THREE.LineBasicMaterial({ color: 0xffacce, toneMapped: false });
  let current, packed = false, reach = 1, kind = 0, full = false, showHulls = false, landmarks = [], turned = false;
  let crewView, crewGrip = 0, fitCrew = false;

  const rings = new THREE.Group();
  scene.add(rings);
  const track = new THREE.TorusGeometry(1, .012, 8, 96);
  const hitTrack = new THREE.TorusGeometry(1, .09, 6, 64);
  const ball = new THREE.SphereGeometry(1, 20, 12);
  const SKY = 0x59d6ff;
  function overlay(geometry, color, opacity, order) {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      color, opacity, transparent: true, depthTest: false, depthWrite: false, toneMapped: false
    }));
    mesh.renderOrder = order;
    return mesh;
  }
  function dial(color) {
    const loop = overlay(track, color, .7, 8);
    const target = new THREE.Mesh(hitTrack, grabber);
    const knob = new THREE.Mesh(ball, grabber);
    const edge = overlay(ball, 0x111218, .9, 11);
    const fill = overlay(ball, color, 1, 12);
    edge.scale.setScalar(.57);
    fill.scale.setScalar(.44);
    knob.add(edge, fill);
    loop.add(target, knob);
    rings.add(loop);
    return { loop, target, knob };
  }
  const turn = dial(AMBER), tilt = dial(SKY);
  turn.loop.rotation.x = Math.PI / 2;
  // 하늘색 고리의 오른쪽 사분원에 0°(아래)부터 90°(위)까지의 범위를 표시한다.
  const arc = new THREE.TorusGeometry(1, .024, 8, 32, Math.PI / 2).rotateZ(-Math.PI / 4);
  tilt.loop.add(overlay(arc, SKY, 1, 9));
  // 손잡이의 실제 판정 폭은 화살표보다 넉넉하게 잡고 카메라 배율에 맞춰 유지한다.
  const hoist = new THREE.Mesh(new THREE.BoxGeometry(32, 52, 2), grabber);
  const arrow = new THREE.ShapeGeometry(new THREE.Shape([
    [0, 20], [8, 10], [2.5, 10], [2.5, -10], [8, -10], [0, -20],
    [-8, -10], [-2.5, -10], [-2.5, 10], [-8, 10]
  ].map(([x, y]) => new THREE.Vector2(x, y))));
  const outline = overlay(arrow, 0x111218, .95, 11);
  outline.scale.set(1.45, 1.18, 1);
  hoist.add(outline, overlay(arrow, MINT, 1, 12));
  tilt.loop.add(hoist);
  const knobs = [turn.knob, tilt.knob, hoist], tracks = [turn.target, tilt.target];
  const eyeSpace = new THREE.Vector3();
  let tiltPixels;

  function fitRings() {
    if (!current) return;
    camera.updateMatrixWorld();
    const depth = -eyeSpace.copy(body.position).applyMatrix4(camera.matrixWorldInverse).z;
    rings.visible = depth > camera.near;
    if (!rings.visible) return;
    const pixel = 2 * depth * renderer.getPixelRatio() / (canvas.height * camera.projectionMatrix.elements[5]);
    crewView?.scale(pixel);
    const flat = Math.max(reach + .16, 24 * pixel);
    const outer = flat + Math.max(.14, 14 * pixel);
    turn.loop.scale.setScalar(flat);
    // 시점을 돌려도 세우는 고리가 옆으로 눌려 사라지지 않게 한다.
    tilt.loop.quaternion.copy(camera.quaternion);
    tilt.loop.scale.setScalar(outer);
    turn.knob.scale.setScalar(14 * pixel / flat);
    tilt.knob.scale.setScalar(14 * pixel / outer);
    tiltPixels = Math.SQRT2 * outer / pixel;
    const right = (1 - eyeSpace.x * camera.projectionMatrix.elements[0] / depth) * canvas.width / (2 * renderer.getPixelRatio());
    const side = right < outer / pixel + 45 && eyeSpace.x > 0 ? -1 : 1;
    hoist.scale.setScalar(pixel / outer);
    hoist.position.x = side * (1 + 25 * pixel / outer);
  }

  const pins = new THREE.InstancedMesh(new THREE.SphereGeometry(.028, 16, 12),
    new THREE.MeshBasicMaterial({ color: RED, depthTest: false, transparent: true, opacity: .92 }), MAX_CONTACTS);
  pins.renderOrder = 10; pins.count = 0; pins.frustumCulled = false;
  const cells = new THREE.InstancedMesh(new THREE.PlaneGeometry(.04, .04).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: .72, depthWrite: false }), 9000);
  cells.count = 0; cells.frustumCulled = false;
  scene.add(pins, cells);

  function marker(text, color) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.strokeStyle = g.fillStyle = color;
    g.lineWidth = 7;
    g.setLineDash([26, 15]);
    g.beginPath(); g.arc(128, 128, 116, 0, Math.PI * 2); g.stroke();
    g.font = '700 54px system-ui, "Malgun Gothic", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 128, 132);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(.68, .68).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
    scene.add(mesh);
    return mesh;
  }
  const from = marker('출발', '#a8acc0'), to = marker('도착', '#63dfba');
  const landing = marker('계단참', '#fff0cf');
  let view = views[0].eye;

  // 휠과 빈 곳 끌기는 시점, 가구와 고리 끌기는 움직임이다. 가구 판정이 먼저 등록되어야 한다.
  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2(), level = new THREE.Plane(new THREE.Vector3(0, 1, 0)), hit = new THREE.Vector3();
  let drag, handlers = {};
  function aim(event) {
    const r = canvas.getBoundingClientRect();
    pointer.set((event.clientX - r.left) / r.width * 2 - 1, 1 - (event.clientY - r.top) / r.height * 2);
    ray.setFromCamera(pointer, camera);
  }
  function pick(event) {
    if (!current) return;
    aim(event);
    if (rings.visible) {
      const picked = ray.intersectObjects(knobs, false)[0] ?? ray.intersectObjects(tracks, false)[0];
      if (picked) {
        if (picked.object === hoist) return { mode: 'lift' };
        const vertical = picked.object === tilt.knob || picked.object === tilt.target;
        return { mode: vertical ? 'tilt' : 'turn', y: body.position.y };
      }
    }
    const found = ray.intersectObjects(zones.children, false)[0] ?? ray.intersectObjects(current.grab.children)[0];
    return found && { mode: 'move', y: found.point.y };
  }
  canvas.addEventListener('pointerdown', event => {
    if (drag || event.button || !event.isPrimary) return;
    const found = pick(event);
    if (!found) return;
    if (found.mode === 'tilt' || found.mode === 'lift') {
      // 카메라가 어느 방향이든 위로 끌면 올라간다. 들기는 화면 2 px당 1 cm다.
      drag = { id: event.pointerId, mode: found.mode, lastY: event.clientY, scale: found.mode === 'tilt' ? 90 / tiltPixels : .005 };
    } else {
      level.constant = -found.y;
      if (!ray.ray.intersectPlane(level, hit)) return;
      drag = { id: event.pointerId, mode: found.mode, x: hit.x - body.position.x, z: hit.z - body.position.z,
        last: Math.atan2(hit.x - body.position.x, hit.z - body.position.z) };
    }
    controls.enabled = false;
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = drag.scale ? 'ns-resize' : 'grabbing';
    handlers.grab?.();
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag) {
      if (event.pointerType === 'mouse' && !event.buttons) {
        const mode = pick(event)?.mode;
        canvas.style.cursor = mode === 'tilt' || mode === 'lift' ? 'ns-resize' : mode ? 'grab' : '';
      }
      return;
    }
    if (event.pointerId !== drag.id) return;
    if (drag.scale) {
      const delta = (drag.lastY - event.clientY) * drag.scale;
      drag.lastY = event.clientY;
      if (delta) handlers[drag.mode](delta);
      return;
    }
    aim(event);
    if (!ray.ray.intersectPlane(level, hit)) return;
    if (drag.mode === 'turn') {
      const angle = Math.atan2(hit.x - body.position.x, hit.z - body.position.z);
      const delta = THREE.MathUtils.euclideanModulo(angle - drag.last + Math.PI, Math.PI * 2) - Math.PI;
      drag.last = angle;
      handlers.turn?.(THREE.MathUtils.radToDeg(delta));
    } else handlers.move?.(hit.x - drag.x, hit.z - drag.z);
  });
  const release = event => {
    if (event.pointerId !== drag?.id) return;
    drag = null;
    controls.enabled = true;
    canvas.style.cursor = '';
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('lostpointercapture', release);

  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { minDistance: 2.4, maxPolarAngle: 1.45, enablePan: false });

  let queued = false;
  function draw() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      fitRings();
      output.render(scene, camera);
    });
  }
  controls.addEventListener('change', draw);
  output.mount(document.querySelector('.intro'), draw);
  controls.addEventListener('start', () => { turned = true; });

  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas.parentElement;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (turned) draw(); else stage.frame();
  }
  new ResizeObserver(resize).observe(canvas.parentElement);

  function dispose(group) {
    group.traverse(node => {
      if (!node.userData.shared) node.geometry?.dispose();
      if (node.userData.owned) node.material.dispose();
    });
    group.clear();
  }

  const pose = new THREE.Quaternion(), lean = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
  function place(target, [x, y, z, yaw, tilt]) {
    target.position.set(x, y, z);
    pose.setFromAxisAngle(Y, THREE.MathUtils.degToRad(yaw));
    lean.setFromAxisAngle(current.tiltsX ? X : Z, THREE.MathUtils.degToRad(tilt));
    target.quaternion.copy(pose).multiply(lean);
  }

  function silhouette(material) {
    const copy = new THREE.Group();
    function include(group) {
      for (const mesh of group.children) {
        const shape = new THREE.Mesh(mesh.geometry, material);
        shape.userData.shared = true;
        copy.add(shape);
      }
    }
    if (!packed) include(current.grab);
    include(zones);
    return copy;
  }

  // 가구를 바꿔도 같은 구도에서 비교하도록 모든 가구의 크기와 세우는 중의 최대 높이를 모은다.
  const framing = new THREE.Vector3();
  const stage = {
    on(events) { handlers = events; },
    draw,

    /** 충돌체 중심을 원점으로 옮긴 가구를 준비한다. */
    furniture(model, center, tiltsX) {
      const { points, counts } = model.userData.hulls;
      const root = new THREE.Group(), grab = new THREE.Group(), lines = new THREE.Group();
      model.position.set(-center[0], -center[1], -center[2]);
      model.traverse(node => {
        if (!node.isMesh) return;
        node.castShadow = node.receiveShadow = true;
        finish(node.material);
      });
      let at = 0;
      for (const count of counts) {
        const verts = [];
        for (let i = 0; i < count; i++, at += 3) verts.push(new THREE.Vector3(points[at] - center[0], points[at + 1] - center[1], points[at + 2] - center[2]));
        const geometry = new ConvexGeometry(verts);
        grab.add(new THREE.Mesh(geometry, grabber));
        lines.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 8), hullLines));
      }
      root.add(model, grab, lines);
      const size = new THREE.Box3().setFromObject(grab).getSize(new THREE.Vector3());
      framing.max(size);
      framing.y = Math.max(framing.y, Math.hypot(size.y, tiltsX ? size.z : size.x));
      return { root, grab, lines, tiltsX, size };
    },

    /** 목록에 쓸 작은 사진. 화면과 같은 모형을 그린다. */
    portrait(item) {
      const box = new THREE.Box3().setFromObject(item.root), size = box.getSize(new THREE.Vector3()).length();
      const mid = box.getCenter(new THREE.Vector3());
      const eye = new THREE.PerspectiveCamera(28, 1.25, .1, 30);
      eye.position.set(mid.x + size * 1.15, mid.y + size * .75, mid.z + size * 1.5);
      eye.lookAt(mid);
      const studio = new THREE.Scene();
      studio.environment = scene.environment;
      studio.environmentIntensity = .8;
      const lamp = new THREE.DirectionalLight(0xfff0da, 3);
      lamp.position.set(2, 4, 3);
      item.lines.visible = false;
      studio.add(lamp, item.root);
      renderer.setPixelRatio(1);
      renderer.setSize(200, 160, false);
      renderer.setClearColor(0, 0);
      renderer.render(studio, eye);
      const url = canvas.toDataURL();
      studio.remove(item.root);
      resize();
      return url;
    },

    select(item) {
      if (current) body.remove(current.root);
      current = item;
      item.lines.visible = showHulls;
      body.add(item.root);
    },

    /** C#의 충돌 상자를 그대로 사용한다. 앞 세 값은 손 여유를 포함한 외곽 치수다. */
    handling(data, enclosed, grip) {
      fitCrew = crewGrip !== grip;
      crewGrip = grip;
      dispose(zones);
      dispose(contours);
      packed = enclosed;
      reach = Math.max(data[0], data[1], data[2]) / 2;
      for (let i = 3; i < data.length; i += 6) {
        const x = data[i], y = data[i + 2], z = data[i + 4];
        const w = data[i + 1] - x, h = data[i + 3] - y, d = data[i + 5] - z;
        const geometry = new THREE.BoxGeometry(w, h, d).translate(x + w / 2, y + h / 2, z + d / 2);
        const film = enclosed && i === 3;
        zones.add(new THREE.Mesh(geometry, film ? wrap : hands));
        contours.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry), film ? wrapEdges : handEdges));
      }
      draw();
    },

    workers(data) {
      if (data && !crewView) crewView = createCrewView(scene);
      crewView?.show(data);
    },

    /** Sculta가 만든 집을 단면으로 자른 아래쪽과 비쳐 보이는 위쪽으로 그린다. */
    house(model, nextKind, stairShape) {
      dispose(house);
      kind = nextKind;
      landing.visible = false;
      const stairs = kind === 2;
      view = stairs && stairShape === 2 ? [.55, 1.25, .85] : stairs && stairShape === 3 ? [-.46, 1.16, 1] : views[kind].eye;
      const planes = full || stairs ? [] : [new THREE.Plane(new THREE.Vector3(0, -1, 0), views[kind].cut)];
      const above = planes.map(p => p.clone().negate());
      model.updateMatrixWorld(true);
      const meshes = [];
      model.traverse(node => node.isMesh && meshes.push(node));
      for (const mesh of meshes) {
        const name = mesh.name + mesh.parent.name, base = mesh.material;
        const cuts = /walls/.test(name), roof = /ceiling/.test(name), beam = /beam/.test(name);
        // Sculta는 여러 계단·기둥에 같은 메시를 쓴다. 도형을 바꾸지 않고 각 노드의 변환을 보존한다.
        const landmark = /stairs|platform|landing|rail|frame|leaf|floor_cabin/.test(name);
        if (/landing/.test(name)) {
          const box = new THREE.Box3().setFromObject(mesh);
          box.getCenter(landing.position);
          landing.position.y = box.max.y + .012;
          landing.visible = true;
        }
        if (!roof && !(stairs && cuts && !full)) {
          const solid = new THREE.Mesh(mesh.geometry, finish(base.clone(), { cap: cuts, planks: /floor|platform|landing/.test(name) }));
          if (cuts) Object.assign(solid.material, { side: THREE.DoubleSide, clippingPlanes: planes, clipShadows: true, shadowSide: THREE.DoubleSide });
          solid.castShadow = !/floor/.test(name);
          solid.receiveShadow = true;
          solid.userData.owned = true;
          solid.userData.wall = cuts;
          solid.userData.landmark = landmark;
          solid.applyMatrix4(mesh.matrixWorld);
          house.add(solid);
        }
        if (roof || cuts && !full) {
          const veil = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: beam ? AMBER : 0xaeb2e8, transparent: true,
            opacity: beam ? .18 : roof ? .022 : .045, depthWrite: false, clippingPlanes: roof ? [] : above, clipIntersection: true }));
          const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 20), new THREE.LineBasicMaterial({ color: beam ? AMBER : 0x9da3d8,
            transparent: true, opacity: beam ? .75 : roof || stairs ? .16 : .34, clippingPlanes: roof ? [] : above, clipIntersection: true }));
          veil.userData.owned = edges.userData.owned = true;
          veil.userData.landmark = beam;
          veil.applyMatrix4(mesh.matrixWorld);
          edges.applyMatrix4(mesh.matrixWorld);
          house.add(veil, edges);
        }
        base.dispose();
      }
      draw();
    },

    /** 출발지와 도착지, 통로가 수치판과 결과창 사이에 모두 들어오게 맞춘다. */
    frame() {
      if (!landmarks.length) return;
      turned = false;
      const target = new THREE.Box3().setFromPoints(landmarks).getCenter(new THREE.Vector3());
      const eye = new THREE.Vector3(...view).normalize(), p = new THREE.Vector3();
      const h = canvas.clientHeight, w = canvas.clientWidth;
      const top = 1 - 2 * Math.min(165, h * .23) / h;
      // 작은 화면에서는 결과 문구가 여러 줄이 되어 계단참을 가리지 않도록 자리를 남긴다.
      const bottom = -1 + 2 * ((w < 340 ? 168 : w < 660 ? 142 : 112) + (crewGrip ? 26 : 0)) / h;
      const span = w < 660 ? 1.76 : 1.9;
      let distance = 8;
      for (let i = 0; i < 14; i++) {
        camera.position.copy(target).addScaledVector(eye, distance);
        camera.lookAt(target);
        camera.updateMatrixWorld();
        let l = 9, r = -9, b = 9, t = -9;
        for (const mark of landmarks) {
          p.copy(mark).project(camera);
          l = Math.min(l, p.x); r = Math.max(r, p.x); b = Math.min(b, p.y); t = Math.max(t, p.y);
        }
        const tall = distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        target.addScaledVector(p.setFromMatrixColumn(camera.matrixWorld, 0), (l + r) / 2 * tall * camera.aspect);
        target.addScaledVector(p.setFromMatrixColumn(camera.matrixWorld, 1), ((b + t) / 2 - (top + bottom) / 2) * tall);
        distance *= Math.max((r - l) / span, (t - b) / (top - bottom));
      }
      controls.maxDistance = distance * 1.8;
      controls.target.copy(target);
      camera.position.copy(target).addScaledVector(eye, distance);
      scene.fog.near = distance * 1.25;
      scene.fog.far = distance * 2.6;
      const mid = new THREE.Box3().setFromPoints(landmarks).getCenter(p);
      key.position.set(mid.x + 2.6, 7.5, mid.z + 2.2);
      key.target.position.set(mid.x, 0, mid.z);
      rim.position.set(mid.x - 4, 3.5, mid.z - 5);
      rim.target.position.set(mid.x, 0, mid.z);
      controls.update();
      draw();
    },

    ends(start, goal) {
      from.position.set(start[0], start[1] + .008, start[2]);
      to.position.set(goal[0], goal[1] + .008, goal[2]);
      landmarks = [];
      const wall = new THREE.Box3();
      for (const mesh of house.children) {
        if (kind === 1 && mesh.userData.wall) wall.expandByObject(mesh);
        if (!mesh.userData.landmark) continue;
        const { min, max } = new THREE.Box3().setFromObject(mesh);
        for (const x of [min.x, max.x])
          for (const z of [min.z, max.z]) landmarks.push(new THREE.Vector3(x, min.y, z), new THREE.Vector3(x, max.y, z));
      }
      if (kind === 1) landmarks.push(new THREE.Vector3(wall.max.x, 0, wall.max.z));
      if (landing.visible) landmarks.push(landing.position.clone().addScaledVector(Y, framing.y));
      const side = crewGrip ? reach + .66 : 0;
      const w = Math.max(framing.x / 2, side), d = Math.max(framing.z / 2, side);
      for (const [x, y, z] of [start, goal])
        for (const dx of [-w, w])
          for (const dz of [-d, d])
            landmarks.push(new THREE.Vector3(x + dx, y, z + dz), new THREE.Vector3(x + dx, y + framing.y, z + dz));
      if (fitCrew && !turned) stage.frame();
      fitCrew = false;
    },

    pose(state) {
      place(body, state);
      const yaw = THREE.MathUtils.degToRad(state[3]);
      const lean = THREE.MathUtils.degToRad(state[4] - 45);
      rings.position.copy(body.position);
      turn.knob.position.set(Math.sin(yaw), Math.cos(yaw), 0);
      tilt.knob.position.set(Math.cos(lean), Math.sin(lean), 0);
      draw();
    },

    contacts(boxes) {
      const n = Math.min(boxes.length / 6, MAX_CONTACTS), m = new THREE.Matrix4();
      contact.count.value = pins.count = n;
      for (let i = 0; i < n; i++) {
        const [x0, x1, y0, y1, z0, z1] = boxes.slice(i * 6, i * 6 + 6);
        contact.low.value[i].set(x0, y0, z0);
        contact.high.value[i].set(x1, y1, z1);
        pins.setMatrixAt(i, m.makeTranslation((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2));
      }
      pins.instanceMatrix.needsUpdate = true;
      draw();
    },

    /** 탐색이 닿은 칸. 노랑은 출발지 쪽, 초록은 목적지 쪽이다. */
    reached(rows) {
      const n = Math.min(rows.length / 5, cells.instanceMatrix.count), m = new THREE.Matrix4(), c = new THREE.Color();
      cells.count = n;
      for (let i = 0; i < n; i++) {
        const [x, y, z, a, b] = rows.slice(i * 5, i * 5 + 5);
        cells.setMatrixAt(i, m.makeTranslation(x, y + .012, z));
        cells.setColorAt(i, c.set(a >= b ? AMBER : MINT).multiplyScalar(.3 + .7 * Math.min(1, Math.max(a, b) / 60)));
      }
      cells.instanceMatrix.needsUpdate = true;
      if (cells.instanceColor) cells.instanceColor.needsUpdate = true;
      draw();
    },

    path(rows) {
      const points = [];
      for (let i = 0; i < rows.length; i += 6) {
        const p = new THREE.Vector3(rows[i + 1], rows[i + 2], rows[i + 3]);
        if (!points.length || p.distanceTo(points.at(-1)) > .004) points.push(p);
      }
      if (points.length > 1) {
        const line = new THREE.CurvePath();
        for (let i = 1; i < points.length; i++) line.add(new THREE.LineCurve3(points[i - 1], points[i]));
        const tube = new THREE.Mesh(new THREE.TubeGeometry(line, points.length * 2, .011, 8),
          new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: .85, depthTest: false }));
        tube.renderOrder = 7;
        tube.userData.owned = true;
        trail.add(tube);
      }
      const length = rows.at(-6);
      for (let k = 1, i = 0; k < 9; k++) {
        while (rows[i] < length * k / 9) i += 6;
        const copy = silhouette(onion);
        place(copy, rows.slice(i + 1, i + 6));
        trail.add(copy);
      }
      draw();
    },

    ghost(state) {
      const copy = silhouette(lost);
      place(copy, state);
      ghost.add(copy);
      draw();
    },

    clear() {
      dispose(trail);
      dispose(ghost);
      cells.count = 0;
      stage.contacts([]);
    },

    hulls(visible) { showHulls = visible; if (current) current.lines.visible = visible; draw(); },
    walls(visible) { full = visible; },

    /** 화면에서 볼 때의 앞·오른쪽을 가장 가까운 축으로 맞춘다. */
    heading() {
      const d = camera.getWorldDirection(new THREE.Vector3());
      return Math.abs(d.x) > Math.abs(d.z) ? [Math.sign(d.x), 0] : [0, Math.sign(d.z)];
    },

    /** 자동 검사에서 가구와 고리를 실제로 집을 화면 좌표. */
    screen(which) {
      const target = which === 'lift' ? hoist : which === 'tilt' ? tilt.knob : which === 'knob' ? turn.knob : body;
      const p = target.getWorldPosition(new THREE.Vector3()).project(camera), r = canvas.getBoundingClientRect();
      return [r.left + (p.x + 1) / 2 * r.width, r.top + (1 - p.y) / 2 * r.height];
    }
  };
  return stage;
}
