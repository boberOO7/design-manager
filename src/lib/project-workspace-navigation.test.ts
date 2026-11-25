import { describe, expect, it } from "vitest";
import { preserveProjectWorkspaceQuery, projectWorkspaceHref, projectWorkspaceSurfaceKey, resolveProjectWorkspace } from "./project-workspace-navigation";

const fixture = { directions: [{ id: "interior" }, { id: "facade" }], stages: [{ stage: "drawings", directionId: "facade" }], tasks: [{ id: "task", stage: "drawings" }] };
describe("project workspace context", () => {
  it("opens a multi-direction overview and goes straight to the only direction", () => {
    expect(resolveProjectWorkspace(fixture)).toEqual({ view: "overview", directionId: null });
    expect(resolveProjectWorkspace({ ...fixture, directions: [{ id: "interior" }] })).toEqual({ view: "board", directionId: "interior" });
    expect(resolveProjectWorkspace({ ...fixture, view: "board", directions: [{ id: "interior" }] })).toEqual({ view: "board", directionId: "interior" });
  });
  it("keeps details and finance in the explicitly selected direction", () => {
    for (const view of ["details", "finance"]) expect(resolveProjectWorkspace({ ...fixture, view, workDirection: "facade" })).toEqual({ view, directionId: "facade" });
    expect(resolveProjectWorkspace({ ...fixture, view: "finance" })).toEqual({ view: "finance", directionId: null });
  });
  it("resolves task ownership ahead of an outdated direction selection", () => {
    expect(resolveProjectWorkspace({ ...fixture, taskId: "task", workDirection: "interior" })).toEqual({ view: "board", directionId: "facade" });
  });
  it("keeps shared project sections and malformed scopes out of direction context", () => {
    for (const view of ["overview", "team", "activity", "feedback"]) expect(resolveProjectWorkspace({ ...fixture, view, workDirection: "facade" })).toEqual({ view, directionId: null });
    expect(resolveProjectWorkspace({ ...fixture, workDirection: "foreign-direction" })).toEqual({ view: "overview", directionId: null });
  });
  it("builds canonical links, clears stale task/finance filters and preserves portfolio filters", () => {
    const href = projectWorkspaceHref("house", "details", "facade", "/projects?priority=high&sort=name");
    expect(href).toBe("/projects/house?priority=high&sort=name&view=details&workDirection=facade");
    expect(projectWorkspaceHref("house", "activity", "facade")).toBe("/projects/house?view=activity&workDirection=all");
  });
});

it("keeps finance scopes and data filters separate while reusing board task links", () => {
  const finance = { view: "finance" as const, directionId: "interior" };
  const base = projectWorkspaceSurfaceKey(finance, {});
  expect(projectWorkspaceSurfaceKey({ ...finance, directionId: "facade" }, {})).not.toBe(base);
  expect(projectWorkspaceSurfaceKey({ ...finance, directionId: null }, {})).not.toBe(base);
  expect(projectWorkspaceSurfaceKey(finance, { financeTab: "expenses" })).not.toBe(base);
  // A direction always uses design; invalid tabs/streams resolve as the server does.
  expect(projectWorkspaceSurfaceKey(finance, { stream: "supervision" })).toBe(base);
  for (const key of ["page", "credits", "filter", "profitPeriod", "profitFrom", "profitTo", "item"]) {
    expect(projectWorkspaceSurfaceKey(finance, { [key]: "different" })).not.toBe(base);
  }
  expect(projectWorkspaceSurfaceKey({ view: "board", directionId: "interior" }, { task: "task", priority: "high" })).toBe("board");
  expect(projectWorkspaceSurfaceKey({ view: "feedback", directionId: null }, { feedbackPage: "2" })).toBe("feedback:2");
});

it("reuses the first finance visit when returning from expenses via an explicit payments link", () => {
  for (const directionId of [null, "interior"]) {
    const selection = { view: "finance" as const, directionId };
    const firstVisit = projectWorkspaceSurfaceKey(selection, {});
    const expenses = projectWorkspaceSurfaceKey(selection, { financeTab: "expenses" });
    const returnVisit = projectWorkspaceSurfaceKey(selection, { financeTab: "payments", stream: "design" });
    expect(returnVisit).toBe(firstVisit);
    expect(expenses).not.toBe(firstVisit);
  }
});

it("keeps legacy expense links canonical without merging other income streams or report periods", () => {
  const selection = { view: "finance" as const, directionId: null };
  expect(projectWorkspaceSurfaceKey(selection, { stream: "expenses" })).toBe(projectWorkspaceSurfaceKey(selection, { financeTab: "expenses" }));
  expect(projectWorkspaceSurfaceKey(selection, { stream: "supervision" })).not.toBe(projectWorkspaceSurfaceKey(selection, {}));
  const range = { profitFrom: "2026-10-01", profitTo: "2026-10-31" };
  expect(projectWorkspaceSurfaceKey(selection, range)).toBe(projectWorkspaceSurfaceKey(selection, { ...range, financeTab: "result" }));
  expect(projectWorkspaceSurfaceKey(selection, { ...range, financeTab: "payments" })).not.toBe(projectWorkspaceSurfaceKey(selection, range));
});

it("retains workspace filters and the return direction through shared project tabs", () => {
  const current = "view=finance&workDirection=facade&financeTab=result&profitFrom=2026-10-01&profitTo=2026-10-31&priority=high&filter=paid&task=old";
  const team = preserveProjectWorkspaceQuery(projectWorkspaceHref("house", "team", null), current);
  const teamQuery = new URLSearchParams(team.split("?")[1]);
  expect(teamQuery.get("workDirection")).toBe("facade");
  expect(teamQuery.get("filter")).toBe("paid");
  expect(teamQuery.get("profitFrom")).toBe("2026-10-01");
  expect(teamQuery.get("priority")).toBe("high");
  expect(teamQuery.has("task")).toBe(false);
  expect(resolveProjectWorkspace({ ...fixture, view: "team", workDirection: teamQuery.get("workDirection") ?? undefined })).toEqual({ view: "team", directionId: null });
  const overview = preserveProjectWorkspaceQuery(projectWorkspaceHref("house", "overview", null), teamQuery.toString());
  expect(new URLSearchParams(overview.split("?")[1]).get("workDirection")).toBe("all");
  const direction = preserveProjectWorkspaceQuery(projectWorkspaceHref("house", "details", "interior"), current);
  expect(new URLSearchParams(direction.split("?")[1]).get("workDirection")).toBe("interior");
  const implicitDirection = preserveProjectWorkspaceQuery(projectWorkspaceHref("house", "team", null), "", "interior");
  expect(new URLSearchParams(implicitDirection.split("?")[1]).get("workDirection")).toBe("interior");
});
