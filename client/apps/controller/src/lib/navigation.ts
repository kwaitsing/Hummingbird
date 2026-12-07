// App Back goes up the route tree; browser Back still uses browsing history.
export const parentOf = (pathname: string, search: string): string => {
  const query = new URLSearchParams(search);
  const record = pathname.match(/^\/s\/([^/]+)\/record\/?$/);
  if (record) {
    const bridge = query.get("bridge");
    return `/s/${record[1]}${bridge ? `?${new URLSearchParams({ bridge })}` : ""}`;
  }
  if (/^\/s\/[^/]+\/?$/.test(pathname) && query.has("bridge")) {
    query.delete("bridge");
    return `${pathname}${query.size ? `?${query}` : ""}`;
  }
  if (/^\/patterns\/[^/]+\/?$/.test(pathname)) return "/patterns";
  if (pathname === "/record") return "/patterns";
  return "/";
};
