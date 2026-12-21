import { useEffect, useState } from "react";
import { KeyRound, Save, Trash2, UserPlus } from "lucide-react";
import { Modal } from "../ui/Modal";
import { PasswordInput } from "../ui/PasswordInput";
import { ErrorNote } from "../ui/ErrorNote";
import { ConsentSection } from "../ConsentSection";
import { listRecordAccessUsers, setRecordAccess } from "../../data/beneficiaryRecords";
import { emptyConsent, isConsentComplete, sealConsent } from "../../utils/consent";
import { WWW_AGE_BANDS } from "../../types";
import type {
  Beneficiary,
  ClinicalConsent,
  ClinicalVisitInput,
  HealthMeasurement,
  HealthMeasurementInput,
  RecordAccessLevel,
  RecordAccessUser,
} from "../../types";

const inputCls =
  "w-full rounded-xl border border-field bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-brand-600 focus:bg-white focus:ring-2 focus:ring-brand-500";

function numberOrNull(value: string): number | null {
  return value.trim() === "" ? null : Number(value);
}

function toLocalInput(value: string): string {
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function FolderFormModal({
  open,
  onClose,
  initialName = "",
  canSetPassword = false,
  defaultTimeoutMinutes = 15,
  suspended = false,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  initialName?: string;
  canSetPassword?: boolean;
  defaultTimeoutMinutes?: number;
  /** Temporarily hide without resetting the draft (e.g. unlock expired). */
  suspended?: boolean;
  onSubmit: (input: { name: string; password?: string; sessionTimeoutMinutes?: number }) => Promise<void>;
}) {
  const [name, setName] = useState(initialName);
  const [password, setPassword] = useState("");
  const [timeout, setTimeout] = useState(String(defaultTimeoutMinutes));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setName(initialName);
      setPassword("");
      setTimeout(String(defaultTimeoutMinutes));
      setError("");
    }
  }, [open, initialName, defaultTimeoutMinutes]);

  const timeoutOptions = Array.from(new Set([5, 10, 15, 30, 60, 120, defaultTimeoutMinutes]))
    .sort((a, b) => a - b);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onSubmit({
        name: name.trim(),
        password: password || undefined,
        sessionTimeoutMinutes: canSetPassword && !initialName ? Number(timeout) : undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the folder.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open && !suspended} onClose={onClose} title={initialName ? "Rename folder" : "Create folder"}>
      <form onSubmit={submit} className="space-y-4 p-5">
        {error && <ErrorNote message={error} />}
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Folder name</span>
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Community Care, Family Support, Health Program…"
            data-testid="record-folder-name"
            className={inputCls}
            required
          />
        </label>
        {canSetPassword && !initialName && (
          <>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-slate-700">Folder password (optional)</span>
              <PasswordInput
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                data-testid="record-folder-create-password"
                className={inputCls}
                placeholder="8 to 72 characters"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-slate-700">Session timeout</span>
              <select
                value={timeout}
                onChange={(event) => setTimeout(event.target.value)}
                data-testid="record-folder-create-timeout"
                className={inputCls}
              >
                {timeoutOptions.map((minutes) => (
                  <option key={minutes} value={minutes}>{minutes} minutes</option>
                ))}
              </select>
            </label>
          </>
        )}
        {canSetPassword && !initialName && (
          <p className="text-xs text-muted">
            The workspace default access window applies unless you choose a different timeout here.
          </p>
        )}
        <button
          type="submit"
          disabled={busy || !name.trim() || (password !== "" && password.length < 8)}
          data-testid="record-folder-save"
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-disabled-ink"
        >
          <Save className="h-4 w-4" /> {busy ? "Saving…" : "Save folder"}
        </button>
      </form>
    </Modal>
  );
}

