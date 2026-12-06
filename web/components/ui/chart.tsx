'use client';

import { ChartColumn, Table } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Tooltip } from './tooltip';

/*
 * Charts in plain HTML and SVG, no chart library. The column chart, its scale, the chart and table
 * switch and the table follow Kargul Studio's calendar-app-design (MIT, THIRD_PARTY_NOTICES.md); the
 * crosshair, the single readout beside the hovered column, and the area's fading wash follow Dub's
 * charts, redrawn here; the hover readout's rows follow statsnap's. Marks follow the dataviz rules:
 * columns at most 24px with 4px rounded tops, 2px gaps between stacked parts, a 2px line, hairline
 * grids, and one label, on the peak or the end, with every other value in the readout and the table.
 */

export interface Series {
  id: string;
  label: string;
  /** A CSS color, from the --chart-* tokens. */
  color: string;
}

/** One x position: a day, a week or a month, with one value per series (null: nothing to plot). */
export interface Slot {
  key: string;
  /** Under the axis ("Oct 14"). */
  label: string;
  /** At the head of the readout and in the accessible name ("Tue, Oct 14"). */
  title: string;
  values: (number | null)[];
  /** A week or month the period only partly covers: drawn faded. */
  partial?: boolean;
}

/** Round axis ticks for counts: 0 to a clean top in about `count` whole steps of 1, 2 or 5 (Kargul's niceScale, without 2.5). */
export function niceScale(max: number, count = 4): { top: number; ticks: number[] } {
  if (!(max > 0)) return { top: 4, ticks: [0, 1, 2, 3, 4] };
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const nice = [1, 2, 5].find((s) => norm <= s) ?? 10;
  const step = Math.max(1, nice * mag);
  const top = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return { top, ticks };
}

const HEIGHT = 200;
/** At most this many x labels from 768px, and this many below it, counted back from the latest. */
const LABELS_WIDE = 8;
const LABELS_NARROW = 4;

interface PlotProps {
  slots: Slot[];
  series: Series[];
  height: number;
  y: (v: number) => number;
  active: number | null;
  width: number;
  animate: boolean;
}

/**
 * What every chart here shares: the y axis and hairline grid, the x labels, one hit column per slot
 * (hover, or Tab once and then arrows, Home and End), the hover band and the readout beside it.
 * The plot itself is drawn by `plot`.
 */
