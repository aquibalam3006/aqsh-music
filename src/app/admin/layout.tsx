import type { Metadata } from "next";
import "./admin.css";

export const metadata: Metadata = {
  title: { template: "%s · AQSH admin", default: "AQSH admin" },
  robots: { index: false, follow: false },
};

/** The admin is a separate app inside the site: its own theme scope, no public header. */
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return <div className="admin">{children}</div>;
}
