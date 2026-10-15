import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Postgres rows by table, as PostgREST would answer them: snake_case, with
 * their generated columns and `synced_at`.
 */
export type CloudTables = Partial<Record<string, Record<string, unknown>[]>>;

/**
 * An in-memory stand-in for the tables the sync reads (RF12), returned by the
 * mocked `requireSupabase`. It answers the chains the services use, over the
 * rows in `tables`, which a test may change between calls:
 *
 * - `select().gte().order().order().range()`, the pull's pages;
 * - `select().in()`, a unit fetched whole;
 * - `select().eq().maybeSingle()`, the user looked up by `uid`.
 *
 * `rpc` is left to each test. Setting `failure` makes every read fail as an
 * unreachable cloud does.
 */
export function fakeCloud(
    tables: CloudTables,
    rpc: unknown,
): { client: SupabaseClient; failWith: (message: string | null) => void } {
    let failure: string | null = null;

    /** What PostgREST answers with, given the rows a query selected. */
    function answer(rows: Record<string, unknown>[]): {
        data: Record<string, unknown>[] | null;
        error: { code: string; message: string } | null;
    } {
        return failure
            ? { data: null, error: { code: "", message: failure } }
            : { data: rows, error: null };
    }

    const client = {
        rpc,
        from: (table: string) => ({
            select: () => {
                const rows = (): Record<string, unknown>[] => tables[table] ?? [];
                return {
                    gte: (column: string, value: string) => ({
                        order: () => ({
                            order: () => ({
                                range: (from: number, to: number) => {
                                    const since = Date.parse(value);
                                    const selected = rows()
                                        .filter((row) => Date.parse(row[column] as string) >= since)
                                        .sort((a, b) =>
                                            (a[column] as string).localeCompare(
                                                b[column] as string,
                                            ),
                                        );
                                    return Promise.resolve(answer(selected.slice(from, to + 1)));
                                },
                            }),
                        }),
                    }),
                    in: (column: string, values: unknown[]) =>
                        Promise.resolve(
                            answer(rows().filter((row) => values.includes(row[column]))),
                        ),
                    eq: (column: string, value: unknown) => ({
                        maybeSingle: () => {
                            const { data, error } = answer(
                                rows().filter((row) => row[column] === value),
                            );
                            return Promise.resolve({ data: data?.[0] ?? null, error });
                        },
                    }),
                };
            },
        }),
    };

    return {
        client: client as unknown as SupabaseClient,
        failWith: (message) => {
            failure = message;
        },
    };
}
