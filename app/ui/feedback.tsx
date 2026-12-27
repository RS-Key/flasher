import { CircleCheck, CircleX, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

interface NoticeProps {
  tone: "info" | "success" | "warning" | "danger";
  title?: string;
  className?: string;
  children?: ReactNode;
}

const noticeIcons = { info: Info, success: CircleCheck, warning: TriangleAlert, danger: CircleX };

export function Notice({ tone, title, className = "", children }: NoticeProps) {
  const Icon = noticeIcons[tone];
  return (
    <div className={`notice ${tone} ${className}`.trim()} role={tone === "danger" ? "alert" : "status"}>
      <Icon aria-hidden="true" className="notice-icon" />
      {title && <strong>{title}</strong>}
      {children}
    </div>
  );
}

/** Without a value the length of the operation is unknown. */
export function Progress({ label, value }: { label: string; value?: number }) {
  return (
    <div className="progress">
      <span role="status">{label}</span>
      {value !== undefined && <span aria-hidden="true">{Math.round(value)}%</span>}
      <progress aria-label={label} max={100} value={value} />
    </div>
  );
}
