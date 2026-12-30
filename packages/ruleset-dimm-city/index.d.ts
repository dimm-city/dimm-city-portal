// The types of the Dimm City rule set, for a site that installs it: `createPortalServer(io, { ruleSets: [dimmCity] })`.
// The contract a rule set meets is docs/rulesets.md of the Portal.

export interface DimmCityRuleSet {
	name: 'dimm-city';
	title: 'Dimm City';
	version: string;
	dice: Record<'resolve' | 'read' | 'after' | 'label', (...args: any[]) => any>;
	actions: Record<
		string,
		{
			who: ('owner' | 'host')[];
			browser?: ('owner' | 'host')[];
			roll?: (input: any) => string[];
			act: (args: { before: Record<string, number>; sheet: any; ref?: { abilityId: string; revision: number | string; actionId: string }; input: any; rolls: { dice: string; values: number[] }[] }) => { result: Record<string, number> } | { error: string; status?: number; field?: string };
		}
	>;
	give: (args: { data: any; gift: { id: string; name: string; data: any }; entryId: string }) => { data: any };
	views: { participation: Record<string, any> };
}

export declare const dimmCity: DimmCityRuleSet;
export default dimmCity;
