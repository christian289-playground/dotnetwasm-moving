import * as THREE from 'three';

// Crew.Frame: 상태·무게·힘·무게중심·인원, 이어서 사람마다 하중과 신체 선분 14개.
const HEADER = 7, PARTS = 14, STRIDE = 6 + 7 * PARTS;
const colors = [0x49bdff, 0xffaf48, 0x69e2bd, 0xc3a1ff];
const letters = 'ABCD';
const skin = 0xc48a65, trousers = 0x263553, boots = 0x22232c, warning = 0xff554f;

export const faults = [
  null,
  ['작업자의 팔이 닿지 않습니다', '손을 잡는 높이와 팔 길이를 확인하세요.'],
  ['작업자의 팔이 걸립니다', '손 위치나 운반 방향을 바꿔 보세요.'],
  ['작업자의 몸이 걸립니다', '어깨 너비와 머리 위 공간, 발밑을 확인하세요.'],
  ['작업자가 디딜 공간이 없습니다', '발이 바닥을 벗어나거나 양발의 높이 차가 너무 큽니다.'],
  ['무게중심을 지탱할 수 없습니다', '무게중심이 손으로 받칠 수 있는 범위를 벗어납니다. 손 위치나 기울기를 바꿔 보세요.'],
  ['작업자 하중이 설정 한도를 넘습니다', '짐을 나누거나 인원과 잡는 위치를 바꿔 보세요.'],
  ['작업자끼리 겹칩니다', '작업 인원이나 잡는 면을 바꿔 보세요.'],
  ['작업자의 팔이 짐과 겹칩니다', '현재 손 위치를 유지하면서 더 기울일 수 없습니다.']
];

export function createCrewView(scene) {
  const root = new THREE.Group();
  scene.add(root);
  const material = new THREE.MeshStandardMaterial({ roughness: .73 });
  const tubes = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 12), material, 4 * PARTS);
  const spheres = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 10), material, 4 * (PARTS * 2 + 4));
  root.add(tubes, spheres);
  for (const batch of [tubes, spheres]) {
    batch.castShadow = batch.receiveShadow = true;
    batch.frustumCulled = false;
    batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }
  const a = new THREE.Vector3(), b = new THREE.Vector3(), direction = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0), transform = new THREE.Object3D(), color = new THREE.Color();
  function add(batch, tint) {
    transform.updateMatrix();
    batch.setMatrixAt(batch.count, transform.matrix);
    batch.setColorAt(batch.count++, color.setHex(tint));
  }
  function oval(position, width, height, tint) {
    transform.position.copy(position);
    transform.quaternion.identity();
    transform.scale.set(width, height, width);
    add(spheres, tint);
  }
  function badge(text, tint) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    const g = canvas.getContext('2d');
    g.beginPath(); g.arc(48, 48, 42, 0, 2 * Math.PI);
    g.fillStyle = '#12151f'; g.fill();
    g.strokeStyle = `#${color.setHex(tint).getHexString()}`; g.lineWidth = 7; g.stroke();
    g.fillStyle = '#ffffff'; g.font = 'bold 58px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 48, 48);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, toneMapped: false }));
    sprite.renderOrder = 7;
    root.add(sprite);
    return sprite;
  }
  const labels = colors.map((tint, i) => badge(letters[i], tint));
  const center = new THREE.Mesh(new THREE.SphereGeometry(.04, 14, 10),
    new THREE.MeshBasicMaterial({ color: 0xff477b, depthTest: false, transparent: true, toneMapped: false }));
  center.renderOrder = 7;
  root.add(center);

  return {
    show(data) {
      root.visible = !!data;
      if (!data) return;
      center.position.fromArray(data, 3);
      tubes.count = spheres.count = 0;
      for (let i = 0; i < labels.length; i++) {
        const label = labels[i];
        label.visible = i < data[6];
        if (!label.visible) continue;
        const start = HEADER + i * STRIDE, fault = data[start];
        const shirt = fault ? warning : colors[i];
        for (let j = 0, at = start + 6; j < PARTS; j++, at += 7) {
          a.fromArray(data, at); b.fromArray(data, at + 3);
          const r = data[at + 6];
          const tint = j === 0 ? skin : j >= 12 ? boots : j >= 8 || j === 3 ? trousers : shirt;
          direction.subVectors(b, a);
          transform.position.lerpVectors(a, b, .5);
          transform.scale.set(r, direction.length(), r);
          transform.quaternion.setFromUnitVectors(up, direction.normalize());
          add(tubes, tint);
          oval(a, r, r, tint);
          oval(b, r, r, j === 5 || j === 7 ? 0x383540 : tint);
          if (j === 0) {
            label.position.copy(b); label.position.y += .31;
            b.y += .04;
            oval(b, .116, .087, 0xffc051);
            b.y -= .022;
            b.x -= data[start + 4] * .024; b.z -= data[start + 5] * .024;
            oval(b, .13, .016, 0xffb230);
          }
          if (j === 1) {
            a.lerp(b, .62);
            oval(a, r * 1.04, .028, 0xe7f59e);
          }
        }
      }
      for (const batch of [tubes, spheres]) {
        batch.instanceMatrix.needsUpdate = true;
        batch.instanceColor.needsUpdate = true;
      }
    },
    scale(pixel) {
      if (!root.visible) return;
      for (const label of labels) if (label.visible) label.scale.setScalar(23 * pixel);
      center.scale.setScalar(Math.max(1, pixel * 115));
    }
  };
}

export function showLoads(data, stopped, rated) {
  const row = document.querySelector('#crew-readout'), list = document.querySelector('#worker-loads');
  row.parentElement.hidden = !data;
  if (!data) return;
  row.parentElement.classList.toggle('unrated', !rated);
  document.querySelector('#crew-stats').classList.toggle('unrated', !rated);
  const count = data[6], issue = data[0] || stopped;
  if (list.children.length !== count) {
    list.replaceChildren();
    for (let i = 0; i < count; i++) {
      const card = document.createElement('div'), name = document.createElement('b');
      name.textContent = letters[i];
      name.style.color = `#${colors[i].toString(16)}`;
      card.append(name, document.createElement('output'), document.createElement('small'));
      list.append(card);
    }
  }
  let peak = 0;
  for (let i = 0; i < count; i++) {
    const n = HEADER + i * STRIDE, left = data[n + 1], right = data[n + 2];
    const card = list.children[i];
    const kgf = left + right;
    peak = Math.max(peak, kgf);
    card.classList.toggle('fault', data[n] !== 0);
    const load = left < 0 ? '평형 불가' : `${kgf.toFixed(1)} kgf`;
    const detail = left < 0 ? '손 위치 확인' : `두 손 ${left.toFixed(2)} / ${right.toFixed(2)} kgf`;
    const note = `${detail} · 팔 뻗기 ${(data[n + 3] * 100).toFixed(0)} cm`;
    if (card.children[1].textContent !== load) card.children[1].textContent = load;
    if (card.lastChild.textContent !== note) card.lastChild.textContent = note;
  }
  const summary = `총 ${Number(data[1].toFixed(3))} kg · ${data[2].toFixed(1)} N · ${count}명`;
  const total = document.querySelector('#total-load');
  if (total.textContent !== summary) total.textContent = summary;
  row.classList.toggle('fault', !!issue);
  const label = issue ? faults[issue][0] : `${count}명 · 현재 최대 ${peak.toFixed(1)} kgf${rated ? '' : ' · 한도 미설정'}`;
  if (row.textContent !== label) row.textContent = label;
}
