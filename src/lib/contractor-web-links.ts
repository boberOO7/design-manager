import { contractorUrl, type ContractorLink } from "@/lib/contractor-profile";

type SocialPlatform = "Instagram" | "Facebook";

function isHost(host: string, domain: string) {
  return host === domain || host.endsWith(`.${domain}`);
}

function readWebLink(value: string | null) {
  const result = contractorUrl.safeParse(value);
  if (!result.success) return null;

  const url = new URL(result.data);
  const host = url.hostname.replace(/^www\./u, "").replace(/\.$/u, "");
  const platform: SocialPlatform | null = isHost(host, "instagram.com") || isHost(host, "instagr.am") ? "Instagram"
    : isHost(host, "facebook.com") || isHost(host, "fb.com") || host === "fb.me" ? "Facebook" : null;
  const key = `${host}${url.port ? `:${url.port}` : ""}${url.pathname.replace(/\/$/u, "")}${url.search}`;
  return { href: result.data, host, platform, key };
}

export function getContractorWebLinks(websiteUrl: string | null, links: readonly ContractorLink[]) {
  const mainLink = readWebLink(websiteUrl);
  const website = mainLink?.platform ? null : mainLink;
  const socials = new Map<string, { href: string; label: string; platform: SocialPlatform | null }>();
  for (const entry of links) {
    if (entry.kind !== "social") continue;
    const link = readWebLink(entry.url);
    if (link && !socials.has(link.key)) {
      socials.set(link.key, { href: link.href, platform: link.platform, label: entry.label });
    }
  }
  if (mainLink?.platform && !socials.has(mainLink.key)) {
    socials.set(mainLink.key, { href: mainLink.href, platform: mainLink.platform, label: mainLink.platform });
  }

  return { website, socials: [...socials.values()] };
}
