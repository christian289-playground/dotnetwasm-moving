import { Vector3 } from 'three';
import { boot, fail, generate, model, part, ready } from './lab.js';
import { createStage } from './stage.js';

const $ = selector => document.querySelector(selector);
const cm = (metres, digits = 1) => (metres * 100).toFixed(digits);
const FOUND = 2, STUCK = 4;
const TABLE = 2, CORNER = 1;

const furniture = [
  { file: 'warehouse_chair_office_amf_black_a01', name: '사무용 의자', tiltsX: true },
  { file: 'cabinet_file_a02', name: '서류 캐비닛', tiltsX: true },
  { file: 'table_metal_stainless_a03', name: '스테인리스 탁자', tiltsX: false },
  { file: 'box_cardboard_a01', name: '종이 상자', tiltsX: false }
];
const passages = [
  { name: '방문', width: '문 안쪽 폭', wide: .25, second: { label: '문 높이', min: 185, max: 225, value: 210 } },
  { name: 'ㄱ자 복도', width: '복도 폭', wide: .5, second: { label: '천장 높이', min: 205, max: 270, value: 240 } },
  { name: '계단', width: '계단 폭', wide: .4, second: { label: '한 단 높이', min: 14, max: 21, value: 17 } },
  { name: '복도 옆방', width: '문 안쪽 폭', wide: .35, second: { label: '복도 폭', min: 80, max: 170, value: 120 } }
];

const ui = {
  width: $('#width'), second: $('#second'), yaw: $('#yaw'), tilt: $('#tilt'), lift: $('#lift'),
  verdict: $('#verdict'), detail: $('#detail'), plan: $('#plan'), measure: $('#measure'), stop: $('#stop'),
  stand: $('#stand'), planHere: $('#plan-here'),
  seek: $('#seek'), play: $('#play'), upright: $('#upright'), ladder: $('#ladder')
};
let Mover, stage, item = TABLE, kind = CORNER, state, code = '', bytes;
let job = 0, playing = 0, length = 0;
let measured = null;

function triangles(mesh) {
  const { index, attributes: { position } } = mesh.geometry, v = new Vector3(), out = [];
  for (let i = 0; i < index.count; i++) out.push(...v.fromBufferAttribute(position, index.getX(i)).applyMatrix4(mesh.matrixWorld));
  return out;
}

function surface(root) {
  const v = new Vector3(), out = [];
  root.updateMatrixWorld(true);
  root.traverse(node => {
    if (!node.isMesh) return;
    const p = node.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) out.push(...v.fromBufferAttribute(p, i).applyMatrix4(node.matrixWorld));
  });
  return out;
}

/** C#이 쓴 코드로 Sculta가 입체를 만들고, 그 삼각형을 다시 C#의 충돌 판정에 넘긴다. */
async function construct(width) {
  const source = Mover.Design(kind, width, ui.second.value / 100);
  const house = await part(source);
  house.updateMatrixWorld(true);
  house.traverse(node => {
    if (node.isMesh && !/floor/.test(node.name + node.parent.name)) Mover.AddSolid(triangles(node));
  });
  return { house, source };
}

const pause = () => new Promise(resolve => setTimeout(resolve));

function say(tone, title, detail = '', action) {
  document.body.dataset.result = tone;
  ui.verdict.textContent = title;
  ui.detail.textContent = detail;
  ui.stand.hidden = action !== ui.stand;
  ui.planHere.hidden = action !== ui.planHere;
  if (action === ui.planHere) ui.planHere.textContent = ui.upright.checked ? '여기서 경로 찾기' : '기울기 허용 후 찾기';
}

function show(next) {
  state = next;
  const [x, y, z, yaw, tilt, lift, clearance, blocked] = state;
  stage.pose([x, y, z, yaw, tilt]);
  const turn = ((yaw + 180) % 360 + 360) % 360 - 180;
  ui.yaw.value = turn;
  ui.tilt.value = tilt;
  ui.lift.value = lift * 100;
  $('#yaw-out').textContent = `${Math.round(turn)}°`;
  $('#tilt-out').textContent = `${Math.round(tilt)}°`;
  $('#lift-out').textContent = `${Math.round(lift * 100)} cm`;
  $('#clearance').textContent = clearance >= 1 ? '100+' : cm(clearance);
  $('#gauge').style.setProperty('--fill', Math.min(1, clearance / .3));
  $('#gauge').classList.toggle('touching', !!blocked);
  $('#touch').textContent = blocked ? '벽에 닿았습니다' : '가장 가까운 벽까지';
}

