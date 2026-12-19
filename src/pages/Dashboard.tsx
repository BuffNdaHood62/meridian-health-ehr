import { PageHeader } from "../components/ui/PageHeader";
import { WwwLogo } from "../components/ui/WwwLogo";
import { IntakeWizard } from "../components/intake/IntakeWizard";
import { useAuth } from "../auth";

// RFD §3.2 — one intake wizard now owns Demographics + Medical Review. The old
// two autosaving cards wrote to separate stores keyed by name; the wizard keeps
// a stable beneficiary identity, autosaves demographics, gates consent, and
// commits one encounter.
export default function Dashboard() {
  const { currentUser } = useAuth();
  const fullName = currentUser?.name ?? "";
  const parts = fullName.trim().split(/\s+/);
  const firstName = parts.find((w) => !/^(dr|nurse|prof|mr|mrs|ms)\.?$/i.test(w)) || parts[0] || "Doctor";

  const hour = new Date().getHours();
  const dayPart = hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";

  const todayLabel = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  return (
    <div data-testid="dashboard-page">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <WwwLogo className="h-9 w-9" iconClassName="h-5 w-5" />
            Wellness with Writingale
          </span>
        }
        subtitle={`Good ${dayPart}, ${firstName} — clinical overview for ${todayLabel}.`}
      />
      <div className="max-w-4xl">
        <IntakeWizard />
      </div>
    </div>
  );
}
