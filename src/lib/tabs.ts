/**
 * RF12. What one tab tells the others of the same device: they share the
 * replica, but each keeps its own copy of it in memory.
 *
 * - `pulled`: a pull changed the replica. Only the tab holding the sync lock
 *   pulls, so the others reload what they have on screen.
 * - `signed-out`: the replica was wiped. A tab still holding the user in
 *   memory would keep writing to a replica that is gone.
 */
export type TabMessage = "pulled" | "signed-out";

// A channel also delivers to the other channels of the same tab, so each
// message says which tab sent it.
const THIS_TAB = crypto.randomUUID();

/**
 * Tells the other tabs. Without `BroadcastChannel` there is nobody to tell.
 */
export function tellOtherTabs(message: TabMessage): void {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("payments-app");
    channel.postMessage({ from: THIS_TAB, message });
    channel.close();
}

/**
 * Runs `listener` with what the other tabs say. Returns the function that
 * stops listening.
 */
export function onOtherTabs(listener: (message: TabMessage) => void): () => void {
    if (typeof BroadcastChannel === "undefined") return () => undefined;
    const channel = new BroadcastChannel("payments-app");
    channel.onmessage = (event: MessageEvent<{ from: string; message: TabMessage }>) => {
        if (event.data.from !== THIS_TAB) listener(event.data.message);
    };
    return () => {
        channel.close();
    };
}

/**
 * Starts the app over from onboarding, dropping everything this tab holds in
 * memory: what is left after another tab wiped the replica.
 */
export function startOver(): void {
    window.location.assign("/bienvenida");
}
