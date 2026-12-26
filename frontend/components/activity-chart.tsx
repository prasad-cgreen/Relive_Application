"use client";

// Scans and registrations per day. Loaded on its own (dashboard-ui.tsx ActivityCard): the chart library is big for a phone.

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Key, REGISTERED, SCANS, shortDay, type Day } from "./dashboard-ui";

const tick = { fontSize: 11, fill: "#5d7367" };
const line = { type: "monotone", strokeWidth: 2, fillOpacity: 0.1, isAnimationActive: false, activeDot: { r: 5, stroke: "#fff", strokeWidth: 2 } } as const;

export default function ActivityChart({ days }: { days: Day[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%" className="absolute inset-0">
      <AreaChart data={days} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer={false}>
        <CartesianGrid vertical={false} stroke="#eef3f0" />
        <XAxis dataKey="day" tickFormatter={shortDay} tick={tick} tickLine={false} axisLine={{ stroke: "#d8e3dc" }} minTickGap={28} />
        <YAxis allowDecimals={false} width={30} tick={tick} tickLine={false} axisLine={false} />
        <Tooltip content={<DayTooltip />} cursor={{ stroke: "#9aaea3", strokeWidth: 1 }} isAnimationActive={false} />
        <Area dataKey="scans" stroke={SCANS} fill={SCANS} {...line} />
        <Area dataKey="registrations" stroke={REGISTERED} fill={REGISTERED} {...line} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function DayTooltip({ active, payload }: { active?: boolean; payload?: readonly { payload?: Day }[] }) {
  const item = active ? payload?.[0]?.payload : undefined;
  if (!item) return null;
  return (
    <div className="rounded-xl border border-[#e1e9e4] bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium">{shortDay(item.day)}</p>
      <ul className="space-y-0.5"><Key color={SCANS} label="Scans" value={item.scans} /><Key color={REGISTERED} label="Registered" value={item.registrations} /></ul>
    </div>
  );
}
