import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verify } from './browser.mjs';
import { compareRenderers } from './renderers.mjs';

await verify(async (page, checkPage) => {
  await compareRenderers(page, '.stage');

  const settle = result => page.waitForSelector(`body[data-result=${result}]`, { timeout: 120000 });
  const state = () => page.evaluate(() => moving.state());
  const grab = async which => {
    await page.locator('#scene').scrollIntoViewIfNeeded();
    return page.evaluate(which => moving.screen(which), which);
  };
  const choose = async (furniture, passage) => {
    await page.locator('#furniture button', { hasText: furniture }).click();
    await page.locator('#passages button', { hasText: passage }).click();
    await page.waitForFunction(name => document.querySelector('#dimension').textContent.startsWith(name), passage);
  };
  const slide = (id, value) => page.locator(id).evaluate((input, value) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);

  const drag = async ([x, y], dx, dy) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up();
    return state();
  };

  // 들기 손잡이는 평면 위치와 각도를 바꾸지 않으며 바닥 아래로 내려가지 않는다.
  const start = await state();
  const up = await drag(await grab('lift'), 0, -45);
  assert.ok(up[5] > .1 && Math.abs(up[1] - start[1] - (up[5] - start[5])) < .0001);
  for (const i of [0, 2, 3, 4]) assert.equal(up[i], start[i]);
  assert.equal((await drag(await grab('lift'), 0, 100))[5], 0);
  await page.click('#reset');

  // 세로 고리를 끌어 중간 각도에 멈추고, 다시 눕혔다 세워도 가구는 제자리에 있다.
  const leaning = await drag(await grab('tilt'), 0, -30);
  assert.ok(leaning[4] > 0 && leaning[4] < 90, '기울기를 연속으로 조절할 수 없음');
  // 손잡이가 아닌 고리 위쪽의 선을 집어도 기울일 수 있다.
  const [, cy] = await grab('body'), [tx, ty] = await grab('tilt');
  assert.equal((await drag([tx, 2 * cy - ty], 0, 180))[4], 0);
  const raised = await drag(await grab('tilt'), 0, -200);
  assert.equal(raised[4], 90);
  for (const i of [0, 2, 3, 5]) assert.equal(raised[i], start[i]);
  await page.click('#plan');
  await settle('found');
  await slide('#seek', 0);
  const standing = await state();
  assert.ok(Math.abs(standing[4] - 90) < .01 && standing[6] > 0, '세운 자세에서 출발하지 않음');
  for (const i of [0, 2, 3, 5]) assert.equal(standing[i], start[i]);

  // 가로 고리는 기울기나 위치를 바꾸지 않는다.
  await page.click('#reset');
  const turned = await drag(await grab('knob'), 40, 0);
  assert.ok(Math.abs(turned[3]) > 5, '가로 고리로 회전하지 않음');
  for (const i of [0, 2, 4, 5]) assert.equal(turned[i], start[i]);

  // 좁으면 막히고, 막힌 자리가 표시된다.
  await page.click('#narrow');
  await settle('blocked');
  assert.match(await page.textContent('#verdict'), /길을 찾지 못했습니다/);
  assert.equal(await page.isVisible('#timeline'), false);

  // 넓히면 통과하고, 재생하는 모든 순간에 벽과 겹치지 않는다.
  await page.click('#wide');
  await settle('found');
  await page.click('#play');
  const length = Number(await page.getAttribute('#seek', 'max'));
  let before;
  for (let i = 0; i <= 60; i++) {
    await slide('#seek', length * i / 60);
    const now = await state();
    assert.ok(now[6] > 0, `경로 ${i}/60에서 벽과 겹침`);
    if (before) assert.ok(Math.hypot(now[0] - before[0], now[2] - before[2]) <= length / 60 + .001, '경로가 건너뜀');
    before = now;
  }
  assert.ok(before[2] < -3.3 && before[0] > 0, '도착지에 닿지 않음');

  // 가구를 벽 너머로 한 번에 끌어도 벽 앞에서 멈춘다.
  await page.click('#reset');
  const [x0, , z0] = await state();
  const [x, y] = await grab('body');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 260, y - 160);
  assert.match(await page.textContent('#touch'), /장애물에 닿았습니다/);
  await page.mouse.up();
  const stopped = await state();
  assert.ok(stopped[2] > 0, '벽을 뚫고 지나감');
  assert.ok(Math.hypot(stopped[0] - x0, stopped[2] - z0) > .02, '끌어도 움직이지 않음');

  // 키보드와 기울기 슬라이더도 같은 판정을 거친다.
  await choose('종이 상자', '방문');
  await page.focus('#scene');
  const rest = await state();
  await page.keyboard.down('q');
  await page.waitForFunction(yaw => moving.state()[3] > yaw + 5, rest[3]);
  await page.keyboard.up('q');
  await slide('#tilt', 45);
  assert.ok(Math.abs((await state())[4] - 45) < .01);

  // 최소 폭은 캐비닛의 가장 얇은 두께 37.5 cm보다 좁을 수 없다.
  await choose('서류 캐비닛', '방문');
  await page.click('#measure');
  await settle('found');
  const minimum = Number((await page.textContent('#minimum')).match(/\d+/)[0]);
  assert.ok(minimum >= 38 && minimum <= 55, `최소 폭 ${minimum} cm`);
  assert.ok(await page.locator('#ladder .block').count() && await page.locator('#ladder .pass').count());

  // 계단과 옆방도 실제로 통과한다.
  for (const passage of ['계단', '복도 옆방']) {
    await choose('사무용 의자', passage);
    await page.click('#wide');
    await settle('found');
  }

  const plan = async result => {
    await page.click('#plan');
    await settle(result);
  };
  const finish = async () => {
    await slide('#seek', Number(await page.getAttribute('#seek', 'max')));
    return state();
  };

  // 두 번째 계단의 진행 방향과 최종 층고를 실제 재생 위치로 확인한다.
  await choose('종이 상자', '계단');
  await slide('#width', 120);
  await slide('#steps', 5);
  await slide('#second', 16);
  await page.selectOption('#rail-side', '3');
  for (const layout of ['1', '2', '3']) {
    await page.selectOption('#stair-shape', layout);
    await plan('found');
    await page.click('#pinch');
    const pinch = await state();
    const end = await finish();
    assert.ok(pinch[6] <= end[6] && !pinch[7], '좁은 곳을 가리키는 자세가 부정확함');
    assert.ok(Math.abs(end[1] - 1.875) < .03 && end[6] > 0, `계단 ${layout}: 위층에 도달하지 않음`);
    assert.ok(layout === '1' ? end[0] > 4 : layout === '2' ? end[2] < -2 : end[0] < -1 && end[2] < -1);
  }

  // 같은 폭에서도 양쪽 손잡이의 돌출부에 막힐 수 있다.
  await page.selectOption('#stair-shape', '0');
  await page.uncheck('#upright');
  await slide('#width', 65);
  await slide('#rail-inset', 16);
  await slide('#rail-height', 70);
  await plan('blocked');
  await page.selectOption('#rail-side', '0');
  await plan('found');
  await page.selectOption('#rail-side', '1');
  await page.click('#measure');
  await settle('found');
  const withRail = Number((await page.textContent('#minimum')).match(/\d+/)[0]);
  await page.selectOption('#rail-side', '2');
  assert.equal(await page.locator('#ladder i').count(), 0, '다른 손잡이 조건의 측정값이 남음');
  await page.selectOption('#rail-side', '0');
  await page.click('#measure');
  await settle('found');
  assert.ok(Number((await page.textContent('#minimum')).match(/\d+/)[0]) < withRail, '손잡이가 최소 폭에 반영되지 않음');

  // 입구를 통과해도 문이 닫히지 않는 깊이면 승강기 탑승이 아니다.
  await choose('스테인리스 탁자', '승강기');
  await slide('#width', 110);
  await slide('#cab-width', 130);
  await slide('#cab-depth', 130);
  await plan('blocked');
  await slide('#cab-depth', 210);
  await plan('found');
  assert.ok((await finish())[0] > 1, '탁자가 승강기 문밖에 남음');

  // 문턱은 들어 넘고, 반쯤 열린 여닫이문은 통과하지 못한다.
  await choose('종이 상자', '방문');
  await slide('#width', 75);
  await slide('#sill', 8);
  await page.selectOption('#hinge', '1');
  await slide('#opening', 35);
  await plan('blocked');
  await slide('#opening', 90);
  await plan('found');
  const total = Number(await page.getAttribute('#seek', 'max'));
  let lifted = false;
  for (let i = 0; i <= 20; i++) {
    await slide('#seek', total * i / 20);
    const at = await state();
    if (Math.abs(at[0]) < .18) lifted ||= at[5] >= .08;
  }
  assert.ok(lifted, '문턱을 들어 넘지 않음');

  // 포장과 손 여유는 각각 실제 충돌체다. 같은 문에서 잡는 면만 바꿔도 통과 여부가 달라진다.
  await choose('종이 상자', '방문');
  await slide('#width', 55);
  await plan('found');
  await page.click('#reset');
  const unpacked = await state();
  await slide('#padding', 3);
  assert.ok(Math.abs((await state())[1] - unpacked[1] - .03) < .0001, '아래쪽 포장재가 바닥에 파묻힘');
  await plan('blocked');
  await slide('#padding', 0);
  await page.selectOption('#grip', '2');
  await slide('#hand-space', 10);
  await plan('blocked');
  await page.selectOption('#grip', '1');
  await plan('found');

  // 포장한 상자와 잡은 손을 함께 들어야 문지방을 넘을 수 있다.
  await slide('#width', 85);
  await slide('#padding', 2);
  await slide('#sill', 12);
  await slide('#sill-depth', 26);
  await page.waitForSelector('.stage[aria-busy=false]');
  await page.focus('#scene');
  await page.keyboard.down('ArrowRight');
  try {
    await page.waitForFunction(() => moving.state()[7] === 1);
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  // 상자의 반 길이 35 + 포장재 2 + 문지방의 반 폭 13 cm.
  assert.ok(Math.abs((await state())[0] + .50) < .005, '포장 외곽이 문지방 앞쪽 면에서 멈추지 않음');
  await page.click('#reset');
  await slide('#lift-limit', 8);
  await plan('blocked');
  await slide('#lift-limit', 25);
  await plan('found');
  await slide('#seek', Number(await page.getAttribute('#seek', 'max')) / 2);
  const above = await state();
  assert.ok(Math.abs(above[0]) < .24 && above[5] >= .13 && above[5] <= .25 && !above[7], '문지방을 여유 있게 넘지 못함');
  await plan('found');
  assert.ok((await finish())[0] > 1, '문지방 위에서 경로를 다시 찾지 못함');

  await page.click('.notes summary');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
  assert.equal(readFileSync(await download.path()).toString('latin1', 0, 4), 'glTF');

  // 세로로 짐을 나르는 두 작업자의 분담은 질량과 무게중심에 따라 바뀐다.
  await page.click('#unpack');
  await choose('종이 상자', '방문');
  await slide('#sill', 0);
  await slide('#width', 95);
  await page.check('#workers');
  await page.fill('#cargo-mass', '40');
  await page.fill('#packing-mass', '4');
  await page.click('.crew-detail:last-child summary');
  await page.click('#center-mass');
  const loads = () => page.locator('#worker-loads output').evaluateAll(rows => rows.map(row => parseFloat(row.textContent)));
  assert.deepEqual(await loads(), [22, 22]);
  await page.fill('#worker-limit', '25');
  await plan('found');
  await page.click('#peak');
  assert.equal(Math.max(...await loads()), 22);
  await slide('#mass-z', 50);
  await plan('blocked');
  assert.match(await page.textContent('#verdict'), /무게중심/);
  await page.click('#center-mass');
  await slide('#mass-x', 25);
  const uneven = await loads();
  assert.ok(Math.abs(uneven[0] + uneven[1] - 44) < .1 && uneven[1] > 30);
  await plan('blocked');
  assert.match(await page.textContent('#verdict'), /하중/);
  await page.click('#center-mass');
  await page.selectOption('#grip', '3');
  assert.deepEqual(await loads(), [11, 11, 11, 11]);

  // 상자는 들어가지만 작업자의 어깨가 걸리는 문. 짧은 팔로 닿지 않는 자세도 걸러낸다.
  await page.selectOption('#grip', '1');
  await slide('#width', 55);
  await slide('#shoulder-width', 64);
  await page.waitForSelector('.stage[aria-busy=false]');
  await page.focus('#scene');
  await page.keyboard.down('ArrowRight');
  try {
    await page.waitForFunction(() => moving.state()[7] === 1);
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  assert.ok((await state())[0] < -.65, '작업자가 문틀을 통과해 버림');
  assert.match(await page.textContent('#touch'), /작업자/);
  await slide('#arm-length', 50);
  await slide('#grip-height', 15);
  await plan('blocked');
  assert.match(await page.textContent('#verdict'), /팔/);
  await page.uncheck('#workers');
  await plan('found');
  await checkPage();
});
