export const MCP_READ_SCOPE = "studioflow:read";
export const MCP_WRITE_SCOPE = "studioflow:write";
export const MCP_CRM_SCOPE = "studioflow:crm";
export const MCP_CONFIDENTIAL_SCOPE = "studioflow:confidential";
export const MCP_FINANCE_READ_SCOPE = "studioflow:finance:read";
export const MCP_FINANCE_WRITE_SCOPE = "studioflow:finance:write";

export const MCP_SCOPES = [
  MCP_READ_SCOPE, MCP_WRITE_SCOPE, MCP_CRM_SCOPE, MCP_CONFIDENTIAL_SCOPE,
  MCP_FINANCE_READ_SCOPE, MCP_FINANCE_WRITE_SCOPE,
] as const;

export type AiScope = typeof MCP_SCOPES[number];
export type DomainScope = Exclude<AiScope, typeof MCP_READ_SCOPE | typeof MCP_WRITE_SCOPE>;

export const sensitiveScopeOptions = [
  { scope: MCP_CRM_SCOPE, label: "scopeCrm", help: "scopeCrmDescription", adminOnly: true },
  { scope: MCP_CONFIDENTIAL_SCOPE, label: "scopeConfidential", help: "scopeConfidentialDescription", adminOnly: false },
  { scope: MCP_FINANCE_READ_SCOPE, label: "scopeFinanceRead", help: "scopeFinanceReadDescription", adminOnly: true },
  { scope: MCP_FINANCE_WRITE_SCOPE, label: "scopeFinanceWrite", help: "scopeFinanceWriteDescription", adminOnly: true },
] as const;

export function hasFinanceWritePrerequisites(scopes: readonly string[]) {
  return !scopes.includes(MCP_FINANCE_WRITE_SCOPE)
    || (scopes.includes(MCP_WRITE_SCOPE) && scopes.includes(MCP_FINANCE_READ_SCOPE));
}
