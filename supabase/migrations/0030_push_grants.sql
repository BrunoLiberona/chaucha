-- RF12b · The `push` Edge Function reads a user's devices and drops the ones
-- FCM says are gone, as `service_role` (decision 152). 0029_push.sql granted
-- it nothing, which the local stack hides by exposing new tables to the API
-- roles on its own; the hosted project does not, and the function failed
-- with "permission denied for table push_tokens". Its privileges are
-- written out, the same in both.

revoke all on table public.push_tokens from service_role;
grant select, delete on table public.push_tokens to service_role;

revoke all on table public.push_messages from service_role;
