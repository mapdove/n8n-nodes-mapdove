// .mts: n8n's strict lint config (left as generated) lints every .ts file as node code; these tests aren't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';

import type { IDataObject } from 'n8n-workflow';

import { MapDove } from '../nodes/MapDove/MapDove.node.js';
import { MapDoveTrigger } from '../nodes/MapDoveTrigger/MapDoveTrigger.node.js';
import { apiOrigin, EVENTS, verifySignature } from '../nodes/MapDove/GenericFunctions.js';
import { ordinal, siteCheck } from '../nodes/MapDove/format.js';
import { MapDoveApi } from '../credentials/MapDoveApi.credentials.js';

interface Call {
	method: string;
	url: string;
	body?: unknown;
	qs?: IDataObject;
}

type Reply = unknown | ((c: Call) => unknown);

/** A minimal n8n function context: parameters per call, recorded HTTP requests answered from `replies`. */
function context(params: IDataObject, replies: Reply[], extra: IDataObject = {}) {
	const calls: Call[] = [];
	const staticData: IDataObject = {};
	const node = { name: 'MapDove', type: 'n8n-nodes-mapdove.mapDove', typeVersion: 1, position: [0, 0], parameters: {} };
	const ctx = {
		calls,
		staticData,
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string, _i?: number, fallback?: unknown) => (name in params ? params[name] : fallback),
		getCredentials: async () => ({ apiKey: 'ms_live_test', baseUrl: 'https://api.mapdove.com/' }),
		getNode: () => node,
		continueOnFail: () => false,
		getWorkflowStaticData: () => staticData,
		getWorkflow: () => ({ name: 'Leads' }),
		getNodeWebhookUrl: () => 'https://n8n.example.com/webhook/abc/webhook',
		helpers: {
			returnJsonArray: (items: IDataObject[]) => items.map((json) => ({ json })),
			httpRequestWithAuthentication: async (credential: string, req: Call) => {
				assert.equal(credential, 'mapDoveApi');
				calls.push({ method: req.method, url: req.url, body: req.body, qs: req.qs });
				const next = replies.shift();
				const value = typeof next === 'function' ? (next as (c: Call) => unknown)(req) : next;
				if (value instanceof Error) throw value;
				return value;
			},
		},
		...extra,
	};
	return ctx;
}

function apiError(status: number, message: string) {
	return Object.assign(new Error(`Request failed with status code ${status}`), {
		response: { status, data: { error: { code: 'x', message } } },
	});
}

test('credentials authenticate with a Bearer key and test against /me', () => {
	const c = new MapDoveApi();
	assert.equal(c.name, 'mapDoveApi');
	assert.equal(c.authenticate.properties.headers?.Authorization, '=Bearer {{$credentials.apiKey}}');
	assert.equal(c.test.request.url, '/me');
	assert.equal(apiOrigin('https://md.example.org///'), 'https://md.example.org');
	assert.equal(apiOrigin(''), 'https://api.mapdove.com');
	assert.throws(() => apiOrigin('http://md.example.org'), /https/);
	assert.throws(() => apiOrigin('https://md.example.org/api'), /no path/);
});

test('site check: a point is posted once and nearby visits are labelled as modeled visits to nearby places', async () => {
	const ctx = context({ resource: 'site', operation: 'check', category: 'coffee', siteBy: 'point', city: 'austin', lng: -97.74, lat: 30.27, radiusM: 500 }, [
		{
			site: { city: 'austin', city_name: 'Austin', lng: -97.74, lat: 30.27, place: null },
			category: { slug: 'coffee', name: 'Coffee & Cafés' },
			radius_m: 500,
			verdict: 'proceed',
			score: 0.684,
			confidence: 0.7,
			checks: [{ key: 'nearby_visits', status: 'good', value: 1221206, unit: 'visits_per_day', percentile: 94, detail: { places: 1098 } }],
		},
	]);
	const [[item]] = await new MapDove().execute.call(ctx as never);
	assert.deepEqual(ctx.calls[0], {
		method: 'POST',
		url: 'https://api.mapdove.com/api/v1/sdss/site-check',
		body: { category: 'coffee', city: 'austin', lng: -97.74, lat: 30.27, radius_m: 500 },
		qs: undefined,
	});
	const summary = item.json.summary as string;
	assert.match(summary, /Modeled visits to nearby places: 1,221,206 per day, summed over 1098 places within 500 m/);
	assert.match(summary, /not a count of people/);
	assert.match(summary, /94th percentile/);
	assert.doesNotMatch(summary, /foot traffic/i);
	assert.equal((item.json.checks_by_key as IDataObject).nearby_visits !== undefined, true);
});

