import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Check, ChevronLeft, ChevronRight, ClipboardList, Folder, HeartPulse, Search, ShieldCheck, UserPlus,
} from "lucide-react";
import { Card, CardHeader } from "../ui/Card";
import { Badge } from "../ui/Badge";
import { ErrorNote } from "../ui/ErrorNote";
import { ConsentSection } from "../ConsentSection";
import { useAuth } from "../../auth";
import {
  commitIntake,
  createIntakeClient,
  hasClinicalFinding,
  saveIntakeDemographics,
  searchIntakeClients,
  validateVitalPair,
} from "../../data/intake";
import { listIntakeFolders, monthLabel } from "../../data/beneficiaryRecords";
import { ageBandFromDob, EMPTY_DEMOGRAPHICS, normaliseDemographics } from "../../utils/demographics";
import { consentProblems, consentSummary, emptyConsent, isConsentComplete, sealConsent } from "../../utils/consent";
import { cn } from "../../utils/cn";
import type {
  ClinicalConsent,
  ClinicalVisitVitals,
  Demographics,
  IntakeClient,
  IntakeCommitResult,
  IntakeFolder,
} from "../../types";
import { WWW_AGE_BANDS } from "../../types";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-brand-300 focus:bg-white focus:ring-2 focus:ring-brand-100";

const STEPS = ["Identify", "Demographics", "Clinical", "Consent", "Review"];

function toLocalInput(value: string): string {
  const date = new Date(value);
  if (isNaN(date.getTime())) return "";
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 16);
}

function numberOrNull(value: string): number | null {
  if (value.trim() === "") return null;
  const n = Number(value);
  return isNaN(n) ? null : n;
}

function isMinor(dob: string): boolean {
  if (!dob) return false;
  const birth = /^\d{4}-\d{2}-\d{2}$/.test(dob) ? new Date(`${dob}T00:00:00`) : new Date(dob);
  if (isNaN(birth.getTime()) || birth.getTime() > Date.now()) return false;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const monthDelta = now.getMonth() - birth.getMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getDate() < birth.getDate())) age -= 1;
  return age < 18;
}

function visitDateProblem(visitAt: string): string {
  if (!visitAt) return "Choose the visit date and time.";
  const date = new Date(visitAt);
  if (isNaN(date.getTime())) return "Enter a valid visit date and time.";
  if (date.getTime() > Date.now() + 5 * 60 * 1000) return "Visit date and time cannot be in the future.";
  return "";
}

function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("FORBIDDEN")) return "Your account can view records but cannot create them.";
  if (message.includes("BENEFICIARY_VERSION_CONFLICT")) {
    return "This client's details changed elsewhere. Re-select the client and try again.";
  }
  if (message.includes("VISIT_FINDINGS_REQUIRED")) return "Enter symptoms/history or a diagnosis.";
  if (message.includes("INVALID_VISIT_TIME")) return "Enter a valid visit date and time that is not in the future.";
  if (message.includes("CONSENT_REQUIRED")) return "Complete consent before saving this encounter.";
  if (message.includes("IDEMPOTENCY_KEY_REUSED")) return "This save key belongs to another client. Start a new intake.";
  if (message.includes("BENEFICIARY_NOT_FOUND")) return "That client record is no longer available.";
  if (message.includes("FOLDER_LOCKED")) return "The selected folder is locked. Unlock it in Clients or choose another folder.";
  if (message.includes("FOLDER_NOT_FOUND")) return "The selected folder no longer exists. Choose another folder.";
  return message;
}

function Field({
  label, value, onChange, onBlur, type = "text", placeholder, testId, na, onToggleNa, className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  type?: string;
  placeholder?: string;
  testId?: string;
  na?: boolean;
  onToggleNa?: () => void;
  className?: string;
}) {
  return (
    <div className={cn("block", className)}>
      <div className="mb-0.5 flex min-h-5 items-center justify-between gap-2">
        <span className="block text-[11px] font-medium text-slate-500">{label}</span>
        {onToggleNa && (
          <button
            type="button"
            onClick={onToggleNa}
            aria-pressed={Boolean(na)}
            className={cn(
              "rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 transition-colors",
              na
                ? "bg-slate-700 text-white ring-slate-700"
                : "bg-white text-slate-500 ring-slate-200 hover:text-slate-700"
            )}
          >
            {na ? "N/A ✓" : "N/A"}
          </button>
        )}
      </div>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        placeholder={na ? "Not applicable" : placeholder}
        disabled={Boolean(na)}
        data-testid={testId}
        className={cn(inputCls, na && "cursor-not-allowed opacity-50")}
      />
    </div>
  );
}

