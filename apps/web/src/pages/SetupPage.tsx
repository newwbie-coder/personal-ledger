import { type ChangeEvent, type FormEvent, useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { api, ApiError, downloadJson } from "../lib/api";

type Step = 0 | 1 | 2 | 3 | 4;

interface LicenseInfo {
  license_id: string;
  company_name: string;
  max_users: number;
  edition: string;
}

type SslMode = "off" | "require" | "insecure";

const STEP_TITLE: Record<Step, string> = {
  0: "Where is the database?",
  1: "License",
  2: "Owner account",
  3: "Recovery passphrase",
  4: "Save your recovery kit",
};

export function SetupPage() {
  const navigate = useNavigate();
  const [alreadySetUp, setAlreadySetUp] = useState(false);
  const [databaseConfigured, setDatabaseConfigured] = useState(false);
  const [localAvailable, setLocalAvailable] = useState(false);
  const [step, setStep] = useState<Step>(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [storageMode, setStorageMode] = useState<"local" | "remote">("local");
  const [remoteMode, setRemoteMode] = useState<"fields" | "url">("fields");
  const [dbFields, setDbFields] = useState({
    host: "",
    port: "5432",
    database: "ledger",
    user: "",
    password: "",
    ssl: "require" as SslMode,
  });
  const [dbUrl, setDbUrl] = useState("");
  const [dbUrlSsl, setDbUrlSsl] = useState<SslMode>("require");
  const [licenseFile, setLicenseFile] = useState<unknown>(null);
  const [license, setLicense] = useState<LicenseInfo | null>(null);
  const [owner, setOwner] = useState({ name: "", username: "", password: "" });
  const [passphrase, setPassphrase] = useState("");
  const [passphraseConfirm, setPassphraseConfirm] = useState("");
  const [recoveryKit, setRecoveryKit] = useState<unknown>(null);
  const [kitSaved, setKitSaved] = useState(false);

  useEffect(() => {
    api<{
      setup_complete: boolean;
      database_configured: boolean;
      local_database_available: boolean;
    }>("/setup/status")
      .then((s) => {
        setAlreadySetUp(s.setup_complete && step !== 4);
        setDatabaseConfigured(s.database_configured);
        setLocalAvailable(s.local_database_available);
        if (!s.local_database_available) setStorageMode("remote");
        if (s.database_configured && step === 0) setStep(1);
      })
      .catch(() => undefined);
  }, [step]);

  if (alreadySetUp) return <Navigate to="/login" replace />;

  const totalSteps = 5;
  const stepNumber = step + 1;

  async function saveLocalDatabase() {
    setBusy(true);
    setError("");
    try {
      await api("/setup/database/local", { method: "POST", body: "{}" });
      setDatabaseConfigured(true);
      setStep(1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not use the local database");
    } finally {
      setBusy(false);
    }
  }

  async function saveRemoteDatabase() {
    setBusy(true);
    setError("");
    try {
      const body =
        remoteMode === "url"
          ? { url: dbUrl.trim(), ssl: dbUrlSsl }
          : {
              host: dbFields.host.trim(),
              port: Number(dbFields.port),
              database: dbFields.database.trim(),
              user: dbFields.user.trim(),
              password: dbFields.password,
              ssl: dbFields.ssl,
            };
      await api("/setup/database/test", { method: "POST", body: JSON.stringify(body) });
      await api("/setup/database/configure", { method: "POST", body: JSON.stringify(body) });
      setDatabaseConfigured(true);
      setStep(1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not connect to that database");
    } finally {
      setBusy(false);
    }
  }

  async function onLicenseFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setError("");
    setLicense(null);
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const result = await api<{ license: LicenseInfo }>("/setup/license/check", {
        method: "POST",
        body: JSON.stringify({ license: parsed }),
      });
      setLicenseFile(parsed);
      setLicense(result.license);
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else if (err instanceof SyntaxError) setError("That file is not a valid license");
      else {
        setError(
          "The browser blocked the connection because it does not trust this box yet. Install ca.crt as a trusted root, restart the browser, then choose the file again.",
        );
      }
    }
  }

  async function finish(e: FormEvent) {
    e.preventDefault();
    if (passphrase !== passphraseConfirm) {
      setError("Passphrases do not match");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api<{ recovery_kit: unknown }>("/setup/initialize", {
        method: "POST",
        body: JSON.stringify({
          license: licenseFile,
          owner_name: owner.name,
          owner_username: owner.username,
          owner_password: owner.password,
          recovery_passphrase: passphrase,
        }),
      });
      setRecoveryKit(result.recovery_kit);
      setStep(4);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Setup failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-shell">
      <div className="page">
        <div className="page-head" style={{ marginBottom: 16 }}>
          <div className="eyebrow">Set up this office box</div>
          <h1 className="page-title">{STEP_TITLE[step]}</h1>
          <p className="muted" style={{ margin: "8px 0 0", fontSize: 14 }}>
            Step {stepNumber} of {totalSteps} · Encryption keys stay on this computer
          </p>
        </div>

        <div style={{ display: "flex", gap: 6, marginBottom: 18 }}>
          {[0, 1, 2, 3, 4].map((n) => (
            <div
              key={n}
              style={{
                flex: 1,
                height: 4,
                borderRadius: 4,
                transition: "background 0.3s var(--ease)",
                background:
                  step >= n ? "linear-gradient(90deg, var(--brand), var(--brand-2))" : "var(--line)",
              }}
            />
          ))}
        </div>

        {error ? <div className="error-banner">{error}</div> : null}

        {step === 0 ? (
          <div className="card-surface">
            <p className="muted" style={{ marginTop: 0, fontSize: 14, lineHeight: 1.55 }}>
              The app runs on this computer. Choose where the database files live. The encryption key
              never leaves this machine, so a database host only sees sealed data.
            </p>
            <div className="field">
              <label>Storage</label>
              <select
                value={storageMode}
                onChange={(e) => setStorageMode(e.target.value as "local" | "remote")}
              >
                {localAvailable ? <option value="local">On this computer (bundled Postgres)</option> : null}
                <option value="remote">A database I already have</option>
              </select>
            </div>

            {storageMode === "local" ? (
              <>
                <p className="muted" style={{ fontSize: 14, lineHeight: 1.55 }}>
                  Uses the Postgres that came with this install. Nothing is sent to a third party.
                </p>
                <button
                  className="btn btn-primary btn-block"
                  type="button"
                  disabled={busy || !localAvailable}
                  onClick={() => void saveLocalDatabase()}
                >
                  {busy ? "Connecting…" : "Use this computer"}
                </button>
              </>
            ) : (
              <>
                <div className="field">
                  <label>How to connect</label>
                  <select
                    value={remoteMode}
                    onChange={(e) => setRemoteMode(e.target.value as "fields" | "url")}
                  >
                    <option value="fields">Host, port, database, user, password</option>
                    <option value="url">Paste a connection URL</option>
                  </select>
                </div>
                {remoteMode === "fields" ? (
                  <>
                    <div className="field">
                      <label>Host</label>
                      <input
                        value={dbFields.host}
                        onChange={(e) => setDbFields({ ...dbFields, host: e.target.value })}
                        placeholder="db.example.com"
                        required
                      />
                    </div>
                    <div className="field">
                      <label>Port</label>
                      <input
                        value={dbFields.port}
                        onChange={(e) => setDbFields({ ...dbFields, port: e.target.value })}
                        inputMode="numeric"
                      />
                      <span className="field-hint">Use the direct port 5432, not a pooler (6543).</span>
                    </div>
                    <div className="field">
                      <label>Database name</label>
                      <input
                        value={dbFields.database}
                        onChange={(e) => setDbFields({ ...dbFields, database: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label>Username</label>
                      <input
                        value={dbFields.user}
                        onChange={(e) => setDbFields({ ...dbFields, user: e.target.value })}
                        autoComplete="username"
                      />
                    </div>
                    <div className="field">
                      <label>Password</label>
                      <input
                        type="password"
                        value={dbFields.password}
                        onChange={(e) => setDbFields({ ...dbFields, password: e.target.value })}
                        autoComplete="current-password"
                      />
                    </div>
                    <div className="field">
                      <label>SSL</label>
                      <select
                        value={dbFields.ssl}
                        onChange={(e) => setDbFields({ ...dbFields, ssl: e.target.value as SslMode })}
                      >
                        <option value="require">Required (public cloud)</option>
                        <option value="insecure">Required, accept private certificate</option>
                        <option value="off">Off (private LAN only)</option>
                      </select>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="field">
                      <label>Connection URL</label>
                      <input
                        value={dbUrl}
                        onChange={(e) => setDbUrl(e.target.value)}
                        placeholder="postgresql://user:pass@host:5432/ledger"
                      />
                      <span className="field-hint">Direct Postgres only. Port 5432, not a pooler.</span>
                    </div>
                    <div className="field">
                      <label>SSL</label>
                      <select
                        value={dbUrlSsl}
                        onChange={(e) => setDbUrlSsl(e.target.value as SslMode)}
                      >
                        <option value="require">Required (public cloud)</option>
                        <option value="insecure">Required, accept private certificate</option>
                        <option value="off">Off (private LAN only)</option>
                      </select>
                    </div>
                  </>
                )}
                <button
                  className="btn btn-primary btn-block"
                  type="button"
                  disabled={
                    busy ||
                    (remoteMode === "url"
                      ? !dbUrl.trim()
                      : !dbFields.host || !dbFields.database || !dbFields.user || !dbFields.password)
                  }
                  onClick={() => void saveRemoteDatabase()}
                >
                  {busy ? "Testing…" : "Test and continue"}
                </button>
              </>
            )}
          </div>
        ) : null}

        {step === 1 ? (
          <div className="card-surface">
            {databaseConfigured ? (
              <div className="success-banner">Database ready on this box</div>
            ) : null}
            <div className="field">
              <label>License file</label>
              <input type="file" accept=".json,application/json" onChange={(e) => void onLicenseFile(e)} />
              <span className="field-hint">
                The .license.json file you received. It is checked on this box; nothing is sent anywhere.
              </span>
            </div>
            {license ? (
              <div className="success-banner">
                {license.company_name} · up to {license.max_users} users · {license.license_id}
              </div>
            ) : null}
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn btn-secondary" type="button" onClick={() => setStep(0)}>
                Back
              </button>
              <button
                className="btn btn-primary"
                style={{ flex: 1 }}
                type="button"
                disabled={!license}
                onClick={() => {
                  setError("");
                  setStep(2);
                }}
              >
                Continue
              </button>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="card-surface">
            <div className="field">
              <label>Owner name</label>
              <input value={owner.name} onChange={(e) => setOwner({ ...owner, name: e.target.value })} required />
            </div>
            <div className="field">
              <label>Owner username</label>
              <input
                value={owner.username}
                onChange={(e) => setOwner({ ...owner, username: e.target.value })}
                autoComplete="username"
                minLength={3}
                required
              />
            </div>
            <div className="field">
              <label>Owner password</label>
              <input
                type="password"
                value={owner.password}
                onChange={(e) => setOwner({ ...owner, password: e.target.value })}
                autoComplete="new-password"
                minLength={8}
                required
              />
              <span className="field-hint">At least 8 characters.</span>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn btn-secondary" type="button" onClick={() => setStep(1)}>
                Back
              </button>
              <button
                className="btn btn-primary"
                style={{ flex: 1 }}
                type="button"
                disabled={!owner.name || owner.username.length < 3 || owner.password.length < 8}
                onClick={() => {
                  setError("");
                  setStep(3);
                }}
              >
                Continue
              </button>
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <form className="card-surface" onSubmit={finish}>
            <p className="muted" style={{ marginTop: 0, fontSize: 14, lineHeight: 1.55 }}>
              Your books are encrypted with a key that only this computer holds. The recovery passphrase
              protects a copy of that key, so you can rebuild on a new machine if this one dies.
              <strong> Nobody, including the app maker, can recover it for you.</strong> Write it down
              and keep it away from the office.
            </p>
            <div className="field">
              <label>Recovery passphrase</label>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                autoComplete="new-password"
                minLength={10}
                required
              />
              <span className="field-hint">At least 10 characters. A short sentence works well.</span>
            </div>
            <div className="field">
              <label>Confirm passphrase</label>
              <input
                type="password"
                value={passphraseConfirm}
                onChange={(e) => setPassphraseConfirm(e.target.value)}
                autoComplete="new-password"
                required
              />
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn btn-secondary" type="button" onClick={() => setStep(2)}>
                Back
              </button>
              <button
                className="btn btn-primary"
                style={{ flex: 1 }}
                disabled={busy || passphrase.length < 10}
                type="submit"
              >
                {busy ? "Setting up…" : "Finish setup"}
              </button>
            </div>
          </form>
        ) : null}

        {step === 4 ? (
          <div className="card-surface">
            <div className="success-banner">{license?.company_name} is set up</div>
            <p style={{ marginTop: 0, fontSize: 14, lineHeight: 1.55 }}>
              Download the recovery kit and store it off this box (a USB drive at home, or printed).
              Restoring needs the kit and your recovery passphrase.
            </p>
            <button
              className="btn btn-secondary btn-block"
              type="button"
              onClick={() => {
                downloadJson(recoveryKit, "ledger-recovery-kit.json");
                setKitSaved(true);
              }}
            >
              Download recovery kit
            </button>
            <button
              className="btn btn-primary btn-block"
              style={{ marginTop: 8 }}
              type="button"
              disabled={!kitSaved}
              onClick={() => navigate("/login", { replace: true })}
            >
              Go to sign in
            </button>
          </div>
        ) : null}

        {step < 4 ? (
          <p className="muted" style={{ marginTop: 16, textAlign: "center", fontSize: 14 }}>
            Already set up? <Link to="/login">Sign in</Link>
          </p>
        ) : null}
      </div>
    </div>
  );
}