test('site check by place sends only the place', async () => {
	const ctx = context({ resource: 'site', operation: 'check', category: 'coffee', siteBy: 'place', placeId: 42, radiusM: 300 }, [
		{ verdict: 'pass', checks: [], radius_m: 300 },
	]);
	await new MapDove().execute.call(ctx as never);
	assert.deepEqual(ctx.calls[0].body, { category: 'coffee', place_id: 42, radius_m: 300 });
});

test('find place, place insights, search and rankings', async () => {
	const place = { id: 42, name: 'Example', category: { slug: 'coffee', name: 'Coffee' }, brand: null, visits: 10 };
	let ctx = context({ resource: 'place', operation: 'find', city: 'austin', q: 'example', category: '', limit: 5 }, [{ total: 1, items: [place] }]);
	let [[row]] = await new MapDove().execute.call(ctx as never);
	assert.deepEqual(ctx.calls[0].qs, { city: 'austin', q: 'example', sort: 'visits', limit: 5 });
	assert.equal(row.json.category_name, 'Coffee');
	assert.match(row.json.visits_note as string, /modeled estimates/);

	ctx = context({ resource: 'place', operation: 'get', placeId: 42, range: { from: '2026-10-01' } }, [{ ...place, footprint: { type: 'Polygon' } }]);
	[[row]] = await new MapDove().execute.call(ctx as never);
	assert.equal(ctx.calls[0].url, 'https://api.mapdove.com/api/v1/places/42');
	assert.deepEqual(ctx.calls[0].qs, { from: '2026-10-01' });
	assert.equal(row.json.footprint, undefined);

	ctx = context({ resource: 'place', operation: 'search', city: 'austin', category: 'coffee', limit: 10, filters: { sort: 'change', brand: '' } }, [
		{ total: 2, items: [place, { ...place, id: 43 }] },
	]);
	const [rows] = await new MapDove().execute.call(ctx as never);
	assert.equal(rows.length, 2);
	assert.deepEqual(ctx.calls[0].qs, { city: 'austin', category: 'coffee', limit: 10, sort: 'change' });

	ctx = context({ resource: 'market', operation: 'rankings', city: 'austin', category: 'coffee', limit: 3 }, [[place]]);
	[[row]] = await new MapDove().execute.call(ctx as never);
	assert.equal(ctx.calls[0].url, 'https://api.mapdove.com/api/v1/rankings');
	assert.equal(row.json.id, 42);

	ctx = context({ resource: 'market', operation: 'overview', city: 'new york', range: {} }, [{ totals: { visits: 1 } }]);
	[[row]] = await new MapDove().execute.call(ctx as never);
	assert.equal(ctx.calls[0].url, 'https://api.mapdove.com/api/v1/market/new%20york/overview');
	assert.equal(row.json.city, 'new york');
});

test('start export sends a scheduled export now', async () => {
	const ctx = context({ resource: 'export', operation: 'start', scheduleId: 'abc' }, [{ channels: 2 }]);
	const [[row]] = await new MapDove().execute.call(ctx as never);
	assert.equal(ctx.calls[0].method, 'POST');
	assert.equal(ctx.calls[0].url, 'https://api.mapdove.com/api/v1/exports/schedules/abc/send');
	assert.deepEqual(row.json, { schedule_id: 'abc', channels: 2 });
});

test('API errors keep the API message; continueOnFail returns them as items', async () => {
	const ctx = context({ resource: 'market', operation: 'overview', city: 'austin' }, [apiError(402, 'Monthly API quota reached')]);
	await assert.rejects(new MapDove().execute.call(ctx as never), /Monthly API quota reached/);
	const soft = context({ resource: 'market', operation: 'overview', city: 'austin' }, [apiError(404, "city 'x' not found")], {
		continueOnFail: () => true,
	});
	const [[row]] = await new MapDove().execute.call(soft as never);
	assert.match(row.json.error as string, /not found/);
});

