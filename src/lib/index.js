
// Reexport your entry components here
export { default as Portal } from "./components/Portal.svelte";
/**
 * One scene's board edited on its own, with no hub and no table: `board` and `files` as a room export holds a scene set aside and its
 * files; `onsave({ board, files })` is given the board and the pictures it names. A page holds one table or one editor.
 */
export { default as BoardEditor } from "./components/BoardEditor.svelte";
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
