import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class MapDoveApi implements ICredentialType {
	name = 'mapDoveApi';

	displayName = 'MapDove API';

	icon = { light: 'file:../nodes/MapDove/mapdove.svg', dark: 'file:../nodes/MapDove/mapdove.svg' } as const;

	documentationUrl = 'https://mapdove.com/docs/api-overview';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'A MapDove API key (ms_live_…), created in MapDove under Settings → API keys (paid plans). A workspace owner or admin must create it for the trigger to subscribe.',
		},
		{
			displayName: 'API URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.mapdove.com',
			description: 'Leave as is unless your organization runs its own MapDove installation',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	// GET /api/v1/me: who the key acts as. Not metered (it uses no API call).
	test: ICredentialTestRequest = {
		request: {
			baseURL:
				'={{$credentials.baseUrl.endsWith("/") ? $credentials.baseUrl.slice(0, -1) : $credentials.baseUrl}}/api/v1',
			url: '/me',
			method: 'GET',
		},
	};
}