test('an error n8n already wrapped keeps the API message, and a 404 can be ignored by status', async () => {
	// the CommonJS build the nodes load (instanceof needs the same class)
	const { NodeApiError } = createRequire(import.meta.url)('n8n-workflow') as typeof import('n8n-workflow');
	const node = { id: 'n1', name: 'MapDove', type: 'x', typeVersion: 1, position: [0, 0] as [number, number], parameters: {} };
	const wrapped = new NodeApiError(node, { message: 'x' }, { httpCode: '409', description: 'hook already exists' });
	const ctx = context({ resource: 'market', operation: 'overview', city: 'austin' }, [wrapped]);
	await assert.rejects(new MapDove().execute.call(ctx as never), /hook already exists/);
	const gone = new NodeApiError(node, { message: 'x' }, { httpCode: '404' });
	const t = context({}, [gone]);
	Object.assign(t.staticData, { hookId: 'h3', secret: 's' });
	assert.equal(await new MapDoveTrigger().webhookMethods.default.delete.call(t as never), true);
});

test('dropdowns load markets, categories and scheduled exports', async () => {
	const node = new MapDove();
	let ctx = context({}, [[{ slug: 'austin', name: 'Austin', region: 'Texas', country: 'US' }]]);
	assert.deepEqual(await node.methods.loadOptions.getCities.call(ctx as never), [{ name: 'Austin, Texas, US', value: 'austin' }]);
	ctx = context({}, [[{ slug: 'coffee', name: 'Coffee & Cafés' }]]);
	assert.deepEqual(await node.methods.loadOptions.getCategories.call(ctx as never), [{ name: 'Coffee & Cafés', value: 'coffee' }]);
	ctx = context({}, [[{ id: 's1', name: 'Austin places', city: 'austin', city_name: 'Austin', dataset: 'places', format: 'csv', enabled: true }]]);
	assert.deepEqual(await node.methods.loadOptions.getExportSchedules.call(ctx as never), [
		{ name: 'Austin places (Austin, places, csv)', value: 's1' },
	]);
});

test('trigger subscribes, finds and removes its hook', async () => {
	const t = new MapDoveTrigger();
	const m = t.webhookMethods.default;
	const ctx = context({ events: ['export.ready'] }, [
		{ id: 'h1', secret: 'whsec_s' }, // create
		[{ id: 'h1', enabled: true, events: ['export.ready'] }], // checkExists
		undefined, // delete
	]);
	assert.equal(await m.create.call(ctx as never), true);
	assert.deepEqual(ctx.calls[0].body, {
		url: 'https://n8n.example.com/webhook/abc/webhook',
		events: ['export.ready'],
		name: 'n8n: Leads',
	});
	assert.deepEqual(ctx.staticData, { hookId: 'h1', secret: 'whsec_s' });
	assert.equal(await m.checkExists.call(ctx as never), true);
	assert.equal(await m.delete.call(ctx as never), true);
	assert.equal(ctx.calls[2].method, 'DELETE');
	assert.equal(ctx.calls[2].url, 'https://api.mapdove.com/api/v1/hooks/h1');
	assert.deepEqual(ctx.staticData, {});
	assert.equal(await m.checkExists.call(ctx as never), false, 'no subscription stored: no request');
	assert.equal(ctx.calls.length, 3);

	// a stored subscription whose events differ from the node's, or that is switched off, is stale: removed
	for (const hook of [
		{ id: 'h4', enabled: true, events: ['alert.triggered'] },
		{ id: 'h4', enabled: false, events: ['export.ready'] },
	]) {
		const stale = context({ events: ['export.ready'] }, [[hook], undefined]);
		Object.assign(stale.staticData, { hookId: 'h4', secret: 's' });
		assert.equal(await m.checkExists.call(stale as never), false);
		assert.equal(stale.calls[1].method, 'DELETE');
		assert.deepEqual(stale.staticData, {});
	}
	// gone from MapDove: nothing to delete
	const missing = context({ events: ['export.ready'] }, [[]]);
	Object.assign(missing.staticData, { hookId: 'h5', secret: 's' });
	assert.equal(await m.checkExists.call(missing as never), false);
	assert.equal(missing.calls.length, 1);
	// a hook already removed in MapDove: delete still succeeds
	const gone = context({}, [apiError(404, 'hook not found')]);
	Object.assign(gone.staticData, { hookId: 'h2', secret: 's' });
	assert.equal(await m.delete.call(gone as never), true);
	assert.deepEqual(gone.staticData, {});
});

