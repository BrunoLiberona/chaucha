/**
 * A list's reads of the replica, of which only the newest to start lands: an
 * older one finishing later would put back what a pull already replaced, and
 * one that straddled a pull may have read half of it. Each pull reloads the
 * lists after it writes, so the newest read always saw it whole. Resolves
 * with null for a read a newer one overtook.
 *
 * The reads are not wrapped in a transaction: one over every table blocks the
 * writes that wait on a hash with `Dexie.waitFor`, and Chrome commits them
 * before they are done.
 */
export function newestRead(): <T>(read: () => Promise<T>) => Promise<T | null> {
    let started = 0;
    return async (read) => {
        started += 1;
        const mine = started;
        const result = await read();
        return mine === started ? result : null;
    };
}
