'use client';

import { useActionState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  addTripAction,
  removeTripAction,
  setHomeCityAction,
  type NetworkActionState,
} from '@/server/network-actions';
import { UndoButton } from '@/components/shell/toast';
import { inputClass, linkButtonClass, quietButtonClass } from '@/components/ui';

function Status({ state }: { state: NetworkActionState }) {
  return (
    <span
      role="status"
      className={`text-sm ${state?.error ? 'text-rose-700 dark:text-rose-400' : 'text-neutral-500'}`}
    >
      {state?.error ?? (state?.ok ? state.message : '')}
    </span>
  );
}

/** Save the trip you're looking at, so it shows on Today and here until it's over. */
export function SaveTripButton({
  city,
  startOn,
  endOn,
}: {
  city: string;
  startOn: string;
  endOn: string | null;
}) {
  const [state, action, pending] = useActionState(addTripAction, undefined);
  const router = useRouter();
  useEffect(() => {
    if (state?.ok) router.refresh();
  }, [state, router]);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="city" value={city} />
      <input type="hidden" name="startOn" value={startOn} />
      <input type="hidden" name="endOn" value={endOn ?? ''} />
      <button className={quietButtonClass} disabled={pending || !!state?.ok}>
        {state?.ok ? 'Saved' : 'Save this trip'}
      </button>
      <Status state={state} />
    </form>
  );
}

export function RemoveTripButton({ id, calendar }: { id: string; calendar: boolean }) {
  return (
    <UndoButton
      action={() => removeTripAction(id)}
      className={linkButtonClass}
      label={calendar ? 'Hide this trip' : 'Remove this trip'}
    >
      {calendar ? 'Hide' : 'Remove'}
    </UndoButton>
  );
}

export function HomeCityForm({ home, cities }: { home: string | null; cities: string[] }) {
  const [state, action, pending] = useActionState(setHomeCityAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <label className="block">
        <span className="text-sm font-medium">Home city</span>
        <input
          name="home"
          defaultValue={home ?? ''}
          list="network-cities"
          placeholder="Where you live"
          className={`${inputClass} mt-1 w-56`}
        />
      </label>
      <datalist id="network-cities">
        {cities.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <button className={quietButtonClass} disabled={pending}>
        Save
      </button>
      <Status state={state} />
    </form>
  );
}
