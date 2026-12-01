import { isSealedField, sealField } from "./data-crypto.js";
import { getPool } from "./db.js";

/**
 * Seal firm names, audit detail, and notification text that were stored before
 * third-party database support. Safe to run repeatedly.
 */
export async function sealPlaintextMetadata(dek: Buffer): Promise<{
  firms: number;
  audit: number;
  notifications: number;
}> {
  const client = await getPool().connect();
  let firms = 0;
  let audit = 0;
  let notifications = 0;
  try {
    await client.query("BEGIN");
    const firmRows = await client.query<{ firm_id: string; firm_name: string }>(
      `SELECT firm_id, firm_name FROM firms`,
    );
    for (const row of firmRows.rows) {
      if (isSealedField(row.firm_name)) continue;
      await client.query(`UPDATE firms SET firm_name = $1 WHERE firm_id = $2`, [
        sealField(dek, row.firm_name),
        row.firm_id,
      ]);
      firms += 1;
    }

    const auditRows = await client.query<{ log_id: string; detail: string | null }>(
      `SELECT log_id, detail FROM audit_logs WHERE detail IS NOT NULL`,
    );
    for (const row of auditRows.rows) {
      if (!row.detail || isSealedField(row.detail)) continue;
      await client.query(`UPDATE audit_logs SET detail = $1 WHERE log_id = $2`, [
        sealField(dek, row.detail),
        row.log_id,
      ]);
      audit += 1;
    }

    const noteRows = await client.query<{
      notification_id: string;
      title: string;
      body: string;
    }>(`SELECT notification_id, title, body FROM notifications`);
    for (const row of noteRows.rows) {
      const titleSealed = isSealedField(row.title);
      const bodySealed = isSealedField(row.body);
      if (titleSealed && bodySealed) continue;
      await client.query(
        `UPDATE notifications SET title = $1, body = $2 WHERE notification_id = $3`,
        [
          titleSealed ? row.title : sealField(dek, row.title),
          bodySealed ? row.body : sealField(dek, row.body),
          row.notification_id,
        ],
      );
      notifications += 1;
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  return { firms, audit, notifications };
}