function ChartFrame({
  label,
  slots,
  series,
  top,
  ticks,
  formatTick,
  readout,
  plot,
  animate,
  band = true,
}: {
  label: string;
  slots: Slot[];
  series: Series[];
  top: number;
  ticks: number[];
  formatTick: (v: number) => string;
  readout: (slot: Slot) => ReactNode;
  plot: (p: PlotProps) => ReactNode;
  animate: boolean;
  /** A tinted band behind the hovered column; lines draw a crosshair instead. */
  band?: boolean;
}) {
  const [active, setActive] = useState<number | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const width = useWidth(plotRef);
  const n = slots.length;
  const y = (v: number) => (top > 0 ? (v / top) * HEIGHT : 0);
  const focusable = active ?? n - 1;
  const grid: CSSProperties = { gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` };
  const wide = Math.max(1, Math.ceil(n / LABELS_WIDE));
  const narrow = Math.max(1, Math.ceil(n / LABELS_NARROW));

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const at = active ?? n - 1;
    const next = ({ ArrowRight: Math.min(n - 1, at + 1), ArrowLeft: Math.max(0, at - 1), Home: 0, End: n - 1 } as Record<string, number>)[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(next);
    e.currentTarget.querySelectorAll<HTMLElement>('[data-chart-slot]')[next]?.focus();
  }

  return (
    <div className="flex gap-2 pt-2">
      <div className="relative w-9 shrink-0" style={{ height: HEIGHT }} aria-hidden>
        {ticks.map((t) => (
          <span key={t} className="absolute right-0 translate-y-1/2 text-xs text-fg-4 tabular-nums" style={{ bottom: y(t) }}>
            {formatTick(t)}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div ref={plotRef} className="relative" style={{ height: HEIGHT }}>
          {ticks.map((t) => (
            <div key={t} aria-hidden className={cn('pointer-events-none absolute inset-x-0 border-t', t === 0 ? 'border-border-strong' : 'border-border')} style={{ bottom: y(t) }} />
          ))}
          <div className="absolute inset-0">{plot({ slots, series, height: HEIGHT, y, active, width, animate })}</div>
          <div role="group" aria-label={label} className="absolute inset-0 grid" style={grid} onKeyDown={onKeyDown} onPointerLeave={() => setActive(null)}>
            {slots.map((s, i) => (
              <button
                key={s.key}
                type="button"
                data-chart-slot
                tabIndex={i === focusable ? 0 : -1}
                aria-label={`${s.title}: ${series.map((x, si) => `${x.label} ${s.values[si] ?? 'none'}`).join(', ')}`}
                onPointerEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={(e) => {
                  if (!e.currentTarget.parentElement?.contains(e.relatedTarget)) setActive(null);
                }}
                className={cn('h-full rounded-md outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)] focus-visible:ring-inset', band && i === active && 'bg-[var(--tint-hover)]')}
              />
            ))}
          </div>
          {active !== null && slots[active] && (
            <div
              aria-hidden
              className="pointer-events-none absolute top-0 z-10 flex min-w-36 flex-col gap-1.5 rounded-lg bg-surface px-3 py-2 text-xs shadow-[0_0_0_1px_var(--border),0_6px_16px_-4px_var(--drop-pop-2)]"
              style={active < n / 2 ? { left: `calc(${((active + 1) / n) * 100}% + 6px)` } : { right: `calc(${((n - active) / n) * 100}% + 6px)` }}
            >
              <span className="font-medium whitespace-nowrap text-fg-3">{slots[active].title}</span>
              {readout(slots[active])}
            </div>
          )}
        </div>
        <div className="mt-2 grid" style={grid} aria-hidden>
          {slots.map((s, i) => {
            const fromEnd = n - 1 - i;
            const showWide = fromEnd % wide === 0;
            const showNarrow = fromEnd % narrow === 0;
            return (
              <span key={s.key} className="flex min-w-0 justify-center">
                <span className={cn('text-xs whitespace-nowrap text-fg-4', i === n - 1 && 'text-fg-3', !showNarrow && 'max-md:invisible', !showWide && 'md:invisible')}>{showWide || showNarrow ? s.label : ''}</span>
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** The plot's width in pixels, for SVG drawn at its real size (so a 2px line stays 2px). */
function useWidth(ref: React.RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** A readout row: a short line in the series color, the value, then what it is. */
export function ReadoutRow({ color, value, label }: { color?: string; value: ReactNode; label: ReactNode }) {
  return (
    <span className="flex items-center gap-2 whitespace-nowrap">
      {color ? <span aria-hidden className="h-0.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} /> : <span aria-hidden className="w-2.5 shrink-0" />}
      <span className="font-semibold text-fg tabular-nums">{value}</span>
      <span className="text-fg-3">{label}</span>
    </span>
  );
}

/**
 * Stacked columns, the first series at the baseline. The peak's total sits on its cap; every
 * value is in the readout. Columns rise once when `animate` (a click, not a key).
 */
export function ColumnChart({ label, slots, series, format = (v) => v.toLocaleString('en-US'), animate }: { label: string; slots: Slot[]; series: Series[]; format?: (v: number) => string; animate: boolean }) {
  const totals = slots.map((s) => s.values.reduce<number>((a, v) => a + (v ?? 0), 0));
  const max = Math.max(0, ...totals);
  const { top, ticks } = niceScale(max);
  const peak = max > 0 ? totals.lastIndexOf(max) : -1;

  return (
    <ChartFrame
      label={label}
      slots={slots}
      series={series}
      top={top}
      ticks={ticks}
      formatTick={format}
      animate={animate}
      readout={(slot) => {
        const total = slot.values.reduce<number>((a, v) => a + (v ?? 0), 0);
        return (
          <>
            {series.map((s, si) => (
              <ReadoutRow key={s.id} color={s.color} value={format(slot.values[si] ?? 0)} label={s.label} />
            ))}
            {series.length > 1 && <ReadoutRow value={format(total)} label="Total" />}
          </>
        );
      }}
      plot={({ y }) => (
        <div className="grid h-full" style={{ gridTemplateColumns: `repeat(${slots.length}, minmax(0, 1fr))` }} aria-hidden>
          {slots.map((slot, i) => {
            const total = totals[i];
            const topIndex = slot.values.reduce<number>((acc, v, idx) => ((v ?? 0) > 0 ? idx : acc), -1);
            return (
              <div key={slot.key} className="relative flex h-full flex-col items-center justify-end px-px">
                {i === peak && (
                  <span className="absolute left-1/2 -translate-x-1/2 text-xs font-medium whitespace-nowrap text-fg-2 tabular-nums" style={{ bottom: y(total) + 6 }}>
                    {format(total)}
                  </span>
                )}
                <span className={cn('flex w-full max-w-6 flex-col-reverse gap-[2px]', animate && 'chart-grow', slot.partial && 'opacity-50')} style={animate ? { animationDelay: `${Math.min(i * 12, 180)}ms` } : undefined}>
                  {slot.values.map((v, si) =>
                    (v ?? 0) > 0 ? (
                      <span key={series[si].id} className={cn('w-full', si === topIndex && 'rounded-t-[4px]')} style={{ height: Math.max(2, y(v ?? 0) - (si === topIndex ? 0 : 2)), background: series[si].color }} />
                    ) : null,
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
    />
  );
}

/**
 * One series as a 2px line over a wash that fades to nothing (Dub's area), on a fixed scale (0 to
 * `max`). A slot with no value breaks the line. The latest value is labeled at its dot; hovering
 * draws a crosshair and a ringed dot instead.
 */
export function LineChart({ label, slots, series, max, ticks, format, animate }: { label: string; slots: Slot[]; series: Series; max: number; ticks: number[]; format: (v: number) => string; animate: boolean }) {
  const gradient = useId();
  return (
    <ChartFrame
      label={label}
      slots={slots}
      series={[series]}
      top={max}
      ticks={ticks}
      formatTick={format}
      animate={animate}
      band={false}
      readout={(slot) => <ReadoutRow color={series.color} value={slot.values[0] === null ? '—' : format(slot.values[0])} label={series.label} />}
      plot={({ height, y, active, width }) => {
        if (!width) return null;
        const n = slots.length;
        const x = (i: number) => ((i + 0.5) / n) * width;
        const py = (v: number) => height - y(v);
        // Runs of slots with a value; a gap breaks the line.
        const runs: number[][] = [];
        slots.forEach((s, i) => {
          if (s.values[0] === null) return;
          const last = runs.at(-1);
          if (last && last.at(-1) === i - 1) last.push(i);
          else runs.push([i]);
        });
        const latest = runs.at(-1)?.at(-1);
        const dotAt = active ?? latest;
        const dotValue = dotAt === undefined ? null : slots[dotAt]?.values[0];
        return (
          <svg width={width} height={height} className={cn('overflow-visible', animate && 'reveal')} aria-hidden>
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" style={{ stopColor: series.color, stopOpacity: 0.2 }} />
                <stop offset="1" style={{ stopColor: series.color, stopOpacity: 0 }} />
              </linearGradient>
            </defs>
            {runs.map((run) => {
              const line = run.map((i, k) => `${k ? 'L' : 'M'}${x(i)},${py(slots[i].values[0]!)}`).join(' ');
              return (
                <g key={run[0]}>
                  {run.length > 1 && <path d={`${line} L${x(run.at(-1)!)},${height} L${x(run[0])},${height} Z`} fill={`url(#${gradient})`} />}
                  {run.length > 1 ? <path d={line} fill="none" stroke={series.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" /> : <circle cx={x(run[0])} cy={py(slots[run[0]].values[0]!)} r={3} fill={series.color} />}
                </g>
              );
            })}
            {active !== null && <line x1={x(active)} x2={x(active)} y1={0} y2={height} stroke="var(--text-3)" strokeOpacity={0.5} strokeWidth={1} />}
            {dotAt !== undefined && dotValue !== null && dotValue !== undefined && (
              <>
                <circle cx={x(dotAt)} cy={py(dotValue)} r={4} fill={series.color} stroke="var(--surface)" strokeWidth={2} />
                {active === null && (
                  <text x={x(dotAt) - 8} y={py(dotValue) < 18 ? py(dotValue) + 18 : py(dotValue) - 10} textAnchor="end" className="fill-[var(--text-2)] text-xs font-medium tabular-nums">
                    {format(dotValue)}
                  </text>
                )}
              </>
            )}
          </svg>
        );
      }}
    />
  );
}

