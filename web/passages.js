const choice = (id, label, choices) => ({ id, label, choices });
const range = (id, label, min, max, value, unit = 'cm', when, step = 1) => ({ id, label, min, max, value, unit, when, step });
const sill = depth => [
  range('sill', '문지방(문턱) 높이', 0, 20, 3),
  range('sill-depth', '문지방 앞뒤 폭', 4, 30, depth, 'cm', 'sill')
];
const doorHeight = { label: '문 높이', min: 185, max: 225, value: 210 };

// 필드 순서는 Passage와 Staircase의 입력 순서다. 치수는 화면에서만 cm로 표시한다.
export const passages = [
  { name: '방문', width: '문 안쪽 폭', wide: .25, second: doorHeight, fields: [
    choice('hinge', '문짝', ['문짝 없음', '왼쪽 경첩', '오른쪽 경첩']),
    range('opening', '열린 각도', 30, 90, 80, '°', 'hinge'),
    range('handle', '문손잡이 돌출', 0, 12, 6, 'cm', 'hinge'), ...sill(16)
  ] },
  { name: 'ㄱ자 복도', width: '복도 폭', wide: .5, second: { label: '천장 높이', min: 205, max: 270, value: 240 }, fields: [
    range('hydrant', '소화전함 돌출', 0, 30, 0)
  ] },
  { name: '계단', width: '계단 폭', wide: .4, second: { label: '한 단 높이', min: 14, max: 21, value: 17 }, fields: [
    choice('stair-shape', '계단 형태', ['직선 한 구간', '직선 + 계단참', 'ㄱ자 · 90° 계단참', '되돌림 · 180° 계단참']),
    range('steps', '한 구간 단 수', 4, 10, 7, '단'),
    range('tread', '디딤판 깊이', 23, 33, 27),
    range('landing', '계단참 깊이', 80, 220, 130, 'cm', 'stair-shape'),
    choice('rail-side', '계단 손잡이', ['없음', '왼쪽', '오른쪽', '양쪽']),
    range('rail-height', '손잡이 높이', 70, 110, 90, 'cm', 'rail-side'),
    range('rail-inset', '한쪽 돌출 폭', 6, 16, 10, 'cm', 'rail-side'),
    range('headroom', '입구 보 아래 높이', 165, 270, 230)
  ] },
  { name: '복도 옆방', width: '문 안쪽 폭', wide: .35, second: { label: '복도 폭', min: 80, max: 170, value: 120 }, fields: sill(10) },
  { name: '승강기', width: '입구 폭', wide: .3, second: doorHeight, fields: [
    range('cab-width', '내부 폭', 90, 240, 150, 'cm', null, 5),
    range('cab-depth', '내부 깊이', 90, 250, 160, 'cm', null, 10),
    range('cab-rail', '뒷벽 손잡이 돌출', 0, 15, 7)
  ] }
];

const byId = id => document.getElementById(id);
const number = id => Number(byId(id).value);

export function showFields(spec) {
  const layout = byId('layout-options'), site = byId('site-options');
  layout.replaceChildren();
  site.replaceChildren();
  for (const field of spec.fields) {
    const label = document.createElement('label');
    const title = document.createElement('span');
    title.textContent = field.label;
    label.append(title);
    if (field.choices) {
      const select = document.createElement('select');
      select.id = field.id;
      field.choices.forEach((text, i) => select.add(new Option(text, i)));
      label.className = 'choice';
      label.append(select);
      layout.append(label);
    } else {
      const { id, min, max, value, step } = field;
      const input = Object.assign(document.createElement('input'), { type: 'range', id, min, max, step, value });
      label.className = 'slider';
      label.append(document.createElement('output'), input);
      site.append(label);
    }
  }
}

export function parameters(spec) {
  return spec.fields.map(({ id, unit }) => number(id) / (unit === 'cm' ? 100 : 1));
}

export function updateFields(spec) {
  const width = byId('width');
  const shape = byId('stair-shape') && number('stair-shape');
  // 최소 폭을 잴 때 계단참이나 승강기 자체의 치수가 변하지 않게 입구 폭의 상한을 둔다.
  width.max = byId('cab-width') ? Math.min(160, number('cab-width') - 10)
    : shape === 2 ? Math.min(160, number('landing')) : 160;
  for (const { id, when, unit } of spec.fields) {
    if (!unit) continue;
    const input = byId(id);
    input.parentElement.hidden = !!when && !number(when);
    input.previousElementSibling.textContent = `${input.value}${unit === 'cm' ? ' cm' : unit}`;
  }
  const summary = byId('specs');
  const w = width.valueAsNumber;
  let headline = '', note = '';
  if (shape !== null) {
    const rails = number('rail-side');
    const span = w - (rails === 3 ? 2 : rails ? 1 : 0) * number('rail-inset');
    const total = number('steps') * (shape ? 2 : 1);
    headline = rails ? `손잡이 높이에서 남는 폭 ${span} cm` : `계단 폭 ${w} cm · 손잡이 없음`;
    note = `총 ${total}단 · 층고 ${total * number('second')} cm`;
    if (shape) note += ` · 계단참 ${number('landing')} cm`;
  } else if (byId('cab-depth')) {
    headline = `내부 ${number('cab-width')} × ${number('cab-depth')} cm · 높이 240 cm`;
    note = '입구를 지나 문이 닫히는 위치까지 확인합니다.';
  } else if (byId('hydrant') && number('hydrant')) {
    headline = `소화전함 앞에 남는 폭 ${w - number('hydrant')} cm`;
    note = '모퉁이 앞 오른쪽 벽 · 높이 140 cm';
  } else if (byId('sill') && number('sill')) {
    const height = number('sill'), door = byId('hinge') ? number('second') : 210;
    headline = `문지방 위에서 문틀까지 ${door - height} cm`;
    note = number('lift-limit') <= height ? '자동 들기 한도가 문턱보다 높지 않습니다.' : `초록 화살표로 ${height} cm보다 높게 들어 넘으세요.`;
  }
  summary.hidden = !headline;
  if (!headline) summary.replaceChildren();
  else {
    const title = document.createElement('b');
    title.textContent = headline;
    summary.replaceChildren(title, note);
  }
}
