import { createHmac, timingSafeEqual } from 'crypto';

import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';
import { ApplicationError, NodeApiError } from 'n8n-workflow';

type Ctx = IExecuteFunctions | ILoadOptionsFunctions | IHookFunctions | IWebhookFunctions;

export const CREDENTIALS = 'mapDoveApi';

/** The five MapDove events (docs/API.md "Notifications"). */
export const EVENTS = [
	{ name: 'Alert Triggered', value: 'alert.triggered', description: 'A visit alert crossed its threshold' },
	{ name: 'Data Updated', value: 'dataset.updated', description: 'MapDove loaded a new version of its data' },
	{ name: 'Scheduled Report Ready', value: 'report.scheduled', description: 'A scheduled market or watchlist report is due' },
	{ name: 'Scheduled Export Ready', value: 'export.ready', description: 'A scheduled export is ready (signed download link, valid 7 days)' },
	{ name: 'AI Briefing Answered', value: 'briefing.scheduled', description: 'The AI assistant answered a scheduled briefing' },
];

/**
 * The API origin: `https://api.mapdove.com`, or a self-hosted installation's (an `https://` origin; trailing slashes
 * are dropped). Throws for anything else, so the API key never goes over plain http or to a path.
 */
export function apiOrigin(baseUrl: unknown): string {
	const raw = String(baseUrl ?? '').trim().replace(/\/+$/, '');
	if (!raw) return 'https://api.mapdove.com';
	if (!/^https:\/\/[^/\s]+$/i.test(raw)) {
		throw new ApplicationError('The MapDove API URL must be an https:// origin such as https://api.mapdove.com (no path)');
	}
	return raw;
}

/** A request to `/api/v1<path>` with the MapDove credentials; API errors keep the API's message. */
export async function mapDoveRequest(
	this: Ctx,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
	qs?: IDataObject,
	options: { ignore404?: boolean } = {},
): Promise<unknown> {
	const credentials = await this.getCredentials(CREDENTIALS);
	const req: IHttpRequestOptions = {
		method,
		url: `${apiOrigin(credentials.baseUrl)}/api/v1${path}`,
		json: true,
		headers: { Accept: 'application/json', 'User-Agent': 'MapDove-n8n/0.1' },
	};
	if (body !== undefined) req.body = body;
	if (qs) {
		const clean: IDataObject = {};
		for (const [k, v] of Object.entries(qs)) if (v !== undefined && v !== null && v !== '') clean[k] = v;
		req.qs = clean;
	}
	try {
		return await this.helpers.httpRequestWithAuthentication.call(this, CREDENTIALS, req);
	} catch (error) {
		const e = error as JsonObject & {
			response?: { status?: number; data?: unknown; body?: unknown };
			httpCode?: string;
			description?: unknown;
		};
		const status = Number(e.response?.status ?? e.httpCode ?? 0);
		if (options.ignore404 && status === 404) return undefined;
		// MapDove's `{ error: { code, message } }`: from the raw response, or the description n8n already extracted
		const data = (e.response?.data ?? e.response?.body) as { error?: { message?: string } } | undefined;
		const message = data?.error?.message ?? (typeof e.description === 'string' ? e.description : undefined);
		// `new NodeApiError(node, aNodeApiError, …)` returns that error unchanged, so start from a plain copy
		const source: JsonObject =
			error instanceof NodeApiError
				? { message: error.message, description: error.description ?? null, httpCode: error.httpCode ?? null }
				: e;
		throw new NodeApiError(this.getNode(), source, {
			message: message ?? (error as Error).message,
			httpCode: status ? String(status) : undefined,
		});
	}
}

export async function loadCities(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const cities = (await mapDoveRequest.call(this, 'GET', '/cities')) as IDataObject[];
	return cities.map((c) => ({
		name: [c.name, c.region, c.country].filter(Boolean).join(', '),
		value: String(c.slug),
	}));
}

export async function loadCategories(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const cats = (await mapDoveRequest.call(this, 'GET', '/categories')) as IDataObject[];
	return cats.map((c) => ({ name: String(c.name), value: String(c.slug) }));
}

export async function loadExportSchedules(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const rows = (await mapDoveRequest.call(this, 'GET', '/exports/schedules')) as IDataObject[];
	return rows.map((s) => ({
		name: `${String(s.name)} (${String(s.city_name ?? s.city)}, ${String(s.dataset)}, ${String(s.format)})${s.enabled ? '' : ' (paused)'}`,
		value: String(s.id),
	}));
}

/**
 * Checks `X-MapDove-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>` in constant time, and that
 * `t` is within `toleranceSec` of `now` (seconds).
 */
export function verifySignature(
	secret: string,
	header: string | undefined,
	rawBody: string,
	now = Math.floor(Date.now() / 1000),
	toleranceSec = 300,
): boolean {
	if (!secret || !header) return false;
	const parts: Record<string, string> = {};
	for (const p of header.split(',')) {
		const i = p.indexOf('=');
		if (i > 0) parts[p.slice(0, i).trim()] = p.slice(i + 1).trim();
	}
	const t = Number(parts.t);
	if (!Number.isFinite(t) || Math.abs(now - t) > toleranceSec) return false;
	if (!parts.v1 || !/^[0-9a-f]{64}$/i.test(parts.v1)) return false;
	const expected = createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest();
	return timingSafeEqual(expected, Buffer.from(parts.v1, 'hex'));
}
