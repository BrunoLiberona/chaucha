/**
 * Whether a form that leaves its screen after saving stays locked: while it
 * saves, and once it saved until the navigation takes it off screen. React
 * Hook Form unlocks it as soon as the handler returns, but React Router
 * renders the next screen in a transition, and a second tap in between saved
 * everything twice. A handler that catches its own error counts as successful
 * for React Hook Form, so the error it shows is what unlocks it again.
 */
export function isSaving(
    isSubmitting: boolean,
    isSubmitSuccessful: boolean,
    shown: unknown,
): boolean {
    return isSubmitting || (isSubmitSuccessful && shown === null);
}
