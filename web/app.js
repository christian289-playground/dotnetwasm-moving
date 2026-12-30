import { Vector3 } from 'three';
import { boot, fail, generate, model, part, ready } from './lab.js';
import { createStage } from './stage.js';
import { passages, showFields, updateFields, parameters } from './passages.js';
import { faults, showLoads } from './crew.js';

const $ = selector => document.querySelector(selector);
const cm = (metres, digits = 1) => (metres * 100).toFixed(digits);
const FOUND = 2, STUCK = 4, NO_CABIN_POSE = 5;
const TABLE = 2, CORNER = 1, STAIRS = 2, ELEVATOR = 4;

const furniture = [
  { file: 'warehouse_chair_office_amf_black_a01', name: '사무용 의자', tiltsX: true },
  { file: 'cabinet_file_a02', name: '서류 캐비닛', tiltsX: true },
  { file: 'table_metal_stainless_a03', name: '스테인리스 탁자', tiltsX: false },
  { file: 'box_cardboard_a01', name: '종이 상자', tiltsX: false }
];
const ui = {
  width: $('#width'), second: $('#second'), yaw: $('#yaw'), tilt: $('#tilt'), lift: $('#lift'),
  verdict: $('#verdict'), detail: $('#detail'), plan: $('#plan'), measure: $('#measure'), stop: $('#stop'),
  guide: $('#ring-guide'), tiltAngle: $('#tilt-angle'), turnAngle: $('#turn-angle'),
  padding: $('#padding'), grip: $('#grip'), handSpace: $('#hand-space'), gripHeight: $('#grip-height'),
  limit: $('#lift-limit'), liftGauge: $('#lift-gauge'),
  workers: $('#workers'), mass: $('#cargo-mass'), packing: $('#packing-mass'), capacity: $('#worker-limit'),
  peak: $('#peak'),
  massX: $('#mass-x'), massY: $('#mass-y'), massZ: $('#mass-z'),
  seek: $('#seek'), play: $('#play'), upright: $('#upright'), ladder: $('#ladder')
};
let Mover, stage, item = TABLE, kind = CORNER, state, code = '', bytes;
let job = 0, playing = 0, length = 0, tightAt = 0, peakAt = 0;
let measured = null;
let teamSettings = [], teamFault = 0, invalidLoad = false;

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
async function construct(width, id) {
  const options = parameters(passages[kind]);
  const source = Mover.Design(kind, width, ui.second.value / 100, options);
  const house = await part(source);
  // 치수 변경으로 폐기된 측정용 입체가 새 통로의 충돌체에 섞이지 않게 한다.
  if (id !== job) return null;
  house.updateMatrixWorld(true);
  house.traverse(node => {
    if (!node.isMesh) return;
    const name = node.name + node.parent.name;
    const surface = /floor/.test(name) ? 2 : /stairs|platform|landing|sill/.test(name) ? 1 : 0;
    Mover.AddSolid(triangles(node), surface);
  });
  return { house, source, options };
}

const pause = () => new Promise(resolve => setTimeout(resolve));

function say(tone = '', title = '', detail = '', caution = false) {
  document.body.dataset.result = tone;
  ui.verdict.classList.toggle('caution', caution);
  ui.guide.hidden = !!tone;
  ui.verdict.parentElement.hidden = !tone;
  ui.verdict.textContent = title;
  ui.detail.textContent = detail;
}

function show(next) {
  state = next;
  const [x, y, z, yaw, tilt, lift, clearance, blocked, stopped] = state;
  stage.pose([x, y, z, yaw, tilt]);
  const data = teamSettings.length ? Mover.Workers() : null;
  teamFault = data?.[0] ?? 0;
  stage.workers(data);
  showLoads(data, stopped, !!ui.capacity.value);
  const issue = faults[teamFault || stopped];
  if (data) {
    $('#crew-stats').classList.toggle('fault', !!issue);
    const note = issue?.[1] ?? (ui.capacity.value ? '입력한 1인 한도와 비교합니다. 운반 안전을 보장하지 않습니다.' : '하중 한도 미설정 · 분담값은 정지 상태의 추정치입니다.');
    if ($('#crew-note').textContent !== note) $('#crew-note').textContent = note;
  }
  const turn = ((yaw + 180) % 360 + 360) % 360 - 180;
  ui.yaw.value = turn;
  ui.tilt.value = tilt;
  ui.lift.value = lift * 100;
  ui.turnAngle.textContent = $('#yaw-out').textContent = `${Math.round(turn)}°`;
  ui.tiltAngle.textContent = $('#tilt-out').textContent = `${Math.round(tilt)}°`;
  const height = `${Number(cm(lift))} cm`;
  $('#lift-out').textContent = height;
  ui.liftGauge.textContent = `든 높이 ${height}`;
  $('#clearance').textContent = teamFault ? '—' : clearance >= 1 ? '100+' : !blocked && clearance < .001 ? '<0.1' : cm(clearance);
  $('#gauge').style.setProperty('--fill', Math.min(1, clearance / .3));
  $('#gauge').classList.toggle('touching', !!blocked || !!issue);
  $('#touch').textContent = issue ? '작업자 조건 확인' : blocked ? '장애물에 닿았습니다' : '가장 가까운 장애물까지';
}

