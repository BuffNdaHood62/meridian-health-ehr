import { cn } from "../../utils/cn";
import logoMarkUrl from "../../assets/logo-mark.png";

/**
 * Foundation emblem — hands holding the globe, cropped from the supplied
 * artwork (src/assets/logo.png) so it stays legible at small sizes.
 */
export function WwwLogo({ className, iconClassName }: { className?: string; iconClassName?: string }) {
  return (
    <img
      src={logoMarkUrl}
      alt=""
      aria-hidden
      data-testid="www-logo"
      className={cn(
        "shrink-0 rounded-xl object-cover shadow-lg shadow-brand-200 ring-1 ring-slate-900/5",
        className ?? "h-10 w-10",
        iconClassName
      )}
    />
  );
}
