import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { loadSculta } from 'sculta-3d/edge';
import { Matrix4, Quaternion, Vector3 } from 'three';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const status = document.querySelector('#status');
let engine;

export async function boot() {
  const url = import.meta.resolve('./_framework/dotnet.js');
  const [{ dotnet }, cad] = await Promise.all([
    import(url), loadSculta(fetch(new URL('./sculta.wasm', import.meta.url)))
  ]);
  engine = cad;
  const runtime = await dotnet.create();
  const exports = await runtime.getAssemblyExports(runtime.getConfig().mainAssemblyName);
  document.querySelector('#runtime').textContent = exports.Host.Runtime();
  return { exports, runtime };
}

// One session per shape: edits never share a part name or an undo history.
export function generate(code) {
  const session = engine.createSession();
  try {
    const result = session.eval(code, { strict: true });
    if (!result.ok) throw new Error(result.text);
    return { bytes: session.exportSceneBytes(), parts: result.parts };
  } finally {
    session.free();
  }
}

export async function part(code) {
  const { bytes } = generate(code);
  return (await loader.parseAsync(bytes.buffer, '')).scene;
}

export async function model(name) {
  const gltf = await loader.loadAsync(`./models/${name}.glb`);
  gltf.scene.userData.hulls = await hulls(gltf);
  return gltf.scene;
}

// SimReady colliders: convex hull vertices per rigid body, moved into the model's own frame.
// They are metric already; a node's scale only undoes the mesh quantization.
async function hulls({ scene, parser }) {
  const points = [], counts = [], bodies = [], v = new Vector3(), frame = new Matrix4();
  scene.updateMatrixWorld(true);
  scene.traverse(node => node.userData.collisionHulls && bodies.push(node));
  for (const node of bodies) {
    const { bufferView, byteOffset, counts: sizes } = node.userData.collisionHulls;
    const total = sizes.reduce((a, b) => a + b);
    const data = new Float32Array(await parser.getDependency('bufferView', bufferView), byteOffset, total * 3);
    frame.compose(node.getWorldPosition(new Vector3()), node.getWorldQuaternion(new Quaternion()), new Vector3(1, 1, 1));
    for (let i = 0; i < total; i++) points.push(...v.fromArray(data, i * 3).applyMatrix4(frame));
    counts.push(...sizes);
  }
  return { points, counts };
}

export function ready(message = '실행 준비 완료') {
  status.textContent = message;
  document.body.dataset.state = 'ready';
}

export function fail(error) {
  console.error(error);
  status.textContent = `불러오기 실패: ${error.message || error}`;
  document.body.dataset.state = 'error';
}