/** 진행 중인 탐색과 재생을 멈추고 지난 결과를 지운다. */
function halt(keepPath = false) {
  job++;
  playing = 0;
  ui.play.textContent = '재생';
  busy(false);
  if (keepPath) return;
  length = 0;
  $('#timeline').hidden = true;
  stage.clear();
}

function busy(on) {
  document.body.classList.toggle('busy', on);
  ui.plan.hidden = on;
  ui.stop.hidden = !on;
  ui.measure.disabled = on;
}

let building, stale = false, reframe = false;
/** 슬라이더를 끄는 동안에는 마지막 치수만 만든다. */
function rebuild(frame = false) {
  halt();
  ui.stand.hidden = ui.planHere.hidden = true;
  stale = true;
  reframe ||= frame;
  return building ??= (async () => {
    try {
      while (stale) {
        stale = false;
        const spec = passages[kind], built = await construct(ui.width.value / 100);
        const slope = kind === 2 ? ui.second.value / 27 : 0;
        code = built.source;
        bytes = null;
        $('#code').textContent = code;
        stage.house(built.house, kind, slope, kind === 2 ? 7 * ui.second.value / 100 : 0);
        const next = Mover.Apply(item), [start, goal] = pairs(Mover.Ends());
        stage.ends(start, goal);
        show(next);
        $('#solids').textContent = `${Mover.Boxes().length / 6}개`;
        $('#width-out').textContent = `${ui.width.value} cm`;
        $('#second-out').textContent = `${ui.second.value} cm`;
        $('#dimension').textContent = `${spec.name} · ${spec.width} ${ui.width.value} cm`;
        if (reframe) stage.frame();
        reframe = false;
        idle();
      }
    } finally { building = null; }
  })();
}
const pairs = a => [a.slice(0, 3), a.slice(3, 6)];

function tableCorner() {
  return item === TABLE && kind === CORNER && ui.width.valueAsNumber >= furniture[item].size[1];
}

function idle() {
  if (tableCorner()) {
    const [length, depth, height] = furniture[item].size;
    if (state[4] === 90) {
      say('', '탁자를 세웠습니다', '직접 끌거나 경로를 찾아보세요.', ui.planHere);
    } else {
      say('', '탁자의 긴 쪽을 위로 세워 보세요', `필요한 바닥 공간 ${length}×${depth} → ${height}×${depth} cm`, ui.stand);
    }
    return;
  }
  say('', '직접 옮기거나 경로를 찾아보세요', '가구를 끌면 움직이고, 노란 고리의 손잡이를 끌면 돕니다.');
}

function stand() {
  halt();
  const id = job, from = state[4], start = performance.now();
  const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : (90 - from) * 10;
  say('working', '탁자를 세우는 중');
  requestAnimationFrame(function step(now) {
    if (id !== job) return;
    const t = duration ? Math.min(1, Math.max(0, (now - start) / duration)) : 1;
    move({ tilt: from + (90 - from) * t });
    if (state[7]) {
      say('blocked', '이 자리에서는 더 세울 수 없습니다', '벽에서 조금 떼거나 든 높이를 낮춰 보세요.', ui.stand);
    } else if (t < 1) requestAnimationFrame(step);
    else idle();
  });
}

const conditions = () => [item, kind, ui.second.value, ui.upright.checked].join();

/** 현재 조건에서 이미 확인한 폭만 눈금으로 보여 준다. */
function ladder() {
  const known = measured?.key === conditions() ? measured : null;
  const { min, max } = ui.width;
  ui.ladder.replaceChildren(...(known?.probes ?? []).map(({ width, ok }) => {
    const tick = document.createElement('i');
    tick.className = ok ? 'pass' : 'block';
    tick.style.left = `${(width * 100 - min) / (max - min) * 100}%`;
    tick.title = `${cm(width, 0)} cm ${ok ? '통과' : '막힘'}`;
    return tick;
  }));
  $('#minimum').textContent = known?.minimum ? `약 ${cm(known.minimum, 0)} cm` : '—';
}

