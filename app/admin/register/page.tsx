import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminRegister } from "@/components/AdminRegister";

type AdminRegisterPageProps = {
  searchParams: Promise<{ token?: string | string[] }>;
};

export const metadata: Metadata = {
  title: "Create staff account — Colgar Foundation",
  robots: { index: false, follow: false },
  referrer: "no-referrer"
};

export default async function AdminRegisterPage({ searchParams }: AdminRegisterPageProps) {
  const params = await searchParams;
  const inviteToken = typeof params.token === "string" ? params.token : "";
  return <Suspense fallback={<main id="main" />}>
    <AdminRegister inviteToken={inviteToken} />
  </Suspense>;
}
