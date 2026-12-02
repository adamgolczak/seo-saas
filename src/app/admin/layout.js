import { AppHeader } from "@/components/app/app-header.js";

export default function AdminLayout({ children }) {
  return (
    <>
      <AppHeader />
      {children}
    </>
  );
}