async function search(id, each) {
  let status = 0, painted = 0;
  while (status < FOUND) {
    status = Mover.Step(24);
    if (performance.now() - painted > 120 || status >= FOUND) { each?.(); painted = performance.now(); }
    await pause();
    if (id !== job) return null;
  }
  return status;
}

async function plan() {
  await building;
  halt();
  const id = job;
  busy(true);
  say('working', '경로를 찾는 중', '출발지와 도착지 양쪽에서 갈 수 있는 자세를 넓히고 있습니다.');
  await pause();
  Mover.Plan(ui.upright.checked);
  const status = await search(id, () => {
    stage.reached(Mover.Reached());
    ui.detail.textContent = `자세 ${Mover.Visited().toLocaleString()}개 확인`;
  });
  if (status === null) return;
  busy(false);
  const retry = tableCorner() && !ui.upright.checked ? ui.planHere : undefined;
  if (status === STUCK) {
    say('blocked', '지금 자세에서는 움직일 틈이 없습니다', '처음 위치로 되돌리거나 벽에서 조금 떨어뜨려 주세요.', retry);
  } else if (status === FOUND) {
    const [clear, least, checks, moves] = Mover.VerifyPath();
    if (!clear) throw new Error('찾은 경로가 연속 충돌 검사를 통과하지 못했습니다.');
    const rows = Mover.Path();
    length = rows.at(-6);
    ui.seek.max = length;
    ui.seek.value = 0;
    stage.path(rows);
    $('#timeline').hidden = false;
    say('found', `${ui.width.value} cm에서 통과할 수 있습니다`, `동작 ${moves}개 · 가장 좁은 순간 여유 ${cm(least)} cm · 연속 검사 ${checks.toLocaleString()}회`);
    play();
  } else {
    const nearest = Mover.ShowNearest();
    stage.ghost(nearest);
    stage.contacts(Mover.Contacts());
    const hint = retry ? '탁자를 세워서 다시 찾아보세요.' : `자세 ${Mover.Visited().toLocaleString()}개 확인`;
    say('blocked', `${ui.width.value} cm에서는 길을 찾지 못했습니다`, `${hint} · 붉은 형상은 도착지에 가장 가까이 간 위치`, retry);
  }
}

/** 통과하는 폭과 막히는 폭 사이를 1 cm까지 좁힌다. 폭마다 Sculta로 새 통로를 만든다. */
async function measure() {
  await building;
  halt();
  const id = job, key = conditions(), tilt = ui.upright.checked, probes = [];
  measured = { key, probes };
  ladder();
  busy(true);
  const least = +ui.width.min, most = +ui.width.max;
  const thin = Math.round(Mover.Thinnest(item, tilt) * 100);
  const clamp = v => Math.min(most, Math.max(least, v));
  async function passes(width) {
    say('working', '최소 폭을 재는 중', `${probes.length + 1}번째 · 폭 ${width} cm 시험`);
    await construct(width / 100);
    if (id !== job) return null;
    Mover.PlanDraft(item, tilt);
    const status = await search(id);
    if (status === null) return null;
    probes.push({ width: width / 100, ok: status === FOUND });
    ladder();
    return status === FOUND;
  }
  let low = least - 1, high, width = clamp(thin + 4);
  while (high === undefined) {
    const ok = await passes(width);
    if (ok === null) return;
    if (ok) high = width;
    else {
      low = width;
      if (width === most) break;
      width = clamp(width + 16);
    }
  }
  while (high - low > 1) {
    // 대개 가장 얇은 쪽 바로 아래에서 막히므로 첫 구간은 그 근처부터 가른다.
    const middle = low < least && high - low > 16 ? high - 8 : Math.floor((low + high) / 2);
    const ok = await passes(clamp(middle));
    if (ok === null) return;
    if (ok) high = middle; else low = middle;
  }
  busy(false);
  if (high === undefined) {
    say('blocked', `${most} cm에서도 길을 찾지 못했습니다`, `폭 ${probes.length}가지를 시험했습니다. 다른 치수나 기울기 허용을 바꿔 보세요.`);
    return;
  }
  measured.minimum = high / 100;
  ladder();
  say('found', `최소 통과 폭은 약 ${high} cm입니다`, low < least
    ? `조절 범위의 최솟값에서도 통과합니다. 폭 ${probes.length}가지 시험`
    : `${low} cm에서는 막혔습니다. 폭 ${probes.length}가지 시험 · 위치 5 cm, 회전 15° 격자 기준`);
}

