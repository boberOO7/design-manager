import { ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { getContractorWebLinks } from "@/lib/contractor-web-links";

type WebLinks = ReturnType<typeof getContractorWebLinks>;

const linkClass = "relative z-10 inline-flex min-w-0 items-center justify-center gap-1 rounded-md text-[var(--ui-text-secondary)] transition-colors duration-150 hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] motion-reduce:transition-none";
const tableIconSlot = "inline-flex size-8 shrink-0 items-center justify-center";

function SocialIcon({ platform }: { platform: WebLinks["socials"][number]["platform"] }) {
  const className = "size-4 shrink-0";
  if (platform === "Instagram") return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className}>
    <rect x="3" y="3" width="18" height="18" rx="5" />
    <circle cx="12" cy="12" r="4" />
    <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
  </svg>;
  if (platform === "Facebook") return <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M14 22v-9h3l.5-3H14V8c0-1 .3-2 2-2h1.7V3.2A22 22 0 0 0 15 3c-2.9 0-4.9 1.8-4.9 5V10H7v3h3.1v9Z" />
  </svg>;
  return <ExternalLink aria-hidden="true" className={className} />;
}

export function ContractorWebLinks({ name, links, variant }: {
  name: string;
  links: WebLinks;
  variant: "profile" | "table" | "mobile";
}) {
  const t = useTranslations("Contractors");
  const { website, socials } = links;
  const profile = variant === "profile";
  const mobile = variant === "mobile";
  const table = variant === "table";
  if (!website && !socials.length) {
    return table ? <span className={cn(tableIconSlot, "text-xs text-[var(--ui-text-muted)]")}>—</span> : null;
  }

  const compactLimit = website ? 1 : 2;
  const visibleSocials = profile ? socials : socials.slice(0, mobile ? compactLimit : 2);
  return <div className={cn("flex max-w-full min-w-0 items-center", profile ? "flex-wrap gap-1" : "gap-0.5")}>
    {website ? <a href={website.href} title={website.host} target="_blank" rel="noopener noreferrer"
      aria-label={t("openLink", { name })} className={cn(linkClass, "h-8 text-[13px]",
        table ? "min-w-8 justify-start gap-0 @min-[68rem]:pr-1.5" : "px-1.5", profile && "min-h-9", mobile && "min-w-10")}>
      {table ? <span className={tableIconSlot}><ExternalLink className="size-3.5" aria-hidden="true" /></span>
        : <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />}
      {mobile ? null : <span className={cn("truncate", !profile && "hidden @min-[68rem]:inline")}>{website.host}</span>}
    </a> : null}
    {visibleSocials.map(({ href, label, platform }, index) => {
      const network = platform && platform.toLowerCase() !== label.toLowerCase() ? `${platform} · ${label}` : label;
      const linkLabel = t("openSocialLink", { network, name });
      return <a key={href} href={href} title={linkLabel} aria-label={linkLabel} target="_blank" rel="noopener noreferrer"
        className={cn(linkClass, "size-8 shrink-0", profile && "size-10",
          profile && !platform && "w-auto max-w-full shrink px-2",
          !profile && !mobile && index >= compactLimit && "hidden @min-[68rem]:inline-flex")}>
        <SocialIcon platform={platform} />
        {profile && !platform ? <span className="truncate text-sm">{label}</span> : null}
      </a>;
    })}
  </div>;
}
