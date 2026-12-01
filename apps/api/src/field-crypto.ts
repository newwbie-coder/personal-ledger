import { openAmount, openText } from "./data-crypto.js";

export function partySignedDelta(type: string, amount: number): number {
  return type === "outgoing" ? amount : -amount;
}

/** Compute party balance for one firm from plaintext openings + entries. */
export function computePartyFirmBalance(input: {
  opening: number;
  entries: Array<{ type: string; amount: number }>;
}): number {
  let bal = input.opening;
  for (const e of input.entries) bal += partySignedDelta(e.type, e.amount);
  return bal;
}

export function decryptPartyRow(
  dek: Buffer | null,
  row: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...row,
    party_name: openText(dek, row.party_name),
    phone: row.phone == null || row.phone === "" ? null : openText(dek, row.phone),
  };
}

export function decryptLedgerRow(
  dek: Buffer | null,
  row: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...row,
    firm_name: row.firm_name == null ? row.firm_name : openText(dek, row.firm_name),
    amount: openAmount(dek, row.amount),
    description: openText(dek, row.description ?? ""),
  };
}

export function decryptOpeningRow(
  dek: Buffer | null,
  row: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...row,
    firm_name: row.firm_name == null ? row.firm_name : openText(dek, row.firm_name),
    balance: openAmount(dek, row.balance),
  };
}

export function decryptTransferRow(
  dek: Buffer | null,
  row: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...row,
    source_firm_name:
      row.source_firm_name == null ? row.source_firm_name : openText(dek, row.source_firm_name),
    destination_firm_name:
      row.destination_firm_name == null
        ? row.destination_firm_name
        : openText(dek, row.destination_firm_name),
    amount: openAmount(dek, row.amount),
    description: openText(dek, row.description ?? ""),
  };
}
