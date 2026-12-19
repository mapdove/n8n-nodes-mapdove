import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { loadCategories, loadCities, loadExportSchedules, mapDoveRequest } from './GenericFunctions';
import { MODELED, placeRow, siteCheck } from './format';

const city = (operations: string[], resource: string, required = true): INodeProperties => ({
	displayName: 'Market Name or ID',
	name: 'city',
	type: 'options',
	typeOptions: { loadOptionsMethod: 'getCities' },
	default: '',
	required,
	displayOptions: { show: { resource: [resource], operation: operations } },
	description:
		'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
	hint: 'A market is the city and its nearby suburbs (a market area, not the municipality). Its ID is the slug, e.g. austin.',
});

const category = (operations: string[], resource: string, required: boolean): INodeProperties => ({
	displayName: 'Category Name or ID',
	name: 'category',
	type: 'options',
	typeOptions: { loadOptionsMethod: 'getCategories' },
	default: '',
	required,
	displayOptions: { show: { resource: [resource], operation: operations } },
	description:
		'A place category (the concept), e.g. coffee. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
});

const range = (operations: string[], resource: string): INodeProperties => ({
	displayName: 'Date Range',
	name: 'range',
	type: 'collection',
	placeholder: 'Add Date',
	default: {},
	displayOptions: { show: { resource: [resource], operation: operations } },
	options: [
		{ displayName: 'From', name: 'from', type: 'string', default: '', placeholder: 'YYYY-MM-DD', description: 'Start day. Defaults to the latest data your plan covers.' },
		{ displayName: 'To', name: 'to', type: 'string', default: '', placeholder: 'YYYY-MM-DD', description: 'Last day' },
	],
});

export class MapDove implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'MapDove',
		name: 'mapDove',
		icon: { light: 'file:mapdove.svg', dark: 'file:mapdove.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Location intelligence from MapDove: site checks, places, markets and exports (visit figures are modeled estimates)',
		defaults: { name: 'MapDove' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'mapDoveApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Export', value: 'export' },
					{ name: 'Market', value: 'market' },
					{ name: 'Place', value: 'place' },
					{ name: 'Site', value: 'site' },
				],
				default: 'site',
			},
			// ----- site
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['site'] } },
				options: [
					{
						name: 'Check',
						value: 'check',
						description:
							'Check one site for one concept against its market (benchmarked checklist, verdict and confidence; counts one analysis)',
						action: 'Run a site check',
					},
				],
				default: 'check',
			},
			category(['check'], 'site', true),
			{
				displayName: 'Site',
				name: 'siteBy',
				type: 'options',
				displayOptions: { show: { resource: ['site'], operation: ['check'] } },
				options: [
					{ name: 'Existing Place', value: 'place' },
					{ name: 'Point (Coordinates)', value: 'point' },
				],
				default: 'point',
				description: 'MapDove has no geocoder: give a place ID or coordinates',
			},
			{
				displayName: 'Place ID',
				name: 'placeId',
				type: 'number',
				default: 0,
				required: true,
				displayOptions: { show: { resource: ['site'], operation: ['check'], siteBy: ['place'] } },
			},
			{
				...city(['check'], 'site'),
				displayOptions: { show: { resource: ['site'], operation: ['check'], siteBy: ['point'] } },
			},
			{
				displayName: 'Longitude',
				name: 'lng',
				type: 'number',
				typeOptions: { numberPrecision: 6 },
				default: 0,
				required: true,
				displayOptions: { show: { resource: ['site'], operation: ['check'], siteBy: ['point'] } },
			},
			{
				displayName: 'Latitude',
				name: 'lat',
				type: 'number',
				typeOptions: { numberPrecision: 6 },
				default: 0,
				required: true,
				displayOptions: { show: { resource: ['site'], operation: ['check'], siteBy: ['point'] } },
			},
			{
				displayName: 'Radius (Meters)',
				name: 'radiusM',
				type: 'number',
				typeOptions: { minValue: 100, maxValue: 1000 },
				default: 500,
				displayOptions: { show: { resource: ['site'], operation: ['check'] } },
			},
			// ----- place
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['place'] } },
				options: [
					{ name: 'Find', value: 'find', description: 'Find places in a market by name (busiest first)', action: 'Find a place' },
					{
						name: 'Get Insights',
						value: 'get',
						description: "Get a place's modeled visits, visitors, dwell, trend and busiest times",
						action: 'Get place insights',
					},
					{ name: 'Search', value: 'search', description: 'List places in a market with filters', action: 'Search places' },
				],
				default: 'find',
			},
			city(['find', 'search'], 'place'),
			{
				displayName: 'Name',
				name: 'q',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { resource: ['place'], operation: ['find'] } },
				description: "Every word must appear in the place's name",
			},
			{
				displayName: 'Place ID',
				name: 'placeId',
				type: 'number',
				default: 0,
				required: true,
				displayOptions: { show: { resource: ['place'], operation: ['get'] } },
			},
			category(['find', 'search'], 'place', false),
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { resource: ['place'], operation: ['search'] } },
				options: [
					{ displayName: 'Brand Slug', name: 'brand', type: 'string', default: '' },
					{ displayName: 'Name Contains', name: 'q', type: 'string', default: '' },
					{
						displayName: 'Sort By',
						name: 'sort',
						type: 'options',
						options: [
							{ name: 'Change in Modeled Visits', value: 'change' },
							{ name: 'Modeled Visits', value: 'visits' },
							{ name: 'Name', value: 'name' },
						],
						default: 'visits',
					},
				],
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 500 },
				default: 50,
				displayOptions: { show: { resource: ['place'], operation: ['search', 'find'] } },
				description: 'Max number of results to return',
			},
			range(['get', 'search'], 'place'),
			// ----- market
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['market'] } },
				options: [
					{
						name: 'Get Overview',
						value: 'overview',
						description: 'Modeled visits in a market: totals, categories, neighborhoods and top movers',
						action: 'Get a market overview',
					},
					{
						name: 'Get Rankings',
						value: 'rankings',
						description: "Rank a category's places in a market by modeled visits",
						action: 'Get category rankings',
					},
				],
				default: 'overview',
			},
			city(['overview', 'rankings'], 'market'),
			category(['rankings'], 'market', true),
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 50 },
				default: 50,
				displayOptions: { show: { resource: ['market'], operation: ['rankings'] } },
				description: 'Max number of results to return',
			},
			range(['overview', 'rankings'], 'market'),
			// ----- export
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['export'] } },
				options: [
					{
						name: 'Start',
						value: 'start',
						description:
							'Send a scheduled export now: a fresh signed download link goes to your notification channels and MapDove Trigger nodes',
						action: 'Start an export',
					},
				],
				default: 'start',
			},
			{
				displayName: 'Scheduled Export Name or ID',
				name: 'scheduleId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getExportSchedules' },
				default: '',
				required: true,
				displayOptions: { show: { resource: ['export'], operation: ['start'] } },
				description:
					'Set the export up in MapDove first. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
		],
	};

	methods = {
		loadOptions: {
			getCities: loadCities,
			getCategories: loadCategories,
			getExportSchedules: loadExportSchedules,
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const rows = await run.call(this, resource, operation, i);
				for (const json of rows) out.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				if (error instanceof NodeApiError) {
					// keeps the API's message and HTTP code (the constructor returns the same error)
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject, { itemIndex: i });
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}
		return [out];
	}
}

