import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LayoutGrid, X } from 'lucide-react';
import { audioEngine } from '../../audio/AudioEngine';
import { t } from '../../i18n/i18n';

/**
 * The phones' and tablets' build catalog: two rings around the bottom right corner, under the right thumb.
 * The inner ring turns through the categories (the one on the diagonal is active), the outer one
 * through the active category's pieces, split into coloured groups; the corner button folds both.
 *
 * Only a quarter of each ring is on screen, so only a quarter is laid out. The rings turn without
 * React: one animation loop per ring writes transforms while the ring moves and stops with it, and
 * whatever is outside the visible arc is `display: none`.
 */

export interface RadialItem {
  id: string;
  /** Not drawn, the picture says it: for screen readers */
  label: string;
  preview: React.ReactNode;
}
export interface RadialGroup {
  id: string;
  title: string;
  items: RadialItem[];
}
export interface RadialCategory {
  id: string;
  label: string;
  icon: React.ReactNode;
}

/** Angles in degrees as on screen: 180 = left of the corner, 270 = straight up. */
const DIAGONAL = 225;
/** Buttons are drawn between these (a little past the screen edges, so none pops in) */
const SHOW_FROM = 160;
const SHOW_TO = 290;
/** A ring of fewer degrees than this can't loop without its ends showing */
const MIN_LOOP_SPAN = SHOW_TO - SHOW_FROM + 20;
/** Where the first / last piece of a ring that does not loop stops, from the diagonal */
const END_ANGLE = 35;

const RAD = Math.PI / 180;
const deg = (rad: number) => rad / RAD;

const GROUP_COLORS = [
  { fill: '#cfe2f7', text: '#1d5fae' },
  { fill: '#cdebd8', text: '#0b7a52' },
  { fill: '#fbe3b0', text: '#a35a05' },
  { fill: '#e4d6f7', text: '#6b35b8' },
];

export interface RadialSize {
  portrait: boolean;
  /** Radii of the outer ring, the inner ring and the corner button */
  outer: number;
  inner: number;
  core: number;
}

/**
 * A big touch screen that is not a laptop's. The main pointer alone does not tell: tablets with a
 * pen or a mouse report a fine one, so the system counts too (iPads call themselves Macs).
 */
