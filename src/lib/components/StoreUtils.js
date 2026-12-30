import { toast } from "./toast.js";

const browser = typeof window !== 'undefined';


export const showAlert = (message) => { toast.push(message, {classes: ['']}) };
export const showWarning = (message) => { toast.push(message, {classes: ['warning']}) };
export const showError = (message) => { toast.push(message, {classes: ['error']}) };

/**
 * Get the value from the local storage.
 * @param {string} key - The key to retrieve the value.
 * @returns {*} The value from the local storage.
 */
export function getLocalValue(key) {
	try {
		if (browser && localStorage) {
			const value = JSON.parse(localStorage.getItem(key) ?? '{}');
			if (value && value.expires != null && value.expires <= new Date().getTime()) {
				localStorage.removeItem(key);
				return null;
			}
			return value ? value.data : null;
		}
	} catch {
		// storage blocked or corrupt
	}
	return null;
}

/**
 * Set the value in the local storage.
 * @param {string} key - The key to store the value.
 * @param {*} data - The data to be stored.
 * @param {number|null} expires - The expiration time of the data.
 */
export function setLocalValue(key, data, expires = null) {
	try {
		if (data !== undefined && browser && localStorage) {

			if(!expires) expires = new Date().getTime() + (30 * 24 * 60 * 60 * 1000);

			if (expires) localStorage.setItem(key, JSON.stringify({ expires, data }));
			else localStorage.setItem(key, JSON.stringify({data}));
		}
	} catch {
		// storage blocked or full
	}
}
