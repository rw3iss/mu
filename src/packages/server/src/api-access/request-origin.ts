/** Public origin of a request (`https://mu.example.net`), honoring the reverse proxy. */
export function requestOrigin(req: any): string {
	const h = req?.headers ?? {};
	const proto = String(h['x-forwarded-proto'] ?? req?.protocol ?? 'http')
		.split(',')[0]!
		.trim();
	const host = String(h['x-forwarded-host'] ?? h.host ?? 'localhost')
		.split(',')[0]!
		.trim();
	return `${proto}://${host}`;
}
