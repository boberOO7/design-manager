export function loginDestination(search: string) {
  const next = new URLSearchParams(search).get("next");
  if (next?.startsWith("/oauth/authorize?") && next.length <= 2800 && !/[\r\n#]/.test(next)) return next;
  return "/dashboard";
}
