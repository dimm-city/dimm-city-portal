
// Reexport your entry components here
export { default as Portal } from "./components/Portal.svelte";
import { readonly } from "svelte/store";
import { invitedPortalId as portalInvitedPortalId, sessionId as portalSessionId } from "./components/PortalStore.js";

export { player, requestDiceRoll } from "./components/PortalStore.js";
/** The id of the session the portal is in, or null. Read-only: the portal owns it. */
export const sessionId = readonly(portalSessionId);
/**
 * The id of the session the form points at: the invite link's, kept while a connection is refused in the
 * middle of a session, empty after a leave or an end. Read-only: the portal owns it.
 */
export const invitedPortalId = readonly(portalInvitedPortalId);
