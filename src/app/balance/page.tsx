import { redirect } from "next/navigation";
import { MemberBalancePanel } from "@/components/balance/BalancePanels";
import { getMemberSession } from "@/lib/auth";
import { getMemberBalance, listMemberBalanceLedger } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function BalancePage() {
  const member = await getMemberSession();
  if (!member) redirect("/");
  const balance = getMemberBalance(member.id);
  if (!balance) redirect("/");
  return (
    <MemberBalancePanel
      initialBalance={balance}
      ledger={listMemberBalanceLedger(member.id)}
    />
  );
}