function preset(wide) {
  const known = measured?.key === conditions() && measured.minimum;
  const thin = Mover.Thinnest(item, ui.upright.checked);
  const width = wide ? (known ? known + .12 : thin + passages[kind].wide) : (known ? known - .04 : thin - .13);
  ui.width.value = Math.round(width * 100);
  return rebuild().then(plan);
}

function move({ x = state[0], z = state[2], yaw = state[3], tilt = state[4], lift = state[5] }) {
  const wasStanding = state[4] === 90;
  const next = Mover.MoveTo(x, z, yaw, tilt, lift);
  show(next);
  stage.contacts(Mover.Contacts());
  if (wasStanding !== (next[4] === 90) && !document.body.dataset.result) idle();
}

/** 손으로 움직이기 시작하면 지난 경로는 더 이상 맞지 않는다. */
function takeOver() {
  if (document.body.classList.contains('busy') || length || document.body.dataset.result) { halt(); idle(); }
}

function play() {
  if (+ui.seek.value >= length - 1e-6) ui.seek.value = 0;
  const id = playing = performance.now() + Math.random();
  let before = performance.now(), at = +ui.seek.value;
  ui.play.textContent = '멈춤';
  stage.contacts([]);
  requestAnimationFrame(function step(now) {
    if (playing !== id) return;
    at = Math.min(length, at + Math.max(0, Math.min(now - before, 60)) / 1000 * .85);
    before = now;
    follow(at);
    if (at >= length) { playing = 0; ui.play.textContent = '다시 재생'; } else requestAnimationFrame(step);
  });
}

function follow(at) {
  ui.seek.value = at;
  show(Mover.Follow(at));
  $('#progress').textContent = `${Math.round(at / length * 100)}%`;
}