function VitalInput({
  label, value, onChange, min, max, step, testId,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min: number;
  max: number;
  step?: string;
  testId: string;
}) {
  const n = Number(value);
  const bad = value !== "" && (isNaN(n) || n < min || n > max);
  return (
    <label className="block">
      <span className="mb-0.5 block text-[11px] font-medium text-slate-500">{label}</span>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step ?? "1"}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={bad}
        data-testid={testId}
        className={cn(inputCls, bad && "border-rose-300 bg-rose-50 focus:border-rose-400 focus:ring-rose-100")}
      />
      {bad && <span className="text-[10px] font-medium text-rose-600">Range {min}–{max}</span>}
    </label>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-100 py-2 last:border-0">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <span className="text-right text-sm text-slate-800">{value || "—"}</span>
    </div>
  );
}

export function IntakeWizard() {
  const { mode } = useAuth();
  const [step, setStep] = useState(0);
  const [client, setClient] = useState<IntakeClient | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<IntakeClient[]>([]);
  const [resultsFocused, setResultsFocused] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [newName, setNewName] = useState("");
  const [newReg, setNewReg] = useState("");
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [demographics, setDemographics] = useState<Demographics>({ ...EMPTY_DEMOGRAPHICS });
  const demographicsRef = useRef(demographics);
  const clientRef = useRef<IntakeClient | null>(null);
  const versionsRef = useRef<Record<string, number>>({});
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState("");
  const saveTimer = useRef<number | undefined>(undefined);
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());

  const [visitAt, setVisitAt] = useState(toLocalInput(new Date().toISOString()));
  const [facility, setFacility] = useState("");
  const [status, setStatus] = useState("");
  const [ageBand, setAgeBand] = useState("");
  const [complaints, setComplaints] = useState("");
  const [allergies, setAllergies] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [temp, setTemp] = useState("");
  const [spo2, setSpo2] = useState("");
  const [bpSys, setBpSys] = useState("");
  const [bpDia, setBpDia] = useState("");
  const [pulse, setPulse] = useState("");
  const [resp, setResp] = useState("");
  const [height, setHeight] = useState("");
  const [weight, setWeight] = useState("");
  const [consent, setConsent] = useState<ClinicalConsent>(emptyConsent);
  const [committing, setCommitting] = useState(false);
  const [committed, setCommitted] = useState<IntakeCommitResult | null>(null);
  const idemRef = useRef(crypto.randomUUID());

  const [folderQuery, setFolderQuery] = useState("");
  const [intakeFolders, setIntakeFolders] = useState<IntakeFolder[]>([]);
  const [foldersLoading, setFoldersLoading] = useState(false);
  const [foldersError, setFoldersError] = useState("");
  const [selectedFolder, setSelectedFolder] = useState<IntakeFolder | null>(null);

  useEffect(() => {
    if (step !== 4 || mode === "demo") return;
    let active = true;
    setFoldersLoading(true);
    setFoldersError("");
    const timer = window.setTimeout(() => {
      listIntakeFolders(folderQuery)
        .then((rows) => {
          if (!active) return;
          setIntakeFolders(rows);
          setSelectedFolder((current) => current ? rows.find((row) => row.id === current.id) ?? current : current);
        })
        .catch((err) => {
          if (!active) return;
          setFoldersError(messageOf(err));
          setIntakeFolders([]);
        })
        .finally(() => {
          if (active) setFoldersLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [step, mode, folderQuery]);

  useEffect(() => {
    let active = true;
    const trimmed = query.trim();
    if (!trimmed) {
      // Suggestions are type-ahead only; never list the whole client registry.
      setResults([]);
      setSearchError("");
      setSearching(false);
      return;
    }
    setSearching(true);
    setSearchError("");
    const timer = window.setTimeout(() => {
      searchIntakeClients(trimmed)
        .then((rows) => { if (active) setResults(rows); })
        .catch((err) => { if (active) setSearchError(messageOf(err)); })
        .finally(() => { if (active) setSearching(false); });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  useEffect(() => {
    if (step === 2 && !ageBand && demographics.dob) {
      setAgeBand(ageBandFromDob(demographics.dob));
    }
  }, [step, ageBand, demographics.dob]);

  const chooseClient = useCallback((next: IntakeClient) => {
    window.clearTimeout(saveTimer.current);
    const switching = clientRef.current?.id !== next.id;
    const d = normaliseDemographics(next.demographics);
    clientRef.current = next;
    versionsRef.current[next.id] = next.version;
    setClient(next);
    setQuery("");
    setResults([]);
    setSearchError("");
    setResultsFocused(false);
    setDemographics(d);
    demographicsRef.current = d;
    setSaveState("idle");
    setSaveError("");
    setError("");
    setNotice("");
    setCommitted(null);
    idemRef.current = crypto.randomUUID();
    if (switching) {
      // Consent and the encounter draft belong to one client; never carry them
      // across an identity change made from the stepper.
      setVisitAt(toLocalInput(new Date().toISOString()));
      setFacility(""); setStatus(""); setAgeBand("");
      setComplaints(""); setAllergies(""); setDiagnosis("");
      setTemp(""); setSpo2(""); setBpSys(""); setBpDia(""); setPulse(""); setResp(""); setHeight(""); setWeight("");
      setConsent(emptyConsent());
      setSelectedFolder(null);
      setFolderQuery("");
    }
    setStep(1);
  }, []);

  const createClient = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setError("");
    try {
      const result = await createIntakeClient(newName, newReg || null);
      chooseClient(result.client);
      setNotice(result.created ? "New client created." : "Existing client matched — continuing with that record.");
      setNewName("");
      setNewReg("");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setCreating(false);
    }
  };

  const updateDemographics = (patch: Partial<Demographics>) => {
    const next = { ...demographicsRef.current, ...patch };
    demographicsRef.current = next;
    setDemographics(next);
  };

  const persistDemographics = useCallback((d: Demographics) => {
    const run = async () => {
      if (!client) return 0;
      const clientId = client.id;
      const baseVersion = versionsRef.current[clientId] ?? client.version;
      if (clientRef.current?.id === clientId) setSaveState("saving");
      try {
        const nextVersion = await saveIntakeDemographics({
          clientId,
          demographics: d,
          version: baseVersion,
        });
        versionsRef.current[clientId] = nextVersion;
        if (clientRef.current?.id === clientId) {
          setSaveState("saved");
          setSaveError("");
        }
        return nextVersion;
      } catch (err) {
        if (clientRef.current?.id === clientId) {
          setSaveState("error");
          setSaveError(messageOf(err));
        }
        throw err;
      }
    };
    const chained = saveChain.current.then(run, run);
    saveChain.current = chained.catch(() => undefined);
    return chained;
  }, [client]);

  // Read the latest ref when the debounce fires: a blur snapshot would
  // overwrite a newer N/A toggle or field edit with stale data.
  const scheduleSave = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      persistDemographics(demographicsRef.current).catch(() => undefined);
    }, 700);
  }, [persistDemographics]);

  const toggleNa = (key: string) => {
    const current = demographicsRef.current;
    const set = new Set(current.notApplicable ?? []);
    if (set.has(key)) set.delete(key);
    else set.add(key);
    const next: Demographics = { ...current, notApplicable: [...set] };
    if (set.has(key)) {
      (next as unknown as Record<string, string>)[key] = "";
    }
    demographicsRef.current = next;
    setDemographics(next);
    scheduleSave();
  };

  const flushSave = useCallback(async () => {
    window.clearTimeout(saveTimer.current);
    return persistDemographics(demographicsRef.current);
  }, [persistDemographics]);

  const vitals: ClinicalVisitVitals = {
    tempC: numberOrNull(temp),
    spo2Pct: numberOrNull(spo2),
    bpSys: numberOrNull(bpSys),
    bpDia: numberOrNull(bpDia),
    pulseBpm: numberOrNull(pulse),
    respRate: numberOrNull(resp),
    heightCm: numberOrNull(height),
    weightKg: numberOrNull(weight),
  };

  const clinicalProblems = (): string[] => {
    const problems: string[] = [];
    const visitProblem = visitDateProblem(visitAt);
    if (visitProblem) problems.push(visitProblem);
    if (!status) problems.push("Select the overall status.");
    if (!validateVitalPair(vitals)) problems.push("Enter both systolic and diastolic blood pressure.");
    if (!hasClinicalFinding(complaints, diagnosis)) problems.push("Enter symptoms/history or a diagnosis.");
    const ranges: Array<[string, string, number, number]> = [
      ["Temperature", temp, 30, 45],
      ["SpO₂", spo2, 50, 100],
      ["Systolic BP", bpSys, 60, 260],
      ["Diastolic BP", bpDia, 30, 180],
      ["Pulse", pulse, 30, 250],
      ["Respiration", resp, 6, 60],
      ["Height", height, 20, 260],
      ["Weight", weight, 0.3, 400],
    ];
    for (const [label, value, min, max] of ranges) {
      if (value === "") continue;
      const n = Number(value);
      if (isNaN(n) || n < min || n > max) problems.push(`${label} is outside ${min}–${max}.`);
    }
    return problems;
  };

  const consentMissing = consentProblems(consent);

  const goNext = async () => {
    setError("");
    setNotice("");
    if (step === 0) {
      if (!client) {
        setError("Select or create a client before continuing.");
        return;
      }
      setStep(1);
      return;
    }
    if (step === 1) {
      try {
        await flushSave();
        setStep(2);
      } catch {
        setError("Could not save demographics. Fix the error before continuing.");
      }
      return;
    }
    if (step === 2) {
      const problems = clinicalProblems();
      if (problems.length) {
        setError(problems.join(" "));
        return;
      }
      setStep(3);
      return;
    }
    if (step === 3) {
      if (!isConsentComplete(consent)) {
        setError("Complete the required consent items before continuing.");
        return;
      }
      setStep(4);
    }
  };

  const commit = async () => {
    if (!client) return;
    setError("");
    if (!isConsentComplete(consent)) {
      setStep(3);
      setError("Complete the required consent items before saving.");
      return;
    }
    const visitProblem = visitDateProblem(visitAt);
    if (visitProblem) {
      setStep(2);
      setError(visitProblem);
      return;
    }
    if (selectedFolder && selectedFolder.passwordProtected && !selectedFolder.unlocked) {
      setError("The selected folder is locked. Unlock it in Clients or choose another folder.");
      return;
    }
    setCommitting(true);
    try {
      const nextVersion = await flushSave();
      const result = await commitIntake({
        clientId: client.id,
        clientName: client.fullName,
        visitAt: new Date(visitAt).toISOString(),
        facility: facility.trim() || null,
        status: status || null,
        ageBand: ageBand || null,
        complaints: complaints.trim() || null,
        allergies: allergies.trim() || null,
        diagnosis: diagnosis.trim() || null,
        vitals,
        demographics: demographicsRef.current,
        beneficiaryVersion: nextVersion,
        consent: sealConsent(consent),
        idempotencyKey: idemRef.current,
        folderId: selectedFolder?.id ?? null,
      });
      setCommitted(result);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setCommitting(false);
    }
  };

  const reset = () => {
    window.clearTimeout(saveTimer.current);
    clientRef.current = null;
    versionsRef.current = {};
    setStep(0);
    setClient(null);
    setQuery("");
    setResults([]);
    setNotice("");
    setError("");
    setNewName("");
    setNewReg("");
    setDemographics({ ...EMPTY_DEMOGRAPHICS });
    demographicsRef.current = { ...EMPTY_DEMOGRAPHICS };
    setSaveState("idle");
    setSaveError("");
    setVisitAt(toLocalInput(new Date().toISOString()));
    setFacility(""); setStatus(""); setAgeBand("");
    setComplaints(""); setAllergies(""); setDiagnosis("");
    setTemp(""); setSpo2(""); setBpSys(""); setBpDia(""); setPulse(""); setResp(""); setHeight(""); setWeight("");
    setConsent(emptyConsent());
    setCommitted(null);
    setFolderQuery("");
    setIntakeFolders([]);
    setFoldersError("");
    setSelectedFolder(null);
    idemRef.current = crypto.randomUUID();
  };

  const setNa = (key: string) => (demographics.notApplicable ?? []).includes(key);

  if (committed) {
    return (
      <Card testId="intake-wizard">
        <CardHeader title="Intake saved" subtitle="The client, encounter and consent were written together." icon={<Check className="h-[18px] w-[18px]" />} />
        <div className="space-y-4 p-5">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-sm text-emerald-900">
            <p className="font-semibold">Encounter committed.</p>
            <p className="mt-1 text-xs text-emerald-900">
              {client?.fullName ?? "The client"} · {new Date(visitAt).toLocaleString()}
              {committed.inserted ? "" : " · already saved (retry was idempotent)"}
            </p>
            <p className="mt-1 text-xs text-emerald-900">
              {mode === "demo"
                ? "Saved in this browser's demo records."
                : selectedFolder
                  ? `Filed into ${selectedFolder.name} (ID ${selectedFolder.id}).`
                  : "Filed into this visit month's Unified intake folder."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/clients" className="tappable inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">
              Open Clients
            </Link>
            <button type="button" onClick={reset} className="tappable inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              Start another intake
            </button>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card testId="intake-wizard">
      <CardHeader
        title="New client intake"
        subtitle="Identify, capture demographics, record the clinical review, then consent and commit"
        icon={<ClipboardList className="h-[18px] w-[18px]" />}
        action={saveState !== "idle" && step === 1 ? (
          <span className={cn("text-xs font-semibold", saveState === "error" ? "text-rose-600" : "text-emerald-600")} data-testid="intake-save-state">
            {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved ✓" : "Save failed"}
          </span>
        ) : undefined}
      />
      <div className="p-5">
        <ol className="mb-5 grid grid-cols-5 gap-1" aria-label="Intake steps">
          {STEPS.map((label, index) => (
            <li key={label}>
              <button
                type="button"
                onClick={() => { if (index < step) setStep(index); }}
                disabled={index > step}
                aria-current={index === step ? "step" : undefined}
                className={cn(
                  "w-full rounded-lg px-1 py-1.5 text-[10px] font-semibold transition-colors sm:text-xs",
                  index === step ? "bg-brand-600 text-white" : index < step ? "bg-brand-50 text-brand-700 hover:bg-brand-100" : "bg-slate-100 text-slate-400"
                )}
              >
                <span className="mr-1">{index < step ? "✓" : index + 1}</span>
                {label}
              </button>
            </li>
          ))}
        </ol>

        {error && <ErrorNote message={error} testId="intake-error" />}
        {notice && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700">{notice}</p>}
        {mode === "demo" && (
          <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Demo mode: this intake stays in this browser. Do not enter real PHI.
          </p>
        )}

        {step === 0 && (
          <div className="space-y-4">
            <div>
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-slate-700">Find an existing client</span>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    autoFocus
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onFocus={() => setResultsFocused(true)}
                    onBlur={() => setResultsFocused(false)}
                    placeholder="Registration number or name"
                    autoComplete="off"
                    data-testid="intake-search"
                    className={cn(inputCls, "pl-9")}
                  />
                  {resultsFocused && query.trim() !== "" && !searchError && (
                    <div
                      className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg"
                      data-testid="intake-results"
                    >
                      {searching && <p className="px-3 py-2.5 text-xs text-slate-500">Searching…</p>}
                      {!searching && results.length === 0 && (
                        <p className="px-3 py-2.5 text-xs text-slate-500">No matching client. Create one below.</p>
                      )}
                      {!searching && results.map((row) => (
                        <button
                          key={row.id}
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => chooseClient(row)}
                          data-testid="intake-suggestion"
                          className="flex min-h-12 w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-slate-50"
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-slate-800">{row.fullName}</span>
                            <span className="block truncate text-xs text-slate-500">
                              {row.registrationNumber || "No registration number"}
                              {row.demographics.dob ? ` · DOB ${row.demographics.dob}` : ""}
                            </span>
                          </span>
                          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </label>
              {searchError && <p className="mt-2 text-xs font-medium text-rose-600">{searchError}</p>}
            </div>

            <div className="rounded-xl border border-dashed border-slate-300 p-4">
              <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-800">
                <UserPlus className="h-4 w-4" /> Create a new client
              </p>
              <form onSubmit={createClient} className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600">Full name *</span>
                  <input
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                    placeholder="First and last name"
                    data-testid="intake-new-name"
                    className={inputCls}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600">Registration number</span>
                  <input
                    value={newReg}
                    onChange={(event) => setNewReg(event.target.value)}
                    placeholder="Optional"
                    data-testid="intake-new-registration"
                    className={inputCls}
                  />
                </label>
                {results.length > 0 && (
                  <p className="text-xs text-amber-700 sm:col-span-2">
                    Similar clients already exist. Select one above unless this is a different person.
                  </p>
                )}
                <button
                  type="submit"
                  disabled={creating || !newName.trim()}
                  className="tappable inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300 sm:col-span-2"
                >
                  <UserPlus className="h-4 w-4" /> {creating ? "Creating…" : "Create and continue"}
                </button>
              </form>
            </div>
          </div>
        )}

        {step === 1 && client && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-sm font-semibold text-slate-800">{client.fullName}</p>
              <p className="text-xs text-slate-500">{client.registrationNumber || "No registration number"}</p>
            </div>
            {saveError && <p className="text-xs font-medium text-rose-600">{saveError}</p>}
            {isMinor(demographics.dob) && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                This client is a minor. Guardian details are encouraged; mark fields that do not apply as N/A.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field testId="intake-dob" label="Date of birth" type="date" value={demographics.dob} onChange={(v) => updateDemographics({ dob: v })} onBlur={() => scheduleSave()} />
              <label className="block">
                <span className="mb-0.5 block text-[11px] font-medium text-slate-500">Gender</span>
                <select
                  value={demographics.gender}
                  onChange={(event) => updateDemographics({ gender: event.target.value })}
                  onBlur={() => scheduleSave()}
                  className={inputCls}
                >
                  {["Male", "Female", "Non-binary"].map((g) => <option key={g}>{g}</option>)}
                </select>
              </label>
              <Field
                label="Phone" type="tel" value={demographics.phone}
                testId="intake-phone"
                onChange={(v) => updateDemographics({ phone: v })}
                onBlur={() => scheduleSave()}
                na={setNa("phone")} onToggleNa={() => toggleNa("phone")}
              />
              <Field
                label="Address" value={demographics.address}
                testId="intake-address"
                onChange={(v) => updateDemographics({ address: v })}
                onBlur={() => scheduleSave()}
                placeholder="House, street, city"
                na={setNa("address")} onToggleNa={() => toggleNa("address")}
                className="sm:col-span-2"
              />

              <p className="sm:col-span-2 mt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Next of kin</p>
              <Field
                label="Name" value={demographics.nextOfKin}
                testId="intake-nok-name"
                onChange={(v) => updateDemographics({ nextOfKin: v })}
                onBlur={() => scheduleSave()}
                na={setNa("nextOfKin")} onToggleNa={() => toggleNa("nextOfKin")}
              />
              <Field
                label="Phone" type="tel" value={demographics.nextOfKinPhone}
                testId="intake-nok-phone"
                onChange={(v) => updateDemographics({ nextOfKinPhone: v })}
                onBlur={() => scheduleSave()}
                na={setNa("nextOfKinPhone")} onToggleNa={() => toggleNa("nextOfKinPhone")}
              />

              <p className="sm:col-span-2 mt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Parents or guardians</p>
              <Field
                label="Mother's name" value={demographics.motherName}
                testId="intake-mother-name"
                onChange={(v) => updateDemographics({ motherName: v })}
                onBlur={() => scheduleSave()}
                na={setNa("motherName")} onToggleNa={() => toggleNa("motherName")}
              />
              <Field
                label="Mother's phone" type="tel" value={demographics.motherPhone}
                testId="intake-mother-phone"
                onChange={(v) => updateDemographics({ motherPhone: v })}
                onBlur={() => scheduleSave()}
                na={setNa("motherPhone")} onToggleNa={() => toggleNa("motherPhone")}
              />
              <Field
                label="Father's name" value={demographics.fatherName}
                testId="intake-father-name"
                onChange={(v) => updateDemographics({ fatherName: v })}
                onBlur={() => scheduleSave()}
                na={setNa("fatherName")} onToggleNa={() => toggleNa("fatherName")}
              />
              <Field
                label="Father's phone" type="tel" value={demographics.fatherPhone}
                testId="intake-father-phone"
                onChange={(v) => updateDemographics({ fatherPhone: v })}
                onBlur={() => scheduleSave()}
                na={setNa("fatherPhone")} onToggleNa={() => toggleNa("fatherPhone")}
              />
            </div>
            {demographics.dob && (
              <p className="text-xs text-slate-500">
                Age band from date of birth: <span className="font-semibold text-slate-700">{ageBandFromDob(demographics.dob) || "—"}</span>
              </p>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600">Visit date and time *</span>
                <input type="datetime-local" value={visitAt} onChange={(event) => setVisitAt(event.target.value)} data-testid="intake-visit-time" className={inputCls} required />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600">Overall status *</span>
                <select value={status} onChange={(event) => setStatus(event.target.value)} data-testid="intake-status" className={inputCls}>
                  <option value="">Select…</option>
                  <option value="Admitted">Admitted</option>
                  <option value="Not admitted">Not admitted</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600">Facility</span>
                <input value={facility} onChange={(event) => setFacility(event.target.value)} placeholder="Optional" data-testid="intake-facility" className={inputCls} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600">Age band</span>
                <select value={ageBand} onChange={(event) => setAgeBand(event.target.value)} data-testid="intake-age-band" className={inputCls}>
                  <option value="">Select…</option>
                  {WWW_AGE_BANDS.map((band) => <option key={band} value={band}>{band}</option>)}
                </select>
              </label>
            </div>

            <fieldset className="rounded-xl border border-slate-200 p-3">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Vital signs</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <VitalInput label="Temp °C" value={temp} onChange={setTemp} min={30} max={45} step="0.1" testId="intake-temp" />
                <VitalInput label="SpO₂ %" value={spo2} onChange={setSpo2} min={50} max={100} testId="intake-spo2" />
                <VitalInput label="BP sys (mmHg)" value={bpSys} onChange={setBpSys} min={60} max={260} testId="intake-bp-sys" />
                <VitalInput label="BP dia (mmHg)" value={bpDia} onChange={setBpDia} min={30} max={180} testId="intake-bp-dia" />
                <VitalInput label="Pulse (bpm)" value={pulse} onChange={setPulse} min={30} max={250} testId="intake-pulse" />
                <VitalInput label="Resp (cycles/min)" value={resp} onChange={setResp} min={6} max={60} testId="intake-resp" />
                <VitalInput label="Height cm" value={height} onChange={setHeight} min={20} max={260} step="0.1" testId="intake-height" />
                <VitalInput label="Weight kg" value={weight} onChange={setWeight} min={0.3} max={400} step="0.1" testId="intake-weight" />
              </div>
            </fieldset>

            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600">Symptoms and history of events *</span>
              <textarea value={complaints} onChange={(event) => setComplaints(event.target.value)} rows={3} data-testid="intake-complaints" className={inputCls} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600">Allergies (subjective)</span>
                <input value={allergies} onChange={(event) => setAllergies(event.target.value)} data-testid="intake-allergies" className={inputCls} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600">Diagnosis *</span>
                <input value={diagnosis} onChange={(event) => setDiagnosis(event.target.value)} data-testid="intake-diagnosis" className={inputCls} />
              </label>
            </div>
            <p className="text-xs text-slate-500">Symptoms/history or a diagnosis is required; vitals are optional.</p>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <ConsentSection value={consent} onChange={setConsent} />
            {consentMissing.length > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3" data-testid="intake-consent-problems">
                <p className="text-xs font-semibold text-rose-800">Still required before this encounter can be saved:</p>
                <ul className="mt-1 list-inside list-disc space-y-0.5 text-xs text-rose-700">
                  {consentMissing.map((problem) => <li key={problem}>{problem}</li>)}
                </ul>
              </div>
            )}
          </div>
        )}

        {step === 4 && client && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="flex items-center gap-2 text-sm font-semibold text-slate-800"><HeartPulse className="h-4 w-4" /> {client.fullName}</p>
              <p className="text-xs text-slate-500">{client.registrationNumber || "No registration number"}</p>
            </div>
            <div>
              <SummaryRow label="Visit" value={`${new Date(visitAt).toLocaleString()}${facility ? ` · ${facility}` : ""}`} />
              <SummaryRow label="Overall status" value={status} />
              <SummaryRow label="Age band" value={ageBand || ageBandFromDob(demographics.dob)} />
              <SummaryRow label="Symptoms / history" value={complaints} />
              <SummaryRow label="Allergies" value={allergies} />
              <SummaryRow label="Diagnosis" value={diagnosis} />
              <SummaryRow label="Vitals" value={[
                temp && `Temp ${temp}°C`,
                spo2 && `SpO₂ ${spo2}%`,
                bpSys && bpDia && `BP ${bpSys}/${bpDia}`,
                pulse && `Pulse ${pulse}`,
                resp && `Resp ${resp}`,
                height && `Height ${height} cm`,
                weight && `Weight ${weight} kg`,
              ].filter(Boolean).join(" · ")} />
              <SummaryRow label="Demographics" value={[
                demographics.dob && `DOB ${demographics.dob}`,
                demographics.phone && `Phone ${demographics.phone}`,
                demographics.address,
              ].filter(Boolean).join(" · ")} />
            </div>

            <div className="rounded-xl border border-slate-200 p-3" data-testid="intake-folder-picker">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <Folder className="h-3.5 w-3.5" /> File encounter folder
                </p>
                {selectedFolder && (
                  <button
                    type="button"
                    onClick={() => setSelectedFolder(null)}
                    data-testid="intake-folder-clear"
                    className="text-xs font-semibold text-brand-700 hover:text-brand-800"
                  >
                    Use default folder
                  </button>
                )}
              </div>
              {mode === "demo" ? (
                <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
                  Demo mode saves this encounter in this browser and does not use EMR folders.
                </p>
              ) : (
                <>
                  <p className="mt-1 text-xs text-slate-500">
                    Select an existing EMR folder to reuse it. No new folder is created when an existing folder is selected.
                  </p>
                  <div className="relative mt-3">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      value={folderQuery}
                      onChange={(event) => setFolderQuery(event.target.value)}
                      placeholder="Search by folder name, ID, or month"
                      aria-label="Search existing folders"
                      data-testid="intake-folder-search"
                      className={cn(inputCls, "pl-9")}
                    />
                  </div>
                  <div className="mt-2 max-h-60 space-y-1.5 overflow-y-auto pr-1" data-testid="intake-folder-list">
                    <button
                      type="button"
                      onClick={() => setSelectedFolder(null)}
                      aria-pressed={selectedFolder === null}
                      data-testid="intake-folder-default"
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition-colors",
                        selectedFolder === null
                          ? "border-brand-300 bg-brand-50/60"
                          : "border-slate-200 bg-white hover:border-brand-200 hover:bg-brand-50/30",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-800">Automatic monthly folder</span>
                        <span className="block text-xs text-slate-500">Files into “Unified intake” for the visit month</span>
                      </span>
                      {selectedFolder === null && <Check className="h-4 w-4 shrink-0 text-brand-600" />}
                    </button>
                    {foldersLoading && <p className="px-1 py-2 text-xs text-slate-500">Loading folders…</p>}
                    {!foldersLoading && foldersError && (
                      <p className="px-1 py-2 text-xs font-medium text-rose-600">{foldersError}</p>
                    )}
                    {!foldersLoading && !foldersError && intakeFolders.length === 0 && (
                      <p className="px-1 py-2 text-xs text-slate-500">No existing folders match this search.</p>
                    )}
                    {intakeFolders.map((folder) => {
                      const locked = folder.passwordProtected && !folder.unlocked;
                      const selected = selectedFolder?.id === folder.id;
                      return (
                        <button
                          key={folder.id}
                          type="button"
                          disabled={locked}
                          onClick={() => setSelectedFolder(folder)}
                          aria-pressed={selected}
                          data-testid={`intake-folder-option-${folder.id}`}
                          className={cn(
                            "flex w-full items-start justify-between gap-3 rounded-xl border px-3 py-2 text-left transition-colors",
                            selected
                              ? "border-brand-300 bg-brand-50/60"
                              : "border-slate-200 bg-white hover:border-brand-200 hover:bg-brand-50/30",
                            locked && "cursor-not-allowed opacity-60 hover:border-slate-200 hover:bg-white",
                          )}
                        >
                          <span className="min-w-0">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-800">{folder.name}</span>
                              <Badge tone={locked ? "amber" : folder.passwordProtected ? "green" : "slate"}>
                                {locked ? "Locked" : folder.passwordProtected ? "Unlocked" : "Open"}
                              </Badge>
                            </span>
                            <span className="mt-0.5 block text-xs text-slate-500">
                              {monthLabel(folder.year, folder.month)} · {folder.beneficiaryCount} client{folder.beneficiaryCount === 1 ? "" : "s"}
                            </span>
                            <span className="mt-0.5 block break-all font-mono text-[10px] text-slate-400">
                              ID {folder.id}
                            </span>
                            {locked && (
                              <span className="mt-0.5 block text-[11px] text-amber-700">
                                Unlock this folder in Clients before filing into it.
                              </span>
                            )}
                          </span>
                          {selected && <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />}
                        </button>
                      );
                    })}
                  </div>
                  {selectedFolder && (
                    <p
                      className="mt-2 rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-800"
                      data-testid="intake-folder-selected"
                    >
                      Filing into <span className="font-semibold">{selectedFolder.name}</span>{" "}
                      ({monthLabel(selectedFolder.year, selectedFolder.month)}). Folder ID{" "}
                      <span className="font-mono">{selectedFolder.id}</span>.
                    </p>
                  )}
                </>
              )}
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
              <p className="flex items-center gap-2 text-xs font-semibold text-emerald-900"><ShieldCheck className="h-4 w-4" /> Consent recorded</p>
              <p className="mt-1 text-xs text-emerald-800">{consentSummary(consent)}</p>
            </div>
            <button
              type="button"
              onClick={commit}
              disabled={committing}
              data-testid="intake-commit"
              className="tappable inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <Check className="h-4 w-4" /> {committing ? "Saving encounter…" : "Commit intake"}
            </button>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={() => setStep((current) => Math.max(0, current - 1))}
            disabled={step === 0}
            className="tappable inline-flex min-h-11 items-center gap-1 rounded-xl px-3 text-sm font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" /> Back
          </button>
          {step < 4 ? (
            <button
              type="button"
              onClick={goNext}
              data-testid="intake-next"
              className="tappable inline-flex min-h-11 items-center gap-1 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700"
            >
              {step === 0 ? "Continue" : "Next"} <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <span className="text-xs text-slate-500">Review and commit when ready.</span>
          )}
        </div>
      </div>
    </Card>
  );
}
