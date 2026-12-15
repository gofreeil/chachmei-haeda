declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** "צפה כ…" פעיל (lib/server/viewAs.ts), אחרי אימות ב-hooks.server.js. swapped = הבקשה רצה בסשן המוחלף (לקריאה בלבד) */
			viewAs?: { mode: 'member' | 'guest'; swapped: boolean } | null;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
