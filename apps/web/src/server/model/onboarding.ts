import { getSetting, type Database } from '@crm/db';
import { sampleStatus, type SampleStatus } from './sample';

/** `app_settings` keys for first-run help. Each holds the time (ms) it happened. */
export const ONBOARDING = {
  tourDone: 'onboarding.tour_done_at',
  welcomeDismissed: 'onboarding.welcome_dismissed_at',
} as const;

export interface OnboardingState {
  tourDone: boolean;
  welcomeDismissed: boolean;
  sample: SampleStatus;
}

export function onboardingState(db: Database): OnboardingState {
  return {
    tourDone: getSetting<number>(db, ONBOARDING.tourDone) !== undefined,
    welcomeDismissed: getSetting<number>(db, ONBOARDING.welcomeDismissed) !== undefined,
    sample: sampleStatus(db),
  };
}
