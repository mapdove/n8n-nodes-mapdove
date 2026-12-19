import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { EVENTS, mapDoveRequest, verifySignature } from '../MapDove/GenericFunctions';

interface HookState {
	hookId?: string;
	secret?: string;
}

/**
 * Starts a workflow on MapDove events. Activating the workflow subscribes this node's webhook URL with
 * `POST /api/v1/hooks` (a webhook notification channel of the workspace; the URL must be public https), and
 * deactivating it deletes the subscription. Every delivery is checked against the subscription's signing secret.
 */
export class MapDoveTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'MapDove Trigger',
		name: 'mapDoveTrigger',
		icon: { light: 'file:mapdove.svg', dark: 'file:mapdove.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when MapDove sends an event (alerts, data updates, scheduled reports, exports and briefings)',
		defaults: { name: 'MapDove Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'mapDoveApi', required: true }],
		webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' }],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: EVENTS,
				default: ['alert.triggered'],
				required: true,
				description: 'The MapDove events that start the workflow',
			},
			{
				displayName:
					'MapDove only sends to public https:// URLs, so n8n must be reachable from the internet (set WEBHOOK_URL on a self-hosted n8n). Each subscription counts as one notification channel of your plan.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
		],
	};

	webhookMethods = {
		default: {
			// The subscription counts as existing only when MapDove still has it, switched on, for exactly the events
			// this node listens to (and the node still has its secret); a stale one is removed so `create` starts
			// afresh instead of leaving it behind.
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const state = this.getWorkflowStaticData('node') as HookState;
				if (!state.hookId) return false;
				const hooks = (await mapDoveRequest.call(this, 'GET', '/hooks')) as IDataObject[];
				const hook = hooks.find((h) => h.id === state.hookId);
				const wanted = [...(this.getNodeParameter('events') as string[])].sort();
				const has = [...((hook?.events as string[] | undefined) ?? [])].sort();
				if (hook && hook.enabled === true && state.secret && wanted.join() === has.join()) return true;
				if (hook) {
					await mapDoveRequest.call(this, 'DELETE', `/hooks/${encodeURIComponent(state.hookId)}`, undefined, undefined, {
						ignore404: true,
					});
				}
				delete state.hookId;
				delete state.secret;
				return false;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default');
				const events = this.getNodeParameter('events') as string[];
				const name = `n8n: ${this.getWorkflow().name ?? 'workflow'}`.slice(0, 80);
				const hook = (await mapDoveRequest.call(this, 'POST', '/hooks', { url, events, name })) as IDataObject;
				const state = this.getWorkflowStaticData('node') as HookState;
				state.hookId = String(hook.id);
				state.secret = String(hook.secret);
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				const state = this.getWorkflowStaticData('node') as HookState;
				if (state.hookId) {
					// a 404 means it is already gone (removed in MapDove, or after a 410)
					await mapDoveRequest.call(this, 'DELETE', `/hooks/${encodeURIComponent(state.hookId)}`, undefined, undefined, {
						ignore404: true,
					});
				}
				delete state.hookId;
				delete state.secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const state = this.getWorkflowStaticData('node') as HookState;
		const raw = (req as unknown as { rawBody?: Buffer | string }).rawBody;
		const rawBody = raw === undefined ? JSON.stringify(req.body) : raw.toString();
		const signature = this.getHeaderData()['x-mapdove-signature'] as string | undefined;
		if (!state.secret || !verifySignature(state.secret, signature, rawBody)) {
			const res = this.getResponseObject();
			res.status(401).json({ error: 'invalid signature' });
			return { noWebhookResponse: true };
		}
		const event = this.getBodyData() as IDataObject;
		const events = this.getNodeParameter('events') as string[];
		if (typeof event.type !== 'string' || !events.includes(event.type)) {
			// subscribed elsewhere or changed since: acknowledge without starting the workflow
			return { webhookResponse: 'ignored' };
		}
		return { workflowData: [this.helpers.returnJsonArray([event])] };
	}
}
