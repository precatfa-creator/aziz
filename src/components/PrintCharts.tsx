/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Charts for paper. Plain SVG rather than Recharts: they are laid out while
 * hidden, where Recharts measures every label as zero wide, and as vectors they
 * print at the printer's own resolution. Income is dark green and spending is
 * light amber, a pair that also stays apart in black and white and for
 * colour-blind readers.
 */

import React from 'react';

export const INCOME = '#047857';
export const SPENDING = '#f59e0b';
const INK = '#334155';
const GRID = '#e2e8f0';
const W = 700;
const LEFT = 48;
const RIGHT = 12;
const TOP = 20;

const compact = (v: number, max: number) => {
  if (v === 0) return '0';
  const n = max >= 10000 ? `${(v / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}K` : v.toLocaleString('en-US', { maximumFractionDigits: 1 });
  return n.replace('-', '−');
};

/** Clean axis steps covering lo..hi, zero included. */
export function ticks(lo: number, hi: number): number[] {
  const min = Math.min(0, lo);
  const max = Math.max(0, hi);
  const raw = (max - min || 1) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let i = Math.floor(min / step); i <= Math.ceil(max / step); i++) out.push(i * step);
  return out;
}

const Frame: React.FC<{ height: number; values: number[]; labels: string[]; title: string; children: (y: (v: number) => number, x: (i: number) => number, band: number) => React.ReactNode }> = ({ height, values, labels, title, children }) => {
  const t = ticks(Math.min(...values), Math.max(...values));
  const lo = t[0];
  const hi = t[t.length - 1];
  const bottom = height - 22;
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - TOP);
  const band = (W - LEFT - RIGHT) / labels.length;
  const x = (i: number) => LEFT + band * (i + 0.5);
  const big = Math.max(Math.abs(lo), Math.abs(hi));
  return (
    <svg viewBox={`0 0 ${W} ${height}`} width="100%" role="img" aria-label={title} direction="ltr" style={{ display: 'block' }} fontSize={10} fill={INK}>
      {t.map((v) => (
        <g key={v}>
          <line x1={LEFT} x2={W - RIGHT} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#94a3b8' : GRID} strokeWidth={1} />
          <text x={LEFT - 6} y={y(v) + 3.5} textAnchor="end">{compact(v, big)}</text>
        </g>
      ))}
      {children(y, x, band)}
      {labels.map((l, i) => (
        <text key={i} x={x(i)} y={height - 6} textAnchor="middle" fontSize={labels.length > 12 ? 8 : 10}>{l}</text>
      ))}
    </svg>
  );
};

/** A column with its data end rounded and its base square on the zero line. */
const column = (x: number, w: number, y0: number, y1: number) => {
  const h = y0 - y1;
  const r = Math.min(4, w / 2, h);
  return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
};

export const FlowChart: React.FC<{ data: { label: string; income: number; spending: number }[]; title: string }> = ({ data, title }) => {
  const peak = (k: 'income' | 'spending') => data.reduce((best, d, i) => (d[k] > data[best][k] ? i : best), 0);
  const peaks = { income: peak('income'), spending: peak('spending') };
  const max = Math.max(...data.flatMap((d) => [d.income, d.spending]));
  return (
    <Frame height={195} title={title} labels={data.map((d) => d.label)} values={[0, max]}>
      {(y, x, band) => {
        const w = Math.min(22, band * 0.36);
        return data.map((d, i) => (
          <g key={i}>
            {(['income', 'spending'] as const).map((k) => {
              if (d[k] <= 0) return null;
              const left = k === 'income' ? x(i) - w - 1 : x(i) + 1;
              return (
                <g key={k}>
                  <path d={column(left, w, y(0), y(d[k]))} fill={k === 'income' ? INCOME : SPENDING} />
                  {peaks[k] === i && (
                    <text x={k === 'income' ? left + w : left} y={y(d[k]) - 5} textAnchor={k === 'income' ? 'end' : 'start'} fontWeight={700}>{compact(d[k], max)}</text>
                  )}
                </g>
              );
            })}
          </g>
        ));
      }}
    </Frame>
  );
};

export const BalanceChart: React.FC<{ data: { label: string; value: number }[]; title: string }> = ({ data, title }) => {
  const values = data.map((d) => d.value);
  const big = Math.max(...values.map(Math.abs));
  const last = data.length - 1;
  return (
    <Frame height={150} title={title} labels={data.map((d) => d.label)} values={values}>
      {(y, x) => (
        <>
          <path d={`M${x(0)},${y(0)}${data.map((d, i) => `L${x(i)},${y(d.value)}`).join('')}L${x(last)},${y(0)}Z`} fill={INCOME} fillOpacity={0.1} />
          <polyline points={data.map((d, i) => `${x(i)},${y(d.value)}`).join(' ')} fill="none" stroke={INCOME} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x(last)} cy={y(data[last].value)} r={5} fill={INCOME} stroke="#fff" strokeWidth={2} />
          <text x={x(last)} y={y(data[last].value) - 10} textAnchor="middle" fontWeight={700}>{compact(data[last].value, big)}</text>
        </>
      )}
    </Frame>
  );
};

/** A share of the whole, drawn in a table cell. */
export const ShareBar: React.FC<{ share: number; color?: string }> = ({ share, color = INCOME }) => (
  <svg viewBox="0 0 100 8" width="100%" height={8} preserveAspectRatio="none" aria-hidden="true" className="block rtl:-scale-x-100">
    <rect width={100} height={8} fill="#f1f5f9" />
    <rect width={Math.max(share > 0 ? 0.8 : 0, share * 100)} height={8} fill={color} />
  </svg>
);
