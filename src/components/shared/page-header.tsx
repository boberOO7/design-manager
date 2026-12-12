import { cn } from "@/lib/utils";

export function PageHeader({ title, description, action, className, descriptionClassName }: { title: string; description?: string; action?: React.ReactNode; className?: string; descriptionClassName?: string }) {
  return (
    <div data-page-heading className={cn("flex items-center justify-between gap-4", className)}>
      <div>
        <h1 className="text-2xl font-semibold text-[var(--ui-text)]">{title}</h1>
        {description ? <p className={cn("mt-1 text-sm text-[var(--ui-text-muted)]", descriptionClassName)}>{description}</p> : null}
      </div>
      {action ? <div>{action}</div> : null}
    </div>
  );
}
