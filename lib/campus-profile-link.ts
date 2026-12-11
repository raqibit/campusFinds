export function campusProfileLink(memberId: string) {
  const url = new URL(window.location.pathname, window.location.origin);
  url.searchParams.set("profile", memberId);
  return url.href;
}
