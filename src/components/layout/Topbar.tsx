import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Menu, Search, Command } from "lucide-react";
import { loadPatients, useAsync } from "../../data/api";
import { Avatar } from "../ui/Avatar";
import { AcuityBadge } from "../ui/Badge";

export function Topbar({ onMenuClick, sidebarOpen }: { onMenuClick: () => void; sidebarOpen: boolean }) {
  const navigate = useNavigate();
  // ponytail: a patients-fetch error leaves search silently empty; every page
  // that renders the same list shows its own ErrorNote. Upgrade path: inline
  // "Search unavailable" row in the results dropdown.
  const { data: patients } = useAsync(loadPatients, []);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const results = query.trim()
    ? (patients ?? [])
        .filter(
          (p) =>
            `${p.firstName} ${p.lastName}`.toLowerCase().includes(query.toLowerCase()) ||
            p.mrn.toLowerCase().includes(query.toLowerCase()) ||
            p.department.toLowerCase().includes(query.toLowerCase())
        )
        .slice(0, 6)
    : [];

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        setOpen(true);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <header className="sticky top-[var(--banner-height,0px)] z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white px-4 lg:px-6">
      <button
        onClick={onMenuClick}
        className="tappable rounded-lg text-muted hover:bg-slate-100"
        aria-label={sidebarOpen ? "Close navigation" : "Open navigation"}
        aria-expanded={sidebarOpen}
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Search */}
      <div ref={searchRef} className="relative flex-1 max-w-xl">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            ref={searchInputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            placeholder="Search patients by name, MRN, or department…"
            data-testid="global-search"
            className="w-full rounded-xl border border-field bg-slate-50 py-2.5 pl-10 pr-16 text-sm text-slate-800 outline-none transition-colors placeholder:text-muted focus:border-brand-600 focus:bg-white focus:ring-2 focus:ring-brand-500"
          />
          <kbd className="absolute right-3 top-1/2 hidden -translate-y-1/2 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-xs font-medium text-muted sm:flex">
            <Command className="h-3 w-3" /> K
          </kbd>
        </div>

        {open && results.length > 0 && (
          <div className="absolute mt-2 w-full overflow-hidden rounded-xl border border-slate-200 bg-white">
            <p className="border-b border-slate-100 px-4 py-2 text-xs font-semibold text-muted">
              {results.length} patient{results.length > 1 ? "s" : ""} found
            </p>
            {results.map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  navigate("/clients");
                  setOpen(false);
                  setQuery("");
                }}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-slate-50"
              >
                <Avatar initials={p.initials} color={p.avatarColor} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-900">
                    {p.firstName} {p.lastName}
                  </p>
                  <p className="truncate text-xs text-muted">
                    {p.mrn} · {p.department}
                  </p>
                </div>
                <AcuityBadge acuity={p.acuity} />
              </button>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}