/** 진행 중인 탐색과 재생을 멈추고 지난 결과를 지운다. */
function halt(keepPath = false) {
  job++;
  playing = 0;
  ui.play.textContent = '재생';
  busy(false);
  if (keepPath) return;
  if (length) $('#touch').textContent = '가장 가까운 장애물까지';
  length = 0;
  $('#timeline').hidden = true;
  ui.peak.hidden = true;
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
  say();
  updateFields(passages[kind]);
  ladder();
  $('#save').disabled = true;
  $('.stage').setAttribute('aria-busy', 'true');
  stale = true;
  reframe ||= frame;
  return building ??= (async () => {
    try {
      while (stale) {
        stale = false;
        const spec = passages[kind], built = await construct(ui.width.value / 100, job);
        if (!built) { stale = true; continue; }
        code = built.source;
        bytes = null;
        $('#code').textContent = code;
        stage.house(built.house, kind, kind === STAIRS ? built.options[0] : 0);
        applyScene(true);
        $('#solids').textContent = `${Mover.SolidCount()}개`;
        $('#width-out').textContent = `${ui.width.value} cm`;
        $('#second-out').textContent = `${ui.second.value} cm`;
        $('#dimension').textContent = `${spec.name} · ${spec.width} ${ui.width.value} cm`;
        if (reframe) stage.frame();
        reframe = false;
      }
      $('#save').disabled = false;
    } finally {
      $('.stage').setAttribute('aria-busy', 'false');
      building = null;
    }
  })();
}
function applyScene(newPassage) {
  const next = Mover.Apply(newPassage), ends = Mover.Ends();
  stage.ends(ends.slice(0, 3), ends.slice(3, 6));
  show(next);
}

function setMass(values) {
  [ui.mass.value, ui.packing.value, ui.massX.value, ui.massY.value, ui.massZ.value] = values;
}

function workerSettings() {
  $('#crew-settings').hidden = !ui.workers.checked;
  invalidLoad = ui.workers.checked && ![ui.mass, ui.packing, ui.capacity].every(input => input.validity.valid);
  if (!ui.workers.checked) return [];
  for (const input of document.querySelectorAll('.crew-detail input')) {
    input.previousElementSibling.textContent = input.id.startsWith('mass-') ? `${input.value}%` : `${input.value} cm`;
  }
  if (invalidLoad) {
    $('#total-load').textContent = '무게와 한도를 확인하세요';
    $('#worker-loads').replaceChildren();
    $('#crew-stats').classList.add('fault');
    $('#crew-note').textContent = '짐은 0 kg 초과, 포장재는 0 kg 이상이어야 합니다. 한도가 없으면 비워 두세요.';
    return [];
  }
  furniture[item].entered = [ui.mass.value, ui.packing.value, ui.massX.value, ui.massY.value, ui.massZ.value];
  return [$('#stature').value / 100, $('#shoulder-width').value / 100, $('#arm-length').value / 100,
    ui.mass.valueAsNumber, ui.packing.valueAsNumber, Number(ui.capacity.value),
    ui.massX.value / 100, ui.massY.value / 100 - .5, ui.massZ.value / 100];
}

function equip() {
  const padding = ui.padding.valueAsNumber, grip = Number(ui.grip.value);
  teamSettings = workerSettings();
  const zones = Mover.Equip(item, padding / 100, grip, ui.handSpace.value / 100, ui.gripHeight.value / 100, teamSettings);
  stage.handling(zones, padding > 0, teamSettings.length ? grip : 0);
  $('#padding-out').textContent = `${padding} cm`;
  $('#hand-options').hidden = !grip;
  $('#hand-out').textContent = `${ui.handSpace.value} cm`;
  $('#grip-out').textContent = `${ui.gripHeight.value}%`;
  $('#load-size').hidden = !padding && !grip;
  $('#unpack').disabled = !padding && !grip;
  $('#load-size b').textContent = `운반 외곽 ${cm(zones[0])} × ${cm(zones[1])} × ${cm(zones[2])} cm`;
}