export function FolderPasswordModal({
  open,
  onClose,
  folderName,
  passwordProtected,
  sessionTimeoutMinutes,
  suspended = false,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  folderName: string;
  passwordProtected: boolean;
  sessionTimeoutMinutes: number;
  /** Temporarily hide without resetting the draft (e.g. unlock expired). */
  suspended?: boolean;
  onSubmit: (input: { password?: string; remove?: boolean; sessionTimeoutMinutes: number }) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [timeout, setTimeout] = useState(String(sessionTimeoutMinutes));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setPassword("");
      setConfirm("");
      setTimeout(String(sessionTimeoutMinutes));
      setError("");
    }
  }, [open, sessionTimeoutMinutes]);

  const timeoutOptions = Array.from(new Set([5, 10, 15, 30, 60, 120, sessionTimeoutMinutes]))
    .sort((a, b) => a - b);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await onSubmit({
        password,
        sessionTimeoutMinutes: Number(timeout),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the folder password.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setError("");
    setBusy(true);
    try {
      await onSubmit({ remove: true, sessionTimeoutMinutes: Number(timeout) });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the folder password.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open && !suspended} onClose={onClose} title={`Folder password for ${folderName}`} description="Changing or removing a password signs everyone out of this folder.">
      <form onSubmit={submit} className="space-y-4 p-5">
        {error && <ErrorNote message={error} />}
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">New password</span>
          <PasswordInput
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            data-testid="record-folder-password"
            className={inputCls}
            placeholder="8 to 72 characters"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Confirm password</span>
          <PasswordInput
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            autoComplete="new-password"
            data-testid="record-folder-password-confirm"
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Session timeout</span>
          <select
            value={timeout}
            onChange={(event) => setTimeout(event.target.value)}
            data-testid="record-folder-timeout"
            className={inputCls}
          >
            {timeoutOptions.map((minutes) => (
              <option key={minutes} value={minutes}>{minutes} minutes</option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-muted">The folder locks again after this time or when the password changes. The countdown starts when a user enters the password.</span>
        </label>
        <button
          type="submit"
          disabled={busy || password.length < 8}
          data-testid="record-folder-password-save"
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-disabled-ink"
        >
          <KeyRound className="h-4 w-4" /> {busy ? "Saving…" : passwordProtected ? "Change password" : "Set password"}
        </button>
        {passwordProtected && (
          <button
            type="button"
            onClick={remove}
            disabled={busy}
            data-testid="record-folder-password-remove"
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-rose-200 px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-disabled-ink"
          >
            <Trash2 className="h-4 w-4" /> Remove password
          </button>
        )}
      </form>
    </Modal>
  );
}

export function UnlockFolderModal({
  open,
  onClose,
  folderName,
  expired = false,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  folderName: string;
  /** True when the unlock window ended while the user was editing. */
  expired?: boolean;
  onSubmit: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setPassword("");
      setError("");
    }
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onSubmit(password);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not unlock this folder.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={expired ? `Unlock ${folderName} again` : `Unlock ${folderName}`}
      description={expired
        ? "Your unlock window ended while you were editing. Enter the folder password again to continue; nothing you typed has been discarded."
        : "This folder has an additional password. Your normal account access is still required."}
    >
      <form onSubmit={submit} className="space-y-4 p-5">
        {error && <ErrorNote message={error} testId="record-unlock-error" />}
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Folder password</span>
          <PasswordInput
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            data-testid="record-unlock-password"
            className={inputCls}
          />
        </label>
        <button
          type="submit"
          disabled={busy || !password}
          data-testid="record-unlock-submit"
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-disabled-ink"
        >
          <KeyRound className="h-4 w-4" /> {busy ? "Checking…" : "Unlock folder"}
        </button>
        <p className="text-center text-xs text-muted">Five incorrect attempts lock this folder for your account for 15 minutes.</p>
      </form>
    </Modal>
  );
}

export function BeneficiaryFormModal({
  open,
  onClose,
  beneficiary,
  suspended = false,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  beneficiary?: Beneficiary;
  suspended?: boolean;
  onSubmit: (input: { fullName: string; registrationNumber: string }) => Promise<void>;
}) {
  const [fullName, setFullName] = useState("");
  const [registrationNumber, setRegistrationNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setFullName(beneficiary?.fullName ?? "");
      setRegistrationNumber(beneficiary?.registrationNumber ?? "");
      setError("");
    }
  }, [open, beneficiary]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onSubmit({ fullName: fullName.trim(), registrationNumber: registrationNumber.trim() });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the beneficiary.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open && !suspended} onClose={onClose} title={beneficiary ? "Edit client" : "Add client"}>
      <form onSubmit={submit} className="space-y-4 p-5">
        {error && <ErrorNote message={error} />}
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Full name</span>
          <input
            autoFocus
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            data-testid="record-beneficiary-name"
            className={inputCls}
            required
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Registration number</span>
          <input
            value={registrationNumber}
            onChange={(event) => setRegistrationNumber(event.target.value)}
            data-testid="record-beneficiary-number"
            className={inputCls}
            placeholder="Optional"
          />
        </label>
        <button
          type="submit"
          disabled={busy || !fullName.trim()}
          data-testid="record-beneficiary-save"
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-disabled-ink"
        >
          <UserPlus className="h-4 w-4" /> {busy ? "Saving…" : "Save client"}
        </button>
      </form>
    </Modal>
  );
}

