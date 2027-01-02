import { defineInput } from '@tensorworks-net/tenvideo';

const curves: Record<string, [label: string, points: readonly [number, number, number, number]]> = {
  linear: ['Linear', [0, 0, 1, 1]], easeInQuad: ['Ease in', [0.55, 0.085, 0.68, 0.53]],
  easeOutQuad: ['Ease out', [0.25, 0.46, 0.45, 0.94]], easeInOutCubic: ['Ease in and out', [0.65, 0, 0.35, 1]]
};

// The curve of an easing: a name, or two handles to drag
export const easing = defineInput({ types: ['ease'], height: 156 }, ({ body, change }) => {
  const select = document.createElement('select'), canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')!;
  for (const [name, [label]] of Object.entries(curves)) select.add(new Option(label, name));
  select.add(new Option('Custom', 'Custom'));
  canvas.width = 144;
  canvas.height = 122;
  canvas.style.cssText = 'display:block;margin:auto;touch-action:none;cursor:crosshair';
  body.append(select, canvas);

  let points: [number, number, number, number] = [0, 0, 1, 1], handle = -1;
  select.onchange = () => change(select.value === 'Custom' ? [...points] : select.value as keyof typeof curves as 'linear');
  function draw() {
    const [a, b, c, d] = points.map((v, i) => i % 2 ? 110 - v * 98 : 12 + v * 120);
    ctx.clearRect(0, 0, 144, 122);
    ctx.strokeStyle = '#8996aa';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(12, 110); ctx.lineTo(a, b); ctx.moveTo(132, 12); ctx.lineTo(c, d); ctx.stroke();
    ctx.strokeStyle = ctx.fillStyle = getComputedStyle(body).getPropertyValue('--accent') || '#6388ee';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(12, 110); ctx.bezierCurveTo(a, b, c, d, 132, 12); ctx.stroke();
    for (const [x, y] of [[a, b], [c, d]]) { ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); }
  }
  const move = (event: PointerEvent) => {
    if (handle < 0) return;
    points[handle] = Math.max(0, Math.min(1, (event.offsetX - 12) / 120));
    points[handle + 1] = Math.max(0, Math.min(1, (110 - event.offsetY) / 98));
    draw();
    change([...points]);
  };
  canvas.onpointerdown = event => {
    const distance = (i: number) => Math.hypot(event.offsetX - 12 - points[i] * 120, event.offsetY - 110 + points[i + 1] * 98);
    handle = distance(0) <= distance(2) ? 0 : 2;
    canvas.setPointerCapture(event.pointerId);
    move(event);
  };
  canvas.onpointermove = move;
  canvas.onlostpointercapture = () => { handle = -1; };

  return ({ value, parameter }) => {
    select.setAttribute('aria-label', parameter.label ?? 'Easing');
    // (a script can begin with any of Tenvideo's easings: one that is not in the list is added to it, and has no handles)
    const other = typeof value === 'string' && !curves[value] ? value : undefined;
    if (other && ![...select.options].some(option => option.value === other)) select.add(new Option(other.replace(/\B[A-Z]/g, c => ' ' + c.toLowerCase()).replace(/^./, c => c.toUpperCase()), other));
    select.value = typeof value === 'string' ? value : 'Custom';
    canvas.style.visibility = other ? 'hidden' : '';
    points = [...(typeof value === 'object' ? value : curves[value ?? 'linear']?.[1] ?? curves.linear[1])];
    draw();
  };
});