function webhookCtx(secret: string | undefined, body: IDataObject, header: string | undefined, events = ['alert.triggered']) {
	const raw = JSON.stringify(body);
	const response = { code: 0, body: undefined as unknown };
	const res = {
		status(c: number) {
			response.code = c;
			return res;
		},
		json(b: unknown) {
			response.body = b;
			return res;
		},
	};
	const ctx = context({ events }, [], {
		getRequestObject: () => ({ rawBody: Buffer.from(raw), body }),
		getResponseObject: () => res,
		getHeaderData: () => (header ? { 'x-mapdove-signature': header } : {}),
		getBodyData: () => body,
	});
	if (secret) Object.assign(ctx.staticData, { hookId: 'h1', secret });
	return { ctx, response, raw };
}

function sign(secret: string, raw: string, ts = Math.floor(Date.now() / 1000)) {
	return `t=${ts},v1=${createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex')}`;
}

test('trigger accepts signed events and refuses forged or stale ones', async () => {
	const t = new MapDoveTrigger();
	const event = { id: 'e1', type: 'alert.triggered', data: { alert: { place_id: 42 } } };
	const raw = JSON.stringify(event);
	let w = webhookCtx('whsec_s', event, sign('whsec_s', raw));
	const ok = await t.webhook.call(w.ctx as never);
	assert.deepEqual(ok.workflowData, [[{ json: event }]]);

	w = webhookCtx('whsec_s', event, sign('other', raw));
	const forged = await t.webhook.call(w.ctx as never);
	assert.equal(forged.noWebhookResponse, true);
	assert.equal(w.response.code, 401);

	w = webhookCtx('whsec_s', event, sign('whsec_s', raw, Math.floor(Date.now() / 1000) - 3600));
	assert.equal((await t.webhook.call(w.ctx as never)).noWebhookResponse, true);

	w = webhookCtx(undefined, event, sign('whsec_s', raw));
	assert.equal((await t.webhook.call(w.ctx as never)).noWebhookResponse, true, 'no subscription, no secret');

	// a signed event of a type this node doesn't listen to is acknowledged and dropped
	w = webhookCtx('whsec_s', event, sign('whsec_s', raw), ['export.ready']);
	const other = await t.webhook.call(w.ctx as never);
	assert.equal(other.workflowData, undefined);
});

test('helpers: events, signatures, ordinals and summaries', () => {
	assert.deepEqual(
		EVENTS.map((e) => e.value),
		['alert.triggered', 'dataset.updated', 'report.scheduled', 'export.ready', 'briefing.scheduled'],
	);
	const now = 1_800_000_000;
	const raw = '{"a":1}';
	const v1 = createHmac('sha256', 'k').update(`${now}.${raw}`).digest('hex');
	assert.equal(verifySignature('k', `t=${now},v1=${v1}`, raw, now), true);
	assert.equal(verifySignature('k', `t=${now},v1=${v1}`, `${raw} `, now), false);
	assert.equal(verifySignature('k', `t=${now},v1=${v1}`, raw, now + 301), false);
	assert.equal(verifySignature('k', 't=1,v1=zz', raw, 1), false);
	assert.equal(verifySignature('', `t=${now},v1=${v1}`, raw, now), false);
	assert.deepEqual([1, 2, 3, 11, 12, 13, 21, 94].map(ordinal), ['1st', '2nd', '3rd', '11th', '12th', '13th', '21st', '94th']);
	const s = siteCheck({ verdict: 'caution', score: 0.5, confidence: 0.4, radius_m: 500, checks: [], site: { place: { id: 7, name: 'Shop' } } });
	assert.match(s.summary as string, /at Shop: caution/);
	assert.match(s.summary as string, /not covered/);
});