export function MeasurementFormModal({
  open,
  onClose,
  measurement,
  suspended = false,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  measurement?: HealthMeasurement;
  suspended?: boolean;
  onSubmit: (input: HealthMeasurementInput) => Promise<void>;
}) {
  const [measuredAt, setMeasuredAt] = useState("");
  const [temperature, setTemperature] = useState("");
  const [weight, setWeight] = useState("");
  const [bpSystolic, setBpSystolic] = useState("");
  const [bpDiastolic, setBpDiastolic] = useState("");
  const [spo2, setSpo2] = useState("");
  const [heartRate, setHeartRate] = useState("");
  const [consent, setConsent] = useState<ClinicalConsent>(emptyConsent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setMeasuredAt(toLocalInput(measurement?.measuredAt ?? new Date().toISOString()));
    setTemperature(measurement?.temperatureC?.toString() ?? "");
    setWeight(measurement?.weightKg?.toString() ?? "");
    setBpSystolic(measurement?.bpSystolic?.toString() ?? "");
    setBpDiastolic(measurement?.bpDiastolic?.toString() ?? "");
    setSpo2(measurement?.spo2?.toString() ?? "");
    setHeartRate(measurement?.heartRate?.toString() ?? "");
    setConsent(emptyConsent());
    setError("");
  }, [open, measurement]);

  const consentReady = isConsentComplete(consent);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if ((bpSystolic === "") !== (bpDiastolic === "")) {
      setError("Enter both systolic and diastolic blood pressure.");
      return;
    }
    if (!temperature && !weight && !bpSystolic && !spo2 && !heartRate) {
      setError("Enter at least one measurement.");
      return;
    }
    if (!consentReady) {
      setError("Record consent before saving this reading.");
      return;
    }
    setBusy(true);
    try {
      await onSubmit({
        measuredAt: new Date(measuredAt).toISOString(),
        temperatureC: numberOrNull(temperature),
        weightKg: numberOrNull(weight),
        bpSystolic: numberOrNull(bpSystolic),
        bpDiastolic: numberOrNull(bpDiastolic),
        spo2: numberOrNull(spo2),
        heartRate: numberOrNull(heartRate),
        consent: sealConsent(consent),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the measurement.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open && !suspended} onClose={onClose} title={measurement ? "Edit measurement" : "Add measurement"} size="lg">
      <form onSubmit={submit} className="space-y-4 p-5">
        {error && <ErrorNote message={error} />}
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Measured at</span>
          <input
            type="datetime-local"
            value={measuredAt}
            onChange={(event) => setMeasuredAt(event.target.value)}
            data-testid="record-measurement-time"
            className={inputCls}
            required
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {([
            ["Temperature (°C)", temperature, setTemperature, "record-temperature", "25 to 45", "0.1"],
            ["Weight (kg)", weight, setWeight, "record-weight", "0.3 to 300", "0.01"],
            ["SpO₂ (%)", spo2, setSpo2, "record-spo2", "50 to 100", "1"],
            ["Heart rate (bpm)", heartRate, setHeartRate, "record-heart-rate", "20 to 250", "1"],
            ["BP systolic (mmHg)", bpSystolic, setBpSystolic, "record-bp-systolic", "40 to 260", "1"],
            ["BP diastolic (mmHg)", bpDiastolic, setBpDiastolic, "record-bp-diastolic", "20 to 200", "1"],
          ] as const).map(([label, value, setValue, testId, placeholder, step]) => (
            <label key={testId} className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600">{label}</span>
              <input
                type="number"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                data-testid={testId}
                className={inputCls}
                placeholder={placeholder}
                step={step}
              />
            </label>
          ))}
        </div>
        <ConsentSection value={consent} onChange={setConsent} />
        <button
          type="submit"
          disabled={busy || !measuredAt || !consentReady}
          data-testid="record-measurement-save"
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-disabled-ink"
        >
          <Save className="h-4 w-4" /> {busy ? "Saving…" : "Save measurement"}
        </button>
      </form>
    </Modal>
  );
}

