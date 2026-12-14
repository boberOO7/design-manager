type ToolbarKind = "tasks" | "projects" | "contractors" | "crm";

export function ListToolbarPlaceholder({ kind }: { kind: ToolbarKind }) {
  const field = <span className="instaload-mark" />;
  return <div data-list-toolbar data-toolbar-placeholder={kind} aria-hidden="true" className="hidden">
    {field}
    {kind === "projects" ? <>
      <div>{field}{field}{field}</div>
      <div>{field}{field}</div>
    </> : <>
      {field}{field}
      {kind === "tasks" && <>{field}{field}</>}
    </>}
  </div>;
}