function keyboard() {
  const held = new Set(), actions = {
    ArrowUp: 'ahead', KeyW: 'ahead', ArrowDown: 'back', KeyS: 'back', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
    KeyQ: 'ccw', KeyE: 'cw', KeyR: 'up', KeyF: 'down', PageUp: 'raise', PageDown: 'lower'
  };
  let before = 0;
  function step(now) {
    if (!held.size) { before = 0; return; }
    const dt = Math.min(.05, before ? (now - before) / 1000 : .016);
    before = now;
    const has = name => held.has(name) ? 1 : 0, [fx, fz] = stage.heading();
    const ahead = (has('ahead') - has('back')) * dt * .8, right = (has('right') - has('left')) * dt * .8;
    move({
      x: state[0] + fx * ahead - fz * right, z: state[2] + fz * ahead + fx * right,
      yaw: state[3] + (has('ccw') - has('cw')) * dt * 70,
      tilt: Math.min(90, Math.max(0, state[4] + (has('up') - has('down')) * dt * 50)),
      lift: Math.min(.8, Math.max(0, state[5] + (has('raise') - has('lower')) * dt * .4))
    });
    requestAnimationFrame(step);
  }
  const canvas = $('#scene');
  canvas.addEventListener('keydown', event => {
    const action = actions[event.code];
    if (!action || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    if (held.has(action)) return;
    takeOver();
    if (!held.size) requestAnimationFrame(step);
    held.add(action);
  });
  canvas.addEventListener('keyup', event => held.delete(actions[event.code]));
  canvas.addEventListener('blur', () => held.clear());
}

function choosePassage(next) {
  kind = next;
  const { width, second } = passages[kind];
  $('#width-label').textContent = width;
  $('#second-label').textContent = second.label;
  Object.assign(ui.second, { min: second.min, max: second.max });
  ui.second.value = second.value;
  document.querySelectorAll('#passages button').forEach((b, i) => b.setAttribute('aria-pressed', i === kind));
  ladder();
}

function chooseFurniture(next) {
  item = next;
  stage.select(furniture[item].body);
  document.querySelectorAll('#furniture button').forEach((b, i) => b.setAttribute('aria-pressed', i === item));
  $('#overhang').textContent = `${(furniture[item].overhang * 1000).toFixed(1)} mm`;
  $('#hull-count').textContent = `${furniture[item].hulls}개`;
  ladder();
}

function connect() {
  document.querySelectorAll('#passages button').forEach((b, i) => b.onclick = () => { choosePassage(i); rebuild(true); });
  document.querySelectorAll('#furniture button').forEach((b, i) => b.onclick = () => { chooseFurniture(i); rebuild(); });
  for (const input of [ui.width, ui.second]) input.oninput = () => { ladder(); rebuild(); };
  ui.upright.onchange = () => { halt(); ladder(); idle(); };
  for (const [input, name, scale] of [[ui.yaw, 'yaw', 1], [ui.tilt, 'tilt', 1], [ui.lift, 'lift', .01]]) {
    input.oninput = () => {
      const wanted = input.value * scale;
      takeOver();
      // 회전 슬라이더의 눈금은 한 바퀴 안쪽이므로 지금 각도에서 이어지는 값으로 바꾼다.
      move({ [name]: name === 'yaw' ? wanted + Math.round((state[3] - wanted) / 360) * 360 : wanted });
    };
  }
  const run = task => () => task().catch(error => { halt(); fail(error); });
  ui.plan.onclick = run(plan);
  ui.stand.onclick = stand;
  ui.planHere.onclick = run(() => {
    if (!ui.upright.checked) {
      ui.upright.checked = true;
      ladder();
    }
    return plan();
  });
  ui.measure.onclick = run(measure);
  ui.stop.onclick = () => { halt(); idle(); };
  $('#narrow').onclick = run(() => preset(false));
  $('#wide').onclick = run(() => preset(true));
  $('#reset').onclick = () => { halt(); show(Mover.Reset()); idle(); };
  ui.play.onclick = () => {
    if (playing) { playing = 0; ui.play.textContent = '재생'; } else play();
  };
  ui.seek.oninput = () => { playing = 0; ui.play.textContent = '재생'; follow(+ui.seek.value); };
  $('#view').onclick = () => stage.frame();
  $('#hulls').onclick = event => stage.hulls(toggle(event.currentTarget));
  $('#walls').onclick = event => { stage.walls(toggle(event.currentTarget)); rebuild(); };
  $('#save').onclick = () => {
    bytes ??= generate(code).bytes;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }));
    link.download = `passage-${ui.width.value}cm.glb`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  stage.on({
    grab() { $('#scene').focus({ preventScroll: true, focusVisible: false }); takeOver(); },
    move(x, z) { move({ x, z }); },
    turn(delta) { move({ yaw: state[3] + delta }); }
  });
  keyboard();
}

function toggle(button) {
  const on = button.getAttribute('aria-pressed') !== 'true';
  button.setAttribute('aria-pressed', on);
  return on;
}

async function main() {
  const loading = Promise.all(furniture.map(f => model(f.file)));
  loading.catch(() => {});
  ({ exports: { Mover } } = await boot());
  stage = createStage($('#scene'));
  const models = await loading;
  const list = $('#furniture');
  furniture.forEach((f, i) => {
    const { points, counts } = models[i].userData.hulls;
    const [x, y, z, overhang] = Mover.AddFurniture(points, counts, f.tiltsX, surface(models[i]));
    const body = stage.furniture(models[i], [x, y, z], f.tiltsX);
    const size = [body.size.x, body.size.z, body.size.y].map(m => Math.round(m * 100));
    Object.assign(f, { overhang, hulls: counts.length, body, size });
    const button = document.createElement('button');
    button.type = 'button';
    const image = Object.assign(new Image(100, 80), { src: stage.portrait(f.body), alt: '' });
    const name = Object.assign(document.createElement('strong'), { textContent: f.name });
    const dims = Object.assign(document.createElement('small'), { textContent: size.join('×') });
    button.append(image, name, dims);
    list.append(button);
  });
  chooseFurniture(item);
  choosePassage(kind);
  connect();
  await rebuild(true);
  window.moving = { state: () => state, screen: which => stage.screen(which) };
  ready();
}

main().catch(fail);
