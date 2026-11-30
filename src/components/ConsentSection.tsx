import type { ClinicalConsent } from "../types";
import { consentSummary } from "../utils/consent";
import { cn } from "../utils/cn";
import { Camera, FileCheck2, MessageSquare, Phone, ShieldCheck } from "lucide-react";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-brand-300 focus:bg-white focus:ring-2 focus:ring-brand-100";

function ConsentCheck({
  checked,
  onChange,
  title,
  children,
  testId,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  children: React.ReactNode;
  testId: string;
}) {
  return (
    <label className={cn(
      "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors",
      checked ? "border-brand-300 bg-brand-50/60" : "border-slate-200 bg-slate-50 hover:bg-white"
    )}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        data-testid={testId}
        className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600"
      />
      <span>
        <span className="block text-sm font-semibold text-slate-800">{title}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-slate-600">{children}</span>
      </span>
    </label>
  );
}

export function ConsentSection({
  value,
  onChange,
}: {
  value: ClinicalConsent;
  onChange: (next: ClinicalConsent) => void;
}) {
  const set = <K extends keyof ClinicalConsent>(key: K, next: ClinicalConsent[K]) =>
    onChange({ ...value, [key]: next });

  return (
    <fieldset className="rounded-2xl border border-slate-200 p-4" data-testid="consent-section">
      <legend className="px-1 text-sm font-semibold text-slate-800">Parent, guardian or patient consent</legend>

      <details className="mb-4 rounded-xl border border-brand-100 bg-brand-50/50">
        <summary className="min-h-11 cursor-pointer px-3 py-2.5 text-sm font-semibold text-brand-800">
          Read this to the person giving consent first
        </summary>
        <div className="space-y-2 px-3 pb-3 text-xs leading-relaxed text-slate-600">
          <p>
            Today the care team will check the client&apos;s health. This may include measurements,
            vital signs, questions, examination, first-line care and referral if needed.
          </p>
          <p>
            We record this information in this workspace for care, referral follow-up and anonymised
            counts. In demo/testing it stays in this browser; in a configured deployment access follows
            workspace roles. You can ask to see or remove the record where applicable.
          </p>
          <p>Photo, contact and update permissions are optional and do not affect care.</p>
        </div>
      </details>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">Consent given by *</span>
          <input
            value={value.caregiverName}
            onChange={(event) => set("caregiverName", event.target.value)}
            data-testid="consent-given-by"
            className={inputCls}
            placeholder="Full name"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">Relationship *</span>
          <select
            value={value.relationship}
            onChange={(event) => set("relationship", event.target.value)}
            data-testid="consent-relationship"
            className={inputCls}
          >
            <option value="">Select…</option>
            <option value="Self">Self</option>
            <option value="Mother">Mother</option>
            <option value="Father">Father</option>
            <option value="Grandparent">Grandparent</option>
            <option value="Aunt or uncle">Aunt or uncle</option>
            <option value="Older sibling">Older sibling</option>
            <option value="Guardian">Guardian</option>
            <option value="Other">Other</option>
          </select>
        </label>
      </div>

      <div className="mt-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-rose-700">Required to take part</p>
        <div className="grid gap-2">
          <ConsentCheck
            checked={value.clinicalCare}
            onChange={(next) => set("clinicalCare", next)}
            title="Clinical care"
            testId="consent-clinical-care"
          >
            I agree to the health assessment and care explained above, including examination,
            first-line care and referral if needed.
          </ConsentCheck>
          <ConsentCheck
            checked={value.dataUse}
            onChange={(next) => set("dataUse", next)}
            title="Collection and use of data"
            testId="consent-data-use"
          >
            I agree that the client&apos;s and my details and health information are collected for
            care, referral follow-up and anonymised reporting, in line with applicable data-protection rules.
          </ConsentCheck>
          <ConsentCheck
            checked={value.electronicRecords}
            onChange={(next) => set("electronicRecords", next)}
            title="Use of electronic records"
            testId="consent-electronic-records"
          >
            I agree that this information is recorded on electronic devices in this workspace.
            If declined, use the paper form.
          </ConsentCheck>
          <ConsentCheck
            checked={value.childAssent}
            onChange={(next) => set("childAssent", next)}
            title="Child assent / not applicable"
            testId="consent-child-assent"
          >
            The child agreed after explanation, or assent is not applicable because the child is under 7.
          </ConsentCheck>
        </div>
      </div>

      <div className="mt-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Optional, does not affect care</p>
        <div className="grid gap-2">
          <ConsentCheck
            checked={value.followUpContact}
            onChange={(next) => set("followUpContact", next)}
            title="Follow-up contact"
            testId="consent-follow-up"
          >
            The care team may call or message about results or referral.
          </ConsentCheck>
          <ConsentCheck
            checked={value.photosVideos}
            onChange={(next) => set("photosVideos", next)}
            title="Photos and videos"
            testId="consent-photos"
          >
            Photos or videos may be used in reports, social media and sponsor materials without health details.
          </ConsentCheck>
          <ConsentCheck
            checked={value.communications}
            onChange={(next) => set("communications", next)}
            title="Health updates and news"
            testId="consent-communications"
          >
            Send health tips, event news and updates by SMS, WhatsApp or phone. The person can opt out later.
          </ConsentCheck>
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">How consent was given *</span>
          <select
            value={value.method}
            onChange={(event) => set("method", event.target.value as ClinicalConsent["method"])}
            data-testid="consent-method"
            className={inputCls}
          >
            <option value="">Select…</option>
            <option value="verbal_witnessed">Verbal, witnessed</option>
            <option value="signed_paper">Signed paper form</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">Consent taken by *</span>
          <input
            value={value.takenBy}
            onChange={(event) => set("takenBy", event.target.value)}
            data-testid="consent-taken-by"
            className={inputCls}
            placeholder="Staff name"
          />
        </label>
      </div>
    </fieldset>
  );
}

export function ConsentSummaryView({ consent }: { consent?: ClinicalConsent }) {
  if (!consent) return null;
  const optional = [
    consent.followUpContact ? { label: "Follow-up", icon: Phone } : null,
    consent.photosVideos ? { label: "Photos/videos", icon: Camera } : null,
    consent.communications ? { label: "Updates", icon: MessageSquare } : null,
  ].filter((item): item is NonNullable<typeof item> => item !== null);

  return (
    <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3" data-testid="consent-summary">
      <div className="flex items-start gap-2.5">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
        <div>
          <p className="text-xs font-semibold text-emerald-900">Consent recorded</p>
          <p className="mt-0.5 text-xs leading-relaxed text-emerald-800">{consentSummary(consent)}</p>
          {optional.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {optional.map(({ label, icon: Icon }) => (
                <span key={label} className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-1 text-[11px] font-medium text-emerald-800 ring-1 ring-emerald-200">
                  <Icon className="h-3 w-3" /> {label}
                </span>
              ))}
            </div>
          )}
          {consent.recordedAt && (
            <p className="mt-1.5 flex items-center gap-1 text-[11px] text-emerald-700">
              <FileCheck2 className="h-3 w-3" /> {new Date(consent.recordedAt).toLocaleString()}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
