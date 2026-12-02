// WhatsApp addresses a person either by phone number (…@s.whatsapp.net) or by
// an anonymous id (…@lid). We learn LID <-> phone pairs from several events
// and always store chats under the phone-number form when we know it.

export interface AliasData {
  /** lid jid (no device suffix) -> phone-number jid */
  lidToPn: Record<string, string>;
}

/** Strip the device part: "123:4@s.whatsapp.net" -> "123@s.whatsapp.net". */
export function bareJid(jid: string): string {
  const at = jid.indexOf('@');
  if (at < 0) return jid;
  const user = jid.slice(0, at).split(':')[0];
  return `${user}${jid.slice(at)}`;
}

export const isLid = (jid?: string | null) => !!jid && jid.endsWith('@lid');
export const isPn = (jid?: string | null) => !!jid && jid.endsWith('@s.whatsapp.net');
export const isGroup = (jid?: string | null) => !!jid && jid.endsWith('@g.us');

export class AliasMap {
  constructor(public data: AliasData = { lidToPn: {} }, private onNew?: (lid: string, pn: string) => void) {}

  /** Record a pair. Order of arguments does not matter. Returns true if new. */
  add(a?: string | null, b?: string | null): boolean {
    if (!a || !b) return false;
    const x = bareJid(a);
    const y = bareJid(b);
    const lid = isLid(x) ? x : isLid(y) ? y : null;
    const pn = isPn(x) ? x : isPn(y) ? y : null;
    if (!lid || !pn) return false;
    if (this.data.lidToPn[lid] === pn) return false;
    this.data.lidToPn[lid] = pn;
    this.onNew?.(lid, pn);
    return true;
  }

  /** The form we store chats under: phone number if known, else as given. */
  canonical(jid: string): string {
    const b = bareJid(jid);
    return isLid(b) ? (this.data.lidToPn[b] ?? b) : b;
  }

  /** All known forms of a jid, for matching (e.g. "is this the self chat?"). */
  forms(jid: string): string[] {
    const b = bareJid(jid);
    const out = new Set([b, this.canonical(b)]);
    for (const [lid, pn] of Object.entries(this.data.lidToPn)) if (pn === b) out.add(lid);
    return [...out];
  }
}
