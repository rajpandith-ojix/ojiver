"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LoginPanel } from "../components/LoginPanel";
import { ojiverApi } from "../lib/api";

export default function HomePage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    ojiverApi
      .me()
      .then((res) => {
        router.replace(res.user.role === "ADMIN" ? "/admin" : "/developer");
      })
      .catch(() => {
        setChecking(false);
      });
  }, [router]);

  if (checking) {
    return (
      <main className="shell">
        <p className="muted">Checking Ojiver session...</p>
      </main>
    );
  }

  return (
    <>
      <LoginPanel
        title="Ojiver Sign In"
        subtitle="Sign in with credentials created by your Ojiver administrator."
        onSuccess={(user) => {
          router.replace(user.role === "ADMIN" ? "/admin" : "/developer");
        }}
      />
      <div className="shell" style={{ maxWidth: 440, paddingTop: 0 }}>
        <div className="actions-row" style={{ justifyContent: "space-between" }}>
          <Link href="/developer" className="muted">
            Developer Workspace (/developer)
          </Link>
          <Link href="/admin" className="muted">
            Admin Console (/admin)
          </Link>
        </div>
      </div>
    </>
  );
}
