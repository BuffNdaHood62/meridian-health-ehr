import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Activity, CalendarDays, ChevronRight, ClipboardList, Clock, Download, Folder, FolderLock, FolderOpen,
  HeartPulse, KeyRound, LockKeyhole, Pencil, Plus, Search, ShieldAlert,
  Trash2, UserPlus, Users, Weight, Droplets, Gauge,
} from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { Card, CardHeader } from "../components/ui/Card";
import { Badge } from "../components/ui/Badge";
import { ErrorNote } from "../components/ui/ErrorNote";
import { Modal } from "../components/ui/Modal";
import { UnlockCountdown } from "../components/beneficiary-records/UnlockCountdown";
import {
  AccessManagerModal, ConfirmDeleteModal, FolderFormModal, FolderPasswordModal,
  MeasurementFormModal, BeneficiaryFormModal, UnlockFolderModal, VisitFormModal,
} from "../components/beneficiary-records/RecordForms";
import {
  addHealthMeasurement, addRecordBeneficiary, addRecordVisit, closeRecordFolder, createRecordFolder,
  createRecordMonth, deleteRecordFolder, getRecordAccess, getRecordSecuritySettings,
  listRecordAccessLogs, listRecordFolders, listHealthMeasurements, listRecordMonths, listRecordBeneficiaries,
  listRecordVisits, monthLabel, removeRecordBeneficiary, renameRecordFolder, setRecordFolderPassword,
  unlockRecordFolder, updateHealthMeasurement, updateRecordBeneficiary,
} from "../data/beneficiaryRecords";
import { isSupabaseConfigured } from "../lib/supabase";
import type {
  RecordAccess, RecordAccessLog, RecordFolder, HealthMeasurement, HealthMeasurementInput, RecordMonth,
  Beneficiary, ClinicalVisit, ClinicalVisitInput, WwwVisitEntry,
} from "../types";
import { formatDateTime } from "../utils/format";
import { buildClinicalReadings } from "../utils/clinicalReadings";
import { buildRecordSelectionParams, recordSelectionKey } from "../utils/clientsSelection";
import { ensureSeeded } from "../utils/wwwRecords";
import { cn } from "../utils/cn";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const inputCls =
  "w-full rounded-xl border border-field bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-brand-600 focus:bg-white focus:ring-2 focus:ring-brand-500";

function initials(name: string): string {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("");
}

function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("FOLDER_LOCKED")) return "This folder is locked. Unlock it before continuing.";
  if (message.includes("FOLDER_NOT_EMPTY")) return "Remove the folder's beneficiaries before deleting it. Their health history is preserved.";
  if (message.includes("PASSWORD_MANAGEMENT_FORBIDDEN")) return "Only an administrator can manage folder passwords.";
  if (message.includes("MEASUREMENT_OUTSIDE_MONTH")) return "The measurement date must fall inside this folder's month.";
  if (message.includes("FORBIDDEN")) return "Your account does not have permission for this action.";
  if (message.includes("FOLDER_NAME_EXISTS")) return "A folder with that name already exists in this month.";
  if (message.includes("BENEFICIARY_NUMBER_EXISTS")) return "That beneficiary registration number is already in use.";
  return message;
}

function unlockMessage(result: { error?: string; retryAfterSeconds?: number; remainingAttempts?: number }): string {
  if (result.error === "RATE_LIMITED") {
    const seconds = result.retryAfterSeconds ?? 900;
    return `Too many incorrect attempts. Try again in ${Math.ceil(seconds / 60)} minute(s).`;
  }
  if (result.error === "INCORRECT_PASSWORD") {
    return `Incorrect password.${result.remainingAttempts ? ` ${result.remainingAttempts} attempt(s) remaining.` : ""}`;
  }
  if (result.error === "PASSWORD_REQUIRED") return "Enter the folder password.";
  return "Could not unlock this folder.";
}

function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex min-h-48 items-center justify-center rounded-2xl border border-slate-200 bg-white">
      <p className="text-sm text-muted">{label}</p>
    </div>
  );
}

function EmptyState({ icon: Icon, title, description }: { icon: typeof Folder; title: string; description: string }) {
  return (
    <div className="flex min-h-52 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/60 p-6 text-center">
      <Icon className="mb-3 h-8 w-8 text-slate-300" />
      <p className="text-sm font-semibold text-slate-700">{title}</p>
      <p className="mt-1 max-w-sm text-xs text-muted">{description}</p>
    </div>
  );
}

function VitalCard({ label, value, unit, icon: Icon }: { label: string; value: string; unit: string; icon: typeof Activity }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex items-center gap-2 text-xs text-muted">
        <Icon className="h-3.5 w-3.5 text-brand-600" /> {label}
      </div>
      <p className="mt-1 text-lg font-semibold text-slate-900">{value}<span className="ml-1 text-xs font-medium text-muted">{unit}</span></p>
    </div>
  );
}

