import { HERO_RECEIPT_ICONS, HERO_SOURCE_KINDS, HERO_TILE_GLOW } from './hero-figure-art';

/**
 * The hero figure's animation, after the Graspnote landing page's. It loops through scenes:
 * reports travel in from the chat and web tiles and land as receipts in the founder's approvals chat,
 * the bot groups them into one card, Create issue is tapped (by the visitor or, when idle, on
 * its own), and the issue travels out to a tracker tile. It writes attributes on the static SVG
 * directly rather than re-rendering React every frame.
 */

type Scene = {
  reports: [source: number, text: string][];
  title: string;
  f1: string;
  src: string;
  tool: number;
  reply: string;
};

const SCENES: Scene[] = [
  {
    reports: [
      [0, 'Magic link expired early'],
      [1, 'Login link says expired'],
      [2, 'Can’t log in, link dead'],
    ],
    title: 'Bug · 3 reports',
    f1: 'Magic link expires early',
    src: 'From Discord, Telegram and Slack',
    tool: 0,
    reply: 'Filed ENG-212 in Linear.',
  },
  {
    reports: [
      [2, 'Please add dark mode'],
      [0, 'Any dark theme planned?'],
    ],
    title: 'Request · 2 reports',
    f1: 'Dark mode for the dashboard',
    src: 'From Slack and Discord',
    tool: 1,
    reply: 'Filed #318 on GitHub.',
  },
  {
    reports: [
      [1, 'CSV export times out'],
      [0, 'Export spins forever'],
    ],
    title: 'Bug · 2 reports',
    f1: 'CSV export times out',
    src: 'From Telegram and Discord',
    tool: 0,
    reply: 'Filed ENG-219 in Linear.',
  },
  {
    reports: [
      [3, 'Checkout button does nothing'],
      [0, 'Can’t pay, button is dead'],
    ],
    title: 'Bug · 2 reports',
    f1: 'Checkout button does nothing',
    src: 'From the web and Discord',
    tool: 2,
    reply: 'Filed CM-41 in Jira.',
  },
];

const SOURCE_NAMES = ['Discord', 'Telegram', 'Slack', 'Chrome'];
const TOOL_NAMES = ['Linear', 'GitHub', 'Jira'];
const REPORT_SECONDS = 1.5;
const FADES = ['dots', 'card', 'reply', 'r0', 'r1', 'r2'] as const;
type Fade = (typeof FADES)[number];
type Phase = 'report' | 'think' | 'card' | 'wait' | 'press' | 'send' | 'land' | 'clear';

/** Moves x toward target with time constant tau; jumps straight there under reduced motion. */
function follow(x: number, target: number, dt: number, tau: number, calm: boolean): number {
  return calm ? target : x + (target - x) * (1 - Math.exp(-dt / tau));
}

/** Quadratic ease-in-out, for packets travelling along a cable. */
function ease(p: number): number {
  return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
}

/** The approvals chat shows up to three receipts. */
const RECEIPT_ROWS = [0, 1, 2];
const SVG_NS = 'http://www.w3.org/2000/svg';

