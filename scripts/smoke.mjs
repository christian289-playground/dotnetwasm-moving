import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verify } from './browser.mjs';

await verify(async (page, checkPage) => {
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
    input.dispatchEvent(new Event('input'));
  }, value);

  const drag = async ([x, y], dx, dy) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up();
    return state();
  };

  // 세로 고리를 끌어 중간 각도에 멈추고, 다시 눕혔다 세워도 가구는 제자리에 있다.
  const start = await state();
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
  assert.match(await page.textContent('#touch'), /벽에 닿았습니다/);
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

  await page.click('summary');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
  assert.equal(readFileSync(await download.path()).toString('latin1', 0, 4), 'glTF');
  await checkPage();
});