function isTablet(): boolean {
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    /Android|iPad|Tablet/i.test(navigator.userAgent.replace('Tablet PC', '')) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

function measure(): RadialSize | null {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (!document.documentElement.classList.contains('touch-ui')) return null;
  // Touch laptops keep the shelf
  const tablet = Math.min(w, h) >= 600;
  if (tablet && !isTablet()) return null;
  const cap = tablet ? 360 : 310;
  const portrait = h >= w;
  const outer = Math.round(portrait ? Math.min(w * 0.825, h * 0.38, cap) : Math.min(h * 0.7, cap));
  return { portrait, outer, inner: Math.round(outer * 0.62), core: Math.round(outer * 0.27) };
}

/** Ring sizes for this phone or tablet, or null on a PC. */
export function useRadialSize(): RadialSize | null {
  const [size, setSize] = useState(measure);
  useEffect(() => {
    const update = () =>
      setSize((prev) => {
        const next = measure();
        return prev && next && prev.outer === next.outer && prev.portrait === next.portrait ? prev : next;
      });
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return size;
}

/** Side of an item's picture: the outer ring's band without the group titles. */
export const ringPreviewSize = (size: RadialSize) => Math.min(112, size.outer - size.inner - 16);

/** Where the Place button goes: against the outside of the ring (or of the corner button when folded). */
export function placeButtonStyle(size: RadialSize, open: boolean): React.CSSProperties {
  const half = size.portrait ? 36 : 32;
  const r = (open ? size.outer : size.core) + half + 8;
  const a = (size.portrait ? 55 : 20) * RAD;
  return { right: Math.round(r * Math.cos(a) - half), bottom: Math.round(Math.max(6, r * Math.sin(a) - half)) };
}

interface WheelOptions {
  count: number;
  step: number;
  /** Stops only with an item on the diagonal, and reports it */
  onSettle?(index: number): void;
  /** Writes the ring's state to the DOM */
  paint(rotation: number): void;
}

/** Drag, inertia and snapping of one ring. */
class Wheel {
  public opts!: WheelOptions;
  public rotation = 0;
  private velocity = 0; // deg / ms
  private target: number | null = null;
  private raf = 0;
  private lastFrame = 0;
  private lastStep = 0;
  private pointer: { id: number; angle: number; cx: number; cy: number; x: number; y: number; moved: boolean } | null = null;
  private trail: { angle: number; time: number }[] = [];
  private suppressClick = false;

  public get loops(): boolean {
    return this.opts.count * this.opts.step >= MIN_LOOP_SPAN;
  }

  /** Rotation range of a ring that does not loop. */
  private bounds(): [number, number] {
    const span = (this.opts.count - 1) * this.opts.step;
    return span <= END_ANGLE * 2 ? [-span / 2, -span / 2] : [END_ANGLE - span, -END_ANGLE];
  }

  private clamp(rotation: number): number {
    if (this.loops) return rotation;
    const [min, max] = this.bounds();
    return Math.max(min, Math.min(max, rotation));
  }

  public jumpTo(index: number): void {
    this.velocity = 0;
    this.target = null;
    this.rotation = this.clamp(-index * this.opts.step);
    this.lastStep = this.stepIndex();
    this.opts.paint(this.rotation);
  }

  public spinTo(index: number): void {
    const { count, step } = this.opts;
    const total = count * step;
    let diff = (-index * step - (this.target ?? this.rotation)) % total;
    if (diff > total / 2) diff -= total;
    if (diff < -total / 2) diff += total;
    if (Math.abs(diff) < 0.01) return;
    this.target = (this.target ?? this.rotation) + diff;
    this.velocity = 0;
    this.run();
  }

  public stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.pointer = null;
  }

  public readonly down = (e: React.PointerEvent<HTMLElement>): void => {
    if (this.pointer || e.button !== 0) return;
    // The ring is a quarter circle: its centre is the box's bottom right corner
    const box = e.currentTarget.getBoundingClientRect();
    const angle = deg(Math.atan2(e.clientY - box.bottom, e.clientX - box.right));
    this.pointer = { id: e.pointerId, angle, cx: box.right, cy: box.bottom, x: e.clientX, y: e.clientY, moved: false };
    this.trail = [{ angle: 0, time: e.timeStamp }];
    // A finger on a spinning ring stops it, and that touch picks nothing
    this.suppressClick = Math.abs(this.velocity) > 0.02;
    this.velocity = 0;
    this.target = null;
  };

  public readonly move = (e: React.PointerEvent<HTMLElement>): void => {
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    if (!p.moved) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 7) return;
      p.moved = true;
      this.suppressClick = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const angle = deg(Math.atan2(e.clientY - p.cy, e.clientX - p.cx));
    let delta = angle - p.angle;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    p.angle = angle;
    // Past the end of a short ring it drags like on a rubber band
    if (this.clamp(this.rotation) !== this.rotation) delta *= 0.35;
    this.rotation += delta;
    this.trail.push({ angle: this.trail[this.trail.length - 1].angle + delta, time: e.timeStamp });
    while (this.trail.length > 2 && e.timeStamp - this.trail[0].time > 110) this.trail.shift();
    this.run();
  };

  public readonly up = (e: React.PointerEvent<HTMLElement>): void => {
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    this.pointer = null;
    const first = this.trail[0];
    const last = this.trail[this.trail.length - 1];
    if (p.moved && e.timeStamp - last.time < 90) {
      const v = ((last.angle - first.angle) / Math.max(8, last.time - first.time)) * 1.25;
      this.velocity = Math.max(-1.5, Math.min(1.5, v));
    }
    this.run();
  };

  public readonly clickCapture = (e: React.MouseEvent): void => {
    // detail 0: a keyboard or screen reader press, never the end of a drag
    if (this.suppressClick && e.detail !== 0) e.stopPropagation();
    this.suppressClick = false;
  };

  private stepIndex(): number {
    return Math.round(this.rotation / this.opts.step);
  }

  private run(): void {
    if (this.raf) return;
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private settle(): void {
    const { count, step, onSettle } = this.opts;
    const raw = Math.round(-this.rotation / step);
    this.target = -raw * step;
    this.velocity = 0;
    onSettle?.(((raw % count) + count) % count);
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    // Times come from the clock, not the frame count: the 3D scene often runs well below 60 fps
    const dt = Math.max(1, Math.min(50, now - this.lastFrame));
    this.lastFrame = now;
    let moving = false;
    if (!this.pointer) {
      if (this.target === null) {
        if (Math.abs(this.velocity) > 0.002) {
          this.rotation += this.velocity * dt;
          this.velocity *= Math.exp(-0.004 * dt);
          moving = true;
        }
        const inside = this.clamp(this.rotation);
        if (inside !== this.rotation) {
          this.target = inside;
          this.velocity = 0;
        } else if (this.opts.onSettle && Math.abs(this.velocity) < 0.02) {
          this.settle();
        }
      }
      if (this.target !== null) {
        const diff = this.target - this.rotation;
        moving = Math.abs(diff) > 0.05;
        this.rotation = moving ? this.rotation + diff * (1 - Math.exp(-0.0134 * dt)) : this.target;
        if (!moving) this.target = null;
      }
    }
    const step = this.stepIndex();
    if (step !== this.lastStep) {
      this.lastStep = step;
      audioEngine.playWheelTick(!!this.opts.onSettle);
    }
    this.opts.paint(this.rotation);
    if (moving) this.raf = requestAnimationFrame(this.frame);
  };
}

function useWheel(opts: WheelOptions): Wheel {
  const ref = useRef<Wheel | null>(null);
  const wheel = (ref.current ??= new Wheel());
  wheel.opts = opts;
  useEffect(() => () => wheel.stop(), [wheel]);
  return wheel;
}

const wheelProps = (wheel: Wheel) => ({
  onPointerDown: wheel.down,
  onPointerMove: wheel.move,
  onPointerUp: wheel.up,
  onPointerCancel: wheel.up,
  onClickCapture: wheel.clickCapture,
});

/** Angle of item `i`; a looping ring brings it to the copy nearest the diagonal. */
function itemAngle(i: number, rotation: number, step: number, total: number, loops: boolean): number {
  let a = i * step + rotation;
  if (loops) a -= Math.round(a / total) * total;
  return DIAGONAL + a;
}

/** Shows an element only while it is in the visible arc; returns whether it is. */
function showInArc(el: HTMLElement | SVGElement, angle: number): boolean {
  const show = angle > SHOW_FROM && angle < SHOW_TO;
  const display = show ? '' : 'none';
  if (el.style.display !== display) el.style.display = display;
  return show;
}

function placeNode(el: HTMLElement | undefined, angle: number, radius: number): void {
  if (!el || !showInArc(el, angle)) return;
  const x = radius * Math.cos(angle * RAD);
  const y = radius * Math.sin(angle * RAD);
  el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
}

/** Arc for text to run along, centred on the diagonal; the text is then turned to its place. */
function textArc(box: number, radius: number): string {
  const p = (a: number) => `${(box + radius * Math.cos(a * RAD)).toFixed(1)} ${(box + radius * Math.sin(a * RAD)).toFixed(1)}`;
  return `M ${p(DIAGONAL - 80)} A ${radius} ${radius} 0 0 1 ${p(DIAGONAL + 80)}`;
}

const RING = 'absolute bottom-0 right-0 rounded-tl-full touch-none select-none border-t border-l border-[#e9dcc3]';
const NODE = 'absolute left-full top-full flex flex-col items-center justify-center will-change-transform';

const CategoryRing = memo<{
  size: RadialSize;
  categories: RadialCategory[];
  active: string;
  onSelect(id: string): void;
}>(({ size, categories, active, onSelect }) => {
  const nodes = useRef<(HTMLButtonElement | null)[]>([]);
  const label = useRef<SVGTextElement>(null);
  const radius = (size.core + size.inner) / 2 - 5;
  const step = Math.max(21.5, deg(46 / radius));
  const total = categories.length * step;
  const index = Math.max(0, categories.findIndex((c) => c.id === active));

  const wheel = useWheel({
    count: categories.length,
    step,
    onSettle: (i) => categories[i].id !== active && onSelect(categories[i].id),
    paint: (rotation) => {
      for (let i = 0; i < categories.length; i++) {
        const angle = itemAngle(i, rotation, step, total, true);
        placeNode(nodes.current[i] ?? undefined, angle, radius);
        if (i === index && label.current && showInArc(label.current, angle)) {
          label.current.setAttribute('transform', `rotate(${(angle - DIAGONAL).toFixed(2)} ${size.inner} ${size.inner})`);
        }
      }
    },
  });
  useLayoutEffect(() => wheel.jumpTo(index), [wheel, step, categories.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    wheel.opts.paint(wheel.rotation);
    wheel.spinTo(index);
  }, [wheel, index]);

  return (
    <div {...wheelProps(wheel)} className={`${RING} bg-[#f3e9d6] shadow-[-3px_-3px_12px_rgba(60,40,10,0.22)]`} style={{ width: size.inner, height: size.inner }}>
      <svg className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
        <path id="radial-category-arc" d={textArc(size.inner, size.inner - 15)} fill="none" />
        <text ref={label} className="fill-[#7a5a35] text-[10px] font-extrabold uppercase tracking-wider">
          <textPath href="#radial-category-arc" startOffset="50%" textAnchor="middle">{categories[index]?.label}</textPath>
        </text>
      </svg>
      {categories.map((c, i) => (
        <button
          key={c.id}
          ref={(el) => { nodes.current[i] = el; }}
          onClick={() => onSelect(c.id)}
          aria-label={c.label}
          aria-pressed={c.id === active}
          className={`${NODE} w-11 h-11 rounded-full transition-colors [&_svg]:w-5 [&_svg]:h-5 ${
            c.id === active ? 'bg-amber-500 text-white shadow-[0_3px_10px_rgba(60,40,10,0.35)]' : 'text-[#7a6650]'
          }`}
        >
          {c.icon}
        </button>
      ))}
    </div>
  );
});

const ItemRing = memo<{
  size: RadialSize;
  category: string;
  groups: RadialGroup[];
  selectedId: string | null;
  onPick(id: string): void;
}>(({ size, category, groups, selectedId, onPick }) => {
  const nodes = useRef<(HTMLButtonElement | null)[]>([]);
  const wedges = useRef<(SVGGElement | null)[]>([]);
  const labels = useRef<(SVGTextElement | null)[]>([]);
  /** Half of each group title's width on its arc, in degrees */
  const labelHalf = useRef<number[]>([]);

  const flat = useMemo(() => {
    let start = 0;
    return groups.map((group, i) => {
      const from = start;
      start += group.items.length;
      return { group, from, color: GROUP_COLORS[i % GROUP_COLORS.length] };
    });
  }, [groups]);
  const items = useMemo(() => flat.flatMap(({ group, color }) => group.items.map((item, i) => ({ item, color, first: i === 0 }))), [flat]);

  const box = size.outer;
  const labelRadius = box - 13;
  const radius = (size.inner + box - 15) / 2;
  const preview = ringPreviewSize(size);
  // Neighbours touch at up to 1.0 of the picture size (a double bed by a single one): a gap on top
  const step = deg((preview * 1.08) / radius);
  const total = items.length * step;
  const loops = total >= MIN_LOOP_SPAN;

  const wheel = useWheel({
    count: items.length,
    step,
    paint: (rotation) => {
      for (let i = 0; i < items.length; i++) {
        const angle = itemAngle(i, rotation, step, total, loops);
        placeNode(nodes.current[i] ?? undefined, angle, radius);
        const wedge = wedges.current[i];
        if (wedge && showInArc(wedge, angle)) wedge.setAttribute('transform', `rotate(${(angle - DIAGONAL).toFixed(2)} ${box} ${box})`);
      }
      flat.forEach(({ group, from }, g) => {
        const text = labels.current[g];
        if (!text) return;
        let start = DIAGONAL + (from - 0.5) * step + rotation;
        const span = group.items.length * step;
        // The copy of the group that covers most of the screen's quarter
        const seen = (s: number) => Math.min(s + span, 268) - Math.max(s, 182);
        if (loops) {
          start -= Math.round((start + span / 2 - DIAGONAL) / total) * total;
          if (seen(start - total) > seen(start)) start -= total;
          else if (seen(start + total) > seen(start)) start += total;
        }
        // The title stays on screen while any room is left for it inside its group
        const half = labelHalf.current[g] ?? 10;
        const middle = (Math.max(start, 182) + Math.min(start + span, 268)) / 2;
        const angle = span < half * 2 ? start + span / 2 : Math.max(start + half + 1, Math.min(start + span - half - 1, middle));
        const display = seen(start) > 0 ? '' : 'none';
        if (text.style.display !== display) text.style.display = display;
        if (!display) text.setAttribute('transform', `rotate(${(angle - DIAGONAL).toFixed(2)} ${box} ${box})`);
      });
    },
  });

  useLayoutEffect(() => {
    labelHalf.current = flat.map((_, g) => {
      const text = labels.current[g];
      if (!text) return 0;
      text.style.display = '';
      return deg(text.getComputedTextLength() / labelRadius) / 2;
    });
    wheel.opts.paint(wheel.rotation);
  }, [wheel, flat, labelRadius]);
  // A new category opens on the piece in hand, or at its beginning
  useLayoutEffect(() => {
    const selected = items.findIndex(({ item }) => item.id === selectedId);
    // Looping rings start with the first piece at the near end too, not in the middle
    wheel.jumpTo(selected >= 0 ? selected : loops ? END_ANGLE / step : 0);
  }, [wheel, category, step, items.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const wedge = useMemo(() => {
    const p = (r: number, a: number) => `${(box + r * Math.cos(a * RAD)).toFixed(1)} ${(box + r * Math.sin(a * RAD)).toFixed(1)}`;
    const from = DIAGONAL - step / 2;
    const to = DIAGONAL + step / 2 + 0.3; // overlaps the next one: no seam inside a group
    const inner = size.inner - 2;
    return {
      fill: `M ${p(box, from)} A ${box} ${box} 0 0 1 ${p(box, to)} L ${p(inner, to)} A ${inner} ${inner} 0 0 0 ${p(inner, from)} Z`,
      edge: `M ${p(box, from + 0.3)} L ${p(inner, from + 0.3)}`,
    };
  }, [box, size.inner, step]);

  return (
    <div {...wheelProps(wheel)} className={`${RING} bg-[#fffaf0] shadow-[-4px_-4px_18px_rgba(60,40,10,0.28)]`} style={{ width: box, height: box }}>
      <svg className="absolute inset-0 w-full h-full pointer-events-none rounded-tl-full" aria-hidden="true">
        <path id="radial-group-arc" d={textArc(box, labelRadius)} fill="none" />
        {items.map(({ item, color, first }, i) => (
          <g key={item.id} ref={(el) => { wedges.current[i] = el; }}>
            <path d={wedge.fill} fill={color.fill} />
            {first && <path d={wedge.edge} stroke="#fffaf0" strokeWidth="3" />}
          </g>
        ))}
        {flat.map(({ group, color }, g) => (
          <text key={group.id} ref={(el) => { labels.current[g] = el; }} fill={color.text} className="text-[9px] font-extrabold uppercase tracking-wider">
            <textPath href="#radial-group-arc" startOffset="50%" textAnchor="middle">{group.title}</textPath>
          </text>
        ))}
      </svg>
      {items.map(({ item }, i) => (
        <button
          key={item.id}
          ref={(el) => { nodes.current[i] = el; }}
          onClick={() => onPick(item.id)}
          aria-label={item.label}
          aria-pressed={item.id === selectedId}
          style={{ width: preview, height: preview }}
          className={`${NODE} rounded-full transition-colors ${
            item.id === selectedId ? 'bg-amber-500 text-white shadow-[0_3px_10px_rgba(60,40,10,0.35)]' : 'text-[#4a3b2a]'
          }`}
        >
          {item.preview}
        </button>
      ))}
    </div>
  );
});

/** Folds a ring into the corner; hidden for good (no layers kept) once the fold has played. */
const fold = (open: boolean): string =>
  `absolute bottom-0 right-0 origin-bottom-right transition-[transform,opacity,visibility] ${
    open
      ? 'visible opacity-100 scale-100 rotate-0 duration-500 ease-[cubic-bezier(0.34,1.4,0.64,1)] pointer-events-auto'
      : 'invisible opacity-0 scale-[0.25] -rotate-45 duration-300 ease-in pointer-events-none'
  } motion-reduce:transition-none`;

export const RadialBuildMenu = memo<{
  size: RadialSize;
  open: boolean;
  onToggle(): void;
  categories: RadialCategory[];
  category: string;
  onCategory(id: string): void;
  groups: RadialGroup[];
  selectedId: string | null;
  onPick(id: string): void;
}>(({ size, open, onToggle, categories, category, onCategory, groups, selectedId, onPick }) => {
  // The joystick takes the room the shelf would need (ControlsOverlay)
  useEffect(() => {
    document.documentElement.dataset.radialMenu = '1';
    return () => { delete document.documentElement.dataset.radialMenu; };
  }, []);
  const toggle = useCallback(() => {
    audioEngine.playBuildSelect();
    onToggle();
  }, [onToggle]);
  const Icon = open ? X : LayoutGrid;
  return (
    <div className="absolute bottom-0 right-0">
      <div className={fold(open)}>
        <ItemRing size={size} category={category} groups={groups} selectedId={selectedId} onPick={onPick} />
      </div>
      <div className={fold(open)}>
        <CategoryRing size={size} categories={categories} active={category} onSelect={onCategory} />
      </div>
      <button
        onClick={toggle}
        aria-label={t(open ? 'bui.hide' : 'bui.show')}
        aria-expanded={open}
        className="absolute bottom-0 right-0 pointer-events-auto rounded-tl-full bg-[#fffaf0] text-[#4a3b2a] border-t border-l border-[#e9dcc3] shadow-[-3px_-3px_14px_rgba(60,40,10,0.35)] active:bg-amber-100 transition-colors flex items-center justify-center touch-manipulation"
        style={{ width: size.core, height: size.core, paddingLeft: size.core * 0.16, paddingTop: size.core * 0.16 }}
      >
        <Icon className="w-7 h-7" />
      </button>
    </div>
  );
});
