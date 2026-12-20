/**
 * Login IP from the reverse proxy. Prefer X-Real-IP, then the first
 * X-Forwarded-For hop. Next fills X-Forwarded-For from the connecting
 * address when the proxy does not send one.
 */

const IP_MAX = 64;

export function normalizeLoginIp(raw: string | null | undefined): string | null {
  let value = String(raw ?? "").trim();
  if (!value || value.length > IP_MAX) return null;
  if (value.startsWith("[") && value.endsWith("]")) {
    value = value.slice(1, -1);
  }
  const mapped = value.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mapped) value = mapped[1];
  if (value.includes("%")) value = value.slice(0, value.indexOf("%"));
  if (!/^[0-9a-fA-F:.]+$/.test(value)) return null;
  if (value.includes(".") && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) {
    return null;
  }
  return value;
}

export function clientIpFromHeaders(headers: Headers): string | null {
  const real = normalizeLoginIp(headers.get("x-real-ip"));
  if (real) return real;
  const forwarded = headers.get("x-forwarded-for");
  if (!forwarded) return null;
  const first = forwarded.split(",")[0];
  return normalizeLoginIp(first);
}

export function sameLoginIpNames(
  members: Array<{
    id: number;
    name: string;
    status: string;
    loginIp: string | null;
  }>,
  memberId: number,
): string[] {
  const self = members.find((member) => member.id === memberId);
  if (!self?.loginIp || self.status === "exited") return [];
  return members
    .filter(
      (member) =>
        member.id !== memberId &&
        member.status !== "exited" &&
        member.loginIp === self.loginIp,
    )
    .map((member) => member.name);
}
