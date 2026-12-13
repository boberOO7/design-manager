import type { ResolvedTheme } from "@/lib/theme";

const duration = 460;

// The browser supplies one old and one live view. Each circle reverses which
// view is visible inside it, so taps can overlap without recapturing the page.
function waveFrames(x: number, y: number, ages: number[]) {
  const radius = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)));
  if (ages.length === 1) {
    return [0, radius].map(r => ({ clipPath: `circle(${r}px at ${x}px ${y}px)` }));
  }

  // Sample the same ease-out curve for each wave, keeping its original age.
  return Array.from({ length: 25 }, (_, index) => {
    const paths = ages.map(age => {
      const t = Math.min(1, age / duration + index / 24);
      const r = Math.max(.01, radius * t * (2 - t));
      return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
    });
    return { clipPath: `path(evenodd, "${paths.join(" ")}")` };
  });
}

let running: { add: () => void; stop: () => void } | undefined;

export function stopThemeReveal() {
  running?.stop();
}

export function revealTheme(toggle: HTMLButtonElement, next: ResolvedTheme, paint: (theme: ResolvedTheme) => void) {
  const root = document.documentElement;
  if (root.dataset.uiVersion !== "atelier" || !document.startViewTransition ||
      root.dataset.motion === "off" || window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !CSS.supports("clip-path", 'path(evenodd, "M0 0Z")')) {
    stopThemeReveal();
    paint(next);
    return;
  }

  root.dataset.themeReveal = next;
  if (running) {
    running.add();
    return;
  }

  const { left, top, width, height } = toggle.getBoundingClientRect();
  const x = left + width / 2;
  const y = top + height / 2;
  const ages = [0];
  let lastTap = performance.now();
  toggle.dataset.themeSource = "";
  let animation: Animation | undefined;
  const transition = document.startViewTransition(() => {
    if (running === burst) paint(next);
  });

  // During a document capture Chromium routes pointer clicks to <html>.
  // Forward only those inside the original switch. Keyboard clicks stay native.
  function forwardClick(event: MouseEvent) {
    if (event.target === root && toggle.isConnected &&
        Math.abs(event.clientX - x) <= width / 2 && Math.abs(event.clientY - y) <= height / 2) {
      toggle.click();
    }
  }
  root.addEventListener("click", forwardClick);

  function animate() {
    if (running !== burst) return;
    const previous = animation;
    animation = root.animate(waveFrames(x, y, ages), {
      pseudoElement: "::view-transition-new(root)",
      duration,
      easing: ages.length === 1 ? "cubic-bezier(.33333, .66667, .66667, 1)" : "linear",
      fill: "both",
    });
    previous?.cancel();
  }

  function finish() {
    if (running !== burst) return;
    running = undefined;
    root.removeEventListener("click", forwardClick);
    animation?.cancel();
    const finalTheme = root.dataset.themeReveal;
    if (finalTheme === "light" || finalTheme === "dark") paint(finalTheme);
    delete root.dataset.themeReveal;
    delete toggle.dataset.themeSource;
  }

  const burst = {
    add() {
      const now = performance.now();
      const elapsed = Number(animation?.currentTime ?? (now - lastTap));
      lastTap = now;
      for (let i = 0; i < ages.length; i++) ages[i] += elapsed;
      // Two completed circles cancel in an even-odd path.
      while (ages.length > 1 && ages[1] >= duration) ages.splice(0, 2);
      ages.push(0);
      if (animation) animate();
    },
    stop() {
      transition.skipTransition();
      finish();
    },
  };
  running = burst;
  void transition.ready.then(animate).catch(finish);
  void transition.finished.then(finish, finish);
}