export function VisitFormModal({
  open,
  onClose,
  suspended = false,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  suspended?: boolean;
  onSubmit: (input: Omit<ClinicalVisitInput, "membershipId" | "source" | "sourceId" | "demographics" | "payload">) => Promise<void>;
}) {
  const [visitAt, setVisitAt] = useState("");
  const [facility, setFacility] = useState("");
  const [ageBand, setAgeBand] = useState("");
  const [complaints, setComplaints] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [allergies, setAllergies] = useState("");
  const [temp, setTemp] = useState("");
  const [spo2, setSpo2] = useState("");
  const [bpSys, setBpSys] = useState("");
  const [bpDia, setBpDia] = useState("");
  const [pulse, setPulse] = useState("");
  const [resp, setResp] = useState("");
  const [weight, setWeight] = useState("");
  const [height, setHeight] = useState("");
  const [consent, setConsent] = useState<ClinicalConsent>(emptyConsent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setVisitAt(toLocalInput(new Date().toISOString()));
    setFacility(""); setAgeBand(""); setComplaints(""); setDiagnosis(""); setAllergies("");
    setTemp(""); setSpo2(""); setBpSys(""); setBpDia(""); setPulse(""); setResp(""); setWeight(""); setHeight("");
    setConsent(emptyConsent());
    setError("");
  }, [open]);

  const consentReady = isConsentComplete(consent);
  const valid = visitAt !== "" && (complaints.trim() !== "" || diagnosis.trim() !== "") && consentReady;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if ((bpSys === "") !== (bpDia === "")) {
      setError("Enter both systolic and diastolic blood pressure.");
      return;
    }
    if (!consentReady) {
      setError("Record consent before saving this visit.");
      return;
    }
    setBusy(true);
    try {
      await onSubmit({
        visitAt: new Date(visitAt).toISOString(),
        facility: facility.trim() || null,
        ageBand: ageBand || null,
        status: null,
        complaints: complaints.trim() || null,
        allergies: allergies.trim() || null,
        diagnosis: diagnosis.trim() || null,
        vitals: {
          tempC: numberOrNull(temp),
          spo2Pct: numberOrNull(spo2),
          bpSys: numberOrNull(bpSys),
          bpDia: numberOrNull(bpDia),
          pulseBpm: numberOrNull(pulse),
          respRate: numberOrNull(resp),
          weightKg: numberOrNull(weight),
          heightCm: numberOrNull(height),
        },
        consent: sealConsent(consent),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the visit.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open && !suspended} onClose={onClose} title="Add clinical visit" size="lg">
      <form onSubmit={submit} className="space-y-4 p-5">
        {error && <ErrorNote message={error} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Visit date *</span>
            <input type="datetime-local" value={visitAt} onChange={(e) => setVisitAt(e.target.value)} data-testid="record-visit-time" className={inputCls} required />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Facility</span>
            <input value={facility} onChange={(e) => setFacility(e.target.value)} data-testid="record-visit-facility" className={inputCls} placeholder="Optional" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Age band</span>
            <select value={ageBand} onChange={(e) => setAgeBand(e.target.value)} data-testid="record-visit-age-band" className={inputCls}>
              <option value="">Select…</option>
              {WWW_AGE_BANDS.map((band) => <option key={band} value={band}>{band}</option>)}
            </select>
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Complaints</span>
          <textarea value={complaints} onChange={(e) => setComplaints(e.target.value)} data-testid="record-visit-complaints" className={inputCls} rows={3} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Diagnosis</span>
            <input value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} data-testid="record-visit-diagnosis" className={inputCls} />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Allergies (subjective)</span>
            <input value={allergies} onChange={(e) => setAllergies(e.target.value)} data-testid="record-visit-allergies" className={inputCls} />
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {([
            ["Temp (°C)", temp, setTemp, "record-visit-temp"],
            ["SpO₂ (%)", spo2, setSpo2, "record-visit-spo2"],
            ["BP sys (mmHg)", bpSys, setBpSys, "record-visit-bp-sys"],
            ["BP dia (mmHg)", bpDia, setBpDia, "record-visit-bp-dia"],
            ["Pulse (bpm)", pulse, setPulse, "record-visit-pulse"],
            ["Resp (cycles/min)", resp, setResp, "record-visit-resp"],
            ["Weight (kg)", weight, setWeight, "record-visit-weight"],
            ["Height (cm)", height, setHeight, "record-visit-height"],
          ] as const).map(([label, value, setValue, testId]) => (
            <label key={testId} className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600">{label}</span>
              <input type="number" value={value} onChange={(e) => setValue(e.target.value)} data-testid={testId} className={inputCls} step="any" />
            </label>
          ))}
        </div>
        <ConsentSection value={consent} onChange={setConsent} />
        <button
          type="submit"
          disabled={busy || !valid}
          data-testid="record-visit-save"
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-disabled-ink"
        >
          <Save className="h-4 w-4" /> {busy ? "Saving…" : "Save visit"}
        </button>
      </form>
    </Modal>
  );
}

