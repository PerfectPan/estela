import { For } from "solid-js";

type Shape =
  | { readonly t: "p"; readonly d: string }
  | { readonly t: "c"; readonly x: number; readonly y: number; readonly r: number }
  | {
      readonly t: "r";
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
      readonly rx: number;
    };
const p = (d: string): Shape => ({ t: "p", d });
const c = (x: number, y: number, r: number): Shape => ({ t: "c", x, y, r });
// prettier-ignore
const ICONS = {
  chevronRight: [p('M9 6 L15 12 L9 18')], chevronDown: [p('M6 9 L12 15 L18 9')],
  warning: [p('M12 4 L21 19 H3 Z'), p('M12 10 V13.5'), p('M12 16.3 V16.4')],
  eye: [p('M2.5 12 C5 7 8.5 5 12 5 C15.5 5 19 7 21.5 12 C19 17 15.5 19 12 19 C8.5 19 5 17 2.5 12 Z'), c(12, 12, 2.8)],
  check: [p('M5 12.5 L10 17 L19 7')], export: [p('M12 4 V15'), p('M7.5 8.5 L12 4 L16.5 8.5'), p('M5 14 V19 H19 V14')],
  close: [p('M7 7 L17 17 M17 7 L7 17')], hooks: [p('M5 9 H19 M5 15 H19')],
  compact: [p('M4 7 H20 M4 17 H20'), p('M9 10.5 L12 13.5 L15 10.5')], arrowRight: [p('M5 12 H19 M13 6 L19 12 L13 18')],
  search: [c(11, 11, 6.5), p('M16 16 L20.5 20.5')], system: [{ t: 'r', x: 3.5, y: 4.5, w: 17, h: 12, rx: 2 }, p('M9 20 H15 M12 16.5 V20')],
  sun: [c(12, 12, 4), p('M12 3 V5 M12 19 V21 M3 12 H5 M19 12 H21 M5.6 5.6 L7 7 M17 17 L18.4 18.4 M5.6 18.4 L7 17 M17 7 L18.4 5.6')],
  moon: [p('M20 14.5 A8 8 0 1 1 9.5 4 A6.5 6.5 0 0 0 20 14.5 Z')], terminal: [p('M5 8 L9 12 L5 16 M11 16 H19')],
  copy: [{ t: 'r', x: 9, y: 9, w: 11, h: 11, rx: 2 }, p('M5 15 H4 A2 2 0 0 1 2 13 V4 A2 2 0 0 1 4 2 H13 A2 2 0 0 1 15 4 V5')],
  subagent: [c(6, 6, 2.2), c(6, 18, 2.2), c(18, 9, 2.2), p('M6 8.2 V15.8 M6 13 C6 10 18 13 18 11.2')], bars: [p('M3 5 H21 M3 12 H16 M3 19 H11')],
} satisfies Record<string, readonly Shape[]>;
export type IconName = keyof typeof ICONS;

const SVG = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true"
} as const;

export function Icon(props: { name: IconName; size?: number; class?: string; strokeWidth?: string }) {
  const sz = () => props.size ?? 14;
  return (
    <svg width={sz()} height={sz()} class={props.class} {...SVG} stroke-width={props.strokeWidth ?? "1.8"}>
      <For each={ICONS[props.name]}>
        {(s) =>
          s.t === "p" ? (
            <path d={s.d} />
          ) : s.t === "c" ? (
            <circle cx={s.x} cy={s.y} r={s.r} />
          ) : (
            <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={s.rx} />
          )
        }
      </For>
    </svg>
  );
}
