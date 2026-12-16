import {
  allianceLabel,
  type AuctionAlliance,
} from "@/lib/auction/alliance";

export function AllianceTag({
  alliance,
}: {
  alliance: AuctionAlliance | null | undefined;
}) {
  const label = allianceLabel(alliance);
  if (!label) return null;
  return (
    <span className="shrink-0 rounded-md bg-[#1a2130] px-1.5 py-0.5 text-xs font-medium text-[var(--accent-gold)]">
      {label}
    </span>
  );
}