export function ConfirmDeleteModal({
  open,
  onClose,
  title,
  description,
  confirmText,
  onConfirm,
  suspended = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  confirmText: string;
  onConfirm: () => Promise<void>;
  suspended?: boolean;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setValue("");
      setError("");
    }
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this item.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open && !suspended} onClose={onClose} title={title} description={description}>
      <form onSubmit={submit} className="space-y-4 p-5">
        {error && <ErrorNote message={error} />}
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Type <strong>{confirmText}</strong> to confirm</span>
          <input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            data-testid="record-delete-confirm"
            className={inputCls}
            autoFocus
          />
        </label>
        <button
          type="submit"
          disabled={busy || value !== confirmText}
          data-testid="record-delete-submit"
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-disabled-ink"
        >
          <Trash2 className="h-4 w-4" /> {busy ? "Deleting…" : "Delete permanently"}
        </button>
      </form>
    </Modal>
  );
}

export function AccessManagerModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [users, setUsers] = useState<RecordAccessUser[]>([]);
  const [drafts, setDrafts] = useState<Record<string, RecordAccessLevel | null>>({});
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError("");
    listRecordAccessUsers()
      .then((rows) => {
        if (!active) return;
        setUsers(rows);
        setDrafts(Object.fromEntries(rows.map((row) => [row.userId, row.accessLevel])));
      })
      .catch((err) => active && setError(err instanceof Error ? err.message : "Could not load access."))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [open]);

  const save = async (userId: string) => {
    setBusyId(userId);
    setError("");
    try {
      const level = drafts[userId] ?? null;
      await setRecordAccess(userId, level);
      setUsers((rows) => rows.map((row) => row.userId === userId ? { ...row, accessLevel: level } : row));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update access.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Client record access" description="Grant explicit access. Existing clinic roles do not automatically grant access to these records." size="xl">
      <div className="space-y-4 p-5">
        {error && <ErrorNote message={error} />}
        {loading ? (
          <p className="py-8 text-center text-sm text-muted">Loading organisation members…</p>
        ) : users.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No active organisation members found.</p>
        ) : (
          <div className="space-y-2">
            {users.map((user) => (
              <div key={user.userId} className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-800">{user.fullName}</p>
                  <p className="truncate text-xs text-muted">{user.email} · {user.appRole}</p>
                </div>
                <select
                  value={drafts[user.userId] ?? ""}
                  onChange={(event) => setDrafts((current) => ({
                    ...current,
                    [user.userId]: event.target.value ? event.target.value as RecordAccessLevel : null,
                  }))}
                  data-testid={`record-access-${user.userId}`}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm sm:w-44"
                >
                  <option value="">No access</option>
                  <option value="viewer">Viewer</option>
                  <option value="health_staff">Health staff</option>
                </select>
                <button
                  type="button"
                  onClick={() => save(user.userId)}
                  disabled={busyId === user.userId}
                  data-testid={`record-access-save-${user.userId}`}
                  className="min-h-11 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-disabled-ink"
                >
                  {busyId === user.userId ? "Saving…" : "Save"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
