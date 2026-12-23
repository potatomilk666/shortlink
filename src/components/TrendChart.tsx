import { useState } from 'react';
import type { DailyPoint } from '../utils/analytics';

interface TrendChartProps {
  points: DailyPoint[];
  height?: number;
}

export function TrendChart({ points, height = 168 }: TrendChartProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const maxCount = Math.max(1, ...points.map((p) => p.count));
  const chartTop = 18;
  const chartBottom = height - 28;
  const usableHeight = chartBottom - chartTop;
  const totalWidth = 420;
  const slotWidth = totalWidth / Math.max(1, points.length);
  const barWidth = Math.min(32, slotWidth * 0.52);

  return (
    <div className="trend-chart-wrap">
      <svg
        viewBox={`0 0 ${totalWidth} ${height}`}
        className="trend-chart-svg"
        role="img"
        aria-label="近 7 日点击趋势柱状图"
      >
        {[0, 0.5, 1].map((ratio) => {
          const y = chartBottom - ratio * usableHeight;
          return (
            <line
              key={ratio}
              x1={0}
              y1={y}
              x2={totalWidth}
              y2={y}
              className="chart-grid-line"
            />
          );
        })}

        {points.map((point, idx) => {
          const barH =
            point.count === 0
              ? 3
              : Math.max(8, (point.count / maxCount) * usableHeight);
          const x = idx * slotWidth + (slotWidth - barWidth) / 2;
          const y = chartBottom - barH;
          const isActive = activeIndex === idx;

          return (
            <g
              key={point.dayKey}
              className="chart-bar-group"
              onMouseEnter={() => setActiveIndex(idx)}
              onMouseLeave={() => setActiveIndex(null)}
              onClick={() =>
                setActiveIndex((prev) => (prev === idx ? null : idx))
              }
            >
              <rect
                x={idx * slotWidth}
                y={0}
                width={slotWidth}
                height={height}
                fill="transparent"
              />
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={barH}
                rx={5}
                className={
                  point.count === 0
                    ? 'chart-bar-empty'
                    : isActive
                      ? 'chart-bar-active'
                      : 'chart-bar'
                }
              />
              {(point.count > 0 || isActive) && (
                <text
                  x={x + barWidth / 2}
                  y={Math.max(12, y - 6)}
                  textAnchor="middle"
                  className="chart-value-label"
                >
                  {point.count}
                </text>
              )}
              <text
                x={x + barWidth / 2}
                y={height - 8}
                textAnchor="middle"
                className={isActive ? 'chart-axis-active' : 'chart-axis-label'}
              >
                {point.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
