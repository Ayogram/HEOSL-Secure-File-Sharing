'use client';

import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card } from '@/components/brand';

interface DailyActivityPoint {
  day: string;
  date: string;
  sent: number;
  received: number;
}

interface StatusPoint {
  status: string;
  label: string;
  count: number;
}

// Brand-strict chart colors: Navy, Mid-Blue, and Cool Gray ONLY
const NAVY = '#1C306F';
const MID_BLUE = '#3B5294';
const GRAY_EXPIRED = '#94A3B8';
const GRAY_DELETED = '#4C4C4E';

const STATUS_COLORS: Record<string, string> = {
  ACTIVE: NAVY,
  EXPIRED: GRAY_EXPIRED,
  DELETED: GRAY_DELETED,
};

export function DashboardCharts({
  dailyActivity,
  statusBreakdown,
}: {
  dailyActivity: DailyActivityPoint[];
  statusBreakdown: StatusPoint[];
}) {
  const totalStatusCount = statusBreakdown.reduce((sum, s) => sum + s.count, 0);

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Daily Sent vs Received Bar Chart */}
      <Card className="p-5 lg:col-span-8">
        <div className="mb-4">
          <h3 className="font-serif text-lg font-bold text-heosl-charcoal">
            Daily Transfers — Sent vs Received
          </h3>
          <p className="text-xs text-heosl-slate">
            Daily volume of files sent and received during the selected month.
          </p>
        </div>
        <div className="h-[270px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={dailyActivity} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="day"
                tick={{ fontSize: 11, fill: '#4C4C4E' }}
                tickLine={false}
                axisLine={{ stroke: '#DCE2F0' }}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 11, fill: '#4C4C4E' }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#FFFFFF',
                  borderColor: '#DCE2F0',
                  borderRadius: '5px',
                  fontSize: '12px',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
              <Bar dataKey="sent" name="Files Sent" fill={NAVY} radius={[3, 3, 0, 0]} maxBarSize={18} />
              <Bar
                dataKey="received"
                name="Files Received"
                fill={MID_BLUE}
                radius={[3, 3, 0, 0]}
                maxBarSize={18}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      {/* Status Breakdown Donut Chart */}
      <Card className="p-5 lg:col-span-4">
        <div className="mb-4">
          <h3 className="font-serif text-lg font-bold text-heosl-charcoal">
            Status Breakdown
          </h3>
          <p className="text-xs text-heosl-slate">
            Active, expired, and deleted files in this month.
          </p>
        </div>
        <div className="h-[270px] w-full">
          {totalStatusCount === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-heosl-slate">
              No transfer data for this month yet.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={statusBreakdown}
                  dataKey="count"
                  nameKey="label"
                  cx="50%"
                  cy="45%"
                  innerRadius={56}
                  outerRadius={86}
                  paddingAngle={2}
                >
                  {statusBreakdown.map((entry) => (
                    <Cell
                      key={entry.status}
                      fill={STATUS_COLORS[entry.status] || GRAY_EXPIRED}
                    />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#DCE2F0',
                    borderRadius: '5px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </Card>
    </div>
  );
}
