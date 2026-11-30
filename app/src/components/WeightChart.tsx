import { useState } from 'react';
import { type LayoutChangeEvent, Text, View } from 'react-native';
import Svg, { Circle, Line, Polyline, Text as SvgText } from 'react-native-svg';

import { num, shortDate } from '@/lib/format';
import type { WeightPoint } from '@/lib/types';
import { useTheme } from './theme';

const HEIGHT = 200;
const PAD = { top: 12, right: 12, bottom: 24, left: 40 };

/** Pomiary (kropki), linia trendu i linia celu. */
export function WeightChart({ points, goal }: { points: WeightPoint[]; goal: number | null }) {
  const t = useTheme();
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  const values = points.flatMap((p) => [p.kg, p.trend_kg]).filter((v): v is number => v !== null);
  if (points.length < 2 || !values.length) {
    return (
      <View onLayout={onLayout} style={{ height: 80, justifyContent: 'center' }}>
        <Text style={{ color: t.muted, textAlign: 'center' }}>Wykres pojawi się po kilku pomiarach.</Text>
      </View>
    );
  }

  let min = Math.min(...values);
  let max = Math.max(...values);
  if (goal !== null && goal >= min - 3) min = Math.min(min, goal);
  const span = Math.max(1, max - min);
  min -= span * 0.1;
  max += span * 0.1;

  const innerW = Math.max(1, width - PAD.left - PAD.right);
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const first = new Date(points[0].date).getTime();
  const last = new Date(points[points.length - 1].date).getTime();
  const x = (date: string) => PAD.left + ((new Date(date).getTime() - first) / Math.max(1, last - first)) * innerW;
  const y = (v: number) => PAD.top + (1 - (v - min) / (max - min)) * innerH;

  const trend = points
    .filter((p) => p.trend_kg !== null)
    .map((p) => `${x(p.date)},${y(p.trend_kg as number)}`)
    .join(' ');
  const ticks = [max - (max - min) * 0.1, (max + min) / 2, min + (max - min) * 0.1];

  return (
    <View onLayout={onLayout} style={{ height: HEIGHT }}>
      {width > 0 && (
        <Svg width={width} height={HEIGHT}>
          {ticks.map((v) => (
            <SvgText key={v} x={PAD.left - 6} y={y(v) + 4} fontSize={10} fill={t.muted} textAnchor="end">
              {num(v, 1)}
            </SvgText>
          ))}
          {ticks.map((v) => (
            <Line key={`l${v}`} x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} stroke={t.border} strokeWidth={1} />
          ))}
          {goal !== null && goal >= min && goal <= max && (
            <Line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={y(goal)}
              y2={y(goal)}
              stroke={t.primary}
              strokeDasharray="6 4"
              strokeWidth={1.5}
            />
          )}
          {points
            .filter((p) => p.kg !== null)
            .map((p) => (
              <Circle key={p.date} cx={x(p.date)} cy={y(p.kg as number)} r={3} fill={t.muted} opacity={0.7} />
            ))}
          <Polyline points={trend} fill="none" stroke={t.primary} strokeWidth={2.5} />
          <SvgText x={PAD.left} y={HEIGHT - 6} fontSize={10} fill={t.muted}>
            {shortDate(points[0].date)}
          </SvgText>
          <SvgText x={width - PAD.right} y={HEIGHT - 6} fontSize={10} fill={t.muted} textAnchor="end">
            {shortDate(points[points.length - 1].date)}
          </SvgText>
        </Svg>
      )}
    </View>
  );
}
