
// Reexport your entry components here
export { default as Portal } from "./components/Portal.svelte";
import { readonly } from "svelte/store";
import { sessionId as portalSessionId } from "./components/PortalStore.js";

export { player, requestDiceRoll } from "./components/PortalStore.js";
/** The id of the session the portal is in, or null. Read-only: the portal owns it. */
export const sessionId = readonly(portalSessionId);