// 포장과 손 위치만 바뀌면 통로를 다시 만들지 않고 가구의 충돌체만 교체한다.
function changeLoad() {
  halt();
  say();
  equip();
  ladder();
  if (!building) applyScene(false);
}

function tableCorner() {
  return item === TABLE && kind === CORNER && ui.width.valueAsNumber >= furniture[item].size[1];
}

const conditions = () => [item, kind, ui.second.value, ui.upright.checked, ui.limit.value, ui.padding.value,
  ui.grip.value, ui.handSpace.value, ui.gripHeight.value, ...teamSettings, ...parameters(passages[kind])].join();

/** 현재 조건에서 이미 확인한 폭만 눈금으로 보여 준다. */
function ladder() {
  const known = !invalidLoad && measured?.key === conditions() ? measured : null;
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

function stopForCrew(measuring = false) {
  if (invalidLoad) {
    say('blocked', '작업자 조건을 확인하세요', $('#crew-note').textContent);
    return true;
  }
  // 폭을 다시 재면 벽이나 발 디딤 위치는 달라질 수 있다.
  if (!teamFault || measuring && teamFault !== 5 && teamFault !== 6) return false;
  say('blocked', ...faults[teamFault]);
  return true;
}

async function plan() {
  await building;
  halt();
  if (stopForCrew()) return;
  const limit = ui.limit.value / 100;
  if (state[5] > limit + 1e-8) {
    say('blocked', '현재 든 높이가 자동 경로의 한도보다 높습니다', '짐을 조금 내리거나 자동 들기 한도를 높여 주세요.');
    return;
  }
  const id = job;
  busy(true);
  say('working', '경로를 찾는 중', '출발지와 도착지 양쪽에서 갈 수 있는 자세를 넓히고 있습니다.');
  await pause();
  if (id !== job) return;
  Mover.Plan(ui.upright.checked, limit);
  const status = await search(id, () => {
    stage.reached(Mover.Reached());
    ui.detail.textContent = `자세 ${Mover.Visited().toLocaleString()}개 확인`;
  });
  if (status === null) return;
  busy(false);
  if (status === STUCK) {
    say('blocked', '지금 자세에서는 움직일 틈이 없습니다', '처음 위치로 되돌리거나 벽에서 조금 떨어뜨려 주세요.');
  } else if (status === NO_CABIN_POSE) {
    say('blocked', '승강기 안에서 문을 닫을 자세를 찾지 못했습니다', teamSettings.length
      ? '작업자도 함께 들어갈 수 있는 내부 공간이 필요합니다.' : '내부 폭·깊이와 뒷벽 손잡이 돌출량을 확인하세요.');
  } else if (status === FOUND) {
    const [clear, least, checks, moves, position, peak, carrier, peakPosition] = Mover.VerifyPath();
    if (!clear) throw new Error('찾은 경로가 충돌·작업자 자세 검사를 통과하지 못했습니다.');
    tightAt = position;
    if (carrier >= 0) {
      peakAt = peakPosition;
      ui.peak.textContent = `경로 최대 ${'ABCD'[carrier]} · ${peak.toFixed(1)} kgf`;
      ui.peak.hidden = false;
    }
    const rows = Mover.Path();
    length = rows.at(-6);
    ui.seek.max = length;
    ui.seek.value = 0;
    stage.path(rows);
    $('#timeline').hidden = false;
    const result = teamSettings.length ? `${ui.width.value} cm에서 작업자 동반 경로를 찾았습니다`
      : kind === ELEVATOR ? '승강기 안에 싣고 문을 닫을 수 있습니다' : `${ui.width.value} cm에서 통과할 수 있습니다`;
    const gap = least < .001 ? '1 mm 미만' : least < .01 ? `${(least * 1000).toFixed(1)} mm` : `${cm(least)} cm`;
    say('found', least < .01 ? '경로 발견 · 여유 1 cm 미만 주의' : result,
      `동작 ${moves}개 · 최소 여유 ${gap} · 연속 검사 ${checks.toLocaleString()}회`, least < .01);
    play();
  } else {
    const nearest = Mover.ShowNearest();
    stage.ghost(nearest);
    stage.contacts(Mover.Contacts());
    const hint = teamSettings.length ? '작업자의 팔과 몸이 지날 공간과 손 위치를 확인하세요'
      : kind === ELEVATOR ? '입구뿐 아니라 내부 폭과 깊이도 확인하세요'
      : tableCorner() && !ui.upright.checked ? '하늘색 고리를 위로 끌어 탁자를 세워 보세요' : `자세 ${Mover.Visited().toLocaleString()}개 확인`;
    say('blocked', `${ui.width.value} cm에서는 길을 찾지 못했습니다`, `${hint} · 붉은 형상은 도착지에 가장 가까이 간 위치`);
  }
}

/** 통과하는 폭과 막히는 폭 사이를 1 cm까지 좁힌다. 폭마다 Sculta로 새 통로를 만든다. */
async function measure() {
  await building;
  halt();
  if (stopForCrew(true)) return;
  const id = job, key = conditions(), tilt = ui.upright.checked, probes = [];
  measured = { key, probes };
  ladder();
  busy(true);
  const least = +ui.width.min, most = +ui.width.max;
  const thin = Math.round(Mover.Thinnest(tilt) * 100);
  const limit = ui.limit.value / 100;
  const clamp = v => Math.min(most, Math.max(least, v));
  async function passes(width) {
    say('working', '최소 폭을 재는 중', `${probes.length + 1}번째 · 폭 ${width} cm 시험`);
    if (!await construct(width / 100, id)) return null;
    Mover.PlanDraft(tilt, limit);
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
  const thin = Mover.Thinnest(ui.upright.checked);
  const allowance = kind === STAIRS ? Number($('#rail-inset').value) / 100 * [0, 1, 1, 2][$('#rail-side').value]
    : kind === CORNER ? $('#hydrant').value / 100 : 0;
  const width = wide ? (known ? known + .12 : thin + passages[kind].wide + allowance) : (known ? known - .04 : thin - .13);
  ui.width.value = Math.round(width * 100);
  return rebuild().then(plan);
}

function move({ x = state[0], z = state[2], yaw = state[3], tilt = state[4], lift = state[5] }) {
  if (invalidLoad) { stopForCrew(); return; }
  show(Mover.MoveTo(x, z, yaw, tilt, lift));
  stage.contacts(Mover.Contacts());
}

/** 손으로 움직이기 시작하면 지난 경로는 더 이상 맞지 않는다. */
function takeOver() {
  if (document.body.classList.contains('busy') || length || document.body.dataset.result) { halt(); say(); }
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
  showFields(passages[kind]);
  $('#width-label').textContent = width;
  $('#second-label').textContent = second.label;
  Object.assign(ui.second, { min: second.min, max: second.max });
  ui.second.value = second.value;
  document.querySelectorAll('#passages button').forEach((b, i) => b.setAttribute('aria-pressed', i === kind));
}

function chooseFurniture(next) {
  item = next;
  stage.select(furniture[item].body);
  setMass(furniture[item].entered ?? furniture[item].physics);
  $('#mass-note').textContent = `모형 질량 ${furniture[item].physics[0]} kg · 실측값이 아닙니다. 실제 무게로 바꿔 주세요.`;
  const { size, tiltsX } = furniture[item];
  $('#tilt-hint').textContent = size[tiltsX ? 1 : 0] > size[2] ? '위로 끌어 세우기 · 아래로 눕히기' : '위로 끌어 눕히기 · 아래로 세우기';
  document.querySelectorAll('#furniture button').forEach((b, i) => b.setAttribute('aria-pressed', i === item));
  $('#overhang').textContent = `${(furniture[item].overhang * 1000).toFixed(1)} mm`;
  $('#hull-count').textContent = `${furniture[item].hulls}개`;
}

function connect() {
  document.querySelectorAll('#passages button').forEach((b, i) => b.onclick = () => { choosePassage(i); rebuild(true).catch(fail); });
  document.querySelectorAll('#furniture button').forEach((b, i) => b.onclick = () => { chooseFurniture(i); changeLoad(); });
  $('#handling').oninput = event => {
    if (event.target === ui.workers && ui.workers.checked && ui.grip.value === '0') {
      const [width, depth] = furniture[item].size;
      ui.grip.value = width >= depth ? '1' : '2';
    }
    if (ui.grip.value === '0') ui.workers.checked = false;
    changeLoad();
  };
  $('#center-mass').onclick = () => {
    ui.massX.value = ui.massZ.value = 0;
    ui.massY.value = 50;
    changeLoad();
  };
  $('#model-mass').onclick = () => { setMass(furniture[item].physics); changeLoad(); };
  $('#unpack').onclick = () => {
    ui.padding.value = 0;
    ui.grip.value = 0;
    ui.workers.checked = false;
    changeLoad();
  };
  ui.limit.oninput = () => {
    $('#limit-out').textContent = `${ui.limit.value} cm`;
    halt();
    updateFields(passages[kind]);
    ladder();
    say();
  };
  const changeDimensions = () => rebuild(kind === STAIRS || kind === ELEVATOR || kind === 0).catch(fail);
  for (const input of [ui.width, ui.second, $('#layout-options'), $('#site-options')]) input.oninput = changeDimensions;
  $('#defaults').onclick = () => {
    choosePassage(kind);
    ui.width.max = 160;
    ui.width.value = 100;
    rebuild(true).catch(fail);
  };
  ui.upright.onchange = () => { halt(); ladder(); say(); };
  for (const [input, name, scale] of [[ui.yaw, 'yaw', 1], [ui.tilt, 'tilt', 1], [ui.lift, 'lift', .01]]) {
    input.oninput = () => {
      const wanted = input.value * scale;
      takeOver();
      // 회전 슬라이더의 눈금은 한 바퀴 안쪽이므로 지금 각도에서 이어지는 값으로 바꾼다.
      move({ [name]: name === 'yaw' ? wanted + Math.round((state[3] - wanted) / 360) * 360 : wanted });
    };
  }
  const run = task => () => task().catch(error => { halt(); fail(error); });
  const showStage = task => run(() => {
    if (matchMedia('(max-width: 1000px)').matches) $('.stage').scrollIntoView({ block: 'nearest' });
    return task();
  });
  ui.plan.onclick = showStage(plan);
  ui.measure.onclick = showStage(measure);
  ui.stop.onclick = () => { halt(); say(); };
  $('#narrow').onclick = showStage(() => preset(false));
  $('#wide').onclick = showStage(() => preset(true));
  $('#reset').onclick = () => { halt(); show(Mover.Reset()); say(); };
  ui.play.onclick = () => {
    if (playing) { playing = 0; ui.play.textContent = '재생'; } else play();
  };
  function pauseAt(distance) {
    playing = 0;
    ui.play.textContent = '재생';
    follow(distance);
  }
  ui.seek.oninput = () => { pauseAt(+ui.seek.value); stage.contacts([]); };
  ui.peak.onclick = () => { pauseAt(peakAt); stage.contacts([]); };
  $('#pinch').onclick = () => {
    pauseAt(tightAt);
    stage.contacts(Mover.TightSpots());
    $('#touch').textContent = '경로에서 가장 좁은 곳';
  };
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
    turn(delta) { move({ yaw: state[3] + delta }); },
    tilt(delta) { move({ tilt: Math.min(90, Math.max(0, state[4] + delta)) }); },
    lift(delta) { move({ lift: Math.min(.8, Math.max(0, state[5] + delta)) }); }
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
    const { points, counts, mass, center } = models[i].userData.hulls;
    const [x, y, z, overhang] = Mover.AddFurniture(points, counts, f.tiltsX, surface(models[i]));
    const body = stage.furniture(models[i], [x, y, z], f.tiltsX);
    const size = [body.size.x, body.size.z, body.size.y].map(m => Math.round(m * 100));
    const physics = [Number(mass.toFixed(3)), 0, 100 * (center.x - x) / body.size.x,
      50 + 100 * (center.y - y) / body.size.y, 100 * (center.z - z) / body.size.z];
    Object.assign(f, { overhang, hulls: counts.length, body, size, physics });
    const button = document.createElement('button');
    button.type = 'button';
    const image = Object.assign(new Image(100, 80), { src: stage.portrait(f.body), alt: '' });
    const name = Object.assign(document.createElement('strong'), { textContent: f.name });
    const dims = Object.assign(document.createElement('small'), { textContent: size.join('×') });
    button.append(image, name, dims);
    list.append(button);
  });
  chooseFurniture(item);
  equip();
  choosePassage(kind);
  connect();
  await rebuild(true);
  window.moving = { state: () => state, screen: which => stage.screen(which) };
  ready();
}

main().catch(fail);
