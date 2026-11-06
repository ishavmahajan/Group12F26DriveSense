// Helpers that turn a trip's start and end times into text for the screen.

// "Tue, Nov 4, 2026"
export function formatTripDate(startTime: string): string {
  return new Date(startTime).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

// "8:15 AM"
export function formatTripTime(time: string): string {
  return new Date(time).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

// "Under 1 min", "24 min" or "1 h 5 min"
export function formatTripDuration(startTime: string, endTime: string): string {
  const milliseconds = Date.parse(endTime) - Date.parse(startTime);

  if (!Number.isFinite(milliseconds) || milliseconds < 0) {
    return 'Unknown duration';
  }
  // Check before rounding, otherwise 30–59 seconds would round up to "1 min"
  if (milliseconds < 60_000) {
    return 'Under 1 min';
  }

  const totalMinutes = Math.round(milliseconds / 60_000);

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours === 0) {
    return `${minutes} min`;
  }
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}
