// Types of the follow-ups and Openers features (main process).

/** What waits unread for this person in the workspace's chat (follow-ups included). */
export interface BusymateUnread {
  /** Unread messages from the assistant. 0 = nothing unread. */
  readonly count: number;
  /** The first sentence of the newest unread message (at most 80 characters, links removed). May be empty. */
  readonly preview: string;
  /** When the newest unread message was sent, when known. */
  readonly at: Date | null;
}

/** When an opener may show on its screen. `scroll` and `exit` have no desktop signal and show at once. */
export interface OpenerTrigger {
  readonly kind: "delay" | "scroll" | "exit";
  /** Seconds (delay) or percent (scroll), 0 to 60. */
  readonly value: number;
}

/** Client-side frequency caps. Persisted in the app's user-data folder. */
export interface OpenerCaps {
  /** Openers shown per app launch. Default 1. */
  readonly perVisit?: number;
  /** Openers shown per rolling 7 days. Default 3. */
  readonly perWeek?: number;
  /** Quiet days after the person dismisses one. Default 7. */
  readonly quietDaysAfterDismiss?: number;
}

/** A short proactive message the assistant offers on a screen, with quick replies. */
export interface BusymateOpener {
  readonly id: string;
  readonly render: string;
  readonly variantId: string | null;
  /** One to three message bubbles. */
  readonly messages: readonly string[];
  /** Zero to four quick replies. */
  readonly quickReplies: readonly string[];
  readonly trigger: OpenerTrigger;
  /** The screen key (`setScreen`) this opener was fetched for. */
  readonly screen: string;
  /** Workspace limits from Console; used instead of the SDK defaults. */
  readonly caps?: OpenerCaps;
  readonly followupsWin?: boolean;
  /** The Console's "small screens: badge only": a window narrower than 480 px shows the badge without the bubbles. */
  readonly smallScreenBadgeOnly?: boolean;
  readonly test?: boolean;
}

export type OpenerEventName = "shown" | "tapped" | "dismissed";

/** What a launcher UI needs: the unread value, the opener to show and the badge number. */
export interface LauncherState {
  readonly unread: { count: number; preview: string; at: string | null };
  readonly opener: { id: string; messages: string[]; quickReplies: string[] } | null;
  readonly badge: number;
}

/** Where the tiny secret (the visitor token) lives. The default is Electron safeStorage in the user-data folder. */
export interface TokenStore {
  get(assistant: string): string | null;
  set(assistant: string, token: string): void;
  clear(assistant: string): void;
}

/** Small non-secret key/value storage for opener caps. The default is a JSON file in the user-data folder. */
export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  delete(key: string): void;
}
