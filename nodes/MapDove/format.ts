// Shapes MapDove responses for n8n. Wording rules: visit figures are modeled estimates, never measurements; a site
// check's `nearby_visits` is modeled visits summed over the places near the site (one person visiting several
// places counts more than once), never foot traffic or a count of people.

import type { IDataObject } from 'n8n-workflow';

export const MODELED = 'Visit figures are modeled estimates, not measurements.';

/** 1st, 2nd, 3rd, 4th, 11th, 21st… */
export function ordinal(n: number): string {
	const t = n % 100;
	if (t >= 11 && t <= 13) return `${n}th`;
	const suffix: Record<number, string> = { 1: 'st', 2: 'nd', 3: 'rd' };
	return `${n}${suffix[n % 10] ?? 'th'}`;
}

function round(n: unknown, d = 2): unknown {
	return typeof n === 'number' && Number.isFinite(n) ? Number(n.toFixed(d)) : n;
}

interface Check {
	key: string;
	status?: string;
	value?: number | null;
	unit?: string;
	percentile?: number | null;
	score?: number | null;
	reason?: string;
	source?: { kind?: string; label?: string } | null;
	detail?: { places?: number } | null;
}

/** A site check result plus `checks_by_key` and a plain-language `summary`. */
export function siteCheck(r: IDataObject): IDataObject {
	const checks = (Array.isArray(r.checks) ? r.checks : []) as Check[];
	const byKey: IDataObject = {};
	for (const c of checks) {
		byKey[c.key] = {
			status: c.status,
			value: c.value,
			unit: c.unit,
			percentile: c.percentile,
			score: c.score,
			reason: c.reason,
			source: c.source ? (c.source.label ?? c.source.kind ?? null) : null,
		};
	}
	const nv = checks.find((c) => c.key === 'nearby_visits');
	let nearby: string | null = null;
	if (nv && typeof nv.value === 'number') {
		const places = typeof nv.detail?.places === 'number' ? ` over ${nv.detail.places} places` : '';
		nearby =
			`Modeled visits to nearby places: ${Math.round(nv.value).toLocaleString('en-US')} per day, summed${places} ` +
			`within ${String(r.radius_m)} m (one person visiting several places counts more than once; not a count of people)` +
			(typeof nv.percentile === 'number' ? `, ${ordinal(nv.percentile)} percentile of the market's peers.` : '.');
	}
	const site = (r.site ?? {}) as IDataObject;
	const place = site.place as IDataObject | null | undefined;
	const where = place ? String(place.name ?? `place ${String(place.id)}`) : `${String(site.lat)}, ${String(site.lng)}`;
	const category = (r.category ?? {}) as IDataObject;
	const summary = [
		`Site check for ${String(category.name ?? 'the concept')} at ${where}` +
			`${site.city_name ? ` (${String(site.city_name)})` : ''}: ${String(r.verdict)} (score ${String(round(r.score))}, confidence ${String(round(r.confidence))}).`,
		nearby,
		'Zoning, ownership history, parcel price and lease comps are not covered (MapDove has no such data).',
		MODELED,
	]
		.filter(Boolean)
		.join(' ');
	return { ...r, checks_by_key: byKey, summary, visits_note: MODELED };
}

/** A place search hit or ranking row, flattened. */
export function placeRow(p: IDataObject): IDataObject {
	const category = p.category as IDataObject | null | undefined;
	const brand = p.brand as IDataObject | null | undefined;
	return {
		id: p.id,
		name: p.name,
		address: p.address,
		city: p.city,
		category: category?.slug ?? null,
		category_name: category?.name ?? null,
		brand: brand?.name ?? null,
		neighborhood: p.neighborhood,
		lat: p.lat,
		lng: p.lng,
		visits: p.visits,
		visits_prev: p.visits_prev,
		change_pct: p.change_pct,
		avg_daily_visits: p.avg_daily_visits,
		rank_in_category: p.rank_in_category,
	};
}
