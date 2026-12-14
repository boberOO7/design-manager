"use client";

import { CakeSlice } from "lucide-react";
import { useTransition } from "react";
import { setBirthdayPreview } from "@/app/(app)/birthday-actions";
import { Button } from "@/components/ui/button";

export function BirthdayPreviewToggle({ enabled, label }: { enabled: boolean; label: string }) {
  const [pending, startTransition] = useTransition();

  return <Button
    aria-pressed={enabled}
    title={label}
    disabled={pending}
    onClick={() => startTransition(() => setBirthdayPreview(!enabled))}
    size="compact"
    type="button"
    variant={enabled ? "default" : "outline"}
  >
    <CakeSlice aria-hidden="true" size={16} />
    {label}
  </Button>;
}