async function run(this: IExecuteFunctions, resource: string, operation: string, i: number): Promise<IDataObject[]> {
	const rangeOf = () => this.getNodeParameter('range', i, {}) as IDataObject;
	if (resource === 'site' && operation === 'check') {
		const body: IDataObject = { category: this.getNodeParameter('category', i) as string };
		if ((this.getNodeParameter('siteBy', i) as string) === 'place') {
			body.place_id = this.getNodeParameter('placeId', i) as number;
		} else {
			body.city = this.getNodeParameter('city', i) as string;
			body.lng = this.getNodeParameter('lng', i) as number;
			body.lat = this.getNodeParameter('lat', i) as number;
		}
		body.radius_m = this.getNodeParameter('radiusM', i, 500) as number;
		const r = (await mapDoveRequest.call(this, 'POST', '/sdss/site-check', body)) as IDataObject;
		return [siteCheck(r)];
	}
	if (resource === 'place') {
		if (operation === 'get') {
			const id = this.getNodeParameter('placeId', i) as number;
			const r = { ...((await mapDoveRequest.call(this, 'GET', `/places/${Number(id)}`, undefined, rangeOf())) as IDataObject) };
			delete r.footprint;
			return [{ ...r, visits_note: MODELED }];
		}
		const qs: IDataObject = {
			city: this.getNodeParameter('city', i) as string,
			category: this.getNodeParameter('category', i, '') as string,
			limit: this.getNodeParameter('limit', i, 50) as number,
		};
		if (operation === 'find') {
			Object.assign(qs, { q: this.getNodeParameter('q', i) as string, sort: 'visits' });
		} else if (operation === 'search') {
			Object.assign(qs, this.getNodeParameter('filters', i, {}) as IDataObject, rangeOf());
		} else {
			throw new NodeOperationError(this.getNode(), `Unknown operation ${operation}`, { itemIndex: i });
		}
		const r = (await mapDoveRequest.call(this, 'GET', '/places', undefined, qs)) as { items?: IDataObject[] };
		return (r.items ?? []).map((p) => ({ ...placeRow(p), visits_note: MODELED }));
	}
	if (resource === 'market') {
		const slug = this.getNodeParameter('city', i) as string;
		if (operation === 'overview') {
			const r = (await mapDoveRequest.call(
				this,
				'GET',
				`/market/${encodeURIComponent(slug)}/overview`,
				undefined,
				rangeOf(),
			)) as IDataObject;
			return [{ city: slug, ...r, visits_note: MODELED }];
		}
		if (operation === 'rankings') {
			const qs: IDataObject = {
				city: slug,
				category: this.getNodeParameter('category', i) as string,
				limit: this.getNodeParameter('limit', i, 50) as number,
				...rangeOf(),
			};
			const r = (await mapDoveRequest.call(this, 'GET', '/rankings', undefined, qs)) as IDataObject[];
			return r.map((p) => ({ ...placeRow(p), visits_note: MODELED }));
		}
	}
	if (resource === 'export' && operation === 'start') {
		const id = this.getNodeParameter('scheduleId', i) as string;
		const r = (await mapDoveRequest.call(this, 'POST', `/exports/schedules/${encodeURIComponent(id)}/send`)) as IDataObject;
		return [{ schedule_id: id, channels: r.channels }];
	}
	throw new NodeOperationError(this.getNode(), `Unknown operation ${resource}.${operation}`, { itemIndex: i });
}
