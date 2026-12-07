"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client.js";
import { ui } from "@/components/ui.js";

/**
 * A plain "Wyloguj się" for screens outside the panel (the terms screen,
 * F30; the invitation page comes back to itself with `to`).
 */
export function LogoutButton({ children, to = "/login" }) {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  return (
    <button
      type="button"
      className={ui.link}
      disabled={leaving}
      onClick={async () => {
        setLeaving(true);
        await authClient.signOut();
        router.push(to);
        router.refresh();
      }}
    >
      {children}
    </button>
  );
}
