const LOGO_PTS = [
  [3, 17],
  [8.5, 9],
  [13, 14]
] as const;

export function SiteLogo({ size = 22 }: { size?: number }) {
  const pathProps = {
    stroke: "var(--foreground)",
    strokeWidth: "1.8",
    strokeLinecap: "round",
    strokeLinejoin: "round"
  } as const;
  const dotProps = { r: "2", fill: "var(--background)", stroke: "var(--foreground)", strokeWidth: "1.6" } as const;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M3 17 L8.5 9 L13 14 L21 5" {...pathProps} />
      {LOGO_PTS.map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} {...dotProps} />
      ))}
      <circle cx="21" cy="5" r="2.2" fill="var(--kind-request)" />
    </svg>
  );
}
