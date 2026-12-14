"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

// Visible shell links and report tabs can each trigger authenticated RSC
// requests. Navigate on demand and retain the normal App Router history.
export function NavigationLink(props: Omit<ComponentProps<typeof Link>, "prefetch">) {
  return <Link {...props} prefetch={false} />;
}
