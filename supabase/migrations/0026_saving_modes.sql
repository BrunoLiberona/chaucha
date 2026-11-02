-- RF10 · Two more ways of working out a saving, and the computed ones that
-- read the month before (decisions 138 to 140): what the month's income
-- leaves over its budget, and what the source account closed the month
-- before with. Like the other computed modes, neither has a fixed amount.

alter table public.saving_schedules
    drop constraint saving_schedules_amount_mode_check;

alter table public.saving_schedules
    add constraint saving_schedules_amount_mode_check
    check (amount_mode in ('FIXED', 'UNBUDGETED_INCOME', 'REMAINING_BUDGET', 'REMAINING_INCOME',
                           'SURPLUS'));