export function startHeroFigure(root: HTMLElement): () => void {
  const stage = root.querySelector<HTMLElement>('.iso-stage');
  const svg = stage?.querySelector('svg');
  const status = root.querySelector<HTMLElement>('[data-status]');
  if (!stage || !svg || !status) return () => {};

  const part = <T extends Element = SVGElement>(name: string) => svg.querySelector<T>(`[data-part="${name}"]`)!;
  const el = {
    receipts: RECEIPT_ROWS.map((i) => svg.querySelector<SVGGElement>(`[data-receipt="${i}"]`)!),
    glyphs: RECEIPT_ROWS.map((i) => svg.querySelector<SVGGElement>(`[data-receipt-glyph="${i}"]`)!),
    receiptTitles: RECEIPT_ROWS.map((i) => part<SVGTextElement>(`receipt-title-${i}`)),
    dots: part('dots'),
    dot: [...svg.querySelectorAll<SVGCircleElement>('[data-dot]')],
    card: part('card'),
    title: part('card-title'),
    f1: part('card-f1'),
    src: part('card-src'),
    approve: part('approve'),
    tap: part<SVGCircleElement>('tap'),
    reply: part('reply'),
    r1: part('reply-l1'),
    packet: part<SVGCircleElement>('packet'),
    inCables: HERO_TILE_GLOW.in.map((_, i) => svg.querySelector<SVGPathElement>(`[data-cable="in-${i}"]`)!),
    outCables: HERO_TILE_GLOW.out.map((_, i) => svg.querySelector<SVGPathElement>(`[data-cable="out-${i}"]`)!),
  };
  // One glow path per tile, made once; only its opacity changes.
  const glowFor = (side: 'in' | 'out', d: string, index: number) => {
    const host = svg.querySelector(`[data-part="item"][data-side="${side}"][data-index="${index}"]`)!;
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', 'cm-tile-glow');
    path.setAttribute('d', d);
    path.style.opacity = '0';
    host.replaceChildren(path);
    return path;
  };
  const glows = { in: HERO_TILE_GLOW.in.map((d, i) => glowFor('in', d, i)), out: HERO_TILE_GLOW.out.map((d, i) => glowFor('out', d, i)) };
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  const value = Object.fromEntries(FADES.map((name) => [name, 0])) as Record<Fade, number>;
  const target = Object.fromEntries(FADES.map((name) => [name, 0])) as Record<Fade, number>;
  const zeros = (side: 'in' | 'out') => HERO_TILE_GLOW[side].map(() => 0);
  let rise = { in: zeros('in'), out: zeros('out') };
  const riseTarget = { in: zeros('in'), out: zeros('out') };
  let lit = { in: -1, out: -1 };
  let scene = 0;
  let phase: Phase = 'report';
  let t = 0;
  let idle = true;
  let idleTimer = 0;
  let frame = 0;
  let previous = 0;
  let visible = false;

  function load() {
    const sc = SCENES[scene];
    el.receiptTitles.forEach((title, i) => {
      const report = sc.reports[i];
      title.textContent = report ? report[1] : '';
      el.glyphs[i].innerHTML = report ? (HERO_RECEIPT_ICONS[HERO_SOURCE_KINDS[report[0]]] ?? '') : '';
    });
    el.title.textContent = sc.title;
    el.f1.textContent = sc.f1;
    el.src.textContent = sc.src;
    el.r1.textContent = sc.reply;
  }
  /** Says what's happening, for screen readers. */
  function announce(text: string) {
    if (status!.textContent !== text) status!.textContent = text;
  }
  function begin(next: Phase) {
    phase = next;
    t = 0;
  }
  function approve() {
    if (phase !== 'wait') return;
    begin(still.matches ? 'land' : 'press');
    run();
  }
  function packetAlong(path: SVGPathElement, p: number, reverse: boolean) {
    const length = path.getTotalLength();
    const point = path.getPointAtLength((reverse ? 1 - ease(p) : ease(p)) * length);
    el.packet.setAttribute('cx', point.x.toFixed(1));
    el.packet.setAttribute('cy', point.y.toFixed(1));
    el.packet.style.opacity = Math.min(1, p * 6, (1 - p) * 6 + 0.15).toFixed(2);
  }

  function advance(dt: number) {
    const sc = SCENES[scene];
    t += dt;
    switch (phase) {
      case 'report': {
        // Each report rises out of its chat's tile, travels in, and lands as a receipt.
        const i = Math.floor(t / REPORT_SECONDS);
        const local = t - i * REPORT_SECONDS;
        riseTarget.in = zeros('in');
        lit.in = -1;
        el.inCables.forEach((cable) => cable.toggleAttribute('data-live', false));
        if (i < sc.reports.length) {
          const [source, text] = sc.reports[i];
          if (local < 0.5) {
            riseTarget.in[source] = 1;
            lit.in = source;
          }
          if (local > 0.35 && local < 1.25) {
            el.inCables[source].toggleAttribute('data-live', true);
            packetAlong(el.inCables[source], (local - 0.35) / 0.9, true);
          } else el.packet.style.opacity = '0';
          if (local > 1.2) target[`r${i}` as Fade] = 1;
          announce(`A report in ${SOURCE_NAMES[source]}: ${text}.`);
        } else {
          el.packet.style.opacity = '0';
          begin('think');
        }
        break;
      }
      case 'think':
        target.dots = 1;
        announce('Folktender is grouping the reports.');
        el.dot.forEach((dot, i) => (dot.style.opacity = (0.35 + 0.65 * Math.max(0, Math.sin(t * 7 - i * 0.9))).toFixed(2)));
        if (t > 1.1) begin('card');
        break;
      case 'card':
        target.dots = 0;
        target.card = 1;
        if (t > 0.8) begin('wait');
        break;
      case 'wait':
        announce(`Waiting for your OK: ${sc.f1}.`);
        el.approve.toggleAttribute('data-wait', true);
        if (idle && t > 2.2) approve();
        break;
      case 'press': {
        el.approve.toggleAttribute('data-wait', false);
        el.approve.toggleAttribute('data-down', t < 0.3);
        const p = Math.min(1, t / 0.45);
        el.tap.setAttribute('r', (5 + p * 10).toFixed(2));
        el.tap.style.opacity = (0.55 * (1 - p)).toFixed(2);
        if (t > 0.45) begin('send');
        break;
      }
      case 'send': {
        const p = Math.min(1, t / 1.0);
        const cable = el.outCables[sc.tool];
        cable.toggleAttribute('data-live', true);
        packetAlong(cable, p, false);
        announce(`Approved. Filing it in ${TOOL_NAMES[sc.tool]}.`);
        if (p >= 1) {
          el.packet.style.opacity = '0';
          cable.toggleAttribute('data-live', false);
          begin('land');
        }
        break;
      }
      case 'land':
        el.approve.toggleAttribute('data-wait', false);
        riseTarget.out[sc.tool] = 1;
        lit.out = sc.tool;
        if (t > 0.4 || still.matches) target.reply = 1;
        announce(`Done. ${sc.reply}`);
        if (!still.matches && t > 3.2) begin('clear');
        break;
      case 'clear':
        for (const name of FADES) target[name] = 0;
        riseTarget.out = zeros('out');
        lit.out = -1;
        if (t > 0.8) {
          scene = (scene + 1) % SCENES.length;
          load();
          begin('report');
        }
        break;
    }
  }

  function draw() {
    for (const name of ['dots', 'card', 'reply'] as const) el[name].style.opacity = value[name].toFixed(3);
    el.card.setAttribute('transform', `translate(0 ${((1 - value.card) * 6).toFixed(2)})`);
    el.reply.setAttribute('transform', `translate(0 ${((1 - value.reply) * 6).toFixed(2)})`);
    el.receipts.forEach((row, i) => {
      const v = value[`r${i}` as Fade];
      row.style.opacity = v.toFixed(3);
      row.setAttribute('transform', `translate(0 ${((1 - v) * 5).toFixed(2)})`);
    });
    for (const side of ['in', 'out'] as const) {
      glows[side].forEach((path, i) => {
        path.style.opacity = (rise[side][i] * (lit[side] === i ? 1 : 0.6)).toFixed(3);
      });
    }
  }

  function tick(now: number) {
    const dt = previous ? Math.min((now - previous) / 1000, 1 / 30) : 1 / 60;
    previous = now;
    const calm = still.matches;
    advance(dt);
    for (const name of FADES) value[name] = follow(value[name], target[name], dt, 0.14, calm);
    rise = {
      in: rise.in.map((x, i) => follow(x, riseTarget.in[i], dt, 0.12, calm)),
      out: rise.out.map((x, i) => follow(x, riseTarget.out[i], dt, 0.2, calm)),
    };
    draw();
    const parked = (phase === 'wait' && (!idle || calm)) || (calm && phase === 'land');
    frame = visible && !parked ? requestAnimationFrame(tick) : 0;
  }
  function run() {
    if (!frame && visible) {
      previous = 0;
      frame = requestAnimationFrame(tick);
    }
  }

  // Reduced motion: no tour. Show a scene at the approval step; clicking approves it, and
  // clicking again moves to the next scene.
  function stillAt(index: number) {
    scene = index;
    load();
    for (const name of FADES) value[name] = target[name] = 0;
    SCENES[scene].reports.forEach((_, i) => (value[`r${i}` as Fade] = target[`r${i}` as Fade] = 1));
    value.card = target.card = 1;
    rise.out = zeros('out');
    riseTarget.out = zeros('out');
    lit = { in: -1, out: -1 };
    begin('wait');
    draw();
  }

  function touch() {
    idle = false;
    window.clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => {
      idle = true;
      run();
    }, 3600);
  }
  function onClick() {
    touch();
    if (still.matches && phase === 'land') {
      stillAt((scene + 1) % SCENES.length);
      return;
    }
    approve();
  }
  function onKey(event: KeyboardEvent) {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      touch();
      approve();
    }
  }
  stage.addEventListener('pointerenter', touch);
  stage.addEventListener('pointermove', touch);
  stage.addEventListener('focus', touch);
  stage.addEventListener('click', onClick);
  stage.addEventListener('keydown', onKey);
  const observer = new IntersectionObserver(
    (entries) => {
      visible = entries[entries.length - 1].isIntersecting;
      if (visible) run();
    },
    { rootMargin: '120px 0px' },
  );
  observer.observe(stage);

  if (still.matches) stillAt(0);
  else load();
  draw();

  return () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(idleTimer);
    observer.disconnect();
    stage.removeEventListener('pointerenter', touch);
    stage.removeEventListener('pointermove', touch);
    stage.removeEventListener('focus', touch);
    stage.removeEventListener('click', onClick);
    stage.removeEventListener('keydown', onKey);
  };
}
