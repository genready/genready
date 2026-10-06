import { WEBHOOK_EVENTS } from '@shared/webhookEvents';

interface PickerProps {
  selected: string[];
  onToggle: (eventId: string, next: boolean) => void;
}

/**
 * Which events a new webhook receives. Without this, a webhook made in the
 * dialog only ever heard about finished scans, and failures went unnoticed.
 */
export function WebhookEventPicker({ selected, onToggle }: PickerProps) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-slate-800">Events</legend>
      <div className="space-y-2 mt-2">
        {WEBHOOK_EVENTS.map((event) => (
          <label
            key={event.id}
            className="flex gap-3 items-start rounded-lg border border-slate-200 p-3 cursor-pointer transition-colors hover:border-slate-300 hover:bg-slate-50 has-[:checked]:border-blue-300 has-[:checked]:bg-blue-50/60"
          >
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-2 focus:ring-blue-500"
              checked={selected.includes(event.id)}
              onChange={(e) => onToggle(event.id, e.target.checked)}
            />
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-slate-900">{event.label}</span>
                <code className="text-[11px] font-mono text-slate-600 bg-slate-100 rounded px-1.5 py-0.5">
                  {event.id}
                </code>
              </span>
              <span className="block text-xs text-slate-600 mt-1">{event.description}</span>
            </span>
          </label>
        ))}
      </div>
      {selected.length === 0 && (
        <p className="text-xs text-red-600 mt-2">Tick at least one event.</p>
      )}
    </fieldset>
  );
}
