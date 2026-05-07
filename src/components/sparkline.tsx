type Props = {
  values: number[];
  width?: number;
  height?: number;
  stroke?: string;
  fill?: string;
  strokeWidth?: number;
};

export function Sparkline({
  values,
  width = 80,
  height = 22,
  stroke = "var(--accent)",
  fill = "rgba(255, 176, 0, 0.12)",
  strokeWidth = 1.5,
}: Props) {
  if (values.length < 2) {
    return (
      <svg width={width} height={height} aria-hidden>
        <line
          x1={0}
          x2={width}
          y1={height / 2}
          y2={height / 2}
          stroke="var(--border)"
          strokeWidth={1}
        />
      </svg>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const stepX = width / (values.length - 1);
  const points = values
    .map((v, i) => `${(i * stepX).toFixed(2)},${(height - ((v - min) / range) * height).toFixed(2)}`)
    .join(" ");
  const last = values[values.length - 1] ?? 0;
  const first = values[0] ?? 0;
  const trendUp = last >= first;
  return (
    <svg width={width} height={height} aria-hidden style={{ display: "block" }}>
      <polyline
        fill="none"
        stroke={trendUp ? "var(--yes)" : "var(--no)"}
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
        strokeLinecap="round"
        points={points}
      />
      <polygon
        fill={trendUp ? "rgba(22, 163, 74, 0.12)" : "rgba(220, 38, 38, 0.12)"}
        points={`0,${height} ${points} ${width},${height}`}
      />
    </svg>
  );
}

export function MicroBars({
  values,
  width = 80,
  height = 22,
}: {
  values: number[];
  width?: number;
  height?: number;
}) {
  if (values.length === 0) return <svg width={width} height={height} aria-hidden />;
  const max = Math.max(...values, 1);
  const barW = width / values.length - 1;
  return (
    <svg width={width} height={height} aria-hidden style={{ display: "block" }}>
      {values.map((v, i) => {
        const h = (v / max) * height;
        return (
          <rect
            key={i}
            x={i * (barW + 1)}
            y={height - h}
            width={barW}
            height={h}
            fill={v > 0 ? "var(--accent)" : "var(--border)"}
          />
        );
      })}
    </svg>
  );
}
