import {
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleX,
  RefreshCw,
  TriangleAlert,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import type { HealthStatus } from "../api";

const ICONS: Record<HealthStatus, LucideIcon> = {
  healthy: CircleCheck,
  degraded: TriangleAlert,
  down: CircleX,
  recovering: RefreshCw,
  maintenance: Wrench,
  unknown: CircleHelp,
  unmonitored: CircleDashed,
};

/** Status is never colour alone: this icon always sits next to a text label. */
export function StatusIcon({ status, size = 14 }: { status: HealthStatus; size?: number }) {
  const Icon = ICONS[status] ?? CircleHelp;
  return <Icon className="status-icon" size={size} strokeWidth={2.25} aria-hidden="true" focusable="false" />;
}
