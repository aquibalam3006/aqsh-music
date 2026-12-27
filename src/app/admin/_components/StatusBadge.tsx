import type { ReleaseStatus } from "@/server/music/types";

export function StatusBadge({ status, scheduled }: { status: ReleaseStatus; scheduled?: boolean }) {
  if (status === "published" && scheduled) return <span className="admin-badge scheduled">Scheduled</span>;
  const label = status === "published" ? "Published" : status === "draft" ? "Draft" : "Archived";
  return <span className={`admin-badge ${status}`}>{label}</span>;
}
