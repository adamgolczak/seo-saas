import { AppHeader } from "@/components/app/app-header.js";

export default function AppLayout({ children }) {
  return (
    <>
      <AppHeader />
      {children}
    </>
  );
}
