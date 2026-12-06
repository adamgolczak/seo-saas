import { AppShell } from "@/components/shell/app-shell.js";

export default function AdminLayout({ children }) {
  return <AppShell withSidebar={false}>{children}</AppShell>;
}
