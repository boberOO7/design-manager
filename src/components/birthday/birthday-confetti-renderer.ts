const inks = [
  ["#f05d89", "#ffb6c7"], ["#8566df", "#cebbff"], ["#eca339", "#ffde91"],
  ["#37ab9c", "#95e6cc"], ["#dd7059", "#ffc5a8"], ["#679de0", "#b9dafe"],
  ["#bb74b6", "#f3bde5"],
] as const;

const fullTurn = 2 * Math.PI;
const pulseDuration = 0.09;

function cutPaper(index: number, count: number, compact: boolean) {
  // Distribute destinations across the width, including some crossovers.
  // Neighboring pieces leave for different lanes throughout the same pulse.
  const targetX = (index * 0.61803398875 + Math.random() / count) % 1;
  const fromX = Math.random() < targetX ? 1 : 0;
  const width = (7 + Math.random() * 7) * (compact ? 0.8 : 1);
  return {
    birth: pulseDuration * index / count,
    fromX,
    travelX: targetX - fromX,
    lift: 0.10 + Math.random() * 1.20,
    drag: 4.2 + Math.random() * 2.4,
    fall: 0.285 + Math.random() * 0.045,
    width,
    height: width * (0.36 + Math.random() * 0.40),
    ink: 2 * (index % inks.length),
    phase: Math.random() * fullTurn,
    tumble: (0.8 + Math.random() * 1.1) * fullTurn,
    roll: (Math.random() - 0.5) * 3,
    drift: 5 + Math.random() * 11,
    floorInset: Math.random() * 20 - 5,
    landedAt: Infinity,
    hold: 0.15 + Math.random() * 0.75,
  };
}

export function startConfetti(canvas: HTMLCanvasElement | OffscreenCanvas, width: number, height: number, onEnd: () => void) {
  const count = Math.round(2.8 * Math.min(1150, Math.max(200, width * height / 1350)));
  const brush = canvas.getContext("2d");
  if (!brush || !("fillRect" in brush)) return null;
  const pieces: ReturnType<typeof cutPaper>[] = [];
  // Each colour receives the same share of the burst. Queue its two sides
  // separately so the canvas only changes ink once per side per frame.
  const valuesPerPose = 7;
  const capacity = Math.ceil(count / inks.length) * valuesPerPose;
  const batches = inks.flat().map(ink => ({ ink, poses: new Float32Array(capacity), used: 0 }));
  let emitted = 0;
  let scaleX = 1;
  let scaleY = 1;

  function resize(nextWidth: number, nextHeight: number) {
    width = nextWidth;
    height = nextHeight;
    const ratio = Math.min(1, Math.sqrt(1_100_000 / (width * height)));
    const pixelsX = Math.max(1, Math.round(width * ratio));
    const pixelsY = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== pixelsX) canvas.width = pixelsX;
    if (canvas.height !== pixelsY) canvas.height = pixelsY;
    scaleX = pixelsX / width;
    scaleY = pixelsY / height;
  }

  const paint = (elapsed: number) => {
    brush.resetTransform();
    brush.clearRect(0, 0, canvas.width, canvas.height);
    brush.globalAlpha = 1;
    let lastAlpha = 1;
    const due = Math.min(count, Math.floor(count * elapsed / pulseDuration) + 1);
    while (emitted < due) pieces.push(cutPaper(emitted++, count, width < 600));

    let live = 0;
    for (const p of pieces) {
      const age = elapsed - p.birth;
      const flight = Math.min(age, p.landedAt);
      // Air drag exhausts the launch impulse and gravity takes over continuously.
      const spread = 1 - Math.exp(-p.drag * flight);
      const y = height * (1 - p.lift * spread + p.fall * (flight - spread / p.drag));
      const floor = height - p.floorInset;
      if (age === flight && y >= floor && flight > 0.35) p.landedAt = age;
      const resting = Math.max(0, age - p.landedAt);
      const alpha = Math.min(1, 1 - (resting - p.hold) / 0.85);
      if (alpha <= 0) continue;
      pieces[live++] = p;
      if (y < -p.width) continue;

      const flutter = p.phase + flight * p.tumble;
      const x = width * (p.fromX + p.travelX * spread)
        + spread * p.drift * Math.sin(flutter * 0.46);
      const settled = Math.min(1, resting / 0.22);
      const facing = Math.cos(flutter);
      const tilt = Math.sin(flutter);
      const angle = p.phase + flight * p.roll + tilt * 0.44;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      // Project the turning short edge. A sliver stays visible edge-on.
      const depth = Math.max(0.14, Math.abs(facing)) * (1 - settled * 0.5);
      const shear = tilt * 0.32;
      const batch = batches[p.ink + (facing < 0 ? 1 : 0)];
      const i = batch.used;
      batch.poses[i] = scaleX * cos * p.width;
      batch.poses[i + 1] = scaleY * sin * p.width;
      batch.poses[i + 2] = scaleX * (shear * cos - depth * sin) * p.height;
      batch.poses[i + 3] = scaleY * (shear * sin + depth * cos) * p.height;
      batch.poses[i + 4] = scaleX * x;
      batch.poses[i + 5] = scaleY * (age >= p.landedAt ? floor : y);
      batch.poses[i + 6] = alpha;
      batch.used += valuesPerPose;
    }
    for (const batch of batches) {
      brush.fillStyle = batch.ink;
      const poses = batch.poses;
      for (let i = 0; i < batch.used; i += valuesPerPose) {
        brush.setTransform(poses[i], poses[i + 1], poses[i + 2], poses[i + 3], poses[i + 4], poses[i + 5]);
        if (poses[i + 6] !== lastAlpha) {
          lastAlpha = poses[i + 6];
          brush.globalAlpha = lastAlpha;
        }
        brush.fillRect(-0.5, -0.5, 1, 1);
      }
      batch.used = 0;
    }
    pieces.length = live;
    return live;
  };

  let frame = 0;
  let start: number | undefined;
  let nextPaint = 0;
  const draw = (now: number) => {
    if (start === undefined) {
      start = now;
      nextPaint = now;
    }
    if (now >= nextPaint - 1) {
      nextPaint = Math.max(nextPaint + 1000 / 60, now);
      const live = paint((now - start) / 1000);
      if (!live && emitted >= count) {
        onEnd();
        return;
      }
    }
    frame = requestAnimationFrame(draw);
  };

  resize(width, height);
  frame = requestAnimationFrame(draw);
  return { resize, stop: () => cancelAnimationFrame(frame) };
}
