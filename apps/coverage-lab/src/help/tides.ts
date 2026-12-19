// Loaded only when the help popup's "Tide times" button is clicked, so it runs after the popup's
// first coverage read and can only be recorded by a read just before the popup closes.
const highTides = ['06:12', '18:40'];

export function nextHighTide(now: string): string {
  return highTides.find((t) => t > now) ?? `${highTides[0]} tomorrow`;
}

export function describeTides(now: string): string {
  return `Next high tide: ${nextHighTide(now)}`;
}