/** Which series are which: a swatch for columns, a short line for a line. */
export function Legend({ series, shape = 'box' }: { series: Series[]; shape?: 'box' | 'line' }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {series.map((s) => (
        <li key={s.id} className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
          <span aria-hidden className={shape === 'box' ? 'size-2.5 rounded-[3px]' : 'h-0.5 w-3 rounded-full'} style={{ background: s.color }} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

export type ChartView = 'chart' | 'table';

/** Chart or table, so every number can be read without hovering (Kargul's toggle). */
export function ViewToggle({ value, onChange }: { value: ChartView; onChange: (v: ChartView) => void }) {
  const options = [
    { id: 'chart' as const, label: 'Chart view', Icon: ChartColumn },
    { id: 'table' as const, label: 'Table view', Icon: Table },
  ];
  return (
    <div role="group" aria-label="View" className="flex shrink-0 items-center rounded-lg bg-surface-2 p-0.5">
      {options.map(({ id, label, Icon }) => (
        <Tooltip key={id} label={label}>
          <button
            type="button"
            aria-label={label}
            aria-pressed={value === id}
            onClick={() => onChange(id)}
            className={cn('press grid size-8 place-items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)] md:size-7', value === id ? 'bg-surface text-fg shadow-[0_0_0_1px_var(--border),0_1px_2px_var(--drop-pop-2)]' : 'text-fg-3 hover:text-fg')}
          >
            <Icon className="size-3.5" aria-hidden />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

/** The chart's numbers as a table: the first column left, the rest right-aligned, totals at the foot. */
export function ChartTable({ caption, head, rows, foot }: { caption: string; head: string[]; rows: { key: string; cells: ReactNode[] }[]; foot?: ReactNode[] }) {
  const cell = (i: number) => cn('h-9 px-3 whitespace-nowrap', i === 0 ? 'text-left' : 'text-right tabular-nums');
  return (
    <div className="max-h-[264px] overflow-auto rounded-lg shadow-[0_0_0_1px_var(--border)]">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0">
          <tr>
            {head.map((h, i) => (
              <th key={h} scope="col" className={cn(cell(i), 'bg-surface-2 font-medium text-fg-3')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-border">
              {r.cells.map((c, i) => (
                <td key={i} className={cn(cell(i), 'text-fg-2', i === 0 && 'text-fg')}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot className="sticky bottom-0">
            <tr>
              {foot.map((c, i) => (
                <td key={i} className={cn(cell(i), 'bg-surface-2 font-medium text-fg shadow-[inset_0_1px_0_var(--border-strong)]')}>
                  {c}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