export default function Clients() {
  const [searchParams, setSearchParams] = useSearchParams();
  const currentYear = new Date().getFullYear();
  const [access, setAccess] = useState<RecordAccess | null>(null);
  const [months, setMonths] = useState<RecordMonth[]>([]);
  const [year, setYear] = useState(currentYear);
  const [selectedMonth, setSelectedMonth] = useState<RecordMonth | null>(null);
  const [folders, setFolders] = useState<RecordFolder[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<RecordFolder | null>(null);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [selectedBeneficiary, setSelectedBeneficiary] = useState<Beneficiary | null>(null);
  const [measurements, setMeasurements] = useState<HealthMeasurement[]>([]);
  const [visits, setVisits] = useState<ClinicalVisit[]>([]);
  const [localEntries, setLocalEntries] = useState<WwwVisitEntry[]>([]);
  const [query, setQuery] = useState("");
  const [booting, setBooting] = useState(true);
  const [stageLoading, setStageLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [monthOpen, setMonthOpen] = useState(false);
  const [monthDraft, setMonthDraft] = useState(1);
  const [folderFormOpen, setFolderFormOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<RecordFolder | null>(null);
  const [passwordFolder, setPasswordFolder] = useState<RecordFolder | null>(null);
  const [unlockFolder, setUnlockFolder] = useState<RecordFolder | null>(null);
  const [expiredUnlockFolder, setExpiredUnlockFolder] = useState<RecordFolder | null>(null);
  const [defaultUnlockMinutes, setDefaultUnlockMinutes] = useState(15);
  const [deleteFolder, setDeleteFolder] = useState<RecordFolder | null>(null);
  const [beneficiaryFormOpen, setBeneficiaryFormOpen] = useState(false);
  const [editingBeneficiary, setEditingBeneficiary] = useState<Beneficiary | null>(null);
  const [deleteBeneficiary, setDeleteBeneficiary] = useState<Beneficiary | null>(null);
  const [measurementFormOpen, setMeasurementFormOpen] = useState(false);
  const [visitFormOpen, setVisitFormOpen] = useState(false);
  const [importingVisits, setImportingVisits] = useState(false);
  const [editingMeasurement, setEditingMeasurement] = useState<HealthMeasurement | null>(null);
  const [accessOpen, setAccessOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [logs, setLogs] = useState<RecordAccessLog[]>([]);

  const readings = useMemo(() => buildClinicalReadings(measurements, visits), [measurements, visits]);
  const latestReading = readings[0];

  const years = useMemo(
    () => Array.from(new Set([currentYear - 1, currentYear, currentYear + 1, ...months.map((month) => month.year)])).sort((a, b) => b - a),
    [currentYear, months],
  );

  const urlMonthId = searchParams.get("monthId");
  const urlFolderId = searchParams.get("folderId");
  const urlMembershipId = searchParams.get("membershipId");
  const urlTab = searchParams.get("tab") === "measurements" ? "measurements" : "visits";
  const urlAppliedRef = useRef<string | null>(null);
  const applyingUrlRef = useRef(false);
  const folderReqRef = useRef(0);
  const urlKey = recordSelectionKey({
    monthId: urlMonthId,
    folderId: urlFolderId,
    membershipId: urlMembershipId,
  });

  // Keep the URL as the shareable source of truth for the current selection.
  useEffect(() => {
    if (applyingUrlRef.current) return;
    const next = buildRecordSelectionParams({
      monthId: selectedMonth?.id,
      folderId: selectedFolder?.id,
      membershipId: selectedBeneficiary?.membershipId,
      tab: selectedBeneficiary ? urlTab : null,
    });
    const nextText = next.toString();
    if (nextText === searchParams.toString()) return;
    // Preserve an initial shared link until the one-shot restore runs.
    if (!selectedMonth && urlMonthId && urlAppliedRef.current === null) return;
    // Mark this URL as already reflected in state so the restore effect skips it.
    urlAppliedRef.current = recordSelectionKey({
      monthId: next.get("monthId"),
      folderId: next.get("folderId"),
      membershipId: next.get("membershipId"),
    });
    setSearchParams(next, { replace: true });
  }, [selectedMonth, selectedFolder, selectedBeneficiary, urlTab, urlMonthId, searchParams, setSearchParams]);

  const applyUrlSelection = useCallback(async () => {
    if (!urlMonthId || !months.length) return;
    const month = months.find((row) => row.id === urlMonthId);
    if (!month) return;
    applyingUrlRef.current = true;
    setSelectedMonth(month);
    setSelectedFolder(null);
    setSelectedBeneficiary(null);
    setBeneficiaries([]);
    setMeasurements([]);
    setVisits([]);
    setStageLoading(true);
    try {
      const folderRows = await refreshFolders(month.id);
      if (!urlFolderId) return;
      const folder = folderRows.find((row) => row.id === urlFolderId);
      if (!folder || (folder.passwordProtected && !folder.unlocked)) return;
      setSelectedFolder(folder);
      const beneficiaryRows = await refreshBeneficiaries(folder.id);
      if (!urlMembershipId) return;
      const beneficiary = beneficiaryRows.find((row) => row.membershipId === urlMembershipId);
      if (!beneficiary) return;
      setSelectedBeneficiary(beneficiary);
      await Promise.all([
        refreshMeasurements(folder.id, beneficiary.membershipId),
        refreshVisits(folder.id, beneficiary.membershipId),
      ]);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      applyingUrlRef.current = false;
      setStageLoading(false);
    }
    // One-shot deep-link restore guarded by urlAppliedRef below; refresh
    // helpers are re-created per render but only re-run when the URL keys change.
  }, [urlMonthId, urlFolderId, urlMembershipId, months]);

  useEffect(() => {
    if (!urlMonthId || !months.length || urlAppliedRef.current === urlKey) return;
    urlAppliedRef.current = urlKey;
    void applyUrlSelection();
  }, [applyUrlSelection, months.length, urlKey, urlMonthId]);

  const refreshMonths = async () => {
    const rows = await listRecordMonths();
    setMonths(rows);
    setSelectedMonth((current) => current ? rows.find((month) => month.id === current.id) ?? current : current);
    return rows;
  };

  const refreshFolders = async (monthId: string) => {
    const seq = ++folderReqRef.current;
    const rows = await listRecordFolders(monthId);
    if (seq === folderReqRef.current) {
      setFolders(rows);
      setSelectedFolder((current) => current ? rows.find((folder) => folder.id === current.id) ?? current : current);
    }
    return rows;
  };

  const refreshBeneficiaries = async (folderId: string) => {
    const rows = await listRecordBeneficiaries(folderId);
    setBeneficiaries(rows);
    setSelectedBeneficiary((current) => current ? rows.find((beneficiary) => beneficiary.membershipId === current.membershipId) ?? current : current);
    return rows;
  };

  const refreshMeasurements = async (folderId: string, membershipId: string) => {
    const rows = await listHealthMeasurements(folderId, membershipId);
    setMeasurements(rows);
    return rows;
  };

  const refreshVisits = async (folderId: string, membershipId: string) => {
    const rows = await listRecordVisits(folderId, membershipId);
    setVisits(rows);
    return rows;
  };

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setAccess({ role: "viewer", canView: true, canManage: false, canManagePassword: false });
      setLocalEntries(ensureSeeded());
      setBooting(false);
      return;
    }
    let active = true;
    setBooting(true);
    setError("");
    getRecordAccess()
      .then(async (nextAccess) => {
        if (!active) return;
        setAccess(nextAccess);
        if (nextAccess.canView) {
          const rows = await listRecordMonths();
          if (active) setMonths(rows);
        }
      })
      .catch((err) => active && setError(messageOf(err)))
      .finally(() => active && setBooting(false));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured || !access?.canManage) return;
    let active = true;
    getRecordSecuritySettings()
      .then((settings) => { if (active) setDefaultUnlockMinutes(settings.defaultUnlockMinutes); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [access?.canManage]);

  const openMonth = async (month: RecordMonth) => {
    setError("");
    setNotice("");
    setSelectedMonth(month);
    setSelectedFolder(null);
    setSelectedBeneficiary(null);
    setBeneficiaries([]);
    setMeasurements([]);
    setStageLoading(true);
    try {
      await refreshFolders(month.id);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setStageLoading(false);
    }
  };

  const backToMonths = () => {
    setSelectedMonth(null);
    setSelectedFolder(null);
    setSelectedBeneficiary(null);
    setFolders([]);
    setBeneficiaries([]);
    setMeasurements([]);
    setError("");
    setNotice("");
  };

  const backToFolders = () => {
    setSelectedFolder(null);
    setSelectedBeneficiary(null);
    setBeneficiaries([]);
    setMeasurements([]);
    setError("");
    setNotice("");
  };

  const backToBeneficiaries = () => {
    setSelectedBeneficiary(null);
    setMeasurements([]);
    setError("");
    setNotice("");
  };

  const openFolder = async (folder: RecordFolder) => {
    setError("");
    setNotice("");
    setExpiredUnlockFolder(null);
    if (folder.passwordProtected && !folder.unlocked) {
      setUnlockFolder(folder);
      return;
    }
    setSelectedFolder(folder);
    setSelectedBeneficiary(null);
    setMeasurements([]);
    setQuery("");
    setStageLoading(true);
    try {
      await refreshBeneficiaries(folder.id);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setStageLoading(false);
    }
  };

  const submitUnlock = async (password: string) => {
    const target = expiredUnlockFolder ?? unlockFolder;
    if (!target || !selectedMonth) return;
    const result = await unlockRecordFolder(target.id, password);
    if (!result.ok) throw new Error(unlockMessage(result));
    const rows = await refreshFolders(selectedMonth.id);
    const updated = rows.find((folder) => folder.id === target.id);
    const wasExpired = expiredUnlockFolder?.id === target.id;
    if (wasExpired) {
      if (updated) setSelectedFolder(updated);
      setExpiredUnlockFolder(null);
      setUnlockFolder(null);
      setNotice(`${updated?.name ?? target.name} unlocked again until ${result.expiresAt ? formatDateTime(result.expiresAt) : "the session expires"}.`);
      return;
    }
    if (updated) await openFolder(updated);
    setNotice(`Folder unlocked until ${result.expiresAt ? formatDateTime(result.expiresAt) : "the session expires"}.`);
  };

  const folderEditing = Boolean(
    folderFormOpen || passwordFolder || beneficiaryFormOpen || measurementFormOpen || visitFormOpen
    || deleteFolder || deleteBeneficiary || importingVisits,
  );

  const handleFolderExpired = (folderId: string) => {
    const folder = selectedFolder?.id === folderId ? selectedFolder : folders.find((row) => row.id === folderId);
    if (!folder) return;
    const locked: RecordFolder = { ...folder, unlocked: false, unlockedUntil: null };
    setFolders((rows) => rows.map((row) => row.id === folderId ? { ...row, unlocked: false, unlockedUntil: null } : row));
    setSelectedFolder((current) => current && current.id === folderId ? { ...current, unlocked: false, unlockedUntil: null } : current);
    if (selectedFolder?.id === folderId && folderEditing) {
      setExpiredUnlockFolder(locked);
      setNotice(`Access window expired. ${folder.name} locked again while you were editing. Re-enter the folder password to continue.`);
    } else {
      setNotice(`Access window expired. ${folder.name} is locked again.`);
    }
    if (selectedMonth) {
      const seq = ++folderReqRef.current;
      listRecordFolders(selectedMonth.id)
        .then((rows) => {
          if (seq !== folderReqRef.current) return;
          setFolders(rows);
          setSelectedFolder((current) => current ? rows.find((row) => row.id === current.id) ?? current : current);
        })
        .catch(() => undefined);
    }
  };

  const closeFolder = async () => {
    if (!selectedFolder || !selectedMonth) return;
    setError("");
    try {
      await closeRecordFolder(selectedFolder.id);
      await refreshFolders(selectedMonth.id);
      setSelectedFolder(null);
      setSelectedBeneficiary(null);
      setBeneficiaries([]);
      setMeasurements([]);
      setNotice("Folder closed. It will require the password again.");
    } catch (err) {
      setError(messageOf(err));
    }
  };

  const submitFolder = async (input: { name: string; password?: string; sessionTimeoutMinutes?: number }) => {
    if (!selectedMonth) return;
    setError("");
    if (editingFolder) {
      await renameRecordFolder(editingFolder.id, input.name);
    } else {
      await createRecordFolder({
        monthId: selectedMonth.id,
        name: input.name,
        password: input.password,
        sessionTimeoutMinutes: input.sessionTimeoutMinutes,
      });
    }
    await refreshFolders(selectedMonth.id);
    setNotice(editingFolder ? "Folder renamed." : "Folder created.");
  };

  const submitFolderPassword = async (input: { password?: string; remove?: boolean; sessionTimeoutMinutes: number }) => {
    if (!passwordFolder || !selectedMonth) return;
    setError("");
    await setRecordFolderPassword({ folderId: passwordFolder.id, ...input });
    await refreshFolders(selectedMonth.id);
    setNotice(input.remove ? "Folder password removed." : "Folder password updated. Previous unlock sessions were closed.");
  };

  const confirmDeleteFolder = async () => {
    if (!deleteFolder || !selectedMonth) return;
    setError("");
    await deleteRecordFolder(deleteFolder.id, deleteFolder.name);
    await refreshFolders(selectedMonth.id);
    setNotice("Folder deleted.");
  };

  const openBeneficiary = async (beneficiary: Beneficiary) => {
    if (!selectedFolder) return;
    setError("");
    setSelectedBeneficiary(beneficiary);
    setVisits([]);
    setStageLoading(true);
    try {
      await Promise.all([
        refreshMeasurements(selectedFolder.id, beneficiary.membershipId),
        refreshVisits(selectedFolder.id, beneficiary.membershipId),
      ]);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setStageLoading(false);
    }
  };

  const submitBeneficiary = async (input: { fullName: string; registrationNumber: string }) => {
    if (!selectedFolder) return;
    setError("");
    if (editingBeneficiary) {
      await updateRecordBeneficiary({
        folderId: selectedFolder.id,
        membershipId: editingBeneficiary.membershipId,
        ...input,
      });
    } else {
      await addRecordBeneficiary({ folderId: selectedFolder.id, ...input });
    }
    await refreshBeneficiaries(selectedFolder.id);
    if (selectedMonth) await refreshFolders(selectedMonth.id);
    setNotice(editingBeneficiary ? "Beneficiary updated." : "Beneficiary added.");
  };

  const confirmDeleteBeneficiary = async () => {
    if (!deleteBeneficiary || !selectedFolder) return;
    setError("");
    await removeRecordBeneficiary(selectedFolder.id, deleteBeneficiary.membershipId);
    await refreshBeneficiaries(selectedFolder.id);
    if (selectedMonth) await refreshFolders(selectedMonth.id);
    if (selectedBeneficiary?.membershipId === deleteBeneficiary.membershipId) {
      setSelectedBeneficiary(null);
      setMeasurements([]);
    }
    setNotice("Beneficiary removed from this month.");
  };

  const submitMeasurement = async (input: HealthMeasurementInput) => {
    if (!selectedFolder || !selectedBeneficiary) return;
    setError("");
    if (editingMeasurement) {
      await updateHealthMeasurement({
        folderId: selectedFolder.id,
        measurementId: editingMeasurement.id,
        measurement: input,
      });
    } else {
      await addHealthMeasurement({
        folderId: selectedFolder.id,
        membershipId: selectedBeneficiary.membershipId,
        measurement: input,
      });
    }
    await refreshMeasurements(selectedFolder.id, selectedBeneficiary.membershipId);
    await refreshBeneficiaries(selectedFolder.id);
    setNotice(editingMeasurement ? "Measurement updated." : "Measurement added. Previous readings were preserved.");
  };

  const submitVisit = async (input: Omit<ClinicalVisitInput, "membershipId" | "source" | "sourceId" | "demographics" | "payload">) => {
    if (!selectedFolder || !selectedBeneficiary) return;
    setError("");
    await addRecordVisit({
      folderId: selectedFolder.id,
      visit: {
        ...input,
        membershipId: selectedBeneficiary.membershipId,
        demographics: {},
        source: "manual",
        sourceId: null,
        payload: {},
      },
    });
    await refreshVisits(selectedFolder.id, selectedBeneficiary.membershipId);
    setNotice("Visit added.");
  };

  const importWwwVisits = async () => {
    if (!selectedFolder || importingVisits) return;
    const entries = ensureSeeded();
    if (!entries.length) {
      setNotice("No WWW visits found in this browser to import.");
      return;
    }
    setError("");
    setImportingVisits(true);
    let imported = 0;
    let skipped = 0;
    try {
      for (const entry of entries) {
        try {
          if (!entry.consent) {
            skipped += 1;
            continue;
          }
          const membership = await addRecordBeneficiary({
            folderId: selectedFolder.id,
            fullName: entry.clientName,
            registrationNumber: entry.wwwNumber || undefined,
          });
          const demographics: Record<string, unknown> = {};
          if (entry.address) demographics.address = entry.address;
          if (entry.nextOfKin) demographics.nextOfKin = entry.nextOfKin;
          if (entry.nextOfKinPhone) demographics.nextOfKinPhone = entry.nextOfKinPhone;
          if (entry.motherName) demographics.motherName = entry.motherName;
          if (entry.motherPhone) demographics.motherPhone = entry.motherPhone;
          if (entry.fatherName) demographics.fatherName = entry.fatherName;
          if (entry.fatherPhone) demographics.fatherPhone = entry.fatherPhone;
          const result = await addRecordVisit({
            folderId: selectedFolder.id,
            visit: {
              membershipId: membership.membershipId,
              visitAt: entry.visitAt,
              facility: entry.facility || null,
              ageBand: entry.ageBand || null,
              status: entry.status || null,
              complaints: entry.complaints || null,
              allergies: entry.allergies || null,
              diagnosis: entry.diagnosis ?? null,
              vitals: entry.vitals,
              demographics,
              consent: entry.consent,
              source: "www_registry",
              sourceId: entry.id,
              payload: entry as unknown as Record<string, unknown>,
            },
          });
          if (result.inserted) imported += 1;
          else skipped += 1;
        } catch {
          skipped += 1;
        }
      }
      await refreshBeneficiaries(selectedFolder.id);
      if (selectedMonth) await refreshFolders(selectedMonth.id);
      if (selectedBeneficiary) {
        await refreshVisits(selectedFolder.id, selectedBeneficiary.membershipId);
      }
      setNotice(`WWW import complete: ${imported} visit${imported === 1 ? "" : "s"} imported, ${skipped} already present or skipped.`);
    } finally {
      setImportingVisits(false);
    }
  };

  const submitMonth = async () => {
    setError("");
    try {
      const month = await createRecordMonth(year, monthDraft);
      const rows = await refreshMonths();
      const saved = rows.find((row) => row.id === month.id) ?? { ...month, folderCount: 0 };
      setMonthOpen(false);
      await openMonth(saved);
    } catch (err) {
      setError(messageOf(err));
    }
  };

  const openLogs = async () => {
    setError("");
    setLogsOpen(true);
    try {
      setLogs(await listRecordAccessLogs());
    } catch (err) {
      setError(messageOf(err));
    }
  };

  if (booting) return <LoadingState label="Loading clients…" />;

  if (!access?.canView) {
    return (
      <div data-testid="clients-page">
        <PageHeader title="Clients" subtitle="Monthly group folders and individual health measurements." />
        {error && <ErrorNote message={error} testId="clients-error" />}
        <EmptyState
          icon={ShieldAlert}
          title="Access has not been granted"
          description="An administrator must grant you viewer or record-staff access to client records."
        />
      </div>
    );
  }

  const filteredBeneficiaries = beneficiaries.filter((beneficiary) => {
    const value = query.trim().toLowerCase();
    return !value || beneficiary.fullName.toLowerCase().includes(value) || (beneficiary.registrationNumber ?? "").toLowerCase().includes(value);
  });

  const unlockTarget = expiredUnlockFolder ?? unlockFolder;

  const breadcrumbs = [
    { label: "Clients" },
    ...(selectedMonth ? [{ label: monthLabel(selectedMonth.year, selectedMonth.month) }] : []),
    ...(selectedFolder ? [{ label: selectedFolder.name }] : []),
    ...(selectedBeneficiary ? [{ label: selectedBeneficiary.fullName }] : []),
  ];

  const title = selectedBeneficiary?.fullName ?? selectedFolder?.name ?? (selectedMonth ? monthLabel(selectedMonth.year, selectedMonth.month) : "Clients");
  const subtitle = selectedBeneficiary
    ? `${selectedBeneficiary.registrationNumber || "No registration number"} · ${selectedBeneficiary.folderName}`
    : selectedFolder
      ? `${selectedFolder.beneficiaryCount} client${selectedFolder.beneficiaryCount === 1 ? "" : "s"} · ${selectedMonth ? monthLabel(selectedMonth.year, selectedMonth.month) : ""}`
      : selectedMonth
        ? "Group folders for this month"
        : "Choose a year and month to open group folders.";

  if (!isSupabaseConfigured) {
    const localTree = new Map<string, Map<string, Map<string, WwwVisitEntry[]>>>();
    for (const entry of [...localEntries].sort((a, b) => b.visitAt.localeCompare(a.visitAt))) {
      const date = new Date(entry.visitAt);
      const monthKey = `${date.getFullYear()}-${date.getMonth()}`;
      const facility = entry.facility || "WWW Clients";
      const byFacility = localTree.get(monthKey) ?? new Map();
      const byClient = byFacility.get(facility) ?? new Map();
      const list = byClient.get(entry.wwwNumber) ?? [];
      list.push(entry);
      byClient.set(entry.wwwNumber, list);
      byFacility.set(facility, byClient);
      localTree.set(monthKey, byFacility);
    }
    const localVitalLine = (entry: WwwVisitEntry) => {
      const v = entry.vitals;
      const part = (value: number | null, suffix: string) => (value == null ? "—" : `${value}${suffix}`);
      return `${part(v.tempC, " °C")} · SpO₂ ${part(v.spo2Pct, " %")} · BP ${part(v.bpSys, "")}/${part(v.bpDia, "")} mmHg · Pulse ${part(v.pulseBpm, " bpm")} · Resp ${part(v.respRate, " cycles/min")} · Weight ${part(v.weightKg, " kg")} · Height ${part(v.heightCm, " cm")}`;
    };
    return (
      <div data-testid="clients-page">
        <PageHeader title="Clients" subtitle="Demo WWW visits stored in this browser, grouped by month, facility and client." />
        <p className="mb-5 rounded-xl bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-800 ring-1 ring-amber-200">
          Demo view is read-only. Configure Supabase and grant record-staff access, then open a folder to import these visits.
        </p>
        {localTree.size === 0 ? (
          <EmptyState icon={ClipboardList} title="No local WWW visits yet" description="Visits saved through Medical Review will appear here in demo mode." />
        ) : [...localTree.entries()].map(([monthKey, byFacility]) => {
          const [yearText, monthText] = monthKey.split("-");
          return (
            <section key={monthKey} className="mb-8">
              <h2 className="mb-3 text-lg font-semibold text-slate-900">{monthLabel(Number(yearText), Number(monthText) + 1)}</h2>
              {[...byFacility.entries()].map(([facility, byClient]) => (
                <div key={facility} className="mb-5">
                  <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700"><FolderOpen className="h-4 w-4 text-brand-600" /> {facility}</h3>
                  <div className="grid gap-3 lg:grid-cols-2">
                    {[...byClient.entries()].map(([wwwNumber, entriesForClient]) => (
                      <Card key={wwwNumber} className="p-4">
                        <p className="font-semibold text-slate-900">WWW {wwwNumber}: {entriesForClient[0].clientName}</p>
                        <div className="mt-3 space-y-3">
                          {entriesForClient.map((entry) => (
                            <div key={entry.id} className="rounded-xl border border-slate-200 p-3 text-xs text-slate-600">
                              <p className="font-semibold text-slate-800">{formatDateTime(entry.visitAt)}{entry.diagnosis ? ` · ${entry.diagnosis}` : ""}</p>
                              {entry.complaints && <p className="mt-1">{entry.complaints}</p>}
                              <p className="mt-1">{localVitalLine(entry)}</p>
                              {entry.consent && <p className="mt-1">Consent: {entry.consent.caregiverName} ({entry.consent.relationship}) · {entry.consent.method} · taken by {entry.consent.takenBy}</p>}
                            </div>
                          ))}
                        </div>
                      </Card>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          );
        })}
      </div>
    );
  }

  return (
    <div data-testid="clients-page">
      <PageHeader
        title={title}
        subtitle={subtitle}
        breadcrumbs={breadcrumbs}
        actions={
          <>
            {selectedMonth && !selectedFolder && (
              <button onClick={backToMonths} data-testid="record-back-months" className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">All months</button>
            )}
            {selectedFolder && !selectedBeneficiary && (
              <button onClick={backToFolders} data-testid="record-back-folders" className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Folders</button>
            )}
            {selectedBeneficiary && (
              <button onClick={backToBeneficiaries} data-testid="record-back-beneficiaries" className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Beneficiaries</button>
            )}
            {access.canManagePassword && !selectedMonth && (
              <button onClick={() => setAccessOpen(true)} data-testid="record-manage-access" className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                <Users className="mr-2 inline h-4 w-4" /> Manage access
              </button>
            )}
            {access.canManagePassword && !selectedMonth && (
              <button onClick={openLogs} data-testid="record-access-log" className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                <Clock className="mr-2 inline h-4 w-4" /> Access log
              </button>
            )}
            {!selectedMonth && access.canManage && (
              <button onClick={() => { setMonthDraft(new Date().getMonth() + 1); setMonthOpen(true); }} data-testid="record-add-month" className="min-h-11 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
                <Plus className="mr-2 inline h-4 w-4" /> Add month
              </button>
            )}
            {selectedMonth && !selectedFolder && access.canManage && (
              <button onClick={() => { setEditingFolder(null); setFolderFormOpen(true); }} data-testid="record-add-folder" className="min-h-11 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
                <Plus className="mr-2 inline h-4 w-4" /> New folder
              </button>
            )}
            {selectedFolder && !selectedBeneficiary && access.canManage && (
              <>
                <button onClick={importWwwVisits} disabled={importingVisits} data-testid="record-import-visits" className="min-h-11 rounded-xl border border-brand-200 bg-brand-50 px-4 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-100 disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-disabled-ink">
                  <Download className="mr-2 inline h-4 w-4" /> {importingVisits ? "Importing…" : "Import WWW visits"}
                </button>
                <button onClick={() => { setEditingBeneficiary(null); setBeneficiaryFormOpen(true); }} data-testid="record-add-beneficiary" className="min-h-11 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
                  <UserPlus className="mr-2 inline h-4 w-4" /> Add client
                </button>
              </>
            )}
            {selectedFolder?.passwordProtected && selectedFolder.unlocked && !selectedBeneficiary && (
              <button onClick={closeFolder} data-testid="record-close-folder" className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                <LockKeyhole className="mr-2 inline h-4 w-4" /> Close folder
              </button>
            )}
            {selectedBeneficiary && access.canManage && (
              <>
                <button onClick={() => setVisitFormOpen(true)} data-testid="record-add-visit" className="min-h-11 rounded-xl border border-brand-200 bg-brand-50 px-4 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-100">
                  <ClipboardList className="mr-2 inline h-4 w-4" /> Add visit
                </button>
                <button onClick={() => { setEditingMeasurement(null); setMeasurementFormOpen(true); }} data-testid="record-add-measurement" className="min-h-11 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
                  <Plus className="mr-2 inline h-4 w-4" /> Add measurement
                </button>
              </>
            )}
          </>
        }
      />

      {error && <ErrorNote message={error} testId="clients-error" />}
      {notice && (
        <p role="status" data-testid="clients-notice" className="mb-4 rounded-xl bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800 ring-1 ring-emerald-200">
          {notice}
        </p>
      )}

      {isSupabaseConfigured && months.length > 0 && (
        <Card className="mb-5 p-4" testId="clients-tree">
          <p className="mb-3 text-xs font-semibold text-muted">Folder tree</p>
          <div className="space-y-4">
            {[...months].sort((a, b) => b.year - a.year || b.month - a.month).map((month) => {
              const monthActive = selectedMonth?.id === month.id;
              const monthFolders = monthActive ? folders : [];
              return (
                <div key={month.id}>
                  <button
                    onClick={() => void openMonth(month)}
                    data-testid={`clients-tree-month-${month.id}`}
                    aria-expanded={monthActive}
                    className={cn(
                      "flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold transition-colors",
                      monthActive ? "bg-brand-50 text-brand-700" : "text-slate-700 hover:bg-slate-50",
                    )}
                  >
                    <CalendarDays className="h-4 w-4 shrink-0" />
                    <span className="flex-1">{monthLabel(month.year, month.month)}</span>
                    <span className="text-xs font-normal text-muted">{month.folderCount} folder{month.folderCount === 1 ? "" : "s"}</span>
                  </button>
                  {monthActive && (
                    <div className="ml-4 mt-1 space-y-1 border-l border-slate-200 pl-3">
                      {stageLoading && folders.length === 0 ? (
                        <p className="px-2 py-2 text-xs text-muted">Loading folders…</p>
                      ) : monthFolders.length === 0 ? (
                        <p className="px-2 py-2 text-xs text-muted">No folders this month</p>
                      ) : monthFolders.map((folder) => {
                        const folderActive = selectedFolder?.id === folder.id;
                        const locked = folder.passwordProtected && !folder.unlocked;
                        return (
                          <div key={folder.id}>
                            <button
                              onClick={() => void openFolder(folder)}
                              data-testid={`clients-tree-folder-${folder.id}`}
                              aria-expanded={folderActive}
                              className={cn(
                                "flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium transition-colors",
                                folderActive ? "bg-brand-50 text-brand-700" : "text-slate-700 hover:bg-slate-50",
                              )}
                            >
                              {locked ? <FolderLock className="h-4 w-4 shrink-0 text-amber-600" /> : <FolderOpen className="h-4 w-4 shrink-0 text-brand-600" />}
                              <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                              <span className="shrink-0 text-xs font-normal text-muted">{locked ? "Locked" : `${folder.beneficiaryCount}`}</span>
                            </button>
                            {folderActive && (
                              <div className="ml-4 mt-1 space-y-1 border-l border-slate-200 pl-3">
                                {stageLoading && beneficiaries.length === 0 ? (
                                  <p className="px-2 py-2 text-xs text-muted">Loading clients…</p>
                                ) : beneficiaries.length === 0 ? (
                                  <p className="px-2 py-2 text-xs text-muted">No clients yet</p>
                                ) : filteredBeneficiaries.map((beneficiary) => {
                                  const personActive = selectedBeneficiary?.membershipId === beneficiary.membershipId;
                                  return (
                                    <button
                                      key={beneficiary.membershipId}
                                      onClick={() => void openBeneficiary(beneficiary)}
                                      data-testid={`clients-tree-client-${beneficiary.membershipId}`}
                                      className={cn(
                                        "flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors",
                                        personActive ? "bg-brand-600 font-semibold text-white" : "text-slate-700 hover:bg-slate-50",
                                      )}
                                    >
                                      <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold", personActive ? "bg-white/20 text-white" : "bg-brand-50 text-brand-700")}>{initials(beneficiary.fullName)}</span>
                                      <span className="min-w-0 flex-1 truncate">{beneficiary.fullName}</span>
                                      <span className={cn("shrink-0 text-[11px]", personActive ? "text-white/80" : "text-muted")}>{beneficiary.measurementCount} readings</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {!selectedMonth && (
        <>
          <Card className="mb-5 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-slate-800">Record year</p>
                <p className="text-xs text-muted">Previous months remain available.</p>
              </div>
              <select value={year} onChange={(event) => setYear(Number(event.target.value))} data-testid="record-year" className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-semibold sm:w-48">
                {years.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
          </Card>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {MONTHS.map((name, index) => {
              const month = months.find((row) => row.year === year && row.month === index + 1);
              return (
                <button
                  key={name}
                  onClick={() => month ? openMonth(month) : access.canManage && (setMonthDraft(index + 1), setMonthOpen(true))}
                  disabled={!month && !access.canManage}
                  data-testid={`record-month-${year}-${index + 1}`}
                  className={cn(
                    "min-h-32 rounded-2xl border p-4 text-left transition-colors",
                    month ? "border-brand-200 bg-white hover:border-brand-400 hover:bg-brand-50/40" : "border-dashed border-slate-300 bg-white/50 hover:bg-white",
                    !month && !access.canManage && "cursor-not-allowed opacity-50",
                  )}
                >
                  <CalendarDays className={cn("mb-3 h-6 w-6", month ? "text-brand-600" : "text-slate-300")} />
                  <p className="text-sm font-semibold text-slate-800">{name}</p>
                  <p className="mt-1 text-xs text-muted">{month ? `${month.folderCount} folder${month.folderCount === 1 ? "" : "s"}` : access.canManage ? "Create month" : "No records"}</p>
                </button>
              );
            })}
          </div>
        </>
      )}

      {selectedMonth && !selectedFolder && (
        stageLoading ? <LoadingState label="Loading folders…" /> : folders.length === 0 ? (
          <EmptyState icon={Folder} title="No folders yet" description={access.canManage ? "Create a group folder for this month." : "This month does not have any folders yet."} />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {folders.map((folder) => {
              const LockedIcon = folder.passwordProtected && !folder.unlocked ? FolderLock : FolderOpen;
              return (
                <Card key={folder.id} className="p-5" testId={`record-folder-${folder.id}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className={cn("flex h-11 w-11 items-center justify-center rounded-xl", folder.passwordProtected && !folder.unlocked ? "bg-amber-50 text-amber-700" : "bg-brand-50 text-brand-700")}>
                        <LockedIcon className="h-6 w-6" />
                      </span>
                      <div>
                        <p className="font-semibold text-slate-900">{folder.name}</p>
                        <p className="text-xs text-muted">{folder.beneficiaryCount} beneficiary{folder.beneficiaryCount === 1 ? "" : "s"}</p>
                      </div>
                    </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {folder.passwordProtected && <Badge tone={folder.unlocked ? "green" : "amber"}>{folder.unlocked ? "Unlocked" : "Locked"}</Badge>}
                    {folder.passwordProtected && folder.unlocked && folder.unlockedUntil && (
                      <UnlockCountdown
                        expiresAt={folder.unlockedUntil}
                        onExpire={() => handleFolderExpired(folder.id)}
                        testId={`record-folder-countdown-${folder.id}`}
                      />
                    )}
                  </div>
                </div>
                  <div className="mt-5 flex flex-wrap items-center gap-2">
                    <button onClick={() => openFolder(folder)} data-testid={`record-open-folder-${folder.id}`} className="min-h-11 flex-1 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
                      {folder.passwordProtected && !folder.unlocked ? <LockKeyhole className="mr-2 inline h-4 w-4" /> : <FolderOpen className="mr-2 inline h-4 w-4" />}
                      {folder.passwordProtected && !folder.unlocked ? "Unlock" : "Open"}
                    </button>
                    {folder.canManage && (
                      <>
                        <button onClick={() => { setEditingFolder(folder); setFolderFormOpen(true); }} aria-label={`Rename ${folder.name}`} data-testid={`record-rename-folder-${folder.id}`} className="tappable rounded-xl border border-slate-200 p-3 text-muted hover:bg-slate-50">
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button onClick={() => { setDeleteFolder(folder); }} aria-label={`Delete ${folder.name}`} data-testid={`record-delete-folder-${folder.id}`} className="tappable rounded-xl border border-rose-200 p-3 text-rose-600 hover:bg-rose-50">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                    {folder.canManagePassword && (
                      <button onClick={() => setPasswordFolder(folder)} aria-label={`Set password for ${folder.name}`} data-testid={`record-password-folder-${folder.id}`} className="tappable rounded-xl border border-slate-200 p-3 text-muted hover:bg-slate-50">
                        <KeyRound className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )
      )}

      {selectedFolder && selectedFolder.passwordProtected && selectedFolder.unlocked && (
        <div
          className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3"
          data-testid="record-folder-unlock-banner"
        >
          <p className="flex items-center gap-2 text-sm font-medium text-amber-900">
            <LockKeyhole className="h-4 w-4 shrink-0" />
            <span>
              Temporarily unlocked for your account
              {selectedFolder.unlockedUntil ? ". The folder re-locks automatically when the window ends." : "."}
            </span>
          </p>
          <UnlockCountdown
            expiresAt={selectedFolder.unlockedUntil}
            onExpire={() => handleFolderExpired(selectedFolder.id)}
            testId="record-folder-unlock-countdown"
          />
        </div>
      )}

      {selectedFolder && !selectedBeneficiary && (
        <>
          <Card className="mb-4 p-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search clients by name or registration number…" data-testid="record-beneficiary-search" className={cn(inputCls, "pl-10")} />
            </div>
          </Card>
          {stageLoading ? <LoadingState label="Loading clients…" /> : filteredBeneficiaries.length === 0 ? (
            <EmptyState icon={Users} title={beneficiaries.length ? "No clients match your search" : "No clients yet"} description={beneficiaries.length ? "Try a different name or registration number." : access.canManage ? "Add the first client to this folder." : "Clients will appear here when health staff add them."} />
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {filteredBeneficiaries.map((beneficiary) => (
                <Card key={beneficiary.membershipId} className="flex items-center gap-3 p-4">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700">{initials(beneficiary.fullName)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-900">{beneficiary.fullName}</p>
                    <p className="truncate text-xs text-muted">{beneficiary.registrationNumber || "No registration number"} · {beneficiary.folderName}</p>
                    <p className="mt-1 text-[11px] text-muted">{beneficiary.measurementCount} reading{beneficiary.measurementCount === 1 ? "" : "s"}{beneficiary.lastMeasurementAt ? ` · last ${formatDateTime(beneficiary.lastMeasurementAt)}` : ""}</p>
                  </div>
                  <button onClick={() => openBeneficiary(beneficiary)} data-testid={`record-view-beneficiary-${beneficiary.membershipId}`} className="min-h-11 rounded-xl bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-700 hover:bg-brand-100">
                    View record <ChevronRight className="ml-1 inline h-3.5 w-3.5" />
                  </button>
                  {access.canManage && (
                    <div className="flex gap-1">
                      <button onClick={() => { setEditingBeneficiary(beneficiary); setBeneficiaryFormOpen(true); }} aria-label={`Edit ${beneficiary.fullName}`} className="tappable rounded-lg p-2 text-muted hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => setDeleteBeneficiary(beneficiary)} aria-label={`Remove ${beneficiary.fullName}`} className="tappable rounded-lg p-2 text-rose-500 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      {selectedBeneficiary && selectedFolder && (
        <>
          {latestReading && (
            <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <VitalCard label="Temperature" value={latestReading.temperatureC?.toString() ?? "—"} unit="°C" icon={Activity} />
              <VitalCard label="Weight" value={latestReading.weightKg?.toString() ?? "—"} unit="kg" icon={Weight} />
              <VitalCard label="Blood pressure" value={latestReading.bpSystolic != null && latestReading.bpDiastolic != null ? `${latestReading.bpSystolic}/${latestReading.bpDiastolic}` : "—"} unit="mmHg" icon={HeartPulse} />
              <VitalCard label="SpO₂" value={latestReading.spo2?.toString() ?? "—"} unit="%" icon={Droplets} />
              <VitalCard label="Heart rate" value={latestReading.heartRate?.toString() ?? "—"} unit="bpm" icon={Gauge} />
              <VitalCard label="Last reading" value={formatDateTime(latestReading.readingAt).split(",")[0]} unit="" icon={Clock} />
            </div>
          )}
          <Card className="mb-5">
            <CardHeader title="Clinical visits" subtitle="Visits recorded or imported into this folder for this client." icon={<ClipboardList className="h-[18px] w-[18px]" />} action={<Badge tone="brand">{visits.length} visits</Badge>} />
            <div className="p-5">
              {stageLoading ? <LoadingState label="Loading visits…" /> : visits.length === 0 ? (
                <EmptyState icon={ClipboardList} title="No clinical visits yet" description={access.canManage ? "Add a visit, or import WWW visits from this browser into the folder." : "Health staff have not recorded any visits for this client yet."} />
              ) : (
                <div className="space-y-3">
                  {visits.map((visit) => (
                    <div key={visit.id} className="rounded-xl border border-slate-200 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-slate-800">{formatDateTime(visit.visitAt)}</p>
                          <p className="text-xs text-muted">{visit.facility || "No facility recorded"}, {visit.source.replace(/_/g, " ")}{visit.recordedByName ? `, recorded by ${visit.recordedByName}` : ""}</p>
                        </div>
                        <Badge tone="slate">{visit.sourceId ? `WWW ${String(visit.payload.wwwNumber ?? visit.sourceId)}` : "Manual"}</Badge>
                      </div>
                      {visit.diagnosis && <p className="mt-2 text-sm font-medium text-slate-800">{visit.diagnosis}</p>}
                      {visit.complaints && <p className="mt-1 text-sm text-slate-600">{visit.complaints}</p>}
                      {visit.allergies && <p className="mt-1 text-xs text-muted">Allergies (subjective): {visit.allergies}</p>}
                      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                        <span>Temp {visit.vitals.tempC ?? "—"} °C</span>
                        <span>SpO₂ {visit.vitals.spo2Pct ?? "—"} %</span>
                        <span>BP {visit.vitals.bpSys ?? "—"}/{visit.vitals.bpDia ?? "—"} mmHg</span>
                        <span>Pulse {visit.vitals.pulseBpm ?? "—"} bpm</span>
                        <span>Resp {visit.vitals.respRate ?? "—"} cycles/min</span>
                        <span>Weight {visit.vitals.weightKg ?? "—"} kg</span>
                        <span>Height {visit.vitals.heightCm ?? "—"} cm</span>
                      </p>
                      {visit.consent && <p className="mt-1 text-xs text-muted">Consent: {visit.consent.caregiverName} ({visit.consent.relationship}), {visit.consent.method}, taken by {visit.consent.takenBy}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
          <Card>
            <CardHeader title="Reading history" subtitle="Newest first. Includes health measurements and vitals recorded during clinical visits." icon={<Activity className="h-[18px] w-[18px]" />} action={<Badge tone="brand">{readings.length} readings</Badge>} />
            <div className="p-5">
              {stageLoading ? <LoadingState label="Loading readings…" /> : readings.length === 0 ? (
                <EmptyState icon={Activity} title="No readings yet" description={access.canManage ? "Add the first health reading for this beneficiary, or record vitals during a clinical visit." : "Health staff have not recorded any readings yet."} />
              ) : (
                <div className="space-y-3">
                  {readings.map((reading) => {
                    const measurement = reading.measurement;
                    return (
                      <div key={reading.id} className="rounded-xl border border-slate-200 p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-slate-800">{formatDateTime(reading.readingAt)}</p>
                            <p className="text-xs text-muted">
                              {reading.source === "measurement" ? "Health measurement" : "Clinical visit vitals"}
                              {reading.recordedByName ? ` · recorded by ${reading.recordedByName}` : ""}
                            </p>
                          </div>
                          {access.canManage && measurement && (
                            <button onClick={() => { setEditingMeasurement(measurement); setMeasurementFormOpen(true); }} data-testid={`record-edit-measurement-${measurement.id}`} className="tappable rounded-lg p-2 text-muted hover:bg-slate-100" aria-label="Edit measurement">
                              <Pencil className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                          <VitalCard label="Temp" value={reading.temperatureC?.toString() ?? "—"} unit="°C" icon={Activity} />
                          <VitalCard label="Weight" value={reading.weightKg?.toString() ?? "—"} unit="kg" icon={Weight} />
                          <VitalCard label="BP" value={reading.bpSystolic != null && reading.bpDiastolic != null ? `${reading.bpSystolic}/${reading.bpDiastolic}` : "—"} unit="mmHg" icon={HeartPulse} />
                          <VitalCard label="SpO₂" value={reading.spo2?.toString() ?? "—"} unit="%" icon={Droplets} />
                          <VitalCard label="Pulse" value={reading.heartRate?.toString() ?? "—"} unit="bpm" icon={Gauge} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Card>
        </>
      )}

      <Modal open={monthOpen} onClose={() => setMonthOpen(false)} title="Create monthly record">
        <div className="space-y-4 p-5">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Year</span>
            <input type="number" value={year} onChange={(event) => setYear(Number(event.target.value))} min={2000} max={2100} className={inputCls} />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Month</span>
            <select value={monthDraft} onChange={(event) => setMonthDraft(Number(event.target.value))} className={inputCls}>
              {MONTHS.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
            </select>
          </label>
          <button onClick={submitMonth} data-testid="record-month-save" className="min-h-11 w-full rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700">Create month</button>
        </div>
      </Modal>

      <FolderFormModal
        open={folderFormOpen}
        suspended={expiredUnlockFolder !== null}
        onClose={() => setFolderFormOpen(false)}
        initialName={editingFolder?.name ?? ""}
        canSetPassword={access.canManagePassword && !editingFolder}
        defaultTimeoutMinutes={defaultUnlockMinutes}
        onSubmit={submitFolder}
      />
      <FolderPasswordModal
        open={passwordFolder !== null}
        suspended={expiredUnlockFolder !== null}
        onClose={() => setPasswordFolder(null)}
        folderName={passwordFolder?.name ?? ""}
        passwordProtected={passwordFolder?.passwordProtected ?? false}
        sessionTimeoutMinutes={passwordFolder?.sessionTimeoutMinutes ?? defaultUnlockMinutes}
        onSubmit={submitFolderPassword}
      />
      <UnlockFolderModal
        open={unlockTarget !== null}
        onClose={() => { setUnlockFolder(null); setExpiredUnlockFolder(null); }}
        folderName={unlockTarget?.name ?? ""}
        expired={expiredUnlockFolder !== null}
        onSubmit={submitUnlock}
      />
      <BeneficiaryFormModal
        open={beneficiaryFormOpen}
        suspended={expiredUnlockFolder !== null}
        onClose={() => setBeneficiaryFormOpen(false)}
        beneficiary={editingBeneficiary ?? undefined}
        onSubmit={submitBeneficiary}
      />
      <MeasurementFormModal
        open={measurementFormOpen}
        suspended={expiredUnlockFolder !== null}
        onClose={() => setMeasurementFormOpen(false)}
        measurement={editingMeasurement ?? undefined}
        onSubmit={submitMeasurement}
      />
      <VisitFormModal
        open={visitFormOpen}
        suspended={expiredUnlockFolder !== null}
        onClose={() => setVisitFormOpen(false)}
        onSubmit={submitVisit}
      />
      <ConfirmDeleteModal
        open={deleteFolder !== null}
        suspended={expiredUnlockFolder !== null}
        onClose={() => setDeleteFolder(null)}
        title="Delete folder"
        description="Only empty folders can be deleted. Remove clients first to preserve their health history."
        confirmText={deleteFolder?.name ?? ""}
        onConfirm={confirmDeleteFolder}
      />
      <ConfirmDeleteModal
        open={deleteBeneficiary !== null}
        suspended={expiredUnlockFolder !== null}
        onClose={() => setDeleteBeneficiary(null)}
        title="Remove client"
        description="This removes the client and their measurements from this month. Clients in other months are not affected."
        confirmText={deleteBeneficiary?.fullName ?? ""}
        onConfirm={confirmDeleteBeneficiary}
      />
      <AccessManagerModal open={accessOpen} onClose={() => setAccessOpen(false)} />
      <Modal open={logsOpen} onClose={() => setLogsOpen(false)} title="Clients access log" description="Password, access, folder and record events for this organisation." size="xl">
        <div className="space-y-2 p-5">
          {logs.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted">No access events recorded.</p>
          ) : logs.map((log) => (
            <div key={log.id} className="rounded-xl border border-slate-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-800">{log.action.replace(/_/g, " ")}</p>
                <span className="text-xs text-muted">{formatDateTime(log.createdAt)}</span>
              </div>
              <p className="mt-1 text-xs text-muted">{log.userName || "System"}{log.folderName ? ` · ${log.folderName}` : ""}</p>
              {log.action === "unlock_success" && typeof log.detail?.duration_minutes === "number" && (
                <p className="mt-1 text-xs text-muted">
                  Unlocked for {String(log.detail.duration_minutes)} minute{log.detail.duration_minutes === 1 ? "" : "s"}
                  {typeof log.detail.expires_at === "string" ? ` · expires ${formatDateTime(log.detail.expires_at)}` : ""}
                </p>
              )}
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
