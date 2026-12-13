import { redirect } from "next/navigation";
import { AdminBalancePanel } from "@/components/balance/BalancePanels";
import { getAdminSession } from "@/lib/auth";
import { listMemberBalances } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminBalancesPage() {
  const admin = await getAdminSession();
  if (!admin) redirect("/");
  return (
    <AdminBalancePanel
      initialBalances={listMemberBalances().filter(
        (balance) => balance.sessions.length > 0,
      )}
    />
  );
}
